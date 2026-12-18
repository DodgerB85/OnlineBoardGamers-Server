// Simple deterministic heuristic bot for TGT. Full-information: it scores a
// slimmed set of legal actions by simulating them and evaluating the resulting state.
use crate::data::*;
use crate::model::*;
use serde_json::Value;

const BULK_TYPES: [&str; 8] = [
    "place_craftsman",
    "choose_offering_craftsman",
    "choose_offering_resource",
    "build_monument",
    "place_water",
    "place_resource",
    "bid",
    "bid_aja",
];

impl Game {
    pub fn apply_for_ai(&mut self, action: &Value) {
        self.action_step += 1;
        self.apply_legal_pub(action);
    }

    pub fn ai_choose(&self, seat: usize) -> Result<Value, String> {
        self.ai_choose_excluding(seat, &[])
    }

    pub fn ai_choose_excluding(&self, seat: usize, exclude_types: &[&str]) -> Result<Value, String> {
        let actor = self.current_actor().ok_or("no current actor")?;
        if actor != seat {
            return Err("notYourTurn".into());
        }
        if let Some(action) = price_plan_action(self, actor) {
            return Ok(action);
        }
        if let Some(action) = raise_plan_action(self, actor) {
            return Ok(action);
        }
        let opts = filter_ai_actions(self, actor, self.legal_actions());
        if opts.is_empty() {
            return Err("no legal actions".into());
        }
        let filtered: Vec<Value> = if exclude_types.is_empty() {
            opts.clone()
        } else {
            opts.iter()
                .filter(|o| {
                    let t = o["type"].as_str().unwrap_or("");
                    !exclude_types.contains(&t)
                })
                .cloned()
                .collect()
        };
        let use_opts = if filtered.is_empty() { opts } else { filtered };
        let candidates = slim_options(&use_opts);
        let mut best = candidates[0].clone();
        let mut best_score = f64::NEG_INFINITY;
        for opt in candidates {
            let mut g = self.clone();
            g.apply_for_ai(&opt);
            let t = opt["type"].as_str().unwrap_or("");
            let score = if t == "raise_monument" {
                match g.simulate_raise_completion(seat) {
                    Some(done) => done.evaluate_for(seat) + action_bias(&opt),
                    None => g.evaluate_for(seat) - 500.0,
                }
            } else if t == "begin_place_craftsmen" {
                let has_next = g
                    .search_actions(4)
                    .iter()
                    .any(|o| o["type"].as_str() != Some("cancel_place_craftsmen"));
                if has_next {
                    g.evaluate_for(seat) + action_bias(&opt)
                } else {
                    g.evaluate_for(seat) - 500.0
                }
            } else {
                g.evaluate_for(seat) + action_bias(&opt)
            };
            if score > best_score {
                best_score = score;
                best = opt;
            }
        }
        Ok(best)
    }

    /// Greedy feasibility check: can the pending raise be completed with legal offerings?
    pub(crate) fn simulate_raise_completion(&self, seat: usize) -> Option<Game> {
        let mut g = self.clone();
        for _ in 0..40 {
            match &g.pending {
                Pending::Raise(ctx) if ctx.step == OfferStep::MoreMonuments => return Some(g),
                Pending::Raise(_) => {}
                _ => return Some(g),
            }
            let opts = g.legal_actions();
            let filtered: Vec<Value> = opts
                .into_iter()
                .filter(|o| o["type"].as_str() != Some("cancel_raise"))
                .collect();
            if filtered.is_empty() {
                return None;
            }
            let choice = choose_raise_option(&g, seat, &filtered)?;
            g.apply_for_ai(&choice);
        }
        None
    }

    pub(crate) fn evaluate_for(&self, seat: usize) -> f64 {
        if self.over {
            return if self.winner == Some(seat) { 100000.0 } else { -100000.0 };
        }
        let values = self.evaluate_all_raw();
        let mut val = values[seat];
        if self.current_actor() == Some(seat) {
            val += self.pending_bonus();
        }
        val
    }

