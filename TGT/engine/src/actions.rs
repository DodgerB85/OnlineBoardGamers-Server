// Action legality and application, ported from TGZmodel.js / TGZcontroller.js / ActionArea.vue / MapArea.vue.
use crate::action_codec::*;
use crate::data::*;
use crate::helpers::RaiseCraftOption;
use crate::model::*;
use serde_json::{json, Value};
use std::rc::Rc;

const MAX_PASSIVE_STEPS: usize = 10_000;


#[inline]
fn bare(kind: u16) -> ActionSlots {
    ActionSlots {
        kind,
        ..ActionSlots::empty()
    }
}

impl Game {
    pub fn apply(&mut self, action: &Value) -> Result<(), String> {
        let Ok(slots) = encode_action_slots(action) else {
            return Err("illegal action".into());
        };
        let legal = self.legal_action_slots();
        if !legal.iter().any(|a| *a == slots) {
            return Err("illegal action".into());
        }
        self.action_step += 1;
        self.apply_legal_slots(&slots);
        Ok(())
    }

    pub fn apply_slots(&mut self, action: &ActionSlots) -> Result<(), String> {
        let legal = self.legal_action_slots();
        if !legal.iter().any(|a| a == action) {
            return Err("illegal action".into());
        }
        self.action_step += 1;
        self.apply_legal_slots(action);
        Ok(())
    }

    fn push_hist(&mut self, kind: &str, seat: i8, data: Value) {
        self.push_history(kind, seat, data);
    }

    fn last_empty_new_turn_order(&self) -> (usize, i32) {
        let mut pos = 0usize;
        for i in (0..self.new_turn_order.len()).rev() {
            if self.new_turn_order[i] == -1 {
                pos = i;
                break;
            }
        }
        (pos, 0)
    }

    fn add_monument_core(&mut self, seat: usize, square: usize) {
        self.players[seat].monuments.push((square as i16, 1));
        let code = (50 + 10 * seat as i32 + 1) as i8;
        if square < self.coords.len() {
            self.coords[square] = code;
        }
        self.map_revision = self.map_revision.wrapping_add(1);
    }

    fn set_coord(&mut self, idx: usize, val: i8) {
        if idx < self.coords.len() {
            self.coords[idx] = val;
        }
    }

    fn add_resource_core(&mut self, square: usize, resource: i8, rotation: i8) {
        let sw = self.sw();
        if resource == WATER_TILE {
            self.added_water.push((square as i16, rotation));
            self.set_coord(square, WATER_SQ);
            if rotation == 0 {
                self.set_coord(square + 1, WATER_SQ);
            } else if rotation == 1 {
                self.set_coord(square + sw, WATER_SQ);
            }
        } else {
            self.added_resources.push((square as i16, resource));
            let sq = RES_TILE_TO_SQ[resource as usize];
            self.set_coord(square, sq);
        }
        if (resource as usize) < self.remaining_items.len() {
            self.remaining_items[resource as usize] -= 1;
        }
        self.map_revision = self.map_revision.wrapping_add(1);
    }

    fn place_craftsman_core(
        &mut self,
        actor: usize,
        square: usize,
        tile: i8,
        rotation: i8,
        tech_card_new: Option<i8>,
    ) -> i32 {
        // Returns builder cows
        if let Some(tc) = tech_card_new {
            self.players[actor].techs.push((tc, 0));
            self.flags.techs_taken.push(tc);
            self.adjust_max_vr(actor);
        }
        let cow_cost = COW_COST_TO_BUILD_CMAN[tile as usize];
        self.players[actor].cows -= cow_cost;
        let mut builder_cows = 0i32;
        for (spec, data) in self.players[actor].specialists.iter_mut() {
            if *spec == BUILDER && *data >= 2 {
                builder_cows = cow_cost.min(2);
                *data += builder_cows;
                break;
            }
        }
        self.players[actor].craftsmen.push((square as i16, tile, rotation));
        let sw = self.sw();
        let sq_code = RES_TILE_TO_SQ[tile as usize];
        self.set_coord(square, sq_code);
        if is_four_size(tile) {
            self.set_coord(square + 1, sq_code);
            self.set_coord(square + sw, sq_code);
            self.set_coord(square + sw + 1, sq_code);
        } else if rotation == 0 {
            self.set_coord(square + 1, sq_code);
        } else if rotation == 1 {
            self.set_coord(square + sw, sq_code);
        }
        if (tile as usize) < self.remaining_items.len() {
            self.remaining_items[tile as usize] -= 1;
        }
        let price_slot = if tile == BLACKSMITH_TILE { 7usize } else { tile as usize };
        if self.players[actor].craftsmen_prices[price_slot] == 0 {
            self.players[actor].craftsmen_prices[price_slot] = 1;
        }
        self.map_revision = self.map_revision.wrapping_add(1);
        builder_cows
    }

    fn current_player_must_pass(&self) -> bool {
        let actor = match self.current_actor() {
            Some(a) => a,
            None => return false,
        };
        let cows = self.players[actor].cows;
        if self.has_god(actor, ELEGUA) {
            if self.elegua_available() && cows + 3 > self.current_bid {
                return false;
            }
            if cows > self.current_bid {
                return false;
            }
            return true;
        }
        if !self.has_god(actor, ELEGUA) && cows <= self.current_bid {
            return true;
        }
        false
    }

    fn distribute_cows(&self, amounts: &[i32]) -> Vec<i32> {
        let mut plaques = vec![0i32; self.players.len() + if self.anyone_has_god(SHADIPINYI).is_some() { 1 } else { 0 }];
        if plaques.is_empty() {
            return plaques;
        }
        for amount in amounts {
            let mut left = *amount;
            let mut idx = 0usize;
            while left >= 1 {
                plaques[idx] += 1;
                left -= 1;
                idx += 1;
                if idx == plaques.len() {
                    idx = 0;
                }
            }
        }
        plaques
    }

    pub fn cows_on_plaques_for_current(&self, bid_amount: i32) -> Vec<i32> {
        if self.anyone_has_god(NYAMI_NYAMI).is_some() {
            let mut amounts = self.bids_this_round.clone();
            if bid_amount > 0 {
                amounts.push(bid_amount);
            }
            return self.distribute_cows(&amounts);
        }
        let mut total = self.total_bids;
        // During active bidding, the engine view can ask with a prospective bid
        if bid_amount > 0 {
            total += bid_amount;
        }
        self.distribute_cows(&[total])
    }

    fn finish_bid_action(&mut self, actor: usize, amount: i32, on_aja: bool) {
        // Apply a bid/pass already recorded by caller.
        if amount == 0 {
            // pass: already placed in new_turn_order; remove from front
            if self.turn_order.first() == Some(&actor) {
                self.turn_order.remove(0);
            }
        } else {
            if !on_aja {
                self.total_bids += amount;
            }
            self.current_bid = amount;
            if !self.bids_this_round.contains(&amount) {
                // keep individual bids for Nyami (duplicates are meaningful)
                self.bids_this_round.push(amount);
            } else {
                self.bids_this_round.push(amount);
            }
            if self.turn_order.first() == Some(&actor) {
                let front = self.turn_order.remove(0);
                self.turn_order.push(front);
            }
        }
        // Auto-pass players who cannot bid
        let mut guard = 0;
        while self.turn_order.len() > 1 && self.current_player_must_pass() && guard < MAX_PASSIVE_STEPS {
            guard += 1;
            let front = self.turn_order[0];
            let (pos, _) = self.last_empty_new_turn_order();
            self.new_turn_order[pos] = front as i8;
            self.push_hist(
                "bid",
                front as i8,
                json!({"amount": -1, "pos": pos, "auto": true}),
            );
            self.turn_order.remove(0);
        }
        if self.turn_order.len() == 1 {
            let last = self.turn_order[0];
            self.push_hist("bid", last as i8, json!({"amount": -2, "pos": 0, "winner": true}));
            self.new_turn_order[0] = last as i8;
            self.turn_order.clear();
        }
        if self.turn_order.is_empty() {
            self.end_bid_phase();
        }
    }

    fn end_bid_phase(&mut self) {
        let plaques: Vec<i32> = if self.anyone_has_god(NYAMI_NYAMI).is_some() {
            let amounts = self.bids_this_round.clone();
            self.distribute_cows(&amounts)
        } else {
            self.distribute_cows(&[self.total_bids])
        };
        let mut idx = 0usize;
        let mut gains: Vec<i32> = vec![0; self.players.len()];
        if let Some(shad) = self.anyone_has_god(SHADIPINYI) {
            if idx < plaques.len() {
                self.players[shad].cows += plaques[idx];
                gains[shad] += plaques[idx];
                idx += 1;
            }
        }
        for seat in self.full_turn_order.clone() {
            if idx < plaques.len() {
                self.players[seat].cows += plaques[idx];
                gains[seat] += plaques[idx];
                idx += 1;
            }
        }
        self.full_turn_order = self.new_turn_order.iter().map(|s| *s as usize).collect();
        self.turn_order = self.full_turn_order.clone();
        self.new_turn_order = vec![-1; self.players.len()];
        self.current_bid = 0;
        self.total_bids = 0;
        self.bids_this_round.clear();
        let gains_out: Vec<i32> = self.full_turn_order.iter().map(|s| gains[*s]).collect();
        let cows_out: Vec<i32> = self.full_turn_order.iter().map(|s| self.players[*s].cows).collect();
        let order = self.full_turn_order.clone();
        self.push_hist(
            "end_bids",
            -1,
            json!({"order": order, "gains": gains_out, "cows": cows_out}),
        );
        self.phase = PHASE_BUILD;
        self.pending = Pending::None;
        if let Some(first) = self.turn_order.first().copied() {
            self.begin_build_turn(first);
        }
    }

