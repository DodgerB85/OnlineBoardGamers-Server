// Deterministic multi-player PUCT search used by the browser Wasm policy.
// Full-information: nodes keep complete positions and evaluate leaves with the
// heuristic from ai.rs. Each seat backs up its own utility component.
//
// Search v2:
// - every legal action is a root candidate; internal nodes use progressive
//   widening over the complete legal action list (no permanent action cap);
// - iterative deepening over increasing depth limits reuses one tree;
// - a 128-bit state hash indexes a transposition table and a persistent
//   session reuses the selected child subtree across decisions;
// - leaf values are cached by state hash and transpositions share node stats.
use std::cmp::Ordering;
use std::collections::HashMap;

use crate::action_codec::*;
use crate::ai::action_bias;
use crate::features;
use crate::model::*;
use crate::nn::{softmax, Net, NetScratch};
use crate::state_hash::StateKey;
use serde_json::{json, Value};

const EXPLORE: f64 = 1.4;
// Keep enough prior mass on every root action that PUCT with a small
// simulation budget can still explore low-net-prior moves.
const ROOT_PRIOR_FLOOR: f64 = 0.35;
// Progressive widening: internal nodes start with this many children and
// unlock more of the complete legal action list as visits grow.
const PW_MIN_CHILDREN: usize = 8;
const PW_SCALE: f64 = 4.0;
const MAX_CACHED_NODES: usize = 80_000;
const MAX_LEAF_CACHE: usize = 60_000;

pub struct SearchResult {
    pub action: Value,
    pub root: Vec<(Value, u32, f64)>,
}

pub struct SearchOutput {
    pub action: ActionSlots,
    pub root: Vec<(ActionSlots, u32, f64)>,
    /// Visit-weighted root value, actor-relative seats, centered in [-1, 1].
    pub root_value: [f32; 5],
}

struct SearchContext<'a> {
    net: Option<&'a Net>,
    alpha: f64,
    scratch: Option<NetScratch>,
    features: Vec<f32>,
}

impl<'a> SearchContext<'a> {
    fn new(net: Option<&'a Net>, alpha: f64) -> Self {
        let alpha = if net.is_some() { alpha.clamp(0.0, 1.0) } else { 0.0 };
        SearchContext {
            net,
            alpha,
            scratch: net.map(|net| net.scratch()),
            features: Vec::with_capacity(features::N_FEATURES),
        }
    }

    fn use_net(&self) -> bool {
        self.net.is_some() && self.alpha > 0.0
    }

    fn net_priors(&mut self, game: &Game, actor: usize, options: &[ActionSlots]) -> Vec<f64> {
        let Some(net) = self.net else {
            return vec![0.0; options.len()];
        };
        let Some(scratch) = self.scratch.as_mut() else {
            return vec![0.0; options.len()];
        };
        features::encode_features_into(game, actor, &mut self.features);
        let logits = net.action_logits_into(&self.features, options, scratch);
        softmax(&logits)
    }
}

#[derive(Clone, Debug)]
struct Child {
    action: ActionSlots,
    prior: f64,
    /// Per-edge search statistics (the same action from this node).
    visits: u32,
    value_sum: Vec<f64>,
    node: Option<usize>,
}

struct Node {
    state: Game,
    key: StateKey,
    actor: Option<usize>,
    expanded: bool,
    dead_end: bool,
    /// Complete legal action list sorted by prior for progressive widening.
    options: Vec<(ActionSlots, f64)>,
    children: Vec<Child>,
    visits: u32,
}

impl Node {
    fn new(state: Game) -> Self {
        let key = state.state_key();
        let actor = state.current_actor();
        Node {
            state,
            key,
            actor,
            expanded: false,
            dead_end: false,
            options: Vec::new(),
            children: Vec::new(),
            visits: 0,
        }
    }

