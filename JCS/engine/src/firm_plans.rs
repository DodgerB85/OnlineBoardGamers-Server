//! v20 Firm Investments: everyone plans at once, then the sealed plans are revealed and played.
//!
//! Rulebook: the step "has no set order", "ends when no player wishes to take further actions",
//! and timing conflicts are settled by the firm's manager, or the Prime Minister between firms.
//! The plans are played clockwise from the Prime Minister. Before a step that would make another
//! family's planned step impossible, that decider says who goes first. A new round follows until
//! every plan is empty. Without plans (practice and solo games) `ph_firms` goes seat by seat.

use crate::action::*;
use crate::state::*;
use serde::{Deserialize, Serialize};

/// Plans being played, in the order they are played.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct FirmRound {
    pub plans: Vec<(u8, Vec<Action>)>,
    /// Nobody planned anything: the step ends (after the Crown).
    pub empty: bool,
    /// Steps that cannot both happen, waiting for the decider: the first is next in line.
    pub clash: Vec<(u8, Action)>,
    /// Settled clashes: this step goes before that one.
    pub settled: Vec<((u8, Action), (u8, Action))>,
}

/// A planned step that did not happen, and the family whose step went first instead.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FailedStep {
    pub seat: u8,
    pub action: Action,
    pub winner: Option<u8>,
}

/// The answer to a question a proposal asks its own proposer, not a step of its own.
fn is_answer(a: &Action) -> bool {
    matches!(a, Action::Seat(_) | Action::FromPrize(_))
}

/// Firms a step is about.
fn firms_of(seat: u8, a: &Action) -> Vec<u8> {
    match a {
        Action::Invest { manager, .. }
        | Action::FirmShip { manager, .. }
        | Action::Buyback { manager, .. }
        | Action::Takeover { manager }
        | Action::Dissolve { manager } => vec![*manager],
        Action::Merge { with } => vec![seat, *with],
        Action::MergeMany { with } => [vec![seat], with.clone()].concat(),
        _ => vec![],
    }
}

impl State {
    /// The players who can act in the planning round that is open now, or None without one.
    pub(crate) fn firm_planners(&self) -> Option<Vec<u8>> {
        let open = self.rules_v20()
            && !self.is_solo()
            && self.phase == Phase::Firms
            && self.decision.kind == Kind::FirmsAct
            && self.decision.proxy.is_none()
            && self.firm_round.is_none();
        open.then(|| {
            let mut seats = self.clockwise(self.pm);
            seats.retain(|&s| Some(s) != self.crown && self.legal_firms_act(s).len() > 1);
            seats
        })
    }

    /// The position `seat` plans on: only it acts, and every proposal is agreed to.
    pub(crate) fn plan_firms(&mut self, seat: u8) {
        self.firm_round = None;
        self.planning = Some(seat);
        self.decide(seat, Kind::FirmsAct);
    }

    pub(crate) fn reveal_firm_plans(&mut self, plans: &[(u8, Vec<Action>)]) -> R {
        if self.firm_planners().is_none() {
            return Err(Illegal("no firm plans are due"));
        }
        let bad = |a: &Action| *a == Action::Done || Self::is_transfer(a) || matches!(a, Action::FirmPlans(_));
        let mut plans = plans.to_vec();
        plans.sort_by_key(|(seat, _)| *seat);
        if plans.windows(2).any(|w| w[0].0 == w[1].0)
            || plans.iter().any(|(s, steps)| *s >= self.n() || Some(*s) == self.crown || steps.iter().any(bad))
        {
            return Err(Illegal("invalid firm plans"));
        }
        plans.retain(|(_, steps)| !steps.is_empty());
        plans.sort_by_key(|(seat, _)| self.cw_gap(self.pm, *seat));
        self.firm_failed.clear();
        self.firm_round = Some(FirmRound { empty: plans.is_empty(), plans, ..FirmRound::default() });
        Ok(())
    }

