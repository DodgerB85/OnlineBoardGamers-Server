//! Deregulation: the Firms phase, firm strategy, order filling, expenses and dividends.

use crate::action::*;
use crate::data::*;
use crate::scoring::firm_expense;
use crate::state::*;

const SHARE_LIMIT: usize = 10;
const INVEST: u32 = 5;
const SHIP_COST: u32 = 3;
/// Rulebook: Firms phase has no set order; this caps actions so a loop of consented takeovers ends.
const MAX_FIRM_ACTIONS: u32 = 40;
const MAX_VALUE: u8 = 10;

impl State {
    fn manager_of(&self, s: u8) -> Option<&Firm> {
        self.firms.get(s as usize).and_then(|f| f.as_ref())
    }

    /// Company shares a player may spend: not created this turn.
    fn spendable_share(&self, s: u8) -> bool {
        let court = self.court.iter().filter(|&&x| x == s).count() as u8;
        court > self.immature[s as usize]
    }

    fn can_pay_source(&self, s: u8, src: Source) -> bool {
        match src {
            Source::CompanyShare => self.spendable_share(s) && !self.weak_company(),
            Source::Workshop(i) => {
                self.ws_owner[i as usize] == Some(s) && !self.ws_invested[i as usize]
            }
        }
    }

    fn sources(&self, s: u8) -> Vec<Source> {
        let mut v = vec![];
        if self.can_pay_source(s, Source::CompanyShare) {
            v.push(Source::CompanyShare);
        }
        for i in 0..WORKSHOPS as u8 {
            if self.can_pay_source(s, Source::Workshop(i)) {
                v.push(Source::Workshop(i));
            }
        }
        v
    }

    fn spend_source(&mut self, s: u8, src: Source) {
        match src {
            Source::CompanyShare => {
                if let Some(p) = self.court.iter().position(|&x| x == s) {
                    self.court.remove(p);
                }
            }
            Source::Workshop(i) => self.ws_invested[i as usize] = true,
        }
    }

    fn firm_seats(&self, m: u8) -> Vec<u8> {
        let mut v: Vec<u8> = self
            .manager_of(m)
            .map(|f| f.shares.clone())
            .unwrap_or_default();
        v.sort();
        v.dedup();
        v
    }

    // ============================================================ Firm Investments

    pub(crate) fn ph_firms(&mut self) -> bool {
        if !self.deregulated {
            return self.go(Phase::Hiring);
        }
        let n = self.n() as usize;
        loop {
            if self.firm_prop.is_some() {
                // consents in order; any "no" cancels, except in a takeover (do_firm_consent)
                if let Some(&s) = self.firm_ask.first() {
                    self.decide(s, Kind::FirmConsent);
                    return true;
                }
                let (a, who) = self.firm_prop.take().unwrap();
                if self.consents_enough(&a, who) {
                    self.exec_firm(who, &a);
                    self.ctx.k = 0;
                    self.ctx.n += 1;
                } else {
                    // a takeover without a majority is dropped
                    self.ctx.k += 1;
                    self.ctx.i += 1;
                }
                continue;
            }
            if self.ctx.k as usize >= n || self.ctx.n >= MAX_FIRM_ACTIONS {
                return self.go(Phase::FirmStrategy);
            }
            let seat = (self.pm + self.ctx.i as u8) % self.n();
            if self.legal_firms_act(seat).len() <= 1 {
                self.ctx.k += 1;
                self.ctx.i += 1;
                continue;
            }
            self.decide(seat, Kind::FirmsAct);
            return true;
        }
    }

