//! Blackmail play windows, and the binding transfers.

use crate::action::*;
use crate::data::*;
use crate::flow::{Chk, Roll};
use crate::state::*;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum BmWindow {
    BeforeFamily,
    Revenue,
    AfterRevenue,
    /// Between the Family phase and Events: the Envoy to the Mughals only.
    Envoy,
    /// The seat that just took a scandal from the display may play it at once.
    Display,
    /// After a Trade or Deploy check: the Connection cards.
    Reroll,
}

impl BmWindow {
    fn cards(self) -> &'static [&'static str] {
        match self {
            BmWindow::BeforeFamily => &["the_prime_ministers_ear", "envoy_to_the_mughals"],
            BmWindow::Revenue => &["company_fraud"],
            BmWindow::AfterRevenue => &[
                "scandal_on_leadenhall_street",
                "scandal_in_india",
                "envoy_to_the_mughals",
            ],
            BmWindow::Envoy => &["envoy_to_the_mughals"],
            BmWindow::Display => &["scandal_on_leadenhall_street", "scandal_in_india"],
            BmWindow::Reroll => &["mercantile_connection", "diplomatic_connection"],
        }
    }
}

impl State {
    fn window_now(&self) -> BmWindow {
        if self.pending_roll.is_some() {
            return BmWindow::Reroll;
        }
        match self.phase {
            Phase::Prestige => BmWindow::Display,
            Phase::TurnStart | Phase::Retire => BmWindow::BeforeFamily,
            Phase::Hiring | Phase::Operation | Phase::Events => BmWindow::Envoy,
            Phase::Family => BmWindow::BeforeFamily,
            Phase::Revenue if self.ctx.j == 0 => BmWindow::Revenue,
            _ => BmWindow::AfterRevenue,
        }
    }

    fn playable(&self, s: u8, w: BmWindow) -> Vec<u8> {
        w.cards()
            .iter()
            // only the card that matches the check
            .filter(|id| {
                self.pending_roll.is_none_or(|c| {
                    id.starts_with(if c.deploy { "diplomatic" } else { "mercantile" })
                })
            })
            .map(|id| data().card_ix(id) as u8)
            // ctx.k - 1: the card just taken from the display
            .filter(|&c| w != BmWindow::Display || c as u32 + 1 == self.ctx.k)
            .filter(|&c| self.card_loc[c as usize] == CardLoc::Hand(s))
            .collect()
    }

    /// Offer an "any time" window once per phase and turn. Returns true while a decision is pending.
    pub(crate) fn bm_gate(&mut self, w: BmWindow) -> bool {
        if self.bm_seen.contains(&self.phase) {
            return false;
        }
        if self.bm_window(w) {
            return true;
        }
        self.bm_seen.push(self.phase);
        false
    }

    /// Offer the window to each seat with a playable card, Prime Minister first.
    /// Returns true while a decision is pending.
    pub(crate) fn bm_window(&mut self, w: BmWindow) -> bool {
        if self.ending.is_some() {
            return false;
        }
        loop {
            if let Some((card, player, target)) = self.bm_attempt {
                // Man on the Inside may cancel
                let man = data().card_ix("man_on_the_inside") as u8;
                let n = self.n();
                while self.bm_cancel < n {
                    let o = (self.pm + self.bm_cancel) % n;
                    if o != player && card != man && self.card_loc[man as usize] == CardLoc::Hand(o)
                    {
                        self.decide(o, Kind::BlackmailCancel);
                        return true;
                    }
                    self.bm_cancel += 1;
                }
                self.bm_attempt = None;
                self.bm_card = None;
                self.bm_effect(card, player, target);
                continue;
            }
            let n = self.n();
            if self.bm_cursor >= n {
                self.bm_cursor = 0;
                return false;
            }
            let s = (self.pm + self.bm_cursor) % n;
            if self.playable(s, w).is_empty() {
                self.bm_cursor += 1;
                continue;
            }
            self.decide(s, Kind::BlackmailWindow);
            return true;
        }
    }

    pub(crate) fn legal_blackmail_window(&self) -> Vec<Action> {
        let s = self.decision.seat.unwrap();
        let mut v = vec![Action::Done];
        match self.bm_card {
            None => v.extend(
                self.playable(s, self.window_now())
                    .into_iter()
                    .map(Action::Play),
            ),
            Some(c) => v.extend(self.bm_targets(c)),
        }
        v
    }

    fn needs_target(id: &str) -> bool {
        matches!(
            id,
            "the_prime_ministers_ear"
                | "envoy_to_the_mughals"
                | "scandal_on_leadenhall_street"
                | "scandal_in_india"
        )
    }

