//! Simple BOB-style PUCT search with a reusable tree.
//!
//! One PUCT tree per game, re-rooted to the searched child after each move
//! (reset when the state or net does not match). All legal actions stay in
//! the tree. Network priors and leaf values come from TGTN v6 (v3 observation),
//! v5 (v2 observation) or legacy v1-v4/v1; without a network it falls back to
//! heuristic priors and values. Single-legal-action decisions return directly
//! without calling the network or running simulations. One real horizon line
//! is included in the simulation budget and backed up through the tree.
use crate::action_codec::{
    ActionSlots, KIND_BID, KIND_BID_AJA, KIND_CANCEL_PLACE_CRAFTSMEN, KIND_CANCEL_RAISE,
    KIND_CONFIRM_PLACEMENTS, KIND_CONFIRM_PRICES, KIND_END_TURN, KIND_FINISH_ANYANWU,
    KIND_FINISH_BUILD_MONUMENT, KIND_FINISH_RAISE,
};
use crate::state_hash::StateKey;
use std::collections::HashSet;
use crate::features;
use crate::features_v2;
use crate::features_v3;
use crate::model::*;
use crate::nn::{softmax, Net, NetScratch};
use serde_json::{json, Value};

const C_PUCT: f64 = 1.5;
const FPU_REDUCTION: f64 = 0.10;
const MAX_TREE_NODES: usize = 1 << 20;

#[cfg(all(target_arch = "wasm32", feature = "wasm"))]
#[wasm_bindgen::prelude::wasm_bindgen]
extern "C" {
    #[wasm_bindgen::prelude::wasm_bindgen(js_namespace = performance, js_name = now)]
    fn performance_now() -> f64;
}

fn clock_ms() -> f64 {
    #[cfg(all(target_arch = "wasm32", feature = "wasm"))]
    {
        performance_now()
    }
    #[cfg(not(all(target_arch = "wasm32", feature = "wasm")))]
    {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs_f64() * 1000.0)
            .unwrap_or(0.0)
    }
}

pub struct SearchResult {
    pub action: Value,
    pub root: Vec<(Value, u32, f64)>,
}

pub struct SearchOutput {
    pub action: ActionSlots,
    pub root: Vec<(ActionSlots, u32, f64)>,
    /// Visit-weighted root value, actor-relative seats, centered in [-1, 1].
    pub root_value: [f32; 5],
    /// Deepest expanded action path in this decision's tree.
    pub max_depth: u32,
    /// Whether any searched line crossed the current player's end_turn action.
    pub reached_end_turn: bool,
}

/// Persistent PUCT tree reused across moves (BOB/LBR style).
pub struct SearchSession {
    nodes: Vec<Node>,
    root: usize,
    root_key: Option<StateKey>,
}

impl Default for SearchSession {
    fn default() -> Self {
        SearchSession::new()
    }
}

impl SearchSession {
    pub fn new() -> Self {
        SearchSession {
            nodes: Vec::new(),
            root: 0,
            root_key: None,
        }
    }

    pub fn reset(&mut self) {
        self.nodes.clear();
        self.root = 0;
        self.root_key = None;
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// Re-root to the searched child after `action` is applied. The next
    /// search only reuses the tree when `next_state_key` matches.
    pub fn advance(&mut self, action: &ActionSlots, next_state_key: StateKey) -> bool {
        if self.nodes.is_empty() || self.root >= self.nodes.len() {
            self.reset();
            return false;
        }
        let node = &self.nodes[self.root];
        if !node.expanded {
            self.reset();
            return false;
        }
        let first = node.first_child as usize;
        let count = node.child_count as usize;
        for child in first..first.saturating_add(count) {
            if self.nodes[child].action == *action {
                self.root = child;
                self.root_key = Some(next_state_key);
                return true;
            }
        }
        self.reset();
        false
    }
}

#[derive(Clone, Copy, Default)]
pub struct SearchTuning<'a> {
    pub judge: Option<&'a crate::ai::JudgeWeights>,
    pub judge_leaf_mix: f64,
    pub judge_prior_mix: f64,
}

struct Context<'a> {
    net: Option<&'a Net>,
    use_net: bool,
    scratch: Option<NetScratch>,
    root_noise_alpha: f64,
    root_noise_mix: f64,
    judge: Option<&'a crate::ai::JudgeWeights>,
    judge_leaf_mix: f64,
    judge_prior_mix: f64,
    rng: Rng,
}

