//! Phase IV: Company Operation. Chairman, Trade, Shipping, Military and China.
//! Presidencies are in `presidency.rs`.

use crate::action::*;
use crate::blackmail::BmWindow;
use crate::crown::{Favor, FavorStep};
use crate::data::*;
use crate::state::*;

/// Handbook p.4: what a player Chairman allocates to a Crown office for each cube, by climate.
const ALLOCATE_FAVOR: [u32; 5] = [3, 4, 4, 4, 5];
/// Company treasuries the Chairman allocates to, in ribbon order. Military Affairs has none.
const ALLOCATION_OFFICES: [usize; 5] = [1, 2, 4, 5, 6];
const LEGACY_ALLOCATION_OFFICES: [usize; 6] = [1, 2, 3, 4, 5, 6];

impl State {
    pub(crate) fn op_next(&mut self) {
        let i = self.ctx.i + 1;
        self.ctx = Ctx::default();
        self.ctx.i = i;
    }

    /// Run the post-office windows, then move on.
    pub(crate) fn op_done(&mut self, o: Office) {
        let i = self.ctx.i;
        self.ctx = Ctx::default();
        self.ctx.i = i;
        self.ctx.j = 90;
        self.ctx.office = Some(o);
    }

    pub(crate) fn ph_operation(&mut self) -> bool {
        loop {
            // a sub-phase (China hiring) was pushed: let `advance` run it
            if self.phase != Phase::Operation {
                return false;
            }
            if self.bm_gate(BmWindow::Envoy) {
                return true;
            }
            if self.pending_roll.is_some() {
                if self.finish_check() {
                    return true;
                }
                continue;
            }
            let step = self.ctx.i;
            if self.ctx.j == 90 || self.ctx.j == 91 || self.ctx.j == 92 {
                if self.op_post() {
                    return true;
                }
                continue;
            }
            let waiting = match step {
                0 => self.op_chairman(),
                1 => self.op_trade(),
                2 => self.op_shipping(),
                3 => self.op_military(),
                4..=6 => self.op_presidency(step as u8 - 4),
                7 => self.op_china(),
                _ => return self.go(Phase::Bonuses),
            };
            if waiting {
                return true;
            }
        }
    }

    /// Board of Control and Military Oversight windows after an office has acted.
    fn op_post(&mut self) -> bool {
        let o = self.ctx.office;
        if self.ctx.j == 90 {
            if let Some(o) = o {
                if let Some((i, holder)) = self.claimable_bonus(o) {
                    self.ctx.cur = i as u32;
                    self.decide(holder, Kind::BonusPromise);
                    return true;
                }
                if self.law_on("board_of_control")
                    && !self.boc_used
                    && !self.boc_targets(o).is_empty()
                {
                    self.decide(self.pm, Kind::BoardOfControl);
                    return true;
                }
            }
            self.ctx.j = 91;
        }
        if self.ctx.j == 91 {
            if o == Some(Office::Military) && self.law_on("military_oversight") {
                self.ctx.j = 92;
                self.ctx.k = 0;
            }
        }
        if self.ctx.j == 92 {
            if self.ctx.k == 0 && (0..3).any(|a| self.armies[a].commander.is_some()) {
                self.decide(self.pm, Kind::MilitaryOversight);
                return true;
            }
            if self.ctx.k == 1 {
                self.decide(self.pm, Kind::OversightAppoint);
                return true;
            }
            if self.ctx.k == 2 {
                if let Some(&s) = self.ctx.list.first() {
                    self.decide(s as u8, Kind::OversightConsent);
                    return true;
                }
                self.make_commander(self.ctx.target as usize, self.pm);
                self.op_next();
                return false;
            }
        }
        self.op_next();
        false
    }

    /// A bonus earned by an office that just acted (a Presidency includes its Governors) whose
    /// guarantor's "take my officeholder's bonus" promise is held: (log index, holder).
    fn claimable_bonus(&self, o: Office) -> Option<(usize, u8)> {
        let acted = |ix: u8| {
            let b = Office::from_ix(ix as usize);
            b == o
                || matches!((o, b), (Office::President(p), Office::Governor(r))
                    if self.regions[r as usize].ctrl == Some(p))
        };
        self.bonus_log
            .iter()
            .enumerate()
            .find_map(|(i, &(ix, seat, n))| {
                let holder = self.promises[seat as usize][3];
                // a Governor removed this turn leaves no bonus to take
                (n > 0
                    && acted(ix)
                    && holder != seat
                    && self.holder(Office::from_ix(ix as usize)) == Some(seat))
                .then_some((i, holder))
            })
    }

    pub(crate) fn do_bonus_promise(&mut self, a: Action) {
        let (_, seat, n) = self.bonus_log[self.ctx.cur as usize];
        self.bonus_log[self.ctx.cur as usize].2 = 0;
        if a == Action::Yes {
            let holder = self.promises[seat as usize][3];
            let amt = n.min(self.players[seat as usize].cash);
            self.players[seat as usize].cash -= amt;
            self.gain(holder, amt);
            self.promises[seat as usize][3] = seat;
        }
    }

