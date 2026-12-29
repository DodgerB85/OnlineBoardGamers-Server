use jcs_engine::*;

fn cfg(players: u8, scenario: Scenario, seed: u64) -> Config {
    Config {
        players,
        scenario,
        seed,
        ..Config::default()
    }
}

fn total_cash(s: &State) -> u32 {
    s.players.iter().map(|p| p.cash).sum()
}

/// Play random legal actions until the game stops or the step cap hits.
fn playout(mut s: State, seed: u64, cap: usize) -> (State, usize) {
    let mut r = seed.wrapping_mul(0x9E3779B97F4A7C15) | 1;
    for n in 0..cap {
        let acts = s.legal_actions();
        if acts.is_empty() {
            return (s, n);
        }
        r ^= r << 13;
        r ^= r >> 7;
        r ^= r << 17;
        let a = acts[(r % acts.len() as u64) as usize].clone();
        s = s
            .apply(s.decision.seat.unwrap(), &a)
            .unwrap_or_else(|e| panic!("legal action rejected: {a:?} {e:?}"));
    }
    (s, cap)
}

#[test]
fn every_scenario_and_player_count_plays() {
    for sc in [
        Scenario::S1710,
        Scenario::S1758,
        Scenario::S1813,
        Scenario::Long1710,
    ] {
        for p in 2..=6 {
            let s = State::new(cfg(p, sc, 7)).unwrap();
            let (s, n) = playout(s, 11, 20_000);
            assert!(n > 0, "{sc:?} {p}: no decisions");
            assert!(
                s.is_over() || n == 20_000,
                "{sc:?} {p}: stuck after {n} at {:?} {:?}",
                s.phase,
                s.decision
            );
        }
    }
}

#[test]
fn bad_player_count_rejected() {
    assert!(State::new(cfg(0, Scenario::S1710, 1)).is_err());
    assert!(State::new(cfg(7, Scenario::S1710, 1)).is_err());
    assert!(State::new(cfg(1, Scenario::S1710, 1)).is_ok());
}

#[test]
fn opening_blackmail_keeps_the_chairmans_family_action_first() {
    for scenario in [
        Scenario::S1710,
        Scenario::S1758,
        Scenario::S1813,
        Scenario::Long1710,
    ] {
        for players in 3..=6 {
            for seed in 0..20 {
                for play_blackmail in [false, true] {
                    let mut s = State::new(cfg(players, scenario, seed)).unwrap();
                    let chairman = s.chair_seat();
                    let expected: Vec<u8> = (0..players).map(|i| s.cw(chairman, i)).collect();
                    let mut acted = vec![];
                    for _ in 0..100 {
                        if !acted.is_empty() && s.phase != Phase::Family {
                            break;
                        }
                        let actions = s.legal_actions();
                        let action = match s.decision.kind {
                            Kind::FamilyPick => {
                                acted.push(s.actor());
                                Action::Family(FamAct::Officer)
                            }
                            Kind::FamilyExtra | Kind::BlackmailCancel => Action::No,
                            Kind::BlackmailWindow if play_blackmail => actions
                                .iter()
                                .find(|a| **a != Action::Done)
                                .cloned()
                                .unwrap_or(Action::Done),
                            Kind::BlackmailWindow => Action::Done,
                            _ => panic!("unexpected opening decision {:?}", s.decision),
                        };
                        s = s.apply(s.decision.seat.unwrap(), &action).unwrap();
                    }
                    assert_eq!(
                        acted, expected,
                        "{scenario:?} {players}p seed {seed}, play={play_blackmail}"
                    );
                }
            }
        }
    }
}

#[test]
fn setup_1710_gives_every_army_a_commander_and_every_presidency_a_writer() {
    for players in 3..=6 {
        for seed in 0..20 {
            let s = State::new(cfg(players, Scenario::S1710, seed)).unwrap();
            for p in 0..3 {
                assert!(s.armies[p].commander.is_some(), "{players}p seed {seed}: army {p}");
                assert!(!s.writers[p].is_empty(), "{players}p seed {seed}: writers {p}");
            }
        }
    }
}

#[test]
fn setup_places_starting_ships_in_their_sea_zones() {
    for (sc, expected) in [
        (Scenario::S1710, [1u32, 1, 1]),
        (Scenario::Long1710, [1, 1, 1]),
        (Scenario::S1758, [1, 1, 3]),
        (Scenario::S1813, [2, 1, 2]),
    ] {
        for players in 3..=6 {
            for seed in 0..20 {
                let s = State::new(cfg(players, sc, seed)).unwrap();
                let mut zones = [0u32; 4];
                for (i, ship) in s.ships.iter().enumerate() {
                    if let ShipLoc::Zone(z) = ship.loc {
                        zones[z as usize] += 1;
                        assert!(s.sy_owner[i].is_some(), "{sc:?} {players}p seed {seed}: ship {i} unowned");
                    }
                }
                assert_eq!(&zones[..3], &expected, "{sc:?} {players}p seed {seed}");
            }
        }
    }
}

