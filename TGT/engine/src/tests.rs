use crate::data::*;
use crate::model::*;

fn config(players: u8, seed: u64) -> Config {
    Config {
        players,
        seed,
        starting_options: vec![],
        map_tiles: None,
        version: Some(RULES_VERSION),
    }
}

fn base_game(players: u8) -> Game {
    Game::new(config(players, 42)).unwrap()
}

fn blank_player(colour: i8) -> Player {
    Player {
        colour,
        cows: 10,
        monuments: Vec::new(),
        craftsmen: Vec::new(),
        craftsmen_prices: [0; 8],
        god: vec![(NO_GOD, 0)],
        specialists: Vec::new(),
        techs: Vec::new(),
        max_vr10: 200,
    }
}

#[test]
fn vr_applies_god_specialist_and_candidate_rules() {
    let mut g = base_game(3);
    g.players = vec![blank_player(0), blank_player(1), blank_player(2)];
    g.players[0].god = vec![(OBATALA, 0)];
    g.players[0].specialists.push((SHAMAN, 0));
    assert_eq!(g.get_vr(0), 30);

    g.players[0].god = vec![(XANGO, 0)];
    g.players[0].specialists.clear();
    g.players[1].god = vec![(ALAJIRE, 0)];
    assert_eq!(g.get_vr(0), 23);
    assert_eq!(g.get_vr(1), 22);
    assert_eq!(g.get_vr(2), 25);

    // 42 raw VR recomputed to 40 when taking Xango (candidate)
    g.players[0].god = vec![(ALAJIRE, 0)];
    g.players[1].god = vec![(NO_GOD, 0)];
    g.players[1].specialists = vec![(SHAMAN, 0), (SHAMAN, 0)];
    g.players[1].techs = vec![
        (DIAMOND_CUTTER_TECH_A, 0),
        (DIAMOND_CUTTER_TECH_A, 0),
        (DIAMOND_CUTTER_TECH_A, 0),
        (IVORY_CARVER_TECH_A, 0),
        (POTTER_TECH_A, 0),
        (WOOD_CARVER_TECH_A, 0),
    ];
    assert_eq!(g.get_vr_with_candidate(1, true, NO_GOD), 42);
    assert_eq!(g.get_vr_with_candidate(1, true, XANGO), 40);
    // Gu makes each owned tech cost 1 VR.
    let mut gu_game = base_game(2);
    gu_game.players = vec![blank_player(0), blank_player(1)];
    gu_game.players[0].techs = vec![(DIAMOND_CUTTER_TECH_A, 0), (POTTER_TECH_A, 0)];
    assert_eq!(gu_game.get_vr_with_candidate(0, true, GU), 26);
}

#[test]
fn scoring_uses_monument_chart_and_yemoja_transfers() {
    let mut g = base_game(2);
    g.players = vec![blank_player(0), blank_player(1)];
    g.players[0].monuments.push((10, 4));
    assert_eq!(g.get_score(0), 13);

    g.players[1].god = vec![(YEMOJA, 0)];
    g.history = std::rc::Rc::new(vec![HistoryRow {
        kind: "raise_monument".into(),
        seat: 1,
        data: serde_json::json!({"monument": 10, "level": 3}),
        step: 1,
    }]);
    assert_eq!(g.get_score(0), 9);
    assert_eq!(g.get_score(1), 4);
}

#[test]
fn anyanwu_offers_only_level_one_and_two_monuments() {
    let mut g = base_game(2);
    g.players = vec![blank_player(0), blank_player(1)];
    g.players[0].monuments = vec![(10, 1), (11, 2), (12, 3)];
    g.available_gods = vec![ANYANWU];
    g.phase = PHASE_BUILD;
    g.turn = 1;
    g.turn_order = vec![0, 1];
    g.full_turn_order = vec![0, 1];
    g.new_turn_order = vec![-1, -1];
    let mut opts = g.legal_actions();
    let god_opt = opts
        .iter()
        .position(|o| o["type"] == "choose_god" && o["god"] == ANYANWU)
        .expect("Anyanwu should be selectable");
    g.apply(&opts.remove(god_opt)).unwrap();
    opts = g.legal_actions();
    let squares: Vec<i64> = opts
        .iter()
        .filter(|o| o["type"] == "choose_anyanwu_monument")
        .map(|o| o["square"].as_i64().unwrap())
        .collect();
    assert_eq!(squares, vec![10, 11]);
}

