//! Headless self-play/ladder/training harness for TGT AI development.
//!
//! Build/run with:
//!   cargo run --release --features cli --bin tgt_train -- smoke
//!   cargo run --release --features cli --bin tgt_train -- duel --players 2 --seed 1
//!   cargo run --release --features cli --bin tgt_train -- ladder --players 2,4 --games 40
//!   cargo run --release --features cli --bin tgt_train -- gen --out data/train.bin --games 100 --sims 16
//!   cargo run --release --features cli --bin tgt_train -- rollout --games 1000 --players 2,4
use std::collections::{BTreeSet, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Instant;

use tgt_engine::action_codec::{encode_action_slots, ActionSlots, ACTION_KINDS, POLICY_PARAM_COUNT};
use tgt_engine::ai::JudgeWeights;
use tgt_engine::features;
use tgt_engine::features_v3;
use tgt_engine::model::{Config, Game, Rng};
use tgt_engine::nn::Net;
use tgt_engine::replay::{self, ReplaySample, ReplayWriter};
use tgt_engine::search;

const MAX_ACTIONS: usize = 2000;
const MAX_GEN_ACTIONS: usize = 1000;

#[derive(Clone, Copy, Debug)]
enum Agent {
    Heuristic,
    Random,
    Judge,
    Search { sims: u32 },
    Uct { sims: u32, c: f64 },
}

impl Agent {
    fn parse(text: &str) -> Result<Self, String> {
        if text == "heuristic" || text == "heur" {
            return Ok(Agent::Heuristic);
        }
        if text == "random" || text == "rand" {
            return Ok(Agent::Random);
        }
        if text == "judge" {
            return Ok(Agent::Judge);
        }
        if let Some(rest) = text.strip_prefix("search:") {
            let sims: u32 = rest
                .parse()
                .map_err(|_| format!("invalid search simulations: {rest}"))?;
            if sims == 0 {
                return Err("search simulations must be > 0".into());
            }
            return Ok(Agent::Search { sims });
        }
        if let Some(rest) = text.strip_prefix("uct:") {
            let (sims_text, c_text) = rest.split_once(':').unwrap_or((rest, ""));
            let sims: u32 = sims_text
                .parse()
                .map_err(|_| format!("invalid uct simulations: {sims_text}"))?;
            if sims == 0 {
                return Err("uct simulations must be > 0".into());
            }
            let c = if c_text.is_empty() {
                search::DEFAULT_UCT_C
            } else {
                c_text
                    .parse()
                    .map_err(|_| format!("invalid uct c: {c_text}"))?
            };
            if !c.is_finite() || c <= 0.0 {
                return Err("uct c must be finite and > 0".into());
            }
            return Ok(Agent::Uct { sims, c });
        }
        Err(format!(
            "unknown agent '{text}' (use heuristic, random, judge, search:<sims> or uct:<sims>[:c])"
        ))
    }
}

fn load_judge_flag(args: &[String]) -> Result<Option<JudgeWeights>, String> {
    match flag_value(args, "--judge") {
        Some(path) => JudgeWeights::load_file(&PathBuf::from(path)).map(Some),
        None => Ok(None),
    }
}

#[derive(Clone, Copy, Default)]
struct JudgeFlags {
    leaf_mix: f64,
    prior_mix: f64,
    rollout_steps: usize,
}

fn load_judge_flags(args: &[String]) -> Result<JudgeFlags, String> {
    let leaf_mix = parse_arg_f64(args, "--judge-leaf", 0.0)?;
    let prior_mix = parse_arg_f64(args, "--judge-prior", 0.0)?;
    if !leaf_mix.is_finite() || !(0.0..=1.0).contains(&leaf_mix) {
        return Err("--judge-leaf must be in 0..1".into());
    }
    if !prior_mix.is_finite() || !(0.0..=1.0).contains(&prior_mix) {
        return Err("--judge-prior must be in 0..1".into());
    }
    let rollout_steps = parse_arg_u64(args, "--judge-rollout-steps", 0)? as usize;
    Ok(JudgeFlags {
        leaf_mix,
        prior_mix,
        rollout_steps,
    })
}

#[derive(Clone, Debug, PartialEq)]
enum PoolSpec {
    SelfNet { alpha: Option<f64> },
    Heuristic,
    Net { path: String, alpha: Option<f64> },
}

fn parse_pool(text: &str) -> Result<Vec<PoolSpec>, String> {
    let mut entries = Vec::new();
    for raw in text.split(',') {
        let item = raw.trim();
        if item.is_empty() {
            return Err(format!("empty entry in pool '{text}'"));
        }
        if item == "heur" || item == "heuristic" {
            entries.push(PoolSpec::Heuristic);
            continue;
        }
        let (name, alpha) = match item.rsplit_once('=') {
            Some((name, value)) => {
                let alpha: f64 = value
                    .parse()
                    .map_err(|_| format!("invalid pool alpha: {item}"))?;
                if !alpha.is_finite() || !(0.0..=1.0).contains(&alpha) {
                    return Err(format!("pool alpha out of range: {item}"));
                }
                (name, Some(alpha))
            }
            None => (item, None),
        };
        if name == "self" {
            entries.push(PoolSpec::SelfNet { alpha });
        } else if name.is_empty() {
            return Err(format!("invalid pool entry: {item}"));
        } else {
            entries.push(PoolSpec::Net {
                path: name.to_string(),
                alpha,
            });
        }
    }
    if entries.is_empty() {
        return Err("pool must not be empty".into());
    }
    Ok(entries)
}

#[derive(Clone, Copy, Debug)]
enum PoolChoice {
    Learner,
    Heuristic,
    External(usize),
}

#[derive(Clone, Copy, Debug)]
struct PoolEntry {
    choice: PoolChoice,
    alpha: f64,
}

fn is_learner_seat(seat: usize, players: usize, rotation: usize, learner_seats: usize) -> bool {
    (seat + players - rotation % players) % players < learner_seats
}

struct League {
    entries: Vec<PoolEntry>,
    nets: Vec<Net>,
    learner_seats: usize,
}

impl League {
    fn from_args(
        args: &[String],
        learner_net: Option<&Net>,
        learner_alpha: f64,
    ) -> Result<Option<Self>, String> {
        let Some(text) = flag_value(args, "--pool") else {
            return Ok(None);
        };
        if learner_net.is_none() {
            return Err("--pool requires --net for learner seats".into());
        }
        let specs = parse_pool(text)?;
        let learner_seats = parse_arg_u64(args, "--learner-seats", 0)? as usize;
        let mut nets = Vec::new();
        let mut entries = Vec::with_capacity(specs.len());
        for spec in specs {
            match spec {
                PoolSpec::Heuristic => entries.push(PoolEntry {
                    choice: PoolChoice::Heuristic,
                    alpha: 0.0,
                }),
                PoolSpec::SelfNet { alpha } => entries.push(PoolEntry {
                    choice: PoolChoice::Learner,
                    alpha: alpha.unwrap_or(learner_alpha),
                }),
                PoolSpec::Net { path, alpha } => {
                    let index = nets.len();
                    nets.push(Net::load(&PathBuf::from(&path))?);
                    entries.push(PoolEntry {
                        choice: PoolChoice::External(index),
                        alpha: alpha.unwrap_or(1.0),
                    });
                }
            }
        }
        Ok(Some(League {
            entries,
            nets,
            learner_seats,
        }))
    }
}

#[derive(Clone, Debug)]
struct Outcome {
    seed: u64,
    candidate_seat: usize,
    winner: Option<usize>,
    actions: usize,
    turns: i32,
    scores: Vec<i32>,
    vr: Vec<i32>,
    ranks: Vec<usize>,
}

fn parse_arg_u64(args: &[String], flag: &str, default: u64) -> Result<u64, String> {
    match flag_value(args, flag) {
        Some(value) => value
            .parse()
            .map_err(|_| format!("invalid {flag} value: {value}")),
        None => Ok(default),
    }
}

fn parse_arg_f64(args: &[String], flag: &str, default: f64) -> Result<f64, String> {
    match flag_value(args, flag) {
        Some(value) => value
            .parse()
            .map_err(|_| format!("invalid {flag} value: {value}")),
        None => Ok(default),
    }
}

fn parse_arg_u8(args: &[String], flag: &str, default: u8) -> Result<u8, String> {
    match flag_value(args, flag) {
        Some(value) => value
            .parse()
            .map_err(|_| format!("invalid {flag} value: {value}")),
        None => Ok(default),
    }
}

fn flag_value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    args.windows(2)
        .find(|pair| pair[0] == flag)
        .map(|pair| pair[1].as_str())
}

