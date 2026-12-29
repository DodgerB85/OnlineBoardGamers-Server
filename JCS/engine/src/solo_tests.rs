//! Solo mode (one human + the Crown) and the setup draft variant (v17).

use crate::action::*;
use crate::crown::{BEAR, LION};
use crate::data::data;
use crate::state::*;

fn solo(scenario: Scenario, difficulty: Difficulty, seed: u64, setup_draft: bool) -> State {
    State::new(Config {
        players: 1,
        scenario,
        seed,
        difficulty,
        setup_draft,
        ..Config::default()
    })
    .unwrap()
}

fn finish_draft(mut s: State) -> State {
    while s.phase == Phase::Setup {
        let a = s.legal_actions()[0].clone();
        s = s.apply(s.decision.seat.unwrap(), &a).unwrap();
    }
    s
}

#[test]
fn solo_setup_adds_the_crown_family_cubes_and_cards() {
    for scenario in [Scenario::S1710, Scenario::S1758, Scenario::S1813] {
        for difficulty in [Difficulty::Easy, Difficulty::Normal] {
            let s = solo(scenario, difficulty, 7, false);
            assert_eq!((s.players.len(), s.crown), (2, Some(1)));
            assert_eq!(s.cubes, vec![6, 6], "{scenario:?} {difficulty:?}");
            assert_eq!(s.family_size(1), CROWN_FAMILY);
            assert_eq!(s.button, Some(0));
            assert_eq!(s.ring.len(), 2);
            assert_eq!(s.ring.iter().filter(|&&x| x == 0).count(), 1);
            assert_eq!(s.ring.iter().filter(|&&x| x == 1).count(), 1);
            // Random-deal variant: 4 setup cards to the soloist and 8 to the Crown was
            // resolved during State::new; the game is already past setup.
            assert!(s.draft.is_none());
            assert_ne!(s.phase, Phase::Setup);
        }
        for difficulty in [Difficulty::Hard, Difficulty::Expert] {
            let s = solo(scenario, difficulty, 7, false);
            assert_eq!(s.cubes, vec![2, 10], "{scenario:?} {difficulty:?}");
        }
    }
}

#[test]
fn solo_draft_is_four_rounds_of_three_keep_one() {
    let mut s = solo(Scenario::S1710, Difficulty::Normal, 11, true);
    assert_eq!(
        (s.phase, s.decision.kind, s.decision.seat),
        (Phase::Setup, Kind::SetupDraft, Some(0))
    );
    let mut decisions = 0;
    while s.phase == Phase::Setup {
        let draft = s.draft.as_ref().unwrap();
        assert_eq!(draft.drawn.len(), 3);
        let legal = s.legal_actions();
        assert_eq!(legal.len(), 3);
        let kept = match legal[1] {
            Action::Card(c) => c,
            _ => panic!("expected a card"),
        };
        assert!(draft.drawn.contains(&(kept as usize)));
        s = s.apply(0, &legal[1]).unwrap();
        decisions += 1;
    }
    assert_eq!(decisions, 4);
    // Four rounds x 3 cards = 4 kept by the soloist and 8 given to the Crown. Track the
    // split by replaying while reading `dealt` on a clone before each final action.
    let mut t = solo(Scenario::S1710, Difficulty::Normal, 11, true);
    let mut kept_cards = 0usize;
    let mut crown_cards = 0usize;
    for round in 0..4 {
        let drawn = t.draft.as_ref().unwrap().drawn.clone();
        assert_eq!(drawn.len(), 3);
        let chosen = drawn[0];
        // One kept by the soloist; the other two go to the Crown in this action.
        kept_cards += 1;
        crown_cards += 2;
        t = t.apply(0, &Action::Card(chosen as u8)).unwrap();
        if round == 0 {
            let dealt = &t.draft.as_ref().unwrap().dealt;
            assert_eq!(dealt.iter().filter(|d| d.0 == 0).count(), 1);
            assert_eq!(dealt.iter().filter(|d| d.0 == 1).count(), 2);
        }
    }
    assert_eq!((kept_cards, crown_cards), (4, 8));
    assert_ne!(t.phase, Phase::Setup);

    // Green path: the chosen card is kept by the soloist and the other two go to the Crown.
    let mut d = solo(Scenario::S1710, Difficulty::Normal, 11, true);
    let drawn = d.draft.as_ref().unwrap().drawn.clone();
    let kept = drawn[0];
    d.do_setup_draft(Action::Card(kept as u8));
    let dealt = &d.draft.as_ref().unwrap().dealt;
    assert_eq!(dealt.len(), 3);
    assert_eq!(dealt.iter().filter(|&&(seat, _)| seat == 0).map(|d| d.1).collect::<Vec<_>>(), vec![kept]);
    let mut crown_cards: Vec<usize> = dealt.iter().filter(|&&(seat, _)| seat == 1).map(|d| d.1).collect();
    crown_cards.sort();
    let mut others = drawn[1..].to_vec();
    others.sort();
    assert_eq!(crown_cards, others);

    // After 3 rounds 9 cards are assigned (3 soloist, 6 Crown) and the last 3 finish at 4/8.
    let mut s = solo(Scenario::S1710, Difficulty::Normal, 11, true);
    for _ in 0..3 {
        let card = s.draft.as_ref().unwrap().drawn[0];
        s = s.apply(0, &Action::Card(card as u8)).unwrap();
    }
    let draft = s.draft.as_ref().unwrap();
    assert_eq!(draft.dealt.iter().filter(|d| d.0 == 0).count(), 3);
    assert_eq!(draft.dealt.iter().filter(|d| d.0 == 1).count(), 6);
    assert_eq!(draft.drawn.len(), 3);
    let last = draft.drawn[0];
    s.do_setup_draft(Action::Card(last as u8));
    let draft = s.draft.as_ref().unwrap();
    assert_eq!(draft.dealt.iter().filter(|d| d.0 == 0).count(), 4);
    assert_eq!(draft.dealt.iter().filter(|d| d.0 == 1).count(), 8);
}

