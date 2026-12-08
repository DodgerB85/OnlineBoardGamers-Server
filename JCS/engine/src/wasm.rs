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

/// The browser holds only the server's view (never the full state, seed or hidden
/// cards) and uses it to highlight moves. The server applies the real action.
#[wasm_bindgen(js_name = legalActions)]
pub fn legal_actions(view_json: &str) -> Result<String, JsValue> {
    let view: State = serde_json::from_str(view_json).map_err(err)?;
    serde_json::to_string(&view.legal_actions()).map_err(err)
}

/// Binding transfers a seat could make from this view.
#[wasm_bindgen(js_name = legalTransfers)]
pub fn legal_transfers(view_json: &str, seat: u8) -> Result<String, JsValue> {
    let view: State = serde_json::from_str(view_json).map_err(err)?;
    serde_json::to_string(&view.legal_transfers(seat)).map_err(err)
}
