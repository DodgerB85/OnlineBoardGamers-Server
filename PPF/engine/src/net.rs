//! CPU forward pass of the policy/value MLP trained by `train/az.py`
//! (`Mlp` there; the two must match):
//!   h1 = relu(W1 obs + b1);  h2 = relu(W2 h1 + b2)
//!   policy slot a = Wp[a] h2 + bp[a] (only legal slots are computed)
//!   value = softmax over the first `players` of Wv h2 + bv (seat 0 = viewer) and
//!   the last ("nobody": the share lost to discounting or a game that never ends)
//! File: b"PPFM", u32 obs, hidden, policy, seats, then f32 arrays
//! W1 [obs][hidden] (input-major), b1, W2 [hidden][hidden] (row-major [out][in]),
//! b2, Wp [policy][hidden], bp, Wv [seats][hidden], bv.

use crate::state::PLAYERS_MAX;
use crate::state::rl::{ACTION_SPACE, OBSERVATION_SIZE};

pub struct Net {
    hidden: usize,
    w1: Vec<f32>,
    b1: Vec<f32>,
    /// Input-major, so zero activations can be skipped.
    w2: Vec<f32>,
    b2: Vec<f32>,
    wp: Vec<f32>,
    bp: Vec<f32>,
    wv: Vec<f32>,
    bv: Vec<f32>,
}

impl Net {
    pub fn load(path: &str) -> Result<Net, String> {
        let b = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
        Net::from_bytes(&b).map_err(|e| format!("{path}: {e}"))
    }

    pub fn from_bytes(b: &[u8]) -> Result<Net, String> {
        if b.len() < 20 || &b[..4] != b"PPFM" {
            return Err("not a PPFM weights file".into());
        }
        let word = |i: usize| u32::from_le_bytes(b[4 + 4 * i..8 + 4 * i].try_into().unwrap()) as usize;
        let (obs, hidden, policy, seats) = (word(0), word(1), word(2), word(3));
        if (obs, policy, seats) != (OBSERVATION_SIZE, ACTION_SPACE, PLAYERS_MAX + 1) {
            return Err(format!(
                "shape {obs}/{policy}/{seats}, engine wants {OBSERVATION_SIZE}/{ACTION_SPACE}/{}",
                PLAYERS_MAX + 1
            ));
        }
        let floats: Vec<f32> = b[20..]
            .as_chunks::<4>()
            .0
            .iter()
            .map(|&c| f32::from_le_bytes(c))
            .collect();
        let sizes = [obs * hidden, hidden, hidden * hidden, hidden, policy * hidden, policy, seats * hidden, seats];
        if floats.len() != sizes.iter().sum::<usize>() || b.len() % 4 != 0 {
            return Err("weights file has the wrong length".into());
        }
        let mut at = 0;
        let mut take = |n: usize| {
            at += n;
            floats[at - n..at].to_vec()
        };
        let w1 = take(sizes[0]);
        let b1 = take(sizes[1]);
        let w2 = take(sizes[2]);
        let w2 = (0..w2.len()).map(|i| w2[(i % hidden) * hidden + i / hidden]).collect();
        Ok(Net {
            hidden,
            w1,
            b1,
            w2,
            b2: take(sizes[3]),
            wp: take(sizes[4]),
            bp: take(sizes[5]),
            wv: take(sizes[6]),
            bv: take(sizes[7]),
        })
    }

    /// Logits of `slots` into `logits` (same order); returns the win share per
    /// seat relative to the viewer, zero past `players`.
    pub fn eval(&self, obs: &[f32], slots: &[usize], players: usize, logits: &mut Vec<f32>) -> [f32; PLAYERS_MAX] {
        let mut h1 = self.b1.clone();
        add_sparse(&mut h1, obs, &self.w1);
        relu(&mut h1);
        let mut h2 = self.b2.clone();
        add_sparse(&mut h2, &h1, &self.w2);
        relu(&mut h2);
        let n = self.hidden;
        logits.clear();
        logits.extend(slots.iter().map(|&a| self.bp[a] + dot(&self.wp[a * n..][..n], &h2)));
        let mut v = [0.0; PLAYERS_MAX + 1];
        let logit = |s: usize| self.bv[s] + dot(&self.wv[s * n..][..n], &h2);
        for (s, x) in v.iter_mut().enumerate().take(players) {
            *x = logit(s);
        }
        v[players] = logit(PLAYERS_MAX);
        softmax(&mut v[..=players]);
        let mut seats = [0.0; PLAYERS_MAX];
        seats[..players].copy_from_slice(&v[..players]);
        seats
    }
}

/// out += W x for an input-major W ([in][out]), skipping zero inputs.
fn add_sparse(out: &mut [f32], x: &[f32], w: &[f32]) {
    let n = out.len();
    for (i, &v) in x.iter().enumerate() {
        if v != 0.0 {
            for (o, w) in out.iter_mut().zip(&w[i * n..][..n]) {
                *o += v * w;
            }
        }
    }
}

fn relu(x: &mut [f32]) {
    for v in x {
        *v = v.max(0.0);
    }
}

/// Eight running sums so the compiler can use SIMD.
fn dot(a: &[f32], b: &[f32]) -> f32 {
    let mut acc = [0f32; 8];
    let ((ca, ra), (cb, rb)) = (a.as_chunks::<8>(), b.as_chunks::<8>());
    let tail: f32 = ra.iter().zip(rb).map(|(x, y)| x * y).sum();
    for (x, y) in ca.iter().zip(cb) {
        for k in 0..8 {
            acc[k] += x[k] * y[k];
        }
    }
    acc.iter().sum::<f32>() + tail
}

pub fn softmax(v: &mut [f32]) {
    let max = v.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    let mut sum = 0.0;
    for x in v.iter_mut() {
        *x = (*x - max).exp();
        sum += *x;
    }
    for x in v.iter_mut() {
        *x /= sum;
    }
}