fn has_flag(args: &[String], flag: &str) -> bool {
    args.iter().any(|arg| arg == flag)
}

fn load_net_flag(args: &[String], flag: &str) -> Result<Option<Net>, String> {
    match flag_value(args, flag) {
        Some(path) => Net::load(&PathBuf::from(path)).map(Some),
        None => Ok(None),
    }
}

fn load_net_opt(args: &[String]) -> Result<Option<Net>, String> {
    load_net_flag(args, "--net")
}

fn advance_session(session: &mut search::SearchSession, game: &Game, action: &ActionSlots) {
    let mut next = game.clone();
    next.apply_slots_for_ai(action);
    session.advance(action, next.state_key());
}

fn choose_action(
    game: &Game,
    actor: usize,
    agent: Agent,
    seed: u64,
    actions_so_far: usize,
    net: Option<&Net>,
    alpha: f64,
    judge: Option<&JudgeWeights>,
    judge_flags: JudgeFlags,
    session: &mut search::SearchSession,
    seen_states: &HashSet<tgt_engine::state_hash::StateKey>,
) -> Result<ActionSlots, String> {
    let move_seed = seed
        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (actions_so_far as u64).wrapping_mul(0xD1B5_4A32_D192_ED03)
        ^ actor as u64;
    match agent {
        Agent::Heuristic => game.ai_choose_slots(actor),
        Agent::Judge => {
            let default_weights = JudgeWeights::default();
            let weights = judge.unwrap_or(&default_weights);
            game.ai_choose_slots_with(actor, weights)
        }
        Agent::Random => {
            let mut rng = Rng::new(move_seed | 1);
            search::random_action_slots(&game.legal_action_slots(), &mut rng)
                .ok_or_else(|| "no legal action".to_string())
        }
        Agent::Search { sims } => {
            let tuning = search::SearchTuning {
                judge,
                judge_leaf_mix: judge_flags.leaf_mix,
                judge_prior_mix: judge_flags.prior_mix,
            };
            let out = search::search_full_session_noisy_tuned(
                session,
                game,
                actor,
                sims,
                move_seed,
                net,
                alpha,
                None,
                0.0,
                0.0,
                tuning,
            )?;
            Ok(search::pick_non_cycling(game, &out.root, seen_states, out.action))
        }
        Agent::Uct { sims, c } => {
            let out = search::search_uct_with_judge(
                game,
                actor,
                sims,
                move_seed,
                c,
                judge,
                judge_flags.rollout_steps,
            )?;
            Ok(search::pick_non_cycling(game, &out.root, seen_states, out.action))
        }
    }
}

fn play_game(
    players: u8,
    seed: u64,
    candidate_seat: usize,
    candidate: Agent,
    opponent: Agent,
    verify: bool,
    net_a: Option<&Net>,
    alpha_a: f64,
    net_b: Option<&Net>,
    alpha_b: f64,
    judge: Option<&JudgeWeights>,
    judge_flags: JudgeFlags,
) -> Result<Outcome, String> {
    let mut game = Game::new(Config {
        players,
        seed,
        starting_options: Vec::new(),
        map_tiles: None,
        version: None,
    })?;
    let mut actions = 0usize;
    let mut session_a = search::SearchSession::new();
    let mut session_b = search::SearchSession::new();
    let mut seen_boards: HashSet<tgt_engine::state_hash::StateKey> = HashSet::new();
    seen_boards.insert(game.board_key());
    let mut last_board = game.board_key();
    let mut seen_states: HashSet<tgt_engine::state_hash::StateKey> = HashSet::new();
    seen_states.insert(game.state_key());
    let mut no_progress = 0usize;
    while !game.over {
        if actions >= MAX_ACTIONS {
            return Err(format!(
                "unfinished after {MAX_ACTIONS} actions: players={players} seed={seed} actor={:?} pending={:?}",
                game.current_actor(),
                game.pending
            ));
        }
        let actor = game
            .current_actor()
            .ok_or_else(|| "active game has no current actor".to_string())?;
        let (agent, net, alpha) = if actor == candidate_seat {
            (candidate, net_a, alpha_a)
        } else {
            (opponent, net_b, alpha_b)
        };
        let session = if actor == candidate_seat { &mut session_a } else { &mut session_b };
        let mut action = if no_progress > search::STALL_LIMIT {
            search::choose_stall_escape(&game, actor, &seen_boards)
                .unwrap_or(game.ai_choose_slots(actor)?)
        } else {
            choose_action(
                &game,
                actor,
                agent,
                seed,
                actions,
                net,
                alpha,
                judge,
                judge_flags,
                session,
                &seen_states,
            )?
        };
        let mut next = game.clone();
        next.apply_slots_for_ai(&action);
        if seen_states.contains(&next.state_key()) {
            if let Some(alt) = game.legal_action_slots().iter().find(|option| {
                let mut probe = game.clone();
                probe.apply_slots_for_ai(option);
                !seen_states.contains(&probe.state_key())
            }) {
                action = *alt;
            }
        }
        if verify {
            if !game.legal_action_slots().iter().any(|option| *option == action) {
                return Err(format!(
                    "illegal action at action {actions}: players={players} seed={seed} actor={actor} action={:?}",
                    action.to_value()
                ));
            }
            let vector = features::encode_features(&game, actor);
            if vector.len() != features::N_FEATURES
                || vector.iter().any(|v| !v.is_finite() || v.abs() > 1.0)
            {
                return Err(format!(
                    "invalid feature vector at action {actions}: len={}",
                    vector.len()
                ));
            }
            if encode_action_slots(&action.to_value())? != action {
                return Err(format!("action slot round-trip failed at action {actions}"));
            }
        }
        advance_session(session, &game, &action);
        game.apply_slots_for_ai(&action);
        seen_states.insert(game.state_key());
        let progress = game.board_key();
        if progress == last_board {
            no_progress += 1;
        } else {
            last_board = progress;
            no_progress = 0;
        }
        seen_boards.insert(progress);
        actions += 1;
    }
    let scores: Vec<i32> = (0..players as usize).map(|s| game.get_score(s)).collect();
    let vr: Vec<i32> = (0..players as usize).map(|s| game.get_vr(s)).collect();
    let mut ranks = vec![0usize; players as usize];
    if let Some(rows) = game
        .standings_json
        .get("rows")
        .and_then(|value| value.as_array())
    {
        for (index, row) in rows.iter().enumerate() {
            if let Some(seat) = row.get(1).and_then(|value| value.as_u64()) {
                if (seat as usize) < ranks.len() {
                    ranks[seat as usize] = index + 1;
                }
            }
        }
    }
    for (index, rank) in ranks.iter_mut().enumerate() {
        if *rank == 0 {
            *rank = index + 1;
        }
    }
    Ok(Outcome {
        seed,
        candidate_seat,
        winner: game.winner,
        actions,
        turns: game.turn,
        scores,
        vr,
        ranks,
    })
}

