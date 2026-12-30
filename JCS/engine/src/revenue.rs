//! Phases V and VI: Bonuses and Revenue.

use crate::action::*;
use crate::blackmail::BmWindow;
use crate::data::*;
use crate::state::*;

impl State {
    pub(crate) fn ph_bonuses(&mut self) -> bool {
        let before = self.cash_now();
        for i in 0..SHIPYARDS {
            if let Some(o) = self.sy_owner[i] {
                // fitted in a sea zone or on a firm's charter (Purchase Shipyard; Acquiring Ships as a Firm)
                if self.ships[i].loc != ShipLoc::Yard {
                    self.gain(o, 1);
                }
            }
        }
        for i in 0..WORKSHOPS {
            if let Some(o) = self.ws_owner[i] {
                if !self.ws_invested[i] {
                    self.gain(o, 1);
                }
            }
        }
        if self.law_on("inclosure_acts") {
            for slot in 0..5 {
                for k in 0..self.prizes[slot].len() {
                    let o = self.prizes[slot][k];
                    self.gain(o, 1);
                }
            }
        }
        self.note_cash("bonuses", &before);
        self.go(Phase::Revenue)
    }

    /// Company expenses (rulebook "Expenses").
    fn company_expenses(&self) -> u32 {
        let per_debt = if self.law_on("company_aids_government") {
            2
        } else {
            1
        };
        let mut e = self.debt as u32 * per_debt;
        let sepoy = self.law_on("sepoy_recruitment");
        for a in &self.armies {
            e += a.officers.len() as u32;
            if !sepoy {
                e += a.regiments as u32 + a.exhausted_regiments as u32;
            }
        }
        for z in 0..ZONES as u8 {
            e += self.ships_in_zone(z);
        }
        e
    }

    pub(crate) fn ph_revenue(&mut self) -> bool {
        loop {
            match self.ctx.j {
                // Company Fraud window
                0 => {
                    if self.bm_window(BmWindow::Revenue) {
                        return true;
                    }
                    self.ctx.j = 1;
                }
                1 => {
                    if self.deregulated && self.firm_revenue_wait() {
                        return true;
                    }
                    self.ctx.j = 2;
                }
                2 => {
                    if self.law_on("calico_acts") && !self.deregulated {
                        self.balance -= self.balance / 7;
                    }
                    let exp = self.company_expenses() as i32;
                    self.note(serde_json::json!({"note": "expenses", "amount": exp, "balance": self.balance}));
                    if self.balance >= exp {
                        self.balance -= exp;
                        self.ctx.j = 4;
                        continue;
                    }
                    if self.law_on("royal_protection") && self.chairman().is_some() {
                        self.ctx.j = 3;
                        let ch = self.chairman().unwrap();
                        self.decide(ch, Kind::RoyalProtection);
                        return true;
                    }
                    self.take_loans(exp);
                    self.ctx.j = 4;
                }
                3 => {
                    // answered: Royal Protection decision was handled in do_royal_protection
                    self.ctx.j = 4;
                }
                4 => {
                    // failure from the loans ends the game at once, before the Expectations step
                    self.check_expectations();
                    if self.failed_pending {
                        self.end_game(true);
                        return false;
                    }
                    self.ctx.j = 5;
                    self.ctx.k = 0;
                }
                5 => {
                    let ch = self.chairman();
                    if let Some(ch) = ch {
                        if self.total_shares() > 0 && self.balance >= self.total_shares() as i32 {
                            self.decide(ch, Kind::Dividends);
                            return true;
                        }
                    }
                    if self.ctx.k > self.expectations() {
                        self.set_standing(1);
                    }
                    self.ctx.j = 6;
                }
                // scandals and the Envoy to the Mughals, before Events in India
                _ => {
                    let window = if self.rules_v16() {
                        BmWindow::Scandals
                    } else {
                        BmWindow::AfterRevenue
                    };
                    if self.bm_window(window) {
                        return true;
                    }
                    return self.go(Phase::Events);
                }
            }
        }
    }

    pub(crate) fn check_expectations(&mut self) {
        if !self.failed_pending && self.balance < self.expectations() as i32 {
            self.note(serde_json::json!({"note": "expectations", "balance": self.balance, "expected": self.expectations()}));
            self.set_standing(-1);
        }
    }

    pub(crate) fn take_loans(&mut self, exp: i32) {
        let mut loans = 0u32;
        let mut bal = self.balance;
        while bal < exp {
            bal += 5;
            loans += 1;
        }
        self.debt = (self.debt as u32 + loans).min(DEBT_MAX as u32) as u8;
        self.note(serde_json::json!({"note": "loans", "loans": loans, "debt": self.debt}));
        self.balance = 0;
        if self.rules_v15() {
            // Public Embarrassment counts all emergency loans taken this turn (rulebook p.738).
            let before = self.loans_this_turn;
            self.loans_this_turn = before.saturating_add(loans as u8);
            let penalty = |n: u8| if n == 0 { 0 } else if n >= 3 { -2 } else { -1 };
            let delta = penalty(self.loans_this_turn) - penalty(before);
            if delta != 0 {
                self.set_standing(delta);
            }
        } else {
            self.loans_this_turn = loans as u8;
            self.set_standing(if loans >= 3 { -2 } else { -1 });
        }
    }

    pub(crate) fn legal_royal_protection(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_royal_protection(&mut self, a: Action) {
        let exp = self.company_expenses() as i32;
        if a == Action::Yes {
            // discard the law: no loans, remaining expenses cancelled
            let l = data().law_ix("royal_protection") as u8;
            self.passed.retain(|&x| x != l);
            self.law_discard.push(l);
            self.balance = (self.balance - exp).max(0);
        } else {
            self.take_loans(exp);
        }
        self.ctx.j = 4;
    }

    pub(crate) fn legal_dividends(&self) -> Vec<Action> {
        vec![Action::Dividend, Action::Done]
    }

    pub(crate) fn do_dividends(&mut self, a: Action) {
        if a == Action::Dividend {
            let (shares, before) = (self.total_shares(), self.cash_now());
            self.balance -= shares as i32;
            for s in 0..self.n() {
                let n = self.shares_of(s);
                self.gain(s, n);
            }
            self.note_cash("dividend", &before);
            self.ctx.k += shares;
        } else {
            // finished: expectation check happens in the phase
            if self.ctx.k > self.expectations() {
                self.set_standing(1);
            }
            self.ctx.j = 6;
        }
    }
}
