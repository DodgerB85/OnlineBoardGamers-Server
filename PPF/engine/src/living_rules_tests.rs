use super::tests::{extract, give_hand, give_tableau, start};
use super::*;

#[test]
fn hand_sale_refusal_spends_nothing_and_hides_seller_choices() {
    let mut state = start(3, 202);
    let buyer = state.current_player();
    let seller = (buyer + 1) % state.players;
    give_hand(&mut state, seller, 44);
    state.regime = Mode::Military;
    state.apply(Action::PurchasePlayer(seller)).unwrap();
    state.apply(Action::Card(44)).unwrap();
    assert!(state.view(Some(buyer))["context"].is_null());
    assert_eq!(state.view(Some(seller))["context"]["card"], 44);
    state.apply(Action::Amount(3)).unwrap();
    state.apply(Action::No).unwrap();
    assert_eq!(state.paid_actions, 0);
    assert_eq!(state.rupees[buyer as usize], 4);
    assert!(state.hands[seller as usize].contains(&44));
    // A refused seller cannot be asked again this turn; another seat can.
    assert!(
        !state
            .legal_actions()
            .contains(&Action::PurchasePlayer(seller))
    );
    let other = (buyer + 2) % state.players;
    give_hand(&mut state, other, 45);
    state.apply(Action::PurchasePlayer(other)).unwrap();
    state.apply(Action::Card(45)).unwrap();
    state.apply(Action::Amount(3)).unwrap();
    state.apply(Action::Yes).unwrap();
    assert_eq!(state.rupees[buyer as usize], 1); // negotiated prices are not doubled
    assert_eq!(state.rupees[other as usize], 7);
    assert_eq!(state.paid_actions, 1);
}

#[test]
fn gifts_transfer_remains_available_with_every_gift_slot_filled() {
    let mut state = start(2, 203);
    let p = state.current_player();
    let q = 1 - p;
    give_tableau(&mut state, p, 70); // rank-two Gifts
    state.regime = Mode::Economic;
    state.gifts[p as usize] = [true; 3];
    let market = state.market_rupees;
    state
        .apply(Action::Ability {
            card: 70,
            ability: Ability::Gifts,
        })
        .unwrap();
    assert_eq!(state.legal_actions(), vec![Action::Player(q)]);
    state.apply(Action::Player(q)).unwrap();
    assert_eq!(
        state.legal_actions(),
        vec![Action::Amount(1), Action::Amount(2)]
    );
    assert!(state.apply(Action::Amount(3)).is_err());
    state.apply(Action::Amount(2)).unwrap();
    assert_eq!(state.rupees[p as usize], 2);
    assert_eq!(state.rupees[q as usize], 6);
    assert_eq!(state.market_rupees, market);
    assert_eq!(state.paid_actions, 0);
    assert!(state.used_cards[70]);
}

#[test]
fn the_observation_shows_who_a_gift_goes_to() {
    let mut state = start(3, 203);
    let p = state.current_player();
    give_tableau(&mut state, p, 70);
    state.gifts[p as usize] = [true; 3];
    state
        .apply(Action::Ability {
            card: 70,
            ability: Ability::Gifts,
        })
        .unwrap();
    let seen = |to: u8| {
        let mut s = state.clone();
        s.apply(Action::Player(to)).unwrap();
        let mut obs = vec![0.0; features::OBSERVATION_SIZE];
        s.observe(p, &mut obs);
        obs
    };
    assert_ne!(seen((p + 1) % 3), seen((p + 2) % 3));
}

#[test]
fn badal_can_raise_the_gifts_transfer_limit() {
    let mut state = State::new(Config {
        players: 2,
        seed: 216,
        badal: true,
        ..Config::default()
    })
    .unwrap();
    while state.decision.kind == DecisionKind::SetupLoyalty {
        state.apply(state.legal_actions()[0]).unwrap();
    }
    let p = state.current_player();
    let q = 1 - p;
    give_tableau(&mut state, p, 70);
    state.badal[p as usize] = 1;
    state.badal_bank = 9;
    state
        .apply(Action::Ability {
            card: 70,
            ability: Ability::Gifts,
        })
        .unwrap();
    assert_eq!(state.decision.kind, DecisionKind::BadalSpend);
    state.apply(Action::Amount(1)).unwrap();
    state.apply(Action::Player(q)).unwrap();
    assert!(state.legal_actions().contains(&Action::Amount(3)));
    state.apply(Action::Amount(3)).unwrap();
    assert_eq!(state.rupees[p as usize], 1);
    assert_eq!(state.rupees[q as usize], 7);
}