impl<'a> Context<'a> {
    fn reuse(&mut self, game: &Game, actor: usize, out: &mut Vec<f32>) {
        out.clear();
        if let Some(net) = self.net {
            match net.feature_version() {
                3 => out.extend_from_slice(&features_v3::encode_features(game, actor)),
                2 => out.extend_from_slice(&features_v2::encode_features(game, actor)),
                _ => features::encode_features_into(game, actor, out),
            }
        }
    }
}

struct Node {
    action: ActionSlots,
    player: usize,
    prior: f64,
    visits: u32,
    value_sum: [f64; 5],
    expanded: bool,
    first_child: u32,
    child_count: u32,
}

impl Node {
    fn new(action: ActionSlots, player: usize, prior: f64) -> Self {
        Node {
            action,
            player,
            prior,
            visits: 0,
            value_sum: [0.0; 5],
            expanded: false,
            first_child: 0,
            child_count: 0,
        }
    }
}

fn next_unit(rng: &mut Rng) -> f64 {
    (rng.next_u64() >> 11) as f64 / (1u64 << 53) as f64
}

fn next_normal(rng: &mut Rng) -> f64 {
    let u1 = next_unit(rng).max(1e-12);
    let u2 = next_unit(rng);
    (-2.0 * u1.ln()).sqrt() * (std::f64::consts::TAU * u2).cos()
}

fn sample_gamma(rng: &mut Rng, alpha: f64) -> f64 {
    let alpha = alpha.max(0.05);
    if alpha < 1.0 {
        let u = next_unit(rng).max(1e-12);
        return sample_gamma(rng, alpha + 1.0) * u.powf(1.0 / alpha);
    }
    let d = alpha - 1.0 / 3.0;
    let c = 1.0 / (9.0 * d).sqrt();
    loop {
        let x = next_normal(rng);
        let v = (1.0 + c * x).powi(3);
        if v <= 0.0 {
            continue;
        }
        let u = next_unit(rng);
        let x2 = x * x;
        if u < 1.0 - 0.0331 * x2 * x2
            || u.max(1e-12).ln() < 0.5 * x2 + d * (1.0 - v + v.ln())
        {
            return d * v;
        }
    }
}

fn mix_root_dirichlet(priors: &mut [f64], alpha: f64, mix: f64, rng: &mut Rng) {
    if priors.len() <= 1 || mix <= 0.0 || alpha <= 0.0 {
        return;
    }
    let mut noise = Vec::with_capacity(priors.len());
    let mut total = 0.0;
    for _ in 0..priors.len() {
        let value = sample_gamma(rng, alpha);
        noise.push(value);
        total += value;
    }
    if total <= 0.0 {
        return;
    }
    for (prior, value) in priors.iter_mut().zip(noise) {
        *prior = (1.0 - mix) * *prior + mix * (value / total);
    }
}

fn terminal_utility(game: &Game) -> [f64; 5] {
    let n = game.players.len();
    let mut out = [0.5; 5];
    if n == 0 {
        return out;
    }
    if let Some(rows) = game.standings_json.get("rows").and_then(|r| r.as_array()) {
        let count = rows.len();
        for (rank, row) in rows.iter().enumerate() {
            if let Some(seat) = row.get(1).and_then(|v| v.as_u64()) {
                if (seat as usize) < n {
                    out[seat as usize] = if count <= 1 {
                        1.0
                    } else {
                        1.0 - rank as f64 / (count - 1) as f64
                    };
                }
            }
        }
        return out;
    }
    if let Some(winner) = game.winner {
        out = [0.0; 5];
        if winner < n {
            out[winner] = 1.0;
        }
        return out;
    }
    out
}

fn heuristic_utility_with(game: &Game, judge: Option<&crate::ai::JudgeWeights>) -> [f64; 5] {
    let mut out = [0.5; 5];
    if game.over {
        return terminal_utility(game);
    }
    let values = match judge {
        Some(weights) => game.evaluate_all_with(weights),
        None => game.evaluate_all(),
    };
    for (seat, value) in values.into_iter().enumerate().take(5) {
        out[seat] = 0.5 + 0.5 * (value / 120.0).tanh();
    }
    out
}

