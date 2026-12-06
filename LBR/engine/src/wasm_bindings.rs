//! Browser binding used by the LBR Vue client.

use wasm_bindgen::prelude::*;

use crate::rules;

#[wasm_bindgen(js_name = rulesVersion)]
pub fn rules_version() -> u32 {
    rules::RULES_VERSION
}

#[wasm_bindgen(js_name = newGame)]
pub fn new_game(
    num_seats: u8,
    map: &str,
    finish_round: bool,
    seed: f64,
    hands_json: &str,
) -> String {
    rules::new_game_json(num_seats, map, finish_round, seed as u64, hands_json)
}

#[wasm_bindgen(js_name = applyActions)]
pub fn apply_actions(state_json: &str, seat: i32, actions_json: &str) -> String {
    rules::apply_actions_json(state_json, seat, actions_json)
}

#[wasm_bindgen(js_name = project)]
pub fn project(
    state_json: &str,
    pov: i32,
    visible_seats_json: &str,
    reveal_scores: bool,
) -> String {
    rules::project_json(state_json, pov, visible_seats_json, reveal_scores)
}

#[wasm_bindgen(js_name = replay)]
pub fn replay(state_json: &str, pov: i32, visible_seats_json: &str, reveal_scores: bool) -> String {
    rules::replay_json(state_json, pov, visible_seats_json, reveal_scores)
}

#[wasm_bindgen(js_name = legalCells)]
pub fn legal_cells(state_json: &str, seat: i32, mode: &str, colour: &str) -> String {
    rules::legal_cells_json(state_json, seat, mode, colour)
}

#[wasm_bindgen(js_name = check)]
pub fn check(state_json: &str, seat: i32, kind: &str, colour: &str, pos: i32) -> String {
    rules::check_json(state_json, seat, kind, colour, pos)
}

#[wasm_bindgen(js_name = conflictStanding)]
pub fn conflict_standing(state_json: &str, pending_json: &str) -> String {
    rules::conflict_standing_json(state_json, pending_json)
}

#[wasm_bindgen(js_name = standings)]
pub fn standings(state_json: &str) -> String {
    rules::standings_json(state_json)
}

#[wasm_bindgen(js_name = prepare)]
pub fn prepare(state_json: &str, seed: f64) -> String {
    rules::prepare_json(state_json, seed as u64)
}

#[wasm_bindgen(js_name = finish)]
pub fn finish(state_json: &str, reason: &str) -> String {
    rules::finish_json(state_json, reason)
}

#[wasm_bindgen(js_name = currentActor)]
pub fn current_actor(state_json: &str) -> i32 {
    rules::current_actor_json(state_json)
}