fn cmd_duel(args: &[String]) -> Result<(), String> {
    let players = parse_arg_u8(args, "--players", 2)?;
    let seed = parse_arg_u64(args, "--seed", 1)?;
    let candidate = Agent::parse(flag_value(args, "--a").unwrap_or("search:16"))?;
    let opponent = Agent::parse(flag_value(args, "--b").unwrap_or("heuristic"))?;
    let verify = has_flag(args, "--verify");
    let net_a = load_net_flag(args, "--net")?;
    let net_b = load_net_flag(args, "--net-b")?;
    let alpha_a = parse_arg_f64(args, "--alpha", if net_a.is_some() { 1.0 } else { 0.0 })?;
    let alpha_b = parse_arg_f64(args, "--alpha-b", if net_b.is_some() { 1.0 } else { 0.0 })?;
    let judge = load_judge_flag(args)?;
    let judge_flags = load_judge_flags(args)?;
    if !(2..=5).contains(&players) {
        return Err("--players must be 2..5".into());
    }
    let started = Instant::now();
    let out = play_game(
        players,
        seed,
        0,
        candidate,
        opponent,
        verify,
        net_a.as_ref(),
        alpha_a,
        net_b.as_ref(),
        alpha_b,
        judge.as_ref(),
        judge_flags,
    )?;
    println!(
        "duel seed={} players={} a={:?} b={:?} alpha={:.2} alpha_b={:.2} winner={:?} actions={} turns={} scores={:?} vr={:?} ranks={:?} elapsed={:.3}s",
        out.seed,
        players,
        candidate,
        opponent,
        alpha_a,
        alpha_b,
        out.winner,
        out.actions,
        out.turns,
        out.scores,
        out.vr,
        out.ranks,
        started.elapsed().as_secs_f64()
    );
    Ok(())
}

fn parse_players_list(text: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    for part in text.split(',') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        let players: u8 = part
            .parse()
            .map_err(|_| format!("invalid player count: {part}"))?;
        if !(2..=5).contains(&players) {
            return Err(format!("player count must be 2..5: {players}"));
        }
        out.push(players);
    }
    if out.is_empty() {
        return Err("no player counts supplied".into());
    }
    Ok(out)
}

struct Aggregate {
    games: usize,
    finished: usize,
    errors: Vec<String>,
    wins: usize,
    sum_score: f64,
    sum_opp: f64,
    sum_edge: f64,
    sum_edge_sq: f64,
    sum_rank: f64,
    sum_actions: f64,
}

impl Aggregate {
    fn new(game_count: usize) -> Self {
        Aggregate {
            games: game_count,
            finished: 0,
            errors: Vec::new(),
            wins: 0,
            sum_score: 0.0,
            sum_opp: 0.0,
            sum_edge: 0.0,
            sum_edge_sq: 0.0,
            sum_rank: 0.0,
            sum_actions: 0.0,
        }
    }

    fn add(&mut self, players: u8, out: Outcome) {
        self.finished += 1;
        let seat = out.candidate_seat;
        let won = out.winner == Some(seat);
        if won {
            self.wins += 1;
        }
        let candidate_score = out.scores[seat] as f64;
        let opp_sum: f64 = out
            .scores
            .iter()
            .enumerate()
            .filter(|(index, _)| *index != seat)
            .map(|(_, score)| *score as f64)
            .sum();
        let opp_avg = opp_sum / (players as f64 - 1.0);
        let edge = candidate_score - opp_avg;
        self.sum_score += candidate_score;
        self.sum_opp += opp_avg;
        self.sum_edge += edge;
        self.sum_edge_sq += edge * edge;
        self.sum_rank += out.ranks[seat] as f64;
        self.sum_actions += out.actions as f64;
    }

    fn print(&self, players: u8, elapsed_secs: f64) {
        if self.finished == 0 {
            println!(
                "players={players} games={} finished=0 errors={} elapsed={:.2}s",
                self.games,
                self.errors.len(),
                elapsed_secs
            );
            return;
        }
        let n = self.finished as f64;
        let mean_edge = self.sum_edge / n;
        let variance = if self.finished > 1 {
            ((self.sum_edge_sq - n * mean_edge * mean_edge) / (n - 1.0)).max(0.0)
        } else {
            0.0
        };
        let ci95 = 1.96 * variance.sqrt() / n.sqrt();
        println!(
            "players={players} games={} finished={} errors={} win_rate={:.1}% mean_rank={:.2} cand_score={:.2} opp_avg={:.2} score_edge={:+.2} ci95=±{:.2} avg_actions={:.1} elapsed={:.2}s games/sec={:.2}",
            self.games,
            self.finished,
            self.errors.len(),
            100.0 * self.wins as f64 / n,
            self.sum_rank / n,
            self.sum_score / n,
            self.sum_opp / n,
            mean_edge,
            ci95,
            self.sum_actions / n,
            elapsed_secs,
            self.finished as f64 / elapsed_secs.max(1e-9)
        );
        for error in self.errors.iter().take(3) {
            println!("  error: {error}");
        }
    }
}

