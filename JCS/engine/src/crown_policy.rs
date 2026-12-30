//! The Crown Handbook: what the Crown chooses at each decision.
//!
//! Each policy narrows the legal actions to the Crown's choice. One action left: the Crown takes
//! it. Several left: they are tied; if they pick out both players, the Crown selects the Player
//! Button holder's (`keep_button_holders`), otherwise the Button holder picks one. None: the
//! handbook has no rule for this decision, and the Button holder picks freely.

use crate::action::{
    Action, CandFrom, Dir, Ent, FamAct, GovernResult, Kind, Office, PaidFavor, Piece, PresPos,
    RetireFrom, Unit,
};
use crate::crown::{BEAR, BULL, Favor, FavorStep, LION, PEACOCK, STAG};
use crate::data::*;
use crate::firms::SHARE_LIMIT;
use crate::presidency::TOKEN;
use crate::state::*;

/// Keep the options with the highest `key`.
fn best<K: Ord>(options: Vec<Action>, key: impl Fn(&Action) -> K) -> Vec<Action> {
    let Some(top) = options.iter().map(&key).max() else { return options };
    options.into_iter().filter(|a| key(a) == top).collect()
}

/// The legal options of the first group that has any (a priority list whose steps may tie).
fn first_legal(legal: &[Action], groups: Vec<Vec<Action>>) -> Vec<Action> {
    groups
        .into_iter()
        .map(|group| group.into_iter().filter(|a| legal.contains(a)).collect::<Vec<_>>())
        .find(|group| !group.is_empty())
        .unwrap_or_default()
}

/// Handbook "Family Actions" chart, one row per climate, read left to right.
const FAMILY_CHART: [&[FamAct]; 5] = {
    use FamAct::*;
    [
        &[Share, Shipyard, Writer, Writer, Officer],
        &[Share, Writer, Shipyard, Writer, Officer],
        &[Shipyard, Officer, Writer, Officer],
        &[Officer, Luxury, Workshop, Officer, Writer],
        &[Workshop, Luxury, Officer, Officer, Writer],
    ]
};

impl State {
    /// The Crown's choice among `legal` (see the module comment).
    pub(crate) fn crown_choices(&self, legal: &[Action]) -> Vec<Action> {
        use Kind::*;
        let refuse: Vec<Action> =
            legal.iter().filter(|a| matches!(a, Action::No | Action::Done)).cloned().collect();
        match self.decision.kind {
            // as Chairman it asks for each advance players bought above the 3 free ones
            DebtConsent if self.ctx.cur > 0 && self.chairman() == self.crown => vec![Action::Yes],
            // p.11: a Crown President's consent to a Local Alliance costs a player 0 cubes here
            AllyApprove if matches!(self.climate, BEAR | PEACOCK) => vec![Action::Yes],
            // Handbook p.2: "If any card requires permission or consent from the Crown, they will
            // not give it" and "If any card says the Crown 'may' do something, they will not."
            // Its blackmail stays facedown, and it never calls the Vote to Deregulate.
            HireConsent | HirePromise | HirePreference | DebtConsent | AllyApprove
            | OversightConsent | TaxCollectors | TaxCollectorsConsent | CoalitionConsent
            | LondonPromise | BonusPromise | BlackmailWindow | BlackmailCancel | DeregCall
            | StockBrokerConsent => refuse,
            // it never emergency-invests on its own; older saves never called another vote round
            FirmEmergency => refuse,
            // handbook p.2: it neither gives up its own dividends nor consents to others doing so
            FirmDividendForgo => vec![Action::Amount(0)],
            FirmDividendConsent => refuse,
            VoteMore if self.rules_v15() => legal.to_vec(),
            VoteMore => refuse,
            // ...but they always consent to dissolving and merging firms (handbook p.3)
            FirmConsent => match self.firm_prop {
                Some((
                    Action::Merge { .. } | Action::MergeMany { .. } | Action::Dissolve { .. },
                    _,
                )) => vec![Action::Yes],
                _ => vec![Action::No],
            },
            // Out of pieces: v15 leaves a real choice to the Player Button holder
            TakePiece if self.rules_v15() && legal.len() > 1 => legal.to_vec(),
            TakePiece => vec![Action::FromPrize(self.pending_take[0].1)],
            Retire => self.crown_retire(legal),
            Prestige => self.crown_prestige(legal),
            FamilyPick => self.crown_family_pick(legal),
            FamilyBuy => self.crown_family_buy(legal),
            // "they will attempt to take the most recently passed extra action"
            FamilyExtra => vec![Action::Yes],
            FirmsAct => self.crown_firms_act(),
            // the Player Button settles it (`keep_button_holders`)
            FirmClash => legal.to_vec(),
            Hire => self.crown_hire(legal),
            // the Crown backs itself; it wins with a majority, or an equality as former Chairman
            ChairmanSupport | ChairmanPick => vec![Action::Seat(self.actor())],
            ChairmanDebt => vec![Action::Amount(self.crown_debt_asked().min(3))],
            Envoy => self.crown_envoy(),
            EnvoyChoose => self.crown_envoy_order(legal),
            GovernSpend => self.crown_govern_spend(legal),
            GovernChoose => self.crown_govern_choose(self.crown_govern_result(), legal),
            MilitaryAssign => self.crown_assign_officer(),
            // "If there is more than one eligible officer to become a Commander, Crown will
            // choose their own officer."
            MilitaryAppoint => vec![Action::Appoint { army: self.ctx.n as u8, seat: self.actor() }],
            PresOrder => self.crown_pres_order(legal),
            TradeDeclare => self.crown_trade_declare(legal),
            TradeSpend => self.crown_trade_spend(),
            TradePlace => self.crown_place_writer(legal),
            AllyBuy => self.crown_ally_buy(legal),
            DeployTarget => self.crown_deploy_target(legal),
            DeployExhaust => self.crown_deploy_exhaust(legal),
            Administer => self.crown_administer(),
            AdministerChoose => self.crown_administer_choose(legal),
            ChinaTrade => self.crown_china_trade(),
            // "If there are emergency loans, the Crown always will discard Royal Protection"
            RoyalProtection => vec![Action::Yes],
            Dividends => self.crown_dividends(),
            ChooseLaw => self.crown_choose_law(legal),
            // "If the Crown is Prime Minister, choose the Law randomly" (crown_decides)
            OldIdeas => legal.to_vec(),
            Impeach => self.crown_impeach(legal),
            PickPolicy | NewPm => self.crown_policy(self.decision.kind),
            PowerSwap => self.crown_power_swap(),
            WarShips => self.crown_war_cut(legal),
            WarOfficers => self.crown_war_cut(legal),
            BoardOfControl => self.crown_board_of_control(legal),
            MilitaryOversight => self.crown_oversight(legal),
            OversightAppoint => vec![Action::Seat(self.actor())],
            _ => vec![],
        }
    }

    // ------------------------------------------------------------ AI card tie-breaks

    /// Presidencies in AI card priority: the black arrow's, the white arrow's, then the third.
    pub(crate) fn ai_presidencies(&self) -> [u8; 3] {
        let d = data();
        let face = &d.ai_cards[self.ai_face.unwrap() as usize];
        let top = &d.ai_cards[*self.ai_deck.last().unwrap() as usize];
        let first = top.back[face.black];
        let second = top.back[face.white];
        [first, second, 3 - first - second]
    }

    /// Rank of a Presidency in AI card priority, highest first (for `best`).
    fn ai_rank(&self, p: u8) -> std::cmp::Reverse<usize> {
        std::cmp::Reverse(self.ai_presidencies().iter().position(|&x| x == p).unwrap())
    }

    /// Rank of a region in the AI card's region priority, highest first (for `best`).
    fn ai_region_rank(&self, r: u8) -> std::cmp::Reverse<usize> {
        let priority = &data().ai_cards[self.ai_face.unwrap() as usize].regions;
        std::cmp::Reverse(priority.iter().position(|&x| x == r).unwrap())
    }

    /// The shaded card of a three-card splay (0 left, 1 middle, 2 right).
    fn ai_splay(&self) -> usize {
        data().ai_cards[self.ai_face.unwrap() as usize].splay
    }

    // ------------------------------------------------------------ London Season

    /// Handbook "Retirements": one pensioner at a time, the highest VP prize costing no more than
    /// half (rounded up) of the treasury; the £2 space only if it earns a London Season card.
    /// Under Deregulation, the single highest VP special retirement it can afford.
    fn crown_retire(&self, legal: &[Action]) -> Vec<Action> {
        let crown = self.actor() as usize;
        let cash = self.players[crown].cash;
        let spend_all = self.ctx.flag2
            && matches!(self.config.difficulty, Difficulty::Hard | Difficulty::Expert);
        let budget = if spend_all { cash } else { cash.div_ceil(2) };
        let earns_card = if self.rules_v18() {
            self.crown_retire_earns_card(crown as u8)
        } else {
            self.retired_count[crown] == 0
                && self.retired_count.iter().filter(|&&n| n > 0).count() < self.display_cards()
        };
        let allowed = |a: &&Action| match **a {
            Action::Retire { prize, from, letters: false } => {
                let cost = PRIZES[prize as usize].0.saturating_sub(self.discount_left[crown]);
                match from {
                    RetireFrom::Pensioner => cost <= budget && (prize > 0 || earns_card),
                    RetireFrom::Firm if self.rules_v18() => {
                        self.deregulated && (prize > 0 || earns_card)
                    }
                    RetireFrom::Firm => self.deregulated,
                }
            }
            _ => false,
        };
        let vp = |a: &&Action| match a {
            Action::Retire { prize, .. } => PRIZES[*prize as usize].3,
            _ => 0,
        };
        vec![legal.iter().filter(allowed).max_by_key(vp).cloned().unwrap_or(Action::Done)]
    }

    /// v18: whether a fresh £2 (prize 0) retirement would qualify the Crown for a Prestige card.
    /// Ranks the Crown among the currently known retired seats (cost, windows, PM order); seats
    /// that have not retired yet are unknown and not counted.
    fn crown_retire_earns_card(&self, crown: u8) -> bool {
        let cards = self.display_cards();
        if cards == 0 || self.retired_count[crown as usize] > 0 {
            return false;
        }
        let cost = PRIZES[0].0.saturating_sub(self.discount_left[crown as usize]);
        let my_cost = self.retired_cost[crown as usize] + cost;
        let my_windows = self.windows_of(crown);
        let order = self.clockwise(self.pm);
        let my_pos = order.iter().position(|&s| s == crown).unwrap_or(usize::MAX);
        let ahead = order
            .iter()
            .enumerate()
            .filter(|&(_, &s)| s != crown && self.retired_count[s as usize] > 0)
            .filter(|&(pos, &s)| {
                let other_cost = self.retired_cost[s as usize];
                let other_windows = self.windows_of(s);
                other_cost > my_cost
                    || (other_cost == my_cost
                        && (other_windows > my_windows
                            || (other_windows == my_windows && pos < my_pos)))
            })
            .count();
        ahead < cards
    }

    /// Handbook "Prestige Cards": the card at the AI card's shaded position, else the next card
    /// to the right, wrapping around to the leftmost available card. In v15 the display keeps
    /// its three fixed slots (removed slots are `DISPLAY_EMPTY`), so earlier removals do not
    /// shift the shaded position; older saves still use the compacted display.
    fn crown_prestige(&self, legal: &[Action]) -> Vec<Action> {
        let len = self.display.len();
        if len == 0 {
            return vec![];
        }
        let slot = self.ai_splay() % len;
        let Some(card) = (0..len)
            .map(|d| self.display[(slot + d) % len])
            .find(|&c| c != DISPLAY_EMPTY)
        else {
            return vec![];
        };
        let take = Action::TakeCard(card);
        vec![if legal.contains(&take) { take } else { Action::DiscardCard(card) }]
    }

    // ------------------------------------------------------------ Family

    /// Handbook "Family Actions": the next viable action of the climate's chart.
    pub(crate) fn crown_family_pick(&self, legal: &[Action]) -> Vec<Action> {
        FAMILY_CHART[self.climate as usize]
            .iter()
            .skip(self.ctx.fam_chart_pos)
            .map(|&act| Action::Family(act))
            .find(|a| legal.contains(a))
            .into_iter()
            .collect()
    }

    /// v18: the Crown took `act` from the chart. The latest passed extra action, taken from the
    /// chart, counts as the extra action instead of one of its own.
    pub(crate) fn crown_chart_taken(&mut self, act: FamAct) {
        let chart = FAMILY_CHART[self.climate as usize];
        if let Some(i) = chart.iter().skip(self.ctx.fam_chart_pos).position(|&a| a == act) {
            self.ctx.fam_chart_pos += i + 1;
        }
        if !self.ctx.fam_extra_taken && self.can_act_extra() == Some(act) {
            self.ctx.fam_extra_taken = true;
        } else {
            self.ctx.fam_chart_actions += 1;
        }
    }

    fn crown_family_buy(&self, legal: &[Action]) -> Vec<Action> {
        if legal.iter().any(|a| matches!(a, Action::Writer { .. })) {
            return vec![Action::Writer { presidency: self.crown_writer_presidency() }];
        }
        // "the cheapest space (will take rightmost of the £3 spots if £3 is the cheapest)"
        let crown = self.actor();
        legal
            .iter()
            .filter_map(|a| match a {
                Action::ShareSlot(i) => Some(*i),
                _ => None,
            })
            .min_by_key(|&i| (self.share_price(crown, i as usize), std::cmp::Reverse(i)))
            .map(Action::ShareSlot)
            .into_iter()
            .collect()
    }

    /// Handbook "When Enlisting Writers": vacant Presidencies with no Crown writers, then Crown
    /// Presidencies with the fewest Crown writers, then Presidencies with the fewest Crown
    /// writers, then the AI card's Presidency priority.
    pub(crate) fn crown_writer_presidency(&self) -> u8 {
        let crown = self.crown.unwrap();
        let crown_writers = |p: u8| self.writers[p as usize].iter().filter(|&&s| s == crown).count();
        let all = [0u8, 1, 2];
        let vacant_without_crown: Vec<u8> =
            all.into_iter().filter(|&p| self.president_vacant(p) && crown_writers(p) == 0).collect();
        let crown_held: Vec<u8> =
            all.into_iter().filter(|&p| self.holder(Office::President(p)) == Some(crown)).collect();
        let group = [vacant_without_crown, crown_held, all.to_vec()]
            .into_iter()
            .find(|g| !g.is_empty())
            .unwrap();
        group
            .into_iter()
            .max_by_key(|&p| (std::cmp::Reverse(crown_writers(p)), self.ai_rank(p)))
            .unwrap()
    }

    fn president_vacant(&self, p: u8) -> bool {
        self.in_play(Office::President(p)) && self.holder(Office::President(p)).is_none()
    }

    /// Handbook "Free Writer Enlistment", before the Crown's family action: a free writer when
    /// four or more offices are vacant, then one in a vacant Presidency without a Crown writer.
    pub(crate) fn crown_free_writers(&mut self, crown: u8) {
        if self.vacant_offices() >= 4 {
            let p = self.crown_writer_presidency();
            self.crown_enlist(crown, p);
        }
        let open = self
            .ai_presidencies()
            .into_iter()
            .find(|&p| self.president_vacant(p) && !self.writers[p as usize].contains(&crown));
        if let Some(p) = open {
            self.crown_enlist(crown, p);
        }
    }

    fn crown_enlist(&mut self, crown: u8, p: u8) {
        if self.take_piece(crown) {
            self.writers[p as usize].push(crown);
        }
    }

    // ------------------------------------------------------------ Firms

    /// Handbook "Investing in a Firm": in the lion, bear and peacock climates, one investment.
    /// 2P: both players' firms tie, and the Player Button picks. `ph_firms` asks the Crown only
    /// once all players have finished.
    fn crown_firms_act(&self) -> Vec<Action> {
        let crown = self.actor();
        let wants = matches!(self.climate, LION | BEAR | PEACOCK);
        let invested =
            self.ctx.tried.iter().any(|(s, a)| *s == crown && matches!(a, Action::Invest { .. }));
        if !wants || invested {
            return vec![Action::Done];
        }
        let invest: Vec<Action> =
            self.player_seats().filter_map(|m| self.crown_investment(m)).collect();
        if invest.is_empty() { vec![Action::Done] } else { invest }
    }

    /// The Crown's investment in `manager`'s firm, if it may make one: only while it holds a
    /// majority of Company shares, never taking a majority of the firm, with Company shares
    /// (unless they are weak) and then workshops.
    pub(crate) fn crown_investment(&self, manager: u8) -> Option<Action> {
        let crown = self.crown?;
        let firm = self.manager_of(manager)?;
        let mine = firm.shares.iter().filter(|&&s| s == crown).count();
        let majority = 2 * self.shares_of(crown) > self.total_shares();
        let gained = (!self.rules_v15() || firm.shares.len() < SHARE_LIMIT) as usize;
        if !majority || 2 * (mine + gained) > firm.shares.len() + gained {
            return None;
        }
        // Company shares come first among the sources; workshops are interchangeable.
        self.legal_firms_act(crown)
            .into_iter()
            .find(|a| matches!(a, Action::Invest { manager: m, .. } if *m == manager))
    }

    /// Handbook "Emergency Investments", for a manager who pays: a Company share (unless weak),
    /// then workshops, unless the Crown would hold more of the firm than its manager.
    pub(crate) fn crown_emergency_investment(&self, manager: u8) -> Option<Action> {
        let crown = self.crown?;
        let shares = &self.manager_of(manager)?.shares;
        let held = |seat: u8| shares.iter().filter(|&&s| s == seat).count();
        // a full firm gives no share for the money
        let gained = (shares.len() < SHARE_LIMIT) as usize;
        if held(crown) + gained > held(manager) {
            return None;
        }
        let with = *self.sources(crown).first()?;
        Some(Action::Invest { manager, with })
    }

    // ------------------------------------------------------------ Hiring

    /// Handbook "When the Crown is Hiring": its own family if able; Director of Trade and
    /// Governor General from the first officeholder along the ribbon from the Chairman, in the
    /// AI card's direction; otherwise writers, then officers, then Governors, AI card ties.
    fn crown_hire(&self, legal: &[Action]) -> Vec<Action> {
        let crown = self.actor();
        let own: Vec<Action> = legal
            .iter()
            .filter(|a| matches!(a, Action::Hire { from } if from.owner == crown))
            .cloned()
            .collect();
        let options = if own.is_empty() { legal.to_vec() } else { own };
        let by_ribbon = matches!(self.ctx.office, Some(Office::Trade | Office::GovernorGeneral));
        let clockwise = self.ai_clockwise();
        best(options, |a| {
            let Action::Hire { from } = a else { return (0, 0, std::cmp::Reverse(0)) };
            let class = match from.from {
                CandFrom::Writer(_) => 3,
                CandFrom::Officer(_) | CandFrom::Commander(_) | CandFrom::Training => 2,
                CandFrom::Office(_) => 1,
                CandFrom::Share => 0,
            };
            // the ribbon runs Chairman, Director of Trade / Governor General, Shipping, ... China
            let ribbon = match from.from {
                CandFrom::Office(o) if by_ribbon => {
                    let pos = if o == Office::GovernorGeneral { 1 } else { o.ix() as i32 };
                    if clockwise { -pos } else { pos }
                }
                _ => 0,
            };
            let presidency = match from.from {
                CandFrom::Writer(p) | CandFrom::Officer(p) | CandFrom::Commander(p) => p,
                CandFrom::Office(Office::Governor(r)) => self.regions[r as usize].ctrl.unwrap_or(0),
                _ => 0,
            };
            (class, ribbon, self.ai_rank(presidency))
        })
    }

    // ------------------------------------------------------------ Presidency facts

    /// The Crown holds office `o` (never true without a Crown).
    pub(crate) fn crown_holds(&self, o: Office) -> bool {
        self.crown.is_some() && self.holder(o) == self.crown
    }

    pub(crate) fn crown_presides(&self, p: u8) -> bool {
        self.crown_holds(Office::President(p))
    }

    fn player_presides(&self, p: u8) -> bool {
        self.president_seat(p).is_some_and(|s| Some(s) != self.crown)
    }

    pub(crate) fn crown_writers(&self, p: u8) -> usize {
        self.writers[p as usize].iter().filter(|&&s| Some(s) == self.crown).count()
    }

    fn player_writers(&self, p: u8) -> usize {
        self.writers[p as usize].len() - self.crown_writers(p)
    }

    fn crown_governs_in(&self, p: u8) -> bool {
        (0..REGIONS as u8).any(|r| {
            self.regions[r as usize].ctrl == Some(p)
                && self.holder(Office::Governor(r)) == self.crown
        })
    }

    /// The Crown holds a majority of the Army's pieces (officers and Commander).
    fn crown_army_majority(&self, p: u8) -> bool {
        self.army_counts(p, None).has_crown_majority()
    }

    /// Army `p`'s pieces (officers and Commander), with one more of `added`'s officers.
    fn army_counts(&self, p: u8, added: Option<u8>) -> ArmyCounts {
        let crown = self.crown.unwrap();
        let pieces = |s: u8| self.army_pieces(p as usize, s) + (added == Some(s)) as u32;
        ArmyCounts {
            crown: pieces(crown),
            strongest_player: (0..self.n()).filter(|&s| s != crown).map(pieces).max().unwrap_or(0),
            total: (0..self.n()).map(pieces).sum(),
        }
    }

    fn crown_commands(&self, p: u8) -> bool {
        self.armies[p as usize].commander == self.crown
    }

    fn player_commands(&self, p: u8) -> bool {
        self.armies[p as usize].commander.is_some_and(|c| Some(c) != self.crown)
    }

