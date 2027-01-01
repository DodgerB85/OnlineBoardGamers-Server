//! Presidency operations: Trade, Commander (Deploy), Governors (Administer), and firm order filling.

use crate::action::*;
use crate::blackmail::BmWindow;
use crate::crown::Favor;
use crate::data::*;
use crate::flow::{Chk, Roll};
use crate::state::*;

const TRADE: u32 = 1000;
const COMMANDER: u32 = 1001;
/// Queue entry for the Company; any other value is a firm manager seat.
const COMPANY: u32 = 0xFFFF;
/// The Company token: an order filled with no writer.
pub(crate) const TOKEN: u8 = 255;

impl Unit {
    /// The pieces it counts as: a Local Alliance counts as its strength.
    pub(crate) fn value(self) -> u32 {
        match self {
            Unit::Ally(i) => data().allies[i as usize].strength,
            _ => 1,
        }
    }
}

impl State {
    pub(crate) fn pres_treasury(&self, p: u8) -> u32 {
        self.treasury[Office::President(p).ix()]
    }

    pub(crate) fn op_presidency(&mut self, p: u8) -> bool {
        let pres = Office::President(p);
        loop {
            match self.ctx.j {
                0 => {
                    if self.firms_reveal(p) {
                        return false; // `ph_operation` runs the Connection window, then calls again
                    }
                    // Firms fill after the Commander and Governors when the Company does not
                    // trade (vacant Presidency, skipped Trade, failed Trade, or catastrophe).
                    // A successful Trade sets this false and queues firms with the Company.
                    if self.rules_v13() {
                        self.ctx.flag2 = true;
                    }
                    let mut pos: Vec<u32> = vec![];
                    if self.president_seat(p).is_some() {
                        pos.push(TRADE);
                        if self.pres_treasury(p) > 0 && !self.trade_feasible(p) {
                            self.note(serde_json::json!({"note": "noTrade", "presidency": p, "ships": self.ships_in_zone(p) > 0}));
                        }
                    }
                    if self.armies[p as usize].commander.is_some() {
                        pos.push(COMMANDER);
                    }
                    for r in 0..REGIONS as u8 {
                        if self.regions[r as usize].ctrl == Some(p)
                            && self.holder(Office::Governor(r)).is_some()
                        {
                            pos.push(r as u32);
                        }
                    }
                    self.ctx.pos = pos;
                    self.ctx.j = 1;
                }
                1 => {
                    let live = self.live_positions(p);
                    if !self.rules_v21() {
                        self.ctx.pos = live.clone(); // older games dropped the others for good
                    }
                    let decider = self.president_seat(p).or(self.chairman());
                    match (&live[..], decider) {
                        ([], _) => self.ctx.j = 60,
                        (&[pos], _) | (&[pos, ..], None) => {
                            self.ctx.pos.retain(|&x| x != pos);
                            self.start_pos(pos, p);
                        }
                        // v15: a Crown Chairman covering a vacant Presidency has no handbook
                        // priority; the Button holder makes the free choice (Clarifications).
                        (_, Some(d))
                            if self.rules_v15()
                                && self.president_seat(p).is_none()
                                && Some(d) == self.crown
                                && self.button.is_some() =>
                        {
                            let choices = self.legal_pres_order();
                            self.decision = Decision {
                                seat: self.button,
                                kind: Kind::PresOrder,
                                proxy: self.crown,
                            };
                            self.crown_tie = choices;
                            return true;
                        }
                        (_, Some(d)) => {
                            self.decide(d, Kind::PresOrder);
                            return true;
                        }
                    }
                }
                // ---- Trade
                10 => {
                    if !self.trade_feasible(p) {
                        self.ctx.j = 1;
                        continue;
                    }
                    let s = self.president_seat(p).unwrap();
                    self.decide(s, Kind::TradeDeclare);
                    return true;
                }
                11 => {
                    let s = self.president_seat(p).unwrap();
                    self.decide(s, Kind::TradeSpend);
                    return true;
                }
                // ---- order filling queue (Company and firms)
                12 => {
                    if self.ctx.amounts.is_empty() {
                        if self.ctx.queue.is_empty() {
                            self.ctx.j = 1;
                            continue;
                        }
                        let low = self.ctx.queue.iter().map(|e| e.0).min().unwrap();
                        let tied: Vec<(i32, u32)> = self
                            .ctx
                            .queue
                            .iter()
                            .filter(|e| e.0 == low)
                            .copied()
                            .collect();
                        if tied.len() == 1 {
                            self.next_filler(tied[0].1);
                            continue;
                        }
                        let d = self.tie_decider(p);
                        self.decide(d, Kind::FillOrder);
                        return true;
                    }
                    let who = self.ctx.amounts[0];
                    if who == COMPANY {
                        if self.ctx.flag {
                            // finished placing
                            self.company_fill_done(p);
                            self.ctx.amounts.remove(0);
                            self.ctx.flag = false;
                            continue;
                        }
                        let s = self.president_seat(p).unwrap();
                        let opts = self.place_options(p);
                        if self.ctx.k == 0 || opts.is_empty() {
                            self.ctx.flag = true;
                            continue;
                        }
                        // a single possible placement is forced
                        if opts.len() == 1 {
                            self.do_place(opts[0].clone());
                            continue;
                        }
                        self.decide(s, Kind::TradePlace);
                        return true;
                    }
                    if self.firm_fill_wait(p) {
                        return true;
                    }
                }
                // ---- Commander
                20 => {
                    if let Some(next) = self.ctx.ally_queue.first().copied() {
                        self.ctx.ally_queue.remove(0);
                        if self.legal_ally_buy().contains(&Action::BuyAlly(next)) {
                            self.do_ally_buy(Action::BuyAlly(next));
                        }
                        continue;
                    }
                    let c = self.armies[p as usize].commander.unwrap();
                    if self.legal_ally_buy().len() > 1 {
                        self.decide(c, Kind::AllyBuy);
                        return true;
                    }
                    self.ctx.j = 22;
                }
                21 => {
                    let pr = self.president_seat(p).unwrap();
                    self.decide(pr, Kind::AllyApprove);
                    return true;
                }
                22 => {
                    let Some(c) = self.armies[p as usize].commander else {
                        self.ctx.j = 1;
                        continue;
                    };
                    if self.legal_deploy_target().len() > 1 {
                        self.decide(c, Kind::DeployTarget);
                        return true;
                    }
                    self.ctx.j = 1;
                }
                23 => {
                    let Some(c) = self.armies[p as usize].commander else {
                        self.ctx.j = 1;
                        continue;
                    };
                    self.decide(c, Kind::DeployExhaust);
                    return true;
                }
                // ---- Governor
                30 => {
                    let r = self.ctx.target;
                    let Some(g) = self.holder(Office::Governor(r)) else {
                        self.ctx.j = 1;
                        continue;
                    };
                    if self.ctx.pool == 0 {
                        self.ctx.j = 1;
                        continue;
                    }
                    self.decide(g, Kind::Administer);
                    return true;
                }
                31 => {
                    let g = self.holder(Office::Governor(self.ctx.target)).unwrap();
                    self.decide(g, Kind::AdministerChoose);
                    return true;
                }
                // ---- finish
                60 => {
                    // firms fill after the Commander and Governors when the Company did not trade
                    if self.ctx.flag2 {
                        self.ctx.flag2 = false;
                        let q = self.firm_queue(p);
                        if !q.is_empty() {
                            self.ctx.queue = q;
                            self.ctx.amounts.clear();
                            self.ctx.cards.clear();
                            self.ctx.cur = 0;
                            self.ctx.flag = false;
                            self.ctx.j = 12;
                            continue;
                        }
                    }
                    self.op_done(pres);
                    // old saves skipped Madras and China before their migration point
                    if self.legacy_skip {
                        self.ctx.i += 1;
                    }
                    return false;
                }
                _ => {
                    self.ctx.j = 1;
                }
            }
        }
    }

