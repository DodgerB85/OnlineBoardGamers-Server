//! Setup (rulebook "Setup"): scenario card, setup cards dealt per player count.

use crate::action::{Action, Decision, Kind, Office};
use crate::data::*;
use crate::state::*;
use serde_json::Value;

fn zone_ix(name: &str) -> u8 {
    match name {
        "West Indian" => 0,
        "South Indian" => 1,
        _ => 2,
    }
}

fn pres_ix(name: &str) -> u8 {
    PRES_NAMES
        .iter()
        .position(|p| *p == name)
        .expect("presidency") as u8
}

fn office_from_name(name: &str) -> Office {
    Office::all()
        .find(|o| o.name() == name)
        .unwrap_or_else(|| panic!("office {name}"))
}

impl Scenario {
    fn tag(self) -> &'static str {
        match self {
            Scenario::S1710 | Scenario::Long1710 => "1710",
            Scenario::S1758 => "1758",
            Scenario::S1813 => "1813",
        }
    }
    fn idx(self) -> usize {
        match self {
            Scenario::S1710 | Scenario::Long1710 => 0,
            Scenario::S1758 => 1,
            Scenario::S1813 => 2,
        }
    }
    /// First turn on the Turn track and the last turn of the scenario.
    fn turns(self) -> (u8, u8) {
        match self {
            Scenario::S1710 => (1, 5),
            Scenario::S1758 => (3, 7),
            Scenario::S1813 => (5, 8),
            Scenario::Long1710 => (1, 8),
        }
    }
}

struct Plan {
    towers: [(u8, Option<u8>); REGIONS],
    /// Region ids under Company control, with their presidency.
    ctrl: &'static [(u8, u8)],
    closed: &'static [&'static str],
    elephant: (u8, Option<u8>),
    standing: u8,
    debt: u8,
    treasury: u32,
    regiments: u8,
    passed: &'static [&'static str],
}

fn plan(s: Scenario) -> Plan {
    // flag Some(0): empire 0; the capital is Delhi where listed.
    match s.idx() {
        0 => Plan {
            towers: [
                (0, Some(0)),
                (1, Some(0)),
                (1, None),
                (1, None),
                (2, Some(0)),
                (1, None),
                (1, None),
                (1, None),
            ],
            ctrl: &[],
            closed: &[
                "PUN-1", "DEL-B", "DEL-C", "BOM-B", "MAR-B", "HYD-1", "MAD-A",
            ],
            elephant: (MARATHA, Some(DELHI)),
            standing: 4,
            debt: 0,
            treasury: 3,
            regiments: 1,
            passed: &["royal_protection"],
        },
        1 => Plan {
            towers: [
                (1, Some(0)),
                (1, Some(0)),
                (0, None),
                (2, None),
                (2, None),
                (1, None),
                (2, None),
                (1, None),
            ],
            ctrl: &[(BENGAL, 2)],
            closed: &[
                "PUN-1", "DEL-B", "DEL-C", "HYD-1", "MYS-B", "MAD-H", "MAD-A",
            ],
            // the Elephant on the Delhi/Bengal border facing Bengal (card art)
            elephant: (DELHI, Some(BENGAL)),
            standing: 5,
            debt: 3,
            treasury: 4,
            regiments: 1,
            passed: &["calico_acts"],
        },
        _ => Plan {
            towers: [
                (2, None),
                (1, None),
                (0, None),
                (0, None),
                (2, None),
                (1, None),
                (2, None),
                (0, None),
            ],
            ctrl: &[(BOMBAY, 0), (MADRAS, 1), (BENGAL, 2)],
            closed: &[
                "PUN-1", "DEL-B", "DEL-C", "BEN-A", "BEN-B", "MAR-B", "MAD-A",
            ],
            elephant: (MYSORE, Some(MADRAS)),
            standing: 4,
            debt: 0,
            treasury: 3,
            regiments: 2,
            passed: &["military_oversight", "calico_acts"],
        },
    }
}