    pub(crate) fn legal_firms_act(&self, s: u8) -> Vec<Action> {
        let mut v = vec![Action::Done];
        let mine = self.manager_of(s).is_some();
        let srcs = self.sources(s);
        if !mine {
            for &src in &srcs {
                v.push(Action::FormFirm { with: src });
            }
            for m in 0..self.n() {
                if self.manager_of(m).is_some() {
                    v.push(Action::Takeover { manager: m });
                }
            }
        }
        for m in 0..self.n() {
            if self.manager_of(m).is_none() {
                continue;
            }
            let full = self.manager_of(m).unwrap().shares.len() >= SHARE_LIMIT;
            if full || self.can_take_piece(s) {
                for &src in &srcs {
                    v.push(Action::Invest {
                        manager: m,
                        with: src,
                    });
                }
            }
        }
        if let Some(f) = self.manager_of(s) {
            if f.london >= self.ship_cost() {
                for i in 0..SHIPYARDS {
                    if let Some(o) = self.sy_owner[i] {
                        if self.ships[i].loc == ShipLoc::Yard
                            && !v.contains(&Action::FirmShip {
                                manager: s,
                                owner: o,
                            })
                        {
                            v.push(Action::FirmShip {
                                manager: s,
                                owner: o,
                            });
                        }
                    }
                }
            }
            for (i, sh) in self.ships.iter().enumerate() {
                let cost = if sh.fatigued { 2 } else { 3 };
                if matches!(sh.loc, ShipLoc::Zone(_))
                    && self.sy_owner[i].is_some()
                    && f.london >= cost
                {
                    v.push(Action::Buyback {
                        manager: s,
                        ship: i as u8,
                    });
                }
            }
            for m in 0..self.n() {
                if m != s && self.manager_of(m).is_some() {
                    v.push(Action::Merge { with: m });
                }
            }
            v.push(Action::Dissolve { manager: s });
        }
        v
    }

    fn ship_cost(&self) -> u32 {
        if self.law_on("ship_subsidy") {
            2
        } else {
            SHIP_COST
        }
    }

    pub(crate) fn do_firms_act(&mut self, a: Action) {
        let s = self.decision.seat.unwrap();
        if a == Action::Done {
            self.ctx.k += 1;
            self.ctx.i += 1;
            return;
        }
        let ask: Vec<u8> = match &a {
            Action::Invest { manager, .. } if *manager != s => vec![*manager],
            Action::FirmShip { owner, .. } if *owner != s => vec![*owner],
            Action::Buyback { ship, .. } => self.sy_owner[*ship as usize]
                .filter(|&o| o != s)
                .into_iter()
                .collect(),
            Action::Takeover { manager } => self
                .firm_seats(*manager)
                .into_iter()
                .filter(|&x| x != s)
                .collect(),
            Action::Merge { with } => {
                let mut v = self.firm_seats(s);
                v.extend(self.firm_seats(*with));
                v.sort();
                v.dedup();
                v.retain(|&x| x != s);
                v
            }
            Action::Dissolve { manager } => self
                .firm_seats(*manager)
                .into_iter()
                .filter(|&x| x != s)
                .collect(),
            _ => vec![],
        };
        self.firm_prop = Some((a, s));
        self.firm_ask = ask;
        self.firm_yes = 0;
    }