    fn start_pos(&mut self, pos: u32, p: u8) {
        // the Crown Handbook favors bought for one position end with it
        self.ctx.tried.retain(|(_, a)| !matches!(a, Action::BuyFavor { .. }));
        match pos {
            TRADE => {
                self.ctx.list.clear();
                self.ctx.j = 10;
            }
            COMMANDER => {
                self.ctx.ally_queue.clear();
                self.ctx.j = 20;
            }
            r => {
                self.ctx.target = r as u8;
                self.ctx.pool = self.governor_pool(r as u8);
                self.ctx.prev_fail = false;
                self.ctx.taxes = 0;
                self.ctx.j = 30;
            }
        }
        let _ = p;
    }

    /// The dice a Governor starts each turn with.
    pub(crate) fn governor_pool(&self, r: u8) -> u32 {
        let printed = data().office_def(&Office::Governor(r).name()).initial_dice_pool;
        printed.unwrap_or(3) + self.law_on("zamindar_taxes") as u32
    }

    /// No Dead Actions: the positions still to act that could do something right now. Another
    /// position's money or victory may give the rest something to do later in the turn.
    fn live_positions(&self, p: u8) -> Vec<u32> {
        let mut live = self.ctx.pos.clone();
        live.retain(|&pos| match pos {
            TRADE => self.trade_feasible(p),
            COMMANDER => {
                self.legal_ally_buy().len() > 1 || self.legal_deploy_target().len() > 1
            }
            _ => true,
        });
        live
    }

    pub(crate) fn legal_pres_order(&self) -> Vec<Action> {
        self.live_positions(self.pres_in_progress())
            .into_iter()
            .map(|p| match p {
                TRADE => Action::Act(PresPos::Trade),
                COMMANDER => Action::Act(PresPos::Commander),
                r => Action::Act(PresPos::Governor(r as u8)),
            })
            .collect()
    }

    pub(crate) fn do_pres_order(&mut self, a: Action) {
        let p = self.pres_in_progress();
        let Action::Act(pos) = a else { return };
        let code = match pos {
            PresPos::Trade => TRADE,
            PresPos::Commander => COMMANDER,
            PresPos::Governor(r) => r as u32,
        };
        self.ctx.pos.retain(|&x| x != code);
        self.start_pos(code, p);
    }

    pub(crate) fn pres_in_progress(&self) -> u8 {
        self.ctx.i as u8 - 4
    }

    // ============================================================ Trade

    pub(crate) fn home_ok(&self, p: u8) -> bool {
        let region = PRES_REGION[p as usize];
        let hp = data().home_port(region).unwrap();
        !self.orders[hp].closed && self.order_empty_for_company(hp)
    }

    pub(crate) fn order_empty_for_company(&self, o: usize) -> bool {
        self.orders[o].writer.is_none() && self.orders[o].filled != 1
    }

    fn trade_feasible(&self, p: u8) -> bool {
        let s = self.president_seat(p);
        s.is_some()
            && !self.traded[p as usize]
            && self.pres_treasury(p) > 0
            && self.ships_in_zone(p) > 0
            && self.home_ok(p)
    }