impl State {
    pub fn new(config: Config) -> Result<State, Illegal> {
        config.validate()?;
        // the Crown sits after the humans: seat 1 in a solo game, seat 2 in a 2-player game
        let crown = match config.players {
            1 => Some(1),
            2 => Some(2),
            _ => None,
        };
        let n = config.players as usize + crown.is_some() as usize;
        let d = data();
        let p = plan(config.scenario);
        let (first, last) = config.scenario.turns();
        let blank_region = RegionS {
            tower: 0,
            dome: true,
            flag: None,
            ctrl: None,
            unrest: 0,
            loot_up: true,
            ship: false,
        };
        let legacy_skip = config.skips_madras_and_china(0);
        let mut s = State {
            version: RULES_VERSION,
            config,
            legacy_skip,
            applied: 0,
            rng: config.seed ^ 0x4A43_535F_454E_4749,
            turn: first,
            last_turn: last,
            turns_played: 0,
            phase: Phase::TurnStart,
            decision: Decision {
                seat: None,
                kind: Kind::Over,
                proxy: None,
            },
            ending: None,
            failed_pending: false,
            deregulated: config.scenario == Scenario::S1813,
            players: vec![Player::default(); n],
            ring: (0..n as u8).collect(),
            gov_order: vec![],
            crown,
            cubes: vec![0; n],
            button: None,
            ai_deck: vec![],
            ai_face: None,
            climate: 0,
            draft: None,
            crown_tie: vec![],
            offices: [OfficeS {
                in_play: false,
                holder: None,
                fatigue: 0,
            }; Office::COUNT],
            treasury: [0; Office::COUNT],
            balance: 5,
            debt: p.debt,
            standing: p.standing,
            court: vec![],
            exchange: [None; 5],
            immature: vec![0; n],
            share_vp: if config.scenario == Scenario::S1813 {
                2
            } else {
                1
            },
            regions: [blank_region; REGIONS],
            cap: [None; 3],
            orders: [OrderS::default(); ORDERS],
            elephant: Elephant {
                tail: p.elephant.0,
                head: p.elephant.1,
            },
            armies: Default::default(),
            ally_active: [0; 7],
            writers: Default::default(),
            training: vec![],
            pensioners: vec![],
            prizes: Default::default(),
            prison: vec![],
            sy_owner: [None; SHIPYARDS],
            ships: [Ship {
                loc: ShipLoc::Yard,
                fatigued: false,
            }; SHIPYARDS],
            company_ships: [0; ZONES],
            extra_ships: [0; ZONES],
            ws_owner: [None; WORKSHOPS],
            ws_invested: [false; WORKSHOPS],
            lux_owner: [None; LUXURIES],
            card_loc: [CardLoc::Deck; LONDON_CARDS],
            bm_counts: vec![],
            london_deck: vec![],
            display: vec![],
            law_deck: vec![],
            law_discard: vec![],
            passed: vec![],
            power_pos: [0, 1, 2, 3],
            dial: DIAL_START[config.scenario.idx()],
            pm: 0,
            opp_leader: None,
            chair_marker_seat: None,
            tile_stack: vec![],
            tile_discard: vec![],
            promises: (0..n as u8).map(|g| [g; 5]).collect(),
            removed_promises: vec![],
            favors_skipped: vec![],
            firms: vec![None; n],
            traded: [false; 3],
            governed: false,
            regions_lost: 0,
            loans_this_turn: 0,
            extra_used: vec![false; n],
            discount_left: vec![0; n],
            special_used: vec![false; n],
            boc_used: false,
            vote_locked: vec![],
            pending_roll: None,
            final_special_only: false,
            lost_governors: vec![],
            failure_card: None,
            bm_cursor: 0,
            bm_win: None,
            bm_card: None,
            bm_attempt: None,
            bm_cancel: 0,
            bm_family_done: false,
            bm_seen: vec![],
            dividend: None,
            stock_broker: None,
            stock_broker_denied: vec![],
            bonus_log: vec![],
            firm_prop: None,
            firm_round: None,
            firm_failed: vec![],
            planning: None,
            firm_ask: vec![],
            firm_yes: 0,
            merge_excess: None,
            merge_returns: vec![],
            merge_primary: None,
            pending_take: vec![],
            defence_ask: None,
            defence_answers: vec![],
            defence_cursor: 0,
            winner: None,
            score_log: vec![],
            power_log: vec![],
            retired_cost: vec![0; n],
            retired_count: vec![0; n],
            letters_active: vec![false; n],
            log: vec![],
            log_mark: 0,
            ctx: Ctx::default(),
            stack: vec![],
            vote: VoteS::default(),
        };
        for o in [
            Office::Chairman,
            Office::Trade,
            Office::Shipping,
            Office::Military,
        ] {
            s.offices[o.ix()].in_play = true;
        }
        for pr in 0..3 {
            s.offices[Office::President(pr).ix()].in_play = true;
        }
        // India
        for (r, &(tower, flag)) in p.towers.iter().enumerate() {
            s.regions[r].tower = tower;
            s.regions[r].flag = flag;
        }
        if flag_used(&p) {
            s.cap[0] = Some(DELHI);
        }
        for &(r, pr) in p.ctrl {
            let reg = &mut s.regions[r as usize];
            reg.tower = 0;
            reg.dome = false;
            reg.flag = None;
            reg.ctrl = Some(pr);
            reg.loot_up = false;
            if config.scenario == Scenario::S1758 {
                s.offices[Office::Governor(r).ix()].in_play = true;
            }
            if s.rules_v18() && !s.gov_order.contains(&r) {
                s.gov_order.push(r);
            }
        }
        for id in p.closed {
            let ix = d.orders.iter().position(|o| o.id == *id).expect("order");
            s.orders[ix].closed = true;
        }
        // Local alliances sit in their Army boxes, not yet purchased.
        for a in s.armies.iter_mut() {
            a.regiments = p.regiments;
        }
        for o in Office::all() {
            if matches!(
                o,
                Office::Trade | Office::Shipping | Office::President(_)
            ) || (config.legacy_treasury && o == Office::Military)
            {
                s.treasury[o.ix()] = p.treasury;
            }
        }
        for id in p.passed {
            s.passed.push(d.law_ix(id) as u8);
        }
        if config.scenario == Scenario::S1813 {
            s.offices[Office::Trade.ix()].in_play = false;
            s.offices[Office::GovernorGeneral.ix()].in_play = true;
            s.offices[Office::China.ix()].in_play = true;
            s.company_ships[0] = 1;
            s.company_ships[1] = 1;
            s.company_ships[2] = 1;
        }
        if config.scenario == Scenario::S1758 {
            s.company_ships[2] = 1;
        }
        // Event tiles
        let mut tiles: Vec<u8> = (0..d.tiles.len() as u8).collect();
        s.shuffle(&mut tiles);
        s.tile_stack = tiles;
        // Law deck: everything but the laws the scenario already passed and the Governor General in 1813.
        let mut laws: Vec<u8> = (0..d.laws.len() as u8)
            .filter(|&l| {
                let id = d.laws[l as usize].id.as_str();
                !s.passed.contains(&l)
                    && !(config.scenario == Scenario::S1813 && id == "governor_general")
            })
            .collect();
        s.shuffle(&mut laws);
        s.law_deck = laws;
        if s.crown.is_some() {
            s.divide_cubes();
            if s.is_solo() && !s.config.setup_draft {
                s.deal_solo_setup_cards();
                s.crown_begin_play();
                s.begin_play();
            } else {
                s.start_draft();
                s.advance();
            }
        } else if s.is_multi_draft() {
            s.start_multi_draft();
            s.advance();
        } else {
            s.deal_setup_cards();
            s.begin_play();
        }
        Ok(s)
    }