    /// The two players' seats (every seat but the Crown's).
    pub(crate) fn player_seats(&self) -> impl Iterator<Item = u8> + '_ {
        (0..self.n()).filter(|&s| Some(s) != self.crown)
    }

    fn crown_officer_majority(&self, p: u8) -> bool {
        let officers = &self.armies[p as usize].officers;
        2 * officers.iter().filter(|o| Some(o.0) == self.crown).count() > officers.len()
    }

    /// Rulebook "Clarifications for the Crown": the most orders a President could fill in one
    /// go, whatever the ships.
    fn trade_route(&self, p: u8) -> usize {
        if !self.home_ok(p) {
            return 0;
        }
        let every_region: Vec<u32> = (0..REGIONS as u32).collect();
        self.reachable(p, &every_region).len()
    }

    // ------------------------------------------------------------ Chairman

    /// Handbook "Seek Debt": one Debt advance for each Presidency with an open home port (bull,
    /// stag), sea zone with less than 2 ships (lion), or Presidency where the Crown is
    /// Commander or holds a majority of the Army box (bear); none in the peacock climate.
    /// Then the advances players paid to add or remove (p.5).
    pub(crate) fn crown_debt_asked(&self) -> u32 {
        let presidencies = [0u8, 1, 2];
        let advances = match self.climate {
            BULL | STAG => presidencies.iter().filter(|&&p| self.home_ok(p)).count(),
            LION => (0..CHINA).filter(|&z| self.ships_in_zone(z) < 2).count(),
            BEAR => presidencies
                .iter()
                .filter(|&&p| self.crown_commands(p) || self.crown_army_majority(p))
                .count(),
            _ => 0,
        } as u32;
        let most = (DEBT_MAX - self.debt) as u32;
        // decision_favors sells only what keeps the sum within 0..=most
        advances.min(most) + self.times_bought(&PaidFavor::MoreDebt)
            - self.times_bought(&PaidFavor::LessDebt)
    }

    /// Handbook "Allocate Company Balance": the climate's priority list, giving as much as
    /// possible to a step that cannot be paid in full; the remainder to the Manager of Shipping.
    /// Players may buy "at any point before each step". Returns true while one is choosing.
    pub(crate) fn crown_allocate(&mut self) -> bool {
        let steps = self.crown_allocation_steps();
        while let Some(step) = steps.get(self.ctx.n as usize) {
            // a later step that pays nothing is no new moment to buy
            let ask = self.ctx.n == 0 || !step.is_empty();
            if ask && self.offer_favors(FavorStep::Allocate) {
                return true;
            }
            for &(office, amount) in step {
                self.crown_pays(office, amount);
            }
            self.ctx.offer = None;
            self.ctx.n += 1;
        }
        self.crown_pays(Office::Shipping.ix(), u32::MAX);
        false
    }

    fn crown_pays(&mut self, office: usize, amount: u32) {
        let paid = amount.min(self.balance.max(0) as u32);
        self.treasury[office] += paid;
        self.balance -= paid as i32;
        if self.rules_v18() && paid > 0 {
            if let Some(crown) = self.crown {
                self.note(serde_json::json!({
                    "note": "crownDecision",
                    "kind": "chairmanAllocate",
                    "seat": crown,
                    "action": {"office": office as u8, "amount": paid},
                }));
            }
        }
    }

    /// The numbered steps of the climate's list: (treasury, amount) for each payment.
    fn crown_allocation_steps(&self) -> Vec<Vec<(usize, u32)>> {
        let order = self.ai_presidencies();
        let president = |p: u8| Office::President(p).ix();
        let trade = Office::Trade.ix(); // the Governor General draws on the same treasury
        let shipping = Office::Shipping.ix();
        let crown_gg = self.in_play(Office::GovernorGeneral)
            && self.holder(Office::GovernorGeneral) == self.crown;
        let each = |amount: u32, pick: &dyn Fn(u8) -> bool| -> Vec<(usize, u32)> {
            order.iter().filter(|&&p| pick(p)).map(|&p| (president(p), amount)).collect()
        };
        let most_ships = order
            .iter()
            .filter(|&&p| self.crown_presides(p) && self.ships_in_zone(p) > 0)
            .max_by_key(|&&p| (self.ships_in_zone(p), self.ai_rank(p)))
            .copied();
        match self.climate {
            BULL => vec![each(4, &|p| self.home_ok(p)), vec![(trade, 5)]],
            STAG => vec![
                each(4, &|p| self.crown_presides(p) && self.home_ok(p)),
                each(1, &|p| self.crown_writers(p) > 0),
                vec![(trade, 3)],
            ],
            LION => vec![
                each(5, &|p| self.ships_in_zone(p) < 2)
                    .into_iter()
                    .map(|(_, n)| (shipping, n))
                    .collect(),
                most_ships.map(|p| (president(p), 4)).into_iter().collect(),
                vec![(trade, 3)],
                each(1, &|p| self.crown_writers(p) > 0),
            ],
            BEAR => vec![
                each(4, &|p| self.crown_army_majority(p)),
                each(2, &|p| self.crown_governs_in(p)),
                if crown_gg { vec![(trade, 4)] } else { vec![] },
                each(2, &|p| self.crown_writers(p) > 0),
            ],
            _ => vec![
                each(5, &|p| self.crown_commands(p) || self.crown_officer_majority(p)),
                each(2, &|p| self.crown_governs_in(p)),
                if crown_gg { vec![(trade, 5)] } else { vec![] },
            ],
        }
    }

    // ------------------------------------------------------------ Director of Trade

    /// Handbook "Special Envoy": exactly £3, while £3 is available and an order can be opened.
    pub(crate) fn crown_envoy(&self) -> Vec<Action> {
        let can_open = !self.closed_orders_outside_company().is_empty();
        let can_pay = self.treasury[Office::Trade.ix()] >= 3;
        vec![if can_open && can_pay { Action::Amount(3) } else { Action::Done }]
    }

    /// The northernmost closed order in the first region of the AI card's priority not
    /// controlled by the Company, or nothing (Done) if there is none: trade with China is a favor.
    pub(crate) fn crown_envoy_order(&self, legal: &[Action]) -> Vec<Action> {
        let d = data();
        let priority = &d.ai_cards[self.ai_face.unwrap() as usize].regions;
        let order = priority
            .iter()
            .flat_map(|&r| d.orders_north(r))
            .map(|o| Action::Order(o as u8))
            .find(|a| legal.contains(a));
        vec![order.unwrap_or(Action::Done)]
    }

    /// Handbook "Transfers" (pp. 6 and 9): the Crown makes two, and players may buy before each.
    /// Returns true while one is choosing.
    pub(crate) fn crown_transfers(&mut self, kind: Kind) -> bool {
        while self.ctx.k < 2 {
            if self.offer_favors(FavorStep::Decision(kind)) {
                return true;
            }
            if self.crown_makes_transfer(kind).is_none() {
                self.ctx.k = 2;
            }
        }
        false
    }

    /// The Crown makes its next transfer, if it has one to make.
    pub(crate) fn crown_makes_transfer(&mut self, kind: Kind) -> Option<Action> {
        let transfer = match kind {
            Kind::EnvoyMove => self.crown_envoy_transfer(),
            _ => self.crown_army_transfer(),
        }?;
        if !self.rules_v18() {
            // from v18 `crown_answers` notes every Crown decision, transfers included
            self.note(serde_json::json!({"note": "transfer", "choice": transfer}));
        }
        self.ctx.tried.push((self.crown.unwrap(), transfer.clone())); // see `undoes`
        self.crown_answers(FavorStep::Decision(kind), transfer.clone());
        Some(transfer)
    }

    /// The next possible transfer of the climate's priority list, which is walked once; one that
    /// a player prevented uses up its step.
    fn crown_envoy_transfer(&mut self) -> Option<Action> {
        use Moved::*;
        use Spot::*;
        let list: &[(Moved, Spot, Spot)] = match self.climate {
            BULL => &[
                (CrownWriter, ShortestRoute, LongestRoute),
                (Ship, ShortestRoute, LongestRoute),
                (PlayerWriter, LongestRoute, ShortestRoute),
            ],
            STAG => &[
                (Ship, ShortestRoute, LongestRoute),
                (CrownWriter, FewestShips, MostShips),
                (PlayerWriter, LongestRoute, ShortestRoute),
            ],
            LION => &[
                (Ship, FewestCrownWriters, MostCrownWriters),
                (CrownWriter, FewestShips, MostShips),
                (Ship, FewestCrownWriters, China),
                (Ship, MostPlayerWriters, FewestPlayerWriters),
            ],
            BEAR => &[
                (Ship, PlayerPresidency, CrownPresidency),
                (CrownWriter, FewestShips, MostShips),
                (CrownWriter, PlayerPresidency, CrownPresidency),
            ],
            _ => &[
                (CrownWriter, PlayerPresidency, CrownPresidency),
                (Ship, FewestCrownWriters, MostCrownWriters),
                (Ship, FewestCrownWriters, MostCrownWriters),
                (PlayerWriter, PlayerPresidency, CrownPresidency),
            ],
        };
        while let Some(&(moved, from, to)) = list.get(self.ctx.n as usize) {
            self.ctx.n += 1;
            let mut best = self.crown_transfer(moved, from, to);
            let button_used = self.keep_button_holders(&mut best);
            let Some(m) = best.into_iter().next().filter(|m| !self.prevented(m)) else { continue };
            if button_used {
                self.pass_button();
            }
            return Some(m);
        }
        None
    }

    /// The best transfers (tied ones pick out different players): the best place to move from,
    /// then to (AI arrows break ties), then the piece: Company ships, then non-fatigued ships,
    /// then Crown ships, then player ships. Comparing these keys in that order is one maximum
    /// over the tuple. None when the piece is already in the best place to move to.
    fn crown_transfer(&self, moved: Moved, from: Spot, to: Spot) -> Vec<Action> {
        let crown = self.crown.unwrap();
        let rank = |loc: u8| if loc == CHINA { std::cmp::Reverse(3) } else { self.ai_rank(loc) };
        let best_to = (0..ZONES as u8).filter_map(|loc| self.spot_key(to, loc)).max();
        let piece_key = |piece: Piece| match piece {
            Piece::Writer(_) => (false, false, false),
            Piece::Ship(i) => (
                false,
                !self.ships[i as usize].fatigued,
                self.sy_owner[i as usize] == Some(crown),
            ),
            _ => (true, true, false),
        };
        let key = |m: &Action| {
            let Action::Move { piece, from: a, to: b } = *m else { return None };
            let fits = match piece {
                Piece::Writer(w) => match moved {
                    Moved::CrownWriter => w == crown,
                    Moved::PlayerWriter => w != crown,
                    Moved::Ship => false,
                },
                _ => matches!(moved, Moved::Ship),
            };
            if !fits || self.spot_key(to, b) != best_to {
                return None;
            }
            let from_key = (self.spot_key(from, a)?, rank(a));
            let to_key = (self.spot_key(to, b)?, rank(b));
            Some((from_key, to_key, piece_key(piece)))
        };
        let moves = self.legal_envoy_moves().into_iter().filter(|m| key(m).is_some()).collect();
        best(moves, key)
    }

    /// How much a priority-list place wants a location (higher first); None: it does not apply.
    fn spot_key(&self, spot: Spot, loc: u8) -> Option<i64> {
        use Spot::*;
        if spot == China {
            return (loc == CHINA).then_some(0);
        }
        if loc == CHINA {
            return None;
        }
        let ships = self.ships_in_zone(loc) as i64;
        let route = self.trade_route(loc) as i64;
        let crown_writers = self.crown_writers(loc) as i64;
        let player_writers = self.player_writers(loc) as i64;
        let most = |count: i64| (count > 0).then_some(count); // rulebook: "a minimum of 1"
        match spot {
            ShortestRoute => Some(-route),
            LongestRoute => Some(route),
            FewestShips => Some(-ships),
            MostShips => most(ships),
            FewestCrownWriters => Some(-crown_writers),
            MostCrownWriters => most(crown_writers),
            FewestPlayerWriters => Some(-player_writers),
            MostPlayerWriters => most(player_writers),
            PlayerPresidency => self.player_presides(loc).then_some(0),
            CrownPresidency => self.crown_presides(loc).then_some(0),
            China => None,
        }
    }

    // ------------------------------------------------------------ Governor General

    /// The dice the Crown needs before it acts: the climate's number, and those players paid to
    /// add or remove.
    fn crown_dice(&self, by_climate: [u32; 5]) -> u32 {
        let most = by_climate[self.climate as usize] + self.times_bought(&PaidFavor::MoreDice);
        most.saturating_sub(self.times_bought(&PaidFavor::LessDice)).max(1)
    }

    /// What the Crown does at a decision that depends on the dice it needs.
    pub(crate) fn crown_dice_plan(&self, kind: Kind) -> Vec<Action> {
        match kind {
            Kind::GovernSpend => self.crown_govern_spend(&self.legal_govern_spend()),
            Kind::Administer => self.crown_administer(),
            Kind::ChinaTrade => self.crown_china_trade(),
            // the region, and the dice it rolls there
            Kind::DeployTarget => {
                let mut plan = self.crown_deploy_target(&self.legal_deploy_target());
                if let Action::Region(r) = plan[0] {
                    plan.push(Action::Amount(self.crown_deploy_dice(r)));
                }
                plan
            }
            // the regions it declares, and what it spends
            _ => {
                let mut s = self.clone();
                let mut plan = s.crown_trade_declare(&s.legal_trade_declare());
                while let Some(Action::Region(r)) = plan.last() {
                    s.do_trade_declare(Action::Region(*r));
                    plan.extend(s.crown_trade_declare(&s.legal_trade_declare()));
                }
                plan.extend(s.crown_trade_spend());
                plan
            }
        }
    }

    /// Handbook "Govern": bull 5 dice, stag, lion and bear 3, peacock 2.
    fn crown_govern_spend(&self, legal: &[Action]) -> Vec<Action> {
        let spend = Action::Amount(self.crown_dice([5, 3, 3, 3, 2]));
        vec![if legal.contains(&spend) { spend } else { Action::Done }]
    }

    /// Handbook "Govern" results: the last one players paid for, or the climate's (bull and stag
    /// Tax, lion a Company ship, bear and peacock a regiment).
    pub(crate) fn crown_govern_result(&self) -> GovernResult {
        use GovernResult::*;
        let bought = self.bought().filter_map(|(_, favor)| match favor {
            PaidFavor::Govern(result) => Some(*result),
            _ => None,
        });
        bought.last().unwrap_or([Tax, Tax, Ships, Regiments, Regiments][self.climate as usize])
    }

    /// The Crown's options for a Govern `result` in the next region: Tax is shared evenly among
    /// Crown Presidencies, the remainder to the Company Balance; the Button holder places a
    /// Company ship or a regiment.
    pub(crate) fn crown_govern_choose(
        &self,
        result: GovernResult,
        legal: &[Action],
    ) -> Vec<Action> {
        use GovernResult::*;
        match result {
            Tax => {
                let crown_presidencies: Vec<u8> = self
                    .ai_presidencies()
                    .into_iter()
                    .filter(|&p| self.crown_presides(p))
                    .collect();
                let results = self.company_regions().len();
                let shared = crown_presidencies.len();
                let i = self.ctx.k as usize;
                vec![if shared > 0 && i < results - results % shared {
                    Action::Office(Office::President(crown_presidencies[i % shared]))
                } else {
                    Action::Tax { to_company: true }
                }]
            }
            Ships => legal.iter().filter(|a| matches!(a, Action::Zone(_))).cloned().collect(),
            Regiments => legal.iter().filter(|a| matches!(a, Action::Army(_))).cloned().collect(),
        }
    }

    // ------------------------------------------------------------ Manager of Shipping

    /// Handbook "Manager of Shipping": fit the ships players paid for, Crown ships, then player
    /// ships (the Player Button picks between players), buy the climate's Company ships (bull
    /// none, stag 1, lion as many as able, bear 1, peacock none), then lease with what is left.
    /// Every ship goes to the climate's sea zone, but for one to each zone players paid for.
    pub(crate) fn crown_ships(&mut self) {
        let crown = self.crown.unwrap();
        let climate_zone = self.crown_ship_zone();
        let mut company_ships = [0, 1, SHIP_PIECES, 1, 0][self.climate as usize];
        let (mut paid_fits, mut paid_zones, mut unspent) = (vec![], vec![], 0);
        for (seat, favor) in self.bought() {
            match *favor {
                PaidFavor::Fit => paid_fits.push(seat),
                PaidFavor::CompanyShips(n) => company_ships = n as u32,
                PaidFavor::LeaveUnspent => unspent = 2,
                PaidFavor::SendShip(zone) => paid_zones.push(zone),
                _ => {}
            }
        }
        for placed in 0.. {
            let zone = *paid_zones.get(placed).unwrap_or(&climate_zone);
            let fit = |owner| Action::FitShip { owner, zone };
            let mut wanted = vec![];
            if let Some(&owner) = paid_fits.get(placed) {
                wanted.push(vec![fit(owner)]);
            }
            wanted.push(vec![fit(crown)]);
            wanted.push(self.player_seats().map(fit).collect());
            if self.ctx.k < company_ships {
                wanted.push(vec![Action::BuyCompanyShip(zone)]);
            }
            if self.treasury[Office::Shipping.ix()] >= 2 + unspent {
                wanted.push(vec![Action::LeaseShip(zone)]);
            }
            let mut ships = first_legal(&self.legal_shipping(), wanted);
            if self.keep_button_holders(&mut ships) {
                self.pass_button();
            }
            let Some(ship) = ships.into_iter().next() else { return };
            match ship {
                // "If the Crown fits one of your ships, you must always perform this favor if able"
                Action::FitShip { owner, .. } if placed >= paid_fits.len() => {
                    self.favor(owner, Favor::FitPlayerShip, 1);
                }
                _ => {}
            }
            self.do_shipping(ship);
        }
    }

    /// Handbook "Placing Ships": the climate's sea zone (the highest number may be zero).
    fn crown_ship_zone(&self) -> u8 {
        if self.climate == PEACOCK && self.in_play(Office::China) {
            return CHINA;
        }
        let any_crown_presidency = (0..3).any(|p| self.crown_presides(p));
        let key = |p: u8| match self.climate {
            BULL => (self.trade_route(p), self.crown_presides(p) as usize),
            STAG => (self.trade_route(p), self.crown_writers(p)),
            LION if any_crown_presidency => (self.crown_presides(p) as usize, 0),
            LION => (self.writers[p as usize].len(), 0),
            _ => (self.crown_writers(p), 0),
        };
        (0..3).max_by_key(|&p| (key(p), self.ai_rank(p))).unwrap()
    }

    // ------------------------------------------------------------ Military Affairs

    /// Handbook "Transfer Priority": regiments, then Crown officers, then player officers, by the
    /// climate's priority; the AI arrows break ties, from-Army first. Never one that undoes an
    /// earlier transfer or that a player prevented.
    fn crown_army_transfer(&mut self) -> Option<Action> {
        let crown = self.crown.unwrap();
        let piece_order = |piece: Piece| match piece {
            Piece::Regiment => 2,
            Piece::Officer(w) if w == crown => 1,
            _ => 0,
        };
        let ships = |p: u8| self.ships_in_zone(p) as i64;
        let most_ships = (0..3).map(ships).max().unwrap().max(1); // "most": at least one
        // how much the Crown wants to move from this Army; None: not a transfer it makes
        let from_key = |from: u8, to: u8| match self.climate {
            BULL | STAG => (self.player_presides(from) && self.crown_presides(to)).then_some(0),
            LION => (ships(to) == most_ships).then_some(-ships(from)),
            _ => (self.player_commands(from) && self.crown_commands(to)).then_some(0),
        };
        let key = |m: &Action| {
            let Action::Move { piece, from, to } = *m else { return None };
            if self.undoes(m) || self.prevented(m) {
                return None;
            }
            let from_key = from_key(from, to)?;
            Some((piece_order(piece), from_key, self.ai_rank(from), self.ai_rank(to)))
        };
        let moves = self.legal_military_moves().into_iter().filter(|m| key(m).is_some()).collect();
        let mut best = best(moves, key);
        if self.keep_button_holders(&mut best) {
            self.pass_button();
        }
        best.into_iter().next()
    }

    /// Handbook "Assign Officers": each step keeps the Armies that score highest on it (a step
    /// no Army meets keeps them all), then the AI arrows break the tie.
    pub(crate) fn crown_assign_officer(&self) -> Vec<Action> {
        let officer = self.training[0];
        let before = |p: u8| self.army_counts(p, None);
        let after = |p: u8| self.army_counts(p, Some(officer));
        let new_majority = |p: u8| {
            (after(p).has_crown_majority() && !before(p).has_crown_majority()) as u32
        };
        let equality = |p: u8| {
            let (b, a) = (before(p), after(p));
            (2 * b.strongest_player > b.total && a.crown == a.strongest_player) as u32
        };
        let majority_kept = |p: u8| {
            (before(p).has_crown_majority() && after(p).has_crown_majority()) as u32
        };
        let crown_presidency = |p: u8| self.crown_presides(p) as u32;
        let governor = |p: u8| self.crown_governs_in(p) as u32;
        let commander = |p: u8| self.crown_commands(p) as u32;
        let most_ships = |p: u8| self.ships_in_zone(p);
        let steps: [&dyn Fn(u8) -> u32; 7] = match self.climate {
            BULL | STAG | LION => [
                &crown_presidency,
                &most_ships,
                &governor,
                &new_majority,
                &equality,
                &majority_kept,
                &commander,
            ],
            _ => [
                &new_majority,
                &equality,
                &majority_kept,
                &governor,
                &commander,
                &crown_presidency,
                &most_ships,
            ],
        };
        let mut armies = vec![0u8, 1, 2];
        for step in steps {
            let top = armies.iter().map(|&p| step(p)).max();
            armies.retain(|&p| Some(step(p)) == top);
        }
        let army = armies.into_iter().max_by_key(|&p| self.ai_rank(p)).unwrap();
        vec![Action::Assign { army }]
    }

    // ------------------------------------------------------------ Presidency

    /// Handbook "Presidency Operations": Governors first, then the Commander, then Trade.
    /// v18: Governors act in order of formation (earliest first). Legacy v17 keeps the old
    /// legal-action (region) order.
    pub(crate) fn crown_pres_order(&self, legal: &[Action]) -> Vec<Action> {
        if self.rules_v18() {
            let key = |a: &Action| match a {
                Action::Act(PresPos::Governor(r)) => (
                    0u8,
                    self.gov_order.iter().position(|&x| x == *r).unwrap_or(usize::MAX),
                    *r,
                ),
                Action::Act(PresPos::Commander) => (1, 0, 0),
                _ => (2, 0, 0),
            };
            return legal.iter().min_by_key(|a| key(a)).cloned().into_iter().collect();
        }
        let rank = |a: &Action| match a {
            Action::Act(PresPos::Governor(_)) => 0,
            Action::Act(PresPos::Commander) => 1,
            _ => 2,
        };
        legal.iter().min_by_key(|a| rank(a)).cloned().into_iter().collect()
    }

    /// Handbook "Trade": the dice the Crown must be able to roll (bull 2 ... peacock 6).
    fn crown_trade_dice(&self) -> u32 {
        self.crown_dice([2, 3, 4, 5, 6])
    }

    /// What an order pays the Company: half its value when it is already half-filled.
    pub(crate) fn fill_value(&self, o: usize) -> u32 {
        let value = data().orders[o].value;
        if self.orders[o].filled == 2 { value / 2 } else { value }
    }

    /// The value of a trade route: the best orders the Presidency's ships could fill.
    /// v18: a connected path from the home port (each order adjacent to one already filled);
    /// legacy v17 keeps the old unconnected top-values shortcut.
    fn route_value(&self, p: u8, declared: &[u32]) -> u32 {
        if self.rules_v18() {
            return self.route_value_connected(p, declared);
        }
        let mut values: Vec<u32> =
            self.reachable(p, declared).into_iter().map(|o| self.fill_value(o)).collect();
        values.sort_unstable_by(|a, b| b.cmp(a));
        values.into_iter().take(self.ships_in_zone(p) as usize).sum()
    }

    fn route_value_connected(&self, p: u8, declared: &[u32]) -> u32 {
        let ships = self.ships_in_zone(p);
        if ships == 0 {
            return 0;
        }
        let home = PRES_REGION[p as usize];
        let Some(hp) = data().home_port(home) else { return 0 };
        if self.orders[hp].closed || !self.order_empty_for_company(hp) {
            return 0;
        }
        self.route_value_from(p, declared, vec![hp], ships as u32)
    }

    /// Best complete route containing the orders already selected.
    fn route_value_from(&self, p: u8, declared: &[u32], mut used: Vec<usize>, max: u32) -> u32 {
        fn search(
            s: &State,
            used: &mut Vec<usize>,
            visited: &mut std::collections::HashSet<u32>,
            total: u32,
            best: &mut u32,
            max: u32,
            home: u8,
            declared: &[u32],
        ) {
            // the same orders filled in another sequence lead nowhere new
            if !visited.insert(used.iter().fold(0, |set, &o| set | 1 << o)) {
                return;
            }
            if total > *best {
                *best = total;
            }
            if used.len() as u32 >= max {
                return;
            }
            let mut next: Vec<usize> = vec![];
            for &u in used.iter() {
                for &raw in &data().orders[u].conn {
                    let c = raw as usize;
                    if used.contains(&c) || next.contains(&c) {
                        continue;
                    }
                    let r = data().orders[c].region;
                    if (r == home || declared.contains(&(r as u32)))
                        && !s.orders[c].closed
                        && s.order_empty_for_company(c)
                    {
                        next.push(c);
                    }
                }
            }
            next.sort_unstable();
            for c in next {
                let value = s.fill_value(c);
                used.push(c);
                search(s, used, visited, total + value, best, max, home, declared);
                used.pop();
            }
        }
        let mut best = 0;
        let total = used.iter().map(|&o| self.fill_value(o)).sum();
        search(self, &mut used, &mut Default::default(), total, &mut best, max, PRES_REGION[p as usize], declared);
        best
    }

    /// Declare regions one at a time, then trade, or skip trading if it cannot pay.
    /// v18: look ahead over legal declaration subsets (at most 8 regions) for the best connected
    /// route it can afford; ties prefer fewer regions, then AI region priority. Legacy v17 keeps
    /// the old immediate-gain greedy chooser.
    fn crown_trade_declare(&self, legal: &[Action]) -> Vec<Action> {
        let p = self.pres_in_progress();
        let declared = &self.ctx.list;
        let treasury = self.pres_treasury(p);
        let dice = self.crown_trade_dice();
        if treasury < dice + declared.len() as u32 {
            return vec![Action::No];
        }
        if self.rules_v18() {
            return self.crown_trade_declare_v18(legal, p, declared, treasury, dice);
        }
        let value_with = |r: u8| {
            let mut route = declared.clone();
            route.push(r as u32);
            self.route_value(p, &route)
        };
        let gain = legal
            .iter()
            .filter_map(|a| match a {
                Action::Region(r) if !declared.contains(&(*r as u32)) => Some(*r),
                _ => None,
            })
            .map(|r| (value_with(r), r))
            .max_by_key(|&(value, r)| (value, self.ai_region_rank(r)))
            .filter(|&(value, _)| value > self.route_value(p, declared));
        match gain {
            Some((_, r)) if treasury > dice + declared.len() as u32 => vec![Action::Region(r)],
            _ => vec![Action::Yes],
        }
    }

    fn crown_trade_declare_v18(
        &self,
        legal: &[Action],
        p: u8,
        base: &[u32],
        treasury: u32,
        dice: u32,
    ) -> Vec<Action> {
        let home = PRES_REGION[p as usize];
        let priority = data().ai_cards[self.ai_face.unwrap() as usize].regions.clone();
        let universe: Vec<u8> = (0..REGIONS as u8)
            .filter(|&r| r != home && !PRES_REGION.contains(&r))
            .collect();
        let mut best_key: Option<(u32, usize, Vec<bool>)> = None;
        let mut target: Vec<u32> = base.to_vec();
        for mask in 0..(1usize << universe.len()) {
            let mut declared_now = base.to_vec();
            for (i, &r) in universe.iter().enumerate() {
                if mask & (1 << i) != 0 && !declared_now.contains(&(r as u32)) {
                    declared_now.push(r as u32);
                }
            }
            if treasury < dice + declared_now.len() as u32 {
                continue;
            }
            let value = self.route_value(p, &declared_now);
            let line = priority
                .iter()
                .map(|r| declared_now.contains(&(*r as u32)))
                .collect::<Vec<_>>();
            let key = (value, usize::MAX - declared_now.len(), line);
            if best_key.as_ref().is_none_or(|best| key > *best) {
                best_key = Some(key);
                target = declared_now;
            }
        }
        let legal_regions: Vec<u8> = legal
            .iter()
            .filter_map(|a| match a {
                Action::Region(r) => Some(*r),
                _ => None,
            })
            .collect();
        let added: Vec<u8> = target
            .iter()
            .filter(|&&r| !base.contains(&r))
            .map(|&r| r as u8)
            .collect();
        if let Some(&r) = added
            .iter()
            .filter(|&&r| legal_regions.contains(&r))
            .max_by_key(|&&r| self.ai_region_rank(r))
        {
            return vec![Action::Region(r)];
        }
        if legal.contains(&Action::Yes) {
            vec![Action::Yes]
        } else {
            vec![Action::No]
        }
    }

    /// The required dice, plus up to £3 more if the treasury has it.
    fn crown_trade_spend(&self) -> Vec<Action> {
        let p = self.pres_in_progress();
        let wanted = self.ctx.list.len() as u32 + self.crown_trade_dice() + 3;
        vec![Action::Amount(wanted.min(self.pres_treasury(p)))]
    }

    /// Handbook "Filling Orders": the highest-value route; ties go to the home region, then the
    /// closest region, then the most southerly order. Crown writers first, then the players'
    /// (the Player Button picks between players).
    /// shortcut: "most southerly" compares orders within a region only (no board coordinates).
    pub(crate) fn crown_place_writer(&self, legal: &[Action]) -> Vec<Action> {
        let home = PRES_REGION[self.pres_in_progress() as usize];
        let d = data();
        let order_key = |o: usize| {
            let region = d.orders[o].region;
            let distance = self.region_distance(home, region);
            let value = if self.rules_v19() {
                let mut used: Vec<usize> = self.ctx.cards.iter().map(|&o| o as usize).collect();
                used.push(o);
                let max = self.ctx.cards.len() as u32 + self.ctx.k;
                self.route_value_from(self.pres_in_progress(), &self.ctx.list, used, max)
            } else {
                self.fill_value(o)
            };
            (value, region == home, std::cmp::Reverse(distance), d.north_rank[o])
        };
        let Some(order) = legal
            .iter()
            .filter_map(|a| match a {
                Action::Place { order, .. } => Some(*order),
                _ => None,
            })
            .max_by_key(|&o| order_key(o as usize))
        else {
            return vec![];
        };
        let place = |owner| Action::Place { owner, order };
        first_legal(
            legal,
            vec![
                vec![place(self.crown.unwrap())],
                self.player_seats().map(place).collect(),
                vec![place(TOKEN)],
            ],
        )
    }

    /// Regions crossed between two regions.
    fn region_distance(&self, from: u8, to: u8) -> usize {
        let mut seen = vec![from];
        let mut ring = vec![from];
        let mut distance = 0;
        while !ring.contains(&to) && !ring.is_empty() {
            let next: Vec<u8> = ring
                .iter()
                .flat_map(|&r| data().regions[r as usize].adj.iter().copied())
                .filter(|r| !seen.contains(r))
                .collect();
            seen.extend(&next);
            ring = next;
            distance += 1;
        }
        distance
    }

    /// Handbook "Local Alliances": one a turn; lion: the cheapest affordable with Army strength
    /// 3+; bear, peacock: the most expensive affordable with strength 2+; bull, stag: none.
    pub(crate) fn crown_ally_buy(&self, legal: &[Action]) -> Vec<Action> {
        let tried = self.ctx.tried.iter().any(|(_, a)| matches!(a, Action::BuyAlly(_)))
            || self.alliance_payers().next().is_some();
        let pick = if tried { None } else { self.default_ally_pick(legal) };
        vec![pick
            .and_then(|i| {
                legal.iter().find(|a| matches!(a, Action::BuyAlly(n) if *n == i)).cloned()
            })
            .unwrap_or(Action::Done)]
    }

    /// The Crown Commander's automatic Local Alliance pick, ignoring favours bought this turn.
    pub(crate) fn default_ally_pick(&self, legal: &[Action]) -> Option<u8> {
        let p = self.pres_in_progress();
        let strength = self.active_dice(p);
        let cost = |a: &&Action| match a {
            Action::BuyAlly(i) => data().allies[*i as usize].cost,
            _ => 0,
        };
        let allies = legal.iter().filter(|a| matches!(a, Action::BuyAlly(_)));
        let pick = match self.climate {
            LION if strength >= 3 => allies.min_by_key(cost),
            BEAR | PEACOCK if strength >= 2 => allies.max_by_key(cost),
            _ => None,
        };
        pick.and_then(|a| match a {
            Action::BuyAlly(i) => Some(*i),
            _ => None,
        })
    }

    /// Handbook "Deploy": the dice the Crown must be able to roll against a region.
    fn crown_deploy_dice(&self, r: u8) -> u32 {
        let company = self.regions[r as usize].ctrl.is_some();
        self.crown_dice(if company { [2, 3, 4, 5, 6] } else { [6, 5, 4, 3, 2] })
    }

    /// The Deploys the Crown Commander has rolled this turn.
    pub(crate) fn crown_deploys(&self) -> u32 {
        self.ctx.tried.iter().filter(|(_, a)| *a == Action::Roll).count() as u32
    }

    /// Bull, stag and lion Commanders deploy once a turn, and again for each time players paid;
    /// bear and peacock go on.
    pub(crate) fn crown_deployed_enough(&self) -> bool {
        self.crown_deploys() > self.times_bought(&PaidFavor::DeployAgain)
            && !matches!(self.climate, BEAR | PEACOCK)
    }

    /// The `legal` regions against which the Crown can roll the dice it needs.
    pub(crate) fn crown_deploy_regions(&self, legal: &[Action]) -> Vec<u8> {
        let strength = self.active_dice(self.pres_in_progress());
        legal
            .iter()
            .filter_map(|a| match a {
                Action::Region(r) => Some(*r),
                _ => None,
            })
            .filter(|&r| strength >= self.empire_strength(r) + self.crown_deploy_dice(r))
            .collect()
    }

    pub(crate) fn crown_deploy_target(&self, legal: &[Action]) -> Vec<Action> {
        let target = if self.crown_deployed_enough() { None } else { self.crown_region(legal) };
        vec![target.map_or(Action::Done, Action::Region)]
    }

    /// Handbook "Deploy Target Regions": the first group of the climate's list with a region the
    /// Crown can roll its dice against; the AI card's region priority breaks ties.
    pub(crate) fn crown_region(&self, legal: &[Action]) -> Option<u8> {
        let p = self.pres_in_progress();
        let home = PRES_REGION[p as usize];
        let targets = self.crown_deploy_regions(legal);
        let company = |r: u8| self.regions[r as usize].ctrl.is_some();
        let ours = |r: u8| self.regions[r as usize].ctrl == Some(p);
        let closed = |r: u8| self.region_orders(r).any(|o| self.orders[o].closed);
        let next_to = |r: u8, side: &dyn Fn(u8) -> bool| {
            data().regions[r as usize].adj.iter().any(|&n| side(n))
        };
        let home_closed = |r: u8| r == home && closed(r);
        let ours_closed = |r: u8| ours(r) && closed(r);
        let home_free = |r: u8| r == home && !company(r);
        let free_next_to_company = |r: u8| !company(r) && next_to(r, &company);
        let free_next_to_ours = |r: u8| !company(r) && next_to(r, &ours);
        let groups: &[&dyn Fn(u8) -> bool] = match self.climate {
            BULL | STAG => &[&home_closed, &ours_closed, &home_free, &free_next_to_company],
            _ => &[&home_free, &free_next_to_ours, &ours_closed],
        };
        groups.iter().find_map(|in_group| {
            targets.iter().copied().filter(|&r| in_group(r)).max_by_key(|&r| self.ai_region_rank(r))
        })
    }

    /// Handbook "Deploy": exhaust Local Alliances, then Crown officers, then player officers (the
    /// Player Button picks between players), then regiments, "to match the exact number of dice";
    /// then roll. An alliance too strong for that is used only when the other pieces are too few.
    pub(crate) fn crown_deploy_exhaust(&self, legal: &[Action]) -> Vec<Action> {
        let target = self.ctx.target;
        let needed = self.empire_strength(target) + self.crown_deploy_dice(target);
        let missing = needed.saturating_sub(self.ctx.cur);
        if missing == 0 {
            return vec![Action::Roll];
        }
        let (allies, others): (Vec<Unit>, Vec<Unit>) = self
            .ready_units(self.pres_in_progress())
            .into_iter()
            .partition(|unit| matches!(unit, Unit::Ally(_)));
        let too_strong = |unit: &Unit| unit.value() > missing;
        let ally = allies
            .into_iter()
            .filter(|unit| !too_strong(unit) || (others.len() as u32) < missing)
            .min_by_key(too_strong);
        let officer = |o| Action::Exhaust(Unit::Officer(o));
        first_legal(
            legal,
            vec![
                ally.map(Action::Exhaust).into_iter().collect(),
                vec![officer(self.crown.unwrap())],
                self.player_seats().map(officer).collect(),
                vec![Action::Exhaust(Unit::Regiment)],
            ],
        )
    }

    /// Handbook "Administer": while the pool holds the climate's dice (bull 3, stag, lion and
    /// bear 2, peacock 1).
    pub(crate) fn crown_administer(&self) -> Vec<Action> {
        let enough = self.ctx.pool >= self.crown_dice([3, 2, 2, 2, 1]);
        vec![if enough { Action::Administer } else { Action::Done }]
    }

    /// The Crown's Tax goes to a Crown Presidency, otherwise to the Company Balance.
    pub(crate) fn crown_tax(&self) -> Action {
        Action::Tax { to_company: !self.crown_presides(self.pres_in_progress()) }
    }

    /// Tax (bull, stag), Build Ship (lion) or Commission Regiment (bear, peacock). Tax when the
    /// result is out of pieces.
    pub(crate) fn crown_administer_choose(&self, legal: &[Action]) -> Vec<Action> {
        let tax = self.crown_tax();
        let result = match self.climate {
            BULL | STAG => tax.clone(),
            LION => Action::BuildShip,
            _ => Action::Regiment,
        };
        vec![if legal.contains(&result) { result } else { tax }]
    }

    /// Handbook "Trade in China": with every ship there, if that is the climate's dice (bull 1,
    /// stag and lion 2, bear and peacock 3).
    fn crown_china_trade(&self) -> Vec<Action> {
        let enough = self.ships_in_zone(CHINA) >= self.crown_dice([1, 2, 2, 3, 3]);
        vec![if enough { Action::Yes } else { Action::No }]
    }

    // ------------------------------------------------------------ Revenue

    /// Handbook "Revenue": how many dividends the Crown pays this turn: at least one, then more
    /// while the Balance keeps the climate's reserve (bull £0, stag £2, lion £4, bear £6,
    /// peacock £8), and those players paid to add or remove.
    pub(crate) fn crown_dividend_goal(&self) -> u32 {
        let reserve = [0, 2, 4, 6, 8][self.climate as usize];
        // ctx.k: what this turn's dividends have cost so far
        let to_pay_out = self.balance + self.ctx.k as i32 - reserve;
        let usual = (to_pay_out / self.total_shares() as i32).max(1) as u32;
        let most = usual + self.times_bought(&PaidFavor::MoreDividends);
        most.saturating_sub(self.times_bought(&PaidFavor::LessDividends))
    }

    fn crown_dividends(&self) -> Vec<Action> {
        let paid = self.ctx.k / self.total_shares();
        vec![if paid < self.crown_dividend_goal() { Action::Dividend } else { Action::Done }]
    }

    // ------------------------------------------------------------ Parliament

    /// Handbook "Parliament Meets": the Crown votes with all its enterprises, plus free votes for
    /// the size of its treasury (£4+: 1 ... £15+: 4), by its Voting Plan, even as Prime Minister;
    /// it casts them all in its first vote. On Deregulation it votes against, last in every
    /// round, and spends once, up to the climate's limit (bull £6 ... peacock £2), if that makes
    /// the vote fail.
    pub(crate) fn crown_vote(&mut self) {
        let crown = self.crown.unwrap();
        let voted = self.vote.for_votes.get(crown as usize) == Some(&true)
            || self.vote.against.get(crown as usize).is_some_and(|&n| n > 0);
        self.ctx.i += 1;
        if voted && self.vote.law.is_some() {
            return;
        }
        let dir = match self.vote.law {
            Some(l) if self.crown_votes_for(l) => Dir::For,
            _ => Dir::Against,
        };
        let enterprises: Vec<(u8, Ent)> = self
            .voting_items(crown)
            .into_iter()
            .filter(|&(owner, e)| {
                owner == crown && self.item_votes(e) > 0 && !self.vote_item_used(owner, e)
            })
            .collect();
        let mut votes: u32 = enterprises.iter().map(|&(_, e)| self.item_votes(e)).sum();
        self.vote.used.extend(enterprises);
        let cash = self.players[crown as usize].cash;
        if self.vote.law.is_some() {
            votes += match cash {
                0..=3 => 0,
                4..=6 => 1,
                7..=10 => 2,
                11..=14 => 3,
                _ => 4,
            };
        } else {
            // the vote phase's ctx remembers the one purchase
            let spent =
                self.ctx.tried.iter().any(|(s, a)| *s == crown && matches!(a, Action::Cast { .. }));
            let to_fail = (self.vote.support + 1 - votes as i32).max(0) as u32;
            let cost = to_fail * self.vote_price();
            let limit = [6, 5, 4, 3, 2][self.climate as usize];
            if !spent && to_fail > 0 && cost <= cash.min(limit) {
                self.players[crown as usize].cash -= cost;
                votes += to_fail;
                self.ctx.tried.push((crown, Action::Cast { dir, cash: to_fail }));
            }
        }
        if votes > 0 {
            // players may still play "Vote with my enterprises" promises, as if before this
            // automatic vote: it does not depend on theirs
            let cast_any = self.vote.cast_any;
            self.add_votes(crown, dir, votes);
            self.vote.cast_any = cast_any;
        }
    }

    /// Handbook "The Crown's Voting Plan". "Most" includes ties while the Crown has at least one.
    fn crown_votes_for(&self, law: u8) -> bool {
        let crown = self.crown.unwrap();
        let most = |count: &dyn Fn(u8) -> usize| {
            let players = (0..self.n()).filter(|&s| s != crown).map(count).max().unwrap_or(0);
            count(crown) > 0 && count(crown) >= players
        };
        let workshops = |s: u8| self.ws_owner.iter().filter(|&&o| o == Some(s)).count();
        let luxuries = |s: u8| self.lux_owner.iter().filter(|&&o| o == Some(s)).count();
        let prizes = |s: u8| self.prizes.iter().flatten().filter(|&&x| x == s).count();
        let governors = |s: u8| {
            Office::all().filter(|o| o.is_governor() && self.holder(*o) == Some(s)).count()
        };
        let writers_on_orders =
            |s: u8| self.orders.iter().filter(|o| o.writer.is_some_and(|w| w.0 == s)).count();
        let rotten_boroughs = |s: u8| {
            let rotten = |e: &Ent| match e {
                Ent::Prestige(c) => data().london[*c as usize].id.starts_with("rotten_borough"),
                _ => false,
            };
            self.ents(s).iter().filter(|e| rotten(e)).count()
        };
        let policy_items = |s: u8| match self.vote.policy {
            Some(p) => {
                let (cons, tok, window) = DIAL[p];
                let mut n = self.tax_items(s, tok).len();
                if self.rules_v18() {
                    let taxes_windows = (cons == 0
                        && window
                        && !self.law_on("window_tax_repeal"))
                        || self.vote.window_extra;
                    if taxes_windows {
                        n += self.windows_of(s) as usize;
                    }
                }
                n
            }
            None => 0,
        };
        let climates = |list: &[u8]| list.contains(&self.climate);
        let pm = self.pm == crown;
        match data().laws[law as usize].id.as_str() {
            "army_spending" | "company_aids_government" | "trade_regulations" => {
                climates(&[BEAR, PEACOCK])
            }
            "debt_restructure" | "treasure_reform" => climates(&[BULL, STAG]),
            "envoy_to_china" | "industry_subsidy" | "sepoy_recruitment" => {
                climates(&[LION, BEAR, PEACOCK])
            }
            "ship_subsidy" => climates(&[BULL, STAG, LION]),
            "window_tax_repeal" => climates(&[PEACOCK]),
            "writer_graft_reform" => climates(&[BULL]),
            "board_of_control" | "military_oversight" | "public_demands_impeachment"
            | "war_against_france" => pm,
            "governor_general" => self.holder(Office::Trade) == self.crown,
            "tenure_limits" => self.chairman() != self.crown,
            "calico_acts" => most(&workshops),
            "inclosure_acts" => most(&prizes),
            "royal_protection" => most(&luxuries),
            "writer_privileges" => most(&writers_on_orders),
            "zamindar_taxes" => most(&governors),
            "masses_demand_franchise" => !most(&rotten_boroughs),
            "relief_demanded_for_indian_famine" => !most(&policy_items),
            _ => false,
        }
    }

    /// Handbook "If the Crown is Prime Minister": draw up to the AI card's shaded position and
    /// take that law; a Dilemma stops the drawing (it is the only legal choice).
    pub(crate) fn crown_choose_law(&self, legal: &[Action]) -> Vec<Action> {
        let wanted = self.ai_splay() + 1;
        if self.vote.drawn.len() < wanted && legal.contains(&Action::DrawLaw) {
            return vec![Action::DrawLaw];
        }
        vec![Action::Select(*self.vote.drawn.last().unwrap())]
    }

    /// Public Demands Impeachment: the first player office along the ribbon; all Crown offices:
    /// one at random (crown_decides).
    fn crown_impeach(&self, legal: &[Action]) -> Vec<Action> {
        let player_office = |a: &&Action| match a {
            Action::Office(o) => self.holder(*o) != self.crown,
            _ => false,
        };
        match legal.iter().find(player_office) {
            Some(a) => vec![a.clone()],
            None => legal.to_vec(),
        }
    }

    /// Handbook "Policy Marker Movement Priority": for each space, the Crown's affected
    /// entities minus the players', negated for a tax; the highest wins, the AI card's finger
    /// breaks ties.
    pub(crate) fn crown_policy(&self, kind: Kind) -> Vec<Action> {
        let crown = self.crown.unwrap();
        // the spaces of Policy(0), clockwise, and Policy(1), counter-clockwise
        let spaces = if kind == Kind::PickPolicy {
            [self.picked_policy(0), self.picked_policy(1)]
        } else {
            let (p, n) = (self.vote.policy.unwrap(), DIAL.len());
            [Some((p + 1) % n), Some((p + n - 1) % n)]
        };
        let crown_total = |space: usize| {
            let (consequence, target, window) = DIAL[space];
            let taxes_windows = consequence == 0 && window && !self.law_on("window_tax_repeal");
            let entities = |s: u8| {
                let windows = if taxes_windows { self.windows_of(s) as i32 } else { 0 };
                self.tax_items(s, target).len() as i32 + windows
            };
            let players: i32 = (0..self.n()).filter(|&s| s != crown).map(entities).sum();
            let total = entities(crown) - players;
            if consequence == 0 { -total } else { total }
        };
        let finger = if self.ai_clockwise() { 0 } else { 1 };
        let choice = (0..2u8)
            .filter_map(|d| spaces[d as usize].map(|space| (crown_total(space), d == finger, d)))
            .max();
        choice.map(|(_, _, d)| Action::Policy(d)).into_iter().collect()
    }

    /// A Power policy whose marker is already at the top swaps the two bottom markers.
    fn crown_power_swap(&self) -> Vec<Action> {
        let at = |position: usize| self.power_pos.iter().position(|&p| p == position).unwrap();
        let (a, b) = (at(2).min(at(3)), at(2).max(at(3)));
        vec![Action::Amount((a * 4 + b) as u32)]
    }

    /// War Against France: player ships or officers, then the Company's, then the Crown's.
    /// Between the players the Crown selects the Button holder's; the holder picks among them.
    fn crown_war_cut(&self, legal: &[Action]) -> Vec<Action> {
        let crown = self.crown.unwrap();
        let owner = |a: &Action| match a {
            Action::Card(i) => self.sy_owner[*i as usize],
            Action::Appoint { seat, .. } => Some(*seat),
            _ => None, // a Company ship or a regiment
        };
        let order = |a: &Action| match owner(a) {
            Some(s) if s == crown => 2,
            Some(_) => 0,
            None => 1,
        };
        let Some(first) = legal.iter().map(order).min() else { return vec![] };
        legal.iter().filter(|a| order(a) == first).cloned().collect()
    }

    /// Board of Control: as Prime Minister the Crown removes a player at the first opportunity.
    fn crown_board_of_control(&self, legal: &[Action]) -> Vec<Action> {
        let players: Vec<Action> = legal
            .iter()
            .filter(|a| match a {
                Action::Office(o) => self.holder(*o) != self.crown,
                // v15: Commanders are not officeholders and have no office card.
                Action::Army(p) => !self.rules_v15() && self.player_commands(*p),
                _ => false,
            })
            .cloned()
            .collect();
        if players.is_empty() { vec![Action::No] } else { players }
    }

    /// Military Oversight: demote a player Commander where a Crown officer can take over.
    fn crown_oversight(&self, legal: &[Action]) -> Vec<Action> {
        let crown = self.crown.unwrap();
        let demote: Vec<Action> = legal
            .iter()
            .filter(|a| match a {
                Action::Army(p) => {
                    let army = &self.armies[*p as usize];
                    self.player_commands(*p) && army.officers.iter().any(|o| o.0 == crown)
                }
                _ => false,
            })
            .cloned()
            .collect();
        if demote.is_empty() { vec![Action::Done] } else { demote }
    }
}

