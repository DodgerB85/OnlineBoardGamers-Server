//! v3 observation for the softmax-value graph network.
//!
//! Keeps the old summary/cell layout but removes the random colour one-hot,
//! records the real bid-amount history, history-derived rule state (Elegua
//! bids, consecutive monument raises), a compact snapshot overlay for pending
//! raise/placement Cancel, and explicit geometry (legal new-monument sites and
//! rule-graph distances to monuments). Legacy v1/v2 encoders stay frozen for old
//! checkpoints.
use crate::data::*;
use crate::features;
use crate::model::*;

pub const FEATURE_VERSION: u32 = 3;
pub const CELL_FEATURES: usize = 34;
pub const MAX_CELLS: usize = 324;
pub const BID_HISTORY_SLOTS: usize = 16;
pub const RAISE_HISTORY_SLOTS: usize = 8;
pub const OFFERING_SLOTS: usize = 8;
pub const BUILD_SQUARE_SLOTS: usize = 8;
pub const SELECTED_RESOURCE_SLOTS: usize = 3;

const OFFERING_FEATURES: usize = 12;
const EXTRA_FEATURES: usize = 1 // board side
    + 1 + BID_HISTORY_SLOTS // bid count + recent bid amounts in order
    + 5 // new turn order position per relative seat
    + 1 // shad_last_paid
    + 1 // bids since last new_turn (Elegua)
    + 1 + 2 * RAISE_HISTORY_SLOTS // consecutive raise history: count + (raiser, square)
    + 1 // pending cancel snapshot present
    + 5 // snapshot cows per relative seat
    + 1 // snapshot remaining items total
    + 8 // snapshot actor craftsmen prices
    + 1 + SELECTED_RESOURCE_SLOTS // selected_resources count + squares
    + OFFERING_SLOTS * OFFERING_FEATURES
    + BUILD_SQUARE_SLOTS
    + 8 // price adjusted flags
    + 1 // pending shaman resource
    + 5; // legal new-monument site counts per relative seat
pub const GLOBAL_FEATURES: usize = features::N_FEATURES_V3 + EXTRA_FEATURES;
/// Offset of `board_side / 18` inside the flattened observation.
pub const BOARD_SIDE_OFFSET: usize = features::N_FEATURES_V3;
pub const MAX_FEATURES: usize = GLOBAL_FEATURES + MAX_CELLS * CELL_FEATURES;

#[derive(Clone, Copy)]
struct CellData {
    monument_level: i16,
    monument_owner: i16,
    craft_owner: i16,
    craft_tile: i16,
    craft_rot: i8,
    craft_price: i16,
    craft_anchor: bool,
    added_present: bool,
    added_resource: i8,
    depleted: bool,
}

impl Default for CellData {
    fn default() -> Self {
        CellData {
            monument_level: 0,
            monument_owner: -1,
            craft_owner: -1,
            craft_tile: 0,
            craft_rot: 0,
            craft_price: 0,
            craft_anchor: false,
            added_present: false,
            added_resource: 0,
            depleted: false,
        }
    }
}

fn push_bool(out: &mut Vec<f32>, value: bool) {
    out.push(if value { 1.0 } else { 0.0 });
}

fn owner_relative(owner: usize, actor: usize, players: usize) -> Option<usize> {
    let rel = (owner + players - actor % players) % players;
    (rel < 5).then_some(rel)
}

fn push_owner_one_hot(out: &mut Vec<f32>, owner: Option<usize>) {
    for slot in 0..5 {
        out.push(if owner == Some(slot) { 1.0 } else { 0.0 });
    }
}

fn board_side(game: &Game) -> usize {
    match game.coords.len() {
        144 => 12,
        324 => 18,
        n if n == 14 * 14 => 14,
        n => (n as f64).sqrt().round() as usize,
    }
}

fn craftsman_price(player: &Player, tile: i8) -> i16 {
    let slot = if tile == BLACKSMITH_TILE {
        7
    } else if (0..8).contains(&tile) {
        tile as usize
    } else {
        return 0;
    };
    player.craftsmen_prices[slot].max(0)
}

fn push_offering(out: &mut Vec<f32>, record: Option<&OfferingRecord>, actor: usize, players: usize) {
    if let Some(o) = record {
        out.push(1.0);
        out.push((o.sq.max(0) as f32 / 324.0).clamp(0.0, 1.0));
        out.push((o.tile.max(0) as f32 / 12.0).clamp(0.0, 1.0));
        out.push((o.rotation.max(0) as f32 / 2.0).clamp(0.0, 1.0));
        out.push(owner_relative(o.owner, actor, players).map(|v| v as f32 / 4.0).unwrap_or(0.0));
        out.push((o.hubs.max(0) as f32 / 8.0).clamp(0.0, 1.0));
        out.push((o.cost.max(0) as f32 / 6.0).clamp(0.0, 1.0));
        push_bool(out, o.secondary);
        out.push(o.resources.len().min(3) as f32 / 3.0);
        for i in 0..SELECTED_RESOURCE_SLOTS {
            let sq = o.resources.get(i).copied().unwrap_or(0).max(0);
            out.push((sq as f32 / 324.0).clamp(0.0, 1.0));
        }
    } else {
        out.extend(std::iter::repeat_n(0.0, OFFERING_FEATURES));
    }
}

