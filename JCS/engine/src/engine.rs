//! Public API: legal_actions, apply, view.

use crate::action::*;
use crate::state::*;

impl State {
    /// Every action the current decision accepts (decision answers only;
    /// binding transfers are listed by `legal_transfers`).
    pub fn legal_actions(&self) -> Vec<Action> {
        if self.ending.is_some() && self.phase == Phase::Over {
            return vec![];
        }
        use Kind::*;
        match self.decision.kind {
            Retire => self.legal_retire(),
            Prestige | Compliance => self.legal_prestige(),
            FamilyPick => self.legal_family_pick(),
            FamilyBuy => self.legal_family_buy(),
            FamilyExtra => self.legal_family_extra(),
            Hire => self.legal_hire(),
            HirePreference => self.legal_hire_preference(),
            HireConsent => vec![Action::Yes, Action::No],
            ChairmanSupport => self.legal_chairman_support(),
            ChairmanPick => self.legal_chairman_pick(),
            ChairmanDebt => self.legal_chairman_debt(),
            DebtConsent => self.legal_debt_consent(),
            ChairmanAllocate => self.legal_allocate(),
            Envoy => self.legal_envoy(),
            EnvoyChoose => self.legal_envoy_choose(),
            EnvoyMove => self.legal_envoy_move(),
            GovernSpend => self.legal_govern_spend(),
            GovernChoose => self.legal_govern_choose(),
            Shipping => self.legal_shipping(),
            MilitaryMove => self.legal_military_move(),
            MilitaryAssign => self.legal_military_assign(),
            MilitaryAppoint => self.legal_military_appoint(),
            ChinaTrade => self.legal_china(),
            BoardOfControl => self.legal_board_of_control(),
            MilitaryOversight => self.legal_military_oversight(),
            OversightAppoint => self.legal_oversight_appoint(),
            PresOrder => self.legal_pres_order(),
            TradeDeclare => self.legal_trade_declare(),
            TradeSpend => self.legal_trade_spend(),
            TradePlace => self.legal_trade_place(),
            AllyBuy => self.legal_ally_buy(),
            AllyApprove => self.legal_ally_approve(),
            DeployTarget => self.legal_deploy_target(),
            DeployExhaust => self.legal_deploy_exhaust(),
            Administer => self.legal_administer(),
            AdministerChoose => self.legal_administer_choose(),
            RoyalProtection => self.legal_royal_protection(),
            Dividends => self.legal_dividends(),
            // TODO(stub): Parliament, events, firms and blackmail windows are not built.
            DeregCall => vec![Action::No],
            _ => vec![],
        }
    }

    /// Binding transfers the given player may make now.
    pub fn legal_transfers(&self, seat: u8) -> Vec<Action> {
        let mut v = vec![];
        if self.phase == Phase::Over {
            return v;
        }
        let have = self.players[seat as usize].cash;
        for to in 0..self.n() {
            if to != seat && have > 0 {
                v.push(Action::GiveCash {
                    from: seat,
                    to,
                    amount: have,
                });
            }
        }
        v
    }

    fn transfer(&mut self, a: &Action) -> R {
        match *a {
            Action::GiveCash { from, to, amount } => {
                if from >= self.n() || to >= self.n() || from == to {
                    return Err(Illegal("bad seat"));
                }
                if amount == 0 || self.players[from as usize].cash < amount {
                    return Err(Illegal("not enough cash"));
                }
                self.players[from as usize].cash -= amount;
                self.players[to as usize].cash += amount;
                Ok(())
            }
            // TODO(stub): enterprise, blackmail, share and promise transfers.
            _ => Err(Illegal("transfer not implemented")),
        }
    }

    fn is_transfer(a: &Action) -> bool {
        matches!(
            a,
            Action::GiveCash { .. }
                | Action::GiveEnterprise { .. }
                | Action::GiveBlackmail { .. }
                | Action::GiveShare { .. }
                | Action::GivePromise { .. }
        )
    }

    /// Apply an action. The input state is never changed; an illegal action
    /// returns an error.
    pub fn apply(&self, a: &Action) -> Result<State, Illegal> {
        if self.phase == Phase::Over {
            return Err(Illegal("game over"));
        }
        let mut s = self.clone();
        if Self::is_transfer(a) {
            s.transfer(a)?;
            return Ok(s);
        }
        if !self.legal_actions().contains(a) {
            return Err(Illegal("illegal action"));
        }
        s.step(a.clone());
        s.advance();
        Ok(s)
    }

    fn step(&mut self, a: Action) {
        use Kind::*;
        match self.decision.kind {
            Retire => self.do_retire(a),
            Prestige | Compliance => self.do_prestige(a),
            FamilyPick => self.do_family_pick(a),
            FamilyBuy => self.do_family_buy(a),
            FamilyExtra => self.do_family_extra(a),
            Hire => self.do_hire(a),
            HirePreference => self.do_hire_preference(a),
            HireConsent => self.do_hire_consent(a),
            ChairmanSupport => self.do_chairman_support(a),
            ChairmanPick => self.do_chairman_pick(a),
            ChairmanDebt => self.do_chairman_debt(a),
            DebtConsent => self.do_debt_consent(a),
            ChairmanAllocate => self.do_allocate(a),
            Envoy => self.do_envoy(a),
            EnvoyChoose => self.do_envoy_choose(a),
            EnvoyMove => self.do_envoy_move(a),
            GovernSpend => self.do_govern_spend(a),
            GovernChoose => self.do_govern_choose(a),
            Shipping => self.do_shipping(a),
            MilitaryMove => self.do_military_move(a),
            MilitaryAssign => self.do_military_assign(a),
            MilitaryAppoint => self.do_military_appoint(a),
            ChinaTrade => self.do_china(a),
            BoardOfControl => self.do_board_of_control(a),
            MilitaryOversight => self.do_military_oversight(a),
            OversightAppoint => self.do_oversight_appoint(a),
            PresOrder => self.do_pres_order(a),
            TradeDeclare => self.do_trade_declare(a),
            TradeSpend => self.do_trade_spend(a),
            TradePlace => self.do_place(a),
            AllyBuy => self.do_ally_buy(a),
            AllyApprove => self.do_ally_approve(a),
            DeployTarget => self.do_deploy_target(a),
            DeployExhaust => self.do_deploy_exhaust(a),
            Administer => self.do_administer(a),
            AdministerChoose => self.do_administer_choose(a),
            RoyalProtection => self.do_royal_protection(a),
            Dividends => self.do_dividends(a),
            DeregCall => self.ctx.i = 2,
            _ => {}
        }
    }

    /// The state as one seat sees it: facedown blackmail of others, the RNG
    /// and the deck orders are removed.
    pub fn view(&self, seat: Option<u8>) -> State {
        let mut v = self.clone();
        v.rng = 0;
        v.london_deck.clear();
        v.law_deck.clear();
        v.tile_stack.clear();
        for (i, loc) in v.card_loc.iter_mut().enumerate() {
            if i < 10 {
                if let CardLoc::Hand(o) = *loc {
                    if Some(o) != seat {
                        *loc = CardLoc::Hand(255);
                    }
                }
            }
        }
        v
    }
}
