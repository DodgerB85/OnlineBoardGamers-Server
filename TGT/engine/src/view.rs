use crate::data::*;
use crate::model::*;
use serde_json::{json, Value};

pub fn build_view(game: &Game, viewer: i32, include_history: bool) -> Value {
    let actor = if game.over || game.phase == PHASE_GAME_OVER {
        None
    } else {
        game.current_actor()
    };
    let viewer_seat = if viewer >= 0 { Some(viewer as usize) } else { None };
    let options = if viewer_seat.is_some() && actor == viewer_seat {
        game.legal_actions()
    } else {
        Vec::new()
    };

    let players: Vec<Value> = game
        .players
        .iter()
        .enumerate()
        .map(|(seat, p)| {
            json!({
                "seat": seat,
                "colour": p.colour,
                "cows": p.cows,
                "monuments": p.monuments,
                "craftsmen": p.craftsmen,
                "prices": p.craftsmen_prices,
                "gods": p.god,
                "specialists": p.specialists,
                "techs": p.techs,
                "maxVR": p.max_vr10 as f64 / 10.0,
                "score": game.get_score(seat),
                "vr": game.get_vr(seat),
                "incomePreview": game.get_turn_end_cows(seat, 9),
            })
        })
        .collect();

    let mut view = json!({
        "rulesVersion": RULES_VERSION,
        "turn": game.turn,
        "phase": game.phase,
        "over": game.over,
        "winner": game.winner,
        "actor": actor,
        "viewer": viewer,
        "players": players,
        "map": {
            "tiles": game.map_tiles,
            "coords": game.coords,
            "sw": game.sw(),
            "addedResources": game.added_resources,
            "addedWater": game.added_water,
            "depletedResources": game.depleted_resources,
        },
        "remainingItems": game.remaining_items,
        "availableGods": game.available_gods,
        "availableSpecialists": game.available_specialists,
        "godVR": game.god_vr,
        "specVR": game.spec_vr,
        "gameflow": {
            "turn": game.turn,
            "phase": game.phase,
            "turnOrder": game.turn_order,
            "fullTurnOrder": game.full_turn_order,
            "newTurnOrder": game.new_turn_order,
            "currentBid": game.current_bid,
            "totalBids": game.total_bids,
            "cowsOnPlaques": game.cows_on_plaques_for_current(0),
        },
        "options": options,
        "decision": decision_context(game, actor),
        "standings": game.standings_json,
    });

    if include_history {
        view["history"] = json!(game.history_rows());
    }
    // Extra context for legacy-ish helpers in UI
    view["context"] = context_extra(game, actor);
    view
}

fn decision_context(game: &Game, actor: Option<usize>) -> Value {
    if game.over || game.phase == PHASE_GAME_OVER {
        return json!({"kind": "game_over"});
    }
    let actor = match actor {
        Some(a) => a,
        None => return json!({"kind": "none"}),
    };
    match game.phase {
        PHASE_FIRST_MON => json!({"kind": "first_monument", "actor": actor}),
        PHASE_BID => {
            let elegua = game.elegua_available();
            json!({
                "kind": "bid",
                "actor": actor,
                "currentBid": game.current_bid,
                "totalBids": game.total_bids,
                "elegua": elegua,
                "ajaAvailable": game.has_god(actor, AJA) && game.god_data(actor, AJA) == 0,
                "cowsOnPlaques": game.cows_on_plaques_for_current(0),
            })
        }
        PHASE_BUILD => match &game.pending {
            Pending::None => json!({
                "kind": "build_menu",
                "actor": actor,
                "actionsTaken": game.flags.actions_taken,
                "nomads": game.has_nomads(actor),
                "builder": game.has_active_builder(actor),
                "techsTaken": game.flags.techs_taken,
            }),
            Pending::Anyanwu => json!({
                "kind": "choose_anyanwu_monument",
                "actor": actor,
            }),
            Pending::BuildMonument { placed, remaining, from_oya } => json!({
                "kind": "build_monument",
                "actor": actor,
                "placed": placed,
                "remaining": remaining,
                "fromOya": from_oya,
            }),
            Pending::Raise(ctx) => {
                let level = game
                    .players
                    .iter()
                    .flat_map(|p| p.monuments.iter())
                    .find(|(sq, _)| *sq == ctx.target_sq)
                    .map(|(_, l)| *l)
                    .unwrap_or(0);
                let step = match ctx.step {
                    OfferStep::Start => "start",
                    OfferStep::SecondaryResource => "secondary_resource",
                    OfferStep::PrimaryCraftsman => "primary_craftsman",
                    OfferStep::PrimaryResource => "primary_resource",
                    OfferStep::BetweenGoods => "between_goods",
                    OfferStep::MoreMonuments => "more_monuments",
                };
                json!({
                    "kind": "raise",
                    "actor": actor,
                    "step": step,
                    "targetSquare": ctx.target_sq,
                    "monumentLevel": level,
                    "completedGoods": ctx.completed_goods.len(),
                    "requiredGoods": if ctx.target_sq >= 0 { game.raise_required_goods(actor, level) } else { 0 },
                    "curSecondary": ctx.cur_secondary.as_ref().map(|o| json!({
                        "sq": o.sq, "tile": o.tile, "rotation": o.rotation, "owner": o.owner,
                        "hubs": o.hubs, "cost": o.cost, "resources": o.resources,
                    })),
                    "curPrimary": ctx.cur_primary.as_ref().map(|o| json!({
                        "sq": o.sq, "tile": o.tile, "rotation": o.rotation, "owner": o.owner,
                        "hubs": o.hubs, "cost": o.cost, "resources": o.resources,
                    })),
                })
            }
            Pending::PlaceCraftsmen => json!({
                "kind": "place_craftsmen",
                "actor": actor,
                "techsTaken": game.flags.techs_taken,
            }),
            Pending::SetPrices { reason, staged, .. } => json!({
                "kind": "set_prices",
                "actor": actor,
                "reason": match reason {
                    PriceReason::StartOfTurn => "start",
                    PriceReason::AfterChooseGod => "after_god",
                    PriceReason::AfterCraftsmen => "after_craftsmen",
                },
                "stagedPrices": staged,
                "ownedTiles": CRAFTSMEN_TILES.iter().copied().filter(|t| game.tile_owned(actor, *t)).collect::<Vec<i8>>(),
            }),
            Pending::ChooseShamanResource { counter } => json!({
                "kind": "choose_shaman_resource",
                "actor": actor,
                "counter": counter,
            }),
            Pending::PlaceShamanResource { resource, counter } => json!({
                "kind": "place_shaman_resource",
                "actor": actor,
                "resource": resource,
                "counter": counter,
            }),
            Pending::PlaceWater { counter } => json!({
                "kind": "place_water",
                "actor": actor,
                "counter": counter,
            }),
        },
        _ => json!({"kind": "none"}),
    }
}

fn context_extra(game: &Game, actor: Option<usize>) -> Value {
    // Useful for the UI without duplicating legality: highlights per option are derived client-side.
    let mut ctx = json!({
        "actionsTaken": game.flags.actions_taken,
        "techsTaken": game.flags.techs_taken,
        "phase": game.phase,
        "turn": game.turn,
        "eleguaAvailable": game.elegua_available(),
        "cowsOnPlaques": game.cows_on_plaques_for_current(0),
    });
    if let Some(a) = actor {
        let p = &game.players[a];
        ctx["actorSpecs"] = json!(p.specialists);
        ctx["actorTechs"] = json!(p.techs);
        ctx["actorCraftsmen"] = json!(p.craftsmen);
    }
    ctx
}


