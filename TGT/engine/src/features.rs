//! Normalised state features for the TGT neural policy/value network.
//!
//! The vector is always written from the player-to-move's viewpoint, with the
//! actor first and the other seats in relative seat order. Inactive seat slots
//! (for 2-4 player games) are zero-filled so one network supports 2-5 players.
use crate::data::*;
use crate::model::*;

pub const FEATURE_VERSION: u32 = 1;
pub const MAX_SEATS: usize = 5;

const GLOBAL_META: usize = 9;
const GLOBAL_FLAGS: usize = 22 + 15 + 2;
const GLOBAL_POOLS: usize = 31 + 5 + 31 + 5;
const GLOBAL_SUPPLY: usize = 13;
const GLOBAL_MAP_TILES: usize = 18;
const GLOBAL_BOARD: usize = 18 + 4;
const SEAT_FEATURES: usize = 89;
pub const SEAT_FEATURES_V3: usize = SEAT_FEATURES - 5; // no random colour one-hot
const PENDING_KINDS: usize = 16;
const PENDING_SCALARS: usize = 21;

pub const N_FEATURES: usize =
    GLOBAL_META + GLOBAL_FLAGS + GLOBAL_POOLS + GLOBAL_SUPPLY + GLOBAL_MAP_TILES + GLOBAL_BOARD
        + MAX_SEATS * SEAT_FEATURES
        + PENDING_KINDS
        + PENDING_SCALARS;
pub const N_FEATURES_V3: usize = N_FEATURES - MAX_SEATS * 5;

#[inline]
fn sc(value: f32, scale: f32) -> f32 {
    if scale == 0.0 {
        0.0
    } else {
        (value / scale).clamp(-1.0, 1.0)
    }
}

fn push_bool(out: &mut Vec<f32>, value: bool) {
    out.push(if value { 1.0 } else { 0.0 });
}

fn push_one_hot(out: &mut Vec<f32>, len: usize, index: Option<usize>) {
    for i in 0..len {
        out.push(if index == Some(i) { 1.0 } else { 0.0 });
    }
}

fn pending_kind_index(pending: &Pending) -> usize {
    match pending {
        Pending::None => 0,
        Pending::Anyanwu => 1,
        Pending::BuildMonument { .. } => 2,
        Pending::Raise(ctx) => match ctx.step {
            OfferStep::Start => 3,
            OfferStep::SecondaryResource => 4,
            OfferStep::PrimaryCraftsman => 5,
            OfferStep::PrimaryResource => 6,
            OfferStep::BetweenGoods => 7,
            OfferStep::MoreMonuments => 8,
        },
        Pending::PlaceCraftsmen => 9,
        Pending::SetPrices { reason, .. } => match reason {
            PriceReason::StartOfTurn => 10,
            PriceReason::AfterChooseGod => 11,
            PriceReason::AfterCraftsmen => 12,
        },
        Pending::ChooseShamanResource { .. } => 13,
        Pending::PlaceShamanResource { .. } => 14,
        Pending::PlaceWater { .. } => 15,
    }
}

fn seat_index(game: &Game, actor: usize, offset: usize) -> Option<usize> {
    let n = game.players.len();
    if offset >= n {
        None
    } else {
        Some((actor + offset) % n)
    }
}

