//! Turn skeleton, the London Season, Family and Hiring phases, and shared helpers.

use crate::action::*;
use crate::blackmail::BmWindow;
use crate::crown::FavorStep;
use crate::data::*;
use crate::state::*;

#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize, serde::Deserialize)]
pub enum Chk {
    Success,
    Failure,
    Catastrophe,
}

#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize)]
pub struct Roll {
    pub kind: Chk,
    pub successes: u32,
}

impl State {
    // ------------------------------------------------------------ helpers

    pub(crate) fn gain(&mut self, s: u8, n: u32) {
        self.players[s as usize].cash += n;
    }

    /// An officeholder's bonus: cash that a "take my officeholder's bonus" promise can claim.
    pub(crate) fn bonus(&mut self, o: Office, s: u8, n: u32) {
        self.gain(s, n);
        self.bonus_log.push((o.ix() as u8, s, n));
    }

    pub(crate) fn pay(&mut self, s: u8, n: u32) -> bool {
        let p = &mut self.players[s as usize];
        if p.cash < n {
            return false;
        }
        p.cash -= n;
        true
    }

    /// Success check (rulebook "Success Checks"): lowest die decides.
    pub(crate) fn roll_check(&mut self, dice: u32, what: &str) -> Roll {
        self.roll_check_for(dice, what, None)
    }

    /// `by`: whose check it is, an office index (an army for "deploy", a firm's manager for "firmTrade").
    pub(crate) fn roll_check_for(&mut self, dice: u32, what: &str, by: Option<usize>) -> Roll {
        let mut min = 7;
        let mut successes = 0;
        let mut faces = vec![];
        for _ in 0..dice {
            let d = self.die();
            faces.push(d);
            min = min.min(d);
            successes += (d <= 2) as u32;
        }
        let kind = match min {
            1 | 2 => Chk::Success,
            3 | 4 => Chk::Failure,
            _ => Chk::Catastrophe,
        };
        // dice are public: python.rs shows them in views and history
        let mut line = serde_json::json!({"dice": faces, "result": kind, "what": what});
        if let Some(by) = by {
            line["by"] = by.into();
        }
        self.note(line);
        Roll { kind, successes }
    }

    /// A public outcome line (law passed or failed, loot taken...) for views and history.
    pub(crate) fn note(&mut self, line: serde_json::Value) {
        self.log.push(line.to_string());
    }

    /// What each family won or lost since `before`, for the results and history.
    pub(crate) fn note_cash(&mut self, why: &str, before: &[u32]) {
        let cash: Vec<i64> = self.players.iter().zip(before).map(|(p, &b)| i64::from(p.cash) - i64::from(b)).collect();
        if cash.iter().any(|&n| n != 0) {
            self.note(serde_json::json!({"note": "cash", "why": why, "cash": cash}));
        }
    }

    pub(crate) fn cash_now(&self) -> Vec<u32> {
        self.players.iter().map(|p| p.cash).collect()
    }

    /// An officeholder removed by a check, a card, a law or an attack, with a public note.
    pub(crate) fn dismiss(&mut self, o: Office) {
        if let Some(seat) = self.holder(o) {
            self.note(serde_json::json!({"note": "dismissed", "office": o.ix(), "seat": seat}));
        }
        self.vacate(o);
    }

    pub(crate) fn vacate(&mut self, o: Office) {
        let s = &mut self.offices[o.ix()];
        // the Chairman marker stays with the family that lost the office
        if o == Office::Chairman && s.holder.is_some() {
            self.chair_marker_seat = s.holder;
        }
        let s = &mut self.offices[o.ix()];
        s.holder = None;
        s.fatigue = 0;
    }

    /// Retire the officeholder to the Pensioners box.
    pub(crate) fn retire_office(&mut self, o: Office) {
        if let Some(h) = self.holder(o) {
            self.pensioners.push(h);
            self.vacate(o);
        }
    }

    pub(crate) fn set_standing(&mut self, delta: i32) {
        let v = (self.standing as i32 + delta).clamp(0, 7);
        if v != self.standing as i32 {
            self.note(serde_json::json!({"note": "standing", "delta": v - self.standing as i32, "expected": EXPECT[v as usize], "failed": v == 0}));
        }
        self.standing = v as u8;
        if v == 0 {
            self.failed_pending = true;
        }
    }

    /// Take a family piece from the supply, or from the cheapest prize (rulebook "Out of Family Pieces?").
    // The lowest-value prize goes at once; if the player has pieces in other prize boxes they may switch (pending_take).
    pub(crate) fn take_piece(&mut self, s: u8) -> bool {
        if self.supply(s) > 0 {
            return true;
        }
        let Some(slot) = (0..5).find(|&k| self.prizes[k].contains(&s)) else {
            return false;
        };
        let boxes = (0..5).filter(|&k| self.prizes[k].contains(&s)).count();
        let pos = self.prizes[slot].iter().position(|&x| x == s).unwrap();
        self.prizes[slot].remove(pos);
        self.players[s as usize].vp -= PRIZES[slot].3;
        // the cheapest box is taken at once; with a choice the owner may switch before play goes on
        if boxes > 1 {
            self.pending_take.push((s, slot as u8));
        }
        true
    }

    pub(crate) fn legal_take_piece(&self) -> Vec<Action> {
        let (s, low) = self.pending_take[0];
        (0..5u8)
            .filter(|&k| k == low || self.prizes[k as usize].contains(&s))
            .map(Action::FromPrize)
            .collect()
    }

    pub(crate) fn do_take_piece(&mut self, a: Action) {
        let (s, low) = self.pending_take.remove(0);
        let Action::FromPrize(k) = a else { return };
        if k != low {
            self.prizes[low as usize].push(s);
            self.players[s as usize].vp += PRIZES[low as usize].3;
            let pos = self.prizes[k as usize]
                .iter()
                .position(|&x| x == s)
                .unwrap();
            self.prizes[k as usize].remove(pos);
            self.players[s as usize].vp -= PRIZES[k as usize].3;
        }
    }

