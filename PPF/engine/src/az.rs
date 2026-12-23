//! AlphaZero-style PUCT search and self-play (ported from bob-app's `az.rs`).
//!
//! Hidden cards: each decision is searched in `worlds` determinizations of
//! the real position, re-dealt from the mover's view (`State::determinize`,
//! which also reseeds future draws), one fresh tree each; root visits are
//! summed. The mover's own actions are the same in every world.
//! Values are win shares per absolute seat (sum 1), backed up max^n style:
//! each node is scored for the seat that chose it.
//! Without a network, priors are uniform and the value is one random rollout.

use crate::action::Action;
use crate::net::{Net, softmax};
use crate::state::rl::{ACTION_SPACE, MAX_STEPS, OBSERVATION_SIZE, action_index};
use crate::state::{Config, PLAYERS_MAX, State};
use std::collections::HashSet;

const _: () = assert!(ACTION_SPACE <= 1 << 16 && OBSERVATION_SIZE <= 1 << 16);

/// `Search::standing_weight` of the browser's "Aggressive" AI. See README "Aggressive AI".
pub const AGGRESSIVE: f32 = 1.0;

pub struct Params {
    pub c_puct: f32,
    pub dirichlet_alpha: f32,
    pub dirichlet_frac: f32,
    /// Full searches are recorded (with root noise); fast ones only pick a
    /// move. KataGo's playout cap randomisation.
    pub full_sims: u32,
    pub fast_sims: u32,
    pub full_prob: f32,
    /// Searched decisions played by sampling from visits, then best move.
    pub sample_moves: u32,
    /// Share of a leaf's value from a random rollout instead of the net.
    pub rollout_mix: f32,
    /// Unvisited children use `max(0, parent_q - fpu_reduction)` (0 at a noisy root).
    pub fpu_reduction: f32,
    /// Determinizations per decision; the simulations are split over them.
    pub worlds: u32,
    /// A result `k` steps ahead counts `gamma^k` (rest to "nobody"), so the
    /// leader wants to finish; a game that never ends scores 0 for all seats.
    /// 1 turns it off. See README "Value discount".
    pub gamma: f32,
}

impl Default for Params {
    fn default() -> Params {
        Params {
            c_puct: 1.5,
            dirichlet_alpha: 0.3,
            dirichlet_frac: 0.25,
            full_sims: 400,
            fast_sims: 80,
            full_prob: 0.25,
            sample_moves: 60,
            rollout_mix: 0.0,
            fpu_reduction: 0.10,
            worlds: 4,
            gamma: 0.999,
        }
    }
}

/// One recorded position: sparse input, visit distribution over legal slots,
/// and the value target per seat (seat 0 = player to move).
pub struct Sample {
    pub obs: Vec<(u16, f32)>,
    pub policy: Vec<(u16, f32)>,
    pub players: u8,
    pub value: [f32; PLAYERS_MAX],
}

struct Node {
    action: Action,
    /// Seat that chose `action`.
    player: u8,
    prior: f32,
    visits: u32,
    /// Summed win share per absolute seat.
    value: [f32; PLAYERS_MAX],
    /// Summed `State::standing` per absolute seat; stays 0 while the search ignores it.
    standing: [f32; PLAYERS_MAX],
    expanded: bool,
    first_child: u32,
    child_count: u32,
}

fn new_node(action: Action, player: u8, prior: f32) -> Node {
    Node { action, player, prior, visits: 0, value: [0.0; PLAYERS_MAX], standing: [0.0; PLAYERS_MAX], expanded: false, first_child: 0, child_count: 0 }
}

pub struct Search<'a> {
    net: Option<&'a Net>,
    nodes: Vec<Node>,
    pub rng: u64,
    pub rollout_mix: f32,
    pub gamma: f32,
    /// Moves are chosen on win share + this * `State::standing`; 0 = win share only.
    pub standing_weight: f32,
    path: Vec<u32>,
    slots: Vec<usize>,
    logits: Vec<f32>,
    obs: Vec<f32>,
}