fn run_ladder_for_players(
    players: u8,
    games: usize,
    seed_base: u64,
    candidate: Agent,
    opponent: Agent,
    threads: usize,
    verify: bool,
    net_a: Option<&Net>,
    alpha_a: f64,
    net_b: Option<&Net>,
    alpha_b: f64,
    judge: Option<&JudgeWeights>,
    judge_flags: JudgeFlags,
) -> Result<Aggregate, String> {
    let started = Instant::now();
    let next_game = AtomicUsize::new(0);
    let mut all: Vec<(u64, usize, Result<Outcome, String>)> = Vec::with_capacity(games);
    let thread_count = threads.max(1).min(games.max(1));
    thread::scope(|scope| {
        let mut handles = Vec::with_capacity(thread_count);
        for _ in 0..thread_count {
            let next_game = &next_game;
            handles.push(scope.spawn(move || {
                let mut local = Vec::new();
                loop {
                    let index = next_game.fetch_add(1, Ordering::Relaxed);
                    if index >= games {
                        break;
                    }
                    let seed = seed_base + (index as u64 / players as u64);
                    let seat = index % players as usize;
                    let result = play_game(
                        players,
                        seed,
                        seat,
                        candidate,
                        opponent,
                        verify,
                        net_a,
                        alpha_a,
                        net_b,
                        alpha_b,
                        judge,
                        judge_flags,
                    );
                    local.push((seed, seat, result));
                }
                local
            }));
        }
        for handle in handles {
            all.extend(handle.join().map_err(|_| "ladder worker panicked".to_string())?);
        }
        Ok::<(), String>(())
    })?;
    let mut aggregate = Aggregate::new(games);
    for (seed, seat, result) in all {
        match result {
            Ok(out) => aggregate.add(players, out),
            Err(error) => aggregate
                .errors
                .push(format!("seed={seed} seat={seat}: {error}")),
        }
    }
    let elapsed = started.elapsed().as_secs_f64();
    aggregate.print(players, elapsed);
    Ok(aggregate)
}

fn cmd_ladder(args: &[String]) -> Result<(), String> {
    let player_counts = parse_players_list(flag_value(args, "--players").unwrap_or("2,4"))?;
    let games = parse_arg_u64(args, "--games", 40)? as usize;
    let seed = parse_arg_u64(args, "--seed", 1000)?;
    let candidate = Agent::parse(flag_value(args, "--a").unwrap_or("search:16"))?;
    let opponent = Agent::parse(flag_value(args, "--b").unwrap_or("heuristic"))?;
    let default_threads = thread::available_parallelism()
        .map(|value| value.get())
        .unwrap_or(1);
    let threads = parse_arg_u64(args, "--threads", default_threads as u64)? as usize;
    let verify = has_flag(args, "--verify");
    let net_a = load_net_flag(args, "--net")?;
    let net_b = load_net_flag(args, "--net-b")?;
    let alpha_a = parse_arg_f64(args, "--alpha", if net_a.is_some() { 1.0 } else { 0.0 })?;
    let alpha_b = parse_arg_f64(args, "--alpha-b", if net_b.is_some() { 1.0 } else { 0.0 })?;
    let judge = load_judge_flag(args)?;
    let judge_flags = load_judge_flags(args)?;
    let mut failed = false;
    for players in player_counts {
        let aggregate = run_ladder_for_players(
            players,
            games,
            seed,
            candidate,
            opponent,
            threads,
            verify,
            net_a.as_ref(),
            alpha_a,
            net_b.as_ref(),
            alpha_b,
            judge.as_ref(),
            judge_flags,
        )?;
        if aggregate.finished == 0 || aggregate.errors.len() * 50 > aggregate.games {
            failed = true;
        }
    }
    if failed {
        return Err("one or more games failed".into());
    }
    Ok(())
}