    fn begin_build_turn(&mut self, actor: usize) {
        self.flags = TurnFlags::default();
        self.pending = Pending::None;
        if self.has_god(actor, DZIVA) && !self.players[actor].craftsmen.is_empty() {
            self.pending = Pending::SetPrices {
                reason: PriceReason::StartOfTurn,
                staged: self.players[actor].craftsmen_prices,
                adjusted: [false; 8],
            };
        }
    }

    fn reset_build_flags(&mut self) {
        self.flags = TurnFlags::default();
    }

    fn end_build_turn(&mut self) {
        self.reset_build_flags();
        self.pending = Pending::None;
        self.raise_snapshot = None;
        self.place_snapshot = None;
        if !self.turn_order.is_empty() {
            // remove the actor at the front
            self.turn_order.remove(0);
        }
        if !self.turn_order.is_empty() {
            let next = self.turn_order[0];
            self.begin_build_turn(next);
        } else {
            self.end_of_round();
        }
    }

    fn end_of_round(&mut self) {
        // PHASE_REVENUES
        self.run_revenues();
        // PHASE_CHECK_END
        let compare = self.endgame_overshoot(true);
        let compare_rows: Vec<Value> = compare
            .iter()
            .map(|row| {
                let seat = row[1].as_i64().unwrap_or(0) as usize;
                let overshoot = row[0].as_i64().unwrap_or(0);
                json!([overshoot, seat, self.get_score(seat), self.get_vr(seat)])
            })
            .collect();
        self.push_hist("compare_mythologies", -1, json!({"rows": compare_rows}));
        let mut any = false;
        for i in 0..self.players.len() {
            if self.get_score(i) >= self.get_vr(i) {
                any = true;
                break;
            }
        }
        if any {
            self.finish_game();
            return;
        }
        // newTurn_core
        self.turn += 1;
        self.depleted_resources.clear();
        let mut order: Vec<usize> = (0..self.players.len()).collect();
        order.sort_by(|a, b| self.players[*b].max_vr10.cmp(&self.players[*a].max_vr10));
        self.full_turn_order = order.clone();
        self.turn_order = order;
        self.push_hist("new_turn", -1, json!({"turn": self.turn}));
        // phase FIRST_MON -> endCurrentPhase -> BID setup (turn != 1)
        self.phase = PHASE_BID;
        self.new_turn_order = vec![-1; self.players.len()];
        self.current_bid = 0;
        self.total_bids = 0;
        self.bids_this_round.clear();
        self.turn_order = self.full_turn_order.clone();
        self.pending = Pending::None;
        self.reset_build_flags();
    }