    pub(crate) fn can_take_piece(&self, s: u8) -> bool {
        self.supply(s) > 0 || self.prizes.iter().any(|p| p.contains(&s))
    }

    pub(crate) fn trophies_lose_half(&mut self, s: u8) {
        let t = self.players[s as usize].trophies;
        self.players[s as usize].trophies = t - t.div_ceil(2);
    }

    // ------------------------------------------------------------ dispatch

    /// Run automatic steps until a player's decision is needed or the game is over.
    pub(crate) fn advance(&mut self) {
        for _ in 0..100_000 {
            self.run_to_decision();
            if self.answer_from_firm_plan() {
                continue;
            }
            let crown_to_answer = self.crown.is_some() && self.decision.seat == self.crown;
            if !crown_to_answer || !self.crown_decides() {
                return;
            }
        }
        panic!("the Crown kept answering at {:?} {:?}", self.phase, self.decision);
    }

    /// Run automatic steps until a decision is needed or the game is over.
    fn run_to_decision(&mut self) {
        let mut guard = 0;
        loop {
            guard += 1;
            assert!(guard < 100_000, "engine loop at {:?}", self.phase);
            // before the phase goes on: its next step may ask something else and be lost
            if self.rules_v21() && self.take_piece_pending() {
                return;
            }
            if self.rules_v16() && self.pending_take.is_empty() {
                if let Some(w) = self.v16_phase_window() {
                    if self.bm_gate(w) {
                        return;
                    }
                }
            }
            let waiting = match self.phase {
                Phase::Setup => self.ph_setup(),
                Phase::TurnStart => self.ph_turn_start(),
                Phase::Vote => self.ph_vote(),
                Phase::LondonAttrition => self.ph_attrition(),
                Phase::Retire => self.ph_retire(),
                Phase::Prestige => self.ph_prestige(),
                Phase::Family => self.ph_family(),
                Phase::NewShares => self.ph_new_shares(),
                Phase::Firms => self.ph_firms(),
                Phase::FirmStrategy => self.ph_firm_strategy(),
                Phase::Hiring => self.ph_hiring(),
                Phase::Operation => self.ph_operation(),
                Phase::Bonuses => self.ph_bonuses(),
                Phase::Revenue => self.ph_revenue(),
                Phase::Events => self.ph_events(),
                Phase::Parliament => self.ph_parliament(),
                Phase::Upkeep => self.ph_upkeep(),
                Phase::FinalScoring => self.ph_final(),
                Phase::Over => true,
            };
            if self.take_piece_pending() {
                return;
            }
            // Standing on the leftmost space ends the game at once, even with a decision
            // pending (Events and, from v14, the whole vote finish first)
            let vote_finishing = self.rules_v14() && self.phase == Phase::Vote;
            if self.failed_pending
                && self.ending.is_none()
                && !vote_finishing
                && !matches!(
                    self.phase,
                    Phase::Events | Phase::FinalScoring | Phase::Over
                )
            {
                self.stack.clear();
                self.end_game(true);
                continue;
            }
            if waiting {
                return;
            }
        }
    }

    /// True while a player must choose the prize box a piece comes from (the decision is set).
    fn take_piece_pending(&mut self) -> bool {
        let Some(&(seat, _)) = self.pending_take.first() else {
            return false;
        };
        if self.ending.is_some() {
            return false;
        }
        self.decide(seat, Kind::TakePiece);
        true
    }

    pub(crate) fn go(&mut self, p: Phase) -> bool {
        // the London Season is one phase of the rulebook, in three steps here
        if !matches!(p, Phase::Retire | Phase::Prestige) {
            self.favors_skipped.clear();
        }
        self.phase = p;
        self.ctx = Ctx::default();
        self.note(serde_json::json!({"note": "phase", "phase": p}));
        false
    }

    /// Start a sub-phase and come back to the current one when it pops.
    pub(crate) fn push(&mut self, p: Phase) {
        let saved = (self.phase, std::mem::take(&mut self.ctx));
        self.stack.push(saved);
        self.phase = p;
    }

    pub(crate) fn pop(&mut self) -> bool {
        let (p, c) = self.stack.pop().expect("phase stack");
        self.phase = p;
        self.ctx = c;
        false
    }

    pub(crate) fn begin_turn(&mut self) {
        self.traded = [false; 3];
        self.governed = false;
        self.regions_lost = 0;
        self.loans_this_turn = 0;
        self.boc_used = false;
        self.vote_locked.clear();
        self.lost_governors.clear();
        self.bm_family_done = false;
        self.bm_seen.clear();
        self.dividend = None;
        self.stock_broker = None;
        self.stock_broker_denied.clear();
        self.bonus_log.clear();
        self.firm_failed.clear();
        for s in self.immature.iter_mut() {
            *s = 0;
        }
        self.phase = Phase::TurnStart;
        self.ctx = Ctx::default();
        self.advance();
    }

    /// Game end: record the outcome and score. `failed` means the Company failed.
    pub(crate) fn end_game(&mut self, failed: bool) {
        self.ending = Some(if failed {
            Ending::Failed
        } else {
            Ending::Survived
        });
        self.go(Phase::FinalScoring);
    }

    // ------------------------------------------------------------ turn start

    fn ph_turn_start(&mut self) -> bool {
        if self.bm_gate(BmWindow::BeforeFamily) {
            return true;
        }
        let sc = self.config.scenario;
        let can = matches!(sc, Scenario::S1758 | Scenario::Long1710)
            && !self.deregulated
            && self.weak_company();
        if can && self.ctx.i == 0 {
            let forced = STANDING_STAR[self.standing as usize] || DEBT_STAR[self.debt as usize];
            if forced {
                self.ctx.i = 1;
                self.start_dereg_vote();
                return false;
            }
            self.decide(self.pm, Kind::DeregCall);
            return true;
        }
        self.go(Phase::LondonAttrition)
    }

    // ------------------------------------------------------------ London: attrition

