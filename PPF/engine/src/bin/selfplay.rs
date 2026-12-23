//! Self-play data and evaluation games for `train/az.py`.
//!
//!   selfplay play --out F --games N [--first N] [--weights W] [--players 2,3,4,5]
//!            [--threads T] [--seed S] [--full-sims N] [--fast-sims N] [--mix-pct M] [--worlds K]
//!            [--gamma-permille G]  (value discount per step, default 999; 1000 = off)
//!   selfplay eval --weights W [--vs W2] --games N [--players P] [--sims N]
//!            [--mix-pct M] [--worlds K] [--threads T] [--seed S] [--vs-sims N] [--vs-mix-pct M]
//!            [--standing-pct S] [--vs-standing-pct S]  (weight of `State::standing` in the search, default 0)
//!   selfplay trace --weights W [--players P] [--sims N] [--seed S] [--mix-pct M]  (one game, every choice printed)
//!   selfplay infer --weights W --input F
//!            (F: per position u32 players, u32 n, u32 slots[n], f32 obs[];
//!             prints one JSON line {"value", "logits"} per position)
//!
//! Without --weights, play uses uniform priors and random-rollout values.
//! Every game draws its modules (Nation Building, Badal, Wazirs, Khyber
//! Knives) from its seed. eval without --vs plays against rollout search.
//! eval plays each of N setups once per seat of the candidate and prints
//! {"games", "share", "fair", "ci95"}: the candidate's mean win share per
//! setup with a 95% interval; fair is 1 / players. "blocks" is [blocked, turns]
//! for the candidate, then for the other seats: turns begun behind a rival who
//! led more regimes (`State::threats`), and those that left that rival fewer.
//! "turns" and "lead_changes" are [mean, 95% interval] per finished game; the
//! lead changes when another seat becomes the only one leading the most regimes.

use ppf_engine::az::{self, Params, Search};
use ppf_engine::net::Net;
use ppf_engine::state::rl::{MAX_STEPS, OBSERVATION_SIZE};
use ppf_engine::state::{Config, State};
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mode = args.get(1).map(String::as_str).unwrap_or("");
    let mut opt: HashMap<String, String> = HashMap::new();
    for kv in args[2.min(args.len())..].chunks(2) {
        let [k, v] = kv else { die("options come in --key value pairs") };
        let Some(k) = k.strip_prefix("--") else { die(&format!("bad option {k}")) };
        opt.insert(k.to_string(), v.clone());
    }
    let num = |k: &str, d: u64| {
        opt.get(k).map_or(d, |v| v.parse().unwrap_or_else(|_| die(&format!("--{k} must be a number"))))
    };
    let threads = num("threads", std::thread::available_parallelism().map_or(8, |n| n.get() as u64)) as usize;
    let games = num("games", 64) as u32;
    let seed = num("seed", 1);
    let load = |k: &str| opt.get(k).map(|p| Net::load(p).unwrap_or_else(|e| die(&e)));
    let params = Params {
        full_sims: num("full-sims", 400) as u32,
        fast_sims: num("fast-sims", 80) as u32,
        rollout_mix: num("mix-pct", 0) as f32 / 100.0,
        c_puct: num("c-puct-pct", 150) as f32 / 100.0,
        worlds: num("worlds", 4) as u32,
        gamma: num("gamma-permille", 999) as f32 / 1000.0,
        ..Params::default()
    };
    match mode {
        "play" => {
            let out = opt.get("out").unwrap_or_else(|| die("play needs --out"));
            let players: Vec<u8> = opt
                .get("players")
                .map_or("2,3,4,5", String::as_str)
                .split(',')
                .map(|p| p.parse().ok().filter(|n| (2..=5).contains(n)).unwrap_or_else(|| die("--players: list of 2..5")))
                .collect();
            play(load("weights").as_ref(), out, num("first", 0) as u32, games, &players, threads, seed, &params);
        }
        "eval" => {
            let net = load("weights").unwrap_or_else(|| die("eval needs --weights"));
            let players = num("players", 2) as u8;
            if !(2..=5).contains(&players) {
                die("--players: 2..5");
            }
            let vs = load("vs");
            let sims = num("sims", 400) as u32;
            // The other seats may search more or less, or blend rollouts differently.
            let vs_side = (num("vs-sims", sims as u64) as u32, num("vs-mix-pct", (params.rollout_mix * 100.0) as u64) as f32 / 100.0);
            let standing = [num("standing-pct", 0), num("vs-standing-pct", 0)].map(|w| w as f32 / 100.0);
            eval(&net, vs.as_ref(), games, players, sims, vs_side, standing, &params, threads, seed);
        }
        "infer" => {
            let net = load("weights").unwrap_or_else(|| die("infer needs --weights"));
            let input = opt.get("input").unwrap_or_else(|| die("infer needs --input"));
            infer(&net, input);
        }
        "trace" => {
            let net = load("weights").unwrap_or_else(|| die("trace needs --weights"));
            trace(&net, num("players", 3) as u8, num("sims", 400) as u32, &params, seed);
        }
        _ => die("usage: selfplay play|eval|infer|trace --key value ... (see source header)"),
    }
}

