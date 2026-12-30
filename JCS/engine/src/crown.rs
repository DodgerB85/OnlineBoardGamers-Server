//! The Crown: the automated third family of a 2-player game
//! (rulebook "Playing with One or Two" and the Crown Handbook).

use crate::action::{
    Action, Decision, Ent, GovernResult, Kind, Office, PaidFavor, Piece, Trade, Unit,
};
use crate::data::*;
use crate::state::*;
use serde::{Deserialize, Serialize};

/// Crown climates used by the handbook policies (CLIMATES indexes).
pub const BULL: u8 = 0;
pub const STAG: u8 = 1;
pub const LION: u8 = 2;
pub const BEAR: u8 = 3;
pub const PEACOCK: u8 = 4;

/// Promise cubes in the game.
const CUBES: u8 = 12;

/// A Crown Handbook favor the engine makes by itself: a blue box, where the Crown gives cubes to
/// the player who helps it, or a dark red box, which a player must pay.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Favor {
    /// p.3: forming a private firm (dark box).
    PrivateFirm,
    /// p.3: a player whose majority, or pick as former Chairman, elects the Crown Chairman.
    ElectCrown,
    /// p.3: hiring a Crown family member over a non-Crown one.
    HireCrown,
    /// p.3 [2P]: both players are candidates and consent to the Crown's Nepotism.
    CrownNepotism,
    /// p.4: being Chairman (dark box).
    Chairman,
    /// p.4 Chairman: £3/£4/£5 (by climate) allocated to a Crown office. p.7 Governor General:
    /// money to a Crown office. p.10 Governor: Tax into a Crown Presidency (once per turn each).
    MoneyToCrown,
    /// p.6 Director of Trade: an order opened in a Crown Presidency's home region that has a
    /// Crown writer.
    EnvoyOrder,
    /// p.6 Director of Trade: afterwards, no Presidency has 2 more ships or writers than another.
    EvenPresidencies,
    /// p.7, p.8, p.10: a ship into a Crown Presidency's sea zone, or China under a Crown
    /// Superintendent (Manager of Shipping only).
    ShipToCrown,
    /// p.7, p.10: a regiment into a Crown Presidency's Army (a Governor: once per turn each).
    RegimentToCrown,
    /// p.8: fitting a Crown ship.
    FitCrownShip,
    /// p.8: the Crown fits a player's ship (its owner pays).
    FitPlayerShip,
    /// p.9: Military Affairs appoints the Crown Commander (dark box).
    CrownCommander,
    /// p.11: the President consents to a Crown Commander's Local Alliance.
    CrownAlliance,
    /// p.11: a successful Deploy in a non-Company region using Crown officers.
    DeployCrownOfficers,
    /// p.11: a successful Deploy in a Company region of a Crown Presidency that has a Crown writer.
    DeployCrownRegion,
    /// p.13: a President places a Crown writer on an order (dark box).
    CrownWriter,
    /// p.14: firm dividends pay the Crown's shares at least as much as anyone else's.
    FirmDividends,
    /// p.15 [SOLO]: writers in a Crown Presidency with none returning from an order there this
    /// refresh (+1 promise cube).
    UpkeepWriters,
}

impl Favor {
    /// The printed cubes in each climate (bull, stag, lion, bear, peacock): gained when positive,
    /// paid when negative; 0 where the box has no favor.
    fn cubes(self) -> [i8; 5] {
        use Favor::*;
        match self {
            PrivateFirm => [-3; 5],
            Chairman | FitPlayerShip => [-1; 5],
            ElectCrown => [3; 5],
            EnvoyOrder | EvenPresidencies | DeployCrownRegion => [1, 1, 1, 0, 0],
            DeployCrownOfficers => [0, 0, 1, 1, 1],
            _ => [1; 5],
        }
    }
}

/// Where players may buy Crown Handbook favors: a moment of a phase, or a decision the Crown is
/// about to make.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FavorStep {
    /// p.2: "At the start of this phase (before retirements)".
    LondonSeason,
    /// p.2: "Once the Crown has completed their retirements".
    CrownRetired,
    /// p.2: the Prestige Cards step, once the cards are taken.
    Prestige,
    /// p.5: before the Crown Chairman allocates the Company Balance.
    Allocate,
    /// The Crown's decision of this kind.
    Decision(Kind),
}

/// The favors on offer at one step: the players still to ask, in order, and the player who
/// bought the Crown's hiring decision.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Offer {
    pub step: FavorStep,
    pub ask: Vec<u8>,
    pub decider: Option<u8>,
}

impl FavorStep {
    /// The Crown's answer to something the buyer has just proposed: asked even after a skip.
    fn is_consent(self) -> bool {
        matches!(
            self,
            Self::Decision(
                Kind::HireConsent | Kind::FirmConsent | Kind::DebtConsent | Kind::AllyApprove
            )
        )
    }
}

/// Each `legal` choice that is not the Crown's `own`, with its price.
fn instead_of(
    own: &[Action],
    legal: &[Action],
    price: impl Fn(&Action) -> u8,
) -> Vec<(PaidFavor, u8)> {
    let others = legal.iter().filter(|a| !own.contains(a));
    others
        .map(|a| (PaidFavor::Choose(Box::new(a.clone())), price(a)))
        .collect()
}

/// Each different one of `units`, with every set of `others` that counts as many pieces.
fn same_value(units: &[Unit], others: &[Unit]) -> Vec<(Unit, Vec<Unit>)> {
    let mut different = units.to_vec();
    different.dedup();
    let mut v = vec![];
    for unit in different {
        let mut sets = units_worth(others, unit.value());
        sets.retain(|set| !set.contains(&unit));
        v.extend(sets.into_iter().map(|set| (unit, set)));
    }
    v
}

/// Every different set of `units` that counts as exactly `value` pieces.
fn units_worth(units: &[Unit], value: u32) -> Vec<Vec<Unit>> {
    let Some((&first, rest)) = units.split_first() else {
        return if value == 0 { vec![vec![]] } else { vec![] };
    };
    let mut sets = units_worth(rest, value);
    if let Some(left) = value.checked_sub(first.value()) {
        for others in units_worth(rest, left) {
            let set = [vec![first], others].concat();
            if !sets.contains(&set) {
                sets.push(set);
            }
        }
    }
    sets
}