fn generate_game(
    players: u8,
    seed: u64,
    game_index: u32,
    sims: u32,
    fast_sims: u32,
    full_prob: f64,
    net: Option<&Net>,
    alpha: f64,
    temperature: f64,
    temp_actions: usize,
    root_noise_alpha: f64,
    root_noise_mix: f64,
    league: Option<&League>,
) -> Result<Vec<ReplaySample>, String> {
    let mut game = Game::new(Config {
        players,
        seed,
        starting_options: Vec::new(),
        map_tiles: None,
        version: None,
    })?;
    let mut samples: Vec<ReplaySample> = Vec::new();
    let mut actions = 0usize;
    let mut seen_boards: HashSet<tgt_engine::state_hash::StateKey> = HashSet::new();
    seen_boards.insert(game.board_key());
    let mut last_board = game.board_key();
    let mut seen_states: HashSet<tgt_engine::state_hash::StateKey> = HashSet::new();
    seen_states.insert(game.state_key());
    let mut no_progress = 0usize;
    let player_count = players as usize;
    let seat_entries: Vec<Option<PoolEntry>> = match league {
        None => vec![None; player_count],
        Some(league) => {
            let learner_seats = if league.learner_seats == 0 {
                (player_count / 2).max(1)
            } else {
                league.learner_seats.min(player_count)
            };
            let rotation = game_index as usize % player_count;
            (0..player_count)
                .map(|seat| {
                    let is_learner =
                        is_learner_seat(seat, player_count, rotation, learner_seats);
                    if is_learner {
                        None
                    } else {
                        let mut rng = Rng::new(
                            seed ^ (game_index as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
                                ^ (seat as u64).wrapping_mul(0xD1B5_4A32_D192_ED03),
                        );
                        Some(league.entries[rng.range(league.entries.len())])
                    }
                })
                .collect()
        }
    };
    let mut shared_session = search::SearchSession::new();
    let mut seat_sessions: Vec<search::SearchSession> = if league.is_some() {
        (0..player_count)
            .map(|_| search::SearchSession::new())
            .collect()
    } else {
        Vec::new()
    };
    let mut stalled = false;
    while !game.over {
        if actions >= MAX_GEN_ACTIONS {
            stalled = true;
            break;
        }
        if actions >= MAX_ACTIONS {
            return Err(format!(
                "unfinished after {MAX_ACTIONS} actions: players={players} seed={seed} actor={:?} pending={:?}",
                game.current_actor(),
                game.pending
            ));
        }
        // Single-choice decisions are applied directly and never call the net
        // or enter training data.
        let legal = game.legal_action_slots();
        if legal.len() == 1 {
            let actor = game.current_actor().ok_or("no current actor")?;
            let action = legal[0];
            let session = if league.is_some() {
                &mut seat_sessions[actor]
            } else {
                &mut shared_session
            };
            advance_session(session, &game, &action);
            game.apply_slots_for_ai(&action);
            seen_states.insert(game.state_key());
            let progress = game.board_key();
            if progress == last_board {
                no_progress += 1;
            } else {
                last_board = progress;
                no_progress = 0;
            }
            seen_boards.insert(progress);
            actions += 1;
            continue;
        }
        let actor = game.current_actor().ok_or("no current actor")?;
        if no_progress > search::STALL_LIMIT {
            let action = search::choose_stall_escape(&game, actor, &seen_boards)
                .unwrap_or(game.ai_choose_slots(actor)?);
            game.apply_slots_for_ai(&action);
            seen_states.insert(game.state_key());
            let progress = game.board_key();
            if progress == last_board {
                no_progress += 1;
            } else {
                last_board = progress;
                no_progress = 0;
            }
            seen_boards.insert(progress);
            actions += 1;
            continue;
        }
        let move_seed = seed
            .wrapping_mul(0x9E37_79B9_7F4A_7C15)
            ^ (actions as u64).wrapping_mul(0xD1B5_4A32_D192_ED03)
            ^ (game_index as u64).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        let opponent = seat_entries[actor];
        let action = match opponent {
            Some(entry) if matches!(entry.choice, PoolChoice::Heuristic) => {
                game.ai_choose_slots(actor)?
            }
            _ => {
                let (seat_net, seat_alpha) = match opponent {
                    None => (net, alpha),
                    Some(entry) => match entry.choice {
                        PoolChoice::Heuristic => unreachable!(),
                        PoolChoice::Learner => (net, entry.alpha),
                        PoolChoice::External(index) => {
                            (league.map(|league| &league.nets[index]), entry.alpha)
                        }
                    },
                };
                let mut decision_rng = Rng::new(move_seed ^ 0x9E37_79B9_7F4A_7C15);
                let unit = (decision_rng.next_u64() >> 11) as f64 / (1u64 << 53) as f64;
                let full = fast_sims == 0 || unit < full_prob;
                let move_sims = if full { sims } else { fast_sims };
                let session = if league.is_some() {
                    &mut seat_sessions[actor]
                } else {
                    &mut shared_session
                };
                let noise_alpha = if opponent.is_none() && full {
                    root_noise_alpha
                } else {
                    0.0
                };
                let out = search::search_full_session_noisy(
                    session,
                    &game,
                    actor,
                    move_sims,
                    move_seed,
                    seat_net,
                    seat_alpha,
                    None,
                    noise_alpha,
                    root_noise_mix,
                )?;
                let mut chosen = if opponent.is_none() && temperature > 0.0 && actions < temp_actions {
                    search::sample_root_action(&out.root, &mut decision_rng, temperature)
                        .unwrap_or(out.action)
                } else {
                    out.action
                };
                let mut cycled = false;
                let mut next = game.clone();
                next.apply_slots_for_ai(&chosen);
                if seen_states.contains(&next.state_key()) {
                    let alternative =
                        search::pick_non_cycling(&game, &out.root, &seen_states, chosen);
                    if alternative != chosen {
                        chosen = alternative;
                        cycled = true;
                    }
                }
                if opponent.is_none() && full && !cycled {
                    let total_visits: u32 = out.root.iter().map(|(_, visits, _)| *visits).sum();
                    if total_visits > 0 && out.root.len() > 1 {
                        samples.push(ReplaySample {
                            game_index,
                            actor: actor as u8,
                            players,
                            actions: out.root.iter().map(|(action, _, _)| *action).collect(),
                            policy_target: out
                                .root
                                .iter()
                                .map(|(_, visits, _)| *visits as f32 / total_visits as f32)
                                .collect(),
                            features: features_v3::encode_features(&game, actor),
                            search_value: out.root_value,
                            value_target: [0.0; 5],
                        });
                    }
                }
                advance_session(session, &game, &chosen);
                chosen
            }
        };
        game.apply_slots_for_ai(&action);
        seen_states.insert(game.state_key());
        let progress = game.board_key();
        if progress == last_board {
            no_progress += 1;
        } else {
            last_board = progress;
            no_progress = 0;
        }
        seen_boards.insert(progress);
        actions += 1;
    }
    if stalled {
        let zero = vec![0.0f32; players as usize];
        for sample in &mut samples {
            sample.value_target =
                replay::relative_values(sample.actor as usize, players as usize, &zero);
        }
    } else {
        let absolute = replay::terminal_value_target(&game);
        for sample in &mut samples {
            sample.value_target =
                replay::relative_values(sample.actor as usize, players as usize, &absolute);
        }
    }
    Ok(samples)
}

fn cmd_gen(args: &[String]) -> Result<(), String> {
    let out_path = PathBuf::from(
        flag_value(args, "--out").ok_or("gen needs --out PATH")?,
    );
    let player_counts = parse_players_list(flag_value(args, "--players").unwrap_or("2,4,5"))?;
    let player_slice = player_counts.as_slice();
    let games = parse_arg_u64(args, "--games", 100)? as usize;
    let sims = parse_arg_u64(args, "--sims", 16)? as u32;
    let fast_sims = parse_arg_u64(args, "--fast-sims", 0)? as u32;
    let full_prob = parse_arg_f64(args, "--full-prob", 1.0)?;
    let seed = parse_arg_u64(args, "--seed", 1)?;
    let default_threads = thread::available_parallelism()
        .map(|value| value.get())
        .unwrap_or(1);
    let threads = parse_arg_u64(args, "--threads", default_threads as u64)? as usize;
    let net = load_net_opt(args)?;
    let alpha = parse_arg_f64(args, "--alpha", if net.is_some() { 1.0 } else { 0.0 })?;
    let league = League::from_args(args, net.as_ref(), alpha)?;
    let temperature = parse_arg_f64(args, "--temp", 1.0)?;
    let temp_actions = parse_arg_u64(args, "--temp-actions", 24)? as usize;
    // Off by default: at 64-sim teacher budgets Dirichlet root noise added
    // label noise and hurt paired strength; pass --root-dirichlet 0.3 --root-dirichlet-mix 0.25 to enable.
    let root_noise_alpha = parse_arg_f64(args, "--root-dirichlet", 0.0)?;
    let root_noise_mix = parse_arg_f64(args, "--root-dirichlet-mix", 0.25)?;
    let writer = Mutex::new(ReplayWriter::create(&out_path)?);
    let next_game = AtomicUsize::new(0);
    let started = Instant::now();
    let mut errors: Vec<String> = Vec::new();
    let mut finished = 0usize;
    let thread_count = threads.max(1).min(games.max(1));
    thread::scope(|scope| {
        let mut handles = Vec::with_capacity(thread_count);
        for _ in 0..thread_count {
            let next_game = &next_game;
            let writer = &writer;
            let net = net.as_ref();
            let league = league.as_ref();
            let player_counts = player_slice;
            let fast_sims = fast_sims;
            let full_prob = full_prob;
            handles.push(scope.spawn(move || {
                let mut local_errors: Vec<String> = Vec::new();
                let mut local_finished = 0usize;
                loop {
                    let index = next_game.fetch_add(1, Ordering::Relaxed);
                    if index >= games {
                        break;
                    }
                    let players = player_counts[index % player_counts.len()];
                    let game_seed = seed.wrapping_mul(1_000_003).wrapping_add((index / player_counts.len()) as u64);
                    let game_index = (index + 1) as u32;
                    match generate_game(
                        players,
                        game_seed,
                        game_index,
                        sims,
                        fast_sims,
                        full_prob,
                        net,
                        alpha,
                        temperature,
                        temp_actions,
                        root_noise_alpha,
                        root_noise_mix,
                        league,
                    ) {
                        Ok(samples) => {
                            let mut writer = writer.lock().unwrap();
                            for sample in &samples {
                                if let Err(error) = writer.write_sample(sample) {
                                    local_errors.push(error);
                                    break;
                                }
                            }
                            drop(writer);
                            local_finished += 1;
                        }
                        Err(error) => local_errors.push(format!(
                            "game {game_index} players={players} seed={game_seed}: {error}"
                        )),
                    }
                }
                (local_finished, local_errors)
            }));
        }
        for handle in handles {
            match handle.join() {
                Ok((local_finished, local_errors)) => {
                    finished += local_finished;
                    errors.extend(local_errors);
                }
                Err(_) => errors.push("gen worker panicked".into()),
            }
        }
    });
    let mut writer = writer.into_inner().map_err(|_| "gen writer poisoned".to_string())?;
    writer.flush()?;
    let elapsed = started.elapsed().as_secs_f64();
    println!(
        "gen games={} finished={} errors={} samples={} sims={} alpha={:.2} elapsed={:.2}s games/sec={:.2} samples/sec={:.1}",
        games,
        finished,
        errors.len(),
        writer.samples,
        sims,
        alpha,
        elapsed,
        finished as f64 / elapsed.max(1e-9),
        writer.samples as f64 / elapsed.max(1e-9)
    );
    for error in errors.iter().take(3) {
        eprintln!("gen error: {error}");
    }
    if finished == 0 || errors.len() * 100 > games {
        return Err("too many gen games failed".into());
    }
    if !errors.is_empty() {
        eprintln!(
            "gen warning: skipped {} failed game(s); training data contains finished games only",
            errors.len()
        );
    }
    Ok(())
}

struct RolloutStats {
    actions: usize,
    legal_ns: u64,
    apply_ns: u64,
    category_ns: [u64; 16],
    category_count: [u64; 16],
    hash: u64,
}

fn rollout_category(game: &Game) -> usize {
    match game.phase {
        tgt_engine::data::PHASE_FIRST_MON => 0,
        tgt_engine::data::PHASE_BID => 1,
        tgt_engine::data::PHASE_BUILD => match &game.pending {
            tgt_engine::model::Pending::None => 2,
            tgt_engine::model::Pending::Anyanwu => 3,
            tgt_engine::model::Pending::BuildMonument { .. } => 4,
            tgt_engine::model::Pending::Raise(ctx) => match ctx.step {
                tgt_engine::model::OfferStep::Start => 5,
                tgt_engine::model::OfferStep::SecondaryResource => 6,
                tgt_engine::model::OfferStep::PrimaryCraftsman => 7,
                tgt_engine::model::OfferStep::PrimaryResource => 8,
                tgt_engine::model::OfferStep::BetweenGoods => 9,
                tgt_engine::model::OfferStep::MoreMonuments => 10,
            },
            tgt_engine::model::Pending::PlaceCraftsmen => 11,
            tgt_engine::model::Pending::SetPrices { .. } => 12,
            tgt_engine::model::Pending::ChooseShamanResource { .. }
            | tgt_engine::model::Pending::PlaceShamanResource { .. }
            | tgt_engine::model::Pending::PlaceWater { .. } => 13,
        },
        _ => 14,
    }
}

fn rollout_game(players: u8, seed: u64) -> Result<RolloutStats, String> {
    let mut game = Game::new(Config {
        players,
        seed,
        starting_options: Vec::new(),
        map_tiles: None,
        version: None,
    })?;
    let mut rng = Rng::new(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15).wrapping_add(0x1234_5678));
    let mut actions = 0usize;
    let mut legal_ns = 0u64;
    let mut apply_ns = 0u64;
    let mut category_ns = [0u64; 16];
    let mut category_count = [0u64; 16];
    let mut hasher = DefaultHasher::new();
    while !game.over {
        if actions >= 6000 {
            return Err(format!("rollout unfinished: players={players} seed={seed}"));
        }
        let category = rollout_category(&game);
        let t0 = Instant::now();
        let opts = game.legal_action_slots();
        let legal_elapsed = t0.elapsed().as_nanos() as u64;
        legal_ns += legal_elapsed;
        category_ns[category] += legal_elapsed;
        category_count[category] += 1;
        if opts.is_empty() {
            return Err(format!("rollout dead end: players={players} seed={seed} step={actions}"));
        }
        let Some(action) = search::random_action_slots(&opts, &mut rng) else {
            return Err(format!("rollout dead end: players={players} seed={seed} step={actions}"));
        };
        action.flat_indices().hash(&mut hasher);
        let t1 = Instant::now();
        game.apply_slots_for_ai(&action);
        apply_ns += t1.elapsed().as_nanos() as u64;
        actions += 1;
    }
    game.over.hash(&mut hasher);
    game.winner.hash(&mut hasher);
    for seat in 0..players as usize {
        game.get_score(seat).hash(&mut hasher);
        game.get_vr(seat).hash(&mut hasher);
    }
    Ok(RolloutStats {
        actions,
        legal_ns,
        apply_ns,
        category_ns,
        category_count,
        hash: hasher.finish(),
    })
}