#[test]
fn random_playouts_finish_for_all_player_counts() {
    for players in 2..=5u8 {
        for seed in 1..=1u64 {
            let mut game = Game::new(config(players, seed)).unwrap();
            let mut rng = Rng::new(seed * 1000 + players as u64);
            let mut steps = 0usize;
            while !game.over && steps < 6000 {
                let opts = game.legal_actions();
                assert!(!opts.is_empty(), "stuck at step {steps} players {players} seed {seed}: {:?}", game.pending);
                let non_cancel: Vec<_> = opts
                    .iter()
                    .filter(|o| o["type"] != "cancel_raise" && o["type"] != "cancel_place_craftsmen")
                    .collect();
                let pool: Vec<_> = if non_cancel.is_empty() { opts.iter().collect() } else { non_cancel };
                let choice = pool[rng.range(pool.len())].clone();
                game.apply_for_ai(&choice);
                steps += 1;
            }
            assert!(game.over, "game did not finish players {players} seed {seed}");
        }
    }
}

#[test]
fn custom_setup_options_and_map_are_accepted() {
    // 2-player custom map with tile 0 and tile 1
    let map = vec![0, 0, 1, 0, 2, 1, 3, 3];
    let mut cfg = config(2, 11);
    cfg.map_tiles = Some(map.clone());
    cfg.starting_options = vec![
        serde_json::json!([90, 0, 1, 2, 3, 4, 5, 6, 7]),
        serde_json::json!([92, 4, 1, 2, 3, 2]),
    ];
    let g = Game::new(cfg).unwrap();
    assert_eq!(g.map_tiles, map);
    assert_eq!(g.available_gods.len(), 8);
    assert_eq!(g.spec_vr[0], 4);
}

#[test]
fn search_returns_legal_action_and_reports_root_visits() {
    let g = base_game(2);
    let actor = g.current_actor().unwrap();
    let result = crate::search::search(&g, actor, 8, 7).unwrap();
    assert!(g.legal_actions().contains(&result.action));
    assert_eq!(result.root.iter().map(|(_, visits, _)| *visits).sum::<u32>(), 8);
}

#[test]
fn price_plan_raises_prices_without_noop_loop() {
    let mut g = base_game(2);
    g.players = vec![blank_player(0), blank_player(1)];
    g.phase = PHASE_BUILD;
    g.turn = 1;
    g.turn_order = vec![0, 1];
    g.full_turn_order = vec![0, 1];
    g.new_turn_order = vec![-1, -1];
    g.players[0].craftsmen.push((0, WOOD_CARVER_TILE, 0));
    g.players[0].craftsmen_prices[0] = 1;
    g.pending = Pending::SetPrices {
        reason: PriceReason::StartOfTurn,
        staged: g.players[0].craftsmen_prices,
    };
    let first = crate::ai::price_plan_action(&g, 0).expect("price action");
    assert!(g.legal_actions().contains(&first));
    let searched = crate::search::search(&g, 0, 4, 7).unwrap();
    assert_eq!(searched.action, first);
    let mut applied = 0;
    while matches!(g.pending, Pending::SetPrices { .. }) {
        let action = crate::ai::price_plan_action(&g, 0).expect("price action");
        assert!(g.legal_actions().contains(&action), "legality failed: {action}");
        g.apply(&action).unwrap();
        applied += 1;
        assert!(applied <= 8, "price plan did not converge");
    }
    assert_eq!(g.players[0].craftsmen_prices[0], 3);
    assert_eq!(applied, 2);
}

#[test]
fn json_saved_round_trip_and_replay() {
    let opening = Game::new(config(2, 99)).unwrap();
    let action = opening.legal_actions()[0].clone();
    let saved = SavedGame {
        config: config(2, 99),
        log: vec![action],
        receipt: None,
    };
    let parsed: SavedGame = serde_json::from_str(&serde_json::to_string(&saved).unwrap()).unwrap();
    let mut game = Game::new(parsed.config.clone()).unwrap();
    for action in &parsed.log {
        game.apply(action).unwrap();
    }
    assert_eq!(game.players[0].monuments.len(), 1);
    assert_eq!(game.current_actor(), Some(1));
}
