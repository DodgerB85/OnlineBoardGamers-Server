//! Small policy/value MLP for TGT, with a hand-rolled forward pass and binary
//! weight file shared by native training/self-play and browser Wasm.
use crate::action_codec::{ActionSlots, POLICY_PARAM_COUNT};
use crate::features::{FEATURE_VERSION, N_FEATURES};
use std::fs;
use std::path::Path;

pub const NET_MAGIC: [u8; 4] = *b"TGTN";
pub const NET_VERSION: u32 = 1;
pub const NET_VALUE_OUT: usize = 5;

#[derive(Clone, Debug)]
pub struct Net {
    pub features: usize,
    pub hidden1: usize,
    pub hidden2: usize,
    pub policy_params: usize,
    pub w1: Vec<f32>, // [hidden1][features]
    pub b1: Vec<f32>,
    pub w2: Vec<f32>, // [hidden2][hidden1]
    pub b2: Vec<f32>,
    pub wp: Vec<f32>, // [policy_params][hidden2]
    pub bp: Vec<f32>,
    pub wv: Vec<f32>, // [5][hidden2]
    pub bv: Vec<f32>,
}

pub struct NetScratch {
    pub hidden1: Vec<f32>,
    pub hidden2: Vec<f32>,
    pub policy: Vec<f32>,
}

#[derive(Clone, Copy, Debug)]
pub struct ValueOut(pub [f32; NET_VALUE_OUT]);

impl Net {
    pub fn new_random(
        features: usize,
        hidden1: usize,
        hidden2: usize,
        policy_params: usize,
        seed: u64,
    ) -> Self {
        let mut rng = crate::model::Rng::new(seed);
        let scale = |fan_in: usize, rng: &mut crate::model::Rng| -> Vec<f32> {
            let bound = (2.0 / fan_in.max(1) as f32).sqrt();
            (0..fan_in)
                .map(|_| {
                    let u = (rng.next_u64() >> 40) as f32 / (1u64 << 24) as f32;
                    (u * 2.0 - 1.0) * bound
                })
                .collect()
        };
        Net {
            features,
            hidden1,
            hidden2,
            policy_params,
            w1: scale(hidden1 * features, &mut rng),
            b1: vec![0.0; hidden1],
            w2: scale(hidden2 * hidden1, &mut rng),
            b2: vec![0.0; hidden2],
            wp: scale(policy_params * hidden2, &mut rng),
            bp: vec![0.0; policy_params],
            wv: scale(NET_VALUE_OUT * hidden2, &mut rng),
            bv: vec![0.0; NET_VALUE_OUT],
        }
    }

    pub fn default_shape(seed: u64) -> Self {
        Net::new_random(N_FEATURES, 192, 96, POLICY_PARAM_COUNT, seed)
    }

    pub fn parameter_count(&self) -> usize {
        self.w1.len()
            + self.b1.len()
            + self.w2.len()
            + self.b2.len()
            + self.wp.len()
            + self.bp.len()
            + self.wv.len()
            + self.bv.len()
    }

    pub fn scratch(&self) -> NetScratch {
        NetScratch {
            hidden1: vec![0.0; self.hidden1],
            hidden2: vec![0.0; self.hidden2],
            policy: vec![0.0; self.policy_params],
        }
    }

    fn expected_lens(&self) -> (usize, usize, usize, usize) {
        let total = self.w1.len()
            + self.b1.len()
            + self.w2.len()
            + self.b2.len()
            + self.wp.len()
            + self.bp.len()
            + self.wv.len()
            + self.bv.len();
        (
            self.hidden1 * self.features,
            self.hidden2 * self.hidden1,
            self.policy_params * self.hidden2,
            total,
        )
    }

    fn validate(&self) -> Result<(), String> {
        if self.features != N_FEATURES {
            return Err(format!(
                "feature count mismatch: net {} vs engine {}",
                self.features, N_FEATURES
            ));
        }
        if self.policy_params != POLICY_PARAM_COUNT {
            return Err(format!(
                "policy param mismatch: net {} vs engine {}",
                self.policy_params, POLICY_PARAM_COUNT
            ));
        }
        if self.hidden1 == 0 || self.hidden2 == 0 {
            return Err("hidden layers must be non-empty".into());
        }
        let (w1, w2, wp, total) = self.expected_lens();
        if self.w1.len() != w1
            || self.b1.len() != self.hidden1
            || self.w2.len() != w2
            || self.b2.len() != self.hidden2
            || self.wp.len() != wp
            || self.bp.len() != self.policy_params
            || self.wv.len() != NET_VALUE_OUT * self.hidden2
            || self.bv.len() != NET_VALUE_OUT
            || total == 0
        {
            return Err("network weight shapes are inconsistent".into());
        }
        Ok(())
    }

