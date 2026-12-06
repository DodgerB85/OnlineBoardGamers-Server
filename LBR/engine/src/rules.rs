//! Land Between Rivers rules engine.
//!
//! The state is the persisted game blob. Every mutation works on a clone and
//! validates before it commits, so a rejected action never changes the state.
//!
//! One engine serves Django (native) and the browser (WASM). The browser uses
//! it for legal highlighting, local previews and AI validation; Django uses it
//! to apply every submitted action to the saved position.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

use crate::maps::{
    col_of, edge_distance, get_map, neighbours, row_of, Map, CELLS, COLS, START_TILES,
};

pub const VERSION: u32 = 2;
pub const RULES_VERSION: u32 = 2;

pub const MONUMENT_TYPES: [&str; 6] = ["RB", "KG", "KB", "KR", "GB", "RG"];
const COLOURS: [&str; 4] = ["R", "B", "G", "K"];

fn monument_colours(kind: &str) -> &'static [&'static str] {
    match kind {
        "RB" => &["R", "B"],
        "KG" => &["K", "G"],
        "KB" => &["K", "B"],
        "KR" => &["K", "R"],
        "GB" => &["G", "B"],
        "RG" => &["R", "G"],
        _ => &[],
    }
}

fn colour_index(colour: &str) -> Option<usize> {
    COLOURS.iter().position(|c| *c == colour)
}