fn cmd_rollout(args: &[String]) -> Result<(), String> {
    let player_counts = parse_players_list(flag_value(args, "--players").unwrap_or("2,4"))?;
    let games = parse_arg_u64(args, "--games", 640)? as usize;
    let seed = parse_arg_u64(args, "--seed", 1)?;
    let default_threads = thread::available_parallelism()
        .map(|value| value.get())
        .unwrap_or(1);
    let threads = parse_arg_u64(args, "--threads", default_threads as u64)? as usize;
    let next_game = AtomicUsize::new(0);
    let started = Instant::now();
    let mut total_actions = 0usize;
    let mut total_legal_ns = 0u64;
    let mut total_apply_ns = 0u64;
    let mut total_category_ns = [0u64; 16];
    let mut total_category_count = [0u64; 16];
    let mut all_hashes: Vec<(usize, u64)> = Vec::with_capacity(games);
    let mut errors: Vec<String> = Vec::new();
    let mut finished_by_players = vec![0usize; player_counts.len()];
    let thread_count = threads.max(1).min(games.max(1));
    thread::scope(|scope| {
        let mut handles = Vec::with_capacity(thread_count);
        for _ in 0..thread_count {
            let next_game = &next_game;
            let player_counts = &player_counts;
            handles.push(scope.spawn(move || {
                let mut local_actions = 0usize;
                let mut local_legal_ns = 0u64;
                let mut local_apply_ns = 0u64;
                let mut local_cat_ns = [0u64; 16];
                let mut local_cat_count = [0u64; 16];
                let mut local_hashes: Vec<(usize, u64)> = Vec::new();
                let mut local_done = vec![0usize; player_counts.len()];
                let mut local_errors = Vec::new();
                loop {
                    let index = next_game.fetch_add(1, Ordering::Relaxed);
                    if index >= games {
                        break;
                    }
                    let pi = index % player_counts.len();
                    let players = player_counts[pi];
                    let game_seed = seed.wrapping_mul(1_000_003).wrapping_add((index / player_counts.len()) as u64);
                    match rollout_game(players, game_seed) {
                        Ok(stats) => {
                            local_hashes.push((index, stats.hash));
                            local_actions += stats.actions;
                            local_legal_ns += stats.legal_ns;
                            local_apply_ns += stats.apply_ns;
                            for c in 0..16 {
                                local_cat_ns[c] += stats.category_ns[c];
                                local_cat_count[c] += stats.category_count[c];
                            }
                            local_done[pi] += 1;
                        }
                        Err(error) => local_errors.push(error),
                    }
                }
                (local_actions, local_legal_ns, local_apply_ns, local_cat_ns, local_cat_count, local_hashes, local_done, local_errors)
            }));
        }
        for handle in handles {
            match handle.join() {
                Ok((actions, legal_ns, apply_ns, cat_ns, cat_count, hashes, done, errors_local)) => {
                    total_actions += actions;
                    total_legal_ns += legal_ns;
                    total_apply_ns += apply_ns;
                    all_hashes.extend(hashes);
                    for c in 0..16 {
                        total_category_ns[c] += cat_ns[c];
                        total_category_count[c] += cat_count[c];
                    }
                    for (slot, count) in done.into_iter().enumerate() {
                        finished_by_players[slot] += count;
                    }
                    errors.extend(errors_local);
                }
                Err(_) => errors.push("rollout worker panicked".into()),
            }
        }
    });
    let elapsed = started.elapsed().as_secs_f64();
    let finished: usize = finished_by_players.iter().sum();
    all_hashes.sort_by_key(|(index, _)| *index);
    let mut hash_builder = DefaultHasher::new();
    for (index, hash) in &all_hashes {
        index.hash(&mut hash_builder);
        hash.hash(&mut hash_builder);
    }
    let total_hash = hash_builder.finish();
    println!(
        "rollout games={} finished={} errors={} total_actions={} elapsed={:.2}s games/sec={:.1} actions/sec={:.0} legal_ns/action={:.0} apply_ns/action={:.0} hash={:016x}",
        games,
        finished,
        errors.len(),
        total_actions,
        elapsed,
        finished as f64 / elapsed.max(1e-9),
        total_actions as f64 / elapsed.max(1e-9),
        total_legal_ns as f64 / total_actions.max(1) as f64,
        total_apply_ns as f64 / total_actions.max(1) as f64,
        total_hash
    );
    let names = ["first_mon","bid","build_none","anyanwu","build_mon","raise_start","raise_sec_res","raise_pri_craft","raise_pri_res","raise_between","raise_more","place_craftsmen","set_prices","shaman_water","other","?"];
    for c in 0..15 {
        if total_category_count[c] > 0 {
            println!(
                "  legal[{:>16}] calls={} avg_ns={:.0} share={:.1}%",
                names[c],
                total_category_count[c],
                total_category_ns[c] as f64 / total_category_count[c] as f64,
                100.0 * total_category_ns[c] as f64 / total_legal_ns.max(1) as f64
            );
        }
    }
    for error in errors.iter().take(3) {
        eprintln!("rollout error: {error}");
    }
    if finished == 0 || errors.len() * 100 > games {
        return Err("too many rollout games failed".into());
    }
    Ok(())
}