    pub fn to_bytes(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        let count = 7 + self.parameter_count();
        let mut out = Vec::with_capacity(32 + count * 4);
        out.extend_from_slice(&NET_MAGIC);
        let header = [
            NET_VERSION,
            FEATURE_VERSION,
            self.features as u32,
            self.hidden1 as u32,
            self.hidden2 as u32,
            self.policy_params as u32,
            NET_VALUE_OUT as u32,
        ];
        for value in header {
            out.extend_from_slice(&value.to_le_bytes());
        }
        for slice in [
            &self.w1,
            &self.b1,
            &self.w2,
            &self.b2,
            &self.wp,
            &self.bp,
            &self.wv,
            &self.bv,
        ] {
            for value in slice {
                out.extend_from_slice(&value.to_le_bytes());
            }
        }
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 32 || bytes[0..4] != NET_MAGIC {
            return Err("not a TGT network file".into());
        }
        let mut words = Vec::with_capacity(7);
        for index in 0..7 {
            let at = 4 + index * 4;
            words.push(u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()));
        }
        if words[0] != NET_VERSION {
            return Err(format!("unsupported network version {}", words[0]));
        }
        if words[1] != FEATURE_VERSION {
            return Err(format!("feature version mismatch: net {} vs engine {}", words[1], FEATURE_VERSION));
        }
        let features = words[2] as usize;
        let hidden1 = words[3] as usize;
        let hidden2 = words[4] as usize;
        let policy_params = words[5] as usize;
        if words[6] as usize != NET_VALUE_OUT {
            return Err("value output count mismatch".into());
        }
        let count_f32 = (bytes.len() - 32) / 4;
        if bytes.len() - 32 != count_f32 * 4 {
            return Err("truncated network file".into());
        }
        let expected = hidden1 * features
            + hidden1
            + hidden2 * hidden1
            + hidden2
            + policy_params * hidden2
            + policy_params
            + NET_VALUE_OUT * hidden2
            + NET_VALUE_OUT;
        if count_f32 != expected {
            return Err(format!(
                "network size mismatch: {} floats, expected {}",
                count_f32, expected
            ));
        }
        let floats: Vec<f32> = bytes[32..]
            .chunks_exact(4)
            .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
            .collect();
        let mut at = 0usize;
        let mut take = |n: usize| -> Vec<f32> {
            let v = floats[at..at + n].to_vec();
            at += n;
            v
        };
        let net = Net {
            features,
            hidden1,
            hidden2,
            policy_params,
            w1: take(hidden1 * features),
            b1: take(hidden1),
            w2: take(hidden2 * hidden1),
            b2: take(hidden2),
            wp: take(policy_params * hidden2),
            bp: take(policy_params),
            wv: take(NET_VALUE_OUT * hidden2),
            bv: take(NET_VALUE_OUT),
        };
        net.validate()?;
        Ok(net)
    }

    pub fn load(path: &Path) -> Result<Self, String> {
        let bytes = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
        Net::from_bytes(&bytes)
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let bytes = self.to_bytes()?;
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
            }
        }
        fs::write(path, bytes).map_err(|e| format!("{}: {e}", path.display()))
    }

    fn dot(row: &[f32], input: &[f32]) -> f32 {
        let n = input.len();
        let mut a0 = 0.0f32;
        let mut a1 = 0.0f32;
        let mut a2 = 0.0f32;
        let mut a3 = 0.0f32;
        let mut a4 = 0.0f32;
        let mut a5 = 0.0f32;
        let mut a6 = 0.0f32;
        let mut a7 = 0.0f32;
        let mut i = 0usize;
        while i + 8 <= n {
            a0 += row[i] * input[i];
            a1 += row[i + 1] * input[i + 1];
            a2 += row[i + 2] * input[i + 2];
            a3 += row[i + 3] * input[i + 3];
            a4 += row[i + 4] * input[i + 4];
            a5 += row[i + 5] * input[i + 5];
            a6 += row[i + 6] * input[i + 6];
            a7 += row[i + 7] * input[i + 7];
            i += 8;
        }
        while i < n {
            a0 += row[i] * input[i];
            i += 1;
        }
        ((a0 + a1) + (a2 + a3)) + ((a4 + a5) + (a6 + a7))
    }

    fn dense_layer(input: &[f32], w: &[f32], b: &[f32], out: &mut [f32], activation: bool) {
        let rows = out.len();
        let cols = input.len();
        if w.len() != rows * cols || b.len() != rows {
            out.fill(0.0);
            return;
        }
        for row in 0..rows {
            let wrow = &w[row * cols..(row + 1) * cols];
            let sum = b[row] + Self::dot(wrow, input);
            out[row] = if activation { sum.max(0.0) } else { sum };
        }
    }

    fn hidden_layers(&self, features: &[f32], scratch: &mut NetScratch) {
        debug_assert_eq!(features.len(), self.features);
        Self::dense_layer(features, &self.w1, &self.b1, &mut scratch.hidden1, true);
        Self::dense_layer(
            &scratch.hidden1,
            &self.w2,
            &self.b2,
            &mut scratch.hidden2,
            true,
        );
    }

    fn value_from_hidden(&self, hidden2: &[f32]) -> ValueOut {
        let mut raw = [0.0f32; NET_VALUE_OUT];
        Self::dense_layer(hidden2, &self.wv, &self.bv, &mut raw, false);
        for value in &mut raw {
            *value = value.tanh();
        }
        ValueOut(raw)
    }

    /// Forward pass with reusable scratch buffers. Returns the network value
    /// vector (tanh, actor-relative) and fills `scratch.policy` with the 697
    /// factorised policy parameter logits.
    pub fn forward_into(&self, features: &[f32], scratch: &mut NetScratch) -> ValueOut {
        self.hidden_layers(features, scratch);
        Self::dense_layer(
            &scratch.hidden2,
            &self.wp,
            &self.bp,
            &mut scratch.policy,
            false,
        );
        self.value_from_hidden(&scratch.hidden2)
    }

    /// Value-only forward pass (skips the policy parameter matrix).
    pub fn value_only_into(&self, features: &[f32], scratch: &mut NetScratch) -> ValueOut {
        self.hidden_layers(features, scratch);
        self.value_from_hidden(&scratch.hidden2)
    }

    /// Policy logits for just the selected legal actions (sparse policy head).
    pub fn action_logits_into(
        &self,
        features: &[f32],
        actions: &[ActionSlots],
        scratch: &mut NetScratch,
    ) -> Vec<f32> {
        self.hidden_layers(features, scratch);
        let hidden = &scratch.hidden2;
        actions
            .iter()
            .map(|action| {
                let mut logit = 0.0f32;
                for index in action.flat_indices() {
                    let bias = self.bp.get(index).copied().unwrap_or(0.0);
                    let row_start = index * self.hidden2;
                    let row = self.wp.get(row_start..row_start + self.hidden2);
                    logit += bias + row.map(|r| Self::dot(r, hidden)).unwrap_or(0.0);
                }
                logit
            })
            .collect()
    }

    pub fn forward(&self, features: &[f32]) -> (Vec<f32>, ValueOut) {
        let mut scratch = self.scratch();
        let value = self.forward_into(features, &mut scratch);
        (scratch.policy, value)
    }

    /// Sum the factorised policy logits for one action.
    pub fn action_logit(&self, policy: &[f32], action: &ActionSlots) -> f32 {
        action
            .flat_indices()
            .iter()
            .map(|index| policy.get(*index).copied().unwrap_or(0.0))
            .sum()
    }
}

/// Softmax over action logits with max subtraction. Returns empty on empty input.
pub fn softmax(logits: &[f32]) -> Vec<f64> {
    if logits.is_empty() {
        return Vec::new();
    }
    let max = logits.iter().copied().fold(f32::NEG_INFINITY, f32::max) as f64;
    let exp: Vec<f64> = logits
        .iter()
        .map(|value| (*value as f64 - max).exp())
        .collect();
    let total: f64 = exp.iter().sum::<f64>().max(1e-30);
    exp.into_iter().map(|value| value / total).collect()
}
