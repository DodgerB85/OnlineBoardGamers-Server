use crate::action::Action;
use crate::state::{Config, State};
use wasm_bindgen::prelude::*;

fn err(e: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&e.to_string())
}

#[wasm_bindgen(js_name = rulesVersion)]
pub fn rules_version() -> u32 {
    crate::state::RULES_VERSION
}

#[wasm_bindgen(js_name = resolveConfig)]
pub fn resolve_config(config_json: &str) -> Result<String, JsValue> {
    let config: Config = serde_json::from_str(config_json).map_err(err)?;
    config.validate().map_err(err)?;
    serde_json::to_string(&config).map_err(err)
}

/// Thin JSON wrapper: JS sends actions from `options` and draws the view.
#[wasm_bindgen]
pub struct Game {
    state: State,
    viewer: Option<u8>,
}

#[wasm_bindgen]
impl Game {
    #[wasm_bindgen(constructor)]
    pub fn new(config_json: &str) -> Result<Game, JsValue> {
        let config: Config = serde_json::from_str(config_json).map_err(err)?;
        let state = State::new(config).map_err(err)?;
        Ok(Game {
            state,
            viewer: None,
        })
    }

    /// Restrict the view to one seat (`None` shows the full state).
    pub fn seat(&mut self, player: Option<u8>) {
        self.viewer = player;
    }

    pub fn view(&self) -> String {
        serde_json::to_string(&self.state.view(self.viewer)).unwrap()
    }

    pub fn options(&self) -> String {
        serde_json::to_string(&self.state.legal_actions()).unwrap()
    }

    #[wasm_bindgen(js_name = sendAction)]
    pub fn send_action(&mut self, action_json: &str) -> Result<String, JsValue> {
        let action: Action = serde_json::from_str(action_json).map_err(err)?;
        self.state = self.state.apply(&action).map_err(err)?;
        Ok(self.view())
    }
}
