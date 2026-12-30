//! Public API: legal_actions, apply, view.

use crate::action::*;
use crate::state::*;

impl State {
    /// Every action the current decision accepts (decision answers only;
    /// binding transfers are listed by `legal_transfers`).
    pub fn legal_actions(&self) -> Vec<Action> {
        let mut actions = self.rules_actions();
        // Answering for the Crown, the Button holder chooses among the Crown's tied options only.
        if self.decision.proxy.is_some() && actions.iter().any(|a| self.crown_tie.contains(a)) {
            actions.retain(|a| self.crown_tie.contains(a));
        }
        actions
    }

    fn rules_actions(&self) -> Vec<Action> {
        if self.ending.is_some() && self.phase == Phase::Over {
            return vec![];
        }
        use Kind::*;
        match self.decision.kind {
            Retire => self.legal_retire(),
            Prestige => self.legal_prestige(),
            // the owner may trade first (transfers), then the restriction is enforced
            Compliance => vec![Action::Done],
            LondonPromise => vec![Action::Yes, Action::No],
            FamilyPick => self.legal_family_pick(),
            FamilyBuy => self.legal_family_buy(),
            FamilyExtra => self.legal_family_extra(),
            Hire => self.legal_hire(),
            HirePreference => self.legal_hire_preference(),
            HireConsent => self.legal_hire_consent(),
            HirePromise | StockBrokerConsent => vec![Action::Yes, Action::No],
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
            GovernRegion => self.legal_govern_region(),
            Shipping => self.legal_shipping(),
            MilitaryMove => self.legal_military_move(),
            MilitaryAssign => self.legal_military_assign(),
            MilitaryAppoint => self.legal_military_appoint(),
            ChinaTrade => self.legal_china(),
            BoardOfControl => self.legal_board_of_control(),
            MilitaryOversight => self.legal_military_oversight(),
            OversightAppoint => self.legal_oversight_appoint(),
            SetupDraft => self.legal_setup_draft(),
            CrownFavor => self.legal_crown_favor(),
            BonusPromise => vec![Action::Yes, Action::No],
            OversightConsent => vec![Action::Yes, Action::No],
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
            UpkeepPay => self.legal_upkeep_pay(),
            Dividends => self.legal_dividends(),
            DeregCall | TaxCollectors | TaxCollectorsConsent => vec![Action::Yes, Action::No],
            FirmsAct => self.legal_firms_act(self.actor()),
            FirmConsent => self.legal_firm_consent(),
            FirmClash => self.legal_firm_clash(),
            FirmStrategy => self.legal_firm_strategy(),
            FirmFill => self.legal_firm_fill(),
            FillOrder => self.legal_fill_order(),
            FirmEmergency => self.legal_firm_emergency(),
            FirmMerge => self.legal_firm_merge(),
            TakePiece => self.legal_take_piece(),
            DefenceChoice => self.legal_defence_choice(),
            FirmDividend => self.legal_firm_dividend(),
            FirmDividendForgo => self.legal_firm_dividend_forgo(),
            FirmDividendConsent => self.legal_firm_dividend_consent(),
            FirmPayFrom => self.legal_firm_pay_from(),
            MergeDrop => self.legal_merge_drop(),
            MergePrimary => self.legal_merge_primary(),
            BlackmailWindow => self.legal_blackmail_window(),
            BlackmailCancel => self.legal_blackmail_cancel(),
            Vote => self.legal_vote(),
            VoteMore => self.legal_vote_more(),
            CoalitionConsent => vec![Action::Yes, Action::No],
            ChooseLaw => self.legal_choose_law(),
            OldIdeas => self.legal_old_ideas(),
            Impeach => self.legal_impeach(),
            PickPolicy => self.legal_pick_policy(),
            PowerSwap => self.legal_power_swap(),
            NewPm => self.legal_new_pm(),
            TaxPay => self.legal_tax_pay(),
            WarShips => self.legal_war_ships(),
            WarOfficers => self.legal_war_pieces(),
            _ => vec![],
        }
    }

