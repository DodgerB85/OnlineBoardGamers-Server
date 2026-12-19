// Simple deterministic heuristic bot for TGT. Full-information: it scores a
// slimmed set of legal actions by simulating them and evaluating the resulting state.
use crate::action_codec::*;
use crate::data::*;
use crate::model::*;
use serde_json::Value;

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

    pub fn ai_choose_slots_excluding(
        &self,
        seat: usize,
        exclude_types: &[&str],
    ) -> Result<ActionSlots, String> {
        let actor = self.current_actor().ok_or("no current actor")?;
        if actor != seat {
            return Err("notYourTurn".into());
        }
        if let Some(action) = price_plan_slots(self, actor) {
            return Ok(action);
        }
        if let Some(action) = raise_plan_slots(self, actor) {
            return Ok(action);
        }
        let opts = filter_ai_actions(self, actor, self.legal_action_slots());
        if opts.is_empty() {
            return Err("no legal actions".into());
        }
        let filtered: Vec<ActionSlots> = if exclude_types.is_empty() {
            opts.clone()
        } else {
            opts.iter()
                .filter(|o| {
                    let name = ACTION_KINDS[o.kind as usize];
                    !exclude_types.contains(&name)
                })
                .copied()
                .collect()
        };
        let use_opts = if filtered.is_empty() { opts } else { filtered };
        let candidates = slim_options(&use_opts);
        let mut best = candidates[0];
        let mut best_score = f64::NEG_INFINITY;
        for opt in candidates {
            let mut g = self.clone();
            g.apply_slots_for_ai(&opt);
            let score = if opt.kind == KIND_RAISE_MONUMENT {
                match g.simulate_raise_completion(seat) {
                    Some(done) => done.evaluate_for(seat) + action_bias(&opt),
                    None => g.evaluate_for(seat) - 500.0,
                }
            } else if opt.kind == KIND_BEGIN_PLACE_CRAFTSMEN {
                let has_next = g
                    .search_action_slots(4)
                    .iter()
                    .any(|o| o.kind != KIND_CANCEL_PLACE_CRAFTSMEN);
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

/// Once the free building action is still available this turn, passing the
/// turn (or letting PUCT pick end_turn) is pure stalling: building a monument
/// costs no cattle and always scores a point. Keep the engine rule intact;
/// this only narrows AI/search candidates.
pub(crate) fn filter_forced_build(
    game: &Game,
    _actor: usize,
    options: &mut Vec<ActionSlots>,
) {
    if game.phase == PHASE_BUILD
        && matches!(game.pending, Pending::None)
        && !game.flags.actions_taken.contains(&ACT_BUILD_MON)
        && options
            .iter()
            .any(|o| o.kind == KIND_BUILD_MONUMENT)
    {
        options.retain(|o| o.kind != KIND_END_TURN);
    }
}

/// Drop root-level menu actions that would immediately dead-end: raises the
/// greedy planner cannot finish, and build-craftsmen openings with nowhere to place.
pub(crate) fn filter_ai_actions(
    game: &Game,
    actor: usize,
    options: Vec<ActionSlots>,
) -> Vec<ActionSlots> {
    let mut options = options;
    filter_forced_build(game, actor, &mut options);
    if matches!(game.pending, Pending::PlaceCraftsmen) && !placed_new_craftsman(game, actor) {
        options.retain(|o| o.kind != KIND_CONFIRM_PLACEMENTS);
    }
    let has_raise = options.iter().any(|o| o.kind == KIND_RAISE_MONUMENT);
    let has_begin = options
        .iter()
        .any(|o| o.kind == KIND_BEGIN_PLACE_CRAFTSMEN);
    if !has_raise && !has_begin {
        return options;
    }
    options
        .into_iter()
        .filter(|o| match o.kind {
            KIND_RAISE_MONUMENT => {
                let mut next = game.clone();
                next.apply_slots_for_ai(o);
                next.simulate_raise_completion(actor).is_some()
            }
            KIND_BEGIN_PLACE_CRAFTSMEN => {
                let mut next = game.clone();
                next.apply_slots_for_ai(o);
                next.search_action_slots(8)
                    .iter()
                    .any(|x| x.kind == KIND_PLACE_CRAFTSMAN)
            }
            _ => true,
        })
        .collect()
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

/// Deterministic next action for an in-progress raise (non-MoreMonuments so
/// completion is still needed). Picks an action that keeps completion feasible.
pub(crate) fn raise_plan_slots(game: &Game, actor: usize) -> Option<ActionSlots> {
    let Pending::Raise(ctx) = &game.pending else {
        return None;
    };
    if ctx.step == OfferStep::MoreMonuments {
        return None;
    }
    let filtered: Vec<ActionSlots> = game
        .legal_action_slots()
        .into_iter()
        .filter(|o| o.kind != KIND_CANCEL_RAISE)
        .collect();
    if filtered.is_empty() {
        return Some(bare_action(KIND_CANCEL_RAISE));
    }
    let default = choose_raise_option(game, actor, &filtered).unwrap_or(filtered[0]);
    let mut tries = 0usize;
    for candidate in std::iter::once(&default).chain(filtered.iter().filter(|o| **o != default)) {
        let mut next = game.clone();
        next.apply_slots_for_ai(candidate);
        if next.simulate_raise_completion(actor).is_some() {
            return Some(*candidate);
        }
        tries += 1;
        if tries >= 16 {
            break;
        }
    }
    Some(bare_action(KIND_CANCEL_RAISE))
}

/// Deterministic price plan: raise every owned craftsman to 3, then confirm.
/// One action per aiMove call, so there is never a no-op set_price loop.
pub(crate) fn price_plan_slots(game: &Game, actor: usize) -> Option<ActionSlots> {
    let Pending::SetPrices { staged, .. } = &game.pending else {
        return None;
    };
    for tile in CRAFTSMEN_TILES {
        if !game.tile_owned(actor, tile) {
            continue;
        }
        let slot = if tile == BLACKSMITH_TILE { 7usize } else { tile as usize };
        if staged[slot] < 3 {
            return Some(ActionSlots {
                tile: tile as u16,
                amount: 3,
                ..bare_action(KIND_SET_PRICE)
            });
        }
    }
    Some(bare_action(KIND_CONFIRM_PRICES))
}

#[inline]
pub(crate) fn bare_action(kind: u16) -> ActionSlots {
    ActionSlots {
        kind,
        ..ActionSlots::empty()
    }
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

pub(crate) fn slim_options(opts: &[ActionSlots]) -> Vec<ActionSlots> {
    if opts.len() <= 60 {
        return opts.to_vec();
    }
    let mut out: Vec<ActionSlots> = Vec::new();
    for o in opts {
        if !is_bulk(o.kind) {
            out.push(*o);
        }
    }
    let mut seen: Vec<ActionSlots> = Vec::new();
    for o in opts {
        if !is_bulk(o.kind) {
            continue;
        }
        let pos = seen.iter().position(|x| {
            x.kind == o.kind
                && match o.kind {
                    KIND_PLACE_CRAFTSMAN => x.tile == o.tile && x.rotation == o.rotation,
                    KIND_CHOOSE_OFFERING_CRAFTSMAN => x.square == o.square,
                    _ => true,
                }
        });
        if let Some(pos) = pos {
            if o.kind == KIND_CHOOSE_OFFERING_CRAFTSMAN && o.extra > seen[pos].extra {
                let old = seen[pos];
                seen[pos] = *o;
                if let Some(out_pos) = out.iter().position(|x| *x == old) {
                    out[out_pos] = *o;
                }
            }
            continue;
        }
        seen.push(*o);
        out.push(*o);
    }
    if out.is_empty() {
        out.push(opts[0]);
    }
    out
}

pub(crate) fn action_bias(opt: &ActionSlots) -> f64 {
    match opt.kind {
        KIND_CANCEL_RAISE | KIND_CANCEL_PLACE_CRAFTSMEN => -1000.0,
        KIND_IGNORE_AJE_SHALUGA => 0.5,
        KIND_CONFIRM_PRICES => 12.0,
        KIND_FINISH_RAISE => 10.0,
        KIND_CONFIRM_PLACEMENTS => 3.0,
        KIND_FINISH_BUILD_MONUMENT => 2.0,
        KIND_CHOOSE_GOD => 15.0,
        KIND_CHOOSE_SPEC => 13.0,
        KIND_USE_HERD | KIND_USE_NOMADS | KIND_USE_BUILDER | KIND_USE_RAIN | KIND_USE_SHAMAN => 8.0,
        KIND_BUILD_MONUMENT => 5.0,
        KIND_RAISE_MONUMENT => 9.0,
        KIND_BEGIN_PLACE_CRAFTSMEN => 5.0,
        KIND_PLACE_CRAFTSMAN => 3.0,
        KIND_CHOOSE_OFFERING_CRAFTSMAN => 0.5,
        KIND_CHOOSE_OFFERING_RESOURCE => 0.5,
        KIND_PLACE_WATER | KIND_PLACE_RESOURCE | KIND_CHOOSE_SHAMAN_RESOURCE => 2.0,
        KIND_CHOOSE_ANYANWU_MONUMENT => 5.0,
        KIND_SKIP_SECONDARY_RESOURCE => 0.0,
        KIND_BID => {
            let amount = opt.amount as f64;
            if amount == 0.0 { 2.0 } else { -0.2 * amount }
        }
        KIND_BID_AJA => -2.0,
        KIND_END_TURN => 0.0,
        _ => 0.0,
    }
}

#[allow(dead_code)]
fn _keep_crafscore_reference(tile: i8) -> i16 {
    CRAFTSMEN_SCORE[tile as usize]
}
