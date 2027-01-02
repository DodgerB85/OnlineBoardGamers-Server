use crate::action::{
    Ability, Action, BandKind, Decision, DecisionKind, RecycleSource, Side, SpyZone, Target,
};
use crate::cards::{
    CARD_COUNT, EXPANSION_FIRST, Empire, GAME_CARDS, Mode, Slot, TOPPLE_CARDS, WAZIR_FIRST, card,
    expansion_asset, expansion_id, is_capability, is_headline, is_regular, is_topple, slot_mode,
};
use crate::map::{CONNECTION_ENDS, CONNECTIONS, LOCATIONS, connections_at, other_end};
use serde::{Deserialize, Serialize};

mod expansion;
pub mod features;
use expansion::Expansion;

pub const RULES_VERSION: u32 = 9;
pub const PLAYERS_MAX: usize = 5;
pub const GIFTS: [u8; 3] = [2, 4, 6];

const LOYALTY_CARDS: [(u8, Empire, u8, Empire); 5] = [
    (1, Empire::Britain, 6, Empire::Afghan),
    (2, Empire::Russia, 7, Empire::Britain),
    (3, Empire::Afghan, 8, Empire::Russia),
    (4, Empire::Britain, 9, Empire::Afghan),
    (5, Empire::Russia, 10, Empire::Britain),
];

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub players: u8,
    pub seed: u64,
    #[serde(default)]
    pub nation_building: bool,
    #[serde(default)]
    pub khyber_knives: bool,
    #[serde(default)]
    pub wazirs: bool,
    #[serde(default)]
    pub badal: bool,
    #[serde(default)]
    pub open_hands: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            players: 2,
            seed: 1,
            nation_building: false,
            khyber_knives: false,
            wazirs: false,
            badal: false,
            open_hands: false,
        }
    }
}

impl Config {
    pub fn validate(&self) -> Result<(), Illegal> {
        if !(2..=5).contains(&self.players) {
            return Err(Illegal("players must be 2..=5"));
        }
        Ok(())
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Illegal(pub &'static str);

impl std::fmt::Display for Illegal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for Illegal {}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum EndReason {
    Supremacy,
    FinalTopple,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Place {
    Deck,
    Discard,
    Market(u8, u8),
    Hand(u8),
    Tableau(u8),
    Prize(u8),
}

#[derive(Clone, Copy, Default, Debug, Hash)]
pub struct Spies {
    pub center: [u8; PLAYERS_MAX],
    pub patriot: [u8; PLAYERS_MAX],
    pub prize: [u8; PLAYERS_MAX],
}

impl Spies {
    fn any(&self) -> bool {
        self.center
            .iter()
            .chain(&self.patriot)
            .chain(&self.prize)
            .any(|&n| n > 0)
    }

    fn count_of(&self, player: u8) -> u8 {
        self.center[player as usize] + self.patriot[player as usize] + self.prize[player as usize]
    }

    fn clear(&mut self) {
        *self = Spies::default();
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Pending {
    None,
    Roads {
        card: u8,
        remaining: u8,
    },
    Cleanup,
    Travel {
        card: u8,
        zone: SpyZone,
        steps: u8,
        dest: u8,
        /// The current spy has moved, so the remaining steps may pass to another.
        moved: bool,
    },
    Counter {
        card: u8,
        left: u8,
    },
    Bribe {
        card: u8,
        owner: u8,
    },
    Assassinate {
        card: u8,
    },
    Commerce {
        card: u8,
        left: u8,
    },
    Tax {
        card: u8,
        left: u8,
        target: u8,
    },
    CampaignMove {
        card: u8,
        location: u8,
    },
    CampaignCount {
        card: u8,
        location: u8,
        dest: u8,
    },
    CampaignAttack {
        card: u8,
        location: u8,
        defender: Empire,
        left: u8,
    },
    Overthrow {
        card: u8,
        location: u8,
        defender: Empire,
        left: u8,
        victim: u8,
    },
    Purge {
        index: u8,
        card: Option<u8>,
    },
    Ability {
        card: u8,
        ability: Ability,
        rank: u8,
    },
    PlayPlace {
        card: u8,
        stage: u8,
    },
    PlayRecycle {
        card: u8,
        stage: u8,
        kind: RecycleKind,
        needed: u8,
        count: u8,
    },
    CoupRecycle {
        card: u8,
        owner: u8,
        needed: u8,
        count: u8,
    },
    GiftRecycle {
        slot: u8,
        needed: u8,
    },
    Honeymoon {
        index: u8,
        card: Option<u8>,
    },
    CampaignConsent {
        location: u8,
    },
    Consent {
        location: u8,
        owner: u8,
    },
    HandSale {
        seller: u8,
        price: u8,
        card: Option<u8>,
    },
    Gift {
        rank: u8,
        recipient: Option<u8>,
    },
    CullDiscard {
        index: u8,
        honeymoon: bool,
    },
    PlayCost {
        card: u8,
        side: Side,
        owed: [u8; PLAYERS_MAX],
        accepted: [u8; PLAYERS_MAX],
        resolved: [bool; PLAYERS_MAX],
        target: u8,
        offered: u8,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum RecycleKind {
    Cube,
    Cylinder,
}

#[derive(Clone)]
pub struct State {
    pub players: u8,
    rng: u64,
    pub deck: Vec<u8>,
    pub discard: Vec<u8>,
    pub market: [[Option<u8>; 6]; 2],
    pub market_rupees: [[u8; 6]; 2],
    pub hands: [Vec<u8>; PLAYERS_MAX],
    pub tableaus: [Vec<u8>; PLAYERS_MAX],
    pub prizes: [Vec<u8>; PLAYERS_MAX],
    place: [Place; CARD_COUNT as usize],
    pub spies: [Spies; CARD_COUNT as usize],
    pub loyalty: [Empire; PLAYERS_MAX],
    /// Still holds the starting Loyalty card (discarded on a Loyalty Change, E4).
    pub starting_loyalty: [bool; PLAYERS_MAX],
    loyalty_card: [u8; PLAYERS_MAX],
    seat_number: [u8; PLAYERS_MAX],
    setup_done: u8,
    pub rupees: [u8; PLAYERS_MAX],
    pub gifts: [[bool; 3]; PLAYERS_MAX],
    pub tribes: [[u8; LOCATIONS]; PLAYERS_MAX],
    pub armies: [[u8; LOCATIONS]; 3],
    pub roads: [[u8; CONNECTIONS]; 3],
    pub regime: Mode,
    pub turn: u8,
    order: [u8; PLAYERS_MAX],
    paid_actions: u8,
    standard_discards: u8,
    used_cards: [bool; CARD_COUNT as usize],
    blocked: [bool; CARD_COUNT as usize],
    campaign_boosted: bool,
    campaign_acting: u8,
    pub topples_left: u8,
    pub nation_building: bool,
    pub khyber_knives: bool,
    pub open_hands: bool,
    /// AI play only: bots cannot make deals, so they never give rupees away (E10.4).
    pub ai_rules: bool,
    pub wazirs_enabled: bool,
    pub vp: [u16; PLAYERS_MAX],
    expansion: Expansion,
    pub badal_enabled: bool,
    pub badal: [u8; PLAYERS_MAX],
    pub badal_bank: u8,
    badal_taken_this_turn: [bool; PLAYERS_MAX],
    /// Sellers who refused a hand sale this turn; the buyer may not ask them again.
    sale_refused: [bool; PLAYERS_MAX],
    badal_queue: Vec<u8>,
    leveraged_queue: Vec<(u8, u8)>,
    leveraged_favor_queue: u8,
    payment_queue: Vec<(u8, u8)>,
    interrupt_resume: Option<(Decision, Pending)>,
    badal_give: Option<u8>,
    pub last_supremacy: Option<Empire>,
    campaign_rank: u8,
    campaign_intel: bool,
    campaign_consent_asked: [bool; PLAYERS_MAX],
    pub over: bool,
    pub winner: Option<u8>,
    pub end_reason: Option<EndReason>,
    pub winning_empire: Option<Empire>,
    pub decision: Decision,
    pending: Pending,
    /// Favour holder per empire, in britain/russia/afghan order.
    pub favor: [Option<u8>; 3],
    pub events: Vec<String>,
}

impl State {
    pub fn new(config: Config) -> Result<State, Illegal> {
        config.validate()?;
        let players = config.players;
        let mut state = State {
            players,
            rng: config.seed | 1,
            deck: Vec::new(),
            discard: Vec::new(),
            market: [[None; 6]; 2],
            market_rupees: [[0; 6]; 2],
            hands: std::array::from_fn(|_| Vec::new()),
            tableaus: std::array::from_fn(|_| Vec::new()),
            prizes: std::array::from_fn(|_| Vec::new()),
            place: [Place::Deck; CARD_COUNT as usize],
            spies: [Spies::default(); CARD_COUNT as usize],
            loyalty: [Empire::Afghan; PLAYERS_MAX],
            starting_loyalty: [false; PLAYERS_MAX],
            loyalty_card: [0; PLAYERS_MAX],
            seat_number: [0; PLAYERS_MAX],
            setup_done: 0,
            rupees: [4; PLAYERS_MAX],
            gifts: [[false; 3]; PLAYERS_MAX],
            tribes: [[0; LOCATIONS]; PLAYERS_MAX],
            armies: [[0; LOCATIONS]; 3],
            roads: [[0; CONNECTIONS]; 3],
            regime: Mode::Political,
            turn: 0,
            order: [0, 1, 2, 3, 4],
            paid_actions: 0,
            standard_discards: 0,
            used_cards: [false; CARD_COUNT as usize],
            blocked: [false; CARD_COUNT as usize],
            campaign_boosted: false,
            campaign_acting: 0,
            topples_left: TOPPLE_CARDS,
            nation_building: config.nation_building || config.khyber_knives,
            khyber_knives: config.khyber_knives,
            open_hands: config.open_hands,
            ai_rules: false,
            wazirs_enabled: config.wazirs || config.khyber_knives,
            vp: [0; PLAYERS_MAX],
            expansion: Expansion::new(config.khyber_knives),
            badal_enabled: config.badal,
            badal: [0; PLAYERS_MAX],
            badal_bank: if config.badal { 10 } else { 0 },
            badal_taken_this_turn: [false; PLAYERS_MAX],
            sale_refused: [false; PLAYERS_MAX],
            badal_queue: Vec::new(),
            leveraged_queue: Vec::new(),
            leveraged_favor_queue: 0,
            payment_queue: Vec::new(),
            interrupt_resume: None,
            badal_give: None,
            last_supremacy: None,
            campaign_rank: 0,
            campaign_intel: false,
            campaign_consent_asked: [false; PLAYERS_MAX],
            over: false,
            winner: None,
            end_reason: None,
            winning_empire: None,
            decision: Decision {
                player: 0,
                kind: DecisionKind::SetupLoyalty,
            },
            pending: Pending::None,
            favor: [None; 3],
            events: Vec::new(),
        };
        state.build_deck();
        state.deal_market();
        for p in 0..players as usize {
            state.loyalty_card[p] = p as u8;
        }
        state.shuffle_loyalty_cards();
        state.events.push("setup".into());
        Ok(state)
    }

    // ------------------------------------------------------------------
    // Randomness and setup
    // ------------------------------------------------------------------

    fn rand(&mut self) -> u64 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        x
    }

    fn below(&mut self, n: usize) -> usize {
        (self.rand() % n as u64) as usize
    }

    fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            let j = self.below(i + 1);
            items.swap(i, j);
        }
    }

    fn build_deck(&mut self) {
        let mut ids: Vec<u8> = (0..GAME_CARDS)
            .chain(if self.khyber_knives {
                EXPANSION_FIRST..WAZIR_FIRST
            } else {
                EXPANSION_FIRST..EXPANSION_FIRST
            })
            .collect();
        self.shuffle(&mut ids);
        let used = (if self.khyber_knives { 50 } else { 40 }) + 8 * self.players as usize;
        ids.truncate(used);
        for id in &ids {
            self.place[*id as usize] = Place::Deck;
        }
        let six = used / 6;
        let extra = used % 6;
        let mut stacks: Vec<Vec<u8>> = Vec::new();
        let mut at = 0;
        for i in 0..6 {
            let size = six + usize::from(i < extra);
            stacks.push(ids[at..at + size].to_vec());
            at += size;
        }
        for (i, stack) in stacks.iter_mut().take(TOPPLE_CARDS as usize).enumerate() {
            let topple = GAME_CARDS + i as u8;
            self.place[topple as usize] = Place::Deck;
            let pos = self.below(stack.len() + 1);
            stack.insert(pos, topple);
        }
        // Bottom four stacks first (they hold the topples); two clean stacks on top.
        for stack in stacks {
            self.deck.extend(stack);
        }
    }

    fn shuffle_loyalty_cards(&mut self) {
        let mut cards = [0u8, 1, 2, 3, 4];
        self.shuffle(&mut cards);
        self.loyalty_card[..self.players as usize].copy_from_slice(&cards[..self.players as usize]);
    }

    fn loyalty_options(&self, player: u8) -> (Empire, Empire) {
        let (_, a, _, b) = LOYALTY_CARDS[self.loyalty_card[player as usize] as usize];
        (a, b)
    }

    fn deal_market(&mut self) {
        for row in 0..2 {
            for col in 0..6 {
                if let Some(id) = self.draw() {
                    self.market[row][col] = Some(id);
                    self.place[id as usize] = Place::Market(row as u8, col as u8);
                }
            }
        }
    }

    fn draw(&mut self) -> Option<u8> {
        self.deck.pop()
    }

    // ------------------------------------------------------------------
    // Queries
    // ------------------------------------------------------------------

    pub fn current_player(&self) -> u8 {
        self.order[self.turn as usize]
    }

    /// Seats still choosing a starting loyalty; the choice is simultaneous.
    pub fn loyalty_choosers(&self) -> Vec<u8> {
        if self.decision.kind != DecisionKind::SetupLoyalty {
            return Vec::new();
        }
        (0..self.players)
            .filter(|&p| !self.starting_loyalty[p as usize])
            .collect()
    }

    /// Let `seat` take the open setup decision if it has yet to choose.
    pub fn take_loyalty_choice(&mut self, seat: u8) -> bool {
        let open = self.loyalty_choosers().contains(&seat);
        if open {
            self.decision.player = seat;
        }
        open
    }

    fn loyalty_choice_number(&self, player: u8, empire: Empire) -> u8 {
        let (top, first, bottom, _) = LOYALTY_CARDS[self.loyalty_card[player as usize] as usize];
        if empire == first { top } else { bottom }
    }

    pub fn loyalty_card_number(&self, player: u8) -> u8 {
        self.loyalty_choice_number(player, self.loyalty[player as usize])
    }

    pub fn hand_size(&self, player: u8) -> usize {
        let ranks: u8 = self.tableaus[player as usize]
            .iter()
            .filter(|&&id| card(id).mode == Mode::Intelligence)
            .map(|&id| self.effective_rank(id))
            .sum();
        if self.has_capability(player, 47) {
            usize::MAX
        } else {
            1 + ranks as usize
        }
    }

    pub fn tableau_size(&self, player: u8) -> usize {
        let ranks: u8 = self.tableaus[player as usize]
            .iter()
            .filter(|&&id| card(id).mode == Mode::Political)
            .map(|&id| self.effective_rank(id))
            .sum();
        if self.has_capability(player, 54) {
            usize::MAX
        } else {
            3 + ranks as usize
        }
    }

    fn mode_stars(&self, player: u8, mode: Mode) -> u8 {
        self.tableaus[player as usize]
            .iter()
            .filter(|&&id| card(id).mode == mode)
            .map(|&id| self.effective_rank(id))
            .sum()
    }

    pub fn military_stars(&self, player: u8) -> u8 {
        self.mode_stars(player, Mode::Military)
    }

    pub fn tax_shelter(&self, player: u8) -> u8 {
        self.mode_stars(player, Mode::Economic)
    }

    pub fn cubes_used(&self, player: u8) -> u8 {
        let p = player as usize;
        let tribes: u8 = self.tribes[p].iter().sum();
        let gifts = self.gifts[p].iter().filter(|&&g| g).count() as u8;
        let spies: u8 = (0..CARD_COUNT as usize)
            .map(|c| self.spies[c].count_of(player))
            .sum();
        let prisoners: u8 = self
            .expansion
            .prisoners
            .iter()
            .map(|captor| captor[p])
            .sum();
        tribes + gifts + spies + prisoners
    }

    pub fn cylinders_used(&self, empire: Empire) -> u8 {
        let e = empire as usize;
        self.armies[e].iter().sum::<u8>() + self.roads[e].iter().sum::<u8>()
    }

    fn place_spy(&mut self, player: u8, id: u8, zone: SpyZone) {
        let zone = if zone != SpyZone::Center {
            let taken = match zone {
                SpyZone::Patriot => self.spies[id as usize].patriot[player as usize] > 0,
                SpyZone::Prize => self.spies[id as usize].prize[player as usize] > 0,
                SpyZone::Center => false,
            };
            if taken { SpyZone::Center } else { zone }
        } else {
            zone
        };
        match zone {
            SpyZone::Center => self.spies[id as usize].center[player as usize] += 1,
            SpyZone::Patriot => self.spies[id as usize].patriot[player as usize] += 1,
            SpyZone::Prize => self.spies[id as usize].prize[player as usize] += 1,
        }
    }

    fn place_army(&mut self, empire: Empire, location: u8) {
        self.armies[empire as usize][location as usize] += 1;
    }

    fn place_road(&mut self, empire: Empire, connection: u8) {
        self.roads[empire as usize][connection as usize] += 1;
    }

    fn place_tribe(&mut self, player: u8, location: u8) {
        self.tribes[player as usize][location as usize] += 1;
    }

    fn remove_spy(&mut self, player: u8, id: u8, zone: SpyZone) -> bool {
        let p = player as usize;
        let slot = match zone {
            SpyZone::Center => &mut self.spies[id as usize].center[p],
            SpyZone::Patriot => &mut self.spies[id as usize].patriot[p],
            SpyZone::Prize => &mut self.spies[id as usize].prize[p],
        };
        if *slot == 0 {
            return false;
        }
        *slot -= 1;
        true
    }

    fn clear_spies(&mut self, id: u8) {
        self.spies[id as usize].clear();
    }

    fn tableaus_with_spy(&self, player: u8) -> Vec<u8> {
        let mut out = Vec::new();
        for p in 0..self.players as usize {
            for &id in &self.tableaus[p] {
                if !is_topple(id) && self.spies[id as usize].count_of(player) > 0 {
                    out.push(id);
                }
            }
        }
        out
    }

    fn market_cards(&self) -> Vec<(u8, u8, u8)> {
        let mut out = Vec::new();
        for row in 0..2 {
            for col in 0..6 {
                if let Some(id) = self.market[row][col] {
                    out.push((row as u8, col as u8, id));
                }
            }
        }
        out
    }

    pub fn market_count(&self) -> usize {
        self.market.iter().flatten().filter(|c| c.is_some()).count()
    }

    fn gain(&mut self, player: u8, rupees: u8) {
        self.rupees[player as usize] = self.rupees[player as usize].saturating_add(rupees);
    }

    fn pay_market_left(&mut self, row: u8, col: u8, per: u8) -> bool {
        let p = self.current_player();
        let cost = col * per;
        if self.rupees[p as usize] < cost {
            return false;
        }
        self.rupees[p as usize] -= cost;
        for c in 0..col {
            // A vacancy is paid in the other row at the same column.
            let (pay_row, id) = if let Some(id) = self.market[row as usize][c as usize] {
                (row as usize, id)
            } else if let Some(id) = self.market[1 - row as usize][c as usize] {
                (1 - row as usize, id)
            } else {
                continue;
            };
            self.market_rupees[pay_row][c as usize] =
                self.market_rupees[pay_row][c as usize].saturating_add(per);
            self.blocked[id as usize] = true;
        }
        true
    }

    fn can_pay_rightmost(&self, player: u8, amount: u8) -> bool {
        self.rupees[player as usize] >= amount && self.market_count() >= amount as usize
    }

    /// Pay to the rightmost market cards, one rupee each, across both rows.
    fn pay_rightmost(&mut self, player: u8, amount: u8) -> bool {
        if !self.can_pay_rightmost(player, amount) {
            return false;
        }
        self.rupees[player as usize] -= amount;
        let mut left = amount;
        for col in (0..6).rev() {
            let rows: Vec<usize> = (0..2)
                .filter(|&row| self.market[row][col].is_some())
                .collect();
            if left == 1 && rows.len() == 2 {
                self.payment_queue.push((player, col as u8));
                break;
            }
            for row in rows {
                if left == 0 {
                    break;
                }
                let id = self.market[row][col].unwrap();
                self.market_rupees[row][col] += 1;
                self.blocked[id as usize] = true;
                left -= 1;
            }
            if left == 0 {
                break;
            }
        }
        true
    }

    fn payment_row_actions(&self) -> Vec<Action> {
        let Some(&(_, col)) = self.payment_queue.first() else {
            return Vec::new();
        };
        (0..2)
            .filter(|&row| self.market[row as usize][col as usize].is_some())
            .map(|row| Action::Market { row, col })
            .collect()
    }

    fn apply_payment_row(&mut self, action: Action) {
        let Action::Market { row, col } = action else {
            return;
        };
        let id = self.market[row as usize][col as usize].unwrap();
        self.market_rupees[row as usize][col as usize] += 1;
        self.blocked[id as usize] = true;
        self.payment_queue.remove(0);
        self.prompt_interrupt();
    }

    pub fn influence(&self, player: u8, empire: Empire) -> u8 {
        self.influences()[player as usize][empire as usize]
    }

    /// Every player's influence in every empire, in one pass over the cards.
    fn influences(&self) -> [[u8; 3]; PLAYERS_MAX] {
        let mut out = [[0u8; 3]; PLAYERS_MAX];
        for p in 0..self.players as usize {
            let total = &mut out[p];
            let loyal = self.loyalty[p] as usize;
            total[loyal] += u8::from(self.starting_loyalty[p]);
            for &id in &self.prizes[p] {
                if let Some(e) = card(id).prize {
                    total[e as usize] += 1;
                }
            }
            let gift = if self.has_capability(p as u8, 35) {
                2
            } else {
                1
            };
            total[loyal] += self.gifts[p].iter().filter(|&&g| g).count() as u8 * gift;
            let patriot = if self.has_capability(p as u8, 36) {
                2
            } else {
                1
            };
            for &id in &self.tableaus[p] {
                if let Some(e) = card(id).patriot.filter(|_| is_regular(id)) {
                    total[e as usize] += patriot;
                }
            }
        }
        for id in 0..CARD_COUNT {
            let s = &self.spies[id as usize];
            if !is_regular(id) || !s.any() {
                continue;
            }
            let c = card(id);
            for p in 0..self.players as usize {
                if let Some(e) = c.patriot {
                    out[p][e as usize] += s.patriot[p];
                }
                if let Some(e) = c.prize {
                    out[p][e as usize] += s.prize[p];
                }
            }
        }
        out
    }

    /// Glossary LOYALTY: with no Loyalty card, Patriot or Prize left, default to Afghan.
    fn default_loyalty(&mut self) {
        if self.setup_done < self.players {
            return;
        }
        for p in 0..self.players {
            let i = p as usize;
            let holds_band = self.starting_loyalty[i]
                || !self.prizes[i].is_empty()
                || self.tableaus[i]
                    .iter()
                    .any(|&id| !is_topple(id) && card(id).patriot.is_some());
            if !holds_band {
                self.set_loyalty(p, Empire::Afghan);
            }
        }
    }

    fn update_favor(&mut self) {
        if self.nation_building {
            self.favor = [None; 3];
            return;
        }
        let influence = self.influences();
        let stars: [u8; PLAYERS_MAX] = std::array::from_fn(|p| self.military_stars(p as u8));
        for e in [Empire::Britain, Empire::Russia, Empire::Afghan] {
            let key = |p: u8| {
                (
                    influence[p as usize][e as usize],
                    stars[p as usize],
                    self.rupees[p as usize],
                )
            };
            let mut best = 0u8;
            let mut best_key = key(0);
            let mut tied = false;
            for p in 1..self.players {
                let k = key(p);
                if k > best_key {
                    best = p;
                    best_key = k;
                    tied = false;
                } else if k == best_key {
                    tied = true;
                }
            }
            self.favor[e as usize] = if tied { None } else { Some(best) };
        }
    }

    fn empire_units(&self, empire: Empire, mode: Mode) -> u8 {
        match mode {
            Mode::Military => {
                let n: u8 = self.armies[empire as usize].iter().sum();
                n * if (0..self.players)
                    .any(|p| self.loyalty[p as usize] == empire && self.has_capability(p, 32))
                {
                    2
                } else {
                    1
                }
            }
            Mode::Economic => self.roads[empire as usize].iter().sum(),
            Mode::Political => (0..self.players)
                .filter(|&p| self.loyalty[p as usize] == empire)
                .map(|p| {
                    self.tribes[p as usize].iter().sum::<u8>()
                        * if self.has_capability(p, 33) { 2 } else { 1 }
                })
                .sum(),
            Mode::Intelligence => (0..self.players)
                .filter(|&p| self.loyalty[p as usize] == empire)
                .map(|p| {
                    self.spies.iter().map(|s| s.count_of(p)).sum::<u8>()
                        * if self.has_capability(p, 31) { 2 } else { 1 }
                })
                .sum(),
        }
    }

    fn has_mode_presence(&self, empire: Empire) -> bool {
        [
            Mode::Military,
            Mode::Intelligence,
            Mode::Political,
            Mode::Economic,
        ]
        .into_iter()
        .all(|mode| self.empire_units(empire, mode) > 0)
    }

    fn supremacy(&self, mode: Mode) -> Option<Empire> {
        for e in [Empire::Britain, Empire::Russia, Empire::Afghan] {
            let n = match mode {
                Mode::Military => self.empire_units(e, mode),
                Mode::Economic => self.roads[e as usize].iter().sum::<u8>(),
                Mode::Political => self.empire_units(e, mode),
                Mode::Intelligence => self.empire_units(e, mode),
            };
            let others: u8 = [Empire::Britain, Empire::Russia, Empire::Afghan]
                .into_iter()
                .filter(|&x| x != e)
                .map(|x| match mode {
                    Mode::Military => self.empire_units(x, mode),
                    Mode::Economic => self.roads[x as usize].iter().sum::<u8>(),
                    Mode::Political | Mode::Intelligence => self.empire_units(x, mode),
                })
                .sum();
            if n > others && self.has_mode_presence(e) {
                return Some(e);
            }
        }
        None
    }

    /// What a topple under `mode` would do now, mirroring `resolve_topple` without changing state.
    fn topple_outcome(&self, mode: Mode) -> serde_json::Value {
        use serde_json::{Value, json};
        let mut next = self.clone();
        next.regime = mode;
        next.topples_left = next.topples_left.saturating_sub(1);
        let empire = next.supremacy(mode);
        if next.nation_building {
            let gains = empire
                .map(|e| next.score_gains(e))
                .unwrap_or([0; PLAYERS_MAX]);
            for (p, gain) in gains.iter().enumerate().take(next.players as usize) {
                next.vp[p] += gain;
            }
            let ends =
                next.topples_left == 0 || empire.is_some_and(|e| next.last_supremacy == Some(e));
            return json!({"empire":empire.map(|e|crate::cards::EMPIRE_NAMES[e as usize]),"honeymoon":empire.is_some()&&!ends,"gains":gains[..next.players as usize],"vp":next.vp[..next.players as usize],"player":if ends{next.vp_winner()}else{None},"ends":ends});
        }
        match empire {
            Some(e) => {
                json!({"empire":crate::cards::EMPIRE_NAMES[e as usize],"player":next.influence_winner(e)})
            }
            None if next.topples_left == 0 => json!({"tieBreak":next.tie_winner()}),
            None => Value::Null,
        }
    }

    fn influence_winner(&self, empire: Empire) -> Option<u8> {
        let key = |p: u8| {
            (
                self.influence(p, empire),
                self.military_stars(p),
                self.rupees[p as usize],
            )
        };
        let mut best = 0u8;
        let mut best_key = key(0);
        let mut tied = false;
        for p in 1..self.players {
            let k = key(p);
            if k > best_key {
                best = p;
                best_key = k;
                tied = false;
            } else if k == best_key {
                tied = true;
            }
        }
        if tied { None } else { Some(best) }
    }

    fn tie_winner(&self) -> Option<u8> {
        let key = |p: u8| (self.military_stars(p), self.rupees[p as usize]);
        let mut best = 0u8;
        let mut best_key = key(0);
        let mut tied = false;
        for p in 1..self.players {
            let k = key(p);
            if k > best_key {
                best = p;
                best_key = k;
                tied = false;
            } else if k == best_key {
                tied = true;
            }
        }
        if tied { None } else { Some(best) }
    }

    // ------------------------------------------------------------------
    // Legal actions
    // ------------------------------------------------------------------

    pub fn legal_actions(&self) -> Vec<Action> {
        if self.over {
            return Vec::new();
        }
        match self.decision.kind {
            DecisionKind::Headline
            | DecisionKind::ExpansionPurchase
            | DecisionKind::AugmentTarget
            | DecisionKind::CapabilityAction
            | DecisionKind::WazirHost
            | DecisionKind::Consolidate
            | DecisionKind::Reaction
            | DecisionKind::EventChoice => self.expansion_actions(),
            DecisionKind::SetupLoyalty => self.setup_actions(),
            DecisionKind::Turn => self.turn_actions(),
            DecisionKind::PlayRoads => self.road_actions(),
            DecisionKind::BonusRupee => self.bonus_actions(),
            DecisionKind::CleanupDiscard => self.cleanup_actions(),
            DecisionKind::PurgeCard => self.purge_card_actions(),
            DecisionKind::CullDiscard => self.cull_discard_actions(),
            DecisionKind::TravelStart => self.travel_start_actions(),
            DecisionKind::TravelStep => self.travel_step_actions(),
            DecisionKind::TravelBand => self.travel_band_actions(),
            DecisionKind::CounterTarget => self.counter_target_actions(),
            DecisionKind::CounterSpy => self.counter_spy_actions(),
            DecisionKind::BribeTarget => self.bribe_target_actions(),
            DecisionKind::BribeSide => vec![Action::Side(Side::Left), Action::Side(Side::Right)],
            DecisionKind::AssassinTarget => self.assassin_target_actions(),
            DecisionKind::AssassinSpy => self.assassin_spy_actions(),
            DecisionKind::TakePrize => vec![Action::Yes, Action::No],
            DecisionKind::CommerceTake => self.commerce_actions(),
            DecisionKind::GiftSlot => self.gift_actions(),
            DecisionKind::GiftAmount => self.gift_amount_actions(),
            DecisionKind::PaymentRow => self.payment_row_actions(),
            DecisionKind::TaxTake => self.tax_take_actions(),
            DecisionKind::TaxAmount => self.tax_amount_actions(),
            DecisionKind::CampaignLocation => self.campaign_location_actions(),
            DecisionKind::CampaignMove => self.campaign_move_actions(),
            DecisionKind::CampaignCount => self.campaign_count_actions(),
            DecisionKind::CampaignDefender => self.campaign_defender_actions(),
            DecisionKind::CampaignAttack => self.campaign_attack_actions(),
            DecisionKind::Overthrow => self.overthrow_actions(),
            DecisionKind::BadalSpend => self.badal_spend_actions(),
            DecisionKind::BadalTake => vec![Action::Yes, Action::No],
            DecisionKind::BadalSource => self.badal_source_actions(),
            DecisionKind::LeveragedChoice => self.leveraged_choice_actions(),
            DecisionKind::Recycle => self.recycle_actions(),
            DecisionKind::HoneymoonCard => self.honeymoon_card_actions(),
            DecisionKind::CampaignConsent => self.campaign_consent_actions(),
            DecisionKind::ConsentResponse => vec![Action::Yes, Action::No],
            DecisionKind::HandSalePrice => self.hand_sale_price_actions(),
            DecisionKind::HandSaleCard => self.hand_sale_card_actions(),
            DecisionKind::HandSaleResponse => vec![Action::Yes, Action::No],
            DecisionKind::PlayPay => self.play_pay_actions(),
            DecisionKind::DiscountAmount => self.discount_amount_actions(),
            DecisionKind::DiscountResponse => vec![Action::Yes, Action::No],
        }
    }

    fn setup_actions(&self) -> Vec<Action> {
        let (a, b) = self.loyalty_options(self.decision.player);
        vec![Action::Loyalty(a), Action::Loyalty(b)]
    }

    fn turn_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        let mut out = Vec::new();
        let can_take_paid = self.paid_actions < 2;
        if can_take_paid {
            for (row, col, id) in self.market_cards() {
                if self.blocked[id as usize]
                    || (is_regular(id) && self.hands[p as usize].len() >= self.hand_size(p))
                {
                    continue;
                }
                let per = if self.regime == Mode::Military { 2 } else { 1 };
                let cost = col * per;
                if self.rupees[p as usize] >= cost {
                    out.push(Action::Purchase { row, col });
                }
            }
            for &id in &self.hands[p as usize] {
                if self.used_cards[id as usize]
                    || self.expansion.isolated[card(id).location as usize]
                    || !self.can_play_units(p, id)
                {
                    continue;
                }
                out.push(Action::Play {
                    card: id,
                    side: Side::Left,
                });
                if !self.tableaus[p as usize].is_empty() {
                    out.push(Action::Play {
                        card: id,
                        side: Side::Right,
                    });
                }
            }
            for &id in &self.hands[p as usize] {
                out.push(Action::Discard { card: id });
            }
        }
        for &id in &self.tableaus[p as usize] {
            if is_topple(id) {
                continue;
            }
            for (slot, ability) in Self::printed_abilities(id) {
                if self.action_block(p, id, slot, ability).is_none() {
                    out.push(Action::Ability { card: id, ability });
                }
            }
        }
        if can_take_paid && self.hands[p as usize].len() < self.hand_size(p) {
            for seller in 0..self.players {
                if seller != p
                    && !self.hands[seller as usize].is_empty()
                    && !self.sale_refused[seller as usize]
                {
                    out.push(Action::PurchasePlayer(seller));
                }
            }
        }
        // Q1 (RULES_CLARIFICATIONS.md): a player may pass with fewer than two actions.
        out.extend(self.expansion_turn_actions());
        out.push(Action::Done);
        out
    }

    pub(super) fn ability_available(&self, p: u8, id: u8, ability: Ability) -> bool {
        self.ability_block(p, id, ability).is_none()
    }

    /// Why this special action has nothing to do right now; `None` when it can be taken.
    fn ability_block(&self, p: u8, id: u8, ability: Ability) -> Option<&'static str> {
        let c = card(id);
        match ability {
            Ability::Travel => self.tableaus_with_spy(p).is_empty().then_some("noSpies"),
            Ability::CounterEspionage => (!self.tableaus_with_spy(p).iter().any(|&target| {
                let s = &self.spies[target as usize];
                (0..self.players).any(|q| q != p && s.count_of(q) > 0)
            }))
            .then_some("noEnemySpies"),
            Ability::Bribe => {
                let mut reason = Some("noBribeTarget");
                for q in 0..self.players {
                    if q == p {
                        continue;
                    }
                    for &target in &self.tableaus[q as usize] {
                        if is_topple(target) || self.spies[target as usize].count_of(p) == 0 {
                            continue;
                        }
                        if self.has_capability(q, 24) {
                            if reason == Some("noBribeTarget") {
                                reason = Some("bribeProtected");
                            }
                            continue;
                        }
                        if self.can_pay_rightmost(p, 2 * self.effective_rank(target)) {
                            return None;
                        }
                        reason = Some("noMoney");
                    }
                }
                reason
            }
            Ability::Assassinate => {
                if self.tableaus_with_spy(p).is_empty() {
                    Some("noSpies")
                } else {
                    (!self.can_pay_rightmost(p, 2)).then_some("noMoney")
                }
            }
            Ability::Commerce => {
                (!self.market_rupees.iter().flatten().any(|&r| r > 0)).then_some("noMarketRupees")
            }
            Ability::Gifts => {
                let can_give = self.players > 1 && self.rupees[p as usize] > 0 && !self.ai_rules;
                let can_buy = self.cube_capacity(p) > 0
                    && (0..3)
                        .any(|g| !self.gifts[p as usize][g] && self.can_pay_rightmost(p, GIFTS[g]));
                (!can_give && !can_buy).then_some("noMoney")
            }
            Ability::Tax => {
                if self.expansion.famine && c.location == 5 {
                    return Some("famine");
                }
                if !self.most_units(p, c.location) {
                    return Some("notRuler");
                }
                let any = (0..self.players).any(|q| q != p && self.taxable(q, c.location) > 0)
                    || self.market_cards().iter().any(|&(r, col, id)| {
                        is_regular(id)
                            && card(id).location == c.location
                            && self.market_rupees[r as usize][col as usize] > 0
                    });
                (!any).then_some("nothingToTax")
            }
            Ability::Campaign => {
                if self.expansion.weather > 0 {
                    return Some("weather");
                }
                let any = self.armies[self.loyalty[p as usize] as usize]
                    .iter()
                    .any(|&n| n > 0)
                    || (self.has_capability(p, 51)
                        && self.tribes[p as usize].iter().any(|&n| n > 0));
                (!any).then_some("noArmies")
            }
        }
    }

    /// Every special action printed on a card, with the regime mode that makes it free.
    fn printed_abilities(id: u8) -> impl Iterator<Item = (Slot, Ability)> {
        card(id).slots.iter().filter_map(|&slot| {
            Some((
                slot,
                match slot {
                    Slot::Assassinate => Ability::Assassinate,
                    Slot::Travel => Ability::Travel,
                    Slot::CounterEspionage => Ability::CounterEspionage,
                    Slot::Bribe => Ability::Bribe,
                    Slot::Commerce => Ability::Commerce,
                    Slot::Gifts => Ability::Gifts,
                    Slot::Tax => Ability::Tax,
                    Slot::Campaign => Ability::Campaign,
                    _ => return None,
                },
            ))
        })
    }

    /// Why a printed action on one of `p`'s tableau cards cannot be taken this turn.
    fn action_block(&self, p: u8, id: u8, slot: Slot, ability: Ability) -> Option<&'static str> {
        if self.used_cards[id as usize] {
            return Some("used");
        }
        if self.paid_actions >= 2 && slot_mode(slot) != Some(self.regime) {
            return Some("noActions");
        }
        self.ability_block(p, id, ability)
    }

    /// `[card, ability, reason]` for the turn menu's unavailable printed actions.
    fn blocked_abilities(&self) -> Vec<(u8, Ability, &'static str)> {
        if self.over || self.decision.kind != DecisionKind::Turn {
            return Vec::new();
        }
        let p = self.current_player();
        self.tableaus[p as usize]
            .iter()
            .filter(|&&id| !is_topple(id))
            .flat_map(|&id| Self::printed_abilities(id).map(move |(slot, a)| (id, slot, a)))
            .filter_map(|(id, slot, a)| Some((id, a, self.action_block(p, id, slot, a)?)))
            .collect()
    }

    fn most_units(&self, player: u8, location: u8) -> bool {
        if self.tribes[player as usize][location as usize] == 0 {
            return false;
        }
        let key = |p: u8| {
            (
                self.tribes[p as usize][location as usize]
                    + self.armies[self.loyalty[p as usize] as usize][location as usize],
                self.military_stars(p),
                self.rupees[p as usize],
            )
        };
        let mine = key(player);
        (0..self.players).all(|q| q == player || mine > key(q))
    }

    fn taxable(&self, player: u8, location: u8) -> u8 {
        if !self.tableaus[player as usize]
            .iter()
            .any(|&id| card(id).location == location)
        {
            return 0;
        }
        self.rupees[player as usize].saturating_sub(self.tax_shelter(player))
    }

    fn road_actions(&self) -> Vec<Action> {
        match self.pending {
            Pending::Roads { card: id, .. } => {
                let location = card(id).location;
                connections_at(location).map(Action::Connection).collect()
            }
            _ => Vec::new(),
        }
    }

    fn hand_sale_price_actions(&self) -> Vec<Action> {
        let Pending::HandSale { .. } = self.pending else {
            return Vec::new();
        };
        (0..=self.rupees[self.current_player() as usize])
            .map(Action::Amount)
            .collect()
    }

    fn hand_sale_card_actions(&self) -> Vec<Action> {
        let Pending::HandSale { seller, .. } = self.pending else {
            return Vec::new();
        };
        self.hands[seller as usize]
            .iter()
            .copied()
            .map(Action::Card)
            .chain(std::iter::once(Action::No))
            .collect()
    }

    fn bonus_actions(&self) -> Vec<Action> {
        let me = self.current_player();
        let mut out = Vec::new();
        for p in 0..self.players {
            if p != me && self.rupees[p as usize] > 0 {
                out.push(Action::Player(p));
            }
        }
        for (row, col, _) in self.market_cards() {
            if self.market_rupees[row as usize][col as usize] > 0 {
                out.push(Action::Market { row, col });
            }
        }
        out
    }

    fn cleanup_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        self.tableaus[p as usize]
            .iter()
            .map(|&id| Action::Card(id))
            .collect()
    }

    fn excess_cards(&self, player: u8) -> Vec<u8> {
        let mut counts = [0u8; 4];
        for &id in &self.tableaus[player as usize] {
            if !is_topple(id) {
                counts[card(id).mode as usize] += 1;
            }
        }
        self.tableaus[player as usize]
            .iter()
            .copied()
            .filter(|&id| !is_topple(id) && counts[card(id).mode as usize] > 1)
            .collect()
    }

    fn purge_card_actions(&self) -> Vec<Action> {
        let Pending::Purge { index, .. } = self.pending else {
            return Vec::new();
        };
        let player =
            self.order[((self.turn as usize) + 1 + index as usize) % self.players as usize];
        self.excess_cards(player)
            .into_iter()
            .map(Action::Card)
            .collect()
    }

    fn travel_start_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        let mut out = Vec::new();
        for id in 0..CARD_COUNT as usize {
            let s = &self.spies[id];
            for (zone, n) in [
                (SpyZone::Center, s.center[p as usize]),
                (SpyZone::Patriot, s.patriot[p as usize]),
                (SpyZone::Prize, s.prize[p as usize]),
            ] {
                if n > 0 {
                    out.push(Action::Spy {
                        card: id as u8,
                        zone,
                    });
                }
            }
        }
        out.push(Action::Done);
        out
    }