fn leaf_values(state: &Game, ctx: &mut Context) -> [f64; 5] {
    let n = state.players.len();
    if state.over || !ctx.use_net {
        return if state.over {
            terminal_utility(state)
        } else {
            heuristic_utility_with(state, ctx.judge)
        };
    }
    let Some(net) = ctx.net else {
        return heuristic_utility_with(state, ctx.judge);
    };
    let Some(actor) = state.current_actor() else {
        return terminal_utility(state);
    };
    let mut feats = Vec::new();
    ctx.reuse(state, actor, &mut feats);
    let Some(scratch) = ctx.scratch.as_mut() else {
        return heuristic_utility_with(state, ctx.judge);
    };
    let value = net.value_only_into(&feats, scratch).0;
    let mut out = [0.5; 5];
    if net.is_softmax_value() {
        let active = n.min(5);
        let probs = softmax(&value[..active]);
        for offset in 0..active {
            let seat = (actor + offset) % n;
            out[seat] = probs[offset].clamp(0.0, 1.0);
        }
    } else {
        for offset in 0..n.min(5) {
            let seat = (actor + offset) % n;
            out[seat] = (0.5 + 0.5 * value[offset].clamp(-1.0, 1.0)) as f64;
        }
    }
    let mix = if ctx.judge.is_some() {
        ctx.judge_leaf_mix.clamp(0.0, 1.0)
    } else {
        0.0
    };
    if mix > 0.0 {
        let judge_values = heuristic_utility_with(state, ctx.judge);
        for index in 0..5 {
            out[index] = (1.0 - mix) * out[index] + mix * judge_values[index];
        }
    }
    out
}

fn score_priors(
    state: &Game,
    actor: usize,
    actions: &[ActionSlots],
    judge: Option<&crate::ai::JudgeWeights>,
) -> Vec<f64> {
    let mut scores = Vec::with_capacity(actions.len());
    for option in actions {
        let mut next = state.clone();
        next.apply_slots_for_ai(option);
        let score = match judge {
            Some(weights) => {
                next.evaluate_for_with(actor, weights)
                    + crate::ai::action_bias_with(option, weights)
            }
            None => next.evaluate_for(actor) + crate::ai::action_bias(option),
        };
        scores.push(score);
    }
    let max_score = scores.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let temperature = if matches!(state.pending, Pending::SetPrices { .. }) {
        1.0
    } else {
        45.0
    };
    let weights: Vec<f64> = scores
        .iter()
        .map(|score| ((score - max_score) / temperature).exp().max(1e-9))
        .collect();
    let total: f64 = weights.iter().sum::<f64>().max(1e-9);
    weights.into_iter().map(|w| w / total).collect()
}

fn priors_for(
    state: &Game,
    actor: usize,
    actions: &[ActionSlots],
    is_root: bool,
    ctx: &mut Context,
) -> Vec<f64> {
    if actions.len() == 1 {
        return vec![1.0];
    }
    let Some(net) = ctx.net.filter(|_| ctx.use_net) else {
        return score_priors(state, actor, actions, ctx.judge);
    };
    let mut feats = Vec::new();
    ctx.reuse(state, actor, &mut feats);
    let Some(scratch) = ctx.scratch.as_mut() else {
        return vec![1.0 / actions.len() as f64; actions.len()];
    };
    let logits = net.action_logits_into(&feats, actions, scratch);
    let mut priors = softmax(&logits);
    if priors.len() != actions.len() || priors.iter().any(|p| !p.is_finite()) {
        priors = vec![1.0 / actions.len() as f64; actions.len()];
    }
    let mix = if ctx.judge.is_some() {
        ctx.judge_prior_mix.clamp(0.0, 1.0)
    } else {
        0.0
    };
    if mix > 0.0 {
        let judge_priors = score_priors(state, actor, actions, ctx.judge);
        for (prior, judge_prior) in priors.iter_mut().zip(judge_priors) {
            *prior = (1.0 - mix) * (*prior) + mix * judge_prior;
        }
        let total: f64 = priors.iter().sum();
        if total > 0.0 {
            for prior in &mut priors {
                *prior /= total;
            }
        }
    }
    if is_root {
        mix_root_dirichlet(
            &mut priors,
            ctx.root_noise_alpha,
            ctx.root_noise_mix,
            &mut ctx.rng,
        );
    }
    priors
}

fn expand_node(
    nodes: &mut Vec<Node>,
    index: usize,
    state: &Game,
    actor: usize,
    is_root: bool,
    ctx: &mut Context,
) {
    let actions = state.legal_action_slots();
    if actions.is_empty() {
        nodes[index].expanded = true;
        return;
    }
    let priors = priors_for(state, actor, &actions, is_root, ctx);
    let first = nodes.len() as u32;
    for (action, prior) in actions.into_iter().zip(priors) {
        nodes.push(Node::new(action, actor, prior));
    }
    nodes[index].expanded = true;
    nodes[index].first_child = first;
    nodes[index].child_count = (nodes.len() as u32) - first;
}