#[test]
fn solo_draft_expert_gives_the_crown_three_extra_cards() {
    let s = solo(Scenario::S1710, Difficulty::Expert, 17, true);
    let crown_extra = s
        .draft
        .as_ref()
        .unwrap()
        .dealt
        .iter()
        .filter(|d| d.0 == 1)
        .count();
    assert_eq!(crown_extra, 3);
    let s = finish_draft(s);
    assert_ne!(s.phase, Phase::Setup);
}

#[test]
fn solo_crown_takes_two_chart_family_actions_but_two_player_takes_one() {
    // Solo: the BEAR chart reads Officer, Luxury, ... and each box is used once.
    let mut s = solo(Scenario::S1710, Difficulty::Normal, 19, false);
    let crown = s.crown.unwrap();
    s.phase = Phase::Family;
    s.ctx = Ctx::default();
    s.stack.clear();
    s.bm_seen = vec![Phase::Family];
    s.climate = BEAR;
    s.offices[Office::Chairman.ix()].holder = Some(crown);
    s.chair_marker_seat = Some(crown);
    s.players[crown as usize].cash = 20;
    let before = crown_counts(&s, crown);
    s.advance();
    let after = crown_counts(&s, crown);
    assert_eq!((after.0 - before.0, after.1 - before.1), (1, 1), "one officer, then one luxury");
    assert_eq!(s.decision.seat, Some(0), "the game then waits for the soloist");

    // Two-player game: the same position takes one chart action.
    let mut p = State::new(Config {
        players: 2,
        scenario: Scenario::S1710,
        seed: 23,
        ..Config::default()
    })
    .unwrap();
    p = finish_draft(p);
    let crown = p.crown.unwrap();
    p.phase = Phase::Family;
    p.ctx = Ctx::default();
    p.stack.clear();
    p.bm_seen = vec![Phase::Family];
    p.climate = BEAR;
    p.offices[Office::Chairman.ix()].holder = Some(crown);
    p.chair_marker_seat = Some(crown);
    let before = p.training.iter().filter(|&&x| x == crown).count();
    p.advance();
    let after = p.training.iter().filter(|&&x| x == crown).count();
    assert_eq!(after - before, 1, "2P Crown still takes one family action");
}