    fn ph_attrition(&mut self) -> bool {
        if self.turns_played == 0 {
            // Turn start already offered the before-Family blackmail window this turn.
            if self.rules_v14() {
                self.bm_family_done = true;
            }
            return self.go(Phase::Family);
        }
        // handbook p.2: "At the start of this phase (before retirements) you may" take £1 from
        // the Crown
        if self.offer_favors(FavorStep::LondonSeason) {
            return true;
        }
        self.roll_attrition();
        self.go(Phase::Retire);
        self.ctx.flag2 = false;
        self.prepare_retirements();
        false
    }

    /// Every officeholder rolls for attrition (rulebook "Attrition").
    pub(crate) fn roll_attrition(&mut self) {
        let tenure = self.law_on("tenure_limits");
        let mut rolled = vec![];
        for o in Office::all() {
            let Some(h) = self.holder(o) else { continue };
            if o == Office::Chairman && tenure {
                rolled.push(serde_json::json!({"office": o.ix(), "seat": h, "result": "retired"}));
                self.retire_office(o);
                continue;
            }
            let die = self.die();
            let plus = self.offices[o.ix()].fatigue as u32 + (o == Office::Chairman) as u32;
            let result = match die + plus {
                0..=2 => "stays",
                3 | 4 => {
                    self.offices[o.ix()].fatigue += 1;
                    "tired"
                }
                _ => {
                    self.retire_office(o);
                    "retired"
                }
            };
            rolled.push(serde_json::json!({"office": o.ix(), "seat": h, "die": die, "plus": plus, "result": result}));
        }
        self.note(serde_json::json!({"note": "attrition", "offices": rolled}));
    }

    pub(crate) fn prepare_retirements(&mut self) {
        for s in 0..self.players.len() {
            self.discount_left[s] = self.spouse_discount(s as u8);
            self.special_used[s] = false;
            self.retired_cost[s] = 0;
            self.retired_count[s] = 0;
            self.letters_active[s] = false;
        }
    }

    // ------------------------------------------------------------ London: retirements

    pub(crate) fn dividend_cap(&self, s: u8) -> Option<u32> {
        self.firms
            .iter()
            .flatten()
            .filter(|f| f.shares.contains(&s))
            .filter_map(|f| f.dividend)
            .filter(|&d| d > 0)
            .max()
    }

    pub(crate) fn legal_retire(&self) -> Vec<Action> {
        let seat = self.actor();
        let mut v = vec![Action::Done];
        let d = &self.discount_left[seat as usize];
        let letters_possible = !self.letters_active[seat as usize]
            && self.card_in_hand(seat, "letters_of_introduction");
        let others: u32 = (0..self.n())
            .filter(|&o| o != seat)
            .map(|o| self.spouse_discount(o))
            .sum();
        let highgate = self.has_spouse(seat, "lord_highgate");
        let cap = self.dividend_cap(seat);
        let mut sources = vec![];
        if self.pensioners.contains(&seat) && !self.final_special_only {
            sources.push(RetireFrom::Pensioner);
        }
        // A firm special retirement is allowed in London Season and in Final Scoring's
        // special-retirement step, not in the later regular Final Retirement.
        let special_step =
            !self.rules_v13() || self.ending.is_none() || self.final_special_only;
        if special_step
            && !self.special_used[seat as usize]
            && cap.is_some()
            && self.can_take_piece(seat)
        {
            sources.push(RetireFrom::Firm);
        }
        for from in sources {
            for (slot, &(cost, _, _, vp)) in PRIZES.iter().enumerate() {
                if highgate && vp < 8 {
                    continue;
                }
                for letters in [false, true] {
                    if letters && !letters_possible {
                        continue;
                    }
                    let pool = *d + if letters { others } else { 0 };
                    let eff = cost.saturating_sub(pool);
                    if eff > self.players[seat as usize].cash {
                        continue;
                    }
                    if from == RetireFrom::Firm && eff > cap.unwrap_or(0) {
                        continue;
                    }
                    // Playing Letters of Introduction only matters if it lowers the cost.
                    if letters && cost.saturating_sub(*d) == eff {
                        continue;
                    }
                    v.push(Action::Retire {
                        prize: slot as u8,
                        from,
                        letters,
                    });
                }
            }
        }
        v
    }

    pub(crate) fn do_retire(&mut self, a: Action) {
        let seat = self.actor();
        match a {
            Action::Done => self.ctx.i += 1,
            Action::Retire {
                prize,
                from,
                letters,
            } => {
                // Man on the Inside may cancel Letters of Introduction in London Season.
                // (The card may not be cancelled during Final Scoring.)
                if letters && self.ending.is_none() && self.rules_v13() {
                    let lc = data().card_ix("letters_of_introduction") as u8;
                    let man = data().card_ix("man_on_the_inside") as usize;
                    let has_man = (0..self.n())
                        .any(|o| o != seat && self.card_loc[man] == CardLoc::Hand(o));
                    if has_man {
                        self.ctx.a = Some(Action::Retire {
                            prize,
                            from,
                            letters,
                        });
                        self.bm_attempt = Some((lc, seat, 0));
                        self.bm_cancel = 0;
                        return;
                    }
                }
                self.apply_retire_effects(seat, prize, from, letters);
            }
            _ => {}
        }
    }

    fn retire_cost_with_letters(&self, seat: u8, prize: u8) -> u32 {
        let others: u32 =
            (0..self.n()).filter(|&o| o != seat).map(|o| self.spouse_discount(o)).sum();
        PRIZES[prize as usize].0.saturating_sub(self.discount_left[seat as usize] + others)
    }