    pub(crate) fn evaluate_all(&self) -> Vec<f64> {
        let mut out = self.evaluate_all_raw();
        if let Some(actor) = self.current_actor() {
            out[actor] += self.pending_bonus();
        }
        out
    }

    fn evaluate_all_raw(&self) -> Vec<f64> {
        let n = self.players.len();
        let mut progress = Vec::with_capacity(n);
        let mut base = Vec::with_capacity(n);
        for seat in 0..n {
            let p = &self.players[seat];
            let score = self.get_score(seat) as f64;
            let vr = self.get_vr(seat).max(1) as f64;
            let income = self.get_turn_end_cows(seat, 9) as f64;
            progress.push(score / vr);
            base.push(
                score * 5.0 - vr * 0.35 + p.cows as f64 * 1.1 + income * 3.2
                    + p.techs.len() as f64 * 1.2
                    + p.craftsmen.len() as f64 * 0.4,
            );
        }
        let mut out = Vec::with_capacity(n);
        let opp_count = n.saturating_sub(1).max(1) as f64;
        for seat in 0..n {
            let mut opp_best = 0.0f64;
            let mut opp_sum = 0.0f64;
            for i in 0..n {
                if i == seat {
                    continue;
                }
                let op = progress[i];
                if op > opp_best {
                    opp_best = op;
                }
                opp_sum += op;
            }
            let val = progress[seat] * 110.0 + base[seat]
                - (opp_best * 55.0 + (opp_sum / opp_count) * 20.0);
            out.push(val);
        }
        out
    }

    fn pending_bonus(&self) -> f64 {
        match &self.pending {
            Pending::Raise(ctx) => {
                if ctx.step == OfferStep::MoreMonuments {
                    return 4.0;
                }
                let actor = self.current_actor().unwrap_or(0);
                let level = self
                    .players
                    .iter()
                    .flat_map(|p| p.monuments.iter())
                    .find(|(sq, _)| *sq == ctx.target_sq)
                    .map(|(_, l)| *l)
                    .unwrap_or(1);
                let required = self.raise_required_goods(actor, level).max(1) as f64;
                let frac = (ctx.completed_goods.len() as f64 / required).min(1.0);
                let delta_score = if level >= 1 && (level as usize + 1) < MONUMENT_SCORE.len() {
                    (MONUMENT_SCORE[level as usize + 1] - MONUMENT_SCORE[level as usize]) as f64
                } else {
                    0.0
                };
                let vr = self.get_vr(actor).max(1) as f64;
                let mut bonus = frac * delta_score * (5.0 + 110.0 / vr);
                if let Some(sec) = &ctx.cur_secondary {
                    bonus += 2.0 + sec.resources.len() as f64;
                }
                if let Some(pri) = &ctx.cur_primary {
                    bonus += 3.0 + pri.resources.len() as f64;
                }
                bonus
            }
            Pending::PlaceCraftsmen => 0.8,
            Pending::SetPrices { .. } => 0.0,
            Pending::BuildMonument { .. } => 0.8,
            Pending::Anyanwu => 2.0,
            Pending::ChooseShamanResource { .. }
            | Pending::PlaceShamanResource { .. }
            | Pending::PlaceWater { .. } => 0.8,
            Pending::None => 0.0,
        }
    }
}
/// Drop root-level menu actions that would immediately dead-end: raises the
/// greedy planner cannot finish, and build-craftsmen openings with nowhere to place.
pub(crate) fn filter_ai_actions(game: &Game, actor: usize, options: Vec<Value>) -> Vec<Value> {
    let has_raise = options.iter().any(|o| o["type"].as_str() == Some("raise_monument"));
    let has_begin = options
        .iter()
        .any(|o| o["type"].as_str() == Some("begin_place_craftsmen"));
    if !has_raise && !has_begin {
        return options;
    }
    options
        .into_iter()
        .filter(|o| match o["type"].as_str() {
            Some("raise_monument") => {
                let mut next = game.clone();
                next.apply_for_ai(o);
                next.simulate_raise_completion(actor).is_some()
            }
            Some("begin_place_craftsmen") => {
                let mut next = game.clone();
                next.apply_for_ai(o);
                next.search_actions(8)
                    .iter()
                    .any(|x| x["type"].as_str() == Some("place_craftsman"))
            }
            _ => true,
        })
        .collect()
}