    fn bm_targets(&self, c: u8) -> Vec<Action> {
        match data().london[c as usize].id.as_str() {
            "the_prime_ministers_ear" => {
                (0..POWER_EDGES.len() as u32).map(Action::Amount).collect()
            }
            "scandal_on_leadenhall_street" => Office::all()
                .filter(|&o| {
                    !matches!(
                        o,
                        Office::President(_) | Office::Governor(_) | Office::GovernorGeneral
                    )
                })
                .filter(|&o| self.holder(o).is_some())
                .map(Action::Office)
                .collect(),
            "scandal_in_india" => Office::all()
                .filter(|&o| {
                    matches!(
                        o,
                        Office::President(_) | Office::Governor(_) | Office::GovernorGeneral
                    )
                })
                .filter(|&o| self.holder(o).is_some())
                .map(Action::Office)
                .collect(),
            _ => self
                .elephant_positions()
                .into_iter()
                .map(Action::Amount)
                .collect(),
        }
    }

    /// Elephant positions encoded as region * 10 + (head region + 1, or 0 for the centre).
    fn elephant_positions(&self) -> Vec<u32> {
        let mut v = vec![];
        for r in 0..REGIONS as u8 {
            let reg = &self.regions[r as usize];
            if reg.ctrl.is_some() {
                v.push(r as u32 * 10);
            } else if let Some(c) = self.sovereign_of(r) {
                v.push(r as u32 * 10 + c as u32 + 1);
            } else {
                for &n in &data().regions[r as usize].adj {
                    if reg.flag.is_none() || self.regions[n as usize].flag != reg.flag {
                        v.push(r as u32 * 10 + n as u32 + 1);
                    }
                }
            }
        }
        v
    }

    pub(crate) fn do_blackmail_window(&mut self, a: Action) {
        let s = self.decision.seat.unwrap();
        match a {
            Action::Play(c) => {
                if Self::needs_target(&data().london[c as usize].id) {
                    self.bm_card = Some(c);
                } else {
                    self.start_attempt(c, s, 0);
                }
            }
            Action::Amount(x) => self.finish_target(s, x),
            Action::Office(o) => self.finish_target(s, o.ix() as u32),
            _ => {
                self.bm_card = None;
                self.bm_cursor += 1;
            }
        }
    }

    fn finish_target(&mut self, s: u8, x: u32) {
        let c = self.bm_card.take().unwrap();
        self.start_attempt(c, s, x);
    }

    fn start_attempt(&mut self, c: u8, s: u8, target: u32) {
        self.bm_attempt = Some((c, s, target));
        self.bm_cancel = 0;
    }