fn build_cells(game: &Game) -> Vec<CellData> {
    let cells_len = game.coords.len().min(MAX_CELLS);
    let sw = board_side(game).max(1);
    let mut data = vec![CellData::default(); cells_len];
    for (sq, depleted) in data.iter_mut().enumerate() {
        depleted.depleted = game.depleted_resources.iter().any(|v| *v == sq as i16);
    }
    for (sq, resource) in &game.added_resources {
        if let Some(cell) = data.get_mut((*sq).max(0) as usize) {
            cell.added_present = true;
            cell.added_resource = *resource;
        }
    }
    for (seat, player) in game.players.iter().enumerate() {
        for (sq, level) in &player.monuments {
            if let Some(cell) = data.get_mut((*sq).max(0) as usize) {
                cell.monument_level = *level;
                cell.monument_owner = seat as i16;
            }
        }
        for (sq, tile, rotation) in &player.craftsmen {
            let base = (*sq).max(0) as usize;
            let price = craftsman_price(player, *tile);
            let mut footprint = [usize::MAX; 4];
            let mut count = 0usize;
            let push_cell = |footprint: &mut [usize; 4], count: &mut usize, idx: usize| {
                if idx < cells_len && *count < 4 && !footprint[..*count].contains(&idx) {
                    footprint[*count] = idx;
                    *count += 1;
                }
            };
            push_cell(&mut footprint, &mut count, base);
            if is_four_size(*tile) {
                push_cell(&mut footprint, &mut count, base + 1);
                push_cell(&mut footprint, &mut count, base + sw);
                push_cell(&mut footprint, &mut count, base + sw + 1);
            } else if *rotation == 0 {
                push_cell(&mut footprint, &mut count, base + 1);
            } else if *rotation == 1 {
                push_cell(&mut footprint, &mut count, base + sw);
            }
            for &idx in &footprint[..count] {
                let cell = &mut data[idx];
                cell.craft_owner = seat as i16;
                cell.craft_tile = *tile as i16;
                cell.craft_rot = *rotation;
                cell.craft_price = price;
                cell.craft_anchor = idx == base;
            }
        }
    }
    data
}

fn snapshot_of(game: &Game) -> Option<&Game> {
    game.raise_snapshot.as_deref().or(game.place_snapshot.as_deref())
}