impl State {
    /// The Crown answers its own decision by the handbook (crown_policy.rs), once players have
    /// bought the favors they want (`offer_favors`). When its options are tied, or the handbook
    /// has no rule, the Player Button holder answers in its place ("Clarifications for the
    /// Crown": the player holding the Button may make a free choice).
    /// Returns true when the Crown answered.
    pub(crate) fn crown_decides(&mut self) -> bool {
        let kind = self.decision.kind;
        let step = FavorStep::Decision(kind);
        if self.offer_favors(step) {
            return false;
        }
        // handbook p.3 "Make a hiring decision for the Crown": the buyer picks from every
        // candidate, again after a refused pick; ph_hiring ends the offer at the next office
        let offer = self.ctx.offer.as_ref().filter(|o| o.step == step);
        if let Some(buyer) = offer.and_then(|o| o.decider) {
            self.decision = Decision {
                seat: Some(buyer),
                kind,
                proxy: self.crown,
            };
            return false;
        }
        let legal = self.legal_actions();
        let mut choices = self.crown_choices(&legal);
        if kind == Kind::ChairmanDebt {
            // the bought advances above the 3 free ones: the Crown asks the shareholders for each
            self.ctx.cur = self.crown_debt_asked().saturating_sub(3);
        }
        // the favors bought for this decision are spent
        self.ctx.offer.take_if(|o| o.step == step);
        choices.retain(|a| legal.contains(a));
        let button_used = self.keep_button_holders(&mut choices);
        if choices.is_empty() {
            choices = legal;
        }
        // the handbook's "choose randomly" uses the game's dice, not the Button holder
        if choices.len() > 1 && matches!(self.decision.kind, Kind::OldIdeas | Kind::Impeach) {
            let pick = (self.rand() % choices.len() as u64) as usize;
            choices = vec![choices.swap_remove(pick)];
        }
        if choices.len() == 1 {
            let kind = self.decision.kind;
            let answer = choices.remove(0);
            if matches!(answer, Action::Invest { .. } | Action::BuyAlly(_) | Action::Roll) {
                // remembered for the phase: one investment, one alliance, and whether it deployed
                self.ctx.tried.push((self.crown.unwrap(), answer.clone()));
            }
            if button_used {
                self.pass_button();
            }
            self.note_crown_decision(kind, &answer);
            self.step(answer);
            return true;
        }
        self.decision = Decision {
            seat: self.button,
            kind: self.decision.kind,
            proxy: self.crown,
        };
        self.crown_tie = choices;
        false
    }

    /// Handbook "Climate Shift", after the law is chosen: 6 dice against Company Standing.
    /// Successes shift the climate right (toward peacock), failures left.
    pub(crate) fn shift_climate(&mut self) {
        let standing = self.standing as u32;
        let successes = self.roll_check(6, "climate").successes;
        let failures = 6 - successes;
        // each shift happens "if able", so the climate stops at either end
        let shifts = [
            (successes >= standing, 1),
            (successes > standing, 1),
            (failures <= standing, -1),
            (failures < standing, -1),
        ];
        for (shift, step) in shifts {
            if shift {
                let climate = self.climate as i32 + step;
                self.climate = climate.clamp(BULL as i32, PEACOCK as i32) as u8;
            }
        }
    }

    /// Handbook "Royal Privilege": what the Crown cannot pay comes from the Company Balance,
    /// with emergency loans if the Balance is short (this may cause Company failure).
    pub(crate) fn royal_privilege(&mut self, cost: u32) {
        let crown = self.crown.unwrap() as usize;
        let short = cost.saturating_sub(self.players[crown].cash);
        if short == 0 {
            return;
        }
        if self.balance >= short as i32 {
            self.balance -= short as i32;
        } else if self.rules_v15()
            && self.chairman() == Some(self.crown.unwrap())
            && self.law_on("royal_protection")
        {
            // Handbook p.15: as Chairman, discard Royal Protection instead of taking loans.
            let law = data().law_ix("royal_protection") as u8;
            self.passed.retain(|&x| x != law);
            self.law_discard.push(law);
            self.balance = 0;
        } else {
            self.take_loans(short as i32);
        }
        self.players[crown].cash += short;
    }

    /// Rulebook "Player Button": "each time the Crown must decide between the two players, they
    /// will select the player holding the Player Button", who then passes it. When the Crown's
    /// equally good `options` pick out both players, keeps the holder's and returns true.
    pub(crate) fn keep_button_holders(&self, options: &mut Vec<Action>) -> bool {
        let Some(holder) = self.button else { return false };
        let picks = |a: &Action| self.option_player(a);
        let holder_picked = options.iter().any(|a| picks(a) == Some(holder));
        let other_picked = options.iter().any(|a| picks(a).is_some_and(|s| s != holder));
        if !(holder_picked && other_picked) {
            return false;
        }
        options.retain(|a| picks(a) == Some(holder));
        true
    }

    /// The player (never the Crown) whose piece or position a Crown option picks out.
    fn option_player(&self, a: &Action) -> Option<u8> {
        use Kind::*;
        let seat = match (self.decision.kind, a) {
            (_, Action::FitShip { owner: s, .. } | Action::Place { owner: s, .. }) => *s,
            (_, Action::Invest { manager: s, .. } | Action::Appoint { seat: s, .. }) => *s,
            (_, Action::Hire { from }) => from.owner,
            (FirmClash, Action::Seat(s)) => *s,
            (_, Action::Exhaust(Unit::Officer(s))) => *s,
            (_, Action::Move { piece: Piece::Writer(s) | Piece::Officer(s), .. }) => *s,
            (_, Action::Move { piece: Piece::Ship(i), .. }) | (WarShips, Action::Card(i)) => {
                self.sy_owner[*i as usize]?
            }
            (BoardOfControl, Action::Office(o)) => self.holder(*o)?,
            (BoardOfControl | MilitaryOversight, Action::Army(p)) => {
                self.armies[*p as usize].commander?
            }
            _ => return None,
        };
        (Some(seat) != self.crown && seat < self.n()).then_some(seat)
    }

    /// The Player Button passes to the other player: after the Crown selects its holder, or the
    /// holder answers for the Crown.
    pub(crate) fn pass_button(&mut self) {
        let crown = self.crown.unwrap();
        let Some(holder) = self.button else {
            self.button = (0..self.n()).find(|&s| s != crown);
            return;
        };
        // Solo: no other player holds the Button, so it stays with the soloist.
        if let Some(next) = (0..self.n()).find(|&s| s != crown && s != holder) {
            self.button = Some(next);
        }
    }

    // ------------------------------------------------------------ paid favors

