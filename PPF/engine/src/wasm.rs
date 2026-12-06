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