#[test]
fn tax_requires_a_tribe_and_the_lead_against_every_player() {
    let mut state = start(3, 204);
    let p = state.current_player();
    let q = (p + 1) % state.players;
    state.loyalty[p as usize] = Empire::Britain;
    state.loyalty[q as usize] = Empire::Russia;
    give_tableau(&mut state, p, 25);
    give_tableau(&mut state, q, 56);
    state.armies[Empire::Britain as usize][3] = 4;
    assert!(!state.ability_available(p, 25, Ability::Tax));
    state.tribes[p as usize][3] = 1;
    assert!(state.ability_available(p, 25, Ability::Tax));
    state.armies[Empire::Russia as usize][3] = 6;
    assert!(!state.ability_available(p, 25, Ability::Tax)); // army-only rival blocks the lead
}

#[test]
fn tax_qualifies_by_tableau_instead_of_tribes_or_roads() {
    let mut state = start(2, 205);
    let p = state.current_player();
    let q = 1 - p;
    state.tribes[q as usize][3] = 2;
    state.roads[state.loyalty[q as usize] as usize][6] = 1;
    assert_eq!(state.taxable(q, 3), 0);
    give_tableau(&mut state, q, 56);
    state.tribes[q as usize][3] = 0;
    state.roads = [[0; CONNECTIONS]; 3];
    assert_eq!(state.taxable(q, 3), 4);
    give_tableau(&mut state, q, 65); // two economic stars shelter two rupees
    assert_eq!(state.taxable(q, 3), 2);
}

#[test]
fn tax_budget_can_be_split_between_market_and_player() {
    let mut state = start(2, 206);
    let p = state.current_player();
    let q = 1 - p;
    give_tableau(&mut state, p, 56); // rank-three Kabul Tax
    give_tableau(&mut state, q, 25);
    state.tribes[p as usize][3] = 1;
    extract(&mut state, 65);
    state.market[0][0] = Some(65);
    state.place[65] = Place::Market(0, 0);
    state.market_rupees[0][0] = 2;
    state
        .apply(Action::Ability {
            card: 56,
            ability: Ability::Tax,
        })
        .unwrap();
    assert!(
        state
            .legal_actions()
            .contains(&Action::Market { row: 0, col: 0 })
    );
    state.apply(Action::Market { row: 0, col: 0 }).unwrap();
    state.apply(Action::Amount(2)).unwrap();
    assert_eq!(state.decision.kind, DecisionKind::TaxTake);
    state.apply(Action::Player(q)).unwrap();
    assert_eq!(state.legal_actions(), vec![Action::Amount(1)]);
    state.apply(Action::Amount(1)).unwrap();
    assert_eq!(state.rupees[p as usize], 7);
    assert_eq!(state.rupees[q as usize], 3);
    assert_eq!(state.market_rupees[0][0], 0);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
}

#[test]
fn odd_special_payment_lets_payer_choose_the_row_and_blocks_that_card() {
    let mut state = start(2, 207);
    let p = state.current_player();
    let old = state.market_rupees;
    assert!(state.pay_rightmost(p, 3));
    assert_eq!(state.rupees[p as usize], 1);
    assert_eq!(state.market_rupees[0][5], old[0][5] + 1);
    assert_eq!(state.market_rupees[1][5], old[1][5] + 1);
    state.start_interrupt();
    assert_eq!(state.decision.kind, DecisionKind::PaymentRow);
    assert_eq!(
        state.legal_actions(),
        vec![
            Action::Market { row: 0, col: 4 },
            Action::Market { row: 1, col: 4 }
        ]
    );
    state.apply(Action::Market { row: 1, col: 4 }).unwrap();
    assert_eq!(state.market_rupees[0][4], old[0][4]);
    assert_eq!(state.market_rupees[1][4], old[1][4] + 1);
    assert!(state.blocked[state.market[1][4].unwrap() as usize]);
    assert!(!state.blocked[state.market[0][4].unwrap() as usize]);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
}

