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

fn load_fast(state: &serde_json::Value) -> Result<Game, String> {
    let saved: SavedGame = serde_json::from_value(state.clone()).map_err(|e| format!("state: {e}"))?;
    let mut game = Game::new(saved.config)?;
    for action in &saved.log {
        game.apply_for_ai(action);
    }
    Ok(game)
}

fn parse_request(request: &str) -> Result<(Game, usize, f64, Option<f64>), String> {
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
    let game = load_fast(state_value)?;
    let actor = game.current_actor().ok_or_else(|| "no current actor".to_string())?;
    if actor != seat as usize {
        return Err("notYourTurn".into());
    }
    Ok((game, actor, alpha, time_budget_ms))
}

#[wasm_bindgen(js_name = rulesVersion)]
pub fn rules_version() -> u32 {
    RULES_VERSION
}

#[wasm_bindgen(js_name = TgtPolicy)]
pub struct TgtPolicy {
    net: RefCell<Option<Net>>,
    session: RefCell<search::SearchSession>,
    session_alpha: RefCell<Option<f64>>,
}

#[wasm_bindgen]
impl TgtPolicy {
    #[wasm_bindgen(constructor)]
    pub fn new() -> TgtPolicy {
        TgtPolicy {
            net: RefCell::new(None),
            session: RefCell::new(search::SearchSession::new()),
            session_alpha: RefCell::new(None),
        }
    }

    /// Optional trained policy/value weights. Without weights the policy uses
    /// the heuristic search path, so deployment never depends on a model file.
    pub fn load_weights(&self, bytes: &[u8]) -> Result<(), JsValue> {
        let net = Net::from_bytes(bytes).map_err(js_error)?;
        *self.net.borrow_mut() = Some(net);
        self.session.borrow_mut().reset();
        *self.session_alpha.borrow_mut() = None;
        Ok(())
    }

    pub fn clear_weights(&self) {
        *self.net.borrow_mut() = None;
        self.session.borrow_mut().reset();
        *self.session_alpha.borrow_mut() = None;
    }

    /// Search configuration helper kept for the worker protocol. Search v2
    /// always runs one shared tree, so the decision is a single split.
    pub fn plan(&self, _request: &str, seed: u64, sims: u32, _workers: u32) -> Result<String, JsValue> {
        let mut rng = crate::model::Rng::new(seed);
        let split_seed = rng.next_u64().to_string();
        Ok(serde_json::json!({
            "splits": [{"seed": split_seed, "sims": sims.max(1)}],
            "perSplitSims": sims.max(1),
        })
        .to_string())
    }

    fn run_search(
        &self,
        request: &str,
        seed: u64,
        sims: u32,
    ) -> Result<search::SearchOutput, JsValue> {
        let (game, seat, alpha, time_budget_ms) = parse_request(request).map_err(js_error)?;
        let net = self.net.borrow();
        if *self.session_alpha.borrow() != Some(alpha) {
            self.session.borrow_mut().reset();
            *self.session_alpha.borrow_mut() = Some(alpha);
        }
        let mut session = self.session.borrow_mut();
        search::search_full_session_timed(
            &mut session,
            &game,
            seat,
            sims.max(1),
            seed,
            net.as_ref(),
            alpha,
            time_budget_ms,
        )
        .map_err(js_error)
    }

    /// Full visit statistics (used by tests/diagnostics; the live worker uses
    /// `search_action` so it does not serialize every legal root action).
    pub fn search_split(
        &self,
        request: &str,
        split_seed: u64,
        sims: u32,
    ) -> Result<String, JsValue> {
        let output = self.run_search(request, split_seed, sims)?;
        Ok(search::output_stats_json(&output).to_string())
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

    pub fn combine(&self, results_json: &str) -> Result<String, JsValue> {
        let results: Vec<serde_json::Value> =
            serde_json::from_str(results_json).map_err(js_error)?;
        let mut combined: Vec<(serde_json::Value, u64, f64)> = Vec::new();
        for result in &results {
            let root = result
                .get("root")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            for entry in root {
                let action = match entry.get("action") {
                    Some(action) => action.clone(),
                    None => continue,
                };
                let visits = entry.get("visits").and_then(|v| v.as_u64()).unwrap_or(0);
                let q = entry.get("q").and_then(|v| v.as_f64()).unwrap_or(0.0);
                if let Some((_, sum_visits, sum_q)) =
                    combined.iter_mut().find(|(existing, _, _)| *existing == action)
                {
                    *sum_visits += visits;
                    *sum_q += q * visits as f64;
                } else {
                    combined.push((action, visits, q * visits as f64));
                }
            }
        }
        let mut best: Option<(serde_json::Value, u64, f64)> = None;
        for candidate in combined {
            let replace = match &best {
                None => true,
                Some((best_action, best_visits, best_q)) => {
                    candidate.1 > *best_visits
                        || (candidate.1 == *best_visits
                            && (candidate.2 > *best_q
                                || (candidate.2 == *best_q
                                    && candidate.0.to_string() < best_action.to_string())))
                }
            };
            if replace {
                best = Some(candidate);
            }
        }
        let action = best
            .map(|(action, _, _)| action)
            .ok_or_else(|| js_error("no search results"))?;
        Ok(action.to_string())
    }
}
