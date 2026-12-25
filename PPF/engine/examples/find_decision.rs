//! Find a seeded random game position whose pending decision matches, and print a fixture for
//! `tools/playtest/rust_game_fixture.py` (MODE=load).
//!
//! cargo run --release --example find_decision -- battleGroup [players=2] [flags=nationBuilding,khyberKnives] [seeds=500] [steps=3000] [min_options=1]
//!
//! The target matches the view's `decision.kind` or `context.kind`. Random play, biased to purchases/plays.
use ppf_engine::{Action, Config, State};
use serde_json::{Value, json};

fn next_random(seed: &mut u64) -> usize {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    *seed as usize
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let target = args
        .first()
        .expect("target kind, e.g. battleGroup")
        .as_str();
    let players: u8 = args.get(1).map_or(2, |a| a.parse().unwrap());
    let flags = args
        .get(2)
        .map_or("nationBuilding,khyberKnives", String::as_str);
    let seeds: u64 = args.get(3).map_or(500, |a| a.parse().unwrap());
    let steps: usize = args.get(4).map_or(3000, |a| a.parse().unwrap());
    let min_options: usize = args.get(5).map_or(1, |a| a.parse().unwrap());
    let flag = |name: &str| flags.split(',').any(|f| f == name);
    for seed in 1..=seeds {
        let config = Config {
            players,
            seed,
            nation_building: flag("nationBuilding"),
            khyber_knives: flag("khyberKnives"),
            wazirs: flag("wazirs"),
            badal: flag("badal"),
            open_hands: false,
        };
        let mut state = State::new(config).unwrap();
        let mut random = seed;
        let mut log: Vec<(u8, Action)> = Vec::new();
        for _ in 0..steps {
            if state.over {
                break;
            }
            let view = state.view(Some(state.decision.player));
            if (view["decision"]["kind"] == target || view["context"]["kind"] == target)
                && view["options"]
                    .as_array()
                    .is_some_and(|o| o.len() >= min_options)
            {
                print_fixture(&config, &log, state.decision.player, target);
                return;
            }
            let legal = state.legal_actions();
            let preferred: Vec<Action> = legal
                .iter()
                .copied()
                .filter(|a| {
                    matches!(
                        a,
                        Action::Purchase { .. } | Action::Play { .. } | Action::Activate(_)
                    )
                })
                .collect();
            let pool = if !preferred.is_empty() && !next_random(&mut random).is_multiple_of(4) {
                &preferred
            } else {
                &legal
            };
            let action = pool[next_random(&mut random) % pool.len()];
            log.push((state.decision.player, action));
            state.apply(action).unwrap();
        }
    }
    eprintln!("no {target} decision in {seeds} seeds");
    std::process::exit(1);
}

fn print_fixture(config: &Config, log: &[(u8, Action)], seat: u8, target: &str) {
    // Stored like PPF/common.py and the first save: startingOptions lists the optional rules.
    let options: Vec<&str> = [
        ("nationBuilding", config.nation_building),
        ("badal", config.badal),
        ("wazirs", config.wazirs),
        ("khyberKnives", config.khyber_knives),
    ]
    .iter()
    .filter(|(_, on)| *on)
    .map(|(name, _)| *name)
    .collect();
    let game_data = json!({"config": config, "log": log}).to_string();
    let players: Vec<Value> = (0..config.players)
        .map(|s| json!({"seat_order": s, "is_current": s == seat}))
        .collect();
    let fixture = json!({
        "gameCode": "PPF",
        "game": {
            "gameName": format!("{target} fixture"),
            "gameStatus": "ACTIVE",
            "maxPlayers": config.players,
            "turn": 1,
            "phase": 0,
            "startingOptions": serde_json::to_string(&options).unwrap(),
            "zoomLevels": serde_json::to_string(&vec![0; config.players as usize]).unwrap(),
            "gameData": game_data,
        },
        "players": players,
    });
    println!("{fixture}");
}
