// Deterministic heuristic bot for TGT. Full-information: it scores every legal
// action by simulating it and evaluating the resulting state, with large
// dead-end penalties instead of hard filters.
use crate::action_codec::*;
use crate::data::*;
use crate::model::*;
use serde_json::Value;

/// Tunable weights of the one-ply heuristic action judge. Defaults reproduce
/// the original heuristic exactly. Order of `to_vec`/`from_vec` is the CMA-ES
/// parameter order: scalar fields first, then thirty-one action-kind biases.
#[derive(Clone, Debug)]
pub struct JudgeWeights {
    pub progress: f64,
    pub score: f64,
    pub vr: f64,
    pub cows: f64,
    pub income: f64,
    pub techs: f64,
    pub craftsmen: f64,
    pub opp_best: f64,
    pub opp_avg: f64,
    pub price: f64,
    pub pending: f64,
    pub bid_pass: f64,
    pub bid_amount: f64,
    pub action_bias: [f64; ACTION_KINDS.len()],
    pub monuments: f64,
    pub turn: f64,
}

impl Default for JudgeWeights {
    fn default() -> Self {
        let mut action_bias = [0.0; ACTION_KINDS.len()];
        for (kind, slot) in action_bias.iter_mut().enumerate() {
            *slot = match kind as u16 {
                KIND_CANCEL_RAISE | KIND_CANCEL_PLACE_CRAFTSMEN => -1000.0,
                KIND_IGNORE_AJE_SHALUGA => 0.5,
                KIND_FINISH_RAISE => 10.0,
                KIND_CONFIRM_PLACEMENTS => 3.0,
                KIND_FINISH_BUILD_MONUMENT => 2.0,
                KIND_CHOOSE_GOD => 15.0,
                KIND_CHOOSE_SPEC => 13.0,
                KIND_USE_HERD
                | KIND_USE_NOMADS
                | KIND_USE_BUILDER
                | KIND_USE_RAIN
                | KIND_USE_SHAMAN => 8.0,
                KIND_BUILD_MONUMENT => 5.0,
                KIND_RAISE_MONUMENT => 9.0,
                KIND_BEGIN_PLACE_CRAFTSMEN => 5.0,
                KIND_PLACE_CRAFTSMAN => 3.0,
                KIND_CHOOSE_OFFERING_CRAFTSMAN | KIND_CHOOSE_OFFERING_RESOURCE => 0.5,
                KIND_PLACE_WATER | KIND_PLACE_RESOURCE | KIND_CHOOSE_SHAMAN_RESOURCE => 2.0,
                KIND_CHOOSE_ANYANWU_MONUMENT => 5.0,
                KIND_BID_AJA => -2.0,
                _ => 0.0,
            };
        }
        JudgeWeights {
            progress: 110.0,
            score: 5.0,
            vr: 0.35,
            cows: 1.1,
            income: 3.2,
            techs: 1.2,
            craftsmen: 0.4,
            opp_best: 55.0,
            opp_avg: 20.0,
            price: 1.0,
            pending: 1.0,
            bid_pass: 2.0,
            bid_amount: -0.2,
            action_bias,
            monuments: 0.0,
            turn: 0.0,
        }
    }
}

impl JudgeWeights {
    pub fn to_vec(&self) -> Vec<f64> {
        let mut out = vec![
            self.progress,
            self.score,
            self.vr,
            self.cows,
            self.income,
            self.techs,
            self.craftsmen,
            self.opp_best,
            self.opp_avg,
            self.price,
            self.pending,
            self.bid_pass,
            self.bid_amount,
        ];
        out.extend_from_slice(&self.action_bias);
        out.push(self.monuments);
        out.push(self.turn);
        out
    }

    pub fn from_vec(values: &[f64]) -> Result<Self, String> {
        let base = 13 + ACTION_KINDS.len();
        if values.len() != base && values.len() != base + 2 {
            return Err(format!(
                "judge weights need {} or {} values, got {}",
                base,
                base + 2,
                values.len()
            ));
        }
        if let Some(pos) = values.iter().position(|value| !value.is_finite()) {
            return Err(format!("judge weight {pos} is not finite"));
        }
        let mut weights = JudgeWeights::default();
        weights.progress = values[0];
        weights.score = values[1];
        weights.vr = values[2];
        weights.cows = values[3];
        weights.income = values[4];
        weights.techs = values[5];
        weights.craftsmen = values[6];
        weights.opp_best = values[7];
        weights.opp_avg = values[8];
        weights.price = values[9];
        weights.pending = values[10];
        weights.bid_pass = values[11];
        weights.bid_amount = values[12];
        weights.action_bias = values[13..base]
            .try_into()
            .map_err(|_| "bad action bias length")?;
        if values.len() == base + 2 {
            weights.monuments = values[base];
            weights.turn = values[base + 1];
        }
        Ok(weights)
    }