/// One game, the net in every seat, every real choice printed: who, state,
/// the move, the top searched moves and the search's win estimate per seat.
fn trace(net: &Net, players: u8, sims: u32, params: &Params, seed: u64) {
    let config = config(players, seed);
    println!("{config:?}");
    let mut s = State::new_ai(config).expect("trace config");
    let mut search = Search::new(Some(net), seed);
    search.rollout_mix = params.rollout_mix;
    search.gamma = params.gamma;
    let mut seen = std::collections::HashSet::from([s.state_hash()]);
    let mut logged = 0;
    let n = players as usize;
    for step in 0..MAX_STEPS {
        if s.over {
            break;
        }
        let legal = s.legal_actions();
        let p = s.decision.player;
        let a = if legal.len() == 1 {
            legal[0]
        } else {
            let (visits, value) = search.decide(&s, sims, params, false);
            let total: u32 = visits.iter().map(|v| v.1).sum::<u32>().max(1);
            let mut top = visits.clone();
            top.sort_by_key(|v| std::cmp::Reverse(v.1));
            let top: Vec<String> = top.iter().take(3).map(|(a, k)| format!("{}={}%", describe(&s, *a), 100 * k / total)).collect();
            let a = az::choose(&s, &visits, None, &seen);
            println!(
                "{step:4} P{p} {:?} vp {:?} rs {:?} | {} | top {} | win {:.2?}",
                s.decision.kind, &s.vp[..n], &s.rupees[..n], describe(&s, a), top.join(" "), &value[..n]
            );
            a
        };
        s.apply_legal(a);
        seen.insert(s.state_hash());
        logged = logged.min(s.events.len()); // the engine clears its log between turns
        for e in &s.events[logged..] {
            println!("       . {e}");
        }
        logged = s.events.len();
    }
    println!("end over={} winner={:?} reason={:?} vp {:?}", s.over, s.winner, s.end_reason, &s.vp[..n]);
}

/// An action with card names and market prices spelled out.
fn describe(s: &State, a: ppf_engine::action::Action) -> String {
    use ppf_engine::action::Action;
    use ppf_engine::cards::is_topple;
    let name = |id: u8| if is_topple(id) { "Topple" } else { ppf_engine::cards::card(id).name };
    match a {
        Action::Purchase { row, col } => match s.market[row as usize][col as usize] {
            Some(id) => format!("Buy[{} ${col} +{}r]", name(id), s.market_rupees[row as usize][col as usize]),
            None => format!("{a:?}"),
        },
        Action::Card(id) => format!("Card[{}]", name(id)),
        Action::Play { card: id, side } => format!("Play[{} {side:?}]", name(id)),
        _ => format!("{a:?}"),
    }
}

fn die(msg: &str) -> ! {
    eprintln!("selfplay: {msg}");
    std::process::exit(2);
}

fn infer(net: &Net, input: &str) {
    let bytes = std::fs::read(input).unwrap_or_else(|e| die(&format!("{input}: {e}")));
    let words: Vec<u32> = bytes.as_chunks::<4>().0.iter().map(|&c| u32::from_le_bytes(c)).collect();
    let mut at = 0;
    let mut logits = Vec::new();
    while at < words.len() {
        let (players, n) = (words[at] as usize, words[at + 1] as usize);
        let slots: Vec<usize> = words[at + 2..at + 2 + n].iter().map(|&w| w as usize).collect();
        at += 2 + n;
        let obs: Vec<f32> = words[at..at + OBSERVATION_SIZE].iter().map(|&w| f32::from_bits(w)).collect();
        at += OBSERVATION_SIZE;
        let value = net.eval(&obs, &slots, players, &mut logits);
        println!("{{\"value\": {value:?}, \"logits\": {logits:?}}}");
    }
}