    /// Regions where orders could be filled, given the declared set.
    pub(crate) fn reachable(&self, p: u8, declared: &[u32]) -> Vec<usize> {
        let home = PRES_REGION[p as usize];
        let hp = data().home_port(home).unwrap();
        let allowed = |r: u8| r == home || declared.contains(&(r as u32));
        let mut seen = vec![hp];
        let mut i = 0;
        while i < seen.len() {
            let o = seen[i];
            i += 1;
            for &c in &data().orders[o].conn {
                let c = c as usize;
                let r = data().orders[c].region;
                if !seen.contains(&c)
                    && allowed(r)
                    && !self.orders[c].closed
                    && self.order_empty_for_company(c)
                {
                    seen.push(c);
                }
            }
        }
        seen
    }

    /// Orders fillable by a single Trade with `max_orders` ships: a connected path of open,
    /// company-empty orders starting at the home port, at most one order per ship.
    fn reachable_within(&self, p: u8, declared: &[u32], max_orders: u32) -> Vec<usize> {
        let home = PRES_REGION[p as usize];
        let hp = data().home_port(home).unwrap();
        let allowed = |r: u8| r == home || declared.contains(&(r as u32));
        let mut seen: Vec<usize> = vec![];
        if max_orders == 0 || self.orders[hp].closed || !self.order_empty_for_company(hp) {
            return seen;
        }
        // breadth first, so every order is reached by its shortest path
        let mut queue = std::collections::VecDeque::from([(hp, 1u32)]);
        while let Some((o, depth)) = queue.pop_front() {
            if seen.contains(&o) {
                continue;
            }
            seen.push(o);
            if depth >= max_orders {
                continue;
            }
            for &c in &data().orders[o].conn {
                let c = c as usize;
                let r = data().orders[c].region;
                if !seen.contains(&c)
                    && allowed(r)
                    && !self.orders[c].closed
                    && self.order_empty_for_company(c)
                {
                    queue.push_back((c, depth + 1));
                }
            }
        }
        seen
    }

    fn trade_regions_ok(&self, p: u8) -> Vec<u8> {
        let home = PRES_REGION[p as usize];
        let max_orders = self.ships_in_zone(p);
        (0..REGIONS as u8)
            .filter(|&r| r != home && !PRES_REGION.contains(&r))
            .filter(|&r| {
                let mut d = self.ctx.list.clone();
                if !d.contains(&(r as u32)) {
                    d.push(r as u32);
                }
                let seen = if self.rules_v13() {
                    self.reachable_within(p, &d, max_orders)
                } else {
                    self.reachable(p, &d)
                };
                seen.iter().any(|&o| data().orders[o].region == r)
            })
            .collect()
    }

    pub(crate) fn legal_trade_declare(&self) -> Vec<Action> {
        let p = self.pres_in_progress();
        let mut v = vec![Action::No];
        if self.pres_treasury(p) as usize > self.ctx.list.len() {
            v.push(Action::Yes);
        }
        let ok = self.trade_regions_ok(p);
        for r in ok {
            v.push(Action::Region(r));
        }
        for &r in &self.ctx.list {
            if !v.contains(&Action::Region(r as u8)) {
                v.push(Action::Region(r as u8));
            }
        }
        v
    }

    pub(crate) fn do_trade_declare(&mut self, a: Action) {
        match a {
            Action::Region(r) => {
                if let Some(pos) = self.ctx.list.iter().position(|&x| x == r as u32) {
                    self.ctx.list.remove(pos);
                } else {
                    self.ctx.list.push(r as u32);
                }
            }
            Action::Yes => self.ctx.j = 11,
            _ => self.ctx.j = 1,
        }
    }

    pub(crate) fn legal_trade_spend(&self) -> Vec<Action> {
        let p = self.pres_in_progress();
        let pen = self.ctx.list.len() as u32;
        ((pen + 1)..=self.pres_treasury(p))
            .map(Action::Amount)
            .collect()
    }

    pub(crate) fn do_trade_spend(&mut self, a: Action) {
        let p = self.pres_in_progress();
        let Action::Amount(n) = a else { return };
        let ix = Office::President(p).ix();
        self.treasury[ix] -= n;
        let dice = n - self.ctx.list.len() as u32;
        let roll = self.roll_check_for(dice, "trade", Some(Office::President(p).ix()));
        self.checked(false, p, dice, roll);
    }

    /// A check was rolled: open the Connection window if someone holds the card, else resolve.
    pub(crate) fn checked(&mut self, deploy: bool, pres: u8, dice: u32, roll: Roll) {
        let card = data().card_ix(if deploy {
            "diplomatic_connection"
        } else {
            "mercantile_connection"
        });
        if matches!(self.card_loc[card], CardLoc::Hand(_)) {
            self.pending_roll = Some(PendingRoll {
                deploy,
                pres,
                dice,
                roll,
                firm: None,
            });
        } else {
            self.resolve_check(deploy, pres, roll);
        }
    }

    /// The pending check stands (no Connection played): apply its result.
    pub(crate) fn finish_check(&mut self) -> bool {
        if self.bm_window(BmWindow::Reroll) {
            return true;
        }
        let c = self.pending_roll.take().unwrap();
        match c.firm {
            Some(m) => self.firm_rolled(m, c.roll),
            None => self.resolve_check(c.deploy, c.pres, c.roll),
        }
        false
    }

    pub(crate) fn resolve_check(&mut self, deploy: bool, p: u8, r: Roll) {
        if deploy {
            return self.deploy_result(p, r.kind);
        }
        match r.kind {
            Chk::Success => {
                self.traded[p as usize] = true;
                let ships = self.ships_in_zone(p);
                let init = ships as i32 - r.successes as i32;
                self.ctx.queue = self.firm_queue_with_company(p, init);
                self.ctx.amounts.clear();
                self.ctx.k = ships;
                self.ctx.cards.clear();
                self.ctx.flag = false;
                self.ctx.n = 0;
                self.ctx.j = 12;
            }
            // the failed Trade may be tried again now or after the other positions
            Chk::Failure => {
                self.ctx.pos.push(TRADE);
                self.ctx.j = 1;
            }
            Chk::Catastrophe => {
                self.dismiss(Office::President(p));
                self.ctx.j = 1;
            }
        }
        if r.kind == Chk::Success {
            self.ctx.flag2 = false;
        }
    }