    fn desired_children(&self) -> usize {
        let len = self.options.len();
        if len == 0 {
            return 0;
        }
        let grow = (PW_SCALE * (self.visits as f64 + 1.0).sqrt()) as usize;
        grow.max(PW_MIN_CHILDREN).min(len)
    }

    fn activate(&mut self, target: usize, players: usize) {
        let target = target.min(self.options.len());
        while self.children.len() < target {
            let index = self.children.len();
            let (action, prior) = self.options[index];
            self.children.push(Child {
                action,
                prior,
                visits: 0,
                value_sum: vec![0.0; players],
                node: None,
            });
        }
    }

    fn expand(&mut self, is_root: bool, rng: &mut Rng, ctx: &mut SearchContext) {
        let players = self.state.players.len();
        if self.expanded {
            if is_root {
                self.activate(self.options.len(), players);
            }
            return;
        }
        self.expanded = true;
        let Some(actor) = self.actor else {
            self.dead_end = true;
            return;
        };
        let options = self.state.legal_action_slots();
        if options.is_empty() {
            self.dead_end = true;
            return;
        }
        let priors = compute_priors(&self.state, actor, &options, is_root, rng, ctx);
        let mut pairs: Vec<(ActionSlots, f64)> = options.into_iter().zip(priors).collect();
        pairs.sort_by(|a, b| {
            b.1.total_cmp(&a.1)
                .then_with(|| action_cmp(&a.0, &b.0))
        });
        self.options = pairs;
        let target = if is_root {
            self.options.len()
        } else {
            self.desired_children()
        };
        self.activate(target, players);
    }
}

