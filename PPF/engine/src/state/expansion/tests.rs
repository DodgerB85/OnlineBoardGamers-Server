use super::super::tests::{extract, give_hand, give_tableau};
use super::*;

fn game(players: u8) -> State {
    let mut state = State::new(Config {
        players,
        seed: 7701,
        nation_building: true,
        khyber_knives: true,
        ..Config::default()
    })
    .unwrap();
    while state.decision.kind == DecisionKind::SetupLoyalty {
        let action = state.legal_actions()[0];
        state.apply(action).unwrap();
    }
    state
}

fn capability(state: &mut State, player: u8, asset: u8, active: bool) -> u8 {
    let id = expansion_id(asset);
    extract(state, id);
    state.expansion.capabilities[player as usize].push(id);
    state.expansion.active[id as usize] = active;
    state.place[id as usize] = Place::Tableau(player);
    id
}

fn stars(state: &mut State, player: u8, counts: [u8; 4]) {
    state.tableaus[player as usize].clear();
    for (mode, count) in [
        Mode::Military,
        Mode::Intelligence,
        Mode::Political,
        Mode::Economic,
    ]
    .into_iter()
    .zip(counts)
    {
        // no card has more than 3 stars, so larger counts take several cards
        let mut left = count;
        while left > 0 {
            let rank = left.min(3);
            let id = (0..GAME_CARDS)
                .find(|&id| {
                    card(id).mode == mode
                        && card(id).rank == rank
                        && !state.tableaus[player as usize].contains(&id)
                })
                .unwrap();
            give_tableau(state, player, id);
            left -= rank;
        }
    }
}

fn placement(state: &mut State) {
    for _ in 0..20 {
        if !matches!(state.expansion.pending, ExpansionPending::Placement { .. }) {
            return;
        }
        let action = state
            .legal_actions()
            .into_iter()
            .find(|&a| a == Action::Yes)
            .unwrap_or_else(|| state.legal_actions()[0]);
        state.apply(action).unwrap();
    }
    panic!("placement failed to finish");
}

#[test]
fn every_printed_star_activation_has_its_exact_threshold() {
    // Columns are Military, Intelligence, Political and Economic stars.
    let cases = [
        (23, [1, 2, 0, 0]),
        (24, [0, 0, 0, 3]),
        (25, [2, 0, 2, 0]),
        (26, [0, 0, 0, 3]),
        (27, [0, 2, 0, 1]),
        (28, [0, 1, 0, 2]),
        (30, [3, 0, 0, 0]),
        (33, [0, 0, 2, 2]),
        (37, [1, 1, 1, 1]),
        (38, [0, 3, 0, 0]),
        (39, [0, 3, 0, 0]),
        (40, [3, 0, 0, 0]),
        (41, [0, 2, 0, 2]),
        (42, [0, 4, 0, 0]), // printed: four blue stars
        (45, [0, 0, 0, 3]),
        (46, [0, 0, 3, 0]),
        (47, [0, 0, 0, 4]), // printed: four gold stars
        (48, [3, 0, 0, 0]),
        (51, [0, 0, 3, 0]),
        (52, [0, 0, 2, 1]),
        (54, [1, 1, 1, 1]),
    ];
    for (asset, required) in cases {
        let mut state = game(2);
        let p = state.current_player();
        stars(&mut state, p, required);
        assert!(
            state.qualifies(p, asset),
            "asset {asset} at printed threshold"
        );
        for column in 0..4 {
            if required[column] == 0 {
                continue;
            }
            let mut short = required;
            short[column] -= 1;
            stars(&mut state, p, short);
            assert!(
                !state.qualifies(p, asset),
                "asset {asset}, insufficient star column {column}"
            );
        }
    }
}

#[test]
fn non_star_activation_conditions_are_checked_individually() {
    let mut state = game(2);
    let p = state.current_player();
    assert!(!state.qualifies(p, 29));
    state.tribes[p as usize][1] = 1;
    assert!(state.qualifies(p, 29));
    assert!(!state.qualifies(p, 31));
    capability(&mut state, p, 31, false);
    state.note_loyalty_change(p);
    assert!(state.qualifies(p, 31));
    state.expansion.campaign_removals[p as usize] = 3;
    assert!(!state.qualifies(p, 32));
    state.expansion.campaign_removals[p as usize] = 4;
    assert!(state.qualifies(p, 32));
    state.rupees[p as usize] = 1;
    assert!(!state.qualifies(p, 35));
    state.rupees[p as usize] = 2;
    assert!(state.qualifies(p, 35));
    state.starting_loyalty[p as usize] = true;
    assert!(state.qualifies(p, 36));
    state.starting_loyalty[p as usize] = false;
    assert!(!state.qualifies(p, 36));
    let mut locations = Vec::new();
    for id in 0..GAME_CARDS {
        if !locations.contains(&card(id).location) {
            locations.push(card(id).location);
            give_tableau(&mut state, p, id);
            assert_eq!(state.qualifies(p, 44), locations.len() >= 4);
            if locations.len() == 4 {
                break;
            }
        }
    }
}

#[test]
fn critical_intelligence_cannot_use_a_switch_before_it_was_owned() {
    let mut state = game(2);
    let p = state.current_player();
    state.note_loyalty_change(p);
    capability(&mut state, p, 31, false);
    assert!(!state.qualifies(p, 31));
    state.note_loyalty_change(p);
    assert!(state.qualifies(p, 31));
}

#[test]
fn army_only_leader_can_block_wazir_ownership_without_holding_it() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    state.loyalty[p as usize] = Empire::Britain;
    state.loyalty[q as usize] = Empire::Russia;
    state.tribes[p as usize][1] = 1;
    state.armies[Empire::Russia as usize][1] = 3;
    assert_eq!(state.ruler(1), None);
    state.tribes[p as usize][1] = 4;
    assert_eq!(state.ruler(1), Some(p));
}

#[test]
fn activation_is_optional_and_stays_active_after_qualification_is_lost() {
    let mut state = game(2);
    let p = state.current_player();
    let id = capability(&mut state, p, 47, false);
    stars(&mut state, p, [0, 0, 0, 4]);
    state.check_capability_activation();
    assert_eq!(state.decision.player, p);
    assert!(matches!(state.expansion.pending, ExpansionPending::Activation(card) if card == id));
    state.apply(Action::No).unwrap();
    assert!(!state.has_capability(p, 47));
    assert!(state.legal_actions().contains(&Action::Activate(id)));
    state.apply(Action::Activate(id)).unwrap();
    state.tableaus[p as usize].clear();
    assert!(state.has_capability(p, 47));
    assert!(state.hand_size(p) > 90);
}

#[test]
fn augmented_leveraged_rank_is_charged_before_the_augments_are_lost() {
    let mut state = game(2);
    let p = state.current_player();
    give_tableau(&mut state, p, 64);
    let first = expansion_id(23);
    let second = expansion_id(24);
    extract(&mut state, first);
    extract(&mut state, second);
    state.expansion.augments = vec![(64, first), (64, second)];
    state.rupees[p as usize] = 5;
    state.return_tableau_to_hand(p, 64);
    state.start_interrupt();
    assert_eq!(state.rupees[p as usize], 2);
    assert_eq!(state.effective_rank(64), 1);
    assert_eq!(state.augments_of(64).count(), 0);
    assert!(state.discard.contains(&first) && state.discard.contains(&second));
    assert!(state.favor.iter().all(Option::is_none));
}