    fn apply_retire_effects(&mut self, seat: u8, prize: u8, from: RetireFrom, letters: bool) {
        let s = seat as usize;
        if letters {
            let others: u32 = (0..self.n())
                .filter(|&o| o != seat)
                .map(|o| self.spouse_discount(o))
                .sum();
            self.discount_left[s] += others;
            self.letters_active[s] = true;
            let c = data().card_ix("letters_of_introduction");
            self.card_loc[c] = CardLoc::Played(seat);
        }
        let (cost, _, _, vp) = PRIZES[prize as usize];
        let used = self.discount_left[s].min(cost);
        self.discount_left[s] -= used;
        let eff = cost - used;
        self.players[s].cash -= eff;
        self.retired_cost[s] += eff;
        self.retired_count[s] += 1;
        match from {
            RetireFrom::Pensioner => {
                let pos = self.pensioners.iter().position(|&x| x == seat).unwrap();
                self.pensioners.remove(pos);
            }
            RetireFrom::Firm => {
                self.special_used[s] = true;
                self.take_piece(seat);
            }
        }
        self.prizes[prize as usize].push(seat);
        self.players[s].vp += vp;
    }

    fn ph_retire(&mut self) -> bool {
        // Resume a retirement whose Letters of Introduction is being cancelled (or not).
        if self.ending.is_none() && self.rules_v13() {
            if let Some(Action::Retire {
                prize,
                from,
                letters: true,
            }) = self.ctx.a.clone()
            {
                if self.bm_attempt.is_some() && self.bm_window(BmWindow::Attempt) {
                    return true;
                }
                let seat = self.clockwise(self.chair_seat())[self.ctx.i];
                let lc = data().card_ix("letters_of_introduction");
                let canceled = !matches!(self.card_loc[lc], CardLoc::Played(p) if p == seat);
                self.ctx.a = None;
                if !canceled {
                    // transfers made while the cancel was asked may have spent the cash
                    if self.retire_cost_with_letters(seat, prize) <= self.players[seat as usize].cash {
                        self.apply_retire_effects(seat, prize, from, true);
                    } else {
                        self.card_loc[lc] = CardLoc::Hand(seat);
                    }
                }
            }
        }
        if self.bm_gate(BmWindow::BeforeFamily) {
            return true;
        }
        let order = self.clockwise(self.chair_seat());
        loop {
            // handbook p.2: "Once the Crown has completed their retirements, you may" take £1
            let crown_done = self.crown.is_some_and(|c| order[..self.ctx.i].contains(&c));
            let london = !self.ctx.flag2;
            if crown_done && london && self.offer_favors(FavorStep::CrownRetired) {
                return true;
            }
            let Some(&seat) = order.get(self.ctx.i) else {
                break;
            };
            self.decide(seat, Kind::Retire);
            if self.legal_retire().len() > 1 {
                return true;
            }
            self.ctx.i += 1;
        }
        if self.ctx.flag2 {
            return self.final_retire_done();
        }
        // Prestige order: most cash spent, then most windows, then Prime Minister order.
        let pm_order = self.clockwise(self.pm);
        let mut who: Vec<u8> = pm_order
            .iter()
            .copied()
            .filter(|&s| self.retired_count[s as usize] > 0)
            .collect();
        who.sort_by_key(|&s| {
            (
                std::cmp::Reverse(self.retired_cost[s as usize]),
                std::cmp::Reverse(self.windows_of(s)),
            )
        });
        let who: Vec<u32> = who.into_iter().map(|s| s as u32).collect();
        self.go(Phase::Prestige);
        self.ctx.list = who;
        false
    }

    // ------------------------------------------------------------ London: prestige

    fn ph_prestige(&mut self) -> bool {
        if self.ctx.k > 0 {
            if self.bm_window(BmWindow::Display) {
                return true;
            }
            self.ctx.k = 0;
        }
        if self.ctx.flag {
            let seat = self.ctx.seat;
            self.decide(seat, Kind::Compliance);
            return true;
        }
        if self.ctx.i < self.ctx.list.len() && self.display_cards() > 0 {
            let guarantor = self.ctx.list[self.ctx.i] as u8;
            let holder = self.promises[guarantor as usize][1];
            if holder != guarantor && !self.ctx.flag2 && self.ctx.n == 0 {
                self.ctx.flag2 = true;
                self.decide(holder, Kind::LondonPromise);
                return true;
            }
            let seat = if self.ctx.n > 0 {
                self.ctx.n as u8 - 1
            } else {
                guarantor
            };
            self.decide(seat, Kind::Prestige);
            return true;
        }
        // handbook p.2, Prestige Cards: take an enterprise prestige card or a blackmail card
        if self.offer_favors(FavorStep::Prestige) {
            return true;
        }
        // From v14, "anytime before the Family phase" windows are also offered here.
        if self.rules_v16() {
            // v16 offered the phase's window through the shared phase gate.
            self.bm_family_done = true;
        } else if self.rules_v14() && !self.bm_family_done {
            if self.bm_window(BmWindow::BeforeFamily) {
                return true;
            }
            self.bm_family_done = true;
        }
        for c in std::mem::take(&mut self.display) {
            if c != DISPLAY_EMPTY {
                self.card_loc[c as usize] = CardLoc::Discard;
            }
        }
        self.refill_display();
        let unplaced = std::mem::take(&mut self.pensioners);
        if !unplaced.is_empty() {
            self.note(serde_json::json!({"note": "unretired", "seats": unplaced}));
        }
        self.go(Phase::Family)
    }

    pub(crate) fn can_hold_card(&self, seat: u8, c: u8) -> bool {
        // blackmail (or an opaque facedown card in a view) needs a spouse that allows it
        (10..OPAQUE).contains(&c) || !self.has_spouse(seat, "esther_summerson")
    }

    pub(crate) fn legal_prestige(&self) -> Vec<Action> {
        let seat = self.actor();
        let mut v = vec![];
        for &c in &self.display {
            if c == DISPLAY_EMPTY {
                continue;
            }
            if self.can_hold_card(seat, c) {
                v.push(Action::TakeCard(c));
            }
            v.push(Action::DiscardCard(c));
        }
        if self.has_spouse(seat, "becky_sharp") && !self.london_deck.is_empty() {
            v.push(Action::TakeDeckTop);
        }
        v
    }