    /// Play the revealed plans. Returns true while a decision is pending.
    pub(crate) fn firm_round_pending(&mut self) -> bool {
        while let Some(round) = self.firm_round.as_mut() {
            round.plans.retain_mut(|(_, steps)| {
                // answers to a question that did not come up
                let unasked = steps.iter().take_while(|a| is_answer(a)).count();
                steps.drain(..unasked);
                !steps.is_empty()
            });
            let Some((seat, steps)) = round.plans.first() else {
                // everyone may react to what happened; after an empty round only the Crown acts
                self.ctx.i = 0;
                self.ctx.k = if round.empty { self.n() as u32 - self.crown.is_some() as u32 } else { 0 };
                self.firm_round = None;
                return false;
            };
            let (seat, step) = (*seat, steps[0].clone());
            if !self.legal_firms_act(seat).contains(&step) {
                self.firm_step_failed(seat, step);
                continue;
            }
            let clash = self.firm_clash(seat, &step);
            if clash.len() > 1 {
                let decider = self.clash_decider(&clash);
                self.firm_round.as_mut().unwrap().clash = clash;
                self.decide(decider, Kind::FirmClash);
                return true;
            }
            self.firm_round.as_mut().unwrap().plans[0].1.remove(0);
            self.note(serde_json::json!({"note": "firmStep", "seat": seat, "action": step}));
            self.decide(seat, Kind::FirmsAct);
            self.do_firms_act(step);
            return false;
        }
        false
    }

    fn firm_step_failed(&mut self, seat: u8, action: Action) {
        let round = self.firm_round.as_mut().unwrap();
        round.plans[0].1.remove(0);
        let lost = (seat, action);
        let winner = round.settled.iter().find(|(_, loser)| *loser == lost).map(|(first, _)| first.0);
        self.report_failed(seat, lost.1, winner);
    }

    pub(crate) fn report_failed(&mut self, seat: u8, action: Action, winner: Option<u8>) {
        self.note(serde_json::json!({"note": "firmStepFailed", "seat": seat, "action": action, "winner": winner}));
        self.firm_failed.push(FailedStep { seat, action, winner });
    }

    /// `step` and each other family's step it would make impossible; only `step` without a clash.
    fn firm_clash(&self, seat: u8, step: &Action) -> Vec<(u8, Action)> {
        let first = (seat, step.clone());
        let mut clash = vec![first.clone()];
        let round = self.firm_round.as_ref().unwrap();
        // a pair is ruled on once: crossed plans could otherwise swap places for ever (older games
        // asked again, and a Crown decider never stopped)
        let limit = if self.rules_v21() { 1 } else { 100 };
        let ruled = |winner: &(u8, Action), loser: &(u8, Action)| {
            round.settled.iter().filter(|(first, lost)| first == winner && lost == loser).count()
        };
        let mut after = None;
        for (other, steps) in round.plans.iter().filter(|(other, _)| *other != seat) {
            let after = after.get_or_insert_with(|| self.try_firm_plan(seat, std::slice::from_ref(step)).0);
            let now = self.try_firm_plan(*other, steps).1;
            let then = after.try_firm_plan(*other, steps).1;
            for i in then.into_iter().filter(|i| !now.contains(i)) {
                let lost = (*other, steps[i].clone());
                if ruled(&first, &lost) > 0 || ruled(&lost, &first) >= limit {
                    continue;
                }
                clash.push(lost);
                break; // its later steps fail with it
            }
        }
        clash
    }

    /// A copy where `seat` alone plays `steps`, all agreed to, and the steps that were impossible.
    fn try_firm_plan(&self, seat: u8, steps: &[Action]) -> (State, Vec<usize>) {
        let mut s = self.clone();
        s.plan_firms(seat);
        let mut failed = vec![];
        for (i, step) in steps.iter().enumerate() {
            // a question only this order of play raises: any answer will do
            while !is_answer(step) && s.decision.kind != Kind::FirmsAct {
                s.answer_any();
            }
            if s.legal_actions().contains(step) {
                s.step(step.clone());
                s.advance();
            } else if !is_answer(step) {
                failed.push(i);
            }
        }
        while s.decision.kind != Kind::FirmsAct {
            s.answer_any();
        }
        (s, failed)
    }

    fn answer_any(&mut self) {
        let answer = self.legal_actions().into_iter().find(|a| *a != Action::Done).expect("an answer");
        self.step(answer);
        self.advance();
    }