    fn travel_step_actions(&self) -> Vec<Action> {
        let Pending::Travel {
            card: id,
            steps,
            moved,
            ..
        } = self.pending
        else {
            return Vec::new();
        };
        if steps == 0 {
            return vec![Action::Done];
        }
        let track = self.track_cards();
        let Some(_pos) = track.iter().position(|&c| c == id) else {
            return vec![Action::Done];
        };
        let mut out = Vec::new();
        if track.len() > 1 {
            out.push(Action::Step(-1));
            out.push(Action::Step(1));
        }
        out.extend(self.travel_destinations(id).into_iter().map(Action::Card));
        // Remaining moves may be given to another spy once this one has moved.
        let p = self.current_player();
        for id in (0..CARD_COUNT as usize).filter(|_| moved) {
            let s = &self.spies[id];
            for (zone, n) in [
                (SpyZone::Center, s.center[p as usize]),
                (SpyZone::Patriot, s.patriot[p as usize]),
                (SpyZone::Prize, s.prize[p as usize]),
            ] {
                if n > 0 {
                    out.push(Action::Spy {
                        card: id as u8,
                        zone,
                    });
                }
            }
        }
        out.push(Action::Done);
        out
    }

    fn travel_band_actions(&self) -> Vec<Action> {
        let Pending::Travel { dest, .. } = self.pending else {
            return Vec::new();
        };
        let p = self.current_player();
        let c = card(dest);
        let mut out = vec![Action::Done];
        if self.place[dest as usize] == Place::Tableau(p) {
            return out;
        }
        if c.patriot.is_some() && self.spies[dest as usize].patriot[p as usize] == 0 {
            out.push(Action::Band(BandKind::Patriot));
        }
        if c.prize.is_some() && self.spies[dest as usize].prize[p as usize] == 0 {
            out.push(Action::Band(BandKind::Prize));
        }
        out
    }