impl<'a> Search<'a> {
    pub fn new(net: Option<&'a Net>, seed: u64) -> Search<'a> {
        let mut s = Search {
            net,
            nodes: Vec::new(),
            rng: seed | 1,
            rollout_mix: 0.0,
            gamma: 1.0,
            standing_weight: 0.0,
            path: Vec::new(),
            slots: Vec::new(),
            logits: Vec::new(),
            obs: vec![0.0; OBSERVATION_SIZE],
        };
        // xorshift's first outputs of a small seed are tiny; skip them.
        for _ in 0..8 {
            s.next_u64();
        }
        s
    }

    /// Visits per legal action of `real` (in `legal_actions` order) and the
    /// search's win share per seat. `real` must have a decision pending.
    // ponytail: a fresh tree per decision; keep trees between a seat's own
    // sub-decisions if search time ever matters more than simplicity.
    pub fn decide(&mut self, real: &State, sims: u32, params: &Params, noise: bool) -> (Vec<(Action, u32)>, [f32; PLAYERS_MAX]) {
        let mut out: Vec<(Action, u32)> = real.legal_actions().into_iter().map(|a| (a, 0)).collect();
        let mut value = [0.0; PLAYERS_MAX];
        let worlds = params.worlds.max(1);
        for w in 0..worlds {
            let mut root = real.clone();
            root.determinize(real.decision.player, self.next_u64());
            self.nodes.clear();
            self.nodes.push(new_node(Action::Done, 0, 1.0));
            let v = self.expand(0, &root);
            let standing = self.standing(&root);
            self.backup(&[0], v, standing);
            if noise {
                self.add_noise(params);
            }
            let share = sims / worlds + u32::from(w < sims % worlds);
            for _ in 0..share {
                self.simulate(&root, params, noise);
            }
            let r = &self.nodes[0];
            for (v, x) in value.iter_mut().zip(r.value) {
                *v += x / r.visits as f32 / worlds as f32;
            }
            for c in &self.nodes[r.first_child as usize..][..r.child_count as usize] {
                let slot = out.iter_mut().find(|o| o.0 == c.action);
                slot.expect("the mover's actions differ between worlds").1 += c.visits;
            }
        }
        (out, value)
    }

    fn standing(&self, s: &State) -> [f32; PLAYERS_MAX] {
        if self.standing_weight > 0.0 { s.standing() } else { [0.0; PLAYERS_MAX] }
    }

    /// What `seat` maximises, summed over the node's visits.
    fn utility(&self, n: &Node, seat: usize) -> f32 {
        n.value[seat] + self.standing_weight * n.standing[seat]
    }

    fn backup(&mut self, path: &[u32], value: [f32; PLAYERS_MAX], standing: [f32; PLAYERS_MAX]) {
        for &n in path {
            let n = &mut self.nodes[n as usize];
            n.visits += 1;
            for (v, x) in n.value.iter_mut().zip(value) {
                *v += x;
            }
            for (v, x) in n.standing.iter_mut().zip(standing) {
                *v += x;
            }
        }
    }

    fn simulate(&mut self, root: &State, params: &Params, root_noise: bool) {
        let mut s = root.clone();
        let mut path = std::mem::take(&mut self.path);
        path.clear();
        path.push(0);
        let mut node = 0;
        while self.nodes[node].expanded && self.nodes[node].child_count > 0 {
            node = self.select(node, s.players, params, root_noise);
            s.apply_legal(self.nodes[node].action);
            path.push(node as u32);
        }
        let value = if s.over { s.outcome() } else { self.expand(node, &s) };
        let standing = self.standing(&s);
        self.backup(&path, value, standing);
        self.path = path;
    }

    fn select(&self, node: usize, players: u8, params: &Params, root_noise: bool) -> usize {
        let n = &self.nodes[node];
        let sqrt_n = (n.visits.max(1) as f32).sqrt();
        let first = n.first_child as usize;
        let mover = self.nodes[first].player as usize;
        let red = if node == 0 && root_noise { 0.0 } else { params.fpu_reduction };
        let fpu = if n.visits > 0 {
            (self.utility(n, mover) / n.visits as f32 - red).max(0.0)
        } else {
            1.0 / players as f32
        };
        let mut best = (first, f32::NEG_INFINITY);
        for (i, c) in self.nodes[first..][..n.child_count as usize].iter().enumerate() {
            let q = if c.visits == 0 { fpu } else { self.utility(c, c.player as usize) / c.visits as f32 };
            let score = q + params.c_puct * c.prior * sqrt_n / (1.0 + c.visits as f32);
            if score > best.1 {
                best = (first + i, score);
            }
        }
        best.0
    }

    /// Add children with net priors and return the net's win share per
    /// absolute seat; without a net, uniform priors and one random rollout.
    fn expand(&mut self, node: usize, s: &State) -> [f32; PLAYERS_MAX] {
        let legal = s.legal_actions();
        let player = s.decision.player;
        let first = self.nodes.len() as u32;
        let n = legal.len();
        let players = s.players as usize;
        let mut value = [0.0; PLAYERS_MAX];
        match self.net {
            Some(net) => {
                s.observe(player, &mut self.obs);
                self.slots.clear();
                self.slots.extend(legal.iter().map(|&a| action_index(a)));
                let seats = net.eval(&self.obs, &self.slots, players, &mut self.logits);
                softmax(&mut self.logits);
                for (r, &w) in seats.iter().enumerate().take(players) {
                    value[(player as usize + r) % players] = w;
                }
                for (i, &a) in legal.iter().enumerate() {
                    self.nodes.push(new_node(a, player, self.logits[i]));
                }
                if self.rollout_mix > 0.0 {
                    let (m, r) = (self.rollout_mix, self.rollout(s));
                    for (v, r) in value.iter_mut().zip(r) {
                        *v = (1.0 - m) * *v + m * r;
                    }
                }
            }
            None => {
                for &a in &legal {
                    self.nodes.push(new_node(a, player, 1.0 / n as f32));
                }
                value = self.rollout(s);
            }
        }
        let nd = &mut self.nodes[node];
        nd.expanded = true;
        nd.first_child = first;
        nd.child_count = n as u32;
        value
    }

    fn rollout(&mut self, s: &State) -> [f32; PLAYERS_MAX] {
        let mut r = s.clone();
        for k in 0..MAX_STEPS {
            if r.over {
                return discounted(r.outcome(), self.gamma, k);
            }
            let legal = r.legal_actions();
            assert!(!legal.is_empty(), "rollout dead end at {:?} (replay: selfplay play --seed)", r.decision);
            let i = (self.next_u64() % legal.len() as u64) as usize;
            r.apply_legal(legal[i]);
        }
        [0.0; PLAYERS_MAX]
    }

    fn add_noise(&mut self, params: &Params) {
        let r = &self.nodes[0];
        let (first, n) = (r.first_child as usize, r.child_count as usize);
        let mut noise: Vec<f32> = (0..n).map(|_| self.gamma(params.dirichlet_alpha)).collect();
        let sum: f32 = noise.iter().sum::<f32>().max(1e-12);
        for (c, eta) in self.nodes[first..][..n].iter_mut().zip(&mut noise) {
            c.prior = (1.0 - params.dirichlet_frac) * c.prior + params.dirichlet_frac * *eta / sum;
        }
    }

    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        x
    }