    fn begin_play(&mut self) {
        self.build_london_display();
        self.begin_turn();
    }

    fn build_london_display(&mut self) {
        let mut deck: Vec<u8> = (0..LONDON_CARDS as u8)
            .filter(|&c| self.card_loc[c as usize] == CardLoc::Deck)
            .collect();
        self.shuffle(&mut deck);
        self.london_deck = deck;
        self.refill_display();
    }

    pub(crate) fn refill_display(&mut self) {
        while self.display.len() < 3 {
            match self.london_deck.pop() {
                Some(c) => {
                    self.card_loc[c as usize] = CardLoc::Display;
                    self.display.push(c);
                }
                None => break,
            }
        }
    }

    fn take_shipyard(&mut self, seat: u8) -> Option<usize> {
        let i = (0..SHIPYARDS)
            .find(|&i| self.sy_owner[i].is_none() && self.ships[i].loc == ShipLoc::Yard)?;
        self.sy_owner[i] = Some(seat);
        Some(i)
    }

    /// The scenario's setup cards, shuffled, with the extra cards a 5-6 player game adds;
    /// and the extra cards left unused, also shuffled.
    fn shuffled_setup_cards(&mut self) -> (Vec<usize>, Vec<usize>) {
        let tag = self.config.scenario.tag();
        let mut main: Vec<usize> = vec![];
        let mut extra: Vec<usize> = vec![];
        for (i, c) in data().setup.iter().enumerate() {
            if c.scenario == tag {
                if c.extra { extra.push(i) } else { main.push(i) }
            }
        }
        self.shuffle(&mut extra);
        let more = match self.n() {
            5 => 3,
            6 => 6,
            _ => 0,
        };
        let unused = extra.split_off(more);
        main.extend(extra);
        self.shuffle(&mut main);
        (main, unused)
    }

