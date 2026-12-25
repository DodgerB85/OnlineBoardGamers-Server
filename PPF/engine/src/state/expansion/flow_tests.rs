use super::*;
use crate::state::tests::{extract, give_hand, give_tableau};

fn game(players: u8) -> State {
    let mut state = State::new(Config {
        players,
        seed: 8723,
        khyber_knives: true,
        ..Config::default()
    })
    .unwrap();
    while state.decision.kind == DecisionKind::SetupLoyalty {
        state.apply(state.legal_actions()[0]).unwrap();
    }
    state
}
fn cap(state: &mut State, p: u8, asset: u8) {
    let id = expansion_id(asset);
    extract(state, id);
    state.expansion.capabilities[p as usize].push(id);
    state.expansion.active[id as usize] = true;
}
fn settle(state: &mut State) {
    for _ in 0..50 {
        if matches!(
            state.decision.kind,
            DecisionKind::Turn
                | DecisionKind::CampaignLocation
                | DecisionKind::CampaignMove
                | DecisionKind::CampaignDefender
                | DecisionKind::CampaignAttack
                | DecisionKind::TravelStart
        ) {
            return;
        }
        let legal = state.legal_actions();
        let action = [Action::No, Action::Done, Action::Yes]
            .into_iter()
            .find(|a| legal.contains(a))
            .unwrap_or(legal[0]);
        state.apply(action).unwrap();
    }
    panic!("flow did not settle {:?}", state.decision);
}

#[test]
fn cleanup_resolves_two_headlines_in_order_and_advances_exactly_one_turn() {
    let mut s = game(3);
    let turn = s.turn;
    let before = s.rupees;
    for (row, asset) in [(0, 13), (1, 12)] {
        let id = expansion_id(asset);
        extract(&mut s, id);
        s.market[row][0] = Some(id);
        s.place[id as usize] = Place::Market(row as u8, 0);
    }
    s.paid_actions = 2; // E1.1: a turn ends only after its two actions
    s.apply(Action::Done).unwrap();
    assert_eq!(s.turn, (turn + 1) % 3);
    assert_eq!(s.regime, Mode::Military);
    assert!(s.expansion.famine);
    for (p, amount) in before.iter().enumerate().take(3) {
        assert_eq!(s.rupees[p], amount + 1);
    }
}

#[test]
fn cleanup_confidence_failure_hands_off_then_resumes_once() {
    let mut s = game(3);
    let oldturn = s.turn;
    for p in 0..3 {
        give_hand(&mut s, p, 40 + p * 2);
        give_hand(&mut s, p, 41 + p * 2);
    }
    let event = expansion_id(10);
    extract(&mut s, event);
    s.market[0][0] = Some(event);
    s.place[event as usize] = Place::Market(0, 0);
    s.paid_actions = 2; // E1.1: a turn ends only after its two actions
    s.apply(Action::Done).unwrap();
    assert_eq!(s.decision.kind, DecisionKind::EventChoice);
    for _ in 0..3 {
        let actor = s.decision.player;
        assert!(
            s.view(Some((actor + 1) % 3))["options"]
                .as_array()
                .unwrap()
                .is_empty()
        );
        let action = s.legal_actions()[0];
        assert!(matches!(action, Action::Discard { .. }));
        s.apply(action).unwrap();
    }
    assert_eq!(s.turn, (oldturn + 1) % 3);
    assert_eq!(s.decision.kind, DecisionKind::Turn);
    assert!(s.hands[..3].iter().all(|h| h.len() == 1));
}