    /// Before the Crown acts at a handbook `step`, each player may buy its favors ("Favors are
    /// only available during the resolution of the indicated phase or step"): the Button holder
    /// first. A buyer goes on until they pass, then the other player may answer. A player who
    /// could buy nothing is not asked, unless it is their only chance to trade before a vote.
    /// Returns true while a player is choosing.
    pub(crate) fn offer_favors(&mut self, step: FavorStep) -> bool {
        if self.crown.is_none() || self.ending.is_some() {
            return false;
        }
        let offer = match &self.ctx.offer {
            Some(o) if o.step == step => o.clone(),
            _ => Offer {
                step,
                ask: self.both_players(self.button),
                decider: None,
            },
        };
        let can_act = |&s: &u8| {
            (step.is_consent() || !self.favors_skipped.contains(&s))
                && (!self.paid_favors(step, s).is_empty() || self.trades_first(step, s))
        };
        let Some(seat) = offer.ask.iter().copied().find(can_act) else {
            return false;
        };
        self.ctx.offer = Some(offer);
        self.decide(seat, Kind::CrownFavor);
        true
    }

    /// `seat` could make a Hiring trade, and has not had the chance: the Crown is the first voter
    /// of the election that opens the phase.
    fn trades_first(&self, step: FavorStep, seat: u8) -> bool {
        step == FavorStep::Decision(Kind::ChairmanSupport)
            && self.ctx.i == 0
            && [
                Trade::Pound,
                Trade::GiveShare,
                Trade::GiveImmatureShare,
                Trade::TakeShare,
                Trade::TakeImmatureShare,
            ]
                .into_iter()
                .any(|trade| self.trade_cubes(seat, trade).is_some())
    }

    /// The favors bought since the phase or office began, in order, with their buyers.
    pub(crate) fn bought(&self) -> impl Iterator<Item = (u8, &PaidFavor)> {
        self.ctx.tried.iter().filter_map(|(seat, a)| match a {
            Action::BuyFavor { favor, .. } => Some((*seat, favor)),
            _ => None,
        })
    }

    pub(crate) fn times_bought(&self, favor: &PaidFavor) -> u32 {
        self.bought().filter(|(_, f)| *f == favor).count() as u32
    }

    /// The players who paid for one of the Crown Commander's Local Alliances (handbook p.11).
    pub(crate) fn alliance_payers(&self) -> impl Iterator<Item = u8> {
        self.bought()
            .filter(|(_, favor)| matches!(favor, PaidFavor::Choose(_) | PaidFavor::AnotherAlly(_)))
            .map(|(seat, _)| seat)
    }

    /// The two players, `first` before the other.
    fn both_players(&self, first: Option<u8>) -> Vec<u8> {
        let mut seats: Vec<u8> = self.player_seats().collect();
        seats.sort_by_key(|&s| Some(s) != first);
        seats
    }

    pub(crate) fn legal_crown_favor(&self) -> Vec<Action> {
        let step = self.ctx.offer.as_ref().expect("favors on offer").step;
        let mut v = self.paid_favors(step, self.actor());
        v.push(Action::Done);
        if !step.is_consent() {
            v.push(Action::SkipFavors);
        }
        v
    }

    /// The favors `seat` may buy at `step`: only where they change what the Crown does, and
    /// only those it can pay in full ("you may never perform a favor you cannot fully pay").
    fn paid_favors(&self, step: FavorStep, seat: u8) -> Vec<Action> {
        use PaidFavor::*;
        let crown = self.crown.unwrap();
        let crown_cash = self.players[crown as usize].cash > 0;
        let mut v: Vec<(PaidFavor, u8)> = vec![];
        match step {
            FavorStep::LondonSeason if crown_cash => v.push((TakeCash, 2)),
            FavorStep::CrownRetired if crown_cash => v.push((TakeCash, 1)),
            FavorStep::Prestige => {
                for item in self.ents(crown) {
                    if let Ent::Prestige(card) = item {
                        v.push((TakePrestige(card), 5));
                    }
                }
                if !self.crown_blackmail(seat).is_empty() {
                    v.push((TakeBlackmail, 4));
                }
            }
            // the Company treasuries; a Governor General uses the Director of Trade's
            FavorStep::Allocate => {
                let most = self.balance.clamp(0, 3) as u8;
                for &ix in self.allocation_offices() {
                    let office = Office::from_ix(ix);
                    v.extend((1..=most).map(|amount| (Allocate { office, amount }, 1)));
                }
            }
            FavorStep::Decision(kind) => v = self.decision_favors(kind, seat),
            _ => {}
        }
        v.into_iter()
            .filter(|&(_, cubes)| self.cubes[seat as usize] >= cubes)
            .map(|(favor, cubes)| Action::BuyFavor { favor, cubes })
            .collect()
    }

