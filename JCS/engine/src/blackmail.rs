//! Blackmail play windows, and the binding transfers.

use crate::action::*;
use crate::crown::BULL;
use crate::data::*;
use crate::flow::{Chk, Roll};
use crate::state::*;

#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize, serde::Deserialize)]
pub(crate) enum BmWindow {
    BeforeFamily,
    Revenue,
    AfterRevenue,
    /// Between the Family phase and Events: the Envoy to the Mughals only.
    Envoy,
    /// The seat that just took a scandal from the display may play it at once.
    Display,
    /// After the Revenue phase: the scandals only (v16 end of Revenue, Parliament, Upkeep).
    Scandals,
    /// After a Trade or Deploy check: the Connection cards.
    Reroll,
    /// Resolve a pending card attempt's Man on the Inside window only.
    Attempt,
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
            BmWindow::Display | BmWindow::Scandals => {
                &["scandal_on_leadenhall_street", "scandal_in_india"]
            }
            BmWindow::Reroll => &["mercantile_connection", "diplomatic_connection"],
            BmWindow::Attempt => &[],
        }
    }
}

impl State {
    fn window_now(&self) -> BmWindow {
        if self.rules_v16() {
            if let Some(w) = self.bm_win {
                return w;
            }
        }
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

    /// Declining to play (or to cancel) a blackmail card.
    pub(crate) fn is_pass(&self, a: &Action) -> bool {
        match self.decision.kind {
            Kind::BlackmailWindow | Kind::HirePreference => *a == Action::Done,
            Kind::BlackmailCancel => *a == Action::No,
            _ => false,
        }
    }

    /// The pending blackmail question: the cards it may be answered with, and its moment
    /// (see `pause_moments`; "display" for a scandal just taken).
    #[cfg(feature = "python")]
    pub(crate) fn pause_now(&self) -> (Vec<u8>, String) {
        if self.decision.kind == Kind::BlackmailCancel {
            return (vec![data().card_ix("man_on_the_inside") as u8], "cancel".into());
        }
        let window = self.window_now();
        let moment = if window == BmWindow::Display {
            "display".into()
        } else if let Some(check) = &self.pending_roll {
            if check.roll.kind == Chk::Success { "success" } else { "failure" }.into()
        } else {
            serde_json::json!(self.phase).as_str().unwrap().into()
        };
        (self.playable(self.actor(), window), moment)
    }

    /// The moments of a turn when `card` can be played in this game: a phase, "success" or "failure"
    /// (after a Trade or Deploy check) or "cancel" (another blackmail card is played). None for a card
    /// played within a decision its holder makes anyway.
    #[cfg(feature = "python")]
    pub(crate) fn pause_moments(&self, card: u8) -> Vec<&'static str> {
        let v16 = self.rules_v16();
        let call = matches!(self.config.scenario, Scenario::S1758 | Scenario::Long1710);
        let before_family = |envoy: bool| {
            [
                ("turnStart", true),
                ("vote", v16 && call), // the Deregulation vote
                ("londonAttrition", v16),
                ("retire", true),
                ("prestige", v16),
                ("family", !v16 || envoy),
            ]
        };
        let firms = v16 && self.config.scenario != Scenario::S1710;
        let mut moments = match data().london[card as usize].id.as_str() {
            "man_on_the_inside" => return vec!["cancel"],
            "mercantile_connection" | "diplomatic_connection" => return vec!["success", "failure"],
            "company_fraud" => return vec!["revenue"],
            "the_prime_ministers_ear" => before_family(false).to_vec(),
            "envoy_to_the_mughals" => before_family(true).to_vec(),
            "scandal_on_leadenhall_street" | "scandal_in_india" => {
                return if v16 {
                    vec!["revenue", "events", "parliament", "vote", "upkeep"]
                } else {
                    vec!["revenue"]
                };
            }
            _ => return vec![],
        };
        if data().london[card as usize].id == "envoy_to_the_mughals" {
            moments.extend([
                ("newShares", v16),
                ("firms", firms),
                ("firmStrategy", firms),
                ("hiring", true),
                ("operation", true),
                ("bonuses", v16),
                ("revenue", true),
                ("events", true),
            ]);
        }
        moments.into_iter().filter(|m| m.1).map(|m| m.0).collect()
    }

