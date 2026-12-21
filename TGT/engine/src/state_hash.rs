//! Deterministic 128-bit state hashing for search transposition tables and
//! subtree reuse. Includes every field that can affect legal actions, scoring
//! or features, plus a cached cumulative history digest.
use crate::model::*;
use serde_json::Value;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct StateKey {
    pub a: u64,
    pub b: u64,
}

const P1: u64 = 0x9E37_79B9_7F4A_7C15;
const P2: u64 = 0xC2B2_AE3D_27D4_EB4F;
const P3: u64 = 0x1656_67B1_9E37_79F9;

#[inline]
fn mix64(mut x: u64) -> u64 {
    x ^= x >> 30;
    x = x.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x ^= x >> 27;
    x = x.wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

struct Hash128 {
    a: u64,
    b: u64,
}

impl Hash128 {
    fn new() -> Self {
        Hash128 {
            a: 0x243F_6A88_85A3_08D3,
            b: 0x1319_8A2E_0370_7344,
        }
    }

    fn from_key(key: StateKey) -> Self {
        Hash128 { a: key.a, b: key.b }
    }

    #[inline]
    fn word(&mut self, tag: u8, value: u64) {
        self.a = mix64(self.a ^ value ^ ((tag as u64) << 56));
        self.b = mix64(self.b.rotate_left(27) ^ value.wrapping_add((tag as u64).wrapping_mul(P3)));
    }

    fn u8(&mut self, tag: u8, value: u8) {
        self.word(tag, value as u64);
    }
    fn bool(&mut self, tag: u8, value: bool) {
        self.word(tag, u64::from(value));
    }
    fn i8(&mut self, tag: u8, value: i8) {
        self.word(tag, value as u64);
    }
    fn i16(&mut self, tag: u8, value: i16) {
        self.word(tag, value as u64);
    }
    fn i32(&mut self, tag: u8, value: i32) {
        self.word(tag, value as u64);
    }
    fn u32(&mut self, tag: u8, value: u32) {
        self.word(tag, value as u64);
    }
    fn u64(&mut self, tag: u8, value: u64) {
        self.word(tag, value);
    }
    fn usize(&mut self, tag: u8, value: usize) {
        self.word(tag, value as u64);
    }
    fn str(&mut self, tag: u8, value: &str) {
        self.word(tag, value.len() as u64);
        for byte in value.as_bytes() {
            self.a = (self.a ^ *byte as u64).wrapping_mul(P1);
            self.b = (self.b.rotate_left(9) ^ *byte as u64).wrapping_mul(P2);
        }
    }

    fn value(&mut self, value: &Value) {
        match value {
            Value::Null => self.u8(0, 0),
            Value::Bool(v) => {
                self.u8(1, 0);
                self.bool(1, *v);
            }
            Value::Number(number) => {
                self.u8(2, 0);
                if let Some(int) = number.as_i64() {
                    self.u8(1, 0);
                    self.word(2, int as u64);
                } else if let Some(uint) = number.as_u64() {
                    self.u8(1, 1);
                    self.u64(2, uint);
                } else {
                    self.u8(1, 2);
                    self.u64(2, number.as_f64().unwrap_or(0.0).to_bits());
                }
            }
            Value::String(text) => {
                self.u8(3, 0);
                self.str(3, text);
            }
            Value::Array(items) => {
                self.u8(4, 0);
                self.usize(4, items.len());
                for item in items {
                    self.value(item);
                }
            }
            Value::Object(map) => {
                self.u8(5, 0);
                self.usize(5, map.len());
                let mut keys: Vec<&String> = map.keys().collect();
                keys.sort();
                for key in keys {
                    self.str(5, key);
                    self.value(&map[key]);
                }
            }
        }
    }

    fn key(&self) -> StateKey {
        StateKey { a: self.a, b: self.b }
    }
}

fn hash_offering(h: &mut Hash128, offering: &OfferingRecord) {
    h.i16(1, offering.sq);
    h.i8(1, offering.tile);
    h.i8(1, offering.rotation);
    h.usize(1, offering.owner);
    h.i16(1, offering.hubs);
    h.i16(1, offering.cost);
    h.usize(1, offering.resources.len());
    for resource in &offering.resources {
        h.i16(1, *resource);
    }
    h.bool(1, offering.secondary);
}

pub fn hash_history_row(row: &HistoryRow) -> StateKey {
    let mut h = Hash128::new();
    h.str(1, &row.kind);
    h.i8(1, row.seat);
    h.value(&row.data);
    h.usize(1, row.step);
    h.key()
}

pub fn extend_history_key(previous: StateKey, row: StateKey) -> StateKey {
    let mut h = Hash128::from_key(previous);
    h.word(1, row.a);
    h.word(2, row.b);
    h.key()
}

fn hash_pending(h: &mut Hash128, pending: &Pending) {
    match pending {
        Pending::None => h.u8(1, 0),
        Pending::Anyanwu => h.u8(1, 1),
        Pending::BuildMonument { placed, remaining, from_oya } => {
            h.u8(1, 2);
            h.usize(1, placed.len());
            for sq in placed {
                h.i16(1, *sq);
            }
            h.u8(1, *remaining);
            h.bool(1, *from_oya);
        }
        Pending::Raise(ctx) => {
            h.u8(1, 3);
            h.i16(1, ctx.target_sq);
            h.usize(1, ctx.completed_goods.len());
            for good in &ctx.completed_goods {
                h.usize(1, good.len());
                for offering in good {
                    hash_offering(h, offering);
                }
            }
            match &ctx.cur_secondary {
                Some(offering) => {
                    h.bool(1, true);
                    hash_offering(h, offering);
                }
                None => h.bool(1, false),
            }
            match &ctx.cur_primary {
                Some(offering) => {
                    h.bool(1, true);
                    hash_offering(h, offering);
                }
                None => h.bool(1, false),
            }
            h.usize(1, ctx.selected_resources.len());
            for resource in &ctx.selected_resources {
                h.i16(1, *resource);
            }
            let step = match ctx.step {
                OfferStep::Start => 0u8,
                OfferStep::SecondaryResource => 1,
                OfferStep::PrimaryCraftsman => 2,
                OfferStep::PrimaryResource => 3,
                OfferStep::BetweenGoods => 4,
                OfferStep::MoreMonuments => 5,
            };
            h.u8(1, step);
            h.bool(1, ctx.raised_any);
            h.bool(1, ctx.ignore_aje);
        }
        Pending::PlaceCraftsmen => h.u8(1, 4),
        Pending::SetPrices { reason, staged, adjusted } => {
            h.u8(1, 5);
            let reason_tag = match reason {
                PriceReason::StartOfTurn => 0u8,
                PriceReason::AfterChooseGod => 1,
                PriceReason::AfterCraftsmen => 2,
            };
            h.u8(1, reason_tag);
            for price in staged {
                h.i16(1, *price);
            }
            for flag in adjusted {
                h.bool(1, *flag);
            }
        }
        Pending::ChooseShamanResource { counter } => {
            h.u8(1, 6);
            h.i32(1, *counter);
        }
        Pending::PlaceShamanResource { resource, counter } => {
            h.u8(1, 7);
            h.i8(1, *resource);
            h.i32(1, *counter);
        }
        Pending::PlaceWater { counter } => {
            h.u8(1, 8);
            h.i32(1, *counter);
        }
    }
}

fn hash_game(h: &mut Hash128, game: &Game, depth: usize) {
    // Config.
    h.u8(1, game.config.players);
    h.u64(1, game.config.seed);
    h.usize(1, game.config.starting_options.len());
    for option in &game.config.starting_options {
        h.value(option);
    }
    match &game.config.map_tiles {
        Some(tiles) => {
            h.bool(1, true);
            h.usize(1, tiles.len());
            for tile in tiles {
                h.i16(1, *tile);
            }
        }
        None => h.bool(1, false),
    }
    h.u32(1, game.config.version.unwrap_or(0));

    // Players.
    h.usize(1, game.players.len());
    for player in &game.players {
        h.i8(1, player.colour);
        // Cows are excluded: passive revenue can grow indefinitely while
        // nobody builds anything, which is still a stalled position.
        h.usize(1, player.monuments.len());
        for (sq, level) in &player.monuments {
            h.i16(1, *sq);
            h.i16(1, *level);
        }
        h.usize(1, player.craftsmen.len());
        for (sq, tile, rot) in &player.craftsmen {
            h.i16(1, *sq);
            h.i8(1, *tile);
            h.i8(1, *rot);
        }
        for price in player.craftsmen_prices {
            h.i16(1, price);
        }
        h.usize(1, player.god.len());
        for (god, data) in &player.god {
            h.i16(1, *god);
            h.i32(1, *data);
        }
        h.usize(1, player.specialists.len());
        for (spec, data) in &player.specialists {
            h.i8(1, *spec);
            h.i32(1, *data);
        }
        h.usize(1, player.techs.len());
        for (tech, data) in &player.techs {
            h.i8(1, *tech);
            h.i32(1, *data);
        }
        h.i32(1, player.max_vr10);
    }

    // Board and supplies.
    h.usize(1, game.map_tiles.len());
    for tile in &game.map_tiles {
        h.i16(1, *tile);
    }
    h.usize(1, game.coords.len());
    for value in &game.coords {
        h.i8(1, *value);
    }
    h.usize(1, game.added_resources.len());
    for (sq, resource) in &game.added_resources {
        h.i16(1, *sq);
        h.i8(1, *resource);
    }
    h.usize(1, game.added_water.len());
    for (sq, rotation) in &game.added_water {
        h.i16(1, *sq);
        h.i8(1, *rotation);
    }
    h.usize(1, game.depleted_resources.len());
    for sq in &game.depleted_resources {
        h.i16(1, *sq);
    }
    h.usize(1, game.remaining_items.len());
    for item in &game.remaining_items {
        h.i16(1, *item);
    }

    // Turn and bidding.
    h.i32(1, game.turn);
    h.i8(1, game.phase);
    h.usize(1, game.turn_order.len());
    for seat in &game.turn_order {
        h.usize(1, *seat);
    }
    h.usize(1, game.full_turn_order.len());
    for seat in &game.full_turn_order {
        h.usize(1, *seat);
    }
    h.usize(1, game.new_turn_order.len());
    for seat in &game.new_turn_order {
        h.i8(1, *seat);
    }
    h.i32(1, game.current_bid);
    h.i32(1, game.total_bids);
    h.usize(1, game.available_gods.len());
    for god in &game.available_gods {
        h.i16(1, *god);
    }
    h.usize(1, game.available_specialists.len());
    for spec in &game.available_specialists {
        h.i8(1, *spec);
    }
    h.usize(1, game.god_vr.len());
    for vr in &game.god_vr {
        h.i16(1, *vr);
    }
    for vr in game.spec_vr {
        h.i16(1, vr);
    }
    h.usize(1, game.bids_this_round.len());
    for bid in &game.bids_this_round {
        h.i32(1, *bid);
    }

    hash_pending(h, &game.pending);
    h.usize(1, game.flags.actions_taken.len());
    for action in &game.flags.actions_taken {
        h.i8(1, *action);
    }
    h.usize(1, game.flags.techs_taken.len());
    for tech in &game.flags.techs_taken {
        h.i8(1, *tech);
    }
    h.bool(1, game.flags.oya_used);
    h.i32(1, game.flags.ekwensu_cows_used);

    let history = game.history.chain_key();
    h.u64(1, history.a);
    h.u64(1, history.b);
    h.bool(1, game.over);
    match game.winner {
        Some(seat) => {
            h.bool(1, true);
            h.usize(1, seat);
        }
        None => h.bool(1, false),
    }
    h.bool(1, game.shad_last_paid);
    h.value(&game.standings_json);

    // Snapshots affect cancel actions, so include them when present.
    if depth < 4 {
        match &game.raise_snapshot {
            Some(snapshot) => {
                h.bool(1, true);
                hash_game(h, snapshot, depth + 1);
            }
            None => h.bool(1, false),
        }
        match &game.place_snapshot {
            Some(snapshot) => {
                h.bool(1, true);
                hash_game(h, snapshot, depth + 1);
            }
            None => h.bool(1, false),
        }
    } else {
        h.bool(1, game.raise_snapshot.is_some());
        h.bool(1, game.place_snapshot.is_some());
    }
}

impl Game {
    pub fn state_key(&self) -> StateKey {
        let mut h = Hash128::new();
        hash_game(&mut h, self, 0);
        h.key()
    }

    /// Board/craftsmen/monument progress only (no turn counters, cows, history
    /// or transient bids). Used by the emergency stall breaker.
    pub fn board_key(&self) -> StateKey {
        let mut h = Hash128::new();
        h.usize(1, self.players.len());
        for player in &self.players {
            h.usize(1, player.monuments.len());
            for (sq, level) in &player.monuments {
                h.i16(1, *sq);
                h.i16(1, *level);
            }
            h.usize(1, player.craftsmen.len());
            for (sq, tile, rot) in &player.craftsmen {
                h.i16(1, *sq);
                h.i8(1, *tile);
                h.i8(1, *rot);
            }
            for price in player.craftsmen_prices {
                h.i16(1, price);
            }
        }
        h.usize(1, self.coords.len());
        for value in &self.coords {
            h.i8(1, *value);
        }
        h.usize(1, self.added_resources.len());
        for (sq, resource) in &self.added_resources {
            h.i16(1, *sq);
            h.i8(1, *resource);
        }
        h.usize(1, self.added_water.len());
        for (sq, rot) in &self.added_water {
            h.i16(1, *sq);
            h.i8(1, *rot);
        }
        h.usize(1, self.remaining_items.len());
        for item in &self.remaining_items {
            h.i16(1, *item);
        }
        h.bool(1, self.over);
        h.key()
    }
}

fn hash_progress_state(h: &mut Hash128, game: &Game) {
    // Persistent game progress only: board, resources, per-player economies and
    // public god/specialist state. Turn counters, flags and bidding transient
    // fields are excluded so a full no-progress round is detectable.
    h.usize(1, game.players.len());
    for player in &game.players {
        h.i8(1, player.colour);
        // Cows are excluded: passive revenue can grow indefinitely while
        // nobody builds anything, which is still a stalled position.
        h.usize(1, player.monuments.len());
        for (sq, level) in &player.monuments {
            h.i16(1, *sq);
            h.i16(1, *level);
        }
        h.usize(1, player.craftsmen.len());
        for (sq, tile, rot) in &player.craftsmen {
            h.i16(1, *sq);
            h.i8(1, *tile);
            h.i8(1, *rot);
        }
        for price in player.craftsmen_prices {
            h.i16(1, price);
        }
        h.usize(1, player.god.len());
        for (god, data) in &player.god {
            h.i16(1, *god);
            h.i32(1, *data);
        }
        h.usize(1, player.specialists.len());
        for (spec, data) in &player.specialists {
            h.i8(1, *spec);
            h.i32(1, *data);
        }
        h.usize(1, player.techs.len());
        for (tech, data) in &player.techs {
            h.i8(1, *tech);
            h.i32(1, *data);
        }
        h.i32(1, player.max_vr10);
    }
    h.usize(1, game.map_tiles.len());
    for tile in &game.map_tiles {
        h.i16(1, *tile);
    }
    h.usize(1, game.coords.len());
    for value in &game.coords {
        h.i8(1, *value);
    }
    h.usize(1, game.added_resources.len());
    for (sq, resource) in &game.added_resources {
        h.i16(1, *sq);
        h.i8(1, *resource);
    }
    h.usize(1, game.added_water.len());
    for (sq, rot) in &game.added_water {
        h.i16(1, *sq);
        h.i8(1, *rot);
    }
    h.usize(1, game.depleted_resources.len());
    for sq in &game.depleted_resources {
        h.i16(1, *sq);
    }
    h.usize(1, game.remaining_items.len());
    for item in &game.remaining_items {
        h.i16(1, *item);
    }
    h.usize(1, game.available_gods.len());
    for god in &game.available_gods {
        h.i16(1, *god);
    }
    h.usize(1, game.available_specialists.len());
    for spec in &game.available_specialists {
        h.i8(1, *spec);
    }
    h.usize(1, game.god_vr.len());
    for vr in &game.god_vr {
        h.i16(1, *vr);
    }
    for vr in game.spec_vr {
        h.i16(1, vr);
    }
    h.i8(1, game.phase);
    match game.current_actor() {
        Some(actor) => {
            h.bool(1, true);
            h.usize(1, actor);
        }
        None => h.bool(1, false),
    }
    h.usize(1, game.full_turn_order.len());
    for seat in &game.full_turn_order {
        h.usize(1, *seat);
    }
    h.bool(1, game.over);
}

impl Game {
    pub fn progress_key(&self) -> StateKey {
        let mut h = Hash128::new();
        hash_progress_state(&mut h, self);
        h.key()
    }
}
