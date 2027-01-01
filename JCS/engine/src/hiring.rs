//! Phase III: Hiring (rulebook "Hiring"), including the Chairman election.

use crate::action::*;
use crate::blackmail::BmWindow;
use crate::crown::Favor;
use crate::data::*;
use crate::state::*;

impl State {
    fn hirer_office(&self, o: Office) -> Option<Office> {
        match o {
            Office::Chairman => None,
            Office::President(_) => {
                if self.in_play(Office::GovernorGeneral) {
                    Some(Office::GovernorGeneral)
                } else {
                    Some(Office::Trade)
                }
            }
            Office::Governor(r) => self.regions[r as usize].ctrl.map(Office::President),
            _ => Some(Office::Chairman),
        }
    }

    pub(crate) fn writer_cands(&self, p: u8) -> Vec<Cand> {
        let mut v: Vec<Cand> = vec![];
        for &w in &self.writers[p as usize] {
            let c = Cand {
                owner: w,
                from: CandFrom::Writer(p),
            };
            if !v.contains(&c) {
                v.push(c);
            }
        }
        v
    }

    /// Candidate pool for an office, from the back of the office card.
    pub(crate) fn pool(&self, o: Office) -> Vec<Cand> {
        let mut v: Vec<Cand> = vec![];
        match o {
            Office::Trade | Office::GovernorGeneral => {
                for x in Office::all() {
                    if x == Office::Chairman || x.is_governor() || x == o {
                        continue;
                    }
                    if let Some(h) = self.holder(x) {
                        v.push(Cand {
                            owner: h,
                            from: CandFrom::Office(x),
                        });
                    }
                }
                if v.is_empty() {
                    for p in 0..3 {
                        for c in self.writer_cands(p) {
                            if !v.contains(&c) {
                                v.push(c);
                            }
                        }
                    }
                }
            }
            Office::Shipping | Office::China => {
                for p in 0..3 {
                    for c in self.writer_cands(p) {
                        if !v.contains(&c) {
                            v.push(c);
                        }
                    }
                }
            }
            Office::Military => {
                for a in 0..3u8 {
                    if let Some(c) = self.armies[a as usize].commander {
                        v.push(Cand {
                            owner: c,
                            from: CandFrom::Commander(a),
                        });
                    }
                }
                if v.is_empty() {
                    for a in 0..3u8 {
                        for &(w, _) in &self.armies[a as usize].officers {
                            let c = Cand {
                                owner: w,
                                from: CandFrom::Officer(a),
                            };
                            if !v.contains(&c) {
                                v.push(c);
                            }
                        }
                    }
                }
                if v.is_empty() {
                    for &w in &self.training {
                        let c = Cand {
                            owner: w,
                            from: CandFrom::Training,
                        };
                        if !v.contains(&c) {
                            v.push(c);
                        }
                    }
                }
            }
            Office::President(p) => {
                v.extend(self.writer_cands(p));
                for r in 0..REGIONS as u8 {
                    if self.regions[r as usize].ctrl == Some(p) {
                        if let Some(h) = self.holder(Office::Governor(r)) {
                            v.push(Cand {
                                owner: h,
                                from: CandFrom::Office(Office::Governor(r)),
                            });
                        }
                    }
                }
            }
            Office::Governor(r) => {
                if let Some(p) = self.regions[r as usize].ctrl {
                    v.extend(self.writer_cands(p));
                    for &(w, _) in &self.armies[p as usize].officers {
                        let c = Cand {
                            owner: w,
                            from: CandFrom::Officer(p),
                        };
                        if !v.contains(&c) {
                            v.push(c);
                        }
                    }
                }
            }
            Office::Chairman => {
                for &s in &self.court {
                    let c = Cand {
                        owner: s,
                        from: CandFrom::Share,
                    };
                    if !v.contains(&c) {
                        v.push(c);
                    }
                }
            }
        }
        v
    }

