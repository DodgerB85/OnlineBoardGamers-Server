use ppf_engine::{Action, Config, DecisionKind, State};

#[test]
fn public_api_plays_through_setup() {
    let mut state = State::new(Config {
        players: 3,
        seed: 123,
        ..Config::default()
    })
    .unwrap();

    while state.decision.kind == DecisionKind::SetupLoyalty {
        let action = state.legal_actions()[0];
        state.apply(action).unwrap();
    }

    assert_eq!(state.decision.kind, DecisionKind::Turn);
    assert_eq!(state.market_count(), 12);

    let action = state
        .legal_actions()
        .into_iter()
        .find(|a| matches!(a, Action::Purchase { col: 0, .. }))
        .expect("a free market card");
    state.apply(action).unwrap();

    let view = state.view(Some(state.current_player()));
    assert_eq!(view["v"], 1);
    assert!(view["players"].as_array().is_some());
    assert!(view["market"].as_array().is_some());
    assert!(state.view_json(None).contains("\"locations\""));
}

#[test]
fn optional_rule_config_is_camel_case() {
    let config: Config = serde_json::from_str(
        r#"{"players":3,"seed":7,"nationBuilding":true,"khyberKnives":true,"wazirs":true,"badal":true}"#,
    )
    .unwrap();
    assert!(config.nation_building && config.khyber_knives && config.wazirs && config.badal);
    let state = State::new(config).unwrap();
    assert!(
        state.nation_building && state.khyber_knives && state.wazirs_enabled && state.badal_enabled
    );
}