fn choose_raise_option(g: &Game, seat: usize, filtered: &[Value]) -> Option<Value> {
    if let Some(o) = filtered
        .iter()
        .find(|o| o["type"].as_str() == Some("choose_offering_resource"))
    {
        return Some(o.clone());
    }
    if let Some(o) = filtered
        .iter()
        .find(|o| o["type"].as_str() == Some("skip_secondary_resource"))
    {
        return Some(o.clone());
    }
    if let Some(o) = filtered
        .iter()
        .find(|o| o["type"].as_str() == Some("finish_raise"))
    {
        return Some(o.clone());
    }
    // Cheapest craftsman, preferring primary craftsmen (secondary craftsmen
    // need a related primary partner and are the usual dead end).
    let mut best: Option<&Value> = None;
    let mut best_cost = i32::MAX;
    for o in filtered {
        let mut cost = offering_cost_estimate(g, seat, o);
        if o["type"].as_str() == Some("choose_offering_craftsman") {
            let sq = o["primary_sq"].as_i64().unwrap_or(-1) as usize;
            let tile = g.get_craftsman_data_from_any_sq_strict(sq).1;
            if is_sec_craftsman(tile) {
                cost += 1000;
            }
        }
        if cost < best_cost {
            best_cost = cost;
            best = Some(o);
        }
    }
    best.cloned().or_else(|| filtered.first().cloned())
}

/// Deterministic next action for an in-progress raise (non-MoreMonuments so
/// completion is still needed). Picks an action that keeps completion feasible.
pub(crate) fn raise_plan_action(game: &Game, actor: usize) -> Option<Value> {
    let Pending::Raise(ctx) = &game.pending else {
        return None;
    };
    if ctx.step == OfferStep::MoreMonuments {
        return None;
    }
    let filtered: Vec<Value> = game
        .legal_actions()
        .into_iter()
        .filter(|o| o["type"].as_str() != Some("cancel_raise"))
        .collect();
    if filtered.is_empty() {
        return Some(serde_json::json!({"type": "cancel_raise"}));
    }
    let default = choose_raise_option(game, actor, &filtered).unwrap_or_else(|| filtered[0].clone());
    let mut tries = 0usize;
    for candidate in std::iter::once(&default).chain(filtered.iter().filter(|o| *o != &default)) {
        let mut next = game.clone();
        next.apply_for_ai(candidate);
        if next.simulate_raise_completion(actor).is_some() {
            return Some(candidate.clone());
        }
        tries += 1;
        if tries >= 16 {
            break;
        }
    }
    Some(serde_json::json!({"type": "cancel_raise"}))
}

/// Deterministic price plan: raise every owned craftsman to 3, then confirm.
/// One action per aiMove call, so there is never a no-op set_price loop.
pub(crate) fn price_plan_action(game: &Game, actor: usize) -> Option<Value> {
    let Pending::SetPrices { staged, .. } = &game.pending else {
        return None;
    };
    for tile in CRAFTSMEN_TILES {
        if !game.tile_owned(actor, tile) {
            continue;
        }
        let slot = if tile == BLACKSMITH_TILE { 7usize } else { tile as usize };
        if staged[slot] < 3 {
            return Some(serde_json::json!({"type": "set_price", "tile": tile, "price": 3}));
        }
    }
    Some(serde_json::json!({"type": "confirm_prices"}))
}