fn cmd_infer(args: &[String]) -> Result<(), String> {
    let net_path = flag_value(args, "--net").ok_or("infer needs --net PATH")?;
    let replay_path = flag_value(args, "--replay").ok_or("infer needs --replay PATH")?;
    let index = parse_arg_u64(args, "--index", 0)? as usize;
    let net = Net::load(&PathBuf::from(net_path))?;
    let mut reader = replay::open_reader(&PathBuf::from(replay_path))?;
    let mut sample = None;
    for current in 0..=index {
        match reader.read_sample()? {
            Some(s) if current == index => {
                sample = Some(s);
                break;
            }
            Some(_) => {}
            None => return Err(format!("replay has fewer than {} samples", index + 1)),
        }
    }
    let sample = sample.ok_or_else(|| "no sample".to_string())?;
    let mut scratch = net.scratch();
    let value = net.value_only_into(&sample.features, &mut scratch);
    let action_logits = net.action_logits_into(&sample.features, &sample.actions, &mut scratch);
    println!(
        "{{\"value\": [{}], \"action_logits\": [{}]}}",
        value.0.iter().map(|v| format!("{v:.8}")).collect::<Vec<_>>().join(", "),
        action_logits
            .iter()
            .map(|v| format!("{v:.8}"))
            .collect::<Vec<_>>()
            .join(", ")
    );
    Ok(())
}

fn check_position_encoders(game: &Game) -> Result<(), String> {
    let actor = game
        .current_actor()
        .ok_or_else(|| "position has no actor".to_string())?;
    let mut vector = Vec::new();
    features::encode_features_into(game, actor, &mut vector);
    if vector.len() != features::N_FEATURES
        || vector.iter().any(|value| !value.is_finite() || value.abs() > 1.0)
    {
        return Err("feature vector check failed".into());
    }
    let vector3 = features_v3::encode_features(game, actor);
    if vector3.len() <= features_v3::GLOBAL_FEATURES
        || (vector3.len() - features_v3::GLOBAL_FEATURES) % features_v3::CELL_FEATURES != 0
        || vector3.iter().any(|value| !value.is_finite() || value.abs() > 1.0)
    {
        return Err("v3 feature vector check failed".into());
    }
    for action in game.legal_action_slots() {
        let json_value = action.to_value();
        let encoded = encode_action_slots(&json_value)?;
        if encoded != action
            || action.kind as usize >= ACTION_KINDS.len()
            || action.flat_indices().iter().any(|idx| *idx >= POLICY_PARAM_COUNT)
        {
            return Err(format!("invalid action slots for {json_value}"));
        }
    }
    Ok(())
}

