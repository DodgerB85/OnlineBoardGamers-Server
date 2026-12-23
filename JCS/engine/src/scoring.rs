//! Game end: Upkeep and Final Scoring.

use crate::action::*;
use crate::data::*;
use crate::state::*;

/// Power award by final turn: (last turn of the band, first place VP, second place VP).
// Read from the board's power award table (data/board.json, tracks.power_award).
const AWARD: [(u8, i32, i32); 3] = [(3, 3, 1), (6, 5, 2), (8, 8, 4)];

impl State {
    // ============================================================ IX. Upkeep and Refresh

    /// Prize slots of a seat's pieces whose upkeep is not yet paid.
    fn upkeep_owed(&self, s: u8) -> Vec<usize> {
        let mut owed = vec![];
        for slot in 0..5 {
            let paid = self
                .ctx
                .cards
                .iter()
                .filter(|&&c| c as usize == slot)
                .count();
            let held = self.prizes[slot].iter().filter(|&&x| x == s).count();
            owed.extend((paid..held).map(|_| slot));
        }
        owed
    }

    pub(crate) fn legal_upkeep_pay(&self) -> Vec<Action> {
        let s = self.actor();
        let mut slots = self.upkeep_owed(s);
        slots.dedup();
        let mut v = vec![];
        for slot in slots {
            if self.players[s as usize].cash >= PRIZES[slot].1 {
                v.push(Action::Select(slot as u8));
            }
            v.push(Action::Return(TaxItem::Prize(slot as u8)));
        }
        v
    }

    pub(crate) fn do_upkeep_pay(&mut self, a: Action) {
        let s = self.actor();
        match a {
            Action::Select(slot) => {
                self.players[s as usize].cash -= PRIZES[slot as usize].1;
                self.ctx.cards.push(slot);
            }
            Action::Return(TaxItem::Prize(slot)) => {
                let p = self.prizes[slot as usize]
                    .iter()
                    .position(|&x| x == s)
                    .unwrap();
                self.prizes[slot as usize].remove(p);
                self.players[s as usize].vp -= PRIZES[slot as usize].3;
            }
            _ => {}
        }
    }

    pub(crate) fn ph_upkeep(&mut self) -> bool {
        // family members on prizes must be paid for, each one on its own
        while self.ctx.i < self.n() as usize {
            let s = self.ctx.i as u8;
            let owed = self.upkeep_owed(s);
            let total: u32 = owed.iter().map(|&slot| PRIZES[slot].1).sum();
            if self.crown == Some(s) {
                self.royal_privilege(total);
            }
            if self.players[s as usize].cash >= total {
                self.players[s as usize].cash -= total;
                self.ctx.i += 1;
                self.ctx.cards.clear();
            } else {
                // short: the player chooses what to pay (and may trade first)
                self.decide(s, Kind::UpkeepPay);
                return true;
            }
        }
        self.turns_played += 1;
        if self.turn >= self.last_turn {
            self.end_game(false);
            return false;
        }
        // writers go back to their Presidency; filled tokens, dividers and extra ships leave
        for o in 0..ORDERS {
            if let Some((w, p)) = self.orders[o].writer.take() {
                self.writers[p as usize].push(w);
            }
            self.orders[o].filled = 0;
        }
        self.extra_ships = [0; ZONES];
        for a in self.armies.iter_mut() {
            for o in a.officers.iter_mut() {
                o.1 = false;
            }
            a.regiments += a.exhausted_regiments;
            a.exhausted_regiments = 0;
        }
        // active local alliances are exhausted: back in their Army box
        self.ally_active = [0; 7];
        for f in self.firms.iter_mut().flatten() {
            f.strategy = None;
            f.initiative = None;
            f.has_traded = false;
        }
        self.turn += 1;
        self.begin_turn();
        true
    }

    // ============================================================ Final Scoring

    fn failed(&self) -> bool {
        self.ending == Some(Ending::Failed)
    }