#[test]
fn consolidate_is_political_free_and_uses_effective_host_rank() {
    let mut s = game(2);
    let p = s.current_player();
    give_tableau(&mut s, p, 44);
    s.expansion.augments.push((44, expansion_id(24)));
    s.tribes[p as usize][0] = 1;
    s.regime = Mode::Political;
    s.paid_actions = 1;
    s.rupees[p as usize] = 6;
    let wazir = WAZIR_FIRST;
    assert!(s.legal_actions().contains(&Action::Wazir {
        card: wazir,
        action: 0
    }));
    s.apply(Action::Wazir {
        card: wazir,
        action: 0,
    })
    .unwrap();
    s.apply(Action::Card(44)).unwrap();
    assert_eq!(s.paid_actions, 1);
    let rank = s.effective_rank(44);
    assert!(
        matches!(s.expansion.pending,ExpansionPending::ConsolidateCount{rank:available,..}if available==rank)
    );
    s.apply(Action::Amount(1)).unwrap();
    s.apply(Action::PlaceUnit(RecycleSource::Tribe(0))).unwrap();
    s.apply(Action::Yes).unwrap();
    s.apply(Action::Done).unwrap();
    assert_eq!(s.tribes[p as usize][0], 2);
    assert!(s.used_cards[44]);
    assert_eq!(s.rupees[p as usize], 4);
    assert!(
        !s.legal_actions()
            .iter()
            .any(|a| matches!(a,Action::Wazir{card,..}if *card==wazir))
    );
}

#[test]
fn wazir_regime_change_is_political_even_when_target_regime_differs() {
    let mut s = game(2);
    let p = s.current_player();
    give_tableau(&mut s, p, 44);
    s.tribes[p as usize][5] = 1;
    s.regime = Mode::Political;
    s.paid_actions = 1;
    s.rupees[p as usize] = 6;
    let wazir = WAZIR_FIRST + 1;
    s.apply(Action::Wazir {
        card: wazir,
        action: 1,
    })
    .unwrap();
    s.apply(Action::Card(44)).unwrap();
    assert_eq!(s.regime, Mode::Economic);
    assert_eq!(s.paid_actions, 1);
    assert_eq!(s.rupees[p as usize], 0);
}

#[test]
fn wazir_consolidate_can_spend_badal_without_changing_host_rank() {
    let mut s = game(2);
    let p = s.current_player();
    give_tableau(&mut s, p, 44);
    s.tribes[p as usize][0] = 1;
    s.badal_enabled = true;
    s.badal[p as usize] = 2;
    s.badal_bank = 8;
    s.rupees[p as usize] = 6;
    s.apply(Action::Wazir {
        card: WAZIR_FIRST,
        action: 0,
    })
    .unwrap();
    s.apply(Action::Card(44)).unwrap();
    let rank = s.effective_rank(44);
    s.apply(Action::Amount(1)).unwrap();
    assert!(
        matches!(s.expansion.pending,ExpansionPending::ConsolidateCount{rank:available,..}if available==rank+1)
    );
    assert_eq!(s.effective_rank(44), rank);
    assert_eq!(s.badal[p as usize], 1);
}

#[test]
fn intelligence_infrastructure_and_same_location_adjacency_compose() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    cap(&mut s, p, 41);
    cap(&mut s, p, 44);
    // Put repeated locations several cards apart, and a distinct card one step beyond.
    let ids = [0, 1, 2, 3, 4, 5, 6];
    for id in ids {
        give_tableau(&mut s, q, id);
    }
    let source = 0;
    let same = 6;
    assert_eq!(card(source).location, card(same).location); // Punjab
    let destinations = s.travel_destinations(source);
    assert!(destinations.contains(&same));
    let track = s.track_cards();
    let at = track.iter().position(|&id| id == same).unwrap();
    assert!(destinations.contains(&track[(at + track.len() - 1) % track.len()]));
}