    /// The favors that change the Crown's decision of `kind` for `seat`, with their cubes.
    fn decision_favors(&self, kind: Kind, seat: u8) -> Vec<(PaidFavor, u8)> {
        use PaidFavor::*;
        let by_climate = |cubes: [u8; 5]| cubes[self.climate as usize];
        let bribe = if self.deregulated { 12 } else { 3 };
        let candidate = self.court.contains(&seat);
        let majority = self.total_shares() / 2 + 1;
        let crown_shares = self.shares_of(self.crown.unwrap());
        match kind {
            // p.3: the Crown elects itself with a majority, or an equality as former Chairman
            Kind::ChairmanSupport if candidate && crown_shares >= majority => {
                vec![(Bribe, bribe)]
            }
            Kind::ChairmanPick if candidate && 2 * crown_shares >= self.total_shares() => {
                vec![(Bribe, bribe)]
            }
            // an equality elects the former Chairman's pick: the Crown is bribed then (ChairmanPick)
            Kind::ChairmanSupport
                if 2 * crown_shares == self.total_shares()
                    && Some(self.chair_seat()) == self.crown =>
            {
                vec![]
            }
            // p.3 [2P]: without a majority, 1 for each of its shares that supports the buyer
            // [2P ONLY] support for a candidate when the Crown lacks a majority
            Kind::ChairmanSupport if candidate && self.player_seats().count() > 1 => {
                let won = self.ctx.amounts.iter().any(|&support| support >= majority);
                let left = if won { 0 } else { crown_shares - self.ctx.cur };
                (1..=left as u8).map(|shares| (Support, shares)).collect()
            }
            Kind::Hire if self.legal_hire().len() > 1 => vec![(Hire, 3)],
            Kind::HireConsent if self.ctx.cand.is_some_and(|c| c.owner == seat) => {
                vec![(Consent, 2)]
            }
            Kind::FirmConsent => match &self.firm_prop {
                Some((_, by)) if *by != seat => vec![],
                // the Crown is asked as the ship's owner
                Some((Action::FirmShip { .. } | Action::Buyback { .. }, _)) => vec![(Consent, 2)],
                // [2P] only for the Button holder; X = the Crown's shares in the firm
                Some((Action::Takeover { manager }, _))
                    if self.player_seats().count() > 1 && self.button == Some(seat) =>
                {
                    let firm = self.manager_of(*manager).unwrap();
                    let held = |seat| firm.shares.iter().filter(|&&s| Some(s) == seat).count();
                    // the Crown is asked last: sold only when its shares decide the takeover
                    let (yes, crown) = (self.firm_yes as usize + held(Some(seat)), held(self.crown));
                    if 2 * yes <= firm.shares.len() && 2 * (yes + crown) > firm.shares.len() {
                        vec![(Consent, crown as u8)]
                    } else {
                        vec![]
                    }
                }
                _ => vec![],
            },
            // p.4: a climate price for the first advance above the 3 free ones, then 1 for each
            // Crown share the majority still lacks (the Crown is asked last)
            Kind::DebtConsent if self.chairman() == Some(seat) => {
                let missing = majority.saturating_sub(self.ctx.k);
                let cubes = if self.ctx.pool == 3 {
                    by_climate([1, 2, 3, 4, 6])
                } else {
                    missing as u8
                };
                let decisive = (1..=crown_shares).contains(&missing);
                if decisive {
                    vec![(Consent, cubes)]
                } else {
                    vec![]
                }
            }
            Kind::FirmsAct => {
                if matches!(self.climate, BULL | STAG)
                    && self.crown_investment(seat).is_some()
                {
                    vec![(Invest, 2)]
                } else if self.is_solo()
                    && matches!(self.climate, LION | BEAR | PEACOCK)
                    && !self.ctx.tried.iter().any(|(_, a)| matches!(a, Action::Invest { .. }))
                {
                    self.player_seats()
                        .find_map(|m| {
                            let firm = self.manager_of(m)?;
                            self.crown_investment(m).map(|_| (DenyInvestment, firm.value))
                        })
                        .into_iter()
                        .collect()
                } else {
                    vec![]
                }
            }
            Kind::ChairmanDebt => {
                let asked = self.crown_debt_asked();
                let most = (DEBT_MAX - self.debt) as u32;
                let mut v = vec![];
                if asked < most {
                    v.push((MoreDebt, by_climate([1, 1, 2, 2, 3])));
                }
                if asked > 0 && self.climate != PEACOCK {
                    v.push((LessDebt, by_climate([2, 2, 2, 1, 0])));
                }
                v
            }
            // p.6: any amount, "and optionally skip additional Special Envoy actions": free for
            // a player who already paid for an amount this turn
            Kind::Envoy => {
                let paid = self.bought().any(|(s, favor)| {
                    s == seat && matches!(favor, Choose(a) if matches!(**a, Action::Amount(_)))
                });
                instead_of(&self.crown_envoy(), &self.legal_envoy(), |a| match a {
                    Action::Done if paid => 0,
                    _ => by_climate([2, 2, 1, 1, 1]),
                })
            }
            Kind::EnvoyChoose => {
                let legal = self.legal_envoy_choose();
                instead_of(&self.crown_envoy_order(&legal), &legal, |a| match a {
                    Action::Office(_) => 3, // trade with China
                    _ => 1,
                })
            }
            Kind::EnvoyMove | Kind::MilitaryMove => self.transfer_favors(kind),
            Kind::GovernSpend | Kind::ChinaTrade => self.dice_favors(kind, seat),
            // one result for every region, so only before the first
            Kind::GovernChoose if self.ctx.k == 0 => {
                use GovernResult::*;
                let legal = self.legal_govern_choose();
                let possible = |r| !self.crown_govern_choose(r, &legal).is_empty();
                [Tax, Ships, Regiments]
                    .into_iter()
                    .filter(|&r| r != self.crown_govern_result() && possible(r))
                    .map(|r| (Govern(r), 2))
                    .collect()
            }
            Kind::Shipping => self.shipping_favors(seat),
            Kind::MilitaryAssign => {
                let own = self.crown_assign_officer();
                instead_of(&own, &self.legal_military_assign(), |_| 1)
            }
            // p.10: the position that acts next
            Kind::PresOrder => {
                let legal = self.legal_pres_order();
                instead_of(&self.crown_pres_order(&legal), &legal, |_| 1)
            }
            Kind::Administer => {
                let mut v = self.dice_favors(kind, seat);
                // "take no Administer actions" is all or nothing
                if self.ctx.pool == self.governor_pool(self.ctx.target) {
                    v.extend(instead_of(&self.crown_administer(), &[Action::Done], |_| 3));
                }
                v
            }
            Kind::AdministerChoose => {
                let mut results = self.legal_administer_choose();
                results.retain(|a| !matches!(a, Action::Tax { .. }) || *a == self.crown_tax());
                instead_of(&self.crown_administer_choose(&results), &results, |_| 2)
            }
            // p.11: free in the other climates, where the Crown agrees (`crown_choices`)
            Kind::AllyApprove
                if matches!(self.climate, BULL | STAG | LION)
                    && self.armies[self.pres_in_progress() as usize].commander == Some(seat) =>
            {
                vec![(Consent, by_climate([2, 2, 1, 0, 0]))]
            }
            Kind::AllyBuy => self.ally_favors(),
            Kind::DeployTarget => self.deploy_favors(seat),
            Kind::DeployExhaust => self.exchange_favors(),
            // one purchase for the whole attempt: before the first region is declared
            Kind::TradeDeclare if self.ctx.list.is_empty() => self.dice_favors(kind, seat),
            // p.13: on the order the Crown fills next
            Kind::TradePlace => {
                let legal = self.legal_trade_place();
                let mut own = self.crown_place_writer(&legal);
                self.keep_button_holders(&mut own);
                let Some(&Action::Place { order, .. }) = own.first() else { return vec![] };
                let theirs = Action::Place { owner: seat, order };
                instead_of(&own, legal.contains(&theirs).then_some(theirs).as_slice(), |_| 1)
            }
            // p.14: before the first dividend
            Kind::Dividends if self.ctx.k == 0 => {
                let goal = self.crown_dividend_goal();
                let mut v = vec![];
                if goal < self.balance as u32 / self.total_shares() {
                    v.push((MoreDividends, by_climate([1, 1, 2, 2, 2])));
                }
                if goal > 0 {
                    v.push((LessDividends, by_climate([2, 2, 1, 1, 1])));
                }
                v
            }
            Kind::FirmEmergency
                if self.ctx.list[self.ctx.i] == seat as u32
                    && self.crown_emergency_investment(seat).is_some() =>
            {
                vec![(Invest, 4)]
            }
            // p.15: the law just drawn, or another one
            Kind::ChooseLaw => {
                let legal = self.legal_choose_law();
                let own = self.crown_choose_law(&legal);
                let last = Action::Select(*self.vote.drawn.last().unwrap());
                let other = [last, Action::DrawLaw].into_iter().filter(|a| legal.contains(a));
                instead_of(&own, &other.collect::<Vec<_>>(), |_| 2)
            }
            Kind::PickPolicy => {
                instead_of(&self.crown_policy(kind), &self.legal_pick_policy(), |_| 4)
            }
            Kind::NewPm => instead_of(&self.crown_policy(kind), &self.legal_new_pm(), |_| 4),
            _ => vec![],
        }
    }

