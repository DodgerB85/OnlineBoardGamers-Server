//! v2 observation for the graph network: the legacy globals/seat summary plus
//! exact pending/bid details and packed per-square tokens.
//!
//! Compact layout (all f32):
//!   [0 .. GLOBAL_FEATURES)                    globals (legacy 655 prefix + extras)
//!   [GLOBAL_FEATURES + i*CELL_FEATURES .. )   one block per non-OOB square,
//!                                              row-major square index order
//! Cell features include row/col so the encoder can rebuild the 18x18 grid.
use crate::data::*;
use crate::features;
use crate::model::*;

pub const FEATURE_VERSION: u32 = 2;
pub const CELL_FEATURES: usize = 28;
pub const MAX_CELLS: usize = 324;
pub const OFFERING_SLOTS: usize = 8;
pub const BUILD_SQUARE_SLOTS: usize = 8;
pub const SELECTED_RESOURCE_SLOTS: usize = 3;

const OFFERING_FEATURES: usize = 12;
const EXTRA_FEATURES: usize = 1 // board side
    + 5 // bids this round
    + 5 // new turn order position per relative seat
    + 1 // shad_last_paid
    + 1 + SELECTED_RESOURCE_SLOTS // selected_resources count + squares
    + OFFERING_SLOTS * OFFERING_FEATURES
    + BUILD_SQUARE_SLOTS
    + 8 // price adjusted flags
    + 1; // pending shaman resource
pub const GLOBAL_FEATURES: usize = features::N_FEATURES + EXTRA_FEATURES;
/// Offset of `board_side / 18` inside the flattened observation.
pub const BOARD_SIDE_OFFSET: usize = features::N_FEATURES;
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

/// Encode the v2 observation for `actor` (flattened globals followed by packed cells).
pub fn encode_features(game: &Game, actor: usize) -> Vec<f32> {
    let n = game.players.len();
    let n = n.max(1);
    let sw = board_side(game);
    let mut out = Vec::with_capacity(GLOBAL_FEATURES + 160 * CELL_FEATURES);

    features::encode_features_into(game, actor, &mut out);
    debug_assert_eq!(out.len(), features::N_FEATURES);

    // board side / 18 (used to map action.square -> grid token).
    out.push((sw as f32 / 18.0).clamp(0.0, 1.0));
    // Bids this round, actor-relative seat order.
    for offset in 0..5 {
        let value = if offset < n {
            let seat = (actor + offset) % n;
            game.bids_this_round.get(seat).copied().unwrap_or(0)
        } else {
            0
        };
        out.push((value as f32 / 30.0).clamp(-1.0, 1.0));
    }
    // Position in the next turn order, actor-relative seat order (-1 when unset).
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
    debug_assert_eq!(out.len(), GLOBAL_FEATURES);

    // Build the spatial cell data once for this position.
    let cells_len = game.coords.len().min(MAX_CELLS);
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
        debug_assert_eq!((out.len() - GLOBAL_FEATURES) % CELL_FEATURES, 0);
    }
    debug_assert_eq!(out.len(), GLOBAL_FEATURES + data.iter().enumerate().filter(|(sq, _)| game.base_coords.get(*sq).copied().unwrap_or(OOB_SQ) != OOB_SQ).count() * CELL_FEATURES);
    out
}