#[test]
fn hiding_pays_for_augmented_rank_and_its_separate_leveraged_debt() {
    let mut state = game(2);
    let p = state.current_player();
    let hiding = capability(&mut state, p, 27, true);
    give_tableau(&mut state, p, 64);
    let augment = expansion_id(23);
    extract(&mut state, augment);
    state.expansion.augments.push((64, augment));
    state.rupees[p as usize] = 10;
    state.apply(Action::Capability(hiding)).unwrap();
    state.apply(Action::Card(64)).unwrap();
    assert_eq!(state.rupees[p as usize], 4); // four action cost plus two debt
    assert!(state.hands[p as usize].contains(&64));
    assert!(state.discard.contains(&augment));
    assert_eq!(state.paid_actions, 1);
}

#[test]
fn propaganda_protects_only_its_owners_cards_from_bribes() {
    let mut state = game(3);
    let p = state.current_player();
    let q = (p + 1) % state.players;
    let r = (p + 2) % state.players;
    give_tableau(&mut state, p, 5);
    give_tableau(&mut state, q, 44);
    give_tableau(&mut state, r, 55);
    capability(&mut state, q, 24, true);
    state.spies[44].center[p as usize] = 1;
    state.spies[55].center[p as usize] = 1;
    state.rupees[p as usize] = 8;
    state
        .apply(Action::Ability {
            card: 5,
            ability: Ability::Bribe,
        })
        .unwrap();
    assert!(!state.legal_actions().contains(&Action::Card(44)));
    assert!(state.legal_actions().contains(&Action::Card(55)));
}

#[test]
fn standard_capability_actions_can_be_used_twice() {
    let mut state = game(2);
    let p = state.current_player();
    let id = capability(&mut state, p, 26, true);
    state.rupees[p as usize] = 4;
    for location in [2, 4] {
        state.apply(Action::Capability(id)).unwrap();
        state.apply(Action::Location(location)).unwrap();
        placement(&mut state);
    }
    assert_eq!(state.tribes[p as usize][2], 1);
    assert_eq!(state.tribes[p as usize][4], 1);
    assert_ne!(
        state.current_player(),
        p,
        "both paid actions used and nothing free left: the turn ends"
    );
}

#[test]
fn conscription_replaces_one_own_tribe_with_two_loyal_armies() {
    let mut state = game(2);
    let p = state.current_player();
    let id = capability(&mut state, p, 25, true);
    state.tribes[p as usize][3] = 1;
    state.apply(Action::Capability(id)).unwrap();
    state.apply(Action::Location(3)).unwrap();
    placement(&mut state);
    assert_eq!(state.tribes[p as usize][3], 0);
    assert_eq!(state.armies[state.loyalty[p as usize] as usize][3], 2);
    assert_eq!(state.rupees[p as usize], 4);
    assert_eq!(state.paid_actions, 1);
}

#[test]
fn spy_recruiter_pays_two_for_a_spy_on_an_own_tableau_card() {
    let mut state = game(2);
    let p = state.current_player();
    let id = capability(&mut state, p, 28, true);
    give_tableau(&mut state, p, 44);
    state.apply(Action::Capability(id)).unwrap();
    assert_eq!(state.legal_actions(), vec![Action::Card(44)]);
    state.apply(Action::Card(44)).unwrap();
    placement(&mut state);
    assert_eq!(state.spies[44].center[p as usize], 1);
    assert_eq!(state.rupees[p as usize], 2);
}

#[test]
fn dungeon_prisoners_stay_in_their_owners_cube_count_and_can_outlive_dungeon() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    let dungeon = capability(&mut state, p, 29, true);
    give_tableau(&mut state, p, 44);
    state.spies[44].center[q as usize] = 1;
    let before = state.cubes_used(q);
    state.apply(Action::Capability(dungeon)).unwrap();
    state
        .apply(Action::Capture {
            player: q,
            card: 44,
            zone: SpyZone::Center,
        })
        .unwrap();
    assert_eq!(state.cubes_used(q), before);
    assert_eq!(state.expansion.prisoners[p as usize][q as usize], 1);
    state.discard_capability(p, dungeon);
    assert!(
        state
            .legal_actions()
            .contains(&Action::Release { owner: q, card: 44 })
    );
    state.apply(Action::Release { owner: q, card: 44 }).unwrap();
    assert_eq!(state.spies[44].center[q as usize], 1);
    assert_eq!(state.expansion.prisoners[p as usize][q as usize], 0);
}

#[test]
fn honeymoon_preserves_prisoners_until_the_captor_has_a_new_tableau_host() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    capability(&mut state, p, 29, true);
    give_tableau(&mut state, p, 44);
    state.expansion.prisoners[p as usize][q as usize] = 2;
    state.start_honeymoon();
    for _ in 0..10 {
        if matches!(state.expansion.pending, ExpansionPending::Release { .. }) {
            state.apply(Action::No).unwrap();
            continue;
        }
        match state.decision.kind {
            DecisionKind::HoneymoonCard => state.apply(Action::Card(44)).unwrap(),
            DecisionKind::CullDiscard => state.apply(Action::Done).unwrap(),
            _ => break,
        }
    }
    assert_eq!(state.expansion.prisoners[p as usize][q as usize], 2);
    assert_eq!(state.cubes_used(q), 2);
    assert!(state.tableaus[p as usize].is_empty());
    assert!(
        !state
            .legal_actions()
            .iter()
            .any(|a| matches!(a, Action::Release { .. }))
    );
    give_tableau(&mut state, p, 70);
    assert!(
        state
            .legal_actions()
            .contains(&Action::Release { owner: q, card: 70 })
    );
    state.apply(Action::Release { owner: q, card: 70 }).unwrap();
    assert_eq!(state.expansion.prisoners[p as usize][q as usize], 1);
    assert_eq!(state.spies[70].center[q as usize], 1);
    assert_eq!(state.cubes_used(q), 2);
}

#[test]
fn terror_tactics_removes_two_coins_from_different_sources() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    let id = capability(&mut state, p, 30, true);
    give_tableau(&mut state, p, 44);
    state.spies[44].center[p as usize] = 1;
    state.market_rupees[0][0] = 1;
    let before = state.rupees;
    state.apply(Action::Capability(id)).unwrap();
    state
        .apply(Action::Spy {
            card: 44,
            zone: SpyZone::Center,
        })
        .unwrap();
    state.apply(Action::Market { row: 0, col: 0 }).unwrap();
    state.apply(Action::Player(q)).unwrap();
    assert_eq!(state.rupees[p as usize], before[p as usize]);
    assert_eq!(state.rupees[q as usize], before[q as usize] - 1);
    assert_eq!(state.market_rupees[0][0], 0);
    assert_eq!(state.spies[44].center[p as usize], 0);
}