    fn deal_setup_cards(&mut self) {
        let (main, _) = self.shuffled_setup_cards();
        let n = self.n() as usize;
        let dealt: Vec<(u8, usize)> = main
            .into_iter()
            .enumerate()
            .map(|(k, card)| ((k % n) as u8, card))
            .collect();
        self.apply_setup_cards(&dealt);
    }

    /// Solo random-deal variant: 4 setup cards to the soloist and 8 to the Crown.
    /// Expert still gives the Crown 3 unused setup extras.
    fn deal_solo_setup_cards(&mut self) {
        let (main, mut unused) = self.shuffled_setup_cards();
        let crown = self.crown.unwrap();
        let mut dealt = vec![];
        if self.config.difficulty == Difficulty::Expert {
            dealt.extend(unused.drain(..3).map(|card| (crown, card)));
        }
        for (k, card) in main.into_iter().enumerate() {
            let to = if k < 4 { 0 } else { crown };
            dealt.push((to, card));
        }
        self.apply_setup_cards(&dealt);
    }

    // ------------------------------------------------------------ Crown setup draft

    /// Rulebook "Finishing Setup as a Solo Player": 4 rounds of drawing 3, keeping 1 and giving
    /// 2 to the Crown. "Finishing Setup with Two Players": each player draws 3, keeps 2 and gives
    /// 1 to the Crown, twice.
    fn start_draft(&mut self) {
        let (pool, mut unused) = self.shuffled_setup_cards();
        let mut dealt = vec![];
        // Expert: the Crown also takes 3 extra setup cards
        // (shortcut: the rulebook doesn't say which; the scenario's unused extras are my reading)
        if self.config.difficulty == Difficulty::Expert {
            let crown = self.crown.unwrap();
            dealt.extend(unused.drain(..3).map(|card| (crown, card)));
        }
        self.draft = Some(Draft {
            pool,
            drawn: vec![],
            dealt,
            hands: vec![],
        });
        self.phase = Phase::Setup;
    }

    /// v17 Setup draft variant for 3-6 players: deal the normal setup cards into private hands,
    /// then each player picks one and passes the remainder to the player on their left
    /// (clockwise in the ring) until there are no cards left.
    fn start_multi_draft(&mut self) {
        let (main, _) = self.shuffled_setup_cards();
        let n = self.n() as usize;
        let mut hands = vec![vec![]; n];
        for (k, card) in main.into_iter().enumerate() {
            hands[k % n].push(card);
        }
        self.draft = Some(Draft {
            pool: vec![],
            drawn: vec![],
            dealt: vec![],
            hands,
        });
        self.phase = Phase::Setup;
    }

    pub(crate) fn ph_setup(&mut self) -> bool {
        if self.is_multi_draft() {
            let n = self.n() as usize;
            let done = self
                .draft
                .as_ref()
                .is_some_and(|d| d.hands.iter().all(Vec::is_empty));
            if done {
                let dealt = self.draft.take().unwrap().dealt;
                self.apply_setup_cards(&dealt);
                self.begin_play();
                return true;
            }
            let seat = (self.draft.as_ref().unwrap().dealt.len() % n) as u8;
            let hand = self.draft.as_ref().unwrap().hands[seat as usize].clone();
            self.draft.as_mut().unwrap().drawn = hand;
            self.decide(seat, Kind::SetupDraft);
            return true;
        }
        let solo = self.is_solo();
        let draft = self.draft.as_mut().unwrap();
        if draft.pool.is_empty() {
            let dealt = self.draft.take().unwrap().dealt;
            self.apply_setup_cards(&dealt);
            if self.crown.is_some() {
                self.crown_begin_play();
            }
            // begin_turn runs the game on to its first decision
            self.begin_play();
            return true;
        }
        // 2 players: seats 0 and 1 draw in turn; solo: seat 0 draws 4 times.
        let seat = if solo {
            0
        } else {
            (draft.dealt.iter().filter(|d| Some(d.0) != self.crown).count() / 2 % 2) as u8
        };
        let at = draft.pool.len() - 3;
        draft.drawn = draft.pool.split_off(at);
        self.decide(seat, Kind::SetupDraft);
        true
    }

