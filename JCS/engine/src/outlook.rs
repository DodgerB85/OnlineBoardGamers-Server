//! Read-only extras of the view: what an option would lead to, found by running the real rules on a copy.
//! Only steps without dice or draws are run, so nothing hidden shows.

use crate::action::*;
use crate::data::DEBT_MAX;
use crate::state::*;
use serde_json::{Value, json};

impl State {
    /// For the choices that decide on emergency loans or a firm's life: one entry per legal action.
    pub(crate) fn outlook(&self) -> Vec<Value> {
        let run = |a: &Action| match self.decision.kind {
            Kind::RoyalProtection => self.loan_outlook(a),
            Kind::FirmEmergency | Kind::FirmMerge => self.firm_outlook(a),
            _ => unreachable!(),
        };
        match self.decision.kind {
            Kind::RoyalProtection | Kind::FirmEmergency | Kind::FirmMerge => {
                self.legal_actions().iter().map(run).collect()
            }
            _ => vec![],
        }
    }

    /// Up to the Expectations step: the events after it roll dice.
    fn loan_outlook(&self, a: &Action) -> Value {
        let mut s = self.clone();
        s.loans_this_turn = 0;
        s.do_royal_protection(a.clone());
        let loans = s.loans_this_turn;
        // again with the loans of earlier this turn, which count for Public Embarrassment
        let mut s = self.clone();
        s.do_royal_protection(a.clone());
        s.check_expectations();
        json!({"option": a, "loans": loans, "debt": s.debt, "balance": s.balance, "standing": s.standing, "fails": s.failed_pending})
    }

    fn firm_outlook(&self, a: &Action) -> Value {
        let m = self.ctx.list[self.ctx.i] as u8;
        let mut s = self.clone();
        if self.decision.kind == Kind::FirmEmergency {
            s.do_firm_emergency(a.clone());
        } else {
            s.do_firm_merge(a.clone());
        }
        let f = s.firms[m as usize].as_ref().unwrap();
        let short = s.firm_expenses(m).saturating_sub(f.london + f.india);
        s.firm_revenue_wait();
        let value = s.firms[m as usize].as_ref().map(|f| f.value);
        json!({"option": a, "firm": m, "short": short, "dissolved": value.is_none(), "value": value})
    }

    /// Debt advances the Chairman may still take without a poll, and the shares that decide one.
    pub(crate) fn debt_consent(&self) -> Option<Value> {
        let ch = self.chairman()?;
        if !matches!(self.decision.kind, Kind::ChairmanDebt | Kind::ChairmanAllocate | Kind::DebtConsent) {
            return None;
        }
        let mut s = self.clone();
        let mut free = 0;
        while s.debt < DEBT_MAX {
            let debt = s.debt;
            s.do_allocate(Action::TakeDebt);
            if s.debt == debt {
                break;
            }
            free += 1;
        }
        let others = (0..self.n()).filter(|&o| o != ch && self.shares_of(o) > 0).count();
        Some(json!({"free": free, "own": self.shares_of(ch), "total": self.total_shares(), "others": others}))
    }