/// An Army's officer pieces (officers and Commander).
struct ArmyCounts {
    crown: u32,
    strongest_player: u32,
    total: u32,
}

impl ArmyCounts {
    fn has_crown_majority(&self) -> bool {
        2 * self.crown > self.total
    }
}

/// What a Director of Trade transfer moves.
#[derive(Clone, Copy)]
enum Moved {
    CrownWriter,
    PlayerWriter,
    Ship,
}

/// A place named in a transfer priority list.
#[derive(Clone, Copy, PartialEq)]
enum Spot {
    ShortestRoute,
    LongestRoute,
    FewestShips,
    MostShips,
    FewestCrownWriters,
    MostCrownWriters,
    FewestPlayerWriters,
    MostPlayerWriters,
    PlayerPresidency,
    CrownPresidency,
    China,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::action::{Cand, Decision, Trade};
    use crate::flow::{Chk, Roll};

    /// A 2-player game past the setup draft, at a Crown decision of `kind`.
    fn crown_at(kind: Kind) -> State {
        let config = Config { players: 2, scenario: Scenario::S1710, seed: 5, ..Config::default() };
        let mut s = State::new(config).unwrap();
        while s.phase == Phase::Setup {
            let a = s.legal_actions()[0].clone();
            s = s.apply(s.decision.seat.unwrap(), &a).unwrap();
        }
        s.ctx = Ctx::default();
        s.decision = Decision { seat: s.crown, kind, proxy: None };
        // AI card 1 faceup on itself: black arrow Bombay, white arrow Bengal
        s.ai_face = Some(0);
        s.ai_deck = vec![0];
        s
    }