#[test]
fn man_inside_cancels_paid_bribe_before_ownership_changes() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    cap(&mut s, q, 39);
    give_tableau(&mut s, p, 5);
    give_tableau(&mut s, q, 2);
    s.spies[2].center[p as usize] = 1;
    s.spies[5].center[q as usize] = 1;
    s.rupees[p as usize] = 8;
    s.apply(Action::Ability {
        card: 5,
        ability: Ability::Bribe,
    })
    .unwrap();
    s.apply(Action::Card(2)).unwrap();
    let spent = s.rupees[p as usize];
    assert_eq!(spent, 4);
    s.apply(Action::Side(Side::Left)).unwrap();
    assert_eq!(s.decision.player, q);
    assert_eq!(s.decision.kind, DecisionKind::Reaction);
    s.apply(Action::Spy {
        card: 5,
        zone: SpyZone::Center,
    })
    .unwrap();
    assert!(s.tableaus[q as usize].contains(&2));
    assert_eq!(s.rupees[p as usize], spent);
    assert!(s.used_cards[5]);
    assert_eq!(s.spies[5].center[q as usize], 0);
    assert_eq!(s.paid_actions, 1);
}

#[test]
fn supply_raid_preserves_baggage_payment_and_prevents_movement() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    cap(&mut s, q, 38);
    give_tableau(&mut s, p, 23);
    s.loyalty[p as usize] = Empire::Britain;
    s.armies[0][5] = 2;
    s.rupees[p as usize] = 6;
    s.rupees[q as usize] = 4;
    s.regime = Mode::Economic;
    s.apply(Action::Ability {
        card: 23,
        ability: Ability::Campaign,
    })
    .unwrap();
    s.apply(Action::Location(5)).unwrap();
    s.apply(Action::Location(3)).unwrap();
    assert_eq!(s.rupees[p as usize], 4);
    s.apply(Action::Amount(2)).unwrap();
    assert_eq!(s.decision.kind, DecisionKind::Reaction);
    s.apply(Action::Yes).unwrap();
    assert_eq!(s.armies[0][5], 2);
    assert_eq!(s.armies[0][3], 0);
    assert_eq!(s.rupees[p as usize], 4);
    assert_eq!(s.rupees[q as usize], 2);
    assert!(s.used_cards[23]);
    assert_eq!(s.paid_actions, 1);
}

#[test]
fn a_declined_reaction_resumes_the_exact_action_once() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    cap(&mut s, q, 39);
    give_tableau(&mut s, p, 0);
    give_tableau(&mut s, q, 2);
    s.spies[0].center[q as usize] = 1;
    s.spies[2].center[p as usize] = 1;
    s.spies[2].center[q as usize] = 1;
    s.apply(Action::Ability {
        card: 0,
        ability: Ability::CounterEspionage,
    })
    .unwrap();
    s.apply(Action::Card(2)).unwrap();
    assert_eq!(s.decision.kind, DecisionKind::Reaction);
    s.apply(Action::No).unwrap();
    assert_eq!(s.decision.kind, DecisionKind::CounterSpy);
    s.apply(Action::RemoveSpy {
        player: q,
        zone: SpyZone::Center,
    })
    .unwrap();
    assert_eq!(s.spies[2].center[q as usize], 0);
}

#[test]
fn pirates_take_once_after_all_commerce_income() {
    for (asset, acting) in [(23, 70), (40, 65)] {
        let mut s = game(2);
        let p = s.current_player();
        let q = 1 - p;
        cap(&mut s, q, asset);
        give_tableau(&mut s, p, acting);
        assert!(if asset == 23 {
            [1, 2].contains(&card(acting).location)
        } else {
            [3, 5].contains(&card(acting).location)
        });
        s.market_rupees[0][0] = 3;
        let before = s.rupees[q as usize];
        s.apply(Action::Ability {
            card: acting,
            ability: Ability::Commerce,
        })
        .unwrap();
        while s.decision.kind == DecisionKind::CommerceTake {
            s.apply(Action::Market { row: 0, col: 0 }).unwrap();
        }
        assert_eq!(s.decision.kind, DecisionKind::Reaction);
        s.apply(Action::Yes).unwrap();
        assert_eq!(s.rupees[q as usize], before + 1);
        assert_eq!(s.decision.kind, DecisionKind::Turn);
    }
}