    fn failure_id(&self) -> Option<&'static str> {
        self.failure_card
            .map(|c| data().failures[c as usize].id.as_str())
    }

    pub(crate) fn ph_final(&mut self) -> bool {
        loop {
            match self.ctx.j {
                // the failure card is drawn first so "Industry's Greed" can cancel firm scoring
                0 => {
                    for s in 0..self.players.len() {
                        self.score_log.push((s as u8, "play".into(), self.players[s].vp));
                    }
                    if self.failed() && self.failure_card.is_none() {
                        self.failure_card = Some(self.below(data().failures.len()) as u8);
                    }
                    if self.deregulated && self.failure_id() != Some("industrys_greed_condemned") {
                        self.score_firms();
                    }
                    self.ctx.j = 1;
                }
                // special retirement, whether or not the Company survived
                1 => {
                    self.ctx.j = 2;
                    if self.deregulated {
                        self.final_special_only = true;
                        self.start_final_retire();
                        return false;
                    }
                }
                2 => {
                    self.power_award();
                    self.score_court();
                    self.ctx.j = 3;
                }
                3 => {
                    if self.failed() {
                        self.failure_effect();
                        self.ctx.j = 5;
                    } else {
                        self.roll_attrition();
                        self.prepare_retirements();
                        self.ctx.j = 4;
                        self.start_final_retire();
                        return false;
                    }
                }
                4 | 5 => {
                    self.pick_winner();
                    self.phase = Phase::Over;
                    self.decision = Decision {
                        seat: None,
                        kind: Kind::Over,
                        proxy: None,
                    };
                    return true;
                }
                _ => return true,
            }
        }
    }

    fn start_final_retire(&mut self) {
        self.prepare_retirements();
        self.push(Phase::Retire);
        self.ctx.flag2 = true;
    }

    /// Called by the retirement phase when every seat is done in Final Scoring.
    pub(crate) fn final_retire_done(&mut self) -> bool {
        self.final_special_only = false;
        self.pop()
    }

    /// Final scoring adds VP through here so the game-over panel can itemise each total.
    fn award(&mut self, s: usize, key: &str, vp: i32) {
        if vp != 0 {
            self.players[s].vp += vp;
            self.score_log.push((s as u8, key.into(), vp));
        }
    }

    fn score_firms(&mut self) {
        let mut halves = vec![0i32; self.players.len()];
        for f in self.firms.iter().flatten() {
            for &s in &f.shares {
                halves[s as usize] += firm_vp_halves(f.value);
            }
        }
        for (s, h) in halves.into_iter().enumerate() {
            self.award(s, "firms", h.div_euclid(2));
        }
        for k in 0..self.prison.len() {
            let s = self.prison[k] as usize;
            self.award(s, "prison", -1);
        }
    }

    fn power_of(&self, s: u8) -> i32 {
        let mut p = 0;
        for e in self.ents(s) {
            p += self.power_of_token(self.ent_token(e));
        }
        p += self.shares_of(s) as i32 * self.power_of_token(TOK_SHARES);
        p += self.players[s as usize].laws as i32;
        if self.pm == s {
            p += 2;
        }
        p += self.players[s as usize].trophies as i32;
        for (c, loc) in self.card_loc.iter().enumerate() {
            if matches!(*loc, CardLoc::Hand(o) | CardLoc::Played(o) if o == s) {
                p += data().london[c].power.unwrap_or(0);
            }
        }
        p
    }

    /// Rulebook "Power Award": ties for most take the lower value and nothing else is awarded.
    fn power_award(&mut self) {
        let (_, first, second) = *AWARD.iter().find(|a| self.turn <= a.0).unwrap_or(&AWARD[2]);
        let pw: Vec<i32> = (0..self.n()).map(|s| self.power_of(s)).collect();
        let top = *pw.iter().max().unwrap();
        let leaders: Vec<usize> = (0..pw.len()).filter(|&i| pw[i] == top).collect();
        if leaders.len() > 1 {
            for i in leaders {
                self.award(i, "power", second);
            }
            return;
        }
        self.award(leaders[0], "power", first);
        let next = pw.iter().copied().filter(|&p| p < top).max();
        if let Some(n) = next {
            let runners: Vec<usize> = (0..pw.len()).filter(|&i| pw[i] == n).collect();
            if runners.len() == 1 {
                self.award(runners[0], "power", second);
            }
        }
    }

    fn score_court(&mut self) {
        let blameless = self.failure_id() == Some("court_of_directors_blameless");
        let sign = if self.failed() && !blameless { -1 } else { 1 };
        for s in 0..self.n() {
            let sh = self.shares_of(s) as i32;
            self.award(s as usize, "shares", sign * sh * self.share_vp);
        }
        // Workshops score 1 each when the Company failed (invested ones do not).
        if self.failed() && self.failure_id() != Some("industrys_greed_condemned") {
            for i in 0..WORKSHOPS {
                if let (Some(o), false) = (self.ws_owner[i], self.ws_invested[i]) {
                    self.award(o as usize, "workshops", 1);
                }
            }
        }
    }

    fn failure_effect(&mut self) {
        let n = self.n();
        match self.failure_id() {
            Some("careless_shipbuilders_indicted") => {
                for i in 0..SHIPYARDS {
                    if let Some(o) = self.sy_owner[i] {
                        self.award(o as usize, "failure", -1);
                    }
                }
            }
            Some("parliament_exposed") => {
                for s in 0..n {
                    self.award(s as usize, "failure", -(self.players[s as usize].laws as i32));
                }
                self.award(self.pm as usize, "failure", -2);
            }
            Some("military_rebuked") => {
                for s in 0..n {
                    let mut c = self.players[s as usize].trophies;
                    for a in &self.armies {
                        c += a.officers.iter().filter(|o| o.0 == s).count() as u32;
                        c += (a.commander == Some(s)) as u32;
                    }
                    self.award(s as usize, "failure", -((c / 2) as i32));
                }
            }
            Some("the_british_despots_of_india") => {
                for r in 0..REGIONS as u8 {
                    if let Some(h) = self.holder(Office::Governor(r)) {
                        self.award(h as usize, "failure", -2);
                    }
                }
                if let Some(h) = self.holder(Office::GovernorGeneral) {
                    self.award(h as usize, "failure", -4);
                }
                for k in 0..self.lost_governors.len() {
                    let s = self.lost_governors[k] as usize;
                    self.award(s, "failure", -2);
                }
            }
            _ => {}
        }
    }

    /// Ties go to the most window icons, then Prime Minister order.
    fn pick_winner(&mut self) {
        let order = self.clockwise(self.pm);
        self.winner = order.into_iter().max_by_key(|&s| {
            (
                self.players[s as usize].vp,
                self.windows_of(s),
                std::cmp::Reverse(self.pm_distance(s)),
            )
        });
    }

    fn pm_distance(&self, s: u8) -> u8 {
        self.cw_gap(self.pm, s)
    }
}