    pub(crate) fn is_transfer(a: &Action) -> bool {
        matches!(
            a,
            Action::GiveCash { .. }
                | Action::GiveEnterprise { .. }
                | Action::GiveBlackmail { .. }
                | Action::GiveShare { .. }
                | Action::GiveImmatureShare { .. }
                | Action::GiveFirmShare { .. }
                | Action::GivePromise { .. }
                | Action::CallPromise { .. }
                | Action::GiveCubes { .. }
                | Action::GiveButton { .. }
                | Action::CrownTrade { .. }
                | Action::Deal { .. }
        )
    }

    /// Apply an action taken by `seat`. The input state is never changed; an
    /// illegal action, or one from a seat that may not act, returns an error.
    pub fn apply(&self, seat: u8, a: &Action) -> Result<State, Illegal> {
        if self.phase == Phase::Over {
            return Err(Illegal("game over"));
        }
        let mut s = self.clone();
        if Self::is_transfer(a) {
            let giver = match *a {
                Action::GiveCash { from, .. }
                | Action::GiveEnterprise { from, .. }
                | Action::GiveBlackmail { from, .. }
                | Action::GiveShare { from, .. }
                | Action::GiveImmatureShare { from, .. }
                | Action::GiveFirmShare { from, .. }
                | Action::GivePromise { from, .. }
                | Action::GiveCubes { from, .. }
                | Action::GiveButton { from, .. }
                | Action::CrownTrade { seat: from, .. } => Some(from),
                Action::Deal { to, .. } => Some(to), // whoever accepts it
                // the promise holder is whoever calls it, at any time
                _ => Some(seat),
            };
            if giver != Some(seat) {
                return Err(Illegal("not your transfer"));
            }
            match *a {
                Action::CallPromise { guarantor, kind } => s.call_promise(seat, guarantor, kind)?,
                _ => s.transfer(a)?,
            }
            // e.g. giving away the cash a share purchase needs, or the enterprise a tax would take
            if s.decision.seat.is_some() && s.legal_actions().is_empty() {
                return Err(Illegal("finish the current decision first"));
            }
            // v20: a gift can change who has something to plan
            if s.firm_planners().is_some() {
                (s.ctx.i, s.ctx.k) = (0, 0);
                s.advance();
            }
            s.applied += 1;
            s.legacy_skip = s.config.skips_madras_and_china(s.applied);
            return Ok(s);
        }
        if let Action::FirmPlans(plans) = a {
            s.reveal_firm_plans(plans)?;
            s.log_mark = s.log.len();
            s.advance();
            s.applied += 1;
            return Ok(s);
        }
        if self.decision.seat != Some(seat) {
            return Err(Illegal("not your decision"));
        }
        let a = self.resolve_opaque(a);
        if !self.legal_actions().contains(&a) {
            return Err(Illegal("illegal action"));
        }
        // a pass is not shown to anyone: the dice before it stay the latest result
        if !self.is_pass(&a) {
            s.log_mark = s.log.len();
        }
        // the Button passes after its holder broke the Crown's tie, not after a bought decision
        let tie_broken = s.decision.proxy.is_some() && !s.crown_tie.is_empty();
        s.step(a);
        if tie_broken {
            s.pass_button();
        }
        s.advance();
        s.applied += 1;
        s.legacy_skip = s.config.skips_madras_and_china(s.applied);
        Ok(s)
    }