    /// Officeholders that just acted: the office itself, and for a Presidency its Commander and Governors.
    pub(crate) fn boc_targets(&self, o: Office) -> Vec<Action> {
        let mut v = vec![];
        if o != Office::Chairman && self.holder(o).is_some() {
            v.push(Action::Office(o));
        }
        if let Office::President(p) = o {
            for r in 0..REGIONS as u8 {
                if self.regions[r as usize].ctrl == Some(p)
                    && self.holder(Office::Governor(r)).is_some()
                {
                    v.push(Action::Office(Office::Governor(r)));
                }
            }
            if !self.rules_v15() && self.armies[p as usize].commander.is_some() {
                v.push(Action::Army(p));
            }
        }
        v
    }

    pub(crate) fn legal_board_of_control(&self) -> Vec<Action> {
        let mut v = vec![Action::No];
        v.extend(self.boc_targets(self.ctx.office.unwrap()));
        v
    }

    pub(crate) fn do_board_of_control(&mut self, a: Action) {
        match a {
            Action::Office(o) => self.vacate(o),
            // Legacy saves could still have a Commander target; v15 only removes officeholders.
            Action::Army(p) if !self.rules_v15() => self.armies[p as usize].commander = None,
            _ => {}
        }
        self.boc_used |= a != Action::No;
        self.ctx.j = 91;
    }

    pub(crate) fn legal_military_oversight(&self) -> Vec<Action> {
        let mut v = vec![Action::Done];
        for a in 0..3u8 {
            if self.armies[a as usize].commander.is_some() {
                v.push(Action::Army(a));
            }
        }
        v
    }

    pub(crate) fn do_military_oversight(&mut self, a: Action) {
        if let Action::Army(army) = a {
            // Demote the Commander to an officer, then appoint from the officers there.
            let c = self.armies[army as usize].commander.take().unwrap();
            self.armies[army as usize].officers.push((c, false));
            self.ctx.target = army;
            self.ctx.k = 1;
        } else {
            self.op_next();
        }
    }

    pub(crate) fn legal_oversight_appoint(&self) -> Vec<Action> {
        let a = self.ctx.target as usize;
        let mut seats: Vec<u8> = self.armies[a].officers.iter().map(|o| o.0).collect();
        seats.sort();
        seats.dedup();
        // a refused Nepotism appointment cannot be repeated
        seats.retain(|&s| !(self.ctx.flag && s == self.pm));
        seats.into_iter().map(Action::Seat).collect()
    }

    pub(crate) fn do_oversight_appoint(&mut self, a: Action) {
        let Action::Seat(s) = a else {
            return self.op_next();
        };
        let army = self.ctx.target as usize;
        // Nepotism: the Prime Minister's own family needs every other officer owner's consent
        let mut others: Vec<u32> = self.armies[army]
            .officers
            .iter()
            .map(|o| o.0 as u32)
            .filter(|&o| o != s as u32)
            .collect();
        others.sort();
        others.dedup();
        if s == self.pm && !others.is_empty() {
            // the seats still to consent; ctx.i is the office being operated
            self.ctx.list = others;
            self.ctx.k = 2;
        } else {
            self.make_commander(army, s);
            self.op_next();
        }
    }

    pub(crate) fn do_oversight_consent(&mut self, a: Action) {
        if a == Action::Yes {
            self.ctx.list.remove(0);
        } else {
            self.ctx.flag = true;
            self.ctx.k = 1;
        }
    }

    // ------------------------------------------------------------ Chairman

    fn op_chairman(&mut self) -> bool {
        let Some(ch) = self.chairman() else {
            self.op_next();
            return false;
        };
        match self.ctx.j {
            0 => {
                // Handbook "Set Climate": a Crown Chairman flips a new AI card before acting
                if self.crown == Some(ch) {
                    self.flip_ai_card();
                }
                self.favor(ch, Favor::Chairman, 1);
                self.ctx.j = if self.debt < DEBT_MAX { 3 } else { 2 };
                false
            }
            // apart from the card flip: asked again after each favor players buy or pass on
            3 => {
                self.decide(ch, Kind::ChairmanDebt);
                true
            }
            1 => {
                // Further advances need the consent of a majority of Company shares.
                if self.debt >= DEBT_MAX {
                    self.ctx.j = 2;
                    return false;
                }
                if self.ctx.list.is_empty() && !self.ctx.flag {
                    self.decide(ch, Kind::DebtConsent);
                    return true;
                }
                if let Some(&s) = self.ctx.list.first() {
                    self.decide(s as u8, Kind::DebtConsent);
                    return true;
                }
                // the poll is over
                let total = self.total_shares();
                if self.ctx.k * 2 > total {
                    self.debt += 1;
                    self.balance += 5;
                    // counts the advances, so the Crown's consent knows the first one above 3
                    self.ctx.pool += 1;
                }
                self.ctx.flag = false;
                self.ctx.k = 0;
                if self.ctx.flag2 {
                    self.ctx.flag2 = false;
                    self.ctx.j = 2;
                }
                false
            }
            2 => {
                let offices = self.allocation_offices();
                if self.balance > 0 && self.crown == Some(ch) {
                    if self.crown_allocate() {
                        return true;
                    }
                }
                if self.balance <= 0 {
                    self.chairman_done();
                    return false;
                }
                if self.ctx.n as usize >= offices.len() - 1 {
                    // the last treasury takes whatever is left
                    self.allocate(offices[offices.len() - 1], self.balance as u32);
                    self.chairman_done();
                    return false;
                }
                self.ctx.office = Some(Office::from_ix(offices[self.ctx.n as usize]));
                self.decide(ch, Kind::ChairmanAllocate);
                true
            }
            _ => {
                self.chairman_done();
                false
            }
        }
    }