    /// p.7, p.10, p.12 and p.13: one more or one less die before the Crown acts, while `seat` has
    /// the cubes to change what it does.
    fn dice_favors(&self, kind: Kind, seat: u8) -> Vec<(PaidFavor, u8)> {
        let usual = self.crown_dice_plan(kind);
        let matters = |favor: &PaidFavor| {
            let mut s = self.clone();
            (0..self.cubes[seat as usize]).any(|_| {
                let bought = Action::BuyFavor { favor: favor.clone(), cubes: 1 };
                s.ctx.tried.push((seat, bought));
                s.crown_dice_plan(kind) != usual
            })
        };
        let favors = [PaidFavor::MoreDice, PaidFavor::LessDice];
        favors.into_iter().filter(matters).map(|favor| (favor, 1)).collect()
    }

    /// p.11: while the Crown Commander has a Local Alliance to buy, a dearer (lion) or cheaper
    /// (bear, peacock) one instead, or none if the Crown is President; after that, additional ones.
    fn ally_favors(&self) -> Vec<(PaidFavor, u8)> {
        let climate = self.climate as usize;
        let legal = self.legal_ally_buy();
        let own = self.crown_ally_buy(&legal);
        let cost = |ally: u8| data().allies[ally as usize].cost;
        let Action::BuyAlly(pick) = own[0] else {
            let additional = |a: &Action| match *a {
                Action::BuyAlly(i) => Some((PaidFavor::AnotherAlly(i), [2, 2, 2, 1, 1][climate])),
                _ => None,
            };
            return legal.iter().filter_map(additional).collect();
        };
        let mut instead = legal.clone();
        instead.retain(|a| match *a {
            // its own is the cheapest (lion) or the dearest (bear, peacock)
            Action::BuyAlly(i) => cost(i) != cost(pick),
            _ => self.crown_presides(self.pres_in_progress()),
        });
        let mut v = instead_of(&own, &instead, |a| match a {
            Action::Done => [0, 0, 1, 2, 2][climate],
            _ => 1,
        });
        if self.rules_v15() {
            // Handbook p.11: one more Local Alliance of the buyer's choice, in addition to the
            // Crown's own purchase (costs -2 bull/stag/lion, -1 bear/peacock).
            let treasury = self.pres_treasury(self.pres_in_progress());
            for a in &legal {
                if let Action::BuyAlly(i) = a {
                    if *i != pick && treasury >= cost(pick) + cost(*i) {
                        v.push((PaidFavor::AnotherAlly(*i), [2, 2, 2, 1, 1][climate]));
                    }
                }
            }
        }
        v
    }

    /// p.12: once the Crown would stop, another Deploy; before that, the dice it needs, another
    /// region it can roll them against, or (bear, peacock) no second Deploy.
    fn deploy_favors(&self, seat: u8) -> Vec<(PaidFavor, u8)> {
        let legal = self.legal_deploy_target();
        if self.crown_deployed_enough() {
            let price = if self.climate == LION { 1 } else { 2 };
            let again = Action::BuyFavor { favor: PaidFavor::DeployAgain, cubes: price };
            let mut paid = self.clone();
            paid.ctx.tried.push((seat, again));
            paid.cubes[seat as usize] = self.cubes[seat as usize].saturating_sub(price);
            // the pieces left are often too few until `seat` also pays for less dice
            let deploys = paid.crown_region(&legal).is_some()
                || !paid.dice_favors(Kind::DeployTarget, seat).is_empty();
            return if deploys { vec![(PaidFavor::DeployAgain, price)] } else { vec![] };
        }
        let own = self.crown_deploy_target(&legal);
        let regions = self.crown_deploy_regions(&legal).into_iter().map(Action::Region);
        let mut v = self.dice_favors(Kind::DeployTarget, seat);
        v.extend(instead_of(&own, &regions.collect::<Vec<_>>(), |_| 2));
        if self.crown_deploys() > 0 && matches!(self.climate, BEAR | PEACOCK) {
            v.extend(instead_of(&own, &[Action::Done], |_| 1));
        }
        v
    }

    /// p.12, when the Crown is about to roll: exchange one exhausted piece for ready ones of the
    /// same value, or the reverse, for that many cubes. Larger exchanges are made of these.
    fn exchange_favors(&self) -> Vec<(PaidFavor, u8)> {
        if self.crown_deploy_exhaust(&self.legal_deploy_exhaust()) != [Action::Roll] {
            return vec![];
        }
        let mut exhausted = self.ctx.units.clone();
        exhausted.sort();
        let ready = self.ready_units(self.pres_in_progress());
        let mut v = vec![];
        for (one, set) in same_value(&exhausted, &ready) {
            v.push((PaidFavor::Exchange { ready: vec![one], exhaust: set }, one.value() as u8));
        }
        for (one, set) in same_value(&ready, &exhausted) {
            // one for one is in the list already
            if set.len() > 1 {
                v.push((PaidFavor::Exchange { ready: set, exhaust: vec![one] }, one.value() as u8));
            }
        }
        v
    }