    /// Fillers with their initiative: the Company (it traded) and the firms of this zone.
    fn firm_queue_with_company(&mut self, p: u8, init: i32) -> Vec<(i32, u32)> {
        let mut q = self.firm_queue(p);
        q.push((init, COMPANY));
        q
    }

    /// Firms of this Presidency's zone that traded, with their initiative.
    fn firm_queue(&mut self, p: u8) -> Vec<(i32, u32)> {
        (0..self.n())
            .filter_map(|s| {
                let f = self.firms[s as usize].as_ref()?;
                let i = f
                    .initiative
                    .filter(|_| f.strategy.is_some_and(|st| st.zone == Some(p)))?;
                Some((i, s as u32))
            })
            .collect()
    }

    /// Ties in initiative: the operating President decides; if the President is vacant
    /// or did not trade, the Chairman marker does (rulebook, Filling Orders as a Firm).
    pub(crate) fn tie_decider(&self, p: u8) -> u8 {
        match self.president_seat(p) {
            Some(s) if self.traded[p as usize] => s,
            _ => self.chair_seat(),
        }
    }

    fn next_filler(&mut self, who: u32) {
        let pos = self.ctx.queue.iter().position(|e| e.1 == who).unwrap();
        self.ctx.queue.remove(pos);
        self.ctx.amounts.push(who);
    }

    pub(crate) fn legal_fill_order(&self) -> Vec<Action> {
        let low = self.ctx.queue.iter().map(|e| e.0).min().unwrap();
        self.ctx
            .queue
            .iter()
            .filter(|e| e.0 == low)
            .map(|e| Action::Select(if e.1 == COMPANY { TOKEN } else { e.1 as u8 }))
            .collect()
    }

    pub(crate) fn do_fill_order(&mut self, a: Action) {
        if let Action::Select(x) = a {
            self.next_filler(if x == TOKEN { COMPANY } else { x as u32 });
        }
    }

    /// Writer placement options for the Company.
    pub(crate) fn place_options(&self, p: u8) -> Vec<Action> {
        let home = PRES_REGION[p as usize];
        let declared = &self.ctx.list;
        let allowed = |r: u8| r == home || declared.contains(&(r as u32));
        let mut orders: Vec<usize> = vec![];
        if self.ctx.cards.is_empty() {
            let hp = data().home_port(home).unwrap();
            if !self.orders[hp].closed && self.order_empty_for_company(hp) {
                orders.push(hp);
            }
        } else {
            for &placed in &self.ctx.cards {
                for &c in &data().orders[placed as usize].conn {
                    let c = c as usize;
                    if !orders.contains(&c)
                        && !self.ctx.cards.contains(&(c as u8))
                        && allowed(data().orders[c].region)
                        && !self.orders[c].closed
                        && self.order_empty_for_company(c)
                    {
                        orders.push(c);
                    }
                }
            }
        }
        let mut owners: Vec<u8> = self.writers[p as usize].clone();
        owners.sort();
        owners.dedup();
        if owners.is_empty() {
            owners.push(TOKEN);
        }
        let mut v = vec![];
        for &o in &orders {
            for &w in &owners {
                v.push(Action::Place {
                    owner: w,
                    order: o as u8,
                });
            }
        }
        v
    }

    pub(crate) fn legal_trade_place(&self) -> Vec<Action> {
        self.place_options(self.pres_in_progress())
    }

    pub(crate) fn do_place(&mut self, a: Action) {
        let p = self.pres_in_progress();
        let Action::Place { owner, order } = a else {
            return;
        };
        let o = order as usize;
        let value = self.fill_value(o);
        if owner == TOKEN {
            self.orders[o].filled = 1;
        } else {
            let pos = self.writers[p as usize]
                .iter()
                .position(|&x| x == owner)
                .unwrap();
            self.writers[p as usize].remove(pos);
            self.orders[o].writer = Some((owner, p));
            // writers pay at the end (see company_fill_done)
            self.ctx.units.push(Unit::Officer(owner));
            if Some(owner) == self.crown {
                self.favor(self.president_seat(p).unwrap(), Favor::CrownWriter, 1);
            }
        }
        self.balance += value as i32;
        self.ctx.cards.push(order);
        self.ctx.k -= 1;
        self.ctx.n += 1;
    }

    fn company_fill_done(&mut self, p: u8) {
        let filled = self.ctx.n;
        let (pres, before) = (self.president_seat(p), self.cash_now());
        let value: u32 = self.ctx.cards.iter().map(|&o| data().orders[o as usize].value).sum();
        self.note(serde_json::json!({"note": "trade", "presidency": p, "orders": self.ctx.cards, "value": value}));
        // President: £1 per order filled (or to the Balance with Trade Regulations)
        if self.law_on("trade_regulations") {
            self.balance += filled as i32;
        } else if let Some(s) = pres {
            self.bonus(Office::President(p), s, filled);
        }
        // Writers' owners
        let per = if self.law_on("writer_privileges") {
            2
        } else {
            1
        };
        let writers: Vec<u8> = self
            .ctx
            .units
            .iter()
            .filter_map(|u| {
                if let Unit::Officer(o) = u {
                    Some(*o)
                } else {
                    None
                }
            })
            .collect();
        for w in writers {
            if self.law_on("writer_graft_reform") {
                self.balance += 1;
            } else {
                self.gain(w, per);
            }
        }
        self.note_cash("trade", &before);
        self.ctx.units.clear();
        self.ctx.cards.clear();
        self.ctx.k = 0;
        self.ctx.n = 0;
    }