    pub(crate) fn legal_blackmail_cancel(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_blackmail_cancel(&mut self, a: Action) {
        let o = self.decision.seat.unwrap();
        if a == Action::Yes {
            let (card, _, _) = self.bm_attempt.take().unwrap();
            let man = data().card_ix("man_on_the_inside");
            // both cards end up faceup in the canceller's area
            self.card_loc[card as usize] = CardLoc::Played(o);
            self.card_loc[man] = CardLoc::Played(o);
            self.bm_card = None;
        } else {
            self.bm_cancel = (o + self.n() - self.pm) % self.n() + 1;
        }
    }

    fn bm_effect(&mut self, c: u8, s: u8, target: u32) {
        self.card_loc[c as usize] = CardLoc::Played(s);
        match data().london[c as usize].id.as_str() {
            "the_prime_ministers_ear" => {
                let (a, b) = POWER_EDGES[target as usize];
                let ta = (0..4).find(|&t| self.power_pos[t] == a).unwrap();
                let tb = (0..4).find(|&t| self.power_pos[t] == b).unwrap();
                self.power_pos.swap(ta, tb);
            }
            "company_fraud" => {
                let held = Office::all().filter(|&o| self.holder(o) == Some(s)).count();
                let high = (0..held).map(|_| self.die()).max().unwrap_or(0);
                let amt = (2 * high).min(self.balance.max(0) as u32);
                self.balance -= amt as i32;
                self.gain(s, amt);
            }
            "scandal_on_leadenhall_street" | "scandal_in_india" => {
                self.vacate(Office::from_ix(target as usize))
            }
            "mercantile_connection" | "diplomatic_connection" => {
                // half as many dice, rounding down; none left is a failure
                let c = self.pending_roll.unwrap();
                let dice = c.dice / 2;
                let roll = if dice == 0 {
                    Roll {
                        kind: Chk::Failure,
                        successes: 0,
                    }
                } else {
                    self.roll_check(dice, "connection")
                };
                self.pending_roll = Some(PendingRoll { dice, roll, ..c });
                self.bm_cursor = 0;
            }
            "envoy_to_the_mughals" => {
                let (r, h) = ((target / 10) as u8, target % 10);
                self.elephant = Elephant {
                    tail: r,
                    head: h.checked_sub(1).map(|x| x as u8),
                };
                let best = self
                    .region_orders(r)
                    .filter(|&o| !self.orders[o].closed)
                    .map(|o| data().orders[o].value)
                    .max()
                    .unwrap_or(0);
                self.gain(s, best);
            }
            _ => {}
        }
    }

    // ============================================================ transfers

    /// Binding transfers any seat may make while the game is not over.
    pub(crate) fn transfer(&mut self, a: &Action) -> R {
        if self.ending.is_some() {
            return Err(Illegal("game over"));
        }
        let ok_seat = |s: u8| s < self.n();
        match *a {
            Action::GiveCash { from, to, amount } => {
                if !ok_seat(from) || !ok_seat(to) || from == to {
                    return Err(Illegal("bad seat"));
                }
                if amount == 0 || self.players[from as usize].cash < amount {
                    return Err(Illegal("not enough cash"));
                }
                self.players[from as usize].cash -= amount;
                self.players[to as usize].cash += amount;
            }
            Action::GiveEnterprise { from, to, item } => {
                if !ok_seat(from) || !ok_seat(to) || from == to {
                    return Err(Illegal("bad seat"));
                }
                self.give_enterprise(from, to, item)?;
            }
            Action::GiveBlackmail { from, to, card } => {
                if !ok_seat(from) || !ok_seat(to) || from == to {
                    return Err(Illegal("bad seat"));
                }
                if card >= 10 || self.card_loc[card as usize] != CardLoc::Hand(from) {
                    return Err(Illegal("not a facedown blackmail card of the giver"));
                }
                if self.card_in_hand(to, "esther_summerson") {
                    return Err(Illegal("Esther Summerson may not own blackmail"));
                }
                self.card_loc[card as usize] = CardLoc::Hand(to);
            }
            Action::GiveShare { from, to } => {
                if !ok_seat(from) || !ok_seat(to) || from == to {
                    return Err(Illegal("bad seat"));
                }
                let Some(p) = self.court.iter().position(|&x| x == from) else {
                    return Err(Illegal("no court share to give"));
                };
                if self.card_in_hand(to, "joseph_sedley") {
                    return Err(Illegal("Joseph Sedley may not own shares"));
                }
                if !self.can_take_piece(to) {
                    return Err(Illegal("receiver has no family piece"));
                }
                // the receiver places a family piece and the giver's piece goes home
                self.take_piece(to);
                self.court[p] = to;
            }
            Action::GivePromise {
                from,
                to,
                guarantor,
                kind,
            } => {
                if !ok_seat(from) || !ok_seat(to) || !ok_seat(guarantor) || kind > 4 {
                    return Err(Illegal("bad promise"));
                }
                if self.promises[guarantor as usize][kind as usize] != from {
                    return Err(Illegal("promise not held by the giver"));
                }
                self.promises[guarantor as usize][kind as usize] = to;
            }
            _ => return Err(Illegal("not a transfer")),
        }
        Ok(())
    }

    /// "Take £2 or less from me": the holder may call it at any time.
    pub(crate) fn call_promise(&mut self, holder: u8, guarantor: u8, kind: u8) -> R {
        if self.ending.is_some() {
            return Err(Illegal("game over"));
        }
        if guarantor >= self.n() || kind != 2 || self.promises[guarantor as usize][2] != holder {
            return Err(Illegal("promise cannot be called"));
        }
        let amt = self.players[guarantor as usize].cash.min(2);
        self.players[guarantor as usize].cash -= amt;
        self.players[holder as usize].cash += amt;
        self.promises[guarantor as usize][2] = guarantor;
        Ok(())
    }

    fn give_enterprise(&mut self, from: u8, to: u8, item: Ent) -> R {
        if !self.ents(from).contains(&item) {
            return Err(Illegal("giver does not own it"));
        }
        if self.card_in_hand(from, "lady_newcome") {
            self.vote_locked.push(item);
        }
        let barred = |id: &str| self.card_in_hand(to, id);
        match item {
            Ent::Shipyard(i) => {
                if barred("violet_effingham") {
                    return Err(Illegal("Violet Effingham may not own shipyards"));
                }
                self.sy_owner[i as usize] = Some(to);
            }
            Ent::Workshop(i) => {
                if barred("john_thorpe") {
                    return Err(Illegal("John Thorpe may not own workshops"));
                }
                self.ws_owner[i as usize] = Some(to);
            }
            Ent::Luxury(i) => {
                // victory points travel with the luxury
                self.lux_owner[i as usize] = Some(to);
                self.players[from as usize].vp -= 2;
                self.players[to as usize].vp += 2;
            }
            Ent::Prestige(c) => self.card_loc[c as usize] = CardLoc::Hand(to),
        }
        Ok(())
    }

    /// Transfers one seat could make now (cash amounts: 1 and everything; any amount is accepted).
    pub fn legal_transfers(&self, seat: u8) -> Vec<Action> {
        let mut v = vec![];
        if self.ending.is_some() {
            return v;
        }
        let cash = self.players[seat as usize].cash;
        for g in (0..self.n()).filter(|&g| g != seat && self.promises[g as usize][2] == seat) {
            v.push(Action::CallPromise {
                guarantor: g,
                kind: 2,
            });
        }
        for to in (0..self.n()).filter(|&t| t != seat) {
            for amount in [1, cash].into_iter().filter(|&a| a > 0 && a <= cash) {
                v.push(Action::GiveCash {
                    from: seat,
                    to,
                    amount,
                });
            }
            for item in self.ents(seat) {
                v.push(Action::GiveEnterprise {
                    from: seat,
                    to,
                    item,
                });
            }
            for card in (0..10u8).filter(|&c| self.card_loc[c as usize] == CardLoc::Hand(seat)) {
                v.push(Action::GiveBlackmail {
                    from: seat,
                    to,
                    card,
                });
            }
            if self.court.contains(&seat) {
                v.push(Action::GiveShare { from: seat, to });
            }
            for g in 0..self.n() {
                for kind in 0..5u8 {
                    if self.promises[g as usize][kind as usize] == seat {
                        v.push(Action::GivePromise {
                            from: seat,
                            to,
                            guarantor: g,
                            kind,
                        });
                    }
                }
            }
        }
        v
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game() -> State {
        State::new(Config {
            players: 4,
            scenario: Scenario::S1710,
            seed: 5,
        })
        .unwrap()
    }

    #[test]
    fn transfers_are_checked_and_conserve_cash() {
        let mut s = game();
        s.players[0].cash = 4;
        let sum = |s: &State| s.players.iter().map(|p| p.cash).sum::<u32>();
        let t0 = sum(&s);
        s.transfer(&Action::GiveCash {
            from: 0,
            to: 1,
            amount: 3,
        })
        .unwrap();
        assert_eq!(sum(&s), t0);
        assert!(
            s.transfer(&Action::GiveCash {
                from: 0,
                to: 1,
                amount: 99
            })
            .is_err()
        );
        // a promise can only be given by its holder
        assert!(
            s.transfer(&Action::GivePromise {
                from: 1,
                to: 2,
                guarantor: 0,
                kind: 1
            })
            .is_err()
        );
        s.transfer(&Action::GivePromise {
            from: 0,
            to: 2,
            guarantor: 0,
            kind: 1,
        })
        .unwrap();
        assert_eq!(s.promises[0][1], 2);
    }

    #[test]
    fn blackmail_transfer_respects_esther_and_view_hides_it() {
        let mut s = game();
        let card = 0u8;
        s.card_loc[card as usize] = CardLoc::Hand(0);
        let esther = data().card_ix("esther_summerson");
        s.card_loc[esther] = CardLoc::Hand(1);
        assert!(
            s.transfer(&Action::GiveBlackmail {
                from: 0,
                to: 1,
                card
            })
            .is_err()
        );
        s.transfer(&Action::GiveBlackmail {
            from: 0,
            to: 2,
            card,
        })
        .unwrap();
        assert_eq!(s.card_loc[0], CardLoc::Hand(2));
        assert_ne!(s.view(Some(3)).card_loc[0], CardLoc::Hand(2));
        assert_eq!(s.view(Some(2)).card_loc[0], CardLoc::Hand(2));
    }

    #[test]
    fn company_fraud_moves_cash_from_the_balance() {
        let mut s = game();
        s.balance = 50;
        let office = Office::all().find(|&o| s.holder(o).is_some()).unwrap();
        let seat = s.holder(office).unwrap();
        let cash = s.players[seat as usize].cash;
        let c = data().card_ix("company_fraud") as u8;
        s.card_loc[c as usize] = CardLoc::Hand(seat);
        s.bm_effect(c, seat, 0);
        let moved = s.players[seat as usize].cash - cash;
        assert!(moved >= 2 && moved.is_multiple_of(2) && s.balance == 50 - moved as i32);
        assert_eq!(s.card_loc[c as usize], CardLoc::Played(seat));
    }

    #[test]
    fn connection_forces_a_reroll_with_half_the_dice() {
        // card text: "reroll any Trade roll with half as many dice, rounding down; zero dice is a failure"
        for (dice, left) in [(7, 3), (1, 0)] {
            let mut s = game();
            s.card_loc[data().card_ix("man_on_the_inside")] = CardLoc::Deck;
            let c = data().card_ix("mercantile_connection");
            s.card_loc[c] = CardLoc::Hand(1);
            let roll = Roll {
                kind: Chk::Success,
                successes: 1,
            };
            s.checked(false, 0, dice, roll);
            assert!(s.pending_roll.is_some());
            assert!(s.bm_window(BmWindow::Reroll));
            // the Diplomatic Connection does not fit a Trade check
            assert_eq!(
                s.legal_blackmail_window(),
                vec![Action::Done, Action::Play(c as u8)]
            );
            s.do_blackmail_window(Action::Play(c as u8));
            assert!(!s.bm_window(BmWindow::Reroll));
            let p = s.pending_roll.unwrap();
            assert_eq!(p.dice, left);
            if left == 0 {
                assert_eq!(p.roll.kind, Chk::Failure);
            }
            assert_eq!(s.card_loc[c], CardLoc::Played(1));
        }
    }

    #[test]
    fn a_scandal_taken_from_the_display_is_playable_at_once() {
        let mut s = game();
        let c = data().card_ix("scandal_on_leadenhall_street") as u8;
        s.card_loc[data().card_ix("man_on_the_inside")] = CardLoc::Deck;
        s.card_loc[c as usize] = CardLoc::Display;
        s.display = vec![c];
        s.phase = Phase::Prestige;
        s.ctx = Ctx::default();
        s.ctx.list = vec![0];
        s.decide(0, Kind::Prestige);
        let s = s.apply(0, &Action::TakeCard(c)).unwrap();
        assert_eq!(s.decision.kind, Kind::BlackmailWindow);
        let s = s.apply(0, &Action::Play(c)).unwrap();
        let o = s.legal_actions().into_iter().find_map(|a| match a {
            Action::Office(o) => Some(o),
            _ => None,
        });
        let o = o.expect("a target office");
        let s = s.apply(0, &Action::Office(o)).unwrap();
        assert_eq!(s.holder(o), None);
        assert_eq!(s.card_loc[c as usize], CardLoc::Played(0));
    }

    #[test]
    fn take_two_promise_is_callable_at_any_time() {
        let mut s = game();
        s.players[1].cash = 5;
        s.players[2].cash = 0;
        s.promises[1][2] = 2; // seat 2 holds seat 1's promise; seat 0 is the one deciding
        let call = Action::CallPromise {
            guarantor: 1,
            kind: 2,
        };
        assert!(s.legal_transfers(2).contains(&call));
        assert!(s.apply(0, &call).is_err());
        let s = s.apply(2, &call).unwrap();
        assert_eq!((s.players[1].cash, s.players[2].cash), (3, 2));
        assert_eq!(s.promises[1][2], 1, "the promise is spent");
    }

    #[test]
    fn envoy_and_ministers_ear_are_playable_before_family_and_events() {
        // card texts: Ear "anytime on a turn before the Family phase"; Envoy "anytime before Events in India"
        let mut s = game();
        let ear = data().card_ix("the_prime_ministers_ear");
        let envoy = data().card_ix("envoy_to_the_mughals");
        s.card_loc[ear] = CardLoc::Hand(1);
        s.card_loc[envoy] = CardLoc::Hand(1);
        for (phase, cards) in [
            (Phase::Retire, vec![ear as u8, envoy as u8]),
            (Phase::Operation, vec![envoy as u8]),
            (Phase::Events, vec![envoy as u8]),
        ] {
            s.phase = phase;
            s.bm_seen.clear();
            s.bm_cursor = 0;
            assert!(s.bm_gate(window_for(phase)), "{phase:?}");
            assert_eq!(s.playable(1, s.window_now()), cards, "{phase:?}");
        }
    }

    fn window_for(p: Phase) -> BmWindow {
        if p == Phase::Retire {
            BmWindow::BeforeFamily
        } else {
            BmWindow::Envoy
        }
    }
}