    pub(crate) fn legal_firm_consent(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_firm_consent(&mut self, a: Action) {
        let s = self.firm_ask.remove(0);
        if a == Action::Yes {
            if let Some((Action::Takeover { manager }, _)) = &self.firm_prop {
                let w = self
                    .manager_of(*manager)
                    .map_or(0, |f| f.shares.iter().filter(|&&x| x == s).count());
                self.firm_yes += w as u32;
            }
        } else if !matches!(self.firm_prop, Some((Action::Takeover { .. }, _))) {
            // any "no" cancels, except in a takeover where shares decide
            self.firm_prop = None;
            self.firm_ask.clear();
            self.ctx.k += 1;
            self.ctx.i += 1;
        }
    }

    /// All asked seats said yes (checked as they answer); a takeover also needs a majority.
    pub(crate) fn consents_enough(&self, a: &Action, who: u8) -> bool {
        match a {
            Action::Takeover { manager } => {
                let total = self.manager_of(*manager).map_or(0, |f| f.shares.len()) as u32;
                // the proposer's own shares count for the takeover
                let own = self
                    .manager_of(*manager)
                    .map_or(0, |f| f.shares.iter().filter(|&&x| x == who).count())
                    as u32;
                (self.firm_yes + own) * 2 > total
            }
            _ => true,
        }
    }

    fn exec_firm(&mut self, s: u8, a: &Action) {
        match *a {
            Action::FormFirm { with } => {
                self.spend_source(s, with);
                self.firms[s as usize] = Some(Firm {
                    shares: vec![s],
                    value: 1,
                    london: INVEST,
                    india: 0,
                    ships: vec![],
                    dividend: None,
                    strategy: None,
                    initiative: None,
                    has_traded: false,
                });
                self.take_piece(s);
            }
            Action::Invest { manager, with } => self.invest(s, manager, with),
            Action::FirmShip { manager, owner } => {
                let i = (0..SHIPYARDS).find(|&i| {
                    self.sy_owner[i] == Some(owner) && self.ships[i].loc == ShipLoc::Yard
                });
                if let Some(i) = i {
                    let cost = self.ship_cost();
                    if let Some(f) = self.firms[manager as usize].as_mut() {
                        f.london -= cost;
                        f.ships.push(i as u8);
                    }
                    self.ships[i].loc = ShipLoc::Firm(manager);
                }
            }
            Action::Buyback { manager, ship } => {
                let cost = if self.ships[ship as usize].fatigued {
                    2
                } else {
                    3
                };
                if let Some(f) = self.firms[manager as usize].as_mut() {
                    f.london -= cost;
                    f.ships.push(ship);
                }
                self.treasury[Office::Shipping.ix()] += cost;
                self.ships[ship as usize].loc = ShipLoc::Firm(manager);
            }
            Action::Takeover { manager } => {
                let mut f = self.firms[manager as usize].take().unwrap();
                f.strategy = None;
                for &i in &f.ships {
                    self.ships[i as usize].loc = ShipLoc::Firm(s);
                }
                self.firms[s as usize] = Some(f);
            }
            Action::Merge { with } => self.merge(s, with),
            Action::Dissolve { manager } => self.dissolve(manager),
            _ => {}
        }
    }

    fn invest(&mut self, s: u8, manager: u8, with: Source) {
        self.spend_source(s, with);
        let room = self.firms[manager as usize]
            .as_ref()
            .is_some_and(|f| f.shares.len() < SHARE_LIMIT);
        if room {
            self.take_piece(s);
        }
        let f = self.firms[manager as usize].as_mut().unwrap();
        f.london += INVEST;
        if room {
            f.shares.push(s);
        }
    }

    /// The higher value firm stays (a tie keeps the proposer's); extra shares go home.
    fn merge(&mut self, a: u8, b: u8) {
        let (keep, gone) = if self.firms[b as usize].as_ref().unwrap().value
            > self.firms[a as usize].as_ref().unwrap().value
        {
            (b, a)
        } else {
            (a, b)
        };
        let g = self.firms[gone as usize].take().unwrap();
        for &i in &g.ships {
            self.ships[i as usize].loc = ShipLoc::Firm(keep);
        }
        let k = self.firms[keep as usize].as_mut().unwrap();
        k.london += g.london;
        k.india += g.india;
        k.ships.extend(g.ships);
        k.shares.extend(g.shares);
        k.shares.truncate(SHARE_LIMIT);
    }

    /// Share pieces go to the Debtor's Prison, ships back to their yards, the charter flips.
    fn dissolve(&mut self, m: u8) {
        let Some(f) = self.firms[m as usize].take() else {
            return;
        };
        self.prison.extend(f.shares);
        for i in f.ships {
            self.ships[i as usize].loc = ShipLoc::Yard;
            self.ships[i as usize].fatigued = false;
        }
    }

    // ============================================================ Firm Strategy

    pub(crate) fn ph_firm_strategy(&mut self) -> bool {
        let n = self.n() as usize;
        while self.ctx.i < n {
            let seat = (self.pm + self.ctx.i as u8) % self.n();
            let has = self.manager_of(seat).is_some_and(|f| f.strategy.is_none());
            if has {
                if self.manager_of(seat).unwrap().ships.is_empty() {
                    // only Hobnob is possible
                    self.firms[seat as usize].as_mut().unwrap().strategy = Some(Strat {
                        zone: None,
                        cash: 0,
                        revealed: false,
                    });
                } else {
                    self.decide(seat, Kind::FirmStrategy);
                    return true;
                }
            }
            self.ctx.i += 1;
        }
        self.go(Phase::Hiring)
    }

    pub(crate) fn legal_firm_strategy(&self) -> Vec<Action> {
        let s = self.decision.seat.unwrap();
        let f = self.manager_of(s).unwrap();
        let mut v = vec![Action::Strategy {
            zone: None,
            cash: 0,
        }];
        for z in 0..3u8 {
            for cash in 1..=f.london {
                v.push(Action::Strategy {
                    zone: Some(z),
                    cash,
                });
            }
        }
        v
    }

    pub(crate) fn do_firm_strategy(&mut self, a: Action) {
        let s = self.decision.seat.unwrap();
        if let Action::Strategy { zone, cash } = a {
            self.firms[s as usize].as_mut().unwrap().strategy = Some(Strat {
                zone,
                cash,
                revealed: false,
            });
        }
        self.ctx.i += 1;
    }

    /// Firms of this Presidency's zone reveal, pay and roll for initiative.
    pub(crate) fn firms_reveal(&mut self, p: u8) {
        for m in 0..self.n() {
            let Some(f) = self.firms[m as usize].as_mut() else {
                continue;
            };
            let Some(st) = f.strategy.as_mut() else {
                continue;
            };
            if st.zone != Some(p) || st.revealed {
                continue;
            }
            st.revealed = true;
            let cash = st.cash.min(f.london);
            f.london -= cash;
            let ships = f.ships.len() as i32;
            let r = self.roll_check(cash);
            if r.successes > 0 {
                let f = self.firms[m as usize].as_mut().unwrap();
                f.has_traded = true;
                f.initiative = Some(ships - r.successes as i32);
            }
        }
    }

    // ============================================================ filling orders

    fn firm_fill_options(&self, m: u8, zone: u8) -> Vec<u8> {
        let f = self.manager_of(m).unwrap();
        let cap = f.ships.len() + 1;
        let done: Vec<u8> = self.ctx.cards.clone();
        if done.len() >= cap {
            return vec![];
        }
        let mut v: Vec<u8> = vec![];
        if done.is_empty() {
            let hp = data().home_port(PRES_REGION[zone as usize]).unwrap();
            if !self.orders[hp].closed {
                v.push(hp as u8);
            }
        } else {
            for &d in &done {
                for &c in &data().orders[d as usize].conn {
                    if !v.contains(&c) && !done.contains(&c) && !self.orders[c as usize].closed {
                        v.push(c);
                    }
                }
            }
        }
        v
    }

    /// The queue entry at ctx.amounts[0] is a firm: it fills orders until done.
    /// Returns true while a decision is pending; removes the entry when finished.
    pub(crate) fn firm_fill_wait(&mut self, p: u8) -> bool {
        let m = self.ctx.amounts[0] as u8;
        if self.ctx.cur == 0 && !self.firm_fill_options(m, p).is_empty() {
            self.decide(m, Kind::FirmFill);
            return true;
        }
        self.ctx.cards.clear();
        self.ctx.cur = 0;
        self.ctx.amounts.remove(0);
        false
    }

    pub(crate) fn legal_firm_fill(&self) -> Vec<Action> {
        let m = self.decision.seat.unwrap();
        let p = self.pres_in_progress();
        let mut v = vec![Action::Done];
        v.extend(self.firm_fill_options(m, p).into_iter().map(Action::Fill));
        v
    }

    pub(crate) fn do_firm_fill(&mut self, a: Action) {
        let m = self.decision.seat.unwrap();
        let Action::Fill(o) = a else {
            self.ctx.cur = 1;
            return;
        };
        let ou = o as usize;
        let previous = self.orders[ou].filled != 0 || self.orders[ou].writer.is_some();
        let value = data().orders[ou].value;
        let value = if previous { value / 2 } else { value };
        if !previous {
            self.orders[ou].filled = 2;
        }
        let f = self.firms[m as usize].as_mut().unwrap();
        f.india += value;
        // one Value space per £6 added to the India treasury
        let before = (f.india - value) / 6;
        f.value = (f.value as u32 + f.india / 6 - before).min(MAX_VALUE as u32) as u8;
        self.ctx.cards.push(o);
    }

    // ============================================================ Revenue: expenses and dividends

    fn firm_expenses(&self, m: u8) -> u32 {
        let f = self.manager_of(m).unwrap();
        f.ships.len() as u32 + (f.shares.len() as u32).max(firm_expense(f.value))
    }

    /// Re-entrant: firms pay expenses and dividends in initiative order.
    pub(crate) fn firm_revenue_wait(&mut self) -> bool {
        if self.ctx.n == 0 {
            self.ctx.n = 1;
            let mut with: Vec<(i32, u8)> = vec![];
            let mut without: Vec<u8> = vec![];
            for m in self.clockwise(self.pm) {
                match self.manager_of(m) {
                    Some(f) if f.initiative.is_some() => with.push((f.initiative.unwrap(), m)),
                    Some(_) => without.push(m),
                    None => {}
                }
            }
            // ties: most windows first, then clockwise from the Prime Minister (stable sort)
            let windows = |m: u8| std::cmp::Reverse(self.windows_of(m));
            with.sort_by_key(|x| (x.0, windows(x.1)));
            without.sort_by_key(|&m| windows(m));
            self.ctx.list = with
                .into_iter()
                .map(|x| x.1 as u32)
                .chain(without.into_iter().map(|x| x as u32))
                .collect();
            self.ctx.i = 0;
            self.ctx.cur = 0;
        }
        loop {
            if self.ctx.i >= self.ctx.list.len() {
                return false;
            }
            let m = self.ctx.list[self.ctx.i] as u8;
            if self.manager_of(m).is_none() {
                self.ctx.i += 1;
                continue;
            }
            match self.ctx.cur {
                0 => {
                    let need = self.firm_expenses(m);
                    let f = self.manager_of(m).unwrap();
                    if f.london + f.india >= need {
                        self.pay_firm(m, need);
                        self.ctx.cur = 2;
                    } else {
                        self.ctx.cur = 1;
                        self.ctx.seat = 0;
                    }
                }
                1 => {
                    let n = self.n();
                    while self.ctx.seat < n {
                        let s = (m + self.ctx.seat) % n;
                        if !self.sources(s).is_empty()
                            && (self.can_take_piece(s) || self.firm_full(m))
                        {
                            self.decide(s, Kind::FirmEmergency);
                            return true;
                        }
                        self.ctx.seat += 1;
                    }
                    let need = self.firm_expenses(m);
                    let f = self.manager_of(m).unwrap();
                    if f.london + f.india >= need {
                        self.pay_firm(m, need);
                        // any cash left after expenses is lost
                        let f = self.firms[m as usize].as_mut().unwrap();
                        f.london = 0;
                        f.india = 0;
                        self.ctx.cur = 3;
                    } else {
                        self.dissolve(m);
                        self.ctx.i += 1;
                        self.ctx.cur = 0;
                    }
                }
                2 => {
                    let f = self.manager_of(m).unwrap();
                    let hobnob = f.strategy.is_some_and(|s| s.zone.is_none());
                    let cost = f.shares.len() as u32 + 1;
                    if !hobnob && f.india >= cost {
                        self.decide(m, Kind::FirmDividend);
                        return true;
                    }
                    self.ctx.cur = 3;
                }
                _ => {
                    // leftover India cash moves to London; a Hobnob keeps its dividend cube
                    let f = self.firms[m as usize].as_mut().unwrap();
                    if !f.strategy.is_some_and(|s| s.zone.is_none()) {
                        f.dividend = Some(self.ctx.k);
                    }
                    f.london += f.india;
                    f.india = 0;
                    self.ctx.k = 0;
                    self.ctx.i += 1;
                    self.ctx.cur = 0;
                }
            }
        }
    }

    fn firm_full(&self, m: u8) -> bool {
        self.manager_of(m)
            .is_some_and(|f| f.shares.len() >= SHARE_LIMIT)
    }

    /// Expenses come out of the London treasury first, then India.
    fn pay_firm(&mut self, m: u8, mut need: u32) {
        let f = self.firms[m as usize].as_mut().unwrap();
        let l = f.london.min(need);
        f.london -= l;
        need -= l;
        f.india -= need;
    }

    pub(crate) fn legal_firm_emergency(&self) -> Vec<Action> {
        let s = self.decision.seat.unwrap();
        let m = self.ctx.list[self.ctx.i] as u8;
        let mut v = vec![Action::Done];
        v.extend(
            self.sources(s)
                .into_iter()
                .map(|with| Action::Invest { manager: m, with }),
        );
        v
    }

    pub(crate) fn do_firm_emergency(&mut self, a: Action) {
        let s = self.decision.seat.unwrap();
        match a {
            Action::Invest { manager, with } => {
                self.invest(s, manager, with);
                // lower the firm's value one space per emergency investment
                let f = self.firms[manager as usize].as_mut().unwrap();
                f.value = f.value.saturating_sub(1).max(1);
                if f.london + f.india >= self.firm_expenses(manager) {
                    self.ctx.seat = self.n();
                }
            }
            _ => self.ctx.seat += 1,
        }
    }

    pub(crate) fn legal_firm_dividend(&self) -> Vec<Action> {
        vec![Action::Dividend, Action::Done]
    }

    pub(crate) fn do_firm_dividend(&mut self, a: Action) {
        let m = self.decision.seat.unwrap();
        if a == Action::Dividend {
            let shares = self.firms[m as usize].as_ref().unwrap().shares.clone();
            let cost = shares.len() as u32 + 1;
            self.firms[m as usize].as_mut().unwrap().india -= cost;
            for s in shares {
                self.gain(s, 1);
            }
            self.gain(m, 1);
            self.ctx.k += cost;
        } else {
            self.ctx.cur = 3;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Rulebook "Firm Expenses and Dividends": expenses 2 (ships) + 5 (value), three
    /// dividends of 4 (3 shares + manager) paid to Green (manager) 6, Pink 3, Blue 3;
    /// the dividend cube goes on 12.
    #[test]
    fn firm_expenses_and_dividends_example() {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1813,
            seed: 1,
        })
        .unwrap();
        let (green, pink, blue) = (0u8, 1u8, 2u8);
        s.firms = vec![None; 3];
        for i in 0..2 {
            s.ships[i].loc = ShipLoc::Firm(green);
        }
        s.firms[green as usize] = Some(Firm {
            shares: vec![green, pink, blue],
            value: 5,
            london: 7,
            india: 13,
            ships: vec![0, 1],
            dividend: None,
            strategy: Some(Strat {
                zone: Some(0),
                cash: 0,
                revealed: true,
            }),
            initiative: Some(0),
            has_traded: true,
        });
        let before: Vec<u32> = s.players.iter().map(|p| p.cash).collect();
        s.ctx = Ctx::default();
        let mut paid = 0;
        while s.firm_revenue_wait() {
            assert_eq!(s.decision.kind, Kind::FirmDividend);
            s.decision.seat = Some(green);
            if paid < 3 {
                s.do_firm_dividend(Action::Dividend);
                paid += 1;
            } else {
                s.do_firm_dividend(Action::Done);
            }
        }
        let got: Vec<u32> = (0..3).map(|i| s.players[i].cash - before[i]).collect();
        assert_eq!(got, vec![6, 3, 3]);
        let f = s.firms[green as usize].as_ref().unwrap();
        assert_eq!(f.dividend, Some(12));
        // £13 in India minus £12 paid moves to London after expenses came out of London
        assert_eq!((f.london, f.india), (1, 0));
    }

    #[test]
    fn firm_that_cannot_pay_is_dissolved_into_prison() {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1813,
            seed: 1,
        })
        .unwrap();
        s.firms = vec![None; 3];
        for p in s.players.iter_mut() {
            p.cash = 0;
        }
        s.firms[0] = Some(Firm {
            shares: vec![0, 1],
            value: 5,
            london: 1,
            india: 0,
            ships: vec![],
            dividend: None,
            strategy: None,
            initiative: None,
            has_traded: false,
        });
        s.ws_owner = [None; WORKSHOPS];
        s.court.clear();
        s.ctx = Ctx::default();
        // no investor can help, so the firm is dissolved without a decision
        assert!(!s.firm_revenue_wait());
        assert!(s.firms[0].is_none());
        assert_eq!(s.prison.len(), 2);
    }
}