    /// p.6 and p.9 "Transfers": prevent the Crown's next one, or pick one it would not make.
    /// Each uses up one of its two.
    fn transfer_favors(&self, kind: Kind) -> Vec<(PaidFavor, u8)> {
        let envoy = kind == Kind::EnvoyMove;
        let mut s = self.clone();
        let planned: Vec<Action> =
            (self.ctx.k..2).map_while(|_| s.crown_makes_transfer(kind)).collect();
        let mut moves = if envoy { self.legal_envoy_moves() } else { self.legal_military_moves() };
        // p.6 only: "Players may not undo a previous transfer"
        moves.retain(|m| !self.prevented(m) && !(envoy && self.undoes(m)));
        let choose = instead_of(&planned, &moves, |_| if envoy { 2 } else { 1 });
        let prevent = |m| (PaidFavor::Prevent(Box::new(m)), 1);
        planned.into_iter().take(1).map(prevent).chain(choose).collect()
    }

    /// p.8: the favors that change which ships the Crown fits, buys and leases, or where they go.
    fn shipping_favors(&self, seat: u8) -> Vec<(PaidFavor, u8)> {
        use PaidFavor::*;
        let after = |favor: Option<PaidFavor>| {
            let mut s = self.clone();
            let bought = favor.map(|favor| (seat, Action::BuyFavor { favor, cubes: 0 }));
            s.ctx.tried.extend(bought);
            s.crown_ships();
            s
        };
        let ships = |s: &State| (s.ships.map(|s| s.loc), s.company_ships, s.extra_ships);
        let usual = after(None);
        // ctx.k: the Company ships it buys
        let (now, most) = (usual.ctx.k, after(Some(CompanyShips(u8::MAX))).ctx.k);
        let another = [1, 1, 0, 2, 2][self.climate as usize];
        let price = |n: u32| match (self.climate, n) {
            (LION, _) => Some(3),
            (STAG, 0) => Some(2),
            (BEAR, 0) => Some(1),
            _ => n.checked_sub(now).map(|more| more as u8 * another),
        };
        let mut v = vec![(Fit, 1), (LeaveUnspent, 1)];
        v.extend((0..=most).filter_map(|n| Some((CompanyShips(n as u8), price(n)?))));
        v.extend(self.open_zones().map(|zone| (SendShip(zone), 1)));
        v.retain(|(favor, _)| ships(&after(Some(favor.clone()))) != ships(&usual));
        v
    }

    /// A player paid for the Crown not to make transfer `m`.
    pub(crate) fn prevented(&self, m: &Action) -> bool {
        self.times_bought(&PaidFavor::Prevent(Box::new(m.clone()))) > 0
    }

    /// Transfer `m` takes back one made this turn, by the Crown or for a player who paid.
    pub(crate) fn undoes(&self, m: &Action) -> bool {
        let Action::Move { piece, from, to } = *m else { return false };
        let back = Action::Move { piece, from: to, to: from };
        self.ctx.tried.contains(&(self.crown.unwrap(), back.clone()))
            || self.times_bought(&PaidFavor::Choose(Box::new(back))) > 0
    }

    /// The Crown's blackmail cards `seat` could hold.
    fn crown_blackmail(&self, seat: u8) -> Vec<u8> {
        let crown = self.crown.unwrap();
        (0..10u8)
            .filter(|&c| self.card_loc[c as usize] == CardLoc::Hand(crown))
            .filter(|&c| self.can_hold_card(seat, c))
            .collect()
    }

    /// Buy a favor (the cubes go to the Crown and it takes effect at once), or pass.
    pub(crate) fn do_crown_favor(&mut self, a: Action) {
        let seat = self.actor();
        let crown = self.crown.unwrap();
        let buyer_first = self.both_players(Some(seat));
        let rival = self.rival_for(seat, &a);
        let offer = self.ctx.offer.as_mut().unwrap();
        let Action::BuyFavor { favor, cubes } = a.clone() else {
            offer.ask.retain(|&s| s != seat);
            if a == Action::SkipFavors {
                self.favors_skipped.push(seat);
            }
            return;
        };
        offer.ask = buyer_first;
        let step = offer.step;
        let bought_ally = self.ctx.tried.iter().any(|(_, x)| match x {
            Action::BuyAlly(_) => true,
            Action::BuyFavor { favor: PaidFavor::AnotherAlly(_), .. } => true,
            Action::BuyFavor { favor: PaidFavor::Choose(a), .. } => {
                matches!(**a, Action::BuyAlly(_))
            }
            _ => false,
        });
        self.cubes[seat as usize] -= cubes;
        self.cubes[crown as usize] += cubes;
        self.ctx.tried.push((seat, a));
        match favor.clone() {
            PaidFavor::Choose(choice) => self.crown_answers(step, *choice),
            PaidFavor::Prevent(_) => {
                self.ctx.k += 1;
                self.ctx.offer = None;
            }
            PaidFavor::Hire => {
                offer.decider = Some(seat);
                offer.ask.clear();
            }
            PaidFavor::TakeCash => {
                self.players[crown as usize].cash -= 1;
                self.players[seat as usize].cash += 1;
            }
            PaidFavor::TakePrestige(card) => self.card_loc[card as usize] = CardLoc::Hand(seat),
            PaidFavor::TakeBlackmail => {
                // "You may not peek at blackmail cards held by the Crown"
                let cards = self.crown_blackmail(seat);
                let card = cards[(self.rand() % cards.len() as u64) as usize];
                self.card_loc[card as usize] = CardLoc::Hand(seat);
            }
            PaidFavor::Allocate { office, amount } => self.allocate(office.ix(), amount as u32),
            PaidFavor::Consent => self.crown_answers(step, Action::Yes),
            PaidFavor::AnotherAlly(ally) => {
                let default = if self.rules_v15() && !bought_ally {
                    self.default_ally_pick(&self.legal_ally_buy())
                } else {
                    None
                };
                if let Some(pick) = default.filter(|&pick| pick != ally) {
                    // Buy the Crown's own default first, then the extra one of the buyer's choice.
                    self.ctx.ally_queue = vec![ally];
                    self.crown_answers(step, Action::BuyAlly(pick));
                } else {
                    self.crown_answers(step, Action::BuyAlly(ally));
                }
            }
            PaidFavor::Exchange { ready, exhaust } => self.exchange_units(ready, exhaust),
            PaidFavor::DenyInvestment => self.crown_answers(step, Action::Done),
            PaidFavor::Invest if step == FavorStep::Decision(Kind::FirmEmergency) => {
                let investment = self.crown_emergency_investment(seat).unwrap();
                self.crown_answers(step, investment);
            }
            PaidFavor::Invest => {
                // nobody to ask: the manager agreed by paying for it
                self.firm_prop = Some((self.crown_investment(seat).unwrap(), crown));
                self.ctx.offer = None;
            }
            PaidFavor::Bribe => self.crown_answers(step, Action::Seat(seat)),
            PaidFavor::Support => {
                self.ctx.amounts[seat as usize] += cubes as u32;
                self.ctx.cur += cubes as u32;
            }
            // the others change what the Crown does once the players are done (`bought`)
            _ => {}
        }
        // rulebook "Player Button": both wanted a favor only one could have
        let decided = matches!(
            favor,
            PaidFavor::Hire | PaidFavor::Bribe | PaidFavor::Choose(_) | PaidFavor::Prevent(_)
        );
        if rival.is_some_and(|s| decided || !self.could_buy(step, s, &favor)) {
            self.pass_button();
        }
    }