/// Modules come from the seed, so every combination is trained on.
fn config(players: u8, seed: u64) -> Config {
    let m = (seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 60) as u8;
    Config {
        players,
        seed,
        // Khyber Knives is the full expansion: it brings Nation Building and Wazirs.
        nation_building: m & 9 != 0,
        badal: m & 2 != 0,
        wazirs: m & 12 != 0,
        khyber_knives: m & 8 != 0,
        open_hands: false,
    }
}

/// Games `first..games`: `--first N --games N+1` replays game N alone.
#[allow(clippy::too_many_arguments)]
fn play(net: Option<&Net>, out: &str, first: u32, games: u32, players: &[u8], threads: usize, seed: u64, params: &Params) {
    let next = AtomicU32::new(first);
    let samples = Mutex::new(Vec::new());
    let failed = Mutex::new(Vec::new());
    let stalled = Mutex::new(Vec::new());
    let lengths = Mutex::new(Vec::new());
    let t = Instant::now();
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| {
                loop {
                    let g = next.fetch_add(1, Relaxed);
                    if g >= games {
                        break;
                    }
                    let game_seed = seed.wrapping_mul(1_000_003).wrapping_add(g as u64);
                    let p = players[g as usize % players.len()];
                    // An engine bug in one game must not end a night's run: skip the game,
                    // report how to replay it, count it.
                    let game = || az::self_play(net, config(p, game_seed), params, game_seed ^ 0xA5A5);
                    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(game)) {
                        Ok((s, end, steps)) => {
                            if !end.over {
                                stalled.lock().unwrap().push(g);
                            }
                            samples.lock().unwrap().extend(s);
                            lengths.lock().unwrap().push(steps);
                        }
                        Err(_) => {
                            eprintln!("selfplay: game {g} failed; replay: the same play command with --first {g} --games {}", g + 1);
                            failed.lock().unwrap().push(g);
                        }
                    }
                }
            });
        }
    });
    let samples = samples.into_inner().unwrap();
    let mut lengths = lengths.into_inner().unwrap();
    lengths.sort();
    let median = lengths.get(lengths.len() / 2).copied().unwrap_or(0);
    let longest = lengths.last().copied().unwrap_or(0);
    az::write_samples(out, &samples).unwrap_or_else(|e| die(&format!("{out}: {e}")));
    println!(
        "{{\"games\": {games}, \"failed_games\": {:?}, \"stalled_games\": {:?}, \"steps_median\": {}, \"steps_max\": {}, \"samples\": {}, \"seconds\": {:.1}}}",
        failed.into_inner().unwrap(),
        stalled.into_inner().unwrap(),
        median,
        longest,
        samples.len(),
        t.elapsed().as_secs_f64()
    );
}

