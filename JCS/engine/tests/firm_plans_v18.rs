use jcs_engine::*;

/// Saved v18 games must replay unchanged: a digest of random v18 games, taken before v19 existed.
#[test]
fn v18_games_play_exactly_as_before() {
    let mut digest = 0xcbf2_9ce4_8422_2325u64;
    let mut firm_steps = 0;
    for players in 1..=6u8 {
        for seed in 0..6u64 {
            let config = Config { players, scenario: Scenario::S1813, seed, version: Some(18), ..Config::default() };
            let mut s = State::new(config).unwrap();
            let mut r = (seed + 1).wrapping_mul(0x9E3779B97F4A7C15) | 1;
            for _ in 0..3000 {
                let legal = s.legal_actions();
                if legal.is_empty() {
                    break;
                }
                r ^= r << 13;
                r ^= r >> 7;
                r ^= r << 17;
                let a = legal[(r % legal.len() as u64) as usize].clone();
                firm_steps += u32::from(s.phase == Phase::Firms);
                let line = format!("{:?} {a:?} {:?} {:?}", s.decision, s.players, s.firms);
                for byte in line.bytes() {
                    digest = (digest ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3);
                }
                s = s.apply(s.decision.seat.unwrap(), &a).unwrap();
            }
        }
    }
    assert!(firm_steps > 300, "{firm_steps}");
    assert_eq!(digest, 5946042167521892025);
}