fn push_seat(out: &mut Vec<f32>, game: &Game, actor: usize, seat: usize, include_colour: bool) {
    let p = &game.players[seat];
    out.push(1.0);
    if include_colour {
        let colour = if (0..5).contains(&p.colour) {
            Some(p.colour as usize)
        } else {
            None
        };
        push_one_hot(out, 5, colour);
    }
    let turn_pos = game.turn_order.iter().position(|s| *s == seat);
    let full_pos = game.full_turn_order.iter().position(|s| *s == seat);
    out.push(turn_pos.map(|v| v as f32).unwrap_or(-1.0) / 4.0);
    out.push(full_pos.map(|v| v as f32).unwrap_or(-1.0) / 4.0);
    push_bool(out, seat == actor);
    out.push(sc(p.cows as f32, 30.0));
    out.push(sc(game.get_score(seat) as f32, 32.0));
    out.push(sc(game.get_vr(seat) as f32, 40.0));
    out.push((((p.max_vr10 as f32 / 10.0) - 20.0) / 20.0).clamp(-1.0, 1.0));
    out.push(sc(game.get_turn_end_cows(seat, 9) as f32, 20.0));

    // Monuments: level counts 1..5, total and max level.
    let mut levels = [0usize; 6];
    let mut max_level = 0i16;
    for (_, level) in &p.monuments {
        if (0..levels.len() as i16).contains(level) {
            levels[*level as usize] += 1;
            max_level = max_level.max(*level);
        }
    }
    for level in 1..=5 {
        out.push(sc(levels[level] as f32, 5.0));
    }
    out.push(sc(p.monuments.len() as f32, 5.0));
    out.push(sc(max_level as f32, 5.0));

    // Craftsmen counts by type (CRAFTSMEN_TILES order) and total.
    let mut counts = [0usize; 8];
    for (_, tile, _) in &p.craftsmen {
        if let Some(idx) = CRAFTSMEN_TILES.iter().position(|t| t == tile) {
            counts[idx] += 1;
        }
    }
    for count in counts {
        out.push(sc(count as f32, 3.0));
    }
    out.push(sc(p.craftsmen.len() as f32, 8.0));

    for price in p.craftsmen_prices {
        out.push(sc(price as f32, 3.0));
    }

    // Gods: 0.5 + data/64 when owned, 0 otherwise.
    let mut god_values = [0.0f32; 31];
    for (god, data) in &p.god {
        if *god >= 0 && (*god as usize) < god_values.len() {
            god_values[*god as usize] = (0.5 + *data as f32 / 64.0).clamp(-1.0, 1.0);
        }
    }
    out.extend_from_slice(&god_values);

    let mut spec_values = [0.0f32; 5];
    for (spec, data) in &p.specialists {
        if *spec >= 0 && (*spec as usize) < spec_values.len() {
            spec_values[*spec as usize] = (0.5 + *data as f32 / 16.0).clamp(-1.0, 1.0);
        }
    }
    out.extend_from_slice(&spec_values);

    let mut tech_values = [0.0f32; 15];
    for (tech, data) in &p.techs {
        if *tech >= 0 && (*tech as usize) < tech_values.len() {
            tech_values[*tech as usize] = (0.5 + *data as f32 / 64.0).clamp(-1.0, 1.0);
        }
    }
    out.extend_from_slice(&tech_values);
}

fn push_inactive_seat(out: &mut Vec<f32>, width: usize) {
    out.extend(std::iter::repeat_n(0.0, width));
}

/// Encode `game` for the player at `actor` into a fresh vector.
pub fn encode_features(game: &Game, actor: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(N_FEATURES);
    encode_features_into(game, actor, &mut out);
    out
}

/// Encode `game` for the player at `actor`, replacing `out`.
pub fn encode_features_into(game: &Game, actor: usize, out: &mut Vec<f32>) {
    encode_features_impl(game, actor, out, true);
}

/// v3 summary prefix: same as v1 but without the random colour one-hot.
pub fn encode_features_v3(game: &Game, actor: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(N_FEATURES_V3);
    encode_features_v3_into(game, actor, &mut out);
    out
}

pub fn encode_features_v3_into(game: &Game, actor: usize, out: &mut Vec<f32>) {
    encode_features_impl(game, actor, out, false);
}