    fn counter_target_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        self.tableaus_with_spy(p)
            .into_iter()
            .filter(|&id| {
                let s = &self.spies[id as usize];
                (0..self.players).any(|q| q != p && s.count_of(q) > 0)
            })
            .map(Action::Card)
            .chain(std::iter::once(Action::Done))
            .collect()
    }

    fn counter_spy_actions(&self) -> Vec<Action> {
        let Pending::Counter { card: id, left } = self.pending else {
            return Vec::new();
        };
        if left == 0 {
            return vec![Action::Done];
        }
        let p = self.current_player();
        let s = &self.spies[id as usize];
        let mut out = Vec::new();
        for q in 0..self.players {
            if q == p {
                continue;
            }
            for (zone, n) in [
                (SpyZone::Center, s.center[q as usize]),
                (SpyZone::Patriot, s.patriot[q as usize]),
                (SpyZone::Prize, s.prize[q as usize]),
            ] {
                if n > 0 {
                    out.push(Action::RemoveSpy { player: q, zone });
                }
            }
        }
        out.push(Action::Done);
        out
    }

    fn bribe_target_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        let mut out = Vec::new();
        for q in 0..self.players {
            if q == p || self.has_capability(q, 24) {
                continue;
            }
            for &id in &self.tableaus[q as usize] {
                if is_topple(id) || self.spies[id as usize].count_of(p) == 0 {
                    continue;
                }
                if self.can_pay_rightmost(p, 2 * self.effective_rank(id)) {
                    out.push(Action::Card(id));
                }
            }
        }
        out
    }

    fn assassin_target_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        if self.rupees[p as usize] < 2 {
            return Vec::new();
        }
        self.tableaus_with_spy(p)
            .into_iter()
            .filter(|&id| self.spies[id as usize].count_of(p) > 0)
            .map(Action::Card)
            .collect()
    }

    fn assassin_spy_actions(&self) -> Vec<Action> {
        let Pending::Assassinate { card: id } = self.pending else {
            return Vec::new();
        };
        let p = self.current_player();
        let s = &self.spies[id as usize];
        let mut out = Vec::new();
        for (zone, n) in [
            (SpyZone::Center, s.center[p as usize]),
            (SpyZone::Patriot, s.patriot[p as usize]),
            (SpyZone::Prize, s.prize[p as usize]),
        ] {
            if n > 0 {
                out.push(Action::Spy { card: id, zone });
            }
        }
        out
    }

    fn commerce_actions(&self) -> Vec<Action> {
        let Pending::Commerce { left, .. } = self.pending else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for row in 0..2 {
            for col in 0..6 {
                if self.market_rupees[row][col] > 0 {
                    out.push(Action::Market {
                        row: row as u8,
                        col: col as u8,
                    });
                }
            }
        }
        if left == 0 || out.is_empty() {
            out.clear();
            out.push(Action::Done);
        }
        out
    }

    fn gift_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        let mut out: Vec<Action> = (0..3)
            .filter(|&g| {
                self.cube_capacity(p) > 0
                    && !self.gifts[p as usize][g]
                    && self.can_pay_rightmost(p, GIFTS[g])
            })
            .map(|g| Action::Slot(g as u8))
            .collect();
        if self.rupees[p as usize] > 0 && !self.ai_rules {
            out.extend((0..self.players).filter(|&q| q != p).map(Action::Player));
        }
        out
    }

    fn gift_amount_actions(&self) -> Vec<Action> {
        let Pending::Gift {
            rank,
            recipient: Some(_),
        } = self.pending
        else {
            return Vec::new();
        };
        (1..=rank.min(self.rupees[self.current_player() as usize]))
            .map(Action::Amount)
            .collect()
    }

    fn apply_gift_amount(&mut self, action: Action) {
        let Pending::Gift {
            recipient: Some(recipient),
            ..
        } = self.pending
        else {
            return;
        };
        let Action::Amount(amount) = action else {
            return;
        };
        let p = self.current_player();
        self.rupees[p as usize] -= amount;
        self.gain(recipient, amount);
        self.pending = Pending::None;
        self.set_decision(p, DecisionKind::Turn);
    }

    fn tax_take_actions(&self) -> Vec<Action> {
        let Pending::Tax { card: id, left, .. } = self.pending else {
            return Vec::new();
        };
        if left == 0 {
            return vec![Action::Done];
        }
        let p = self.current_player();
        let location = card(id).location;
        let mut out: Vec<Action> = (0..self.players)
            .filter(|&q| q != p && self.taxable(q, location) > 0)
            .map(Action::Player)
            .collect();
        out.extend(
            self.market_cards()
                .into_iter()
                .filter(|&(r, c, id)| {
                    is_regular(id)
                        && card(id).location == location
                        && self.market_rupees[r as usize][c as usize] > 0
                })
                .map(|(row, col, _)| Action::Market { row, col }),
        );
        out.push(Action::Done);
        out
    }

    fn tax_amount_actions(&self) -> Vec<Action> {
        let Pending::Tax {
            card: id,
            left,
            target,
        } = self.pending
        else {
            return Vec::new();
        };
        let available = if target < self.players {
            self.taxable(target, card(id).location)
        } else {
            let slot = target - PLAYERS_MAX as u8;
            self.market_rupees[(slot / 6) as usize][(slot % 6) as usize]
        };
        (1..=left.min(available)).map(Action::Amount).collect()
    }

    fn campaign_location_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        (0..LOCATIONS as u8)
            .filter(|&loc| self.campaign_armies(p, loc) > 0)
            .map(Action::Location)
            .collect()
    }

    fn campaign_move_actions(&self) -> Vec<Action> {
        let Pending::CampaignMove { location, .. } = self.pending else {
            return Vec::new();
        };
        let p = self.current_player();
        let e = self.loyalty[p as usize];
        let mut out = Vec::new();
        for conn in connections_at(location) {
            let dest = other_end(conn, location);
            let road = self.roads[e as usize][conn as usize] > 0;
            let baggage = if self.favor[Empire::Afghan as usize] == Some(p) {
                1
            } else {
                2
            };
            if road || self.can_pay_rightmost(p, baggage) {
                out.push(Action::Location(dest));
            }
        }
        out.push(Action::Done);
        out
    }

    fn campaign_count_actions(&self) -> Vec<Action> {
        let Pending::CampaignCount { location, .. } = self.pending else {
            return Vec::new();
        };
        let p = self.current_player();
        let e = self.loyalty[p as usize];
        if self.has_capability(p, 51) {
            return self.battle_groups(location, true);
        }
        let n = self.armies[e as usize][location as usize];
        (1..=n).map(Action::Amount).collect()
    }

    fn defending_empires(&self, location: u8) -> Vec<Empire> {
        let mut out = Vec::new();
        for e in [Empire::Britain, Empire::Russia, Empire::Afghan] {
            if e == self.loyalty[self.current_player() as usize] {
                continue;
            }
            let armies = self.armies[e as usize][location as usize] > 0;
            let tribes: u8 = (0..self.players)
                .filter(|&p| self.loyalty[p as usize] == e)
                .map(|p| self.tribes[p as usize][location as usize])
                .sum();
            let roads =
                connections_at(location).any(|conn| self.roads[e as usize][conn as usize] > 0);
            if armies || tribes > 0 || roads {
                out.push(e);
            }
        }
        out
    }

    fn campaign_defender_actions(&self) -> Vec<Action> {
        let Pending::CampaignAttack { location, .. } = self.pending else {
            return Vec::new();
        };
        let mut out: Vec<Action> = self
            .defending_empires(location)
            .into_iter()
            .map(Action::Empire)
            .collect();
        out.push(Action::Done);
        out
    }

    /// What each possible defender would offer, so a player can click the unit to attack directly.
    fn attacks_by_defender(&self, id: u8, location: u8) -> serde_json::Value {
        let attacks = self
            .defending_empires(location)
            .into_iter()
            .map(|defender| {
                let mut next = self.clone();
                next.pending = Pending::CampaignAttack {
                    card: id,
                    location,
                    defender,
                    left: self.campaign_rank,
                };
                let name = crate::cards::EMPIRE_NAMES[defender as usize];
                (
                    name.to_string(),
                    serde_json::json!(next.campaign_attack_actions()),
                )
            });
        serde_json::Value::Object(attacks.collect())
    }

    fn player_has_spy_at(&self, player: u8, location: u8) -> bool {
        (0..CARD_COUNT as usize).any(|id| {
            is_regular(id as u8)
                && card(id as u8).location == location
                && self.spies[id].count_of(player) > 0
        })
    }

    fn spy_owners_at(&self, location: u8, exclude: u8) -> Vec<u8> {
        (0..self.players)
            .filter(|&p| p != exclude && self.player_has_spy_at(p, location))
            .collect()
    }

    fn campaign_attack_actions(&self) -> Vec<Action> {
        let Pending::CampaignAttack {
            location,
            defender,
            left,
            ..
        } = self.pending
        else {
            return Vec::new();
        };
        let p = self.current_player();
        let force = if self.has_capability(p, 51) {
            self.expansion.campaign_group.iter().sum::<u8>()
        } else {
            self.armies[self.loyalty[p as usize] as usize][location as usize]
        };
        if left == 0 || force == 0 {
            return vec![Action::Done];
        }
        let army_count = self.armies[defender as usize][location as usize]
            + (0..self.players)
                .filter(|&q| self.loyalty[q as usize] == defender && self.has_capability(q, 51))
                .map(|q| self.tribes[q as usize][location as usize])
                .sum::<u8>();
        let mut out = Vec::new();
        if self.armies[defender as usize][location as usize] > 0 {
            out.push(Action::Attack(Target::Army));
        }
        for q in 0..self.players {
            if self.loyalty[q as usize] == defender
                && self.tribes[q as usize][location as usize] > 0
                && (self.campaign_intel || army_count == 0 || self.has_capability(q, 51))
            {
                out.push(Action::Attack(Target::Tribe(q)));
            }
        }
        if self.campaign_intel || army_count == 0 {
            for conn in connections_at(location) {
                if self.roads[defender as usize][conn as usize] > 0 {
                    out.push(Action::Attack(Target::Road(conn)));
                }
            }
        }
        if self.favor[Empire::Russia as usize] == Some(p)
            && !self.campaign_boosted
            && self.campaign_rank < 3
            && self.rupees[p as usize] >= 1
        {
            out.push(Action::Yes);
        }
        out.push(Action::Done);
        out
    }

    fn overthrow_actions(&self) -> Vec<Action> {
        let Pending::Overthrow {
            location, victim, ..
        } = self.pending
        else {
            return Vec::new();
        };
        self.tableaus[victim as usize]
            .iter()
            .copied()
            .filter(|&id| {
                !is_topple(id) && card(id).mode == Mode::Political && card(id).location == location
            })
            .map(Action::Card)
            .collect()
    }

    // ------------------------------------------------------------------
    // Apply
    // ------------------------------------------------------------------

    pub fn apply(&mut self, action: Action) -> Result<(), Illegal> {
        if self.over {
            return Err(Illegal("game is over"));
        }
        if !self.legal_actions().contains(&action) {
            return Err(Illegal("illegal action"));
        }
        self.apply_legal(action);
        Ok(())
    }

    /// `apply` without the legality re-check, for search that
    /// pick from `legal_actions()`. Untrusted input must go through `apply`.
    pub fn apply_legal(&mut self, action: Action) {
        self.apply_held(action);
        // Done is a skip, never a step: a turn with nothing left ends by itself.
        while self.turn_is_spent() {
            self.end_turn();
        }
    }

    /// `apply_legal` without ending a spent turn, so a preview can show the
    /// last action before the turn's end draws new cards.
    pub fn apply_held(&mut self, action: Action) {
        debug_assert!(!self.over && self.legal_actions().contains(&action));
        self.events.clear();
        if !self.apply_optional_expansion(action) {
            self.apply_unchecked(action);
        }
    }

    /// Nothing is left of the current turn but its automatic end.
    /// A game played by the AI (search, the browser AI): see `ai_rules`.
    pub fn new_ai(config: Config) -> Result<State, Illegal> {
        State::new(config).map(|state| State {
            ai_rules: true,
            ..state
        })
    }

    pub fn turn_is_spent(&self) -> bool {
        !self.over
            && self.decision.kind == DecisionKind::Turn
            && self.legal_actions() == [Action::Done]
    }

    fn apply_unchecked(&mut self, action: Action) {
        let was_interrupt = is_interrupt_kind(self.decision.kind);
        if !was_interrupt
            && !matches!(
                self.expansion.pending,
                expansion::ExpansionPending::Activation(_)
                    | expansion::ExpansionPending::Release { .. }
                    | expansion::ExpansionPending::Reaction { .. }
            )
        {
            self.expansion.release_offered = [false; PLAYERS_MAX];
            self.reset_activation_windows();
        }

        match self.decision.kind {
            DecisionKind::Headline
            | DecisionKind::ExpansionPurchase
            | DecisionKind::AugmentTarget
            | DecisionKind::CapabilityAction
            | DecisionKind::WazirHost
            | DecisionKind::Consolidate
            | DecisionKind::Reaction
            | DecisionKind::EventChoice => self.apply_expansion(action),
            DecisionKind::SetupLoyalty => self.apply_setup(action),
            DecisionKind::Turn => self.apply_turn(action),
            DecisionKind::PlayRoads => self.apply_roads(action),
            DecisionKind::BonusRupee => self.apply_bonus(action),
            DecisionKind::CleanupDiscard => self.apply_cleanup(action),
            DecisionKind::PurgeCard => self.apply_purge_card(action),
            DecisionKind::CullDiscard => self.apply_cull_discard(action),
            DecisionKind::TravelStart => self.apply_travel_start(action),
            DecisionKind::TravelStep => self.apply_travel_step(action),
            DecisionKind::TravelBand => self.apply_travel_band(action),
            DecisionKind::CounterTarget => self.apply_counter_target(action),
            DecisionKind::CounterSpy => self.apply_counter_spy(action),
            DecisionKind::BribeTarget => self.apply_bribe_target(action),
            DecisionKind::BribeSide => self.apply_bribe_side(action),
            DecisionKind::AssassinTarget => self.apply_assassin_target(action),
            DecisionKind::AssassinSpy => self.apply_assassin_spy(action),
            DecisionKind::TakePrize => self.apply_take_prize(action),
            DecisionKind::CommerceTake => self.apply_commerce(action),
            DecisionKind::GiftSlot => self.apply_gift(action),
            DecisionKind::GiftAmount => self.apply_gift_amount(action),
            DecisionKind::PaymentRow => self.apply_payment_row(action),
            DecisionKind::TaxTake => self.apply_tax_take(action),
            DecisionKind::TaxAmount => self.apply_tax_amount(action),
            DecisionKind::CampaignLocation => self.apply_campaign_location(action),
            DecisionKind::CampaignMove => self.apply_campaign_move(action),
            DecisionKind::CampaignCount => self.apply_campaign_count(action),
            DecisionKind::CampaignDefender => self.apply_campaign_defender(action),
            DecisionKind::CampaignAttack => self.apply_campaign_attack(action),
            DecisionKind::Overthrow => self.apply_overthrow(action),
            DecisionKind::BadalSpend => self.apply_badal_spend(action),
            DecisionKind::BadalTake => self.apply_badal_take(action),
            DecisionKind::BadalSource => self.apply_badal_source(action),
            DecisionKind::LeveragedChoice => self.apply_leveraged_choice(action),
            DecisionKind::Recycle => self.apply_recycle(action),
            DecisionKind::HoneymoonCard => self.apply_honeymoon_card(action),
            DecisionKind::CampaignConsent => self.apply_campaign_consent(action),
            DecisionKind::ConsentResponse => self.apply_consent_response(action),
            DecisionKind::HandSalePrice => self.apply_hand_sale_price(action),
            DecisionKind::HandSaleCard => self.apply_hand_sale_card(action),
            DecisionKind::HandSaleResponse => self.apply_hand_sale_response(action),
            DecisionKind::PlayPay => self.apply_play_pay(action),
            DecisionKind::DiscountAmount => self.apply_discount_amount(action),
            DecisionKind::DiscountResponse => self.apply_discount_response(action),
        }
        if !self.over {
            self.default_loyalty();
            self.update_favor();
            if !was_interrupt {
                self.start_interrupt();
            }
            self.check_capability_activation();
            self.check_prisoner_release();
        }
    }

    fn set_decision(&mut self, player: u8, kind: DecisionKind) {
        self.decision = Decision { player, kind };
    }

    fn apply_setup(&mut self, action: Action) {
        let Action::Loyalty(empire) = action else {
            return;
        };
        let p = self.decision.player;
        self.loyalty[p as usize] = empire;
        self.starting_loyalty[p as usize] = true;
        self.seat_number[p as usize] = self.loyalty_card_number(p);
        self.setup_done += 1;
        if self.setup_done == self.players {
            let mut order: Vec<u8> = (0..self.players).collect();
            order.sort_by_key(|&p| self.seat_number[p as usize]);
            self.order[..self.players as usize].copy_from_slice(&order);
            self.turn = 0;
            self.update_favor();
            self.set_decision(self.current_player(), DecisionKind::Turn);
        } else {
            self.set_decision(self.loyalty_choosers()[0], DecisionKind::SetupLoyalty);
        }
    }

    fn apply_turn(&mut self, action: Action) {
        if self.apply_expansion_turn(action) {
            return;
        }
        match action {
            Action::Purchase { row, col } => self.purchase(row, col),
            Action::Play { card: id, side } => self.play_card(id, side),
            Action::Discard { card: id } => self.discard_action(id),
            Action::Ability { card: id, ability } => self.start_ability(id, ability),
            Action::PurchasePlayer(seller) => {
                self.pending = Pending::HandSale {
                    seller,
                    price: 0,
                    card: None,
                };
                self.set_decision(seller, DecisionKind::HandSaleCard);
            }
            Action::Done => self.end_turn(),
            _ => {}
        }
    }

    fn purchase(&mut self, row: u8, col: u8) {
        let p = self.current_player();
        let Some(id) = self.market[row as usize][col as usize] else {
            return;
        };
        let per = if self.regime == Mode::Military { 2 } else { 1 };
        if !self.pay_market_left(row, col, per) {
            return;
        }
        let gained = self.market_rupees[row as usize][col as usize];
        self.gain(p, gained);
        self.market_rupees[row as usize][col as usize] = 0;
        self.market[row as usize][col as usize] = None;
        self.place[id as usize] = Place::Discard;
        self.paid_actions += 1;
        self.events.push(format!("purchase {}", id));
        if self.purchase_expansion(id) {
            return;
        }
        if is_topple(id) {
            self.discard.push(id);
            self.topples_left -= 1;
            self.resolve_topple();
        } else {
            self.hands[p as usize].push(id);
            self.place[id as usize] = Place::Hand(p);
            self.set_decision(p, DecisionKind::Turn);
        }
    }

    fn play_card(&mut self, id: u8, side: Side) {
        let p = self.current_player();
        if self.has_capability(p, 45) {
            self.execute_play(id, side, &[0; PLAYERS_MAX]);
            return;
        }
        let location = card(id).location as usize;
        let mut owed = [0u8; PLAYERS_MAX];
        for q in 0..self.players {
            if q != p {
                owed[q as usize] = self.tribes[q as usize][location];
            }
        }
        if owed.iter().all(|&n| n == 0) {
            self.execute_play(id, side, &[0; PLAYERS_MAX]);
            return;
        }
        self.pending = Pending::PlayCost {
            card: id,
            side,
            owed,
            accepted: [0; PLAYERS_MAX],
            resolved: [false; PLAYERS_MAX],
            target: 0,
            offered: 0,
        };
        self.set_decision(p, DecisionKind::PlayPay);
    }

    fn play_pay_actions(&self) -> Vec<Action> {
        let Pending::PlayCost {
            owed,
            accepted,
            resolved,
            ..
        } = self.pending
        else {
            return Vec::new();
        };
        let p = self.current_player();
        if accepted.iter().sum::<u8>() > self.rupees[p as usize] {
            return vec![Action::No];
        }
        let mut out = Vec::new();
        for q in 0..self.players {
            if owed[q as usize] > 0 && !resolved[q as usize] {
                out.push(Action::Player(q));
            }
        }
        let full: u8 = (0..self.players)
            .filter(|&q| owed[q as usize] > 0 && !resolved[q as usize])
            .map(|q| owed[q as usize])
            .sum();
        if accepted.iter().sum::<u8>() + full <= self.rupees[p as usize] {
            out.push(Action::Done);
        }
        out.push(Action::No);
        out
    }

    fn discount_amount_actions(&self) -> Vec<Action> {
        let Pending::PlayCost {
            owed,
            accepted,
            target,
            ..
        } = self.pending
        else {
            return Vec::new();
        };
        let p = self.current_player();
        let room = self.rupees[p as usize].saturating_sub(accepted.iter().sum());
        let mut out: Vec<Action> = (0..=owed[target as usize].min(room))
            .map(Action::Amount)
            .collect();
        out.push(Action::No);
        out
    }

    fn apply_play_pay(&mut self, action: Action) {
        let Pending::PlayCost {
            card: id,
            side,
            owed,
            accepted,
            mut resolved,
            ..
        } = self.pending
        else {
            return;
        };
        let p = self.current_player();
        match action {
            Action::No => self.cancel_play(),
            Action::Done => {
                let mut paid = accepted;
                for q in 0..self.players {
                    if owed[q as usize] > 0 && !resolved[q as usize] {
                        paid[q as usize] = owed[q as usize];
                        resolved[q as usize] = true;
                    }
                }
                if paid.iter().sum::<u8>() <= self.rupees[p as usize] {
                    self.execute_play(id, side, &paid);
                } else {
                    self.cancel_play();
                }
            }
            Action::Player(q) => {
                self.pending = Pending::PlayCost {
                    card: id,
                    side,
                    owed,
                    accepted,
                    resolved,
                    target: q,
                    offered: owed[q as usize],
                };
                self.set_decision(p, DecisionKind::DiscountAmount);
            }
            _ => {}
        }
    }

    fn apply_discount_amount(&mut self, action: Action) {
        let Pending::PlayCost {
            card: id,
            side,
            owed,
            accepted,
            mut resolved,
            target,
            ..
        } = self.pending
        else {
            return;
        };
        let Action::Amount(offer) = action else {
            if action == Action::No {
                self.cancel_play();
            }
            return;
        };
        if offer >= owed[target as usize] {
            resolved[target as usize] = true;
            let mut paid = accepted;
            paid[target as usize] = owed[target as usize];
            self.pending = Pending::PlayCost {
                card: id,
                side,
                owed,
                accepted: paid,
                resolved,
                target,
                offered: 0,
            };
            self.after_cost_answer(id, side);
            return;
        }
        self.pending = Pending::PlayCost {
            card: id,
            side,
            owed,
            accepted,
            resolved,
            target,
            offered: offer,
        };
        self.set_decision(target, DecisionKind::DiscountResponse);
    }

    fn apply_discount_response(&mut self, action: Action) {
        let Pending::PlayCost {
            card: id,
            side,
            owed,
            accepted,
            mut resolved,
            target,
            offered,
        } = self.pending
        else {
            return;
        };
        let mut paid = accepted;
        paid[target as usize] = if action == Action::Yes {
            offered
        } else {
            owed[target as usize]
        };
        resolved[target as usize] = true;
        self.pending = Pending::PlayCost {
            card: id,
            side,
            owed,
            accepted: paid,
            resolved,
            target,
            offered: 0,
        };
        self.after_cost_answer(id, side);
    }

    fn after_cost_answer(&mut self, id: u8, side: Side) {
        let Pending::PlayCost {
            owed,
            accepted,
            resolved,
            ..
        } = self.pending
        else {
            return;
        };
        let p = self.current_player();
        if accepted.iter().sum::<u8>() > self.rupees[p as usize] {
            self.cancel_play();
            return;
        }
        let all_resolved = (0..self.players).all(|q| owed[q as usize] == 0 || resolved[q as usize]);
        if all_resolved {
            self.execute_play(id, side, &accepted);
        } else {
            self.set_decision(p, DecisionKind::PlayPay);
        }
    }

    fn cancel_play(&mut self) {
        self.pending = Pending::None;
        self.events.push("play cancelled".into());
        self.set_decision(self.current_player(), DecisionKind::Turn);
    }

    fn execute_play(&mut self, id: u8, side: Side, paid: &[u8; PLAYERS_MAX]) {
        let p = self.current_player();
        let c = card(id);
        for q in 0..self.players {
            let n = paid[q as usize];
            if n > 0 {
                self.rupees[p as usize] -= n;
                self.gain(q, n);
            }
        }
        if let Some(pos) = self.hands[p as usize].iter().position(|&x| x == id) {
            self.hands[p as usize].remove(pos);
        }
        match side {
            Side::Left => self.tableaus[p as usize].insert(0, id),
            Side::Right => self.tableaus[p as usize].push(id),
        }
        self.place[id as usize] = Place::Tableau(p);
        self.paid_actions += 1;
        self.events.push(format!("play {}", id));
        if c.is_patriot() {
            self.set_loyalty(p, c.patriot.unwrap());
        }
        for &slot in c.slots {
            match slot {
                Slot::Leveraged => self.gain(p, c.rank),
                Slot::Regime(mode) => self.regime = mode,
                _ => {}
            }
        }
        self.after_play_effects(id);
    }

    fn after_play_effects(&mut self, id: u8) {
        self.pending = Pending::PlayPlace { card: id, stage: 0 };
        self.advance_play(id, 0);
    }

    fn advance_play(&mut self, id: u8, mut stage: u8) {
        let p = self.current_player();
        let c = card(id);
        let rank = self.effective_rank(id);
        loop {
            if stage >= 3 {
                self.pending = Pending::None;
                self.set_decision(p, DecisionKind::Turn);
                return;
            }
            let (kind, count, applies) = match stage {
                0 => (RecycleKind::Cylinder, 1, c.slots.contains(&Slot::Garrison)),
                1 => (RecycleKind::Cube, 1, c.slots.contains(&Slot::Informants)),
                2 => match c.mode {
                    Mode::Military => (RecycleKind::Cylinder, rank, true),
                    Mode::Intelligence => (RecycleKind::Cube, rank, true),
                    Mode::Political => (RecycleKind::Cube, rank, true),
                    Mode::Economic => (RecycleKind::Cylinder, rank, true),
                },
                _ => {
                    stage = 3;
                    continue;
                }
            };
            if applies && self.start_scarce_play(id, stage, count) {
                return;
            }
            if !applies || count == 0 {
                stage += 1;
                continue;
            }
            let free = match kind {
                RecycleKind::Cube => self.free_cubes(p),
                RecycleKind::Cylinder => self.free_cylinders(p),
            };
            if free >= count {
                self.place_play_stage(id, stage, count);
                return;
            }
            self.pending = Pending::PlayRecycle {
                card: id,
                stage,
                kind,
                needed: count - free,
                count,
            };
            self.set_decision(p, DecisionKind::Recycle);
            return;
        }
    }

    fn place_play_stage(&mut self, id: u8, stage: u8, count: u8) {
        let p = self.current_player();
        let c = card(id);
        let e = self.loyalty[p as usize];
        match stage {
            0 => self.place_army(e, c.location),
            1 => self.place_spy(p, id, SpyZone::Center),
            2 => match c.mode {
                Mode::Military => {
                    for _ in 0..count {
                        self.place_army(e, c.location);
                    }
                }
                Mode::Intelligence => {
                    for _ in 0..count {
                        self.place_spy(p, id, SpyZone::Center);
                    }
                }
                Mode::Political => {
                    for _ in 0..count {
                        self.place_tribe(p, c.location);
                    }
                }
                Mode::Economic => {
                    if connections_at(c.location).count() == 1 {
                        let conn = connections_at(c.location).next().unwrap();
                        for _ in 0..count {
                            self.place_road(e, conn);
                        }
                    } else {
                        self.pending = Pending::Roads {
                            card: id,
                            remaining: count,
                        };
                        self.set_decision(p, DecisionKind::PlayRoads);
                        return;
                    }
                }
            },
            _ => {}
        }
        self.advance_play(id, stage + 1);
    }

    fn recycle_sources(&self, player: u8) -> Vec<RecycleSource> {
        let p = player as usize;
        let mut out = Vec::new();
        for loc in 0..LOCATIONS {
            if self.tribes[p][loc] > 0 {
                out.push(RecycleSource::Tribe(loc as u8));
            }
        }
        for id in 0..CARD_COUNT as usize {
            let s = &self.spies[id];
            for (zone, n) in [
                (SpyZone::Center, s.center[p]),
                (SpyZone::Patriot, s.patriot[p]),
                (SpyZone::Prize, s.prize[p]),
            ] {
                if n > 0 {
                    out.push(RecycleSource::Spy {
                        card: id as u8,
                        zone,
                    });
                }
            }
        }
        for gift in 0..3 {
            if self.gifts[p][gift] {
                out.push(RecycleSource::Gift(gift as u8));
            }
        }
        out
    }

    fn cylinder_sources(&self, player: u8) -> Vec<RecycleSource> {
        let e = self.loyalty[player as usize] as usize;
        let mut out = Vec::new();
        for loc in 0..LOCATIONS {
            if self.armies[e][loc] > 0 {
                out.push(RecycleSource::Army(loc as u8));
            }
        }
        for conn in 0..CONNECTIONS {
            if self.roads[e][conn] > 0 {
                out.push(RecycleSource::Road(conn as u8));
            }
        }
        out
    }

    fn remove_recycle_source(&mut self, player: u8, source: RecycleSource) -> bool {
        let p = player as usize;
        match source {
            RecycleSource::Tribe(loc) => {
                if self.tribes[p][loc as usize] == 0 {
                    return false;
                }
                self.tribes[p][loc as usize] -= 1;
            }
            RecycleSource::Spy { card: id, zone } => {
                return self.remove_spy(player, id, zone);
            }
            RecycleSource::Gift(slot) => {
                if !self.gifts[p][slot as usize] {
                    return false;
                }
                self.gifts[p][slot as usize] = false;
            }
            RecycleSource::Army(loc) => {
                let e = self.loyalty[p] as usize;
                if self.armies[e][loc as usize] == 0 {
                    return false;
                }
                self.armies[e][loc as usize] -= 1;
            }
            RecycleSource::Road(conn) => {
                let e = self.loyalty[p] as usize;
                if self.roads[e][conn as usize] == 0 {
                    return false;
                }
                self.roads[e][conn as usize] -= 1;
            }
        }
        true
    }

    fn recycle_actions(&self) -> Vec<Action> {
        let p = self.decision.player;
        let sources = match self.pending {
            Pending::PlayRecycle {
                kind: RecycleKind::Cylinder,
                ..
            } => self.cylinder_sources(p),
            Pending::PlayRecycle { .. }
            | Pending::CoupRecycle { .. }
            | Pending::GiftRecycle { .. } => self.recycle_sources(p),
            _ => Vec::new(),
        };
        if sources.is_empty() {
            vec![Action::Done]
        } else {
            sources.into_iter().map(Action::Recycle).collect()
        }
    }

    fn free_cubes(&self, player: u8) -> u8 {
        10u8.saturating_sub(self.cubes_used(player))
    }

    fn free_cylinders(&self, player: u8) -> u8 {
        self.expansion.force_pools[self.loyalty[player as usize] as usize]
            .saturating_sub(self.cylinders_used(self.loyalty[player as usize]))
    }

    fn apply_recycle(&mut self, action: Action) {
        let p = self.decision.player;
        let pending = self.pending;
        let (kind, card_id, stage, count, owner, gift_slot) = match pending {
            Pending::PlayRecycle {
                card,
                stage,
                kind,
                needed: _,
                count,
            } => (Some(kind), card, Some(stage), count, 0, None),
            Pending::CoupRecycle {
                card,
                owner,
                needed: _,
                count,
            } => (None, card, None, count, owner, None),
            Pending::GiftRecycle { slot, .. } => (None, 0, None, 1, 0, Some(slot)),
            _ => return,
        };
        if let Action::Recycle(source) = action {
            if !self.remove_recycle_source(p, source) {
                return;
            }
        } else if action != Action::Done {
            return;
        }
        match pending {
            Pending::PlayRecycle { .. } => {
                let kind = kind.unwrap();
                let free = match kind {
                    RecycleKind::Cube => self.free_cubes(p),
                    RecycleKind::Cylinder => self.free_cylinders(p),
                };
                if free >= count {
                    self.place_play_stage(card_id, stage.unwrap(), count);
                } else {
                    self.pending = Pending::PlayRecycle {
                        card: card_id,
                        stage: stage.unwrap(),
                        kind,
                        needed: count - free,
                        count,
                    };
                    self.set_decision(p, DecisionKind::Recycle);
                }
            }
            Pending::CoupRecycle { .. } => {
                let free = self.free_cubes(p);
                if free >= count {
                    self.finish_coup(card_id, owner);
                } else {
                    self.pending = Pending::CoupRecycle {
                        card: card_id,
                        owner,
                        needed: count - free,
                        count,
                    };
                    self.set_decision(p, DecisionKind::Recycle);
                }
            }
            Pending::GiftRecycle { .. } if self.free_cubes(p) >= 1 => {
                self.gifts[p as usize][gift_slot.unwrap() as usize] = true;
                self.pending = Pending::None;
                self.set_decision(p, DecisionKind::Turn);
            }
            Pending::GiftRecycle { .. } => {
                self.pending = Pending::GiftRecycle {
                    slot: gift_slot.unwrap(),
                    needed: 1,
                };
                self.set_decision(p, DecisionKind::Recycle);
            }
            _ => {}
        }
    }

    fn apply_roads(&mut self, action: Action) {
        let Action::Connection(conn) = action else {
            return;
        };
        let Pending::Roads {
            card: id,
            remaining,
        } = self.pending
        else {
            return;
        };
        let p = self.current_player();
        let e = self.loyalty[p as usize];
        let location = card(id).location;
        if !connections_at(location).any(|c| c == conn) {
            return;
        }
        self.place_road(e, conn);
        if remaining <= 1 {
            self.pending = Pending::None;
            self.set_decision(p, DecisionKind::Turn);
        } else {
            self.pending = Pending::Roads {
                card: id,
                remaining: remaining - 1,
            };
        }
    }

    fn discard_action(&mut self, id: u8) {
        let p = self.current_player();
        self.hands[p as usize].retain(|&c| c != id);
        self.place[id as usize] = Place::Discard;
        self.discard.push(id);
        if self.has_capability(p, 48) {
            self.expansion.cruelty_discards += 1;
            if self.expansion.cruelty_discards.is_multiple_of(2) {
                self.expansion.pending = expansion::ExpansionPending::Collect {
                    left: 1,
                    destroy: false,
                };
                self.set_decision(p, DecisionKind::CapabilityAction);
                return;
            }
        } else {
            self.paid_actions += 1;
            self.standard_discards += 1;
            if self.standard_discards == 2 && !self.bonus_actions().is_empty() {
                self.pending = Pending::Cleanup;
                self.set_decision(p, DecisionKind::BonusRupee);
                return;
            }
        }
        self.set_decision(p, DecisionKind::Turn);
    }

    fn apply_hand_sale_price(&mut self, action: Action) {
        let Pending::HandSale { seller, card, .. } = self.pending else {
            return;
        };
        let Action::Amount(price) = action else {
            return;
        };
        self.pending = Pending::HandSale {
            seller,
            card,
            price,
        };
        self.set_decision(self.current_player(), DecisionKind::HandSaleResponse);
    }

    fn apply_hand_sale_card(&mut self, action: Action) {
        let Pending::HandSale { seller, .. } = self.pending else {
            return;
        };
        match action {
            Action::Card(id) => {
                self.pending = Pending::HandSale {
                    seller,
                    price: 0,
                    card: Some(id),
                };
                self.set_decision(seller, DecisionKind::HandSalePrice);
            }
            Action::No => {
                self.sale_refused[seller as usize] = true;
                self.pending = Pending::None;
                self.set_decision(self.current_player(), DecisionKind::Turn);
            }
            _ => {}
        }
    }

    fn apply_hand_sale_response(&mut self, action: Action) {
        let Pending::HandSale {
            seller,
            price,
            card: Some(id),
        } = self.pending
        else {
            return;
        };
        let buyer = self.current_player();
        if action == Action::Yes {
            assert!(self.rupees[buyer as usize] >= price);
            assert!(self.hands[buyer as usize].len() < self.hand_size(buyer));
            let pos = self.hands[seller as usize]
                .iter()
                .position(|&x| x == id)
                .unwrap();
            self.hands[seller as usize].remove(pos);
            self.hands[buyer as usize].push(id);
            self.place[id as usize] = Place::Hand(buyer);
            self.rupees[buyer as usize] -= price;
            self.gain(seller, price);
            self.paid_actions += 1;
            self.events.push(format!("hand purchase from {}", seller));
        } else {
            self.sale_refused[seller as usize] = true;
        }
        self.pending = Pending::None;
        self.set_decision(buyer, DecisionKind::Turn);
    }

    fn apply_bonus(&mut self, action: Action) {
        let p = self.current_player();
        match action {
            Action::Player(q) => {
                if self.rupees[q as usize] > 0 {
                    self.rupees[q as usize] -= 1;
                    self.gain(p, 1);
                }
            }
            Action::Market { row, col } => {
                if self.market_rupees[row as usize][col as usize] > 0 {
                    self.market_rupees[row as usize][col as usize] -= 1;
                    self.gain(p, 1);
                }
            }
            _ => return,
        }
        self.pending = Pending::None;
        self.set_decision(p, DecisionKind::Turn);
    }

    fn start_ability(&mut self, id: u8, ability: Ability) {
        let p = self.current_player();
        let c = card(id);
        self.used_cards[id as usize] = true;
        self.expansion.reaction_checked = false;
        self.expansion.commerce_earned = false;
        let free = c.slots.iter().any(|&slot| {
            slot_mode(slot) == Some(self.regime)
                && match slot {
                    Slot::Assassinate => ability == Ability::Assassinate,
                    Slot::Travel => ability == Ability::Travel,
                    Slot::CounterEspionage => ability == Ability::CounterEspionage,
                    Slot::Bribe => ability == Ability::Bribe,
                    Slot::Commerce => ability == Ability::Commerce,
                    Slot::Gifts => ability == Ability::Gifts,
                    Slot::Tax => ability == Ability::Tax,
                    Slot::Campaign => ability == Ability::Campaign,
                    _ => false,
                }
        });
        if !free {
            self.paid_actions += 1;
        }
        if self.badal_enabled
            && ability_uses_rank(ability)
            && self.effective_rank(id) < 3
            && self.badal[p as usize] > 0
        {
            self.pending = Pending::Ability {
                card: id,
                ability,
                rank: self.effective_rank(id),
            };
            self.set_decision(p, DecisionKind::BadalSpend);
        } else {
            self.dispatch_ability(id, ability, self.effective_rank(id));
        }
    }

    fn dispatch_ability(&mut self, id: u8, ability: Ability, rank: u8) {
        let p = self.current_player();
        match ability {
            Ability::Travel => {
                self.pending = Pending::Travel {
                    card: 0,
                    zone: SpyZone::Center,
                    steps: rank,
                    dest: 0,
                    moved: false,
                };
                self.set_decision(p, DecisionKind::TravelStart);
            }
            Ability::CounterEspionage => {
                self.pending = Pending::Counter {
                    card: 0,
                    left: rank,
                };
                self.set_decision(p, DecisionKind::CounterTarget);
            }
            Ability::Bribe => self.set_decision(p, DecisionKind::BribeTarget),
            Ability::Assassinate => self.set_decision(p, DecisionKind::AssassinTarget),
            Ability::Commerce => {
                self.pending = Pending::Commerce {
                    card: id,
                    left: rank,
                };
                self.set_decision(p, DecisionKind::CommerceTake);
            }
            Ability::Gifts => {
                self.pending = Pending::Gift {
                    rank,
                    recipient: None,
                };
                self.set_decision(p, DecisionKind::GiftSlot);
            }
            Ability::Tax => {
                self.pending = Pending::Tax {
                    card: id,
                    left: rank,
                    target: 0,
                };
                self.set_decision(p, DecisionKind::TaxTake);
            }
            Ability::Campaign => {
                self.campaign_boosted = false;
                self.campaign_acting = id;
                self.campaign_rank = rank;
                self.campaign_intel = false;
                self.campaign_consent_asked = [false; PLAYERS_MAX];
                self.set_decision(p, DecisionKind::CampaignLocation);
            }
        }
    }

    fn badal_spend_actions(&self) -> Vec<Action> {
        let Pending::Ability { rank, .. } = self.pending else {
            return Vec::new();
        };
        let p = self.current_player();
        let max = (3 - rank).min(self.badal[p as usize]);
        (0..=max).map(Action::Amount).collect()
    }

    fn apply_badal_spend(&mut self, action: Action) {
        let Pending::Ability {
            card: id,
            ability,
            rank,
        } = self.pending
        else {
            return;
        };
        let Action::Amount(n) = action else {
            return;
        };
        let p = self.current_player();
        let used = n.min(self.badal[p as usize]);
        self.badal[p as usize] -= used;
        self.badal_bank += used;
        self.dispatch_ability(id, ability, (rank + used).min(3));
    }

    // ------------------------------------------------------------------
    // Cleanup and turn end
    // ------------------------------------------------------------------

    fn end_turn(&mut self) {
        self.expansion.cleanup_row = Some(0);
        self.continue_end_turn();
    }

    fn continue_end_turn(&mut self) {
        self.auto_discard_market();
        if self.over || self.expansion.cleanup_row.is_some() {
            return;
        }
        let p = self.current_player();
        if self.tableaus[p as usize].len() > self.tableau_size(p) {
            self.pending = Pending::Cleanup;
            self.set_decision(p, DecisionKind::CleanupDiscard);
        } else {
            self.finish_cleanup();
        }
    }

    fn auto_discard_market(&mut self) {
        let start = self.expansion.cleanup_row.unwrap_or(0);
        for row in start..2 {
            self.expansion.cleanup_row = Some(row + 1);
            let Some(id) = self.market[row][0] else {
                continue;
            };
            if !is_topple(id) && !is_headline(id) && !(is_regular(id) && card(id).is_patriot()) {
                continue;
            }
            let rupees = self.market_rupees[row][0];
            self.market[row][0] = None;
            self.market_rupees[row][0] = 0;
            if let Some(next) = (1..6).find(|&c| self.market[row][c].is_some()) {
                self.market_rupees[row][next] =
                    self.market_rupees[row][next].saturating_add(rupees);
            }
            self.place[id as usize] = Place::Discard;
            self.discard.push(id);
            if is_topple(id) {
                self.topples_left -= 1;
                if self.topples_left == 0 {
                    self.over = true;
                    self.winner = if self.nation_building {
                        self.vp_winner()
                    } else {
                        self.tie_winner()
                    };
                    self.end_reason = Some(EndReason::FinalTopple);
                    return;
                }
            } else if is_headline(id) {
                self.headline_removed();
                self.expansion.cleanup_resolving = true;
                self.resolve_headline(id);
                self.expansion.cleanup_resolving = false;
                if !matches!(self.expansion.pending, expansion::ExpansionPending::None)
                    || !self.payment_queue.is_empty()
                {
                    return;
                }
            }
        }
        self.expansion.cleanup_row = None;
    }

    fn apply_cleanup(&mut self, action: Action) {
        let Action::Card(id) = action else {
            return;
        };
        let p = self.current_player();
        self.discard_tableau_card(p, id);
        if self.over {
            return;
        }
        if self.tableaus[p as usize].len() > self.tableau_size(p) {
            self.set_decision(p, DecisionKind::CleanupDiscard);
        } else {
            self.finish_cleanup();
        }
    }

    fn finish_cleanup(&mut self) {
        self.expansion.cleanup_row = None;
        self.refresh_market();
        self.expansion.wazir_hosts = [None; 6];
        self.expansion.wazir_used = [false; 6];
        self.expansion.cruelty_discards = 0;
        self.expansion.campaign_removals = [0; PLAYERS_MAX];
        self.expansion.loyalty_changed = [false; PLAYERS_MAX];
        self.paid_actions = 0;
        self.standard_discards = 0;
        self.used_cards = [false; CARD_COUNT as usize];
        self.blocked = [false; CARD_COUNT as usize];
        self.turn = (self.turn + 1) % self.players;
        self.badal_taken_this_turn = [false; PLAYERS_MAX];
        self.sale_refused = [false; PLAYERS_MAX];
        self.pending = Pending::None;
        self.set_decision(self.current_player(), DecisionKind::Turn);
        self.opening_claim();
    }

    fn refresh_market(&mut self) {
        for row in 0..2 {
            let mut cards: Vec<(u8, u8)> = Vec::new();
            for col in 0..6 {
                if let Some(id) = self.market[row][col] {
                    cards.push((id, self.market_rupees[row][col]));
                }
            }
            self.market[row] = [None; 6];
            self.market_rupees[row] = [0; 6];
            for (col, (id, rupees)) in cards.into_iter().enumerate() {
                self.market[row][col] = Some(id);
                self.market_rupees[row][col] = rupees;
                self.place[id as usize] = Place::Market(row as u8, col as u8);
            }
            for col in 0..6 {
                if self.market[row][col].is_some() {
                    continue;
                }
                let Some(id) = self.draw() else {
                    continue;
                };
                self.market[row][col] = Some(id);
                self.market_rupees[row][col] = 0;
                self.place[id as usize] = Place::Market(row as u8, col as u8);
            }
        }
    }

    fn discard_tableau_card(&mut self, player: u8, id: u8) {
        if let Some(pos) = self.tableaus[player as usize].iter().position(|&x| x == id) {
            self.tableaus[player as usize].remove(pos);
        }
        self.clear_spies(id);
        self.place[id as usize] = Place::Discard;
        self.discard.push(id);
        self.leveraged_discard(player, id);
        self.discard_augments(id);
    }

    fn return_tableau_to_hand(&mut self, player: u8, id: u8) {
        let pos = self.tableaus[player as usize]
            .iter()
            .position(|&x| x == id)
            .unwrap();
        self.tableaus[player as usize].remove(pos);
        self.clear_spies(id);
        self.place[id as usize] = Place::Hand(player);
        self.hands[player as usize].push(id);
        self.leveraged_discard(player, id);
        self.discard_augments(id);
    }

    fn leveraged_discard(&mut self, player: u8, id: u8) {
        if !card(id).slots.contains(&Slot::Leveraged) {
            return;
        }
        let rank = self.effective_rank(id);
        let paid = self.rupees[player as usize].min(rank);
        self.rupees[player as usize] -= paid;
        if rank > paid {
            self.leveraged_queue.push((player, rank - paid));
        }
        self.leveraged_favor_queue += 1;
    }

    fn note_badal(&mut self, victim: u8) {
        if !self.badal_enabled || victim == self.current_player() || victim >= self.players {
            return;
        }
        if self.badal_taken_this_turn[victim as usize] || self.badal_queue.contains(&victim) {
            return;
        }
        if self.badal_bank == 0 && self.badal.iter().all(|&n| n == 0) {
            return;
        }
        self.badal_queue.push(victim);
    }

    fn badal_available(&self, victim: u8) -> bool {
        self.badal_enabled
            && victim < self.players
            && !self.badal_taken_this_turn[victim as usize]
            && (self.badal_bank > 0 || self.badal.iter().any(|&n| n > 0))
    }

    fn start_interrupt(&mut self) {
        if self.interrupt_resume.is_some() {
            return;
        }
        if self.badal_queue.is_empty()
            && self.leveraged_queue.is_empty()
            && self.payment_queue.is_empty()
            && self.leveraged_favor_queue == 0
        {
            return;
        }
        self.interrupt_resume = Some((self.decision, self.pending));
        self.prompt_interrupt();
    }

    fn prompt_interrupt(&mut self) {
        loop {
            if let Some(&(player, _)) = self.payment_queue.first() {
                self.decision = Decision {
                    player,
                    kind: DecisionKind::PaymentRow,
                };
                self.pending = Pending::None;
                return;
            }
            while let Some(victim) = self.badal_queue.first().copied() {
                self.badal_queue.remove(0);
                if self.badal_available(victim) {
                    self.decision = Decision {
                        player: victim,
                        kind: DecisionKind::BadalTake,
                    };
                    self.pending = Pending::None;
                    return;
                }
            }
            if let Some(&(player, due)) = self.leveraged_queue.first() {
                if due > 0 {
                    self.decision = Decision {
                        player,
                        kind: DecisionKind::LeveragedChoice,
                    };
                    self.pending = Pending::None;
                    return;
                }
                self.leveraged_queue.remove(0);
                continue;
            }
            while self.leveraged_favor_queue > 0 {
                self.leveraged_favor_queue -= 1;
                self.update_favor();
                if let Some(holder) = self.favor[Empire::Britain as usize] {
                    self.gain(holder, 1);
                }
            }
            if let Some((decision, pending)) = self.interrupt_resume.take() {
                self.decision = decision;
                self.pending = pending;
                self.normalize_after_interrupt();
            }
            return;
        }
    }

    fn normalize_after_interrupt(&mut self) {
        if self.expansion.cleanup_row.is_some()
            && matches!(self.expansion.pending, expansion::ExpansionPending::None)
        {
            self.continue_end_turn();
            return;
        }
        match self.decision.kind {
            DecisionKind::CleanupDiscard => {
                let p = self.current_player();
                if self.tableaus[p as usize].len() <= self.tableau_size(p) {
                    self.finish_cleanup();
                }
            }
            DecisionKind::PurgeCard => {
                if let Pending::Purge { index, .. } = self.pending {
                    let player = self.order
                        [((self.turn as usize) + 1 + index as usize) % self.players as usize];
                    if self.excess_cards(player).is_empty() {
                        self.advance_purge();
                    }
                }
            }
            DecisionKind::HoneymoonCard => {
                if let Pending::Honeymoon { index, .. } = self.pending {
                    let player = self.order
                        [((self.turn as usize) + 1 + index as usize) % self.players as usize];
                    if self.tableaus[player as usize].is_empty() {
                        self.advance_honeymoon(index);
                    }
                }
            }
            DecisionKind::Recycle => {
                let p = self.decision.player;
                match self.pending {
                    Pending::PlayRecycle {
                        card,
                        stage,
                        kind,
                        count,
                        ..
                    } => {
                        let free = match kind {
                            RecycleKind::Cube => self.free_cubes(p),
                            RecycleKind::Cylinder => self.free_cylinders(p),
                        };
                        if free >= count {
                            self.place_play_stage(card, stage, count);
                        } else {
                            self.pending = Pending::PlayRecycle {
                                card,
                                stage,
                                kind,
                                needed: count - free,
                                count,
                            };
                        }
                    }
                    Pending::CoupRecycle {
                        card, owner, count, ..
                    } => {
                        let free = self.free_cubes(p);
                        if free >= count {
                            self.finish_coup(card, owner);
                        } else {
                            self.pending = Pending::CoupRecycle {
                                card,
                                owner,
                                needed: count - free,
                                count,
                            };
                        }
                    }
                    Pending::GiftRecycle { slot, .. } if self.free_cubes(p) >= 1 => {
                        self.gifts[p as usize][slot as usize] = true;
                        self.pending = Pending::None;
                        self.set_decision(p, DecisionKind::Turn);
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }

    fn badal_source_actions(&self) -> Vec<Action> {
        if self.badal_give.is_none() {
            return Vec::new();
        }
        (0..self.players)
            .filter(|&p| self.badal[p as usize] > 0)
            .map(Action::Player)
            .collect()
    }

    fn apply_badal_take(&mut self, action: Action) {
        let victim = self.decision.player;
        match action {
            Action::No => self.prompt_interrupt(),
            Action::Yes => {
                if self.badal_bank > 0 {
                    self.badal_bank -= 1;
                    self.badal[victim as usize] += 1;
                    self.badal_taken_this_turn[victim as usize] = true;
                    self.prompt_interrupt();
                } else {
                    self.badal_give = Some(victim);
                    self.decision = Decision {
                        player: victim,
                        kind: DecisionKind::BadalSource,
                    };
                    self.pending = Pending::None;
                }
            }
            _ => {}
        }
    }

    fn apply_badal_source(&mut self, action: Action) {
        let Action::Player(source) = action else {
            return;
        };
        let Some(victim) = self.badal_give else {
            return;
        };
        if self.badal[source as usize] == 0 {
            return;
        }
        self.badal[source as usize] -= 1;
        self.badal[victim as usize] += 1;
        self.badal_taken_this_turn[victim as usize] = true;
        self.badal_give = None;
        self.prompt_interrupt();
    }

    fn leveraged_choice_actions(&self) -> Vec<Action> {
        let Some(&(player, _)) = self.leveraged_queue.first() else {
            return Vec::new();
        };
        let mut out: Vec<Action> = self
            .recycle_sources(player)
            .into_iter()
            .map(Action::Recycle)
            .collect();
        out.extend(
            self.tableaus[player as usize]
                .iter()
                .copied()
                .map(Action::Card),
        );
        if out.is_empty() {
            out.push(Action::Done);
        }
        out
    }

    fn apply_leveraged_choice(&mut self, action: Action) {
        let Some(&(player, due)) = self.leveraged_queue.first() else {
            return;
        };
        match action {
            Action::Recycle(source) => {
                if !self.remove_recycle_source(player, source) {
                    return;
                }
            }
            Action::Card(id) => {
                if !self.tableaus[player as usize].contains(&id) {
                    return;
                }
                self.discard_tableau_card(player, id);
            }
            Action::Done => {
                self.leveraged_queue[0].1 = 0;
            }
            _ => return,
        }
        let left = due.saturating_sub(1);
        self.leveraged_queue[0].1 = left;
        if left == 0 {
            self.leveraged_queue.remove(0);
            self.prompt_interrupt();
        } else {
            self.set_decision(player, DecisionKind::LeveragedChoice);
        }
    }

    fn set_loyalty(&mut self, player: u8, empire: Empire) {
        self.note_loyalty_change(player);
        let p = player as usize;
        if self.loyalty[p] == empire {
            return;
        }
        self.loyalty[p] = empire;
        self.starting_loyalty[p] = false;
        let old_prizes = std::mem::take(&mut self.prizes[p]);
        for id in old_prizes {
            if card(id).prize == Some(empire) {
                self.prizes[p].push(id);
            } else {
                self.place[id as usize] = Place::Discard;
                self.discard.push(id);
            }
        }
        let old_tableau = std::mem::take(&mut self.tableaus[p]);
        for id in old_tableau {
            if card(id).patriot.is_none() || card(id).patriot == Some(empire) {
                self.tableaus[p].push(id);
            } else {
                self.discard_tableau_card(player, id);
            }
        }
        self.gifts[p] = [false; 3];
        if player == self.current_player() {
            self.end_campaign();
        }
    }

    /// The attacker's loyalty changed mid-campaign (a Jihad tribe lost, its card
    /// discarded): the battle group is no longer theirs, and E12.1.3 forbids
    /// attacking their new empire. Back to the turn, also under an open interrupt.
    fn end_campaign(&mut self) {
        let turn = Decision {
            player: self.current_player(),
            kind: DecisionKind::Turn,
        };
        let campaign = |p: Pending| {
            matches!(
                p,
                Pending::CampaignMove { .. }
                    | Pending::CampaignCount { .. }
                    | Pending::CampaignConsent { .. }
                    | Pending::Consent { .. }
                    | Pending::CampaignAttack { .. }
            )
        };
        if campaign(self.pending) {
            (self.decision, self.pending) = (turn, Pending::None);
        }
        if self.interrupt_resume.is_some_and(|(_, p)| campaign(p)) {
            self.interrupt_resume = Some((turn, Pending::None));
        }
    }

    // ------------------------------------------------------------------
    // Travel
    // ------------------------------------------------------------------

    fn track_cards(&self) -> Vec<u8> {
        let mut out = Vec::new();
        for i in 0..self.players as usize {
            let p = self.order[i] as usize;
            out.extend(
                self.tableaus[p]
                    .iter()
                    .copied()
                    .filter(|&id| !is_topple(id)),
            );
        }
        out
    }

    fn apply_travel_start(&mut self, action: Action) {
        match action {
            Action::Done => {
                self.pending = Pending::None;
                self.set_decision(self.current_player(), DecisionKind::Turn);
            }
            Action::Spy { card: id, zone } => {
                let Pending::Travel { steps, .. } = self.pending else {
                    return;
                };
                self.pending = Pending::Travel {
                    card: id,
                    zone,
                    steps,
                    dest: 0,
                    moved: false,
                };
                self.set_decision(self.current_player(), DecisionKind::TravelStep);
            }
            _ => {}
        }
    }

    fn apply_travel_step(&mut self, action: Action) {
        let Pending::Travel {
            card: id,
            zone,
            steps,
            ..
        } = self.pending
        else {
            return;
        };
        let p = self.current_player();
        let action = if let Action::Step(dir) = action {
            let track = self.track_cards();
            let pos = track.iter().position(|&x| x == id).unwrap();
            Action::Card(
                track[if dir < 0 {
                    (pos + track.len() - 1) % track.len()
                } else {
                    (pos + 1) % track.len()
                }],
            )
        } else {
            action
        };
        match action {
            Action::Done => {
                self.pending = Pending::None;
                self.set_decision(p, DecisionKind::Turn);
            }
            Action::Spy {
                card: new_card,
                zone: new_zone,
            } => {
                self.pending = Pending::Travel {
                    card: new_card,
                    zone: new_zone,
                    steps,
                    dest: 0,
                    moved: false,
                };
                self.set_decision(p, DecisionKind::TravelStep);
            }
            Action::Card(dest) => {
                self.remove_spy(p, id, zone);
                let own = self.place[dest as usize] == Place::Tableau(p);
                let c = card(dest);
                let bands = !own && (c.patriot.is_some() || c.prize.is_some());
                if bands {
                    let left = steps - 1;
                    self.pending = Pending::Travel {
                        card: id,
                        zone,
                        steps: left,
                        dest,
                        moved: true,
                    };
                    if self.travel_band_actions().is_empty() {
                        self.place_spy(p, dest, SpyZone::Center);
                        self.pending = Pending::Travel {
                            card: dest,
                            zone: SpyZone::Center,
                            steps: left,
                            dest: 0,
                            moved: true,
                        };
                        if left == 0 {
                            self.pending = Pending::None;
                            self.set_decision(p, DecisionKind::Turn);
                        } else {
                            self.set_decision(p, DecisionKind::TravelStep);
                        }
                    } else {
                        self.set_decision(p, DecisionKind::TravelBand);
                    }
                } else {
                    self.place_spy(p, dest, SpyZone::Center);
                    if steps <= 1 {
                        self.pending = Pending::None;
                        self.set_decision(p, DecisionKind::Turn);
                    } else {
                        self.pending = Pending::Travel {
                            card: dest,
                            zone: SpyZone::Center,
                            steps: steps - 1,
                            dest: 0,
                            moved: true,
                        };
                        self.set_decision(p, DecisionKind::TravelStep);
                    }
                }
            }
            _ => {}
        }
    }

    fn apply_travel_band(&mut self, action: Action) {
        let Pending::Travel { steps, dest, .. } = self.pending else {
            return;
        };
        let p = self.current_player();
        let zone = match action {
            Action::Done => SpyZone::Center,
            Action::Band(BandKind::Patriot) => SpyZone::Patriot,
            Action::Band(BandKind::Prize) => SpyZone::Prize,
            _ => return,
        };
        self.place_spy(p, dest, zone);
        let left = steps;
        if left == 0 {
            self.pending = Pending::None;
            self.set_decision(p, DecisionKind::Turn);
        } else {
            self.pending = Pending::Travel {
                card: dest,
                zone,
                steps: left,
                dest: 0,
                moved: true,
            };
            self.set_decision(p, DecisionKind::TravelStep);
        }
    }

    // ------------------------------------------------------------------
    // Intelligence actions
    // ------------------------------------------------------------------

    fn apply_counter_target(&mut self, action: Action) {
        match action {
            Action::Done => {
                self.pending = Pending::None;
                self.set_decision(self.current_player(), DecisionKind::Turn);
            }
            Action::Card(id) => {
                let Pending::Counter { left, .. } = self.pending else {
                    return;
                };
                self.pending = Pending::Counter { card: id, left };
                self.set_decision(self.current_player(), DecisionKind::CounterSpy);
            }
            _ => {}
        }
    }

    fn apply_counter_spy(&mut self, action: Action) {
        let Pending::Counter { card: id, left } = self.pending else {
            return;
        };
        let p = self.current_player();
        match action {
            Action::Done => {
                self.pending = Pending::None;
                self.set_decision(p, DecisionKind::Turn);
            }
            Action::RemoveSpy { player, zone } => {
                if !self.remove_spy(player, id, zone) {
                    return;
                }
                self.note_badal(player);
                let left = left - 1;
                self.pending = Pending::Counter { card: id, left };
                if left == 0 || self.counter_target_actions().len() <= 1 {
                    self.pending = Pending::None;
                    self.set_decision(p, DecisionKind::Turn);
                } else {
                    self.set_decision(p, DecisionKind::CounterTarget);
                }
            }
            _ => {}
        }
    }

    fn apply_bribe_target(&mut self, action: Action) {
        let Action::Card(id) = action else {
            return;
        };
        let p = self.current_player();
        let owner = match self.place[id as usize] {
            Place::Tableau(q) => q,
            _ => return,
        };
        let cost = 2 * self.effective_rank(id);
        if !self.pay_rightmost(p, cost) {
            return;
        }
        self.pending = Pending::Bribe { card: id, owner };
        self.set_decision(p, DecisionKind::BribeSide);
    }

    fn apply_bribe_side(&mut self, action: Action) {
        let Action::Side(side) = action else {
            return;
        };
        let Pending::Bribe { card: id, owner } = self.pending else {
            return;
        };
        let p = self.current_player();
        if let Some(pos) = self.tableaus[owner as usize].iter().position(|&x| x == id) {
            self.tableaus[owner as usize].remove(pos);
        }
        match side {
            Side::Left => self.tableaus[p as usize].insert(0, id),
            Side::Right => self.tableaus[p as usize].push(id),
        }
        self.place[id as usize] = Place::Tableau(p);
        if self.spies[id as usize].patriot[p as usize] > 0 {
            self.spies[id as usize].patriot[p as usize] -= 1;
            self.spies[id as usize].center[p as usize] += 1;
        }
        if self.spies[id as usize].prize[p as usize] > 0 {
            self.spies[id as usize].prize[p as usize] -= 1;
            self.spies[id as usize].center[p as usize] += 1;
        }
        let coup = card(id).mode == Mode::Political
            && self.effective_rank(id)
                >= self.tableaus[owner as usize]
                    .iter()
                    .filter(|&&c| !is_topple(c) && card(c).mode == Mode::Political)
                    .map(|&c| self.effective_rank(c))
                    .max()
                    .unwrap_or(0);
        self.discard_augments(id);
        if coup {
            self.begin_coup(id, owner);
        } else {
            self.after_coup(id);
        }
    }

    fn begin_coup(&mut self, id: u8, owner: u8) {
        let p = self.current_player();
        let location = card(id).location as usize;
        let n = self.tribes[owner as usize][location];
        let free = 10u8.saturating_sub(self.cubes_used(p));
        if free >= n {
            self.convert_tribes(id, owner);
            self.after_coup(id);
        } else {
            self.pending = Pending::CoupRecycle {
                card: id,
                owner,
                needed: n - free,
                count: n,
            };
            self.set_decision(p, DecisionKind::Recycle);
        }
    }

    fn convert_tribes(&mut self, id: u8, owner: u8) {
        let p = self.current_player();
        let location = card(id).location as usize;
        let n = self.tribes[owner as usize][location];
        if n == 0 {
            return;
        }
        self.tribes[owner as usize][location] = 0;
        for _ in 0..n {
            self.place_tribe(p, location as u8);
        }
        self.note_badal(owner);
    }

    fn finish_coup(&mut self, id: u8, owner: u8) {
        self.convert_tribes(id, owner);
        self.after_coup(id);
    }

    fn after_coup(&mut self, id: u8) {
        let p = self.current_player();
        if let Some(empire) = card(id).patriot
            && self.loyalty[p as usize] != empire
        {
            self.set_loyalty(p, empire);
        }
        self.pending = Pending::None;
        self.set_decision(p, DecisionKind::Turn);
    }

    fn apply_assassin_target(&mut self, action: Action) {
        let Action::Card(id) = action else {
            return;
        };
        let p = self.current_player();
        if !self.pay_rightmost(p, 2) {
            return;
        }
        self.pending = Pending::Assassinate { card: id };
        self.set_decision(p, DecisionKind::AssassinSpy);
    }

    fn apply_assassin_spy(&mut self, action: Action) {
        let Pending::Assassinate { card: id } = self.pending else {
            return;
        };
        let p = self.current_player();
        if let Action::Spy { zone, .. } = action {
            if self.has_capability(p, 42) && !self.tableaus[p as usize].is_empty() {
                self.expansion.pending = expansion::ExpansionPending::SafeHouse {
                    victim: id,
                    spy_card: id,
                    zone,
                };
                self.set_decision(p, DecisionKind::CapabilityAction);
            } else {
                self.remove_spy(p, id, zone);
                self.finish_assassination(id);
            }
        }
    }

    fn finish_assassination(&mut self, id: u8) {
        let p = self.current_player();
        let owner = match self.place[id as usize] {
            Place::Tableau(q) => q,
            _ => p,
        };
        if let Some(pos) = self.tableaus[owner as usize].iter().position(|&x| x == id) {
            self.tableaus[owner as usize].remove(pos);
        }
        self.clear_spies(id);
        self.note_badal(owner);
        self.leveraged_discard(owner, id);
        self.discard_augments(id);
        self.place[id as usize] = Place::Discard;
        self.pending = Pending::Assassinate { card: id };
        if card(id).prize.is_some() {
            self.set_decision(p, DecisionKind::TakePrize);
        } else {
            self.place[id as usize] = Place::Discard;
            self.discard.push(id);
            self.pending = Pending::None;
            self.set_decision(p, DecisionKind::Turn);
        }
    }

    fn apply_take_prize(&mut self, action: Action) {
        let Pending::Assassinate { card: id } = self.pending else {
            return;
        };
        let p = self.current_player();
        match action {
            Action::Yes => {
                self.prizes[p as usize].push(id);
                self.place[id as usize] = Place::Prize(p);
                if let Some(empire) = card(id).prize {
                    self.set_loyalty(p, empire);
                }
            }
            Action::No => {
                self.place[id as usize] = Place::Discard;
                self.discard.push(id);
            }
            _ => return,
        }
        self.pending = Pending::None;
        self.set_decision(p, DecisionKind::Turn);
    }

    // ------------------------------------------------------------------
    // Economic and political actions
    // ------------------------------------------------------------------

    fn apply_commerce(&mut self, action: Action) {
        let Pending::Commerce { card: acting, left } = self.pending else {
            return;
        };
        let p = self.current_player();
        match action {
            Action::Done => {
                self.pending = Pending::None;
                self.set_decision(p, DecisionKind::Turn);
                self.finish_commerce_reaction(card(acting).location);
            }
            Action::Market { row, col } => {
                if self.market_rupees[row as usize][col as usize] == 0 {
                    return;
                }
                self.market_rupees[row as usize][col as usize] -= 1;
                self.gain(p, 1);
                self.expansion.commerce_earned = true;
                let left = left - 1;
                if left == 0 {
                    self.pending = Pending::None;
                    self.set_decision(p, DecisionKind::Turn);
                    self.finish_commerce_reaction(card(acting).location);
                } else {
                    self.pending = Pending::Commerce { card: acting, left };
                    self.set_decision(p, DecisionKind::CommerceTake);
                }
            }
            _ => {}
        }
    }

    fn apply_gift(&mut self, action: Action) {
        let p = self.current_player();
        if let Action::Player(recipient) = action {
            let Pending::Gift { rank, .. } = self.pending else {
                return;
            };
            self.pending = Pending::Gift {
                rank,
                recipient: Some(recipient),
            };
            self.set_decision(p, DecisionKind::GiftAmount);
            return;
        }
        let Action::Slot(slot) = action else {
            return;
        };
        let cost = GIFTS[slot as usize];
        if !self.pay_rightmost(p, cost) {
            return;
        }
        if self.cubes_used(p) < 10 {
            self.gifts[p as usize][slot as usize] = true;
            self.pending = Pending::None;
            self.set_decision(p, DecisionKind::Turn);
        } else {
            self.pending = Pending::GiftRecycle { slot, needed: 1 };
            self.set_decision(p, DecisionKind::Recycle);
        }
    }

    fn apply_tax_take(&mut self, action: Action) {
        let Pending::Tax { card: id, left, .. } = self.pending else {
            return;
        };
        let p = self.current_player();
        let target = match action {
            Action::Done => {
                self.pending = Pending::None;
                self.set_decision(p, DecisionKind::Turn);
                return;
            }
            Action::Player(q) => q,
            Action::Market { row, col } => PLAYERS_MAX as u8 + row * 6 + col,
            _ => return,
        };
        self.pending = Pending::Tax {
            card: id,
            left,
            target,
        };
        self.set_decision(p, DecisionKind::TaxAmount);
    }

    fn apply_tax_amount(&mut self, action: Action) {
        let Pending::Tax {
            card: id,
            left,
            target,
        } = self.pending
        else {
            return;
        };
        let Action::Amount(take) = action else {
            return;
        };
        let p = self.current_player();
        if target < self.players {
            self.rupees[target as usize] -= take;
        } else {
            let slot = target - PLAYERS_MAX as u8;
            self.market_rupees[(slot / 6) as usize][(slot % 6) as usize] -= take;
        }
        self.gain(p, take);
        self.pending = Pending::Tax {
            card: id,
            left: left - take,
            target: 0,
        };
        if left == take || self.tax_take_actions().len() == 1 {
            self.pending = Pending::None;
            self.set_decision(p, DecisionKind::Turn);
        } else {
            self.set_decision(p, DecisionKind::TaxTake);
        }
    }

    // ------------------------------------------------------------------
    // Campaign
    // ------------------------------------------------------------------

    fn apply_campaign_location(&mut self, action: Action) {
        let Action::Location(location) = action else {
            return;
        };
        let p = self.current_player();
        if self.has_capability(p, 51) {
            self.expansion.pending = expansion::ExpansionPending::BattleGroup { location };
            self.set_decision(p, DecisionKind::CapabilityAction);
        } else {
            self.expansion.campaign_group = [
                self.armies[self.loyalty[p as usize] as usize][location as usize],
                0,
            ];
            self.pending = Pending::CampaignMove {
                card: self.campaign_acting,
                location,
            };
            self.set_decision(p, DecisionKind::CampaignMove);
        }
    }

    fn begin_campaign_attack(&mut self, location: u8, player: u8) {
        self.campaign_intel = self.player_has_spy_at(player, location);
        if self.campaign_intel
            || self.defending_empires(location).is_empty()
            || self.spy_owners_at(location, player).is_empty()
        {
            self.begin_defender_choice(self.campaign_acting, location, player);
        } else {
            self.pending = Pending::CampaignConsent { location };
            self.set_decision(player, DecisionKind::CampaignConsent);
        }
    }

    fn campaign_consent_actions(&self) -> Vec<Action> {
        let Pending::CampaignConsent { location } = self.pending else {
            return Vec::new();
        };
        let p = self.current_player();
        let mut out: Vec<Action> = self
            .spy_owners_at(location, p)
            .into_iter()
            .filter(|&q| !self.campaign_consent_asked[q as usize])
            .map(Action::Player)
            .collect();
        out.push(Action::Done);
        out
    }

    fn apply_campaign_consent(&mut self, action: Action) {
        let Pending::CampaignConsent { location } = self.pending else {
            return;
        };
        let p = self.current_player();
        match action {
            Action::Done => self.begin_defender_choice(self.campaign_acting, location, p),
            Action::Player(owner) => {
                self.campaign_consent_asked[owner as usize] = true;
                self.pending = Pending::Consent { location, owner };
                self.set_decision(owner, DecisionKind::ConsentResponse);
            }
            _ => {}
        }
    }

    fn apply_consent_response(&mut self, action: Action) {
        let Pending::Consent { location, owner } = self.pending else {
            return;
        };
        let p = self.current_player();
        match action {
            Action::Yes => {
                self.campaign_intel = true;
                self.events.push(format!("consent {} for intel", owner));
                self.begin_defender_choice(self.campaign_acting, location, p);
            }
            Action::No => {
                self.pending = Pending::CampaignConsent { location };
                let remaining = self
                    .campaign_consent_actions()
                    .iter()
                    .any(|a| matches!(a, Action::Player(_)));
                if remaining {
                    self.set_decision(p, DecisionKind::CampaignConsent);
                } else {
                    self.begin_defender_choice(self.campaign_acting, location, p);
                }
            }
            _ => {}
        }
    }

    fn apply_campaign_move(&mut self, action: Action) {
        let Pending::CampaignMove { card: id, location } = self.pending else {
            return;
        };
        let p = self.current_player();
        match action {
            Action::Done => self.begin_campaign_attack(location, p),
            Action::Location(dest) => {
                let e = self.loyalty[p as usize];
                let conn = connections_at(location)
                    .find(|&c| other_end(c, location) == dest)
                    .unwrap();
                if self.roads[e as usize][conn as usize] == 0 {
                    let baggage = if self.favor[Empire::Afghan as usize] == Some(p) {
                        1
                    } else {
                        2
                    };
                    if !self.pay_rightmost(p, baggage) {
                        return;
                    }
                }
                self.pending = Pending::CampaignCount {
                    card: id,
                    location,
                    dest,
                };
                self.set_decision(p, DecisionKind::CampaignCount);
            }
            _ => {}
        }
    }

    fn apply_campaign_count(&mut self, action: Action) {
        let Pending::CampaignCount { location, dest, .. } = self.pending else {
            return;
        };
        let p = self.current_player();
        let e = self.loyalty[p as usize];
        let (armies, tribes) = match action {
            Action::Amount(n) => (n, 0),
            Action::BattleGroup { armies, tribes } => (armies, tribes),
            _ => return,
        };
        self.armies[e as usize][location as usize] -= armies;
        self.armies[e as usize][dest as usize] += armies;
        self.tribes[p as usize][location as usize] -= tribes;
        self.tribes[p as usize][dest as usize] += tribes;
        self.expansion.campaign_group = [armies, tribes];
        if self.has_capability(p, 51) {
            self.expansion.pending = expansion::ExpansionPending::JoinGroup { location: dest };
            self.set_decision(p, DecisionKind::CapabilityAction);
        } else {
            self.begin_campaign_attack(dest, p);
        }
    }

    fn begin_defender_choice(&mut self, id: u8, location: u8, player: u8) {
        if self.defending_empires(location).is_empty() {
            self.pending = Pending::None;
            self.set_decision(player, DecisionKind::Turn);
        } else {
            self.pending = Pending::CampaignAttack {
                card: id,
                location,
                defender: Empire::Afghan,
                left: 0,
            };
            self.set_decision(player, DecisionKind::CampaignDefender);
        }
    }

    fn apply_campaign_defender(&mut self, action: Action) {
        let Pending::CampaignAttack {
            card: id, location, ..
        } = self.pending
        else {
            return;
        };
        if action == Action::Done {
            self.pending = Pending::None;
            self.set_decision(self.current_player(), DecisionKind::Turn);
            return;
        }
        let Action::Empire(defender) = action else {
            return;
        };
        let p = self.current_player();
        self.pending = Pending::CampaignAttack {
            card: id,
            location,
            defender,
            left: self.campaign_rank,
        };
        self.set_decision(p, DecisionKind::CampaignAttack);
    }

    fn apply_campaign_attack(&mut self, action: Action) {
        let Pending::CampaignAttack {
            card: id,
            location,
            defender,
            left,
        } = self.pending
        else {
            return;
        };
        let p = self.current_player();
        match action {
            Action::Done | Action::Empire(_) => {
                self.pending = Pending::None;
                self.set_decision(p, DecisionKind::Turn);
            }
            Action::Yes => {
                let Pending::CampaignAttack {
                    card: id,
                    location,
                    defender,
                    left,
                } = self.pending
                else {
                    return;
                };
                if self.campaign_boosted || self.rupees[p as usize] < 1 {
                    return;
                }
                self.rupees[p as usize] -= 1;
                self.campaign_boosted = true;
                self.pending = Pending::CampaignAttack {
                    card: id,
                    location,
                    defender,
                    left: left + 1,
                };
                self.set_decision(p, DecisionKind::CampaignAttack);
            }
            Action::Attack(target) => {
                let e = self.loyalty[p as usize];
                if (if self.has_capability(p, 51) {
                    self.expansion.campaign_group.iter().sum::<u8>()
                } else {
                    self.armies[e as usize][location as usize]
                }) == 0
                {
                    self.pending = Pending::None;
                    self.set_decision(p, DecisionKind::Turn);
                    return;
                }
                let mut left = left;
                let mut overflow: Option<u8> = None;
                let mut casualty = false;
                match target {
                    Target::Army => {
                        if self.armies[defender as usize][location as usize] == 0 || left == 0 {
                            return;
                        }
                        self.armies[defender as usize][location as usize] -= 1;
                        casualty = !(self.has_capability(p, 52) && self.campaign_rank == 1);
                    }
                    Target::Tribe(q) => {
                        let intel = self.campaign_intel;
                        if (!intel
                            && !self.has_capability(q, 51)
                            && self.armies[defender as usize][location as usize] > 0)
                            || self.loyalty[q as usize] != defender
                            || self.tribes[q as usize][location as usize] == 0
                            || left == 0
                        {
                            return;
                        }
                        casualty = self.has_capability(q, 51)
                            && !(self.has_capability(p, 52) && self.campaign_rank == 1);
                        self.tribes[q as usize][location as usize] -= 1;
                        self.note_badal(q);
                        if self.tribes[q as usize][location as usize] == 0 {
                            overflow = Some(q);
                        }
                    }
                    Target::Road(conn) => {
                        let intel = self.campaign_intel;
                        if (!intel && self.armies[defender as usize][location as usize] > 0)
                            || self.roads[defender as usize][conn as usize] == 0
                            || left == 0
                        {
                            return;
                        }
                        self.roads[defender as usize][conn as usize] -= 1;
                    }
                }
                self.expansion.campaign_removals[p as usize] += 1;
                left -= 1;
                if let Some(victim) = overflow {
                    self.pending = Pending::Overthrow {
                        card: id,
                        location,
                        defender,
                        left,
                        victim,
                    };
                    if !self.overthrow_actions().is_empty() {
                        self.set_decision(victim, DecisionKind::Overthrow);
                        if casualty {
                            self.spend_campaign_casualty(location);
                        }
                        return;
                    }
                    // No political card of the right location: nothing to discard.
                }
                if left == 0 {
                    self.pending = Pending::None;
                    self.set_decision(p, DecisionKind::Turn);
                } else {
                    self.pending = Pending::CampaignAttack {
                        card: id,
                        location,
                        defender,
                        left,
                    };
                    self.set_decision(p, DecisionKind::CampaignAttack);
                }
                if casualty {
                    self.spend_campaign_casualty(location);
                }
            }
            _ => {}
        }
    }

    fn apply_overthrow(&mut self, action: Action) {
        let Pending::Overthrow {
            card: id,
            location,
            defender,
            left,
            victim,
        } = self.pending
        else {
            return;
        };
        let Action::Card(target) = action else {
            return;
        };
        self.note_badal(victim);
        self.discard_tableau_card(victim, target);
        self.pending = Pending::CampaignAttack {
            card: id,
            location,
            defender,
            left,
        };
        let p = self.current_player();
        if left == 0 {
            self.pending = Pending::None;
            self.set_decision(p, DecisionKind::Turn);
        } else {
            self.set_decision(p, DecisionKind::CampaignAttack);
        }
    }

    // ------------------------------------------------------------------
    // Topple and purge
    // ------------------------------------------------------------------

    fn honeymoon_card_actions(&self) -> Vec<Action> {
        let Pending::Honeymoon { index, .. } = self.pending else {
            return Vec::new();
        };
        let player =
            self.order[((self.turn as usize) + 1 + index as usize) % self.players as usize];
        self.tableaus[player as usize]
            .iter()
            .copied()
            .map(Action::Card)
            .collect()
    }

    fn apply_honeymoon_card(&mut self, action: Action) {
        let Action::Card(id) = action else {
            return;
        };
        let Pending::Honeymoon { index, .. } = self.pending else {
            return;
        };
        let player = self.decision.player;
        self.return_tableau_to_hand(player, id);
        if self.tableaus[player as usize].is_empty() {
            self.pending = Pending::CullDiscard {
                index,
                honeymoon: true,
            };
            self.set_decision(player, DecisionKind::CullDiscard);
        } else {
            self.pending = Pending::Honeymoon { index, card: None };
            self.set_decision(player, DecisionKind::HoneymoonCard);
        }
    }

    fn advance_honeymoon(&mut self, index: u8) {
        if index >= self.players {
            self.pending = Pending::None;
            self.set_decision(self.current_player(), DecisionKind::Turn);
            self.finish_topple_effects();
            return;
        }
        let player = self.order[(self.turn as usize + 1 + index as usize) % self.players as usize];
        if self.tableaus[player as usize].is_empty() {
            self.pending = Pending::CullDiscard {
                index,
                honeymoon: true,
            };
            self.set_decision(player, DecisionKind::CullDiscard);
        } else {
            self.pending = Pending::Honeymoon { index, card: None };
            self.set_decision(player, DecisionKind::HoneymoonCard);
        }
    }

    fn start_honeymoon(&mut self) {
        self.armies = [[0; LOCATIONS]; 3];
        self.roads = [[0; CONNECTIONS]; 3];
        self.tribes = [[0; LOCATIONS]; PLAYERS_MAX];
        self.spies = [Spies::default(); CARD_COUNT as usize];
        self.discard_inactive_capabilities();
        self.advance_honeymoon(0);
    }

    fn resolve_topple(&mut self) {
        let supreme = self.supremacy(self.regime);
        if let Some(empire) = supreme {
            if self.nation_building {
                let gains = self.score_gains(empire);
                for (p, gain) in gains.iter().enumerate().take(self.players as usize) {
                    self.vp[p] += gain;
                }
                self.expansion.scores.push(serde_json::json!({"empire":empire,"gains":gains[..self.players as usize],"vp":self.vp[..self.players as usize]}));
                self.events.push(format!(
                    "score {} {:?}",
                    crate::cards::EMPIRE_NAMES[empire as usize],
                    &gains[..self.players as usize]
                ));
                if self.topples_left > 0 && self.last_supremacy != Some(empire) {
                    self.last_supremacy = Some(empire);
                    self.start_honeymoon();
                    return;
                }
            }
            self.over = true;
            self.winner = if self.nation_building {
                self.vp_winner()
            } else {
                self.influence_winner(empire)
            };
            self.winning_empire = Some(empire);
            self.end_reason = Some(EndReason::Supremacy);
            self.finish_topple_effects();
            return;
        }
        self.last_supremacy = None;
        if self.topples_left == 0 {
            self.over = true;
            self.winner = if self.nation_building {
                self.vp_winner()
            } else {
                self.tie_winner()
            };
            self.end_reason = Some(EndReason::FinalTopple);
            self.finish_topple_effects();
            return;
        }
        self.events.push("purge".into());
        self.purge_map();
        self.discard_inactive_capabilities();
        self.pending = Pending::Purge {
            index: 0,
            card: None,
        };
        self.advance_purge();
    }

    fn purge_map(&mut self) {
        for loc in 0..LOCATIONS {
            for p in 0..self.players as usize {
                if !self.has_capability(p as u8, 37) {
                    let n = self.tribes[p][loc];
                    self.tribes[p][loc] = n.min(1);
                }
            }
            for e in 0..3 {
                if e == Empire::Afghan as usize
                    || (0..self.players).any(|p| {
                        self.loyalty[p as usize] as usize == e && self.has_capability(p, 37)
                    })
                {
                    continue;
                }
                let n = self.armies[e][loc];
                self.armies[e][loc] = n.min(1);
            }
        }
        for conn in 0..CONNECTIONS {
            for e in 0..3 {
                if e == Empire::Afghan as usize
                    || (0..self.players).any(|p| {
                        self.loyalty[p as usize] as usize == e && self.has_capability(p, 37)
                    })
                {
                    continue;
                }
                let n = self.roads[e][conn];
                self.roads[e][conn] = n.min(1);
            }
        }
    }

    fn advance_purge(&mut self) {
        let Pending::Purge { index, .. } = self.pending else {
            return;
        };
        if index >= self.players {
            self.pending = Pending::None;
            self.set_decision(self.current_player(), DecisionKind::Turn);
            self.finish_topple_effects();
            return;
        }
        let player = self.order[(self.turn as usize + 1 + index as usize) % self.players as usize];
        if self.excess_cards(player).is_empty() {
            self.pending = Pending::CullDiscard {
                index,
                honeymoon: false,
            };
            self.set_decision(player, DecisionKind::CullDiscard);
        } else {
            self.pending = Pending::Purge { index, card: None };
            self.set_decision(player, DecisionKind::PurgeCard);
        }
    }

    fn apply_purge_card(&mut self, action: Action) {
        let Action::Card(id) = action else {
            return;
        };
        let Pending::Purge { index, .. } = self.pending else {
            return;
        };
        let player = self.decision.player;
        self.return_tableau_to_hand(player, id);
        self.pending = Pending::Purge { index, card: None };
        self.advance_purge();
    }

    fn cull_discard_actions(&self) -> Vec<Action> {
        self.hands[self.decision.player as usize]
            .iter()
            .copied()
            .map(|card| Action::Discard { card })
            .chain(std::iter::once(Action::Done))
            .collect()
    }

    fn apply_cull_discard(&mut self, action: Action) {
        let Pending::CullDiscard { index, honeymoon } = self.pending else {
            return;
        };
        let player = self.decision.player;
        match action {
            Action::Discard { card: id } => {
                let pos = self.hands[player as usize]
                    .iter()
                    .position(|&x| x == id)
                    .unwrap();
                self.hands[player as usize].remove(pos);
                self.place[id as usize] = Place::Discard;
                self.discard.push(id);
            }
            Action::Done if honeymoon => self.advance_honeymoon(index + 1),
            Action::Done => {
                self.pending = Pending::Purge {
                    index: index + 1,
                    card: None,
                };
                self.advance_purge();
            }
            _ => {}
        }
    }
}

impl State {
    pub fn turn_order(&self) -> Vec<u8> {
        self.order[..self.players as usize].to_vec()
    }

    /// JSON view for one seat. `None` exposes every hand (admin/replay).
    pub fn view(&self, viewer: Option<u8>) -> serde_json::Value {
        use serde_json::{Value, json};

        // Every seat still choosing a loyalty sees its own choice as the open decision.
        if let Some(seat) = viewer.filter(|&v| v != self.decision.player) {
            let mut own = self.clone();
            if own.take_loyalty_choice(seat) {
                return own.view(viewer);
            }
        }

        let card_value = |id: u8| -> Value {
            if is_topple(id) {
                return json!({
                    "id": id,
                    "number": id + 6,
                    "kind": "topple",
                    "topple": true,
                    "name": "Topple",
                });
            }
            let c = card(id);
            json!({
                "id": id,
                "number": expansion_asset(id).map(|a| a+93).unwrap_or(id+1),
                "kind": if is_regular(id) {"regular"} else if is_headline(id) {"headline"} else if is_capability(id) {"capability"} else {"wazir"},
                "expansionAsset": expansion_asset(id),
                "active": self.expansion.active[id as usize],
                "effectiveRank": self.effective_rank(id),
                "attachments": self.augments_of(id).map(|id|serde_json::json!({"id":id,"expansionAsset":expansion_asset(id),"name":card(id).name,"kind":"capability"})).collect::<Vec<_>>(),
                "topple": false,
                "name": c.name,
                "location": c.location,
                "mode": crate::cards::MODE_NAMES[c.mode as usize],
                "rank": c.rank,
                "patriot": c.patriot.map(|e| crate::cards::EMPIRE_NAMES[e as usize]),
                "prize": c.prize.map(|e| crate::cards::EMPIRE_NAMES[e as usize]),
                "slots": c.slots.iter().map(|s| slot_name(*s)).collect::<Vec<_>>(),
            })
        };

        let players: Vec<Value> = (0..self.players)
            .map(|p| {
                let p = p as usize;
                let hands = if viewer.is_none() || viewer == Some(p as u8) || self.open_hands {
                    json!(self.hands[p].iter().map(|&id| card_value(id)).collect::<Vec<_>>())
                } else {
                    json!(self.hands[p].len())
                };
                let loyalty_visible = self.setup_done == self.players
                    || viewer.is_none()
                    || (viewer == Some(p as u8) && self.starting_loyalty[p]);
                json!({
                    "loyalty": loyalty_visible.then(|| crate::cards::EMPIRE_NAMES[self.loyalty[p] as usize]),
                    "rupees": self.rupees[p],
                    "vp": self.vp[p],
                    "capabilities": self.expansion.capabilities[p].iter().map(|&id|card_value(id)).collect::<Vec<_>>(),
                    "prisoners": self.expansion.prisoners[p][..self.players as usize],
                    "hand": hands,
                    "tableau": self.tableaus[p].iter().map(|&id| card_value(id)).collect::<Vec<_>>(),
                    "prizes": self.prizes[p].iter().map(|&id| card_value(id)).collect::<Vec<_>>(),
                    "gifts": (0..3).map(|g| self.gifts[p][g]).collect::<Vec<_>>(),
                    "cubesLeft": 10u8.saturating_sub(self.cubes_used(p as u8)),
                    "militaryStars": self.military_stars(p as u8),
                    "taxShelter": self.tax_shelter(p as u8),
                    "tableauSize": if self.has_capability(p as u8,54){None}else{Some(self.tableau_size(p as u8))},
                    "handSize": if self.has_capability(p as u8,47){None}else{Some(self.hand_size(p as u8))},
                    "influence": ([Empire::Britain, Empire::Russia, Empire::Afghan]
                        .map(|e| if loyalty_visible { self.influence(p as u8, e) } else { 0 })),
                })
            })
            .collect();

        let per = if self.regime == Mode::Military { 2 } else { 1 };
        let market: Vec<Value> = (0..2)
            .map(|row| {
                json!(
                    (0..6)
                        .map(|col| match self.market[row][col] {
                            Some(id) => json!({
                                "card": card_value(id),
                                "rupees": self.market_rupees[row][col],
                                "blocked": self.blocked[id as usize],
                                "cost": (col as u8) * per,
                            }),
                            None => Value::Null,
                        })
                        .collect::<Vec<_>>()
                )
            })
            .collect();

        let locations: Vec<Value> = (0..LOCATIONS)
            .map(|loc| {
                json!({
                    "id": loc,
                    "name": crate::map::LOCATION_NAMES[loc],
                    "tribes": (0..self.players).map(|p| self.tribes[p as usize][loc]).collect::<Vec<_>>(),
                    "armies": ([Empire::Britain, Empire::Russia, Empire::Afghan]
                        .map(|e| self.armies[e as usize][loc])),
                    "ruler": self.ruler(loc as u8),
                })
            })
            .collect();

        let connections: Vec<Value> = (0..CONNECTIONS)
            .map(|conn| {
                let (a, b) = CONNECTION_ENDS[conn];
                json!({
                    "id": conn,
                    "a": a,
                    "b": b,
                    "roads": ([Empire::Britain, Empire::Russia, Empire::Afghan]
                        .map(|e| self.roads[e as usize][conn])),
                })
            })
            .collect();

        let spies: Vec<Value> = (0..CARD_COUNT as usize)
            .filter(|&id| self.spies[id].any())
            .map(|id| {
                let s = &self.spies[id];
                let n = self.players as usize;
                json!({
                    "card": id,
                    "center": s.center[..n],
                    "patriot": s.patriot[..n],
                    "prize": s.prize[..n],
                })
            })
            .collect();

        let options: Vec<Action> = if viewer.is_none() || viewer == Some(self.decision.player) {
            self.legal_actions()
        } else {
            Vec::new()
        };

        let context = match self.pending {
            Pending::None | Pending::Cleanup => Value::Null,
            Pending::Roads {
                card: id,
                remaining,
            } => json!({
                "card": id, "remaining": remaining,
            }),
            Pending::Travel {
                card: id,
                zone,
                steps,
                dest,
                ..
            } => json!({
                "card": id,
                "zone": zone,
                "steps": steps,
                "dest": dest,
            }),
            Pending::Counter { card: id, left } => json!({
                "card": id, "left": left,
            }),
            Pending::Bribe { card: id, owner } => json!({
                "card": id, "owner": owner,
            }),
            Pending::Assassinate { card: id } => json!({ "card": id }),
            Pending::Commerce { card: id, left } => json!({
                "card": id, "left": left,
            }),
            Pending::Tax {
                card: id,
                left,
                target,
            } => json!({
                "card": id, "left": left, "target": target,
            }),
            Pending::CampaignMove { card: id, location } => json!({
                "card": id, "location": location,
            }),
            Pending::CampaignCount {
                card: id,
                location,
                dest,
            } => json!({
                "card": id, "location": location, "dest": dest,
            }),
            Pending::CampaignAttack {
                card: id,
                location,
                defender,
                left,
            } => json!({
                "card": id,
                "location": location,
                "defender": crate::cards::EMPIRE_NAMES[defender as usize],
                "left": left,
                "attacks": if self.decision.kind == DecisionKind::CampaignDefender {
                    self.attacks_by_defender(id, location)
                } else {
                    Value::Null
                },
            }),
            Pending::Overthrow {
                card: id,
                location,
                defender,
                left,
                victim,
            } => json!({
                "card": id,
                "location": location,
                "defender": crate::cards::EMPIRE_NAMES[defender as usize],
                "left": left,
                "victim": victim,
            }),
            Pending::Purge { index, card: id } => json!({
                "index": index, "card": id,
            }),
            Pending::Ability {
                card: id,
                ability,
                rank,
            } => json!({
                "card": id, "ability": ability, "rank": rank,
            }),
            Pending::PlayPlace { card: id, stage } => json!({
                "card": id, "stage": stage,
            }),
            Pending::PlayRecycle {
                card: id,
                stage,
                kind,
                needed,
                count,
            } => json!({
                "card": id, "stage": stage, "kind": match kind { RecycleKind::Cube => "cube", RecycleKind::Cylinder => "cylinder" },
                "needed": needed, "count": count,
            }),
            Pending::CoupRecycle {
                card: id,
                owner,
                needed,
                count,
            } => json!({
                "card": id, "owner": owner, "needed": needed, "count": count,
            }),
            Pending::GiftRecycle { slot, needed } => json!({
                "slot": slot, "needed": needed,
            }),
            Pending::Honeymoon { index, card: id } => json!({
                "index": index, "card": id,
            }),
            Pending::CampaignConsent { location } => json!({
                "location": location,
            }),
            Pending::Consent { location, owner } => json!({
                "location": location, "owner": owner,
            }),
            Pending::HandSale {
                seller,
                price,
                card,
            } => json!({
                "seller": seller, "price": price, "card": card, "offeredCard": card.map(card_value),
            }),
            Pending::Gift { rank, recipient } => json!({ "rank": rank, "recipient": recipient }),
            Pending::CullDiscard { index, honeymoon } => {
                json!({ "index": index, "honeymoon": honeymoon })
            }
            Pending::PlayCost {
                card: id,
                side,
                owed,
                accepted,
                resolved,
                target,
                offered,
            } => json!({
                "card": id,
                "side": side,
                "owed": owed[..self.players as usize],
                "accepted": accepted[..self.players as usize],
                "resolved": resolved[..self.players as usize],
                "target": target,
                "offered": offered,
            }),
        };
        let context = match self.decision.kind {
            DecisionKind::SetupLoyalty => {
                if viewer.is_some() && viewer != Some(self.decision.player) {
                    Value::Null
                } else {
                    let p = self.decision.player;
                    let (a, b) = self.loyalty_options(p);
                    json!({ "seatNumbers": {
                        crate::cards::EMPIRE_NAMES[a as usize]: self.loyalty_choice_number(p, a),
                        crate::cards::EMPIRE_NAMES[b as usize]: self.loyalty_choice_number(p, b),
                    }})
                }
            }
            DecisionKind::PaymentRow => self
                .payment_queue
                .first()
                .map(|&(player, col)| json!({"player":player,"col":col}))
                .unwrap_or(Value::Null),
            DecisionKind::BadalTake => json!({ "bank": self.badal_bank }),
            DecisionKind::BadalSource => json!({ "victim": self.badal_give }),
            DecisionKind::LeveragedChoice => {
                let (player, remaining) = self
                    .leveraged_queue
                    .first()
                    .copied()
                    .unwrap_or((self.decision.player, 0));
                json!({ "player": player, "remaining": remaining })
            }
            DecisionKind::HandSalePrice | DecisionKind::HandSaleCard
                if viewer.is_some() && viewer != Some(self.decision.player) =>
            {
                Value::Null
            }
            DecisionKind::HandSaleResponse
                if viewer.is_some()
                    && viewer != Some(self.current_player())
                    && !matches!(self.pending, Pending::HandSale { seller, .. } if viewer == Some(seller)) =>
            {
                Value::Null
            }
            DecisionKind::PlayPay
            | DecisionKind::DiscountAmount
            | DecisionKind::DiscountResponse
                if viewer.is_some()
                    && viewer != Some(self.current_player())
                    && !(matches!(self.decision.kind, DecisionKind::DiscountResponse)
                        && viewer == Some(self.decision.player)) =>
            {
                Value::Null
            }
            _ => context,
        };
        let mut context = if matches!(
            self.decision.kind,
            DecisionKind::Headline
                | DecisionKind::ExpansionPurchase
                | DecisionKind::AugmentTarget
                | DecisionKind::CapabilityAction
                | DecisionKind::WazirHost
                | DecisionKind::Consolidate
                | DecisionKind::Reaction
                | DecisionKind::EventChoice
        ) {
            self.expansion_context()
        } else {
            context
        };
        // any context card may be off the table (augment, headline), so send its face
        if let Some(id) = context["card"].as_u64() {
            context["purchasedCard"] = card_value(id as u8);
        }

        json!({
            "v": 1,
            "rulesVersion": RULES_VERSION,
            "playerCount": self.players,
            "over": self.over,
            "winner": self.winner,
            "winningEmpire": self.winning_empire.map(|e| crate::cards::EMPIRE_NAMES[e as usize]),
            "endReason": self.end_reason.map(|r| match r {
                EndReason::Supremacy => "supremacy",
                EndReason::FinalTopple => "finalTopple",
            }),
            "regime": crate::cards::MODE_NAMES[self.regime as usize],
            "giftCosts": GIFTS,
            "flags": {
                "nationBuilding": self.nation_building,
                "khyberKnives": self.khyber_knives,
                "wazirs": self.wazirs_enabled,
                "badal": self.badal_enabled,
            },
            "badal": self.badal[..self.players as usize],
            "badalBank": self.badal_bank,
            "badalTakenThisTurn": self.badal_taken_this_turn[..self.players as usize],
            "standings": self.standings(),
            "forcePools": self.expansion.force_pools,
            "forceLimits": self.expansion.force_limits,
            "wazirs": if self.wazirs_enabled { (WAZIR_FIRST..CARD_COUNT).map(|id| { let mut value=card_value(id); value["owner"]=json!(self.ruler(card(id).location)); value["host"]=json!(self.expansion.wazir_hosts[(id-WAZIR_FIRST) as usize]); value }).collect::<Vec<_>>() } else {Vec::new()},
            "eventEffects": {"famine":self.expansion.famine,"isolated":self.expansion.isolated,"weather":self.expansion.weather,"pots":self.expansion.pots.iter().map(|&(card,amount)|json!({"card":card,"amount":amount})).collect::<Vec<_>>()},
            "scoreHistory": self.expansion.scores,
            "lastSupremacy": self.last_supremacy.map(|e| crate::cards::EMPIRE_NAMES[e as usize]),
            "cylindersLeft": ([Empire::Britain, Empire::Russia, Empire::Afghan]
                .map(|e| self.expansion.force_pools[e as usize].saturating_sub(self.cylinders_used(e)))),
            "turn": self.turn,
            "turnOrder": self.turn_order(),
            "currentPlayer": if self.decision.kind == DecisionKind::SetupLoyalty {
                self.decision.player
            } else {
                self.current_player()
            },
            "topplesLeft": self.topples_left,
            "deck": self.deck.len(),
            "discard": self.discard.len(),
            "players": players,
            "market": market,
            "locations": locations,
            "connections": connections,
            "spies": spies,
            "favor": if self.setup_done == self.players { self.favor } else { [None; 3] },
            // Hidden with influence until setup ends: the winners would reveal loyalty choices.
            "toppleOutcomes": if self.setup_done == self.players {
                json!({
                    "military": self.topple_outcome(Mode::Military),
                    "intelligence": self.topple_outcome(Mode::Intelligence),
                    "political": self.topple_outcome(Mode::Political),
                    "economic": self.topple_outcome(Mode::Economic),
                })
            } else {
                Value::Null
            },
            "decision": {
                "player": self.decision.player,
                "kind": serde_json::to_value(self.decision.kind).unwrap_or(Value::Null),
            },
            "context": context,
            "blockedAbilities": if options.is_empty() { Vec::new() } else { self.blocked_abilities() },
            "options": options,
            "loyaltyChoosers": self.loyalty_choosers(),
            "events": self.events,
        })
    }

    pub fn view_json(&self, viewer: Option<u8>) -> String {
        self.view(viewer).to_string()
    }
}

fn is_interrupt_kind(kind: DecisionKind) -> bool {
    matches!(
        kind,
        DecisionKind::PaymentRow
            | DecisionKind::BadalTake
            | DecisionKind::BadalSource
            | DecisionKind::LeveragedChoice
    )
}

fn ability_uses_rank(ability: Ability) -> bool {
    matches!(
        ability,
        Ability::Travel
            | Ability::CounterEspionage
            | Ability::Commerce
            | Ability::Gifts
            | Ability::Tax
            | Ability::Campaign
    )
}

fn slot_name(slot: Slot) -> &'static str {
    match slot {
        Slot::Assassinate => "assassinate",
        Slot::Travel => "travel",
        Slot::CounterEspionage => "counterEspionage",
        Slot::Bribe => "bribe",
        Slot::Commerce => "commerce",
        Slot::Gifts => "gifts",
        Slot::Tax => "tax",
        Slot::Campaign => "campaign",
        Slot::Garrison => "garrison",
        Slot::Informants => "informants",
        Slot::Leveraged => "leveraged",
        Slot::Regime(Mode::Military) => "regimeMilitary",
        Slot::Regime(Mode::Intelligence) => "regimeIntelligence",
        Slot::Regime(Mode::Political) => "regimePolitical",
        Slot::Regime(Mode::Economic) => "regimeEconomic",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    pub(super) fn start(players: u8, seed: u64) -> State {
        start_flags(players, seed, false, false)
    }

    fn start_flags(players: u8, seed: u64, nation_building: bool, badal: bool) -> State {
        let mut state = State::new(Config {
            players,
            seed,
            nation_building,
            khyber_knives: false,
            wazirs: false,
            badal,
            open_hands: false,
        })
        .unwrap();
        while state.decision.kind == DecisionKind::SetupLoyalty {
            let action = state.legal_actions()[0];
            state.apply(action).unwrap();
        }
        state
    }

    pub(super) fn extract(state: &mut State, id: u8) {
        for row in 0..2 {
            for col in 0..6 {
                if state.market[row][col] == Some(id) {
                    state.market[row][col] = None;
                }
            }
        }
        state.deck.retain(|&x| x != id);
        state.discard.retain(|&x| x != id);
        for list in state
            .hands
            .iter_mut()
            .chain(state.tableaus.iter_mut())
            .chain(state.prizes.iter_mut())
        {
            list.retain(|&x| x != id);
        }
        state.clear_spies(id);
    }

    pub(super) fn give_hand(state: &mut State, p: u8, id: u8) {
        extract(state, id);
        state.hands[p as usize].push(id);
        state.place[id as usize] = Place::Hand(p);
    }

    pub(super) fn give_tableau(state: &mut State, p: u8, id: u8) {
        extract(state, id);
        state.tableaus[p as usize].push(id);
        state.place[id as usize] = Place::Tableau(p);
    }

    #[test]
    fn setup_deals_market_and_loyalties() {
        let state = start(4, 7);
        assert_eq!(state.market_count(), 12);
        assert_eq!(state.deck.len(), 40 + 8 * 4 + 4 - 12);
        assert_eq!(state.topples_left, 4);
        assert_eq!(state.decision.kind, DecisionKind::Turn);
        assert_eq!(state.current_player(), state.turn_order()[0]);
        assert!(state.hands.iter().all(Vec::is_empty));
    }

    #[test]
    fn loyalty_is_chosen_simultaneously_and_revealed_together() {
        let mut state = State::new(Config {
            players: 3,
            seed: 5,
            ..Config::default()
        })
        .unwrap();
        assert_eq!(state.loyalty_choosers(), vec![0, 1, 2]);
        for seat in [2, 0] {
            assert!(state.take_loyalty_choice(seat));
            let pick = state.legal_actions()[0];
            state.apply(pick).unwrap();
            assert!(!state.take_loyalty_choice(seat));
        }
        assert_eq!(state.loyalty_choosers(), vec![1]);
        assert_eq!(state.decision.player, 1);
        assert!(state.view(Some(0))["players"][0]["loyalty"].is_string());
        assert!(state.view(Some(1))["players"][0]["loyalty"].is_null());
        assert!(
            state.view(Some(0))["options"]
                .as_array()
                .unwrap()
                .is_empty()
        );
        let pick = state.legal_actions()[0];
        state.apply(pick).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Turn);
        assert!(state.view(Some(1))["players"][2]["loyalty"].is_string());
    }

    #[test]
    fn setup_shows_each_loyalty_orientations_seating_number_to_the_chooser() {
        let state = State::new(Config {
            players: 3,
            seed: 5,
            ..Config::default()
        })
        .unwrap();
        let chooser = state.decision.player;
        let other = (chooser + 1) % state.players;
        let numbers = state.view(Some(chooser))["context"]["seatNumbers"].clone();
        assert_eq!(state.view(Some(other))["decision"]["player"], other);
        assert!(state.view(Some(other))["context"]["seatNumbers"].is_object());
        for action in state.legal_actions() {
            let Action::Loyalty(empire) = action else {
                unreachable!()
            };
            let mut next = state.clone();
            next.apply(action).unwrap();
            let shown = numbers[crate::cards::EMPIRE_NAMES[empire as usize]]
                .as_u64()
                .unwrap() as u8;
            assert_eq!(next.seat_number[chooser as usize], shown);
        }
    }

    #[test]
    fn purchase_takes_market_card_and_pays_nothing_in_column_zero() {
        let mut state = start(3, 11);
        let p = state.current_player();
        let (row, col, id) = state
            .market_cards()
            .into_iter()
            .find(|&(_, col, id)| col == 0 && !is_topple(id))
            .unwrap();
        state.apply(Action::Purchase { row, col }).unwrap();
        assert!(state.hands[p as usize].contains(&id));
        assert_eq!(state.market[row as usize][col as usize], None);
        assert_eq!(state.paid_actions, 1);
    }

    #[test]
    fn military_struggle_doubles_purchase_costs() {
        let mut state = start(3, 113);
        let p = state.current_player();
        state.regime = Mode::Military;
        state.rupees[p as usize] = 9;
        let (row, col, _) = state
            .market_cards()
            .into_iter()
            .find(|&(_, col, id)| col == 2 && !is_topple(id))
            .unwrap();
        state.apply(Action::Purchase { row, col }).unwrap();
        assert_eq!(state.rupees[p as usize], 5);
        assert_eq!(state.market_rupees[row as usize][0], 2);
        assert_eq!(state.market_rupees[row as usize][1], 2);
    }

    #[test]
    fn playing_political_card_places_tribes_and_uses_the_card() {
        let mut state = start(3, 13);
        let p = state.current_player();
        let id = 56; // printed 57, Dost Mohammad, political rank 3, Kabul
        give_hand(&mut state, p, id);
        state
            .apply(Action::Play {
                card: id,
                side: Side::Left,
            })
            .unwrap();
        assert_eq!(state.tribes[p as usize][3], 3);
        assert!(!state.used_cards[id as usize]);
        assert_eq!(state.paid_actions, 1);
        assert_eq!(state.decision.kind, DecisionKind::Turn);
    }

    #[test]
    fn playing_economic_card_asks_for_a_road_connection() {
        let mut state = start(3, 17);
        let p = state.current_player();
        let id = 64; // printed 65, Market, economic rank 1, Punjab
        give_hand(&mut state, p, id);
        state
            .apply(Action::Play {
                card: id,
                side: Side::Left,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::PlayRoads);
        let conn = state.legal_actions()[0];
        state.apply(conn).unwrap();
        let road: u8 = state.roads[state.loyalty[p as usize] as usize].iter().sum();
        assert_eq!(road, 1);
        assert_eq!(state.decision.kind, DecisionKind::Turn);
    }

    #[test]
    fn tax_takes_only_vulnerable_rupees() {
        let mut state = start(2, 19);
        let p = state.current_player();
        let q = 1 - p;
        let id = 25; // printed 26, Bala Hissar, military rank 1, Kabul, has Tax
        give_tableau(&mut state, p, id);
        state.tribes[p as usize][3] = 2;
        give_tableau(&mut state, q, 56); // local tableau qualifies even with no tribes or roads
        state.rupees[q as usize] = 9;
        // Tax shelter: q has no economic cards, so all 9 are vulnerable.
        let ability = Action::Ability {
            card: id,
            ability: Ability::Tax,
        };
        assert!(state.legal_actions().contains(&ability));
        state.apply(ability).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::TaxTake);
        state.apply(Action::Player(q)).unwrap();
        state.apply(Action::Amount(1)).unwrap();
        assert_eq!(state.rupees[p as usize], 5);
        assert_eq!(state.rupees[q as usize], 8);
    }

    #[test]
    fn tax_shelter_protects_economic_stars() {
        let mut state = start(2, 127);
        let p = state.current_player();
        let q = 1 - p;
        let id = 25; // printed 26, Bala Hissar, Tax
        give_tableau(&mut state, p, id);
        give_tableau(&mut state, q, 65); // local Kabul economic rank 2
        state.tribes[p as usize][3] = 2;
        state.tribes[q as usize][3] = 1;
        state.rupees[q as usize] = 2;
        let ability = Action::Ability {
            card: id,
            ability: Ability::Tax,
        };
        assert!(!state.legal_actions().contains(&ability));
        state.rupees[q as usize] = 4;
        assert!(state.legal_actions().contains(&ability));
    }

    #[test]
    fn campaign_army_kill_costs_a_friendly_army() {
        let mut state = start(2, 23);
        let p = state.current_player();
        let e = state.loyalty[p as usize];
        let enemy = match e {
            Empire::Britain => Empire::Russia,
            _ => Empire::Britain,
        };
        let id = 23; // printed 24, Hari Singh Nalwa, military rank 2, Punjab
        give_tableau(&mut state, p, id);
        state.armies[e as usize][5] = 2;
        state.armies[enemy as usize][5] = 1;
        let ability = Action::Ability {
            card: id,
            ability: Ability::Campaign,
        };
        state.apply(ability).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::CampaignLocation);
        state.apply(Action::Location(5)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::CampaignMove);
        state.apply(Action::Done).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::CampaignDefender);
        state.apply(Action::Empire(enemy)).unwrap();
        state.apply(Action::Attack(Target::Army)).unwrap();
        assert_eq!(state.armies[enemy as usize][5], 0);
        assert_eq!(state.armies[e as usize][5], 1);
    }

    #[test]
    fn topple_with_supremacy_ends_the_game() {
        let mut state = start(2, 29);
        state.regime = Mode::Military;
        state.armies[Empire::Britain as usize] = [3, 0, 0, 0, 0, 0];
        state.armies[Empire::Russia as usize] = [1, 0, 0, 0, 0, 0];
        state.roads[Empire::Britain as usize][0] = 1;
        state.tribes[0][0] = 1;
        state.loyalty[0] = Empire::Britain;
        state.spies[0].patriot[0] = 1;
        state.topples_left = 1;
        state.setup_done = state.players;
        let outcomes = state.view(None)["toppleOutcomes"].clone();
        assert_eq!(
            outcomes["military"],
            json!({ "empire": "britain", "player": 0 })
        );
        state.resolve_topple();
        assert!(state.over);
        assert_eq!(state.end_reason, Some(EndReason::Supremacy));
        assert_eq!(state.winning_empire, Some(Empire::Britain));
        assert_eq!(state.winner, Some(0));
    }

    #[test]
    fn failed_final_topple_uses_the_tiebreak() {
        let mut state = start(2, 31);
        state.regime = Mode::Military;
        state.armies = [[0; LOCATIONS]; 3];
        state.roads = [[0; CONNECTIONS]; 3];
        state.topples_left = 0;
        state.military_stars(0);
        state.resolve_topple();
        assert!(state.over);
        assert_eq!(state.end_reason, Some(EndReason::FinalTopple));
    }

    #[test]
    fn travel_lands_on_a_band_and_counts_influence() {
        let mut state = start(2, 37);
        let p = state.current_player();
        let q = 1 - p;
        let travel = 1; // printed 2, Aga Mehdi, rank 1 Travel
        let target = 9; // printed 10, William Moorcroft, prize Russia, no patriot
        give_tableau(&mut state, p, travel);
        give_tableau(&mut state, q, target);
        state.spies[travel as usize].center[p as usize] = 1;
        state
            .apply(Action::Ability {
                card: travel,
                ability: Ability::Travel,
            })
            .unwrap();
        state
            .apply(Action::Spy {
                card: travel,
                zone: SpyZone::Center,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::TravelStep);
        state.apply(Action::Card(target)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::TravelBand);
        state.apply(Action::Band(BandKind::Prize)).unwrap();
        assert_eq!(state.spies[target as usize].prize[p as usize], 1);
        assert_eq!(state.influence(p, Empire::Russia), 1);
    }

    #[test]
    fn travel_band_choice_costs_no_extra_move() {
        let mut state = start(2, 37);
        let p = state.current_player();
        let q = 1 - p;
        let travel = 7; // printed 8, George Hayward, rank 2 Travel
        let target = 9; // printed 10, William Moorcroft, prize Russia
        give_tableau(&mut state, p, travel);
        give_tableau(&mut state, q, target);
        state.spies[travel as usize].center[p as usize] = 1;
        state
            .apply(Action::Ability {
                card: travel,
                ability: Ability::Travel,
            })
            .unwrap();
        state
            .apply(Action::Spy {
                card: travel,
                zone: SpyZone::Center,
            })
            .unwrap();
        state.apply(Action::Card(target)).unwrap();
        state.apply(Action::Band(BandKind::Prize)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::TravelStep);
    }

    #[test]
    fn travel_passes_steps_to_another_spy_only_after_moving() {
        let mut state = start(2, 37);
        let p = state.current_player();
        let q = 1 - p;
        let (travel, target, other) = (7, 9, 3);
        give_tableau(&mut state, p, travel);
        give_tableau(&mut state, q, target);
        give_tableau(&mut state, p, other);
        state.spies[travel as usize].center[p as usize] = 1;
        state.spies[other as usize].center[p as usize] = 1;
        let switch = Action::Spy {
            card: other,
            zone: SpyZone::Center,
        };
        state
            .apply(Action::Ability {
                card: travel,
                ability: Ability::Travel,
            })
            .unwrap();
        state
            .apply(Action::Spy {
                card: travel,
                zone: SpyZone::Center,
            })
            .unwrap();
        assert!(!state.legal_actions().contains(&switch));
        state.apply(Action::Card(target)).unwrap();
        state.apply(Action::Band(BandKind::Prize)).unwrap();
        assert!(state.legal_actions().contains(&switch));
        state.apply(switch).unwrap();
        assert!(
            !state
                .legal_actions()
                .iter()
                .any(|a| matches!(a, Action::Spy { .. }))
        );
    }

    #[test]
    fn assassinate_can_take_the_card_as_a_prize() {
        let mut state = start(2, 41);
        let p = state.current_player();
        let q = 1 - p;
        let target = 9; // printed 10, prize Russia
        let acting = 0; // printed 1, Eldred Pottinger, Assassinate
        give_tableau(&mut state, p, acting);
        give_tableau(&mut state, q, target);
        state.spies[target as usize].center[p as usize] = 1;
        state.rupees[p as usize] = 9;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Assassinate,
            })
            .unwrap();
        state.apply(Action::Card(target)).unwrap();
        state
            .apply(Action::Spy {
                card: target,
                zone: SpyZone::Center,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::TakePrize);
        state.apply(Action::Yes).unwrap();
        assert!(state.prizes[p as usize].contains(&target));
        assert_eq!(state.loyalty[p as usize], Empire::Russia);
        // The starting Loyalty card was discarded with the change (E4).
        assert_eq!(state.influence(p, Empire::Russia), 1);
        assert!(!state.tableaus[q as usize].contains(&target));
    }

    #[test]
    fn bribe_moves_the_card_and_resolves_coup() {
        let mut state = start(2, 43);
        let p = state.current_player();
        let q = 1 - p;
        let target = 55; // printed 56, Ranjit Singh, political rank 2, Punjab
        let acting = 5; // printed 6, William Hay Macnaghten, Bribe
        give_tableau(&mut state, p, acting);
        give_tableau(&mut state, q, target);
        state.spies[target as usize].center[p as usize] = 1;
        state.rupees[p as usize] = 20;
        state.tribes[q as usize][5] = 2;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Bribe,
            })
            .unwrap();
        state.apply(Action::Card(target)).unwrap();
        state.apply(Action::Side(Side::Right)).unwrap();
        assert!(state.tableaus[p as usize].contains(&target));
        assert_eq!(state.tribes[p as usize][5], 2);
        assert_eq!(state.tribes[q as usize][5], 0);
    }

    #[test]
    fn purge_reduces_excess_cards_and_map_units() {
        let mut state = start(2, 47);
        let p = state.current_player();
        let a = 55; // printed 56, political Punjab
        let b = 56; // printed 57, political Kabul
        give_tableau(&mut state, p, a);
        give_tableau(&mut state, p, b);
        state.tribes[p as usize][5] = 4;
        state.roads[Empire::Russia as usize][0] = 3;
        state.armies[Empire::Russia as usize][0] = 3;
        state.topples_left = 2;
        state.regime = Mode::Economic;
        state.resolve_topple();
        assert_eq!(state.decision.kind, DecisionKind::CullDiscard);
        state.apply(Action::Done).unwrap(); // player to triggerer's left goes first
        assert_eq!(state.decision.kind, DecisionKind::PurgeCard);
        assert_eq!(state.tribes[p as usize][5], 1);
        assert_eq!(state.roads[Empire::Russia as usize][0], 1);
        assert_eq!(state.armies[Empire::Russia as usize][0], 1);
        let options = state.legal_actions();
        assert!(options.contains(&Action::Card(a)) && options.contains(&Action::Card(b)));
        state.apply(Action::Card(a)).unwrap();
        assert!(!state.tableaus[p as usize].contains(&a));
    }

    #[test]
    fn final_topple_discarded_in_cleanup_ends_the_game() {
        let mut state = start(2, 101);
        let topple = GAME_CARDS; // first topple, printed 99
        state.topples_left = 1;
        state.market[0][0] = Some(topple);
        state.place[topple as usize] = Place::Market(0, 0);
        state.paid_actions = 2; // E1.1: a turn ends only after its two actions
        state.apply(Action::Done).unwrap();
        assert!(state.over);
        assert_eq!(state.end_reason, Some(EndReason::FinalTopple));
    }

    #[test]
    fn cleanup_discards_down_to_tableau_size() {
        let mut state = start(2, 53);
        let p = state.current_player();
        // Four non-political cards: size 3.
        for id in [0u8, 2, 4, 6] {
            give_tableau(&mut state, p, id);
        }
        state.paid_actions = 2; // E1.1: a turn ends only after its two actions
        state.apply(Action::Done).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::CleanupDiscard);
        assert_eq!(state.legal_actions().len(), 4);
        let victim = state.legal_actions()[0];
        state.apply(victim).unwrap();
        assert_eq!(state.tableaus[p as usize].len(), 3);
    }

    #[test]
    fn full_cube_supply_asks_the_player_which_cube_to_remove() {
        let mut state = start(2, 137);
        let p = state.current_player();
        state.tribes[p as usize] = [2, 2, 2, 2, 1, 1];
        let id = 44; // printed 45, Barakzai Brothers, political rank 1, no impacts
        give_hand(&mut state, p, id);
        state
            .apply(Action::Play {
                card: id,
                side: Side::Left,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Recycle);
        assert_eq!(state.cubes_used(p), 10);
        let action = state.legal_actions()[0];
        assert!(matches!(action, Action::Recycle(RecycleSource::Tribe(_))));
        state.apply(action).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Turn);
        assert_eq!(state.cubes_used(p), 10);
    }

    #[test]
    fn bribe_coup_with_a_full_supply_asks_for_cubes() {
        let mut state = start(2, 160);
        let p = state.current_player();
        let q = 1 - p;
        state.tribes[p as usize] = [2, 2, 2, 1, 1, 1];
        let acting = 5; // printed 6, Macnaghten, Bribe
        let target = 55; // printed 56, Ranjit Singh, political Punjab
        give_tableau(&mut state, p, acting);
        give_tableau(&mut state, q, target);
        state.spies[target as usize].center[p as usize] = 1;
        state.rupees[p as usize] = 20;
        state.tribes[q as usize][5] = 1;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Bribe,
            })
            .unwrap();
        state.apply(Action::Card(target)).unwrap();
        state.apply(Action::Side(Side::Right)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Recycle);
        assert!(matches!(state.pending, Pending::CoupRecycle { .. }));
        let action = state.legal_actions()[0];
        state.apply(action).unwrap();
        assert_eq!(state.tribes[q as usize][5], 0);
        assert_eq!(state.tribes[p as usize][5], 2);
        assert_eq!(state.decision.kind, DecisionKind::Turn);
    }

    #[test]
    fn full_cylinder_supply_asks_the_player_which_cylinder_to_remove() {
        let mut state = start(2, 138);
        let p = state.current_player();
        let e = state.loyalty[p as usize];
        state.armies[e as usize] = [10, 0, 0, 0, 0, 0];
        let id = 25; // printed 26, Bala Hissar, military rank 1, no garrison
        give_hand(&mut state, p, id);
        state
            .apply(Action::Play {
                card: id,
                side: Side::Left,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Recycle);
        let action = state
            .legal_actions()
            .into_iter()
            .find(|a| matches!(a, Action::Recycle(RecycleSource::Army(_))))
            .unwrap();
        state.apply(action).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Turn);
        assert_eq!(state.cylinders_used(e), 10);
    }

    #[test]
    fn gift_with_a_full_supply_asks_for_a_cube_first() {
        let mut state = start(2, 139);
        let p = state.current_player();
        state.tribes[p as usize] = [2, 2, 2, 2, 1, 1];
        let id = 67; // printed 68, Lapis Lazuli Mine, commerce + gifts
        give_tableau(&mut state, p, id);
        state
            .apply(Action::Ability {
                card: id,
                ability: Ability::Gifts,
            })
            .unwrap();
        state.apply(Action::Slot(0)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Recycle);
        let action = state.legal_actions()[0];
        assert!(matches!(action, Action::Recycle(RecycleSource::Tribe(_))));
        state.apply(action).unwrap();
        assert!(state.gifts[p as usize][0]);
        assert_eq!(state.cubes_used(p), 10);
    }

    #[test]
    fn badal_acquisition_offers_the_victim_a_token() {
        let mut state = start_flags(2, 149, false, true);
        let p = state.current_player();
        let q = 1 - p;
        let acting = 0; // printed 1, Assassinate
        let target = 55; // printed 56, Ranjit Singh, political, no prize
        give_tableau(&mut state, p, acting);
        give_tableau(&mut state, q, target);
        state.spies[target as usize].center[p as usize] = 1;
        state.rupees[p as usize] = 9;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Assassinate,
            })
            .unwrap();
        state.apply(Action::Card(target)).unwrap();
        state
            .apply(Action::Spy {
                card: target,
                zone: SpyZone::Center,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::BadalTake);
        assert_eq!(state.decision.player, q);
        state.apply(Action::Yes).unwrap();
        assert_eq!(state.badal[q as usize], 1);
        assert_eq!(state.badal_bank, 9);
        assert!(state.badal_taken_this_turn[q as usize]);
        assert_eq!(state.decision.kind, DecisionKind::Turn);
        assert_eq!(state.current_player(), p);
    }

    #[test]
    fn empty_badal_bank_takes_a_token_from_another_player() {
        let mut state = start_flags(3, 150, false, true);
        let p = state.current_player();
        let q = (p + 1) % 3;
        let r = (p + 2) % 3;
        state.badal_bank = 0;
        state.badal[q as usize] = 1;
        state.badal[r as usize] = 1;
        let acting = 0;
        let target = 55;
        give_tableau(&mut state, p, acting);
        give_tableau(&mut state, q, target);
        state.spies[target as usize].center[p as usize] = 1;
        state.rupees[p as usize] = 9;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Assassinate,
            })
            .unwrap();
        state.apply(Action::Card(target)).unwrap();
        state
            .apply(Action::Spy {
                card: target,
                zone: SpyZone::Center,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::BadalTake);
        state.apply(Action::Yes).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::BadalSource);
        state.apply(Action::Player(r)).unwrap();
        assert_eq!(state.badal[q as usize], 2);
        assert_eq!(state.badal[r as usize], 0);
        assert_eq!(state.badal_bank, 0);
    }

    #[test]
    fn badal_tokens_raise_the_effective_rank() {
        let mut state = start_flags(2, 151, false, true);
        let p = state.current_player();
        state.badal[p as usize] = 2;
        state.badal_bank = 8;
        let travel = 1; // printed 2, Aga Mehdi, Travel rank 1
        give_tableau(&mut state, p, travel);
        give_tableau(&mut state, p, 2); // printed 3, Claude Wade
        state.spies[2].center[p as usize] = 1;
        state
            .apply(Action::Ability {
                card: travel,
                ability: Ability::Travel,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::BadalSpend);
        state.apply(Action::Amount(2)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::TravelStart);
        match state.pending {
            Pending::Travel { steps, .. } => assert_eq!(steps, 3),
            _ => panic!("expected travel"),
        }
        assert_eq!(state.badal[p as usize], 0);
        assert_eq!(state.badal_bank, 10);
    }

    fn give_supremacy(state: &mut State, p: u8) {
        state.regime = Mode::Military;
        state.loyalty[p as usize] = Empire::Britain;
        state.armies[Empire::Britain as usize] = [3, 0, 0, 0, 0, 0];
        state.armies[Empire::Russia as usize] = [1, 0, 0, 0, 0, 0];
        state.roads[Empire::Britain as usize] = [1, 0, 0, 0, 0, 0, 0, 0];
        state.tribes[p as usize][0] = 1;
        state.spies[0].center[p as usize] = 1;
    }

    #[test]
    fn nation_building_honeymoons_the_first_supremacy_and_ends_on_the_second() {
        let mut state = start_flags(2, 157, true, false);
        let p = state.current_player();
        let q = 1 - p;
        give_tableau(&mut state, p, 44); // printed 45
        give_tableau(&mut state, q, 55); // printed 56
        give_supremacy(&mut state, p);
        state.gifts[q as usize][0] = true;
        state.topples_left = 2;
        state.resolve_topple();
        assert!(state.gifts[q as usize][0]); // Gift cubes survive the Honeymoon
        assert!(!state.over);
        assert_eq!(state.last_supremacy, Some(Empire::Britain));
        assert_eq!(state.decision.kind, DecisionKind::HoneymoonCard);
        assert_eq!(state.armies, [[0; LOCATIONS]; 3]);
        assert_eq!(state.roads, [[0; CONNECTIONS]; 3]);
        assert_eq!(state.tribes, [[0; LOCATIONS]; PLAYERS_MAX]);
        state.apply(Action::Card(55)).unwrap();
        state.apply(Action::Done).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::HoneymoonCard);
        state.apply(Action::Card(44)).unwrap();
        state.apply(Action::Done).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Turn);
        assert!(state.tableaus[p as usize].is_empty());
        assert!(state.tableaus[q as usize].is_empty());

        give_supremacy(&mut state, p);
        state.topples_left = 1;
        state.resolve_topple();
        assert!(state.over);
        assert_eq!(state.end_reason, Some(EndReason::Supremacy));
        assert_eq!(state.winning_empire, Some(Empire::Britain));
    }

    #[test]
    fn random_games_do_not_panic_or_deadlock() {
        for players in 2..=5 {
            for seed in 0..20 {
                let mut state = start(players, seed + players as u64 * 100);
                let mut step = 0;
                let mut choice_seed = seed + 1;
                while !state.over {
                    let all = state.legal_actions();
                    let actions: Vec<Action> = all
                        .iter()
                        .copied()
                        .filter(|a| !matches!(a, Action::PurchasePlayer(_)))
                        .collect();
                    assert!(
                        !actions.is_empty(),
                        "no legal action at {step}: {:?} {:?}",
                        state.decision.kind,
                        state.pending
                    );
                    choice_seed = choice_seed
                        .wrapping_mul(6364136223846793005)
                        .wrapping_add(1);
                    let pick = (choice_seed >> 32) as usize % actions.len();
                    state.apply(actions[pick]).unwrap();
                    step += 1;
                    assert!(step < 50_000, "{players}p game {seed} did not finish");
                }
            }
        }
    }

    #[test]
    fn random_games_with_optional_rules_do_not_deadlock() {
        for seed in 0..10 {
            let mut state = start_flags(3, seed + 900, true, true);
            let mut step = 0;
            let mut choice_seed = seed + 1;
            while !state.over {
                let all = state.legal_actions();
                let actions: Vec<Action> = all
                    .iter()
                    .copied()
                    .filter(|a| !matches!(a, Action::PurchasePlayer(_)))
                    .collect();
                assert!(
                    !actions.is_empty(),
                    "no legal action at {step}: {:?} {:?}",
                    state.decision.kind,
                    state.pending
                );
                choice_seed = choice_seed
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1);
                let pick = (choice_seed >> 32) as usize % actions.len();
                state.apply(actions[pick]).unwrap();
                step += 1;
                assert!(step < 50_000, "optional game {seed} did not finish");
            }
        }
    }

    #[test]
    fn view_is_json_and_hides_other_hands() {
        let state = start(3, 59);
        let view = state.view(Some(0));
        assert_eq!(view["v"], 1);
        assert!(view["options"].as_array().is_some());
        for p in 0..3 {
            let hand = &view["players"][p]["hand"];
            if p == 0 {
                assert!(hand.as_array().is_some());
            } else {
                assert!(hand.is_number(), "other hands are counts");
            }
        }
        serde_json::to_string(&view).unwrap();
    }

    #[test]
    fn open_hands_show_other_seats_hands() {
        let mut state = start(3, 59);
        assert!(state.view(Some(0))["players"][1]["hand"].is_number());
        state.open_hands = true;
        assert!(state.view(Some(0))["players"][1]["hand"].is_array());
    }

    #[test]
    fn same_seed_and_actions_replay_to_the_same_view() {
        let mut a = start(4, 61);
        let mut b = start(4, 61);
        for _ in 0..200 {
            if a.over {
                break;
            }
            let actions = a.legal_actions();
            let pick = actions.len() / 2;
            let action = actions[pick];
            a.apply(action).unwrap();
            b.apply(action).unwrap();
            assert_eq!(a.view(None).to_string(), b.view(None).to_string());
        }
    }

    #[test]
    fn russian_favour_boosts_one_campaign_attack() {
        let mut state = start(2, 67);
        let p = state.current_player();
        let e = state.loyalty[p as usize];
        let enemy = match e {
            Empire::Britain => Empire::Russia,
            _ => Empire::Britain,
        };
        state.favor[Empire::Russia as usize] = Some(p);
        let acting = 23; // printed 24, rank 2 Campaign
        give_tableau(&mut state, p, acting);
        state.armies[e as usize][5] = 3;
        state.armies[enemy as usize][5] = 3;
        state.rupees[p as usize] = 5;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Campaign,
            })
            .unwrap();
        state.apply(Action::Location(5)).unwrap();
        state.apply(Action::Done).unwrap();
        state.apply(Action::Empire(enemy)).unwrap();
        state.favor[Empire::Russia as usize] = Some(p);
        assert!(state.legal_actions().contains(&Action::Yes));
        state.apply(Action::Yes).unwrap();
        assert_eq!(state.rupees[p as usize], 4);
        assert!(!state.legal_actions().contains(&Action::Yes));
        state.apply(Action::Attack(Target::Army)).unwrap();
        state.apply(Action::Attack(Target::Army)).unwrap();
        state.apply(Action::Attack(Target::Army)).unwrap();
        assert_eq!(state.armies[enemy as usize][5], 0);
    }

    #[test]
    fn favour_tie_break_uses_military_stars() {
        let mut state = start(2, 73);
        state.loyalty[0] = Empire::Britain;
        state.loyalty[1] = Empire::Britain;
        state.rupees[0] = 4;
        state.rupees[1] = 4;
        state.update_favor();
        assert_eq!(state.favor[Empire::Britain as usize], None);
        give_tableau(&mut state, 0, 23); // printed 24, military rank 2
        state.update_favor();
        assert_eq!(state.favor[Empire::Britain as usize], Some(0));
    }

    #[test]
    fn purge_can_take_a_culled_card_into_hand() {
        let mut state = start(2, 91);
        let p = state.current_player();
        let a = 55;
        let b = 56;
        give_tableau(&mut state, p, a);
        give_tableau(&mut state, p, b);
        state.topples_left = 2;
        state.regime = Mode::Economic;
        state.resolve_topple();
        assert_eq!(state.decision.kind, DecisionKind::CullDiscard);
        state.apply(Action::Done).unwrap(); // player to triggerer's left goes first
        assert_eq!(state.decision.kind, DecisionKind::PurgeCard);
        state.apply(Action::Card(a)).unwrap();
        assert!(state.hands[p as usize].contains(&a));
        assert!(!state.tableaus[p as usize].contains(&a));
    }

    #[test]
    fn leveraged_discard_pays_or_loses_a_cube_and_pays_british_favour() {
        let mut state = start(2, 109);
        let p = state.current_player();
        let q = 1 - p;
        state.rupees[p as usize] = 0;
        state.tribes[p as usize][0] = 1;
        state.favor[Empire::Britain as usize] = Some(q);
        state.leveraged_discard(p, 64); // printed 65, Leveraged rank 1
        assert_eq!(state.leveraged_queue, vec![(p, 1)]);
        state.start_interrupt();
        assert_eq!(state.decision.kind, DecisionKind::LeveragedChoice);
        let action = state
            .legal_actions()
            .into_iter()
            .find(|a| matches!(a, Action::Recycle(RecycleSource::Tribe(0))))
            .unwrap();
        state.apply(action).unwrap();
        assert_eq!(state.rupees[q as usize], 5);
        assert_eq!(state.tribes[p as usize][0], 0);
        assert!(state.leveraged_queue.is_empty());
    }

    #[test]
    fn leveraged_shortfall_can_discard_a_tableau_card() {
        let mut state = start(2, 163);
        let p = state.current_player();
        let id = 44; // printed 45, no Leveraged
        give_tableau(&mut state, p, id);
        let q = 1 - p;
        state.rupees[p as usize] = 0;
        state.favor[Empire::Britain as usize] = Some(q);
        state.leveraged_discard(p, 64); // rank 1, no cubes and no rupees
        state.start_interrupt();
        assert_eq!(state.decision.kind, DecisionKind::LeveragedChoice);
        assert!(state.legal_actions().contains(&Action::Card(id)));
        state.apply(Action::Card(id)).unwrap();
        assert!(state.tableaus[p as usize].is_empty());
        assert!(state.leveraged_queue.is_empty());
    }

    #[test]
    fn loyalty_change_discards_conflicting_patriots_prizes_and_gifts() {
        let mut state = start(2, 107);
        let p = state.current_player();
        state.loyalty[p as usize] = Empire::Russia;
        give_tableau(&mut state, p, 8); // printed 9, patriot Russia
        extract(&mut state, 20); // printed 21, prize Russia
        state.prizes[p as usize].push(20);
        state.place[20] = Place::Prize(p);
        state.gifts[p as usize][0] = true;
        give_hand(&mut state, p, 0); // printed 1, patriot Britain
        state
            .apply(Action::Play {
                card: 0,
                side: Side::Left,
            })
            .unwrap();
        assert_eq!(state.loyalty[p as usize], Empire::Britain);
        assert!(!state.tableaus[p as usize].contains(&8));
        assert!(!state.prizes[p as usize].contains(&20));
        assert!(!state.gifts[p as usize][0]);
        assert!(!state.starting_loyalty[p as usize]);
        assert_eq!(state.influence(p, Empire::Britain), 1);
        // Losing the last Patriot with no Loyalty card or Prize defaults to Afghan.
        state.tableaus[p as usize].retain(|&id| id != 0);
        state.place[0] = Place::Discard;
        state.default_loyalty();
        assert_eq!(state.loyalty[p as usize], Empire::Afghan);
    }

    #[test]
    fn campaign_intel_requires_the_spy_owners_consent() {
        let mut state = start(2, 167);
        let p = state.current_player();
        let q = 1 - p;
        state.loyalty[p as usize] = Empire::Britain;
        let acting = 23; // printed 24, rank 2 Campaign
        give_tableau(&mut state, p, acting);
        let spy_card = 55; // printed 56, political Punjab
        give_tableau(&mut state, q, spy_card);
        state.spies[spy_card as usize].center[q as usize] = 1;
        state.armies[Empire::Britain as usize][5] = 1;
        state.armies[Empire::Russia as usize][5] = 1;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Campaign,
            })
            .unwrap();
        state.apply(Action::Location(5)).unwrap();
        state.apply(Action::Done).unwrap(); // no move: consent is asked where the attack happens
        assert_eq!(state.decision.kind, DecisionKind::CampaignConsent);
        assert_eq!(state.decision.player, p);
        assert!(state.legal_actions().contains(&Action::Player(q)));
        state.apply(Action::Player(q)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::ConsentResponse);
        assert_eq!(state.decision.player, q);
        state.apply(Action::Yes).unwrap();
        assert!(state.campaign_intel);
        assert_eq!(state.decision.kind, DecisionKind::CampaignDefender);
    }

    #[test]
    fn campaign_attacks_at_the_destination_after_moving() {
        let mut state = start(2, 169);
        let p = state.current_player();
        state.loyalty[p as usize] = Empire::Britain;
        let acting = 23; // printed 24, rank 2 Campaign
        give_tableau(&mut state, p, acting);
        state.armies[Empire::Britain as usize][5] = 2;
        state.roads[Empire::Britain as usize][6] = 1; // Kabul - Punjab
        state.armies[Empire::Russia as usize][3] = 1;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Campaign,
            })
            .unwrap();
        state.apply(Action::Location(5)).unwrap();
        state.apply(Action::Location(3)).unwrap();
        state.apply(Action::Amount(2)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::CampaignDefender);
        state.apply(Action::Empire(Empire::Russia)).unwrap();
        state.apply(Action::Attack(Target::Army)).unwrap();
        assert_eq!(state.armies[Empire::Russia as usize][3], 0);
        assert_eq!(state.armies[Empire::Britain as usize][3], 1);
    }

    #[test]
    fn campaign_without_consent_keeps_armies_first() {
        let mut state = start(2, 169);
        let p = state.current_player();
        let q = 1 - p;
        state.loyalty[p as usize] = Empire::Britain;
        let acting = 23;
        give_tableau(&mut state, p, acting);
        let spy_card = 55;
        give_tableau(&mut state, q, spy_card);
        state.spies[spy_card as usize].center[q as usize] = 1;
        state.armies[Empire::Britain as usize][5] = 1;
        state.armies[Empire::Russia as usize][5] = 1;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Campaign,
            })
            .unwrap();
        state.apply(Action::Location(5)).unwrap();
        state.apply(Action::Done).unwrap(); // no move: consent is asked where the attack happens
        state.apply(Action::Player(q)).unwrap();
        state.apply(Action::No).unwrap();
        assert!(!state.campaign_intel);
        assert_eq!(state.decision.kind, DecisionKind::CampaignDefender);
    }

    #[test]
    fn play_cost_can_be_discounted_with_the_tribe_owners_consent() {
        let mut state = start(2, 181);
        let p = state.current_player();
        let q = 1 - p;
        let id = 56; // printed 57, Dost Mohammad, political rank 3, Kabul
        give_hand(&mut state, p, id);
        state.tribes[q as usize][3] = 2;
        state.rupees[p as usize] = 1;
        state.rupees[q as usize] = 0;
        assert!(state.legal_actions().contains(&Action::Play {
            card: id,
            side: Side::Left,
        }));
        state
            .apply(Action::Play {
                card: id,
                side: Side::Left,
            })
            .unwrap();
        assert_eq!(state.decision.kind, DecisionKind::PlayPay);
        assert!(!state.legal_actions().contains(&Action::Done));
        state.apply(Action::Player(q)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::DiscountAmount);
        state.apply(Action::Amount(1)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::DiscountResponse);
        state.apply(Action::Yes).unwrap();
        assert_eq!(state.rupees[p as usize], 0);
        assert_eq!(state.rupees[q as usize], 1);
        assert!(state.tableaus[p as usize].contains(&id));
        assert_eq!(state.paid_actions, 1);
    }

    #[test]
    fn refused_play_discount_cancels_and_returns_the_card() {
        let mut state = start(2, 191);
        let p = state.current_player();
        let q = 1 - p;
        let id = 56;
        give_hand(&mut state, p, id);
        state.tribes[q as usize][3] = 2;
        state.rupees[p as usize] = 1;
        state
            .apply(Action::Play {
                card: id,
                side: Side::Left,
            })
            .unwrap();
        state.apply(Action::Player(q)).unwrap();
        state.apply(Action::Amount(0)).unwrap();
        state.apply(Action::No).unwrap();
        assert!(state.hands[p as usize].contains(&id));
        assert_eq!(state.rupees[p as usize], 1);
        assert_eq!(state.paid_actions, 0);
        assert_eq!(state.decision.kind, DecisionKind::Turn);
    }

    #[test]
    fn hand_sale_pays_seller_and_uses_a_purchase_action() {
        let mut state = start(2, 173);
        let buyer = state.current_player();
        let seller = 1 - buyer;
        let id = 44;
        give_hand(&mut state, seller, id);
        state.rupees[buyer as usize] = 6;
        state.apply(Action::PurchasePlayer(seller)).unwrap();
        assert_eq!(
            state.decision,
            Decision {
                player: seller,
                kind: DecisionKind::HandSaleCard
            }
        );
        state.apply(Action::Card(id)).unwrap();
        state.apply(Action::Amount(2)).unwrap();
        assert_eq!(
            state.decision,
            Decision {
                player: buyer,
                kind: DecisionKind::HandSaleResponse
            }
        );
        assert_eq!(state.view(Some(buyer))["context"]["card"], id);
        assert_eq!(state.view(Some(seller))["context"]["card"], id);
        assert!(state.view(Some(255))["context"].is_null());
        state.apply(Action::Yes).unwrap();
        assert_eq!(state.rupees[buyer as usize], 4);
        assert_eq!(state.rupees[seller as usize], 6);
        assert!(state.hands[buyer as usize].contains(&id));
        assert!(!state.hands[seller as usize].contains(&id));
        assert_eq!(state.paid_actions, 1);
    }

    #[test]
    fn a_refused_hand_sale_cannot_be_asked_again_that_turn() {
        let mut state = start(2, 173);
        let buyer = state.current_player();
        let seller = 1 - buyer;
        give_hand(&mut state, seller, 44);
        state.rupees[buyer as usize] = 6;
        let offer = Action::PurchasePlayer(seller);
        state.apply(offer).unwrap();
        state.apply(Action::No).unwrap();
        assert!(!state.legal_actions().contains(&offer));
        state.finish_cleanup();
        state.finish_cleanup();
        assert_eq!(state.current_player(), buyer);
        assert!(state.legal_actions().contains(&offer));
        // The buyer turning down the price counts as a refusal too.
        state.apply(offer).unwrap();
        state.apply(Action::Card(44)).unwrap();
        state.apply(Action::Amount(2)).unwrap();
        state.apply(Action::No).unwrap();
        assert!(!state.legal_actions().contains(&offer));
    }

    #[test]
    fn hand_sale_requires_buyer_hand_room_and_an_action() {
        let mut state = start(2, 179);
        let buyer = state.current_player();
        let seller = 1 - buyer;
        give_hand(&mut state, seller, 44);
        while state.hands[buyer as usize].len() < state.hand_size(buyer) {
            let fill = (0..GAME_CARDS)
                .find(|&c| !state.hands[buyer as usize].contains(&c) && c != 44)
                .unwrap();
            give_hand(&mut state, buyer, fill);
        }
        assert!(
            !state
                .legal_actions()
                .contains(&Action::PurchasePlayer(seller))
        );
        state.hands[buyer as usize].clear();
        assert!(
            state
                .legal_actions()
                .contains(&Action::PurchasePlayer(seller))
        );
        state.paid_actions = 2;
        assert!(
            !state
                .legal_actions()
                .contains(&Action::PurchasePlayer(seller))
        );
    }

    #[test]
    fn campaign_can_move_armies_over_a_road() {
        let mut state = start(2, 103);
        let p = state.current_player();
        state.loyalty[p as usize] = Empire::Britain;
        let acting = 23; // printed 24, rank 2 Campaign
        give_tableau(&mut state, p, acting);
        state.armies[Empire::Britain as usize][5] = 2;
        state.roads[Empire::Britain as usize][7] = 1; // Kandahar-Punjab
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Campaign,
            })
            .unwrap();
        state.apply(Action::Location(5)).unwrap();
        state.apply(Action::Location(4)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::CampaignCount);
        state.apply(Action::Amount(1)).unwrap();
        assert_eq!(state.armies[Empire::Britain as usize][5], 1);
        assert_eq!(state.armies[Empire::Britain as usize][4], 1);
    }

    #[test]
    fn campaign_overthrow_discards_the_matching_political_card() {
        let mut state = start(2, 97);
        let p = state.current_player();
        let q = 1 - p;
        state.loyalty[p as usize] = Empire::Britain;
        state.loyalty[q as usize] = Empire::Russia;
        let acting = 23; // printed 24, rank 2 Campaign
        let victim_card = 55; // printed 56, political Punjab
        give_tableau(&mut state, p, acting);
        give_tableau(&mut state, q, victim_card);
        state.armies[Empire::Britain as usize][5] = 2;
        state.tribes[q as usize][5] = 1;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Campaign,
            })
            .unwrap();
        state.apply(Action::Location(5)).unwrap();
        state.apply(Action::Done).unwrap();
        state.apply(Action::Empire(Empire::Russia)).unwrap();
        state.apply(Action::Attack(Target::Tribe(q))).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::Overthrow);
        state.apply(Action::Card(victim_card)).unwrap();
        assert!(!state.tableaus[q as usize].contains(&victim_card));
    }

    #[test]
    fn commerce_takes_rupees_from_market_cards() {
        let mut state = start(2, 79);
        let p = state.current_player();
        let id = 64; // printed 65, Commerce
        give_tableau(&mut state, p, id);
        state.market_rupees[0][1] = 2;
        state
            .apply(Action::Ability {
                card: id,
                ability: Ability::Commerce,
            })
            .unwrap();
        state.apply(Action::Market { row: 0, col: 1 }).unwrap();
        assert_eq!(state.rupees[p as usize], 5);
        assert_eq!(state.market_rupees[0][1], 1);
    }

    #[test]
    fn gift_adds_a_cube_and_influence() {
        let mut state = start(2, 83);
        let p = state.current_player();
        let id = 67; // printed 68, commerce + gifts
        give_tableau(&mut state, p, id);
        let before = state.influence(p, state.loyalty[p as usize]);
        state
            .apply(Action::Ability {
                card: id,
                ability: Ability::Gifts,
            })
            .unwrap();
        state.apply(Action::Slot(0)).unwrap();
        assert!(state.gifts[p as usize][0]);
        assert_eq!(state.rupees[p as usize], 2);
        assert_eq!(state.influence(p, state.loyalty[p as usize]), before + 1);
    }

    #[test]
    fn a_regime_change_frees_counter_espionage_after_two_paid_actions() {
        let mut state = start(2, 1);
        let p = state.current_player();
        let avitabile = (0..GAME_CARDS)
            .find(|&id| card(id).name == "Paolo Avitabile")
            .unwrap();
        extract(&mut state, avitabile);
        give_tableau(&mut state, p, avitabile);
        state.place_spy(p, avitabile, SpyZone::Center);
        state.place_spy(1 - p, avitabile, SpyZone::Center);
        state.paid_actions = 2;
        state.regime = Mode::Political;
        let counter = Action::Ability {
            card: avitabile,
            ability: Ability::CounterEspionage,
        };
        assert!(!state.legal_actions().contains(&counter));
        assert!(state.blocked_abilities().contains(&(
            avitabile,
            Ability::CounterEspionage,
            "noActions"
        )));
        state.regime = Mode::Intelligence;
        assert!(state.legal_actions().contains(&counter));
        state.apply(counter).unwrap();
        state.paid_actions = 1; // a spent turn would end by itself
        state.apply(Action::Done).unwrap();
        assert!(state.blocked_abilities().contains(&(
            avitabile,
            Ability::CounterEspionage,
            "used"
        )));
    }

    #[test]
    fn a_bribe_blocked_by_propaganda_says_so() {
        let mut state = start(2, 1);
        let p = state.current_player();
        give_tableau(&mut state, 1 - p, 0);
        state.rupees[p as usize] = 20;
        assert_eq!(
            state.ability_block(p, 0, Ability::Bribe),
            Some("noBribeTarget")
        );
        state.place_spy(p, 0, SpyZone::Center);
        assert_eq!(state.ability_block(p, 0, Ability::Bribe), None);
        let propaganda = crate::cards::expansion_id(24);
        state.expansion.capabilities[1 - p as usize].push(propaganda);
        state.expansion.active[propaganda as usize] = true;
        assert_eq!(
            state.ability_block(p, 0, Ability::Bribe),
            Some("bribeProtected")
        );
    }

    #[test]
    fn every_printed_action_is_offered_or_explained() {
        for seed in 1..=20 {
            let mut state = start_flags(3, seed, false, seed % 2 == 0);
            let mut x = seed;
            for _ in 0..400 {
                if state.over {
                    break;
                }
                let legal = state.legal_actions();
                if state.decision.kind == DecisionKind::Turn {
                    let p = state.current_player() as usize;
                    let printed: usize = state.tableaus[p]
                        .iter()
                        .filter(|&&id| !is_topple(id))
                        .map(|&id| State::printed_abilities(id).count())
                        .sum();
                    let offered = legal
                        .iter()
                        .filter(|a| matches!(a, Action::Ability { .. }))
                        .count();
                    assert_eq!(printed, offered + state.blocked_abilities().len());
                }
                x = x
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407);
                state
                    .apply(legal[(x >> 33) as usize % legal.len()])
                    .unwrap();
            }
        }
    }

    #[test]
    fn counter_espionage_removes_an_enemy_spy() {
        let mut state = start(2, 89);
        let p = state.current_player();
        let q = 1 - p;
        let acting = 0; // printed 1, Counter-Espionage
        let target = 2; // printed 3, no bands
        give_tableau(&mut state, p, acting);
        give_tableau(&mut state, q, target);
        state.spies[target as usize].center[p as usize] = 1;
        state.spies[target as usize].center[q as usize] = 2;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::CounterEspionage,
            })
            .unwrap();
        state.apply(Action::Card(target)).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::CounterSpy);
        state
            .apply(Action::RemoveSpy {
                player: q,
                zone: SpyZone::Center,
            })
            .unwrap();
        assert_eq!(state.spies[target as usize].center[q as usize], 1);
    }

    #[test]
    fn cleanup_discards_a_patriot_or_topple_in_column_zero() {
        let mut state = start(2, 71);
        let patriot = (0..GAME_CARDS).find(|&id| card(id).is_patriot()).unwrap();
        assert_ne!(patriot, u8::MAX);
        state.market[0][0] = Some(patriot);
        state.place[patriot as usize] = Place::Market(0, 0);
        state.market_rupees[0][0] = 2;
        state.paid_actions = 2; // E1.1: a turn ends only after its two actions
        state.apply(Action::Done).unwrap();
        assert!(state.discard.contains(&patriot));
        assert_ne!(state.market[0][0], Some(patriot));
    }
}

#[cfg(test)]
#[path = "living_rules_tests.rs"]
mod living_rules_tests;