    fn run_revenues(&mut self) {
        self.phase = 3; // PHASE_REVENUES (internal)
        // ENGAI
        if let Some(engai_seat) = self.anyone_has_god(ENGAI) {
            self.update_god_data(engai_seat, ENGAI, 2);
        }
        // AJAKA pre-pass
        if let Some(ajaka_seat) = self.anyone_has_god(AJAKA) {
            let mut moved_total = 0i32;
            for p in self.players.iter_mut() {
                for (_, data) in p.techs.iter_mut() {
                    let total = *data;
                    if total >= 6 {
                        let half = (total + 1) / 2;
                        *data -= half;
                        moved_total += half;
                    }
                }
            }
            if moved_total != 0 {
                let cur = self.god_data(ajaka_seat, AJAKA);
                self.update_god_data(ajaka_seat, AJAKA, cur + moved_total);
            }
        }
        // HERD
        for p in self.players.iter_mut() {
            for (spec, data) in p.specialists.iter_mut() {
                if *spec == HERD {
                    if *data == 2 {
                        *data = 3;
                    } else if *data == 4 {
                        *data = 6;
                    } else if *data == 6 {
                        *data = 9;
                    }
                    break;
                }
            }
        }
        let n = self.players.len();
        let mut hist_rows: Vec<(usize, Vec<i32>)> = Vec::new();
        for i in 0..n {
            let mut income = [0i32; 5];
            // gods
            for (g, data) in self.players[i].god.iter_mut() {
                if *g != EKWENSU {
                    income[0] += *data;
                    *data = 0;
                }
            }
            // specialists
            for (_, data) in self.players[i].specialists.iter_mut() {
                income[1] += *data;
                *data = 0;
            }
            // techs
            let ajaka_seat = self.anyone_has_god(AJAKA);
            let tech_snapshot: Vec<i32> = self.players[i].techs.iter().map(|(_, d)| *d).collect();
            let mut ajaka_bonus = 0i32;
            for total in tech_snapshot {
                if total >= 6 && ajaka_seat.is_some() {
                    let half = (total + 1) / 2;
                    income[2] += total - half;
                    ajaka_bonus += half;
                } else {
                    income[2] += total;
                }
            }
            for (_, data) in self.players[i].techs.iter_mut() {
                *data = 0;
            }
            if let (Some(aj), b) = (ajaka_seat, ajaka_bonus) {
                if b != 0 {
                    self.players[aj].cows += b;
                }
            }
            // monuments
            let max_lvl = self.players[i].monuments.iter().map(|(_, l)| *l as i32).max().unwrap_or(0);
            income[3] = max_lvl;
            let total_income: i32 = income[0..4].iter().sum();
            self.players[i].cows += total_income;
            income[4] = self.players[i].cows;
            hist_rows.push((i, income.to_vec()));
        }
        // Sort display order by maxVR desc
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|a, b| self.players[*b].max_vr10.cmp(&self.players[*a].max_vr10));
        let rows: Vec<Value> = order
            .iter()
            .map(|seat| {
                let inc = hist_rows[*seat].1.clone();
                let mut arr = vec![json!(seat)];
                for v in inc {
                    arr.push(json!(v));
                }
                Value::Array(arr)
            })
            .collect();
        self.push_hist("revenues", -1, json!({"rows": rows}));
        self.phase = 4; // CHECK_END
    }

    fn endgame_overshoot(&self, simulate: bool) -> Vec<Value> {
        let n = self.players.len();
        let mut rows: Vec<[i64; 3]> = Vec::new(); // overshoot, seat, reason(0)
        for i in 0..n {
            let overshoot = (self.get_score(i) - self.get_vr(i)) as i64;
            rows.push([overshoot, i as i64, 0]);
        }
        let turn_positions = |seat: usize| -> usize {
            self.full_turn_order.iter().position(|s| *s == seat).unwrap_or(usize::MAX)
        };
        rows.sort_by(|a, b| {
            let a_seat = a[1] as usize;
            let b_seat = b[1] as usize;
            let os = b[0].cmp(&a[0]);
            if os != std::cmp::Ordering::Equal {
                return os;
            }
            let a_x = self.has_god(a_seat, XANGO);
            let b_x = self.has_god(b_seat, XANGO);
            if a_x != b_x {
                return if a_x { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater };
            }
            let sd = self.get_score(b_seat).cmp(&self.get_score(a_seat));
            if sd != std::cmp::Ordering::Equal {
                return sd;
            }
            turn_positions(a_seat).cmp(&turn_positions(b_seat))
        });
        // Assign reasons (mirrors endGame_core)
        let mut out: Vec<Value> = rows
            .iter()
            .map(|r| json!([r[0], r[1]]))
            .collect();
        let mut reasons: Vec<Option<i64>> = vec![None; n];
        let mut i = 0usize;
        while i < n {
            let get_os = |idx: usize, rows: &Vec<[i64; 3]>| rows[idx][0];
            let unique_high = (i == 0 && n > 1 && get_os(0, &rows) > get_os(1, &rows))
                || (i > 0 && i < n - 1 && get_os(i - 1, &rows) > get_os(i, &rows) && get_os(i, &rows) > get_os(i + 1, &rows))
                || (i == n - 1 && i > 0 && get_os(i - 1, &rows) > get_os(i, &rows));
            if unique_high {
                reasons[i] = Some(1);
                i += 1;
                continue;
            }
            let start = i;
            let mut end = i;
            while end + 1 < n && rows[end + 1][0] == rows[start][0] {
                end += 1;
            }
            if start == end {
                reasons[start] = Some(5);
            } else {
                let mut xango_assigned = false;
                for j in start..=end {
                    if self.has_god(rows[j][1] as usize, XANGO) {
                        reasons[j] = Some(2);
                        xango_assigned = true;
                        break;
                    }
                }
                if !xango_assigned && end > start {
                    let s1 = self.get_score(rows[start][1] as usize);
                    let s2 = self.get_score(rows[start + 1][1] as usize);
                    if s1 > s2 {
                        reasons[start] = Some(3);
                    }
                }
                if reasons[start].is_none() && end > start {
                    let p1 = turn_positions(rows[start][1] as usize);
                    let p2 = turn_positions(rows[start + 1][1] as usize);
                    if p1 < p2 {
                        reasons[start] = Some(4);
                    }
                }
                for j in start..=end {
                    if reasons[j].is_none() {
                        reasons[j] = Some(5);
                    }
                }
            }
            i = end + 1;
        }
        for idx in 0..n {
            let seat = rows[idx][1];
            out[idx] = json!([rows[idx][0], seat, reasons[idx].unwrap_or(5)]);
        }
        if simulate {
            out
        } else {
            out
        }
    }

    fn finish_game(&mut self) {
        let overshoot = self.endgame_overshoot(false);
        let order: Vec<usize> = overshoot
            .iter()
            .map(|row| row.as_array().and_then(|a| a.get(1)).and_then(|v| v.as_i64()).unwrap_or(0) as usize)
            .collect();
        self.full_turn_order = order;
        self.turn_order = self.full_turn_order.iter().take(1).copied().collect();
        self.winner = self.turn_order.first().copied();
        self.over = true;
        self.phase = PHASE_GAME_OVER;
        self.pending = Pending::None;
        self.full_standings = Vec::new();
        self.standings_json = json!({"rows": overshoot});
        self.push_hist("game_end", -1, json!({"rows": overshoot}));
    }

    fn price_slot(tile: i8) -> usize {
        if tile == BLACKSMITH_TILE { 7 } else { tile as usize }
    }

    fn allowed_price_values(&self, actor: usize, tile: i8) -> Vec<i16> {
        if self.has_god(actor, DZIVA) {
            return vec![1, 2, 3];
        }
        let slot = Self::price_slot(tile);
        let old = self.players[actor].craftsmen_prices[slot].max(1);
        (old..=3).collect()
    }

    pub(crate) fn tile_owned(&self, actor: usize, tile: i8) -> bool {
        self.players[actor].craftsmen.iter().any(|(_, t, _)| *t == tile)
    }

    fn chosen_tech_for(&self, tile: i8) -> Option<i8> {
        let avail = self.available_techs();
        if tile == BLACKSMITH_TILE {
            return None;
        }
        if avail.contains(&(tile * 2)) {
            Some(tile * 2)
        } else if avail.contains(&(tile * 2 + 1)) {
            Some(tile * 2 + 1)
        } else {
            None
        }
    }

    fn can_place_craftsman_tile(&self, actor: usize, tile: i8, rotation: i8) -> bool {
        if tile < 0 || (tile as usize) >= self.remaining_items.len() {
            return false;
        }
        if self.remaining_items[tile as usize] <= 0 {
            return false;
        }
        if is_rotatable_tile(tile) {
            if rotation != 0 && rotation != 1 {
                return false;
            }
        } else if rotation != 0 {
            return false;
        }
        if !CRAFTSMEN_TILES.contains(&tile) {
            return false;
        }
        let has_tech = self.has_tech_for_cman(actor, tile);
        if !has_tech {
            let tc = match self.chosen_tech_for(tile) {
                Some(t) => t,
                None => return false,
            };
            if !self.has_god(actor, GU)
                && self.get_vr(actor) + TECH_VR[tc as usize] as i32 > 40
            {
                return false;
            }
            if self.has_god(actor, GU) && self.get_vr(actor) + 1 > 40 {
                return false;
            }
        }
        if self.players[actor].cows < COW_COST_TO_BUILD_CMAN[tile as usize] {
            return false;
        }
        if is_sec_craftsman(tile) && !has_tech {
            let related = tile - 4;
            let mut any_primary = false;
            for (pi, p) in self.players.iter().enumerate() {
                if !p.craftsmen.iter().any(|(_, t, _)| *t == related) {
                    continue;
                }
                if pi != actor {
                    if self.available_tech_for_cman(tile) {
                        any_primary = true;
                        break;
                    }
                } else if !self.flags.techs_taken.contains(&(related * 2))
                    && !self.flags.techs_taken.contains(&(related * 2 + 1))
                    && self.available_tech_for_cman(tile)
                {
                    any_primary = true;
                    break;
                }
            }
            if !any_primary {
                return false;
            }
        }
        true
    }

    fn can_show_craftsman_tile(&self, actor: usize, tile: i8) -> bool {
        if self.has_god(actor, OGUN) && tile == BLACKSMITH_TILE {
            return true;
        }
        if self.has_tech_for_cman(actor, tile) {
            return true;
        }
        if is_sec_craftsman(tile) {
            if !self.available_tech_for_cman(tile) {
                return false;
            }
            let related = tile - 4;
            for (pi, p) in self.players.iter().enumerate() {
                if !p.craftsmen.iter().any(|(_, t, _)| *t == related) {
                    continue;
                }
                if pi != actor {
                    return true;
                }
                if !self.flags.techs_taken.contains(&(related * 2))
                    && !self.flags.techs_taken.contains(&(related * 2 + 1))
                {
                    return true;
                }
            }
            return false;
        }
        self.available_tech_for_cman(tile)
    }

    fn raise_range(&self, actor: usize) -> i32 {
        if self.has_god(actor, ESHU) { 6 } else { 3 }
    }

    pub(crate) fn raise_required_goods(&self, actor: usize, level: i16) -> usize {
        if self.has_god(actor, TIURAKH) && level >= 2 {
            (level - 1) as usize
        } else {
            level as usize
        }
    }

    fn can_select_raise_monument(&self, actor: usize, monument_sq: i16, level: i16) -> bool {
        if level >= 5 {
            return false;
        }
        if self.has_god(actor, ALA) && level == 2 {
            return false;
        }
        // Check recent consecutive raise_monument history for same monument
        for row in self.history.iter_rev() {
            if row.kind != "raise_monument" {
                break;
            }
            let sq = row.data.get("monument").and_then(|v| v.as_i64()).unwrap_or(-1) as i16;
            if sq == monument_sq {
                if row.seat != actor as i8 {
                    return true;
                }
                return false;
            }
        }
        let range = self.raise_range(actor);
        let ctx = RaiseCtx {
            target_sq: monument_sq,
            completed_goods: Vec::new(),
            cur_secondary: None,
            cur_primary: None,
            selected_resources: Vec::new(),
            step: OfferStep::Start,
            raised_any: false,
            ignore_aje: false,
        };
        let need_js = if self.has_god(actor, TIURAKH) {
            (level - 1).max(0) as usize
        } else {
            level as usize
        };
        self.has_enough_craftsmen_for_raise(actor, &[monument_sq as usize], range, &ctx, need_js)
    }

    fn actual_craftsman_cost(&self, actor: usize, owner: usize, tile: i8, raise: &RaiseCtx) -> i16 {
        let mut cost = self.get_price_for_craftsman(owner, tile, actor, true);
        if self.has_god(actor, AJE_SHALUGA) {
            if let Some(sec) = &raise.cur_secondary {
                if self.players[actor].craftsmen.iter().any(|(sq, t, r)| *sq == sec.sq && *t == sec.tile && *r == sec.rotation) {
                    cost = 0;
                }
            }
        }
        cost
    }

    fn ekwensu_choices(&self, actor: usize, owner: usize, cost: i16, hubs: i16) -> Vec<i32> {
        let cost_i = cost as i32;
        let hub_i = hubs as i32;
        if cost_i > 0 && owner != actor && self.has_god(owner, EKWENSU) && self.god_data(owner, EKWENSU) > 0 {
            let avail = self.god_data(owner, EKWENSU).min(cost_i);
            let mut out = Vec::new();
            for use_amt in 0..=avail {
                if self.players[actor].cows >= cost_i - use_amt + hub_i {
                    out.push(use_amt);
                }
            }
            // Even if the popup was available, JS's tick confirm checks net cost; only usable choices
            return out;
        }
        if self.players[actor].cows >= cost_i + hub_i {
            vec![0]
        } else {
            vec![]
        }
    }

    fn raise_zone_for_offer(&self, raise: &RaiseCtx) -> (Vec<usize>, i32) {
        match raise.step {
            OfferStep::PrimaryCraftsman => {
                if let Some(sec) = &raise.cur_secondary {
                    let data = self.get_craftsman_data_from_any_sq_strict(sec.sq as usize);
                    let zone = self.craftsman_zone_from_data(&data);
                    // range follows actor Eshu (handled by caller)
                    return (zone, 0);
                }
                (vec![raise.target_sq.max(0) as usize], 0)
            }
            _ => (vec![raise.target_sq.max(0) as usize], 0),
        }
    }

    fn raise_craftsman_options(&self, actor: usize, raise: &RaiseCtx) -> Vec<RaiseCraftOption> {
        let (zone, _) = self.raise_zone_for_offer(raise);
        let range = self.raise_range(actor);
        let raw = self.valid_craftsmen_for_raise(actor, &zone, range, raise);
        let mut deduped: Vec<RaiseCraftOption> = Vec::new();
        for opt in raw {
            if !deduped.iter().any(|d| d.primary_sq == opt.primary_sq) {
                deduped.push(opt);
            }
        }
        deduped
    }

    fn resource_options_for_offering(&self, actor: usize, raise: &RaiseCtx) -> Vec<usize> {
        match raise.step {
            OfferStep::SecondaryResource => {
                if let Some(sec) = &raise.cur_secondary {
                    let data = self.get_craftsman_data_from_any_sq_strict(sec.sq as usize);
                    return self.undepleted_resources(actor, &data, self.raise_range(actor), &[]);
                }
                Vec::new()
            }
            OfferStep::PrimaryResource => {
                if let Some(pri) = &raise.cur_primary {
                    let data = self.get_craftsman_data_from_any_sq_strict(pri.sq as usize);
                    let mut exclude: Vec<i8> = Vec::new();
                    if pri.tile == BLACKSMITH_TILE && raise.selected_resources.len() == 1 {
                        let first_sq = raise.selected_resources[0] as usize;
                        if first_sq < self.coords.len() {
                            exclude.push(self.coords[first_sq]);
                        }
                    }
                    return self.undepleted_resources(actor, &data, self.raise_range(actor), &exclude);
                }
                Vec::new()
            }
            _ => Vec::new(),
        }
    }

    /// Build the legal actions for the current state.
    pub fn legal_actions(&self) -> Vec<Value> {
        self.legal_action_slots()
            .into_iter()
            .map(|action| action.to_value())
            .collect()
    }

    /// Compact legal actions for search/heuristic/self-play (no JSON allocation).
    pub fn legal_action_slots(&self) -> Vec<ActionSlots> {
        if self.over || self.phase == PHASE_GAME_OVER {
            return Vec::new();
        }
        let actor = match self.current_actor() {
            Some(a) => a,
            None => return Vec::new(),
        };
        match self.phase {
            PHASE_FIRST_MON => self
                .get_spaces_for_monument(false, true)
                .into_iter()
                .map(|sq| ActionSlots {
                    square: sq as u16,
                    ..bare(KIND_FIRST_MONUMENT)
                })
                .collect(),
            PHASE_BID => self.legal_bid_actions(actor),
            PHASE_BUILD => self.legal_build_actions(actor),
            _ => Vec::new(),
        }
    }

    fn legal_bid_actions(&self, actor: usize) -> Vec<ActionSlots> {
        let mut out = Vec::new();
        let elegua = self.elegua_available();
        let max_cows = self.players[actor].cows + if elegua { 3 } else { 0 };
        out.push(ActionSlots {
            amount: 0,
            ..bare(KIND_BID)
        });
        let mut amount = self.current_bid + 1;
        while amount <= max_cows {
            out.push(ActionSlots {
                amount: amount as u16,
                ..bare(KIND_BID)
            });
            if self.has_god(actor, AJA) && self.god_data(actor, AJA) == 0 {
                out.push(ActionSlots {
                    amount: amount as u16,
                    ..bare(KIND_BID_AJA)
                });
            }
            amount += 1;
        }
        out
    }

    fn legal_build_actions(&self, actor: usize) -> Vec<ActionSlots> {
        // Pending states
        match &self.pending {
            Pending::None => self.legal_build_menu(actor),
            Pending::Anyanwu => self.legal_anyanwu(actor),
            Pending::BuildMonument { placed, remaining, from_oya } => {
                let has_nomads = self.has_nomads(actor);
                let spaces = self.get_spaces_for_monument(has_nomads, false);
                let mut out: Vec<ActionSlots> = spaces
                    .into_iter()
                    .map(|sq| ActionSlots {
                        square: sq as u16,
                        ..bare(KIND_BUILD_MONUMENT)
                    })
                    .collect();
                if !from_oya && !placed.is_empty() {
                    out.push(bare(KIND_FINISH_BUILD_MONUMENT));
                } else if *from_oya && out.is_empty() {
                    out.push(bare(KIND_FINISH_BUILD_MONUMENT));
                }
                let _ = remaining;
                out
            }
            Pending::Raise(raise) => self.legal_raise(actor, raise),
            Pending::PlaceCraftsmen => self.legal_place_craftsmen(actor),
            Pending::SetPrices { .. } => self.legal_set_prices(actor),
            Pending::ChooseShamanResource { .. } => {
                let mut out = Vec::new();
                for res in [WOOD_TILE, CLAY_TILE, IVORY_TILE, DIAMOND_TILE] {
                    if self.remaining_items[res as usize] > 0 {
                        out.push(ActionSlots {
                            resource: res as u16,
                            ..bare(KIND_CHOOSE_SHAMAN_RESOURCE)
                        });
                    }
                }
                out
            }
            Pending::PlaceShamanResource { .. } => self
                .get_spaces_for_resource(false, 0)
                .into_iter()
                .map(|sq| ActionSlots {
                    square: sq as u16,
                    ..bare(KIND_PLACE_RESOURCE)
                })
                .collect(),
            Pending::PlaceWater { .. } => {
                let mut out = Vec::new();
                for rot in [0i8, 1i8] {
                    for sq in self.get_spaces_for_resource(true, rot) {
                        out.push(ActionSlots {
                            square: sq as u16,
                            rotation: rot as u16,
                            ..bare(KIND_PLACE_WATER)
                        });
                    }
                }
                out
            }
        }
    }

    fn resource_placeable(&self) -> bool {
        !self.squares_of_same_type(EMPTY_SQ).is_empty()
    }

    fn water_placeable(&self) -> bool {
        !self.get_spaces_for_resource(true, 0).is_empty()
            || !self.get_spaces_for_resource(true, 1).is_empty()
    }

    fn legal_build_menu(&self, actor: usize) -> Vec<ActionSlots> {
        let mut out = Vec::new();
        let actions = &self.flags.actions_taken;
        let religion_used = actions.contains(&ACT_CHOOSE_GOD) || actions.contains(&ACT_CHOOSE_SPEC);
        let build_used = actions.contains(&ACT_BUILD_MON)
            || actions.contains(&ACT_RAISE_MON)
            || actions.contains(&ACT_BUILD_CRAFTSMEN);
        // Choose god
        if !religion_used && self.players[actor].god.iter().any(|(g, _)| *g == NO_GOD) {
            for god in &self.available_gods {
                if self.get_vr_with_candidate(actor, true, *god) <= 40 {
                    out.push(ActionSlots {
                        god: *god as u16,
                        ..bare(KIND_CHOOSE_GOD)
                    });
                }
            }
        }
        // Choose specialist
        if !religion_used {
            for spec in &self.available_specialists {
                let vr_ok = self.get_vr(actor) + self.spec_vr[*spec as usize] as i32 <= 40;
                let cows_ok = self.players[actor].cows >= SPEC_COST[*spec as usize];
                let supply_ok = match *spec {
                    RAIN_CEREMONY => self.remaining_items[WATER_TILE as usize] > 0 && self.water_placeable(),
                    SHAMAN => [WOOD_TILE, CLAY_TILE, IVORY_TILE, DIAMOND_TILE]
                        .iter()
                        .any(|r| self.remaining_items[*r as usize] > 0)
                        && self.resource_placeable(),
                    _ => true,
                };
                if vr_ok && cows_ok && supply_ok {
                    out.push(ActionSlots {
                        spec: *spec as u16,
                        ..bare(KIND_CHOOSE_SPEC)
                    });
                }
            }
        }
        // Use specialists
        for (spec, data) in &self.players[actor].specialists {
            match *spec {
                HERD => {
                    for amount in [2i32, 4, 6] {
                        let allowed = match *data {
                            0 => amount == 2 && self.players[actor].cows >= 2
                                || amount == 4 && self.players[actor].cows >= 4
                                || amount == 6 && self.players[actor].cows >= 6,
                            2 => amount == 4 && self.players[actor].cows >= 2
                                || amount == 6 && self.players[actor].cows >= 4,
                            4 => amount == 6 && self.players[actor].cows >= 2,
                            _ => false,
                        };
                        if allowed {
                            out.push(ActionSlots {
                                amount: amount as u16,
                                ..bare(KIND_USE_HERD)
                            });
                        }
                    }
                }
                NOMADS => {
                    if *data == 0 && self.players[actor].cows >= SPEC_COST[NOMADS as usize] {
                        out.push(bare(KIND_USE_NOMADS));
                    }
                }
                BUILDER => {
                    if *data == 0 && self.players[actor].cows >= SPEC_COST[BUILDER as usize] {
                        out.push(bare(KIND_USE_BUILDER));
                    }
                }
                RAIN_CEREMONY => {
                    if !actions.contains(&ACT_BUILD_WATER)
                        && self.remaining_items[WATER_TILE as usize] > 0
                        && self.water_placeable()
                        && (*data != 0 || self.players[actor].cows >= SPEC_COST[RAIN_CEREMONY as usize])
                    {
                        out.push(bare(KIND_USE_RAIN));
                    }
                }
                SHAMAN => {
                    if !actions.contains(&ACT_BUILD_RES)
                        && [WOOD_TILE, CLAY_TILE, IVORY_TILE, DIAMOND_TILE]
                            .iter()
                            .any(|r| self.remaining_items[*r as usize] > 0)
                        && self.resource_placeable()
                        && (*data != 0 || self.players[actor].cows >= SPEC_COST[SHAMAN as usize])
                    {
                        out.push(bare(KIND_USE_SHAMAN));
                    }
                }
                _ => {}
            }
        }
        if build_used {
            // no build options
        } else {
            // Build monument direct placements
            let has_nomads = self.has_nomads(actor);
            for sq in self.get_spaces_for_monument(has_nomads, false) {
                out.push(ActionSlots {
                    square: sq as u16,
                    ..bare(KIND_BUILD_MONUMENT)
                });
            }
            // Raise monument: eligible targets
            let candidates: Vec<(usize, i16, i16)> = if self.has_god(actor, YEMOJA) {
                self.players
                    .iter()
                    .enumerate()
                    .flat_map(|(pi, p)| p.monuments.iter().map(move |(sq, lvl)| (pi, *sq, *lvl)))
                    .collect()
            } else {
                self.players[actor]
                    .monuments
                    .iter()
                    .map(|(sq, lvl)| (actor, *sq, *lvl))
                    .collect()
            };
            for (_, sq, level) in candidates {
                if self.can_select_raise_monument(actor, sq, level) {
                    out.push(ActionSlots {
                        square: sq as u16,
                        ..bare(KIND_RAISE_MONUMENT)
                    });
                }
            }
            out.push(bare(KIND_BEGIN_PLACE_CRAFTSMEN));
        }
        // End turn (blocked by unplaced chosen/active Shaman/Rain)
        let mut can_end = true;
        for (spec, data) in &self.players[actor].specialists {
            if *spec == RAIN_CEREMONY && *data != 0 && !actions.contains(&ACT_BUILD_WATER) {
                can_end = false;
            }
            if *spec == SHAMAN && *data != 0 && !actions.contains(&ACT_BUILD_RES) {
                can_end = false;
            }
        }
        if can_end {
            out.push(bare(KIND_END_TURN));
        }
        out
    }

    fn legal_anyanwu(&self, actor: usize) -> Vec<ActionSlots> {
        let mut out = Vec::new();
        for (sq, lvl) in &self.players[actor].monuments {
            if *lvl == 1 || *lvl == 2 {
                out.push(ActionSlots {
                    square: *sq as u16,
                    ..bare(KIND_CHOOSE_ANYANWU_MONUMENT)
                });
            }
        }
        if out.is_empty() {
            out.push(bare(KIND_FINISH_ANYANWU));
        }
        out
    }

    fn legal_place_craftsman_options(&self, actor: usize) -> Vec<ActionSlots> {
        let mut out = Vec::new();
        for tile in CRAFTSMEN_TILES {
            if !self.can_show_craftsman_tile(actor, tile) {
                continue;
            }
            if self.remaining_items[tile as usize] <= 0 {
                continue;
            }
            let rotations: Vec<i8> = if is_rotatable_tile(tile) { vec![0, 1] } else { vec![0] };
            let range = if self.has_god(actor, ESHU) { 6 } else { 3 };
            for rot in rotations {
                if !self.can_place_craftsman_tile(actor, tile, rot) {
                    continue;
                }
                let (valid, _, _) = if is_sec_craftsman(tile) {
                    self.allowed_placements_sec(actor, tile, range, rot)
                } else {
                    self.allowed_placements_pri(actor, tile, range, rot)
                };
                for sq in valid {
                    out.push(ActionSlots {
                        tile: tile as u16,
                        square: sq as u16,
                        rotation: rot as u16,
                        ..bare(KIND_PLACE_CRAFTSMAN)
                    });
                }
            }
        }
        out
    }

    /// Search-only action list: identical legality, but samples the huge
    /// place_craftsmen placement space down to `limit` candidates.
    pub(crate) fn search_action_slots(&self, limit: usize) -> Vec<ActionSlots> {
        if !matches!(self.pending, Pending::PlaceCraftsmen) {
            return self.legal_action_slots();
        }
        if self.over || self.phase == PHASE_GAME_OVER {
            return Vec::new();
        }
        let actor = match self.current_actor() {
            Some(a) => a,
            None => return Vec::new(),
        };
        self.search_place_craftsmen(actor, limit.max(1))
    }

    fn search_place_craftsmen(&self, actor: usize, limit: usize) -> Vec<ActionSlots> {
        let has_confirm = !self.players[actor].craftsmen.is_empty();
        let slots = limit.saturating_sub(usize::from(has_confirm)).max(1);
        let mut buckets: Vec<(i8, i8, Vec<usize>)> = Vec::new();
        let range = if self.has_god(actor, ESHU) { 6 } else { 3 };
        for tile in CRAFTSMEN_TILES {
            if !self.can_show_craftsman_tile(actor, tile) || self.remaining_items[tile as usize] <= 0 {
                continue;
            }
            let rotations: &[i8] = if is_rotatable_tile(tile) { &[0, 1] } else { &[0] };
            for rot in rotations {
                if !self.can_place_craftsman_tile(actor, tile, *rot) {
                    continue;
                }
                let (valid, _, _) = if is_sec_craftsman(tile) {
                    self.allowed_placements_sec(actor, tile, range, *rot)
                } else {
                    self.allowed_placements_pri(actor, tile, range, *rot)
                };
                if !valid.is_empty() {
                    buckets.push((tile, *rot, valid));
                }
            }
        }
        let total: usize = buckets.iter().map(|(_, _, v)| v.len()).sum();
        let take = slots.min(total);
        let mut quota = vec![0usize; buckets.len()];
        let mut remaining = take;
        while remaining > 0 {
            let mut progressed = false;
            for (k, bucket) in buckets.iter().enumerate() {
                if remaining == 0 {
                    break;
                }
                if quota[k] < bucket.2.len() {
                    quota[k] += 1;
                    remaining -= 1;
                    progressed = true;
                }
            }
            if !progressed {
                break;
            }
        }
        let mut out = Vec::with_capacity(take + 1);
        for (k, (tile, rot, valid)) in buckets.iter().enumerate() {
            let q = quota[k];
            if q == 0 {
                continue;
            }
            for i in 0..q {
                let sq = valid[(i * valid.len()) / q];
                out.push(ActionSlots {
                    tile: *tile as u16,
                    square: sq as u16,
                    rotation: *rot as u16,
                    ..bare(KIND_PLACE_CRAFTSMAN)
                });
            }
        }
        if has_confirm {
            out.push(bare(KIND_CONFIRM_PLACEMENTS));
        }
        out.push(bare(KIND_CANCEL_PLACE_CRAFTSMEN));
        out
    }

    fn legal_place_craftsmen(&self, actor: usize) -> Vec<ActionSlots> {
        let mut out = self.legal_place_craftsman_options(actor);
        if !self.players[actor].craftsmen.is_empty() {
            out.push(bare(KIND_CONFIRM_PLACEMENTS));
        }
        out.push(bare(KIND_CANCEL_PLACE_CRAFTSMEN));
        out
    }

    fn legal_set_prices(&self, actor: usize) -> Vec<ActionSlots> {
        let adjusted = match &self.pending {
            Pending::SetPrices { adjusted, .. } => *adjusted,
            _ => [false; 8],
        };
        let mut out = Vec::new();
        for tile in CRAFTSMEN_TILES {
            if !self.tile_owned(actor, tile) {
                continue;
            }
            let slot = Self::price_slot(tile);
            if adjusted[slot] {
                continue;
            }
            for price in self.allowed_price_values(actor, tile) {
                out.push(ActionSlots {
                    tile: tile as u16,
                    amount: price as u16,
                    ..bare(KIND_SET_PRICE)
                });
            }
        }
        out.push(bare(KIND_CONFIRM_PRICES));
        out
    }

    fn legal_raise(&self, actor: usize, raise: &RaiseCtx) -> Vec<ActionSlots> {
        let mut out = Vec::new();
        match raise.step {
            OfferStep::Start | OfferStep::BetweenGoods => {
                for opt in self.raise_craftsman_options(actor, raise) {
                    let cost = self.actual_craftsman_cost(actor, opt.owner, opt.tile, raise);
                    let uses = self.ekwensu_choices(actor, opt.owner, cost, opt.hubs);
                    for use_amt in uses {
                        out.push(ActionSlots {
                            square: opt.primary_sq as u16,
                            extra: use_amt as u16,
                            ..bare(KIND_CHOOSE_OFFERING_CRAFTSMAN)
                        });
                    }
                }
            }
            OfferStep::PrimaryCraftsman => {
                for opt in self.raise_craftsman_options(actor, raise) {
                    let cost = self.actual_craftsman_cost(actor, opt.owner, opt.tile, raise);
                    let uses = self.ekwensu_choices(actor, opt.owner, cost, opt.hubs);
                    for use_amt in uses {
                        out.push(ActionSlots {
                            square: opt.primary_sq as u16,
                            extra: use_amt as u16,
                            ..bare(KIND_CHOOSE_OFFERING_CRAFTSMAN)
                        });
                    }
                }
            }
            OfferStep::SecondaryResource => {
                let res_options = self.resource_options_for_offering(actor, raise);
                // Skip secondary resource via Aje-Shaluga Old if actor owns the secondary.
                let power_applies = self.has_god(actor, AJE_SHALUGA_OLD)
                    && raise.cur_secondary.as_ref().is_some_and(|sec| {
                        self.players[actor].craftsmen.iter().any(|(sq, t, r)| {
                            *sq == sec.sq && *t == sec.tile && *r == sec.rotation
                        })
                    });
                if power_applies && !raise.ignore_aje {
                    out.push(bare(KIND_SKIP_SECONDARY_RESOURCE));
                    if !res_options.is_empty() {
                        out.push(bare(KIND_IGNORE_AJE_SHALUGA));
                    }
                }
                for sq in res_options {
                    out.push(ActionSlots {
                        square: sq as u16,
                        ..bare(KIND_CHOOSE_OFFERING_RESOURCE)
                    });
                }
            }
            OfferStep::PrimaryResource => {
                for sq in self.resource_options_for_offering(actor, raise) {
                    out.push(ActionSlots {
                        square: sq as u16,
                        ..bare(KIND_CHOOSE_OFFERING_RESOURCE)
                    });
                }
            }
            OfferStep::MoreMonuments => {
                let candidates: Vec<(usize, i16, i16)> = if self.has_god(actor, YEMOJA) {
                    self.players
                        .iter()
                        .enumerate()
                        .flat_map(|(pi, p)| p.monuments.iter().map(move |(sq, lvl)| (pi, *sq, *lvl)))
                        .collect()
                } else {
                    self.players[actor].monuments.iter().map(|(sq, lvl)| (actor, *sq, *lvl)).collect()
                };
                for (_, sq, level) in candidates {
                    if self.can_select_raise_monument(actor, sq, level) {
                        out.push(ActionSlots {
                            square: sq as u16,
                            ..bare(KIND_RAISE_MONUMENT)
                        });
                    }
                }
                out.push(bare(KIND_FINISH_RAISE));
            }
        }
        out.push(bare(KIND_CANCEL_RAISE));
        out
    }

    pub(crate) fn apply_legal_pub(&mut self, action: &ActionSlots) {
        self.apply_legal_slots(action);
    }

    fn apply_legal_slots(&mut self, action: &ActionSlots) {
        let actor = self.current_actor().unwrap_or(0);
        match action.kind {
            KIND_FIRST_MONUMENT => {
                self.apply_first_monument(actor, action.square as usize);
            }
            KIND_BID => {
                self.apply_bid(actor, action.amount as i32, false);
            }
            KIND_BID_AJA => {
                self.apply_bid(actor, action.amount as i32, true);
            }
            KIND_CHOOSE_GOD => {
                self.apply_choose_god(actor, action.god as i16);
            }
            KIND_CHOOSE_SPEC => {
                self.apply_choose_spec(actor, action.spec as i8);
            }
            KIND_USE_HERD => {
                self.apply_use_herd(actor, action.amount as i32);
            }
            KIND_USE_NOMADS => self.apply_activate_specialist(actor, NOMADS),
            KIND_USE_BUILDER => self.apply_activate_specialist(actor, BUILDER),
            KIND_USE_RAIN => self.apply_use_rain(actor),
            KIND_USE_SHAMAN => self.apply_use_shaman(actor),
            KIND_CHOOSE_SHAMAN_RESOURCE => {
                if let Pending::ChooseShamanResource { counter } = self.pending {
                    self.pending = Pending::PlaceShamanResource {
                        resource: action.resource as i8,
                        counter,
                    };
                }
            }
            KIND_PLACE_RESOURCE => {
                let sq = action.square as usize;
                if let Pending::PlaceShamanResource { resource, counter } = self.pending {
                    self.add_resource_core(sq, resource, 0);
                    self.push_hist(
                        "build_resource",
                        actor as i8,
                        json!({"square": sq, "resource": resource, "counter": counter}),
                    );
                    self.flags.actions_taken.push(ACT_BUILD_RES);
                    self.pending = Pending::None;
                }
            }
            KIND_PLACE_WATER => {
                let sq = action.square as usize;
                let rot = action.rotation as i8;
                let counter = match self.pending {
                    Pending::PlaceWater { counter } => counter,
                    _ => 0,
                };
                self.add_resource_core(sq, WATER_TILE, rot);
                self.push_hist(
                    "build_water",
                    actor as i8,
                    json!({"square": sq, "rotation": rot, "counter": counter}),
                );
                self.flags.actions_taken.push(ACT_BUILD_WATER);
                self.pending = Pending::None;
            }
            KIND_BUILD_MONUMENT => {
                self.apply_build_monument(actor, action.square as usize);
            }
            KIND_FINISH_BUILD_MONUMENT => {
                if let Pending::BuildMonument { placed, from_oya, .. } = std::mem::replace(&mut self.pending, Pending::None) {
                    self.push_hist(
                        "build_monument",
                        actor as i8,
                        json!({"squares": placed, "oya": from_oya}),
                    );
                }
            }
            KIND_RAISE_MONUMENT => {
                let sq = action.square as i16;
                let in_more = matches!(&self.pending, Pending::Raise(c) if c.step == OfferStep::MoreMonuments);
                if !(in_more && self.raise_snapshot.is_some()) {
                    let snap = Rc::new(self.clone());
                    self.raise_snapshot = Some(snap);
                }
                self.pending = Pending::Raise(RaiseCtx {
                    target_sq: sq,
                    completed_goods: Vec::new(),
                    cur_secondary: None,
                    cur_primary: None,
                    selected_resources: Vec::new(),
                    step: OfferStep::Start,
                    raised_any: self.flags.actions_taken.contains(&ACT_RAISE_MON),
                    ignore_aje: false,
                });
                self.flags.ekwensu_cows_used = 0;
            }
            KIND_CANCEL_RAISE => {
                if let Some(snap) = self.raise_snapshot.take() {
                    let step = self.action_step;
                    *self = (*snap).clone();
                    self.action_step = step;
                    self.raise_snapshot = None;
                    self.pending = Pending::None;
                }
            }
            KIND_CHOOSE_OFFERING_CRAFTSMAN => {
                self.apply_choose_offering_craftsman(actor, action.square as i16, action.extra as i32);
            }
            KIND_SKIP_SECONDARY_RESOURCE => {
                if let Pending::Raise(ctx) = &mut self.pending {
                    if let Some(sec) = &mut ctx.cur_secondary {
                        sec.resources.clear();
                    }
                    ctx.step = OfferStep::PrimaryCraftsman;
                    ctx.selected_resources.clear();
                }
            }
            KIND_IGNORE_AJE_SHALUGA => {
                if let Pending::Raise(ctx) = &mut self.pending {
                    ctx.ignore_aje = true;
                }
            }
            KIND_CHOOSE_OFFERING_RESOURCE => {
                self.apply_choose_offering_resource(actor, action.square as usize);
            }
            KIND_FINISH_RAISE => {
                self.raise_snapshot = None;
                if self.has_god(actor, OYA) {
                    let spaces = self.get_spaces_for_monument(self.has_nomads(actor), false);
                    if spaces.is_empty() {
                        self.pending = Pending::None;
                    } else {
                        self.pending = Pending::BuildMonument {
                            placed: Vec::new(),
                            remaining: 1,
                            from_oya: true,
                        };
                    }
                } else {
                    self.pending = Pending::None;
                }
            }
            KIND_CHOOSE_ANYANWU_MONUMENT => {
                let sq = action.square as i16;
                for p in self.players.iter_mut() {
                    if let Some(m) = p.monuments.iter_mut().find(|(s, _)| *s == sq) {
                        m.1 = 3;
                        break;
                    }
                }
                self.push_hist("choose_anyanwu_monument", actor as i8, json!({"monument": sq}));
                self.pending = Pending::None;
            }
            KIND_FINISH_ANYANWU => {
                self.pending = Pending::None;
            }
            KIND_BEGIN_PLACE_CRAFTSMEN => {
                let snap = Rc::new(self.clone());
                self.place_snapshot = Some(snap);
                self.pending = Pending::PlaceCraftsmen;
            }
            KIND_CANCEL_PLACE_CRAFTSMEN => {
                if let Some(snap) = self.place_snapshot.take() {
                    let step = self.action_step;
                    *self = (*snap).clone();
                    self.action_step = step;
                    self.place_snapshot = None;
                    self.pending = Pending::None;
                } else {
                    self.pending = Pending::None;
                }
            }
            KIND_PLACE_CRAFTSMAN => {
                self.apply_place_craftsman(
                    actor,
                    action.tile as i8,
                    action.square as usize,
                    action.rotation as i8,
                );
            }
            KIND_CONFIRM_PLACEMENTS => {
                self.place_snapshot = None;
                if !self.flags.actions_taken.contains(&ACT_BUILD_CRAFTSMEN) {
                    self.flags.actions_taken.push(ACT_BUILD_CRAFTSMEN);
                }
                self.pending = Pending::SetPrices {
                    reason: PriceReason::AfterCraftsmen,
                    staged: self.players[actor].craftsmen_prices,
                    adjusted: [false; 8],
                };
            }
            KIND_SET_PRICE => {
                let tile = action.tile as i8;
                let price = action.amount as i16;
                let slot = Self::price_slot(tile);
                if let Pending::SetPrices { staged, adjusted, .. } = &mut self.pending {
                    staged[slot] = price;
                    adjusted[slot] = true;
                }
            }
            KIND_CONFIRM_PRICES => {
                let (reason, staged) = match std::mem::replace(&mut self.pending, Pending::None) {
                    Pending::SetPrices { reason, staged, .. } => (reason, staged),
                    _ => (PriceReason::StartOfTurn, self.players[actor].craftsmen_prices),
                };
                self.players[actor].craftsmen_prices = staged;
                let prices = self.prices_for_history(actor);
                self.push_hist("set_prices", actor as i8, json!({"prices": prices}));
                let _ = reason;
            }
            KIND_END_TURN => {
                self.end_build_turn();
            }
            _ => {}
        }
    }

    fn apply_first_monument(&mut self, actor: usize, sq: usize) {
        self.add_monument_core(actor, sq);
        self.push_hist("build_first_monument", actor as i8, json!({"square": sq}));
        if self.turn_order.first() == Some(&actor) {
            self.turn_order.remove(0);
        }
        if !self.turn_order.is_empty() {
            self.pending = Pending::None;
            return;
        }
        // End of FIRST_MON phase (controller.endCurrentPhase branch)
        self.phase = PHASE_BID;
        if self.turn == 0 {
            self.turn = 1;
            self.push_hist("new_turn", -1, json!({"turn": self.turn}));
        }
        let n = self.players.len();
        self.new_turn_order = vec![-1; n];
        self.current_bid = 0;
        self.total_bids = 0;
        self.bids_this_round.clear();
        if self.turn == 1 {
            self.full_turn_order.reverse();
        }
        self.turn_order = self.full_turn_order.clone();
        self.pending = Pending::None;
        self.reset_build_flags();
    }

    fn apply_bid(&mut self, actor: usize, amount: i32, on_aja: bool) {
        if amount == 0 {
            let pos = self.last_empty_new_turn_order().0;
            self.new_turn_order[pos] = actor as i8;
            self.push_hist("bid", actor as i8, json!({"amount": 0, "pos": pos}));
            self.finish_bid_action(actor, 0, false);
            return;
        }
        let elegua = self.elegua_available();
        let pay = if elegua { (amount - 3).max(0) } else { amount };
        self.players[actor].cows -= pay;
        let pos = self.last_empty_new_turn_order().0;
        let discount = if elegua { amount.min(3) } else { 0 };
        if on_aja {
            self.update_god_data(actor, AJA, amount);
            self.push_hist(
                "bid",
                actor as i8,
                json!({"amount": amount, "pos": pos, "elegua_discount": discount, "aja": true}),
            );
        } else {
            self.push_hist(
                "bid",
                actor as i8,
                json!({"amount": amount, "pos": pos, "elegua_discount": discount}),
            );
        }
        self.finish_bid_action(actor, amount, on_aja);
    }

    fn apply_choose_god(&mut self, actor: usize, god: i16) {
        if let Some(pos) = self.available_gods.iter().position(|g| *g == god) {
            self.available_gods.remove(pos);
        }
        self.add_god(actor, god, 0);
        self.flags.actions_taken.push(ACT_CHOOSE_GOD);
        if god == IGWEKALA {
            self.players[actor].cows += 8;
        } else if god == ORISHA_AJE {
            self.flags.actions_taken.clear();
        } else if god == OGUN {
            self.players[actor].techs.push((BLACKSMITH_TECH, 0));
            self.players[actor].craftsmen_prices[7] = 0;
        } else if god == EKWENSU {
            self.update_god_data(actor, EKWENSU, 12);
        }
        self.adjust_max_vr(actor);
        if god == ALAJIRE {
            let mut order: Vec<usize> = (0..self.players.len()).collect();
            order.sort_by(|a, b| self.players[*b].max_vr10.cmp(&self.players[*a].max_vr10));
            for seat in order {
                self.adjust_max_vr(seat);
            }
        }
        self.push_hist("choose_god", actor as i8, json!({"god": god}));
        if god == DZIVA {
            if self.players[actor].craftsmen.is_empty() {
                self.pending = Pending::None;
            } else {
                self.pending = Pending::SetPrices {
                    reason: PriceReason::AfterChooseGod,
                    staged: self.players[actor].craftsmen_prices,
                    adjusted: [false; 8],
                };
            }
        } else if god == ANYANWU {
            let eligible = self.players[actor]
                .monuments
                .iter()
                .any(|(_, lvl)| *lvl == 1 || *lvl == 2);
            if eligible {
                self.pending = Pending::Anyanwu;
            } else {
                self.pending = Pending::None;
            }
        } else {
            self.pending = Pending::None;
        }
    }

    fn apply_choose_spec(&mut self, actor: usize, spec: i8) {
        let cost = SPEC_COST[spec as usize];
        self.players[actor].cows -= cost;
        self.players[actor].specialists.push((spec, cost));
        if let Some(pos) = self.available_specialists.iter().position(|s| *s == spec) {
            self.available_specialists.remove(pos);
        }
        self.flags.actions_taken.push(ACT_CHOOSE_SPEC);
        self.adjust_max_vr(actor);
        self.push_hist("choose_spec", actor as i8, json!({"spec": spec}));
        self.pending = Pending::None;
    }

    fn apply_use_herd(&mut self, actor: usize, amount: i32) {
        let mut cost = 0i32;
        for (spec, data) in self.players[actor].specialists.iter_mut() {
            if *spec == HERD {
                cost = amount - *data;
                *data = amount;
                break;
            }
        }
        self.players[actor].cows -= cost;
        self.flags.actions_taken.push(ACT_USE_HERD);
        self.push_hist(
            "add_herd_cows",
            actor as i8,
            json!({"amount": amount, "cost": cost}),
        );
        self.pending = Pending::None;
    }

    fn apply_activate_specialist(&mut self, actor: usize, spec: i8) {
        let cost = SPEC_COST[spec as usize];
        self.players[actor].cows -= cost;
        for (s, data) in self.players[actor].specialists.iter_mut() {
            if *s == spec {
                *data = cost;
                break;
            }
        }
        self.push_hist(
            "activate_spec",
            actor as i8,
            json!({"spec": spec, "data": cost}),
        );
        self.pending = Pending::None;
    }

    fn apply_use_rain(&mut self, actor: usize) {
        let mut counter = 0i32;
        let mut need_pay = false;
        for (s, data) in self.players[actor].specialists.iter() {
            if *s == RAIN_CEREMONY {
                if *data == 0 {
                    need_pay = true;
                }
                break;
            }
        }
        if need_pay {
            let cost = SPEC_COST[RAIN_CEREMONY as usize];
            self.players[actor].cows -= cost;
            for (s, data) in self.players[actor].specialists.iter_mut() {
                if *s == RAIN_CEREMONY {
                    *data = cost;
                    break;
                }
            }
            counter = cost;
        }
        self.pending = Pending::PlaceWater { counter };
    }

    fn apply_use_shaman(&mut self, actor: usize) {
        let mut counter = 0i32;
        let mut need_pay = false;
        for (s, data) in self.players[actor].specialists.iter() {
            if *s == SHAMAN {
                if *data == 0 {
                    need_pay = true;
                }
                break;
            }
        }
        if need_pay {
            let cost = SPEC_COST[SHAMAN as usize];
            self.players[actor].cows -= cost;
            for (s, data) in self.players[actor].specialists.iter_mut() {
                if *s == SHAMAN {
                    *data = cost;
                    break;
                }
            }
            counter = cost;
        }
        self.pending = Pending::ChooseShamanResource { counter };
    }

    fn apply_build_monument(&mut self, actor: usize, sq: usize) {
        let pending_info = match &self.pending {
            Pending::BuildMonument { placed, remaining, from_oya } => {
                Some((placed.clone(), *remaining, *from_oya))
            }
            Pending::None => None,
            _ => return,
        };
        if let Some((mut placed, mut remaining, from_oya)) = pending_info {
            self.add_monument_core(actor, sq);
            placed.push(sq as i16);
            if !from_oya {
                if remaining > 0 {
                    remaining -= 1;
                }
                if !self.flags.actions_taken.contains(&ACT_BUILD_MON) {
                    self.flags.actions_taken.push(ACT_BUILD_MON);
                }
                if remaining == 0 || !self.has_god(actor, OBATALA) {
                    self.push_hist(
                        "build_monument",
                        actor as i8,
                        json!({"squares": placed, "oya": false}),
                    );
                    self.pending = Pending::None;
                } else {
                    self.pending = Pending::BuildMonument { placed, remaining, from_oya };
                }
            } else {
                if !self.flags.actions_taken.contains(&ACT_BUILD_MON) {
                    self.flags.actions_taken.push(ACT_BUILD_MON);
                }
                self.push_hist(
                    "build_monument",
                    actor as i8,
                    json!({"squares": placed, "oya": true}),
                );
                self.pending = Pending::None;
            }
            return;
        }
        // Pending::None: starting a build action
        self.add_monument_core(actor, sq);
        if !self.flags.actions_taken.contains(&ACT_BUILD_MON) {
            self.flags.actions_taken.push(ACT_BUILD_MON);
        }
        if self.has_god(actor, OBATALA) {
            self.pending = Pending::BuildMonument {
                placed: vec![sq as i16],
                remaining: 1,
                from_oya: false,
            };
        } else {
            self.push_hist(
                "build_monument",
                actor as i8,
                json!({"squares": [sq], "oya": false}),
            );
            self.pending = Pending::None;
        }
    }

    fn apply_place_craftsman(&mut self, actor: usize, tile: i8, sq: usize, rot: i8) {
        let had_tech = self.has_tech_for_cman(actor, tile);
        let tech_new = if had_tech {
            None
        } else {
            self.chosen_tech_for(tile)
        };
        let builder_cows = self.place_craftsman_core(actor, sq, tile, rot, tech_new);
        let tech_card = tech_new.unwrap_or(-1);
        self.push_hist(
            "build_craftsman",
            actor as i8,
            json!({
                "square": sq,
                "tile": tile,
                "rotation": rot,
                "builder_cows": builder_cows,
                "tech_card": tech_card,
            }),
        );
        self.pending = Pending::PlaceCraftsmen;
    }

    fn apply_choose_offering_craftsman(&mut self, actor: usize, primary_sq: i16, ekwensu_use: i32) {
        let raise_clone = match &self.pending {
            Pending::Raise(ctx) => ctx.clone(),
            _ => return,
        };
        let options = self.raise_craftsman_options(actor, &raise_clone);
        let opt = match options.iter().find(|o| o.primary_sq == primary_sq) {
            Some(o) => o.clone(),
            None => return,
        };
        let cost = self.actual_craftsman_cost(actor, opt.owner, opt.tile, &raise_clone);
        let net_cost = cost - ekwensu_use as i16;
        self.players[actor].cows -= net_cost as i32 + opt.hubs as i32;
        if ekwensu_use > 0 {
            let cur = self.god_data(opt.owner, EKWENSU);
            self.update_god_data(opt.owner, EKWENSU, cur - ekwensu_use);
            self.flags.ekwensu_cows_used += ekwensu_use;
        }
        // Payment to owner technology card (with Ovia).
        let ovia = self.has_god(actor, OVIA);
        if ovia {
            let cur = self.god_data(actor, OVIA);
            self.update_god_data(actor, OVIA, cur + 1);
        }
        let payment = if ovia { cost - 1 } else { cost };
        if opt.tile == BLACKSMITH_TILE {
            for (t, data) in self.players[opt.owner].techs.iter_mut() {
                if *t == BLACKSMITH_TECH {
                    *data += payment as i32;
                    break;
                }
            }
        } else {
            for (t, data) in self.players[opt.owner].techs.iter_mut() {
                if *t == opt.tile * 2 || *t == opt.tile * 2 + 1 {
                    *data += payment as i32;
                    break;
                }
            }
        }
        // Qamata hub payment
        if opt.hubs > 0 {
            if let Some(q) = self.anyone_has_god(QAMATA) {
                let cur = self.god_data(q, QAMATA);
                self.update_god_data(q, QAMATA, cur + opt.hubs as i32);
            }
        }
        let record = OfferingRecord {
            sq: opt.primary_sq,
            tile: opt.tile,
            rotation: opt.rotation,
            owner: opt.owner,
            hubs: opt.hubs,
            cost,
            resources: Vec::new(),
            secondary: is_sec_craftsman(opt.tile),
        };
        if let Pending::Raise(ctx) = &mut self.pending {
            if record.secondary {
                ctx.cur_secondary = Some(record);
                ctx.step = OfferStep::SecondaryResource;
                ctx.selected_resources.clear();
            } else {
                ctx.cur_primary = Some(record);
                ctx.step = OfferStep::PrimaryResource;
                ctx.selected_resources.clear();
            }
        }
    }

    fn apply_choose_offering_resource(&mut self, actor: usize, sq: usize) {
        let step = match &self.pending {
            Pending::Raise(ctx) => ctx.step.clone(),
            _ => return,
        };
        // Deplete resource
        self.depleted_resources.push(sq as i16);
        if step == OfferStep::SecondaryResource {
            let aje_skip_primary = {
                let mut owned_secondary = false;
                let mut ignore = false;
                if let Pending::Raise(ctx) = &self.pending {
                    ignore = ctx.ignore_aje;
                    if let Some(sec) = &ctx.cur_secondary {
                        owned_secondary = self.players[actor].craftsmen.iter().any(|(sq, t, r)| {
                            *sq == sec.sq && *t == sec.tile && *r == sec.rotation
                        });
                    }
                }
                self.has_god(actor, AJE_SHALUGA_OLD) && owned_secondary && !ignore
            };
            let mut good_done = false;
            if let Pending::Raise(ctx) = &mut self.pending {
                if let Some(sec) = &mut ctx.cur_secondary {
                    sec.resources.push(sq as i16);
                }
                ctx.selected_resources.clear();
                if aje_skip_primary {
                    // Aje-Shaluga Old: using your own secondary craftsman completes the
                    // ritual good without a primary craftsman or resource.
                    let good: Vec<OfferingRecord> = ctx.cur_secondary.take().into_iter().collect();
                    if !good.is_empty() {
                        ctx.completed_goods.push(good);
                    }
                    ctx.step = OfferStep::BetweenGoods;
                    good_done = true;
                } else {
                    ctx.step = OfferStep::PrimaryCraftsman;
                }
            }
            if good_done {
                self.check_raise_completion(actor);
            }
            return;
        }
        if step == OfferStep::PrimaryResource {
            let mut good_done = false;
            if let Pending::Raise(ctx) = &mut self.pending {
                if let Some(pri) = &mut ctx.cur_primary {
                    pri.resources.push(sq as i16);
                    if pri.tile == BLACKSMITH_TILE && pri.resources.len() < 2 {
                        ctx.selected_resources.push(sq as i16);
                        return;
                    }
                    good_done = true;
                }
                if good_done {
                    let mut good = Vec::new();
                    if let Some(sec) = ctx.cur_secondary.take() {
                        good.push(sec);
                    }
                    if let Some(pri) = ctx.cur_primary.take() {
                        good.push(pri);
                    }
                    if !good.is_empty() {
                        ctx.completed_goods.push(good);
                    }
                    ctx.step = OfferStep::BetweenGoods;
                    ctx.selected_resources.clear();
                }
            }
            if good_done {
                self.check_raise_completion(actor);
            }
        }
    }

    fn check_raise_completion(&mut self, actor: usize) {
        let (target_sq, level, completed) = match &self.pending {
            Pending::Raise(ctx) => {
                let lvl = self
                    .players
                    .iter()
                    .flat_map(|p| p.monuments.iter())
                    .find(|(sq, _)| *sq == ctx.target_sq)
                    .map(|(_, l)| *l)
                    .unwrap_or(0);
                (ctx.target_sq, lvl, ctx.completed_goods.len())
            }
            _ => return,
        };
        let required = self.raise_required_goods(actor, level);
        if completed < required {
            return;
        }
        // Complete the monument raise
        if !self.flags.actions_taken.contains(&ACT_RAISE_MON) {
            self.flags.actions_taken.push(ACT_RAISE_MON);
        }
        let mut new_level = level + 1;
        let mut owner_seat = actor;
        if let Some(ctx) = match &self.pending {
            Pending::Raise(c) => Some(c),
            _ => None,
        } {
            let _ = ctx;
        }
        for (pi, p) in self.players.iter_mut().enumerate() {
            if let Some(m) = p.monuments.iter_mut().find(|(sq, _)| *sq == target_sq) {
                m.1 += 1;
                new_level = m.1;
                owner_seat = pi;
                break;
            }
        }
        let goods_ser: Vec<Value> = match &self.pending {
            Pending::Raise(ctx) => ctx
                .completed_goods
                .iter()
                .map(|good| {
                    let arr: Vec<Value> = good
                        .iter()
                        .map(|o| {
                            json!({
                                "sq": o.sq,
                                "tile": o.tile,
                                "owner": o.owner,
                                "hubs": o.hubs,
                                "cost": o.cost,
                                "resources": o.resources,
                                "secondary": o.secondary,
                            })
                        })
                        .collect();
                    Value::Array(arr)
                })
                .collect(),
            _ => Vec::new(),
        };
        self.push_hist(
            "raise_monument",
            actor as i8,
            json!({
                "monument": target_sq,
                "level": new_level,
                "owner": owner_seat,
                "goods": goods_ser,
                "ekwensu_used": self.flags.ekwensu_cows_used,
                "ovia": self.has_god(actor, OVIA),
            }),
        );
        self.flags.ekwensu_cows_used = 0;
        self.pending = Pending::Raise(RaiseCtx {
            target_sq: -1,
            completed_goods: Vec::new(),
            cur_secondary: None,
            cur_primary: None,
            selected_resources: Vec::new(),
            step: OfferStep::MoreMonuments,
            raised_any: true,
            ignore_aje: false,
        });
    }
}