    pub(crate) fn give_london_card(&mut self, seat: u8, c: u8) {
        self.card_loc[c as usize] = CardLoc::Hand(seat);
        let card = &data().london[c as usize];
        if card.kind == "spouse" {
            self.players[seat as usize].vp += card.vp.unwrap_or(0);
            if self.has_spouse(seat, "lady_glencora") {
                self.players[seat as usize].no_marker = true;
                self.players[seat as usize].marker = None;
            }
            if self.has_spouse(seat, "lady_newcome") && self.rules_v13() {
                self.promises[seat as usize][4] = seat;
                if !self.removed_promises.contains(&(seat, 4)) {
                    self.removed_promises.push((seat, 4));
                }
            }
            if self.rules_v14()
                && self.has_spouse(seat, "joseph_sedley")
                && self.chairman() == Some(seat)
            {
                self.vacate(Office::Chairman);
                self.court.push(seat);
            }
        }
        if self.violates(seat) {
            self.ctx.flag = true;
            self.ctx.seat = seat;
        }
    }

    /// Does the player hold anything a spouse forbids?
    pub(crate) fn violates(&self, s: u8) -> bool {
        (self.has_spouse(s, "esther_summerson")
            && (0..10).any(
                |c| matches!(self.card_loc[c], CardLoc::Hand(x) | CardLoc::Played(x) if x == s),
            ))
            || (self.has_spouse(s, "john_thorpe") && self.ws_owner.contains(&Some(s)))
            || (self.has_spouse(s, "violet_effingham") && self.sy_owner.contains(&Some(s)))
            || (self.has_spouse(s, "joseph_sedley") && self.shares_of(s) > 0)
    }

    /// Enforce spouse restrictions after the owner has had the chance to trade.
    pub(crate) fn comply(&mut self, s: u8) {
        if self.has_spouse(s, "esther_summerson") {
            for c in 0..10 {
                if matches!(self.card_loc[c], CardLoc::Hand(x) | CardLoc::Played(x) if x == s) {
                    self.card_loc[c] = CardLoc::Discard;
                }
            }
        }
        if self.has_spouse(s, "john_thorpe") {
            for i in 0..WORKSHOPS {
                if self.ws_owner[i] == Some(s) {
                    // invested workshops stay on their invested side for the rest of the game.
                    self.ws_owner[i] = None;
                    if !self.rules_v13() {
                        self.ws_invested[i] = false;
                    }
                }
            }
        }
        if self.has_spouse(s, "violet_effingham") {
            for i in 0..SHIPYARDS {
                if self.sy_owner[i] == Some(s) {
                    // a ship fitted on a firm stays in play
                    self.sy_owner[i] = None;
                }
            }
        }
        if self.has_spouse(s, "joseph_sedley") {
            if self.chairman() == Some(s) {
                self.vacate(Office::Chairman);
            }
            self.court.retain(|&x| x != s);
        }
    }

    /// "Take my card from the London Season Display": the holder picks in the guarantor's slot.
    pub(crate) fn do_london_promise(&mut self, a: Action) {
        if a == Action::Yes {
            let guarantor = self.ctx.list[self.ctx.i] as usize;
            self.ctx.n = self.promises[guarantor][1] as u32 + 1;
            self.promises[guarantor][1] = guarantor as u8;
        }
    }

    pub(crate) fn do_prestige(&mut self, a: Action) {
        let seat = self.actor();
        match a {
            Action::TakeCard(c) | Action::DiscardCard(c) => {
                let discard = matches!(a, Action::DiscardCard(_));
                if self.rules_v15() {
                    if let Some(slot) = self.display.iter().position(|&x| x == c) {
                        self.display[slot] = DISPLAY_EMPTY;
                    }
                } else {
                    self.display.retain(|&x| x != c);
                }
                if discard {
                    self.card_loc[c as usize] = CardLoc::Discard;
                } else {
                    self.give_london_card(seat, c);
                    if data().london[c as usize].id.starts_with("scandal_") {
                        self.ctx.k = c as u32 + 1;
                    }
                }
            }
            Action::TakeDeckTop => {
                if let Some(c) = self.london_deck.pop() {
                    self.give_london_card(seat, c);
                }
            }
            _ => {}
        }
        self.ctx.i += 1;
        self.ctx.n = 0;
        self.ctx.flag2 = false;
    }

    // ------------------------------------------------------------ Family

    pub(crate) fn family_order(&self) -> Vec<u8> {
        self.clockwise(self.chair_seat())
    }

    pub(crate) fn fam_act_ok(&self, seat: u8, act: FamAct, extra: bool) -> bool {
        let cash = self.players[seat as usize].cash;
        match act {
            FamAct::Writer => {
                (extra || !self.has_spouse(seat, "mr_rochester")) && self.can_take_piece(seat)
            }
            FamAct::Officer => {
                (extra || !self.has_spouse(seat, "william_collins")) && self.can_take_piece(seat)
            }
            FamAct::Luxury => cash >= 4 && self.lux_owner.contains(&None),
            FamAct::Shipyard => {
                cash >= 2
                    && !self.has_spouse(seat, "violet_effingham")
                    && (0..SHIPYARDS)
                        .any(|i| self.sy_owner[i].is_none() && self.ships[i].loc == ShipLoc::Yard)
            }
            FamAct::Workshop => {
                cash >= self.workshop_cost(
                    extra,
                    self.players[seat as usize].marker == Some(FamAct::Workshop),
                ) && !self.has_spouse(seat, "john_thorpe")
                    && if self.rules_v13() {
                        (0..WORKSHOPS)
                            .any(|i| self.ws_owner[i].is_none() && !self.ws_invested[i])
                    } else {
                        self.ws_owner.contains(&None)
                    }
            }
            FamAct::Share => {
                let normal = (0..5)
                    .any(|i| self.exchange[i].is_none() && self.share_price(seat, i) <= cash);
                let permission = self.rules_v16()
                    && Some(seat) != self.crown
                    && !self.card_in_hand(seat, "stock_broker")
                    && !self.stock_broker_denied.contains(&seat)
                    && cash >= 1
                    && (0..5).any(|i| self.exchange[i].is_none())
                    && self.permission_capable_holder(seat).is_some();
                !self.has_spouse(seat, "joseph_sedley")
                    && self.can_take_piece(seat)
                    && (normal || permission)
            }
        }
    }