    /// Votes each seat can still cast from public holdings: cash, and enterprises not rotated yet.
    pub(crate) fn vote_table(&self) -> Vec<Value> {
        (0..self.n())
            .map(|s| {
                let items: Vec<Value> = self
                    .voting_items(s)
                    .into_iter()
                    .filter(|&(owner, e)| self.item_votes(e) > 0 && !self.vote_item_used(owner, e))
                    .map(|(owner, e)| json!({"owner": owner, "ent": e, "votes": self.item_votes(e)}))
                    .collect();
                // what the policy on the table would cost this family in tax if the law passes
                let tax = self.vote.policy.map_or(0, |p| {
                    let (cons, token, window) = crate::data::DIAL[p];
                    if cons == 0 { self.tax_items(s, token).len() as u32 + self.policy_window_passes(cons, window) * self.windows_of(s) } else { 0 }
                });
                // Indian Famine: the policy happens a second time
                let famine = self.vote.law.is_some_and(|l| crate::data::data().laws[l as usize].id == "relief_demanded_for_indian_famine");
                json!({"cash": self.players[s as usize].cash / self.vote_price(), "items": items, "tax": if famine { 2 * tax } else { tax }})
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game() -> State {
        State::new(Config { players: 3, seed: 5, ..Config::default() }).unwrap()
    }

    #[test]
    fn the_ballot_tells_each_family_the_tax_it_would_pay() {
        let mut taxed = 0;
        let laws = ["royal_protection", "relief_demanded_for_indian_famine"].map(|id| crate::data::data().law_ix(id) as u8);
        for (policy, law) in (0..crate::data::DIAL.len()).flat_map(|p| laws.map(|law| (p, law))) {
            if crate::data::DIAL[policy].0 != 0 {
                continue;
            }
            let mut s = game();
            for p in s.players.iter_mut() {
                p.cash = 50;
            }
            s.vote.policy = Some(policy);
            s.vote.law = Some(law);
            s.passed = vec![law];
            let told: Vec<u64> = s.vote_table().iter().map(|row| row["tax"].as_u64().unwrap()).collect();
            s.ctx = crate::state::Ctx::default();
            assert!(!s.ph_policy());
            if s.vote.twice {
                s.ctx = crate::state::Ctx::default();
                assert!(!s.ph_policy());
            }
            let paid: Vec<u64> = s.players.iter().map(|p| 50 - u64::from(p.cash)).collect();
            assert_eq!(told, paid, "policy {policy}");
            taxed += paid.iter().sum::<u64>();
        }
        assert!(taxed > 0);
    }

    #[test]
    fn royal_protection_outlook_is_what_the_choice_does() {
        let mut s = game();
        s.passed = vec![crate::data::data().law_ix("royal_protection") as u8];
        s.offices[Office::Chairman.ix()].holder = Some(0);
        (s.balance, s.debt, s.standing) = (0, 4, 2);
        s.phase = Phase::Revenue;
        s.ctx = Ctx { j: 3, ..Ctx::default() };
        s.decide(0, Kind::RoyalProtection);
        let out = s.outlook();
        assert_eq!((&out[0]["option"], &out[0]["loans"], &out[0]["debt"]), (&json!("yes"), &json!(0), &json!(4)));
        assert_eq!((&out[0]["standing"], &out[0]["fails"]), (&json!(1), &json!(false)), "expectations are missed");
        // loans lower Standing, then so do the expectations: 2 -> 0
        assert!(out[1]["loans"].as_u64().unwrap() > 0);
        assert_eq!(out[1]["debt"], json!(4 + out[1]["loans"].as_u64().unwrap()));
        assert_eq!((&out[1]["standing"], &out[1]["fails"]), (&json!(0), &json!(true)));
        let next = s.apply(0, &Action::No).unwrap();
        assert_eq!((next.debt as u64, next.ending), (out[1]["debt"].as_u64().unwrap(), Some(Ending::Failed)));
    }

    #[test]
    fn refusing_the_last_emergency_investment_dissolves_the_firm() {
        let mut s = game();
        s.firms[0] = Some(Firm {
            shares: vec![0, 0, 1], value: 3, london: 0, india: 0, ships: vec![], dividend: None,
            strategy: None, initiative: None, has_traded: false,
        });
        s.ws_owner[0] = Some(0);
        s.ws_invested[0] = false;
        s.phase = Phase::Revenue;
        // seat 0 is the last one asked
        s.ctx = Ctx { j: 1, n: 1, cur: 1, seat: 2, list: vec![0], flag2: true, ..Ctx::default() };
        s.decide(0, Kind::FirmEmergency);
        let out = s.outlook();
        assert_eq!((&out[0]["option"], &out[0]["short"], &out[0]["dissolved"]), (&json!("done"), &json!(3), &json!(true)));
        let saved = out.iter().find(|o| o["option"]["invest"].is_object()).unwrap();
        assert_eq!((&saved["short"], &saved["dissolved"]), (&json!(0), &json!(false)));
        assert_eq!(saved["value"], json!(2), "one emergency investment");
    }

    #[test]
    fn three_debt_steps_are_free_then_shares_decide() {
        let mut s = game();
        s.offices[Office::Chairman.ix()].holder = Some(0);
        s.court = vec![0, 1, 0];
        s.debt = 2;
        s.ctx = Ctx { pool: 2, ..Ctx::default() };
        s.decide(0, Kind::ChairmanAllocate);
        assert_eq!(s.debt_consent(), Some(json!({"free": 1, "own": 3, "total": 4, "others": 1})));
        s.ctx.pool = 3;
        assert_eq!(s.debt_consent().unwrap()["free"], 0);
    }
}