fn cmd_smoke() -> Result<(), String> {
    if ACTION_KINDS.len() != 31 || POLICY_PARAM_COUNT == 0 {
        return Err("action schema constants are inconsistent".into());
    }
    for players in 2..=5u8 {
        let game = Game::new(Config {
            players,
            seed: 42,
            starting_options: Vec::new(),
            map_tiles: None,
            version: None,
        })?;
        check_position_encoders(&game)?;
    }
    let out = play_game(
        2,
        42,
        0,
        Agent::Heuristic,
        Agent::Heuristic,
        true,
        None,
        0.0,
        None,
        0.0,
        None,
        JudgeFlags::default(),
    )?;
    if out.winner.is_none() || out.actions == 0 {
        return Err("smoke game did not finish correctly".into());
    }
    let mut unique = BTreeSet::new();
    for name in ACTION_KINDS {
        if !unique.insert(name) {
            return Err("duplicate action kind names".into());
        }
    }
    if unique.len() != ACTION_KINDS.len() {
        return Err("action kind table mismatch".into());
    }
    println!(
        "smoke ok: features={} action_kinds={} policy_params={} sample_actions={}",
        features::N_FEATURES,
        ACTION_KINDS.len(),
        POLICY_PARAM_COUNT,
        out.actions
    );
    Ok(())
}


fn cmd_horizon(args: &[String]) -> Result<(), String> {
    let players = parse_arg_u8(args, "--players", 4)?;
    let games = parse_arg_u64(args, "--games", 8)? as usize;
    let actions_target = parse_arg_u64(args, "--actions", 80)? as usize;
    let sims = parse_arg_u64(args, "--sims", 512)? as u32;
    let seed = parse_arg_u64(args, "--seed", 1)?;
    let net = load_net_opt(args)?;
    let alpha = parse_arg_f64(args, "--alpha", if net.is_some() { 1.0 } else { 0.0 })?;
    let mut tested = 0usize;
    let mut reached = 0usize;
    let mut depth_sum = 0u64;
    let mut max_depth = 0u32;
    let mut elapsed_total = 0.0f64;
    for index in 0..games {
        let game_seed = seed.wrapping_mul(1_000_003).wrapping_add(index as u64);
        let mut game = Game::new(Config {
            players,
            seed: game_seed,
            starting_options: Vec::new(),
            map_tiles: None,
            version: None,
        })?;
        let mut actions = 0usize;
        while !game.over && actions < actions_target {
            let actor = game.current_actor().ok_or("no current actor")?;
            let legal = game.legal_action_slots();
            if legal.len() == 1 {
                game.apply_slots_for_ai(&legal[0]);
            } else {
                let choice = game.ai_choose_slots(actor)?;
                game.apply_slots_for_ai(&choice);
            }
            actions += 1;
        }
        if game.over {
            continue;
        }
        let Some(actor) = game.current_actor() else {
            continue;
        };
        if game.legal_action_slots().len() <= 1 {
            continue;
        }
        let mut session = search::SearchSession::new();
        let started = Instant::now();
        let out = search::search_full_session(
            &mut session,
            &game,
            actor,
            sims,
            game_seed ^ 0x9E37_79B9_7F4A_7C15,
            net.as_ref(),
            alpha,
        )?;
        elapsed_total += started.elapsed().as_secs_f64() * 1000.0;
        tested += 1;
        reached += usize::from(out.reached_end_turn);
        depth_sum += out.max_depth as u64;
        max_depth = max_depth.max(out.max_depth);
    }
    if tested == 0 {
        return Err("no positions tested".into());
    }
    println!(
        "{{\"players\": {}, \"positions\": {}, \"sims\": {}, \"avg_depth\": {:.2}, \"max_depth\": {}, \"reached_end_turn\": {:.3}, \"avg_ms\": {:.1}}}",
        players,
        tested,
        sims,
        depth_sum as f64 / tested as f64,
        max_depth,
        reached as f64 / tested as f64,
        elapsed_total / tested as f64
    );
    Ok(())
}

fn cmd_judge_default(args: &[String]) -> Result<(), String> {
    let text = JudgeWeights::default().to_json();
    match flag_value(args, "--out") {
        Some(path) => {
            std::fs::write(path, text).map_err(|e| format!("{path}: {e}"))?;
        }
        None => println!("{text}"),
    }
    Ok(())
}

fn usage() -> &'static str {
    "usage:\n  tgt_train smoke\n  tgt_train duel [--players N] [--seed S] [--a heuristic|random|judge|search:N|uct:N[:c]] [--b ...] [--net W] [--alpha F] [--net-b W] [--alpha-b F] [--judge FILE] [--judge-leaf F] [--judge-prior F] [--judge-rollout-steps N] [--verify]\n  tgt_train ladder [--players 2,4] [--games N] [--seed S] [--threads N] [--a ...] [--b ...] [--net W] [--alpha F] [--net-b W] [--alpha-b F] [--judge FILE] [--judge-leaf F] [--judge-prior F] [--judge-rollout-steps N] [--verify]\n  tgt_train gen --out FILE [--games N] [--players 2,4,5] [--sims N] [--fast-sims N] [--full-prob F] [--seed S] [--threads N] [--net W] [--alpha F] [--temp F] [--temp-actions N] [--pool self,heur,PATH[=alpha],...] [--learner-seats N]\n  tgt_train horizon [--players N] [--games N] [--actions N] [--sims N] [--seed S] [--net W] [--alpha F]\n  tgt_train rollout [--games N] [--players 2,4] [--threads N]\n  tgt_train infer --net W --replay FILE [--index N]\n  tgt_train judge-default [--out FILE]"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pool_specs_parse_and_learner_seats_rotate() {
        assert_eq!(
            parse_pool("self, heur, runs/best.bin=0.4").unwrap(),
            vec![
                PoolSpec::SelfNet { alpha: None },
                PoolSpec::Heuristic,
                PoolSpec::Net {
                    path: "runs/best.bin".to_string(),
                    alpha: Some(0.4)
                },
            ]
        );
        assert!(parse_pool("self=1.5").is_err());
        assert!(parse_pool("self,").is_err());
        for rotation in 0..4 {
            let learners: Vec<usize> = (0..4)
                .filter(|&seat| is_learner_seat(seat, 4, rotation, 2))
                .collect();
            assert_eq!(learners.len(), 2, "rotation {rotation}: {learners:?}");
        }
        assert_eq!(
            (0..4)
                .filter(|&seat| is_learner_seat(seat, 4, 1, 2))
                .collect::<Vec<_>>(),
            vec![1, 2]
        );
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = args.first() else {
        eprintln!("{}", usage());
        std::process::exit(2);
    };
    let rest = &args[1..];
    let result = match command.as_str() {
        "smoke" => cmd_smoke(),
        "duel" => cmd_duel(rest),
        "ladder" => cmd_ladder(rest),
        "gen" => cmd_gen(rest),
        "horizon" => cmd_horizon(rest),
        "rollout" => cmd_rollout(rest),
        "infer" => cmd_infer(rest),
        "judge-default" => cmd_judge_default(rest),
        "-h" | "--help" | "help" => {
            println!("{}", usage());
            Ok(())
        }
        other => Err(format!("unknown command: {other}\n{}", usage())),
    };
    if let Err(error) = result {
        eprintln!("error: {error}");
        std::process::exit(1);
    }
}