    pub(crate) fn share_price(&self, seat: u8, slot: usize) -> u32 {
        if self.card_in_hand(seat, "stock_broker")
            || (self.rules_v16()
                && self.stock_broker.is_some_and(|sb| {
                    sb.requester == seat && sb.granted == Some(true)
                }))
        {
            1
        } else {
            EXCHANGE[slot]
        }
    }

    /// Another seat holding Stock Broker, if any.
    fn stock_broker_holder(&self, seat: u8) -> Option<u8> {
        (0..self.n()).find(|&s| s != seat && self.card_in_hand(s, "stock_broker"))
    }

    /// Another seat that could grant Stock Broker permission (the Crown never does).
    fn permission_capable_holder(&self, seat: u8) -> Option<u8> {
        self.stock_broker_holder(seat)
            .filter(|&h| Some(h) != self.crown)
    }

    /// Industry Subsidy: £3 unless the opportunity marker was already on the workshop
    /// space before this action (a player without a marker always benefits). Not for the
    /// Calico Acts extra action.
    pub(crate) fn workshop_cost(&self, extra: bool, marker_on_space: bool) -> u32 {
        if self.law_on("industry_subsidy") && !extra && !marker_on_space {
            3
        } else {
            5
        }
    }

    pub(crate) fn legal_family_pick(&self) -> Vec<Action> {
        let seat = self.actor();
        let acts = [
            FamAct::Writer,
            FamAct::Officer,
            FamAct::Luxury,
            FamAct::Shipyard,
            FamAct::Workshop,
            FamAct::Share,
        ];
        let mut v: Vec<Action> = acts
            .iter()
            .filter(|&&a| self.fam_act_ok(seat, a, false))
            .map(|&a| Action::Family(a))
            .collect();
        if v.is_empty() {
            v.push(Action::Done);
        }
        v
    }

    /// Writer box choices.
    pub(crate) fn legal_family_buy(&self) -> Vec<Action> {
        self.legal_family_buy_for(self.actor())
    }

    pub(crate) fn legal_family_buy_for(&self, seat: u8) -> Vec<Action> {
        if !self.can_take_piece(seat) {
            return vec![];
        }
        match self.ctx.a {
            Some(Action::Family(FamAct::Share)) => (0..5)
                .filter(|&i| {
                    self.exchange[i].is_none()
                        && self.share_price(seat, i) <= self.players[seat as usize].cash
                })
                .map(|i| Action::ShareSlot(i as u8))
                .collect(),
            _ => (0..3).map(|p| Action::Writer { presidency: p }).collect(),
        }
    }

    pub(crate) fn vacant_offices(&self) -> usize {
        Office::all()
            .filter(|&o| self.in_play(o) && self.holder(o).is_none())
            .count()
    }

    /// Perform one use of a family action. Returns true if it needs a sub-decision.
    pub(crate) fn fam_use(&mut self, seat: u8, act: FamAct, extra: bool) -> bool {
        match act {
            FamAct::Writer => {
                self.ctx.a = Some(Action::Family(act));
                self.ctx.seat = seat;
                self.decide(seat, Kind::FamilyBuy);
                // a repeat use may have nothing left to buy
                !self.legal_family_buy().is_empty()
            }
            FamAct::Share => {
                self.ctx.a = Some(Action::Family(act));
                self.ctx.seat = seat;
                if self.rules_v16()
                    && Some(seat) != self.crown
                    && !self.card_in_hand(seat, "stock_broker")
                    && !self.stock_broker_denied.contains(&seat)
                    && self.fam_act_ok(seat, FamAct::Share, false)
                {
                    if let Some(holder) = self.stock_broker_holder(seat) {
                        self.stock_broker = Some(StockBrokerS {
                            requester: seat,
                            holder,
                            granted: None,
                        });
                        self.decide(holder, Kind::StockBrokerConsent);
                        return true;
                    }
                }
                self.decide(seat, Kind::FamilyBuy);
                // a repeat use may have nothing left to buy
                !self.legal_family_buy().is_empty()
            }
            FamAct::Officer => {
                if self.take_piece(seat) {
                    self.training.push(seat);
                }
                false
            }
            FamAct::Luxury => {
                // a repeat use may find the supply empty: check before paying
                if let Some(i) = self.lux_owner.iter().position(|o| o.is_none()) {
                    if self.pay(seat, 4) {
                        self.lux_owner[i] = Some(seat);
                        self.players[seat as usize].vp += 2;
                    }
                }
                false
            }
            FamAct::Shipyard => {
                if let Some(i) = (0..SHIPYARDS)
                    .find(|&i| self.sy_owner[i].is_none() && self.ships[i].loc == ShipLoc::Yard)
                {
                    if self.pay(seat, 2) {
                        self.sy_owner[i] = Some(seat);
                    }
                }
                false
            }
            FamAct::Workshop => {
                // the marker already moved: a second use (n == 2) means it was on the space
                let cost = self.workshop_cost(extra, self.ctx.n == 2);
                let spot = if self.rules_v13() {
                    (0..WORKSHOPS).find(|&i| self.ws_owner[i].is_none() && !self.ws_invested[i])
                } else {
                    self.ws_owner.iter().position(|o| o.is_none())
                };
                if let Some(i) = spot {
                    if self.pay(seat, cost) {
                        self.ws_owner[i] = Some(seat);
                        self.foundry_bonus();
                    }
                }
                false
            }
        }
    }

    /// Foundry: £1 each time any player purchases a workshop or a regiment is added to an Army.
    pub(crate) fn foundry_bonus(&mut self) {
        let c = data().card_ix("foundry");
        if let CardLoc::Hand(o) = self.card_loc[c] {
            self.gain(o, 1);
        }
    }