/// Persistent search memory for the browser Wasm policy: the selected child
/// subtree is reused on the next decision, and leaf values stay cached.
pub struct SearchSession {
    nodes: Vec<Node>,
    tt: HashMap<StateKey, usize>,
    leaf_cache: HashMap<StateKey, Vec<f64>>,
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
            tt: HashMap::new(),
            leaf_cache: HashMap::new(),
        }
    }

    pub fn reset(&mut self) {
        self.nodes.clear();
        self.tt.clear();
        self.leaf_cache.clear();
    }

    fn add_node(&mut self, state: Game) -> usize {
        let node = Node::new(state);
        let key = node.key;
        let index = self.nodes.len();
        self.nodes.push(node);
        self.tt.insert(key, index);
        index
    }

    fn leaf_values(&mut self, index: usize, rng_free_ctx: &mut SearchContext) -> Vec<f64> {
        let state = &self.nodes[index].state;
        if state.over {
            return utility_vec(state);
        }
        let key = self.nodes[index].key;
        if let Some(values) = self.leaf_cache.get(&key) {
            return values.clone();
        }
        let values = leaf_values(state, rng_free_ctx);
        if self.leaf_cache.len() < MAX_LEAF_CACHE {
            self.leaf_cache.insert(key, values.clone());
        }
        values
    }

    fn expand_node(&mut self, index: usize, is_root: bool, rng: &mut Rng, ctx: &mut SearchContext) {
        let state = self.nodes[index].state.clone();
        let mut node = std::mem::replace(&mut self.nodes[index], Node::new(state));
        node.expand(is_root, rng, ctx);
        self.nodes[index] = node;
    }

    fn select(&self, node_index: usize, rng: &mut Rng) -> usize {
        let node = &self.nodes[node_index];
        let actor = node.actor.unwrap_or(0);
        let total = node.visits as f64;
        let sqrt_total = (total + 1.0).sqrt();
        let mut best = 0usize;
        let mut best_score = f64::NEG_INFINITY;
        let mut ties = 0usize;
        for (idx, child) in node.children.iter().enumerate() {
            let visits = child.visits;
            let q = if visits > 0 {
                child.value_sum[actor] / visits as f64
            } else {
                0.5
            };
            let u = EXPLORE * child.prior * sqrt_total / (1.0 + visits as f64);
            let score = q + u;
            if !best_score.is_finite() || score > best_score + 1e-12 {
                best_score = score;
                best = idx;
                ties = 1;
            } else if (score - best_score).abs() <= 1e-12 {
                ties += 1;
                if rng.range(ties) == 0 {
                    best = idx;
                }
            }
        }
        best
    }

    fn simulate(
        &mut self,
        node_index: usize,
        depth: usize,
        depth_limit: usize,
        rng: &mut Rng,
        ctx: &mut SearchContext,
        path: &mut Vec<usize>,
    ) -> Vec<f64> {
        let mut selected_child: Option<usize> = None;
        let values;
        if self.nodes[node_index].state.over {
            values = utility_vec(&self.nodes[node_index].state);
        } else if depth >= depth_limit {
            values = self.leaf_values(node_index, ctx);
        } else {
            if !self.nodes[node_index].expanded {
                self.expand_node(node_index, false, rng, ctx);
            } else if !self.nodes[node_index].dead_end {
                let target = self.nodes[node_index].desired_children();
                let players = self.nodes[node_index].state.players.len();
                self.nodes[node_index].activate(target, players);
            }
            if self.nodes[node_index].dead_end || self.nodes[node_index].children.is_empty() {
                values = dead_end_values(&self.nodes[node_index].state);
            } else {
                let child_pos = self.select(node_index, rng);
                selected_child = Some(child_pos);
                let child_action = self.nodes[node_index].children[child_pos].action;
                let child_node = match self.nodes[node_index].children[child_pos].node {
                    Some(existing) => existing,
                    None => {
                        let mut next_state = self.nodes[node_index].state.clone();
                        next_state.apply_slots_for_ai(&child_action);
                        let key = next_state.state_key();
                        let existing = self.tt.get(&key).copied();
                        let child_index = match existing {
                            Some(index) => index,
                            None => {
                                let index = self.add_node(next_state);
                                index
                            }
                        };
                        self.nodes[node_index].children[child_pos].node = Some(child_index);
                        child_index
                    }
                };
                if child_node == node_index || path.contains(&child_node) {
                    let mut cycle_values = self.leaf_values(child_node, ctx);
                    if let Some(actor) = self.nodes[node_index].actor {
                        // A move back to an ancestor state is discouraged but
                        // not treated as a loss (cancel can be the only escape).
                        if actor < cycle_values.len() {
                            cycle_values[actor] = (cycle_values[actor] - 0.25).max(0.0);
                        }
                    }
                    values = cycle_values;
                } else {
                    path.push(node_index);
                    values = self.simulate(child_node, depth + 1, depth_limit, rng, ctx, path);
                    path.pop();
                }
            }
        }
        let node = &mut self.nodes[node_index];
        node.visits += 1;
        if let Some(child_pos) = selected_child {
            let child = &mut node.children[child_pos];
            child.visits += 1;
            for (slot, value) in child.value_sum.iter_mut().zip(values.iter()) {
                *slot += *value;
            }
        }
        values
    }
}

fn compute_priors(
    game: &Game,
    actor: usize,
    options: &[ActionSlots],
    is_root: bool,
    rng: &mut Rng,
    ctx: &mut SearchContext,
) -> Vec<f64> {
    if options.len() == 1 {
        return vec![1.0];
    }
    let use_nn = ctx.use_net();
    let use_heur = !use_nn || ctx.alpha < 1.0;
    let use_pricing_heur = matches!(game.pending, Pending::SetPrices { .. });
    let heuristic_prior = |is_root: bool| {
        if is_root || use_pricing_heur {
            root_prior_distribution(game, actor, options)
        } else {
            static_priors(options)
        }
    };
    let mut values = if use_nn {
        let nn = ctx.net_priors(game, actor, options);
        if use_heur {
            let heur = heuristic_prior(is_root);
            let alpha = ctx.alpha;
            nn.into_iter()
                .zip(heur)
                .map(|(net_p, heur_p)| heur_p * (1.0 - alpha) + net_p * alpha)
                .collect()
        } else {
            nn
        }
    } else {
        heuristic_prior(is_root)
    };
    let pricing = matches!(game.pending, Pending::SetPrices { .. });
    for prior in &mut values {
        *prior *= if pricing {
            0.98 + 0.04 * next_unit(rng)
        } else {
            0.8 + 0.4 * next_unit(rng)
        };
    }
    let total: f64 = values.iter().sum::<f64>().max(1e-9);
    for prior in &mut values {
        *prior /= total;
    }
    if is_root {
        blend_root_prior_floor(&mut values);
    }
    values
}