    /// No officeholders, Army pieces, writers or ships: each test sets what it needs.
    fn bare(kind: Kind) -> State {
        let mut s = crown_at(kind);
        for o in s.offices.iter_mut() {
            o.holder = None;
        }
        s.armies = Default::default();
        s.writers = Default::default();
        for ship in s.ships.iter_mut() {
            ship.loc = ShipLoc::Yard;
        }
        s.sy_owner = [None; SHIPYARDS];
        s.company_ships = [0; ZONES];
        s.extra_ships = [0; ZONES];
        s
    }

    #[test]
    fn every_ai_card_ranks_every_region() {
        assert!(data().ai_cards.iter().all(|c| (0..REGIONS as u8).all(|r| c.regions.contains(&r))));
    }

    #[test]
    fn the_crown_forgoes_no_firm_dividend_and_consents_to_none() {
        let s = bare(Kind::FirmDividendForgo);
        let legal = [Action::Amount(0), Action::Amount(1)];
        assert_eq!(s.crown_choices(&legal), vec![Action::Amount(0)]);
        let s = bare(Kind::FirmDividendConsent);
        assert_eq!(s.crown_choices(&[Action::Yes, Action::No]), vec![Action::No]);
    }

    #[test]
    fn every_ai_card_arrows_two_different_presidencies() {
        assert!(data().ai_cards.iter().all(|c| c.black != c.white));
    }

    #[test]
    fn ai_card_arrows_order_the_presidencies() {
        assert_eq!(crown_at(Kind::Hire).ai_presidencies(), [0, 2, 1]);
    }

    #[test]
    fn family_action_is_the_first_viable_one_on_the_climate_chart() {
        use FamAct::*;
        let mut s = crown_at(Kind::FamilyPick);
        s.climate = LION;
        let legal = [Action::Family(Writer), Action::Family(Officer), Action::Family(Shipyard)];
        assert_eq!(s.crown_choices(&legal), vec![Action::Family(Shipyard)]);
        s.climate = BEAR;
        let legal = [Action::Family(Writer), Action::Family(Luxury)];
        assert_eq!(s.crown_choices(&legal), vec![Action::Family(Luxury)]);
    }

    #[test]
    fn seeking_shares_takes_the_rightmost_cheapest_space() {
        let s = crown_at(Kind::FamilyBuy);
        let legal = [Action::ShareSlot(1), Action::ShareSlot(2), Action::ShareSlot(4)];
        assert_eq!(s.crown_choices(&legal), vec![Action::ShareSlot(2)]);
    }

    #[test]
    fn writers_go_to_vacant_presidencies_without_a_crown_writer_by_ai_priority() {
        let mut s = crown_at(Kind::FamilyBuy);
        for p in 0..3 {
            s.offices[Office::President(p).ix()].holder = None;
            s.offices[Office::President(p).ix()].in_play = true;
            s.writers[p as usize].clear();
        }
        s.writers[0].push(2);
        let legal: Vec<Action> = (0..3).map(|p| Action::Writer { presidency: p }).collect();
        assert_eq!(s.crown_choices(&legal), vec![Action::Writer { presidency: 2 }]);
    }

    #[test]
    fn retirement_spends_at_most_half_the_treasury_on_the_highest_prize() {
        let mut s = crown_at(Kind::Retire);
        s.players[2].cash = 10;
        s.discount_left[2] = 0;
        let retire = |prize| Action::Retire { prize, from: RetireFrom::Pensioner, letters: false };
        let legal = [Action::Done, retire(0), retire(1), retire(2)];
        assert_eq!(s.crown_choices(&legal), vec![retire(1)]);
    }

    #[test]
    fn the_button_holder_picks_only_among_the_crowns_tied_options() {
        let mut s = crown_at(Kind::FamilyExtra);
        s.decision = Decision { seat: s.button, kind: Kind::FamilyExtra, proxy: s.crown };
        s.crown_tie = vec![Action::No];
        assert_eq!(s.legal_actions(), vec![Action::No]);
    }

    #[test]
    fn crown_prestige_keeps_fixed_display_slots() {
        let face = |slot: usize| {
            data().ai_cards.iter().position(|c| c.splay == slot).unwrap() as u8
        };
        let mut s = bare(Kind::Prestige);
        let legal = [10, 11, 12].map(Action::TakeCard);
        // Cards 10, 11, 12 are in the left, middle and right slots.
        s.ai_face = Some(face(2));
        s.display = vec![DISPLAY_EMPTY, 11, 12];
        assert_eq!(s.crown_prestige(&legal), vec![Action::TakeCard(12)]);
        s.ai_face = Some(face(1));
        assert_eq!(
            s.crown_prestige(&legal),
            vec![Action::TakeCard(11)],
            "the left slot being empty does not shift the middle slot"
        );
        s.display = vec![10, DISPLAY_EMPTY, 12];
        assert_eq!(s.crown_prestige(&legal), vec![Action::TakeCard(12)]);
        s.ai_face = Some(face(2));
        assert_eq!(s.crown_prestige(&legal), vec![Action::TakeCard(12)]);
        s.display = vec![10, 11, DISPLAY_EMPTY];
        s.ai_face = Some(face(0));
        assert_eq!(s.crown_prestige(&legal), vec![Action::TakeCard(10)]);

        // do_prestige leaves the slot empty instead of compacting the display.
        let mut s = bare(Kind::Prestige);
        s.display = vec![10, 11, 12];
        s.do_prestige(Action::TakeCard(10));
        assert_eq!(s.display, vec![DISPLAY_EMPTY, 11, 12]);
    }

    #[test]
    fn royal_privilege_as_chairman_discards_royal_protection_instead_of_loans() {
        let mut s = bare(Kind::Retire);
        s.offices[Office::Chairman.ix()].holder = s.crown;
        let law = data().law_ix("royal_protection") as u8;
        s.passed.push(law);
        s.players[2].cash = 1;
        s.balance = 0;
        let debt = s.debt;
        s.royal_privilege(6);
        assert!(!s.passed.contains(&law), "Royal Protection was discarded");
        assert!(s.law_discard.contains(&law));
        assert_eq!(s.debt, debt, "no emergency loan");
        assert_eq!((s.players[2].cash, s.balance), (6, 0));

        // Older saves and non-Chairmen still take the loans.
        let mut old = bare(Kind::Retire);
        old.config.version = Some(14);
        old.offices[Office::Chairman.ix()].holder = old.crown;
        old.passed.push(law);
        old.players[2].cash = 1;
        old.balance = 0;
        let debt = old.debt;
        old.royal_privilege(6);
        assert!(old.passed.contains(&law));
        assert_eq!(old.debt, debt + 1);
    }

    #[test]
    fn crown_investment_allows_a_full_firm_without_gaining_a_majority() {
        let mut s = bare(Kind::FirmsAct);
        s.court = vec![2, 2, 2];
        let shares = [0, 0, 0, 0, 0, 2, 2, 2, 2, 2].to_vec();
        s.firms[0] = Some(Firm {
            shares,
            value: 1,
            london: 0,
            india: 0,
            ships: vec![],
            dividend: None,
            strategy: None,
            initiative: None,
            has_traded: false,
        });
        assert!(matches!(s.crown_investment(0), Some(Action::Invest { manager: 0, .. })));
        s.config.version = Some(14);
        assert!(s.crown_investment(0).is_none(), "legacy saves kept the old rule");
    }

    #[test]
    fn crown_take_piece_lets_the_button_holder_choose_when_there_is_a_choice() {
        let mut s = bare(Kind::TakePiece);
        let crown = s.crown.unwrap();
        s.prizes = Default::default();
        s.prizes[2].push(crown);
        s.pending_take.push((crown, 1));
        s.button = Some(0);
        s.ctx = Ctx::default();
        s.decision = Decision { seat: s.crown, kind: Kind::TakePiece, proxy: None };
        assert!(!s.crown_decides(), "the Button holder decides");
        assert_eq!((s.decision.seat, s.decision.proxy), (Some(0), s.crown));
        assert_eq!(s.legal_actions().len(), 2);
    }

    #[test]
    fn the_crown_ignores_spouse_text() {
        let mut s = crown_at(Kind::Prestige);
        s.card_loc[data().card_ix("john_thorpe")] = CardLoc::Hand(2);
        s.card_loc[data().card_ix("esther_summerson")] = CardLoc::Hand(2);
        s.ws_owner[0] = Some(2);
        assert!(!s.violates(2), "the Crown keeps its workshop");
        assert!(s.can_hold_card(2, 0), "and may take blackmail");
        s.ws_owner[1] = Some(0);
        s.phase = Phase::Firms;
        let trade = Trade::Give(Ent::Workshop(1));
        let gift = Action::CrownTrade { seat: 0, trade, cubes: s.trade_cubes(0, trade).unwrap() };
        assert!(s.transfer(&gift).is_ok(), "and may be given a workshop");
        s.card_loc[data().card_ix("john_thorpe")] = CardLoc::Hand(0);
        s.ws_owner[0] = Some(0);
        assert!(s.violates(0), "a player does not");
    }

    #[test]
    fn the_crown_has_no_opportunity_marker() {
        let mut s = crown_at(Kind::FamilyPick);
        for _ in 0..2 {
            s.do_family_pick(Action::Family(FamAct::Share));
            assert_eq!((s.ctx.n, s.players[2].marker), (1, None), "one action, no repeat");
        }
    }

    #[test]
    fn the_crown_acts_in_the_firms_round_once_every_player_has_finished() {
        let mut s = crown_at(Kind::FirmsAct);
        s.deregulated = true;
        s.phase = Phase::Firms;
        s.ctx = Ctx::default();
        s.pm = 2; // the Crown would act first in the round
        s.ws_owner[0] = Some(2);
        assert!(s.legal_firms_act(2).len() > 1);
        let mut crown_asked = false;
        while s.phase == Phase::Firms && s.ph_firms() && s.decision.kind == Kind::FirmsAct {
            if s.decision.seat == Some(2) {
                assert_eq!(s.ctx.k, 2, "both players passed first");
                crown_asked = true;
                break;
            }
            s.do_firms_act(Action::Done);
        }
        assert!(crown_asked);
    }

    #[test]
    fn seek_debt_counts_the_climates_presidencies() {
        let legal: Vec<Action> = (0..=3).map(Action::Amount).collect();
        let mut s = bare(Kind::ChairmanDebt);
        s.climate = PEACOCK;
        assert_eq!(s.crown_choices(&legal), vec![Action::Amount(0)]);
        s.climate = BEAR;
        s.armies[1].commander = Some(2);
        assert_eq!(s.crown_choices(&legal), vec![Action::Amount(1)]);
    }

    #[test]
    fn allocation_follows_the_climate_list_and_the_rest_goes_to_shipping() {
        let mut s = bare(Kind::ChairmanAllocate);
        s.climate = PEACOCK;
        s.armies[0].commander = Some(2);
        s.balance = 12;
        s.cubes = vec![0, 0, 12];
        s.ctx = Ctx::default();
        let before = s.treasury;
        assert!(!s.crown_allocate());
        assert_eq!(s.balance, 0);
        assert_eq!(s.treasury[Office::President(0).ix()] - before[Office::President(0).ix()], 5);
        assert_eq!(s.treasury[Office::Shipping.ix()] - before[Office::Shipping.ix()], 7);
    }

    #[test]
    fn a_lion_chairman_funds_the_crown_presidency_with_most_ships_if_any_has_one() {
        let mut s = bare(Kind::ChairmanAllocate);
        s.climate = LION;
        let bombay = Office::President(0).ix();
        s.offices[bombay].holder = s.crown;
        assert!(s.crown_allocation_steps()[1].is_empty());
        s.company_ships[0] = 1;
        assert_eq!(s.crown_allocation_steps()[1], vec![(bombay, 4)]);
    }

    #[test]
    fn lion_transfer_moves_a_ship_from_fewest_to_most_crown_writers() {
        let mut s = bare(Kind::EnvoyMove);
        s.climate = LION;
        s.writers[1] = vec![2, 2];
        s.company_ships = [1, 0, 1, 0];
        // Bombay and Bengal tie on fewest Crown writers; AI card 1's black arrow is Bombay
        let m = s.crown_transfer(Moved::Ship, Spot::FewestCrownWriters, Spot::MostCrownWriters);
        assert_eq!(m, vec![Action::Move { piece: Piece::CompanyShip, from: 0, to: 1 }]);
        s.company_ships = [0, 1, 0, 0];
        s.writers[2] = vec![2];
        let m = s.crown_transfer(Moved::Ship, Spot::FewestCrownWriters, Spot::MostCrownWriters);
        assert!(m.is_empty(), "never away from the most Crown writers");
        s.writers = Default::default();
        s.company_ships = [1, 0, 1, 0];
        let m = s.crown_transfer(Moved::Ship, Spot::FewestCrownWriters, Spot::MostCrownWriters);
        assert!(m.is_empty(), "\"most\" needs at least one");
    }

    #[test]
    fn govern_tax_is_shared_evenly_among_crown_presidencies() {
        let mut s = bare(Kind::GovernChoose);
        s.climate = BULL;
        s.offices[Office::President(0).ix()].holder = Some(2);
        s.offices[Office::President(2).ix()].holder = Some(2);
        for r in s.regions.iter_mut() {
            r.ctrl = None;
        }
        for r in 0..3 {
            s.regions[r].ctrl = Some(0);
        }
        let mut results = vec![];
        for k in 0..3 {
            s.ctx.k = k;
            results.extend(s.crown_choices(&[]));
        }
        let president = |p| Action::Office(Office::President(p));
        assert_eq!(results, vec![president(0), president(2), Action::Tax { to_company: true }]);
    }

    #[test]
    fn stag_shipping_buys_one_company_ship_then_leases_with_all_that_is_left() {
        let mut s = crown_office(Office::Shipping, STAG, 12);
        s.crown_ships();
        let zone = s.crown_ship_zone() as usize;
        assert_eq!((s.company_ships[zone], s.extra_ships[zone]), (1, 3));
        assert_eq!(s.treasury[Office::Shipping.ix()], 1);
    }

    #[test]
    fn peacock_ships_go_to_china_when_it_is_in_play() {
        let mut s = bare(Kind::Shipping);
        s.climate = PEACOCK;
        assert_eq!(s.crown_ship_zone() == CHINA, s.in_play(Office::China));
    }

    #[test]
    fn bull_transfers_move_a_regiment_then_a_crown_officer_to_the_crown_presidency() {
        let mut s = bare(Kind::MilitaryMove);
        s.climate = BULL;
        s.offices[Office::President(1).ix()].holder = Some(0);
        s.offices[Office::President(2).ix()].holder = Some(2);
        s.armies[1].regiments = 1;
        s.armies[1].officers = vec![(2, false)];
        s.cubes = vec![0, 0, 12];
        assert!(!s.crown_transfers(Kind::MilitaryMove));
        assert_eq!(s.armies[2].regiments, 1);
        assert_eq!(s.armies[2].officers, vec![(2, false)]);
        assert!(s.armies[1].officers.is_empty());
        let noted = [Piece::Regiment, Piece::Officer(2)].map(|piece| {
            serde_json::json!({"note": "crownDecision", "kind": "militaryMove", "seat": 2, "action": transfer(piece, 1, 2)})
                .to_string()
        });
        assert!(s.log.ends_with(&noted), "the history says so");
    }

    #[test]
    fn bear_assigns_a_crown_officer_where_it_makes_a_new_majority() {
        let mut s = bare(Kind::MilitaryAssign);
        s.climate = BEAR;
        s.training = vec![2];
        s.armies[0].officers = vec![(0, false), (0, false)]; // a player majority either way
        s.armies[1].officers = vec![(2, false)]; // already a Crown majority
        s.armies[2].officers = vec![(2, false), (0, false)]; // a new majority with one more
        assert_eq!(s.crown_choices(&[]), vec![Action::Assign { army: 2 }]);
        s.climate = BULL;
        s.offices[Office::President(1).ix()].holder = Some(2);
        assert_eq!(s.crown_choices(&[]), vec![Action::Assign { army: 1 }]);
    }

    /// `bare`, operating Presidency `p`.
    fn presidency(kind: Kind, p: u8) -> State {
        let mut s = bare(kind);
        s.ctx.i = 4 + p as usize;
        s
    }

    #[test]
    fn crown_presidents_run_governors_then_the_commander_then_trade() {
        let s = presidency(Kind::PresOrder, 0);
        let legal = [Action::Act(PresPos::Trade), Action::Act(PresPos::Commander)];
        assert_eq!(s.crown_choices(&legal), vec![Action::Act(PresPos::Commander)]);
        let legal = [legal[0].clone(), legal[1].clone(), Action::Act(PresPos::Governor(9))];
        assert_eq!(s.crown_choices(&legal), vec![Action::Act(PresPos::Governor(9))]);
    }

    #[test]
    fn trade_breaks_a_tie_between_regions_by_the_ai_cards_region_priority() {
        let mut s = presidency(Kind::TradeDeclare, 0);
        // past the home orders 6 to 8, region 1's order 2 and region 4's order 10 are worth 3 each
        for (o, order) in s.orders.iter_mut().enumerate() {
            order.closed = ![2, 6, 7, 8, 10].contains(&o);
        }
        s.company_ships[0] = 5;
        s.treasury[Office::President(0).ix()] = 10;
        let legal = [Action::No, Action::Yes, Action::Region(1), Action::Region(4)];
        for (face, card) in data().ai_cards.iter().enumerate() {
            s.ai_face = Some(face as _);
            let first = *card.regions.iter().find(|r| [1, 4].contains(*r)).unwrap();
            assert_eq!(s.crown_choices(&legal), vec![Action::Region(first)]);
        }
    }

    #[test]
    fn trade_spends_the_required_dice_plus_up_to_three() {
        let mut s = presidency(Kind::TradeSpend, 0);
        s.climate = STAG; // 3 dice
        s.ctx.list = vec![7];
        s.treasury[Office::President(0).ix()] = 10;
        assert_eq!(s.crown_choices(&[]), vec![Action::Amount(7)]);
        s.treasury[Office::President(0).ix()] = 5;
        assert_eq!(s.crown_choices(&[]), vec![Action::Amount(5)]);
    }

    #[test]
    fn alliances_lion_cheapest_bear_dearest_once_a_turn() {
        let mut s = presidency(Kind::AllyBuy, 0);
        s.armies[0].regiments = 3;
        let mut allies: Vec<u8> = (0..7u8).filter(|&i| s.ally_army(i as usize) == 0).collect();
        allies.sort_by_key(|&i| data().allies[i as usize].cost);
        let legal: Vec<Action> = allies.iter().map(|&i| Action::BuyAlly(i)).collect();
        s.climate = LION;
        assert_eq!(s.crown_choices(&legal), vec![legal[0].clone()]);
        s.climate = BEAR;
        assert_eq!(s.crown_choices(&legal), vec![legal.last().unwrap().clone()]);
        s.ctx.tried.push((2, legal[0].clone()));
        assert_eq!(s.crown_choices(&legal), vec![Action::Done]);
    }

    #[test]
    fn deploy_exhausts_crown_officers_before_players_and_rolls_at_the_required_dice() {
        let mut s = presidency(Kind::DeployExhaust, 0);
        s.climate = BEAR;
        s.ctx.target = PRES_REGION[0];
        s.armies[0].officers = vec![(0, false), (2, false)];
        s.armies[0].regiments = 10;
        let legal = s.legal_deploy_exhaust();
        assert_eq!(s.crown_choices(&legal), vec![Action::Exhaust(Unit::Officer(2))]);
        s.ctx.cur = s.empire_strength(s.ctx.target) + s.crown_deploy_dice(s.ctx.target);
        assert_eq!(s.crown_choices(&s.legal_deploy_exhaust()), vec![Action::Roll]);
    }