    pub(crate) fn do_family_pick(&mut self, a: Action) {
        let seat = self.actor();
        match a {
            Action::Family(act) => {
                // the Crown has no opportunity marker: one family action a turn (handbook, 2P)
                // and two chart actions in a solo game
                let has_marker = self.crown != Some(seat) && !self.players[seat as usize].no_marker;
                let p = &mut self.players[seat as usize];
                let prev_marker = p.marker;
                let twice = has_marker && p.marker == Some(act);
                if has_marker {
                    p.marker = Some(act);
                }
                self.ctx.marker_prev = prev_marker;
                self.ctx.marker_saved = true;
                self.ctx.n = if twice { 2 } else { 1 };
                self.ctx.k = 0;
                let extra_writer_allowed = !(self.is_solo()
                    && Some(seat) == self.crown
                    && self.ctx.fam_writer_extra);
                self.ctx.flag2 =
                    act == FamAct::Writer && self.vacant_offices() >= 4 && extra_writer_allowed;
                self.ctx.office = None;
                self.ctx.cards = vec![match act {
                    FamAct::Writer => 0,
                    FamAct::Officer => 1,
                    FamAct::Luxury => 2,
                    FamAct::Shipyard => 3,
                    FamAct::Workshop => 4,
                    FamAct::Share => 5,
                }];
                // stage: 1 main uses, 2 optional repeat, 3 extra-action law,
                // 4 running extra-action law, 6 optional extra writer
                self.ctx.j = if twice && self.rules_v13() { 2 } else { 1 };
                if Some(seat) == self.crown {
                    if self.rules_v18() {
                        self.crown_chart_taken(act);
                    } else if self.is_solo() {
                        self.ctx.fam_chart_actions += 1;
                    }
                }
            }
            _ => {
                self.ctx.i += 1;
                self.ctx.j = 0;
            }
        }
    }

    fn cur_fam_act(&self) -> FamAct {
        [
            FamAct::Writer,
            FamAct::Officer,
            FamAct::Luxury,
            FamAct::Shipyard,
            FamAct::Workshop,
            FamAct::Share,
        ][self.ctx.cards[0] as usize]
    }

    pub(crate) fn do_family_buy(&mut self, a: Action) {
        let seat = self.actor();
        match a {
            Action::Writer { presidency } => {
                if self.take_piece(seat) {
                    self.writers[presidency as usize].push(seat);
                }
            }
            Action::ShareSlot(i) => {
                let price = self.share_price(seat, i as usize);
                self.stock_broker = None;
                if self.pay(seat, price) && self.take_piece(seat) {
                    self.exchange[i as usize] = Some(seat);
                }
            }
            _ => {
                self.stock_broker = None;
            }
        }
        // The use is done; the family stage machine decides what comes next.
        self.ctx.a = None;
    }