#[test]
fn koh_i_noor_and_trustworthy_modify_influence_without_changing_unit_counts() {
    let mut state = game(2);
    let p = state.current_player();
    state.loyalty[p as usize] = Empire::Britain;
    give_tableau(&mut state, p, 0);
    state.gifts[p as usize][0] = true;
    let base = state.influence(p, Empire::Britain);
    let koh = capability(&mut state, p, 35, false);
    state.activate(koh, p);
    assert_eq!(state.rupees[p as usize], 2);
    assert_eq!(state.influence(p, Empire::Britain), base + 1);
    capability(&mut state, p, 36, true);
    assert_eq!(state.influence(p, Empire::Britain), base + 2);
    assert_eq!(state.cubes_used(p), 1);
    state.note_loyalty_change(p);
    assert!(!state.has_capability(p, 36));
}

#[test]
fn topple_powers_double_supremacy_units_without_doubling_influence_or_rulers() {
    let mut state = game(2);
    let p = state.current_player();
    state.loyalty[p as usize] = Empire::Britain;
    give_tableau(&mut state, p, 0);
    state.spies[0].center[p as usize] = 1;
    state.tribes[p as usize][0] = 2;
    state.armies[0][0] = 2;
    let influence = state.influence(p, Empire::Britain);
    capability(&mut state, p, 31, true);
    capability(&mut state, p, 32, true);
    capability(&mut state, p, 33, true);
    assert_eq!(state.empire_units(Empire::Britain, Mode::Intelligence), 2);
    assert_eq!(state.empire_units(Empire::Britain, Mode::Political), 4);
    assert_eq!(state.empire_units(Empire::Britain, Mode::Military), 4);
    assert_eq!(state.influence(p, Empire::Britain), influence);
    assert_eq!(state.tribes[p as usize][0], 2);
    assert_eq!(state.ruler(0), Some(p));
}

#[test]
fn ancient_lineage_collects_two_at_the_opening_even_from_sheltered_players() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    capability(&mut state, p, 46, true);
    give_tableau(&mut state, q, 79); // three-star tax shelter
    state.rupees[p as usize] = 0;
    state.rupees[q as usize] = 2;
    state.opening_claim();
    assert_eq!(state.decision.player, p);
    for _ in 0..2 {
        state.apply(Action::Player(q)).unwrap();
    }
    assert_eq!(state.rupees[p as usize], 2);
    assert_eq!(state.rupees[q as usize], 0);
    assert_eq!(state.paid_actions, 0);
}

#[test]
fn both_pirate_cards_take_once_per_commerce_action_after_the_income() {
    for (asset, acting) in [(23, 70), (40, 65)] {
        let mut state = game(2);
        let p = state.current_player();
        let q = 1 - p;
        capability(&mut state, q, asset, true);
        give_tableau(&mut state, p, acting);
        state.market_rupees[0][0] = 2;
        state
            .apply(Action::Ability {
                card: acting,
                ability: Ability::Commerce,
            })
            .unwrap();
        state.apply(Action::Market { row: 0, col: 0 }).unwrap();
        assert_eq!(state.decision.kind, DecisionKind::CommerceTake);
        state.apply(Action::Market { row: 0, col: 0 }).unwrap();
        assert_eq!(state.rupees[p as usize], 6);
        assert_eq!(
            state.decision,
            Decision {
                player: q,
                kind: DecisionKind::Reaction
            }
        );
        state.apply(Action::Yes).unwrap();
        assert_eq!(state.rupees[p as usize], 5);
        assert_eq!(state.rupees[q as usize], 5);
        assert_eq!(state.decision.kind, DecisionKind::Turn);
    }
}

#[test]
fn man_on_the_inside_cancels_assassination_after_its_two_rupee_cost() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    capability(&mut state, q, 39, true);
    give_tableau(&mut state, p, 0);
    give_tableau(&mut state, q, 44);
    give_tableau(&mut state, q, 55);
    state.spies[44].center[p as usize] = 1;
    state.spies[55].center[q as usize] = 1;
    state
        .apply(Action::Ability {
            card: 0,
            ability: Ability::Assassinate,
        })
        .unwrap();
    state.apply(Action::Card(44)).unwrap();
    assert_eq!(state.rupees[p as usize], 2);
    state
        .apply(Action::Spy {
            card: 44,
            zone: SpyZone::Center,
        })
        .unwrap();
    assert_eq!(
        state.decision,
        Decision {
            player: q,
            kind: DecisionKind::Reaction
        }
    );
    state
        .apply(Action::Spy {
            card: 55,
            zone: SpyZone::Center,
        })
        .unwrap();
    assert!(state.tableaus[q as usize].contains(&44));
    assert_eq!(state.spies[44].center[p as usize], 1);
    assert_eq!(state.spies[55].center[q as usize], 0);
    assert_eq!(state.rupees[p as usize], 2);
    assert!(state.used_cards[0]);
    assert_eq!(state.paid_actions, 1);
}

#[test]
fn declining_an_intelligence_reaction_resumes_the_exact_pending_action() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    capability(&mut state, q, 39, true);
    give_tableau(&mut state, p, 0);
    give_tableau(&mut state, q, 44);
    give_tableau(&mut state, q, 55);
    state.spies[44].center[p as usize] = 1;
    state.spies[55].center[q as usize] = 1;
    state
        .apply(Action::Ability {
            card: 0,
            ability: Ability::Assassinate,
        })
        .unwrap();
    state.apply(Action::Card(44)).unwrap();
    state
        .apply(Action::Spy {
            card: 44,
            zone: SpyZone::Center,
        })
        .unwrap();
    state.apply(Action::No).unwrap();
    assert_eq!(state.decision.kind, DecisionKind::TakePrize);
    state.apply(Action::No).unwrap();
    assert!(!state.tableaus[q as usize].contains(&44));
    assert!(state.discard.contains(&44));
    assert_eq!(state.decision.kind, DecisionKind::Turn);
    assert_eq!(state.rupees[p as usize], 2);
}

#[test]
fn supply_raid_preserves_baggage_payment_and_prevents_the_army_move() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    state.loyalty[p as usize] = Empire::Britain;
    state.loyalty[q as usize] = Empire::Russia;
    capability(&mut state, q, 38, true);
    give_tableau(&mut state, p, 23);
    state.regime = Mode::Economic;
    state.armies[0][5] = 2;
    state
        .apply(Action::Ability {
            card: 23,
            ability: Ability::Campaign,
        })
        .unwrap();
    state.apply(Action::Location(5)).unwrap();
    state.apply(Action::Location(3)).unwrap();
    assert_eq!(state.rupees[p as usize], 2);
    state.apply(Action::Amount(2)).unwrap();
    assert_eq!(
        state.decision,
        Decision {
            player: q,
            kind: DecisionKind::Reaction
        }
    );
    state.apply(Action::Yes).unwrap();
    assert_eq!(state.armies[0][5], 2);
    assert_eq!(state.armies[0][3], 0);
    assert_eq!(state.rupees[p as usize], 2);
    assert_eq!(state.rupees[q as usize], 2);
    assert_eq!(state.paid_actions, 1);
    assert!(state.used_cards[23]);
}