fn root_prior_distribution(game: &Game, actor: usize, options: &[ActionSlots]) -> Vec<f64> {
    let mut scores = Vec::with_capacity(options.len());
    for option in options {
        let mut next = game.clone();
        next.apply_slots_for_ai(option);
        let mut score = if option.kind == KIND_RAISE_MONUMENT {
            match next.simulate_raise_completion(actor) {
                Some(done) => done.evaluate_for(actor),
                None => next.evaluate_for(actor) - 500.0,
            }
        } else if option.kind == KIND_BEGIN_PLACE_CRAFTSMEN {
            let has_placement = next
                .legal_action_slots()
                .iter()
                .any(|candidate| candidate.kind == KIND_PLACE_CRAFTSMAN);
            if has_placement {
                next.evaluate_for(actor)
            } else {
                next.evaluate_for(actor) - 500.0
            }
        } else {
            next.evaluate_for(actor)
        };
        if next.state_key() == game.state_key() {
            // No-op moves (e.g. re-posting the staged price) stay legal but
            // should not outrank a move that makes progress.
            score -= 500.0;
        }
        scores.push(score + action_bias(option));
    }
    let max_score = scores.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let temperature = if matches!(game.pending, Pending::SetPrices { .. }) {
        2.0
    } else {
        45.0
    };
    let weights: Vec<f64> = scores
        .iter()
        .map(|score| ((score - max_score) / temperature).exp().max(1e-9))
        .collect();
    let total: f64 = weights.iter().sum::<f64>().max(1e-9);
    weights.into_iter().map(|weight| weight / total).collect()
}

fn static_priors(options: &[ActionSlots]) -> Vec<f64> {
    let weights: Vec<f64> = options
        .iter()
        .map(|option| {
            let bias = action_bias(option);
            if bias <= -50.0 {
                0.0001
            } else {
                (bias / 6.0).exp().clamp(0.05, 50.0)
            }
        })
        .collect();
    let total: f64 = weights.iter().sum::<f64>().max(1e-9);
    weights.into_iter().map(|weight| weight / total).collect()
}

/// Mix a small uniform component into normalised root priors so every legal
/// action stays reachable by PUCT even when its prior is tiny.
pub(crate) fn blend_root_prior_floor(priors: &mut [f64]) {
    if priors.len() <= 1 {
        return;
    }
    let floor = ROOT_PRIOR_FLOOR / priors.len() as f64;
    for prior in priors {
        *prior = (1.0 - ROOT_PRIOR_FLOOR) * *prior + floor;
    }
}

fn next_unit(rng: &mut Rng) -> f64 {
    (rng.next_u64() >> 11) as f64 / (1u64 << 53) as f64
}

fn action_cmp(a: &ActionSlots, b: &ActionSlots) -> Ordering {
    (
        a.kind, a.tile, a.rotation, a.square, a.god, a.spec, a.resource, a.amount, a.extra,
    )
        .cmp(&(
            b.kind, b.tile, b.rotation, b.square, b.god, b.spec, b.resource, b.amount, b.extra,
        ))
}