fn encode_features_impl(game: &Game, actor: usize, out: &mut Vec<f32>, include_colour: bool) {
    out.clear();
    let n = game.players.len();
    out.push(sc(n as f32, 5.0));
    out.push(sc(game.turn as f32, 20.0));
    let phase_idx = match game.phase {
        PHASE_FIRST_MON => Some(0),
        PHASE_BID => Some(1),
        PHASE_BUILD => Some(2),
        PHASE_GAME_OVER => Some(3),
        _ => None,
    };
    push_one_hot(out, 4, phase_idx);
    push_bool(out, game.over);
    out.push(sc(game.current_bid as f32, 30.0));
    out.push(sc(game.total_bids as f32, 30.0));

    // Current actor's turn flags.
    for id in 0..22i8 {
        push_bool(out, game.flags.actions_taken.contains(&id));
    }
    for id in 0..15i8 {
        push_bool(out, game.flags.techs_taken.contains(&id));
    }
    push_bool(out, game.flags.oya_used);
    out.push(sc(game.flags.ekwensu_cows_used as f32, 12.0));

    for god in 0..31i16 {
        push_bool(out, game.available_gods.contains(&god));
    }
    for spec in 0..5i8 {
        push_bool(out, game.available_specialists.contains(&spec));
    }
    for god in 0..31usize {
        let vr = game.god_vr.get(god).copied().unwrap_or(0);
        out.push(sc(vr as f32, 8.0));
    }
    for spec in 0..5usize {
        out.push(sc(game.spec_vr[spec] as f32, 8.0));
    }
    for item in 0..13usize {
        let count = game.remaining_items.get(item).copied().unwrap_or(0);
        out.push(sc(count as f32, 8.0));
    }

    for i in 0..GLOBAL_MAP_TILES {
        let value = game.map_tiles.get(i).copied().unwrap_or(0) as f32;
        if i % 2 == 0 {
            out.push(sc(value, 19.0));
        } else {
            out.push(sc(value, 3.0));
        }
    }

    let mut board_counts = [0usize; 18];
    for coord in &game.coords {
        let slot = match *coord {
            EMPTY_SQ => 0,
            WATER_SQ => 1,
            START_SQ => 2,
            WOOD_SQ => 3,
            CLAY_SQ => 4,
            IVORY_SQ => 5,
            DIAMOND_SQ => 6,
            OOB_SQ => 7,
            50..=100 => 8,
            WOOD_CARVER_SQ => 10,
            POTTER_SQ => 11,
            IVORY_CARVER_SQ => 12,
            DIAMOND_CUTTER_SQ => 13,
            BLACKSMITH_SQ => 14,
            SCULPTOR_SQ => 15,
            VESSEL_MAKER_SQ => 16,
            THRONE_MAKER_SQ => 17,
            _ => 9,
        };
        board_counts[slot] += 1;
    }
    let board_norm = game.coords.len().max(1) as f32;
    for count in board_counts {
        out.push((count as f32 / board_norm).clamp(0.0, 1.0));
    }
    let coord_len = game.coords.len();
    out.push(sc(coord_len as f32, 324.0));
    out.push(sc(game.added_resources.len() as f32, 16.0));
    out.push(sc(game.added_water.len() as f32, 16.0));
    out.push(sc(game.depleted_resources.len() as f32, 32.0));

    // Per-seat blocks relative to the actor.
    let seat_width = if include_colour { SEAT_FEATURES } else { SEAT_FEATURES_V3 };
    for offset in 0..MAX_SEATS {
        match seat_index(game, actor, offset) {
            Some(seat) => push_seat(out, game, actor, seat, include_colour),
            None => push_inactive_seat(out, seat_width),
        }
    }

    push_one_hot(out, PENDING_KINDS, Some(pending_kind_index(&game.pending)));
    let mut target_sq = -1.0f32;
    let mut completed_goods = 0.0f32;
    let mut has_secondary = false;
    let mut secondary_resources = 0.0f32;
    let mut has_primary = false;
    let mut primary_resources = 0.0f32;
    let mut selected_resources = 0.0f32;
    let mut raised_any = false;
    let mut ignore_aje = false;
    let mut placed_len = 0.0f32;
    let mut remaining = 0.0f32;
    let mut from_oya = false;
    let mut staged = [0i16; 8];
    let mut counter = 0.0f32;
    match &game.pending {
        Pending::Raise(ctx) => {
            if ctx.target_sq >= 0 {
                target_sq = ctx.target_sq as f32 / 324.0;
            }
            completed_goods = ctx.completed_goods.len() as f32 / 6.0;
            if let Some(sec) = &ctx.cur_secondary {
                has_secondary = true;
                secondary_resources = sec.resources.len() as f32 / 2.0;
            }
            if let Some(pri) = &ctx.cur_primary {
                has_primary = true;
                primary_resources = pri.resources.len() as f32 / 3.0;
            }
            selected_resources = ctx.selected_resources.len() as f32 / 3.0;
            raised_any = ctx.raised_any;
            ignore_aje = ctx.ignore_aje;
        }
        Pending::BuildMonument {
            placed,
            remaining: rem,
            from_oya: oya,
        } => {
            placed_len = placed.len() as f32 / 2.0;
            remaining = *rem as f32 / 2.0;
            from_oya = *oya;
        }
        Pending::SetPrices { staged: values, .. } => {
            staged = *values;
        }
        Pending::ChooseShamanResource { counter: c }
        | Pending::PlaceShamanResource { counter: c, .. }
        | Pending::PlaceWater { counter: c } => {
            counter = *c as f32 / 8.0;
        }
        _ => {}
    }
    out.push(target_sq);
    out.push(sc(completed_goods, 1.0));
    push_bool(out, has_secondary);
    out.push(sc(secondary_resources, 1.0));
    push_bool(out, has_primary);
    out.push(sc(primary_resources, 1.0));
    out.push(sc(selected_resources, 1.0));
    push_bool(out, raised_any);
    push_bool(out, ignore_aje);
    out.push(sc(placed_len, 1.0));
    out.push(sc(remaining, 1.0));
    push_bool(out, from_oya);
    for price in staged {
        out.push(sc(price as f32, 3.0));
    }
    out.push(sc(counter, 1.0));

    debug_assert_eq!(out.len(), if include_colour { N_FEATURES } else { N_FEATURES_V3 });
}