    /// Uniform in (0, 1).
    pub fn uniform(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32 + 0.5) / (1u64 << 24) as f32
    }

    /// Gamma(alpha, 1) sample, Marsaglia-Tsang (boosted for alpha < 1).
    fn gamma(&mut self, alpha: f32) -> f32 {
        if alpha < 1.0 {
            let u = self.uniform();
            return self.gamma(alpha + 1.0) * u.powf(1.0 / alpha);
        }
        let d = alpha - 1.0 / 3.0;
        let c = 1.0 / (9.0 * d).sqrt();
        loop {
            let (u1, u2) = (self.uniform(), self.uniform());
            let z = (-2.0 * u1.ln()).sqrt() * (std::f32::consts::TAU * u2).cos();
            let v = (1.0 + c * z).powi(3);
            if v > 0.0 && self.uniform().ln() < 0.5 * z * z + d - d * v + d * v.ln() {
                return d * v;
            }
        }
    }
}

/// Most-visited action; `pick` samples proportionally to visits instead.
/// An action that brings the game back to a position in `seen` (starting an
/// action and cancelling it) is skipped while there is another: a best-move
/// player would otherwise repeat it forever.
pub fn choose(s: &State, visits: &[(Action, u32)], mut pick: Option<u64>, seen: &HashSet<u64>) -> Action {
    let mut v = visits.to_vec();
    loop {
        let a = match pick {
            Some(r) => {
                let total: u32 = v.iter().map(|x| x.1).sum();
                let mut p = (r % total.max(1) as u64) as u32;
                v.iter()
                    .find(|x| {
                        let hit = p < x.1;
                        p = p.saturating_sub(x.1);
                        hit
                    })
                    .unwrap_or(&v[0])
                    .0
            }
            None => v.iter().max_by_key(|x| x.1).unwrap().0,
        };
        let mut after = s.clone();
        after.apply_legal(a);
        if v.len() == 1 || !seen.contains(&after.state_hash()) {
            return a;
        }
        v.retain(|x| x.0 != a);
        pick = None;
    }
}

