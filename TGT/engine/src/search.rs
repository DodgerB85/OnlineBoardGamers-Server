// Deterministic multi-player PUCT search used by the browser Wasm policy.
// Full-information: nodes keep complete positions and evaluate leaves with the
// heuristic from ai.rs. Each seat backs up its own utility component.
use crate::action_codec::*;
use crate::ai::{
    action_bias, best_price_action, filter_ai_actions, filter_forced_build, price_choice_scores,
    price_options, raise_plan_slots,
};
use crate::features;
use crate::model::*;
use crate::nn::{softmax, Net, NetScratch};
use serde_json::{json, Value};

const MAX_DEPTH: usize = 8;
const ROOT_ACTION_LIMIT: usize = 48;
const ROOT_CANDIDATES: usize = 12;
const NODE_ACTION_LIMIT: usize = 18;
const EXPLORE: f64 = 1.4;
// Keep enough prior mass on low-net-prior root candidates that PUCT with a
// small simulation budget actually evaluates them instead of locking onto a
// single high-Q action (e.g. endless end_turn when near the VR target).
const ROOT_PRIOR_FLOOR: f64 = 0.35;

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

struct Child {
    action: ActionSlots,
    prior: f64,
    visits: u32,
    value_sum: Vec<f64>,
    node: Option<Box<Node>>,
}

struct Node {
    state: Game,
    actor: Option<usize>,
    expanded: bool,
    children: Vec<Child>,
}

impl Node {
    fn new(state: Game) -> Self {
        let actor = state.current_actor();
        Node {
            state,
            actor,
            expanded: false,
            children: Vec::new(),
        }
    }

    fn expand(&mut self, depth: usize, rng: &mut Rng, ctx: &mut SearchContext) {
        self.expanded = true;
        let actor = match self.actor {
            Some(a) => a,
            None => return,
        };
        let limit = if depth == 0 {
            ROOT_ACTION_LIMIT
        } else {
            NODE_ACTION_LIMIT
        };
        let mut options = select_options(&self.state, actor, limit, depth == 0);
        if options.is_empty() {
            return;
        }
        let mut priors = if options.len() == 1 {
            vec![1.0]
        } else {
            let use_nn = ctx.use_net();
            let use_heur = !use_nn || ctx.alpha < 1.0;
            let heur = if use_heur {
                if depth == 0 {
                    root_priors(&self.state, actor, &options)
                } else {
                    static_priors(&options)
                }
            } else {
                vec![0.0; options.len()]
            };
            let mut values = vec![0.0f64; options.len()];
            if use_nn {
                let nn = ctx.net_priors(&self.state, actor, &options);
                let alpha = ctx.alpha;
                for (index, value) in values.iter_mut().enumerate() {
                    *value = if use_heur {
                        heur[index] * (1.0 - alpha) + nn[index] * alpha
                    } else {
                        nn[index]
                    };
                }
            } else {
                values = heur;
            }
            for prior in &mut values {
                *prior *= 0.8 + 0.4 * next_unit(rng);
            }
            values
        };
        if depth == 0 && options.len() > ROOT_CANDIDATES {
            let mut ranked: Vec<usize> = (0..options.len()).collect();
            ranked.sort_by(|a, b| priors[*b].total_cmp(&priors[*a]));
            ranked.truncate(ROOT_CANDIDATES);
            let mut kept_options = Vec::with_capacity(ROOT_CANDIDATES);
            let mut kept_priors = Vec::with_capacity(ROOT_CANDIDATES);
            for index in ranked {
                kept_options.push(options[index]);
                kept_priors.push(priors[index]);
            }
            options = kept_options;
            priors = kept_priors;
        }
        let total: f64 = priors.iter().sum::<f64>().max(1e-9);
        for prior in &mut priors {
            *prior /= total;
        }
        if depth == 0 {
            blend_root_prior_floor(&mut priors);
        }
        let n = self.state.players.len();
        self.children = options
            .into_iter()
            .zip(priors)
            .map(|(action, prior)| Child {
                action,
                prior,
                visits: 0,
                value_sum: vec![0.0; n],
                node: None,
            })
            .collect();
    }

