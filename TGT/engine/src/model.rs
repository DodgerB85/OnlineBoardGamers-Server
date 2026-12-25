// Game state and helpers ported from TGZmodel.js / TGZcontroller.js / TGZmap.js.
use crate::data::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

pub type GeoKey = (u32, u8, bool, i8, u8, [u16; 4]);

pub const RULES_VERSION: u32 = 1;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Config {
    pub players: u8,
    pub seed: u64,
    #[serde(default, rename = "startingOptions")]
    pub starting_options: Vec<Value>,
    #[serde(default, rename = "mapTiles")]
    pub map_tiles: Option<Vec<i16>>,
    #[serde(default)]
    pub version: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SavedGame {
    pub config: Config,
    #[serde(default)]
    pub log: Vec<Value>,
    #[serde(default)]
    pub receipt: Option<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Player {
    pub colour: i8,
    pub cows: i32,
    pub monuments: Vec<(i16, i16)>,
    pub craftsmen: Vec<(i16, i8, i8)>,
    pub craftsmen_prices: [i16; 8],
    pub god: Vec<(i16, i32)>,
    pub specialists: Vec<(i8, i32)>,
    pub techs: Vec<(i8, i32)>,
    pub max_vr10: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HistoryRow {
    pub kind: String,
    pub seat: i8,
    pub data: Value,
    pub step: usize,
}

#[derive(Debug)]
struct HistoryLink {
    row: HistoryRow,
    prev: Option<Rc<HistoryLink>>,
    chain: crate::state_hash::StateKey,
}

/// Persistent reverse-chronological history. Cloning a Game shares the list;
/// pushing a new row is O(1), which matters for search nodes and AI rollouts.
#[derive(Clone, Debug, Default)]
pub struct History {
    head: Option<Rc<HistoryLink>>,
}

impl History {
    pub fn new() -> Self {
        History { head: None }
    }

    pub fn from_rows(rows: Vec<HistoryRow>) -> Self {
        let mut history = History::new();
        for row in rows {
            history.push(row);
        }
        history
    }

    pub fn push(&mut self, row: HistoryRow) {
        let row_hash = crate::state_hash::hash_history_row(&row);
        let previous = self.head.take();
        let prev_chain = previous
            .as_ref()
            .map(|link| link.chain)
            .unwrap_or_default();
        let chain = crate::state_hash::extend_history_key(prev_chain, row_hash);
        self.head = Some(Rc::new(HistoryLink {
            row,
            prev: previous,
            chain,
        }));
    }

    pub(crate) fn chain_key(&self) -> crate::state_hash::StateKey {
        self.head
            .as_ref()
            .map(|link| link.chain)
            .unwrap_or_default()
    }

    pub fn iter_rev(&self) -> HistoryRev<'_> {
        HistoryRev {
            node: self.head.as_deref(),
        }
    }
}

pub struct HistoryRev<'a> {
    node: Option<&'a HistoryLink>,
}

impl<'a> Iterator for HistoryRev<'a> {
    type Item = &'a HistoryRow;

    fn next(&mut self) -> Option<Self::Item> {
        let link = self.node?;
        self.node = link.prev.as_deref();
        Some(&link.row)
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct TurnFlags {
    pub actions_taken: Vec<i8>,
    pub techs_taken: Vec<i8>,
    pub oya_used: bool,
    pub ekwensu_cows_used: i32,
}

#[derive(Clone, Debug)]
pub struct OfferingRecord {
    pub sq: i16,
    pub tile: i8,
    pub rotation: i8,
    pub owner: usize,
    pub hubs: i16,
    pub cost: i16,
    pub resources: Vec<i16>,
    pub secondary: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OfferStep {
    // Waiting to pick the first craftsman (may be secondary or primary)
    Start,
    // A secondary craftsman was picked; waiting for its resource(s), or skip.
    SecondaryResource,
    // Secondary part complete; waiting for the related primary craftsman.
    PrimaryCraftsman,
    // Primary craftsman picked; waiting for its resources.
    PrimaryResource,
    // A good was completed; next either more goods or raise complete
    BetweenGoods,
    // At least one monument raised; can raise another or finish (pending Raise)
    MoreMonuments,
}

#[derive(Clone, Debug)]
pub struct RaiseCtx {
    pub target_sq: i16,
    pub completed_goods: Vec<Vec<OfferingRecord>>, // each good has 1 or 2 offerings
    pub cur_secondary: Option<OfferingRecord>,
    pub cur_primary: Option<OfferingRecord>,
    pub selected_resources: Vec<i16>,
    pub step: OfferStep,
    // after raising one or more monuments, monument sq is target_sq
    pub raised_any: bool,
    pub ignore_aje: bool,
}

#[derive(Clone, Debug)]

pub enum PriceReason {
    StartOfTurn,
    AfterChooseGod,
    AfterCraftsmen,
}

#[derive(Clone, Debug)]
pub enum Pending {
    None,
    Anyanwu,
    BuildMonument {
        placed: Vec<i16>,
        remaining: u8,
        from_oya: bool,
    },
    Raise(RaiseCtx),
    PlaceCraftsmen,
    SetPrices {
        reason: PriceReason,
        staged: [i16; 8],
        adjusted: [bool; 8],
    },
    ChooseShamanResource {
        counter: i32, // cost paid during this use (for history/stats), 0 if chosen this turn
    },
    PlaceShamanResource {
        resource: i8,
        counter: i32,
    },
    PlaceWater {
        counter: i32,
    },
}

#[derive(Clone, Debug)]
pub struct Rng {
    pub state: u64,
}

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng { state: seed }
    }
    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    pub fn range(&mut self, n: usize) -> usize {
        if n == 0 {
            return 0;
        }
        (self.next_u64() % n as u64) as usize
    }
    pub fn shuffle<T>(&mut self, arr: &mut Vec<T>) {
        for i in (1..arr.len()).rev() {
            let j = self.range(i + 1);
            arr.swap(i, j);
        }
    }
}

#[derive(Clone, Debug)]
pub struct Game {
    pub config: Config,
    pub players: Vec<Player>,
    pub map_tiles: Vec<i16>,
    pub coords: Vec<i8>,
    pub base_coords: Rc<Vec<i8>>,
    pub added_resources: Vec<(i16, i8)>,
    pub added_water: Vec<(i16, i8)>,
    pub depleted_resources: Vec<i16>,
    pub remaining_items: Vec<i16>, // 13 entries
    pub turn: i32,
    pub phase: i8,
    pub turn_order: Vec<usize>,
    pub full_turn_order: Vec<usize>,
    pub new_turn_order: Vec<i8>,
    pub current_bid: i32,
    pub total_bids: i32,
    pub available_gods: Vec<i16>,
    pub available_specialists: Vec<i8>,
    pub god_vr: Vec<i16>,
    pub spec_vr: [i16; 5],
    pub bids_this_round: Vec<i32>,
    pub pending: Pending,
    pub flags: TurnFlags,
    pub history: History,
    pub action_step: usize,
    pub over: bool,
    pub winner: Option<usize>,
    pub full_standings: Vec<[Value; 4]>, // [overshoot, idx, reason, score, vr] etc serialized flexibly
    pub standings_json: Value,
    pub shad_last_paid: bool,
    pub raise_snapshot: Option<Rc<Game>>,
    pub place_snapshot: Option<Rc<Game>>,
    pub map_revision: u32,
    pub range_cache: Rc<RefCell<HashMap<GeoKey, Rc<Vec<usize>>>>>,
    pub hub_cache: Rc<RefCell<HashMap<GeoKey, Rc<Vec<Vec<usize>>>>>>,
    pub possible_cache: Rc<RefCell<HashMap<(u32, u8, bool, i8, u16), Rc<Vec<(i16, i16)>>>>>,
    pub connected_cache: Rc<RefCell<HashMap<(u32, u16, u8), Rc<Vec<usize>>>>>,
    pub cell_cache: Rc<RefCell<Option<(u32, Rc<Vec<Option<(i16, i8, i8, usize)>>>)>>>,
    pub squares_hubs_cache: Rc<RefCell<HashMap<GeoKey, Rc<(Vec<usize>, Vec<usize>)>>>>,
}

impl Game {
    pub fn new(config: Config) -> Result<Game, String> {
        if config.players < 2 || config.players > 5 {
            return Err("players must be 2..5".into());
        }
        let version = config.version.unwrap_or(RULES_VERSION);
        if version != RULES_VERSION {
            return Err(format!("rules version mismatch: {} != {}", version, RULES_VERSION));
        }
        let n = config.players as usize;
        let mut rng = Rng::new(config.seed);

        // Parse startingOptions like App.vue
        let mut custom_gods: Option<Vec<i16>> = None;
        let mut custom_god_vr: Option<Vec<i16>> = None;
        let mut custom_spec_vr: Option<Vec<i16>> = None;
        let mut schism_mode: Option<i64> = None;
        for opt in &config.starting_options {
            if let Some(num) = opt.as_i64() {
                if num == 7 || num == 8 || num == 9 {
                    schism_mode = Some(num);
                }
            } else if let Some(arr) = opt.as_array() {
                if let Some(first) = arr.first().and_then(|v| v.as_i64()) {
                    match first {
                        90 => {
                            custom_gods = Some(
                                arr[1..].iter().filter_map(|v| v.as_i64()).map(|v| v as i16).collect(),
                            );
                        }
                        91 => {
                            custom_god_vr = Some(
                                arr[1..].iter().filter_map(|v| v.as_i64()).map(|v| v as i16).collect(),
                            );
                        }
                        92 => {
                            custom_spec_vr = Some(
                                arr[1..].iter().filter_map(|v| v.as_i64()).map(|v| v as i16).collect(),
                            );
                        }
                        _ => {}
                    }
                }
            }
        }

        let mut god_vr = GODS_VR.to_vec();
        let mut spec_vr = SPEC_VR;
        if let Some(vals) = &custom_spec_vr {
            for (i, v) in vals.iter().enumerate() {
                if i < 5 {
                    spec_vr[i] = *v;
                }
            }
        }

        // God pool
        let available_gods: Vec<i16>;
        if let Some(gods) = &custom_gods {
            let mut pool = gods.clone();
            let mut vr_fill: Option<Vec<i16>> = custom_god_vr.clone();
            // Fill to 8 if partially chosen.
            while pool.len() < 8 {
                let has_og = pool.iter().any(|g| *g <= 11);
                let has_schism = pool.iter().any(|g| *g >= 12);
                let mut random_int: i16 = rng.range(12) as i16;
                if has_og && has_schism {
                    random_int = rng.range(24) as i16;
                } else if !has_og && has_schism {
                    random_int = 12 + rng.range(12) as i16;
                }
                if !pool.contains(&random_int) {
                    pool.push(random_int);
                    if let Some(v) = &mut vr_fill {
                        if custom_god_vr.is_some() {
                            v.push(if (random_int as usize) < GODS_VR.len() {
                                GODS_VR[random_int as usize]
                            } else {
                                0
                            });
                        }
                    }
                }
            }
            if let Some(v) = vr_fill {
                if custom_god_vr.is_some() {
                    for (i, value) in v.iter().enumerate() {
                        if i < pool.len() {
                            let g = pool[i];
                            if g >= 0 && (g as usize) < god_vr.len() {
                                god_vr[g as usize] = *value;
                            }
                        }
                    }
                }
            }
            available_gods = pool;
        } else {
            let mut pool: Vec<i16> = if schism_mode == Some(9) {
                SCHISM_GODS.to_vec()
            } else if schism_mode == Some(7) {
                let mut v = ALL_GODS.to_vec();
                v.extend_from_slice(&SCHISM_GODS);
                v
            } else {
                ALL_GODS.to_vec()
            };
            rng.shuffle(&mut pool);
            if schism_mode == Some(8) {
                let mut sch = SCHISM_GODS.to_vec();
                rng.shuffle(&mut sch);
                pool = pool[0..4].to_vec();
                pool.extend_from_slice(&sch[0..4]);
            } else {
                pool.truncate(8);
            }
            available_gods = pool;
        }
        let mut available_gods = available_gods;
        // sort by god VR ascending (stable)
        available_gods.sort_by_key(|g| {
            let idx = *g as usize;
            if idx < god_vr.len() { god_vr[idx] } else { 0 }
        });

        let available_specialists = ALL_SPECIALISTS.to_vec();

        // Colours shuffled
        let mut colours: Vec<i8> = vec![0, 1, 2, 3, 4];
        rng.shuffle(&mut colours);

        let mut players = Vec::new();
        for i in 0..n {
            players.push(Player {
                colour: colours[i],
                cows: 3,
                monuments: Vec::new(),
                craftsmen: Vec::new(),
                craftsmen_prices: [0; 8],
                god: vec![(NO_GOD, 0)],
                specialists: Vec::new(),
                techs: Vec::new(),
                max_vr10: 200 + i as i32,
            });
        }

        // Map
        let map_tiles: Vec<i16> = if let Some(mt) = &config.map_tiles {
            if !matches!(mt.len(), 8 | 12 | 14 | 18) {
                return Err("invalid custom map".into());
            }
            for pair in mt.chunks(2) {
                let tile = pair[0];
                let rot = pair[1];
                if tile < -1 || tile >= 20 || !(0..=3).contains(&rot) {
                    return Err("invalid custom map tile".into());
                }
            }
            mt.clone()
        } else {
            generate_map(n, &mut rng)
        };
        if map_tiles.len() % 2 != 0 {
            return Err("invalid map tiles".into());
        }
        let coords = init_coords(&map_tiles);
        let base_coords = Rc::new(coords.clone());

        let mut remaining_items: Vec<i16> = vec![3, 3, 3, 3, 3, 3, 3, 6, 4, 3, 3, 8];
        if available_gods.contains(&OGUN) {
            remaining_items.push(3);
        } else {
            remaining_items.push(0);
        }

        let mut game = Game {
            config,
            players,
            map_tiles,
            coords,
            base_coords,
            added_resources: Vec::new(),
            added_water: Vec::new(),
            depleted_resources: Vec::new(),
            remaining_items,
            turn: 0,
            phase: PHASE_FIRST_MON,
            turn_order: (0..n).collect(),
            full_turn_order: (0..n).collect(),
            new_turn_order: vec![-1; n],
            current_bid: 0,
            total_bids: 0,
            available_gods,
            available_specialists,
            god_vr,
            spec_vr,
            bids_this_round: Vec::new(),
            pending: Pending::None,
            flags: TurnFlags::default(),
            history: History::new(),
            action_step: 0,
            over: false,
            winner: None,
            full_standings: Vec::new(),
            standings_json: Value::Null,
            shad_last_paid: false,
            raise_snapshot: None,
            place_snapshot: None,
            map_revision: 0,
            range_cache: Rc::new(RefCell::new(HashMap::new())),
            hub_cache: Rc::new(RefCell::new(HashMap::new())),
            possible_cache: Rc::new(RefCell::new(HashMap::new())),
            connected_cache: Rc::new(RefCell::new(HashMap::new())),
            cell_cache: Rc::new(RefCell::new(None)),
            squares_hubs_cache: Rc::new(RefCell::new(HashMap::new())),
        };
        game.push_history("new_game", -1, json!({"order": game.full_turn_order.clone()}));
        Ok(game)
    }

    pub fn push_history(&mut self, kind: &str, seat: i8, data: Value) {
        let step = self.action_step;
        self.history.push(HistoryRow {
            kind: kind.to_string(),
            seat,
            data,
            step,
        });
    }

    pub fn has_god(&self, seat: usize, god: i16) -> bool {
        self.players
            .get(seat)
            .map(|p| p.god.iter().any(|(g, _)| *g == god))
            .unwrap_or(false)
    }

    pub fn god_data(&self, seat: usize, god: i16) -> i32 {
        self.players
            .get(seat)
            .and_then(|p| p.god.iter().find(|(g, _)| *g == god).map(|(_, d)| *d))
            .unwrap_or(0)
    }

    pub fn add_god(&mut self, seat: usize, god: i16, data: i32) {
        let player = &mut self.players[seat];
        if let Some(entry) = player.god.iter_mut().find(|(g, _)| *g == god) {
            entry.1 = data;
        } else if let Some(entry) = player.god.iter_mut().find(|(g, _)| *g == NO_GOD) {
            *entry = (god, data);
        } else {
            player.god.push((god, data));
        }
    }

    pub fn update_god_data(&mut self, seat: usize, god: i16, new_data: i32) {
        if let Some(entry) = self.players[seat].god.iter_mut().find(|(g, _)| *g == god) {
            entry.1 = new_data;
        }
    }

    pub fn anyone_has_god(&self, god: i16) -> Option<usize> {
        self.players.iter().position(|p| p.god.iter().any(|(g, _)| *g == god))
    }

    pub fn has_spec(&self, seat: usize, spec: i8) -> bool {
        self.players[seat].specialists.iter().any(|(s, _)| *s == spec)
    }

    pub fn spec_data(&self, seat: usize, spec: i8) -> i32 {
        self.players[seat]
            .specialists
            .iter()
            .find(|(s, _)| *s == spec)
            .map(|(_, d)| *d)
            .unwrap_or(0)
    }

    pub fn has_nomads(&self, seat: usize) -> bool {
        self.has_spec(seat, NOMADS) && self.spec_data(seat, NOMADS) == 2
    }

    pub fn has_active_builder(&self, seat: usize) -> bool {
        self.has_spec(seat, BUILDER) && self.spec_data(seat, BUILDER) >= 2
    }

    pub fn elegua_available(&self) -> bool {
        let seat = match self.turn_order.first() {
            Some(s) => *s,
            None => return false,
        };
        if !self.has_god(seat, ELEGUA) {
            return false;
        }
        // count HIST_BID since last new_turn
        let mut count = 0;
        for row in self.history.iter_rev() {
            if row.kind == "new_turn" {
                break;
            }
            if row.kind == "bid" {
                count += 1;
            }
        }
        count < self.players.len() as i32
    }

    pub fn get_vr_with_candidate(&self, seat: usize, without_clamp: bool, candidate_god: i16) -> i32 {
        let player = &self.players[seat];
        // BOT_NAME not used in TGT.
        let mut vr: i32 = 20;
        for (g, _) in &player.god {
            if *g != NO_GOD && *g >= 0 && (*g as usize) < self.god_vr.len() {
                vr += self.god_vr[*g as usize] as i32;
            }
        }
        if candidate_god != NO_GOD && candidate_god >= 0 && (candidate_god as usize) < self.god_vr.len() {
            vr += self.god_vr[candidate_god as usize] as i32;
        }
        for (s, _) in &player.specialists {
            vr += self.spec_vr[*s as usize] as i32;
        }
        let has_gu = self.has_god(seat, GU) || candidate_god == GU;
        for (t, _) in &player.techs {
            if has_gu {
                vr += 1;
            } else if *t >= 0 && (*t as usize) < TECH_VR.len() {
                vr += TECH_VR[*t as usize] as i32;
            }
        }
        if let Some(alajire_seat) = self.anyone_has_god(ALAJIRE) {
            if alajire_seat != seat {
                vr += 5;
            }
        }
        if !without_clamp {
            vr = vr.min(40);
        }
        vr
    }

    pub fn get_vr(&self, seat: usize) -> i32 {
        self.get_vr_with_candidate(seat, false, NO_GOD)
    }

    pub fn adjust_max_vr(&mut self, seat: usize) {
        let vr_to_adjust = self.players[seat].max_vr10;
        self.players[seat].max_vr10 = 0;
        // Copy other players' values to avoid borrow issues
        for i in 0..self.players.len() {
            if i == seat {
                continue;
            }
            let p = &mut self.players[i];
            // Math.floor(maxVR) === Math.floor(VRtoAdjust) && maxVR < VRtoAdjust
            if p.max_vr10 / 10 == vr_to_adjust / 10 && p.max_vr10 < vr_to_adjust {
                p.max_vr10 += 1;
            }
        }
        let vr = self.get_vr(seat);
        let mut new_vr10 = vr * 10 + 5;
        for i in 0..self.players.len() {
            if i == seat {
                continue;
            }
            if self.players[i].max_vr10 / 10 == vr {
                new_vr10 -= 1;
            }
        }
        self.players[seat].max_vr10 = new_vr10;
    }

    pub fn get_score(&self, seat: usize) -> i32 {
        let player = &self.players[seat];
        let mut score: i32 = 0;
        for (_, tile, _) in &player.craftsmen {
            score += CRAFTSMEN_SCORE[*tile as usize] as i32;
        }
        for (_, level) in &player.monuments {
            score += MONUMENT_SCORE[*level as usize] as i32;
        }
        if self.anyone_has_god(YEMOJA).is_some() {
            score = self.process_yemoja_difference(seat, score);
        }
        score
    }

    fn process_yemoja_difference(&self, seat: usize, mut score: i32) -> i32 {
        for row in self.history.iter_rev() {
            if row.kind == "raise_monument" {
                let raiser = row.seat;
                if raiser < 0 {
                    continue;
                }
                let raiser = raiser as usize;
                let monument_sq = row.data.get("monument").and_then(|v| v.as_i64()).unwrap_or(-1) as i16;
                let new_level = row.data.get("level").and_then(|v| v.as_i64()).unwrap_or(0) as usize;
                let mut owner: Option<usize> = None;
                for (pi, p) in self.players.iter().enumerate() {
                    if p.monuments.iter().any(|(sq, _)| *sq == monument_sq) {
                        owner = Some(pi);
                        break;
                    }
                }
                if let Some(owner_seat) = owner {
                    if raiser != owner_seat {
                        let old_level = new_level.saturating_sub(1);
                        let delta = MONUMENT_SCORE[new_level] - MONUMENT_SCORE[old_level];
                        if self.has_god(seat, YEMOJA) {
                            score += delta as i32;
                        } else if owner_seat == seat {
                            score -= delta as i32;
                        }
                    }
                }
            }
        }
        score
    }

    pub fn get_turn_end_cows(&self, seat: usize, income_type: i32) -> i32 {
        let player = &self.players[seat];
        let mut income: i32 = 0;
        if income_type == 0 || income_type == 9 {
            if self.has_god(seat, ENGAI) {
                income += 2;
            }
            for (g, data) in &player.god {
                if *g != EKWENSU {
                    income += *data;
                }
            }
            if self.has_god(seat, AJAKA) {
                for p in &self.players {
                    for (_, data) in &p.techs {
                        if *data >= 6 {
                            income += (*data + 1) / 2;
                        }
                    }
                }
            }
            if income_type == 0 {
                return income;
            }
        }
        if income_type == 1 || income_type == 9 {
            for (spec, data) in &player.specialists {
                income += *data;
                if *spec == HERD {
                    income += *data / 2;
                }
            }
            if income_type == 1 {
                return income;
            }
        }
        if income_type == 2 || income_type == 9 {
            let ajaka = self.anyone_has_god(AJAKA);
            for (_, data) in &player.techs {
                if *data >= 6 && ajaka.is_some() {
                    let half = (*data + 1) / 2;
                    income += *data - half;
                    if ajaka == Some(seat) {
                        income += half;
                    }
                } else {
                    income += *data;
                }
            }
            if income_type == 2 {
                return income;
            }
        }
        if income_type == 3 || income_type == 9 {
            let max = player.monuments.iter().map(|(_, lvl)| *lvl as i32).max().unwrap_or(0);
            income += max;
            if income_type == 3 {
                return income;
            }
        }
        income
    }

    pub fn prices_for_history(&self, seat: usize) -> Vec<i16> {
        let p = &self.players[seat];
        // JS array length is 7 normally, 8 once blacksmith tech was acquired (Ogun).
        if p.techs.iter().any(|(t, _)| *t == BLACKSMITH_TECH) || p.craftsmen.iter().any(|(_, tile, _)| *tile == BLACKSMITH_TILE) {
            p.craftsmen_prices.to_vec()
        } else {
            p.craftsmen_prices[0..7].to_vec()
        }
    }

    pub fn history_rows(&self) -> Vec<Value> {
        self.history
            .iter_rev()
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .map(|r| {
                json!({
                    "k": r.kind,
                    "s": r.seat,
                    "p": r.data,
                    "step": r.step,
                })
            })
            .collect()
    }
}

pub fn generate_map(players: usize, rng: &mut Rng) -> Vec<i16> {
    let tiles_needed = match players {
        2 => 4,
        3 => 6,
        4 => 7,
        _ => 9,
    };
    let mut available: Vec<i16> = (1..=10).collect();
    rng.shuffle(&mut available);
    let mut res: Vec<i16> = Vec::new();
    for _ in 0..tiles_needed {
        let tile = available.pop().unwrap_or(1);
        res.push(tile);
        res.push(rng.range(4) as i16);
    }
    // Swap in player start tile
    let pair = match players {
        2 => 0,
        3 => 8,
        4 => 6,
        _ => 8,
    };
    res[pair] = 0;
    res[pair + 1] = rng.range(4) as i16;
    res
}

pub fn rotate_tile(arr: &[i8; 36], rots: i8) -> [i8; 36] {
    let mut res = [0i8; 36];
    let tsw = 6usize;
    for i in 0..36 {
        let x = i % 6;
        let y = i / 6;
        match rots {
            0 => res[i] = arr[i],
            1 => res[x * tsw + y] = arr[tsw * tsw - tsw * y - tsw + x],
            2 => res[x + y * tsw] = arr[tsw * tsw - tsw * y - x - 1],
            3 => res[x * tsw + y] = arr[tsw - x - 1 + tsw * y],
            _ => res[i] = arr[i],
        }
    }
    res
}

pub fn init_coords(map_tiles: &[i16]) -> Vec<i8> {
    let mut coords_tiles: Vec<i16> = map_tiles.to_vec();
    match coords_tiles.len() {
        12 => {
            // JS: splice(10,0,-1,0); splice(14,0,-1,0);
            coords_tiles.splice(10..10, [-1, 0]);
            let idx = 14.min(coords_tiles.len());
            coords_tiles.splice(idx..idx, [-1, 0]);
        }
        14 => {
            coords_tiles.splice(4..4, [-1, 0]);
            let idx = 12.min(coords_tiles.len());
            coords_tiles.splice(idx..idx, [-1, 0]);
        }
        _ => {}
    }
    let oob_tile = [-1i8; 36];
    let mut inner: Vec<[i8; 36]> = Vec::new();
    let count = coords_tiles.len() / 2;
    for i in 0..count {
        let tile_id = coords_tiles[i * 2];
        let rot = coords_tiles[i * 2 + 1] as i8;
        let tile = if tile_id >= 0 && (tile_id as usize) < MAP_TILES.len() {
            MAP_TILES[tile_id as usize]
        } else {
            oob_tile
        };
        inner.push(rotate_tile(&tile, rot));
    }
    let tw: usize = if map_tiles.len() == 8 { 2 } else { 3 };
    let sw = tw * 6;
    let mut coords = vec![0i8; sw * sw];
    for i in 0..sw {
        for j in 0..sw {
            let coords_index = sw * i + j;
            let tile_index = (i / 6) * tw + (j / 6);
            let inside = (i % 6) * 6 + (j % 6);
            let val = if tile_index < inner.len() { inner[tile_index][inside] } else { -1 };
            coords[coords_index] = val;
        }
    }
    coords
}