    pub(crate) fn legal_setup_draft(&self) -> Vec<Action> {
        let draft = self.draft.as_ref().unwrap();
        draft.drawn.iter().map(|&c| Action::Card(c as u8)).collect()
    }

    /// 2 players: the card names the one given to the Crown (other two kept).
    /// Solo: the card names the one kept (other two given to the Crown).
    /// 3-6 player draft variant: the card names the one picked from the private hand.
    pub(crate) fn do_setup_draft(&mut self, a: Action) {
        let Action::Card(chosen) = a else { return };
        let seat = self.actor();
        if self.is_multi_draft() {
            let n = self.n() as usize;
            let next: Vec<usize> = (0..n).map(|s| self.cw(s as u8, 1) as usize).collect();
            let draft = self.draft.as_mut().unwrap();
            let hand = &mut draft.hands[seat as usize];
            if let Some(pos) = hand.iter().position(|&c| c == chosen as usize) {
                hand.remove(pos);
                draft.dealt.push((seat, chosen as usize));
            }
            draft.drawn.clear();
            if draft.dealt.len() % n == 0 {
                let old = std::mem::take(&mut draft.hands);
                let mut passed = vec![vec![]; n];
                for (from, cards) in old.into_iter().enumerate() {
                    passed[next[from]] = cards;
                }
                draft.hands = passed;
            }
            return;
        }
        let crown = self.crown.unwrap();
        let keep_chosen = self.is_solo();
        let chosen = chosen as usize;
        let draft = self.draft.as_mut().unwrap();
        for card in std::mem::take(&mut draft.drawn) {
            let to = if keep_chosen {
                if card == chosen { seat } else { crown }
            } else if card == chosen {
                crown
            } else {
                seat
            };
            draft.dealt.push((to, card));
        }
    }

    /// Resolve the dealt setup cards in order.
    fn apply_setup_cards(&mut self, dealt: &[(u8, usize)]) {
        let d = data();
        let mut blackmail: Vec<u8> = (0..10).collect();
        self.shuffle(&mut blackmail);
        for &(seat, ci) in dealt {
            let contents = d.setup[ci].contents.clone();
            // The Chairman's piece in the Chairman slot is itself a Company share.
            let chair = d.setup[ci].name == "Chairman";
            for item in &contents {
                if chair && item.get("company_share").is_some() {
                    continue;
                }
                self.apply_setup_item(seat, item, &mut blackmail);
            }
        }
        self.chair_marker_seat = self.chairman();
    }