    /// The other player, when the Button holder `seat` buys a favor of which there may be only
    /// one left, and that player could have bought it and has not passed.
    fn rival_for(&self, seat: u8, a: &Action) -> Option<u8> {
        use PaidFavor::*;
        let offer = self.ctx.offer.as_ref()?;
        let Action::BuyFavor { favor, .. } = a else { return None };
        let scarce = matches!(
            favor,
            TakeCash | TakePrestige(_) | TakeBlackmail | Bribe | Support | Hire
                | Choose(_) | Prevent(_) | Fit | SendShip(_) | AnotherAlly(_)
        );
        let waiting =
            |&s: &u8| s != seat && !self.favors_skipped.contains(&s) && self.could_buy(offer.step, s, favor);
        if !scarce || self.button != Some(seat) {
            return None;
        }
        offer.ask.iter().copied().find(waiting)
    }

    /// `seat` could buy `wanted`, or another answer to the same decision of the Crown's.
    fn could_buy(&self, step: FavorStep, seat: u8, wanted: &PaidFavor) -> bool {
        use PaidFavor::*;
        let answers = |f: &PaidFavor| matches!(f, Choose(_) | Prevent(_) | AnotherAlly(_));
        self.paid_favors(step, seat).iter().any(|a| match a {
            Action::BuyFavor { favor, .. } => {
                favor == wanted || (answers(favor) && answers(wanted))
            }
            _ => false,
        })
    }

    /// The Crown gives its answer, or the one a player paid for, which spends the offer.
    pub(crate) fn crown_answers(&mut self, step: FavorStep, a: Action) {
        let FavorStep::Decision(kind) = step else {
            unreachable!("a Crown decision")
        };
        self.ctx.offer = None;
        self.decision = Decision {
            seat: self.crown,
            kind,
            proxy: None,
        };
        self.note_crown_decision(kind, &a);
        self.step(a);
    }

    /// v18: record a structured note for an automatic (or bought) Crown decision. Trivial
    /// yes/no/done answers are skipped; facedown blackmail card IDs are redacted.
    pub(crate) fn note_crown_decision(&mut self, kind: Kind, action: &Action) {
        if !self.rules_v18() {
            return;
        }
        let Some(crown) = self.crown else { return };
        if matches!(action, Action::Done | Action::Yes | Action::No | Action::Amount(0)) {
            return;
        }
        let action_json = match action {
            Action::TakeCard(c) if *c < 10 => serde_json::json!("takeBlackmail"),
            Action::DiscardCard(c) if *c < 10 => serde_json::json!("discardBlackmail"),
            _ => serde_json::to_value(action)
                .unwrap_or_else(|_| serde_json::json!(format!("{action:?}"))),
        };
        let kind_json = serde_json::to_value(kind)
            .unwrap_or_else(|_| serde_json::json!(format!("{kind:?}")));
        self.note(serde_json::json!({
            "note": "crownDecision",
            "kind": kind_json,
            "seat": crown,
            "action": action_json,
        }));
    }

    /// Rulebook "Setup" step 3: the promise cubes are divided equally.
    /// Hard and Expert: each player gives 2 of theirs to the Crown.
    pub(crate) fn divide_cubes(&mut self) {
        let crown = self.crown.unwrap();
        if self.is_solo() {
            let soloist = match self.config.difficulty {
                Difficulty::Hard | Difficulty::Expert => 2,
                Difficulty::Easy | Difficulty::Normal => CUBES / 2,
            };
            self.cubes[0] = soloist;
            self.cubes[crown as usize] = CUBES - soloist;
            return;
        }
        let per_player = match self.config.difficulty {
            Difficulty::Hard | Difficulty::Expert => CUBES / 3 - 2,
            Difficulty::Easy | Difficulty::Normal => CUBES / 3,
        };
        for seat in 0..self.n() {
            self.cubes[seat as usize] = per_player;
        }
        self.cubes[crown as usize] = CUBES - 2 * per_player;
    }

    /// `seat` makes an automatic favor `times` over: the cubes move at once, no question asked.
    /// Short of cubes, the payer gives all it has: the Crown pays "less promise cubes than are
    /// available" and a player pays a dark box "using as many as you have".
    pub(crate) fn favor(&mut self, seat: u8, favor: Favor, times: u8) {
        let Some(crown) = self.crown else { return };
        let printed = favor.cubes()[self.climate as usize] * times as i8;
        if seat == crown || printed == 0 {
            return;
        }
        let (from, to) = if printed > 0 {
            (crown, seat)
        } else {
            (seat, crown)
        };
        let moved = printed.unsigned_abs().min(self.cubes[from as usize]);
        if moved == 0 {
            return;
        }
        self.cubes[from as usize] -= moved;
        self.cubes[to as usize] += moved;
        let cubes = moved as i8 * printed.signum();
        let note =
            serde_json::json!({"note": "favor", "favor": favor, "seat": seat, "cubes": cubes});
        self.note(note);
    }

    /// v17 [SOLO] p.15: +1 cube when the soloist has writer(s) in a Crown Presidency but none
    /// of their writers is returning from filling an order in that Presidency this refresh.
    pub(crate) fn solo_upkeep_favor(&mut self) {
        if !self.is_solo() {
            return;
        }
        let Some(crown) = self.crown else { return };
        let seat = 0u8;
        let qualifies = (0..3u8).any(|p| {
            self.holder(Office::President(p)) == Some(crown)
                && self.writers[p as usize].contains(&seat)
                && !self
                    .orders
                    .iter()
                    .any(|o| o.writer == Some((seat, p)))
        });
        if qualifies {
            self.favor(seat, Favor::UpkeepWriters, 1);
        }
    }