fn select_child(nodes: &[Node], index: usize, mover: usize) -> usize {
    let node = &nodes[index];
    let first = node.first_child as usize;
    let count = node.child_count as usize;
    let parent_q = if node.visits > 0 {
        node.value_sum[mover] / node.visits as f64
    } else {
        0.5
    };
    let fpu = (parent_q - FPU_REDUCTION).max(0.0);
    let sqrt_n = ((node.visits.max(1)) as f64).sqrt();
    let mut best = first;
    let mut best_score = f64::NEG_INFINITY;
    for offset in 0..count {
        let child = &nodes[first + offset];
        let q = if child.visits > 0 {
            child.value_sum[child.player] / child.visits as f64
        } else {
            fpu
        };
        let score = q + C_PUCT * child.prior * sqrt_n / (1.0 + child.visits as f64);
        if score > best_score {
            best_score = score;
            best = first + offset;
        }
    }
    best
}

fn search_impl(
    session: &mut SearchSession,
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
    time_budget_ms: Option<f64>,
    root_noise: Option<(f64, f64)>,
    tuning: SearchTuning,
) -> Result<SearchOutput, String> {
    let actor = game.current_actor().ok_or("no current actor")?;
    if actor != seat {
        return Err("notYourTurn".into());
    }
    let actions = game.legal_action_slots();
    if actions.is_empty() {
        return Err("no legal action".into());
    }
    let mut root_value = [0.0f32; 5];
    if actions.len() == 1 {
        return Ok(SearchOutput {
            action: actions[0],
            root: vec![(actions[0], sims.max(1), 0.5)],
            root_value,
            max_depth: 0,
            reached_end_turn: false,
        });
    }
    let use_net = net.is_some() && alpha > 0.0;
    let (noise_alpha, noise_mix) = root_noise.unwrap_or((0.0, 0.0));
    let mut ctx = Context {
        net,
        use_net,
        scratch: net.filter(|_| use_net).map(|n| n.scratch()),
        root_noise_alpha: noise_alpha,
        root_noise_mix: noise_mix,
        judge: tuning.judge,
        judge_leaf_mix: tuning.judge_leaf_mix,
        judge_prior_mix: tuning.judge_prior_mix,
        rng: Rng::new(seed | 1),
    };
    let state_key = game.state_key();
    let fresh_tree = session.nodes.is_empty()
        || session.root_key != Some(state_key)
        || session.root >= session.nodes.len()
        || session.nodes.len() >= MAX_TREE_NODES;
    if fresh_tree {
        session.reset();
        session.nodes.push(Node::new(ActionSlots::empty(), actor, 1.0));
        session.root = 0;
        session.root_key = Some(state_key);
    }
    let root = session.root;
    let reused = !fresh_tree;
    let nodes = &mut session.nodes;
    if !nodes[root].expanded {
        expand_node(nodes, root, game, actor, true, &mut ctx);
    } else if reused && noise_alpha > 0.0 && noise_mix > 0.0 && nodes[root].child_count > 1 {
        let first = nodes[root].first_child as usize;
        let count = nodes[root].child_count as usize;
        let mut priors: Vec<f64> = (first..first + count)
            .map(|i| nodes[i].prior)
            .collect();
        mix_root_dirichlet(&mut priors, noise_alpha, noise_mix, &mut ctx.rng);
        for (i, prior) in (first..first + count).zip(priors) {
            nodes[i].prior = prior;
        }
    }
    let deadline = time_budget_ms
        .filter(|ms| ms.is_finite() && *ms >= 0.0)
        .map(|ms| clock_ms() + ms);
    let mut path: Vec<usize> = Vec::new();
    let mut max_depth = 0u32;
    let mut reached_end_turn = false;
    let total_sims = sims.max(1);
    // One real horizon simulation: follow the heuristic completion policy to
    // end_turn, expand and back up every node on that path, and evaluate the
    // next-turn leaf. It is counted in the simulation budget.
    {
        let mut state = game.clone();
        path.clear();
        path.push(root);
        let mut node = root;
        let mut sim_end_turn = false;
        let mut depth = 0u32;
        for _ in 0..128 {
            if state.over {
                break;
            }
            let leaf_actor = state.current_actor().unwrap_or(actor);
            let legal = state.legal_action_slots();
            if legal.is_empty() {
                break;
            }
            let choice = if let Some(end) = legal.iter().find(|a| a.kind == KIND_END_TURN) {
                *end
            } else if let Some(weights) = ctx.judge {
                state
                    .ai_choose_slots_with(leaf_actor, weights)
                    .unwrap_or(legal[0])
            } else {
                state.ai_choose_slots(leaf_actor).unwrap_or(legal[0])
            };
            if choice.kind == KIND_END_TURN {
                sim_end_turn = true;
            }
            if !nodes[node].expanded {
                if nodes.len() >= MAX_TREE_NODES {
                    break;
                }
                expand_node(nodes, node, &state, leaf_actor, false, &mut ctx);
            }
            let first = nodes[node].first_child as usize;
            let count = nodes[node].child_count as usize;
            let Some(child) = (first..first.saturating_add(count))
                .find(|&i| nodes[i].action == choice)
            else {
                break;
            };
            path.push(child);
            state.apply_slots_for_ai(&choice);
            node = child;
            depth += 1;
            if sim_end_turn || state.over {
                break;
            }
        }
        max_depth = max_depth.max(depth);
        reached_end_turn |= sim_end_turn;
        let values = if state.over {
            terminal_utility(&state)
        } else {
            leaf_values(&state, &mut ctx)
        };
        for &idx in &path {
            let n = &mut nodes[idx];
            n.visits += 1;
            for seat_idx in 0..5 {
                n.value_sum[seat_idx] += values[seat_idx];
            }
        }
    }

    let mut executed = 1u32;
    let remaining = total_sims.saturating_sub(executed);
    for _ in 0..remaining {
        if let Some(deadline) = deadline {
            if executed > 0 && clock_ms() >= deadline {
                break;
            }
        }
        let mut state = game.clone();
        path.clear();
        path.push(root);
        let mut node = root;
        let mut sim_end_turn = false;
        loop {
            if state.over {
                break;
            }
            if !nodes[node].expanded {
                let leaf_actor = state.current_actor().unwrap_or(actor);
                expand_node(nodes, node, &state, leaf_actor, false, &mut ctx);
                break;
            }
            if nodes[node].child_count == 0 {
                break;
            }
            let mover = state.current_actor().unwrap_or(actor);
            let child = select_child(nodes, node, mover);
            let action = nodes[child].action;
            if action.kind == KIND_END_TURN {
                sim_end_turn = true;
            }
            state.apply_slots_for_ai(&action);
            path.push(child);
            node = child;
            if state.over || !nodes[node].expanded {
                if !state.over && !nodes[node].expanded {
                    let leaf_actor = state.current_actor().unwrap_or(actor);
                    expand_node(nodes, node, &state, leaf_actor, false, &mut ctx);
                }
                break;
            }
            if nodes.len() >= MAX_TREE_NODES {
                break;
            }
        }
        max_depth = max_depth.max(path.len().saturating_sub(1) as u32);
        reached_end_turn |= sim_end_turn;
        let values = if state.over {
            terminal_utility(&state)
        } else {
            leaf_values(&state, &mut ctx)
        };
        for &idx in &path {
            let n = &mut nodes[idx];
            n.visits += 1;
            for seat_idx in 0..5 {
                n.value_sum[seat_idx] += values[seat_idx];
            }
        }
        executed += 1;
    }
    let root_node = &nodes[root];
    let first = root_node.first_child as usize;
    let count = root_node.child_count as usize;
    let mut best = first;
    let mut best_visits = 0u32;
    let mut best_q = f64::NEG_INFINITY;
    let mut root_stats = Vec::with_capacity(count);
    for offset in 0..count {
        let child = &nodes[first + offset];
        let q = if child.visits > 0 {
            child.value_sum[actor] / child.visits as f64
        } else {
            0.5
        };
        root_stats.push((child.action, child.visits, q));
        if child.visits > best_visits || (child.visits == best_visits && q > best_q) {
            best = first + offset;
            best_visits = child.visits;
            best_q = q;
        }
    }
    let n = game.players.len().min(5);
    if root_node.visits > 0 {
        for offset in 0..n {
            let seat_idx = (actor + offset) % game.players.len();
            let avg = root_node.value_sum[seat_idx] / root_node.visits as f64;
            root_value[offset] = (2.0 * avg - 1.0).clamp(-1.0, 1.0) as f32;
        }
    }
    Ok(SearchOutput {
        action: nodes[best].action,
        root: root_stats,
        root_value,
        max_depth,
        reached_end_turn,
    })
}