#[test]
fn solo_deny_investment_costs_the_firm_value_and_stops_it() {
    let mut s = solo(Scenario::S1758, Difficulty::Normal, 29, false);
    // Deregulated firm for the soloist, Crown has a majority of Company shares.
    s.deregulated = true;
    s.phase = Phase::Firms;
    s.ctx = Ctx::default();
    s.stack.clear();
    s.bm_seen = vec![Phase::Firms];
    s.climate = LION;
    s.court = vec![1, 1, 1];
    s.cubes = vec![6, 6];
    s.firms = vec![
        Some(Firm {
            shares: vec![0, 0, 0, 0, 1, 1],
            value: 4,
            london: 0,
            india: 0,
            ships: vec![],
            dividend: None,
            strategy: None,
            initiative: None,
            has_traded: false,
        }),
        None,
    ];
    assert!(s.crown_investment(0).is_some());
    // Pass the soloist's Firms action so the Crown's investment decision comes up.
    s.advance();
    assert_eq!(
        (s.decision.seat, s.decision.kind),
        (Some(0), Kind::FirmsAct),
        "soloist acts first in Firms"
    );
    s = s.apply(0, &Action::Done).unwrap();
    assert_eq!(
        (s.decision.seat, s.decision.kind),
        (Some(0), Kind::CrownFavor),
        "the Crown offers the solo-only deny favor before investing"
    );
    let deny = Action::BuyFavor {
        favor: PaidFavor::DenyInvestment,
        cubes: 4,
    };
    assert!(s.legal_actions().contains(&deny), "{:?}", s.legal_actions());
    s = s.apply(0, &deny).unwrap();
    assert_eq!(s.cubes, vec![2, 10], "X = the firm's value in cubes");
    assert_eq!(
        s.firms[0].as_ref().unwrap().shares,
        vec![0, 0, 0, 0, 1, 1],
        "the Crown did not invest"
    );
}

#[test]
fn a_solo_crown_investment_not_denied_cannot_be_refused_and_is_offered_once() {
    let mut s = solo(Scenario::S1758, Difficulty::Normal, 29, false);
    s.deregulated = true;
    s.phase = Phase::Firms;
    s.ctx = Ctx::default();
    s.stack.clear();
    s.bm_seen = vec![Phase::Firms];
    s.climate = LION;
    s.court = vec![1, 1, 1];
    s.immature = vec![0; 2];
    s.cubes = vec![6, 6];
    s.firms = vec![
        Some(Firm {
            shares: vec![0, 0, 0, 0, 1],
            value: 2,
            london: 0,
            india: 0,
            ships: vec![],
            dividend: None,
            strategy: None,
            initiative: None,
            has_traded: false,
        }),
        None,
    ];
    s.advance();
    s = s.apply(0, &Action::Done).unwrap();
    assert_eq!(s.decision.kind, Kind::CrownFavor);
    s = s.apply(0, &Action::Done).unwrap();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FirmConsent));
    assert_eq!(s.legal_actions(), vec![Action::Yes]);
    s = s.apply(0, &Action::Yes).unwrap();
    assert_eq!(s.firms[0].as_ref().unwrap().shares.len(), 6, "the Crown invested");
    while s.phase == Phase::Firms {
        assert_ne!(s.decision.kind, Kind::CrownFavor, "nothing left to deny");
        s = s.apply(0, &Action::Done).unwrap();
    }
}

#[test]
fn consenting_to_the_solo_crowns_nepotism_earns_two_cubes() {
    let mut s = solo(Scenario::S1710, Difficulty::Normal, 41, false);
    s.ctx = Ctx {
        office: Some(Office::President(0)),
        cand: Some(Cand { owner: 1, from: CandFrom::Writer(0) }),
        list: vec![0],
        ..Ctx::default()
    };
    s.writers[0] = vec![0, 1];
    s.cubes = vec![6, 6];
    s.do_hire_consent(Action::Yes);
    assert_eq!(s.cubes, vec![8, 4]);
}

#[test]
fn solo_crown_never_invests_into_a_firm_majority() {
    let mut s = solo(Scenario::S1758, Difficulty::Normal, 31, false);
    s.court = vec![1, 1, 1];
    s.deregulated = true;
    s.firms = vec![
        Some(Firm {
            shares: vec![0, 1, 1, 1, 1],
            value: 3,
            london: 0,
            india: 0,
            ships: vec![],
            dividend: None,
            strategy: None,
            initiative: None,
            has_traded: false,
        }),
        None,
    ];
    assert!(s.crown_investment(0).is_none());
}

#[test]
fn solo_upkeep_favor_and_nepotism_consent() {
    let mut s = solo(Scenario::S1710, Difficulty::Normal, 37, false);
    let crown = s.crown.unwrap();
    s.offices[Office::President(0).ix()].holder = Some(crown);
    s.writers[0] = vec![0];
    s.orders.iter_mut().for_each(|o| o.writer = None);
    s.cubes = vec![6, 6];
    s.solo_upkeep_favor();
    assert_eq!(s.cubes, vec![7, 5]);
    // A writer returning from filling an order in that Presidency gives no favor.
    s.orders[0].writer = Some((0, 0));
    s.cubes = vec![6, 6];
    s.solo_upkeep_favor();
    assert_eq!(s.cubes, vec![6, 6]);

    let mut n = solo(Scenario::S1710, Difficulty::Normal, 41, false);
    n.decision = Decision {
        seat: Some(0),
        kind: Kind::HireConsent,
        proxy: None,
    };
    n.ctx = Ctx {
        cand: Some(Cand {
            owner: 1,
            from: CandFrom::Writer(0),
        }),
        ..Ctx::default()
    };
    n.cubes = vec![4, 2];
    assert_eq!(n.legal_actions(), vec![Action::Yes], "forced with 2+ Crown cubes");
    n.cubes = vec![4, 1];
    assert_eq!(n.legal_actions(), vec![Action::Yes, Action::No]);
}