#[test]
fn safe_house_moves_the_triggering_spy_before_the_victim_leaves() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    cap(&mut s, p, 42);
    give_tableau(&mut s, p, 0);
    give_tableau(&mut s, q, 2);
    s.spies[2].center[p as usize] = 1;
    s.apply(Action::Ability {
        card: 0,
        ability: Ability::Assassinate,
    })
    .unwrap();
    s.apply(Action::Card(2)).unwrap();
    s.apply(Action::Spy {
        card: 2,
        zone: SpyZone::Center,
    })
    .unwrap();
    assert_eq!(s.decision.kind, DecisionKind::CapabilityAction);
    s.apply(Action::Card(0)).unwrap();
    assert_eq!(s.spies[0].center[p as usize], 1);
    assert_eq!(s.spies[2].count_of(p), 0);
}

#[test]
fn prisoners_can_be_released_off_turn_after_dungeon_is_lost() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    give_tableau(&mut s, q, 2);
    s.expansion.prisoners[q as usize][p as usize] = 1;
    s.check_prisoner_release();
    assert_eq!(s.decision.player, q);
    s.apply(Action::Release { owner: p, card: 2 }).unwrap();
    assert_eq!(s.decision.player, p);
    assert_eq!(s.spies[2].center[p as usize], 1);
    assert_eq!(s.expansion.prisoners[q as usize][p as usize], 0);
}

#[test]
fn jihad_can_campaign_with_only_tribes_and_choose_the_casualty_type() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    cap(&mut s, p, 51);
    give_tableau(&mut s, p, 23);
    s.loyalty[p as usize] = Empire::Britain;
    s.loyalty[q as usize] = Empire::Russia;
    s.tribes[p as usize][5] = 2;
    s.armies[1][5] = 1;
    s.apply(Action::Ability {
        card: 23,
        ability: Ability::Campaign,
    })
    .unwrap();
    assert!(s.legal_actions().contains(&Action::Location(5)));
    s.apply(Action::Location(5)).unwrap();
    s.apply(Action::BattleGroup {
        armies: 0,
        tribes: 2,
    })
    .unwrap();
    s.apply(Action::Done).unwrap();
    s.apply(Action::Empire(Empire::Russia)).unwrap();
    s.apply(Action::Attack(Target::Army)).unwrap();
    assert_eq!(s.armies[1][5], 0);
    assert_eq!(s.tribes[p as usize][5], 1);
    assert_eq!(s.expansion.campaign_removals[p as usize], 2);
}

#[test]
fn guerrilla_warfare_waives_only_rank_one_army_casualties() {
    for rank in [1, 2] {
        let mut s = game(2);
        let p = s.current_player();
        cap(&mut s, p, 52);
        s.loyalty[p as usize] = Empire::Britain;
        s.armies[0][5] = 2;
        s.armies[1][5] = 2;
        s.campaign_rank = rank;
        s.pending = Pending::CampaignAttack {
            card: 23,
            location: 5,
            defender: Empire::Russia,
            left: rank,
        };
        s.set_decision(p, DecisionKind::CampaignAttack);
        s.apply(Action::Attack(Target::Army)).unwrap();
        assert_eq!(s.armies[0][5], if rank == 1 { 2 } else { 1 });
    }
}

#[test]
fn failed_topple_breaks_supremacy_streak_but_discarded_topple_does_not() {
    let mut s = game(2);
    s.last_supremacy = Some(Empire::Britain);
    s.topples_left = 3;
    s.resolve_topple();
    assert_eq!(s.last_supremacy, None);
    settle(&mut s);
    s.last_supremacy = Some(Empire::Britain);
    let id = GAME_CARDS;
    extract(&mut s, id);
    s.market[0][0] = Some(id);
    s.place[id as usize] = Place::Market(0, 0);
    s.paid_actions = 2; // E1.1: a turn ends only after its two actions
    s.apply(Action::Done).unwrap();
    assert_eq!(s.last_supremacy, Some(Empire::Britain));
}

