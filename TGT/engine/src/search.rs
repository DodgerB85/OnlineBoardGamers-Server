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
use crate::ai::{action_bias, placed_new_craftsman};
use crate::features;
use crate::model::*;
use crate::nn::{softmax, Net, NetScratch};
use crate::state_hash::StateKey;
use serde_json::{json, Value};

const EXPLORE: f64 = 1.4;
// Keep enough prior mass on every root action that PUCT with a small
// simulation budget can still explore low-net-prior moves.
pub(crate) const ROOT_PRIOR_FLOOR: f64 = 0.02;
// Progressive widening: internal nodes start with this many children and
// unlock more of the complete legal action list as visits grow.
const PW_MIN_CHILDREN: usize = 8;
const PW_SCALE: f64 = 4.0;
const REUSE_DISCOUNT: f64 = 0.25;
const MAX_CACHED_NODES: usize = 80_000;
const MAX_LEAF_CACHE: usize = 60_000;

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
}

struct SearchContext<'a> {
    net: Option<&'a Net>,
    alpha: f64,
    scratch: Option<NetScratch>,
    features: Vec<f32>,
    stalled: bool,
    pricing_only: bool,
    root_noise_alpha: f64,
    root_noise_mix: f64,
    failed_actions: Vec<ActionSlots>,
}