    pub(crate) fn legal_family_extra(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_family_extra(&mut self, a: Action) {
        let seat = self.actor();
        // Optional repeat of the action the opportunity marker was already on.
        if self.ctx.j == 2 && self.rules_v13() {
            if a != Action::Yes {
                self.ctx.n = 1;
            }
            self.ctx.k = 0;
            self.ctx.j = 1;
            return;
        }
        // Optional extra writer with four or more vacant offices.
        if self.ctx.j == 1 && self.rules_v13() {
            if a == Action::Yes {
                if self.is_solo() && Some(seat) == self.crown {
                    self.ctx.fam_writer_extra = true;
                }
                self.ctx.a = Some(Action::Family(FamAct::Writer));
                self.ctx.cards = vec![0];
                self.ctx.j = 6;
            } else {
                self.ctx.j = 3;
            }
            return;
        }
        if a == Action::Yes {
            let act = self.can_act_extra().unwrap();
            self.ctx.cards = vec![match act {
                FamAct::Writer => 0,
                FamAct::Officer => 1,
                FamAct::Luxury => 2,
                FamAct::Shipyard => 3,
                FamAct::Workshop => 4,
                FamAct::Share => 5,
            }];
            self.ctx.flag = true; // running the extra action
            self.ctx.n = 1;
            self.ctx.k = 0;
            self.ctx.j = 4;
            let _ = seat;
        } else {
            self.ctx.i += 1;
            self.ctx.j = 0;
            self.ctx.flag = false;
        }
    }

    pub(crate) fn do_stock_broker_consent(&mut self, a: Action) {
        let yes = a == Action::Yes;
        let requester = self.stock_broker.as_ref().map(|sb| sb.requester);
        if let Some(sb) = self.stock_broker.as_mut() {
            sb.granted = Some(yes);
        }
        if !yes {
            if let Some(seat) = requester {
                if !self.stock_broker_denied.contains(&seat) {
                    self.stock_broker_denied.push(seat);
                }
            }
        }
    }

    fn ph_family(&mut self) -> bool {
        if let Some(sb) = self.stock_broker {
            if sb.granted.is_some() {
                let seat = sb.requester;
                if self.legal_family_buy_for(seat).is_empty() {
                    // Refused and no slot is affordable at the normal Exchange prices: undo the
                    // main family action and return to FamilyPick (or skip the extra action).
                    self.stock_broker = None;
                    self.ctx.a = None;
                    if self.ctx.j == 4 || self.ctx.k > 1 {
                        // extra action or repeat use: ctx.k was already consumed, so the stage moves on
                    } else {
                        self.ctx.k = self.ctx.k.saturating_sub(1);
                        self.ctx.j = 0;
                        if self.ctx.marker_saved {
                            self.players[seat as usize].marker = self.ctx.marker_prev;
                            self.ctx.marker_saved = false;
                        }
                    }
                    return false;
                }
                self.decide(seat, Kind::FamilyBuy);
                return true;
            }
        }
        if !self.bm_family_done {
            if self.rules_v16() {
                // v16: the phase gate offered only Envoy to the Mughals here.
                self.bm_family_done = true;
            } else {
                if self.bm_window(BmWindow::BeforeFamily) {
                    return true;
                }
                self.bm_family_done = true;
            }
        }
        let order = self.family_order();
        loop {
            if self.ctx.i >= order.len() {
                return self.go(Phase::NewShares);
            }
            let seat = order[self.ctx.i];
            match self.ctx.j {
                0 => {
                    if self.crown == Some(seat) {
                        self.crown_free_writers(seat);
                    }
                    if self.can_take_none(seat) {
                        self.players[seat as usize].marker = None;
                        self.ctx.i += 1;
                        continue;
                    }
                    self.ctx.flag = false;
                    self.ctx.fam_chart_actions = 0;
                    self.ctx.fam_chart_pos = 0;
                    self.ctx.fam_extra_taken = false;
                    self.ctx.fam_writer_extra = false;
                    self.decide(seat, Kind::FamilyPick);
                    return true;
                }
                // optional second use when the marker was already on the action
                2 => {
                    self.decide(seat, Kind::FamilyExtra);
                    return true;
                }
                // main action uses, then the optional extra writer
                1 => {
                    if self.ctx.k < self.ctx.n {
                        self.ctx.k += 1;
                        let act = self.cur_fam_act();
                        if self.fam_use(seat, act, false) {
                            return true;
                        }
                        continue;
                    }
                    if self.ctx.flag2 && self.can_take_piece(seat) {
                        self.ctx.flag2 = false;
                        if self.rules_v13() {
                            self.decide(seat, Kind::FamilyExtra);
                        } else {
                            self.ctx.a = Some(Action::Family(FamAct::Writer));
                            self.decide(seat, Kind::FamilyBuy);
                        }
                        return true;
                    }
                    self.ctx.j = 3;
                    continue;
                }
                // optional extra action from the latest extra-action law
                3 => {
                    let is_crown = Some(seat) == self.crown;
                    // v17 solo (legacy): the Crown takes two chart actions each turn
                    if self.is_solo()
                        && is_crown
                        && !self.rules_v18()
                        && self.ctx.fam_chart_actions < 2
                    {
                        let legal = self.legal_family_pick_for(seat);
                        let pick = self.crown_family_pick(&legal);
                        if pick.first().is_some_and(|a| *a != Action::Done) {
                            self.ctx.flag = false;
                            self.decide(seat, Kind::FamilyPick);
                            return true;
                        }
                    }
                    // v18: the latest extra action, when the Crown takes it from its chart, comes on
                    // top of the chart actions (2P 1->2, solo 2->3) and the law is not used twice.
                    if self.rules_v18() && is_crown {
                        let base = if self.is_solo() { 2 } else { 1 };
                        if self.ctx.fam_chart_actions < base {
                            let legal = self.legal_family_pick_for(seat);
                            let pick = self.crown_family_pick(&legal);
                            if pick.first().is_some_and(|a| *a != Action::Done) {
                                self.ctx.flag = false;
                                self.decide(seat, Kind::FamilyPick);
                                return true;
                            }
                        }
                        if self.ctx.fam_extra_taken {
                            self.ctx.i += 1;
                            self.ctx.j = 0;
                            self.ctx.flag = false;
                            continue;
                        }
                    }
                    if let Some(act) = self.can_act_extra() {
                        // Tenure Limits: not after enlisting a writer.
                        let tenure_blocked =
                            act == FamAct::Writer && self.cur_fam_act_opt() == Some(FamAct::Writer);
                        if !tenure_blocked && self.fam_act_ok(seat, act, true) {
                            self.decide(seat, Kind::FamilyExtra);
                            return true;
                        }
                    }
                    self.ctx.i += 1;
                    self.ctx.j = 0;
                    self.ctx.flag = false;
                    continue;
                }
                // optional extra writer accepted: place one writer, then continue
                6 => {
                    if self.ctx.a.is_some() {
                        self.decide(seat, Kind::FamilyBuy);
                        return true;
                    }
                    self.ctx.j = 3;
                    continue;
                }
                // running the extra action
                _ => {
                    if self.ctx.k < self.ctx.n {
                        self.ctx.k += 1;
                        let act = self.cur_fam_act();
                        if self.fam_use(seat, act, true) {
                            return true;
                        }
                        continue;
                    }
                    self.ctx.i += 1;
                    self.ctx.j = 0;
                    self.ctx.flag = false;
                    continue;
                }
            }
        }
    }

    fn cur_fam_act_opt(&self) -> Option<FamAct> {
        (!self.ctx.cards.is_empty()).then(|| self.cur_fam_act())
    }

    /// "No Action": a player who cannot take any family action just clears the marker.
    fn can_take_none(&self, seat: u8) -> bool {
        self.legal_family_pick_for(seat).first() == Some(&Action::Done)
    }

    fn legal_family_pick_for(&self, seat: u8) -> Vec<Action> {
        let acts = [
            FamAct::Writer,
            FamAct::Officer,
            FamAct::Luxury,
            FamAct::Shipyard,
            FamAct::Workshop,
            FamAct::Share,
        ];
        let v: Vec<Action> = acts
            .iter()
            .filter(|&&a| self.fam_act_ok(seat, a, false))
            .map(|&a| Action::Family(a))
            .collect();
        if v.is_empty() { vec![Action::Done] } else { v }
    }

    fn ph_new_shares(&mut self) -> bool {
        while self.debt > 0 {
            let Some(i) = (0..5).rev().find(|&i| self.exchange[i].is_some()) else {
                break;
            };
            let s = self.exchange[i].take().unwrap();
            self.court.push(s);
            self.immature[s as usize] += 1;
            self.debt -= 1;
        }
        // Slide the remaining pieces rightward, keeping their order.
        let mut left: Vec<u8> = self.exchange.iter().flatten().copied().collect();
        self.exchange = [None; 5];
        let mut slot = 4i32;
        while let Some(p) = left.pop() {
            self.exchange[slot as usize] = Some(p);
            slot -= 1;
        }
        if self.deregulated {
            self.go(Phase::Firms)
        } else {
            self.go(Phase::Hiring)
        }
    }
}