    /// Handbook "Set Climate": after a player Chairman has acted, flip a new AI card.
    fn chairman_done(&mut self) {
        if self.crown.is_some() && self.chairman() != self.crown {
            self.flip_ai_card();
        }
        self.op_done(Office::Chairman);
    }

    pub(crate) fn legal_chairman_debt(&self) -> Vec<Action> {
        let room = (DEBT_MAX - self.debt) as u32;
        (0..=room.min(3)).map(Action::Amount).collect()
    }

    pub(crate) fn do_chairman_debt(&mut self, a: Action) {
        if let Action::Amount(n) = a {
            self.debt += n as u8;
            self.balance += 5 * n as i32;
            self.ctx.pool = n;
            self.ctx.j = if n == 3 { 1 } else { 2 };
        }
    }

    pub(crate) fn legal_debt_consent(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_debt_consent(&mut self, a: Action) {
        let ch = self.chairman().unwrap();
        if self.ctx.list.is_empty() && !self.ctx.flag {
            // the Chairman proposes (or stops)
            if a == Action::Yes {
                self.ctx.cur = self.ctx.cur.saturating_sub(1); // a Crown Chairman's bought requests
                self.start_debt_poll(ch);
            } else {
                self.ctx.j = 2;
            }
            return;
        }
        let s = self.ctx.list.remove(0) as u8;
        if self.rules_v18() {
            if a == Action::Yes && !self.ctx.debt_yes.contains(&(s as u32)) {
                self.ctx.debt_yes.push(s as u32);
            }
            // count the shares currently held by the Chairman and Yes voters once each
            let mut seats: Vec<u8> = vec![ch];
            seats.extend(self.ctx.debt_yes.iter().map(|&s| s as u8));
            seats.sort();
            seats.dedup();
            self.ctx.k = seats.into_iter().map(|x| self.shares_of(x)).sum();
        } else if a == Action::Yes {
            self.ctx.k += self.shares_of(s);
        }
        self.settle_debt_poll();
    }

    /// Ask the shareholders for one more Debt advance; the Chairman's own shares agree.
    fn start_debt_poll(&mut self, chairman: u8) {
        self.ctx.flag = true;
        self.ctx.debt_yes.clear();
        self.ctx.k = self.shares_of(chairman);
        self.ctx.list = (0..self.n())
            .filter(|&s| s != chairman && self.shares_of(s) > 0)
            .map(|s| s as u32)
            .collect();
        self.settle_debt_poll();
    }

    /// Once a majority agrees, nobody else needs to be asked.
    fn settle_debt_poll(&mut self) {
        if self.rules_v21() && self.ctx.k * 2 > self.total_shares() {
            self.ctx.list.clear();
        }
    }

    pub(crate) fn legal_allocate(&self) -> Vec<Action> {
        let mut v: Vec<Action> = (0..=self.balance.max(0) as u32)
            .map(Action::Amount)
            .collect();
        // rulebook: "increase Debt as they allocate"; beyond three steps a majority must consent
        if self.debt < DEBT_MAX {
            v.push(Action::TakeDebt);
        }
        v
    }

    pub(crate) fn do_allocate(&mut self, a: Action) {
        if a == Action::TakeDebt {
            if self.ctx.pool < 3 {
                self.debt += 1;
                self.balance += 5;
                self.ctx.pool += 1;
            } else {
                // a consent poll, then back to allocating
                self.ctx.flag2 = true;
                self.start_debt_poll(self.chairman().unwrap());
                self.ctx.j = 1;
            }
        }
        if let Action::Amount(n) = a {
            let offices = self.allocation_offices();
            let idx = self.ctx.n as usize;
            self.allocate(offices[idx], n);
            self.ctx.n += 1;
        }
    }

    pub(crate) fn allocation_offices(&self) -> &'static [usize] {
        if self.config.legacy_treasury {
            &LEGACY_ALLOCATION_OFFICES
        } else {
            &ALLOCATION_OFFICES
        }
    }

    /// The Chairman moves `n` from the Company Balance to the treasury at `ix`.
    pub(crate) fn allocate(&mut self, ix: usize, n: u32) {
        self.treasury[ix] += n;
        self.balance -= n as i32;
        let office = match Office::from_ix(ix) {
            Office::Trade => self.trade_office().unwrap(),
            o => o,
        };
        if self.crown_holds(office) {
            let times = n / ALLOCATE_FAVOR[self.climate as usize];
            self.favor(self.chairman().unwrap(), Favor::MoneyToCrown, times as u8);
        }
    }

    // ------------------------------------------------------------ Director of Trade / Governor General

    fn trade_office(&self) -> Option<Office> {
        if self.in_play(Office::GovernorGeneral) {
            Some(Office::GovernorGeneral)
        } else {
            Some(Office::Trade)
        }
    }

