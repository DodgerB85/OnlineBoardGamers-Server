//! Random-playout bench and rules-unchanged check.
//! `cargo run --release --example rollout` prints timings and a hash of every
//! game's action sequence and result; the hash must not move on a speed-only change.
use ppf_engine::state::features::MAX_STEPS;
use ppf_engine::state::{Config, State};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::time::Instant;

fn main() {
    let games: u64 = std::env::args().nth(1).map_or(640, |a| a.parse().unwrap());
    println!("State size: {} bytes", std::mem::size_of::<State>());
    let mut h = DefaultHasher::new();
    let (mut steps, mut done, mut tl, mut ta, mut tc) = (0u64, 0u64, 0f64, 0f64, 0f64);
    let mut rng = 0x9E3779B97F4A7C15u64;
    let t = Instant::now();
    for g in 0..games {
        let flags = g / 4 % 16; // every module combination at every player count
        let mut s = State::new(Config {
            players: 2 + (g % 4) as u8,
            seed: g + 1,
            nation_building: flags & 1 != 0,
            badal: flags & 2 != 0,
            wazirs: flags & 4 != 0,
            khyber_knives: flags & 8 != 0,
            open_hands: false,
        })
        .unwrap();
        for step in 0.. {
            if s.over {
                done += 1;
                break;
            }
            if step == MAX_STEPS {
                eprintln!("game {g}: over {MAX_STEPS} steps at {:?}", s.decision);
                std::process::exit(1);
            }
            let t0 = Instant::now();
            let v = s.legal_actions();
            tl += t0.elapsed().as_secs_f64();
            if v.is_empty() {
                eprintln!(
                    "game {g}: no legal action before the end at {:?}",
                    s.decision
                );
                std::process::exit(1);
            }
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            let a = v[(rng % v.len() as u64) as usize];
            format!("{a:?}").hash(&mut h);
            let t1 = Instant::now();
            let c = s.clone();
            tc += t1.elapsed().as_secs_f64();
            drop(c);
            let t2 = Instant::now();
            s.apply_legal(a);
            ta += t2.elapsed().as_secs_f64();
            steps += 1;
        }
        (s.over, s.winner, s.vp, s.rupees).hash(&mut h);
    }
    let e = t.elapsed().as_secs_f64();
    let ns = |x: f64| x * 1e9 / steps as f64;
    println!(
        "legal {:.0} ns/step, apply {:.0} ns/step, clone {:.0} ns/step",
        ns(tl),
        ns(ta),
        ns(tc)
    );
    println!(
        "{games} games ({done} finished), {:.0} steps/game, {:.0} games/s, {:.0} ns/step total",
        steps as f64 / games as f64,
        games as f64 / e,
        ns(e)
    );
    println!("hash {:016x}", h.finish());
}
