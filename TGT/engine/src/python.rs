//! Native Python bindings used by Django.

use pyo3::prelude::*;
use serde_json::{json, Value};

use crate::model::{Config, Game, SavedGame, RULES_VERSION};
use crate::view::build_view;

fn err(message: impl Into<String>) -> String {
    json!({"error": message.into()}).to_string()
}

fn load_game(state_json: &str) -> Result<Game, String> {
    let saved: SavedGame = serde_json::from_str(state_json).map_err(|e| format!("state: {e}"))?;
    let mut game = Game::new(saved.config)?;
    for (idx, action) in saved.log.iter().enumerate() {
        game.apply(action).map_err(|e| format!("log action {idx}: {e}"))?;
    }
    Ok(game)
}

#[pyfunction]
fn rules_version() -> u32 {
    RULES_VERSION
}

#[pyfunction]
fn new_game(config_json: &str) -> String {
    let mut config: Config = match serde_json::from_str(config_json) {
        Ok(c) => c,
        Err(e) => return err(format!("config: {e}")),
    };
    config.version = Some(RULES_VERSION);
    if let Err(e) = Game::new(config.clone()) {
        return err(e);
    }
    let saved = SavedGame {
        config,
        log: Vec::new(),
        receipt: None,
    };
    match serde_json::to_string(&saved) {
        Ok(s) => s,
        Err(e) => err(format!("serialize: {e}")),
    }
}

#[pyfunction]
fn run(state_json: &str, viewer: i32) -> String {
    match load_game(state_json) {
        Ok(game) => {
            let view = build_view(&game, viewer, true);
            json!({
                "view": view,
                "actor": game.current_actor(),
                "over": game.over,
                "winner": game.winner,
            })
            .to_string()
        }
        Err(e) => err(e),
    }
}

#[pyfunction]
fn batch(state_json: &str, actions_json: &str, seat: i32, preview: bool) -> String {
    let mut game = match load_game(state_json) {
        Ok(g) => g,
        Err(e) => return err(e),
    };
    if game.over {
        return err("game is over");
    }
    let actor = match game.current_actor() {
        Some(a) => a,
        None => return err("no current actor"),
    };
    if seat != -2 && seat != actor as i32 {
        return err("notYourTurn");
    }
    let actions: Vec<Value> = match serde_json::from_str(actions_json) {
        Ok(a) => a,
        Err(e) => return err(format!("actions: {e}")),
    };
    let start_actor = Some(actor);
    let mut handoff = false;
    let mut applied = 0usize;
    for (idx, action) in actions.iter().enumerate() {
        if handoff {
            return err("batchBoundary");
        }
        if game.over {
            return err("batchBoundary");
        }
        if let Err(e) = game.apply(action) {
            return err(format!("action {idx}: {e}"));
        }
        applied += 1;
        let now_actor = game.current_actor();
        if game.over || now_actor != start_actor {
            handoff = true;
            if idx + 1 < actions.len() {
                return err("batchBoundary");
            }
        }
    }
    let view = build_view(&game, seat, true);
    let result = json!({
        "view": view,
        "actor": game.current_actor(),
        "over": game.over,
        "winner": game.winner,
        "handoff": handoff,
        "applied": applied,
        "preview": preview,
    });
    result.to_string()
}

#[pyfunction]
fn ai_action(state_json: &str, seat: i32) -> String {
    let game = match load_game(state_json) {
        Ok(g) => g,
        Err(e) => return err(e),
    };
    let actor = match game.current_actor() {
        Some(a) => a,
        None => return err("no current actor"),
    };
    if seat >= 0 && seat != actor as i32 {
        return err("notYourTurn");
    }
    match game.ai_choose(actor) {
        Ok(action) => json!({"action": action}).to_string(),
        Err(e) => err(e),
    }
}

#[pyfunction]
fn ai_search(state_json: &str, seat: i32, sims: u32, seed: u64) -> String {
    let game = match load_game(state_json) {
        Ok(g) => g,
        Err(e) => return err(e),
    };
    let actor = match game.current_actor() {
        Some(a) => a,
        None => return err("no current actor"),
    };
    if seat >= 0 && seat != actor as i32 {
        return err("notYourTurn");
    }
    match crate::search::search(&game, actor, sims, seed) {
        Ok(result) => crate::search::root_stats_json(&result).to_string(),
        Err(e) => err(e),
    }
}

