//! Native Python binding used by Django.
//!
//! A saved game is its `Config` plus an ordered log of `[seat, action]`
//! entries. Every call replays the log from the config.
// ponytail: full replay per request, cache a serialized State if late games get slow.

use pyo3::prelude::*;
use serde_json::{Value, json};

use crate::action::Action;
use crate::state::{Config, RULES_VERSION, State};

/// Seat number that exists in no game: hides every hand and option.
const SPECTATOR: u8 = 255;

#[pyfunction]
fn rules_version() -> u32 {
    RULES_VERSION
}

fn replay(config_json: &str, log_json: &str) -> Result<State, Value> {
    let config: Config =
        serde_json::from_str(config_json).map_err(|e| json!({"error": format!("config: {e}")}))?;
    config.validate().map_err(|e| json!({"error": e.to_string()}))?;
    let log: Vec<(u8, Action)> =
        serde_json::from_str(log_json).map_err(|e| json!({"error": format!("log: {e}")}))?;
    let mut state = State::new(config).map_err(|e| json!({"error": e.to_string()}))?;
    for (at, (seat, action)) in log.into_iter().enumerate() {
        if state.over {
            return Err(json!({"error": "gameOver", "at": at}));
        }
        if seat != state.decision.player {
            return Err(json!({"error": "notYourTurn", "at": at}));
        }
        state
            .apply(action)
            .map_err(|e| json!({"error": e.to_string(), "at": at}))?;
    }
    Ok(state)
}

/// The choice a departed seat makes: Done, else No, else the first option.
fn passive(state: &State) -> Option<Action> {
    let legal = state.legal_actions();
    [Action::Done, Action::No]
        .into_iter()
        .find(|a| legal.contains(a))
        .or_else(|| legal.first().copied())
}

/// Replay `log` and describe the result for `viewer` (negative = spectator).
/// Returns `{view, actor, over, winner, deck, passive}` or `{error, at?}`.
#[pyfunction]
fn run(config_json: &str, log_json: &str, viewer: i32) -> String {
    let state = match replay(config_json, log_json) {
        Ok(state) => state,
        Err(error) => return error.to_string(),
    };
    let seat = u8::try_from(viewer).unwrap_or(SPECTATOR);
    json!({
        "view": state.view(Some(seat)),
        "actor": state.decision.player,
        "over": state.over,
        "winner": state.winner,
        "deck": state.deck.len(),
        "passive": if state.over { None } else { passive(&state) },
    })
    .to_string()
}

#[pymodule]
fn ppf_engine(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(rules_version, module)?)?;
    module.add_function(wrap_pyfunction!(run, module)?)?;
    Ok(())
}
