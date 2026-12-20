//! Browser Wasm bindings for the TGT AI policy.
//!
//! The browser only runs AI search here; human moves stay server-validated.
use std::cell::RefCell;
use wasm_bindgen::prelude::*;

use crate::model::{Game, SavedGame, RULES_VERSION};
use crate::nn::Net;
use crate::search;

fn js_error(message: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&message.to_string())
}

fn load_fast(state: &serde_json::Value) -> Result<(Game, std::collections::HashSet<crate::state_hash::StateKey>), String> {
    let saved: SavedGame = serde_json::from_value(state.clone()).map_err(|e| format!("state: {e}"))?;
    let mut game = Game::new(saved.config)?;
    let mut seen = std::collections::HashSet::new();
    seen.insert(game.state_key());
    for action in &saved.log {
        game.apply_for_ai(action);
        seen.insert(game.state_key());
    }
    Ok((game, seen))
}

fn parse_request(request: &str) -> Result<(Game, usize, f64, Option<f64>, std::collections::HashSet<crate::state_hash::StateKey>), String> {
    let value: serde_json::Value = serde_json::from_str(request).map_err(|e| e.to_string())?;
    let seat = value
        .get("seat")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| "request has no seat".to_string())?;
    if seat < 0 {
        return Err("invalid seat".into());
    }
    let alpha = value.get("alpha").and_then(|v| v.as_f64()).unwrap_or(1.0);
    let time_budget_ms = value.get("timeBudgetMs").and_then(|v| v.as_f64());
    let state = value
        .get("state")
        .ok_or_else(|| "request has no state".to_string())?;
    // The page forwards the saved position as raw JSON text so a 64-bit seed
    // is not rounded by JavaScript's number parser.
    let parsed_state;
    let state_value = if let Some(raw) = state.as_str() {
        parsed_state = serde_json::from_str::<serde_json::Value>(raw)
            .map_err(|e| format!("state: {e}"))?;
        &parsed_state
    } else {
        state
    };
    let (game, seen) = load_fast(state_value)?;
    let actor = game.current_actor().ok_or_else(|| "no current actor".to_string())?;
    if actor != seat as usize {
        return Err("notYourTurn".into());
    }
    Ok((game, actor, alpha, time_budget_ms, seen))
}

#[wasm_bindgen(js_name = rulesVersion)]
pub fn rules_version() -> u32 {
    RULES_VERSION
}

#[wasm_bindgen(js_name = TgtPolicy)]
pub struct TgtPolicy {
    net: RefCell<Option<Net>>,
}

#[wasm_bindgen]
impl TgtPolicy {
    #[wasm_bindgen(constructor)]
    pub fn new() -> TgtPolicy {
        TgtPolicy {
            net: RefCell::new(None),
        }
    }

    /// Optional trained policy/value weights. Without weights the policy uses
    /// the heuristic search path, so deployment never depends on a model file.
    pub fn load_weights(&self, bytes: &[u8]) -> Result<(), JsValue> {
        let net = Net::from_bytes(bytes).map_err(js_error)?;
        *self.net.borrow_mut() = Some(net);
        Ok(())
    }

    pub fn clear_weights(&self) {
        *self.net.borrow_mut() = None;
    }

    fn run_search(
        &self,
        request: &str,
        seed: u64,
        sims: u32,
    ) -> Result<search::SearchOutput, JsValue> {
        let (game, seat, alpha, time_budget_ms, seen) = parse_request(request).map_err(js_error)?;
        let net = self.net.borrow();
        let mut session = search::SearchSession::new();
        let mut output = search::search_full_session_timed(
            &mut session,
            &game,
            seat,
            sims.max(1),
            seed,
            net.as_ref(),
            alpha,
            time_budget_ms,
        )
        .map_err(js_error)?;
        output.action = search::pick_non_cycling(&game, &output.root, &seen, output.action);
        Ok(output)
    }

    /// One decision from one shared search tree; returns only the action JSON.
    pub fn search_action(
        &self,
        request: &str,
        split_seed: u64,
        sims: u32,
    ) -> Result<String, JsValue> {
        let output = self.run_search(request, split_seed, sims)?;
        Ok(output.action.to_value().to_string())
    }


}
