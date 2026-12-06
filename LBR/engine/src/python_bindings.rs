//! Native Python binding used by Django.

use pyo3::prelude::*;

use crate::rules;

#[pyfunction]
fn rules_version() -> u32 {
    rules::RULES_VERSION
}

#[pyfunction]
fn new_game(num_seats: u8, map: &str, finish_round: bool, seed: u64, hands_json: &str) -> String {
    rules::new_game_json(num_seats, map, finish_round, seed, hands_json)
}

#[pyfunction]
fn apply_actions(state_json: &str, seat: i32, actions_json: &str) -> String {
    rules::apply_actions_json(state_json, seat, actions_json)
}

#[pyfunction]
fn project(state_json: &str, pov: i32, visible_seats_json: &str, reveal_scores: bool) -> String {
    rules::project_json(state_json, pov, visible_seats_json, reveal_scores)
}

#[pyfunction]
fn replay(state_json: &str, pov: i32, visible_seats_json: &str, reveal_scores: bool) -> String {
    rules::replay_json(state_json, pov, visible_seats_json, reveal_scores)
}

#[pyfunction]
fn legal_cells(state_json: &str, seat: i32, mode: &str, colour: &str) -> String {
    rules::legal_cells_json(state_json, seat, mode, colour)
}

#[pyfunction]
fn check(state_json: &str, seat: i32, kind: &str, colour: &str, pos: i32) -> String {
    rules::check_json(state_json, seat, kind, colour, pos)
}

#[pyfunction]
fn conflict_standing(state_json: &str, pending_json: &str) -> String {
    rules::conflict_standing_json(state_json, pending_json)
}

#[pyfunction]
fn standings(state_json: &str) -> String {
    rules::standings_json(state_json)
}

#[pyfunction]
fn prepare(state_json: &str, seed: u64) -> String {
    rules::prepare_json(state_json, seed)
}

#[pyfunction]
fn finish(state_json: &str, reason: &str) -> String {
    rules::finish_json(state_json, reason)
}

#[pyfunction]
fn current_actor(state_json: &str) -> i32 {
    rules::current_actor_json(state_json)
}

#[pymodule]
fn lbr_rules(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(rules_version, module)?)?;
    module.add_function(wrap_pyfunction!(new_game, module)?)?;
    module.add_function(wrap_pyfunction!(apply_actions, module)?)?;
    module.add_function(wrap_pyfunction!(project, module)?)?;
    module.add_function(wrap_pyfunction!(replay, module)?)?;
    module.add_function(wrap_pyfunction!(legal_cells, module)?)?;
    module.add_function(wrap_pyfunction!(check, module)?)?;
    module.add_function(wrap_pyfunction!(conflict_standing, module)?)?;
    module.add_function(wrap_pyfunction!(standings, module)?)?;
    module.add_function(wrap_pyfunction!(prepare, module)?)?;
    module.add_function(wrap_pyfunction!(finish, module)?)?;
    module.add_function(wrap_pyfunction!(current_actor, module)?)?;
    Ok(())
}