#[test]
fn multi_player_draft_deals_and_passes_clockwise_privately() {
    for (players, hand) in [(3u8, 4usize), (4, 3), (5, 3), (6, 3)] {
        let mut s = State::new(Config {
            players,
            scenario: Scenario::S1710,
            seed: 43 + players as u64,
            setup_draft: true,
            ..Config::default()
        })
        .unwrap();
        assert_eq!(
            (s.phase, s.decision.kind, s.decision.seat),
            (Phase::Setup, Kind::SetupDraft, Some(0))
        );
        let draft = s.draft.as_ref().unwrap();
        assert_eq!(draft.hands.len(), players as usize);
        assert!(draft.hands.iter().all(|h| h.len() == hand));
        let extras = if players == 5 { 3 } else if players == 6 { 6 } else { 0 };
        assert_eq!(draft.hands.iter().map(|h| h.len()).sum::<usize>(), 12 + extras);
        // Privacy: another seat sees 255 for the drafter's drawn cards and hands.
        let other = s.view(Some(1)).draft.unwrap();
        assert!(other.drawn.iter().all(|&c| c == 255));
        assert!(other.hands[0].iter().all(|&c| c == 255));
        assert!(other.hands[1].iter().all(|&c| c != 255));
        let spectator = s.view(None).draft.unwrap();
        assert!(spectator.drawn.iter().all(|&c| c == 255));
        assert!(spectator.hands.iter().flatten().all(|&c| c == 255));
        // Each pick moves to the next clockwise seat; after a full round hands pass left.
        let mut picks = 0usize;
        let n = players as usize;
        let mut chosen_at = vec![0usize; n];
        let mut hand_at_pick = vec![Vec::new(); n];
        while s.phase == Phase::Setup {
            let picker = s.decision.seat.unwrap();
            assert_eq!(picker, (picks % n) as u8);
            let before = s.draft.as_ref().unwrap().drawn.clone();
            assert_eq!(before.len(), hand - picks / n);
            let slot = picks % n;
            let card = before[0];
            hand_at_pick[picker as usize] = before;
            chosen_at[picker as usize] = card;
            s = s.apply(picker, &Action::Card(card as u8)).unwrap();
            // After a full round, each remainder passes one seat clockwise (left).
            if slot == n - 1 && s.phase == Phase::Setup {
                let next_hands = &s.draft.as_ref().unwrap().hands;
                for from in 0..n {
                    let mut expected = hand_at_pick[from].clone();
                    let pos = expected.iter().position(|&c| c == chosen_at[from]).unwrap();
                    expected.remove(pos);
                    expected.sort();
                    let mut got = next_hands[(from + 1) % n].clone();
                    got.sort();
                    assert_eq!(got, expected, "seat {from}'s remainder passes left");
                }
            }
            picks += 1;
        }
        assert_eq!(picks, hand * players as usize);
        assert!(s.draft.is_none());
        assert_ne!(s.phase, Phase::Setup);
    }
}

#[test]
fn setup_draft_is_hidden_and_public_options_stay_empty() {
    let mut s = State::new(Config {
        players: 4,
        scenario: Scenario::S1710,
        seed: 47,
        setup_draft: true,
        ..Config::default()
    })
    .unwrap();
    let owner = s.decision.seat.unwrap();
    assert_eq!(owner, 0);
    let mine = s.view(Some(owner));
    assert!(mine.draft.as_ref().unwrap().drawn.iter().all(|&c| c < 250));
    let hand = mine.draft.as_ref().unwrap().drawn.clone();
    let other = s.view(Some(1));
    assert!(other.draft.as_ref().unwrap().drawn.iter().all(|&c| c == 255));
    // The deciding seat's legal actions name their own hand; apply resolves card ids.
    let action = s.legal_actions()[0].clone();
    let card = match action {
        Action::Card(c) => c as usize,
        _ => unreachable!(),
    };
    assert!(hand.contains(&card));
    s = s.apply(owner, &action).unwrap();
    assert_eq!(s.decision.seat, Some(1));
}