fn colour_code(colour: &str) -> u8 {
    match colour {
        "R" => 1,
        "B" => 2,
        "G" => 3,
        "K" => 4,
        _ => 0,
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Bag {
    #[serde(rename = "R", default)]
    pub r: i32,
    #[serde(rename = "B", default)]
    pub b: i32,
    #[serde(rename = "G", default)]
    pub g: i32,
    #[serde(rename = "K", default)]
    pub k: i32,
}

impl Bag {
    pub fn get(&self, colour: &str) -> i32 {
        match colour {
            "R" => self.r,
            "B" => self.b,
            "G" => self.g,
            "K" => self.k,
            _ => 0,
        }
    }

    pub fn add(&mut self, colour: &str, amount: i32) {
        match colour {
            "R" => self.r += amount,
            "B" => self.b += amount,
            "G" => self.g += amount,
            "K" => self.k += amount,
            _ => {}
        }
    }

    pub fn total(&self) -> i32 {
        self.r + self.b + self.g + self.k
    }

    fn slots(&self) -> Vec<(&'static str, i32)> {
        vec![("R", self.r), ("B", self.b), ("G", self.g), ("K", self.k)]
    }

    fn from_index(index: usize) -> &'static str {
        COLOURS[index]
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Leader {
    #[serde(rename = "s")]
    pub seat: i32,
    #[serde(rename = "c")]
    pub colour: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct LeaderSlots {
    #[serde(rename = "R", default)]
    pub r: Option<i32>,
    #[serde(rename = "B", default)]
    pub b: Option<i32>,
    #[serde(rename = "G", default)]
    pub g: Option<i32>,
    #[serde(rename = "K", default)]
    pub k: Option<i32>,
}

impl LeaderSlots {
    fn get(&self, colour: &str) -> Option<i32> {
        match colour {
            "R" => self.r,
            "B" => self.b,
            "G" => self.g,
            "K" => self.k,
            _ => None,
        }
    }

    fn set(&mut self, colour: &str, value: Option<i32>) {
        match colour {
            "R" => self.r = value,
            "B" => self.b = value,
            "G" => self.g = value,
            "K" => self.k = value,
            _ => {}
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Player {
    #[serde(default)]
    pub hand: Bag,
    #[serde(default)]
    pub score: Bag,
    #[serde(default)]
    pub treasures: u32,
    #[serde(default)]
    pub catastrophes: u32,
    #[serde(default)]
    pub leaders: LeaderSlots,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Monument {
    #[serde(rename = "t")]
    pub kind: String,
    #[serde(rename = "at")]
    pub at: i32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Offer {
    pub at: i32,
    pub types: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Pending {
    pub kind: String,
    pub seat: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<i32>,
    #[serde(rename = "keepOptions", default, skip_serializing_if = "Vec::is_empty")]
    pub keep_options: Vec<i32>,
    #[serde(rename = "takeCount", default, skip_serializing_if = "Option::is_none")]
    pub take_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colour: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub offers: Vec<Offer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct FollowUp {
    pub pos: i32,
    pub colour: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Conflict {
    pub colour: String,
    pub attacker: i32,
    #[serde(rename = "attackerPos")]
    pub attacker_pos: i32,
    pub defender: i32,
    #[serde(rename = "defenderPos")]
    pub defender_pos: i32,
    #[serde(rename = "attackerSupport", default)]
    pub attacker_support: u32,
    #[serde(rename = "defenderSupport", default)]
    pub defender_support: u32,
    #[serde(rename = "attackerSent", default)]
    pub attacker_sent: bool,
    #[serde(rename = "defenderSent", default)]
    pub defender_sent: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct War {
    pub at: i32,
    #[serde(rename = "placedColour")]
    pub placed_colour: String,
    pub conflicts: Vec<Conflict>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct StandingRow {
    #[serde(rename = "seat")]
    pub seat: i32,
    #[serde(rename = "score")]
    pub score: i32,
    #[serde(rename = "treasures")]
    pub treasures: u32,
    #[serde(rename = "total")]
    pub total: i32,
    #[serde(rename = "scores")]
    pub scores: Bag,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Standings {
    pub rows: Vec<StandingRow>,
    pub winners: Vec<i32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct State {
    #[serde(default = "default_version")]
    pub v: u32,
    #[serde(rename = "numSeats")]
    pub num_seats: u8,
    pub map: String,
    #[serde(rename = "finishRound", default)]
    pub finish_round: bool,
    pub tiles: Vec<u8>,
    pub leaders: Vec<Option<Leader>>,
    pub treasures: Vec<bool>,
    pub catastrophes: Vec<bool>,
    #[serde(default)]
    pub unification: i32,
    #[serde(default)]
    pub monuments: Vec<Monument>,
    #[serde(rename = "availableMonuments", default)]
    pub available_monuments: Vec<String>,
    pub players: Vec<Player>,
    pub bag: Bag,
    #[serde(rename = "bagCount", default, skip_serializing_if = "Option::is_none")]
    pub bag_count: Option<i32>,
    #[serde(rename = "bagOrder", default, skip_serializing_if = "Option::is_none")]
    pub bag_order: Option<Vec<u8>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
    #[serde(rename = "activeSeat", default)]
    pub active_seat: u8,
    #[serde(rename = "actionsUsed", default)]
    pub actions_used: u8,
    #[serde(rename = "turnNumber", default = "default_turn")]
    pub turn_number: u32,
    #[serde(default)]
    pub pending: Option<Pending>,
    #[serde(rename = "followUp", default)]
    pub follow_up: Option<FollowUp>,
    #[serde(default)]
    pub war: Option<War>,
    #[serde(default)]
    pub revolt: Option<Conflict>,
    #[serde(rename = "gameOver", default)]
    pub game_over: bool,
    #[serde(default)]
    pub standings: Option<Standings>,
    #[serde(default)]
    pub history: Vec<Value>,
    #[serde(
        rename = "displayNames",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub display_names: Option<Value>,
    #[serde(
        rename = "lastActionID",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub last_action_id: Option<String>,
    #[serde(skip)]
    pub replay_swap_draw: Option<Bag>,
    #[serde(skip)]
    pub replay_refresh: Option<RefreshDraws>,
}

#[derive(Clone, Debug, Default)]
pub struct RefreshDraws {
    pub draws: Vec<Bag>,
    pub short: bool,
}

fn default_version() -> u32 {
    VERSION
}

fn default_turn() -> u32 {
    1
}

/* ------------------------------------------------------------------ */
/* Deterministic randomness                                            */
/* ------------------------------------------------------------------ */

struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / ((1u64 << 53) as f64)
    }
}

fn make_bag_order(bag: &Bag, seed: u64) -> Vec<u8> {
    let mut order = Vec::new();
    for (index, (_, count)) in bag.slots().iter().enumerate() {
        for _ in 0..(*count).max(0) {
            order.push(index as u8);
        }
    }
    let mut rng = SplitMix64::new(seed ^ 0xA5A5_5A5A_1234_5678);
    for i in (1..order.len()).rev() {
        let j = (rng.next_f64() * (i + 1) as f64) as usize;
        order.swap(i, j);
    }
    order
}

fn draw_tiles(state: &mut State, count: u32) -> (Bag, bool) {
    let mut out = Bag::default();
    let mut short = false;
    let mut rng = SplitMix64::new(state.seed.unwrap_or(0x5EED_1234_ABCD_9876));
    for _ in 0..count {
        let total = state.bag.total();
        if total <= 0 {
            short = true;
            break;
        }
        let colour_index = if let Some(order) = state.bag_order.as_mut() {
            if let Some(tile) = order.pop() {
                tile as usize
            } else {
                pick_colour(&state.bag, &mut rng)
            }
        } else {
            pick_colour(&state.bag, &mut rng)
        };
        let colour = Bag::from_index(colour_index);
        state.bag.add(colour, -1);
        out.add(colour, 1);
    }
    (out, short)
}

fn pick_colour(bag: &Bag, rng: &mut SplitMix64) -> usize {
    let total = bag.total().max(1);
    let mut pick = (rng.next_f64() * total as f64) as i32;
    for (index, colour) in COLOURS.iter().enumerate() {
        let count = bag.get(colour);
        if pick < count {
            return index;
        }
        pick -= count;
    }
    0
}

fn take_tiles(bag: &mut Bag, tiles: &Bag) {
    bag.r -= tiles.r;
    bag.b -= tiles.b;
    bag.g -= tiles.g;
    bag.k -= tiles.k;
}

fn give_tiles(player: &mut Player, tiles: &Bag) {
    player.hand.r += tiles.r;
    player.hand.b += tiles.b;
    player.hand.g += tiles.g;
    player.hand.k += tiles.k;
}

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

pub fn new_state(
    num_seats: u8,
    map_name: &str,
    finish_round: bool,
    seed: u64,
    hands: Option<Vec<Bag>>,
) -> Result<State, String> {
    if !(2..=4).contains(&num_seats) {
        return Err("numSeats must be 2..4".to_string());
    }
    let map = get_map(map_name);
    let mut state = State {
        v: VERSION,
        num_seats,
        map: map.name.clone(),
        finish_round,
        tiles: vec![0; CELLS],
        leaders: vec![None; CELLS],
        treasures: vec![false; CELLS],
        catastrophes: vec![false; CELLS],
        unification: -1,
        monuments: Vec::new(),
        available_monuments: MONUMENT_TYPES.iter().map(|t| t.to_string()).collect(),
        players: (0..num_seats)
            .map(|_| Player {
                hand: Bag::default(),
                score: Bag::default(),
                treasures: 0,
                catastrophes: 2,
                leaders: LeaderSlots::default(),
            })
            .collect(),
        bag: Bag {
            r: START_TILES[0] as i32 - map.temple_count as i32,
            b: START_TILES[1] as i32,
            g: START_TILES[2] as i32,
            k: START_TILES[3] as i32,
        },
        bag_count: None,
        bag_order: None,
        seed: Some(seed),
        active_seat: 0,
        actions_used: 0,
        turn_number: 1,
        pending: None,
        follow_up: None,
        war: None,
        revolt: None,
        game_over: false,
        standings: None,
        history: Vec::new(),
        display_names: None,
        last_action_id: None,
        replay_swap_draw: None,
        replay_refresh: None,
    };

    for (index, temple) in map.temples.iter().enumerate() {
        if *temple {
            state.tiles[index] = 1;
            state.treasures[index] = true;
        }
    }

    if let Some(hands) = hands {
        for (seat, hand) in hands.into_iter().take(num_seats as usize).enumerate() {
            give_tiles(&mut state.players[seat], &hand);
            for colour in COLOURS {
                state.bag.add(colour, -hand.get(colour));
            }
        }
    } else {
        state.bag_order = Some(make_bag_order(&state.bag, seed));
        for seat in 0..num_seats as usize {
            let (drawn, _) = draw_tiles(&mut state, 6);
            give_tiles(&mut state.players[seat], &drawn);
        }
    }

    state.history.push(json!({
        "s": -1,
        "a": "start",
        "n": num_seats,
        "h": state.players.iter().map(|p| p.hand.clone()).collect::<Vec<_>>(),
        "t": 0,
    }));
    Ok(state)
}

pub fn hand_total(hand: &Bag) -> i32 {
    hand.total()
}

fn bag_remaining(state: &State) -> i32 {
    state.bag_count.unwrap_or_else(|| state.bag.total())
}

/* ------------------------------------------------------------------ */
/* Board queries                                                       */
/* ------------------------------------------------------------------ */

pub fn current_actor(state: &State) -> i32 {
    state
        .pending
        .as_ref()
        .map(|p| p.seat)
        .unwrap_or(state.active_seat as i32)
}

fn is_connectable(state: &State, index: usize) -> bool {
    state.tiles[index] != 0 || state.leaders[index].is_some() || state.unification == index as i32
}

#[derive(Clone)]
struct LeaderPos {
    seat: i32,
    pos: usize,
}

#[derive(Clone)]
struct Kingdom {
    map: Vec<usize>,
    treasures: Vec<usize>,
    leaders: [Option<LeaderPos>; 4],
    tile_counts: [u32; 4],
    has_leader: bool,
}

impl Kingdom {
    fn empty() -> Self {
        Self {
            map: Vec::new(),
            treasures: Vec::new(),
            leaders: [None, None, None, None],
            tile_counts: [0; 4],
            has_leader: false,
        }
    }

    fn leader(&self, colour: &str) -> Option<&LeaderPos> {
        colour_index(colour).and_then(|i| self.leaders[i].as_ref())
    }
}

fn kingdom_map(state: &State, start: usize) -> Vec<usize> {
    let mut seen = HashSet::new();
    let mut order = Vec::new();
    if start >= CELLS || !is_connectable(state, start) {
        return order;
    }
    let mut stack = vec![start];
    while let Some(index) = stack.pop() {
        if seen.contains(&index) || !is_connectable(state, index) {
            continue;
        }
        seen.insert(index);
        order.push(index);
        for neighbour in neighbours(index) {
            stack.push(neighbour);
        }
    }
    order
}

fn kingdom_at(state: &State, start: i32, ignore_unification: bool) -> Kingdom {
    let start = start as usize;
    if start >= CELLS || !is_connectable(state, start) {
        return Kingdom::empty();
    }
    let blocked = if ignore_unification {
        state.unification
    } else {
        -1
    };
    if start as i32 == blocked {
        return Kingdom::empty();
    }
    let mut seen = HashSet::new();
    let mut order = Vec::new();
    let mut stack = vec![start];
    while let Some(index) = stack.pop() {
        if seen.contains(&index) || index as i32 == blocked || !is_connectable(state, index) {
            continue;
        }
        seen.insert(index);
        order.push(index);
        for neighbour in neighbours(index) {
            stack.push(neighbour);
        }
    }
    let mut kingdom = Kingdom::empty();
    for index in order {
        if state.treasures[index] {
            kingdom.treasures.push(index);
        }
        let code = state.tiles[index];
        if (1..=4).contains(&code) {
            kingdom.tile_counts[(code - 1) as usize] += 1;
        }
        if let Some(leader) = &state.leaders[index] {
            if let Some(colour) = colour_index(&leader.colour) {
                kingdom.leaders[colour] = Some(LeaderPos {
                    seat: leader.seat,
                    pos: index,
                });
            }
        }
        kingdom.map.push(index);
    }
    kingdom.has_leader = kingdom.leaders.iter().any(|l| l.is_some());
    kingdom
}

fn neighbouring_kingdoms(state: &State, pos: i32) -> Vec<Kingdom> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for neighbour in neighbours(pos as usize) {
        if !is_connectable(state, neighbour) || seen.contains(&neighbour) {
            continue;
        }
        let kingdom = kingdom_at(state, neighbour as i32, false);
        for index in &kingdom.map {
            seen.insert(*index);
        }
        if kingdom.has_leader {
            out.push(kingdom);
        }
    }
    out
}

fn kingdom_count_at(state: &State, pos: i32) -> usize {
    neighbouring_kingdoms(state, pos).len()
}

fn is_adjacent_to_temple(state: &State, pos: usize) -> bool {
    neighbours(pos).iter().any(|n| state.tiles[*n] == 1)
}

fn path_connected(state: &State, a: i32, b: i32) -> bool {
    if a == b {
        return true;
    }
    let a = a as usize;
    let b = b as usize;
    if a >= CELLS || b >= CELLS {
        return false;
    }
    let mut seen = HashSet::from([a]);
    let mut stack = vec![a];
    while let Some(index) = stack.pop() {
        for neighbour in neighbours(index) {
            if seen.contains(&neighbour) || !is_connectable(state, neighbour) {
                continue;
            }
            if neighbour == b {
                return true;
            }
            seen.insert(neighbour);
            stack.push(neighbour);
        }
    }
    false
}

fn board_treasure_count(state: &State) -> usize {
    state.treasures.iter().filter(|t| **t).count()
}

fn covers_cell(monument: &Monument, pos: usize) -> bool {
    let row = row_of(monument.at as usize);
    let col = col_of(monument.at as usize);
    let r = row_of(pos);
    let c = col_of(pos);
    r >= row && r <= row + 1 && c >= col && c <= col + 1
}

fn covered_by_monument(state: &State, pos: usize) -> bool {
    state.monuments.iter().any(|m| covers_cell(m, pos))
}

fn move_would_split_and_rejoin(state: &State, from: i32, to: usize) -> bool {
    let kingdom = kingdom_map(state, from as usize);
    if !kingdom.contains(&(from as usize)) {
        return false;
    }
    let rest: HashSet<usize> = kingdom
        .into_iter()
        .filter(|i| *i != from as usize)
        .collect();
    if rest.is_empty() {
        return false;
    }
    let mut components: Vec<Vec<usize>> = Vec::new();
    let mut seen = HashSet::new();
    for start in &rest {
        if seen.contains(start) {
            continue;
        }
        let mut component = Vec::new();
        let mut stack = vec![*start];
        while let Some(index) = stack.pop() {
            if component.contains(&index) || !rest.contains(&index) {
                continue;
            }
            component.push(index);
            for neighbour in neighbours(index) {
                stack.push(neighbour);
            }
        }
        for index in &component {
            seen.insert(*index);
        }
        components.push(component);
    }
    if components.len() < 2 {
        return false;
    }
    let to_neighbours: HashSet<usize> = neighbours(to).into_iter().collect();
    let touched = components
        .iter()
        .filter(|component| component.iter().any(|i| to_neighbours.contains(i)))
        .count();
    touched >= 2
}

/* ------------------------------------------------------------------ */
/* Legality                                                            */
/* ------------------------------------------------------------------ */

pub fn can_place_tile(state: &State, seat: i32, colour: &str, pos: i32) -> Option<String> {
    if current_actor(state) != seat {
        return Some("notYourTurn".to_string());
    }
    if colour_index(colour).is_none() {
        return Some("badColour".to_string());
    }
    if pos < 0 || pos as usize >= CELLS {
        return Some("badCell".to_string());
    }
    let map = get_map(&state.map);
    if row_of(pos as usize) >= map.height || col_of(pos as usize) >= map.width {
        return Some("badCell".to_string());
    }
    if state.players[seat as usize].hand.get(colour) <= 0 {
        return Some("noTile".to_string());
    }
    if state.tiles[pos as usize] != 0 || state.leaders[pos as usize].is_some() {
        return Some("occupied".to_string());
    }
    if state.catastrophes[pos as usize] || covered_by_monument(state, pos as usize) {
        return Some("occupied".to_string());
    }
    if colour == "B" && !map.river[pos as usize] {
        return Some("blueOnLand".to_string());
    }
    if colour != "B" && map.river[pos as usize] {
        return Some("landOnRiver".to_string());
    }
    if kingdom_count_at(state, pos) > 2 {
        return Some("threeKingdoms".to_string());
    }
    None
}

pub fn can_place_leader(state: &State, seat: i32, colour: &str, pos: i32) -> Option<String> {
    if current_actor(state) != seat {
        return Some("notYourTurn".to_string());
    }
    if colour_index(colour).is_none() {
        return Some("badColour".to_string());
    }
    if pos < 0 || pos as usize >= CELLS {
        return Some("badCell".to_string());
    }
    let map = get_map(&state.map);
    if row_of(pos as usize) >= map.height || col_of(pos as usize) >= map.width {
        return Some("badCell".to_string());
    }
    if state.tiles[pos as usize] != 0 || state.leaders[pos as usize].is_some() {
        return Some("occupied".to_string());
    }
    if state.catastrophes[pos as usize] {
        return Some("catastrophe".to_string());
    }
    if covered_by_monument(state, pos as usize) {
        return Some("monument".to_string());
    }
    if map.river[pos as usize] {
        return Some("river".to_string());
    }
    if !is_adjacent_to_temple(state, pos as usize) {
        return Some("notAdjacentTemple".to_string());
    }
    if kingdom_count_at(state, pos) > 1 {
        return Some("joinTwoKingdoms".to_string());
    }
    let from = state.players[seat as usize].leaders.get(colour);
    if let Some(from) = from {
        if from != pos && move_would_split_and_rejoin(state, from, pos as usize) {
            return Some("splitRejoin".to_string());
        }
    }
    None
}

pub fn can_withdraw_leader(state: &State, seat: i32, colour: &str) -> Option<String> {
    if current_actor(state) != seat {
        return Some("notYourTurn".to_string());
    }
    if colour_index(colour).is_none() {
        return Some("badColour".to_string());
    }
    if state.players[seat as usize].leaders.get(colour).is_none() {
        return Some("noLeader".to_string());
    }
    None
}

pub fn can_place_catastrophe(state: &State, seat: i32, pos: i32) -> Option<String> {
    if current_actor(state) != seat {
        return Some("notYourTurn".to_string());
    }
    if pos < 0 || pos as usize >= CELLS {
        return Some("badCell".to_string());
    }
    let map = get_map(&state.map);
    if row_of(pos as usize) >= map.height || col_of(pos as usize) >= map.width {
        return Some("badCell".to_string());
    }
    if state.players[seat as usize].catastrophes == 0 {
        return Some("noCatastrophes".to_string());
    }
    if state.treasures[pos as usize] {
        return Some("treasure".to_string());
    }
    if state.catastrophes[pos as usize] {
        return Some("catastrophe".to_string());
    }
    if state.leaders[pos as usize].is_some() {
        return Some("leader".to_string());
    }
    if covered_by_monument(state, pos as usize) {
        return Some("monument".to_string());
    }
    None
}

pub fn can_swap(state: &State, seat: i32, tiles: &Bag) -> Option<String> {
    if current_actor(state) != seat {
        return Some("notYourTurn".to_string());
    }
    let hand = &state.players[seat as usize].hand;
    let mut count = 0;
    for colour in COLOURS {
        let wanted = tiles.get(colour);
        if wanted < 0 || wanted > hand.get(colour) {
            return Some("notEnoughTiles".to_string());
        }
        count += wanted;
    }
    if count == 0 {
        return Some("noTiles".to_string());
    }
    if bag_remaining(state) == 0 {
        return Some("bagEmpty".to_string());
    }
    None
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

pub fn apply_action(state: &State, seat: i32, action: &Value) -> Result<State, String> {
    if seat < 0 || seat >= state.num_seats as i32 {
        return Err("badAction".to_string());
    }
    if state.game_over {
        return Err("gameOver".to_string());
    }
    if current_actor(state) != seat {
        return Err("notYourTurn".to_string());
    }
    let mut next = state.clone();
    next.standings = None;
    let kind = action.get("type").and_then(Value::as_str).unwrap_or("");
    match kind {
        "placeTile" => {
            let colour = action.get("colour").and_then(Value::as_str).unwrap_or("");
            let pos = action
                .get("pos")
                .and_then(Value::as_i64)
                .ok_or_else(|| "badAction".to_string())?;
            let pos = i32::try_from(pos).map_err(|_| "badAction".to_string())?;
            do_place_tile(&mut next, seat, colour, pos)?;
        }
        "placeLeader" => {
            let colour = action.get("colour").and_then(Value::as_str).unwrap_or("");
            let pos = action
                .get("pos")
                .and_then(Value::as_i64)
                .ok_or_else(|| "badAction".to_string())?;
            let pos = i32::try_from(pos).map_err(|_| "badAction".to_string())?;
            do_place_leader(&mut next, seat, colour, pos)?;
        }
        "withdrawLeader" => {
            let colour = action.get("colour").and_then(Value::as_str).unwrap_or("");
            do_withdraw_leader(&mut next, seat, colour)?;
        }
        "catastrophe" => {
            let pos = action
                .get("pos")
                .and_then(Value::as_i64)
                .ok_or_else(|| "badAction".to_string())?;
            let pos = i32::try_from(pos).map_err(|_| "badAction".to_string())?;
            do_catastrophe(&mut next, seat, pos)?;
        }
        "swap" => {
            let tiles = action.get("tiles").ok_or_else(|| "badAction".to_string())?;
            let tiles: Bag = serde_json::from_value(tiles.clone()).map_err(|_| "badAction")?;
            do_swap(&mut next, seat, &tiles)?;
        }
        "pass" => {
            push_history(&mut next, json!({"s": seat, "a": "pass"}));
            finish_action(&mut next);
        }
        "endTurn" => {
            push_history(&mut next, json!({"s": seat, "a": "endTurn"}));
            end_turn(&mut next);
        }
        "treasure" => {
            let keep = action
                .get("keep")
                .and_then(Value::as_i64)
                .ok_or_else(|| "badAction".to_string())?;
            let keep = i32::try_from(keep).map_err(|_| "badAction".to_string())?;
            do_treasure(&mut next, seat, keep)?;
        }
        "warOrder" => {
            let colour = action.get("colour").and_then(Value::as_str).unwrap_or("");
            do_war_order(&mut next, seat, colour)?;
        }
        "support" => {
            let count = action
                .get("count")
                .and_then(Value::as_i64)
                .ok_or_else(|| "badAction".to_string())?;
            let count = i32::try_from(count).map_err(|_| "badAction".to_string())?;
            do_support(&mut next, seat, count)?;
        }
        "monument" => {
            let build = action.get("build").ok_or_else(|| "badAction".to_string())?;
            do_monument(&mut next, seat, build)?;
        }
        _ => return Err("badAction".to_string()),
    }
    Ok(next)
}

fn push_history(state: &mut State, entry: Value) {
    state.history.push(entry);
}

fn do_place_tile(state: &mut State, seat: i32, colour: &str, pos: i32) -> Result<(), String> {
    if let Some(err) = can_place_tile(state, seat, colour, pos) {
        return Err(err);
    }
    state.players[seat as usize].hand.add(colour, -1);
    let kingdoms = neighbouring_kingdoms(state, pos);
    let mut conflicts = Vec::new();
    for candidate in COLOURS {
        let mut leaders = Vec::new();
        for kingdom in &kingdoms {
            if let Some(leader) = kingdom.leader(candidate) {
                leaders.push(leader.clone());
            }
        }
        if leaders.len() < 2 {
            continue;
        }
        let attacker = if leaders.iter().any(|l| l.seat == seat) {
            seat
        } else {
            clockwise_nearest(seat, &leaders, state.num_seats)
        };
        let atk = leaders.iter().find(|l| l.seat == attacker).unwrap();
        let def = leaders.iter().find(|l| l.seat != attacker).unwrap();
        conflicts.push(Conflict {
            colour: candidate.to_string(),
            attacker: atk.seat,
            attacker_pos: atk.pos as i32,
            defender: def.seat,
            defender_pos: def.pos as i32,
            attacker_support: 0,
            defender_support: 0,
            attacker_sent: false,
            defender_sent: false,
        });
    }
    push_history(
        state,
        json!({"s": seat, "a": "tile", "p": pos, "c": colour}),
    );
    if !conflicts.is_empty() {
        state.unification = pos;
        state.war = Some(War {
            at: pos,
            placed_colour: colour.to_string(),
            conflicts,
        });
        state.follow_up = Some(FollowUp {
            pos,
            colour: Some(colour.to_string()),
        });
        start_war_order_or_support(state);
        return Ok(());
    }
    state.tiles[pos as usize] = colour_code(colour);
    if kingdoms.len() < 2 {
        let kingdom = kingdom_at(state, pos, false);
        let owner = kingdom
            .leader(colour)
            .map(|l| l.seat)
            .or_else(|| kingdom.leader("K").map(|l| l.seat));
        if let Some(owner) = owner {
            state.players[owner as usize].score.add(colour, 1);
        }
    }
    process_follow_up(
        state,
        Some(FollowUp {
            pos,
            colour: Some(colour.to_string()),
        }),
    );
    Ok(())
}

fn clockwise_nearest(from: i32, leaders: &[LeaderPos], num_seats: u8) -> i32 {
    let mut best = leaders[0].seat;
    let mut best_distance = i32::MAX;
    for leader in leaders {
        let distance = (leader.seat - from + num_seats as i32) % num_seats as i32;
        if distance < best_distance {
            best_distance = distance;
            best = leader.seat;
        }
    }
    best
}

fn do_place_leader(state: &mut State, seat: i32, colour: &str, pos: i32) -> Result<(), String> {
    if let Some(err) = can_place_leader(state, seat, colour, pos) {
        return Err(err);
    }
    let from = state.players[seat as usize].leaders.get(colour);
    let mut rival = None;
    for kingdom in neighbouring_kingdoms(state, pos) {
        if let Some(leader) = kingdom.leader(colour) {
            if leader.seat != seat {
                rival = Some(leader.clone());
                break;
            }
        }
    }
    if let Some(from) = from {
        state.leaders[from as usize] = None;
        state.players[seat as usize].leaders.set(colour, None);
    }
    state.leaders[pos as usize] = Some(Leader {
        seat,
        colour: colour.to_string(),
    });
    state.players[seat as usize].leaders.set(colour, Some(pos));
    push_history(
        state,
        json!({"s": seat, "a": "leader", "p": pos, "c": colour, "from": from}),
    );
    if let Some(rival) = rival {
        state.revolt = Some(Conflict {
            colour: colour.to_string(),
            attacker: seat,
            attacker_pos: pos,
            defender: rival.seat,
            defender_pos: rival.pos as i32,
            attacker_support: 0,
            defender_support: 0,
            attacker_sent: false,
            defender_sent: false,
        });
        state.follow_up = Some(FollowUp { pos, colour: None });
        state.pending = Some(Pending {
            kind: "revoltSupport".to_string(),
            seat,
            stage: Some("attacker".to_string()),
            ..Pending::default()
        });
        return Ok(());
    }
    process_follow_up(state, Some(FollowUp { pos, colour: None }));
    Ok(())
}

fn do_withdraw_leader(state: &mut State, seat: i32, colour: &str) -> Result<(), String> {
    if let Some(err) = can_withdraw_leader(state, seat, colour) {
        return Err(err);
    }
    let pos = state.players[seat as usize].leaders.get(colour).unwrap();
    state.leaders[pos as usize] = None;
    state.players[seat as usize].leaders.set(colour, None);
    push_history(
        state,
        json!({"s": seat, "a": "withdraw", "c": colour, "p": pos}),
    );
    process_follow_up(
        state,
        Some(FollowUp {
            pos: -1,
            colour: None,
        }),
    );
    Ok(())
}

fn do_catastrophe(state: &mut State, seat: i32, pos: i32) -> Result<(), String> {
    if let Some(err) = can_place_catastrophe(state, seat, pos) {
        return Err(err);
    }
    state.players[seat as usize].catastrophes -= 1;
    state.catastrophes[pos as usize] = true;
    state.tiles[pos as usize] = 0;
    state.leaders[pos as usize] = None;
    push_history(state, json!({"s": seat, "a": "cat", "p": pos}));
    for neighbour in neighbours(pos as usize) {
        evict_if_no_temple(state, neighbour);
    }
    process_follow_up(
        state,
        Some(FollowUp {
            pos: -1,
            colour: None,
        }),
    );
    Ok(())
}

fn do_swap(state: &mut State, seat: i32, tiles: &Bag) -> Result<(), String> {
    if let Some(err) = can_swap(state, seat, tiles) {
        return Err(err);
    }
    let total = tiles.total();
    for colour in COLOURS {
        state.players[seat as usize]
            .hand
            .add(colour, -tiles.get(colour));
    }
    let drawn = if let Some(replay) = state.replay_swap_draw.take() {
        take_tiles(&mut state.bag, &replay);
        replay
    } else {
        draw_tiles(state, total as u32).0
    };
    give_tiles(&mut state.players[seat as usize], &drawn);
    push_history(
        state,
        json!({"s": seat, "a": "swap", "t": tiles, "n": total, "d": drawn}),
    );
    finish_action(state);
    Ok(())
}

/* ------------------------------------------------------------------ */
/* Pending decisions                                                   */
/* ------------------------------------------------------------------ */

fn treasure_targets(state: &State) -> Vec<(i32, i32, Vec<i32>)> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for index in 0..CELLS {
        if !state.treasures[index] || seen.contains(&index) {
            continue;
        }
        let kingdom = kingdom_at(state, index as i32, false);
        for cell in &kingdom.map {
            seen.insert(*cell);
        }
        if kingdom.treasures.len() > 1 {
            if let Some(green) = kingdom.leader("G") {
                out.push((
                    index as i32,
                    green.seat,
                    kingdom.treasures.iter().map(|p| *p as i32).collect(),
                ));
            }
        }
    }
    out
}

fn keep_choices(treasures: &[i32], map: &Map) -> Vec<i32> {
    let max_distance = treasures
        .iter()
        .map(|p| edge_distance(*p as usize, map))
        .max()
        .unwrap_or(0);
    treasures
        .iter()
        .filter(|p| edge_distance(**p as usize, map) == max_distance)
        .copied()
        .collect()
}

fn process_follow_up(state: &mut State, follow: Option<FollowUp>) {
    state.follow_up = follow.clone();
    let targets = treasure_targets(state);
    if let Some((at, seat, treasures)) = targets.first() {
        let map = get_map(&state.map);
        state.pending = Some(Pending {
            kind: "treasure".to_string(),
            seat: *seat,
            at: Some(*at),
            keep_options: keep_choices(treasures, &map),
            take_count: Some(treasures.len() as u32 - 1),
            ..Pending::default()
        });
        return;
    }
    if let Some(follow) = &follow {
        if let Some(colour) = &follow.colour {
            let offers = monument_offers(state, follow.pos, colour);
            if !offers.is_empty() {
                state.pending = Some(Pending {
                    kind: "monument".to_string(),
                    seat: state.active_seat as i32,
                    colour: Some(colour.clone()),
                    offers,
                    ..Pending::default()
                });
                return;
            }
        }
    }
    finish_action(state);
}

fn do_treasure(state: &mut State, seat: i32, keep: i32) -> Result<(), String> {
    let pending = state
        .pending
        .clone()
        .ok_or_else(|| "notYourTurn".to_string())?;
    if pending.kind != "treasure" || pending.seat != seat {
        return Err("notYourTurn".to_string());
    }
    if !pending.keep_options.contains(&keep) {
        return Err("badTreasure".to_string());
    }
    let at = pending.at.ok_or_else(|| "badTreasure".to_string())?;
    let kingdom = kingdom_at(state, at, false);
    let greens = kingdom.leader("G").ok_or_else(|| "noTrader".to_string())?;
    if greens.seat != seat {
        return Err("noTrader".to_string());
    }
    let mut taken = 0;
    for pos in &kingdom.treasures {
        if *pos as i32 == keep {
            continue;
        }
        state.treasures[*pos] = false;
        taken += 1;
    }
    state.players[seat as usize].treasures += taken;
    push_history(
        state,
        json!({"s": seat, "a": "treasure", "n": taken, "keep": keep}),
    );
    state.pending = None;
    let follow = state.follow_up.clone();
    process_follow_up(state, follow);
    Ok(())
}

fn monument_offers(state: &State, pos: i32, colour: &str) -> Vec<Offer> {
    let code = colour_code(colour);
    let types: Vec<String> = state
        .available_monuments
        .iter()
        .filter(|t| monument_colours(t).contains(&colour))
        .cloned()
        .collect();
    if types.is_empty() {
        return Vec::new();
    }
    let row = row_of(pos as usize) as i32;
    let col = col_of(pos as usize) as i32;
    let top_lefts = [
        (row, col),
        (row - 1, col),
        (row, col - 1),
        (row - 1, col - 1),
    ];
    let map = get_map(&state.map);
    let mut offers = Vec::new();
    for (r, c) in top_lefts {
        if r < 0 || c < 0 || r as usize >= map.height - 1 || c as usize >= map.width - 1 {
            continue;
        }
        let at = (r as usize * COLS + c as usize) as i32;
        let cells = [
            at as usize,
            at as usize + 1,
            at as usize + COLS,
            at as usize + COLS + 1,
        ];
        if cells.iter().all(|i| state.tiles[*i] == code) {
            offers.push(Offer {
                at,
                types: types.clone(),
            });
        }
    }
    offers
}

fn do_monument(state: &mut State, seat: i32, build: &Value) -> Result<(), String> {
    let pending = state
        .pending
        .clone()
        .ok_or_else(|| "notYourTurn".to_string())?;
    if pending.kind != "monument" || pending.seat != seat {
        return Err("notYourTurn".to_string());
    }
    if build.is_null() {
        push_history(state, json!({"s": seat, "a": "declineMonument"}));
        state.pending = None;
        finish_action(state);
        return Ok(());
    }
    let at = build
        .get("at")
        .and_then(Value::as_i64)
        .ok_or_else(|| "badMonument".to_string())?;
    let at = i32::try_from(at).map_err(|_| "badMonument".to_string())?;
    let kind = build.get("type").and_then(Value::as_str).unwrap_or("");
    let offer = pending
        .offers
        .iter()
        .find(|o| o.at == at && o.types.iter().any(|t| t == kind))
        .ok_or_else(|| "badMonument".to_string())?;
    let colour = pending.colour.clone().unwrap_or_default();
    let code = colour_code(&colour);
    let cells = [
        offer.at as usize,
        offer.at as usize + 1,
        offer.at as usize + COLS,
        offer.at as usize + COLS + 1,
    ];
    if !cells.iter().all(|i| state.tiles[*i] == code) {
        return Err("badMonument".to_string());
    }
    for cell in cells {
        state.tiles[cell] = 5;
    }
    state.monuments.push(Monument {
        kind: kind.to_string(),
        at: offer.at,
    });
    state.available_monuments.retain(|t| t != kind);
    for cell in cells {
        for neighbour in neighbours(cell) {
            evict_if_no_temple(state, neighbour);
        }
    }
    push_history(
        state,
        json!({"s": seat, "a": "monument", "p": offer.at, "t": kind}),
    );
    state.pending = None;
    finish_action(state);
    Ok(())
}

fn start_war_order_or_support(state: &mut State) {
    let conflicts = match &state.war {
        Some(war) => war.conflicts.clone(),
        None => return,
    };
    if conflicts.is_empty() {
        finish_war(state);
        return;
    }
    if conflicts.len() == 1 {
        start_war_support(state, &conflicts[0]);
        return;
    }
    state.pending = Some(Pending {
        kind: "warOrder".to_string(),
        seat: state.active_seat as i32,
        ..Pending::default()
    });
}

fn do_war_order(state: &mut State, seat: i32, colour: &str) -> Result<(), String> {
    let pending = state
        .pending
        .clone()
        .ok_or_else(|| "notYourTurn".to_string())?;
    if pending.kind != "warOrder" || pending.seat != seat {
        return Err("notYourTurn".to_string());
    }
    let conflict = state
        .war
        .as_ref()
        .and_then(|war| war.conflicts.iter().find(|c| c.colour == colour))
        .cloned()
        .ok_or_else(|| "badColour".to_string())?;
    push_history(state, json!({"s": seat, "a": "warOrder", "c": colour}));
    start_war_support(state, &conflict);
    Ok(())
}

fn start_war_support(state: &mut State, conflict: &Conflict) {
    state.pending = Some(Pending {
        kind: "warSupport".to_string(),
        seat: conflict.attacker,
        colour: Some(conflict.colour.clone()),
        stage: Some("attacker".to_string()),
        ..Pending::default()
    });
}

fn do_support(state: &mut State, seat: i32, count: i32) -> Result<(), String> {
    let pending = state
        .pending
        .clone()
        .ok_or_else(|| "notYourTurn".to_string())?;
    if (pending.kind != "warSupport" && pending.kind != "revoltSupport") || pending.seat != seat {
        return Err("notYourTurn".to_string());
    }
    let is_attacker = pending.stage.as_deref() == Some("attacker");
    let colour = if pending.kind == "warSupport" {
        pending.colour.clone().unwrap_or_default()
    } else {
        "R".to_string()
    };
    let who = if pending.kind == "warSupport" {
        let conflict = state
            .war
            .as_ref()
            .and_then(|war| {
                war.conflicts
                    .iter()
                    .find(|c| c.colour == pending.colour.clone().unwrap_or_default())
            })
            .cloned()
            .ok_or_else(|| "badSupport".to_string())?;
        if is_attacker {
            conflict.attacker
        } else {
            conflict.defender
        }
    } else {
        let conflict = state
            .revolt
            .clone()
            .ok_or_else(|| "badSupport".to_string())?;
        if is_attacker {
            conflict.attacker
        } else {
            conflict.defender
        }
    };
    if who != seat {
        return Err("notYourTurn".to_string());
    }
    if count < 0 || count > state.players[seat as usize].hand.get(&colour) {
        return Err("notEnoughTiles".to_string());
    }
    state.players[seat as usize].hand.add(&colour, -count);
    if pending.kind == "warSupport" {
        let war = state.war.as_mut().ok_or_else(|| "badSupport".to_string())?;
        let conflict = war
            .conflicts
            .iter_mut()
            .find(|c| Some(&c.colour) == pending.colour.as_ref())
            .ok_or_else(|| "badSupport".to_string())?;
        if is_attacker {
            conflict.attacker_support += count as u32;
            conflict.attacker_sent = true;
        } else {
            conflict.defender_support += count as u32;
            conflict.defender_sent = true;
        }
    } else {
        let revolt = state
            .revolt
            .as_mut()
            .ok_or_else(|| "badSupport".to_string())?;
        if is_attacker {
            revolt.attacker_support += count as u32;
            revolt.attacker_sent = true;
        } else {
            revolt.defender_support += count as u32;
            revolt.defender_sent = true;
        }
    }
    push_history(
        state,
        json!({"s": seat, "a": "support", "n": count, "c": colour}),
    );
    if is_attacker {
        let defender = if pending.kind == "warSupport" {
            state
                .war
                .as_ref()
                .and_then(|war| {
                    war.conflicts
                        .iter()
                        .find(|c| Some(&c.colour) == pending.colour.as_ref())
                })
                .map(|c| c.defender)
                .unwrap_or(0)
        } else {
            state.revolt.as_ref().map(|r| r.defender).unwrap_or(0)
        };
        let pending = state.pending.as_mut().unwrap();
        pending.stage = Some("defender".to_string());
        pending.seat = defender;
        return Ok(());
    }
    if pending.kind == "warSupport" {
        let conflict = state
            .war
            .as_ref()
            .and_then(|war| {
                war.conflicts
                    .iter()
                    .find(|c| Some(&c.colour) == pending.colour.as_ref())
            })
            .cloned()
            .ok_or_else(|| "badSupport".to_string())?;
        resolve_war_conflict(state, &conflict);
    } else {
        let conflict = state
            .revolt
            .clone()
            .ok_or_else(|| "badSupport".to_string())?;
        resolve_revolt(state, &conflict);
    }
    Ok(())
}

fn resolve_revolt(state: &mut State, conflict: &Conflict) {
    let attacker_base = neighbours(conflict.attacker_pos as usize)
        .iter()
        .filter(|n| state.tiles[**n] == 1)
        .count() as u32;
    let defender_base = neighbours(conflict.defender_pos as usize)
        .iter()
        .filter(|n| state.tiles[**n] == 1)
        .count() as u32;
    let attacker_total = attacker_base + conflict.attacker_support;
    let defender_total = defender_base + conflict.defender_support;
    let attacker_wins = attacker_total > defender_total;
    let winner = if attacker_wins {
        conflict.attacker
    } else {
        conflict.defender
    };
    let loser_pos = if attacker_wins {
        conflict.defender_pos
    } else {
        conflict.attacker_pos
    };
    state.players[winner as usize].score.add("R", 1);
    remove_leader(state, loser_pos);
    let loser = if winner == conflict.attacker {
        conflict.defender
    } else {
        conflict.attacker
    };
    push_history(
        state,
        json!({"s": winner, "a": "revolt", "c": "R", "p": conflict.attacker_pos, "l": loser}),
    );
    state.revolt = None;
    state.pending = None;
    let follow = state.follow_up.clone();
    process_follow_up(state, follow);
}

fn count_colour_in_kingdom(state: &State, pos: i32, colour: &str, ignore_unification: bool) -> u32 {
    let kingdom = kingdom_at(state, pos, ignore_unification);
    colour_index(colour)
        .map(|index| kingdom.tile_counts[index])
        .unwrap_or(0)
}

fn resolve_war_conflict(state: &mut State, conflict: &Conflict) {
    let colour = conflict.colour.clone();
    let attacker_base = count_colour_in_kingdom(state, conflict.attacker_pos, &colour, true);
    let defender_base = count_colour_in_kingdom(state, conflict.defender_pos, &colour, true);
    let attacker_total = attacker_base + conflict.attacker_support;
    let defender_total = defender_base + conflict.defender_support;
    let attacker_wins = attacker_total > defender_total;
    let winner = if attacker_wins {
        conflict.attacker
    } else {
        conflict.defender
    };
    let loser_pos = if attacker_wins {
        conflict.defender_pos
    } else {
        conflict.attacker_pos
    };

    let loser_kingdom = kingdom_at(state, loser_pos, true);
    state.players[winner as usize].score.add(&colour, 1);

    remove_leader(state, loser_pos);
    let code = colour_code(&colour);
    let mut to_remove = Vec::new();
    for pos in &loser_kingdom.map {
        if *pos as i32 == state.unification {
            continue;
        }
        if state.tiles[*pos] != code {
            continue;
        }
        if covered_by_monument(state, *pos) {
            continue;
        }
        if colour == "R" {
            let treasure = state.treasures[*pos];
            let other_leader = neighbours(*pos).iter().any(|n| state.leaders[*n].is_some());
            if treasure || other_leader {
                continue;
            }
        }
        to_remove.push(*pos);
    }
    for pos in &to_remove {
        state.tiles[*pos] = 0;
        state.leaders[*pos] = None;
    }
    state.players[winner as usize]
        .score
        .add(&colour, to_remove.len() as i32);
    for pos in &to_remove {
        for neighbour in neighbours(*pos) {
            evict_if_no_temple(state, neighbour);
        }
    }
    let loser = if winner == conflict.attacker {
        conflict.defender
    } else {
        conflict.attacker
    };
    push_history(
        state,
        json!({
            "s": winner,
            "a": "war",
            "c": colour,
            "p": conflict.attacker_pos,
            "n": to_remove.len(),
            "l": loser,
        }),
    );
    if let Some(war) = state.war.as_mut() {
        war.conflicts.retain(|c| {
            !(c.colour == colour
                && c.attacker == conflict.attacker
                && c.defender == conflict.defender)
        });
    }
    let survivors: Vec<Conflict> = state
        .war
        .as_ref()
        .map(|war| {
            war.conflicts
                .iter()
                .filter(|c| {
                    state
                        .leaders
                        .get(c.attacker_pos as usize)
                        .and_then(|l| l.as_ref())
                        .map(|l| l.colour == c.colour)
                        .unwrap_or(false)
                        && state
                            .leaders
                            .get(c.defender_pos as usize)
                            .and_then(|l| l.as_ref())
                            .map(|l| l.colour == c.colour)
                            .unwrap_or(false)
                        && path_connected(state, c.attacker_pos, c.defender_pos)
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    if let Some(war) = state.war.as_mut() {
        war.conflicts = survivors;
    }
    state.pending = None;
    let remaining = state.war.as_ref().map(|w| w.conflicts.len()).unwrap_or(0);
    if remaining > 0 {
        start_war_order_or_support(state);
    } else {
        finish_war(state);
    }
}

fn finish_war(state: &mut State) {
    let (at, colour) = match &state.war {
        Some(war) => (war.at, war.placed_colour.clone()),
        None => return,
    };
    state.tiles[at as usize] = colour_code(&colour);
    state.unification = -1;
    state.war = None;
    state.pending = None;
    process_follow_up(
        state,
        Some(FollowUp {
            pos: at,
            colour: Some(colour),
        }),
    );
}

/* ------------------------------------------------------------------ */
/* Turn end                                                            */
/* ------------------------------------------------------------------ */

fn finish_action(state: &mut State) {
    state.pending = None;
    state.follow_up = None;
    state.actions_used += 1;
    if state.actions_used >= 2 {
        end_turn(state);
    }
}

fn end_turn(state: &mut State) {
    score_monuments(state);
    let short = refresh_hands(state);
    let round_over = (state.active_seat as usize + 1).is_multiple_of(state.num_seats as usize);
    if state.finish_round {
        if bag_remaining(state) == 0 && round_over {
            finish_game(state, "bag");
            return;
        }
    } else if short {
        finish_game(state, "bag");
        return;
    }
    if board_treasure_count(state) <= 2 && (!state.finish_round || round_over) {
        finish_game(state, "treasures");
        return;
    }
    state.actions_used = 0;
    state.active_seat = ((state.active_seat as usize + 1) % state.num_seats as usize) as u8;
    state.turn_number += 1;
    state.pending = None;
    state.follow_up = None;
}

fn score_monuments(state: &mut State) {
    let seat = state.active_seat as i32;
    let monuments = state.monuments.clone();
    for monument in monuments {
        let kingdom = kingdom_at(state, monument.at, false);
        for colour in monument_colours(&monument.kind) {
            if kingdom.leader(colour).map(|l| l.seat) == Some(seat) {
                state.players[seat as usize].score.add(colour, 1);
            }
        }
    }
}

fn refresh_hands(state: &mut State) -> bool {
    if let Some(replay) = state.replay_refresh.take() {
        for seat in 0..state.num_seats as usize {
            let drawn = replay.draws.get(seat).cloned().unwrap_or_default();
            take_tiles(&mut state.bag, &drawn);
            give_tiles(&mut state.players[seat], &drawn);
        }
        return replay.short;
    }
    let mut short = false;
    let mut draws = Vec::new();
    for seat in 0..state.num_seats as usize {
        let need = 6 - hand_total(&state.players[seat].hand);
        if need <= 0 {
            draws.push(Bag::default());
            continue;
        }
        let (drawn, was_short) = draw_tiles(state, need as u32);
        give_tiles(&mut state.players[seat], &drawn);
        draws.push(drawn);
        if was_short {
            short = true;
        }
    }
    push_history(
        state,
        json!({"s": -1, "a": "refresh", "d": draws, "short": short}),
    );
    short
}

fn finish_game(state: &mut State, reason: &str) {
    state.game_over = true;
    state.pending = None;
    state.follow_up = None;
    state.war = None;
    state.revolt = None;
    state.standings = Some(compute_standings(state));
    push_history(state, json!({"s": -1, "a": "over", "r": reason}));
}

fn remove_leader(state: &mut State, pos: i32) {
    if pos < 0 || pos as usize >= CELLS {
        return;
    }
    let leader = match &state.leaders[pos as usize] {
        Some(leader) => leader.clone(),
        None => return,
    };
    let player = &mut state.players[leader.seat as usize];
    if player.leaders.get(&leader.colour) == Some(pos) {
        player.leaders.set(&leader.colour, None);
    }
    state.leaders[pos as usize] = None;
}

fn evict_if_no_temple(state: &mut State, pos: usize) {
    let leader = match &state.leaders[pos] {
        Some(leader) => leader.clone(),
        None => return,
    };
    if is_adjacent_to_temple(state, pos) {
        return;
    }
    remove_leader(state, pos as i32);
    push_history(
        state,
        json!({
            "s": state.active_seat as i32,
            "a": "evict",
            "p": pos as i32,
            "o": leader.seat,
            "c": leader.colour,
        }),
    );
}

pub fn conflict_standing_value(state: &State, pending: &Pending) -> Option<Value> {
    let (colour, conflict, attacker_base, defender_base) = match pending.kind.as_str() {
        "revoltSupport" => {
            let conflict = state.revolt.clone()?;
            let attacker_base = neighbours(conflict.attacker_pos as usize)
                .iter()
                .filter(|n| state.tiles[**n] == 1)
                .count() as u32;
            let defender_base = neighbours(conflict.defender_pos as usize)
                .iter()
                .filter(|n| state.tiles[**n] == 1)
                .count() as u32;
            ("R".to_string(), conflict, attacker_base, defender_base)
        }
        "warSupport" => {
            let colour = pending.colour.clone()?;
            let conflict = state
                .war
                .as_ref()?
                .conflicts
                .iter()
                .find(|c| c.colour == colour)?
                .clone();
            let attacker_base =
                count_colour_in_kingdom(state, conflict.attacker_pos, &colour, true);
            let defender_base =
                count_colour_in_kingdom(state, conflict.defender_pos, &colour, true);
            (colour, conflict, attacker_base, defender_base)
        }
        _ => return None,
    };
    let attacker_total = attacker_base + conflict.attacker_support;
    let defender_total = defender_base + conflict.defender_support;
    let winner_if_now = if attacker_total > defender_total {
        conflict.attacker
    } else {
        conflict.defender
    };
    Some(json!({
        "colour": colour,
        "attacker": conflict.attacker,
        "defender": conflict.defender,
        "attackerBase": attacker_base,
        "defenderBase": defender_base,
        "attackerSupport": conflict.attacker_support,
        "defenderSupport": conflict.defender_support,
        "attackerTotal": attacker_total,
        "defenderTotal": defender_total,
        "winnerIfNow": winner_if_now,
    }))
}

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

pub fn scores_after_treasures(player: &Player) -> Bag {
    let mut scores = player.score.clone();
    for _ in 0..player.treasures {
        let mut lowest = "R";
        for colour in COLOURS {
            if scores.get(colour) < scores.get(lowest) {
                lowest = colour;
            }
        }
        scores.add(lowest, 1);
    }
    scores
}

pub fn player_score(player: &Player) -> i32 {
    let scores = scores_after_treasures(player);
    scores.r.min(scores.b).min(scores.g).min(scores.k)
}

pub fn compute_standings(state: &State) -> Standings {
    let mut rows = Vec::new();
    for seat in 0..state.num_seats as usize {
        let player = &state.players[seat];
        let scores = scores_after_treasures(player);
        rows.push(StandingRow {
            seat: seat as i32,
            score: scores.r.min(scores.b).min(scores.g).min(scores.k),
            treasures: player.treasures,
            total: scores.total(),
            scores,
        });
    }
    rows.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then(b.treasures.cmp(&a.treasures))
            .then(b.total.cmp(&a.total))
            .then(a.seat.cmp(&b.seat))
    });
    let top = rows.first().map(|r| r.score).unwrap_or(0);
    let winners = rows
        .iter()
        .filter(|r| r.score == top)
        .map(|r| r.seat)
        .collect();
    Standings { rows, winners }
}

/* ------------------------------------------------------------------ */
/* Visibility                                                          */
/* ------------------------------------------------------------------ */

pub fn project_state(state: &State, pov: i32, visible_seats: &[i32], reveal_scores: bool) -> State {
    let mut out = state.clone();
    out.bag = Bag::default();
    out.bag_count = Some(state.bag.total());
    out.bag_order = None;
    out.seed = None;
    out.last_action_id = None;
    out.replay_swap_draw = None;
    out.replay_refresh = None;
    for (seat, player) in out.players.iter_mut().enumerate() {
        if !visible_seats.contains(&(seat as i32)) {
            player.hand = Bag::default();
        }
        if !(out.game_over
            || reveal_scores
            || seat as i32 == pov
            || visible_seats.contains(&(seat as i32)))
        {
            player.score = Bag::default();
            // Held treasures are part of the private score, not public board state.
            player.treasures = 0;
        }
    }
    redact_history(&mut out.history);
    out
}

fn redact_history(history: &mut [Value]) {
    for entry in history.iter_mut() {
        if let Some(object) = entry.as_object_mut() {
            object.remove("h");
            object.remove("d");
        }
    }
}

/* ------------------------------------------------------------------ */
/* Replay                                                              */
/* ------------------------------------------------------------------ */

fn replay_action(entry: &Value) -> Option<Value> {
    let kind = entry.get("a").and_then(Value::as_str)?;
    let action = match kind {
        "tile" => json!({"type": "placeTile", "colour": entry.get("c")?, "pos": entry.get("p")?}),
        "leader" => {
            json!({"type": "placeLeader", "colour": entry.get("c")?, "pos": entry.get("p")?})
        }
        "withdraw" => json!({"type": "withdrawLeader", "colour": entry.get("c")?}),
        "cat" => json!({"type": "catastrophe", "pos": entry.get("p")?}),
        "swap" => json!({"type": "swap", "tiles": entry.get("t")?}),
        "treasure" => json!({"type": "treasure", "keep": entry.get("keep")?}),
        "declineMonument" => json!({"type": "monument", "build": null}),
        "monument" => {
            json!({"type": "monument", "build": {"at": entry.get("p")?, "type": entry.get("t")?}})
        }
        "warOrder" => json!({"type": "warOrder", "colour": entry.get("c")?}),
        "support" => json!({"type": "support", "count": entry.get("n")?}),
        "pass" => json!({"type": "pass"}),
        "endTurn" => json!({"type": "endTurn"}),
        _ => return None,
    };
    Some(action)
}

fn is_derived_event(entry: &Value) -> bool {
    matches!(
        entry.get("a").and_then(Value::as_str),
        Some("evict" | "revolt" | "war")
    )
}

pub fn replay_positions(state: &State) -> Result<(Vec<Value>, Vec<Value>), String> {
    let history = state.history.clone();
    let first = history.first().ok_or_else(|| "notReplayable".to_string())?;
    let num_seats = first
        .get("n")
        .and_then(Value::as_u64)
        .ok_or_else(|| "notReplayable".to_string())? as u8;
    let hands: Vec<Bag> = first
        .get("h")
        .and_then(|h| serde_json::from_value(h.clone()).ok())
        .ok_or_else(|| "notReplayable".to_string())?;
    let mut current = new_state(num_seats, &state.map, state.finish_round, 0, Some(hands))?;
    current.history.clear();
    current.display_names = state.display_names.clone();

    let mut rows = Vec::new();
    rows.push(current.clone());

    for index in 1..history.len() {
        let entry = &history[index];
        let action = replay_action(entry);
        if action.is_none() {
            if entry.get("a").and_then(Value::as_str) == Some("over")
                && entry.get("r").and_then(Value::as_str) == Some("lastPlayer")
            {
                current.game_over = true;
                current.pending = None;
                current.follow_up = None;
                current.war = None;
                current.revolt = None;
                current.standings = Some(compute_standings(&current));
                rows.push(current.clone());
            } else {
                rows.push(rows.last().cloned().unwrap_or_else(|| current.clone()));
            }
            continue;
        }
        let action = action.unwrap();
        let seat = entry.get("s").and_then(Value::as_i64).unwrap_or(-1) as i32;
        let mut next_index = index + 1;
        while history
            .get(next_index)
            .map(is_derived_event)
            .unwrap_or(false)
        {
            next_index += 1;
        }
        if let Some(refresh) = history.get(next_index) {
            if refresh.get("a").and_then(Value::as_str) == Some("refresh") {
                let draws: Vec<Bag> = refresh
                    .get("d")
                    .and_then(|d| serde_json::from_value(d.clone()).ok())
                    .unwrap_or_default();
                let short = refresh
                    .get("short")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                current.replay_refresh = Some(RefreshDraws { draws, short });
            }
        }
        if entry.get("a").and_then(Value::as_str) == Some("swap") {
            current.replay_swap_draw = entry
                .get("d")
                .and_then(|d| serde_json::from_value(d.clone()).ok());
        }
        match apply_action(&current, seat, &action) {
            Ok(next) => {
                current = next;
                current.history.clear();
                current.replay_swap_draw = None;
                current.replay_refresh = None;
                rows.push(current.clone());
            }
            Err(_) => {
                current.replay_swap_draw = None;
                current.replay_refresh = None;
                rows.push(rows.last().cloned().unwrap_or_else(|| current.clone()));
            }
        }
    }

    let mut redacted = history;
    redact_history(&mut redacted);
    let mut positions = Vec::with_capacity(rows.len());
    for row in rows {
        positions.push(serde_json::to_value(&row).map_err(|e| e.to_string())?);
    }
    Ok((positions, redacted))
}

/* ------------------------------------------------------------------ */
/* JSON entry points                                                   */
/* ------------------------------------------------------------------ */

pub fn new_game_json(
    num_seats: u8,
    map_name: &str,
    finish_round: bool,
    seed: u64,
    hands_json: &str,
) -> String {
    let hands = if hands_json.trim().is_empty() {
        None
    } else {
        match serde_json::from_str::<Vec<Bag>>(hands_json) {
            Ok(hands) => Some(hands),
            Err(error) => return json!({"error": format!("bad hands: {error}")}).to_string(),
        }
    };
    match new_state(num_seats, map_name, finish_round, seed, hands) {
        Ok(state) => serde_json::to_string(&state)
            .unwrap_or_else(|e| json!({"error": e.to_string()}).to_string()),
        Err(error) => json!({"error": error}).to_string(),
    }
}

pub fn apply_actions_json(state_json: &str, seat: i32, actions_json: &str) -> String {
    let state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return json!({"error": format!("bad state: {error}")}).to_string(),
    };
    let actions: Vec<Value> = match serde_json::from_str(actions_json) {
        Ok(actions) => actions,
        Err(error) => return json!({"error": format!("bad actions: {error}")}).to_string(),
    };
    if actions.is_empty() {
        return json!({"error": "badAction"}).to_string();
    }
    let mut current = state;
    for action in actions {
        match apply_action(&current, seat, &action) {
            Ok(next) => current = next,
            Err(error) => return json!({"error": error}).to_string(),
        }
    }
    json!({"state": current}).to_string()
}

pub fn project_json(
    state_json: &str,
    pov: i32,
    visible_seats_json: &str,
    reveal_scores: bool,
) -> String {
    let state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return json!({"error": format!("bad state: {error}")}).to_string(),
    };
    let visible: Vec<i32> = serde_json::from_str(visible_seats_json).unwrap_or_default();
    serde_json::to_string(&project_state(&state, pov, &visible, reveal_scores))
        .unwrap_or_else(|e| json!({"error": e.to_string()}).to_string())
}

pub fn replay_json(
    state_json: &str,
    pov: i32,
    visible_seats_json: &str,
    reveal_scores: bool,
) -> String {
    let state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return json!({"error": format!("bad state: {error}")}).to_string(),
    };
    let visible: Vec<i32> = serde_json::from_str(visible_seats_json).unwrap_or_default();
    match replay_positions(&state) {
        Ok((rows, history)) => {
            let positions: Vec<Value> = rows
                .into_iter()
                .map(|row| {
                    serde_json::from_value::<State>(row)
                        .map(|state| {
                            serde_json::to_value(project_state(
                                &state,
                                pov,
                                &visible,
                                reveal_scores,
                            ))
                            .unwrap_or(Value::Null)
                        })
                        .unwrap_or(Value::Null)
                })
                .collect();
            json!({"history": history, "positions": positions}).to_string()
        }
        Err(error) => json!({"error": error}).to_string(),
    }
}

pub fn legal_cells_json(state_json: &str, seat: i32, mode: &str, colour: &str) -> String {
    let state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return json!({"error": format!("bad state: {error}")}).to_string(),
    };
    let mut cells = Vec::new();
    for pos in 0..CELLS {
        let error = match mode {
            "tile" => can_place_tile(&state, seat, colour, pos as i32),
            "leader" => can_place_leader(&state, seat, colour, pos as i32),
            "catastrophe" => can_place_catastrophe(&state, seat, pos as i32),
            _ => None,
        };
        if error.is_none() {
            cells.push(pos as i32);
        }
    }
    serde_json::to_string(&cells).unwrap_or_else(|_| "[]".to_string())
}

pub fn check_json(state_json: &str, seat: i32, kind: &str, colour: &str, pos: i32) -> String {
    let state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return format!("bad state: {error}"),
    };
    let error = match kind {
        "tile" => can_place_tile(&state, seat, colour, pos),
        "leader" => can_place_leader(&state, seat, colour, pos),
        "catastrophe" => can_place_catastrophe(&state, seat, pos),
        _ => Some("badAction".to_string()),
    };
    error.unwrap_or_default()
}

pub fn conflict_standing_json(state_json: &str, pending_json: &str) -> String {
    let state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return json!({"error": format!("bad state: {error}")}).to_string(),
    };
    let pending: Pending = match serde_json::from_str(pending_json) {
        Ok(pending) => pending,
        Err(error) => return json!({"error": format!("bad pending: {error}")}).to_string(),
    };
    match conflict_standing_value(&state, &pending) {
        Some(value) => value.to_string(),
        None => "null".to_string(),
    }
}

pub fn finish_state(state: &State, reason: &str) -> State {
    let mut out = state.clone();
    out.game_over = true;
    out.pending = None;
    out.follow_up = None;
    out.war = None;
    out.revolt = None;
    out.standings = Some(compute_standings(&out));
    push_history(&mut out, json!({"s": -1, "a": "over", "r": reason}));
    out
}

pub fn finish_json(state_json: &str, reason: &str) -> String {
    let state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return json!({"error": format!("bad state: {error}")}).to_string(),
    };
    serde_json::to_string(&finish_state(&state, reason))
        .unwrap_or_else(|e| json!({"error": e.to_string()}).to_string())
}

pub fn standings_json(state_json: &str) -> String {
    let state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return json!({"error": format!("bad state: {error}")}).to_string(),
    };
    serde_json::to_string(&compute_standings(&state))
        .unwrap_or_else(|e| json!({"error": e.to_string()}).to_string())
}

pub fn prepare_json(state_json: &str, seed: u64) -> String {
    let mut state: State = match serde_json::from_str(state_json) {
        Ok(state) => state,
        Err(error) => return json!({"error": format!("bad state: {error}")}).to_string(),
    };
    if state.seed.is_none() {
        state.seed = Some(seed);
    }
    if state.bag_order.is_none() {
        state.bag_order = Some(make_bag_order(&state.bag, state.seed.unwrap_or(seed)));
    }
    serde_json::to_string(&state).unwrap_or_else(|e| json!({"error": e.to_string()}).to_string())
}

pub fn current_actor_json(state_json: &str) -> i32 {
    serde_json::from_str::<State>(state_json)
        .map(|state| current_actor(&state))
        .unwrap_or(-1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blank(seats: u8) -> State {
        let mut state = new_state(seats, "default", false, 7, None).unwrap();
        state.tiles.fill(0);
        state.treasures.fill(false);
        state.catastrophes.fill(false);
        state.leaders.fill(None);
        state.monuments.clear();
        state.unification = -1;
        for player in state.players.iter_mut() {
            player.hand = Bag {
                r: 6,
                b: 6,
                g: 6,
                k: 6,
            };
            player.score = Bag::default();
            player.treasures = 0;
            player.catastrophes = 2;
            player.leaders = LeaderSlots::default();
        }
        state.bag = Bag {
            r: 100,
            b: 100,
            g: 100,
            k: 100,
        };
        state.bag_order = None;
        state.history.clear();
        state.active_seat = 0;
        state.actions_used = 0;
        state.pending = None;
        state.follow_up = None;
        state.war = None;
        state.revolt = None;
        state.game_over = false;
        state
    }

    fn put(state: &mut State, row: usize, col: usize, code: u8) {
        state.tiles[row * COLS + col] = code;
    }

    fn treasure(state: &mut State, row: usize, col: usize) {
        state.treasures[row * COLS + col] = true;
    }

    fn leader(state: &mut State, seat: i32, colour: &str, row: usize, col: usize) {
        let index = row * COLS + col;
        state.leaders[index] = Some(Leader {
            seat,
            colour: colour.to_string(),
        });
        state.players[seat as usize]
            .leaders
            .set(colour, Some(index as i32));
    }

    fn act(state: &State, seat: i32, action: Value) -> State {
        apply_action(state, seat, &action).expect("action failed")
    }

    #[test]
    fn initial_state_follows_the_rulebook() {
        let state = new_state(4, "default", false, 42, None).unwrap();
        assert_eq!(state.tiles.iter().filter(|t| **t == 1).count(), 10);
        assert_eq!(board_treasure_count(&state), 10);
        assert_eq!(state.bag.total(), 153 - 10 - 24);
        for player in &state.players {
            assert_eq!(player.hand.total(), 6);
        }
    }

    #[test]
    fn generated_maps_set_their_own_temples_and_river() {
        let state = new_state(4, "the-fork", true, 42, None).unwrap();
        assert_eq!(state.map, "the-fork");
        assert!(state.finish_round);
        assert_eq!(board_treasure_count(&state), 8);
        assert_eq!(state.tiles.iter().filter(|t| **t == 1).count(), 8);
        assert_eq!(state.bag.total(), 153 - 8 - 24);
    }

    #[test]
    fn a_tile_scores_its_colour_to_the_matching_leader() {
        let mut state = blank(2);
        put(&mut state, 0, 10, 1);
        leader(&mut state, 0, "R", 0, 9);
        state = act(
            &state,
            0,
            json!({"type": "placeTile", "colour": "R", "pos": COLS + 9}),
        );
        assert_eq!(state.players[0].score.r, 1);
        assert!(state.pending.is_none());
    }

    #[test]
    fn a_tile_without_its_colour_leader_scores_the_black_leader() {
        let mut state = blank(2);
        put(&mut state, 0, 10, 1);
        leader(&mut state, 0, "K", 0, 9);
        state = act(
            &state,
            0,
            json!({"type": "placeTile", "colour": "G", "pos": COLS + 9}),
        );
        assert_eq!(state.players[0].score.g, 1);
    }

    #[test]
    fn a_tile_joining_two_kingdoms_scores_nothing() {
        let mut state = blank(2);
        put(&mut state, 0, 10, 1);
        leader(&mut state, 0, "R", 0, 9);
        put(&mut state, 1, 7, 1);
        leader(&mut state, 1, "B", 1, 8);
        state = act(
            &state,
            0,
            json!({"type": "placeTile", "colour": "R", "pos": COLS + 9}),
        );
        assert_eq!(state.players[0].score.r, 0);
        assert_eq!(state.players[1].score.r, 0);
    }

    #[test]
    fn a_revolt_tie_goes_to_the_defender() {
        let mut state = blank(2);
        put(&mut state, 1, 10, 1);
        leader(&mut state, 1, "R", 1, 9);
        put(&mut state, 2, 10, 1);
        state = act(
            &state,
            0,
            json!({"type": "placeLeader", "colour": "R", "pos": 2 * COLS + 9}),
        );
        assert_eq!(state.pending.as_ref().unwrap().kind, "revoltSupport");
        state = act(&state, 0, json!({"type": "support", "count": 0}));
        state = act(&state, 1, json!({"type": "support", "count": 0}));
        assert_eq!(state.players[1].score.r, 1);
        assert_eq!(state.leaders[COLS + 9].as_ref().unwrap().seat, 1);
        assert!(state.leaders[2 * COLS + 9].is_none());
    }

    #[test]
    fn a_war_winner_scores_the_colour_and_destroys_the_loser_tiles() {
        let mut state = blank(2);
        put(&mut state, 0, 10, 1);
        leader(&mut state, 0, "R", 0, 9);
        put(&mut state, 1, 8, 1);
        put(&mut state, 1, 7, 1);
        leader(&mut state, 1, "R", 1, 6);
        put(&mut state, 2, 5, 1);
        state = act(
            &state,
            0,
            json!({"type": "placeTile", "colour": "R", "pos": COLS + 9}),
        );
        assert_eq!(state.pending.as_ref().unwrap().kind, "warSupport");
        state = act(&state, 0, json!({"type": "support", "count": 0}));
        state = act(&state, 1, json!({"type": "support", "count": 1}));
        assert_eq!(state.players[1].score.r, 2);
        assert!(state.leaders[9].is_none());
        assert_eq!(state.tiles[10], 0);
        assert_eq!(state.tiles[COLS + 9], 1);
    }

    #[test]
    fn treasures_are_taken_by_the_trader_keeping_one_farthest_from_the_edge() {
        let mut state = blank(2);
        put(&mut state, 0, 10, 1);
        treasure(&mut state, 0, 10);
        leader(&mut state, 0, "G", 0, 9);
        put(&mut state, 1, 9, 1);
        treasure(&mut state, 1, 9);
        put(&mut state, 1, 10, 1);
        treasure(&mut state, 1, 10);
        put(&mut state, 2, 9, 1);
        treasure(&mut state, 2, 9);
        state = act(
            &state,
            0,
            json!({"type": "catastrophe", "pos": 5 * COLS + 5}),
        );
        let pending = state.pending.clone().unwrap();
        assert_eq!(pending.kind, "treasure");
        assert_eq!(pending.keep_options, vec![2 * COLS as i32 + 9]);
        state = act(
            &state,
            0,
            json!({"type": "treasure", "keep": 2 * COLS as i32 + 9}),
        );
        assert_eq!(state.players[0].treasures, 3);
        assert_eq!(board_treasure_count(&state), 1);
        assert!(state.treasures[2 * COLS + 9]);
    }

    #[test]
    fn four_like_tiles_may_become_a_monument_and_score_at_turn_end() {
        let mut state = blank(2);
        put(&mut state, 3, 3, 1);
        put(&mut state, 3, 4, 1);
        put(&mut state, 4, 3, 1);
        put(&mut state, 2, 4, 1);
        leader(&mut state, 0, "R", 2, 5);
        state = act(
            &state,
            0,
            json!({"type": "placeTile", "colour": "R", "pos": 4 * COLS + 4}),
        );
        let pending = state.pending.clone().unwrap();
        assert_eq!(pending.kind, "monument");
        assert_eq!(pending.offers[0].at, 3 * COLS as i32 + 3);
        state = act(
            &state,
            0,
            json!({"type": "monument", "build": {"at": 3 * COLS as i32 + 3, "type": "RG"}}),
        );
        assert_eq!(state.tiles[3 * COLS + 3], 5);
        assert_eq!(state.monuments.len(), 1);
        state = act(&state, 0, json!({"type": "pass"}));
        assert_eq!(state.players[0].score.r, 2);
        assert_eq!(state.players[0].score.g, 0);
    }

    #[test]
    fn catastrophe_removes_a_leader_whose_only_temple_is_destroyed() {
        let mut state = blank(2);
        put(&mut state, 0, 10, 1);
        leader(&mut state, 0, "R", 0, 9);
        state = act(&state, 0, json!({"type": "catastrophe", "pos": 10}));
        assert!(state.leaders[9].is_none());
        assert!(state.catastrophes[10]);
    }

    #[test]
    fn catastrophe_must_be_on_the_board() {
        let state = new_state(2, "the-fork", false, 3, None).unwrap();
        assert_eq!(
            can_place_catastrophe(&state, 0, (10 * COLS) as i32),
            Some("badCell".to_string())
        );
        assert_eq!(can_place_catastrophe(&state, 0, (2 * COLS) as i32), None);
    }

    #[test]
    fn leader_placement_needs_an_adjacent_temple() {
        let state = blank(2);
        assert_eq!(
            can_place_leader(&state, 0, "R", 5 * COLS as i32 + 5),
            Some("notAdjacentTemple".into())
        );
        assert_eq!(can_place_tile(&state, 0, "G", 5 * COLS as i32 + 5), None);
    }

    #[test]
    fn a_rejected_action_leaves_the_state_untouched() {
        let mut state = blank(2);
        let before = serde_json::to_string(&state).unwrap();
        let result = apply_action(
            &state,
            0,
            &json!({"type": "catastrophe", "pos": 5 * COLS + 5}),
        );
        assert!(result.is_ok());
        let stale = result.unwrap();
        let copy = serde_json::to_string(&stale).unwrap();
        let bad = apply_action(&stale, 1, &json!({"type": "pass"}));
        assert_eq!(bad.unwrap_err(), "notYourTurn");
        assert_eq!(serde_json::to_string(&stale).unwrap(), copy);
        state.catastrophes.fill(false);
        assert_eq!(serde_json::to_string(&state).unwrap(), before);
    }

    #[test]
    fn scores_after_treasures_use_the_lowest_colour() {
        let player = Player {
            hand: Bag::default(),
            score: Bag {
                r: 3,
                b: 1,
                g: 2,
                k: 0,
            },
            treasures: 3,
            catastrophes: 2,
            leaders: LeaderSlots::default(),
        };
        assert_eq!(player_score(&player), 2);
    }

    #[test]
    fn finish_round_plays_the_round_out_when_the_bag_empties() {
        let make = |seat: u8| {
            let mut state = blank(2);
            state.finish_round = true;
            state.bag = Bag::default();
            state.players[0].hand = Bag::default();
            state.active_seat = seat;
            state
        };
        assert!(!act(&make(0), 0, json!({"type": "endTurn"})).game_over);
        assert!(act(&make(1), 1, json!({"type": "endTurn"})).game_over);
    }

    #[test]
    fn projection_hides_other_hands_and_scores() {
        let state = new_state(3, "default", false, 9, None).unwrap();
        let visible = project_state(&state, 1, &[1], false);
        assert!(visible.players[0].hand.total() == 0);
        assert!(visible.players[1].hand.total() == 6);
        assert!(visible.players[0].score.total() == 0);
        assert!(visible.bag_order.is_none());
        assert!(visible.seed.is_none());
        assert_eq!(visible.bag.total(), 0);
        assert_eq!(visible.bag_count, Some(state.bag.total()));
        assert!(visible.history[0].get("h").is_none());
    }

    #[test]
    fn a_swap_uses_the_private_bag_order_and_records_the_draw() {
        let mut state = new_state(2, "default", false, 11, None).unwrap();
        let order_before = state.bag_order.clone().unwrap();
        let next = act(
            &state,
            0,
            json!({"type": "swap", "tiles": {"R": 1, "B": 0, "G": 0, "K": 0}}),
        );
        assert_ne!(next.bag_order, Some(order_before));
        assert_eq!(next.bag.total(), state.bag.total() - 1);
        let last = next.history.last().unwrap();
        assert_eq!(last["a"], "swap");
        assert!(last.get("d").is_some());
        assert_eq!(next.actions_used, 1);
        state.bag_order = next.bag_order.clone();
    }

    #[test]
    fn replay_rebuilds_the_recorded_position() {
        let mut state = new_state(2, "default", false, 5, None).unwrap();
        state = act(&state, 0, json!({"type": "pass"}));
        state = act(&state, 0, json!({"type": "pass"}));
        let (positions, _history) = replay_positions(&state).unwrap();
        assert_eq!(positions.len(), state.history.len());
        let last: State = serde_json::from_value(positions.last().unwrap().clone()).unwrap();
        assert_eq!(last.active_seat, state.active_seat);
        assert_eq!(last.turn_number, state.turn_number);
        assert_eq!(last.players[0].score, state.players[0].score);
    }
}