    /// Rulebook: conflicts about a firm are its manager's to resolve, others the Prime Minister's.
    fn clash_decider(&self, clash: &[(u8, Action)]) -> u8 {
        let mut firms = firms_of(clash[0].0, &clash[0].1);
        firms.retain(|&m| self.manager_of(m).is_some());
        for (seat, step) in &clash[1..] {
            let theirs = firms_of(*seat, step);
            firms.retain(|m| theirs.contains(m));
        }
        if let [manager] = firms[..] { manager } else { self.pm }
    }

    pub(crate) fn legal_firm_clash(&self) -> Vec<Action> {
        let Some(round) = &self.firm_round else { return vec![] };
        round.clash.iter().map(|(seat, _)| Action::Seat(*seat)).collect()
    }

    pub(crate) fn do_firm_clash(&mut self, a: Action) {
        let Action::Seat(winner) = a else { return };
        let Some(round) = self.firm_round.as_mut() else { return };
        let mut others = std::mem::take(&mut round.clash);
        let Some(i) = others.iter().position(|(seat, _)| *seat == winner) else { return };
        let first = others.remove(i);
        round.settled.extend(others.into_iter().map(|lost| (first.clone(), lost)));
        // the winner's earlier steps go first too: this one may depend on them
        if let Some(i) = round.plans.iter().position(|(seat, _)| *seat == winner) {
            let plan = round.plans.remove(i);
            round.plans.insert(0, plan);
        }
    }