    /// A viewer names a facedown display/setup card by `OPAQUE + slot`.
    fn resolve_opaque(&self, a: &Action) -> Action {
        let real = |c: u8| match c.checked_sub(OPAQUE) {
            Some(slot) => self.display.get(slot as usize).copied().unwrap_or(c),
            None => c,
        };
        match *a {
            Action::TakeCard(c) => Action::TakeCard(real(c)),
            Action::DiscardCard(c) => Action::DiscardCard(real(c)),
            Action::Card(c) if c >= OPAQUE && self.decision.kind == Kind::SetupDraft => {
                let slot = (c - OPAQUE) as usize;
                self.draft
                    .as_ref()
                    .and_then(|d| d.drawn.get(slot))
                    .map(|&c| Action::Card(c as u8))
                    .unwrap_or(Action::Card(c))
            }
            _ => a.clone(),
        }
    }

    pub(crate) fn step(&mut self, a: Action) {
        use Kind::*;
        match self.decision.kind {
            SetupDraft => self.do_setup_draft(a),
            CrownFavor => self.do_crown_favor(a),
            Retire => self.do_retire(a),
            Prestige => self.do_prestige(a),
            LondonPromise => self.do_london_promise(a),
            Compliance => {
                let seat = self.actor();
                self.comply(seat);
                self.ctx.flag = false;
            }
            FamilyPick => self.do_family_pick(a),
            FamilyBuy => self.do_family_buy(a),
            FamilyExtra => self.do_family_extra(a),
            Hire => self.do_hire(a),
            HirePreference => self.do_hire_preference(a),
            HireConsent => self.do_hire_consent(a),
            HirePromise => self.do_hire_promise(a),
            StockBrokerConsent => self.do_stock_broker_consent(a),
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
            GovernRegion => self.do_govern_region(a),
            Shipping => self.do_shipping(a),
            MilitaryMove => self.do_military_move(a),
            MilitaryAssign => self.do_military_assign(a),
            MilitaryAppoint => self.do_military_appoint(a),
            ChinaTrade => self.do_china(a),
            BoardOfControl => self.do_board_of_control(a),
            MilitaryOversight => self.do_military_oversight(a),
            OversightAppoint => self.do_oversight_appoint(a),
            BonusPromise => self.do_bonus_promise(a),
            OversightConsent => self.do_oversight_consent(a),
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
            UpkeepPay => self.do_upkeep_pay(a),
            Dividends => self.do_dividends(a),
            DeregCall => self.do_dereg_call(a),
            TaxCollectors => self.do_tax_collectors(a),
            TaxCollectorsConsent => self.do_tax_collectors_consent(a),
            FirmsAct => self.do_firms_act(a),
            FirmConsent => self.do_firm_consent(a),
            FirmClash => self.do_firm_clash(a),
            FirmStrategy => self.do_firm_strategy(a),
            FirmFill => self.do_firm_fill(a),
            FillOrder => self.do_fill_order(a),
            FirmEmergency => self.do_firm_emergency(a),
            FirmMerge => self.do_firm_merge(a),
            TakePiece => self.do_take_piece(a),
            DefenceChoice => self.do_defence_choice(a),
            FirmDividend => self.do_firm_dividend(a),
            FirmDividendForgo => self.do_firm_dividend_forgo(a),
            FirmDividendConsent => self.do_firm_dividend_consent(a),
            FirmPayFrom => self.do_firm_pay_from(a),
            MergeDrop => self.do_merge_drop(a),
            MergePrimary => self.do_merge_primary(a),
            BlackmailWindow => self.do_blackmail_window(a),
            BlackmailCancel => self.do_blackmail_cancel(a),
            Vote => self.do_vote(a),
            VoteMore => self.do_vote_more(a),
            CoalitionConsent => self.do_coalition_consent(a),
            ChooseLaw => self.do_choose_law(a),
            OldIdeas => self.do_old_ideas(a),
            Impeach => self.do_impeach(a),
            PickPolicy => self.do_pick_policy(a),
            PowerSwap => self.do_power_swap(a),
            NewPm => self.do_new_pm(a),
            TaxPay => self.do_tax_pay(a),
            WarShips => self.do_war_ships(a),
            WarOfficers => self.do_war_pieces(a),
            _ => {}
        }
    }

