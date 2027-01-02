//! CPU forward pass of the policy/value MLP:
//!   h1 = relu(W1 obs + b1);  h2 = relu(W2 h1 + b2)
//!   policy slot a = Wp[a] h2 + bp[a] (only legal slots are computed)
//!   value = softmax over the first `players` of Wv h2 + bv (seat 0 = viewer) and
//!   the last ("nobody": the share lost to discounting or a game that never ends)
//! File: b"PPFM", u32 obs, hidden, policy, seats, then f32 arrays
//! W1 [obs][hidden] (input-major), b1, W2 [hidden][hidden] (row-major [out][in]),
//! b2, Wp [policy][hidden], bp, Wv [seats][hidden], bv.
//! Or b"PPFT": the visible-cards transformer (`Tf` below).

use crate::cards::CARD_COUNT;
use crate::state::PLAYERS_MAX;
use crate::state::features::{ACTION_SPACE, CARD_FEATURES, OBSERVATION_SIZE, SEAT_FEATURES};

pub enum Net {
    Mlp(Mlp),
    Tf(Tf),
}

impl Net {
    pub fn load(path: &str) -> Result<Net, String> {
        let b = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
        Net::from_bytes(&b).map_err(|e| format!("{path}: {e}"))
    }

    pub fn from_bytes(b: &[u8]) -> Result<Net, String> {
        match b.get(..4) {
            Some(b"PPFT") => Tf::from_bytes(b).map(Net::Tf),
            _ => Mlp::from_bytes(b).map(Net::Mlp),
        }
    }

    /// Logits of `slots` into `logits` (same order); returns the win share per
    /// seat relative to the viewer, zero past `players`.
    pub fn eval(
        &self,
        obs: &[f32],
        slots: &[usize],
        players: usize,
        logits: &mut Vec<f32>,
    ) -> [f32; PLAYERS_MAX] {
        match self {
            Net::Mlp(m) => m.eval(obs, slots, players, logits),
            Net::Tf(t) => t.eval(obs, slots, players, logits),
        }
    }
}