#[test]
fn safe_house_returns_the_assassins_spy_to_a_chosen_own_card() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    capability(&mut state, p, 42, true);
    give_tableau(&mut state, p, 0);
    give_tableau(&mut state, p, 55);
    give_tableau(&mut state, q, 44);
    state.spies[44].center[p as usize] = 1;
    state
        .apply(Action::Ability {
            card: 0,
            ability: Ability::Assassinate,
        })
        .unwrap();
    state.apply(Action::Card(44)).unwrap();
    state
        .apply(Action::Spy {
            card: 44,
            zone: SpyZone::Center,
        })
        .unwrap();
    assert!(matches!(
        state.expansion.pending,
        ExpansionPending::SafeHouse { .. }
    ));
    state.apply(Action::Card(55)).unwrap();
    assert_eq!(state.spies[55].center[p as usize], 1);
    assert_eq!(state.spies[44].center[p as usize], 0);
    assert_eq!(state.decision.kind, DecisionKind::TakePrize);
    state.apply(Action::No).unwrap();
    assert!(state.discard.contains(&44));
}

#[test]
fn extended_travel_combines_two_steps_with_same_location_adjacency() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    // Circular order: 0(Punjab), 1(Transcaspian), 8(Persia), 55(Punjab), 56(Kabul), 44(Kandahar).
    for id in [0, 1, 8] {
        give_tableau(&mut state, p, id);
    }
    for id in [55, 56, 44] {
        give_tableau(&mut state, q, id);
    }
    assert!(!state.travel_destinations(0).contains(&56));
    capability(&mut state, p, 44, true);
    assert!(state.travel_destinations(0).contains(&55));
    assert!(!state.travel_destinations(0).contains(&56));
    capability(&mut state, p, 41, true);
    assert!(state.travel_destinations(0).contains(&56));
}

#[test]
fn guerrilla_warfare_waives_only_an_effective_rank_one_casualty() {
    for rank in [1, 2] {
        let mut state = game(2);
        let p = state.current_player();
        state.loyalty[p as usize] = Empire::Britain;
        capability(&mut state, p, 52, true);
        state.armies[0][0] = 2;
        state.armies[1][0] = 2;
        state.campaign_rank = rank;
        state.pending = Pending::CampaignAttack {
            card: 41,
            location: 0,
            defender: Empire::Russia,
            left: rank,
        };
        state.set_decision(p, DecisionKind::CampaignAttack);
        state.apply(Action::Attack(Target::Army)).unwrap();
        assert_eq!(state.armies[0][0], if rank == 1 { 2 } else { 1 });
        assert_eq!(state.armies[1][0], 1);
    }
}

#[test]
fn jihad_movement_can_join_destination_armies_and_tribes_before_choosing_losses() {
    let mut state = game(2);
    let p = state.current_player();
    state.loyalty[p as usize] = Empire::Britain;
    state.loyalty[(1 - p) as usize] = Empire::Russia;
    capability(&mut state, p, 51, true);
    give_tableau(&mut state, p, 23);
    state.tribes[p as usize][5] = 1;
    state.tribes[p as usize][3] = 1;
    state.armies[0][3] = 1;
    state.armies[1][3] = 1;
    state.roads[0][6] = 1;
    state
        .apply(Action::Ability {
            card: 23,
            ability: Ability::Campaign,
        })
        .unwrap();
    state.apply(Action::Location(5)).unwrap();
    state
        .apply(Action::BattleGroup {
            armies: 0,
            tribes: 1,
        })
        .unwrap();
    state.apply(Action::Location(3)).unwrap();
    state
        .apply(Action::BattleGroup {
            armies: 0,
            tribes: 1,
        })
        .unwrap();
    assert!(matches!(
        state.expansion.pending,
        ExpansionPending::JoinGroup { location: 3 }
    ));
    state
        .apply(Action::BattleGroup {
            armies: 1,
            tribes: 2,
        })
        .unwrap();
    state.apply(Action::Empire(Empire::Russia)).unwrap();
    state.apply(Action::Attack(Target::Army)).unwrap();
    assert!(matches!(
        state.expansion.pending,
        ExpansionPending::Casualty { location: 3 }
    ));
    state
        .apply(Action::Recycle(RecycleSource::Tribe(3)))
        .unwrap();
    assert_eq!(state.tribes[p as usize][5], 0);
    assert_eq!(state.tribes[p as usize][3], 1);
    assert_eq!(state.armies[0][3], 1);
    assert_eq!(state.armies[1][3], 0);
    assert_eq!(state.expansion.campaign_removals[p as usize], 2);
}

#[test]
fn jihad_defending_tribes_have_army_priority_and_cause_attacker_losses() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    state.loyalty[p as usize] = Empire::Britain;
    state.loyalty[q as usize] = Empire::Russia;
    capability(&mut state, q, 51, true);
    give_tableau(&mut state, p, 23);
    give_tableau(&mut state, q, 55);
    state.armies[0][5] = 2;
    state.tribes[q as usize][5] = 1;
    state.roads[1][6] = 1;
    state
        .apply(Action::Ability {
            card: 23,
            ability: Ability::Campaign,
        })
        .unwrap();
    state.apply(Action::Location(5)).unwrap();
    state.apply(Action::Done).unwrap();
    state.apply(Action::Empire(Empire::Russia)).unwrap();
    assert!(
        !state
            .legal_actions()
            .contains(&Action::Attack(Target::Road(6)))
    );
    state.apply(Action::Attack(Target::Tribe(q))).unwrap();
    assert_eq!(state.armies[0][5], 1);
    assert_eq!(
        state.decision,
        Decision {
            player: q,
            kind: DecisionKind::Overthrow
        }
    );
    state.apply(Action::Card(55)).unwrap();
    assert!(state.discard.contains(&55));
}

#[test]
fn choosing_the_last_jihad_tribe_as_a_mixed_group_casualty_causes_own_overthrow() {
    let mut state = game(2);
    let p = state.current_player();
    state.loyalty[p as usize] = Empire::Britain;
    state.loyalty[(1 - p) as usize] = Empire::Russia;
    capability(&mut state, p, 51, true);
    give_tableau(&mut state, p, 23);
    give_tableau(&mut state, p, 55);
    state.armies[0][5] = 1;
    state.tribes[p as usize][5] = 1;
    state.armies[1][5] = 1;
    state
        .apply(Action::Ability {
            card: 23,
            ability: Ability::Campaign,
        })
        .unwrap();
    state.apply(Action::Location(5)).unwrap();
    state
        .apply(Action::BattleGroup {
            armies: 1,
            tribes: 1,
        })
        .unwrap();
    state.apply(Action::Done).unwrap();
    state.apply(Action::Empire(Empire::Russia)).unwrap();
    state.apply(Action::Attack(Target::Army)).unwrap();
    state
        .apply(Action::Recycle(RecycleSource::Tribe(5)))
        .unwrap();
    assert!(matches!(
        state.expansion.pending,
        ExpansionPending::SelfOverthrow { location: 5 }
    ));
    state.apply(Action::Card(55)).unwrap();
    assert!(state.discard.contains(&55));
    assert_eq!(state.tribes[p as usize][5], 0);
    assert_eq!(state.armies[0][5], 1);
}