    fn apply_setup_item(&mut self, seat: u8, item: &Value, blackmail: &mut Vec<u8>) {
        let obj = item.as_object().expect("setup item");
        // ship_placed carries sea_zone in the same object; its keys sort sea_zone first.
        if let Some(count) = obj.get("ship_placed").and_then(Value::as_u64) {
            if !self.config.legacy_setup {
                let zone = zone_ix(obj["sea_zone"].as_str().expect("ship sea zone"));
                for _ in 0..count {
                    if let Some(i) = self.take_shipyard(seat) {
                        self.ships[i].loc = ShipLoc::Zone(zone);
                    }
                }
            }
            return;
        }
        let (key, val) = obj.iter().next().expect("setup key");
        let num = val.as_u64().unwrap_or(0) as u32;
        match key.as_str() {
            "office" => {
                let name = val.as_str().unwrap();
                if name == "Prime Minister" {
                    self.pm = seat;
                } else {
                    let o = office_from_name(name);
                    self.offices[o.ix()].in_play = true;
                    self.offices[o.ix()].holder = Some(seat);
                }
            }
            "company_share" => {
                for _ in 0..num {
                    self.court.push(seat);
                }
            }
            "cash" => self.players[seat as usize].cash += num,
            "unfitted_ship" => {
                for _ in 0..num {
                    self.take_shipyard(seat);
                }
            }
            "random_blackmail" => {
                for _ in 0..num {
                    if let Some(c) = blackmail.pop() {
                        self.card_loc[c as usize] = CardLoc::Hand(seat);
                    }
                }
            }
            "commander" => {
                let army = pres_ix(val["army_of"].as_str().unwrap()) as usize;
                self.armies[army].commander = Some(seat);
                if let Some(p) = val["presidency"].as_str() {
                    self.writers[pres_ix(p) as usize].push(seat);
                }
            }
            "officer" => {
                let army = pres_ix(val["army_of"].as_str().unwrap()) as usize;
                self.armies[army].officers.push((seat, false));
            }
            "officer_in_training" => {
                for _ in 0..num {
                    self.training.push(seat);
                }
            }
            "luxury" => {
                for _ in 0..num {
                    if let Some(i) = (0..LUXURIES).find(|&i| self.lux_owner[i].is_none()) {
                        self.lux_owner[i] = Some(seat);
                        self.players[seat as usize].vp += 2;
                    }
                }
            }
            "workshop" => {
                for _ in 0..num {
                    if let Some(i) = (0..WORKSHOPS).find(|&i| self.ws_owner[i].is_none()) {
                        self.ws_owner[i] = Some(seat);
                    }
                }
            }
            "trophy" => self.players[seat as usize].trophies += num,
            // "2 Prize": one family member on the prize box printed with 2 VP.
            "prize" => {
                let slot = PRIZES
                    .iter()
                    .position(|p| p.3 == num as i32)
                    .expect("setup prize names a prize box by its VP");
                self.prizes[slot].push(seat);
                self.players[seat as usize].vp += PRIZES[slot].3;
            }
            "writer" => {
                self.writers[pres_ix(val["presidency"].as_str().unwrap()) as usize].push(seat)
            }
            "company_ship" => self.company_ships[CHINA as usize] += 1,
            "private_firm" => {
                if self.rules_v13() && Some(seat) == self.crown {
                    self.players[seat as usize].cash +=
                        val["cash_if_dealt_to_crown"].as_u64().unwrap_or(0) as u32;
                } else {
                    self.firms[seat as usize] = Some(Firm {
                        shares: vec![seat],
                        value: 1,
                        london: val["treasury_cash"].as_u64().unwrap_or(0) as u32,
                        india: 0,
                        ships: vec![],
                        dividend: None,
                        strategy: None,
                        initiative: None,
                        has_traded: false,
                    });
                }
            }
            _ => {}
        }
    }
}

fn flag_used(p: &Plan) -> bool {
    p.towers.iter().any(|t| t.1.is_some())
}

#[cfg(test)]
mod audit_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn setup_initialises_gov_order_for_scenario_controlled_regions() {
        let s1813 = State::new(Config {
            players: 4,
            scenario: Scenario::S1813,
            seed: 1,
            ..Config::default()
        })
        .unwrap();
        assert_eq!(s1813.gov_order, vec![BOMBAY, MADRAS, BENGAL]);
        let s1758 = State::new(Config {
            players: 4,
            scenario: Scenario::S1758,
            seed: 1,
            ..Config::default()
        })
        .unwrap();
        assert_eq!(s1758.gov_order, vec![BENGAL]);
        let mut old = Config {
            players: 4,
            scenario: Scenario::S1813,
            seed: 1,
            ..Config::default()
        };
        old.version = Some(17);
        let s17 = State::new(old).unwrap();
        assert!(s17.gov_order.is_empty(), "legacy saves do not track v18 gov_order");
    }

    #[test]
    fn private_firm_setup_card_dealt_to_crown_gives_cash_not_a_firm() {
        let config = Config {
            players: 2,
            scenario: Scenario::S1813,
            seed: 1,
            ..Config::default()
        };
        let mut s = State::new(config).unwrap();
        let crown = s.crown.unwrap();
        s.firms = vec![None; 3];
        s.players[crown as usize].cash = 0;
        let item = json!({"private_firm": {
            "company_shares": 1,
            "treasury_cash": 8,
            "cash_if_dealt_to_crown": 3
        }});
        let mut bm: Vec<u8> = (0..10).collect();
        s.apply_setup_item(crown, &item, &mut bm);
        assert!(s.firms[crown as usize].is_none());
        assert_eq!(s.players[crown as usize].cash, 3);
    }
}