/// Play one self-play game; returns the recorded samples, the final state and
/// the number of steps played.
/// Single-option decisions are applied without a search or a sample.
pub fn self_play(net: Option<&Net>, config: Config, params: &Params, seed: u64) -> (Vec<Sample>, State, usize) {
    let mut search = Search::new(net, seed);
    search.rollout_mix = params.rollout_mix;
    search.gamma = params.gamma;
    let mut s = State::new_ai(config).expect("self-play config");
    let mut obs = vec![0f32; OBSERVATION_SIZE];
    // (sample, mover, search value, step) until the outcome is known.
    let mut pending: Vec<(Sample, u8, [f32; PLAYERS_MAX], usize)> = Vec::new();
    let mut searched = 0u32;
    let mut seen = HashSet::from([s.state_hash()]);
    let mut steps = 0;
    while steps < MAX_STEPS {
        steps += 1;
        if s.over {
            steps -= 1;
            break;
        }
        let legal = s.legal_actions();
        if legal.len() == 1 {
            s.apply_legal(legal[0]);
            seen.insert(s.state_hash());
            continue;
        }
        let full = search.uniform() < params.full_prob;
        let sims = if full { params.full_sims } else { params.fast_sims };
        let (visits, q) = search.decide(&s, sims, params, full);
        let me = s.decision.player;
        if full {
            s.observe(me, &mut obs);
            let total = visits.iter().map(|v| v.1).sum::<u32>().max(1) as f32;
            let sample = Sample {
                obs: obs.iter().enumerate().filter(|(_, v)| **v != 0.0).map(|(i, &v)| (i as u16, v)).collect(),
                policy: visits.iter().map(|&(a, n)| (action_index(a) as u16, n as f32 / total)).collect(),
                players: s.players,
                value: [0.0; PLAYERS_MAX],
            };
            pending.push((sample, me, q, steps));
        }
        let pick = (searched < params.sample_moves).then(|| search.next_u64());
        s.apply_legal(choose(&s, &visits, pick, &seen));
        seen.insert(s.state_hash());
        searched += 1;
    }
    // A game stopped at MAX_STEPS has no result: 0 for every seat ("nobody" takes it all).
    let outcome = if s.over { s.outcome() } else { [0.0; PLAYERS_MAX] };
    let n = s.players as usize;
    let samples = pending
        .into_iter()
        .map(|(mut sample, me, q, at)| {
            let outcome = discounted(outcome, params.gamma, steps - at);
            // Half outcome, half search estimate: the outcome alone is one
            // noisy label per game.
            for r in 0..n {
                let p = (me as usize + r) % n;
                sample.value[r] = 0.5 * outcome[p] + 0.5 * q[p];
            }
            sample
        })
        .collect();
    (samples, s, steps)
}

/// `v` as seen `k` steps before it happens.
fn discounted(mut v: [f32; PLAYERS_MAX], gamma: f32, k: usize) -> [f32; PLAYERS_MAX] {
    let d = gamma.powi(k as i32);
    v.iter_mut().for_each(|x| *x *= d);
    v
}