    /// Rulebook "Setup" step 4 and "Before you Begin Play", once the setup cards are resolved.
    pub(crate) fn crown_begin_play(&mut self) {
        let crown = self.crown.unwrap();
        self.ring = self.crown_ring(crown);

        let mut deck: Vec<u8> = (0..data().ai_cards.len() as u8).collect();
        self.shuffle(&mut deck);
        self.ai_deck = deck;
        self.flip_ai_card();

        // the Button goes to the player the finger points at: left (clockwise) or right of the Crown
        // (in a solo game there is only one player, so it always goes to them)
        let toward = if self.ai_clockwise() { 1 } else { self.n() - 1 };
        self.button = Some(if self.is_solo() { 0 } else { self.cw(crown, toward) });
    }

    /// Seat order: the Crown sits last after whoever was Chairman during setup,
    /// or, if the Crown is Chairman, just before the player holding the next office in order.
    fn crown_ring(&self, crown: u8) -> Vec<u8> {
        let humans: Vec<u8> = (0..self.n()).filter(|&s| s != crown).collect();
        let first_human = match self.chairman() {
            Some(chair) if chair != crown => chair,
            _ => Office::all()
                .filter(|&o| o != Office::Chairman)
                .filter_map(|o| self.holder(o))
                .find(|&s| s != crown)
                .unwrap_or(humans[0]),
        };
        let mut ordered = vec![first_human];
        ordered.extend(humans.into_iter().filter(|&s| s != first_human));
        if self.chairman() == Some(crown) {
            let mut ring = vec![crown];
            ring.extend(ordered);
            ring
        } else {
            ordered.push(crown);
            ordered
        }
    }

    /// Reveal the next AI card and set the Crown's climate from its chart.
    pub(crate) fn flip_ai_card(&mut self) {
        let card = self.ai_deck.pop().expect("AI deck");
        self.ai_face = Some(card);
        // an empty deck is reshuffled from the cards not faceup
        if self.ai_deck.is_empty() {
            let mut deck: Vec<u8> = (0..data().ai_cards.len() as u8).filter(|&c| c != card).collect();
            self.shuffle(&mut deck);
            self.ai_deck = deck;
        }
        self.climate = self.climate_on(card);
    }

    /// The direction the faceup card's finger points at on the back of the deck's top card.
    pub fn ai_clockwise(&self) -> bool {
        let d = data();
        let face = &d.ai_cards[self.ai_face.unwrap() as usize];
        let top = &d.ai_cards[*self.ai_deck.last().unwrap() as usize];
        top.back_clockwise[face.finger]
    }

    /// The climate an AI card's chart gives for the game as it stands.
    fn climate_on(&self, card: u8) -> u8 {
        let c = &data().ai_cards[card as usize];
        let value = self.climate_value(&c.climate_title);
        let rows: Vec<&(u32, bool, u8)> = c
            .climate_rows
            .iter()
            .filter(|row| !row.1 || self.deregulated)
            .collect();
        // the last row the value reaches; below every row, the first
        rows.iter()
            .rev()
            .find(|row| value >= row.0)
            .unwrap_or(&rows[0])
            .2
    }

    fn climate_value(&self, title: &str) -> u32 {
        let crown = self.crown.unwrap();
        let count = |n: usize| n as u32;
        match title {
            "Company Expectations" => self.expectations(),
            "Presidencies with Control of a Region" => {
                count((0..3).filter(|&p| self.regions.iter().any(|r| r.ctrl == Some(p))).count())
            }
            "Company Debt" => self.debt as u32,
            "Seas with >=2 Ships" => count((0..CHINA).filter(|&z| self.ships_in_zone(z) >= 2).count()),
            "Total Company Shares" => self.total_shares(),
            "Crown Treasury" => self.players[crown as usize].cash,
            "Presidencies with >=2 Crown Writers" => {
                if self.rules_v18() {
                    count((0..3).filter(|&p| {
                        let p = p as usize;
                        let in_box =
                            self.writers[p].iter().filter(|&&s| s == crown).count();
                        let on_orders = self
                            .orders
                            .iter()
                            .filter(|o| o.writer == Some((crown, p as u8)))
                            .count();
                        in_box + on_orders >= 2
                    }).count())
                } else {
                    count(
                        self.writers
                            .iter()
                            .filter(|w| w.iter().filter(|&&s| s == crown).count() >= 2)
                            .count(),
                    )
                }
            }
            "Crown Commanders" => count(self.armies.iter().filter(|a| a.commander == Some(crown)).count()),
            // player ships off their shipyards (on the map or a firm's charter)
            "Fitted Ships" => count(self.ships.iter().filter(|s| s.loc != ShipLoc::Yard).count()),
            other => panic!("unknown AI climate chart {other}"),
        }
    }
}


#[cfg(test)]
mod v18_tests {
    use super::*;

    #[test]
    fn crown_writer_climate_counts_writers_on_orders_in_v18() {
        let mut s = State::new(Config {
            players: 2,
            scenario: Scenario::S1710,
            seed: 1,
            ..Config::default()
        })
        .unwrap();
        let crown = s.crown.unwrap();
        s.writers = Default::default();
        for o in s.orders.iter_mut() {
            o.writer = None;
        }
        s.writers[0].push(crown);
        assert_eq!(s.climate_value("Presidencies with >=2 Crown Writers"), 0);
        s.orders[0].writer = Some((crown, 0));
        assert_eq!(s.climate_value("Presidencies with >=2 Crown Writers"), 1);
        s.config.version = Some(17);
        assert_eq!(s.climate_value("Presidencies with >=2 Crown Writers"), 0);
    }

    #[test]
    fn seas_climate_counts_the_three_sea_zones_not_china() {
        let mut s = State::new(Config {
            players: 2,
            scenario: Scenario::S1710,
            seed: 1,
            ..Config::default()
        })
        .unwrap();
        s.sy_owner = [None; SHIPYARDS];
        s.company_ships = [0; ZONES];
        s.extra_ships = [0; ZONES];
        for sh in s.ships.iter_mut() {
            sh.loc = ShipLoc::Yard;
        }
        s.company_ships[CHINA as usize] = 2;
        assert_eq!(s.climate_value("Seas with >=2 Ships"), 0);
        s.company_ships[0] = 2;
        assert_eq!(s.climate_value("Seas with >=2 Ships"), 1);
    }
}
