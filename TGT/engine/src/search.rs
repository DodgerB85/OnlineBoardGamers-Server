// Deterministic multi-player PUCT search used by the browser Wasm policy.
// Full-information: nodes keep complete positions and evaluate leaves with the
// heuristic from ai.rs. Each seat backs up its own utility component.
use crate::ai::{action_bias, filter_ai_actions, price_plan_action, raise_plan_action};
use crate::model::*;
use serde_json::{json, Value};

const MAX_DEPTH: usize = 8;
const ROOT_ACTION_LIMIT: usize = 48;
const ROOT_CANDIDATES: usize = 12;
const NODE_ACTION_LIMIT: usize = 18;
const EXPLORE: f64 = 1.4;

pub struct SearchResult {
    pub action: Value,
    pub root: Vec<(Value, u32, f64)>,
}

struct Child {
    action: Value,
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

    fn expand(&mut self, depth: usize, rng: &mut Rng) {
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
        } else if depth == 0 {
            root_priors(&self.state, actor, &options)
        } else {
            static_priors(&options)
        };
        for prior in &mut priors {
            *prior *= 0.8 + 0.4 * next_unit(rng);
        }
        if depth == 0 && options.len() > ROOT_CANDIDATES {
            let mut ranked: Vec<usize> = (0..options.len()).collect();
            ranked.sort_by(|a, b| priors[*b].total_cmp(&priors[*a]));
            ranked.truncate(ROOT_CANDIDATES);
            let mut kept_options = Vec::with_capacity(ROOT_CANDIDATES);
            let mut kept_priors = Vec::with_capacity(ROOT_CANDIDATES);
            for index in ranked {
                kept_options.push(options[index].clone());
                kept_priors.push(priors[index]);
            }
            options = kept_options;
            priors = kept_priors;
        }
        let total: f64 = priors.iter().sum::<f64>().max(1e-9);
        for prior in &mut priors {
            *prior /= total;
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

pub fn search(game: &Game, seat: usize, sims: u32, seed: u64) -> Result<SearchResult, String> {
    let actor = game.current_actor().ok_or("no current actor")?;
    if actor != seat {
        return Err("notYourTurn".into());
    }
    if game.over {
        return Err("game is over".into());
    }
    let mut rng = Rng::new(seed);
    let mut root = Node::new(game.clone());
    root.expand(0, &mut rng);
    if root.children.is_empty() {
        return Err("no legal actions".into());
    }
    if root.children.len() == 1 {
        let action = root.children[0].action.clone();
        let visits = sims.max(1);
        return Ok(SearchResult {
            root: vec![(action.clone(), visits, 0.5)],
            action,
        });
    }
    for _ in 0..sims.max(1) {
        simulate(&mut root, 0, &mut rng);
    }
    let mut best_idx = 0usize;
    let mut best_visits = 0u32;
    let mut best_q = f64::NEG_INFINITY;
    let mut best_prior = f64::NEG_INFINITY;
    let mut root_stats = Vec::with_capacity(root.children.len());
    for (idx, child) in root.children.iter().enumerate() {
        let q = if child.visits > 0 {
            child.value_sum[actor] / child.visits as f64
        } else {
            0.0
        };
        root_stats.push((child.action.clone(), child.visits, q));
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
    Ok(SearchResult {
        action: root.children[best_idx].action.clone(),
        root: root_stats,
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

fn simulate(node: &mut Node, depth: usize, rng: &mut Rng) -> Vec<f64> {
    if node.state.over || depth >= MAX_DEPTH {
        return utility_vec(&node.state);
    }
    if !node.expanded {
        node.expand(depth, rng);
    }
    if node.children.is_empty() {
        return utility_vec(&node.state);
    }
    let idx = node.select(rng);
    if node.children[idx].node.is_none() {
        let action = node.children[idx].action.clone();
        let mut child_state = node.state.clone();
        child_state.apply_for_ai(&action);
        node.children[idx].node = Some(Box::new(Node::new(child_state)));
    }
    let values = simulate(node.children[idx].node.as_mut().unwrap(), depth + 1, rng);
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

fn select_options(game: &Game, actor: usize, limit: usize, is_root: bool) -> Vec<Value> {
    if let Some(action) = price_plan_action(game, actor) {
        return vec![action];
    }
    if let Some(action) = raise_plan_action(game, actor) {
        return vec![action];
    }
    let mut options = game.search_actions(limit);
    if is_root {
        options = filter_ai_actions(game, actor, options);
    }
    let non_cancel: Vec<Value> = options
        .iter()
        .filter(|o| !is_cancel(o))
        .cloned()
        .collect();
    if !non_cancel.is_empty() {
        options = non_cancel;
    }
    if options.len() <= limit {
        return options;
    }
    let mut out: Vec<Value> = Vec::new();
    let mut groups: Vec<(String, Vec<Value>)> = Vec::new();
    for option in options {
        let kind = option["type"].as_str().unwrap_or("");
        if !is_bulk(kind) {
            if out.len() < limit {
                out.push(option);
            }
            continue;
        }
        let key = bulk_key(kind, &option);
        if key.starts_with("oc:") {
            // For one craftsman keep the option using the most Ekwensu cattle.
            if let Some((_, group)) = groups.iter_mut().find(|(k, _)| *k == key) {
                let old_use = group[0]["ekwensu_use"].as_i64().unwrap_or(0);
                let new_use = option["ekwensu_use"].as_i64().unwrap_or(0);
                if new_use > old_use {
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
                out.push(group[rounds[idx]].clone());
                rounds[idx] += 1;
                added = true;
            }
        }
        if !added || out.len() >= limit {
            break;
        }
    }
    if out.is_empty() {
        out.push(game.legal_actions().into_iter().next().unwrap_or(Value::Null));
    }
    out
}

fn is_bulk(kind: &str) -> bool {
    matches!(
        kind,
        "place_craftsman"
            | "choose_offering_craftsman"
            | "choose_offering_resource"
            | "build_monument"
            | "place_water"
            | "place_resource"
            | "bid"
            | "bid_aja"
    )
}

fn bulk_key(kind: &str, option: &Value) -> String {
    match kind {
        "place_craftsman" => format!("pc:{}:{}", option["tile"], option["rotation"]),
        "choose_offering_craftsman" => format!("oc:{}", option["primary_sq"]),
        "choose_offering_resource" => format!("or:{}", option["square"]),
        "build_monument" => format!("bm:{}", option["square"]),
        "place_water" => format!("pw:{}:{}", option["square"], option["rotation"]),
        "place_resource" => format!("pr:{}", option["square"]),
        "bid" => format!("bid:{}", option["amount"]),
        "bid_aja" => format!("bid_aja:{}", option["amount"]),
        _ => kind.to_string(),
    }
}

fn is_cancel(option: &Value) -> bool {
    matches!(
        option["type"].as_str().unwrap_or(""),
        "cancel_raise" | "cancel_place_craftsmen"
    )
}

fn static_priors(options: &[Value]) -> Vec<f64> {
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

fn root_priors(game: &Game, actor: usize, options: &[Value]) -> Vec<f64> {
    let mut scores = Vec::with_capacity(options.len());
    for option in options {
        let mut next = game.clone();
        next.apply_for_ai(option);
        let score = if option["type"].as_str() == Some("raise_monument") {
            match next.simulate_raise_completion(actor) {
                Some(done) => done.evaluate_for(actor),
                None => next.evaluate_for(actor) - 500.0,
            }
        } else if option["type"].as_str() == Some("begin_place_craftsmen") {
            let samples = next.search_actions(8);
            let mut any_placement = false;
            let mut best = f64::NEG_INFINITY;
            for placement in samples {
                if placement["type"].as_str() != Some("place_craftsman") {
                    continue;
                }
                any_placement = true;
                let mut after = next.clone();
                after.apply_for_ai(&placement);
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

fn next_unit(rng: &mut Rng) -> f64 {
    (rng.next_u64() >> 11) as f64 / (1u64 << 53) as f64
}