    /// Remove the piece a candidate stands for; returns fatigue to carry over.
    fn take_cand(&mut self, c: Cand) -> u8 {
        match c.from {
            CandFrom::Office(o) => {
                let f = self.offices[o.ix()].fatigue;
                self.vacate(o);
                f
            }
            CandFrom::Writer(p) => {
                let pos = self.writers[p as usize]
                    .iter()
                    .position(|&x| x == c.owner)
                    .unwrap();
                self.writers[p as usize].remove(pos);
                0
            }
            CandFrom::Officer(a) => {
                let pos = self.armies[a as usize]
                    .officers
                    .iter()
                    .position(|o| o.0 == c.owner)
                    .unwrap();
                self.armies[a as usize].officers.remove(pos);
                0
            }
            CandFrom::Commander(a) => {
                self.armies[a as usize].commander = None;
                0
            }
            CandFrom::Training => {
                let pos = self.training.iter().position(|&x| x == c.owner).unwrap();
                self.training.remove(pos);
                0
            }
            CandFrom::Share => {
                let pos = self.court.iter().position(|&x| x == c.owner).unwrap();
                self.court.remove(pos);
                0
            }
        }
    }

    pub(crate) fn hire(&mut self, o: Office, c: Cand) {
        let f = self.take_cand(c);
        let s = &mut self.offices[o.ix()];
        s.holder = Some(c.owner);
        s.fatigue = f;
    }

    pub(crate) fn legal_hire(&self) -> Vec<Action> {
        let o = self.ctx.office.unwrap();
        self.pool(o)
            .into_iter()
            .filter(|c| !self.ctx.rejected.contains(c))
            .map(|from| Action::Hire { from })
            .collect()
    }

    pub(crate) fn legal_hire_preference(&self) -> Vec<Action> {
        let seat = self.actor();
        let o = self.ctx.office.unwrap();
        let mut v = vec![Action::Done];
        for c in self.pool(o) {
            if c.owner == seat {
                v.push(Action::PlayHiringPreference { from: c });
            }
        }
        v
    }

    /// Players whose consent Nepotism needs for a self-hire.
    fn consent_seats(&self, o: Office, hirer: u8) -> Vec<u32> {
        let mut seats: Vec<u32> = vec![];
        for c in self.pool(o) {
            let s = c.owner;
            if s != hirer && !seats.contains(&(s as u32)) {
                seats.push(s as u32);
            }
        }
        // the Crown last: its consent costs cubes, wasted if the other player then refuses
        seats.sort_by_key(|&s| Some(s as u8) == self.crown);
        seats
    }

    pub(crate) fn do_hire(&mut self, a: Action) {
        let hirer = self.actor();
        let o = self.ctx.office.unwrap();
        let Action::Hire { from } = a else { return };
        if o != Office::Chairman && from.owner == hirer {
            let seats = self.consent_seats(o, hirer);
            if !seats.is_empty() {
                self.ctx.cand = Some(from);
                self.ctx.list = seats;
                self.ctx.k = 3;
                return;
            }
        }
        // handbook p.3: a Crown family member hired over a non-Crown one
        let others = self
            .legal_hire()
            .iter()
            .any(|h| matches!(h, Action::Hire { from } if Some(from.owner) != self.crown));
        if Some(from.owner) == self.crown && others {
            self.favor(hirer, Favor::HireCrown, 1);
        }
        self.hire(o, from);
        self.ctx.k = 0;
    }

    pub(crate) fn do_hire_preference(&mut self, a: Action) {
        let o = self.ctx.office.unwrap();
        if let Action::PlayHiringPreference { from } = a {
            let seat = self.actor();
            let c = data().card_ix("hiring_preference") as u8;
            let man = data().card_ix("man_on_the_inside") as usize;
            let has_man = (0..self.n())
                .any(|s| s != seat && self.card_loc[man] == CardLoc::Hand(s));
            if has_man && self.rules_v13() {
                self.ctx.a = Some(Action::PlayHiringPreference { from });
                self.bm_attempt = Some((c, seat, 0));
                self.bm_cancel = 0;
                return;
            }
            self.card_loc[c as usize] = CardLoc::Played(seat);
            self.hire(o, from);
            self.ctx.k = 0;
        } else {
            self.ctx.i += 1;
        }
    }

    /// The hirer may spend a "My consent for nepotism" promise held from the seat being asked.
    /// Its back text limits it to hiring an office (never a Commander or a Chairman election).
    pub(crate) fn promise_offered(&self) -> Option<u8> {
        let s = *self.ctx.list.first()? as u8;
        let hirer = self.ctx.cand?.owner;
        (!self.ctx.flag && self.promises[s as usize][0] == hirer).then_some(hirer)
    }

    pub(crate) fn do_hire_promise(&mut self, a: Action) {
        if a == Action::Yes {
            let s = self.ctx.list[0] as usize;
            // spent: the card goes back to its guarantor
            self.promises[s][0] = s as u8;
            self.consent_given();
        } else {
            self.ctx.flag = true;
        }
    }