#[pyfunction]
fn ai_turn(state_json: &str, ai_seats_json: &str, max_actions: usize) -> String {
    let saved: SavedGame = match serde_json::from_str(state_json) {
        Ok(s) => s,
        Err(e) => return err(format!("state: {e}")),
    };
    let seats: Vec<usize> = match serde_json::from_str(ai_seats_json) {
        Ok(v) => v,
        Err(e) => return err(format!("ai_seats: {e}")),
    };
    let mut game = match Game::new(saved.config.clone()) {
        Ok(g) => g,
        Err(e) => return err(e),
    };
    for (idx, action) in saved.log.iter().enumerate() {
        if let Err(e) = game.apply(action) {
            return err(format!("log action {idx}: {e}"));
        }
    }
    let mut log = saved.log;
    let mut applied = 0usize;
    let mut ban_raise: Vec<usize> = Vec::new();
    let mut ban_place: Vec<usize> = Vec::new();
    while !game.over && applied < max_actions {
        let actor = match game.current_actor() {
            Some(a) => a,
            None => break,
        };
        if !seats.contains(&actor) {
            break;
        }
        let mut exclude: Vec<&str> = Vec::new();
        if ban_raise.contains(&actor) {
            exclude.push("raise_monument");
        }
        if ban_place.contains(&actor) {
            exclude.push("begin_place_craftsmen");
        }
        let action = match game.ai_choose_excluding(actor, &exclude) {
            Ok(a) => a,
            Err(e) => return err(e),
        };
        match action["type"].as_str() {
            Some("cancel_raise") => {
                if !ban_raise.contains(&actor) {
                    ban_raise.push(actor);
                }
            }
            Some("cancel_place_craftsmen") => {
                if !ban_place.contains(&actor) {
                    ban_place.push(actor);
                }
            }
            Some("end_turn") => {
                ban_raise.retain(|s| *s != actor);
                ban_place.retain(|s| *s != actor);
            }
            _ => {}
        }
        log.push(action.clone());
        game.apply_for_ai(&action);
        applied += 1;
    }
    let new_saved = SavedGame {
        config: saved.config,
        log,
        receipt: saved.receipt,
    };
    let state = match serde_json::to_string(&new_saved) {
        Ok(s) => s,
        Err(e) => return err(format!("serialize: {e}")),
    };
    json!({
        "state": state,
        "view": build_view(&game, -1, false),
        "actor": game.current_actor(),
        "over": game.over,
        "winner": game.winner,
        "applied": applied,
    })
    .to_string()
}

#[pyfunction]
fn replay(state_json: &str, _viewer: i32) -> String {
    let saved: SavedGame = match serde_json::from_str(state_json) {
        Ok(s) => s,
        Err(e) => return err(format!("state: {e}")),
    };
    let mut game = match Game::new(saved.config.clone()) {
        Ok(g) => g,
        Err(e) => return err(e),
    };
    let mut views = vec![build_view(&game, -1, false)];
    let mut step_views: Vec<Value> = Vec::new();
    let _ = &mut step_views;
    for (idx, action) in saved.log.iter().enumerate() {
        if let Err(e) = game.apply(action) {
            return err(format!("log action {idx}: {e}"));
        }
        views.push(build_view(&game, -1, false));
    }
    let rows = game.history_rows();
    json!({
        "views": views,
        "rows": rows,
        "last": saved.log.len(),
        "over": game.over,
        "winner": game.winner,
    })
    .to_string()
}

#[pymodule]
fn tgt_engine(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(rules_version, module)?)?;
    module.add_function(wrap_pyfunction!(new_game, module)?)?;
    module.add_function(wrap_pyfunction!(run, module)?)?;
    module.add_function(wrap_pyfunction!(batch, module)?)?;
    module.add_function(wrap_pyfunction!(ai_action, module)?)?;
    module.add_function(wrap_pyfunction!(ai_search, module)?)?;
    module.add_function(wrap_pyfunction!(ai_turn, module)?)?;
    module.add_function(wrap_pyfunction!(replay, module)?)?;
    Ok(())
}