    fn op_trade(&mut self) -> bool {
        let o = self.trade_office().unwrap();
        let Some(h) = self.holder(o) else {
            self.op_next();
            return false;
        };
        if o == Office::GovernorGeneral {
            return self.op_governor_general(h);
        }
        match self.ctx.j {
            0 => {
                if self.envoy_possible() && self.treasury[1] > 0 {
                    self.decide(h, Kind::Envoy);
                    return true;
                }
                self.ctx.j = 2;
                false
            }
            1 => {
                self.decide(h, Kind::EnvoyChoose);
                true
            }
            2 => {
                if self.crown == Some(h) && self.crown_transfers(Kind::EnvoyMove) {
                    return true;
                }
                if self.ctx.k < 2 && !self.legal_envoy_moves().is_empty() {
                    self.decide(h, Kind::EnvoyMove);
                    return true;
                }
                if self.presidencies_even() {
                    self.favor(h, Favor::EvenPresidencies, 1);
                }
                self.op_done(o);
                false
            }
            // the Special Envoy may be taken again after China is created
            20 => self.hire_now(Office::China, 0),
            _ => {
                self.op_done(o);
                false
            }
        }
    }

    /// Handbook p.6: no Presidency has 2 or more ships, or writers, than any other.
    fn presidencies_even(&self) -> bool {
        let even = |count: &dyn Fn(u8) -> u32| {
            let counts = [0, 1, 2].map(count);
            counts.iter().max().unwrap() - counts.iter().min().unwrap() < 2
        };
        even(&|p| self.ships_in_zone(p)) && even(&|p| self.writers[p as usize].len() as u32)
    }

    /// Run the hiring machinery for one office now (China, created mid-turn). Returns to stage `ret`.
    pub(crate) fn hire_now(&mut self, o: Office, ret: usize) -> bool {
        self.ctx.j = ret;
        if self.holder(o).is_none() && !self.pool(o).is_empty() && self.chairman().is_some() {
            self.push(Phase::Hiring);
            self.ctx.only = Some(o);
            self.ctx.n = o.rank() - 1;
        }
        false
    }

    pub(crate) fn closed_orders_outside_company(&self) -> Vec<usize> {
        (0..ORDERS)
            .filter(|&o| {
                self.orders[o].closed
                    && self.regions[data().orders[o].region as usize]
                        .ctrl
                        .is_none()
            })
            .collect()
    }