    fn consent_given(&mut self) {
        let o = self.ctx.office.unwrap();
        self.ctx.list.remove(0);
        if self.ctx.list.is_empty() {
            let c = self.ctx.cand.take().unwrap();
            // handbook p.3 [2P]: both players were candidates and consented to the Crown
            let mut consented = self.consent_seats(o, c.owner);
            // handbook p.3 [SOLO]: consenting to the Crown's nepotism earns 2
            if self.is_solo() && Some(c.owner) == self.crown {
                self.favor(0, Favor::CrownNepotism, 2);
            }
            if Some(c.owner) == self.crown && consented.len() == 2 {
                // one cube for two players: the Button holder takes it and passes the Button
                let contested = self.cubes[c.owner as usize] == 1;
                consented.sort_by_key(|&s| Some(s as u8) != self.button);
                for s in consented {
                    self.favor(s as u8, Favor::CrownNepotism, 1);
                }
                if contested {
                    self.pass_button();
                }
            }
            self.hire(o, c);
            self.ctx.k = 0;
        }
    }

    /// v17 [SOLO] "When the Crown is Hiring": the soloist must consent to the Crown's nepotism
    /// when the Crown has 2 or more promise cubes; otherwise consent is optional.
    pub(crate) fn legal_hire_consent(&self) -> Vec<Action> {
        if self.is_solo() {
            if let (Some(crown), Some(cand)) = (self.crown, self.ctx.cand) {
                if cand.owner == crown && self.cubes[crown as usize] >= 2 {
                    return vec![Action::Yes];
                }
            }
        }
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_hire_consent(&mut self, a: Action) {
        self.ctx.flag = false;
        if a == Action::Yes {
            self.consent_given();
        } else {
            let c = self.ctx.cand.take().unwrap();
            self.ctx.rejected.push(c);
            self.ctx.list.clear();
            self.ctx.k = 2;
        }
    }

    pub(crate) fn ph_hiring(&mut self) -> bool {
        // Resume a Hiring Preference whose Man on the Inside cancellation is pending.
        if let Some(Action::PlayHiringPreference { from }) = self.ctx.a.clone() {
            if self.bm_attempt.is_some() && self.bm_window(BmWindow::Attempt) {
                return true;
            }
            let lc = data().card_ix("hiring_preference");
            let canceled = !matches!(self.card_loc[lc], CardLoc::Played(p) if p == from.owner);
            self.ctx.a = None;
            if canceled {
                if self.ctx.k == 1
                    && self.ctx.list.get(self.ctx.i as usize) == Some(&(from.owner as u32))
                {
                    self.ctx.i += 1;
                }
            } else if !self.pool(self.ctx.office.unwrap()).contains(&from) {
                // transfers made while the cancel was asked took the candidate away
                self.card_loc[lc] = CardLoc::Hand(from.owner);
            } else {
                let o = self.ctx.office.unwrap();
                self.card_loc[lc] = CardLoc::Played(from.owner);
                self.hire(o, from);
                self.ctx.k = 0;
            }
        }
        if self.ctx.only.is_none() && self.bm_gate(BmWindow::Envoy) {
            return true;
        }
        loop {
            match self.ctx.k {
                0 => {
                    // next vacant office in ascending card order
                    let last = self.ctx.n;
                    let next = Office::all()
                        .filter(|&o| self.in_play(o) && self.holder(o).is_none() && o.rank() > last)
                        .filter(|&o| self.ctx.only.is_none_or(|x| x == o))
                        .min_by_key(|o| (o.rank(), o.ix()));
                    let Some(o) = next else {
                        if self.ctx.only.is_some() {
                            return self.pop();
                        }
                        return self.go(Phase::Operation);
                    };
                    self.ctx.n = o.rank();
                    self.ctx.office = Some(o);
                    self.ctx.rejected.clear();
                    self.ctx.offer = None;
                    if o == Office::Chairman {
                        if self.court.is_empty() {
                            let f = self.chair_marker_seat.unwrap_or(self.pm);
                            if self.take_piece(f) {
                                self.offices[0].holder = Some(f);
                            }
                            self.chair_marker_seat = self.chairman().or(self.chair_marker_seat);
                            continue;
                        }
                        self.ctx.k = 10;
                        self.ctx.list = self
                            .clockwise(self.chair_seat())
                            .into_iter()
                            .map(|s| s as u32)
                            .collect();
                        self.ctx.amounts = vec![0; self.players.len()];
                        self.ctx.supporters.clear();
                        self.ctx.i = 0;
                        continue;
                    }
                    let hirer = self.hirer_office(o).and_then(|h| self.holder(h));
                    if hirer.is_none() || self.pool(o).is_empty() {
                        continue;
                    }
                    // Hiring Preference: candidates may force the choice.
                    let seats: Vec<u32> = self
                        .clockwise(hirer.unwrap())
                        .into_iter()
                        .filter(|&s| {
                            self.card_in_hand(s, "hiring_preference")
                                && self.pool(o).iter().any(|c| c.owner == s)
                        })
                        .map(|s| s as u32)
                        .collect();
                    self.ctx.list = seats;
                    self.ctx.i = 0;
                    self.ctx.k = 1;
                }
                1 => {
                    let o = self.ctx.office.unwrap();
                    if self.ctx.i < self.ctx.list.len() {
                        let s = self.ctx.list[self.ctx.i] as u8;
                        self.decide(s, Kind::HirePreference);
                        return true;
                    }
                    self.ctx.k = 2;
                    let _ = o;
                }
                2 => {
                    let o = self.ctx.office.unwrap();
                    let hirer = self.hirer_office(o).and_then(|h| self.holder(h)).unwrap();
                    if self.legal_hire_for(o).is_empty() {
                        self.ctx.k = 0;
                        continue;
                    }
                    self.decide(hirer, Kind::Hire);
                    return true;
                }
                3 => {
                    if let Some(hirer) = self.promise_offered() {
                        self.decide(hirer, Kind::HirePromise);
                        return true;
                    }
                    let s = self.ctx.list[0] as u8;
                    self.decide(s, Kind::HireConsent);
                    return true;
                }
                // Chairman election: players with shares declare support.
                10 => {
                    let total = self.court.len() as u32;
                    // a candidate may have given away their last Court share since declaring support
                    let win = (0..self.n()).find(|&c| {
                        self.court.contains(&c) && self.ctx.amounts[c as usize] * 2 > total
                    });
                    // rulebook: "As soon as a candidate has the required number of supporting
                    // Company shares, the election is over"
                    let settled = win.is_some() && self.rules_v21();
                    // a seat without a share waits behind the others: a trade may bring it one
                    let votes = |&k: &usize| self.shares_of(self.ctx.list[k] as u8) > 0;
                    let next = (self.ctx.i..self.ctx.list.len()).find(votes);
                    if let Some(k) = next.filter(|_| !settled) {
                        let voter = self.ctx.list.remove(k);
                        self.ctx.list.insert(self.ctx.i, voter);
                        self.decide(voter as u8, Kind::ChairmanSupport);
                        return true;
                    }
                    // the count is over: shares may change hands again (support_declared)
                    self.ctx.i = self.ctx.list.len();
                    match win {
                        Some(c) => {
                            let by = if self.rules_v15() && Some(c) == self.crown {
                                self.elect_crown_payer(total)
                            } else {
                                (0..self.n()).find(|&s| {
                                    2 * self.court.iter().filter(|&&x| x == s).count() as u32
                                        > total
                                })
                            };
                            self.elect(c, by);
                        }
                        None => {
                            let f = self.chair_seat();
                            self.decide(f, Kind::ChairmanPick);
                            return true;
                        }
                    }
                    self.ctx.k = 0;
                }
                _ => {
                    self.ctx.k = 0;
                }
            }
        }
    }

    fn legal_hire_for(&self, o: Office) -> Vec<Cand> {
        self.pool(o)
            .into_iter()
            .filter(|c| !self.ctx.rejected.contains(c))
            .collect()
    }

    /// Who earned the "elect the Crown" favour: a player with a Court majority, or a former
    /// Chairman with exactly half the shares, who actually backed the Crown in the support step.
    fn elect_crown_payer(&self, total: u32) -> Option<u8> {
        let mut supported = vec![];
        for &(seat, candidate) in &self.ctx.supporters {
            if Some(candidate) == self.crown && Some(seat) != self.crown && !supported.contains(&seat)
            {
                supported.push(seat);
            }
        }
        if supported.is_empty() {
            // Older tests/positions can preset support totals without recorded voters.
            return (0..self.n()).find(|&s| {
                2 * self.court.iter().filter(|&&x| x == s).count() as u32 > total
            });
        }
        supported.into_iter().find(|&s| {
            let held = self.court.iter().filter(|&&x| x == s).count() as u32;
            2 * held > total || (2 * held == total && self.chair_seat() == s)
        })
    }

    /// `by`: the player whose Court majority, or pick as former Chairman, decided it.
    fn elect(&mut self, c: u8, by: Option<u8>) {
        if let Some(by) = by.filter(|_| Some(c) == self.crown) {
            // handbook p.3: +3 for electing the Crown, +6 under Deregulation
            self.favor(by, Favor::ElectCrown, if self.deregulated { 2 } else { 1 });
        }
        let pos = self.court.iter().position(|&x| x == c).unwrap();
        self.court.remove(pos);
        self.offices[0].holder = Some(c);
        self.offices[0].fatigue = 0;
        self.chair_marker_seat = Some(c);
        // share by share, as declared; empty when the former Chairman's pick decided alone
        self.note(serde_json::json!({"note": "elected", "seat": c, "votes": self.ctx.amounts}));
    }

    pub(crate) fn legal_chairman_support(&self) -> Vec<Action> {
        // each Seat backs one share, so a voter may split shares between candidates; Done keeps the rest
        let mut v: Vec<Action> = (0..self.n())
            .filter(|&c| self.shares_of(c) > 0)
            .map(Action::Seat)
            .collect();
        v.push(Action::Done);
        v
    }

    pub(crate) fn do_chairman_support(&mut self, a: Action) {
        let seat = self.actor();
        if let Action::Seat(c) = a {
            let left = self.shares_of(seat) - self.ctx.cur;
            // a player backs share by share; the Crown, with all it did not sell (PaidFavor)
            let backing = if Some(seat) == self.crown {
                left
            } else {
                left.min(1)
            };
            self.ctx.amounts[c as usize] += backing;
            if backing > 0 {
                self.ctx.supporters.push((seat, c));
            }
            self.ctx.cur += backing;
            if backing < left {
                return;
            }
        }
        self.ctx.i += 1;
        self.ctx.cur = 0;
    }

    /// `seat` has declared support in the running Chairman election: a share it gave away now
    /// could be counted again by its new owner.
    pub(crate) fn support_declared(&self, seat: u8) -> bool {
        let voters = &self.ctx.list;
        let voted = self.ctx.i + (self.ctx.cur > 0) as usize;
        self.phase == Phase::Hiring
            && self.ctx.k == 10
            && self.ctx.i < voters.len()
            && voters[..voted].contains(&(seat as u32))
    }

    pub(crate) fn legal_chairman_pick(&self) -> Vec<Action> {
        (0..self.n())
            .filter(|&c| self.court.contains(&c))
            .map(Action::Seat)
            .collect()
    }

    pub(crate) fn do_chairman_pick(&mut self, a: Action) {
        if let Action::Seat(c) = a {
            // handbook p.3: the former Chairman earns the favor only with at least half the shares
            let by = self.actor();
            let held = self.court.iter().filter(|&&x| x == by).count();
            self.elect(c, (2 * held >= self.court.len()).then_some(by));
        }
        self.ctx.k = 0;
    }
}

#[cfg(test)]
mod v15_tests {
    use super::*;