#[test]
fn final_success_adds_points_before_selecting_the_vp_winner_and_matches_preview() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    s.loyalty[p as usize] = Empire::Britain;
    s.loyalty[q as usize] = Empire::Russia;
    s.starting_loyalty[p as usize] = true;
    s.armies[0][0] = 3;
    s.roads[0][0] = 1;
    s.tribes[p as usize][0] = 1;
    give_tableau(&mut s, q, 0);
    s.spies[0].center[p as usize] = 1;
    s.regime = Mode::Military;
    s.vp[q as usize] = 1;
    s.topples_left = 1;
    let preview = s.topple_outcome(Mode::Military);
    assert_eq!(preview["gains"][p as usize], 3);
    assert_eq!(preview["player"], p);
    s.topples_left -= 1;
    s.resolve_topple();
    assert!(s.over);
    assert_eq!(s.vp[p as usize], 3);
    assert_eq!(s.winner, Some(p));
    assert_eq!(s.standings()[0]["points"], 3);
}

#[test]
fn riots_include_adjacent_roads_but_isolation_preserves_them() {
    let mut s = game(2);
    let p = s.current_player();
    s.tribes[p as usize][3] = 1;
    s.roads[0][6] = 2;
    s.resolve_headline(expansion_id(17));
    assert!(
        s.legal_actions()
            .contains(&Action::RemoveUnit(MapUnit::Road {
                empire: Empire::Britain,
                connection: 6
            }))
    );
    s = game(2);
    s.roads[0][0] = 2;
    s.resolve_headline(expansion_id(14));
    assert_eq!(s.roads[0][0], 2);
}

#[test]
fn a_declined_off_turn_activation_is_offered_after_the_next_underlying_action() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    give_tableau(&mut s, q, 65);
    give_tableau(&mut s, q, 66);
    let id = expansion_id(24);
    extract(&mut s, id);
    s.expansion.capabilities[q as usize].push(id);
    assert!(s.qualifies(q, 24));
    s.check_capability_activation();
    assert_eq!(s.decision.player, q);
    s.apply(Action::No).unwrap();
    assert_eq!(s.decision.player, p);
    let purchase = s
        .legal_actions()
        .into_iter()
        .find(|a| matches!(a, Action::Purchase { .. }))
        .unwrap();
    s.apply(purchase).unwrap();
    assert_eq!(s.decision.player, q);
    assert!(matches!(s.expansion.pending,ExpansionPending::Activation(card) if card==id));
}

#[test]
fn a_prisoner_release_can_interrupt_a_leveraged_payment_without_losing_its_resume() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    give_tableau(&mut s, q, 2);
    s.expansion.prisoners[q as usize][p as usize] = 1;
    s.leveraged_queue.push((p, 1));
    s.interrupt_resume = Some((
        Decision {
            player: p,
            kind: DecisionKind::Turn,
        },
        Pending::None,
    ));
    s.set_decision(p, DecisionKind::LeveragedChoice);
    s.check_prisoner_release();
    assert_eq!(s.decision.player, q);
    s.apply(Action::Release { owner: p, card: 2 }).unwrap();
    assert_eq!(s.decision.kind, DecisionKind::LeveragedChoice);
    assert_eq!(s.decision.player, p);
    assert!(
        s.legal_actions()
            .contains(&Action::Recycle(RecycleSource::Spy {
                card: 2,
                zone: SpyZone::Center
            }))
    );
    s.apply(Action::Recycle(RecycleSource::Spy {
        card: 2,
        zone: SpyZone::Center,
    }))
    .unwrap();
    assert_eq!(s.decision.kind, DecisionKind::Turn);
    assert!(s.leveraged_queue.is_empty());
}