    // ============================================================ Commander

    pub(crate) fn legal_ally_buy(&self) -> Vec<Action> {
        let p = self.pres_in_progress();
        let mut v = vec![Action::Done];
        if self.president_seat(p).is_none() {
            return v;
        }
        for (i, a) in data().allies.iter().enumerate() {
            if self.ally_army(i) == p && self.ally_active[i] == 0 && self.pres_treasury(p) >= a.cost
            {
                v.push(Action::BuyAlly(i as u8));
            }
        }
        v
    }

    fn buy_ally(&mut self, a: u8) {
        let p = self.pres_in_progress();
        let cost = data().allies[a as usize].cost;
        self.treasury[Office::President(p).ix()] -= cost;
        self.ally_active[a as usize] = 1;
    }

    pub(crate) fn do_ally_buy(&mut self, a: Action) {
        let p = self.pres_in_progress();
        match a {
            Action::BuyAlly(i) => {
                let pres = self.president_seat(p);
                // handbook p.11: a President who paid for one "must give consent" to them all
                let consented = self.alliance_payers().any(|seat| Some(seat) == pres);
                if pres == self.armies[p as usize].commander || consented {
                    self.buy_ally(i);
                } else {
                    self.ctx.target = i;
                    self.ctx.j = 21;
                }
            }
            _ => self.ctx.j = 22,
        }
    }