fn offering_cost_estimate(g: &Game, seat: usize, opt: &Value) -> i32 {
    let sq = opt["primary_sq"].as_i64().unwrap_or(-1) as i16;
    let ekwensu = opt["ekwensu_use"].as_i64().unwrap_or(0) as i32;
    for (owner, p) in g.players.iter().enumerate() {
        for (c_sq, tile, _) in &p.craftsmen {
            if *c_sq == sq {
                let base = g.get_price_for_craftsman(owner, *tile, seat, true) as i32;
                return base - ekwensu.min(base);
            }
        }
    }
    9999
}

pub(crate) fn slim_options(opts: &[Value]) -> Vec<Value> {
    if opts.len() <= 60 {
        return opts.to_vec();
    }
    let mut out: Vec<Value> = Vec::new();
    for o in opts {
        let t = o["type"].as_str().unwrap_or("");
        if !BULK_TYPES.contains(&t) {
            out.push(o.clone());
        }
    }
    let mut seen: Vec<String> = Vec::new();
    for o in opts.iter() {
        let t = o["type"].as_str().unwrap_or("");
        if !BULK_TYPES.contains(&t) {
            continue;
        }
        let key = match t {
            "place_craftsman" => format!("pc:{}:{}", o["tile"], o["rotation"]),
            "choose_offering_craftsman" => format!("oc:{}", o["primary_sq"]),
            "choose_offering_resource" => "or".to_string(),
            "build_monument" => "bm".to_string(),
            "place_water" => "pw".to_string(),
            "place_resource" => "pr".to_string(),
            "bid" => "bid".to_string(),
            "bid_aja" => "bid_aja".to_string(),
            _ => t.to_string(),
        };
        if !seen.contains(&key) {
            seen.push(key);
            out.push(o.clone());
        } else if t == "choose_offering_craftsman" {
            // Keep the option using the most Ekwensu cattle for each craftsman.
            if let Some(pos) = out.iter().position(|x| {
                x["type"].as_str() == Some("choose_offering_craftsman")
                    && x["primary_sq"] == o["primary_sq"]
            }) {
                let old_use = out[pos]["ekwensu_use"].as_i64().unwrap_or(0);
                let new_use = o["ekwensu_use"].as_i64().unwrap_or(0);
                if new_use > old_use {
                    out[pos] = o.clone();
                }
            }
        }
    }
    if out.is_empty() {
        out.push(opts[0].clone());
    }
    out
}

pub(crate) fn action_bias(opt: &Value) -> f64 {
    let t = opt["type"].as_str().unwrap_or("");
    match t {
        "cancel_raise" | "cancel_place_craftsmen" => -1000.0,
        "ignore_aje_shaluga" => 0.5,
        "confirm_prices" => 12.0,
        "finish_raise" => 10.0,
        "confirm_placements" => 3.0,
        "finish_build_monument" => 2.0,
        "choose_god" => 15.0,
        "choose_spec" => 13.0,
        "use_herd" | "use_nomads" | "use_builder" | "use_rain" | "use_shaman" => 8.0,
        "build_monument" => 5.0,
        "raise_monument" => 9.0,
        "begin_place_craftsmen" => 5.0,
        "place_craftsman" => 3.0,
        "choose_offering_craftsman" => 0.5,
        "choose_offering_resource" => 0.5,
        "place_water" | "place_resource" | "choose_shaman_resource" => 2.0,
        "choose_anyanwu_monument" => 5.0,
        "skip_secondary_resource" => 0.0,
        "bid" => {
            let amount = opt["amount"].as_i64().unwrap_or(0) as f64;
            if amount == 0.0 { 2.0 } else { -0.2 * amount }
        }
        "bid_aja" => -2.0,
        "end_turn" => 0.0,
        _ => 0.0,
    }
}

#[allow(dead_code)]
fn _keep_crafscore_reference(tile: i8) -> i16 {
    CRAFTSMEN_SCORE[tile as usize]
}