fn supreme(s: &mut State, empire: Empire) {
    let p = s.current_player();
    let q = 1 - p;
    s.loyalty[p as usize] = empire;
    s.loyalty[q as usize] = if empire == Empire::Britain {
        Empire::Russia
    } else {
        Empire::Britain
    };
    s.armies = [[0; LOCATIONS]; 3];
    s.roads = [[0; CONNECTIONS]; 3];
    s.tribes = [[0; LOCATIONS]; PLAYERS_MAX];
    s.spies = [Spies::default(); CARD_COUNT as usize];
    s.armies[empire as usize][0] = 3;
    s.roads[empire as usize][0] = 1;
    s.tribes[p as usize][0] = 1;
    give_tableau(s, p, 2);
    s.spies[2].center[p as usize] = 1;
    s.regime = Mode::Military;
}
fn finish_cull(s: &mut State) {
    for _ in 0..30 {
        if s.decision.kind == DecisionKind::Turn || s.over {
            return;
        }
        let a = if s.legal_actions().contains(&Action::Done) {
            Action::Done
        } else {
            s.legal_actions()[0]
        };
        s.apply(a).unwrap();
    }
    panic!("cull did not finish");
}

#[test]
fn nation_building_ends_on_two_consecutive_same_empires_and_keeps_cumulative_points() {
    for sequence in [
        vec![Empire::Britain, Empire::Britain],
        vec![Empire::Britain, Empire::Russia, Empire::Russia],
    ] {
        let mut s = game(2);
        for (index, empire) in sequence.iter().copied().enumerate() {
            supreme(&mut s, empire);
            s.topples_left = 3 - index as u8;
            let before = s.vp;
            s.resolve_topple();
            assert!(s.vp.iter().sum::<u16>() > before.iter().sum());
            if index + 1 < sequence.len() {
                assert!(!s.over);
                finish_cull(&mut s);
            } else {
                assert!(s.over);
                assert_eq!(s.end_reason, Some(EndReason::Supremacy));
            }
        }
    }
}

#[test]
fn failed_and_discarded_final_topples_use_vp_before_military_or_money() {
    for discarded in [false, true] {
        let mut s = game(2);
        let p = s.current_player();
        let q = 1 - p;
        s.vp[q as usize] = 7;
        s.rupees[p as usize] = 20;
        give_tableau(&mut s, p, 23);
        s.topples_left = if discarded { 1 } else { 0 };
        if discarded {
            let id = GAME_CARDS;
            extract(&mut s, id);
            s.market[0][0] = Some(id);
            s.place[id as usize] = Place::Market(0, 0);
            s.paid_actions = 2; // E1.1: a turn ends only after its two actions
            s.apply(Action::Done).unwrap();
        } else {
            s.resolve_topple();
        }
        assert!(s.over);
        assert_eq!(s.winner, Some(q));
    }
}

#[test]
fn nation_building_scores_non_loyal_spy_influence_and_the_sole_loyal_bonus() {
    let mut s = game(2);
    let p = s.current_player();
    let q = 1 - p;
    s.loyalty[p as usize] = Empire::Britain;
    s.loyalty[q as usize] = Empire::Russia;
    s.starting_loyalty[p as usize] = true;
    give_tableau(&mut s, p, 0);
    s.spies[0].patriot[q as usize] = 1;
    assert_eq!(s.score_gains(Empire::Britain)[p as usize], 4);
    assert_eq!(s.score_gains(Empire::Britain)[q as usize], 1);
    s.loyalty[q as usize] = Empire::Britain;
    assert_eq!(s.score_gains(Empire::Britain)[p as usize], 2);
}

#[test]
fn rankless_market_cards_are_not_local_tax_targets() {
    let mut s = game(2);
    let p = s.current_player();
    give_tableau(&mut s, p, 55);
    s.tribes[p as usize][5] = 1;
    let event = expansion_id(1);
    extract(&mut s, event);
    s.market[0][0] = Some(event);
    s.place[event as usize] = Place::Market(0, 0);
    s.market_rupees[0][0] = 2;
    s.pending = Pending::Tax {
        card: 55,
        left: 2,
        target: 0,
    };
    s.set_decision(p, DecisionKind::TaxTake);
    assert!(
        !s.legal_actions()
            .contains(&Action::Market { row: 0, col: 0 })
    );
}
