//! PUCT search over determinized worlds.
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
use crate::state::features::{ACTION_SPACE, MAX_STEPS, OBSERVATION_SIZE, action_index};
use crate::state::{PLAYERS_MAX, State};
use std::collections::HashSet;

const _: () = assert!(ACTION_SPACE <= 1 << 16 && OBSERVATION_SIZE <= 1 << 16);

/// `Search::standing_weight` of the browser's "Aggressive" AI. See README "Aggressive AI".
pub const AGGRESSIVE: f32 = 1.0;

pub struct Params {
    pub c_puct: f32,
    /// Unvisited children use `max(0, parent_q - fpu_reduction)`.
    pub fpu_reduction: f32,
    /// Determinizations per decision; the simulations are split over them.
    pub worlds: u32,
    /// A result `k` steps ahead counts `gamma^k` (rest to "nobody"), so the
    /// leader wants to finish; a game that never ends scores 0 for all seats.
    /// 1 turns it off.
    pub gamma: f32,
}

impl Default for Params {
    fn default() -> Params {
        Params {
            c_puct: 1.5,
            fpu_reduction: 0.10,
            worlds: 4,
            gamma: 0.999,
        }
    }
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
    Node {
        action,
        player,
        prior,
        visits: 0,
        value: [0.0; PLAYERS_MAX],
        standing: [0.0; PLAYERS_MAX],
        expanded: false,
        first_child: 0,
        child_count: 0,
    }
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
    pub fn decide(
        &mut self,
        real: &State,
        sims: u32,
        params: &Params,
    ) -> (Vec<(Action, u32)>, [f32; PLAYERS_MAX]) {
        let mut out: Vec<(Action, u32)> =
            real.legal_actions().into_iter().map(|a| (a, 0)).collect();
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
            let share = sims / worlds + u32::from(w < sims % worlds);
            for _ in 0..share {
                self.simulate(&root, params);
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
        if self.standing_weight > 0.0 {
            s.standing()
        } else {
            [0.0; PLAYERS_MAX]
        }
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

    fn simulate(&mut self, root: &State, params: &Params) {
        let mut s = root.clone();
        let mut path = std::mem::take(&mut self.path);
        path.clear();
        path.push(0);
        let mut node = 0;
        while self.nodes[node].expanded && self.nodes[node].child_count > 0 {
            node = self.select(node, s.players, params);
            s.apply_legal(self.nodes[node].action);
            path.push(node as u32);
        }
        let value = if s.over {
            s.outcome()
        } else {
            self.expand(node, &s)
        };
        let standing = self.standing(&s);
        self.backup(&path, value, standing);
        self.path = path;
    }

    fn select(&self, node: usize, players: u8, params: &Params) -> usize {
        let n = &self.nodes[node];
        let sqrt_n = (n.visits.max(1) as f32).sqrt();
        let first = n.first_child as usize;
        let mover = self.nodes[first].player as usize;
        let red = params.fpu_reduction;
        let fpu = if n.visits > 0 {
            (self.utility(n, mover) / n.visits as f32 - red).max(0.0)
        } else {
            1.0 / players as f32
        };
        let mut best = (first, f32::NEG_INFINITY);
        for (i, c) in self.nodes[first..][..n.child_count as usize]
            .iter()
            .enumerate()
        {
            let q = if c.visits == 0 {
                fpu
            } else {
                self.utility(c, c.player as usize) / c.visits as f32
            };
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
            assert!(!legal.is_empty(), "rollout dead end at {:?}", r.decision);
            let i = (self.next_u64() % legal.len() as u64) as usize;
            r.apply_legal(legal[i]);
        }
        [0.0; PLAYERS_MAX]
    }

    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        x
    }
}

/// Most-visited action; `pick` samples proportionally to visits instead.
/// An action that brings the game back to a position in `seen` (starting an
/// action and cancelling it) is skipped while there is another: a best-move
/// player would otherwise repeat it forever.
pub fn choose(
    s: &State,
    visits: &[(Action, u32)],
    mut pick: Option<u64>,
    seen: &HashSet<u64>,
) -> Action {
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

/// `v` as seen `k` steps before it happens.
fn discounted(mut v: [f32; PLAYERS_MAX], gamma: f32, k: usize) -> [f32; PLAYERS_MAX] {
    let d = gamma.powi(k as i32);
    v.iter_mut().for_each(|x| *x *= d);
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::Config;

    #[test]
    fn a_later_win_is_worth_less() {
        let win = [1.0, 0.0, 0.0, 0.0, 0.0];
        assert_eq!(discounted(win, 0.999, 0), win);
        assert!((discounted(win, 0.999, 1000)[0] - 0.999f32.powi(1000)).abs() < 1e-6);
        assert_eq!(discounted(win, 1.0, 1000), win);
    }

    #[test]
    fn choose_skips_a_move_back_to_a_seen_position() {
        let s = State::new(Config {
            players: 2,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        let legal = s.legal_actions();
        let visits = vec![(legal[0], 9), (legal[1], 1)];
        let mut after = s.clone();
        after.apply_legal(legal[0]);
        assert_eq!(choose(&s, &visits, None, &HashSet::new()), legal[0]);
        assert_eq!(
            choose(&s, &visits, None, &HashSet::from([after.state_hash()])),
            legal[1]
        );
    }

    #[test]
    fn fpu_uses_parent_q() {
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
        assert_eq!(s.select(0, 4, &params), 1);
    }
}