fn depth_schedule(sims: u32) -> Vec<(usize, u32)> {
    let total = sims.max(1) as usize;
    let max_depth = total.clamp(8, 128);
    let mut caps = Vec::new();
    let mut depth = 4usize;
    while depth < max_depth {
        caps.push(depth);
        depth = depth.saturating_mul(2);
    }
    caps.push(max_depth);
    while caps.len() > total {
        caps.remove(0);
    }
    let passes = caps.len();
    let mut budgets = vec![1usize; passes];
    if passes > 1 {
        let shallow_total = ((total * 2) / 5).max(passes - 1).min(total - 1);
        let weights: Vec<usize> = (0..passes - 1).map(|index| 1usize << index).collect();
        let weight_sum: usize = weights.iter().sum::<usize>().max(1);
        let mut remaining = shallow_total;
        for index in 0..passes - 1 {
            let later = passes - 2 - index;
            let share = if index == passes - 2 {
                remaining
            } else {
                ((shallow_total as f64 * weights[index] as f64 / weight_sum as f64).round()
                    as usize)
                    .max(1)
                    .min(remaining.saturating_sub(later))
            };
            budgets[index] = share;
            remaining -= share;
        }
        let used: usize = budgets[..passes - 1].iter().sum();
        budgets[passes - 1] = total.saturating_sub(used).max(1);
    } else {
        budgets[0] = total;
    }
    caps.into_iter().zip(budgets.into_iter().map(|value| value as u32)).collect()
}

fn search_impl(
    session: &mut SearchSession,
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
    reuse_session: bool,
) -> Result<SearchOutput, String> {
    let actor = game.current_actor().ok_or("no current actor")?;
    if actor != seat {
        return Err("notYourTurn".into());
    }
    if game.over {
        return Err("game is over".into());
    }
    if !reuse_session || session.nodes.len() > MAX_CACHED_NODES {
        session.reset();
    }
    let root_key = game.state_key();
    let root_index = if reuse_session {
        if let Some(&existing) = session.tt.get(&root_key) {
            existing
        } else {
            session.reset();
            session.add_node(game.clone())
        }
    } else {
        session.add_node(game.clone())
    };

    let mut rng = Rng::new(seed);
    let mut ctx = SearchContext::new(net, alpha);
    session.expand_node(root_index, true, &mut rng, &mut ctx);
    if session.nodes[root_index].dead_end || session.nodes[root_index].children.is_empty() {
        return Err("no legal actions".into());
    }
    let root_children = session.nodes[root_index].children.len();
    if root_children == 1 {
        let action = session.nodes[root_index].children[0].action;
        let visits = sims.max(1);
        return Ok(SearchOutput {
            action,
            root: vec![(action, visits, 0.5)],
            root_value: [0.0; 5],
        });
    }

    let schedule = depth_schedule(sims.max(1));
    let mut path = Vec::new();
    for (depth_limit, pass_sims) in schedule {
        for _ in 0..pass_sims {
            session.simulate(root_index, 0, depth_limit, &mut rng, &mut ctx, &mut path);
        }
    }

    let n = game.players.len();
    let root = &session.nodes[root_index];
    let mut best_idx = 0usize;
    let mut best_visits = 0u32;
    let mut best_q = f64::NEG_INFINITY;
    let mut best_prior = f64::NEG_INFINITY;
    let mut root_stats = Vec::with_capacity(root.children.len());
    let mut value_sum = vec![0.0f64; n];
    let mut value_visits = 0u32;
    for (idx, child) in root.children.iter().enumerate() {
        let visits = child.visits;
        let q = if visits > 0 {
            child.value_sum[actor] / visits as f64
        } else {
            0.0
        };
        root_stats.push((child.action, visits, q));
        if visits > 0 {
            value_visits += visits;
            for seat_index in 0..n {
                value_sum[seat_index] += child.value_sum[seat_index];
            }
        }
        let better = visits > best_visits
            || (visits == best_visits
                && (q > best_q + 1e-9
                    || ((q - best_q).abs() <= 1e-9 && child.prior > best_prior + 1e-12)));
        if better {
            best_visits = visits;
            best_q = q;
            best_prior = child.prior;
            best_idx = idx;
        }
    }
    let mut root_value = [0.0f32; 5];
    if value_visits > 0 {
        for offset in 0..n.min(5) {
            let seat_index = (actor + offset) % n;
            let avg = value_sum[seat_index] / value_visits as f64;
            root_value[offset] = (2.0 * avg - 1.0).clamp(-1.0, 1.0) as f32;
        }
    }
    Ok(SearchOutput {
        action: root.children[best_idx].action,
        root: root_stats,
        root_value,
    })
}