#[test]
fn rightmost_payment_skips_both_empty_slots_and_keeps_all_rupees() {
    let mut state = start(2, 208);
    let p = state.current_player();
    state.market[0][5] = None;
    state.market[1][5] = None;
    assert!(state.pay_rightmost(p, 4));
    assert_eq!(state.market_rupees.iter().flatten().copied().sum::<u8>(), 4);
    assert_eq!(state.market_rupees[0][4], 1);
    assert_eq!(state.market_rupees[1][4], 1);
    assert_eq!(state.market_rupees[0][3], 1);
    assert_eq!(state.market_rupees[1][3], 1);
}

#[test]
fn travel_can_choose_center_despite_an_available_influence_band() {
    let mut state = start(2, 209);
    let p = state.current_player();
    give_tableau(&mut state, p, 1);
    give_tableau(&mut state, 1 - p, 9);
    state.spies[1].center[p as usize] = 1;
    state
        .apply(Action::Ability {
            card: 1,
            ability: Ability::Travel,
        })
        .unwrap();
    state
        .apply(Action::Spy {
            card: 1,
            zone: SpyZone::Center,
        })
        .unwrap();
    state.apply(Action::Card(9)).unwrap();
    assert!(
        state
            .legal_actions()
            .contains(&Action::Band(BandKind::Prize))
    );
    assert!(state.legal_actions().contains(&Action::Done));
    state.apply(Action::Done).unwrap();
    assert_eq!(state.spies[9].center[p as usize], 1);
    assert_eq!(state.spies[9].prize[p as usize], 0);
}

#[test]
fn counter_espionage_shares_its_rank_across_several_cards() {
    let mut state = start(2, 210);
    let p = state.current_player();
    let q = 1 - p;
    give_tableau(&mut state, p, 7);
    for id in [44, 55] {
        give_tableau(&mut state, q, id);
        state.spies[id as usize].center[p as usize] = 1;
        state.spies[id as usize].center[q as usize] = 1;
    }
    state
        .apply(Action::Ability {
            card: 7,
            ability: Ability::CounterEspionage,
        })
        .unwrap();
    state.apply(Action::Card(44)).unwrap();
    state
        .apply(Action::RemoveSpy {
            player: q,
            zone: SpyZone::Center,
        })
        .unwrap();
    assert_eq!(state.decision.kind, DecisionKind::CounterTarget);
    state.apply(Action::Card(55)).unwrap();
    state
        .apply(Action::RemoveSpy {
            player: q,
            zone: SpyZone::Center,
        })
        .unwrap();
    assert_eq!(state.spies[44].center[q as usize], 0);
    assert_eq!(state.spies[55].center[q as usize], 0);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
    assert_eq!(state.paid_actions, 1);
}

#[test]
fn bribing_a_foreign_patriot_changes_loyalty_without_a_choice() {
    let mut state = start(2, 211);
    let p = state.current_player();
    let q = 1 - p;
    state.loyalty[p as usize] = Empire::Russia;
    give_tableau(&mut state, p, 5);
    give_tableau(&mut state, p, 8); // Russian Patriot must leave
    give_tableau(&mut state, q, 0); // British Patriot
    state.gifts[p as usize][0] = true;
    state.spies[0].center[p as usize] = 1;
    state.rupees[p as usize] = 6;
    state
        .apply(Action::Ability {
            card: 5,
            ability: Ability::Bribe,
        })
        .unwrap();
    state.apply(Action::Card(0)).unwrap();
    state.apply(Action::Side(Side::Right)).unwrap();
    assert_eq!(state.loyalty[p as usize], Empire::Britain);
    assert!(!state.tableaus[p as usize].contains(&8));
    assert!(!state.gifts[p as usize][0]);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
}

#[test]
fn culling_returns_to_hand_and_allows_free_discard_of_an_older_hand_card() {
    let mut state = start(3, 212);
    let p = state.current_player();
    let left = state.order[(state.turn as usize + 1) % state.players as usize];
    give_tableau(&mut state, left, 55);
    give_tableau(&mut state, left, 56);
    give_hand(&mut state, left, 44);
    state.topples_left = 3;
    state.regime = Mode::Economic;
    state.resolve_topple();
    assert_eq!(state.decision.player, left);
    assert_eq!(state.decision.kind, DecisionKind::PurgeCard);
    state.apply(Action::Card(55)).unwrap();
    assert!(state.hands[left as usize].contains(&55));
    assert_eq!(state.decision.kind, DecisionKind::CullDiscard);
    state.apply(Action::Discard { card: 44 }).unwrap();
    state.apply(Action::Discard { card: 55 }).unwrap();
    assert_eq!(state.paid_actions, 0);
    assert_eq!(state.standard_discards, 0);
    assert_eq!(state.rupees[left as usize], 4);
    while state.decision.kind == DecisionKind::CullDiscard {
        state.apply(Action::Done).unwrap();
    }
    assert_eq!(state.current_player(), p);
    assert_eq!(state.decision.kind, DecisionKind::Turn);
}