    #[test]
    fn administer_results_follow_the_climate() {
        let mut s = presidency(Kind::AdministerChoose, 1);
        let legal = s.legal_administer_choose();
        s.climate = BULL;
        assert_eq!(s.crown_choices(&legal), vec![Action::Tax { to_company: true }]);
        s.offices[Office::President(1).ix()].holder = Some(2);
        assert_eq!(s.crown_choices(&legal), vec![Action::Tax { to_company: false }]);
        s.climate = LION;
        assert_eq!(s.crown_choices(&legal), vec![Action::BuildShip]);
    }

    #[test]
    fn dividends_pay_one_then_keep_the_climates_reserve() {
        let mut s = bare(Kind::Dividends);
        s.climate = PEACOCK; // keeps £8
        let shares = s.total_shares() as i32;
        for (left_after_two, dividends) in [(7, 1), (8, 2)] {
            s.balance = 2 * shares + left_after_two;
            s.ctx.k = 0;
            for _ in 0..dividends {
                assert_eq!(s.crown_choices(&[]), vec![Action::Dividend]);
                s.do_dividends(Action::Dividend);
            }
            assert_eq!(s.crown_choices(&[]), vec![Action::Done]);
        }
    }

    /// `bare`, voting on `law` (None: Deregulation) with `support` on the marker.
    fn voting(law: Option<&str>, support: i32) -> State {
        let mut s = bare(Kind::Vote);
        s.vote = VoteS { support, law: law.map(|id| data().law_ix(id) as u8), ..VoteS::default() };
        s.vote.for_votes = vec![false; 3];
        s.vote.against = vec![0; 3];
        s.ctx.i = 0;
        s
    }

    fn enterprise_votes(s: &State) -> u32 {
        s.voting_items(2).iter().filter(|x| x.0 == 2).map(|&(_, e)| s.item_votes(e)).sum()
    }

    #[test]
    fn the_crown_votes_its_plan_with_enterprises_and_treasury_votes() {
        let mut s = voting(Some("debt_restructure"), 0);
        s.climate = BULL; // for
        s.players[2].cash = 7; // 2 treasury votes
        let expected = enterprise_votes(&s) as i32 + 2;
        s.crown_vote();
        assert_eq!((s.vote.support, s.players[2].cash, s.ctx.i), (expected, 7, 1));
        assert!(!s.vote.cast_any, "players may still play vote promises");
        s.crown_vote(); // a later round adds nothing
        assert_eq!(s.vote.support, expected);
    }

    #[test]
    fn on_deregulation_the_crown_buys_the_votes_to_fail_within_its_limit() {
        for (climate, cash_after, support_after) in [(BULL, 7, -1), (PEACOCK, 10, 2)] {
            let mut s = voting(None, 0);
            s.vote.support = enterprise_votes(&s) as i32 + 2; // 3 more votes make it fail
            s.climate = climate;
            s.players[2].cash = 10;
            s.crown_vote();
            assert_eq!((s.players[2].cash, s.vote.support), (cash_after, support_after));
        }
    }

    #[test]
    fn on_deregulation_the_crown_spends_in_a_later_round_but_only_once() {
        let mut s = voting(None, -1);
        s.climate = BULL;
        s.players[2].cash = 10;
        s.sy_owner[0] = Some(2);
        let enterprises = enterprise_votes(&s) as i32;
        assert!(enterprises > 0, "the Crown votes in the first round");
        s.crown_vote(); // already failing: no purchase
        assert_eq!((s.players[2].cash, s.vote.support), (10, -1 - enterprises));
        s.vote.support = 0; // the players add votes in another round
        s.crown_vote();
        assert_eq!((s.players[2].cash, s.vote.support), (9, -1));
        s.vote.support = 0;
        s.crown_vote();
        assert_eq!(s.vote.support, 0, "it spends once");
    }

    #[test]
    fn royal_privilege_pays_the_crowns_shortfall_from_the_company() {
        let mut s = bare(Kind::UpkeepPay);
        s.players[2].cash = 1;
        s.balance = 10;
        s.royal_privilege(4);
        assert_eq!((s.players[2].cash, s.balance), (4, 7));
        let debt = s.debt;
        s.balance = 0;
        s.royal_privilege(6);
        assert_eq!((s.players[2].cash, s.debt), (6, debt + 1));
    }

    #[test]
    fn a_crown_prime_minister_draws_to_the_shaded_position() {
        let mut s = bare(Kind::ChooseLaw);
        let wanted = s.ai_splay() + 1;
        s.vote.drawn = (0..wanted as u8).collect();
        let legal = [Action::Select(0), Action::DrawLaw];
        assert_eq!(s.crown_choices(&legal), vec![Action::Select(wanted as u8 - 1)]);
        if wanted > 1 {
            s.vote.drawn.pop();
            assert_eq!(s.crown_choices(&legal), vec![Action::DrawLaw]);
        }
    }

    #[test]
    fn war_against_france_cuts_player_ships_then_company_then_crown() {
        let mut s = bare(Kind::WarShips);
        s.sy_owner[0] = Some(0);
        s.sy_owner[1] = Some(2);
        let legal = [Action::Card(1), Action::Zone(0), Action::Card(0)];
        assert_eq!(s.crown_choices(&legal), vec![Action::Card(0)]);
        assert_eq!(s.crown_choices(&legal[..2]), vec![Action::Zone(0)]);
    }

    #[test]
    fn between_the_players_the_crown_selects_the_button_holder() {
        let s = bare(Kind::Shipping);
        let (holder, other) = (s.button.unwrap(), 1 - s.button.unwrap());
        let fit = |owner| Action::FitShip { owner, zone: 0 };
        let mut options = vec![fit(other), fit(holder)];
        assert!(s.keep_button_holders(&mut options));
        assert_eq!(options, vec![fit(holder)]);
        assert!(!s.keep_button_holders(&mut vec![fit(other)]), "no choice between the players");
    }

    #[test]
    fn war_against_france_cuts_the_button_holders_ship_and_passes_the_button() {
        let mut s = bare(Kind::WarShips);
        let (holder, other) = (s.button.unwrap(), 1 - s.button.unwrap());
        for (i, owner) in [(0, other), (1, holder)] {
            s.sy_owner[i] = Some(owner);
            s.ships[i].loc = ShipLoc::Zone(0);
        }
        assert!(s.crown_decides());
        assert_eq!((s.ships[0].loc, s.ships[1].loc), (ShipLoc::Zone(0), ShipLoc::Yard));
        assert_eq!(s.button, Some(other));
    }

    #[test]
    fn crown_transfers_alternate_between_the_players_officers() {
        let mut s = bare(Kind::MilitaryMove);
        s.climate = BULL;
        s.offices[Office::President(1).ix()].holder = Some(0);
        s.offices[Office::President(2).ix()].holder = Some(2);
        let (holder, other) = (s.button.unwrap(), 1 - s.button.unwrap());
        s.armies[1].officers = vec![(holder, false), (holder, false), (other, false)];
        s.cubes = vec![0, 0, 12];
        assert!(!s.crown_transfers(Kind::MilitaryMove));
        let mut moved: Vec<u8> = s.armies[2].officers.iter().map(|o| o.0).collect();
        moved.sort();
        assert_eq!(moved, vec![0, 1], "one officer of each player");
        assert_eq!(s.button, Some(holder), "passed twice");
    }

    #[test]
    fn favors_move_what_the_payer_has_and_note_it() {
        let mut s = bare(Kind::Shipping);
        s.climate = BEAR;
        s.cubes = vec![1, 4, 7];
        s.favor(0, Favor::PrivateFirm, 1);
        assert_eq!(
            s.cubes,
            vec![0, 4, 8],
            "a dark box takes all the player has"
        );
        let notes = s.log.len();
        s.favor(1, Favor::EnvoyOrder, 1);
        s.favor(2, Favor::FitCrownShip, 1);
        assert_eq!(
            (s.cubes.clone(), s.log.len()),
            (vec![0, 4, 8], notes),
            "no box in the bear climate; never the Crown itself"
        );
        s.favor(1, Favor::ElectCrown, 2);
        s.favor(1, Favor::ElectCrown, 2);
        assert_eq!(s.cubes, vec![0, 12, 0], "the Crown gives what it has left");
        let note: serde_json::Value = serde_json::from_str(s.log.last().unwrap()).unwrap();
        let expected =
            serde_json::json!({"note": "favor", "favor": "electCrown", "seat": 1, "cubes": 2});
        assert_eq!(note, expected);
    }

    #[test]
    fn shipping_favors_pay_for_a_crown_ship_and_each_ship_sent_to_the_crown() {
        let mut s = bare(Kind::Shipping);
        s.offices[Office::Shipping.ix()].holder = Some(0);
        s.offices[Office::President(1).ix()].holder = Some(2);
        s.cubes = vec![4, 4, 4];
        s.treasury[Office::Shipping.ix()] = 20;
        s.sy_owner[0] = Some(2);
        s.do_shipping(Action::FitShip { owner: 2, zone: 1 });
        assert_eq!(
            s.cubes[0], 6,
            "a Crown ship, into a Crown Presidency's sea zone"
        );
        s.do_shipping(Action::LeaseShip(0));
        assert_eq!(s.cubes[0], 6, "not a Crown Presidency's sea zone");
        s.do_shipping(Action::LeaseShip(1));
        assert_eq!(s.cubes[0], 7);
    }

    #[test]
    fn a_governors_tax_and_regiment_favors_come_once_per_presidency() {
        let mut s = bare(Kind::AdministerChoose);
        s.regions[0].ctrl = Some(1);
        s.offices[Office::Governor(0).ix()].holder = Some(0);
        s.offices[Office::President(1).ix()].holder = Some(2);
        s.ctx.i = 4 + 1;
        s.ctx.target = 0;
        s.cubes = vec![4, 4, 4];
        for a in [Action::Tax { to_company: false }, Action::Regiment] {
            s.do_administer_choose(a.clone());
            s.do_administer_choose(a);
        }
        assert_eq!(s.cubes[0], 6);
    }

    #[test]
    fn electing_the_crown_pays_the_player_who_decides() {
        let mut s = bare(Kind::ChairmanPick);
        s.cubes = vec![0, 4, 8];
        s.court = vec![0, 0, 0, 2];
        s.ctx.k = 10;
        s.ctx.amounts = vec![0, 0, 3];
        s.ph_hiring();
        assert_eq!(
            (s.chairman(), s.cubes[0]),
            (Some(2), 3),
            "seat 0's majority backed the Crown"
        );
        s.court = vec![1, 2];
        s.deregulated = true;
        s.decision = Decision {
            seat: Some(1),
            kind: Kind::ChairmanPick,
            proxy: None,
        };
        s.do_chairman_pick(Action::Seat(2));
        assert_eq!(
            s.cubes[1],
            4 + 5,
            "+6 under Deregulation, from the 5 the Crown has left"
        );
    }

    #[test]
    fn allocating_earns_a_cube_for_every_full_amount() {
        for (climate, pounds, cubes) in [(BULL, 6, 2), (BEAR, 3, 0), (BEAR, 7, 1), (BEAR, 8, 2), (PEACOCK, 9, 1)] {
            let mut s = bare(Kind::ChairmanAllocate);
            s.climate = climate;
            s.offices[0].holder = Some(0);
            s.offices[Office::Shipping.ix()].holder = Some(2);
            s.cubes = vec![4, 4, 4];
            s.balance = 20;
            s.ctx.n = Office::Shipping.ix() as u32 - 1;
            s.do_allocate(Action::Amount(pounds));
            assert_eq!(s.cubes[0], 4 + cubes, "£{pounds}");
        }
    }

    #[test]
    fn a_player_pays_when_the_crown_fits_their_ship() {
        let mut s = bare(Kind::Shipping);
        s.offices[Office::Shipping.ix()].holder = Some(2);
        s.cubes = vec![1, 4, 7];
        s.treasury[Office::Shipping.ix()] = 6;
        s.sy_owner[0] = Some(0);
        s.sy_owner[1] = Some(0);
        s.crown_ships();
        assert_eq!(s.cubes, vec![0, 4, 8], "the second time only if able");
    }

    #[test]
    fn the_last_nepotism_cube_goes_to_the_button_holder() {
        for (left, cubes, button) in [(1, vec![5, 6, 0], 0), (2, vec![6, 6, 0], 1)] {
            let mut s = bare(Kind::HireConsent);
            s.cubes = vec![5, 5, left];
            s.button = Some(1);
            s.writers[0] = vec![0, 1, 2];
            s.ctx.office = Some(Office::Shipping);
            s.ctx.cand = s.writer_cands(0).into_iter().find(|c| c.owner == 2);
            s.ctx.list = vec![0, 1];
            s.do_hire_consent(Action::Yes);
            s.do_hire_consent(Action::Yes);
            assert_eq!((s.cubes, s.button), (cubes, Some(button)));
        }
    }

    #[test]
    fn a_former_chairman_with_under_half_the_shares_earns_nothing() {
        let mut s = bare(Kind::ChairmanPick);
        s.decision.seat = Some(0);
        s.decision.proxy = None;
        s.cubes = vec![4, 4, 4];
        s.court = vec![0, 1, 1, 2, 2];
        s.do_chairman_pick(Action::Seat(2));
        assert_eq!((s.chairman(), s.cubes), (Some(2), vec![4, 4, 4]));
    }

    #[test]
    fn a_share_already_counted_in_the_election_cannot_be_given_away() {
        let mut s = bare(Kind::ChairmanSupport);
        s.phase = Phase::Hiring;
        s.ctx = Ctx::default();
        s.court = vec![0, 0, 1, 2, 2];
        s.ctx.k = 10;
        s.ctx.list = vec![0, 1];
        s.ctx.amounts = vec![0; 3];
        s.decision.seat = Some(0);
        s.decision.proxy = None;
        let give = Action::GiveShare { from: 0, to: 1 };
        assert!(s.legal_transfers(0).contains(&give), "before declaring");
        for _ in 0..2 {
            s.do_chairman_support(Action::Seat(0));
            assert!(!s.legal_transfers(0).contains(&give));
            assert!(s.transfer(&give).is_err());
        }
        s.ctx.i = 2;
        assert!(s.transfer(&give).is_ok(), "the count is over");
    }

    fn buy(favor: PaidFavor, cubes: u8) -> Action {
        Action::BuyFavor { favor, cubes }
    }

    /// The seat asked to buy favors at `step`, if any.
    fn asked(s: &mut State, step: FavorStep) -> Option<u8> {
        s.offer_favors(step).then(|| s.decision.seat.unwrap())
    }

    /// Continue the game from `phase` with `ctx`, up to the next player's decision.
    fn play_from(s: &mut State, phase: Phase, ctx: Ctx) {
        s.phase = phase;
        s.ctx = ctx;
        s.advance();
    }

    #[test]
    fn a_buyer_goes_on_until_they_pass_and_then_the_other_player_may_answer() {
        let mut s = bare(Kind::Retire);
        s.cubes = vec![6, 2, 4];
        s.button = Some(1);
        s.players[2].cash = 5;
        let london = FavorStep::LondonSeason;
        let take = buy(PaidFavor::TakeCash, 2);
        assert_eq!(asked(&mut s, london), Some(1), "the Button holder first");
        assert_eq!(s.legal_actions(), vec![take.clone(), Action::Done, Action::SkipFavors]);
        s.step(Action::Done);
        for _ in 0..2 {
            assert_eq!(asked(&mut s, london), Some(0));
            s.step(take.clone());
        }
        assert_eq!(asked(&mut s, london), Some(0), "still buying");
        s.step(Action::Done);
        assert_eq!(asked(&mut s, london), Some(1), "the other player answers");
        s.step(take);
        assert_eq!(asked(&mut s, london), Some(0), "seat 1 has no cubes left");
        s.step(Action::Done);
        assert_eq!(asked(&mut s, london), None);
        assert_eq!((s.cubes.clone(), s.players[2].cash), (vec![2, 0, 10], 2));
    }

    #[test]
    fn a_bought_hiring_decision_is_the_buyers_until_the_office_is_filled() {
        let mut s = bare(Kind::Hire);
        s.offices[0].holder = s.crown;
        s.writers[0] = vec![0, 1, 2];
        s.training = vec![0, 1];
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        let hiring = Ctx {
            k: 2,
            n: Office::Shipping.rank(),
            office: Some(Office::Shipping),
            ..Ctx::default()
        };
        play_from(&mut s, Phase::Hiring, hiring);
        s = s.apply(0, &buy(PaidFavor::Hire, 3)).unwrap();
        let buyers = |s: &State| (s.decision.seat, s.decision.proxy) == (Some(0), s.crown);
        assert!(buyers(&s) && s.decision.kind == Kind::Hire);
        assert_eq!(
            s.legal_actions().len(),
            3,
            "not only the Crown's own family"
        );
        let hire = |owner| Action::Hire {
            from: Cand {
                owner,
                from: CandFrom::Writer(0),
            },
        };
        s = s.apply(0, &hire(2)).unwrap();
        assert_eq!(s.button, Some(1), "passed once, when both could buy the decision");
        s = s.apply(0, &Action::No).unwrap();
        assert!(buyers(&s), "a refused pick is not paid for again");
        s = s.apply(0, &hire(1)).unwrap();
        assert_eq!(s.holder(Office::Shipping), Some(1));
        assert_eq!(s.ctx.office, Some(Office::Military));
        assert_eq!(
            s.decision.kind,
            Kind::CrownFavor,
            "the next office is a new purchase"
        );
    }

    #[test]
    fn the_crown_is_asked_last_for_nepotism_consent() {
        let mut s = bare(Kind::Hire);
        s.decision.seat = Some(0);
        s.writers[0] = vec![2, 1, 0];
        s.ctx.office = Some(Office::Shipping);
        s.do_hire(s.legal_hire().pop().unwrap());
        assert_eq!(s.ctx.list, vec![1, 2]);
    }

    /// The Chairman election with the Court held by `court`, polled from seat 2 (the Crown).
    fn election(court: Vec<u8>) -> State {
        let mut s = bare(Kind::ChairmanSupport);
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        s.court = court;
        s.ring = vec![2, 0, 1];
        s.chair_marker_seat = s.crown;
        play_from(&mut s, Phase::Hiring, Ctx::default());
        s
    }

    #[test]
    fn a_crown_with_a_majority_elects_the_player_who_bribes_it() {
        let s = election(vec![0, 2, 2]);
        let bribe = buy(PaidFavor::Bribe, 3);
        assert_eq!(s.legal_actions(), vec![bribe.clone(), Action::Done, Action::SkipFavors]);
        let s = s.apply(0, &bribe).unwrap();
        assert_eq!(s.ctx.amounts, vec![2, 0, 0]);
    }

    #[test]
    fn without_a_majority_players_buy_the_support_of_some_crown_shares() {
        let s = election(vec![0, 0, 1, 1, 2, 2, 2]);
        let support = |cubes| buy(PaidFavor::Support, cubes);
        assert_eq!(
            s.legal_actions(),
            vec![
                support(1),
                support(2),
                support(3),
                Action::Done,
                Action::SkipFavors
            ]
        );
        let s = s.apply(0, &support(1)).unwrap();
        assert_eq!(
            s.legal_actions(),
            vec![support(1), support(2), Action::Done, Action::SkipFavors]
        );
        let split = s.apply(0, &Action::Done).unwrap();
        let split = split.apply(1, &support(1)).unwrap();
        let split = split.apply(1, &Action::Done).unwrap();
        let split = split.apply(0, &Action::Done).unwrap();
        // the Crown backs itself with the last one
        assert_eq!(split.ctx.amounts, vec![1, 1, 1]);
        assert_eq!(split.decision.kind, Kind::ChairmanSupport);
        let mut won = election(vec![0, 0, 1, 1, 2, 2, 2]);
        (won.ctx.i, won.ctx.amounts) = (1, vec![4, 0, 0]);
        won.ctx.offer = None;
        assert_eq!(
            asked(&mut won, FavorStep::Decision(Kind::ChairmanSupport)),
            None
        );
    }

    #[test]
    fn a_former_chairman_crown_with_half_the_shares_sells_only_the_bribe() {
        let mut s = election(vec![0, 0, 2, 2]);
        for _ in 0..6 {
            if s.decision.kind == Kind::CrownFavor {
                let legal = s.legal_actions();
                if s.ctx.offer.as_ref().unwrap().step == FavorStep::Decision(Kind::ChairmanPick) {
                    assert_eq!(legal[0], buy(PaidFavor::Bribe, 3));
                    s = s.apply(0, &legal[0]).unwrap();
                    assert_eq!(s.chairman(), Some(0));
                    return;
                }
                assert!(!legal.iter().any(|a| matches!(a, Action::BuyFavor { .. })));
                s = s.apply(s.decision.seat.unwrap(), &Action::Done).unwrap();
            } else {
                s = s.apply(0, &Action::Seat(0)).unwrap();
            }
        }
        panic!("the Crown was never bribed");
    }

    #[test]
    fn a_skip_lasts_for_the_whole_london_season_and_no_longer() {
        let mut s = bare(Kind::Retire);
        s.phase = Phase::LondonAttrition;
        s.button = Some(0);
        s.cubes = vec![4, 4, 4];
        s.players[2].cash = 5;
        assert_eq!(asked(&mut s, FavorStep::LondonSeason), Some(0));
        s.step(Action::SkipFavors);
        assert_eq!(asked(&mut s, FavorStep::LondonSeason), Some(1), "only the skipper");
        s.go(Phase::Retire);
        assert_eq!(asked(&mut s, FavorStep::CrownRetired), Some(1));
        s.go(Phase::Firms);
        assert_eq!(asked(&mut s, FavorStep::CrownRetired), Some(0));
    }

    #[test]
    fn a_player_who_can_only_trade_is_asked_before_a_first_vote_by_the_crown() {
        let mut s = election(vec![1, 2, 2]);
        let vote = FavorStep::Decision(Kind::ChairmanSupport);
        s.climate = LION;
        s.players[0].cash = 0;
        assert_eq!(asked(&mut s, vote), Some(0), "could take a share");
        assert_eq!(s.legal_actions(), vec![Action::Done, Action::SkipFavors]);
        // after another voter's turn, which was a chance to trade
        s.ctx.i = 1;
        assert_eq!(asked(&mut s, vote), Some(1), "could bribe the Crown");
    }

    #[test]
    fn shares_traded_during_the_election_vote_for_their_new_owner() {
        let mut s = election(vec![0, 2]);
        s.climate = LION;
        let take = Action::CrownTrade {
            seat: 1,
            trade: Trade::TakeShare,
            cubes: -4,
        };
        s = s.apply(1, &take).unwrap();
        s = s.apply(0, &Action::Done).unwrap();
        // the Crown has no share left to vote with, and neither has seat 0 after its gift
        assert_eq!(s.decision.seat, Some(0));
        s = s.apply(0, &Action::GiveShare { from: 0, to: 1 }).unwrap();
        s = s.apply(0, &Action::Seat(1)).unwrap();
        assert_eq!(s.ctx.amounts, vec![0, 0, 0]);
        assert_eq!(s.decision.seat, Some(1));
        s = s.apply(1, &Action::Seat(1)).unwrap();
        s = s.apply(1, &Action::Seat(1)).unwrap();
        assert_eq!(s.chairman(), Some(1));
    }