pub const ROLLOUT_STEP_LIMIT: usize = 6000;
pub const DEFAULT_UCT_C: f64 = std::f64::consts::SQRT_2;

/// Uniform random legal action, skipping cancel actions unless they are the
/// only legal choices (so random playouts do not loop on open/cancel pairs).
pub fn random_action_slots(legal: &[ActionSlots], rng: &mut Rng) -> Option<ActionSlots> {
    if legal.is_empty() {
        return None;
    }
    let mut non_cancel = 0usize;
    for action in legal {
        if !action.is_cancel() {
            non_cancel += 1;
        }
    }
    let cancels_only = non_cancel == 0;
    let count = if cancels_only { legal.len() } else { non_cancel };
    let mut index = rng.range(count);
    for action in legal {
        if cancels_only || !action.is_cancel() {
            if index == 0 {
                return Some(*action);
            }
            index -= 1;
        }
    }
    legal.last().copied()
}

fn random_rollout_values(
    mut state: Game,
    rng: &mut Rng,
    max_steps: usize,
    judge: Option<&crate::ai::JudgeWeights>,
) -> [f64; 5] {
    let limit = if max_steps > 0 {
        max_steps
    } else {
        ROLLOUT_STEP_LIMIT
    };
    let mut steps = 0usize;
    while !state.over && steps < limit {
        let legal = state.legal_action_slots();
        let Some(action) = random_action_slots(&legal, rng) else {
            break;
        };
        state.apply_slots_for_ai(&action);
        steps += 1;
    }
    if state.over {
        terminal_utility(&state)
    } else if let Some(weights) = judge {
        heuristic_utility_with(&state, Some(weights))
    } else {
        [0.5; 5]
    }
}

