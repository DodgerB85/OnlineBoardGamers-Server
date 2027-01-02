use crate::action::Action;
use crate::state::{Config, State};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = rulesVersion)]
pub fn rules_version() -> u32 {
    crate::state::RULES_VERSION
}

#[wasm_bindgen(js_name = resolveConfig)]
pub fn resolve_config(config_json: &str) -> Result<String, JsValue> {
    let config: Config = serde_json::from_str(config_json)
        .map_err(|e| JsValue::from_str(&format!("config: {e}")))?;
    config
        .validate()
        .map_err(|e| JsValue::from_str(&format!("config: {e}")))?;
    serde_json::to_string(&config).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Thin JSON wrapper. The engine keeps all rules and state; JS only sends
/// actions from `options` and draws the returned view.
#[wasm_bindgen]
pub struct Game {
    state: State,
    viewer: Option<u8>,
}

#[wasm_bindgen]
impl Game {
    #[wasm_bindgen(constructor)]
    pub fn new(config_json: &str) -> Result<Game, JsValue> {
        let config: Config = serde_json::from_str(config_json)
            .map_err(|e| JsValue::from_str(&format!("config: {e}")))?;
        let state = State::new(config).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(Game {
            state,
            viewer: None,
        })
    }

    /// Restrict `options` and hands to one seat (`None` shows everything).
    pub fn seat(&mut self, player: Option<u8>) {
        self.viewer = player;
    }

    pub fn view(&self) -> String {
        self.state.view_json(self.viewer)
    }

    #[wasm_bindgen(js_name = sendAction)]
    pub fn send_action(&mut self, action_json: &str) -> Result<String, JsValue> {
        let action: Action = serde_json::from_str(action_json)
            .map_err(|e| JsValue::from_str(&format!("action: {e}")))?;
        self.state
            .apply(action)
            .map_err(|e| JsValue::from_str(&format!("illegal: {e}")))?;
        Ok(self.state.view_json(self.viewer))
    }
}

/// The policy net and its search, for AI seats played in the browser.
#[wasm_bindgen]
pub struct Ai {
    net: crate::net::Net,
}

#[wasm_bindgen]
impl Ai {
    /// `weights`: a policy weights file (`best.bin`).
    #[wasm_bindgen(constructor)]
    pub fn new(weights: &[u8]) -> Result<Ai, JsValue> {
        let net = crate::net::Net::from_bytes(weights).map_err(|e| JsValue::from_str(&e))?;
        Ok(Ai { net })
    }

    /// The action `seat` plays in the saved game (`config` plus its log of
    /// `[seat, action]`), searched with `sims` simulations. The search samples
    /// what `seat` cannot see, so the AI plays from its own information.
    /// `aggressive`: it also plays to pull the leader back (`search::AGGRESSIVE`).
    pub fn choose(
        &self,
        config_json: &str,
        log_json: &str,
        seat: u8,
        sims: u32,
        seed: u64,
        aggressive: bool,
    ) -> Result<String, JsValue> {
        use crate::search::{Params, Search, choose};
        let err = |e: String| JsValue::from_str(&e);
        let config: Config =
            serde_json::from_str(config_json).map_err(|e| err(format!("config: {e}")))?;
        let log: Vec<(u8, Action)> =
            serde_json::from_str(log_json).map_err(|e| err(format!("log: {e}")))?;
        let mut state = State::new(config).map_err(|e| err(e.to_string()))?;
        let mut seen = std::collections::HashSet::from([state.state_hash()]);
        for (who, action) in log {
            if who != state.decision.player {
                state.take_loyalty_choice(who);
            }
            state.apply(action).map_err(|e| err(format!("log: {e}")))?;
            seen.insert(state.state_hash());
        }
        if seat != state.decision.player && !state.take_loyalty_choice(seat) {
            return Err(err("notYourTurn".into()));
        }
        // The log may hold human gifts; the AI's own choices follow the AI rules.
        state.ai_rules = true;
        let legal = state.legal_actions();
        let action = if legal.len() == 1 {
            legal[0]
        } else {
            let params = Params::default();
            let mut search = Search::new(Some(&self.net), seed);
            search.rollout_mix = 0.3;
            search.gamma = params.gamma;
            search.standing_weight = if aggressive {
                crate::search::AGGRESSIVE
            } else {
                0.0
            };
            let (visits, _) = search.decide(&state, sims, &params);
            choose(&state, &visits, None, &seen)
        };
        serde_json::to_string(&action).map_err(|e| err(e.to_string()))
    }
}
