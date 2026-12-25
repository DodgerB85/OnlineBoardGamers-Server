use ppf_engine::{Action, Config, Empire, State};

fn next_random(seed: &mut u64) -> usize {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    *seed as usize
}

#[test]
fn expanded_games_finish_and_replay_with_private_hands_and_finite_supplies() {
    for players in 2..=5 {
        for seed in [11, 97, 821] {
            let config = Config {
                players,
                seed,
                khyber_knives: true,
                badal: true,
                ..Config::default()
            };
            let mut state = State::new(config).unwrap();
            let mut random = seed;
            let mut actions = Vec::new();
            for step in 0..20_000 {
                if state.over {
                    break;
                }
                let legal = state.legal_actions();
                assert!(
                    !legal.is_empty(),
                    "players={players} seed={seed} step={step} {:?}",
                    state.decision
                );
                let preferred = legal
                    .iter()
                    .copied()
                    .filter(|action| {
                        matches!(
                            action,
                            Action::Purchase { .. } | Action::Play { .. } | Action::Activate(_)
                        )
                    })
                    .collect::<Vec<_>>();
                let pool = if !preferred.is_empty() && !next_random(&mut random).is_multiple_of(4) {
                    &preferred
                } else {
                    &legal
                };
                let action = pool[next_random(&mut random) % pool.len()];
                state.apply(action).unwrap();
                actions.push(action);
                for seat in 0..players {
                    assert!(
                        state.cubes_used(seat) <= 10,
                        "cube supply: players={players} seed={seed} step={step}"
                    );
                }
                if step % 37 == 0 {
                    let public = state.view(Some(255));
                    for player in public["players"].as_array().unwrap() {
                        assert!(player["hand"].is_number(), "spectator hand leak");
                    }
                    assert!(public["options"].as_array().unwrap().is_empty());
                    for (empire, limit) in [Empire::Britain, Empire::Russia, Empire::Afghan]
                        .into_iter()
                        .zip([14, 12, 12])
                    {
                        assert!(
                            state.cylinders_used(empire) <= limit,
                            "cylinder supply: players={players} seed={seed} step={step}"
                        );
                    }
                }
            }
            assert!(
                state.over,
                "game stalled: players={players} seed={seed} {:?}",
                state.decision
            );
            let mut replayed = State::new(config).unwrap();
            for action in actions {
                replayed.apply(action).unwrap();
            }
            assert_eq!(state.view_json(Some(255)), replayed.view_json(Some(255)));
            assert_eq!(state.winner, replayed.winner);
        }
    }
}