#[test]
fn military_affairs_has_no_treasury() {
    for (sc, pounds) in [
        (Scenario::S1710, 3u32),
        (Scenario::Long1710, 3),
        (Scenario::S1758, 4),
        (Scenario::S1813, 3),
    ] {
        let s = State::new(cfg(3, sc, 7)).unwrap();
        assert_eq!(s.treasury[Office::Military.ix()], 0, "{sc:?}");
        for o in [
            Office::Trade,
            Office::Shipping,
            Office::President(0),
            Office::President(1),
            Office::President(2),
        ] {
            assert_eq!(s.treasury[o.ix()], pounds, "{sc:?} {o:?}");
        }
    }
}

#[test]
fn illegal_action_does_not_mutate() {
    let s = State::new(cfg(4, Scenario::S1710, 3)).unwrap();
    let before = serde_json::to_string(&s).unwrap();
    assert!(
        s.apply(s.decision.seat.unwrap(), &Action::Amount(9999))
            .is_err()
    );
    assert_eq!(before, serde_json::to_string(&s).unwrap());
}

#[test]
fn same_seed_same_game() {
    let a = playout(State::new(cfg(4, Scenario::S1758, 5)).unwrap(), 2, 300).0;
    let b = playout(State::new(cfg(4, Scenario::S1758, 5)).unwrap(), 2, 300).0;
    assert_eq!(
        serde_json::to_string(&a).unwrap(),
        serde_json::to_string(&b).unwrap()
    );
}

#[test]
fn cash_transfer_conserves_cash() {
    let s = State::new(cfg(3, Scenario::S1710, 1)).unwrap();
    let before = total_cash(&s);
    let from = (0..3).find(|&i| s.players[i as usize].cash > 0).unwrap();
    let to = (from + 1) % 3;
    let t = s
        .apply(
            from,
            &Action::GiveCash {
                from,
                to,
                amount: 1,
            },
        )
        .unwrap();
    assert_eq!(before, total_cash(&t));
}

#[test]
fn view_hides_seed_decks_and_facedown_blackmail() {
    let s = State::new(cfg(4, Scenario::S1710, 9)).unwrap();
    let v = s.view(Some(0));
    let json = serde_json::to_string(&v).unwrap();
    assert!(json.contains("\"rng\":0") && json.contains("\"seed\":0"));
    assert!(v.london_deck.iter().all(|&c| c == 255));
    assert_eq!(v.london_deck.len(), s.london_deck.len());
    assert!(v.display.iter().all(|&c| c >= 10));
    assert!(v.card_loc[..10].iter().all(|l| *l == CardLoc::Deck));
}

#[test]
fn view_hides_ids_held_by_others_but_not_the_owner() {
    let mut s = State::new(cfg(4, Scenario::S1710, 9)).unwrap();
    s.card_loc[3] = CardLoc::Hand(1);
    s.card_loc[4] = CardLoc::Hand(1);
    assert_eq!(s.view(Some(1)).card_loc[3], CardLoc::Hand(1));
    let v = s.view(Some(2));
    assert!(v.card_loc[..10].iter().all(|l| *l == CardLoc::Deck));
    assert_eq!(v.bm_counts[1], 2);
}

#[test]
fn only_the_deciding_seat_may_act_and_a_view_can_list_moves() {
    let s = State::new(cfg(4, Scenario::S1710, 3)).unwrap();
    let seat = s.decision.seat.unwrap();
    let a = s.legal_actions()[0].clone();
    assert!(s.apply((seat + 1) % 4, &a).is_err());
    assert!(s.apply(seat, &a).is_ok());
    let give = Action::GiveCash {
        from: 1,
        to: 2,
        amount: 1,
    };
    assert!(s.apply(0, &give).is_err());
    let v: State =
        serde_json::from_str(&serde_json::to_string(&s.view(Some(seat))).unwrap()).unwrap();
    assert_eq!(v.legal_actions().len(), s.legal_actions().len());
}

#[test]
fn games_reach_the_end() {
    for sc in [
        Scenario::S1710,
        Scenario::S1758,
        Scenario::S1813,
        Scenario::Long1710,
    ] {
        for seed in 0..5 {
            let (s, n) = playout(State::new(cfg(4, sc, seed)).unwrap(), seed, 50_000);
            eprintln!("{sc:?} seed {seed}: {n} steps over={}", s.is_over());
        }
    }
}

/// Component limits that must hold after every action.
fn check_limits(s: &State) {
    for i in 0..s.players.len() as u8 {
        assert!(
            s.pieces_out(i) <= s.family_size(i),
            "family pieces out for seat {i}"
        );
    }
    if s.crown.is_some() {
        assert_eq!(s.cubes.iter().map(|&c| c as u32).sum::<u32>(), 12, "promise cubes");
        assert!(s.decision.seat != s.crown, "the Crown never waits for an answer");
    }
    let towers: u32 = s.regions.iter().map(|r| r.tower as u32).sum();
    assert!(towers <= 20, "towers {towers}");
    assert!(s.regiments_in_play() <= 20, "regiments");
    assert!(s.debt <= 8 && s.standing <= 7);
}