#[test]
fn losing_loyalty_to_a_jihad_casualty_ends_the_campaign() {
    let mut state = game(2);
    let p = state.current_player();
    let i = p as usize;
    state.loyalty[i] = Empire::Britain;
    state.loyalty[1 - i] = Empire::Afghan;
    state.starting_loyalty[i] = false;
    state.prizes[i].clear();
    state.rupees[i] = 0;
    capability(&mut state, p, 51, true);
    give_tableau(&mut state, p, 41); // rank-three Campaign
    give_tableau(&mut state, p, 88); // the last British Patriot
    give_tableau(&mut state, p, 149); // Punjab political, Leveraged 2
    state.armies = [[0; LOCATIONS]; 3];
    state.armies[0][5] = 3;
    state.armies[2][5] = 2;
    state.tribes[i] = [0; LOCATIONS];
    state.tribes[i][5] = 1;
    for action in [
        Action::Ability {
            card: 41,
            ability: Ability::Campaign,
        },
        Action::Location(5),
        Action::BattleGroup {
            armies: 2,
            tribes: 1,
        },
        Action::Done,
        Action::Empire(Empire::Afghan),
        Action::Attack(Target::Army),
        Action::Recycle(RecycleSource::Tribe(5)),
        Action::Card(149),
        Action::Card(88),
    ] {
        state.apply(action).unwrap();
    }
    assert_eq!(state.loyalty[i], Empire::Afghan);
    while state.decision.kind == DecisionKind::LeveragedChoice {
        state.apply(state.legal_actions()[0]).unwrap();
    }
    assert_eq!(state.decision.kind, DecisionKind::Turn);
    assert_eq!((state.armies[0][5], state.armies[2][5]), (3, 1));
}

#[test]
fn consolidate_pays_two_per_chosen_unit_to_distinct_market_cards() {
    let mut state = game(2);
    let p = state.current_player();
    give_tableau(&mut state, p, 56); // rank-three host
    state.tribes[p as usize][0] = 1;
    state.rupees[p as usize] = 6;
    state.regime = Mode::Political;
    let wazir = WAZIR_FIRST;
    state
        .apply(Action::Wazir {
            card: wazir,
            action: 0,
        })
        .unwrap();
    state.apply(Action::Card(56)).unwrap();
    state.apply(Action::Amount(3)).unwrap();
    assert_eq!(state.rupees[p as usize], 0);
    assert_eq!(
        state
            .market_rupees
            .iter()
            .flatten()
            .filter(|&&n| n == 1)
            .count(),
        6
    );
    assert_eq!(state.market_rupees.iter().flatten().copied().sum::<u8>(), 6);
    for source in [
        RecycleSource::Tribe(0),
        RecycleSource::Army(0),
        RecycleSource::Road(0),
    ] {
        state.apply(Action::PlaceUnit(source)).unwrap();
        placement(&mut state);
    }
    if matches!(
        state.expansion.pending,
        ExpansionPending::Consolidate { left: 0, .. }
    ) {
        state.apply(Action::Done).unwrap();
    }
    assert_eq!(state.tribes[p as usize][0], 2);
    assert_eq!(state.armies[state.loyalty[p as usize] as usize][0], 1);
    assert_eq!(state.roads[state.loyalty[p as usize] as usize][0], 1);
    assert_eq!(state.paid_actions, 0); // Consolidate is political regardless of the host's mode
}

#[test]
fn fully_imprisoned_cubes_do_not_offer_impossible_play_gift_or_placement_actions() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    state.expansion.prisoners[q as usize][p as usize] = 10;
    give_hand(&mut state, p, 44); // political card needs a personal cube
    give_tableau(&mut state, p, 70); // Gifts transfer remains possible
    let outreach = capability(&mut state, p, 26, true);
    let recruiter = capability(&mut state, p, 28, true);
    assert!(
        !state
            .legal_actions()
            .iter()
            .any(|a| matches!(a, Action::Play { card: 44, .. }))
    );
    assert!(
        !state
            .legal_actions()
            .contains(&Action::Capability(outreach))
    );
    assert!(
        !state
            .legal_actions()
            .contains(&Action::Capability(recruiter))
    );
    assert!(
        !state.placement_actions(p, Some(2)).iter().any(|a| matches!(
            a,
            Action::PlaceUnit(RecycleSource::Tribe(_) | RecycleSource::Spy { .. })
        ))
    );
    state
        .apply(Action::Ability {
            card: 70,
            ability: Ability::Gifts,
        })
        .unwrap();
    assert_eq!(state.legal_actions(), vec![Action::Player(q)]);
}

#[test]
fn a_foreign_military_patriot_checks_its_new_empires_force_pool() {
    let mut state = game(2);
    let p = state.current_player();
    state.loyalty[p as usize] = Empire::Russia;
    state.expansion.force_pools[Empire::Russia as usize] = 0;
    state.expansion.force_pools[Empire::Britain as usize] = 4;
    give_hand(&mut state, p, 42); // British Patriot, rank-three military
    assert!(state.legal_actions().contains(&Action::Play {
        card: 42,
        side: Side::Left
    }));
    state.expansion.force_pools[Empire::Russia as usize] = 4;
    state.expansion.force_pools[Empire::Britain as usize] = 0;
    assert!(!state.legal_actions().contains(&Action::Play {
        card: 42,
        side: Side::Left
    }));
}

#[test]
fn garrison_and_cylinder_augments_need_an_available_empire_force_pool() {
    let mut state = game(2);
    let p = state.current_player();
    let empire = state.loyalty[p as usize] as usize;
    state.expansion.force_pools[empire] = 0;
    give_hand(&mut state, p, 55); // political card with mandatory Garrison
    give_tableau(&mut state, p, 64); // economic augment would require a road
    assert!(!state.legal_actions().contains(&Action::Play {
        card: 55,
        side: Side::Left
    }));
    assert!(!state.augment_targets(p).contains(&64));
}

#[test]
fn a_later_play_impact_can_recycle_the_spy_placed_by_its_informants() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    state.expansion.prisoners[q as usize][p as usize] = 7;
    state.tribes[p as usize][0] = 3;
    give_hand(&mut state, p, 56); // Garrison, Informants, then three political impacts
    state
        .apply(Action::Play {
            card: 56,
            side: Side::Left,
        })
        .unwrap();
    state
        .apply(Action::Recycle(RecycleSource::Tribe(0)))
        .unwrap();
    assert_eq!(state.spies[56].center[p as usize], 1);
    for _ in 0..2 {
        state
            .apply(Action::Recycle(RecycleSource::Tribe(0)))
            .unwrap();
    }
    let new_spy = Action::Recycle(RecycleSource::Spy {
        card: 56,
        zone: SpyZone::Center,
    });
    assert!(state.legal_actions().contains(&new_spy));
    state.apply(new_spy).unwrap();
    assert_eq!(state.spies[56].center[p as usize], 0);
    assert_eq!(state.tribes[p as usize][3], 3);
    assert_eq!(state.cubes_used(p), 10);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
}