/// Firm Value track: 10 spaces numbered 1..=10 (rules p.42). The space number is the expense.
pub(crate) fn firm_expense(value: u8) -> u32 {
    value as u32
}

/// Printed VP per share under each space (-1, 0, 1/2, 1/2, 1, 1, 1, 1 1/2, 1 1/2, 2), in halves.
const VALUE_HALF_VP: [i32; 10] = [-2, 0, 1, 1, 2, 2, 2, 3, 3, 4];

pub(crate) fn firm_vp_halves(value: u8) -> i32 {
    VALUE_HALF_VP[value as usize - 1]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game() -> State {
        let mut s = State::new(Config {
            players: 4,
            scenario: Scenario::S1710,
            seed: 2,
            ..Config::default()
        })
        .unwrap();
        s.turn = 2;
        for p in s.players.iter_mut() {
            p.vp = 0;
        }
        s
    }

    #[test]
    fn power_award_sole_leader_and_tie() {
        let mut s = game();
        s.players[0].trophies = 100;
        s.players[1].trophies = 50;
        s.power_award();
        // turns 1-3: first gets 3; second gets 1
        assert_eq!((s.players[0].vp, s.players[1].vp), (3, 1));
        let mut t = game();
        t.players[0].trophies = 100;
        t.players[1].trophies = 100;
        let diff = t.power_of(0) - t.power_of(1);
        t.players[1].trophies = (100 + diff) as u32;
        t.power_award();
        // a tie for most takes the lower value, each, and nothing else is given
        assert_eq!(
            (t.players[0].vp, t.players[1].vp, t.players[2].vp),
            (1, 1, 0)
        );
    }

    #[test]
    fn upkeep_returns_writers_and_refreshes_army() {
        let mut s = game();
        s.orders[0].writer = Some((1, 2));
        s.orders[0].filled = 1;
        s.armies[0].exhausted_regiments = 2;
        s.armies[0].officers = vec![(0, true)];
        s.ph_upkeep();
        assert!(s.orders[0].writer.is_none() && s.orders[0].filled == 0);
        assert_eq!(s.armies[0].exhausted_regiments, 0);
        assert!(s.armies[0].officers.iter().all(|o| !o.1));
    }

    #[test]
    fn short_of_cash_the_player_picks_which_prize_to_pay() {
        // rulebook Upkeep: each prize is paid individually (2 and 3 here); unpaid ones return, losing their value
        let mut s = game();
        for p in s.prizes.iter_mut() {
            p.clear();
        }
        s.prizes[2] = vec![0];
        s.prizes[3] = vec![0];
        s.players[0].cash = 3;
        let vp = s.players[0].vp;
        s.phase = Phase::Upkeep;
        s.ctx = Ctx::default();
        s.advance();
        assert_eq!(
            s.decision,
            Decision {
                seat: Some(0),
                kind: Kind::UpkeepPay,
                proxy: None,
            }
        );
        assert_eq!(
            s.legal_actions(),
            vec![
                Action::Select(2),
                Action::Return(TaxItem::Prize(2)),
                Action::Select(3),
                Action::Return(TaxItem::Prize(3))
            ]
        );
        s.do_upkeep_pay(Action::Select(3));
        assert_eq!(s.players[0].cash, 0);
        assert_eq!(
            s.legal_upkeep_pay(),
            vec![Action::Return(TaxItem::Prize(2))]
        );
        s.do_upkeep_pay(Action::Return(TaxItem::Prize(2)));
        assert_eq!(s.players[0].vp, vp - 4);
        assert!(s.prizes[2].is_empty() && s.prizes[3] == vec![0]);
    }
}