#[test]
fn solo_random_playouts_reach_the_end_without_panicking() {
    for sc in [
        Scenario::S1710,
        Scenario::S1758,
        Scenario::S1813,
        Scenario::Long1710,
    ] {
        let mut s = solo(sc, Difficulty::Normal, 53, false);
        let mut r = 99u64;
        for _ in 0..20_000 {
            if s.is_over() {
                break;
            }
            let acts = s.legal_actions();
            if acts.is_empty() {
                break;
            }
            r ^= r << 13;
            r ^= r >> 7;
            r ^= r << 17;
            let a = acts[(r % acts.len() as u64) as usize].clone();
            s = s.apply(s.decision.seat.unwrap(), &a).unwrap();
            assert!(s.decision.seat != s.crown, "Crown waits for an answer");
            assert_eq!(s.cubes.iter().map(|&c| c as u32).sum::<u32>(), 12);
        }
    }
}

#[test]
fn multi_player_draft_playouts_are_deterministic_and_finish_draft() {
    for players in 3..=6u8 {
        let config = |seed| Config {
            players,
            scenario: Scenario::S1758,
            seed,
            setup_draft: true,
            ..Config::default()
        };
        let a = finish_draft(State::new(config(61)).unwrap());
        let b = finish_draft(State::new(config(61)).unwrap());
        assert_eq!(serde_json::to_string(&a).unwrap(), serde_json::to_string(&b).unwrap());
        assert_ne!(a.phase, Phase::Setup);
    }
}


fn family_with_extra_law(players: u8, law: &str) -> State {
    let mut s = if players == 1 {
        solo(Scenario::S1710, Difficulty::Normal, 77, false)
    } else {
        finish_draft(
            State::new(Config {
                players: 2,
                scenario: Scenario::S1710,
                seed: 77,
                ..Config::default()
            })
            .unwrap(),
        )
    };
    let crown = s.crown.unwrap();
    s.phase = Phase::Family;
    s.ctx = Ctx::default();
    s.stack.clear();
    s.bm_seen = vec![Phase::Family];
    s.climate = BEAR;
    s.offices[Office::Chairman.ix()].holder = Some(crown);
    s.chair_marker_seat = Some(crown);
    s.passed.push(data().law_ix(law) as u8);
    s.players[crown as usize].cash = 10;
    s.lux_owner = [None; LUXURIES];
    s.exchange = [None; 5];
    s
}

fn crown_counts(s: &State, crown: u8) -> (usize, usize) {
    (
        s.training.iter().filter(|&&x| x == crown).count(),
        s.lux_owner.iter().filter(|&&x| x == Some(crown)).count(),
    )
}

#[test]
fn crown_extra_action_taken_from_the_chart_leaves_its_chart_actions() {
    // BEAR chart: Officer, Luxury, Workshop, Officer, Writer. The extra action is Luxury.
    for (players, version, officers, luxuries, workshops) in [
        (1u8, 18, 1, 1, 1), // the luxury comes on top of the two chart actions
        (2, 18, 1, 1, 0),   // the officer uses the one chart action; the law still gives the luxury
        (2, 17, 1, 1, 0),
    ] {
        let mut s = family_with_extra_law(players, "window_tax_repeal");
        s.config.version = Some(version);
        let crown = s.crown.unwrap();
        s.players[crown as usize].cash = 40;
        let held = |s: &State| s.ws_owner.iter().filter(|&&x| x == Some(crown)).count();
        let (before, shops) = (crown_counts(&s, crown), held(&s));
        s.advance();
        let after = crown_counts(&s, crown);
        assert_eq!(
            (after.0 - before.0, after.1 - before.1, held(&s) - shops),
            (officers, luxuries, workshops),
            "{players}p v{version}"
        );
    }
}

#[test]
fn crown_non_matching_extra_action_keeps_normal_chart_and_extra_action() {
    // Debt Restructure's extra action is a Share; the BEAR chart has no Share.
    for players in [1u8, 2] {
        let mut s = family_with_extra_law(players, "debt_restructure");
        let crown = s.crown.unwrap();
        let before = crown_counts(&s, crown);
        s.advance();
        let after = crown_counts(&s, crown);
        assert_eq!(after.0 - before.0, 1, "{players}p officer");
        assert_eq!(after.1 - before.1, usize::from(players == 1), "{players}p luxury");
        assert!(
            s.exchange.iter().any(|x| *x == Some(crown)),
            "{players}p v18 still takes the non-chart Share extra action"
        );
    }
}