/// Columnar sample file read by `train/az.py`:
/// b"PPFZ", u32 n, u32 obs_size, u32 policy_size, then
/// u32 obs_offsets[n+1], u16 obs_idx[], f32 obs_val[],
/// u32 pol_offsets[n+1], u16 pol_idx[], f32 pol_prob[],
/// u8 players[n], f32 value[n * PLAYERS_MAX].
pub fn write_samples(path: &str, samples: &[Sample]) -> std::io::Result<()> {
    let mut b: Vec<u8> = Vec::new();
    b.extend_from_slice(b"PPFZ");
    for v in [samples.len(), OBSERVATION_SIZE, ACTION_SPACE] {
        b.extend_from_slice(&(v as u32).to_le_bytes());
    }
    let column = |b: &mut Vec<u8>, get: &dyn Fn(&Sample) -> &[(u16, f32)]| {
        let mut off = 0u32;
        b.extend_from_slice(&off.to_le_bytes());
        for s in samples {
            off += get(s).len() as u32;
            b.extend_from_slice(&off.to_le_bytes());
        }
        for s in samples {
            for &(i, _) in get(s) {
                b.extend_from_slice(&i.to_le_bytes());
            }
        }
        for s in samples {
            for &(_, v) in get(s) {
                b.extend_from_slice(&v.to_le_bytes());
            }
        }
    };
    column(&mut b, &|s| &s.obs);
    column(&mut b, &|s| &s.policy);
    b.extend(samples.iter().map(|s| s.players));
    for s in samples {
        for v in s.value {
            b.extend_from_slice(&v.to_le_bytes());
        }
    }
    let tmp = format!("{path}.tmp");
    std::fs::write(&tmp, b)?;
    std::fs::rename(tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rollout_self_play_records_valid_samples() {
        let params = Params { full_sims: 8, fast_sims: 4, full_prob: 0.3, worlds: 2, ..Params::default() };
        let config = Config { players: 3, seed: 5, nation_building: true, badal: false, wazirs: true, khyber_knives: false, open_hands: false };
        let (samples, end, _) = self_play(None, config, &params, 9);
        assert!(end.over && !samples.is_empty());
        for s in &samples {
            let total: f32 = s.policy.iter().map(|p| p.1).sum();
            assert!((total - 1.0).abs() < 1e-3);
            assert!(s.value.iter().sum::<f32>() <= 1.0 + 1e-3);
        }
    }

    #[test]
    fn a_later_win_is_worth_less() {
        let win = [1.0, 0.0, 0.0, 0.0, 0.0];
        assert_eq!(discounted(win, 0.999, 0), win);
        assert!((discounted(win, 0.999, 1000)[0] - 0.999f32.powi(1000)).abs() < 1e-6);
        assert_eq!(discounted(win, 1.0, 1000), win);
    }

    #[test]
    fn choose_skips_a_move_back_to_a_seen_position() {
        let s = State::new(Config { players: 2, seed: 3, ..Config::default() }).unwrap();
        let legal = s.legal_actions();
        let visits = vec![(legal[0], 9), (legal[1], 1)];
        let mut after = s.clone();
        after.apply_legal(legal[0]);
        assert_eq!(choose(&s, &visits, None, &HashSet::new()), legal[0]);
        assert_eq!(choose(&s, &visits, None, &HashSet::from([after.state_hash()])), legal[1]);
    }

    #[test]
    fn fpu_uses_parent_q_and_skips_reduction_at_noisy_root() {
        let mut s = Search::new(None, 1);
        s.nodes.push(new_node(Action::Done, 0, 1.0));
        s.nodes[0].expanded = true;
        s.nodes[0].first_child = 1;
        s.nodes[0].child_count = 2;
        s.nodes[0].visits = 10;
        s.nodes[0].value[0] = 2.0; // parent q = 0.20
        let mut c0 = new_node(Action::Done, 0, 0.1);
        c0.visits = 9;
        c0.value[0] = 9.0 * 0.15;
        s.nodes.push(c0);
        s.nodes.push(new_node(Action::Done, 0, 0.01));
        let params = Params::default();
        assert_eq!(s.select(0, 4, &params, false), 1);
        assert_eq!(s.select(0, 4, &params, true), 2);
    }
}