fn expand_uct_node(
    nodes: &mut Vec<Node>,
    index: usize,
    state: &Game,
    actor_hint: usize,
    rng: &mut Rng,
) {
    let mut legal = state.legal_action_slots();
    if legal.is_empty() {
        nodes[index].expanded = true;
        return;
    }
    rng.shuffle(&mut legal);
    let actor = state.current_actor().unwrap_or(actor_hint);
    let first = nodes.len() as u32;
    for action in legal {
        nodes.push(Node::new(action, actor, 0.0));
    }
    nodes[index].expanded = true;
    nodes[index].first_child = first;
    nodes[index].child_count = (nodes.len() as u32) - first;
}

fn select_uct_child(nodes: &[Node], index: usize, mover: usize, c: f64) -> usize {
    let node = &nodes[index];
    let first = node.first_child as usize;
    let count = node.child_count as usize;
    let ln_n = (node.visits.max(1) as f64).ln();
    let mut best = first;
    let mut best_score = f64::NEG_INFINITY;
    for offset in 0..count {
        let child = &nodes[first + offset];
        let score = if child.visits == 0 {
            f64::INFINITY
        } else {
            let q = child.value_sum[mover] / child.visits as f64;
            q + c * (ln_n / child.visits as f64).sqrt()
        };
        if score > best_score {
            best_score = score;
            best = first + offset;
        }
    }
    best
}

/// Plain UCT MCTS with uniform random rollouts to the terminal position.
/// No network, priors or heuristic leaf values: this is the cheap baseline.
pub fn search_uct(
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    c: f64,
) -> Result<SearchOutput, String> {
    search_uct_with_judge(game, seat, sims, seed, c, None, 0)
}

