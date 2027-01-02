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
fn base_god_vr_table_matches_rules() {
    let g = base_game(2);
    // Anansi ("pay only 1 cattle per good bought") is VR 5.
    assert_eq!(crate::data::GODS_VR[ANANSI as usize], 5);
    assert_eq!(&crate::data::GODS_VR[..12], &[4, 4, 2, 4, 4, 7, 5, 3, 5, 2, 5, -2]);
    assert_eq!(g.god_vr[ANANSI as usize], 5);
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
    g.history = History::from_rows(vec![HistoryRow {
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
fn forced_build_state_keeps_end_turn_and_build_in_search_root() {
    use crate::action_codec::{KIND_BUILD_MONUMENT, KIND_END_TURN};
    let mut g = base_game(2);
    g.phase = PHASE_BUILD;
    g.turn = 1;
    g.turn_order = vec![0, 1];
    g.full_turn_order = vec![0, 1];
    g.new_turn_order = vec![-1, -1];
    g.pending = Pending::None;
    g.flags = TurnFlags::default();
    let options = g.legal_action_slots();
    assert!(options.iter().any(|o| o.kind == KIND_BUILD_MONUMENT));
    assert!(options.iter().any(|o| o.kind == KIND_END_TURN));
    let (_, root) = crate::search::search_slots(&g, 0, 8, 7).unwrap();
    assert_eq!(root.len(), options.len());
    assert!(root.iter().any(|(o, _, _)| o.kind == KIND_END_TURN));
    assert!(root.iter().any(|(o, _, _)| o.kind == KIND_BUILD_MONUMENT));
}

#[test]
fn pending_craftsmen_search_drops_noop_confirm() {
    use std::rc::Rc;
    let mut g = base_game(2);
    g.players = vec![blank_player(0), blank_player(1)];
    g.phase = PHASE_BUILD;
    g.turn = 1;
    g.turn_order = vec![0, 1];
    g.full_turn_order = vec![0, 1];
    g.new_turn_order = vec![-1, -1];
    g.players[0].craftsmen.push((0, WOOD_CARVER_TILE, 0));
    g.place_snapshot = Some(Rc::new(g.clone()));
    g.pending = Pending::PlaceCraftsmen;
    let legal = g.legal_action_slots();
    assert!(legal.iter().any(|o| o.kind == crate::action_codec::KIND_CONFIRM_PLACEMENTS));
    let (chosen, root) = crate::search::search_slots(&g, 0, 8, 11).unwrap();
    assert_eq!(root.len(), legal.len());
    assert!(root.iter().any(|(o, _, _)| o.kind == crate::action_codec::KIND_CONFIRM_PLACEMENTS));
    assert_ne!(chosen.kind, crate::action_codec::KIND_CONFIRM_PLACEMENTS);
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
fn uct_random_rollout_search_returns_legal_action_and_visits() {
    let g = base_game(2);
    let actor = g.current_actor().unwrap();
    let legal = g.legal_action_slots();
    let out = crate::search::search_uct(
        &g,
        actor,
        4,
        7,
        crate::search::DEFAULT_UCT_C,
    )
    .unwrap();
    assert!(legal.contains(&out.action));
    assert_eq!(out.root.len(), legal.len());
    assert_eq!(out.root.iter().map(|(_, visits, _)| *visits).sum::<u32>(), 4);
}

#[test]
fn judge_weights_round_trip_preserves_default_choice() {
    let g = base_game(2);
    let actor = g.current_actor().unwrap();
    let default = crate::ai::JudgeWeights::default();
    let loaded = crate::ai::JudgeWeights::from_vec(&default.to_vec()).unwrap();
    assert_eq!(
        g.ai_choose_slots_with(actor, &default).unwrap(),
        g.ai_choose_slots_with(actor, &loaded).unwrap()
    );
    let mut legacy = default.to_vec();
    legacy.truncate(legacy.len() - 2);
    assert!(crate::ai::JudgeWeights::from_vec(&legacy).is_ok());
    assert!(crate::ai::JudgeWeights::from_vec(&[0.0; 3]).is_err());
}

#[test]
fn judge_tuned_search_and_uct_return_legal_actions() {
    let g = base_game(2);
    let actor = g.current_actor().unwrap();
    let judge = crate::ai::JudgeWeights::default();
    let legal = g.legal_action_slots();
    let tuning = crate::search::SearchTuning {
        judge: Some(&judge),
        judge_leaf_mix: 0.25,
        judge_prior_mix: 0.25,
    };
    let mut session = crate::search::SearchSession::new();
    let out = crate::search::search_full_session_noisy_tuned(
        &mut session,
        &g,
        actor,
        4,
        7,
        None,
        0.0,
        None,
        0.0,
        0.0,
        tuning,
    )
    .unwrap();
    assert!(legal.contains(&out.action));
    let uct = crate::search::search_uct_with_judge(
        &g,
        actor,
        4,
        7,
        crate::search::DEFAULT_UCT_C,
        Some(&judge),
        4,
    )
    .unwrap();
    assert!(legal.contains(&uct.action));
}

#[test]
fn pricing_search_keeps_legal_choices_and_converges_without_noop_loop() {
    use crate::action_codec::{KIND_CONFIRM_PRICES, KIND_SET_PRICE};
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
        adjusted: [false; 8],
    };
    let options = g.legal_action_slots();
    assert!(options.iter().any(|o| o.kind == KIND_CONFIRM_PRICES));
    assert!(options
        .iter()
        .any(|o| o.kind == KIND_SET_PRICE && o.amount == 2));
    assert!(options
        .iter()
        .any(|o| o.kind == KIND_SET_PRICE && o.amount == 3));
    let three = options
        .iter()
        .copied()
        .find(|o| o.kind == KIND_SET_PRICE && o.amount == 3)
        .unwrap();
    g.apply_slots(&three).unwrap();
    let after = g.legal_action_slots();
    assert!(after.iter().all(|o| o.kind != KIND_SET_PRICE));
    assert!(after.iter().any(|o| o.kind == KIND_CONFIRM_PRICES));

    let mut applied = 0;
    while matches!(g.pending, Pending::SetPrices { .. }) {
        let (action, root) = crate::search::search_slots(&g, 0, 16, 7).unwrap();
        assert_eq!(root.len(), g.legal_action_slots().len());
        assert!(g.legal_action_slots().contains(&action));
        g.apply_slots(&action).unwrap();
        applied += 1;
        assert!(applied <= 4, "pricing did not converge");
    }
    assert_eq!(g.players[0].craftsmen_prices[0], 3);
}

#[test]
fn price_value_prefers_low_prices_early_and_high_prices_late() {
    let mut early = base_game(2);
    early.players = vec![blank_player(0), blank_player(1)];
    early.phase = PHASE_BUILD;
    early.turn = 1;
    early.turn_order = vec![0, 1];
    early.full_turn_order = vec![0, 1];
    early.new_turn_order = vec![-1, -1];
    early.players[0].craftsmen.push((0, WOOD_CARVER_TILE, 0));
    early.players[0].craftsmen_prices[0] = 2;
    early.players[1].cows = 8;
    let mut p1 = early.clone();
    p1.players[0].craftsmen_prices[0] = 1;
    let mut p2 = early.clone();
    p2.players[0].craftsmen_prices[0] = 2;
    let mut p3 = early.clone();
    p3.players[0].craftsmen_prices[0] = 3;
    let v1 = p1.evaluate_for(0);
    let v2 = p2.evaluate_for(0);
    let v3 = p3.evaluate_for(0);
    assert!(v2 > v1 && v2 > v3, "early prices: {v1} {v2} {v3}");

    let mut late = early.clone();
    late.turn = 9;
    late.players[1].monuments.push((10, 4));
    late.players[1].cows = 20;
    let mut l1 = late.clone();
    l1.players[0].craftsmen_prices[0] = 1;
    let mut l2 = late.clone();
    l2.players[0].craftsmen_prices[0] = 2;
    let mut l3 = late.clone();
    l3.players[0].craftsmen_prices[0] = 3;
    let lv1 = l1.evaluate_for(0);
    let lv2 = l2.evaluate_for(0);
    let lv3 = l3.evaluate_for(0);
    assert!(lv3 > lv1 && lv3 > lv2, "late prices: {lv1} {lv2} {lv3}");
}

#[test]
fn price_search_and_heuristic_pick_contextual_price() {
    let mut g = base_game(2);
    g.players = vec![blank_player(0), blank_player(1)];
    g.phase = PHASE_BUILD;
    g.turn = 1;
    g.turn_order = vec![0, 1];
    g.full_turn_order = vec![0, 1];
    g.new_turn_order = vec![-1, -1];
    g.players[0].craftsmen.push((0, WOOD_CARVER_TILE, 0));
    g.players[0].craftsmen_prices[0] = 1;
    g.players[1].cows = 8;
    g.pending = Pending::SetPrices {
        reason: PriceReason::StartOfTurn,
        staged: g.players[0].craftsmen_prices,
        adjusted: [false; 8],
    };
    let chose_price = |action: &serde_json::Value| {
        action
            .get("price")
            .and_then(|v| v.as_i64())
            .unwrap_or(0) as i32
    };
    let early_heur = g.ai_choose_slots(0).unwrap().to_value();
    assert_eq!(chose_price(&early_heur), 2, "{early_heur}");
    assert!(g.legal_actions().contains(&crate::search::search(&g, 0, 16, 7).unwrap().action));

    let mut secondary = g.clone();
    secondary.players[0].craftsmen.clear();
    secondary.players[0].craftsmen_prices = [0; 8];
    secondary
        .players[0]
        .craftsmen
        .push((0, SCULPTOR_TILE, 0));
    secondary.players[0].craftsmen_prices[SCULPTOR_TILE as usize] = 1;
    secondary.pending = Pending::SetPrices {
        reason: PriceReason::StartOfTurn,
        staged: secondary.players[0].craftsmen_prices,
        adjusted: [false; 8],
    };
    assert!(secondary.legal_actions().contains(&crate::search::search(&secondary, 0, 16, 7).unwrap().action));
    let sec_opts = secondary
        .ai_choose_slots(0)
        .unwrap()
        .to_value();
    assert_eq!(chose_price(&sec_opts), 0, "{sec_opts}");

    let mut late = g.clone();
    late.turn = 9;
    late.players[1].monuments.push((10, 4));
    late.players[1].cows = 20;
    late.pending = Pending::SetPrices {
        reason: PriceReason::StartOfTurn,
        staged: late.players[0].craftsmen_prices,
        adjusted: [false; 8],
    };
    let late_heur = late.ai_choose_slots(0).unwrap().to_value();
    assert_eq!(chose_price(&late_heur), 3, "{late_heur}");
    assert!(late.legal_actions().contains(&crate::search::search(&late, 0, 16, 7).unwrap().action));
}

#[test]
fn pricing_multi_tile_converges_to_confirm() {
    let mut g = base_game(2);
    g.players = vec![blank_player(0), blank_player(1)];
    g.phase = PHASE_BUILD;
    g.turn = 1;
    g.turn_order = vec![0, 1];
    g.full_turn_order = vec![0, 1];
    g.new_turn_order = vec![-1, -1];
    g.players[0].craftsmen.push((0, WOOD_CARVER_TILE, 0));
    g.players[0].craftsmen.push((20, SCULPTOR_TILE, 0));
    g.players[0].craftsmen_prices[WOOD_CARVER_TILE as usize] = 1;
    g.players[0].craftsmen_prices[SCULPTOR_TILE as usize] = 1;
    g.players[1].cows = 8;
    g.pending = Pending::SetPrices {
        reason: PriceReason::AfterCraftsmen,
        staged: g.players[0].craftsmen_prices,
        adjusted: [false; 8],
    };
    let mut steps = 0;
    while matches!(g.pending, Pending::SetPrices { .. }) {
        let action = crate::search::search(&g, 0, 16, 9).unwrap().action;
        let slots = crate::action_codec::encode_action_slots(&action).unwrap();
        assert!(g.legal_action_slots().contains(&slots));
        g.apply_slots(&slots).unwrap();
        steps += 1;
        assert!(steps <= 4, "multi-tile pricing did not converge");
    }
    assert!(steps >= 1);
    for tile in [WOOD_CARVER_TILE, SCULPTOR_TILE] {
        let price = g.players[0].craftsmen_prices[tile as usize];
        assert!((1..=3).contains(&price), "price {price} for tile {tile}");
    }
}

#[test]
fn feature_encoder_is_versioned_fixed_length_and_normalised() {
    use crate::features::{encode_features, FEATURE_VERSION, N_FEATURES};
    assert_eq!(FEATURE_VERSION, 1);
    assert_eq!(N_FEATURES, 655);
    for players in 2..=5u8 {
        let game = base_game(players);
        for actor in 0..players as usize {
            let first = encode_features(&game, actor);
            let second = encode_features(&game, actor);
            assert_eq!(first.len(), N_FEATURES);
            assert_eq!(first, second);
            assert!(first.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
        }
        assert_ne!(encode_features(&game, 0), encode_features(&game, 1));
    }
}

#[test]
fn action_slots_cover_all_kinds_and_reject_bad_actions() {
    use crate::action_codec::{
        encode_action_slots, kind_index, ACTION_KINDS, POLICY_PARAM_COUNT, PRICE_AMOUNT_OFFSET,
        PRICE_TILE_OFFSET,
    };
    use serde_json::json;
    let mut seen = std::collections::BTreeSet::new();
    for name in ACTION_KINDS {
        assert!(seen.insert(name), "duplicate kind {name}");
        let action = match name {
            "first_monument" | "build_monument" | "raise_monument"
            | "choose_anyanwu_monument" | "choose_offering_resource" | "place_resource" => {
                json!({"type": name, "square": 17})
            }
            "bid" | "bid_aja" | "use_herd" => json!({"type": name, "amount": 4}),
            "choose_god" => json!({"type": name, "god": 7}),
            "choose_spec" => json!({"type": name, "spec": 3}),
            "choose_offering_craftsman" => {
                json!({"type": name, "primary_sq": 42, "ekwensu_use": 2})
            }
            "choose_shaman_resource" => json!({"type": name, "resource": 7}),
            "place_craftsman" => {
                json!({"type": name, "tile": 3, "square": 200, "rotation": 1})
            }
            "place_water" => json!({"type": name, "square": 12, "rotation": 1}),
            "set_price" => json!({"type": name, "tile": 3, "price": 2}),
            _ => json!({"type": name}),
        };
        let slots = encode_action_slots(&action).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(slots.kind, kind_index(name).unwrap());
        assert_eq!(slots.kind_name(), name);
        assert!(slots.flat_indices().iter().all(|idx| *idx < POLICY_PARAM_COUNT));
    }
    let price = encode_action_slots(&json!({"type": "set_price", "tile": 3, "price": 2})).unwrap();
    assert_eq!(price.flat_indices()[1], PRICE_TILE_OFFSET + 3);
    assert_eq!(price.flat_indices()[7], PRICE_AMOUNT_OFFSET + 1);
    assert_eq!(seen.len(), 31);
    assert!(encode_action_slots(&json!({"type": "nope"})).is_err());
    assert!(encode_action_slots(&json!({"type": "place_craftsman", "tile": 3, "rotation": 0})).is_err());
    assert!(encode_action_slots(&json!({"type": "bid", "amount": 300})).is_err());
    assert!(encode_action_slots(&json!({"type": "choose_god", "god": 40})).is_err());
}

#[test]
fn legal_actions_have_unique_slots_and_valid_features_in_play() {
    use crate::action_codec::{encode_action_slots, POLICY_PARAM_COUNT};
    use crate::features::{encode_features, N_FEATURES};
    use std::collections::BTreeSet;
    for players in [2u8, 4] {
        let mut game = Game::new(config(players, 77)).unwrap();
        let mut rng = Rng::new(9000 + players as u64);
        for step in 0..90 {
            if game.over {
                break;
            }
            let actor = game.current_actor().unwrap();
            let vector = encode_features(&game, actor);
            assert_eq!(vector.len(), N_FEATURES);
            assert!(vector.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
            let opts = game.legal_actions();
            let mut slots_seen = BTreeSet::new();
            for option in &opts {
                let slots = encode_action_slots(option).unwrap_or_else(|e| {
                    panic!("step {step} option {option}: {e}")
                });
                assert!(slots.flat_indices().iter().all(|idx| *idx < POLICY_PARAM_COUNT));
                assert!(
                    slots_seen.insert(slots.flat_indices()),
                    "duplicate slots at step {step}: {option}"
                );
            }
            let non_cancel: Vec<_> = opts
                .iter()
                .filter(|o| o["type"] != "cancel_raise" && o["type"] != "cancel_place_craftsmen")
                .collect();
            let pool: Vec<_> = if non_cancel.is_empty() {
                opts.iter().collect()
            } else {
                non_cancel
            };
            let choice = pool[rng.range(pool.len())].clone();
            game.apply_for_ai(&choice);
        }
    }
}

mod old_geo {
    use super::*;

    pub fn dedupe(v: &mut Vec<usize>) {
        let mut out = Vec::with_capacity(v.len());
        for x in v.drain(..) {
            if !out.contains(&x) { out.push(x); }
        }
        *v = out;
    }
    pub fn is_in_layers(layers: &[Vec<usize>], item: &usize) -> bool {
        layers.iter().any(|l| l.contains(item))
    }
    pub fn flatten(layers: &[Vec<usize>]) -> Vec<usize> {
        let mut out = Vec::new();
        for l in layers { out.extend(l.iter().copied()); }
        out
    }
    pub fn expand_connected(g: &Game, index: usize, valid: &[i8]) -> Vec<usize> {
        let c = g.coords.get(index).copied().unwrap_or(OOB_SQ);
        if !valid.contains(&c) { return Vec::new(); }
        let mut res = vec![index];
        let mut to_explo = vec![index];
        while !to_explo.is_empty() {
            let mut new_squares = Vec::new();
            for sq in &to_explo {
                for n in g.neighbours(*sq, false, false) {
                    let nc = g.coords.get(n).copied().unwrap_or(OOB_SQ);
                    if valid.contains(&nc) && !res.contains(&n) && !new_squares.contains(&n) { new_squares.push(n); }
                }
            }
            res.extend(new_squares.iter().copied());
            to_explo = new_squares;
        }
        res
    }
    pub fn expand_water(g: &Game, index: usize) -> Vec<usize> {
        let c = g.coords.get(index).copied().unwrap_or(OOB_SQ);
        if c != WATER_SQ { return Vec::new(); }
        expand_connected(g, index, &[WATER_SQ])
    }
    pub fn squares_in_range_layers(g: &Game, actor: usize, zone: &[usize], range: i32) -> Vec<Vec<usize>> {
        let mut res = Vec::new();
        let mut layer0 = zone.to_vec();
        dedupe(&mut layer0);
        res.push(layer0.clone());
        let mut to_explo = layer0;
        let simbi = g.has_god(actor, SIMBI);
        let mut remaining = range;
        while remaining > 0 {
            let mut this_range = Vec::new();
            for sq in &to_explo {
                for n in g.neighbours(*sq, true, false) {
                    if !is_in_layers(&res, &n) { this_range.push(n); }
                }
            }
            let mut water_sqs = Vec::new();
            for sq in &this_range {
                if g.coords[*sq] == WATER_SQ && !water_sqs.contains(sq) {
                    water_sqs.extend(expand_water(g, *sq));
                }
            }
            if simbi {
                let mut simbi_sqs = Vec::new();
                let snapshot = this_range.clone();
                for sq in snapshot {
                    let c = g.coords[sq];
                    if VALID_SIMBI_SQS.contains(&c) && !simbi_sqs.contains(&sq) {
                        simbi_sqs.extend(expand_connected(g, sq, &VALID_SIMBI_SQS));
                    }
                }
                this_range.extend(simbi_sqs);
            }
            this_range.extend(water_sqs);
            dedupe(&mut this_range);
            to_explo = this_range.clone();
            res.push(this_range);
            remaining -= 1;
        }
        res
    }
    pub fn squares_and_hubs(g: &Game, actor: usize, zone: &[usize], range: i32) -> (Vec<usize>, Vec<usize>) {
        let mut res = zone.to_vec();
        let mut to_explo = zone.to_vec();
        let mut already_found = zone.to_vec();
        let mut found_hubs = Vec::new();
        let simbi = g.has_god(actor, SIMBI);
        let mut remaining = range;
        while remaining > 0 {
            let mut this_range = Vec::new();
            for sq in &to_explo {
                for n in g.neighbours(*sq, true, false) {
                    if !already_found.contains(&n) { this_range.push(n); }
                }
            }
            let mut water_sqs = Vec::new();
            for sq in &this_range {
                if g.coords[*sq] == WATER_SQ && !water_sqs.contains(sq) {
                    water_sqs.extend(expand_water(g, *sq));
                }
            }
            if simbi {
                let mut simbi_sqs = Vec::new();
                let snapshot = this_range.clone();
                for sq in snapshot {
                    let c = g.coords[sq];
                    if VALID_SIMBI_SQS.contains(&c) && !simbi_sqs.contains(&sq) {
                        simbi_sqs.extend(expand_connected(g, sq, &VALID_SIMBI_SQS));
                    }
                }
                this_range.extend(simbi_sqs);
            }
            this_range.extend(water_sqs);
            dedupe(&mut this_range);
            already_found.extend(this_range.iter().copied());
            for i in (0..this_range.len()).rev() {
                if g.is_hub(this_range[i]) {
                    found_hubs.push(this_range[i]);
                    this_range.remove(i);
                }
            }
            to_explo = this_range.clone();
            res.extend(this_range);
            remaining -= 1;
        }
        res.extend(found_hubs.iter().copied());
        (res, found_hubs)
    }
    pub fn all_or_any(g: &Game, actor: usize, zone: &[usize], range: i32) -> Vec<Vec<usize>> {
        let mut to_explo = zone.to_vec();
        let mut res = Vec::new();
        let mut found_hubs = Vec::new();
        let mut found_squares_flat = Vec::new();
        let mut guard = 0;
        while !to_explo.is_empty() && guard < 100 {
            guard += 1;
            let (mut new_squares, mut new_hubs) = squares_and_hubs(g, actor, &to_explo, range);
            new_squares.retain(|sq| !found_squares_flat.contains(sq));
            new_hubs.retain(|h| !found_hubs.contains(h));
            to_explo = new_hubs.clone();
            found_hubs.extend(new_hubs.iter().copied());
            found_squares_flat.extend(new_squares.iter().copied());
            res.push(new_squares);
        }
        res
    }
}

#[test]
fn optimized_geometry_matches_original_order() {
    for players in [2u8, 4] {
        let mut game = Game::new(config(players, 99)).unwrap();
        let mut rng = Rng::new(500 + players as u64);
        for step in 0..120 {
            if game.over { break; }
            let actor = game.current_actor().unwrap();
            for sq in [0usize, 50, 120, 250] {
                let zone = [sq];
                let new_layers = game.squares_in_range_layers(actor, &zone, 3);
                let old_layers = old_geo::squares_in_range_layers(&game, actor, &zone, 3);
                assert_eq!(new_layers, old_layers, "layers players={players} step={step} sq={sq}");
                let new_any = game.all_or_any_squares_using_hubs(actor, &zone, 3);
                let old_any = old_geo::all_or_any(&game, actor, &zone, 3);
                assert_eq!(new_any, old_any, "all_or_any players={players} step={step} sq={sq}");
                let new_flat = game.squares_in_range(actor, &zone, 3);
                let old_flat = old_geo::flatten(&old_layers);
                assert_eq!(new_flat, old_flat, "flat players={players} step={step} sq={sq}");
            }
            if let Pending::Raise(ctx) = &game.pending {
                let sq = game
                    .players
                    .iter()
                    .flat_map(|p| p.monuments.iter())
                    .find(|(s, _)| *s == ctx.target_sq)
                    .map(|(s, _)| *s)
                    .unwrap_or(0) as usize;
                let allowed = game.allowed_sqs_for_mon_raise(actor, ctx);
                let new_possible = game.possible_craftsmen_to_raise(actor, &[sq], 3, ctx);
                let old_layers = old_geo::all_or_any(&game, actor, &[sq], 3);
                let mut old_possible: Vec<(i16, i16)> = Vec::new();
                for (layer_idx, layer) in old_layers.iter().enumerate() {
                    for sq2 in layer {
                        if allowed.contains(&game.coords[*sq2]) {
                            if let Some(data) = game.get_craftsman_data_from_any_sq(*sq2) {
                                if !old_possible.iter().any(|(idx, _)| *idx == data.0) {
                                    old_possible.push((data.0, layer_idx as i16));
                                }
                            }
                        }
                    }
                }
                assert_eq!(new_possible, old_possible, "possible players={players} step={step}");
            }
            let opts = game.legal_action_slots();
            if opts.is_empty() { break; }
            let non_cancel: Vec<_> = opts.iter().filter(|o| !o.is_cancel()).copied().collect();
            let pool = if non_cancel.is_empty() { &opts } else { &non_cancel };
            let choice = pool[rng.range(pool.len())];
            game.apply_slots_for_ai(&choice);
        }
    }
}

#[test]
fn nn_round_trip_and_forward_shapes() {
    use crate::action_codec::POLICY_PARAM_COUNT;
    use crate::features::N_FEATURES;
    use crate::nn::Net;
    let net = Net::new_random(N_FEATURES, 8, 4, POLICY_PARAM_COUNT, 7);
    let bytes = net.to_bytes().unwrap();
    let loaded = Net::from_bytes(&bytes).unwrap();
    assert_eq!(loaded.features, N_FEATURES);
    assert_eq!(loaded.hidden1, 8);
    assert_eq!(loaded.hidden2, 4);
    let features = vec![0.1f32; N_FEATURES];
    let (policy_a, value_a) = net.forward(&features);
    let (policy_b, value_b) = loaded.forward(&features);
    assert_eq!(policy_a, policy_b);
    assert_eq!(value_a.0, value_b.0);
    assert_eq!(policy_a.len(), POLICY_PARAM_COUNT);
    assert!(value_a.0.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
    assert!(bytes.len() > 32);
}

#[test]
fn sample_root_action_uses_visits_and_temperature() {
    use crate::model::{Config, Game, Rng};
    use crate::search::sample_root_action;
    let game = Game::new(Config {
        players: 2,
        seed: 123,
        starting_options: Vec::new(),
        map_tiles: None,
        version: None,
    })
    .unwrap();
    let options = game.legal_action_slots();
    assert!(options.len() >= 2);
    let a = options[0];
    let b = options[1];
    let root = vec![(a, 3, 0.0), (b, 1, 0.0)];
    assert_eq!(sample_root_action(&root, &mut Rng::new(9), 0.0), Some(a));
    assert_eq!(sample_root_action(&root, &mut Rng::new(9), 0.01), Some(a));
    let mut rng = Rng::new(5);
    let mut saw_a = false;
    let mut saw_b = false;
    for _ in 0..200 {
        match sample_root_action(&root, &mut rng, 1.0) {
            Some(action) if action == a => saw_a = true,
            Some(action) if action == b => saw_b = true,
            other => panic!("unexpected sampled action: {other:?}"),
        }
    }
    assert!(saw_a && saw_b, "temperature sampling should reach both actions");
    assert_eq!(sample_root_action(&[], &mut rng, 1.0), None);
}

#[test]
fn replay_round_trip_and_terminal_targets() {
    use crate::action_codec::ActionSlots;
    use crate::features_v3::encode_features;
    use crate::replay::{
        open_reader, relative_values, terminal_value_target, write_replay_header,
        write_sample, ReplayReader, ReplaySample, VALUE_OUT,
    };
    let game = base_game(2);
    let actor = game.current_actor().unwrap();
    let slots = game.legal_action_slots()[0];
    let price_slots = crate::action_codec::encode_action_slots(
        &serde_json::json!({"type": "set_price", "tile": 3, "price": 2}),
    )
    .unwrap();
    let sample = ReplaySample {
        game_index: 17,
        actor: actor as u8,
        players: 2,
        actions: vec![slots, price_slots],
        policy_target: vec![0.75, 0.25],
        features: encode_features(&game, actor),
        search_value: [0.25; VALUE_OUT],
        value_target: [-0.5, 0.5, 0.0, 0.0, 0.0],
    };
    let mut bytes = Vec::new();
    write_replay_header(&mut bytes).unwrap();
    write_sample(&mut bytes, &sample).unwrap();
    let mut reader = ReplayReader::new(bytes.as_slice()).unwrap();
    let read = reader.read_sample().unwrap().unwrap();
    assert_eq!(read.game_index, 17);
    assert_eq!(read.actor, actor as u8);
    assert_eq!(read.players, 2);
    assert_eq!(read.actions, vec![slots, price_slots]);
    assert_eq!(read.policy_target, vec![0.75, 0.25]);
    assert_eq!(read.features, sample.features);
    assert_eq!(read.search_value, sample.search_value);
    assert_eq!(read.value_target, sample.value_target);
    assert!(reader.read_sample().unwrap().is_none());

    let absolute = terminal_value_target(&game);
    assert_eq!(absolute.len(), 2);
    assert!(absolute.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
    let relative = relative_values(actor, 2, &absolute);
    assert_eq!(relative[0], absolute[actor]);
    assert_eq!(relative[1], absolute[(actor + 1) % 2]);

    // Smoke-test disk reader helper too.
    let path = std::env::temp_dir().join(format!("tgt_replay_unit_{}.bin", std::process::id()));
    std::fs::write(&path, &bytes).unwrap();
    let mut file_reader = open_reader(&path).unwrap();
    assert!(file_reader.read_sample().unwrap().is_some());
    let _ = std::fs::remove_file(&path);
    let _ = ActionSlots::empty();
}

#[test]
fn pure_net_search_uses_net_leaf_values_without_heuristic_blend() {
    use crate::action_codec::POLICY_PARAM_COUNT;
    use crate::features::N_FEATURES;
    use crate::nn::Net;
    let g = base_game(2);
    let actor = g.current_actor().unwrap();
    let mut net = Net::new_v4(N_FEATURES, 16, 8, 12, 10, POLICY_PARAM_COUNT, 37);
    net.wv.fill(0.0);
    net.bv.fill(0.0);
    let out = crate::search::search_full(&g, actor, 8, 13, Some(&net), 1.0).unwrap();
    assert!(g.legal_actions().contains(&out.action.to_value()));
    for offset in 0..g.players.len().min(5) {
        assert!(out.root_value[offset].abs() < 1e-6, "{:?}", out.root_value);
    }
}

#[test]
fn search_with_network_and_alpha_returns_legal_actions() {
    use crate::action_codec::POLICY_PARAM_COUNT;
    use crate::features::N_FEATURES;
    use crate::nn::Net;
    let net = Net::new_random(N_FEATURES, 8, 4, POLICY_PARAM_COUNT, 13);
    for alpha in [0.35, 1.0] {
        let game = base_game(2);
        let actor = game.current_actor().unwrap();
        let out = crate::search::search_full(&game, actor, 8, 11, Some(&net), alpha).unwrap();
        assert!(game.legal_action_slots().contains(&out.action));
        assert!(out.root_value.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
    }
}

#[test]
fn search_handles_pricing_with_network_branch() {
    use crate::action_codec::POLICY_PARAM_COUNT;
    use crate::features::N_FEATURES;
    use crate::nn::Net;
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
        reason: PriceReason::AfterCraftsmen,
        staged: g.players[0].craftsmen_prices,
        adjusted: [false; 8],
    };
    let net = Net::new_random(N_FEATURES, 32, 16, POLICY_PARAM_COUNT, 19);
    let out = crate::search::search_full(&g, 0, 8, 5, Some(&net), 0.85).unwrap();
    assert!(g.legal_action_slots().contains(&out.action));
    assert_eq!(out.root.iter().map(|(_, visits, _)| *visits).sum::<u32>(), 8);
    assert!(out.root.iter().all(|(_, _, q)| q.is_finite()));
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

#[test]
fn state_hash_tracks_rules_state_and_pricing_session() {
    use crate::model::{History, HistoryRow, Pending, PriceReason};
    let g = base_game(2);
    let same = g.clone();
    assert_eq!(g.state_key(), same.state_key());
    let mut changed = g.clone();
    changed.turn += 1;
    assert_ne!(g.state_key(), changed.state_key());
    let mut pricing = base_game(2);
    pricing.players = vec![blank_player(0), blank_player(1)];
    pricing.phase = PHASE_BUILD;
    pricing.turn = 1;
    pricing.turn_order = vec![0, 1];
    pricing.full_turn_order = vec![0, 1];
    pricing.new_turn_order = vec![-1, -1];
    pricing.pending = Pending::SetPrices {
        reason: PriceReason::StartOfTurn,
        staged: pricing.players[0].craftsmen_prices,
        adjusted: [false; 8],
    };
    let key = pricing.state_key();
    pricing.players[0].craftsmen_prices[0] = 2;
    if let Pending::SetPrices { staged, .. } = &mut pricing.pending {
        staged[0] = 2;
    }
    assert_ne!(key, pricing.state_key());
    let mut hist = History::from_rows(vec![HistoryRow {
        kind: "new_turn".into(),
        seat: -1,
        data: serde_json::json!({"turn": 1}),
        step: 4,
    }]);
    let before = hist.chain_key();
    hist.push(HistoryRow {
        kind: "bid".into(),
        seat: 0,
        data: serde_json::json!({"amount": 2}),
        step: 5,
    });
    assert_ne!(before, hist.chain_key());
}

#[test]
fn search_root_exposes_every_legal_action_without_caps() {
    use std::rc::Rc;
    let mut g = base_game(4);
    g.players = (0..4).map(blank_player).collect();
    g.phase = PHASE_BUILD;
    g.turn = 1;
    g.turn_order = vec![0, 1, 2, 3];
    g.full_turn_order = vec![0, 1, 2, 3];
    g.new_turn_order = vec![-1; 4];
    g.place_snapshot = Some(Rc::new(g.clone()));
    g.pending = crate::model::Pending::PlaceCraftsmen;
    let legal = g.legal_action_slots();
    assert!(legal.len() > 48, "expected large placement list, got {}", legal.len());
    let out = crate::search::search_full(&g, 0, 8, 17, None, 0.0).unwrap();
    assert_eq!(out.root.len(), legal.len());
    assert!(legal.contains(&out.action));
    let root_actions: std::collections::BTreeSet<_> =
        out.root.iter().map(|(a, _, _)| format!("{:?}", a)).collect();
    assert_eq!(root_actions.len(), legal.len());
    assert_eq!(out.root.iter().map(|(_, visits, _)| *visits).sum::<u32>(), 8);
}

#[test]
fn features_v3_exposes_monument_sites_and_distances() {
    use crate::data::OOB_SQ;
    use crate::features_v3::{self, CELL_FEATURES, GLOBAL_FEATURES};
    let mut game = base_game(2);
    let actor = game.current_actor().unwrap();
    let first_site = game.get_spaces_for_monument(game.has_nomads(actor), false)[0];
    game.players[actor].monuments.push((first_site as i16, 1));
    let spaces = game.get_spaces_for_monument(game.has_nomads(actor), false);
    let feats = features_v3::encode_features(&game, actor);
    let mut cells = 0usize;
    for (sq, base) in game.base_coords.iter().enumerate() {
        if *base == OOB_SQ {
            continue;
        }
        let off = GLOBAL_FEATURES + cells * CELL_FEATURES;
        assert_eq!(
            feats[off + 31] > 0.5,
            spaces.contains(&sq),
            "new-monument flag mismatch at square {sq}"
        );
        if sq == first_site {
            assert_eq!(feats[off + 32], 0.0, "own-monument distance at monument");
            assert_eq!(feats[off + 33], 0.0, "any-monument distance at monument");
        }
        cells += 1;
    }
    assert_eq!(feats.len(), GLOBAL_FEATURES + cells * CELL_FEATURES);
    let actor_count_feature = feats[GLOBAL_FEATURES - 5];
    let expected = (spaces.len() as f32 / 64.0).clamp(0.0, 1.0);
    assert_eq!(actor_count_feature, expected);
}

#[test]
fn stall_escape_avoids_seen_board_states() {
    let game = base_game(2);
    let actor = game.current_actor().unwrap();
    let mut seen = std::collections::HashSet::new();
    seen.insert(game.board_key());
    let action = crate::search::choose_stall_escape(&game, actor, &seen)
        .expect("a progress-making legal action should exist");
    let mut next = game.clone();
    next.apply_slots_for_ai(&action);
    assert!(!seen.contains(&next.board_key()));
}


#[test]
fn search_session_reuses_and_resets_tree() {
    let game = base_game(2);
    let actor = game.current_actor().unwrap();
    let mut session = crate::search::SearchSession::new();
    let first = crate::search::search_full_session(&mut session, &game, actor, 8, 11, None, 0.0).unwrap();
    assert!(game.legal_action_slots().contains(&first.action));
    assert_eq!(first.root.iter().map(|(_, visits, _)| *visits).sum::<u32>(), 8);
    let nodes_before = session.node_count();
    assert!(nodes_before > 1);
    let mut next = game.clone();
    next.apply_slots_for_ai(&first.action);
    let next_actor = next.current_actor().unwrap();
    assert!(session.advance(&first.action, next.state_key()));
    let reused = crate::search::search_full_session(
        &mut session,
        &next,
        next_actor,
        8,
        12,
        None,
        0.0,
    )
    .unwrap();
    assert!(
        reused.root.iter().map(|(_, visits, _)| *visits).sum::<u32>() > 8,
        "re-rooted tree should retain earlier visits"
    );
    assert!(session.node_count() >= nodes_before);
    let stale = crate::search::search_full_session(&mut session, &game, actor, 8, 13, None, 0.0).unwrap();
    assert_eq!(stale.root.iter().map(|(_, visits, _)| *visits).sum::<u32>(), 8);
}

#[test]
fn nn_v3_branched_round_trip_and_forward_parity() {
    use crate::action_codec::POLICY_PARAM_COUNT;
    use crate::features::N_FEATURES;
    use crate::nn::Net;
    let net = Net::new_branched(N_FEATURES, 16, 8, 12, 10, POLICY_PARAM_COUNT, 23);
    let bytes = net.to_bytes().unwrap();
    let loaded = Net::from_bytes(&bytes).unwrap();
    assert_eq!(loaded.policy_hidden, 12);
    assert_eq!(loaded.value_hidden, 10);
    assert_eq!(loaded.parameter_count(), net.parameter_count());
    let features = vec![0.1f32; N_FEATURES];
    let (policy_a, value_a) = net.forward(&features);
    let (policy_b, value_b) = loaded.forward(&features);
    assert_eq!(policy_a, policy_b);
    assert_eq!(value_a.0, value_b.0);
}

#[test]
fn progress_key_tracks_structural_progress_not_cows_or_passes() {
    let g = base_game(2);
    let mut richer = g.clone();
    richer.players[0].cows += 12;
    assert_eq!(g.progress_key(), richer.progress_key());
    let mut built = g.clone();
    built.players[0].monuments.push((12, 1));
    assert_ne!(g.progress_key(), built.progress_key());
}

#[test]
fn search_time_budget_runs_at_least_one_simulation_and_returns_legal() {
    let g = base_game(2);
    let actor = g.current_actor().unwrap();
    let mut session = crate::search::SearchSession::new();
    let out = crate::search::search_full_session_timed(
        &mut session,
        &g,
        actor,
        64,
        5,
        None,
        0.0,
        Some(0.0),
    )
    .unwrap();
    assert!(g.legal_actions().contains(&out.action.to_value()));
    assert!(out.root.iter().map(|(_, visits, _)| *visits).sum::<u32>() >= 1);
}

#[test]
fn pricing_branch_uses_full_features_without_global_mask() {
    use crate::action_codec::{KIND_SET_PRICE, POLICY_PARAM_COUNT};
    use crate::features::N_FEATURES;
    use crate::nn::Net;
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
        adjusted: [false; 8],
    };
    let actions = g.legal_action_slots();
    assert!(actions.iter().any(|a| a.kind == KIND_SET_PRICE));
    let net = Net::new_v4(N_FEATURES, 16, 8, 12, 10, POLICY_PARAM_COUNT, 31);
    let mut features = vec![0.1f32; N_FEATURES];
    let mut scratch = net.scratch();
    let a = net.action_logits_into(&features, &actions, &mut scratch);
    features[150] += 1.0;
    let b = net.action_logits_into(&features, &actions, &mut scratch);
    assert!(a.iter().zip(b.iter()).any(|(x, y)| (x - y).abs() > 1e-6));
}

#[test]
fn nn_v4_interactions_and_value_trunk_round_trip() {
    use crate::action_codec::POLICY_PARAM_COUNT;
    use crate::features::N_FEATURES;
    use crate::nn::Net;
    let mut net = Net::new_v4(N_FEATURES, 16, 8, 12, 10, POLICY_PARAM_COUNT, 29);
    for (index, value) in net.interactions.iter_mut().enumerate() {
        *value = ((index % 17) as f32 - 8.0) * 0.01;
    }
    let bytes = net.to_bytes().unwrap();
    let loaded = Net::from_bytes(&bytes).unwrap();
    assert!(loaded.is_v4());
    assert_eq!(loaded.interactions.len(), crate::action_codec::POLICY_INTERACTION_PARAMS);
    assert_eq!(loaded.val_torso_w1, net.val_torso_w1);
    let features = vec![0.1f32; N_FEATURES];
    let (policy_a, value_a) = net.forward(&features);
    let (policy_b, value_b) = loaded.forward(&features);
    assert_eq!(policy_a, policy_b);
    assert_eq!(value_a.0, value_b.0);
    let game = base_game(2);
    let _actor = game.current_actor().unwrap();
    let actions = game.legal_action_slots();
    let mut scratch_a = net.scratch();
    let mut scratch_b = loaded.scratch();
    let logits_a = net.action_logits_into(&features, &actions, &mut scratch_a);
    let logits_b = loaded.action_logits_into(&features, &actions, &mut scratch_b);
    assert_eq!(logits_a, logits_b);
}


#[test]
fn features_v3_and_graph_net_round_trip() {
    use crate::action_codec::POLICY_PARAM_COUNT;
    use crate::features_v3::{self, CELL_FEATURES, GLOBAL_FEATURES};
    use crate::graph_net::GraphNet;
    use crate::nn::Net;
    for players in 2..=5u8 {
        let game = base_game(players);
        let actor = game.current_actor().unwrap();
        let features = features_v3::encode_features(&game, actor);
        assert!(features.len() > GLOBAL_FEATURES);
        assert_eq!((features.len() - GLOBAL_FEATURES) % CELL_FEATURES, 0);
        assert!(features.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
        let again = features_v3::encode_features(&game, actor);
        assert_eq!(features, again);
    }
    let mut game = base_game(4);
    let actor = game.current_actor().unwrap();
    let before = features_v3::encode_features(&game, actor);
    for (i, player) in game.players.iter_mut().enumerate() {
        player.colour = ((player.colour + 1 + i as i8) % 5).max(0);
    }
    assert_eq!(
        before,
        features_v3::encode_features(&game, actor),
        "random player colour must not change v3 observations"
    );
    let features = before;
    let graph = GraphNet::new_random(41);
    let bytes = graph.to_bytes().unwrap();
    let loaded = Net::from_bytes(&bytes).unwrap();
    assert!(loaded.is_graph());
    assert!(loaded.is_softmax_value());
    assert_eq!(loaded.feature_version(), 3);
    let mut scratch_a = loaded.scratch();
    let mut scratch_b = loaded.scratch();
    let value_a = loaded.value_only_into(&features, &mut scratch_a);
    let value_b = loaded.value_only_into(&features, &mut scratch_b);
    assert_eq!(value_a.0, value_b.0);
    assert!(value_a.0.iter().all(|v| v.is_finite()));
    let actions = game.legal_action_slots();
    let logits = loaded.action_logits_into(&features, &actions, &mut scratch_a);
    assert_eq!(logits.len(), actions.len());
    assert!(logits.iter().all(|v| v.is_finite()));
    // Different actions must be allowed to get square-token-dependent scores.
    let reloaded = Net::from_bytes(&bytes).unwrap();
    let mut scratch_c = reloaded.scratch();
    assert_eq!(
        reloaded.action_logits_into(&features, &actions, &mut scratch_c),
        logits
    );
    assert!(graph.parameter_count() > 0);
    let _ = POLICY_PARAM_COUNT;
}


#[test]
fn features_v3_records_bid_history_and_pending_snapshots() {
    use crate::features_v3;
    use crate::model::HistoryRow;
    use std::rc::Rc;
    let game = base_game(2);
    let actor = game.current_actor().unwrap();
    let base = features_v3::encode_features(&game, actor);
    let mut three_bids = game.clone();
    three_bids.bids_this_round = vec![3, 9, 15];
    assert_ne!(base, features_v3::encode_features(&three_bids, actor));
    let mut bid_history = game.clone();
    bid_history.history.push(HistoryRow {
        kind: "new_turn".into(),
        seat: -1,
        data: serde_json::json!({}),
        step: 0,
    });
    bid_history.history.push(HistoryRow {
        kind: "bid".into(),
        seat: 0,
        data: serde_json::json!({"amount": 4}),
        step: 1,
    });
    assert_ne!(base, features_v3::encode_features(&bid_history, actor));
    let mut raise_history = bid_history.clone();
    raise_history.history.push(HistoryRow {
        kind: "raise_monument".into(),
        seat: 0,
        data: serde_json::json!({"monument": 12}),
        step: 2,
    });
    assert_ne!(
        features_v3::encode_features(&bid_history, actor),
        features_v3::encode_features(&raise_history, actor)
    );
    let mut snapshot = game.clone();
    snapshot.raise_snapshot = Some(Rc::new(game.clone()));
    assert_ne!(base, features_v3::encode_features(&snapshot, actor));
}


#[test]
fn single_choice_decisions_skip_network_and_search() {
    use crate::graph_net::GraphNet;
    use crate::nn::Net;
    let mut game = base_game(2);
    let mut found = false;
    for _ in 0..800 {
        if game.over {
            break;
        }
        let actor = game.current_actor().unwrap();
        let actions = game.legal_action_slots();
        if actions.len() == 1 {
            let net = Net::from_bytes(&GraphNet::new_random(5).to_bytes().unwrap()).unwrap();
            let out = crate::search::search_full(&game, actor, 32, 3, Some(&net), 1.0).unwrap();
            assert_eq!(out.action, actions[0]);
            assert_eq!(out.max_depth, 0);
            assert!(!out.reached_end_turn);
            assert_eq!(out.root[0].1, 32);
            found = true;
            break;
        }
        let action = game.ai_choose_slots(actor).unwrap();
        game.apply_slots_for_ai(&action);
    }
    assert!(found, "heuristic playout never reached a single-choice decision");
}

#[test]
fn live_sims_reach_end_turn_in_search() {
    use crate::graph_net::GraphNet;
    use crate::nn::Net;
    let mut game = Game::new(config(4, 9u64.wrapping_mul(1_000_003))).unwrap();
    let mut actions = 0usize;
    while !game.over && actions < 80 {
        let actor = game.current_actor().unwrap();
        let legal = game.legal_action_slots();
        let action = if legal.len() == 1 {
            legal[0]
        } else {
            game.ai_choose_slots(actor).unwrap()
        };
        game.apply_slots_for_ai(&action);
        actions += 1;
    }
    assert!(!game.over);
    let actor = game.current_actor().unwrap();
    let net = Net::from_bytes(&GraphNet::new_random(7).to_bytes().unwrap()).unwrap();
    let out = crate::search::search_full(&game, actor, 512, 19, Some(&net), 1.0).unwrap();
    assert!(game.legal_action_slots().contains(&out.action));
    assert!(out.max_depth >= 2, "tree depth {} at 512 sims", out.max_depth);
    assert!(out.reached_end_turn, "512-sim search did not cross end_turn");
}