    #[test]
    fn with_3_players_a_share_given_during_the_election_votes_for_its_new_owner() {
        let config = Config {
            players: 3,
            ..Config::default()
        };
        let mut s = State::new(config).unwrap();
        s.offices[0].holder = None;
        s.court = vec![0, 1, 1];
        s.ring = vec![0, 1, 2];
        s.chair_marker_seat = Some(0);
        play_from(&mut s, Phase::Hiring, Ctx::default());
        s = s.apply(0, &Action::GiveShare { from: 0, to: 2 }).unwrap();
        s = s.apply(0, &Action::Seat(1)).unwrap();
        assert_eq!((s.ctx.amounts.clone(), s.decision.seat), (vec![0, 0, 0], Some(1)));
        s = s.apply(1, &Action::Done).unwrap();
        assert_eq!(s.decision.seat, Some(2), "the new owner votes");
    }

    #[test]
    fn bought_debt_above_3_needs_the_other_shareholders_majority() {
        for (answer, advances) in [(Action::Yes, 4), (Action::No, 3)] {
            let mut s = crown_chairman();
            s.climate = LION; // no ships: 3 free advances
            s.company_ships = [0; 4];
            s.extra_ships = Default::default();
            s.debt = 0;
            s.court = vec![0, 0, 2];
            s.ctx.offer = None;
            assert_eq!(asked(&mut s, FavorStep::Decision(Kind::ChairmanDebt)), Some(0));
            assert_eq!(s.crown_debt_asked(), 3);
            s = s.apply(0, &buy(PaidFavor::MoreDebt, 2)).unwrap();
            for seat in [0, 1] {
                if s.decision.kind == Kind::CrownFavor && s.decision.seat == Some(seat) {
                    s = s.apply(seat, &Action::Done).unwrap();
                }
            }
            // 4 shares with the Chairman's: the Crown's 2 are not a majority
            assert_eq!((s.decision.kind, s.decision.seat, s.debt), (Kind::DebtConsent, Some(0), 3));
            s = s.apply(0, &answer).unwrap();
            assert_eq!(s.debt, advances);
            assert_ne!(s.decision.kind, Kind::DebtConsent, "asked once for one favor");
        }
    }

    #[test]
    fn players_may_direct_money_before_each_allocation_step() {
        let mut s = bare(Kind::ChairmanAllocate);
        s.offices[0].holder = s.crown;
        s.climate = BULL;
        s.cubes = vec![4, 0, 8];
        s.button = Some(0);
        s.balance = 30;
        s.treasury = Default::default();
        s.ctx = Ctx::default();
        assert!(s.crown_allocate(), "before step 1");
        s.step(Action::Done);
        assert!(s.crown_allocate(), "before step 2");
        assert_eq!((s.ctx.n, s.treasury[Office::Trade.ix()]), (1, 0));
        s.step(Action::Done);
        assert!(!s.crown_allocate());
        assert_eq!((s.treasury[Office::Trade.ix()], s.balance), (5, 0));
    }

    #[test]
    fn the_button_passes_when_its_holder_buys_the_last_favor_the_other_could_have_had() {
        let london = FavorStep::LondonSeason;
        let take = buy(PaidFavor::TakeCash, 2);
        for (cash, other_cubes, other_passed, holder) in
            [(1, 2, false, 1), (2, 2, false, 0), (1, 1, false, 0), (1, 2, true, 0)]
        {
            let mut s = bare(Kind::Retire);
            s.cubes = vec![4, other_cubes, 4];
            s.button = Some(0);
            s.players[2].cash = cash;
            assert_eq!(asked(&mut s, london), Some(0));
            if other_passed {
                s.ctx.offer.as_mut().unwrap().ask = vec![0];
            }
            s.step(take.clone());
            assert_eq!(s.button, Some(holder), "{cash} {other_cubes} {other_passed}");
        }
    }

    #[test]
    fn a_counted_share_may_be_given_again_for_the_former_chairmans_pick() {
        let mut s = election(vec![0, 2]);
        for seat in [0, 1] {
            s = s.apply(seat, &Action::Done).unwrap();
        }
        let give = Action::GiveShare { from: 0, to: 1 };
        s = s.apply(0, &Action::Seat(0)).unwrap();
        assert_eq!(
            s.ctx.offer.as_ref().unwrap().step,
            FavorStep::Decision(Kind::ChairmanPick)
        );
        assert!(s.apply(0, &give).is_ok());
    }

    /// The Crown Chairman's operation, with 5 AI cards left in the deck.
    fn crown_chairman() -> State {
        let mut s = bare(Kind::ChairmanDebt);
        s.offices[0].holder = s.crown;
        s.ai_deck = vec![1, 2, 3, 4, 5, 6];
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        play_from(&mut s, Phase::Operation, Ctx::default());
        s
    }

    #[test]
    fn the_crown_chairman_flips_one_ai_card_however_long_players_buy_favors() {
        let s = crown_chairman();
        let debt = FavorStep::Decision(Kind::ChairmanDebt);
        assert_eq!((s.decision.seat, s.ai_deck.len()), (Some(0), 5));
        let s = s.apply(0, &Action::Done).unwrap();
        assert_eq!(s.ctx.offer.as_ref().unwrap().step, debt);
        assert_eq!((s.decision.seat, s.ai_deck.len()), (Some(1), 5));
    }

    #[test]
    fn players_direct_the_crowns_money_to_any_treasury_a_governor_generals_included() {
        let mut s = crown_chairman();
        s.offices[Office::Trade.ix()].in_play = false;
        s.offices[Office::GovernorGeneral.ix()].in_play = true;
        s.balance = 5;
        s.ctx.j = 2;
        s.ctx.offer = None;
        s.treasury = Default::default();
        let to_trade = |amount| {
            let office = Office::Trade;
            buy(PaidFavor::Allocate { office, amount }, 1)
        };
        assert_eq!(asked(&mut s, FavorStep::Allocate), Some(0));
        assert_eq!(s.legal_actions().len(), 17, "£1 to £3 for five treasuries, or pass or skip");
        s.step(to_trade(1));
        s.step(to_trade(3));
        assert_eq!((s.treasury[Office::Trade.ix()], s.balance), (4, 1));
    }

    #[test]
    fn debt_favors_shift_the_crowns_debt_by_climate() {
        let mut s = bare(Kind::ChairmanDebt);
        s.cubes = vec![4, 4, 4];
        s.offices[0].holder = s.crown;
        let debt = FavorStep::Decision(Kind::ChairmanDebt);
        let less = buy(PaidFavor::LessDebt, 2);
        for (climate, asks, offers) in [
            (PEACOCK, 0, vec![buy(PaidFavor::MoreDebt, 3), Action::Done, Action::SkipFavors]),
            (LION, 3, vec![buy(PaidFavor::MoreDebt, 2), less.clone(), Action::Done, Action::SkipFavors]),
        ] {
            s.climate = climate;
            s.ctx.offer = None;
            assert_eq!(s.crown_debt_asked(), asks);
            assert_eq!(asked(&mut s, debt), s.button);
            assert_eq!(s.legal_actions(), offers);
        }
        s.step(less);
        assert_eq!(s.crown_debt_asked(), 2);
    }

    #[test]
    fn debt_consent_costs_by_climate_and_then_one_cube_per_crown_share_needed() {
        let mut s = bare(Kind::DebtConsent);
        s.cubes = vec![4, 4, 4];
        s.climate = LION;
        s.offices[0].holder = Some(0);
        s.court = vec![0, 1, 1, 2, 2, 2];
        s.ctx = Ctx {
            flag: true,
            pool: 3,
            k: 2,
            ..Ctx::default()
        };
        let consent = FavorStep::Decision(Kind::DebtConsent);
        // 7 shares with the Chairman's: 4 make a majority, 2 have agreed
        for (pool, agreed, price) in [
            (3, 2, Some(3)),
            (4, 2, Some(2)),
            (4, 3, Some(1)),
            (4, 0, None),
            (3, 4, None),
        ] {
            s.ctx.offer = None;
            (s.ctx.pool, s.ctx.k) = (pool, agreed);
            let offered = asked(&mut s, consent).map(|_| s.legal_actions()[0].clone());
            assert_eq!(offered, price.map(|p| buy(PaidFavor::Consent, p)));
        }
    }

    /// The Crown in `office` with `pounds` to spend, and no ships on shipyards.
    fn crown_office(office: Office, climate: u8, pounds: u32) -> State {
        let mut s = bare(Kind::Envoy);
        s.offices[office.ix()].holder = s.crown;
        s.treasury[office.ix()] = pounds;
        s.sy_owner = Default::default();
        // The fixture represents no ships on shipyards: park the player ships off-yards.
        for ship in s.ships.iter_mut() {
            ship.loc = ShipLoc::Firm(0);
        }
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        s.climate = climate;
        s
    }

    fn choose(choice: Action, cubes: u8) -> Action {
        buy(PaidFavor::Choose(Box::new(choice)), cubes)
    }

    fn prevent(transfer: Action) -> Action {
        buy(PaidFavor::Prevent(Box::new(transfer)), 1)
    }

    fn transfer(piece: Piece, from: u8, to: u8) -> Action {
        Action::Move { piece, from, to }
    }

    #[test]
    fn players_pay_for_another_envoy_and_whoever_did_ends_the_next_one_free() {
        let mut s = crown_office(Office::Trade, BULL, 5);
        let envoy = FavorStep::Decision(Kind::Envoy);
        let (skip, spend) = (
            |cubes| choose(Action::Done, cubes),
            |n| choose(Action::Amount(n), 2),
        );
        assert_eq!(asked(&mut s, envoy), Some(0));
        let any_but_three = vec![
            skip(2),
            spend(1),
            spend(2),
            spend(4),
            spend(5),
            Action::Done,
            Action::SkipFavors,
        ];
        assert_eq!(s.legal_actions(), any_but_three);
        s.step(spend(5));
        assert_eq!(s.treasury[Office::Trade.ix()], 0);
        s.treasury[Office::Trade.ix()] = 3;
        assert_eq!(asked(&mut s, envoy), Some(1), "the Button passed");
        assert!(s.legal_actions().contains(&skip(2)), "seat 1 has not paid");
        s.step(Action::Done);
        assert_eq!(asked(&mut s, envoy), Some(0));
        assert!(s.legal_actions().contains(&skip(0)));
    }

    #[test]
    fn the_crown_opens_trade_with_china_only_as_a_favor() {
        let mut s = crown_office(Office::Trade, LION, 0);
        for order in s.orders.iter_mut() {
            order.closed = false;
        }
        let succeeded = Ctx {
            i: 1,
            j: 1,
            ..Ctx::default()
        };
        play_from(&mut s, Phase::Operation, succeeded);
        let china = choose(Action::Office(Office::China), 3);
        assert_eq!(s.legal_actions(), vec![china.clone(), Action::Done, Action::SkipFavors]);
        assert!(s.apply(0, &china).unwrap().in_play(Office::China));
        let s = s.apply(0, &Action::Done).unwrap();
        let s = s.apply(1, &Action::Done).unwrap();
        assert!(!s.in_play(Office::China));
    }

    #[test]
    fn players_are_asked_again_between_the_crowns_two_transfers() {
        let mut s = crown_office(Office::Trade, LION, 0);
        s.writers[1] = vec![2, 2];
        s.company_ships = [1, 0, 1, 0];
        let transfers = Ctx {
            i: 1,
            j: 2,
            ..Ctx::default()
        };
        play_from(&mut s, Phase::Operation, transfers);
        let first = transfer(Piece::CompanyShip, 0, 1);
        let second = transfer(Piece::Writer(2), 1, 2);
        let offers = s.legal_actions();
        assert_eq!(offers[0], prevent(first));
        for too_early in [prevent(second.clone()), choose(second.clone(), 2)] {
            assert!(!offers.contains(&too_early));
        }
        let s = s.apply(0, &Action::Done).unwrap();
        let s = s.apply(1, &Action::Done).unwrap();
        assert_eq!(s.company_ships, [0, 1, 1, 0]);
        let offers = s.legal_actions();
        assert_eq!(offers[0], prevent(second));
        let undo = choose(transfer(Piece::CompanyShip, 1, 0), 2);
        assert!(!offers.contains(&undo));
    }

    #[test]
    fn a_prevented_transfer_counts_as_one_of_the_crowns_two() {
        let mut s = crown_office(Office::Trade, LION, 0);
        s.offices[Office::China.ix()].in_play = true;
        s.writers[1] = vec![2, 2];
        s.company_ships = [1, 0, 1, 0];
        let ship = transfer(Piece::CompanyShip, 0, 1);
        let paid = choose(ship.clone(), 2);
        assert!(s.crown_transfers(Kind::EnvoyMove));
        assert!(!s.legal_actions().contains(&paid), "the Crown makes it");
        s.step(prevent(ship));
        assert!(s.crown_transfers(Kind::EnvoyMove));
        assert_eq!(s.decision.seat, Some(1), "the Button passed");
        assert!(!s.legal_actions().contains(&paid), "it is prevented");
        s.cubes = vec![0, 0, 12];
        assert!(!s.crown_transfers(Kind::EnvoyMove));
        // only the next step of the lion's list, not also the one after: a ship to China
        assert_eq!(s.writers[0], vec![2]);
        assert_eq!(s.company_ships, [1, 0, 1, 0]);
    }

    #[test]
    fn players_pay_for_both_transfers_but_may_not_undo_one() {
        let mut s = crown_office(Office::Trade, BEAR, 0);
        s.company_ships = [0, 1, 0, 0];
        let ship = |from, to| choose(transfer(Piece::CompanyShip, from, to), 2);
        assert!(s.crown_transfers(Kind::EnvoyMove));
        s.step(ship(1, 0));
        assert!(s.crown_transfers(Kind::EnvoyMove));
        let offers = vec![ship(0, 2), Action::Done, Action::SkipFavors];
        assert_eq!(s.legal_actions(), offers, "not back to Madras");
        s.step(ship(0, 2));
        assert!(!s.crown_transfers(Kind::EnvoyMove));
        assert_eq!(s.company_ships, [0, 0, 1, 0]);
    }

    #[test]
    fn the_crown_never_undoes_an_army_transfer_a_player_paid_for() {
        let mut s = crown_office(Office::Military, LION, 0);
        s.company_ships = [0, 0, 1, 0];
        s.armies[2].regiments = 1;
        s.armies[0].officers = vec![(2, false)];
        assert!(s.crown_transfers(Kind::MilitaryMove));
        s.step(choose(transfer(Piece::Regiment, 2, 0), 1));
        let officer = transfer(Piece::Officer(2), 0, 2);
        assert_eq!(s.crown_makes_transfer(Kind::MilitaryMove), Some(officer));
    }

    #[test]
    fn a_lion_army_transfer_needs_ships_and_is_not_made_once_prevented() {
        let mut s = crown_office(Office::Military, LION, 0);
        s.armies[0].regiments = 2;
        assert_eq!(s.crown_makes_transfer(Kind::MilitaryMove), None);
        s.company_ships = [0, 0, 1, 0];
        assert!(s.crown_transfers(Kind::MilitaryMove));
        s.step(prevent(transfer(Piece::Regiment, 0, 2)));
        assert_eq!(s.crown_makes_transfer(Kind::MilitaryMove), None);
    }

    #[test]
    fn players_are_asked_before_the_crown_transfers_and_before_it_fits_ships() {
        for (office, stage, kind) in [
            (Office::Trade, 2, Kind::EnvoyMove),
            (Office::Shipping, 0, Kind::Shipping),
            (Office::Military, 0, Kind::MilitaryMove),
        ] {
            let mut s = crown_office(office, BULL, 5);
            s.company_ships = [1, 0, 0, 0];
            s.armies[0].regiments = 1;
            let turn = Ctx {
                i: office.ix(),
                j: stage,
                ..Ctx::default()
            };
            play_from(&mut s, Phase::Operation, turn);
            let step = s.ctx.offer.map(|o| o.step);
            assert_eq!(step, Some(FavorStep::Decision(kind)));
        }
    }

    #[test]
    fn players_change_the_dice_the_crown_needs_to_govern() {
        let mut s = crown_office(Office::GovernorGeneral, BEAR, 0);
        s.treasury[Office::Trade.ix()] = 4;
        let (more, less) = (buy(PaidFavor::MoreDice, 1), buy(PaidFavor::LessDice, 1));
        let govern = FavorStep::Decision(Kind::GovernSpend);
        for (bought, dice, offers) in [
            (vec![], 3, vec![more.clone(), less.clone(), Action::Done, Action::SkipFavors]),
            // it already skips with £4
            (vec![more.clone(); 2], 5, vec![less.clone(), Action::Done, Action::SkipFavors]),
            (vec![less; 2], 1, vec![more, Action::Done, Action::SkipFavors]),
        ] {
            s.ctx.tried = bought.into_iter().map(|favor| (0, favor)).collect();
            assert_eq!(s.crown_dice([5, 3, 3, 3, 2]), dice);
            assert_eq!(asked(&mut s, govern), Some(0));
            assert_eq!(s.legal_actions(), offers);
        }
    }

    #[test]
    fn the_last_govern_result_bought_applies_to_every_region() {
        let mut s = crown_office(Office::GovernorGeneral, BEAR, 0);
        s.regions[0].ctrl = Some(0);
        let govern = FavorStep::Decision(Kind::GovernChoose);
        let result = |r| buy(PaidFavor::Govern(r), 2);
        let (tax, ships) = (result(GovernResult::Tax), result(GovernResult::Ships));
        assert_eq!(asked(&mut s, govern), Some(0));
        let offers = vec![tax.clone(), ships.clone(), Action::Done, Action::SkipFavors];
        assert_eq!(s.legal_actions(), offers, "bear already takes regiments");
        s.step(ships);
        let zones: Vec<Action> = (0..3).map(Action::Zone).collect();
        let legal = s.legal_govern_choose();
        assert_eq!(
            s.crown_govern_choose(s.crown_govern_result(), &legal),
            zones
        );
        assert_eq!(asked(&mut s, govern), Some(0));
        s.step(tax);
        assert_eq!(s.crown_govern_result(), GovernResult::Tax);
        s.ctx.k = 1;
        assert_eq!(
            asked(&mut s, govern),
            None,
            "asked before the first region only"
        );
    }

    #[test]
    fn a_player_pays_once_to_have_their_ship_fitted_first_into_a_zone_they_pick() {
        let mut s = crown_office(Office::Shipping, BULL, 6);
        (s.sy_owner[0], s.sy_owner[1]) = (s.crown, Some(0));
        (s.ships[0].loc, s.ships[1].loc) = (ShipLoc::Yard, ShipLoc::Yard);
        let usual = s.crown_ship_zone();
        let picked = (usual + 1) % 3;
        let shipping = FavorStep::Decision(Kind::Shipping);
        for favor in [buy(PaidFavor::SendShip(picked), 1), buy(PaidFavor::Fit, 1)] {
            assert_eq!(asked(&mut s, shipping), Some(0));
            assert!(s.legal_actions().contains(&favor));
            s.step(favor);
        }
        s.crown_ships();
        assert_eq!(
            (s.ships[0].loc, s.ships[1].loc),
            (ShipLoc::Zone(usual), ShipLoc::Zone(picked))
        );
        assert_eq!(s.cubes, vec![2, 4, 6]);
    }

    #[test]
    fn company_ships_cost_players_the_climates_cubes() {
        for (climate, prices) in [
            (BULL, vec![(1, 1), (2, 2)]),
            (STAG, vec![(0, 2), (2, 1)]),
            (LION, vec![(0, 3), (1, 3)]),
            (BEAR, vec![(0, 1), (2, 2)]),
            (PEACOCK, vec![(1, 2), (2, 4)]),
        ] {
            let mut s = crown_office(Office::Shipping, climate, 12);
            assert_eq!(asked(&mut s, FavorStep::Decision(Kind::Shipping)), Some(0));
            let mut offers = s.legal_actions();
            offers.retain(|a| {
                matches!(
                    a,
                    Action::BuyFavor {
                        favor: PaidFavor::CompanyShips(_),
                        ..
                    }
                )
            });
            let expected: Vec<Action> = prices
                .into_iter()
                .map(|(n, cubes)| buy(PaidFavor::CompanyShips(n), cubes))
                .collect();
            assert_eq!(offers, expected);
            s.step(expected[0].clone());
            s.crown_ships();
            let first = [1, 0, 0, 0, 1][climate as usize];
            assert_eq!(s.company_ships.iter().sum::<u8>(), first);
        }
    }

    #[test]
    fn the_crown_leases_with_its_last_two_pounds_unless_a_player_pays() {
        let mut s = crown_office(Office::Shipping, BULL, 4);
        let mut leased_all = s.clone();
        leased_all.crown_ships();
        assert_eq!(leased_all.treasury[Office::Shipping.ix()], 0);
        let shipping = FavorStep::Decision(Kind::Shipping);
        let unspent = buy(PaidFavor::LeaveUnspent, 1);
        assert_eq!(asked(&mut s, shipping), Some(0));
        s.step(unspent.clone());
        assert_eq!(asked(&mut s, shipping), Some(0));
        assert!(!s.legal_actions().contains(&unspent), "once is enough");
        s.crown_ships();
        assert_eq!(s.treasury[Office::Shipping.ix()], 2);
    }

    #[test]
    fn the_button_passes_with_a_transfer_the_other_could_have_prevented() {
        let mut s = crown_office(Office::Trade, LION, 0);
        s.writers[1] = vec![2, 2];
        s.company_ships = [1, 0, 1, 0];
        s.cubes = vec![4, 1, 7];
        assert!(s.crown_transfers(Kind::EnvoyMove));
        s.step(choose(transfer(Piece::CompanyShip, 0, 2), 2));
        assert_eq!(s.button, Some(1));
    }

    #[test]
    fn the_button_passes_with_the_last_ship_the_other_could_have_sent_or_fitted() {
        // the Crown fits ships for £3 each, then leases for £2 each
        let shipping = |pounds| {
            let mut s = crown_office(Office::Shipping, BULL, pounds);
            (s.sy_owner[0], s.sy_owner[1], s.sy_owner[2]) = (s.crown, Some(0), Some(1));
            for ship in &mut s.ships[..3] {
                ship.loc = ShipLoc::Yard;
            }
            assert_eq!(asked(&mut s, FavorStep::Decision(Kind::Shipping)), Some(0));
            s
        };
        let send = PaidFavor::SendShip((shipping(2).crown_ship_zone() + 1) % 3);
        for (favor, pounds, holder) in [
            (&send, 2, 1),
            (&send, 5, 0),
            (&PaidFavor::Fit, 4, 1),
            (&PaidFavor::Fit, 8, 0),
        ] {
            let mut s = shipping(pounds);
            s.step(buy(favor.clone(), 1));
            assert_eq!(s.button, Some(holder), "{favor:?} with £{pounds}");
        }
    }