    pub fn load_file(path: &std::path::Path) -> Result<Self, String> {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let values: Vec<f64> = serde_json::from_str(&text)
            .map_err(|e| format!("{}: cannot parse judge weights: {e}", path.display()))?;
        JudgeWeights::from_vec(&values).map_err(|e| format!("{}: {e}", path.display()))
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(&self.to_vec()).unwrap_or_else(|_| "[]".to_string())
    }
}

impl Game {
    pub fn apply_for_ai(&mut self, action: &Value) {
        if let Ok(slots) = encode_action_slots(action) {
            self.apply_slots_for_ai(&slots);
        }
    }

    pub fn apply_slots_for_ai(&mut self, action: &ActionSlots) {
        self.action_step += 1;
        self.apply_legal_pub(action);
    }

    pub fn ai_choose(&self, seat: usize) -> Result<Value, String> {
        self.ai_choose_slots(seat).map(|action| action.to_value())
    }

    pub fn ai_choose_excluding(&self, seat: usize, exclude_types: &[&str]) -> Result<Value, String> {
        self.ai_choose_slots_excluding(seat, exclude_types)
            .map(|action| action.to_value())
    }

    pub fn ai_choose_slots(&self, seat: usize) -> Result<ActionSlots, String> {
        self.ai_choose_slots_excluding(seat, &[])
    }

    pub fn ai_choose_slots_with(
        &self,
        seat: usize,
        weights: &JudgeWeights,
    ) -> Result<ActionSlots, String> {
        self.ai_choose_slots_excluding_with(seat, &[], weights)
    }

    pub fn ai_choose_slots_excluding(
        &self,
        seat: usize,
        exclude_types: &[&str],
    ) -> Result<ActionSlots, String> {
        self.ai_choose_slots_excluding_with(seat, exclude_types, &JudgeWeights::default())
    }

    pub fn ai_choose_slots_excluding_with(
        &self,
        seat: usize,
        exclude_types: &[&str],
        weights: &JudgeWeights,
    ) -> Result<ActionSlots, String> {
        let actor = self.current_actor().ok_or("no current actor")?;
        if actor != seat {
            return Err("notYourTurn".into());
        }
        let all_opts = self.legal_action_slots();
        if all_opts.is_empty() {
            return Err("no legal actions".into());
        }
        let mut candidates: Vec<ActionSlots> = if exclude_types.is_empty() {
            all_opts.clone()
        } else {
            all_opts
                .iter()
                .filter(|o| !exclude_types.contains(&ACTION_KINDS[o.kind as usize]))
                .copied()
                .collect()
        };
        if candidates.is_empty() {
            candidates = all_opts;
        }
        let mut best = candidates[0];
        let mut best_score = f64::NEG_INFINITY;
        for opt in candidates {
            let mut g = self.clone();
            g.apply_slots_for_ai(&opt);
            // Dead-end penalties dwarf board evaluation so an impossible raise
            // or forced-build pass is never chosen over a legal alternative.
            let dead_end = -1_000_000.0;
            let mut score = if opt.kind == KIND_RAISE_MONUMENT {
                match g.simulate_raise_completion(seat) {
                    Some(done) => done.evaluate_for_with(seat, weights),
                    None => g.evaluate_for_with(seat, weights) + dead_end,
                }
            } else if opt.kind == KIND_BEGIN_PLACE_CRAFTSMEN {
                let has_next = g
                    .legal_action_slots()
                    .iter()
                    .any(|o| o.kind == KIND_PLACE_CRAFTSMAN);
                if has_next {
                    g.evaluate_for_with(seat, weights)
                } else {
                    g.evaluate_for_with(seat, weights) + dead_end
                }
            } else {
                g.evaluate_for_with(seat, weights)
            };
            if opt.kind == KIND_CONFIRM_PLACEMENTS
                && matches!(self.pending, Pending::PlaceCraftsmen)
                && !placed_new_craftsman(self, actor)
            {
                score += dead_end;
            }
            if matches!(&self.pending, Pending::Raise(_))
                && g.simulate_raise_completion(seat).is_none()
            {
                score += dead_end;
            }
            if opt.kind == KIND_END_TURN
                && self.phase == PHASE_BUILD
                && matches!(self.pending, Pending::None)
                && !self.flags.actions_taken.contains(&ACT_BUILD_MON)
                && self
                    .legal_action_slots()
                    .iter()
                    .any(|o| o.kind == KIND_BUILD_MONUMENT)
            {
                score += dead_end;
            }
            if opt.kind == KIND_SET_PRICE {
                if let Pending::SetPrices { staged, .. } = &self.pending {
                    let tile = opt.tile as i8;
                    let slot = if tile == BLACKSMITH_TILE { 7 } else { tile as usize };
                    if slot < 8 && staged[slot] == opt.amount as i16 {
                        score += dead_end;
                    }
                }
            }
            score += action_bias_with(&opt, weights);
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
            let opts = g.legal_action_slots();
            let filtered: Vec<ActionSlots> = opts
                .into_iter()
                .filter(|o| o.kind != KIND_CANCEL_RAISE)
                .collect();
            if filtered.is_empty() {
                return None;
            }
            let choice = choose_raise_option(&g, seat, &filtered)?;
            g.apply_slots_for_ai(&choice);
        }
        None
    }