#[test]
fn returning_leveraged_card_charges_debt_once_before_british_payout() {
    let mut state = start(2, 213);
    let p = state.current_player();
    state.loyalty[p as usize] = Empire::Britain;
    state.loyalty[(1 - p) as usize] = Empire::Russia;
    state.rupees[p as usize] = 0;
    state.gifts[p as usize][0] = true;
    state.tribes[p as usize][0] = 1;
    give_tableau(&mut state, p, 64); // rank-one Leveraged
    state.update_favor();
    assert_eq!(state.favor[Empire::Britain as usize], Some(p));
    state.return_tableau_to_hand(p, 64);
    assert_eq!(state.rupees[p as usize], 0);
    assert_eq!(state.leveraged_queue, vec![(p, 1)]);
    state.start_interrupt();
    state
        .apply(Action::Recycle(RecycleSource::Tribe(0)))
        .unwrap();
    assert_eq!(state.rupees[p as usize], 1);
    state.pending = Pending::CullDiscard {
        index: 0,
        honeymoon: false,
    };
    state.set_decision(p, DecisionKind::CullDiscard);
    state.apply(Action::Discard { card: 64 }).unwrap();
    assert_eq!(state.rupees[p as usize], 1);
    assert!(state.leveraged_queue.is_empty());
}

#[test]
fn european_arms_cannot_raise_an_effective_rank_three_campaign() {
    let mut state = start(2, 214);
    let p = state.current_player();
    state.loyalty[p as usize] = Empire::Britain;
    state.armies[Empire::Britain as usize][0] = 3;
    state.armies[Empire::Russia as usize][0] = 3;
    state.favor[Empire::Russia as usize] = Some(p);
    state.campaign_rank = 3;
    state.pending = Pending::CampaignAttack {
        card: 41,
        location: 0,
        defender: Empire::Russia,
        left: 3,
    };
    state.set_decision(p, DecisionKind::CampaignAttack);
    assert!(!state.legal_actions().contains(&Action::Yes));
    state.campaign_rank = 2;
    assert!(state.legal_actions().contains(&Action::Yes));
}

#[test]
fn a_turn_may_pass_early_and_ends_by_itself_after_two_actions() {
    // Q1 (RULES_CLARIFICATIONS.md): passing with fewer than two actions is allowed.
    let mut state = start(2, 215);
    let p = state.current_player();
    assert!(state.legal_actions().contains(&Action::Done));
    give_hand(&mut state, p, 44);
    state.paid_actions = 1;
    state.apply(Action::Discard { card: 44 }).unwrap();
    assert_ne!(state.current_player(), p);
}

#[test]
fn loyalty_change_discards_the_augments_of_a_departing_patriot() {
    let mut state = start(2, 211);
    let p = state.current_player();
    state.loyalty[p as usize] = Empire::Russia;
    give_tableau(&mut state, p, 8); // Russian Patriot must leave
    state.expansion.augments = vec![(8, 142)];
    state.set_loyalty(p, Empire::Britain);
    assert!(state.expansion.augments.is_empty());
    assert_eq!(state.place[142], Place::Discard);
    assert!(state.discard.contains(&142));
}

#[test]
fn the_ai_never_gives_rupees_away_but_players_may() {
    // E10.4 transfers only pay off through deals, which bots cannot make.
    let mut state = start(2, 215);
    let p = state.current_player();
    give_tableau(&mut state, p, 54); // a Gifts card
    state.rupees[p as usize] = 1; // too little for any gift cube
    let gift = Action::Ability {
        card: 54,
        ability: Ability::Gifts,
    };
    assert!(state.legal_actions().contains(&gift));
    let mut human = state.clone();
    human.apply(gift).unwrap();
    assert!(
        human
            .legal_actions()
            .iter()
            .any(|a| matches!(a, Action::Player(_)))
    );
    state.ai_rules = true;
    assert!(!state.legal_actions().contains(&gift));
}