#[test]
fn a_single_available_cube_can_be_recycled_between_all_three_play_impacts() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    state.expansion.prisoners[q as usize][p as usize] = 9;
    give_hand(&mut state, p, 56);
    assert!(state.legal_actions().contains(&Action::Play {
        card: 56,
        side: Side::Left
    }));
    state
        .apply(Action::Play {
            card: 56,
            side: Side::Left,
        })
        .unwrap();
    placement(&mut state);
    assert_eq!(state.tribes[p as usize][3], 1);
    assert_eq!(state.spies[56].center[p as usize], 0);
    assert_eq!(state.expansion.prisoners[q as usize][p as usize], 9);
    assert_eq!(state.cubes_used(p), 10);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
}

#[test]
fn logistical_innovations_preserves_only_the_owners_tribes_and_loyal_cylinders() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    state.loyalty[p as usize] = Empire::Britain;
    state.loyalty[q as usize] = Empire::Russia;
    capability(&mut state, p, 37, true);
    state.tribes[p as usize][0] = 3;
    state.tribes[q as usize][0] = 3;
    state.armies[Empire::Britain as usize][0] = 3;
    state.armies[Empire::Russia as usize][0] = 3;
    state.roads[Empire::Britain as usize][0] = 3;
    state.roads[Empire::Russia as usize][0] = 3;
    state.purge_map();
    assert_eq!(state.tribes[p as usize][0], 3);
    assert_eq!(state.tribes[q as usize][0], 1);
    assert_eq!(state.armies[Empire::Britain as usize][0], 3);
    assert_eq!(state.armies[Empire::Russia as usize][0], 1);
    assert_eq!(state.roads[Empire::Britain as usize][0], 3);
    assert_eq!(state.roads[Empire::Russia as usize][0], 1);
}

#[test]
fn charismatic_courtiers_skips_even_unaffordable_tribe_payments() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    capability(&mut state, p, 45, true);
    give_hand(&mut state, p, 56);
    state.tribes[q as usize][3] = 3;
    state.rupees[p as usize] = 0;
    state
        .apply(Action::Play {
            card: 56,
            side: Side::Left,
        })
        .unwrap();
    assert!(state.tableaus[p as usize].contains(&56));
    assert_eq!(state.rupees[p as usize], 0);
    assert_ne!(state.decision.kind, DecisionKind::PlayPay);
}

#[test]
fn harem_and_political_machine_remove_their_respective_limits() {
    let mut state = game(2);
    let p = state.current_player();
    capability(&mut state, p, 47, true);
    capability(&mut state, p, 54, true);
    for id in 0..10 {
        give_hand(&mut state, p, id);
    }
    for id in 10..20 {
        give_tableau(&mut state, p, id);
    }
    assert!(state.hand_size(p) > state.hands[p as usize].len());
    assert!(state.tableau_size(p) > state.tableaus[p as usize].len());
}

#[test]
fn cruelty_does_not_carry_a_lone_discard_to_a_later_turn() {
    let mut state = game(2);
    let p = state.current_player();
    capability(&mut state, p, 48, true);
    give_hand(&mut state, p, 44);
    give_hand(&mut state, p, 55);
    state.apply(Action::Discard { card: 44 }).unwrap();
    assert_eq!(state.expansion.cruelty_discards, 1);
    state.paid_actions = 2; // E1.1: a turn ends only after its two actions
    state.apply(Action::Done).unwrap();
    assert_eq!(state.expansion.cruelty_discards, 0);
    state.paid_actions = 2;
    state.apply(Action::Done).unwrap();
    assert_eq!(state.current_player(), p);
    state.apply(Action::Discard { card: 55 }).unwrap();
    assert_eq!(state.decision.kind, DecisionKind::Turn);
    assert_eq!(state.rupees[p as usize], 4);
}

#[test]
fn cruelty_rewards_each_pair_within_one_turn_without_spending_actions() {
    let mut state = game(2);
    let p = state.current_player();
    let q = 1 - p;
    capability(&mut state, p, 48, true);
    for id in [44, 55, 56, 64] {
        give_hand(&mut state, p, id);
    }
    for (index, id) in [44, 55, 56, 64].into_iter().enumerate() {
        state.apply(Action::Discard { card: id }).unwrap();
        if index % 2 == 1 {
            assert_eq!(state.decision.kind, DecisionKind::CapabilityAction);
            state.apply(Action::Player(q)).unwrap();
        }
    }
    assert_eq!(state.rupees[p as usize], 6);
    assert_eq!(state.paid_actions, 0);
}

#[test]
fn inactive_capabilities_leave_at_a_purge_but_active_ones_survive() {
    let mut state = game(2);
    let p = state.current_player();
    let active = capability(&mut state, p, 48, true);
    let inactive = capability(&mut state, p, 47, false);
    state.discard_inactive_capabilities();
    assert!(state.expansion.capabilities[p as usize].contains(&active));
    assert!(!state.expansion.capabilities[p as usize].contains(&inactive));
    assert!(state.discard.contains(&inactive));
}

#[test]
fn headline_force_changes_match_all_six_printed_supply_events() {
    for (asset, expected) in [
        (1, [6, 8, 7]),
        (2, [10, 6, 7]),
        (3, [12, 8, 7]),
        (8, [10, 8, 8]),
        (9, [12, 8, 6]),
        (22, [6, 8, 7]),
    ] {
        let mut state = game(2);
        state.loyalty[0] = Empire::Afghan;
        state.loyalty[1] = Empire::Britain;
        state.resolve_headline(expansion_id(asset));
        assert_eq!(
            state.expansion.force_pools, expected,
            "headline asset {asset}"
        );
        if asset == 8 {
            assert_eq!(state.rupees[0], 6);
        }
        if asset == 9 {
            assert_eq!(state.rupees[1], 6);
        }
    }
}

#[test]
fn force_loss_removes_reserve_first_then_prompts_the_active_player() {
    let mut state = game(2);
    let p = state.current_player();
    state.armies[Empire::Britain as usize][0] = 8;
    state.resolve_headline(expansion_id(1));
    assert_eq!(state.expansion.force_pools[0], 6);
    assert_eq!(state.decision.player, p);
    assert!(matches!(
        state.expansion.pending,
        ExpansionPending::Removal { left: 2, .. }
    ));
    for _ in 0..2 {
        state
            .apply(Action::RemoveUnit(MapUnit::Army {
                empire: Empire::Britain,
                location: 0,
            }))
            .unwrap();
    }
    assert_eq!(state.armies[0][0], 6);
    assert_eq!(
        state.free_cylinders(p),
        state.expansion.force_pools[state.loyalty[p as usize] as usize]
            .saturating_sub(state.cylinders_used(state.loyalty[p as usize]))
    );
}