    #[test]
    fn players_pay_a_cube_to_assign_an_officer() {
        let mut s = crown_office(Office::Military, BULL, 0);
        s.training = vec![2, 1];
        let military = Ctx {
            i: 3,
            j: 1,
            ..Ctx::default()
        };
        play_from(&mut s, Phase::Operation, military);
        // seat 1's officer first, which the AI card's black arrow would send to Bombay
        let to = |army| choose(Action::Assign { army }, 1);
        assert_eq!(s.legal_actions(), vec![to(1), to(2), Action::Done, Action::SkipFavors]);
        let s = s.apply(0, &to(1)).unwrap();
        assert_eq!(s.armies[1].officers, vec![(1, false)]);
        assert_eq!(s.training, vec![2]);
        assert_eq!(s.decision.seat, Some(1), "the Button passed");
    }

    /// `presidency` with £10, 4 cubes each, and no region taken, fortified or in unrest.
    fn favors_in(kind: Kind, p: u8, climate: u8) -> State {
        let mut s = presidency(kind, p);
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        s.climate = climate;
        s.treasury[Office::President(p).ix()] = 10;
        for region in s.regions.iter_mut() {
            (region.ctrl, region.flag, region.tower, region.unrest) = (None, None, 0, 0);
        }
        s.orders.fill(Default::default());
        s
    }

    /// What the Crown sells seat 0 before its own decision of `kind`.
    fn sold(s: &State, kind: Kind) -> Vec<Action> {
        let mut s = s.clone();
        s.ctx.offer = None;
        if asked(&mut s, FavorStep::Decision(kind)) != Some(0) {
            return vec![];
        }
        let mut favors = s.legal_actions();
        favors.retain(|a| matches!(a, Action::BuyFavor { .. }));
        favors
    }

    const MORE_DICE: Action = Action::BuyFavor { favor: PaidFavor::MoreDice, cubes: 1 };
    const LESS_DICE: Action = Action::BuyFavor { favor: PaidFavor::LessDice, cubes: 1 };