/// Encode the v3 observation for `actor` (flattened globals followed by packed cells).
pub fn encode_features(game: &Game, actor: usize) -> Vec<f32> {
    let n = game.players.len().max(1);
    let sw = board_side(game);
    let mut out = Vec::with_capacity(GLOBAL_FEATURES + 160 * CELL_FEATURES);

    features::encode_features_v3_into(game, actor, &mut out);
    debug_assert_eq!(out.len(), features::N_FEATURES_V3);

    // board side / 18 (used to map action.square -> grid token).
    out.push((sw as f32 / 18.0).clamp(0.0, 1.0));

    // Actual bid amounts this round, in order (Nyami cares about the list).
    let bids = &game.bids_this_round;
    out.push((bids.len().min(BID_HISTORY_SLOTS) as f32) / BID_HISTORY_SLOTS as f32);
    let start = bids.len().saturating_sub(BID_HISTORY_SLOTS);
    for slot in 0..BID_HISTORY_SLOTS {
        let amount = bids.get(start + slot).copied().unwrap_or(0);
        out.push((amount.max(0) as f32 / 30.0).clamp(0.0, 1.0));
    }

    // Position in the next turn order, actor-relative seat order.
    for offset in 0..5 {
        let value = if offset < n {
            let seat = (actor + offset) % n;
            game.new_turn_order
                .iter()
                .position(|s| *s >= 0 && *s as usize == seat)
                .map(|pos| pos as f32 / 4.0)
                .unwrap_or(-0.25)
        } else {
            -0.25
        };
        out.push(value.clamp(-1.0, 1.0));
    }
    push_bool(&mut out, game.shad_last_paid);

    // Elegua availability depends on bid history since the last new_turn.
    let mut bids_since_new_turn = 0usize;
    for row in game.history.iter_rev() {
        if row.kind == "new_turn" {
            break;
        }
        if row.kind == "bid" {
            bids_since_new_turn += 1;
        }
    }
    out.push((bids_since_new_turn.min(8) as f32) / 8.0);

    // Recent consecutive raise_monument rows: exact rule input for monument raising.
    let mut raises = [(0.0f32, 0.0f32); RAISE_HISTORY_SLOTS];
    let mut raise_count = 0usize;
    for row in game.history.iter_rev() {
        if row.kind != "raise_monument" {
            break;
        }
        if raise_count >= RAISE_HISTORY_SLOTS {
            break;
        }
        let sq = row.data.get("monument").and_then(|v| v.as_i64()).unwrap_or(-1);
        let raiser = if row.seat >= 0 && (row.seat as usize) < n {
            (((row.seat as usize + n - actor % n) % n + 1) as f32 / 5.0).clamp(0.0, 1.0)
        } else {
            0.0
        };
        raises[raise_count] = (raiser, if sq >= 0 { (sq as f32 / 324.0).clamp(0.0, 1.0) } else { 0.0 });
        raise_count += 1;
    }
    out.push((raise_count.min(RAISE_HISTORY_SLOTS) as f32) / RAISE_HISTORY_SLOTS as f32);
    for (raiser, sq) in raises {
        out.push(raiser);
        out.push(sq);
    }

    // Compact pending Cancel snapshot summary.
    let snapshot = snapshot_of(game);
    push_bool(&mut out, snapshot.is_some());
    for offset in 0..5 {
        let value = snapshot
            .filter(|_| offset < n)
            .map(|s| {
                let seat = (actor + offset) % n;
                (s.players[seat].cows.max(0) as f32 / 30.0).clamp(-1.0, 1.0)
            })
            .unwrap_or(0.0);
        out.push(value);
    }
    let remaining: i32 = snapshot.map(|s| s.remaining_items.iter().map(|v| *v as i32).sum()).unwrap_or(0);
    out.push((remaining as f32 / 80.0).clamp(0.0, 1.0));
    for slot in 0..8 {
        let price = snapshot.map(|s| s.players[actor % n].craftsmen_prices[slot]).unwrap_or(0);
        out.push((price.max(0) as f32 / 3.0).clamp(-1.0, 1.0));
    }

    // Pending: selected resource squares, offerings, build-monument squares,
    // adjusted price flags, pending shaman resource.
    let mut selected = [0i16; SELECTED_RESOURCE_SLOTS];
    let mut offerings: [Option<&OfferingRecord>; OFFERING_SLOTS] = [None; OFFERING_SLOTS];
    let mut build_squares = [0i16; BUILD_SQUARE_SLOTS];
    let mut adjusted = [false; 8];
    let mut shaman_resource = 0i8;
    let mut selected_count = 0usize;
    match &game.pending {
        Pending::Raise(ctx) => {
            selected_count = ctx.selected_resources.len().min(selected.len());
            for (slot, value) in selected.iter_mut().zip(ctx.selected_resources.iter()) {
                *slot = *value;
            }
            offerings[0] = ctx.cur_secondary.as_ref();
            offerings[1] = ctx.cur_primary.as_ref();
            let mut slot = 2usize;
            for good in &ctx.completed_goods {
                for record in good {
                    if slot >= offerings.len() {
                        break;
                    }
                    offerings[slot] = Some(record);
                    slot += 1;
                }
            }
        }
        Pending::BuildMonument { placed, .. } => {
            for (slot, value) in build_squares.iter_mut().zip(placed.iter()) {
                *slot = *value;
            }
        }
        Pending::SetPrices { adjusted: flags, .. } => adjusted = *flags,
        Pending::PlaceShamanResource { resource, .. } => shaman_resource = *resource,
        _ => {}
    }
    out.push(selected_count as f32 / SELECTED_RESOURCE_SLOTS as f32);
    for slot in selected {
        out.push((slot.max(0) as f32 / 324.0).clamp(0.0, 1.0));
    }
    for record in offerings {
        push_offering(&mut out, record, actor, n);
    }
    for slot in build_squares {
        out.push((slot.max(0) as f32 / 324.0).clamp(0.0, 1.0));
    }
    for flag in adjusted {
        push_bool(&mut out, flag);
    }
    out.push((shaman_resource.max(0) as f32 / 12.0).clamp(0.0, 1.0));

    // Explicit geometry / placement affordances: legal new-monument sites per
    // relative seat, then per-cell candidate flags and rule-range distances.
    let mut actor_sites = vec![false; MAX_CELLS];
    for offset in 0..5 {
        let count = if offset < n {
            let seat = (actor + offset) % n;
            let spaces = game.get_spaces_for_monument(game.has_nomads(seat), false);
            if offset == 0 {
                for sq in &spaces {
                    if *sq < MAX_CELLS {
                        actor_sites[*sq] = true;
                    }
                }
            }
            spaces.len()
        } else {
            0
        };
        out.push((count as f32 / 64.0).clamp(0.0, 1.0));
    }
    let own_monuments: Vec<usize> = game.players[actor]
        .monuments
        .iter()
        .filter_map(|(sq, _)| (*sq >= 0).then_some(*sq as usize))
        .collect();
    let all_monuments: Vec<usize> = game
        .players
        .iter()
        .flat_map(|player| player.monuments.iter())
        .filter_map(|(sq, _)| (*sq >= 0).then_some(*sq as usize))
        .collect();
    let mut dist_own = [2.0f32; MAX_CELLS];
    if !own_monuments.is_empty() {
        for (layer, squares) in game
            .squares_in_range_layers(actor, &own_monuments, 6)
            .into_iter()
            .enumerate()
        {
            for sq in squares {
                if sq < MAX_CELLS && dist_own[sq] > 1.0 {
                    dist_own[sq] = layer as f32 / 7.0;
                }
            }
        }
    }
    let mut dist_any = [2.0f32; MAX_CELLS];
    if !all_monuments.is_empty() {
        for (layer, squares) in game
            .squares_in_range_layers(actor, &all_monuments, 6)
            .into_iter()
            .enumerate()
        {
            for sq in squares {
                if sq < MAX_CELLS && dist_any[sq] > 1.0 {
                    dist_any[sq] = layer as f32 / 7.0;
                }
            }
        }
    }
    debug_assert_eq!(out.len(), GLOBAL_FEATURES);

    let data = build_cells(game);
    let snap_data = snapshot.map(build_cells);
    for (sq, cell) in data.iter().enumerate() {
        let base = game.base_coords.get(sq).copied().unwrap_or(OOB_SQ);
        if base == OOB_SQ {
            continue;
        }
        let row = sq / sw.max(1);
        let col = sq % sw.max(1);
        out.push((row as f32 / 18.0).clamp(0.0, 1.0));
        out.push((col as f32 / 18.0).clamp(0.0, 1.0));
        let base_idx = if (0..7).contains(&base) { base as usize } else { 0 };
        for kind in 0..7 {
            out.push(if kind == base_idx { 1.0 } else { 0.0 });
        }
        push_bool(&mut out, game.coords.get(sq).copied() == Some(WATER_SQ));
        push_bool(&mut out, cell.depleted);
        push_bool(&mut out, cell.added_present);
        out.push((cell.added_resource.max(0) as f32 / 12.0).clamp(0.0, 1.0));
        out.push((cell.monument_level.max(0) as f32 / 5.0).clamp(0.0, 1.0));
        let monument_owner = (cell.monument_level > 0 && cell.monument_owner >= 0)
            .then(|| owner_relative(cell.monument_owner as usize, actor, n))
            .flatten();
        push_owner_one_hot(&mut out, monument_owner);
        push_bool(&mut out, cell.craft_anchor);
        let craft_owner = (cell.craft_owner >= 0)
            .then(|| owner_relative(cell.craft_owner as usize, actor, n))
            .flatten();
        push_owner_one_hot(&mut out, craft_owner);
        out.push((cell.craft_tile.max(0) as f32 / 12.0).clamp(0.0, 1.0));
        out.push((cell.craft_rot.max(0) as f32 / 2.0).clamp(0.0, 1.0));
        out.push((cell.craft_price.max(0) as f32 / 3.0).clamp(0.0, 1.0));
        let snap = snap_data.as_ref().and_then(|cells| cells.get(sq));
        push_bool(&mut out, snap.is_some_and(|s| s.depleted));
        out.push((snap.map(|s| s.monument_level).unwrap_or(0).max(0) as f32 / 5.0).clamp(0.0, 1.0));
        push_bool(&mut out, snap.is_some_and(|s| s.craft_owner >= 0));
        push_bool(&mut out, actor_sites.get(sq).copied().unwrap_or(false));
        out.push(dist_own.get(sq).copied().unwrap_or(1.0).min(1.0));
        out.push(dist_any.get(sq).copied().unwrap_or(1.0).min(1.0));
        debug_assert_eq!((out.len() - GLOBAL_FEATURES) % CELL_FEATURES, 0);
    }
    debug_assert_eq!(
        out.len(),
        GLOBAL_FEATURES
            + data
                .iter()
                .enumerate()
                .filter(|(sq, _)| game.base_coords.get(*sq).copied().unwrap_or(OOB_SQ) != OOB_SQ)
                .count()
                * CELL_FEATURES
    );
    out
}