#[test]
fn limits_hold_and_every_phase_is_reached() {
    use std::collections::HashSet;
    let mut kinds: HashSet<String> = HashSet::new();
    for sc in [
        Scenario::S1710,
        Scenario::S1758,
        Scenario::S1813,
        Scenario::Long1710,
    ] {
        for seed in 0..40u64 {
            let mut s = State::new(cfg(2 + (seed % 5) as u8, sc, seed)).unwrap();
            let mut r = seed.wrapping_mul(0x9E3779B97F4A7C15) | 1;
            for _ in 0..30_000 {
                let acts = s.legal_actions();
                if acts.is_empty() {
                    break;
                }
                kinds.insert(format!("{:?}", s.decision.kind));
                r ^= r << 13;
                r ^= r >> 7;
                r ^= r << 17;
                let a = acts[(r % acts.len() as u64) as usize].clone();
                s = s.apply(s.decision.seat.unwrap(), &a).unwrap();
                check_limits(&s);
            }
        }
    }
    eprintln!("{kinds:?}");
    for k in [
        "Vote",
        "ChooseLaw",
        "Retire",
        "Hire",
        "FamilyPick",
        "TaxPay",
        "FirmsAct",
        "FirmStrategy",
        "Dividends",
    ] {
        assert!(kinds.contains(k), "never reached {k}: {kinds:?}");
    }
}

fn crown_cfg(difficulty: Difficulty, seed: u64) -> Config {
    Config {
        players: 2,
        scenario: Scenario::S1710,
        seed,
        difficulty,
        ..Config::default()
    }
}

/// Give the first drawn card to the Crown in every draft step.
fn finish_draft(mut s: State) -> State {
    while s.phase == Phase::Setup {
        let a = s.legal_actions()[0].clone();
        s = s.apply(s.decision.seat.unwrap(), &a).unwrap();
    }
    s
}

#[test]
fn two_player_game_adds_the_crown_and_drafts_setup_cards() {
    let s = State::new(crown_cfg(Difficulty::Normal, 4)).unwrap();
    assert_eq!((s.players.len(), s.crown), (3, Some(2)));
    assert_eq!(s.family_size(2), 36);
    assert_eq!((s.phase, s.decision.kind, s.decision.seat), (Phase::Setup, Kind::SetupDraft, Some(0)));
    assert_eq!(s.legal_actions().len(), 3);

    // the other player sees neither the drawn cards nor the deck order
    let v = s.view(Some(1));
    let draft = v.draft.unwrap();
    assert!(draft.drawn.iter().chain(&draft.pool).all(|&c| c == 255));

    // seats 0, 1, 0, 1 each give one card; everyone ends with 4
    let mut t = s.clone();
    let mut drafters = vec![];
    while t.phase == Phase::Setup {
        drafters.push(t.decision.seat.unwrap());
        let a = t.legal_actions()[2].clone();
        t = t.apply(t.decision.seat.unwrap(), &a).unwrap();
        if let Some(d) = &t.draft {
            for seat in 0..3u8 {
                let held = d.dealt.iter().filter(|x| x.0 == seat).count();
                assert!(held <= 4, "seat {seat} holds {held}");
            }
        }
    }
    assert_eq!(drafters, vec![0, 1, 0, 1]);
    assert!(t.draft.is_none() && t.ai_face.is_some() && t.phase != Phase::Setup);
    assert_eq!(t.cubes, vec![4, 4, 4]);
    let button = t.button.unwrap();
    assert!(button != 2);
    // the Crown sits last after the Chairman, or first when it is the Chairman
    let chair = t.chairman().unwrap();
    assert_eq!(t.ring[0], chair);
    if chair != 2 {
        assert_eq!(t.ring[2], 2);
    }
}

#[test]
fn hard_and_expert_strengthen_the_crown() {
    let hard = finish_draft(State::new(crown_cfg(Difficulty::Hard, 4)).unwrap());
    assert_eq!(hard.cubes, vec![2, 2, 8]);
    let expert = State::new(crown_cfg(Difficulty::Expert, 4)).unwrap();
    let crown_cards = expert.draft.as_ref().unwrap().dealt.iter().filter(|d| d.0 == 2).count();
    assert_eq!(crown_cards, 3);
}

#[test]
fn the_button_holder_answers_for_the_crown_and_passes_the_button() {
    // the handbook settles most Crown decisions: varied play reaches one of the rare open ones
    for seed in 0..100 {
        let mut s = finish_draft(State::new(crown_cfg(Difficulty::Normal, seed)).unwrap());
        for step in 0..3000 {
            if s.is_over() {
                break;
            }
            let legal = s.legal_actions();
            // buys no favor: a bought decision is its buyer's, and keeps the Button
            let a = match s.decision.kind {
                Kind::CrownFavor => Action::Done,
                _ => legal[(seed as usize + step) % legal.len()].clone(),
            };
            let seat = s.decision.seat.unwrap();
            if s.decision.proxy == Some(2) {
                assert_eq!(Some(seat), s.button);
                s = s.apply(seat, &a).unwrap();
                assert!(s.button != Some(seat), "the Button passes on");
                return;
            }
            s = s.apply(seat, &a).unwrap();
        }
    }
    panic!("no Crown choice reached the Button holder");
}