    pub(crate) fn evaluate_for(&self, seat: usize) -> f64 {
        self.evaluate_for_with(seat, &JudgeWeights::default())
    }

    pub fn evaluate_for_with(&self, seat: usize, weights: &JudgeWeights) -> f64 {
        if self.over {
            return if self.winner == Some(seat) { 100000.0 } else { -100000.0 };
        }
        let values = self.evaluate_all_raw(weights);
        let mut val = values[seat];
        if self.current_actor() == Some(seat) {
            val += weights.pending * self.pending_bonus();
        }
        val
    }

    pub(crate) fn evaluate_all(&self) -> Vec<f64> {
        self.evaluate_all_with(&JudgeWeights::default())
    }

    pub fn evaluate_all_with(&self, weights: &JudgeWeights) -> Vec<f64> {
        let mut out = self.evaluate_all_raw(weights);
        if let Some(actor) = self.current_actor() {
            out[actor] += weights.pending * self.pending_bonus();
        }
        out
    }

    fn evaluate_all_raw(&self, weights: &JudgeWeights) -> Vec<f64> {
        let n = self.players.len();
        let mut progress = Vec::with_capacity(n);
        let mut base = Vec::with_capacity(n);
        for seat in 0..n {
            let p = &self.players[seat];
            let score = self.get_score(seat) as f64;
            let vr = self.get_vr(seat).max(1) as f64;
            let income = self.get_turn_end_cows(seat, 9) as f64;
            let monuments: f64 = p.monuments.iter().map(|(_, level)| *level as f64).sum();
            progress.push(score / vr);
            base.push(
                score * weights.score - vr * weights.vr
                    + p.cows as f64 * weights.cows
                    + income * weights.income
                    + p.techs.len() as f64 * weights.techs
                    + p.craftsmen.len() as f64 * weights.craftsmen
                    + monuments * weights.monuments
                    + self.turn as f64 * weights.turn,
            );
        }
        self.add_price_value(&progress, &mut base, weights);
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
            let val = progress[seat] * weights.progress + base[seat]
                - (opp_best * weights.opp_best + (opp_sum / opp_count) * weights.opp_avg);
            out.push(val);
        }
        out
    }

    /// Soft market model for craftsman prices. Prices are strategic: a price
    /// above the market deters buyers (useful when opponents threaten to finish),
    /// a low price attracts uses (useful when the owner needs income or is
    /// offering a secondary good), and Anansi ignores the posted price. Search
    /// sees this term at every leaf, including tentative staged prices.
    fn add_price_value(&self, progress: &[f64], base: &mut [f64], weights: &JudgeWeights) {
        let n = self.players.len();
        let mut prices = vec![[1i16; 8]; n];
        let mut counts = vec![[0u8; 8]; n];
        let staged = match &self.pending {
            Pending::SetPrices { staged, .. } => self.current_actor().map(|a| (a, *staged)),
            _ => None,
        };
        for seat in 0..n {
            for slot in 0..8 {
                prices[seat][slot] = self.players[seat].craftsmen_prices[slot].max(1);
            }
            if let Some((actor, values)) = staged {
                if actor == seat {
                    for slot in 0..8 {
                        prices[seat][slot] = values[slot].max(1);
                    }
                }
            }
            for (_, tile, _) in &self.players[seat].craftsmen {
                if *tile >= 0 && (*tile as usize) < CRAFTSMEN_TILES.len() {
                    let slot = if *tile == BLACKSMITH_TILE { 7 } else { *tile as usize };
                    if slot < 8 {
                        counts[seat][slot] = counts[seat][slot].saturating_add(1);
                    }
                }
            }
        }
        let mut entries = 0usize;
        let mut price_sum = 0.0f64;
        for seat in 0..n {
            for slot in 0..8 {
                if counts[seat][slot] > 0 {
                    entries += 1;
                    price_sum += prices[seat][slot] as f64;
                }
            }
        }
        let mut bonus = vec![0.0f64; n];
        let turn_pressure = (self.turn as f64 / 10.0).clamp(0.0, 1.0);
        for owner in 0..n {
            for slot in 0..8 {
                if counts[owner][slot] == 0 {
                    continue;
                }
                let tile = CRAFTSMEN_TILES[slot];
                let price = prices[owner][slot] as f64;
                let reference = if entries > 1 {
                    (price_sum - price) / (entries - 1) as f64
                } else {
                    2.0
                };
                let elasticity = if is_sec_craftsman(tile) { 0.55 } else { 0.25 };
                let copies = 1.0 + 0.15 * counts[owner][slot].saturating_sub(1) as f64;
                let comp_price = (-elasticity * (price - reference).clamp(-2.0, 2.0)).exp();
                let comp_one = (-elasticity * (1.0 - reference).clamp(-2.0, 2.0)).exp();
                for buyer in 0..n {
                    if buyer == owner || self.has_god(buyer, ANANSI) {
                        continue;
                    }
                    let prog = progress[buyer].clamp(0.0, 1.3);
                    let threat = (prog * 0.85 + turn_pressure * 0.25).min(1.2).powi(2);
                    let need = 0.6 + 0.4 * prog.min(1.0);
                    let same_owned = if counts[buyer][slot] > 0 { 0.2 } else { 1.0 };
                    let cows = self.players[buyer].cows.max(0) as f64;
                    let afford = 1.0 / (1.0 + 0.4 * (price - 1.0) * (10.0 / (cows + 5.0)));
                    let demand = 0.45 * copies * need * same_owned;
                    let used = demand * comp_price * afford;
                    let used_at_one = demand * comp_one;
                    let prevented = (used_at_one - used).max(0.0);
                    bonus[owner] += used * price * 1.8 + prevented * 5.0 * threat;
                    bonus[buyer] -= used * price * 1.2;
                }
            }
        }
        for seat in 0..n {
            base[seat] += bonus[seat] * weights.price;
        }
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

/// True once the current PlaceCraftsmen session has added at least one
/// craftsman (or there is no session snapshot).
pub(crate) fn placed_new_craftsman(game: &Game, actor: usize) -> bool {
    match &game.place_snapshot {
        Some(snapshot) => {
            game.players[actor].craftsmen.len() > snapshot.players[actor].craftsmen.len()
        }
        None => true,
    }
}

fn choose_raise_option(g: &Game, seat: usize, filtered: &[ActionSlots]) -> Option<ActionSlots> {
    if let Some(o) = filtered
        .iter()
        .find(|o| o.kind == KIND_CHOOSE_OFFERING_RESOURCE)
    {
        return Some(*o);
    }
    if let Some(o) = filtered
        .iter()
        .find(|o| o.kind == KIND_SKIP_SECONDARY_RESOURCE)
    {
        return Some(*o);
    }
    if let Some(o) = filtered.iter().find(|o| o.kind == KIND_FINISH_RAISE) {
        return Some(*o);
    }
    // Cheapest craftsman, preferring primary craftsmen (secondary craftsmen
    // need a related primary partner and are the usual dead end).
    let mut best: Option<&ActionSlots> = None;
    let mut best_cost = i32::MAX;
    for o in filtered {
        let mut cost = offering_cost_estimate(g, seat, o);
        if o.kind == KIND_CHOOSE_OFFERING_CRAFTSMAN {
            let tile = g.get_craftsman_data_from_any_sq_strict(o.square as usize).1;
            if is_sec_craftsman(tile) {
                cost += 1000;
            }
        }
        if cost < best_cost {
            best_cost = cost;
            best = Some(o);
        }
    }
    best.copied().or_else(|| filtered.first().copied())
}

fn offering_cost_estimate(g: &Game, seat: usize, opt: &ActionSlots) -> i32 {
    let sq = opt.square as i16;
    let ekwensu = opt.extra as i32;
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

pub(crate) fn action_bias(opt: &ActionSlots) -> f64 {
    action_bias_with(opt, &JudgeWeights::default())
}

pub(crate) fn action_bias_with(opt: &ActionSlots, weights: &JudgeWeights) -> f64 {
    if opt.kind == KIND_BID {
        let amount = opt.amount as f64;
        if amount == 0.0 {
            return weights.bid_pass;
        }
        return weights.bid_amount * amount;
    }
    weights.action_bias[opt.kind as usize]
}

#[allow(dead_code)]
fn _keep_crafscore_reference(tile: i8) -> i16 {
    CRAFTSMEN_SCORE[tile as usize]
}