    fn select(&self, rng: &mut Rng) -> usize {
        let actor = self.actor.unwrap_or(0);
        let total: f64 = self.children.iter().map(|c| c.visits as f64).sum::<f64>();
        let sqrt_total = (total + 1.0).sqrt();
        let mut best = 0usize;
        let mut best_score = f64::NEG_INFINITY;
        let mut ties = 0usize;
        for (idx, child) in self.children.iter().enumerate() {
            let q = if child.visits > 0 {
                child.value_sum[actor] / child.visits as f64
            } else {
                0.5
            };
            let u = EXPLORE * child.prior * sqrt_total / (1.0 + child.visits as f64);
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
}

fn price_search(
    game: &Game,
    actor: usize,
    sims: u32,
    net: Option<&Net>,
    alpha: f64,
) -> Result<SearchOutput, String> {
    let options = price_options(game, actor, game.legal_action_slots());
    let scored = price_choice_scores(game, actor, &options);
    let mut heur_index = 0usize;
    let mut best_score = f64::NEG_INFINITY;
    for (index, (_, score)) in scored.iter().enumerate() {
        if *score > best_score + 1e-12 {
            best_score = *score;
            heur_index = index;
        }
    }
    if options.is_empty() {
        return Err("no legal actions".into());
    }
    let count = options.len();
    let mut probs = vec![0.0f64; count];
    if let Some(net) = net {
        let blend = alpha.clamp(0.0, 1.0);
        if blend > 0.0 {
            let mut features = features::encode_features(game, actor);
            features.shrink_to_fit();
            let mut scratch = net.scratch();
            let logits = net.action_logits_into(&features, &options, &mut scratch);
            let net_probs = softmax(&logits);
            for (index, prob) in probs.iter_mut().enumerate() {
                *prob = blend * net_probs.get(index).copied().unwrap_or(0.0);
            }
            probs[heur_index] += 1.0 - blend;
        } else {
            probs[heur_index] = 1.0;
        }
    } else {
        probs[heur_index] = 1.0;
    }
    let mut best_index = 0usize;
    let mut best_prob = f64::NEG_INFINITY;
    for (index, prob) in probs.iter().enumerate() {
        if *prob > best_prob + 1e-12 {
            best_prob = *prob;
            best_index = index;
        }
    }
    let total = sims.max(1);
    let scaled: Vec<f64> = probs.iter().map(|prob| prob * total as f64).collect();
    let mut visits: Vec<u32> = scaled.iter().map(|value| value.floor() as u32).collect();
    let used: u32 = visits.iter().sum();
    let mut remainders: Vec<usize> = (0..count).collect();
    remainders.sort_by(|a, b| {
        let ra = scaled[*a] - visits[*a] as f64;
        let rb = scaled[*b] - visits[*b] as f64;
        rb.total_cmp(&ra)
            .then_with(|| probs[*b].total_cmp(&probs[*a]))
            .then_with(|| a.cmp(b))
    });
    for &index in remainders.iter().take(total.saturating_sub(used) as usize) {
        visits[index] += 1;
    }
    let action = options[best_index];
    let root = options
        .into_iter()
        .enumerate()
        .map(|(index, option)| {
            let q = if index == best_index { 1.0 } else { 0.0 };
            (option, visits[index], q)
        })
        .collect();
    Ok(SearchOutput {
        action,
        root,
        root_value: [0.0; 5],
    })
}

fn search_impl(
    game: &Game,
    seat: usize,
    sims: u32,
    seed: u64,
    net: Option<&Net>,
    alpha: f64,
) -> Result<SearchOutput, String> {
    let actor = game.current_actor().ok_or("no current actor")?;
    if actor != seat {
        return Err("notYourTurn".into());
    }
    if game.over {
        return Err("game is over".into());
    }
    if matches!(game.pending, Pending::SetPrices { .. }) {
        return price_search(game, actor, sims, net, alpha);
    }
    let mut rng = Rng::new(seed);
    let mut ctx = SearchContext::new(net, alpha);
    let mut root = Node::new(game.clone());
    root.expand(0, &mut rng, &mut ctx);
    if root.children.is_empty() {
        return Err("no legal actions".into());
    }
    if root.children.len() == 1 {
        let action = root.children[0].action;
        let visits = sims.max(1);
        return Ok(SearchOutput {
            action,
            root: vec![(action, visits, 0.5)],
            root_value: [0.0; 5],
        });
    }
    for _ in 0..sims.max(1) {
        simulate(&mut root, 0, &mut rng, &mut ctx);
    }
    let n = game.players.len();
    let mut best_idx = 0usize;
    let mut best_visits = 0u32;
    let mut best_q = f64::NEG_INFINITY;
    let mut best_prior = f64::NEG_INFINITY;
    let mut root_stats = Vec::with_capacity(root.children.len());
    let mut value_sum = vec![0.0f64; n];
    let mut value_visits = 0u32;
    for (idx, child) in root.children.iter().enumerate() {
        let q = if child.visits > 0 {
            child.value_sum[actor] / child.visits as f64
        } else {
            0.0
        };
        root_stats.push((child.action, child.visits, q));
        if child.visits > 0 {
            value_visits += child.visits;
            for seat_index in 0..n {
                value_sum[seat_index] += child.value_sum[seat_index];
            }
        }
        let better = child.visits > best_visits
            || (child.visits == best_visits
                && (q > best_q + 1e-9
                    || ((q - best_q).abs() <= 1e-9 && child.prior > best_prior + 1e-12)));
        if better {
            best_visits = child.visits;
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
    search_impl(game, seat, sims, seed, None, 0.0).map(|out| (out.action, out.root))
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
    search_impl(game, seat, sims, seed, net, alpha)
}

pub fn search(game: &Game, seat: usize, sims: u32, seed: u64) -> Result<SearchResult, String> {
    let output = search_impl(game, seat, sims, seed, None, 0.0)?;
    Ok(SearchResult {
        action: output.action.to_value(),
        root: output
            .root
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

fn simulate(node: &mut Node, depth: usize, rng: &mut Rng, ctx: &mut SearchContext) -> Vec<f64> {
    if node.state.over {
        return utility_vec(&node.state);
    }
    if depth >= MAX_DEPTH {
        return leaf_values(&node.state, ctx);
    }
    if !node.expanded {
        node.expand(depth, rng, ctx);
    }
    if node.children.is_empty() {
        return leaf_values(&node.state, ctx);
    }
    let idx = node.select(rng);
    if node.children[idx].node.is_none() {
        let action = node.children[idx].action;
        let mut child_state = node.state.clone();
        child_state.apply_slots_for_ai(&action);
        node.children[idx].node = Some(Box::new(Node::new(child_state)));
    }
    let values = simulate(node.children[idx].node.as_mut().unwrap(), depth + 1, rng, ctx);
    let child = &mut node.children[idx];
    child.visits += 1;
    for (slot, value) in child.value_sum.iter_mut().zip(values.iter()) {
        *slot += *value;
    }
    values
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

fn select_options(
    game: &Game,
    actor: usize,
    limit: usize,
    is_root: bool,
) -> Vec<ActionSlots> {
    if matches!(game.pending, Pending::SetPrices { .. }) {
        return best_price_action(game, actor)
            .into_iter()
            .collect();
    }
    if let Some(action) = raise_plan_slots(game, actor) {
        return vec![action];
    }
    let mut options = game.search_action_slots(limit);
    if is_root {
        options = filter_ai_actions(game, actor, options);
    } else if matches!(game.pending, Pending::PlaceCraftsmen) && !crate::ai::placed_new_craftsman(game, actor) {
        options.retain(|o| o.kind != KIND_CONFIRM_PLACEMENTS);
    }
    filter_forced_build(game, actor, &mut options);
    let non_cancel: Vec<ActionSlots> = options
        .iter()
        .filter(|o| !o.is_cancel())
        .copied()
        .collect();
    if !non_cancel.is_empty() {
        options = non_cancel;
    }
    if options.len() <= limit {
        return options;
    }
    let mut out: Vec<ActionSlots> = Vec::new();
    let mut groups: Vec<((u16, u16, u16), Vec<ActionSlots>)> = Vec::new();
    for option in options {
        if !is_bulk(option.kind) {
            if out.len() < limit {
                out.push(option);
            }
            continue;
        }
        let key = bulk_key(&option);
        if option.kind == KIND_CHOOSE_OFFERING_CRAFTSMAN {
            // For one craftsman keep the option using the most Ekwensu cattle.
            if let Some((_, group)) = groups.iter_mut().find(|(k, _)| *k == key) {
                if option.extra > group[0].extra {
                    group[0] = option;
                }
            } else {
                groups.push((key, vec![option]));
            }
            continue;
        }
        if let Some((_, group)) = groups.iter_mut().find(|(k, _)| *k == key) {
            group.push(option);
        } else {
            groups.push((key, vec![option]));
        }
    }
    if out.len() >= limit {
        out.truncate(limit);
        return out;
    }
    // Round-robin across spatial / magnitude buckets so every tile, rotation,
    // resource, square or bid amount gets represented when actions are capped.
    let mut rounds = vec![0usize; groups.len()];
    loop {
        let mut added = false;
        for (idx, (_, group)) in groups.iter().enumerate() {
            if out.len() >= limit {
                break;
            }
            if rounds[idx] < group.len() {
                out.push(group[rounds[idx]]);
                rounds[idx] += 1;
                added = true;
            }
        }
        if !added || out.len() >= limit {
            break;
        }
    }
    if out.is_empty() {
        if let Some(first) = game.legal_action_slots().into_iter().next() {
            out.push(first);
        }
    }
    out
}

fn is_bulk(kind: u16) -> bool {
    matches!(
        kind,
        KIND_PLACE_CRAFTSMAN
            | KIND_CHOOSE_OFFERING_CRAFTSMAN
            | KIND_CHOOSE_OFFERING_RESOURCE
            | KIND_BUILD_MONUMENT
            | KIND_PLACE_WATER
            | KIND_PLACE_RESOURCE
            | KIND_BID
            | KIND_BID_AJA
    )
}

fn bulk_key(option: &ActionSlots) -> (u16, u16, u16) {
    match option.kind {
        KIND_PLACE_CRAFTSMAN => (option.kind, option.tile, option.rotation),
        KIND_CHOOSE_OFFERING_CRAFTSMAN | KIND_CHOOSE_OFFERING_RESOURCE
        | KIND_BUILD_MONUMENT | KIND_PLACE_RESOURCE => (option.kind, option.square, 0),
        KIND_PLACE_WATER => (option.kind, option.square, option.rotation),
        KIND_BID | KIND_BID_AJA => (option.kind, option.amount, 0),
        kind => (kind, 0, 0),
    }
}

fn static_priors(options: &[ActionSlots]) -> Vec<f64> {
    let weights: Vec<f64> = options
        .iter()
        .map(|o| {
            let bias = action_bias(o);
            if bias <= -50.0 {
                0.0001
            } else {
                (bias / 6.0).exp().clamp(0.05, 50.0)
            }
        })
        .collect();
    let total: f64 = weights.iter().sum::<f64>().max(1e-9);
    weights.into_iter().map(|w| w / total).collect()
}

fn root_priors(game: &Game, actor: usize, options: &[ActionSlots]) -> Vec<f64> {
    let mut scores = Vec::with_capacity(options.len());
    for option in options {
        let mut next = game.clone();
        next.apply_slots_for_ai(option);
        let score = if option.kind == KIND_RAISE_MONUMENT {
            match next.simulate_raise_completion(actor) {
                Some(done) => done.evaluate_for(actor),
                None => next.evaluate_for(actor) - 500.0,
            }
        } else if option.kind == KIND_BEGIN_PLACE_CRAFTSMEN {
            let samples = next.search_action_slots(8);
            let mut any_placement = false;
            let mut best = f64::NEG_INFINITY;
            for placement in samples {
                if placement.kind != KIND_PLACE_CRAFTSMAN {
                    continue;
                }
                any_placement = true;
                let mut after = next.clone();
                after.apply_slots_for_ai(&placement);
                best = best.max(after.evaluate_for(actor));
            }
            if any_placement {
                best
            } else {
                next.evaluate_for(actor) - 500.0
            }
        } else {
            next.evaluate_for(actor)
        };
        scores.push(score + action_bias(option));
    }
    let max_score = scores.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let weights: Vec<f64> = scores
        .iter()
        .map(|s| ((s - max_score) / 45.0).exp().max(1e-6))
        .collect();
    let total: f64 = weights.iter().sum::<f64>().max(1e-9);
    weights.into_iter().map(|w| w / total).collect()
}

/// Mix a small uniform component into normalised root priors so top-12
/// candidate pruning plus a tiny net logit cannot hide an action from PUCT.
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