/// UCT with optional truncated random rollouts evaluated by the tuned judge.
/// `rollout_steps == 0` keeps full random rollouts to terminal.
pub fn search_uct_with_judge(
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    c: f64,
    judge: Option<&crate::ai::JudgeWeights>,
    rollout_steps: usize,
) -> Result<SearchOutput, String> {
    let actor = game.current_actor().ok_or("no current actor")?;
    if actor != seat {
        return Err("notYourTurn".into());
    }
    let actions = game.legal_action_slots();
    if actions.is_empty() {
        return Err("no legal action".into());
    }
    let mut root_value = [0.0f32; 5];
    if actions.len() == 1 {
        return Ok(SearchOutput {
            action: actions[0],
            root: vec![(actions[0], sims.max(1), 0.5)],
            root_value,
            max_depth: 0,
            reached_end_turn: false,
        });
    }
    let mut rng = Rng::new(seed | 1);
    let mut nodes = Vec::new();
    nodes.push(Node::new(ActionSlots::empty(), actor, 0.0));
    expand_uct_node(&mut nodes, 0, game, actor, &mut rng);
    let mut path: Vec<usize> = Vec::new();
    let mut max_depth = 0u32;
    let mut reached_end_turn = false;
    let total_sims = sims.max(1);
    for _ in 0..total_sims {
        let mut state = game.clone();
        path.clear();
        path.push(0);
        let mut node = 0usize;
        let mut sim_end_turn = false;
        loop {
            if state.over || !nodes[node].expanded || nodes[node].child_count == 0 {
                if !state.over && !nodes[node].expanded {
                    expand_uct_node(&mut nodes, node, &state, actor, &mut rng);
                }
                break;
            }
            let mover = state.current_actor().unwrap_or(actor);
            let child = select_uct_child(&nodes, node, mover, c);
            let action = nodes[child].action;
            if action.kind == KIND_END_TURN {
                sim_end_turn = true;
            }
            state.apply_slots_for_ai(&action);
            path.push(child);
            node = child;
        }
        max_depth = max_depth.max(path.len().saturating_sub(1) as u32);
        reached_end_turn |= sim_end_turn;
        let values = if state.over {
            terminal_utility(&state)
        } else {
            random_rollout_values(state, &mut rng, rollout_steps, judge)
        };
        for &idx in &path {
            let n = &mut nodes[idx];
            n.visits += 1;
            for seat_idx in 0..5 {
                n.value_sum[seat_idx] += values[seat_idx];
            }
        }
    }
    let root_node = &nodes[0];
    let first = root_node.first_child as usize;
    let count = root_node.child_count as usize;
    let mut best = first;
    let mut best_visits = 0u32;
    let mut best_q = f64::NEG_INFINITY;
    let mut root_stats = Vec::with_capacity(count);
    for offset in 0..count {
        let child = &nodes[first + offset];
        let q = if child.visits > 0 {
            child.value_sum[actor] / child.visits as f64
        } else {
            0.5
        };
        root_stats.push((child.action, child.visits, q));
        if child.visits > best_visits || (child.visits == best_visits && q > best_q) {
            best = first + offset;
            best_visits = child.visits;
            best_q = q;
        }
    }
    let n = game.players.len().min(5);
    if root_node.visits > 0 {
        for offset in 0..n {
            let seat_idx = (actor + offset) % game.players.len();
            let avg = root_node.value_sum[seat_idx] / root_node.visits as f64;
            root_value[offset] = (2.0 * avg - 1.0).clamp(-1.0, 1.0) as f32;
        }
    }
    Ok(SearchOutput {
        action: nodes[best].action,
        root: root_stats,
        root_value,
        max_depth,
        reached_end_turn,
    })
}

/// Exact-state cycle breaker: if the searched/sampled action returns exactly
/// to an already seen state, pick the best root action whose result is new.
pub fn pick_non_cycling(
    game: &Game,
    root: &[(ActionSlots, u32, f64)],
    seen: &HashSet<StateKey>,
    fallback: ActionSlots,
) -> ActionSlots {
    let mut candidates: Vec<&(ActionSlots, u32, f64)> = root.iter().collect();
    candidates.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.total_cmp(&a.2)));
    for (action, _, _) in candidates {
        let mut next = game.clone();
        next.apply_slots_for_ai(action);
        if !seen.contains(&next.state_key()) {
            return *action;
        }
    }
    fallback
}

pub fn search_slots(
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
) -> Result<(ActionSlots, Vec<(ActionSlots, u32, f64)>), String> {
    let mut session = SearchSession::new();
    search_impl(
        &mut session,
        game,
        seat,
        sims,
        seed,
        None,
        0.0,
        None,
        None,
        SearchTuning::default(),
    )
    .map(|out| (out.action, out.root))
}

pub fn search_full(
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
) -> Result<SearchOutput, String> {
    let mut session = SearchSession::new();
    search_impl(
        &mut session,
        game,
        seat,
        sims,
        seed,
        net,
        alpha,
        None,
        None,
        SearchTuning::default(),
    )
}

pub fn search_full_session(
    session: &mut SearchSession,
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
) -> Result<SearchOutput, String> {
    search_impl(
        session,
        game,
        seat,
        sims,
        seed,
        net,
        alpha,
        None,
        None,
        SearchTuning::default(),
    )
}