    /// Sea zones ships may be sent to: China counts only while its office is in play.
    pub(crate) fn open_zones(&self) -> impl Iterator<Item = u8> + '_ {
        (0..ZONES as u8).filter(|&z| z != CHINA || self.in_play(Office::China))
    }

    fn envoy_possible(&self) -> bool {
        !self.in_play(Office::China) || !self.closed_orders_outside_company().is_empty()
    }

    pub(crate) fn legal_envoy(&self) -> Vec<Action> {
        let mut v = vec![Action::Done];
        for n in 1..=self.treasury[1] {
            v.push(Action::Amount(n));
        }
        v
    }

    pub(crate) fn do_envoy(&mut self, a: Action) {
        let o = self.trade_office().unwrap();
        match a {
            Action::Amount(n) => {
                self.treasury[1] -= n;
                let r = self.roll_check_for(n, "envoy", Some(o.ix()));
                match r.kind {
                    crate::flow::Chk::Success => self.ctx.j = 1,
                    crate::flow::Chk::Failure => {}
                    crate::flow::Chk::Catastrophe => {
                        self.dismiss(o);
                        self.op_done(o);
                    }
                }
            }
            _ => self.ctx.j = 2,
        }
    }

    pub(crate) fn legal_envoy_choose(&self) -> Vec<Action> {
        let mut v = vec![];
        if !self.in_play(Office::China) {
            v.push(Action::Office(Office::China));
        }
        let closed = self.closed_orders_outside_company();
        // handbook p.6: the Crown opens trade with China only as a favor
        if closed.is_empty() && self.crown_holds(Office::Trade) {
            v.push(Action::Done);
        }
        for o in closed {
            v.push(Action::Order(o as u8));
        }
        v
    }

    pub(crate) fn do_envoy_choose(&mut self, a: Action) {
        match a {
            Action::Office(Office::China) => {
                self.offices[Office::China.ix()].in_play = true;
                self.ctx.j = 20;
            }
            Action::Order(o) => {
                self.orders[o as usize].closed = false;
                self.ctx.j = 0;
                // handbook p.6: the home region of a Crown Presidency that has a Crown writer
                let region = data().orders[o as usize].region;
                let home_of = (0..3).find(|&p| PRES_REGION[p as usize] == region);
                if home_of.is_some_and(|p| self.crown_presides(p) && self.crown_writers(p) > 0) {
                    self.favor(self.holder(Office::Trade).unwrap(), Favor::EnvoyOrder, 1);
                }
            }
            _ => self.ctx.j = 0,
        }
        // Transfers come once the Envoy actions are over; a success may be repeated.
    }

    /// Movable writers and ships (rulebook "Special Envoy": two transfers).
    pub(crate) fn legal_envoy_moves(&self) -> Vec<Action> {
        let mut v = vec![];
        for from in 0..3u8 {
            let mut seen = vec![];
            for &w in &self.writers[from as usize] {
                if seen.contains(&w) {
                    continue;
                }
                seen.push(w);
                for to in 0..3u8 {
                    if to != from {
                        v.push(Action::Move {
                            piece: Piece::Writer(w),
                            from,
                            to,
                        });
                    }
                }
            }
        }
        for from in 0..ZONES as u8 {
            for to in self.open_zones() {
                if to == from {
                    continue;
                }
                for (i, s) in self.ships.iter().enumerate() {
                    if s.loc == ShipLoc::Zone(from) {
                        v.push(Action::Move {
                            piece: Piece::Ship(i as u8),
                            from,
                            to,
                        });
                    }
                }
                if self.company_ships[from as usize] > 0 {
                    v.push(Action::Move {
                        piece: Piece::CompanyShip,
                        from,
                        to,
                    });
                }
                if self.extra_ships[from as usize] > 0 {
                    v.push(Action::Move {
                        piece: Piece::ExtraShip,
                        from,
                        to,
                    });
                }
            }
        }
        v
    }

    pub(crate) fn legal_envoy_move(&self) -> Vec<Action> {
        let mut v = vec![Action::Done];
        v.extend(self.legal_envoy_moves());
        v
    }

    pub(crate) fn do_envoy_move(&mut self, a: Action) {
        if let Action::Move { piece, from, to } = a {
            match piece {
                Piece::Writer(w) => {
                    let pos = self.writers[from as usize]
                        .iter()
                        .position(|&x| x == w)
                        .unwrap();
                    self.writers[from as usize].remove(pos);
                    self.writers[to as usize].push(w);
                }
                Piece::Ship(i) => self.ships[i as usize].loc = ShipLoc::Zone(to),
                Piece::CompanyShip => {
                    self.company_ships[from as usize] -= 1;
                    self.company_ships[to as usize] += 1;
                }
                Piece::ExtraShip => {
                    self.extra_ships[from as usize] -= 1;
                    self.extra_ships[to as usize] += 1;
                }
                _ => {}
            }
            self.ctx.k += 1;
        } else {
            self.ctx.k = 2;
        }
    }

    // ------------------------------------------------------------ Governor General

    fn op_governor_general(&mut self, h: u8) -> bool {
        let o = Office::GovernorGeneral;
        if self.ctx.j == 0 {
            let income = 3 * self.company_regions().len();
            self.balance += income as i32;
            self.note(serde_json::json!({"note": "governorIncome", "amount": income}));
            self.ctx.j = 1;
        }
        match self.ctx.j {
            1 => {
                if !self.governed && self.treasury[1] > 0 && !self.company_regions().is_empty() {
                    self.decide(h, Kind::GovernSpend);
                    return true;
                }
                self.op_done(o);
                false
            }
            2 => {
                // one option per Company-controlled region
                if self.ctx.k < self.company_regions().len() as u32 {
                    self.decide(h, Kind::GovernChoose);
                    return true;
                }
                self.ctx.j = 1;
                false
            }
            3 => {
                self.decide(h, Kind::GovernRegion);
                true
            }
            _ => {
                self.op_done(o);
                false
            }
        }
    }

    /// Company regions that have not yet had unrest from a Tax this turn.
    fn tax_regions(&self) -> Vec<u8> {
        self.company_regions()
            .into_iter()
            .filter(|r| !self.ctx.list.contains(&(*r as u32)))
            .collect()
    }

    pub(crate) fn legal_govern_region(&self) -> Vec<Action> {
        self.tax_regions().into_iter().map(Action::Region).collect()
    }

    pub(crate) fn do_govern_region(&mut self, a: Action) {
        if let Action::Region(r) = a {
            self.ctx.list.push(r as u32);
            self.regions[r as usize].unrest += 1;
        }
        self.ctx.j = 2;
    }

    pub(crate) fn legal_govern_spend(&self) -> Vec<Action> {
        let mut v = vec![Action::Done];
        for n in 1..=self.treasury[1] {
            v.push(Action::Amount(n));
        }
        v
    }

    pub(crate) fn do_govern_spend(&mut self, a: Action) {
        let o = Office::GovernorGeneral;
        let Action::Amount(n) = a else {
            self.op_done(o);
            return;
        };
        self.treasury[1] -= n;
        let mut min = 7;
        let mut sixes = 0;
        let mut faces = vec![];
        for _ in 0..n {
            let d = self.die();
            faces.push(d);
            min = min.min(d);
            sixes += (d == 6) as u32;
        }
        let kind = match min {
            1 | 2 => crate::flow::Chk::Success,
            3 | 4 => crate::flow::Chk::Failure,
            _ => crate::flow::Chk::Catastrophe,
        };
        // Not roll_check: this check also counts sixes (unrest).
        self.note(serde_json::json!({"dice": faces, "result": kind, "what": "governorGeneral"}));
        for r in self.company_regions() {
            self.regions[r as usize].unrest += sixes as u8;
        }
        let zam = if self.law_on("zamindar_taxes") { 2 } else { 1 };
        match min {
            1 | 2 => {
                self.governed = true;
                let regions = self.company_regions().len() as u32;
                let h = self.holder(o).unwrap();
                self.bonus(o, h, regions + if zam == 2 { 3 } else { 0 });
                self.ctx.j = 2;
                self.ctx.k = 0;
                self.ctx.list.clear();
            }
            3 | 4 => {
                for r in self.company_regions() {
                    self.regions[r as usize].unrest += zam;
                }
            }
            _ => {
                for r in self.company_regions() {
                    self.regions[r as usize].unrest += zam;
                }
                self.dismiss(o);
                self.op_done(o);
            }
        }
    }

    pub(crate) fn legal_govern_choose(&self) -> Vec<Action> {
        let mut v = vec![];
        if self.total_ship_pieces() < SHIP_PIECES {
            for z in self.open_zones() {
                v.push(Action::Zone(z));
            }
        }
        if self.regiments_in_play() < REGIMENTS as u32 {
            for a in 0..3u8 {
                v.push(Action::Army(a));
            }
        }
        // Tax: £2 to the Balance or a Company treasury other than the Governor General's own,
        // then an unrest in a Company region not yet used this turn.
        let free = self
            .company_regions()
            .iter()
            .any(|r| !self.ctx.list.contains(&(*r as u32)));
        if free {
            v.push(Action::Tax { to_company: true });
            let mut treasuries = vec![Office::Shipping];
            if !self.rules_v13() {
                treasuries.push(Office::Military);
            }
            treasuries.extend([
                Office::President(0),
                Office::President(1),
                Office::President(2),
            ]);
            for o in treasuries {
                v.push(Action::Office(o));
            }
        }
        v
    }

    pub(crate) fn do_govern_choose(&mut self, a: Action) {
        let gg = self.holder(Office::GovernorGeneral);
        match a {
            Action::Zone(z) => {
                self.company_ships[z as usize] += 1;
                if z < CHINA && self.crown_presides(z) {
                    self.favor(gg.unwrap(), Favor::ShipToCrown, 1);
                }
            }
            Action::Army(x) => {
                self.armies[x as usize].regiments += 1;
                self.foundry_bonus();
                if self.crown_presides(x) {
                    self.favor(gg.unwrap(), Favor::RegimentToCrown, 1);
                }
            }
            Action::Tax { .. } | Action::Office(_) => {
                match a {
                    Action::Office(o) => {
                        self.treasury[o.ix()] += 2;
                        if self.crown_holds(o) {
                            self.favor(gg.unwrap(), Favor::MoneyToCrown, 1);
                        }
                    }
                    _ => self.balance += 2,
                }
                // the Governor General picks the region unless only one is left
                match self.tax_regions()[..] {
                    [r] => self.do_govern_region(Action::Region(r)),
                    _ => self.ctx.j = 3,
                }
            }
            _ => {}
        }
        self.ctx.k += 1;
    }

    // ------------------------------------------------------------ Manager of Shipping

    pub(crate) fn fit_cost(&self) -> u32 {
        if self.law_on("ship_subsidy") { 2 } else { 3 }
    }

    fn unfitted_owned(&self) -> Vec<u8> {
        let mut v: Vec<u8> = (0..SHIPYARDS)
            .filter(|&i| self.ships[i].loc == ShipLoc::Yard)
            .filter_map(|i| self.sy_owner[i])
            .collect();
        v.sort();
        v.dedup();
        v
    }

    pub(crate) fn legal_shipping(&self) -> Vec<Action> {
        let mut v = vec![];
        let t = self.treasury[2];
        let pieces = self.total_ship_pieces();
        for z in self.open_zones() {
            if t >= 2 && pieces < SHIP_PIECES {
                v.push(Action::LeaseShip(z));
            }
            if t >= self.fit_cost() {
                for o in self.unfitted_owned() {
                    v.push(Action::FitShip { owner: o, zone: z });
                }
            }
            // "If there are no ships on shipyards": a ship is put on its shipyard when the shipyard is bought (v13-v19 counted all yards)
            let yards_clear = if self.rules_v13() && !self.rules_v20() {
                self.ships.iter().all(|ship| ship.loc != ShipLoc::Yard)
            } else {
                self.unfitted_owned().is_empty()
            };
            if t >= 5 && pieces < SHIP_PIECES && yards_clear {
                v.push(Action::BuyCompanyShip(z));
            }
        }
        // rulebook: "spend funds in your treasury until it has at most £2 remaining"
        if t <= 2 && !v.is_empty() {
            v.push(Action::Done);
        }
        v
    }

    pub(crate) fn op_shipping(&mut self) -> bool {
        let Some(h) = self.holder(Office::Shipping) else {
            self.op_next();
            return false;
        };
        if self.crown == Some(h) {
            if self.offer_favors(FavorStep::Decision(Kind::Shipping)) {
                return true;
            }
            self.crown_ships();
            self.op_done(Office::Shipping);
            return false;
        }
        self.decision = Decision {
            seat: Some(h),
            kind: Kind::Shipping,
            proxy: None,
        };
        let may_stop_at = if self.rules_v21() { 1 } else { 2 };
        if self.treasury[2] > may_stop_at && !self.legal_shipping().is_empty() {
            return true;
        }
        self.op_done(Office::Shipping);
        false
    }

    pub(crate) fn do_shipping(&mut self, a: Action) {
        let h = self.holder(Office::Shipping).unwrap();
        let zone = match a {
            Action::LeaseShip(z) => {
                self.treasury[2] -= 2;
                self.extra_ships[z as usize] += 1;
                self.shipbuilders_bonus();
                z
            }
            Action::BuyCompanyShip(z) => {
                self.treasury[2] -= 5;
                self.company_ships[z as usize] += 1;
                self.ctx.k += 1; // Company ships bought this turn: the Crown's limit
                self.shipbuilders_bonus();
                z
            }
            Action::FitShip { owner, zone } => {
                self.treasury[2] -= self.fit_cost();
                let i = (0..SHIPYARDS)
                    .find(|&i| {
                        self.sy_owner[i] == Some(owner) && self.ships[i].loc == ShipLoc::Yard
                    })
                    .unwrap();
                self.ships[i].loc = ShipLoc::Zone(zone);
                if Some(owner) == self.crown {
                    self.favor(h, Favor::FitCrownShip, 1);
                }
                zone
            }
            _ => return self.op_done(Office::Shipping),
        };
        let crown_zone = if zone == CHINA {
            self.crown_holds(Office::China)
        } else {
            self.crown_presides(zone)
        };
        if crown_zone {
            self.favor(h, Favor::ShipToCrown, 1);
        }
    }

    fn shipbuilders_bonus(&mut self) {
        let c = data().card_ix("shipbuilders");
        if let CardLoc::Hand(o) = self.card_loc[c] {
            self.gain(o, 1);
        }
    }

    // ------------------------------------------------------------ Military Affairs

    fn op_military(&mut self) -> bool {
        let Some(h) = self.holder(Office::Military) else {
            self.op_next();
            return false;
        };
        loop {
            match self.ctx.j {
                0 => {
                    if self.crown == Some(h) && self.crown_transfers(Kind::MilitaryMove) {
                        return true;
                    }
                    if self.ctx.k < 2 && !self.legal_military_moves().is_empty() {
                        self.decide(h, Kind::MilitaryMove);
                        return true;
                    }
                    self.ctx.j = 1;
                }
                1 => {
                    if self.crown == Some(h) {
                        // handbook: player officers are assigned first, then the Crown's
                        let crown = self.crown;
                        self.training.sort_by_key(|&w| Some(w) == crown);
                    }
                    if !self.training.is_empty() {
                        self.decide(h, Kind::MilitaryAssign);
                        return true;
                    }
                    self.ctx.j = 2;
                    self.ctx.n = 0;
                }
                2 => {
                    while self.ctx.n < 3 {
                        let a = self.ctx.n as usize;
                        let cands = self.commander_candidates(a);
                        match cands.len() {
                            0 => self.ctx.n += 1,
                            1 => {
                                self.appoint(a, cands[0]);
                                self.ctx.n += 1;
                            }
                            _ => {
                                self.decide(h, Kind::MilitaryAppoint);
                                return true;
                            }
                        }
                    }
                    self.op_done(Office::Military);
                    return false;
                }
                _ => {
                    self.op_done(Office::Military);
                    return false;
                }
            }
        }
    }

    pub(crate) fn legal_military_moves(&self) -> Vec<Action> {
        let mut v = vec![];
        for from in 0..3u8 {
            let a = &self.armies[from as usize];
            let mut seen = vec![];
            for &(w, _) in &a.officers {
                if seen.contains(&w) {
                    continue;
                }
                seen.push(w);
                for to in 0..3u8 {
                    if to != from {
                        v.push(Action::Move {
                            piece: Piece::Officer(w),
                            from,
                            to,
                        });
                    }
                }
            }
            if a.regiments + a.exhausted_regiments > 0 {
                for to in 0..3u8 {
                    if to != from {
                        v.push(Action::Move {
                            piece: Piece::Regiment,
                            from,
                            to,
                        });
                    }
                }
            }
        }
        v
    }

    pub(crate) fn legal_military_move(&self) -> Vec<Action> {
        let mut v = vec![Action::Done];
        v.extend(self.legal_military_moves());
        v
    }

    pub(crate) fn do_military_move(&mut self, a: Action) {
        if let Action::Move { piece, from, to } = a {
            match piece {
                Piece::Officer(w) => {
                    // an active officer first; a moved piece always lands in the top half
                    let offs = &mut self.armies[from as usize].officers;
                    let pos = offs
                        .iter()
                        .position(|o| o.0 == w && !o.1)
                        .or_else(|| offs.iter().position(|o| o.0 == w))
                        .unwrap();
                    offs.remove(pos);
                    self.armies[to as usize].officers.push((w, false));
                }
                _ => {
                    let f = &mut self.armies[from as usize];
                    if f.regiments > 0 {
                        f.regiments -= 1;
                    } else {
                        f.exhausted_regiments -= 1;
                    }
                    self.armies[to as usize].regiments += 1;
                }
            }
            self.ctx.k += 1;
        } else {
            self.ctx.k = 2;
        }
    }

    pub(crate) fn legal_military_assign(&self) -> Vec<Action> {
        (0..3u8).map(|army| Action::Assign { army }).collect()
    }

    pub(crate) fn do_military_assign(&mut self, a: Action) {
        if let Action::Assign { army } = a {
            let w = self.training.remove(0);
            self.armies[army as usize].officers.push((w, false));
        }
    }

    /// Players with the most pieces in the Army when that beats the Commander (or it is vacant).
    pub(crate) fn commander_candidates(&self, a: usize) -> Vec<u8> {
        let counts: Vec<u32> = (0..self.n()).map(|s| self.army_pieces(a, s)).collect();
        let max = counts.iter().copied().max().unwrap_or(0);
        if max == 0 {
            return vec![];
        }
        let cur = self.armies[a]
            .commander
            .map(|c| counts[c as usize])
            .unwrap_or(0);
        if self.armies[a].commander.is_some() && max <= cur {
            return vec![];
        }
        (0..self.n())
            .filter(|&s| {
                counts[s as usize] == max && self.armies[a].officers.iter().any(|o| o.0 == s)
            })
            .collect()
    }

    pub(crate) fn make_commander(&mut self, a: usize, s: u8) {
        let army = &mut self.armies[a];
        let pos = army
            .officers
            .iter()
            .position(|o| o.0 == s && !o.1)
            .or_else(|| army.officers.iter().position(|o| o.0 == s));
        if let Some(pos) = pos {
            army.officers.remove(pos);
            if let Some(prev) = army.commander.replace(s) {
                army.officers.push((prev, false));
            }
        }
    }

    pub(crate) fn legal_military_appoint(&self) -> Vec<Action> {
        let a = self.ctx.n as usize;
        self.commander_candidates(a)
            .into_iter()
            .map(|seat| Action::Appoint {
                army: a as u8,
                seat,
            })
            .collect()
    }

    pub(crate) fn do_military_appoint(&mut self, a: Action) {
        if let Action::Appoint { army, seat } = a {
            self.appoint(army as usize, seat);
            self.ctx.n += 1;
        }
    }

    /// Military Affairs appoints a Commander. Handbook p.9: appointing the Crown always earns
    /// the favor, "even if you have no choice".
    fn appoint(&mut self, a: usize, s: u8) {
        self.make_commander(a, s);
        if Some(s) == self.crown {
            let military = self.holder(Office::Military).unwrap();
            self.favor(military, Favor::CrownCommander, 1);
        }
    }

    // ------------------------------------------------------------ China

    fn op_china(&mut self) -> bool {
        let Some(h) = self.holder(Office::China) else {
            self.op_next();
            return false;
        };
        if self.ships_in_zone(CHINA) > 0 && self.exports() > 0 && self.ctx.j == 0 {
            self.decide(h, Kind::ChinaTrade);
            return true;
        }
        self.op_done(Office::China);
        false
    }

    pub(crate) fn legal_china(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_china(&mut self, a: Action) {
        if a == Action::Yes {
            let h = self.holder(Office::China).unwrap();
            let dice = self.ships_in_zone(CHINA);
            let r = self.roll_check_for(dice, "china", Some(Office::China.ix()));
            let per = if self.law_on("envoy_to_china") { 5 } else { 4 };
            let e = self.exports();
            match r.kind {
                crate::flow::Chk::Success => {
                    self.balance += (per * e) as i32;
                    self.note(serde_json::json!({"note": "china", "balance": per * e, "seat": h, "cash": e}));
                    self.bonus(Office::China, h, e);
                }
                crate::flow::Chk::Failure => {}
                crate::flow::Chk::Catastrophe => self.dismiss(Office::China),
            }
        }
        self.ctx.j = 1;
    }
}