/// Compact search result used by the native harness/self-play generator.
pub fn search_slots(
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
) -> Result<(ActionSlots, Vec<(ActionSlots, u32, f64)>), String> {
    let mut session = SearchSession::new();
    search_impl(&mut session, game, seat, sims, seed, None, 0.0, false)
        .map(|out| (out.action, out.root))
}

/// Sample a root action from visit counts with the given temperature.
/// Temperature 0 (or <= 0) returns the most-visited action.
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

/// Full search result, optionally guided by a neural network blended with the
/// heuristic evaluator/priors by `alpha` (0 = heuristic, 1 = network only).
pub fn search_full(
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
) -> Result<SearchOutput, String> {
    let mut session = SearchSession::new();
    search_impl(&mut session, game, seat, sims, seed, net, alpha, false)
}

/// Search using persistent session memory (browser Wasm). When the new root
/// state exists in the previous tree, its subtree and node statistics are reused.
pub fn search_full_session(
    session: &mut SearchSession,
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
) -> Result<SearchOutput, String> {
    search_impl(session, game, seat, sims, seed, net, alpha, true)
}

pub fn search(game: &Game, seat: usize, sims: u32, seed: u64) -> Result<SearchResult, String> {
    let out = search_slots(game, seat, sims, seed)?;
    Ok(SearchResult {
        action: out.0.to_value(),
        root: out.1.into_iter().map(|(a, visits, q)| (a.to_value(), visits, q)).collect(),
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

fn leaf_values(game: &Game, ctx: &mut SearchContext) -> Vec<f64> {
    if game.over || !ctx.use_net() {
        return utility_vec(game);
    }
    let n = game.players.len();
    let actor = game.current_actor().unwrap_or(0);
    let alpha = ctx.alpha;
    let mut out = if alpha < 1.0 {
        utility_vec(game)
    } else {
        vec![0.0; n]
    };
    let Some(net) = ctx.net else {
        return utility_vec(game);
    };
    let Some(scratch) = ctx.scratch.as_mut() else {
        return utility_vec(game);
    };
    features::encode_features_into(game, actor, &mut ctx.features);
    let value = net.value_only_into(&ctx.features, scratch).0;
    for offset in 0..n.min(5) {
        let seat = (actor + offset) % n;
        let net_util = (0.5 + 0.5 * value[offset].clamp(-1.0, 1.0)) as f64;
        out[seat] = out[seat] * (1.0 - alpha) + net_util * alpha;
    }
    out
}

fn dead_end_values(game: &Game) -> Vec<f64> {
    let n = game.players.len();
    let mut out = vec![0.5; n];
    if let Some(actor) = game.current_actor() {
        if actor < n {
            out[actor] = 0.0;
        }
    }
    out
}

fn utility_vec(game: &Game) -> Vec<f64> {
    let n = game.players.len();
    if game.over {
        let mut out = vec![0.0; n];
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
        } else if let Some(winner) = game.winner {
            if winner < n {
                out[winner] = 1.0;
            }
        }
        return out;
    }
    game.evaluate_all()
        .into_iter()
        .map(|v| 0.5 + 0.5 * (v / 120.0).tanh())
        .collect()
}