impl<'a> SearchContext<'a> {
    fn new(net: Option<&'a Net>, alpha: f64) -> Self {
        let alpha = if net.is_some() { alpha.clamp(0.0, 1.0) } else { 0.0 };
        SearchContext {
            net,
            alpha,
            scratch: net.map(|net| net.scratch()),
            features: Vec::with_capacity(features::N_FEATURES),
            stalled: false,
            pricing_only: false,
            root_noise_alpha: 0.0,
            root_noise_mix: 0.0,
            failed_actions: Vec::new(),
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
    root_priors: bool,
    dead_end: bool,
    /// Complete legal action list sorted by prior for progressive widening.
    options: Vec<(ActionSlots, f64)>,
    children: Vec<Child>,
    visits: u32,
    value_sum: Vec<f64>,
}

impl Node {
    fn new(state: Game) -> Self {
        let key = state.state_key();
        let actor = state.current_actor();
        let n = state.players.len();
        Node {
            state,
            key,
            actor,
            expanded: false,
            root_priors: false,
            dead_end: false,
            options: Vec::new(),
            children: Vec::new(),
            visits: 0,
            value_sum: vec![0.0; n],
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
            if is_root && (!self.root_priors || ctx.stalled || !ctx.failed_actions.is_empty()) {
                let promoting_from_internal = !self.root_priors;
                // A node expanded as an internal search node keeps its node
                // statistics, but its action priors are recomputed with the
                // fuller root heuristic now that it is the decision root.
                let Some(actor) = self.actor else {
                    return;
                };
                if self.options.is_empty() {
                    return;
                }
                let actions: Vec<ActionSlots> =
                    self.options.iter().map(|(action, _)| *action).collect();
                let priors =
                    compute_priors(&self.state, actor, &actions, true, rng, ctx);
                let mut pairs: Vec<(ActionSlots, f64)> =
                    actions.into_iter().zip(priors).collect();
                pairs.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| action_cmp(&a.0, &b.0)));
                let mut existing = std::mem::take(&mut self.children);
                let mut children = Vec::with_capacity(pairs.len());
                for (action, prior) in &pairs {
                    if let Some(pos) = existing.iter().position(|child| child.action == *action) {
                        let mut child = existing.swap_remove(pos);
                        child.prior = *prior;
                        children.push(child);
                    } else {
                        children.push(Child {
                            action: *action,
                            prior: *prior,
                            visits: 0,
                            value_sum: vec![0.0; players],
                            node: None,
                        });
                    }
                }
                if promoting_from_internal && REUSE_DISCOUNT != 1.0 {
                    self.visits = (self.visits as f64 * REUSE_DISCOUNT).round() as u32;
                    for value in &mut self.value_sum {
                        *value *= REUSE_DISCOUNT;
                    }
                    for child in &mut children {
                        child.visits = (child.visits as f64 * REUSE_DISCOUNT).round() as u32;
                        for value in &mut child.value_sum {
                            *value *= REUSE_DISCOUNT;
                        }
                    }
                }
                self.options = pairs;
                self.children = children;
                self.root_priors = true;
            } else if is_root {
                self.activate(self.options.len(), players);
            }
            return;
        }
        self.expanded = true;
        self.root_priors = is_root;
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
    progress_seen: HashMap<StateKey, u32>,
    failed_actions: HashMap<StateKey, Vec<ActionSlots>>,
    last_decision: Option<(StateKey, ActionSlots)>,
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
            progress_seen: HashMap::new(),
            failed_actions: HashMap::new(),
            last_decision: None,
        }
    }

    fn reset_tree(&mut self) {
        self.nodes.clear();
        self.tt.clear();
        self.leaf_cache.clear();
    }

    pub fn reset(&mut self) {
        self.reset_tree();
        self.progress_seen.clear();
        self.failed_actions.clear();
        self.last_decision = None;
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
        let parent_q = if node.visits > 0 {
            node.value_sum[actor] / node.visits as f64
        } else {
            0.5
        };
        let mut best = 0usize;
        let mut best_score = f64::NEG_INFINITY;
        let mut ties = 0usize;
        for (idx, child) in node.children.iter().enumerate() {
            let visits = child.visits;
            let q = if visits > 0 {
                child.value_sum[actor] / visits as f64
            } else {
                parent_q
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
        } else if ctx.pricing_only
            && depth > 0
            && !matches!(self.nodes[node_index].state.pending, Pending::SetPrices { .. })
        {
            // Pricing search evaluates each candidate session against the
            // value of the completed position instead of wandering into the
            // rest of the turn on a few noisy simulations.
            values = self.leaf_values(node_index, ctx);
        } else if !self.nodes[node_index].expanded {
            // Standard MCTS expansion: expand exactly one new leaf per
            // simulation, then back up its value. Depth grows naturally as
            // visits recurse into the tree instead of expanding a whole path.
            self.expand_node(node_index, false, rng, ctx);
            if self.nodes[node_index].dead_end || self.nodes[node_index].children.is_empty() {
                values = dead_end_values(&self.nodes[node_index].state);
            } else {
                values = self.leaf_values(node_index, ctx);
            }
        } else if depth >= depth_limit {
            values = self.leaf_values(node_index, ctx);
        } else {
            if !self.nodes[node_index].dead_end {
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
                        match self.tt.get(&key).copied() {
                            Some(index) => index,
                            None => self.add_node(next_state),
                        }
                    }
                };
                self.nodes[node_index].children[child_pos].node = Some(child_node);
                if child_node == node_index || path.contains(&child_node) {
                    let mut cycle_values = self.leaf_values(child_node, ctx);
                    if let Some(actor) = self.nodes[node_index].actor {
                        if actor < cycle_values.len() {
                            cycle_values[actor] = 0.0;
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
        for (slot, value) in node.value_sum.iter_mut().zip(values.iter()) {
            *slot += *value;
        }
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
    if ctx.use_net() {
        let mut values = ctx.net_priors(game, actor, options);
        let total: f64 = values.iter().sum::<f64>().max(1e-9);
        for prior in &mut values {
            *prior /= total;
        }
        if is_root {
            let veto = root_veto_flags(
                game,
                actor,
                options,
                ctx.stalled,
                &ctx.failed_actions,
            );
            mix_root_dirichlet(&mut values, ctx.root_noise_alpha, ctx.root_noise_mix, rng);
            apply_root_veto_and_floor(&mut values, &veto);
        }
        return values;
    }
    let failed: &[ActionSlots] = if is_root { &ctx.failed_actions } else { &[] };
    let root = root_prior_distribution(
        game,
        actor,
        options,
        ctx.stalled && is_root,
        failed,
    );
    let mut values = root.probs;
    let total: f64 = values.iter().sum::<f64>().max(1e-9);
    for prior in &mut values {
        *prior /= total;
    }
    if is_root {
        mix_root_dirichlet(&mut values, ctx.root_noise_alpha, ctx.root_noise_mix, rng);
        apply_root_veto_and_floor(&mut values, &root.veto);
    }
    values
}

fn apply_root_veto_and_floor(priors: &mut [f64], veto: &[bool]) {
    for (index, prior) in priors.iter_mut().enumerate() {
        if veto.get(index).copied().unwrap_or(false) {
            *prior *= 1e-3;
        }
    }
    let total: f64 = priors.iter().sum::<f64>().max(1e-9);
    for prior in priors.iter_mut() {
        *prior /= total;
    }
    blend_root_prior_floor(priors);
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

struct RootPriorDistribution {
    probs: Vec<f64>,
    veto: Vec<bool>,
}

fn is_pass_action(option: &ActionSlots) -> bool {
    option.kind == KIND_END_TURN || (option.kind == KIND_BID && option.amount == 0)
}

fn is_progress_action(option: &ActionSlots) -> bool {
    !option.is_cancel() && !is_pass_action(option)
}

fn classify_root_option(
    game: &Game,
    actor: usize,
    option: &ActionSlots,
    stalled: bool,
    failed: &[ActionSlots],
    need_score: bool,
) -> (bool, f64) {
    let bias = action_bias(option);
    let mut is_veto = bias <= -50.0;
    let need_next = need_score
        || option.kind == KIND_RAISE_MONUMENT
        || option.kind == KIND_BEGIN_PLACE_CRAFTSMEN
        || matches!(game.pending, Pending::Raise(_));
    let next = if need_next {
        let mut next = game.clone();
        next.apply_slots_for_ai(option);
        Some(next)
    } else {
        None
    };
    let mut score = 0.0;
    if option.kind == KIND_RAISE_MONUMENT {
        let next = next.as_ref().expect("raise option needs next state");
        match next.simulate_raise_completion(actor) {
            Some(done) => {
                if need_score {
                    score = done.evaluate_for(actor);
                }
            }
            None => {
                is_veto = true;
                if need_score {
                    score = next.evaluate_for(actor) - 500.0;
                }
            }
        }
    } else if option.kind == KIND_BEGIN_PLACE_CRAFTSMEN {
        let next = next.as_ref().expect("placement option needs next state");
        let has_placement = next
            .legal_action_slots()
            .iter()
            .any(|candidate| candidate.kind == KIND_PLACE_CRAFTSMAN);
        if has_placement {
            if need_score {
                score = next.evaluate_for(actor);
            }
        } else {
            is_veto = true;
            if need_score {
                score = next.evaluate_for(actor) - 500.0;
            }
        }
    } else if matches!(game.pending, Pending::Raise(_))
        && next
            .as_ref()
            .expect("pending raise needs next state")
            .simulate_raise_completion(actor)
            .is_none()
    {
        is_veto = true;
        if need_score {
            score = next
                .as_ref()
                .expect("pending raise needs next state")
                .evaluate_for(actor)
                - 500.0;
        }
    } else if need_score {
        score = next
            .as_ref()
            .expect("heuristic score needs next state")
            .evaluate_for(actor);
    }
    if option.kind == KIND_CONFIRM_PLACEMENTS
        && matches!(game.pending, Pending::PlaceCraftsmen)
        && !placed_new_craftsman(game, actor)
    {
        is_veto = true;
        if need_score {
            score -= 500.0;
        }
    }
    if option.kind == KIND_END_TURN
        && game.phase == crate::data::PHASE_BUILD
        && matches!(game.pending, Pending::None)
        && !game.flags.actions_taken.contains(&crate::data::ACT_BUILD_MON)
        && game
            .legal_action_slots()
            .iter()
            .any(|candidate| candidate.kind == KIND_BUILD_MONUMENT)
    {
        // Passing up a free monument is legal but strictly worse; keep it
        // in the tree with a veto prior so search does not waste visits.
        is_veto = true;
        if need_score {
            score -= 500.0;
        }
    }
    let unchanged_price = option.kind == KIND_SET_PRICE
        && match &game.pending {
            Pending::SetPrices { staged, .. } => {
                let tile = option.tile as i8;
                let slot = if tile == crate::data::BLACKSMITH_TILE {
                    7
                } else {
                    tile as usize
                };
                slot < 8 && staged[slot] == option.amount as i16
            }
            _ => false,
        };
    if unchanged_price {
        // Re-posting the staged price stays legal but is a no-op.
        is_veto = true;
        if need_score {
            score -= 500.0;
        }
    }
    if stalled && is_pass_action(option) {
        // Break a no-progress pass cycle; every legal action stays in the
        // tree, but further passing gets a tiny prior until someone acts.
        is_veto = true;
        if need_score {
            score -= 500.0;
        }
    }
    if failed.iter().any(|action| action == option) {
        // This action already returned us to the same structural state
        // without progress; still legal, but not worth repeating blindly.
        is_veto = true;
        if need_score {
            score -= 500.0;
        }
    }
    if need_score {
        score += bias;
    }
    (is_veto, score)
}

fn root_veto_flags(
    game: &Game,
    actor: usize,
    options: &[ActionSlots],
    stalled: bool,
    failed: &[ActionSlots],
) -> Vec<bool> {
    options
        .iter()
        .map(|option| classify_root_option(game, actor, option, stalled, failed, false).0)
        .collect()
}

fn root_prior_distribution(
    game: &Game,
    actor: usize,
    options: &[ActionSlots],
    stalled: bool,
    failed: &[ActionSlots],
) -> RootPriorDistribution {
    let mut scores = Vec::with_capacity(options.len());
    let mut veto = Vec::with_capacity(options.len());
    for option in options {
        let (is_veto, score) = classify_root_option(game, actor, option, stalled, failed, true);
        veto.push(is_veto);
        scores.push(score);
    }
    let max_score = scores.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let temperature = if matches!(game.pending, Pending::SetPrices { .. }) {
        1.0
    } else {
        45.0
    };
    let weights: Vec<f64> = scores
        .iter()
        .map(|score| ((score - max_score) / temperature).exp().max(1e-9))
        .collect();
    let total: f64 = weights.iter().sum::<f64>().max(1e-9);
    RootPriorDistribution {
        probs: weights.into_iter().map(|weight| weight / total).collect(),
        veto,
    }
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
    time_budget_ms: Option<f64>,
    root_noise: Option<(f64, f64)>,
) -> Result<SearchOutput, String> {
    let actor = game.current_actor().ok_or("no current actor")?;
    if actor != seat {
        return Err("notYourTurn".into());
    }
    if game.over {
        return Err("game is over".into());
    }
    if !reuse_session {
        session.reset();
    } else if session.nodes.len() > MAX_CACHED_NODES {
        session.reset_tree();
    }
    let root_key = game.state_key();
    let root_index = if reuse_session {
        if let Some(&existing) = session.tt.get(&root_key) {
            existing
        } else {
            session.reset_tree();
            session.add_node(game.clone())
        }
    } else {
        session.add_node(game.clone())
    };
    let root_progress = if matches!(game.pending, Pending::None) {
        let progress = game.progress_key();
        if let Some((previous_progress, previous_action)) = session.last_decision.take() {
            if previous_progress == progress {
                let entry = session.failed_actions.entry(progress).or_default();
                if !entry.contains(&previous_action) {
                    entry.push(previous_action);
                }
            }
        }
        Some(progress)
    } else {
        None
    };
    let stalled = if let Some(progress) = root_progress {
        match session.progress_seen.get_mut(&progress) {
            Some(count) => {
                *count = count.saturating_add(1);
                true
            }
            None => {
                if session.progress_seen.len() < 4096 {
                    session.progress_seen.insert(progress, 1);
                }
                false
            }
        }
    } else {
        false
    };

    let mut rng = Rng::new(seed);
    let mut ctx = SearchContext::new(net, alpha);
    ctx.stalled = stalled;
    ctx.pricing_only = matches!(game.pending, Pending::SetPrices { .. });
    if let Some((alpha, mix)) = root_noise {
        ctx.root_noise_alpha = alpha;
        ctx.root_noise_mix = mix;
    }
    if let Some(progress) = root_progress {
        if let Some(failed) = session.failed_actions.get(&progress) {
            ctx.failed_actions = failed.clone();
        }
    }
    session.expand_node(root_index, true, &mut rng, &mut ctx);
    if session.nodes[root_index].dead_end || session.nodes[root_index].children.is_empty() {
        return Err("no legal actions".into());
    }
    let root_children = session.nodes[root_index].children.len();
    if root_children == 1 {
        let action = session.nodes[root_index].children[0].action;
        let visits = sims.max(1);
        let mut next = game.clone();
        next.apply_slots_for_ai(&action);
        let values = if next.over {
            utility_vec(&next)
        } else {
            leaf_values(&next, &mut ctx)
        };
        let n = game.players.len();
        let mut root_value = [0.0f32; 5];
        for offset in 0..n.min(5) {
            let seat = (actor + offset) % n;
            root_value[offset] = (2.0 * values[seat] - 1.0).clamp(-1.0, 1.0) as f32;
        }
        if let Some(progress) = root_progress {
            session.last_decision = Some((progress, action));
        }
        return Ok(SearchOutput {
            action,
            root: vec![(action, visits, values[actor as usize % n.max(1)])],
            root_value,
        });
    }

    let schedule = depth_schedule(sims.max(1));
    let deadline = time_budget_ms
        .filter(|ms| ms.is_finite() && *ms >= 0.0)
        .map(|ms| clock_ms() + ms);
    let mut executed = 0u32;
    let mut path = Vec::new();
    'passes: for (depth_limit, pass_sims) in schedule {
        for _ in 0..pass_sims {
            if let Some(deadline) = deadline {
                if executed > 0 && clock_ms() >= deadline {
                    break 'passes;
                }
            }
            session.simulate(root_index, 0, depth_limit, &mut rng, &mut ctx, &mut path);
            executed += 1;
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
    let mut chosen_idx = best_idx;
    let chosen_action = root.children[chosen_idx].action;
    let chosen_blocked = ctx.failed_actions.iter().any(|action| *action == chosen_action);
    if ctx.stalled && (is_pass_action(&chosen_action) || chosen_blocked) {
        let pick = |progress_only: bool, skip_failed: bool| -> Option<usize> {
            root.children
                .iter()
                .enumerate()
                .filter(|(_, child)| {
                    let action = &child.action;
                    if progress_only && !is_progress_action(action) {
                        return false;
                    }
                    if skip_failed && ctx.failed_actions.iter().any(|failed| failed == action) {
                        return false;
                    }
                    true
                })
                .max_by(|(_, a), (_, b)| {
                    a.visits.cmp(&b.visits).then_with(|| {
                        let qa = if a.visits > 0 {
                            a.value_sum[actor] / a.visits as f64
                        } else {
                            0.0
                        };
                        let qb = if b.visits > 0 {
                            b.value_sum[actor] / b.visits as f64
                        } else {
                            0.0
                        };
                        qa.total_cmp(&qb)
                    })
                })
                .map(|(idx, _)| idx)
        };
        if let Some(idx) = pick(true, true)
            .or_else(|| pick(false, true))
            .or_else(|| if ctx.failed_actions.is_empty() { None } else { pick(false, false) })
        {
            chosen_idx = idx;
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
    let action = root.children[chosen_idx].action;
    if let Some(progress) = root_progress {
        session.last_decision = Some((progress, action));
    }
    Ok(SearchOutput {
        action,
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
    search_impl(&mut session, game, seat, sims, seed, None, 0.0, false, None, None)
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
    search_impl(&mut session, game, seat, sims, seed, net, alpha, false, None, None)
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
    search_impl(session, game, seat, sims, seed, net, alpha, true, None, None)
}

/// Search with a wall-clock budget (milliseconds). At least one simulation is
/// always run; further deepening stops as soon as the deadline is reached.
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
    search_impl(session, game, seat, sims, seed, net, alpha, true, time_budget_ms, None)
}

/// Self-play search with optional Dirichlet root noise.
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
    let noise = if root_noise_alpha > 0.0 && root_noise_mix > 0.0 {
        Some((root_noise_alpha, root_noise_mix))
    } else {
        None
    };
    search_impl(session, game, seat, sims, seed, net, alpha, true, time_budget_ms, noise)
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
    let mut out = vec![0.0; n];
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
        out[seat] = (0.5 + 0.5 * value[offset].clamp(-1.0, 1.0)) as f64;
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

#[cfg(test)]
mod unit_tests {
    use super::*;

    #[test]
    fn depth_schedule_is_iterative_deepening_and_sums_budget() {
        let schedule = depth_schedule(64);
        assert!(schedule.len() >= 5);
        assert_eq!(schedule.last().unwrap().0, 64);
        assert!(schedule.last().unwrap().0 > 8);
        assert_eq!(schedule.iter().map(|(_, sims)| *sims as u32).sum::<u32>(), 64);
        for pair in schedule.windows(2) {
            assert!(pair[1].0 > pair[0].0);
        }
        let small = depth_schedule(16);
        assert_eq!(small.iter().map(|(_, sims)| *sims as u32).sum::<u32>(), 16);
        assert_eq!(small.last().unwrap().0, 16);
    }

    #[test]
    fn root_floor_applies_after_veto_and_guarantees_every_action_prior() {
        let mut priors = vec![1.0, 0.0, 0.0, 0.0];
        let veto = [true, false, false, false];
        apply_root_veto_and_floor(&mut priors, &veto);
        assert!((priors.iter().sum::<f64>() - 1.0).abs() < 1e-9);
        let floor = ROOT_PRIOR_FLOOR / priors.len() as f64;
        assert!(priors.iter().all(|p| *p + 1e-12 >= floor), "{priors:?}");
    }

    #[test]
    fn progressive_widening_has_no_permanent_cap() {
        let mut node = Node::new(crate::model::Game::new(crate::model::Config {
            players: 2,
            seed: 42,
            starting_options: vec![],
            map_tiles: None,
            version: None,
        }).unwrap());
        node.options = (0..300)
            .map(|_| (ActionSlots::empty(), 1.0 / 300.0))
            .collect();
        node.activate(node.desired_children(), 2);
        assert!(node.children.len() < node.options.len());
        node.visits = 100_000;
        node.activate(node.desired_children(), 2);
        assert_eq!(node.children.len(), node.options.len());
    }
}