    fn crown_election() -> State {
        let mut s = State::new(Config {
            players: 2,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        s.phase = Phase::Hiring;
        s.court = vec![0, 0, 2, 2];
        s.cubes = vec![4, 4, 4];
        s.chair_marker_seat = Some(0);
        s.ctx = Ctx { amounts: vec![0; 3], ..Ctx::default() };
        s
    }

    #[test]
    fn a_former_chairman_with_equal_shares_earns_the_favour_for_electing_the_crown() {
        let mut s = crown_election();
        // Seat 0 is the former Chairman with exactly half the shares and backs the Crown.
        s.decision = Decision { seat: Some(0), kind: Kind::ChairmanSupport, proxy: None };
        s.do_chairman_support(Action::Seat(2));
        assert_eq!(s.ctx.supporters, vec![(0, 2)]);
        let by = s.elect_crown_payer(4);
        assert_eq!(by, Some(0));
        s.elect(2, by);
        assert_eq!(s.cubes[0], 7, "+3 from the Crown");
        assert_eq!(s.chairman(), Some(2));

        // Equality alone, when not the former Chairman, earns nothing.
        let mut s = crown_election();
        s.chair_marker_seat = Some(1);
        s.ctx.supporters = vec![(0, 2)];
        assert_eq!(s.elect_crown_payer(4), None);
    }
}