#[test]
fn women_of_kabul_uses_spy_owner_loyalty_and_only_kabul_cards() {
    let mut state = game(2);
    state.loyalty[0] = Empire::Britain;
    state.loyalty[1] = Empire::Russia;
    give_tableau(&mut state, 1, 56);
    give_tableau(&mut state, 1, 55);
    state.spies[56].center[0] = 1;
    state.spies[56].prize[1] = 1;
    state.spies[55].center[0] = 1;
    state.resolve_headline(expansion_id(4));
    assert_eq!(state.expansion.force_pools[2], 8);
    assert_eq!(state.spies[56].center[0], 0);
    assert_eq!(state.spies[56].prize[1], 1);
    assert_eq!(state.spies[55].center[0], 1);
}

#[test]
fn each_resurgent_pot_is_distinct_and_rounds_independently() {
    let mut state = game(3);
    state.rupees[..3].copy_from_slice(&[7, 4, 2]);
    for asset in [5, 6, 7] {
        state.resolve_headline(expansion_id(asset));
    }
    assert_eq!(
        state
            .expansion
            .pots
            .iter()
            .map(|&(_, n)| n)
            .collect::<Vec<_>>(),
        vec![6, 3, 1]
    );
    assert_eq!(&state.rupees[..3], &[1, 1, 1]);
    state.finish_topple_effects();
    assert_eq!(&state.rupees[..3], &[4, 4, 4]);
    assert!(state.expansion.pots.is_empty());
}

#[test]
fn confidence_failure_forces_half_of_each_private_hand() {
    let mut state = game(2);
    give_hand(&mut state, 0, 0);
    give_hand(&mut state, 0, 1);
    give_hand(&mut state, 0, 2);
    give_hand(&mut state, 1, 3);
    give_hand(&mut state, 1, 4);
    state.resolve_headline(expansion_id(10));
    while matches!(state.expansion.pending, ExpansionPending::Confidence { .. }) {
        let actor = state.decision.player;
        assert!(
            state.view(Some(1 - actor))["options"]
                .as_array()
                .unwrap()
                .is_empty()
        );
        let action = state.legal_actions()[0];
        state.apply(action).unwrap();
    }
    assert_eq!(state.hands[0].len(), 2);
    assert_eq!(state.hands[1].len(), 1);
    assert_eq!(state.standard_discards, 0);
}

#[test]
fn persian_imperialism_cancels_isolation_and_offers_the_ruler_three_armies() {
    let mut state = game(2);
    let p = state.current_player();
    state.expansion.isolated[1] = true;
    state.tribes[p as usize][1] = 1;
    state.resolve_headline(expansion_id(11));
    assert!(!state.expansion.isolated[1]);
    assert_eq!(state.expansion.force_pools[1], 10);
    for _ in 0..3 {
        state.apply(Action::Yes).unwrap();
        placement(&mut state);
    }
    assert_eq!(state.armies[state.loyalty[p as usize] as usize][1], 3);
}

#[test]
fn famine_blocks_punjab_tax_and_all_punjab_wazir_actions_until_topple() {
    let mut state = game(2);
    let p = state.current_player();
    give_tableau(&mut state, p, 55);
    let q = 1 - p;
    give_tableau(&mut state, q, 64);
    state.tribes[p as usize][5] = 1;
    state.rupees[p as usize] = 8;
    assert!(state.ability_available(p, 55, Ability::Tax));
    state.resolve_headline(expansion_id(12));
    assert_eq!(state.regime, Mode::Military);
    assert!(!state.ability_available(p, 55, Ability::Tax));
    assert!(!state.expansion_turn_actions().iter().any(
        |a| matches!(a, Action::Wazir { card, .. } if crate::cards::card(*card).location == 5)
    ));
    state.finish_topple_effects();
    assert!(state.ability_available(p, 55, Ability::Tax));
}

#[test]
fn benign_neglect_gives_each_player_one_rupee_and_changes_the_regime() {
    let mut state = game(3);
    state.resolve_headline(expansion_id(13));
    assert_eq!(&state.rupees[..3], &[5, 5, 5]);
    assert_eq!(state.regime, Mode::Economic);
}

#[test]
fn both_isolation_headlines_clear_local_map_units_but_preserve_tableau_spies() {
    for (asset, location, tableau_card) in [(14, 0, 1), (15, 1, 8)] {
        let mut state = game(2);
        let p = state.current_player();
        let q = 1 - p;
        give_tableau(&mut state, q, tableau_card);
        give_hand(&mut state, p, if location == 0 { 41 } else { 60 });
        state.spies[tableau_card as usize].center[p as usize] = 1;
        state.tribes[p as usize][location as usize] = 2;
        state.armies[0][location as usize] = 2;
        let connection = connections_at(location).next().unwrap();
        state.roads[1][connection as usize] = 2;
        state.resolve_headline(expansion_id(asset));
        assert_eq!(state.tribes[p as usize][location as usize], 0);
        assert_eq!(state.armies[0][location as usize], 0);
        assert_eq!(state.roads[1][connection as usize], 2); // roads occupy connections, not the isolated region
        assert_eq!(state.spies[tableau_card as usize].center[p as usize], 1);
        assert!(
            !state.legal_actions().iter().any(
                |a| matches!(a, Action::Play { card:id, .. } if card(*id).location == location)
            )
        );
    }
}

#[test]
fn riots_allow_the_kabul_ruler_to_choose_four_units_including_own_units() {
    let mut state = game(2);
    let p = state.current_player();
    state.tribes[p as usize][3] = 4;
    state.resolve_headline(expansion_id(17));
    assert_eq!(state.decision.player, p);
    for _ in 0..4 {
        state
            .apply(Action::RemoveUnit(MapUnit::Tribe {
                player: p,
                location: 3,
            }))
            .unwrap();
    }
    assert_eq!(state.tribes[p as usize][3], 0);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
}

#[test]
fn riots_can_remove_an_adjacent_road_but_not_a_tableau_spy() {
    let mut state = game(2);
    let p = state.current_player();
    state.tribes[p as usize][3] = 1;
    state.roads[1][6] = 1; // Kabul-Punjab
    give_tableau(&mut state, p, 56);
    state.spies[56].center[p as usize] = 1;
    state.resolve_headline(expansion_id(17));
    let road = Action::RemoveUnit(MapUnit::Road {
        empire: Empire::Russia,
        connection: 6,
    });
    assert!(state.legal_actions().contains(&road));
    state.apply(road).unwrap();
    state
        .apply(Action::RemoveUnit(MapUnit::Tribe {
            player: p,
            location: 3,
        }))
        .unwrap();
    assert_eq!(state.spies[56].center[p as usize], 1);
}

#[test]
fn bad_weather_counts_only_the_next_three_removed_headlines() {
    let mut state = game(2);
    let p = state.current_player();
    give_tableau(&mut state, p, 23);
    state.armies[state.loyalty[p as usize] as usize][0] = 1;
    state.headline_removed();
    state.resolve_headline(expansion_id(18));
    assert_eq!(state.expansion.weather, 3);
    assert!(!state.ability_available(p, 23, Ability::Campaign));
    for expected in [2, 1, 0] {
        state.headline_removed();
        assert_eq!(state.expansion.weather, expected);
    }
    assert!(state.ability_available(p, 23, Ability::Campaign));
}

