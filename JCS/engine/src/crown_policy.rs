//! The Crown Handbook: what the Crown chooses at each decision.
//!
//! Each policy narrows the legal actions to the Crown's choice. One action left: the Crown takes
//! it. Several left: they are tied, and the Player Button holder picks one. None: the handbook
//! has no rule for this decision, and the Button holder picks freely.

use crate::action::{Action, CandFrom, FamAct, Kind, Office, RetireFrom};
use crate::crown::{BEAR, LION, PEACOCK};
use crate::data::*;
use crate::state::*;

/// Keep the options with the highest `key`.
fn best<K: Ord>(options: Vec<Action>, key: impl Fn(&Action) -> K) -> Vec<Action> {
    let Some(top) = options.iter().map(&key).max() else { return options };
    options.into_iter().filter(|a| key(a) == top).collect()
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
            // Handbook p.2: "If any card requires permission or consent from the Crown, they will
            // not give it" and "If any card says the Crown 'may' do something, they will not."
            // Its blackmail stays facedown, and it never calls the Vote to Deregulate.
            HireConsent | HirePromise | HirePreference | DebtConsent | AllyApprove
            | OversightConsent | TaxCollectors | TaxCollectorsConsent | CoalitionConsent
            | LondonPromise | BonusPromise | BlackmailWindow | BlackmailCancel | DeregCall => refuse,
            // ...but they always consent to dissolving and merging firms (handbook p.3)
            FirmConsent => match self.firm_prop {
                Some((Action::Merge { .. } | Action::Dissolve { .. }, _)) => vec![Action::Yes],
                _ => vec![Action::No],
            },
            // Out of pieces: keep the piece already taken from the cheapest prize
            TakePiece => vec![Action::FromPrize(self.pending_take[0].1)],
            Retire => self.crown_retire(legal),
            Prestige => self.crown_prestige(legal),
            FamilyPick => self.crown_family_pick(legal),
            FamilyBuy => self.crown_family_buy(legal),
            // "they will attempt to take the most recently passed extra action"
            FamilyExtra => vec![Action::Yes],
            FirmsAct => self.crown_firms_act(legal),
            Hire => self.crown_hire(legal),
            // the Crown backs itself; it wins with a majority, or an equality as former Chairman
            ChairmanSupport | ChairmanPick => vec![Action::Seat(self.actor())],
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
        // shortcut: "earns a card" counts the seats already retired this season, not where the
        // Crown will rank in the prestige order; upgrade if Crown £2 retirements look wrong
        let earns_card = self.retired_count[crown] == 0
            && self.retired_count.iter().filter(|&&n| n > 0).count() < self.display.len();
        let allowed = |a: &&Action| match **a {
            Action::Retire { prize, from, letters: false } => {
                let cost = PRIZES[prize as usize].0.saturating_sub(self.discount_left[crown]);
                match from {
                    RetireFrom::Pensioner => cost <= budget && (prize > 0 || earns_card),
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

    /// Handbook "Prestige Cards": the card at the AI card's shaded position, else the next card
    /// to the right, wrapping around (taken cards close up, so that is the same index or 0).
    fn crown_prestige(&self, legal: &[Action]) -> Vec<Action> {
        let slot = self.ai_splay();
        let card = self.display[if slot < self.display.len() { slot } else { 0 }];
        let take = Action::TakeCard(card);
        vec![if legal.contains(&take) { take } else { Action::DiscardCard(card) }]
    }

    // ------------------------------------------------------------ Family

    /// Handbook "Family Actions": the first viable action of the climate's chart.
    fn crown_family_pick(&self, legal: &[Action]) -> Vec<Action> {
        FAMILY_CHART[self.climate as usize]
            .iter()
            .map(|&act| Action::Family(act))
            .find(|a| legal.contains(a))
            .into_iter()
            .collect()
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

    /// Handbook "Investing in a Firm": in the lion, bear and peacock climates, once all players
    /// have finished, one investment if the Crown holds a majority of Company shares, with
    /// Company shares, then workshops, never taking a majority of the firm. 2P: the Button
    /// holder's firm first.
    fn crown_firms_act(&self, legal: &[Action]) -> Vec<Action> {
        let crown = self.actor();
        let wants = matches!(self.climate, LION | BEAR | PEACOCK);
        let others_passed = self.ctx.k as usize + 1 >= self.n() as usize;
        let invested =
            self.ctx.tried.iter().any(|(s, a)| *s == crown && matches!(a, Action::Invest { .. }));
        let majority = 2 * self.shares_of(crown) > self.total_shares();
        let may_invest = wants && others_passed && majority && !invested;
        if !may_invest {
            return vec![Action::Done];
        }
        let button = self.button.unwrap();
        let other = (0..self.n()).find(|&s| s != crown && s != button).unwrap();
        for manager in [button, other] {
            let Some(firm) = self.manager_of(manager) else { continue };
            let mine = firm.shares.iter().filter(|&&s| s == crown).count();
            if 2 * (mine + 1) > firm.shares.len() + 1 {
                continue;
            }
            // Company shares come first among the sources; workshops are interchangeable.
            let invest = |a: &&Action| matches!(a, Action::Invest { manager: m, .. } if *m == manager);
            if let Some(a) = legal.iter().find(invest) {
                return vec![a.clone()];
            }
        }
        vec![Action::Done]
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::action::Decision;
    use crate::crown::{BEAR, LION};

    /// A 2-player game past the setup draft, at a Crown decision of `kind`.
    fn crown_at(kind: Kind) -> State {
        let config = Config { players: 2, scenario: Scenario::S1710, seed: 5, ..Config::default() };
        let mut s = State::new(config).unwrap();
        while s.phase == Phase::Setup {
            let a = s.legal_actions()[0].clone();
            s = s.apply(s.decision.seat.unwrap(), &a).unwrap();
        }
        s.decision = Decision { seat: s.crown, kind, proxy: None };
        // AI card 1 faceup on itself: black arrow Bombay, white arrow Bengal
        s.ai_face = Some(0);
        s.ai_deck = vec![0];
        s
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
}