    #[test]
    fn players_pay_for_another_position_to_act_next() {
        let mut s = favors_in(Kind::PresOrder, 1, LION);
        s.offices[Office::President(1).ix()].holder = s.crown;
        s.armies[1].commander = Some(0);
        for r in [HYDERABAD, MYSORE] {
            s.regions[r as usize].ctrl = Some(1);
            s.offices[Office::Governor(r).ix()].holder = Some(1);
        }
        let madras = s.ctx.clone();
        play_from(&mut s, Phase::Operation, madras);
        let next = |pos| choose(Action::Act(pos), 1);
        let commander = next(PresPos::Commander);
        let offers = vec![commander.clone(), next(PresPos::Governor(MYSORE))];
        assert_eq!(s.legal_actions()[..2], offers, "Hyderabad's Governor is next anyway");
        let s = s.apply(0, &commander).unwrap();
        assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::AllyBuy));
        assert_eq!(s.legal_pres_order().len(), 2, "both Governors are still to act");
    }

    #[test]
    fn players_change_the_dice_and_the_result_of_the_crowns_administer_actions() {
        let mut s = favors_in(Kind::Administer, 1, LION); // needs 2 dice
        s.ctx.target = HYDERABAD;
        let none = choose(Action::Done, 3);
        for (pool, offers) in [
            // 2 more dice stop it now; 1 less would let it roll its last die, but only later
            (s.governor_pool(HYDERABAD), vec![MORE_DICE, none.clone()]),
            (2, vec![MORE_DICE]),
            (1, vec![LESS_DICE]),
        ] {
            s.ctx.pool = pool;
            assert_eq!(sold(&s, Kind::Administer), offers, "{pool} dice");
        }
        s.ctx.tried = vec![(0, LESS_DICE)];
        assert_eq!(s.crown_administer(), vec![Action::Administer]);
        let results = [Action::Tax { to_company: true }, Action::Regiment].map(|a| choose(a, 2));
        assert_eq!(sold(&s, Kind::AdministerChoose), results, "a lion Governor builds a ship");
        s.ctx.tried.clear();
        s.ctx.pool = s.governor_pool(HYDERABAD);
        s.cubes[1] = 2;
        assert_eq!(asked(&mut s, FavorStep::Decision(Kind::Administer)), Some(0));
        s.step(none);
        assert_eq!(s.button, Some(0), "the other player could only change the dice");
    }

    #[test]
    fn dice_bought_for_one_position_do_not_count_for_the_next() {
        let mut s = favors_in(Kind::PresOrder, 1, LION);
        s.ctx.tried = vec![(0, MORE_DICE), (1, Action::Regiment)];
        s.do_pres_order(Action::Act(PresPos::Governor(MYSORE)));
        assert_eq!(s.ctx.tried, vec![(1, Action::Regiment)], "once a turn per Presidency");
    }

    #[test]
    fn a_crown_presidents_consent_to_an_alliance_costs_by_climate() {
        for (climate, price) in [(STAG, Some(2)), (LION, Some(1)), (PEACOCK, None)] {
            let mut s = favors_in(Kind::AllyBuy, 1, climate);
            s.offices[Office::President(1).ix()].holder = s.crown;
            s.armies[1].commander = Some(0);
            s.button = Some(1); // not the Commander
            s.favors_skipped = vec![0];
            let buying = Ctx { j: 20, ..s.ctx.clone() };
            play_from(&mut s, Phase::Operation, buying);
            s = s.apply(0, &Action::BuyAlly(0)).unwrap();
            if let Some(cubes) = price {
                let consent = buy(PaidFavor::Consent, cubes);
                assert_eq!(s.legal_actions(), vec![consent.clone(), Action::Done]);
                s = s.apply(0, &consent).unwrap();
            }
            assert_eq!((s.ally_active[0], s.decision.kind), (1, Kind::AllyBuy));
        }
    }

    #[test]
    fn players_change_or_add_to_the_crown_commanders_alliances() {
        // Bengal: Jagat Seths £4, Awadh £4, Orissa £2
        let (jagat, awadh, orissa) = (2, 3, 4);
        let instead = |ally| choose(Action::BuyAlly(ally), 1);
        let another = |ally, cubes| buy(PaidFavor::AnotherAlly(ally), cubes);
        let all = |cubes| [jagat, awadh, orissa].map(|ally| another(ally, cubes)).to_vec();
        for (climate, president, regiments, offers) in [
            (STAG, 2, 3, all(2)),
            (LION, 2, 2, all(2)),
            (
                LION,
                2,
                3,
                vec![
                    choose(Action::Done, 1),
                    instead(jagat),
                    instead(awadh),
                    another(jagat, 2),
                    another(awadh, 2),
                ],
            ),
            (
                LION,
                1,
                3,
                vec![
                    instead(jagat),
                    instead(awadh),
                    another(jagat, 2),
                    another(awadh, 2),
                ],
            ),
            (BEAR, 2, 1, all(1)),
            (
                BEAR,
                2,
                2,
                vec![
                    choose(Action::Done, 2),
                    instead(orissa),
                    another(jagat, 1),
                    another(orissa, 1),
                ],
            ),
        ] {
            let mut s = favors_in(Kind::AllyBuy, 2, climate);
            s.offices[Office::President(2).ix()].holder = Some(president);
            s.armies[2].regiments = regiments;
            assert_eq!(sold(&s, Kind::AllyBuy), offers, "climate {climate}, {regiments} pieces");
            s.ctx.tried = vec![(0, offers.last().unwrap().clone())];
            assert_eq!(s.crown_ally_buy(&s.legal_ally_buy()), vec![Action::Done], "only that one");
        }
    }

    #[test]
    fn an_additional_alliance_favor_also_buys_the_crowns_default_alliance() {
        // Buyer is President: their payment is consent to both purchases.
        let mut s = favors_in(Kind::AllyBuy, 2, LION);
        s.offices[Office::President(2).ix()].holder = Some(0);
        s.armies[2].regiments = 3;
        s.armies[2].commander = s.crown;
        s.button = Some(0);
        let buying = Ctx { j: 20, ..s.ctx.clone() };
        play_from(&mut s, Phase::Operation, buying);
        let extra = buy(PaidFavor::AnotherAlly(2), 2);
        assert!(s.legal_actions().contains(&extra));
        s = s.apply(0, &extra).unwrap();
        assert_eq!((s.ally_active[2], s.ally_active[4]), (1, 1), "extra Jagat and default Orissa");
        assert_eq!(s.treasury[Office::President(2).ix()], 4, "£4 + £2 spent");
        assert_eq!(s.cubes[0], 2);

        // Buyer is not President: the President must consent to the default, then the extra.
        let mut s = favors_in(Kind::AllyBuy, 2, LION);
        s.offices[Office::President(2).ix()].holder = Some(0);
        s.armies[2].regiments = 3;
        s.armies[2].commander = s.crown;
        s.button = Some(1);
        s.favors_skipped = vec![0];
        let buying = Ctx { j: 20, ..s.ctx.clone() };
        play_from(&mut s, Phase::Operation, buying);
        s = s.apply(1, &buy(PaidFavor::AnotherAlly(2), 2)).unwrap();
        assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::AllyApprove));
        s = s.apply(0, &Action::Yes).unwrap();
        assert_eq!((s.ally_active[4], s.ally_active[2]), (1, 0));
        assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::AllyApprove));
        s = s.apply(0, &Action::Yes).unwrap();
        assert_eq!((s.ally_active[2], s.ally_active[4]), (1, 1));

        // The pair must both fit in the Presidency treasury at the time of the offer.
        let mut s = favors_in(Kind::AllyBuy, 2, LION);
        s.offices[Office::President(2).ix()].holder = Some(0);
        s.armies[2].regiments = 3;
        s.treasury[Office::President(2).ix()] = 5; // default Orissa £2 + extra £4 > £5
        assert!(!sold(&s, Kind::AllyBuy)
            .iter()
            .any(|a| matches!(a, Action::BuyFavor { favor: PaidFavor::AnotherAlly(_), .. })));
    }

    #[test]
    fn crown_prime_ministers_vote_more_choice_goes_to_the_button_holder() {
        let mut s = bare(Kind::VoteMore);
        s.decision = Decision { seat: s.crown, kind: Kind::VoteMore, proxy: None };
        s.button = Some(0);
        assert!(!s.crown_decides(), "the Button holder decides");
        assert_eq!((s.decision.seat, s.decision.proxy), (Some(0), s.crown));
        assert_eq!(s.legal_actions(), vec![Action::Yes, Action::No]);

        let mut old = bare(Kind::VoteMore);
        old.config.version = Some(14);
        old.decision = Decision { seat: old.crown, kind: Kind::VoteMore, proxy: None };
        old.button = Some(0);
        assert!(old.crown_decides(), "older saves still refuse another round");
        assert_eq!(old.ctx.j, 3);
    }

    #[test]
    fn a_president_who_pays_for_the_crowns_alliance_has_consented_to_it() {
        for (buyer, pounds, bought, cubes, button) in [
            (0, 10, 1, vec![2, 4, 6], 0), // the other player may still buy the Nizam
            (0, 4, 1, vec![2, 4, 6], 1),
            (1, 4, 0, vec![4, 2, 6], 1),
        ] {
            let mut s = favors_in(Kind::AllyBuy, 1, STAG);
            s.offices[Office::President(1).ix()].holder = Some(0);
            s.treasury[Office::President(1).ix()] = pounds;
            s.armies[1].commander = s.crown;
            s.button = Some(buyer);
            let buying = Ctx { j: 20, ..s.ctx.clone() };
            play_from(&mut s, Phase::Operation, buying);
            s = s.apply(buyer, &buy(PaidFavor::AnotherAlly(1), 2)).unwrap();
            assert_eq!(s.ally_active[1], bought);
            assert_eq!(s.cubes, cubes, "no cube for a consent already paid");
            assert_eq!(s.button, Some(button), "it passes with the last alliance");
            if buyer == 1 {
                assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::AllyApprove));
            }
        }
    }

    #[test]
    fn a_lion_commander_prefers_free_regions_like_a_bear() {
        let mut s = favors_in(Kind::DeployTarget, 1, LION);
        s.regions[MADRAS as usize].ctrl = Some(1);
        for order in s.region_orders(MADRAS) {
            s.orders[order].closed = true;
        }
        s.armies[1].regiments = 6;
        let legal = s.legal_deploy_target();
        for (climate, free) in [(BULL, false), (STAG, false), (LION, true), (BEAR, true)] {
            s.climate = climate;
            assert_eq!(s.crown_region(&legal) != Some(MADRAS), free, "climate {climate}");
        }
    }

    #[test]
    fn players_pay_for_the_region_and_the_dice_of_a_deploy() {
        let mut s = favors_in(Kind::DeployTarget, 1, STAG); // needs 5 dice
        s.regions[MADRAS as usize].ctrl = Some(1);
        s.armies[1].regiments = 5;
        s.regions[MYSORE as usize].tower = 1; // one die too many
        assert_eq!(s.crown_region(&s.legal_deploy_target()), Some(HYDERABAD));
        assert_eq!(sold(&s, Kind::DeployTarget), vec![MORE_DICE, LESS_DICE]);
        s.ctx.tried = vec![(0, LESS_DICE)];
        assert_eq!(s.crown_region(&s.legal_deploy_target()), Some(MYSORE), "first on the AI card");
        let hyderabad = choose(Action::Region(HYDERABAD), 2);
        assert_eq!(sold(&s, Kind::DeployTarget), vec![MORE_DICE, LESS_DICE, hyderabad]);
    }

    #[test]
    fn players_pay_for_the_crown_to_deploy_again_or_not() {
        let again = |cubes| buy(PaidFavor::DeployAgain, cubes);
        let hyderabad = choose(Action::Region(HYDERABAD), 2);
        for (climate, offers) in [
            (BULL, vec![again(2)]),
            (LION, vec![again(1)]),
            (PEACOCK, vec![MORE_DICE, LESS_DICE, hyderabad, choose(Action::Done, 1)]),
        ] {
            let mut s = favors_in(Kind::DeployTarget, 1, climate);
            s.regions[MADRAS as usize].ctrl = Some(1);
            s.armies[1].regiments = 6;
            assert!(!sold(&s, Kind::DeployTarget).contains(offers.last().unwrap()));
            s.ctx.tried = vec![(2, Action::Roll)];
            assert_eq!(sold(&s, Kind::DeployTarget), offers, "climate {climate}");
            s.ctx.tried.push((0, offers[0].clone()));
            assert_ne!(s.crown_deploy_target(&s.legal_deploy_target()), vec![Action::Done]);
        }
    }

    #[test]
    fn deploying_again_is_sold_with_the_dice_it_needs() {
        let again = buy(PaidFavor::DeployAgain, 1);
        let mut s = favors_in(Kind::DeployTarget, 1, LION); // needs 4 dice
        s.ctx.tried = vec![(2, Action::Roll)];
        for (regiments, cubes, offers) in [
            (4, 1, vec![again.clone()]),
            (2, 2, vec![]),
            (2, 3, vec![again.clone()]), // and 2 cubes for 2 dice less
        ] {
            s.armies[1].regiments = regiments;
            s.cubes[0] = cubes;
            assert_eq!(sold(&s, Kind::DeployTarget), offers, "{regiments} pieces, {cubes} cubes");
        }
        s.cubes[0] = 2;
        s.ctx.tried.push((0, again));
        assert_eq!(sold(&s, Kind::DeployTarget), vec![LESS_DICE]);
    }

    #[test]
    fn a_crown_commander_looks_for_another_target_after_a_failed_deploy() {
        let mut s = favors_in(Kind::DeployTarget, 1, BEAR);
        s.armies[1].commander = s.crown;
        s.armies[1].officers = vec![(2, true)];
        s.ctx = Ctx { j: 23, target: MADRAS, amounts: vec![2], ..s.ctx };
        s.resolve_check(true, 1, Roll { kind: Chk::Failure, successes: 0 });
        assert_eq!((s.ctx.j, s.ctx.survivors.len()), (22, 1), "the officer survived");
        let (mut same, mut other) = (s.clone(), s);
        same.do_deploy_target(Action::Region(MADRAS));
        assert_eq!(same.ctx.survivors.len(), 1, "it shares the loot of a second attempt there");
        other.do_deploy_target(Action::Region(MYSORE));
        assert!(other.ctx.survivors.is_empty());
    }

    #[test]
    fn a_deploy_exhausts_the_exact_number_of_pieces_when_it_can() {
        let (jagat, orissa) = (Unit::Ally(2), Unit::Ally(4));
        for (missing, regiments, first) in [
            (2, 1, jagat),
            (1, 0, orissa),
            (3, 0, jagat), // then Orissa
        ] {
            let mut s = favors_in(Kind::DeployExhaust, 2, PEACOCK); // needs 2 dice
            s.ctx.target = BENGAL;
            s.ctx.cur = 2;
            s.regions[BENGAL as usize].tower = missing;
            s.armies[2].regiments = regiments;
            (s.ally_active[2], s.ally_active[4]) = (1, 1);
            assert_eq!(s.crown_choices(&s.legal_deploy_exhaust()), vec![Action::Exhaust(first)]);
        }
        let mut s = favors_in(Kind::DeployExhaust, 2, PEACOCK);
        s.ctx.target = BENGAL;
        s.ctx.cur = 1;
        s.ally_active[2] = 1;
        assert_eq!(s.crown_choices(&s.legal_deploy_exhaust()), vec![Action::Exhaust(jagat)]);
        s.armies[2].regiments = 1;
        let regiment = vec![Action::Exhaust(Unit::Regiment)];
        assert_eq!(s.crown_choices(&s.legal_deploy_exhaust()), regiment, "not one die too many");
    }

    #[test]
    fn players_exchange_exhausted_pieces_for_others_of_the_same_value() {
        let (officer, nizam) = (Unit::Officer(0), Unit::Ally(0));
        let mut s = favors_in(Kind::DeployExhaust, 1, PEACOCK); // needs 2 dice
        s.ctx.target = MADRAS;
        s.armies[1].commander = s.crown;
        s.ally_active[0] = 1;
        s.armies[1].officers = vec![(0, false)];
        s.armies[1].regiments = 1;
        assert_eq!(sold(&s, Kind::DeployExhaust), vec![], "nothing is exhausted yet");
        s.do_deploy_exhaust(Action::Exhaust(nizam));
        let swap = |ready, exhaust| buy(PaidFavor::Exchange { ready, exhaust }, 2);
        let others = vec![officer, Unit::Regiment];
        let spare_nizam = swap(vec![nizam], others.clone());
        assert_eq!(sold(&s, Kind::DeployExhaust), vec![spare_nizam.clone()]);
        assert_eq!(asked(&mut s, FavorStep::Decision(Kind::DeployExhaust)), Some(0));
        let before = s.clone();
        s.step(spare_nizam);
        assert_eq!(s.ready_units(1), vec![nizam]);
        assert_eq!((s.ctx.cur, s.ctx.amounts.clone(), s.ctx.used_other), (2, vec![0], 1));
        assert_eq!(asked(&mut s, FavorStep::Decision(Kind::DeployExhaust)), Some(0));
        s.step(swap(others, vec![nizam]));
        assert_eq!(s.ready_units(1), before.ready_units(1));
        assert_eq!((s.ctx.cur, s.ctx.amounts.len(), s.ctx.used_other), (2, 0, 1));
        assert_eq!(s.cubes[0], 0);
        s.do_deploy_exhaust(Action::Roll);
        assert_eq!(s.ctx.units, vec![], "a later trade pays the writers listed there");
    }

    #[test]
    fn like_pieces_make_only_one_exchange() {
        let mut s = favors_in(Kind::DeployExhaust, 1, BEAR); // needs 3 dice
        s.ctx.target = MADRAS;
        s.armies[1].officers = vec![(0, false), (0, false), (1, false)];
        s.armies[1].regiments = 2;
        let (mine, theirs) = (Unit::Officer(0), Unit::Officer(1));
        for unit in [mine, Unit::Regiment, mine] {
            s.do_deploy_exhaust(Action::Exhaust(unit));
        }
        let swap = |ready, exhaust| {
            buy(PaidFavor::Exchange { ready: vec![ready], exhaust: vec![exhaust] }, 1)
        };
        let mut offers = sold(&s, Kind::DeployExhaust);
        offers.sort_by_key(|a| format!("{a:?}"));
        let regiment = Unit::Regiment;
        let different = [swap(mine, theirs), swap(mine, regiment), swap(regiment, theirs)];
        assert_eq!(offers, different, "never a piece for a like one");

        let (rajput_prince, sikhs) = (5, 6); // worth 3 and 2 pieces
        let mut s = favors_in(Kind::DeployExhaust, 0, BEAR); // needs 3 dice
        s.ctx.target = BOMBAY;
        (s.ally_active[rajput_prince], s.ally_active[sikhs]) = (1, 1);
        s.armies[0].regiments = 5;
        s.armies[0].officers = vec![(0, false)];
        s.do_deploy_exhaust(Action::Exhaust(Unit::Ally(rajput_prince as u8)));
        let offers = sold(&s, Kind::DeployExhaust);
        // three regiments, two and the officer, or the Sikhs and either
        assert_eq!(offers.len(), 4);
        assert!(offers.iter().all(|a| matches!(a, Action::BuyFavor { cubes: 3, .. })));
    }

    #[test]
    fn players_change_the_dice_the_crown_needs_to_trade() {
        let mut s = favors_in(Kind::TradeDeclare, 1, STAG); // 3 dice, and up to 3 more
        s.offices[Office::President(1).ix()].holder = s.crown;
        s.company_ships[1] = 2; // two ships reach a non-home order under the ship-count rule
        for (pounds, cubes, offers) in [
            (2, 4, vec![LESS_DICE]),
            (1, 1, vec![]), // 2 more would do it
            (3, 1, vec![MORE_DICE, LESS_DICE]),
        ] {
            s.treasury[Office::President(1).ix()] = pounds;
            s.cubes[0] = cubes;
            assert_eq!(sold(&s, Kind::TradeDeclare), offers, "£{pounds}");
        }
        s.ctx.list = vec![HYDERABAD as u32];
        assert_eq!(sold(&s, Kind::TradeDeclare), vec![], "asked once, before the first region");
    }

    #[test]
    fn players_pay_for_the_crown_to_place_their_writer_instead_of_another() {
        let mut s = favors_in(Kind::TradePlace, 1, BULL);
        s.ctx.cards.clear();
        s.writers[1] = vec![0, 1, 2];
        let order = data().home_port(MADRAS).unwrap() as u8;
        let mine = |owner| vec![choose(Action::Place { owner, order }, 1)];
        assert_eq!(sold(&s, Kind::TradePlace), mine(0), "instead of the Crown's");
        s.writers[1] = vec![0, 1];
        assert_eq!(sold(&s, Kind::TradePlace), vec![], "the Button holder's is placed anyway");
        let place = FavorStep::Decision(Kind::TradePlace);
        assert_eq!(asked(&mut s, place), Some(1), "instead of the Button holder's");
        assert_eq!(s.legal_actions()[..1], mine(1));
    }

    #[test]
    fn players_change_the_dice_the_crown_needs_to_trade_in_china() {
        let mut s = favors_in(Kind::ChinaTrade, 1, LION);
        s.company_ships[CHINA as usize] = 2;
        assert_eq!(sold(&s, Kind::ChinaTrade), vec![MORE_DICE]);
        s.climate = PEACOCK;
        assert_eq!(sold(&s, Kind::ChinaTrade), vec![LESS_DICE]);
    }

    #[test]
    fn players_add_or_remove_dividends_before_the_first() {
        let more = |cubes| buy(PaidFavor::MoreDividends, cubes);
        let less = |cubes| buy(PaidFavor::LessDividends, cubes);
        let mut s = bare(Kind::Dividends);
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        s.climate = BEAR; // one, then more while £6 stay
        let shares = s.total_shares() as i32;
        s.balance = 2 * shares;
        assert_eq!(sold(&s, Kind::Dividends), vec![more(2), less(1)]);
        s.ctx.tried = vec![(0, more(2))];
        assert_eq!(s.crown_dividend_goal(), 2);
        assert_eq!(sold(&s, Kind::Dividends), vec![less(1)], "all the Balance can pay");
        s.ctx.tried = vec![(0, less(1))];
        assert_eq!(s.crown_choices(&[]), vec![Action::Done], "not even one");
        assert_eq!(sold(&s, Kind::Dividends), vec![more(2)]);
        s.climate = STAG;
        s.ctx.tried.clear();
        assert_eq!(sold(&s, Kind::Dividends), vec![more(1), less(2)]);
        s.do_dividends(Action::Dividend);
        assert_eq!(sold(&s, Kind::Dividends), vec![]);
    }

    #[test]
    fn a_crown_prime_minister_is_paid_to_stop_or_draw_again() {
        let mut s = bare(Kind::ChooseLaw);
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        let laws = ["calico_acts", "ship_subsidy", "tenure_limits", "inclosure_acts"]
            .map(|law| data().law_ix(law) as u8);
        s.law_deck = vec![laws[3]];
        let takes_the_second = data().ai_cards.iter().position(|card| card.splay == 1);
        s.ai_face = takes_the_second.map(|card| card as u8);
        for (drawn, other) in [
            (1, Some(Action::Select(laws[0]))),
            (2, Some(Action::DrawLaw)),
            (3, None),
        ] {
            s.vote.drawn = laws[..drawn].to_vec();
            let offers: Vec<Action> = other.map(|a| choose(a, 2)).into_iter().collect();
            assert_eq!(sold(&s, Kind::ChooseLaw), offers, "{drawn} drawn");
        }
    }

    #[test]
    fn a_crown_prime_minister_is_paid_to_take_the_other_policy() {
        let mut s = bare(Kind::NewPm);
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        s.vote.policy = Some(3);
        s.vote.law = Some(data().law_ix("calico_acts") as u8);
        for kind in [Kind::NewPm, Kind::PickPolicy] {
            let own = s.crown_policy(kind);
            let other = Action::Policy((own == [Action::Policy(0)]) as u8);
            assert_eq!(sold(&s, kind), vec![choose(other, 4)]);
        }
    }

    /// Seat 1's firm, with 2 of its 5 shares the Crown's.
    fn firms_at(kind: Kind) -> State {
        let mut s = bare(kind);
        s.cubes = vec![4, 4, 4];
        s.button = Some(0);
        s.deregulated = true;
        s.firms[1] = Some(Firm {
            shares: vec![1, 1, 1, 2, 2],
            value: 1,
            london: 0,
            india: 0,
            ships: vec![],
            dividend: None,
            strategy: None,
            initiative: None,
            has_traded: false,
        });
        s
    }

    #[test]
    fn only_the_button_holder_may_buy_consent_to_a_takeover_for_the_crowns_firm_shares() {
        let mut s = firms_at(Kind::FirmConsent);
        let consent = FavorStep::Decision(Kind::FirmConsent);
        s.firm_prop = Some((Action::Takeover { manager: 1 }, 0));
        assert_eq!(asked(&mut s, consent), None, "2 of 5 shares do not decide");
        s.firms[1].as_mut().unwrap().shares = vec![0, 1, 1, 2, 2];
        s.favors_skipped = vec![0];
        assert_eq!(asked(&mut s, consent), Some(0), "asked even after a skip");
        assert_eq!(s.legal_actions(), vec![buy(PaidFavor::Consent, 2), Action::Done]);
        s.ctx.offer = None;
        s.firm_yes = 2;
        assert_eq!(asked(&mut s, consent), None, "passes without the Crown");
        s.firm_yes = 0;
        s.ctx.offer = None;
        s.button = Some(1);
        assert_eq!(asked(&mut s, consent), None);
    }

    #[test]
    fn each_bought_investment_uses_a_company_share_and_needs_no_further_consent() {
        let mut s = firms_at(Kind::FirmsAct);
        s.climate = BULL;
        s.court = vec![2, 2, 2, 0];
        s.firms[1].as_mut().unwrap().shares = vec![1, 1, 1];
        for invested in 1..=2 {
            let all_players_passed = Ctx {
                k: 2,
                tried: s.ctx.tried.clone(),
                ..Ctx::default()
            };
            play_from(&mut s, Phase::Firms, all_players_passed);
            assert_eq!(s.decision.seat, Some(1));
            s = s.apply(1, &buy(PaidFavor::Invest, 2)).unwrap();
            assert_eq!(s.manager_of(1).unwrap().shares.len(), 3 + invested);
            assert_eq!(s.court.len(), 4 - invested);
        }
    }

    #[test]
    fn a_manager_pays_for_an_emergency_investment_but_keeps_the_most_shares() {
        let mut s = firms_at(Kind::FirmEmergency);
        let another = Firm { shares: vec![0, 0], ..s.firms[1].clone().unwrap() };
        s.firms[0] = Some(another); // not the one in need
        s.ctx.list = vec![1];
        s.court = vec![0, 0, 2]; // no Crown majority
        let invest = buy(PaidFavor::Invest, 4);
        let emergency = FavorStep::Decision(Kind::FirmEmergency);
        assert_eq!(asked(&mut s, emergency), Some(1));
        assert_eq!(s.legal_actions(), vec![invest.clone(), Action::Done, Action::SkipFavors]);
        s.step(invest);
        assert_eq!(s.manager_of(1).unwrap().shares, vec![1, 1, 1, 2, 2, 2]);
        assert_eq!((s.court.clone(), s.cubes.clone()), (vec![0, 0], vec![4, 0, 8]));
        s.cubes = vec![4, 4, 4];
        s.ws_owner[0] = s.crown;
        assert_eq!(asked(&mut s, emergency), None, "a fourth Crown share would be the most");
        s.firms[1].as_mut().unwrap().shares.push(1);
        assert_eq!(asked(&mut s, emergency), Some(1), "with a workshop now");
        s.firms[1].as_mut().unwrap().shares = vec![1, 1, 1, 1, 1, 2, 2, 2, 2, 2];
        assert_eq!(asked(&mut s, emergency), Some(1), "a full firm gives no share");
    }

    #[test]
    fn hiring_trades_give_or_take_company_shares_and_cash_by_climate() {
        let mut s = bare(Kind::Hire);
        s.phase = Phase::Hiring;
        s.ctx = Ctx::default();
        s.cubes = vec![6, 2, 4];
        s.climate = STAG;
        s.court = vec![0, 2, 2];
        assert_eq!(s.trade_cubes(0, Trade::GiveShare), Some(-3));
        assert_eq!(s.trade_cubes(0, Trade::TakeShare), Some(-4));
        assert_eq!(s.trade_cubes(1, Trade::TakeShare), None, "only 2 cubes");
        assert_eq!(s.trade_cubes(0, Trade::Pound), Some(1), "a Crown majority");
        s.climate = BULL;
        assert_eq!(s.trade_cubes(0, Trade::GiveShare), Some(2));
        s.ctx.only = Some(Office::China);
        assert_eq!(s.trade_cubes(0, Trade::GiveShare), None, "in Operation");
        s.phase = Phase::Firms;
        assert_eq!(s.trade_cubes(0, Trade::GiveShare), None);
    }

    #[test]
    fn a_share_counted_in_the_election_cannot_be_traded_with_the_crown() {
        let mut s = bare(Kind::ChairmanSupport);
        s.phase = Phase::Hiring;
        s.climate = STAG;
        s.cubes = vec![6, 6, 0];
        s.court = vec![0, 2, 2];
        let trades = |s: &State| [Trade::GiveShare, Trade::TakeShare].map(|t| s.trade_cubes(0, t));
        s.ctx = Ctx {
            k: 10,
            i: 1,
            list: vec![0, 2],
            ..Ctx::default()
        };
        assert_eq!(trades(&s), [None, Some(-4)], "seat 0 has declared");
        s.ctx.list = vec![2, 0];
        assert_eq!(trades(&s), [Some(-3), None], "the Crown has declared");
    }

    fn crown_notes(s: &State, from: usize) -> Vec<serde_json::Value> {
        s.log[from..]
            .iter()
            .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
            .filter(|v| v.get("note").and_then(|n| n.as_str()) == Some("crownDecision"))
            .collect()
    }

    #[test]
    fn crown_retire_two_pound_card_eligibility_uses_current_prestige_ranking() {
        let retire0 =
            |prize| Action::Retire { prize, from: RetireFrom::Pensioner, letters: false };
        let mut s = bare(Kind::Retire);
        s.pm = s.crown.unwrap();
        s.ring = vec![2, 0, 1];
        s.display = vec![10];
        s.players[2].cash = 3;
        s.discount_left = vec![0; 3];
        s.prizes = Default::default();
        s.ws_owner = [None; WORKSHOPS];
        s.lux_owner = [None; LUXURIES];
        s.retired_count[0] = 1;
        s.retired_cost[0] = 2;
        let legal = [Action::Done, retire0(0)];
        assert_eq!(s.crown_choices(&legal), vec![retire0(0)], "Crown ahead in PM order gets a card");
        s.config.version = Some(17);
        assert_eq!(s.crown_choices(&legal), vec![Action::Done], "legacy shortcut denied it");

        let mut t = bare(Kind::Retire);
        t.pm = 0;
        t.ring = vec![0, 1, 2];
        t.display = vec![10];
        t.players[2].cash = 3;
        t.discount_left = vec![0; 3];
        t.prizes = Default::default();
        t.ws_owner = [None; WORKSHOPS];
        t.lux_owner = [None; LUXURIES];
        t.retired_count[1] = 1;
        t.retired_cost[1] = 2;
        assert_eq!(t.crown_choices(&legal), vec![Action::Done], "behind seat 1, no card");
    }

    fn bombay_trade_state(ships: u8, treasury: u32) -> State {
        let mut s = crown_at(Kind::TradeDeclare);
        s.phase = Phase::Operation;
        s.ctx = Ctx::default();
        s.ctx.i = 4; // Bombay Presidency
        s.climate = BULL;
        s.treasury = Default::default();
        s.treasury[Office::President(0).ix()] = treasury;
        s.company_ships = [ships, 0, 0, 0];
        s.extra_ships = [0; ZONES];
        for sh in s.ships.iter_mut() {
            sh.loc = ShipLoc::Yard;
        }
        s.sy_owner = [None; SHIPYARDS];
        for o in s.orders.iter_mut() {
            o.closed = false;
            o.writer = None;
            o.filled = 0;
        }
        s
    }

    #[test]
    fn connected_route_value_respects_adjacency_and_half_filled_orders() {
        let mut s = bombay_trade_state(3, 10);
        assert_eq!(s.route_value(0, &[DELHI as u32]), 10, "BOM-H4 + BOM-A3 + DEL-B3");
        s.config.version = Some(17);
        assert_eq!(s.route_value(0, &[DELHI as u32]), 14, "legacy ignored connections");
    }

    #[test]
    fn trade_declaration_looks_ahead_over_region_subsets() {
        let mut s = bombay_trade_state(4, 4);
        let legal = s.legal_trade_declare();
        assert!(legal.contains(&Action::Region(MYSORE)));
        assert_eq!(
            s.crown_trade_declare(&legal),
            vec![Action::Region(MYSORE)],
            "look-ahead chooses Mysore to reach Hyderabad (20 vs 19)"
        );
        s.ctx.list.push(MYSORE as u32);
        let legal = s.legal_trade_declare();
        assert_eq!(
            s.crown_trade_declare(&legal),
            vec![Action::Region(HYDERABAD)],
            "then Hyderabad"
        );
        s.ctx.list.push(HYDERABAD as u32);
        let legal = s.legal_trade_declare();
        assert_eq!(s.crown_trade_declare(&legal), vec![Action::Yes]);

        let mut old = bombay_trade_state(4, 4);
        old.config.version = Some(17);
        let legal_old = old.legal_trade_declare();
        assert_ne!(
            old.crown_trade_declare(&legal_old),
            vec![Action::Region(MYSORE)],
            "legacy greedy missed it"
        );
    }

    #[test]
    fn crown_fills_the_highest_value_complete_route() {
        for (pres, declared, expected, legacy) in [
            (0, vec![MYSORE as u32, HYDERABAD as u32], 20, 13),
            (2, vec![MARATHA as u32, HYDERABAD as u32], 20, 17),
        ] {
            for version in [18, 19] {
                let mut s = bombay_trade_state(4, 4);
                s.config.version = Some(version);
                s.ctx.i = 4 + pres;
                s.company_ships = [4; ZONES];
                s.ctx.list = declared.clone();
                s.ctx.k = 4;
                s.writers[pres as usize] = vec![s.crown.unwrap(); 4];
                let start = s.balance;
                assert_eq!(s.route_value(pres as u8, &declared), expected);
                while s.ctx.k > 0 {
                    let choice = s.crown_place_writer(&s.legal_trade_place());
                    assert_eq!(choice.len(), 1);
                    s.do_place(choice[0].clone());
                }
                assert_eq!(s.balance - start, if version == 19 { expected } else { legacy } as i32);
            }
        }
    }

    #[test]
    fn button_holder_selects_the_crown_crisis_pieces_in_solo_and_two_player() {
        for players in [1, 2] {
            let mut s = State::new(Config { players, seed: 5, ..Config::default() }).unwrap();
            s.phase = Phase::Events;
            s.button = Some(players - 1);
            s.regions[BOMBAY as usize].ctrl = Some(0);
            s.ally_active = [0; 7];
            s.armies[0].commander = s.crown;
            s.armies[0].regiments = 1;
            s.armies[0].exhausted_regiments = 0;
            s.armies[0].officers = vec![(0, false), (s.crown.unwrap(), false)];
            let atk = crate::events::Atk {
                region: BOMBAY, strength: 2, attacker: None, tower: None,
            };
            let backup = s.clone();
            s.attack_company(atk, &mut [false; REGIONS]);
            let q = s.defence_ask.as_ref().unwrap();
            assert_eq!((q.seat, q.army, q.need), (players - 1, Some(0), 2));
            assert_eq!(s.legal_defence_choice(), vec![
                Action::Exhaust(Unit::Officer(0)),
                Action::Exhaust(Unit::Officer(s.crown.unwrap())),
                Action::Exhaust(Unit::Regiment),
            ]);
            s.do_defence_choice(Action::Exhaust(Unit::Officer(0)));
            let answers = s.defence_answers.clone();
            s = backup.clone();
            s.defence_answers = answers;
            s.attack_company(atk, &mut [false; REGIONS]);
            assert_eq!(s.defence_ask.as_ref().unwrap().need, 1);
            assert_eq!(s.defence_ask.as_ref().unwrap().selected, vec![Unit::Officer(0)]);
            s.do_defence_choice(Action::Exhaust(Unit::Officer(s.crown.unwrap())));
            let answers = s.defence_answers.clone();
            s = backup.clone();
            s.defence_answers = answers;
            let trophies = s.players[s.crown.unwrap() as usize].trophies;
            assert!(!s.attack_company(atk, &mut [false; REGIONS]));
            assert!(s.defence_ask.is_none());
            assert_eq!(s.armies[0].regiments, 1);
            assert!(s.armies[0].officers.iter().all(|o| o.1));
            assert_eq!(s.players[s.crown.unwrap() as usize].trophies, trophies + 1);

            let mut old = backup;
            old.config.version = Some(18);
            old.attack_company(atk, &mut [false; REGIONS]);
            assert!(old.defence_ask.is_none());
            assert_eq!(old.armies[0].regiments, 0);
        }
    }

    #[test]
    fn crown_crisis_choice_replays_the_event_tile_once() {
        let mut s = bare(Kind::DefenceChoice);
        s.phase = Phase::Events;
        s.ctx.flag = true;
        s.ctx.n = 1;
        s.bm_seen = vec![Phase::Events];
        s.button = Some(1);
        s.regions[BOMBAY as usize].ctrl = Some(0);
        s.regions[BOMBAY as usize].unrest = 0;
        s.ally_active = [0; 7];
        s.armies[0].commander = s.crown;
        s.armies[0].regiments = 1;
        s.armies[0].officers = vec![(0, false)];
        s.elephant = Elephant { tail: BOMBAY, head: None };
        let tile = data().tiles.iter().position(|t| t.event == "crisis" && t.modifier == Some(1)).unwrap() as u8;
        s.tile_stack = vec![tile];
        s.tile_discard.clear();
        let trophies = s.players[s.crown.unwrap() as usize].trophies;
        assert!(s.ph_events());
        assert_eq!((s.decision.kind, s.decision.seat), (Kind::DefenceChoice, Some(1)));
        assert_eq!(s.ctx.i, 0, "the board still shows the pre-tile snapshot");
        assert_eq!(s.armies[0].regiments, 1);
        assert!(!s.armies[0].officers[0].1);
        let s = s.apply(1, &Action::Exhaust(Unit::Officer(0))).unwrap();
        assert_eq!(s.armies[0].regiments, 1);
        assert!(s.armies[0].officers[0].1);
        assert_eq!(s.players[s.crown.unwrap() as usize].trophies, trophies + 1);
        assert_eq!(s.tile_discard.iter().filter(|&&t| t == tile).count(), 1);
        assert!(s.defence_ask.is_none() && s.defence_answers.is_empty());
    }

    #[test]
    fn crown_crisis_can_exhaust_an_alliance_instead_of_units() {
        let mut s = bare(Kind::DefenceChoice);
        s.phase = Phase::Events;
        s.button = Some(0);
        s.regions[BOMBAY as usize].ctrl = Some(0);
        s.ally_active = [0; 7];
        let ally = (0..7).find(|&i| s.ally_army(i) == 0).unwrap();
        s.ally_active[ally] = 1;
        s.armies[0].commander = s.crown;
        s.armies[0].regiments = 3;
        let atk = crate::events::Atk {
            region: BOMBAY, strength: data().allies[ally].strength as i32,
            attacker: None, tower: None,
        };
        let backup = s.clone();
        s.attack_company(atk, &mut [false; REGIONS]);
        let choice = Action::Exhaust(Unit::Ally(ally as u8));
        assert!(s.legal_defence_choice().contains(&choice));
        s.do_defence_choice(choice);
        let answers = s.defence_answers;
        let mut s = backup;
        s.defence_answers = answers;
        s.attack_company(atk, &mut [false; REGIONS]);
        assert!(s.defence_ask.is_none());
        assert_eq!((s.armies[0].regiments, s.ally_active[ally]), (3, 2));
    }

    #[test]
    fn legacy_defence_question_deserializes_without_piece_fields() {
        let q: DefQ = serde_json::from_str(r#"{"seat":0,"order":false,"options":[0,1]}"#).unwrap();
        assert_eq!((q.army, q.pieces, q.selected, q.need), (None, vec![], vec![], 0));
    }

    #[test]
    fn crown_presidency_order_uses_governorship_formation_order_in_v18() {
        let mut s = bare(Kind::PresOrder);
        s.gov_order = vec![MADRAS, MYSORE];
        let legal = vec![
            Action::Act(PresPos::Governor(MYSORE)),
            Action::Act(PresPos::Governor(MADRAS)),
            Action::Act(PresPos::Commander),
        ];
        assert_eq!(
            s.crown_choices(&legal),
            vec![Action::Act(PresPos::Governor(MADRAS))],
            "Madras formed first even though its region index is higher"
        );
        s.config.version = Some(17);
        assert_eq!(
            s.crown_choices(&legal),
            vec![Action::Act(PresPos::Governor(MYSORE))],
            "legacy kept legal/region order"
        );
    }

    #[test]
    fn famine_vote_plan_counts_window_tax_windows_in_v18() {
        let mut s = bare(Kind::Vote);
        let window_space = DIAL
            .iter()
            .position(|&(c, t, w)| c == 0 && w && t == TOK_SOCIAL)
            .unwrap();
        s.vote.policy = Some(window_space);
        s.lux_owner = [None; LUXURIES];
        s.lux_owner[0] = Some(0); // player 0: one luxury tax item + one window
        s.prizes = Default::default();
        s.prizes[2].push(s.crown.unwrap()); // Crown: two windows, no social tax item
        let law = data().law_ix("relief_demanded_for_indian_famine") as u8;
        assert!(!s.crown_votes_for(law), "v18: Crown has most when windows count");
        s.config.version = Some(17);
        assert!(s.crown_votes_for(law), "legacy ignored window tax windows");
    }

    #[test]
    fn automatic_crown_choices_log_structured_crown_decision_notes() {
        // Retire
        let mut s = bare(Kind::Retire);
        let crown = s.crown.unwrap();
        s.pensioners.push(crown);
        s.players[crown as usize].cash = 10;
        s.discount_left[crown as usize] = 0;
        s.display = vec![10];
        let from = s.log.len();
        assert!(s.crown_decides());
        let notes = crown_notes(&s, from);
        assert!(
            notes.iter().any(|n| n["kind"] == "retire"
                && n["seat"] == serde_json::json!(crown)
                && n["action"].get("retire").is_some()),
            "{notes:?}"
        );

        // Prestige
        let mut p = crown_at(Kind::Prestige);
        p.display = vec![10, 11, 12];
        let from = p.log.len();
        assert!(p.crown_decides());
        let notes = crown_notes(&p, from);
        assert!(notes.iter().any(|n| n["kind"] == "prestige"), "{notes:?}");

        // Prestige facedown blackmail is redacted
        let mut b = crown_at(Kind::Prestige);
        b.display = vec![0];
        b.ai_face = Some(0);
        let from = b.log.len();
        assert!(b.crown_decides());
        let notes = crown_notes(&b, from);
        assert!(
            notes.iter().any(|n| n["kind"] == "prestige" && n["action"] == "takeBlackmail"),
            "{notes:?}"
        );

        // Policy
        let mut q = bare(Kind::PickPolicy);
        q.cubes = vec![0, 0, 0];
        q.vote.law = Some(data().law_ix("army_spending") as u8);
        q.dial = DIAL_START[0];
        let from = q.log.len();
        assert!(q.crown_decides());
        let notes = crown_notes(&q, from);
        assert!(notes.iter().any(|n| n["kind"] == "pickPolicy"), "{notes:?}");

        // Automatic allocation (Crown Chairman)
        let mut a = bare(Kind::ChairmanAllocate);
        a.cubes = vec![0, 0, 0];
        a.balance = 10;
        a.climate = BULL;
        a.treasury = Default::default();
        a.ctx = Ctx::default();
        let crown = a.crown.unwrap();
        a.offices[Office::Chairman.ix()].holder = Some(crown);
        let from = a.log.len();
        a.crown_allocate();
        let notes = crown_notes(&a, from);
        assert!(
            notes.iter().any(|n| n["kind"] == "chairmanAllocate"
                && n["action"].get("amount").is_some()),
            "{notes:?}"
        );
    }
}