    /// The plan already answers what its own proposal asks (primary firm, returned shares, prize).
    pub(crate) fn answer_from_firm_plan(&mut self) -> bool {
        if !matches!(self.decision.kind, Kind::MergePrimary | Kind::MergeDrop | Kind::TakePiece) {
            return false;
        }
        let Some(seat) = self.decision.seat else { return false };
        let legal = self.legal_actions();
        let Some(round) = self.firm_round.as_mut() else { return false };
        let Some((_, steps)) = round.plans.iter_mut().find(|(owner, _)| *owner == seat) else { return false };
        if !steps.first().is_some_and(|a| is_answer(a) && legal.contains(a)) {
            return false;
        }
        let answer = steps.remove(0);
        self.step(answer);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Source::{CompanyShare, Workshop};

    fn firm(shares: Vec<u8>, london: u32) -> Option<Firm> {
        Some(Firm {
            shares,
            value: 1,
            london,
            india: 0,
            ships: vec![],
            dividend: None,
            strategy: None,
            initiative: None,
            has_traded: false,
        })
    }

    /// Five seats at the start of Firm Investments, Prime Minister 1, everyone with a workshop.
    /// Seats 0 and 1 manage firms.
    fn game() -> State {
        let mut s = State::new(Config { players: 5, scenario: Scenario::S1813, ..Config::default() }).unwrap();
        s.firms = vec![firm(vec![0, 0], 9), firm(vec![1, 1], 9), None, None, None];
        s.court.clear();
        s.immature = vec![0; 5];
        s.ws_owner = [None; WORKSHOPS];
        for seat in 0..5 {
            s.ws_owner[seat] = Some(seat as u8);
        }
        s.ws_invested = [false; WORKSHOPS];
        s.sy_owner = [None; SHIPYARDS];
        s.pm = 1;
        s.passed.clear();
        s.phase = Phase::Firms;
        s.ctx = Ctx::default();
        s.bm_seen.push(Phase::Firms);
        s.advance();
        assert_eq!(s.firm_planners(), Some(vec![1, 2, 3, 4, 0]));
        s
    }

    fn reveal(s: &State, plans: &[(u8, &[Action])]) -> State {
        let plans = plans.iter().map(|(seat, steps)| (*seat, steps.to_vec())).collect();
        s.apply(0, &Action::FirmPlans(plans)).unwrap()
    }

    fn invest(manager: u8, workshop: u8) -> Action {
        Action::Invest { manager, with: Workshop(workshop) }
    }
    fn form(workshop: u8) -> Action {
        Action::FormFirm { with: Workshop(workshop) }
    }
    fn asked(s: &State) -> (Option<u8>, Kind) {
        (s.decision.seat, s.decision.kind)
    }
    fn failed(s: &State) -> Vec<(u8, Action, Option<u8>)> {
        s.firm_failed.iter().map(|f| (f.seat, f.action.clone(), f.winner)).collect()
    }

    #[test]
    fn plans_without_a_clash_play_clockwise_whatever_order_they_came_in() {
        let s = game();
        let plans: [(u8, &[Action]); 3] = [(4, &[form(4)]), (2, &[form(2)]), (3, &[])];
        let mut back = plans;
        back.reverse();
        let (a, b) = (reveal(&s, &plans), reveal(&s, &back));
        assert_eq!(a.log, b.log);
        let seats: Vec<bool> = a.log.iter().rev().take(2).map(|l| l.contains("\"seat\":4")).collect();
        assert_eq!(seats, [true, false], "seat 2 before seat 4");
        assert!(a.firms[2].is_some() && a.firms[4].is_some());
        assert!(a.firm_planners().is_some(), "everyone may react");
    }

    #[test]
    fn a_round_two_reaction_and_then_an_empty_round_ends_the_step() {
        let s = reveal(&game(), &[(2, &[form(2)])]);
        assert!(s.firm_planners().unwrap().contains(&3));
        let s = reveal(&s, &[(3, &[invest(2, 3)])]);
        assert_eq!(asked(&s), (Some(2), Kind::FirmConsent));
        let s = s.apply(2, &Action::Yes).unwrap();
        assert_eq!(s.firms[2].as_ref().unwrap().shares, vec![2, 3]);
        assert!(s.firm_planners().is_some());
        let s = reveal(&s, &[]);
        assert_ne!(s.phase, Phase::Firms);
    }

    #[test]
    fn a_clash_about_one_firm_goes_to_its_manager() {
        // rulebook: only the winner of two takeovers still finds firm 0 under seat 0
        let takeover = Action::Takeover { manager: 0 };
        let s = reveal(&game(), &[(2, &[takeover.clone()]), (3, &[takeover.clone(), form(3)])]);
        assert_eq!(asked(&s), (Some(0), Kind::FirmClash));
        assert_eq!(s.legal_actions(), vec![Action::Seat(2), Action::Seat(3)]);
        for (winner, loser) in [(2, 3), (3, 2)] {
            let mut t = s.apply(0, &Action::Seat(winner)).unwrap();
            assert_eq!(asked(&t), (Some(0), Kind::FirmConsent));
            t = t.apply(0, &Action::Yes).unwrap();
            assert_eq!(t.firms[winner as usize].as_ref().unwrap().shares, vec![0, 0]);
            assert!(failed(&t).contains(&(loser, takeover.clone(), Some(winner))));
            if loser == 3 {
                assert!(t.firms[3].is_some(), "a later step that still works goes on");
            }
            assert!(t.firm_planners().unwrap().contains(&2), "the loser may plan again");
        }
        // refused, the winner takes nothing from the other
        let t = s.apply(0, &Action::Seat(3)).unwrap().apply(0, &Action::No).unwrap();
        assert_eq!(asked(&t), (Some(0), Kind::FirmConsent));
        assert_eq!(t.firm_prop.as_ref().unwrap().1, 2);
    }

    #[test]
    fn a_clash_between_firms_goes_to_the_prime_minister() {
        let mut s = game();
        s.sy_owner[0] = Some(4);
        s.ships[0].loc = ShipLoc::Yard;
        let ship = |manager| Action::FirmShip { manager, owner: 4 };
        let s = reveal(&s, &[(0, &[ship(0)]), (1, &[ship(1)])]);
        assert_eq!(asked(&s), (Some(1), Kind::FirmClash), "the Prime Minister, a party or not");
        assert_eq!(s.legal_actions(), vec![Action::Seat(1), Action::Seat(0)]);
        let s = s.apply(1, &Action::Seat(0)).unwrap().apply(4, &Action::Yes).unwrap();
        assert_eq!(s.firms[0].as_ref().unwrap().ships, vec![0]);
        assert_eq!(failed(&s), vec![(1, ship(1), Some(0))]);
    }

    #[test]
    fn the_last_ship_yard_is_a_clash_but_a_second_ship_is_not() {
        let mut s = game();
        for i in 0..2 {
            s.sy_owner[i] = Some(4);
            s.ships[i].loc = ShipLoc::Yard;
        }
        let ship = |manager| Action::FirmShip { manager, owner: 4 };
        let s = reveal(&s, &[(0, &[ship(0)]), (1, &[ship(1)])]);
        assert_eq!(asked(&s), (Some(4), Kind::FirmConsent));
    }

    #[test]
    fn an_investment_and_a_takeover_of_the_same_firm_clash() {
        // after the takeover seat 0 no longer manages the firm the investment names
        let s = reveal(&game(), &[(2, &[Action::Takeover { manager: 0 }]), (0, &[invest(0, 0)])]);
        assert_eq!(asked(&s), (Some(0), Kind::FirmClash));
        let s = s.apply(0, &Action::Seat(0)).unwrap();
        assert_eq!(s.firms[0].as_ref().unwrap().shares.len(), 3);
        assert_eq!(asked(&s), (Some(0), Kind::FirmConsent), "then the takeover goes on");
    }

    #[test]
    fn consent_pauses_the_round_and_a_refused_plan_goes_on() {
        let s = reveal(&game(), &[(2, &[invest(0, 2), form(2)]), (3, &[form(3)])]);
        assert_eq!(asked(&s), (Some(0), Kind::FirmConsent));
        // giving away what the proposal spends does not make it free, and its player is told
        let mut gone = s.clone();
        gone.ws_owner[2] = None;
        gone = gone.apply(0, &Action::Yes).unwrap();
        assert_eq!(gone.firms[0].as_ref().unwrap().shares.len(), 2);
        assert_eq!(failed(&gone)[0], (2, invest(0, 2), None));
        let s = s.apply(0, &Action::No).unwrap();
        assert!(s.firms[2].is_some() && s.firms[3].is_some());
        assert!(!s.legal_firms_act(2).contains(&invest(0, 2)), "refused once this phase");
    }

    #[test]
    fn a_merger_plan_brings_its_own_answers() {
        let mut s = game();
        s.firms = vec![firm(vec![0; 6], 0), firm(vec![1; 6], 0), None, None, None];
        s.advance();
        let merge = Action::Merge { with: 1 };
        let mut plan = s.clone();
        plan.plan_firms(0);
        for a in [merge.clone(), Action::Seat(0), Action::Seat(1), Action::Seat(1)] {
            plan = plan.apply(0, &a).unwrap();
        }
        assert_eq!((asked(&plan), plan.firms[0].as_ref().unwrap().shares.len()), ((Some(0), Kind::FirmsAct), 10));
        let s = reveal(&s, &[(0, &[merge, Action::Seat(0), Action::Seat(1), Action::Seat(1)])]);
        assert_eq!(asked(&s), (Some(1), Kind::FirmConsent));
        let s = s.apply(1, &Action::Yes).unwrap();
        assert_eq!(s.firms[0].as_ref().unwrap().shares.len(), 10);
        assert!(s.firm_failed.is_empty());
    }

    #[test]
    fn crossed_plans_are_ruled_on_once_a_pair() {
        let mut s = game();
        for ship in [3, 4] {
            s.sy_owner[ship] = Some(2);
            s.ships[ship].loc = ShipLoc::Zone(0);
        }
        let buy = |manager, ship| Action::Buyback { manager, ship };
        let plans: [(u8, &[Action]); 2] = [(1, &[buy(1, 3), buy(1, 4)]), (0, &[buy(0, 4), buy(0, 3)])];
        let s = reveal(&s, &plans);
        assert_eq!(asked(&s), (Some(1), Kind::FirmClash));
        let s = s.apply(1, &Action::Seat(0)).unwrap();
        assert_eq!(asked(&s), (Some(1), Kind::FirmClash), "about the other ship");
        let s = s.apply(1, &Action::Seat(1)).unwrap();
        assert_eq!(asked(&s), (Some(2), Kind::FirmConsent));
    }

    #[test]
    fn a_plan_names_the_prize_box_a_piece_comes_from() {
        let mut s = game();
        s.prizes = Default::default();
        s.prizes[1] = vec![2];
        s.prizes[3] = vec![2];
        s.prison = vec![2; (FAMILY - s.pieces_out(2)) as usize];
        let after = reveal(&s, &[(2, &[invest(0, 2), Action::FromPrize(3)])]);
        assert_eq!(asked(&after), (Some(0), Kind::FirmConsent));
        let after = after.apply(0, &Action::Yes).unwrap();
        assert_eq!((after.prizes[1].len(), after.prizes[3].len()), (1, 0));
        assert_eq!(asked(&after).1, Kind::FirmsAct);
    }

    #[test]
    fn a_gift_during_planning_brings_a_seat_without_options_in() {
        let mut s = game();
        s.firms = vec![None; 5];
        s.ws_owner = [None; WORKSHOPS];
        s.court = vec![3, 3];
        s.advance();
        assert_eq!(s.firm_planners(), Some(vec![3]));
        let s = s.apply(3, &Action::GiveShare { from: 3, to: 1 }).unwrap();
        assert_eq!(s.firm_planners(), Some(vec![1, 3]));
        let with = CompanyShare;
        let plan = Action::FormFirm { with };
        let t = reveal(&s, &[(1, &[plan.clone()])]);
        assert!(t.firms[1].is_some());
        // a gift after the plan was sealed: no clash, but its player is told
        let t = s.apply(1, &Action::GiveShare { from: 1, to: 4 }).unwrap();
        let t = reveal(&t, &[(1, &[plan.clone()])]);
        assert_eq!(failed(&t), vec![(1, plan, None)]);
    }

    #[test]
    fn plans_are_checked_and_v18_games_have_none() {
        let mut s = game();
        let plan = |a: Action| Action::FirmPlans(vec![(2, vec![a])]);
        assert!(s.apply(0, &plan(Action::Done)).is_err());
        assert!(s.apply(0, &plan(Action::GiveCash { from: 2, to: 3, amount: 1 })).is_err());
        assert!(s.apply(0, &Action::FirmPlans(vec![(2, vec![]), (2, vec![])])).is_err());
        s.config.version = Some(18);
        assert!(s.firm_planners().is_none());
        assert!(s.apply(0, &Action::FirmPlans(vec![])).is_err());
    }

    /// Random plans in every player count: rounds end, nothing panics, nobody but the asked acts.
    /// Prints which kinds of steps clash.
    #[test]
    fn random_rounds_finish() {
        let mut kinds = std::collections::BTreeMap::new();
        for seed in 0..60u64 {
            let players = 2 + (seed % 5) as u8;
            let config = Config { players, scenario: Scenario::S1813, seed, ..Config::default() };
            let mut s = State::new(config).unwrap();
            let mut r = (seed + 1).wrapping_mul(0x9E3779B97F4A7C15) | 1;
            let mut below = |n: usize| {
                r ^= r << 13;
                r ^= r >> 7;
                r ^= r << 17;
                (r % n as u64) as usize
            };
            for _ in 0..4000 {
                if s.is_over() {
                    break;
                }
                if let Some(planners) = s.firm_planners() {
                    let mut plans = vec![];
                    for seat in planners {
                        let (mut plan, mut steps) = (s.clone(), vec![]);
                        plan.plan_firms(seat);
                        for _ in 0..12 {
                            let legal = plan.legal_actions();
                            let a = legal[below(legal.len())].clone();
                            if a == Action::Done {
                                if plan.decision.kind == Kind::FirmsAct {
                                    break;
                                }
                                continue;
                            }
                            plan = plan.apply(seat, &a).unwrap();
                            steps.push(a);
                        }
                        plans.push((seat, steps));
                    }
                    s = s.apply(0, &Action::FirmPlans(plans)).unwrap();
                    continue;
                }
                if s.decision.kind == Kind::FirmClash {
                    let name = |a: &Action| format!("{a:?}").split([' ', '(']).next().unwrap().to_owned();
                    let clash = &s.firm_round.as_ref().unwrap().clash;
                    let decider = if s.actor() == s.pm { "PM" } else { "manager" };
                    *kinds.entry((name(&clash[0].1), name(&clash[1].1), decider)).or_insert(0) += 1;
                }
                let legal = s.legal_actions();
                s = s.apply(s.decision.seat.unwrap(), &legal[below(legal.len())]).unwrap();
            }
        }
        assert!(kinds.len() > 3, "{kinds:?}");
        for (kind, n) in kinds {
            println!("clash {kind:?} x{n}");
        }
    }
}