#[cfg(test)]
mod v18_tests {
    use super::*;

    fn debt_state(version: u32) -> State {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1710,
            seed: 5,
            ..Config::default()
        })
        .unwrap();
        s.config.version = Some(version);
        s.offices[Office::Chairman.ix()].holder = Some(0);
        s.court = vec![0, 1, 2];
        s.ctx = Ctx::default();
        s.ctx.flag = true;
        s.ctx.list = vec![1, 2];
        s.ctx.k = s.shares_of(0);
        s
    }

    #[test]
    fn debt_consent_poll_counts_transferred_shares_once_in_v18() {
        for (version, yes_shares) in [(Some(17u32), 3u32), (Some(18), 2)] {
            let mut s = debt_state(version.unwrap());
            s.do_debt_consent(Action::Yes); // seat 1: +1 share; its share moves to seat 2
            assert_eq!(s.ctx.debt_yes, if version == Some(18) { vec![1] } else { vec![] });
            s.transfer(&Action::GiveShare { from: 1, to: 2 }).unwrap();
            s.do_debt_consent(Action::No); // seat 2 declines; seat 1 now has 0 shares
            assert_eq!(s.ctx.k, yes_shares, "version {version:?}");
            if version == Some(18) {
                assert!(!(s.ctx.k * 2 > s.total_shares()), "no majority after the transfer");
            }
        }
    }

    #[test]
    fn debt_consent_poll_does_not_double_count_a_share_between_yes_voters() {
        let mut s = debt_state(18);
        s.do_debt_consent(Action::Yes);
        s.transfer(&Action::GiveShare { from: 1, to: 2 }).unwrap();
        s.do_debt_consent(Action::Yes);
        assert_eq!(s.ctx.k, s.total_shares(), "all four shares counted once");
        s.config.version = Some(17);
        let mut old = debt_state(17);
        old.do_debt_consent(Action::Yes);
        old.transfer(&Action::GiveShare { from: 1, to: 2 }).unwrap();
        old.do_debt_consent(Action::Yes);
        assert_eq!(old.ctx.k, 5, "legacy double-counted past total shares");
    }
}