/// `net` against `other` (or rollout search) at `sims` per decision, best
/// move, no noise. Each setup is played once with `net` in every seat.
#[allow(clippy::too_many_arguments)]
fn eval(net: &Net, other: Option<&Net>, setups: u32, players: u8, sims: u32, (vs_sims, vs_mix): (u32, f32), standing: [f32; 2], params: &Params, threads: usize, seed: u64) {
    let next = AtomicU32::new(0);
    let shares = Mutex::new(vec![0f64; setups as usize]);
    let failed = Mutex::new(Vec::new());
    let stalled = Mutex::new(Vec::new());
    let lengths = Mutex::new(Vec::new());
    let blocks = Mutex::new([[0u32; 2]; 2]);
    let contest = Mutex::new([Vec::new(), Vec::new()]); // turns, lead changes per finished game
    let total = setups * players as u32;
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| {
                loop {
                    let g = next.fetch_add(1, Relaxed);
                    if g >= total {
                        break;
                    }
                    let (setup, seat) = (g / players as u32, (g % players as u32) as u8);
                    // Step 2: `State::new` sets the seed's low bit, so 2k and 2k+1 deal the same game.
                    let game_seed = seed.wrapping_mul(7_919).wrapping_add(2 * setup as u64);
                    // Same as play: a failing game is reported and skipped (its setup scores 0 for it).
                    // A game reaching MAX_STEPS is a stall (nobody drives it to an end): skipped too, listed apart.
                    let game = || {
                    let mut s = State::new_ai(config(players, game_seed)).expect("eval config");
                    let mut searches: Vec<Search> = (0..players)
                        .map(|p| {
                            let mut x = Search::new(if p == seat { Some(net) } else { other }, game_seed + 31 * p as u64 + g as u64);
                            x.rollout_mix = if p == seat { params.rollout_mix } else { vs_mix };
                            x.gamma = params.gamma;
                            x.standing_weight = standing[usize::from(p != seat)];
                            x
                        })
                        .collect();
                    let mut last = std::collections::VecDeque::new();
                    let mut seen = std::collections::HashSet::from([s.state_hash()]);
                    let mut steps = 0;
                    let mut turn = (s.current_player(), s.threats());
                    let (mut turns, mut lead_changes, mut lead) = (0, 0, None);
                    while !s.over {
                        steps += 1;
                        if steps > MAX_STEPS {
                            eprintln!("selfplay: eval game {g} stalled; {}; last moves {last:?}", s.stall_report());
                            return (None, steps);
                        }
                        let legal = s.legal_actions();
                        let a = if legal.len() == 1 {
                            legal[0]
                        } else {
                            let mover = s.decision.player;
                            let n = if mover == seat { sims } else { vs_sims };
                            let (visits, _) = searches[mover as usize].decide(&s, n, params, false);
                            az::choose(&s, &visits, None, &seen)
                        };
                        last.push_back((s.decision.player, a));
                        if last.len() > 40 {
                            last.pop_front();
                        }
                        s.apply_legal(a);
                        seen.insert(s.state_hash());
                        if !s.over && s.current_player() != turn.0 {
                            let (p, before) = turn;
                            let now = s.threats();
                            let leader = (0..players as usize).max_by_key(|&q| before[q]).unwrap();
                            if before[leader] > before[p as usize] {
                                let mut b = blocks.lock().unwrap();
                                let b = &mut b[usize::from(p != seat)];
                                b[0] += u32::from(now[leader] < before[leader]);
                                b[1] += 1;
                            }
                            turn = (s.current_player(), now);
                            turns += 1;
                            let top = *now.iter().max().unwrap();
                            if top > 0 && now.iter().filter(|&&n| n == top).count() == 1 {
                                let new = now.iter().position(|&n| n == top);
                                lead_changes += u32::from(lead.is_some() && lead != new);
                                lead = new;
                            }
                        }
                    }
                    let mut c = contest.lock().unwrap();
                    c[0].push(f64::from(turns));
                    c[1].push(f64::from(lead_changes));
                    (Some(s.outcome()[seat as usize] as f64 / players as f64), steps)
                    };
                    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(game)) {
                        Ok((share, steps)) => {
                            lengths.lock().unwrap().push(steps);
                            match share {
                                Some(x) => shares.lock().unwrap()[setup as usize] += x,
                                None => stalled.lock().unwrap().push(g),
                            }
                        }
                        Err(_) => {
                            eprintln!("selfplay: eval game {g} failed; replay: eval --seed {seed} --players {players}");
                            failed.lock().unwrap().push(g);
                        }
                    }
                }
            });
        }
    });
    let mut lengths = lengths.into_inner().unwrap();
    lengths.sort();
    let x = shares.into_inner().unwrap();
    let n = x.len() as f64;
    let mean = x.iter().sum::<f64>() / n;
    let var = x.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / (n - 1.0).max(1.0);
    let [turns, lead_changes] = contest.into_inner().unwrap().map(|v| {
        let n = (v.len() as f64).max(1.0);
        let mean = v.iter().sum::<f64>() / n;
        let var = v.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / (n - 1.0).max(1.0);
        [mean, 1.96 * (var / n).sqrt()].map(|x| (x * 100.0).round() / 100.0)
    });
    println!(
        "{{\"games\": {total}, \"failed_games\": {:?}, \"stalled_games\": {:?}, \"steps_median\": {}, \"share\": {mean:.4}, \"fair\": {:.4}, \"ci95\": {:.4}, \"blocks\": {:?}, \"turns\": {turns:?}, \"lead_changes\": {lead_changes:?}}}",
        failed.into_inner().unwrap(),
        stalled.into_inner().unwrap(),
        lengths.get(lengths.len() / 2).copied().unwrap_or(0),
        1.0 / players as f64,
        1.96 * (var / n).sqrt(),
        blocks.into_inner().unwrap()
    );
}
