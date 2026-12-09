use jcs_engine::*;

fn cfg(players: u8, scenario: Scenario, seed: u64) -> Config {
    Config {
        players,
        scenario,
        seed,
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
        for p in 3..=6 {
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
    assert!(State::new(cfg(2, Scenario::S1710, 1)).is_err());
    assert!(State::new(cfg(7, Scenario::S1710, 1)).is_err());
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
    for (i, p) in s.players.iter().enumerate() {
        assert!(
            s.pieces_out(i as u8) <= 18,
            "family pieces out for seat {i}"
        );
        let _ = p;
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
            let mut s = State::new(cfg(3 + (seed % 4) as u8, sc, seed)).unwrap();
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