#[test]
fn europe_frustrated_has_no_favor_targets_in_full_expansion() {
    let mut state = game(2);
    let p = state.current_player();
    give_tableau(&mut state, p, 0);
    state.gifts[p as usize][0] = true;
    state.resolve_headline(expansion_id(20));
    assert!(state.tableaus[p as usize].contains(&0));
    assert!(state.gifts[p as usize][0]);
    assert!(state.favor.iter().all(Option::is_none));
}

#[test]
fn overhead_counts_active_and_inactive_capabilities_but_excludes_augments() {
    let mut state = game(2);
    let p = state.current_player();
    let first = capability(&mut state, p, 47, true);
    let second = capability(&mut state, p, 24, false);
    give_tableau(&mut state, p, 44);
    state.expansion.augments.push((44, expansion_id(23)));
    state.resolve_headline(expansion_id(21));
    assert_eq!(state.decision.player, p);
    state.apply(Action::Yes).unwrap();
    assert_eq!(state.rupees[p as usize], 2);
    assert_eq!(state.market_rupees.iter().flatten().copied().sum::<u8>(), 2);
    assert!(state.expansion.capabilities[p as usize].contains(&first));
    assert!(state.expansion.capabilities[p as usize].contains(&second));
}

#[test]
fn odd_overhead_payment_offers_the_row_choice_to_the_paying_player() {
    let mut state = game(2);
    let p = state.current_player();
    capability(&mut state, p, 47, true);
    state.resolve_headline(expansion_id(21));
    state.apply(Action::Yes).unwrap();
    assert_eq!(
        state.decision,
        Decision {
            player: p,
            kind: DecisionKind::PaymentRow
        }
    );
    state.apply(Action::Market { row: 1, col: 5 }).unwrap();
    assert_eq!(state.rupees[p as usize], 3);
    assert_eq!(state.market_rupees[1][5], 1);
    assert_eq!(state.market_rupees[0][5], 0);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
}

#[test]
fn cleanup_waits_for_an_odd_overhead_payment_before_shifting_market_cards() {
    let mut state = game(2);
    let p = state.current_player();
    capability(&mut state, p, 47, true);
    let overhead = expansion_id(21);
    extract(&mut state, overhead);
    let first = state.market[0][0];
    state.market[0][0] = Some(overhead);
    state.place[overhead as usize] = Place::Market(0, 0);
    if let Some(id) = first {
        state.place[id as usize] = Place::Discard;
        state.discard.push(id);
    }
    // Keep the other zero-cost slot harmless and preserve both rightmost cards.
    extract(&mut state, 55);
    if let Some(id) = state.market[1][0].replace(55) {
        state.place[id as usize] = Place::Discard;
        state.discard.push(id);
    }
    state.place[55] = Place::Market(1, 0);
    let rightmost = state.market[1][5].unwrap();
    state.paid_actions = 2; // E1.1: a turn ends only after its two actions
    state.apply(Action::Done).unwrap();
    assert_eq!(state.current_player(), p);
    state.apply(Action::Yes).unwrap();
    assert_eq!(state.decision.kind, DecisionKind::PaymentRow);
    assert_eq!(state.current_player(), p);
    assert_eq!(state.market[1][5], Some(rightmost));
    state.apply(Action::Market { row: 1, col: 5 }).unwrap();
    assert_ne!(state.current_player(), p);
    let slot = state
        .market_cards()
        .into_iter()
        .find(|&(_, _, id)| id == rightmost)
        .unwrap();
    assert_eq!(state.market_rupees[slot.0 as usize][slot.1 as usize], 1);
}

#[test]
fn koh_i_noor_is_not_offered_mid_action_when_paying_would_strand_the_action() {
    let mut state = game(2);
    let p = state.current_player();
    let id = capability(&mut state, p, 35, false);
    // Gift recipient chosen; the gift itself needs one more rupee.
    state.pending = Pending::Gift {
        rank: 2,
        recipient: Some(1 - p),
    };
    state.set_decision(p, DecisionKind::GiftAmount);
    state.rupees[p as usize] = 2;
    state.check_capability_activation();
    assert_eq!(state.decision.kind, DecisionKind::GiftAmount);
    assert!(!state.legal_actions().is_empty());
    state.rupees[p as usize] = 3;
    state.check_capability_activation();
    assert!(matches!(state.expansion.pending, ExpansionPending::Activation(card) if card == id));

    // Wazir Consolidate is paid two rupees after the host is chosen.
    let mut state = game(2);
    let p = state.current_player();
    capability(&mut state, p, 35, false);
    state.expansion.pending = ExpansionPending::WazirHost {
        wazir: WAZIR_FIRST,
        action: 0,
    };
    state.set_decision(p, DecisionKind::WazirHost);
    state.rupees[p as usize] = 2;
    state.check_capability_activation();
    assert!(matches!(
        state.expansion.pending,
        ExpansionPending::WazirHost { .. }
    ));

    // A hand-sale buyer has offered a price the seller may still accept.
    let mut state = game(2);
    let p = state.current_player();
    capability(&mut state, p, 35, false);
    let id = state.hands[1 - p as usize].first().copied().unwrap_or(0);
    give_hand(&mut state, 1 - p, id);
    state.pending = Pending::HandSale {
        seller: 1 - p,
        price: 1,
        card: None,
    };
    state.set_decision(1 - p, DecisionKind::HandSaleCard);
    state.rupees[p as usize] = 2;
    state.check_capability_activation();
    assert_eq!(state.decision.kind, DecisionKind::HandSaleCard);

    // Capability 26 names a location before charging its two rupees.
    let mut state = game(2);
    let p = state.current_player();
    capability(&mut state, p, 35, false);
    state.expansion.pending = ExpansionPending::Capability {
        asset: 26,
        stage: 0,
        source: 0,
    };
    state.set_decision(p, DecisionKind::CapabilityAction);
    state.rupees[p as usize] = 3;
    state.check_capability_activation();
    assert!(matches!(
        state.expansion.pending,
        ExpansionPending::Capability { .. }
    ));

    // Battle groups wait until a campaign that began without them is over.
    let mut state = game(2);
    let p = state.current_player();
    let id = capability(&mut state, p, 51, false);
    assert!(state.activation_leaves_a_choice(id, p));
    state.pending = Pending::CampaignAttack {
        card: 0,
        location: 0,
        defender: Empire::Russia,
        left: 1,
    };
    state.set_decision(p, DecisionKind::CampaignAttack);
    assert!(!state.activation_leaves_a_choice(id, p));

    // A Gifts ability waiting on its Badal boost needs a rupee left after paying.
    let mut state = game(2);
    let p = state.current_player();
    capability(&mut state, p, 35, false);
    state.pending = Pending::Ability {
        card: 0,
        ability: Ability::Gifts,
        rank: 1,
    };
    state.set_decision(p, DecisionKind::BadalSpend);
    state.rupees[p as usize] = 2;
    state.check_capability_activation();
    assert_eq!(state.decision.kind, DecisionKind::BadalSpend);
}