pub struct Mlp {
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

impl Mlp {
    fn from_bytes(b: &[u8]) -> Result<Mlp, String> {
        if b.len() < 20 || &b[..4] != b"PPFM" {
            return Err("not a PPFM weights file".into());
        }
        let word =
            |i: usize| u32::from_le_bytes(b[4 + 4 * i..8 + 4 * i].try_into().unwrap()) as usize;
        let (obs, hidden, policy, seats) = (word(0), word(1), word(2), word(3));
        if obs > OBSERVATION_SIZE || (policy, seats) != (ACTION_SPACE, PLAYERS_MAX + 1) {
            return Err(format!(
                "shape {obs}/{policy}/{seats}, engine wants {OBSERVATION_SIZE}/{ACTION_SPACE}/{}",
                PLAYERS_MAX + 1
            ));
        }
        let floats = widen(f32s(&b[20..]), 0, obs, OBSERVATION_SIZE, hidden);
        let sizes = [
            OBSERVATION_SIZE * hidden,
            hidden,
            hidden * hidden,
            hidden,
            policy * hidden,
            policy,
            seats * hidden,
            seats,
        ];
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
        let w2 = (0..w2.len())
            .map(|i| w2[(i % hidden) * hidden + i / hidden])
            .collect();
        Ok(Mlp {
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

    fn eval(
        &self,
        obs: &[f32],
        slots: &[usize],
        players: usize,
        logits: &mut Vec<f32>,
    ) -> [f32; PLAYERS_MAX] {
        let mut h1 = self.b1.clone();
        add_sparse(&mut h1, obs, &self.w1);
        relu(&mut h1);
        let mut h2 = self.b2.clone();
        add_sparse(&mut h2, &h1, &self.w2);
        relu(&mut h2);
        heads(
            [&self.wp, &self.bp, &self.wv, &self.bv],
            &h2,
            slots,
            players,
            logits,
        )
    }
}

/// Policy logits of `slots` and the value softmax, from the final features `z`.
fn heads(
    [wp, bp, wv, bv]: [&[f32]; 4],
    z: &[f32],
    slots: &[usize],
    players: usize,
    logits: &mut Vec<f32>,
) -> [f32; PLAYERS_MAX] {
    let n = z.len();
    logits.clear();
    logits.extend(slots.iter().map(|&a| bp[a] + dot(&wp[a * n..][..n], z)));
    let mut v = [0.0; PLAYERS_MAX + 1];
    let logit = |s: usize| bv[s] + dot(&wv[s * n..][..n], z);
    for (s, x) in v.iter_mut().enumerate().take(players) {
        *x = logit(s);
    }
    v[players] = logit(PLAYERS_MAX);
    softmax(&mut v[..=players]);
    let mut seats = [0.0; PLAYERS_MAX];
    seats[..players].copy_from_slice(&v[..players]);
    seats
}

/// Old weights load into a newer engine: observation features are only ever
/// appended at the end of the globals, so the `have` input-major rows of
/// `width` at `at` get zero rows up to `want` and the old net ignores them.
fn widen(mut floats: Vec<f32>, at: usize, have: usize, want: usize, width: usize) -> Vec<f32> {
    let end = (at + have * width).min(floats.len());
    floats.splice(end..end, std::iter::repeat_n(0.0, (want - have) * width));
    floats
}

fn f32s(b: &[u8]) -> Vec<f32> {
    b.as_chunks::<4>()
        .0
        .iter()
        .map(|&c| f32::from_le_bytes(c))
        .collect()
}

const C: usize = CARD_COUNT as usize;

thread_local! {
    static SCRATCH: std::cell::RefCell<[Vec<f32>; 5]> = Default::default();
}
const P: usize = PLAYERS_MAX;

/// Visible-card transformer: one token per card the viewer can see, per seat,
/// the globals, and the mean of
/// the hidden cards; pre-norm encoder layers; heads read [global token, mean].
/// File: b"PPFT", u32 obs, d, layers, heads, policy, seats, then f32 arrays,
/// matrices input-major ([in][out]) except the policy and value heads
/// ([out][in]): card W, b, seat W, b, global W, b, token [C+P+2][d]; per layer
/// norm1 w, b, qkv W, b, out W, b, norm2 w, b, ff1 W, b, ff2 W, b; then Wp,
/// bp, Wv, bv.
pub struct Tf {
    d: usize,
    heads: usize,
    card: [Vec<f32>; 2],
    seat: [Vec<f32>; 2],
    glob: [Vec<f32>; 2],
    token: Vec<f32>,
    layers: Vec<[Vec<f32>; 12]>,
    out: [Vec<f32>; 4],
}

impl Tf {
    fn from_bytes(b: &[u8]) -> Result<Tf, String> {
        if b.len() < 28 || b.len() % 4 != 0 {
            return Err("weights file has the wrong length".into());
        }
        let word =
            |i: usize| u32::from_le_bytes(b[4 + 4 * i..8 + 4 * i].try_into().unwrap()) as usize;
        let (obs, d, layers, heads, policy, seats) =
            (word(0), word(1), word(2), word(3), word(4), word(5));
        if obs > OBSERVATION_SIZE
            || (policy, seats) != (ACTION_SPACE, PLAYERS_MAX + 1)
            || heads == 0
            || d % heads != 0
        {
            return Err(format!(
                "shape {obs}/{policy}/{seats}, engine wants {OBSERVATION_SIZE}/{ACTION_SPACE}/{}",
                PLAYERS_MAX + 1
            ));
        }
        let g = OBSERVATION_SIZE - C * CARD_FEATURES - P * SEAT_FEATURES;
        let layer = [
            d,
            d,
            d * 3 * d,
            3 * d,
            d * d,
            d,
            d,
            d,
            d * 4 * d,
            4 * d,
            4 * d * d,
            d,
        ];
        let blocks = (CARD_FEATURES + 1 + SEAT_FEATURES + 1) * d; // card W, b, seat W, b
        let floats = widen(
            f32s(&b[28..]),
            blocks,
            (obs + g).saturating_sub(OBSERVATION_SIZE),
            g,
            d,
        );
        let total = (CARD_FEATURES + SEAT_FEATURES + g + 3 + C + P + 2) * d
            + layers * layer.iter().sum::<usize>()
            + (policy + seats) * (2 * d + 1);
        if floats.len() != total {
            return Err("weights file has the wrong length".into());
        }
        let mut at = 0;
        let mut take = |n: usize| {
            at += n;
            floats[at - n..at].to_vec()
        };
        Ok(Tf {
            d,
            heads,
            card: [take(CARD_FEATURES * d), take(d)],
            seat: [take(SEAT_FEATURES * d), take(d)],
            glob: [take(g * d), take(d)],
            token: take((C + P + 2) * d),
            layers: (0..layers).map(|_| layer.map(&mut take)).collect(),
            out: [
                take(policy * 2 * d),
                take(policy),
                take(seats * 2 * d),
                take(seats),
            ],
        })
    }

    fn eval(
        &self,
        obs: &[f32],
        slots: &[usize],
        players: usize,
        logits: &mut Vec<f32>,
    ) -> [f32; PLAYERS_MAX] {
        // Buffers kept per thread: allocating ~100 KB each call serialises parallel search threads.
        SCRATCH.with_borrow_mut(|[x, y, qkv, att, ff]| {
            self.layers_eval(obs, x, y, qkv, att, ff, slots, players, logits)
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn layers_eval(
        &self,
        obs: &[f32],
        x: &mut Vec<f32>,
        y: &mut Vec<f32>,
        qkv: &mut Vec<f32>,
        att: &mut Vec<f32>,
        ff: &mut Vec<f32>,
        slots: &[usize],
        players: usize,
        logits: &mut Vec<f32>,
    ) -> [f32; PLAYERS_MAX] {
        let d = self.d;
        let tok = |i: usize| &self.token[i * d..][..d];
        let (cards, rest) = obs.split_at(C * CARD_FEATURES);
        let (seats, glob) = rest.split_at(P * SEAT_FEATURES);
        // Tokens, one row of d each: visible cards, seats, globals, hidden pool.
        x.clear();
        let (mut hidden, mut hidden_tok, mut k) = (vec![0.0; CARD_FEATURES], vec![0.0; d], 0.0);
        for (i, f) in cards.chunks(CARD_FEATURES).enumerate() {
            if f[0] > 0.5 {
                // card() is affine, so the mean of hidden tokens is card(mean f) + mean token.
                add(&mut hidden, f);
                add(&mut hidden_tok, tok(i));
                k += 1.0;
            } else if f.iter().any(|&v| v != 0.0) {
                push_affine(x, f, &self.card, tok(i));
            }
        }
        for (j, f) in seats.chunks(SEAT_FEATURES).enumerate() {
            push_affine(x, f, &self.seat, tok(C + j));
        }
        push_affine(x, glob, &self.glob, tok(C + P));
        if k > 0.0 {
            hidden.iter_mut().for_each(|v| *v /= k);
            hidden_tok.iter_mut().for_each(|v| *v /= k);
            push_affine(x, &hidden, &self.card, &hidden_tok);
        } else {
            x.extend(vec![0.0; d]);
        }
        let last = x.len() - d;
        add(&mut x[last..], tok(C + P + 1));
        let t = x.len() / d;

        y.resize(t * d, 0.0);
        qkv.resize(t * 3 * d, 0.0);
        att.resize(t * d, 0.0);
        ff.resize(t * 4 * d, 0.0);
        let mut p = vec![0.0; t];
        let (hd, scale) = (d / self.heads, 1.0 / ((d / self.heads) as f32).sqrt());
        for [n1w, n1b, wqkv, bqkv, wo, bo, n2w, n2b, w1, b1, w2, b2] in &self.layers {
            for (r, o) in x.chunks(d).zip(y.chunks_mut(d)) {
                layer_norm(r, n1w, n1b, o);
            }
            matmul(qkv, y, wqkv, 3 * d, Some(bqkv));
            for i in 0..t {
                for h in 0..self.heads {
                    let q = &qkv[i * 3 * d + h * hd..][..hd];
                    for (j, s) in p.iter_mut().enumerate() {
                        *s = dot(q, &qkv[j * 3 * d + d + h * hd..][..hd]) * scale;
                    }
                    softmax(&mut p);
                    let o = &mut att[i * d + h * hd..][..hd];
                    o.fill(0.0);
                    for (j, &s) in p.iter().enumerate() {
                        axpy(o, s, &qkv[j * 3 * d + 2 * d + h * hd..][..hd]);
                    }
                }
            }
            matmul(x, att, wo, d, None);
            for (r, o) in x.chunks_mut(d).zip(y.chunks_mut(d)) {
                add(r, bo);
                layer_norm(r, n2w, n2b, o);
            }
            matmul(ff, y, w1, 4 * d, Some(b1));
            relu(ff);
            matmul(x, ff, w2, d, None);
            for r in x.chunks_mut(d) {
                add(r, b2);
            }
        }
        let mut z = x[(t - 2) * d..][..d].to_vec();
        z.extend((0..d).map(|c| (0..t).map(|i| x[i * d + c]).sum::<f32>() / t as f32));
        let [wp, bp, wv, bv] = &self.out;
        heads([wp, bp, wv, bv], &z, slots, players, logits)
    }
}

/// Rows of out (set to b first, if given) += rows of x times W ([k][n],
/// input-major); BLOCK rows at a time, so a weight row is read once per block.
const BLOCK: usize = 64;
fn matmul(out: &mut [f32], x: &[f32], w: &[f32], n: usize, b: Option<&[f32]>) {
    let k = w.len() / n;
    if let Some(b) = b {
        out.chunks_mut(n).for_each(|r| r.copy_from_slice(b));
    }
    for (o, x) in out.chunks_mut(BLOCK * n).zip(x.chunks(BLOCK * k)) {
        for (i, row) in w.chunks(n).enumerate() {
            for (o, x) in o.chunks_mut(n).zip(x.chunks(k)) {
                if x[i] != 0.0 {
                    axpy(o, x[i], row);
                }
            }
        }
    }
}

/// Append the row [w, b] applied to `x`, plus `extra`.
fn push_affine(rows: &mut Vec<f32>, x: &[f32], [w, b]: &[Vec<f32>; 2], extra: &[f32]) {
    let at = rows.len();
    rows.extend_from_slice(b);
    add_sparse(&mut rows[at..], x, w);
    add(&mut rows[at..], extra);
}

fn add(out: &mut [f32], x: &[f32]) {
    axpy(out, 1.0, x);
}

fn axpy(out: &mut [f32], a: f32, x: &[f32]) {
    for (o, v) in out.iter_mut().zip(x) {
        *o += a * v;
    }
}

fn layer_norm(x: &[f32], w: &[f32], b: &[f32], out: &mut [f32]) {
    let n = x.len() as f32;
    let mean = x.iter().sum::<f32>() / n;
    let var = x.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / n;
    let inv = 1.0 / (var + 1e-5).sqrt();
    for (((o, v), w), b) in out.iter_mut().zip(x).zip(w).zip(b) {
        *o = (v - mean) * inv * w + b;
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