    pub(crate) fn legal_ally_approve(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_ally_approve(&mut self, a: Action) {
        if a == Action::Yes {
            self.buy_ally(self.ctx.target);
            let p = self.pres_in_progress();
            if self.armies[p as usize].commander == self.crown {
                self.favor(self.president_seat(p).unwrap(), Favor::CrownAlliance, 1);
            }
        }
        self.ctx.j = 20;
    }

    /// Deploy targets (rulebook "Deploy" step 1).
    pub(crate) fn legal_deploy_target(&self) -> Vec<Action> {
        let p = self.pres_in_progress();
        let mut v = vec![Action::Done];
        let home = PRES_REGION[p as usize];
        let mut targets: Vec<u8> = vec![home];
        for r in 0..REGIONS as u8 {
            if self.regions[r as usize].ctrl == Some(p) && !targets.contains(&r) {
                targets.push(r);
            }
        }
        // only a region the Company controls opens its neighbours, the home region included
        // (older games opened them around any home region)
        let mut assoc = targets.clone();
        if self.rules_v21() {
            assoc.retain(|&r| self.regions[r as usize].ctrl == Some(p));
        }
        for &a in &assoc {
            for &n in &data().regions[a as usize].adj {
                if !targets.contains(&n) {
                    targets.push(n);
                }
            }
        }
        targets.sort();
        let potential = self.active_dice(p);
        for r in targets {
            if PRES_REGION.contains(&r) && r != home {
                continue;
            }
            let reg = &self.regions[r as usize];
            if let Some(c) = reg.ctrl {
                if c != p {
                    continue;
                }
                let closed = self.region_orders(r).any(|o| self.orders[o].closed);
                if !closed && reg.unrest == 0 {
                    continue;
                }
            }
            if potential > self.empire_strength(r) {
                v.push(Action::Region(r));
            }
        }
        v
    }

    /// The pieces of Army `p` that are not exhausted, like ones together.
    pub(crate) fn ready_units(&self, p: u8) -> Vec<Unit> {
        let army = &self.armies[p as usize];
        let officers = army.officers.iter().filter(|o| !o.1).map(|o| Unit::Officer(o.0));
        let regiments = (0..army.regiments).map(|_| Unit::Regiment);
        let allies = (0..7)
            .filter(|&i| self.ally_army(i) == p && self.ally_active[i] == 1)
            .map(|i| Unit::Ally(i as u8));
        let mut units: Vec<Unit> = officers.chain(regiments).chain(allies).collect();
        units.sort();
        units
    }

    pub(crate) fn active_dice(&self, p: u8) -> u32 {
        self.ready_units(p).into_iter().map(Unit::value).sum()
    }

    pub(crate) fn do_deploy_target(&mut self, a: Action) {
        match a {
            Action::Region(r) => {
                // officers of failed attempts there share the loot
                if r != self.ctx.target {
                    self.ctx.used_other = 0;
                    self.ctx.survivors.clear();
                }
                self.ctx.target = r;
                self.ctx.cur = 0;
                self.ctx.amounts.clear();
                self.ctx.j = 23;
            }
            _ => self.ctx.j = 1,
        }
    }

    pub(crate) fn legal_deploy_exhaust(&self) -> Vec<Action> {
        let mut v = if self.rules_v14() && self.ctx.cur > 0 {
            vec![]
        } else {
            vec![Action::Done]
        };
        let mut units = self.ready_units(self.pres_in_progress());
        units.dedup();
        v.extend(units.into_iter().map(Action::Exhaust));
        let pen = self.empire_strength(self.ctx.target);
        if self.ctx.cur > pen {
            v.push(Action::Roll);
        }
        v
    }

    pub(crate) fn do_deploy_exhaust(&mut self, a: Action) {
        let p = self.pres_in_progress();
        if a == Action::Done && self.rules_v21() {
            // no roll: the pieces are ready again and the Commander may pick another region
            self.exchange_units(self.ctx.units.clone(), vec![]);
            self.ctx.j = 22;
            return;
        }
        // the pieces of this attempt, which players may pay the Crown to exchange
        match a {
            Action::Exhaust(unit) => self.ctx.units.push(unit),
            _ => self.ctx.units.clear(),
        }
        match a {
            Action::Exhaust(Unit::Officer(o)) => {
                let pos = self.armies[p as usize]
                    .officers
                    .iter()
                    .position(|x| x.0 == o && !x.1)
                    .unwrap();
                self.armies[p as usize].officers[pos].1 = true;
                self.ctx.amounts.push(o as u32);
                self.ctx.cur += 1;
            }
            Action::Exhaust(Unit::Regiment) => {
                self.armies[p as usize].regiments -= 1;
                self.armies[p as usize].exhausted_regiments += 1;
                self.ctx.used_other += 1;
                self.ctx.cur += 1;
            }
            Action::Exhaust(Unit::Ally(i)) => {
                self.ally_active[i as usize] = 2;
                self.ctx.used_other += 1;
                self.ctx.cur += data().allies[i as usize].strength;
            }
            Action::Roll => self.deploy_roll(p),
            _ => {
                if self.rules_v13() {
                    self.ctx.cur = 0;
                    self.ctx.amounts.clear();
                    self.ctx.used_other = 0;
                    self.ctx.survivors.clear();
                }
                self.ctx.j = 1;
            }
        }
    }

    /// Handbook p.12: ready pieces exhausted for this attempt, and exhaust others instead.
    pub(crate) fn exchange_units(&mut self, ready: Vec<Unit>, exhaust: Vec<Unit>) {
        let p = self.pres_in_progress();
        let army = &mut self.armies[p as usize];
        for unit in ready {
            let pos = self.ctx.units.iter().position(|&u| u == unit).unwrap();
            self.ctx.units.remove(pos);
            self.ctx.cur -= unit.value();
            match unit {
                Unit::Officer(o) => {
                    army.officers.iter_mut().find(|x| **x == (o, true)).unwrap().1 = false;
                    let pos = self.ctx.amounts.iter().position(|&x| x == o as u32).unwrap();
                    self.ctx.amounts.remove(pos);
                }
                Unit::Regiment => {
                    army.regiments += 1;
                    army.exhausted_regiments -= 1;
                    self.ctx.used_other -= 1;
                }
                Unit::Ally(i) => {
                    self.ally_active[i as usize] = 1;
                    self.ctx.used_other -= 1;
                }
            }
        }
        for unit in exhaust {
            self.do_deploy_exhaust(Action::Exhaust(unit));
        }
    }

    pub(crate) fn deploy_roll(&mut self, p: u8) {
        let r = self.ctx.target;
        let dice = self.ctx.cur - self.empire_strength(r);
        self.ctx.cur = 0;
        let roll = self.roll_check_for(dice, "deploy", Some(p as usize));
        self.checked(true, p, dice, roll);
    }

    fn deploy_result(&mut self, p: u8, kind: Chk) {
        let (r, cmd) = (self.ctx.target, self.armies[p as usize].commander.unwrap());
        let exhausted = &self.ctx.amounts;
        let crown_officers = self.crown.is_some_and(|c| exhausted.contains(&(c as u32)));
        // 3. check for losses after every attempt, whatever its result
        self.deploy_losses(p);
        match kind {
            // retry the same target or choose another Deploy action.
            Chk::Failure if self.rules_v13() => self.ctx.j = 22,
            Chk::Failure if Some(cmd) == self.crown => self.ctx.j = 22,
            Chk::Failure => {}
            Chk::Catastrophe => {
                self.trophies_lose_half(cmd);
                self.armies[p as usize].commander = None;
                self.note(serde_json::json!({"note": "commanderLost", "seat": cmd, "army": p}));
                self.ctx.j = 1;
            }
            Chk::Success => {
                // handbook p.11, before the region changes hands
                match self.regions[r as usize].ctrl {
                    None if crown_officers => self.favor(cmd, Favor::DeployCrownOfficers, 1),
                    Some(q) if self.crown_presides(q) && self.crown_writers(q) > 0 => {
                        self.favor(cmd, Favor::DeployCrownRegion, 1)
                    }
                    _ => {}
                }
                self.deploy_success(p, r, cmd);
                self.ctx.j = 22;
            }
        }
    }

    /// Roll a die per officer exhausted in this attempt (never regiments): a 6 returns
    /// the officer to its owner's supply. Survivors are kept for the loot.
    pub(crate) fn deploy_losses(&mut self, p: u8) {
        for o in std::mem::take(&mut self.ctx.amounts)
            .into_iter()
            .map(|x| x as u8)
        {
            if self.die() == 6 {
                self.note(serde_json::json!({"note": "officerLost", "seat": o, "army": p}));
                if let Some(pos) = self.armies[p as usize]
                    .officers
                    .iter()
                    .position(|x| x.0 == o && x.1)
                {
                    self.armies[p as usize].officers.remove(pos);
                }
            } else {
                self.ctx.survivors.push(o);
            }
        }
    }

    pub(crate) fn deploy_success(&mut self, p: u8, r: u8, cmd: u8) {
        let survivors = std::mem::take(&mut self.ctx.survivors);
        // 1. divide loot
        let reg = self.regions[r as usize];
        let mut loot = reg.tower as u32 * 4
            + if reg.loot_up {
                data().regions[r as usize].loot_token.value
            } else {
                0
            };
        loot = loot.max(survivors.len() as u32 + 1);
        let before = self.cash_now();
        if self.law_on("treasure_reform") {
            self.balance += loot as i32;
        } else {
            self.divide_loot(cmd, loot, &survivors, self.ctx.used_other);
        }
        // regiments' share, and that of other Presidencies' officers, goes to the bank
        let shared: u32 = self.cash_now().iter().zip(&before).map(|(now, was)| now - was).sum();
        self.note(serde_json::json!({"note": "loot", "region": r, "amount": loot, "toBalance": self.law_on("treasure_reform"), "bank": loot - shared}));
        self.note_cash("loot", &before);
        // 2. trophies
        self.players[cmd as usize].trophies += reg.tower as u32;
        self.remove_dome(r);
        // 3. impose order
        for o in self.region_orders(r) {
            self.orders[o].closed = false;
        }
        self.regions[r as usize].unrest = 0;
        // 4. form governorship
        if self.regions[r as usize].ctrl.is_none() {
            self.regions[r as usize].ctrl = Some(p);
            self.regions[r as usize].loot_up = false;
            if self.rules_v18() && !self.gov_order.contains(&r) {
                self.gov_order.push(r);
            }
            if !self.in_play(Office::GovernorGeneral) {
                self.offices[Office::Governor(r).ix()].in_play = true;
            }
            if self.elephant.tail == r && self.elephant.head.is_some() {
                self.elephant.head = None;
            }
        }
        self.ctx.amounts.clear();
        self.ctx.used_other = 0;
    }

    /// Rulebook "Dividing Loot".
    pub(crate) fn divide_loot(&mut self, cmd: u8, mut loot: u32, officers: &[u8], others: u32) {
        let order = self.clockwise(cmd);
        while loot > 0 {
            for &s in &order {
                let due = officers.iter().filter(|&&o| o == s).count() as u32 + (s == cmd) as u32;
                let pay = due.min(loot);
                self.gain(s, pay);
                loot -= pay;
                if loot == 0 {
                    return;
                }
            }
            loot -= others.min(loot);
        }
    }

    /// Remove tower and dome; if it was a capital remove all matching flags.
    pub(crate) fn remove_dome(&mut self, r: u8) {
        let flag = self.regions[r as usize].flag;
        let cap = self.is_capital(r);
        let reg = &mut self.regions[r as usize];
        reg.tower = 0;
        reg.dome = false;
        reg.flag = None;
        if let Some(f) = flag {
            if cap {
                for x in self.regions.iter_mut() {
                    if x.flag == Some(f) {
                        x.flag = None;
                    }
                }
                self.cap[f as usize] = None;
            } else {
                self.empire_decline(f);
            }
        }
    }

    /// An empire reduced to its capital alone loses its flag.
    pub(crate) fn empire_decline(&mut self, f: u8) {
        let members: Vec<usize> = (0..REGIONS)
            .filter(|&x| self.regions[x].flag == Some(f))
            .collect();
        if members.len() <= 1 {
            for x in members {
                self.regions[x].flag = None;
            }
            self.cap[f as usize] = None;
        }
    }

    // ============================================================ Governors

    pub(crate) fn legal_administer(&self) -> Vec<Action> {
        vec![Action::Administer, Action::Done]
    }

    pub(crate) fn do_administer(&mut self, a: Action) {
        let r = self.ctx.target;
        if a != Action::Administer {
            self.ctx.pool = 0;
            return;
        }
        let g = self.holder(Office::Governor(r)).unwrap();
        let roll = self.roll_check_for(self.ctx.pool, "administer", Some(Office::Governor(r).ix()));
        let fail_unrest = if self.law_on("zamindar_taxes") { 2 } else { 1 };
        self.ctx.pool -= 1;
        match roll.kind {
            Chk::Success => {
                self.bonus(
                    Office::Governor(r),
                    g,
                    if self.ctx.prev_fail { 2 } else { 1 },
                );
                self.ctx.prev_fail = false;
                self.ctx.j = 31;
            }
            Chk::Failure => {
                self.regions[r as usize].unrest += fail_unrest;
                self.ctx.prev_fail = true;
            }
            Chk::Catastrophe => {
                self.regions[r as usize].unrest += fail_unrest;
                self.dismiss(Office::Governor(r));
                self.ctx.pool = 0;
            }
        }
    }

    pub(crate) fn legal_administer_choose(&self) -> Vec<Action> {
        let mut v = vec![
            Action::Tax { to_company: true },
            Action::Tax { to_company: false },
        ];
        if self.total_ship_pieces() < SHIP_PIECES
            || (self.rules_v14() && self.regions[self.ctx.target as usize].ship)
        {
            v.push(Action::BuildShip);
        }
        if self.regiments_in_play() < REGIMENTS as u32 {
            v.push(Action::Regiment);
        }
        v
    }

    pub(crate) fn do_administer_choose(&mut self, a: Action) {
        let p = self.pres_in_progress();
        let r = self.ctx.target;
        let governor = self.holder(Office::Governor(r)).unwrap();
        let crown_presidency = self.crown_presides(p);
        match a {
            Action::BuildShip => {
                if self.regions[r as usize].ship {
                    self.regions[r as usize].ship = false;
                    self.company_ships[p as usize] += 1;
                    if crown_presidency {
                        self.favor(governor, Favor::ShipToCrown, 1);
                    }
                } else {
                    self.regions[r as usize].ship = true;
                }
            }
            Action::Regiment => {
                self.armies[p as usize].regiments += 1;
                self.foundry_bonus();
                if crown_presidency {
                    self.governor_favor(governor, a, Favor::RegimentToCrown);
                }
            }
            Action::Tax { to_company } => {
                if to_company {
                    self.balance += 2;
                } else {
                    self.treasury[Office::President(p).ix()] += 2;
                    if crown_presidency {
                        self.governor_favor(governor, a, Favor::MoneyToCrown);
                    }
                }
                self.ctx.taxes += 1;
                if self.ctx.taxes > 1 {
                    self.regions[r as usize].unrest += 1;
                }
            }
            _ => {}
        }
        self.ctx.j = 30;
    }

    /// Handbook p.10: a Governor's Tax and Regiment favors are made once per turn per Presidency.
    fn governor_favor(&mut self, governor: u8, a: Action, favor: Favor) {
        let made = self.ctx.tried.iter().any(|(_, x)| *x == a);
        if made || Some(governor) == self.crown {
            return;
        }
        self.ctx.tried.push((governor, a));
        self.favor(governor, favor, 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn madras_turn() -> State {
        let mut s = State::new(Config { players: 4, scenario: Scenario::S1710, seed: 3, ..Config::default() }).unwrap();
        for r in s.regions.iter_mut() {
            r.ctrl = None;
        }
        s.ctx = Ctx::default();
        s.ctx.i = 5; // Madras
        s.offices[Office::President(1).ix()].holder = Some(0);
        s
    }

    #[test]
    fn deploy_targets_are_home_assoc_and_their_neighbours() {
        // Deploy step 1: never another President's home; Madras borders only Hyderabad and Mysore
        let s = madras_turn();
        let t: Vec<Action> = s.legal_deploy_target();
        for a in t {
            if let Action::Region(r) = a {
                assert!([MADRAS, HYDERABAD, MYSORE].contains(&r), "region {r}");
            }
        }
    }

    #[test]
    fn neighbours_are_targets_only_once_the_home_region_is_company_controlled() {
        // Deploy step 1: "a region that shares a border with a region associated with your Presidency"
        let targets = |s: &State| s.legal_deploy_target()[1..].to_vec();
        let mut s = madras_turn();
        s.armies[1].regiments = 20;
        assert_eq!(targets(&s), vec![Action::Region(MADRAS)]);
        s.regions[MADRAS as usize].ctrl = Some(1);
        s.regions[MADRAS as usize].unrest = 1;
        assert_eq!(targets(&s), [HYDERABAD, MYSORE, MADRAS].map(Action::Region));
        s.regions[MADRAS as usize].ctrl = None;
        s.config.version = Some(20);
        assert_eq!(targets(&s).len(), 3, "older games keep their targets");
    }

    #[test]
    fn dead_trade_and_commander_are_not_offered() {
        // No Dead Actions: a £0 treasury and no dice leave nothing to choose
        let mut s = madras_turn();
        s.treasury[Office::President(1).ix()] = 0;
        s.armies[1].commander = Some(1);
        s.armies[1].officers.clear();
        s.armies[1].regiments = 0;
        s.ctx.pos = vec![TRADE, COMMANDER];
        s.ctx.j = 1;
        s.op_presidency(1);
        assert_ne!(s.decision.kind, Kind::PresOrder);
        assert_ne!(s.decision.kind, Kind::TradeDeclare);
        assert_ne!(s.decision.kind, Kind::DeployTarget);
    }
}

#[cfg(test)]
mod audit_tests {
    use super::*;

    #[test]
    fn deploy_records_gov_order_when_regions_become_controlled() {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        for r in s.regions.iter_mut() {
            r.ctrl = None;
            r.tower = 1;
            r.flag = None;
            r.loot_up = false;
        }
        s.gov_order.clear();
        s.offices[Office::President(1).ix()].holder = Some(0);
        s.armies[1].commander = Some(0);
        s.ctx = Ctx::default();
        s.deploy_success(1, MYSORE, 0);
        s.deploy_success(1, MADRAS, 0);
        assert_eq!(s.gov_order, vec![MYSORE, MADRAS]);
        assert_eq!(s.regions[MYSORE as usize].ctrl, Some(1));
    }

    #[test]
    fn failed_deploy_returns_to_target_selection() {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        for r in s.regions.iter_mut() {
            r.ctrl = None;
            r.tower = 0;
            r.flag = None;
        }
        s.cap = [None; 3];
        s.ctx = Ctx::default();
        s.ctx.i = 5; // Madras
        s.ctx.j = 23;
        s.ctx.target = MYSORE;
        s.offices[Office::President(1).ix()].holder = Some(0);
        s.armies[1].commander = Some(0);
        s.armies[1].officers = vec![(0, false), (0, false)];
        s.deploy_result(1, crate::flow::Chk::Failure);
        assert_eq!(s.ctx.j, 22, "failure allows choosing the same or another target");
    }
}

#[cfg(test)]
mod v15_audit_tests {
    use super::*;

    #[test]
    fn vacant_presidency_with_crown_chairman_gives_the_button_holder_the_order_choice() {
        let mut s = State::new(Config {
            players: 2,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        let crown = s.crown.unwrap();
        s.offices[Office::Chairman.ix()].holder = Some(crown);
        s.armies[0].commander = Some(0);
        s.regions[BOMBAY as usize].ctrl = Some(0);
        s.offices[Office::Governor(BOMBAY).ix()].holder = Some(1);
        s.button = Some(0);
        s.phase = Phase::Operation;
        s.ctx = Ctx { i: 4, j: 1, pos: vec![COMMANDER, BOMBAY as u32], ..Ctx::default() };
        assert!(s.op_presidency(0));
        assert_eq!(s.decision.kind, Kind::PresOrder);
        assert_eq!((s.decision.seat, s.decision.proxy), (Some(0), Some(crown)));
        assert_eq!(s.legal_actions().len(), 2);
        let chosen = s.legal_actions()[0].clone();
        s = s.apply(0, &chosen).unwrap();
        assert_eq!(s.button, Some(1), "the Button passed after the free choice");
    }
}

#[cfg(test)]
mod v14_audit_tests {
    use super::*;

    #[test]
    fn administer_completes_a_partial_ship_when_the_pool_is_full() {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1813,
            seed: 1,
            ..Config::default()
        })
        .unwrap();
        s.company_ships = [0; ZONES];
        s.company_ships[0] = SHIP_PIECES as u8 - 1;
        s.regions[2].ship = true;
        s.ctx.target = 2;
        assert_eq!(s.total_ship_pieces(), SHIP_PIECES);
        assert!(s.legal_administer_choose().contains(&Action::BuildShip));
    }
}