    /// The moment `card` stops the table at until its holder chooses: one that suits most
    /// players, at most once a turn except for cards that answer what another player does.
    #[cfg(feature = "python")]
    pub(crate) fn pause_default(card: u8) -> &'static str {
        match data().london[card as usize].id.as_str() {
            "man_on_the_inside" => "cancel",
            "mercantile_connection" | "diplomatic_connection" => "success",
            "the_prime_ministers_ear" => "turnStart",
            "envoy_to_the_mughals" => "events", // the last chance of the turn
            "company_fraud" | "scandal_on_leadenhall_street" | "scandal_in_india" => "revenue",
            _ => "",
        }
    }

    /// The "any time" blackmail window offered in `self.phase` under v16, if any.
    pub(crate) fn v16_phase_window(&self) -> Option<BmWindow> {
        use Phase::*;
        match self.phase {
            Setup | FinalScoring | Over => None,
            TurnStart | LondonAttrition | Retire | Prestige => Some(BmWindow::BeforeFamily),
            Vote => {
                let parliament = self
                    .stack
                    .last()
                    .is_some_and(|(p, _)| *p == Phase::Parliament);
                Some(if parliament {
                    BmWindow::Scandals
                } else {
                    BmWindow::BeforeFamily
                })
            }
            Family | NewShares | Firms | FirmStrategy | Operation | Bonuses | Revenue => {
                Some(BmWindow::Envoy)
            }
            Hiring if self.ctx.only.is_none() => Some(BmWindow::Envoy),
            Hiring => None,
            Events => Some(BmWindow::AfterRevenue),
            Parliament | Upkeep => Some(BmWindow::Scandals),
        }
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
        self.bm_win = Some(w);
        loop {
            if let Some((card, player, target)) = self.bm_attempt {
                // Man on the Inside may cancel
                let man = data().card_ix("man_on_the_inside") as u8;
                let n = self.n();
                while self.bm_cancel < n {
                    let o = self.cw(self.pm, self.bm_cancel);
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
            let s = self.cw(self.pm, self.bm_cursor);
            if self.playable(s, w).is_empty() {
                self.bm_cursor += 1;
                continue;
            }
            self.decide(s, Kind::BlackmailWindow);
            return true;
        }
    }

    pub(crate) fn legal_blackmail_window(&self) -> Vec<Action> {
        let s = self.actor();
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

    pub(crate) fn needs_target(id: &str) -> bool {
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
        let s = self.actor();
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

    /// v13: a card being played, while Man on the Inside is asked, has left its player's hand.
    fn being_played(&self, card: u8) -> bool {
        self.rules_v13() && self.bm_attempt.is_some_and(|(c, _, _)| c == card)
    }

    fn start_attempt(&mut self, c: u8, s: u8, target: u32) {
        self.bm_attempt = Some((c, s, target));
        self.bm_cancel = 0;
    }

    pub(crate) fn legal_blackmail_cancel(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_blackmail_cancel(&mut self, a: Action) {
        let o = self.actor();
        if a == Action::Yes {
            let (card, _, _) = self.bm_attempt.take().unwrap();
            let man = data().card_ix("man_on_the_inside");
            // both cards end up faceup in the canceller's area
            self.card_loc[card as usize] = CardLoc::Played(o);
            self.card_loc[man] = CardLoc::Played(o);
            self.bm_card = None;
        } else {
            self.bm_cancel = self.cw_gap(self.pm, o) + 1;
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
                let dice: Vec<u32> = (0..held).map(|_| self.die()).collect();
                let amt = (2 * dice.iter().max().unwrap_or(&0)).min(self.balance.max(0) as u32);
                self.note(serde_json::json!({"dice": dice, "what": "fraud", "result": "fraud", "amount": amt}));
                self.balance -= amt as i32;
                self.gain(s, amt);
            }
            "scandal_on_leadenhall_street" | "scandal_in_india" => {
                self.dismiss(Office::from_ix(target as usize))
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
        // the Crown trades only through the favors on its family board (CrownTrade)
        let ok_seat = |s: u8| s < self.n() && Some(s) != self.crown;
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
                if card >= 10
                    || self.card_loc[card as usize] != CardLoc::Hand(from)
                    || self.being_played(card)
                {
                    return Err(Illegal("not a facedown blackmail card of the giver"));
                }
                if self.has_spouse(to, "esther_summerson") {
                    return Err(Illegal("Esther Summerson may not own blackmail"));
                }
                self.card_loc[card as usize] = CardLoc::Hand(to);
            }
            Action::GiveShare { from, to } | Action::GiveImmatureShare { from, to } => {
                if !ok_seat(from) || !ok_seat(to) || from == to {
                    return Err(Illegal("bad seat"));
                }
                self.give_share(from, to, matches!(a, Action::GiveImmatureShare { .. }))?;
            }
            Action::GiveFirmShare { from, to, manager } => {
                if !ok_seat(from) || !ok_seat(to) || from == to {
                    return Err(Illegal("bad seat"));
                }
                if !self.can_give_firm_share(from, to, manager) {
                    return Err(Illegal("firm share cannot be transferred"));
                }
                self.take_piece(to);
                let shares = &mut self.firms[manager as usize].as_mut().unwrap().shares;
                let p = shares.iter().position(|&s| s == from).unwrap();
                shares[p] = to;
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
                if self.removed_promises.contains(&(guarantor, kind)) {
                    return Err(Illegal("promise removed from the game"));
                }
                self.promises[guarantor as usize][kind as usize] = to;
            }
            Action::GiveCubes { from, to, amount } => {
                if self.crown.is_none() || !ok_seat(from) || !ok_seat(to) || from == to {
                    return Err(Illegal("bad seat"));
                }
                if amount == 0 || self.cubes[from as usize] < amount {
                    return Err(Illegal("not enough promise cubes"));
                }
                self.cubes[from as usize] -= amount;
                self.cubes[to as usize] += amount;
            }
            Action::GiveButton { from, to } => {
                if self.button != Some(from) || !ok_seat(to) || from == to {
                    return Err(Illegal(
                        "only its holder may give the Player Button to the other player",
                    ));
                }
                self.button = Some(to);
                // a choice waiting for the holder to make for the Crown goes with the Button
                if self.decision.proxy.is_some() {
                    self.decision.seat = Some(to);
                }
            }
            Action::CrownTrade { seat, trade, cubes } => {
                if self.trade_cubes(seat, trade) != Some(cubes) {
                    return Err(Illegal("that Crown favor is not available for those cubes"));
                }
                self.crown_trade(seat, trade, cubes)?;
            }
            // `apply` works on a copy, so a refused item undoes the ones before it
            Action::Deal { from, to, ref give, ref take } => {
                if give.is_empty() && take.is_empty() {
                    return Err(Illegal("empty deal"));
                }
                for (side, giver, receiver) in [(give, from, to), (take, to, from)] {
                    for item in side {
                        let parties = match *item {
                            Action::GiveCash { from, to, .. }
                            | Action::GiveEnterprise { from, to, .. }
                            | Action::GiveBlackmail { from, to, .. }
                            | Action::GiveShare { from, to }
                            | Action::GiveImmatureShare { from, to }
                            | Action::GiveFirmShare { from, to, .. }
                            | Action::GivePromise { from, to, .. }
                            | Action::GiveCubes { from, to, .. }
                            | Action::GiveButton { from, to } => (from, to),
                            _ => return Err(Illegal("not something to trade")),
                        };
                        if parties != (giver, receiver) {
                            return Err(Illegal("not between the two players of the deal"));
                        }
                        self.transfer(item)?;
                    }
                }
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
        if let Some(why) = self.barred_from(to, item) {
            return Err(Illegal(why));
        }
        if self.has_spouse(from, "lady_newcome") {
            self.vote_locked.push(item);
        }
        match item {
            Ent::Shipyard(i) => self.sy_owner[i as usize] = Some(to),
            Ent::Workshop(i) => self.ws_owner[i as usize] = Some(to),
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

    fn has_gift_share(&self, seat: u8, immature: bool) -> bool {
        let court = self.court.iter().filter(|&&s| s == seat).count();
        if immature {
            self.immature[seat as usize] > 0 && court > 0
        } else {
            let unavailable = if self.config.legacy_share_transfers {
                0
            } else {
                self.immature[seat as usize] as usize
            };
            court > unavailable
        }
    }

    fn can_give_firm_share(&self, from: u8, to: u8, manager: u8) -> bool {
        if !self.can_take_piece(to)
            || !self.manager_of(manager).is_some_and(|f| f.shares.contains(&from))
        {
            return false;
        }
        // Shareholder consent and the negotiated merger returns must keep the agreed owners.
        if self
            .dividend
            .as_ref()
            .is_some_and(|d| d.manager == manager)
        {
            return false;
        }
        !self.firm_prop.as_ref().is_some_and(|(a, proposer)| match a {
            Action::Merge { with } => manager == *proposer || manager == *with,
            Action::MergeMany { with } => manager == *proposer || with.contains(&manager),
            Action::Takeover { manager: m } | Action::Dissolve { manager: m } => manager == *m,
            _ => false,
        })
    }

    fn give_share(&mut self, from: u8, to: u8, immature: bool) -> R {
        if !self.has_gift_share(from, immature) {
            return Err(Illegal("no matching court share to give"));
        }
        let p = self.court.iter().position(|&x| x == from).unwrap();
        if self.support_declared(from) {
            return Err(Illegal("your shares are already counted in this election"));
        }
        if self.has_spouse(to, "joseph_sedley") {
            return Err(Illegal("Joseph Sedley may not own shares"));
        }
        if !self.can_take_piece(to) {
            return Err(Illegal("receiver has no family piece"));
        }
        // the receiver places a family piece and the giver's piece goes home
        self.take_piece(to);
        self.court[p] = to;
        if immature {
            self.immature[from as usize] -= 1;
            self.immature[to as usize] += 1;
        }
        Ok(())
    }

    /// The spouse card that bars `seat` from owning `item`, if any.
    fn barred_from(&self, seat: u8, item: Ent) -> Option<&'static str> {
        match item {
            Ent::Shipyard(_) if self.has_spouse(seat, "violet_effingham") => {
                Some("Violet Effingham may not own shipyards")
            }
            Ent::Workshop(_) if self.has_spouse(seat, "john_thorpe") => {
                Some("John Thorpe may not own workshops")
            }
            _ => None,
        }
    }

    // ============================================================ Crown family board

    /// The promise cubes a favor on the Crown's family board, or a Hiring trade from the
    /// handbook, moves now: gained when positive (the printed number, or all the Crown has left),
    /// paid when negative (always in full). None: `seat` cannot make it now. The board: "anytime
    /// between the start of the Firms phase and the end of the Revenue phase".
    pub(crate) fn trade_cubes(&self, seat: u8, trade: Trade) -> Option<i8> {
        let crown = self.crown?;
        let board = matches!(
            self.phase,
            Phase::Firms
                | Phase::FirmStrategy
                | Phase::Hiring
                | Phase::Operation
                | Phase::Bonuses
                | Phase::Revenue
        );
        // handbook p.3: "Once the New Company Shares step is complete (and not before)", in the
        // Hiring phase, not a hire during Operation
        let hiring = self.phase == Phase::Hiring && self.ctx.only.is_none();
        if seat == crown || seat >= self.n() {
            return None;
        }
        let gain = |printed: u8| {
            let available = self.cubes[crown as usize];
            // v18 handbook: with 0 cubes available a gain of 0 is not an offer
            if self.rules_v18() && available == 0 {
                None
            } else {
                Some(printed.min(available) as i8)
            }
        };
        let pay = |cost: u8| (self.cubes[seat as usize] >= cost).then_some(-(cost as i8));
        let by_climate = |cubes: [u8; 5]| cubes[self.climate as usize];
        let crown_majority = 2 * self.shares_of(crown) > self.total_shares();
        let may_own_share = |s: u8| !self.has_spouse(s, "joseph_sedley") && self.can_take_piece(s);
        let may_give_share = |s: u8, immature| {
            self.has_gift_share(s, immature) && !self.support_declared(s)
        };
        match trade {
            Trade::Pound if hiring && crown_majority && self.players[seat as usize].cash > 0 => {
                gain(1)
            }
            Trade::GiveShare | Trade::GiveImmatureShare
                if hiring
                    && may_give_share(seat, trade == Trade::GiveImmatureShare)
                    && may_own_share(crown) =>
            {
                // bull: the Crown gives 2; any other climate: you pay
                if self.climate == BULL {
                    gain(2)
                } else {
                    pay(by_climate([0, 3, 3, 4, 4]))
                }
            }
            Trade::TakeShare | Trade::TakeImmatureShare
                if hiring
                    && may_give_share(crown, trade == Trade::TakeImmatureShare)
                    && may_own_share(seat) =>
            {
                pay(by_climate([6, 4, 4, 3, 3]))
            }
            _ if !board => None,
            Trade::Give(item) if self.ents(seat).contains(&item) => gain(self.board_cubes(item).0),
            Trade::Take(item)
                if self.ents(crown).contains(&item) && self.barred_from(seat, item).is_none() =>
            {
                pay(self.board_cubes(item).1?)
            }
            Trade::Cash if self.players[seat as usize].cash >= 3 => gain(2),
            Trade::RemovePromise { guarantor, kind }
                if self.config.difficulty == Difficulty::Easy
                    && guarantor < self.n()
                    && kind < 5
                    && self.promises[guarantor as usize][kind as usize] == seat
                    && !self.removed_promises.contains(&(guarantor, kind)) =>
            {
                gain(self.turn.div_ceil(2))
            }
            _ => None,
        }
    }

    /// The board's cubes for giving the Crown `item`, and for taking it (None: not printed).
    fn board_cubes(&self, item: Ent) -> (u8, Option<u8>) {
        match item {
            Ent::Shipyard(i) if self.ships[i as usize].loc == ShipLoc::Yard => (2, Some(4)),
            Ent::Shipyard(_) => (3, Some(5)),
            Ent::Workshop(i) if self.ws_invested[i as usize] => (1, Some(3)),
            Ent::Workshop(_) => (4, Some(6)),
            Ent::Luxury(_) => (5, Some(7)),
            Ent::Prestige(_) => (4, None),
        }
    }

    /// Make a family board favor at the price `trade_cubes` gave.
    fn crown_trade(&mut self, seat: u8, trade: Trade, cubes: i8) -> R {
        let crown = self.crown.unwrap();
        match trade {
            Trade::Give(item) => self.give_enterprise(seat, crown, item)?,
            Trade::Take(item) => self.give_enterprise(crown, seat, item)?,
            Trade::Cash => {
                self.players[seat as usize].cash -= 3;
                self.players[crown as usize].cash += 3;
            }
            Trade::RemovePromise { guarantor, kind } => {
                self.promises[guarantor as usize][kind as usize] = guarantor;
                self.removed_promises.push((guarantor, kind));
            }
            Trade::Pound => {
                self.players[seat as usize].cash -= 1;
                self.players[crown as usize].cash += 1;
            }
            Trade::GiveShare => self.give_share(seat, crown, false)?,
            Trade::GiveImmatureShare => self.give_share(seat, crown, true)?,
            Trade::TakeShare => self.give_share(crown, seat, false)?,
            Trade::TakeImmatureShare => self.give_share(crown, seat, true)?,
        }
        let (from, to) = if cubes > 0 {
            (crown, seat)
        } else {
            (seat, crown)
        };
        self.cubes[from as usize] -= cubes.unsigned_abs();
        self.cubes[to as usize] += cubes.unsigned_abs();
        Ok(())
    }

    /// Transfers one seat could make now (cash and cube amounts: 1 and everything; any amount is
    /// accepted).
    pub fn legal_transfers(&self, seat: u8) -> Vec<Action> {
        let mut v = vec![];
        if self.ending.is_some() || Some(seat) == self.crown {
            return v;
        }
        let cash = self.players[seat as usize].cash;
        let cubes = self.cubes[seat as usize];
        for g in (0..self.n()).filter(|&g| g != seat && self.promises[g as usize][2] == seat) {
            v.push(Action::CallPromise {
                guarantor: g,
                kind: 2,
            });
        }
        for to in (0..self.n()).filter(|&t| t != seat && Some(t) != self.crown) {
            for amount in [1, cash].into_iter().filter(|&a| a > 0 && a <= cash) {
                v.push(Action::GiveCash {
                    from: seat,
                    to,
                    amount,
                });
            }
            // only what the recipient's spouse allows them to own (as transfer() checks)
            for item in self
                .ents(seat)
                .into_iter()
                .filter(|&i| self.barred_from(to, i).is_none())
            {
                v.push(Action::GiveEnterprise {
                    from: seat,
                    to,
                    item,
                });
            }
            let blackmail_ok = !self.has_spouse(to, "esther_summerson");
            for card in (0..10u8)
                .filter(|&c| blackmail_ok && self.card_loc[c as usize] == CardLoc::Hand(seat))
                .filter(|&c| !self.being_played(c))
            {
                v.push(Action::GiveBlackmail {
                    from: seat,
                    to,
                    card,
                });
            }
            let share_ok = !self.has_spouse(to, "joseph_sedley")
                && self.can_take_piece(to)
                && !self.support_declared(seat);
            if self.has_gift_share(seat, false) && share_ok {
                v.push(Action::GiveShare { from: seat, to });
            }
            if self.has_gift_share(seat, true) && share_ok {
                v.push(Action::GiveImmatureShare { from: seat, to });
            }
            for manager in 0..self.n() {
                if self.can_give_firm_share(seat, to, manager) {
                    v.push(Action::GiveFirmShare { from: seat, to, manager });
                }
            }
            for g in 0..self.n() {
                for kind in 0..5u8 {
                    let removed = self.removed_promises.contains(&(g, kind));
                    if self.promises[g as usize][kind as usize] == seat && !removed {
                        v.push(Action::GivePromise {
                            from: seat,
                            to,
                            guarantor: g,
                            kind,
                        });
                    }
                }
            }
            for amount in [1, cubes].into_iter().filter(|&a| a > 0 && a <= cubes) {
                v.push(Action::GiveCubes {
                    from: seat,
                    to,
                    amount,
                });
            }
            if self.button == Some(seat) {
                v.push(Action::GiveButton { from: seat, to });
            }
        }
        if let Some(crown) = self.crown {
            let mut trades: Vec<Trade> = self.ents(seat).into_iter().map(Trade::Give).collect();
            trades.extend(self.ents(crown).into_iter().map(Trade::Take));
            trades.extend([
                Trade::Cash,
                Trade::Pound,
                Trade::GiveShare,
                Trade::GiveImmatureShare,
                Trade::TakeShare,
                Trade::TakeImmatureShare,
            ]);
            for (g, row) in self.promises.iter().enumerate() {
                for kind in (0..5).filter(|&k| row[k] == seat) {
                    trades.push(Trade::RemovePromise {
                        guarantor: g as u8,
                        kind: kind as u8,
                    });
                }
            }
            for trade in trades {
                if let Some(cubes) = self.trade_cubes(seat, trade) {
                    v.push(Action::CrownTrade { seat, trade, cubes });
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
            ..Config::default()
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
    fn a_deal_is_all_or_nothing_between_its_two_players() {
        let mut s = game();
        s.players[0].cash = 4;
        s.players[1].cash = 2;
        s.card_loc[3] = CardLoc::Hand(1);
        let cash = |from, to, amount| Action::GiveCash { from, to, amount };
        let card = Action::GiveBlackmail { from: 1, to: 0, card: 3 };
        let promise = |from, to| Action::GivePromise { from, to, guarantor: from, kind: 1 };
        let deal = |give: Vec<Action>, take: Vec<Action>| Action::Deal { from: 0, to: 1, give, take };

        let good = deal(vec![cash(0, 1, 3), promise(0, 1)], vec![card.clone(), promise(1, 0)]);
        assert!(s.apply(0, &good).is_err(), "only the other player accepts");
        let done = s.apply(1, &good).unwrap();
        assert_eq!((done.players[0].cash, done.players[1].cash), (1, 5));
        assert_eq!(done.card_loc[3], CardLoc::Hand(0));
        assert_eq!((done.promises[0][1], done.promises[1][1]), (1, 0));

        for bad in [
            deal(vec![], vec![]),
            deal(vec![cash(0, 1, 3)], vec![cash(1, 0, 99)]),
            deal(vec![cash(0, 1, 5)], vec![card.clone()]),
            deal(vec![cash(0, 1, 3), cash(0, 1, 3)], vec![]),
            deal(vec![cash(1, 0, 1)], vec![]),
            deal(vec![cash(0, 2, 1)], vec![]),
            deal(vec![cash(0, 1, 1)], vec![cash(2, 0, 1)]),
            deal(vec![cash(0, 1, 1)], vec![Action::GiveBlackmail { from: 1, to: 0, card: 4 }]),
            deal(vec![cash(0, 1, 1)], vec![Action::CallPromise { guarantor: 0, kind: 2 }]),
            deal(vec![cash(0, 1, 1)], vec![deal(vec![cash(0, 1, 1)], vec![])]),
            deal(vec![cash(0, 1, 1)], vec![Action::Done]),
        ] {
            assert!(s.apply(1, &bad).is_err(), "{bad:?}");
        }
        assert_eq!((s.players[0].cash, s.players[1].cash), (4, 2));
    }

    #[test]
    fn blackmail_transfer_respects_esther_and_view_hides_it() {
        let mut s = game();
        let card = 0u8;
        s.card_loc[card as usize] = CardLoc::Hand(0);
        let esther = data().card_ix("esther_summerson");
        s.card_loc[esther] = CardLoc::Hand(1);
        let to_esther = |a: &Action| matches!(a, Action::GiveBlackmail { to: 1, .. });
        assert!(!s.legal_transfers(0).iter().any(to_esther), "not offered");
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

    /// A 2-player game in the Firms phase, after the setup draft.
    fn crown_game(difficulty: Difficulty) -> State {
        let config = Config {
            players: 2,
            scenario: Scenario::S1710,
            seed: 5,
            difficulty,
            ..Config::default()
        };
        let mut s = State::new(config).unwrap();
        while s.phase == Phase::Setup {
            let a = s.legal_actions()[0].clone();
            s = s.apply(s.decision.seat.unwrap(), &a).unwrap();
        }
        s.phase = Phase::Firms;
        s
    }

    #[test]
    fn crown_trades_pay_the_family_boards_cubes_from_firms_to_revenue() {
        let mut s = crown_game(Difficulty::Normal);
        let yard = (0..SHIPYARDS)
            .find(|&i| s.ships[i].loc == ShipLoc::Yard)
            .unwrap();
        s.sy_owner[yard] = Some(0);
        let give = Trade::Give(Ent::Shipyard(yard as u8));
        let take = Trade::Take(Ent::Shipyard(yard as u8));
        let favor = |trade, cubes| Action::CrownTrade {
            seat: 0,
            trade,
            cubes,
        };
        assert_eq!((s.cubes[0], s.cubes[2]), (4, 4));
        assert_eq!(
            s.trade_cubes(0, give),
            Some(2),
            "an unfitted shipyard earns 2"
        );
        assert!(s.transfer(&favor(give, 3)).is_err(), "the price must match");
        s.transfer(&favor(give, 2)).unwrap();
        assert_eq!((s.sy_owner[yard], s.cubes[0], s.cubes[2]), (Some(2), 6, 2));
        s.transfer(&favor(take, -4)).unwrap();
        assert_eq!((s.sy_owner[yard], s.cubes[0], s.cubes[2]), (Some(0), 2, 6));
        assert_eq!(
            s.trade_cubes(0, take),
            None,
            "it is not the Crown's any more"
        );
        s.cubes = vec![10, 1, 1];
        assert_eq!(
            s.trade_cubes(0, Trade::Cash),
            Some(1),
            "only what the Crown has left"
        );
        s.phase = Phase::Parliament;
        assert_eq!(
            s.trade_cubes(0, give),
            None,
            "the board's favors close after Revenue"
        );
        assert!(
            !s.legal_transfers(0)
                .iter()
                .any(|a| matches!(a, Action::CrownTrade { .. }))
        );
    }

    #[test]
    fn zero_crown_cubes_offer_no_zero_gain_crown_trade() {
        let mut s = crown_game(Difficulty::Normal);
        s.players[0].cash = 3;
        s.cubes = vec![4, 4, 0];
        assert_eq!(s.trade_cubes(0, Trade::Cash), None, "v18: zero cubes, no zero-gain offer");
        assert!(!s.legal_transfers(0).iter().any(|a| matches!(
            a,
            Action::CrownTrade { trade: Trade::Cash, .. }
        )));
        s.config.version = Some(17);
        assert_eq!(s.trade_cubes(0, Trade::Cash), Some(0), "legacy keeps the 0-gain trade");
        assert!(s.legal_transfers(0).iter().any(|a| matches!(
            a,
            Action::CrownTrade { trade: Trade::Cash, cubes: 0, .. }
        )));
    }

    #[test]
    fn plain_transfers_never_reach_the_crown() {
        let mut s = crown_game(Difficulty::Normal);
        s.players[0].cash = 5;
        assert!(
            s.transfer(&Action::GiveCash {
                from: 0,
                to: 2,
                amount: 1
            })
            .is_err()
        );
        assert!(s.legal_transfers(0).iter().all(|a| !matches!(
            a,
            Action::GiveCash { to: 2, .. } | Action::GiveEnterprise { to: 2, .. }
        )));
        assert!(s.legal_transfers(2).is_empty(), "the Crown gives nothing");
    }

    #[test]
    fn cubes_and_the_button_change_hands_between_the_players() {
        let mut s = crown_game(Difficulty::Normal);
        s.transfer(&Action::GiveCubes {
            from: 0,
            to: 1,
            amount: 3,
        })
        .unwrap();
        assert_eq!(s.cubes, vec![1, 7, 4]);
        assert!(
            s.transfer(&Action::GiveCubes {
                from: 0,
                to: 2,
                amount: 1
            })
            .is_err()
        );
        let (holder, other) = (s.button.unwrap(), 1 - s.button.unwrap());
        // the holder was about to choose for the Crown: the other player chooses instead
        s.decision = Decision {
            seat: Some(holder),
            kind: Kind::Shipping,
            proxy: s.crown,
        };
        assert!(
            s.transfer(&Action::GiveButton {
                from: other,
                to: holder
            })
            .is_err()
        );
        s.transfer(&Action::GiveButton {
            from: holder,
            to: other,
        })
        .unwrap();
        assert_eq!((s.button, s.decision.seat), (Some(other), Some(other)));
    }

    #[test]
    fn on_easy_a_promise_card_leaves_the_game_for_half_the_turn_in_cubes() {
        let mut s = crown_game(Difficulty::Easy);
        s.turn = 3;
        let remove = Trade::RemovePromise {
            guarantor: 0,
            kind: 1,
        };
        s.transfer(&Action::CrownTrade {
            seat: 0,
            trade: remove,
            cubes: 2,
        })
        .unwrap();
        assert_eq!((s.cubes[0], s.promises[0][1]), (6, 0));
        assert_eq!(s.trade_cubes(0, remove), None, "once");
        assert!(
            s.transfer(&Action::GivePromise {
                from: 0,
                to: 1,
                guarantor: 0,
                kind: 1
            })
            .is_err()
        );
        let normal = crown_game(Difficulty::Normal);
        assert_eq!(normal.trade_cubes(0, remove), None, "Easy only");
    }

    #[test]
    fn a_transfer_may_not_leave_the_pending_decision_without_options() {
        let mut s = game();
        s.decision = Decision {
            seat: Some(0),
            kind: Kind::FamilyBuy,
            proxy: None,
        };
        s.ctx.a = Some(Action::Family(FamAct::Share));
        let price = (0..5)
            .filter(|&i| s.exchange[i].is_none())
            .map(|i| s.share_price(0, i))
            .min()
            .unwrap();
        s.players[0].cash = price + 1;
        let give = |amount| Action::GiveCash {
            from: 0,
            to: 1,
            amount,
        };
        assert!(s.apply(0, &give(1)).is_ok());
        assert!(
            s.apply(0, &give(price + 1)).is_err(),
            "nothing left to buy the share with"
        );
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
        let roll: serde_json::Value = serde_json::from_str(s.log.last().unwrap()).unwrap();
        assert_eq!((&roll["what"], &roll["amount"]), (&serde_json::json!("fraud"), &serde_json::json!(moved)));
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

    fn clean_with_card(card: &str) -> State {
        let mut s = game();
        s.card_loc = [CardLoc::Deck; LONDON_CARDS];
        s.card_loc[data().card_ix(card)] = CardLoc::Hand(0);
        s.display.clear();
        s.bm_seen.clear();
        s.bm_win = None;
        s.ctx = Ctx::default();
        s.stack.clear();
        s
    }

    #[test]
    fn v16_windows_cover_every_phase_the_cards_name() {
        let ear = data().card_ix("the_prime_ministers_ear") as u8;
        let envoy = data().card_ix("envoy_to_the_mughals") as u8;
        let scandal = data().card_ix("scandal_on_leadenhall_street") as u8;

        // Ear: anytime on a turn before the Family phase.
        for phase in [
            Phase::TurnStart,
            Phase::LondonAttrition,
            Phase::Retire,
            Phase::Prestige,
        ] {
            let mut s = clean_with_card("the_prime_ministers_ear");
            s.phase = phase;
            let w = s.v16_phase_window().unwrap();
            assert!(s.playable(0, w).contains(&ear), "Ear in {phase:?}");
        }
        for phase in [
            Phase::Family,
            Phase::NewShares,
            Phase::Firms,
            Phase::FirmStrategy,
            Phase::Hiring,
            Phase::Operation,
            Phase::Bonuses,
            Phase::Revenue,
            Phase::Events,
            Phase::Parliament,
            Phase::Upkeep,
        ] {
            let mut s = clean_with_card("the_prime_ministers_ear");
            s.phase = phase;
            let w = s.v16_phase_window().unwrap();
            assert!(!s.playable(0, w).contains(&ear), "no Ear in {phase:?}");
        }

        // Envoy: anytime on a turn before the Events in India phase.
        for phase in [
            Phase::TurnStart,
            Phase::LondonAttrition,
            Phase::Retire,
            Phase::Prestige,
            Phase::Family,
            Phase::NewShares,
            Phase::Firms,
            Phase::FirmStrategy,
            Phase::Hiring,
            Phase::Operation,
            Phase::Bonuses,
            Phase::Revenue,
            Phase::Events,
        ] {
            let mut s = clean_with_card("envoy_to_the_mughals");
            s.phase = phase;
            let w = s.v16_phase_window().unwrap();
            assert!(s.playable(0, w).contains(&envoy), "Envoy in {phase:?}");
        }
        for phase in [Phase::Parliament, Phase::Upkeep] {
            let mut s = clean_with_card("envoy_to_the_mughals");
            s.phase = phase;
            let w = s.v16_phase_window().unwrap();
            assert!(!s.playable(0, w).contains(&envoy), "no Envoy in {phase:?}");
        }

        // Scandals: only after the Revenue phase (or when taken from the display).
        for phase in [Phase::Events, Phase::Parliament, Phase::Upkeep] {
            let mut s = clean_with_card("scandal_on_leadenhall_street");
            s.phase = phase;
            let w = s.v16_phase_window().unwrap();
            assert!(s.playable(0, w).contains(&scandal), "Scandal in {phase:?}");
        }
        for phase in [
            Phase::TurnStart,
            Phase::LondonAttrition,
            Phase::Retire,
            Phase::Prestige,
            Phase::Family,
            Phase::NewShares,
            Phase::Firms,
            Phase::FirmStrategy,
            Phase::Hiring,
            Phase::Operation,
            Phase::Bonuses,
            Phase::Revenue,
        ] {
            let mut s = clean_with_card("scandal_on_leadenhall_street");
            s.phase = phase;
            let w = s.v16_phase_window().unwrap();
            assert!(!s.playable(0, w).contains(&scandal), "no Scandal in {phase:?}");
        }

        // The vote pushed from Parliament is after Revenue; the turn-start vote is before Family.
        let mut s = clean_with_card("scandal_on_leadenhall_street");
        s.phase = Phase::Vote;
        s.stack = vec![(Phase::Parliament, Ctx::default())];
        let w = s.v16_phase_window().unwrap();
        assert!(s.playable(0, w).contains(&scandal));
        let mut s = clean_with_card("the_prime_ministers_ear");
        s.phase = Phase::Vote;
        s.stack = vec![(Phase::TurnStart, Ctx::default())];
        let w = s.v16_phase_window().unwrap();
        assert!(s.playable(0, w).contains(&ear));

        // Special China hiring during Parliament is not a turn phase before Events.
        let mut s = clean_with_card("envoy_to_the_mughals");
        s.phase = Phase::Hiring;
        s.ctx.only = Some(Office::China);
        assert!(s.v16_phase_window().is_none());
    }

    #[test]
    fn missing_phase_gates_offer_the_card_before_the_phase_decision() {
        let envoy = data().card_ix("envoy_to_the_mughals") as u8;
        let scandal = data().card_ix("scandal_on_leadenhall_street") as u8;
        for phase in [
            Phase::LondonAttrition,
            Phase::Family,
            Phase::NewShares,
            Phase::Firms,
            Phase::FirmStrategy,
            Phase::Hiring,
            Phase::Operation,
            Phase::Bonuses,
            Phase::Revenue,
            Phase::Events,
        ] {
            let mut s = clean_with_card("envoy_to_the_mughals");
            s.phase = phase;
            s.decision = Decision { seat: None, kind: Kind::Over, proxy: None };
            s.advance();
            assert_eq!(
                (s.decision.seat, s.decision.kind),
                (Some(0), Kind::BlackmailWindow),
                "Envoy offered in {phase:?}"
            );
            assert!(
                s.legal_actions().contains(&Action::Play(envoy)),
                "Envoy playable in {phase:?}"
            );
        }
        for phase in [Phase::Events, Phase::Parliament, Phase::Upkeep] {
            let mut s = clean_with_card("scandal_on_leadenhall_street");
            s.phase = phase;
            s.decision = Decision { seat: None, kind: Kind::Over, proxy: None };
            s.advance();
            assert_eq!(
                (s.decision.seat, s.decision.kind),
                (Some(0), Kind::BlackmailWindow),
                "Scandal offered in {phase:?}"
            );
            assert!(s.legal_actions().contains(&Action::Play(scandal)));
        }
    }

    #[test]
    fn declining_in_one_phase_still_offers_the_card_in_a_later_phase() {
        let mut s = clean_with_card("the_prime_ministers_ear");
        s.phase = Phase::LondonAttrition;
        assert!(s.bm_gate(BmWindow::BeforeFamily));
        assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::BlackmailWindow));
        s.do_blackmail_window(Action::Done);
        assert!(!s.bm_gate(BmWindow::BeforeFamily), "not asked twice in one phase");
        assert!(s.bm_seen.contains(&Phase::LondonAttrition));
        s.phase = Phase::Retire;
        assert!(s.bm_gate(BmWindow::BeforeFamily), "still asked later in the turn");
        assert_eq!(s.decision.kind, Kind::BlackmailWindow);
    }

    #[test]
    fn legacy_v15_saves_keep_the_old_narrower_phase_gates() {
        // New phase gates do not run: London Attrition goes straight to the Family phase pick.
        let mut s = clean_with_card("envoy_to_the_mughals");
        s.config.version = Some(15);
        s.phase = Phase::LondonAttrition;
        s.decision = Decision { seat: None, kind: Kind::Over, proxy: None };
        s.advance();
        assert_eq!(s.decision.kind, Kind::FamilyPick);
        // A scandal is not offered in Parliament under v15.
        let mut s = clean_with_card("scandal_on_leadenhall_street");
        s.config.version = Some(15);
        s.phase = Phase::Parliament;
        s.decision = Decision { seat: None, kind: Kind::Over, proxy: None };
        s.advance();
        assert_ne!(s.decision.kind, Kind::BlackmailWindow);
        // Existing windows still work for older saves.
        let mut s = clean_with_card("the_prime_ministers_ear");
        s.config.version = Some(15);
        s.phase = Phase::Retire;
        s.ctx = Ctx::default();
        s.decision = Decision { seat: None, kind: Kind::Over, proxy: None };
        s.advance();
        assert_eq!(s.decision.kind, Kind::BlackmailWindow);
        assert_eq!(s.decision.seat, Some(0));
    }
}