    /// The state as one seat sees it: the seed, deck orders and facedown
    /// blackmail (others' hands and the display) are hidden. Hidden cards show
    /// as `CardLoc::Deck`; `bm_counts` says how many each seat holds and a
    /// facedown display card is `OPAQUE + slot`.
    pub fn view(&self, seat: Option<u8>) -> State {
        let mut v = self.clone();
        v.rng = 0;
        v.config.seed = 0;
        let bids_revealed = self.firms.iter().flatten().all(|f| f.strategy.is_some());
        // Bids stay sealed until every manager commits; cards until their Presidency acts.
        for (m, f) in v.firms.iter_mut().enumerate() {
            if let Some(st) = f.as_mut().and_then(|f| f.strategy.as_mut()) {
                if Some(m as u8) != seat {
                    if !st.revealed {
                        st.zone = Some(255);
                    }
                    if !bids_revealed {
                        st.cash = 0;
                    }
                }
            }
        }
        // order is secret, the size is public (Becky Sharp, "can draw")
        for d in [&mut v.london_deck, &mut v.law_deck, &mut v.tile_stack] {
            d.fill(255);
        }
        v.ai_deck.fill(255);
        // Setup draft: a player sees only their own hand, drawn and dealt setup cards
        if let Some(draft) = v.draft.as_mut() {
            draft.pool.fill(255);
            if self.decision.seat != seat {
                draft.drawn.fill(255);
            }
            for (owner, card) in draft.dealt.iter_mut() {
                if Some(*owner) != seat {
                    *card = 255;
                }
            }
            for (owner, hand) in draft.hands.iter_mut().enumerate() {
                if Some(owner as u8) != seat {
                    hand.fill(255);
                }
            }
        }
        // "Take my London card": its holder, and the actor choosing a Prestige card, may peek
        // at the display blackmail.
        let peek = seat.is_some_and(|s| {
            (self.decision.kind == Kind::LondonPromise && self.decision.seat == Some(s))
                || (self.decision.kind == Kind::Prestige && self.decision.seat == Some(s))
                || (self.phase == Phase::Prestige && self.ctx.n == s as u32 + 1)
        });
        // the card whose target is being chosen can still be taken back unplayed
        if self.decision.seat != seat {
            v.bm_card = None;
        }
        if !self.is_over() {
            v.power_log.clear();
        }
        // A blackmail pause does not say who is asked, nor (by its window and cursors) for which card.
        let blackmail = matches!(self.decision.kind, Kind::BlackmailWindow | Kind::BlackmailCancel | Kind::HirePreference);
        if !blackmail || self.decision.seat != seat {
            v.bm_win = None;
            v.bm_cursor = 0;
            v.bm_cancel = 0;
            v.bm_seen.clear();
            if blackmail {
                v.decision.seat = None;
                v.decision.proxy = None;
            }
        }
        // the seats holding Hiring Preference, still listed when the hirer chooses
        if matches!(self.decision.kind, Kind::HirePreference | Kind::Hire) {
            v.ctx.list.clear();
            v.ctx.i = 0;
        }
        v.log_mark = 0; // where hidden passes would shift it
        v.bm_counts = vec![0; self.players.len()];
        for i in 0..10 {
            if let CardLoc::Hand(o) = v.card_loc[i] {
                v.bm_counts[o as usize] += 1;
                if Some(o) != seat {
                    v.card_loc[i] = CardLoc::Deck;
                }
            } else if v.card_loc[i] == CardLoc::Display && !peek {
                v.card_loc[i] = CardLoc::Deck;
            }
        }
        for (slot, c) in v.display.iter_mut().enumerate() {
            if *c < 10 && !peek {
                *c = OPAQUE + slot as u8;
            }
        }
        // The display-blackmail cursor must not tell other viewers which card was just taken.
        if self.phase == Phase::Prestige && (seat.is_none() || seat != self.decision.seat) {
            v.ctx.k = 0;
        }
        v
    }
}