pub fn search_full_session_timed(
    session: &mut SearchSession,
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
    time_budget_ms: Option<f64>,
) -> Result<SearchOutput, String> {
    search_impl(
        session,
        game,
        seat,
        sims,
        seed,
        net,
        alpha,
        time_budget_ms,
        None,
        SearchTuning::default(),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn search_full_session_noisy(
    session: &mut SearchSession,
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
    time_budget_ms: Option<f64>,
    root_noise_alpha: f64,
    root_noise_mix: f64,
) -> Result<SearchOutput, String> {
    search_full_session_noisy_tuned(
        session,
        game,
        seat,
        sims,
        seed,
        net,
        alpha,
        time_budget_ms,
        root_noise_alpha,
        root_noise_mix,
        SearchTuning::default(),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn search_full_session_noisy_tuned(
    session: &mut SearchSession,
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
    time_budget_ms: Option<f64>,
    root_noise_alpha: f64,
    root_noise_mix: f64,
    tuning: SearchTuning,
) -> Result<SearchOutput, String> {
    let noise = if root_noise_alpha > 0.0 && root_noise_mix > 0.0 {
        Some((root_noise_alpha, root_noise_mix))
    } else {
        None
    };
    search_impl(
        session,
        game,
        seat,
        sims,
        seed,
        net,
        alpha,
        time_budget_ms,
        noise,
        tuning,
    )
}

/// Emergency stall breaker: after many repeated board states, choose a legal
/// action whose resulting board key has not been seen. Normal play never uses it.
pub const STALL_LIMIT: usize = 80;

pub fn choose_stall_escape(
    game: &Game,
    actor: usize,
    seen_boards: &HashSet<StateKey>,
) -> Option<ActionSlots> {
    if let Ok(heuristic) = game.ai_choose_slots(actor) {
        let mut probe = game.clone();
        probe.apply_slots_for_ai(&heuristic);
        if !seen_boards.contains(&probe.board_key()) {
            return Some(heuristic);
        }
    }
    let legal = game.legal_action_slots();
    if legal
        .iter()
        .all(|action| matches!(action.kind, KIND_BID | KIND_BID_AJA))
    {
        if let Some(pass) = legal
            .iter()
            .find(|action| matches!(action.kind, KIND_BID | KIND_BID_AJA) && action.amount == 0)
        {
            return Some(*pass);
        }
    }
    for &action in &legal {
        let mut probe = game.clone();
        probe.apply_slots_for_ai(&action);
        if !seen_boards.contains(&probe.board_key()) {
            return Some(action);
        }
    }
    if let Some(pass) = legal
        .iter()
        .find(|action| matches!(action.kind, KIND_BID | KIND_BID_AJA) && action.amount == 0)
    {
        return Some(*pass);
    }
    // Closed cycle: finish/confirm the current pending action if possible,
    // otherwise exit it or end the turn deterministically.
    for kind in [
        KIND_CONFIRM_PLACEMENTS,
        KIND_CONFIRM_PRICES,
        KIND_FINISH_RAISE,
        KIND_FINISH_ANYANWU,
        KIND_FINISH_BUILD_MONUMENT,
        KIND_CANCEL_RAISE,
        KIND_CANCEL_PLACE_CRAFTSMEN,
        KIND_END_TURN,
    ] {
        if let Some(action) = legal.iter().find(|action| action.kind == kind) {
            return Some(*action);
        }
    }
    None
}

/// Sample a root action from visit counts with the given temperature.
pub fn sample_root_action(
    root: &[(ActionSlots, u32, f64)],
    rng: &mut Rng,
    temperature: f64,
) -> Option<ActionSlots> {
    if root.is_empty() {
        return None;
    }
    if temperature <= 0.0 {
        return root
            .iter()
            .max_by_key(|(_, visits, _)| *visits)
            .map(|(action, _, _)| *action);
    }
    let inv = 1.0 / temperature;
    let mut total = 0.0f64;
    let mut weights = Vec::with_capacity(root.len());
    for (_, visits, _) in root {
        let weight = if *visits == 0 {
            0.0
        } else {
            (*visits as f64).powf(inv)
        };
        weights.push(weight);
        total += weight;
    }
    if total <= 0.0 {
        return None;
    }
    let mut target = ((rng.next_u64() >> 11) as f64 / (1u64 << 53) as f64) * total;
    for ((action, _, _), weight) in root.iter().zip(weights) {
        if target < weight {
            return Some(*action);
        }
        target -= weight;
    }
    root.last().map(|(action, _, _)| *action)
}

pub fn search(game: &Game, seat: usize, sims: u32, seed: u64) -> Result<SearchResult, String> {
    let out = search_slots(game, seat, sims, seed)?;
    Ok(SearchResult {
        action: out.0.to_value(),
        root: out
            .1
            .into_iter()
            .map(|(a, visits, q)| (a.to_value(), visits, q))
            .collect(),
    })
}

pub fn root_stats_json(result: &SearchResult) -> Value {
    json!({
        "action": result.action,
        "root": result.root.iter().map(|(action, visits, q)| {
            json!({"action": action, "visits": visits, "q": q})
        }).collect::<Vec<_>>(),
    })
}

pub fn output_stats_json(output: &SearchOutput) -> Value {
    json!({
        "action": output.action.to_value(),
        "root": output.root.iter().map(|(action, visits, q)| {
            json!({"action": action.to_value(), "visits": visits, "q": q})
        }).collect::<Vec<_>>(),
    })
}
