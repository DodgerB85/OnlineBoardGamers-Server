//! Small policy/value MLP for TGT, with a hand-rolled forward pass and binary
//! weight file shared by native training/self-play and browser Wasm.
use crate::action_codec::{
    ActionSlots, KIND_CONFIRM_PRICES, KIND_SET_PRICE, LEGACY_POLICY_PARAM_COUNT,
    N_PRICE_AMOUNT_SLOTS, N_PRICE_TILE_SLOTS, POLICY_PARAM_COUNT,
};
use crate::features::{FEATURE_VERSION, N_FEATURES};
use std::fs;
use std::path::Path;

pub const NET_MAGIC: [u8; 4] = *b"TGTN";
pub const NET_VERSION: u32 = 2;
pub const LEGACY_NET_VERSION: u32 = 1;
pub const NET_VALUE_OUT: usize = 5;
pub const PRICE_HIDDEN: usize = 32;
pub const PRICE_ROWS: usize = 2 + N_PRICE_TILE_SLOTS + N_PRICE_AMOUNT_SLOTS;
const PRICE_FEATURE_MASK_START: usize = 133;
const PRICE_FEATURE_MASK_END: usize = 173;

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
    pub price_w1: Vec<f32>, // [PRICE_HIDDEN][features]
    pub price_b1: Vec<f32>,
    pub price_wp: Vec<f32>, // [PRICE_ROWS][PRICE_HIDDEN]
    pub price_bp: Vec<f32>,
}

pub struct NetScratch {
    pub hidden1: Vec<f32>,
    pub hidden2: Vec<f32>,
    pub policy: Vec<f32>,
    pub price_hidden: Vec<f32>,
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
            price_w1: scale(PRICE_HIDDEN * features, &mut rng),
            price_b1: vec![0.0; PRICE_HIDDEN],
            price_wp: scale(PRICE_ROWS * PRICE_HIDDEN, &mut rng),
            price_bp: vec![0.0; PRICE_ROWS],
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
            + self.price_w1.len()
            + self.price_b1.len()
            + self.price_wp.len()
            + self.price_bp.len()
    }

    pub fn scratch(&self) -> NetScratch {
        NetScratch {
            hidden1: vec![0.0; self.hidden1],
            hidden2: vec![0.0; self.hidden2],
            policy: vec![0.0; self.policy_params],
            price_hidden: vec![0.0; PRICE_HIDDEN],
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
            + self.bv.len()
            + self.price_w1.len()
            + self.price_b1.len()
            + self.price_wp.len()
            + self.price_bp.len();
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
            || self.price_w1.len() != PRICE_HIDDEN * self.features
            || self.price_b1.len() != PRICE_HIDDEN
            || self.price_wp.len() != PRICE_ROWS * PRICE_HIDDEN
            || self.price_bp.len() != PRICE_ROWS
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
            &self.price_w1,
            &self.price_b1,
            &self.price_wp,
            &self.price_bp,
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
        let version = words[0];
        if version != NET_VERSION && version != LEGACY_NET_VERSION {
            return Err(format!("unsupported network version {version}"));
        }
        if words[1] != FEATURE_VERSION {
            return Err(format!(
                "feature version mismatch: net {} vs engine {}",
                words[1], FEATURE_VERSION
            ));
        }
        let features = words[2] as usize;
        let hidden1 = words[3] as usize;
        let hidden2 = words[4] as usize;
        let file_policy_params = words[5] as usize;
        if words[6] as usize != NET_VALUE_OUT {
            return Err("value output count mismatch".into());
        }
        if file_policy_params != POLICY_PARAM_COUNT
            && (version != LEGACY_NET_VERSION || file_policy_params != LEGACY_POLICY_PARAM_COUNT)
        {
            return Err(format!(
                "policy parameter count mismatch: net {} vs engine {}",
                file_policy_params, POLICY_PARAM_COUNT
            ));
        }
        let count_f32 = (bytes.len() - 32) / 4;
        if bytes.len() - 32 != count_f32 * 4 {
            return Err("truncated network file".into());
        }
        let base_expected = hidden1 * features
            + hidden1
            + hidden2 * hidden1
            + hidden2
            + file_policy_params * hidden2
            + file_policy_params
            + NET_VALUE_OUT * hidden2
            + NET_VALUE_OUT;
        let price_expected = PRICE_HIDDEN * features
            + PRICE_HIDDEN
            + PRICE_ROWS * PRICE_HIDDEN
            + PRICE_ROWS;
        let expected = if version == NET_VERSION {
            base_expected + price_expected
        } else {
            base_expected
        };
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
        let w1 = take(hidden1 * features);
        let b1 = take(hidden1);
        let w2 = take(hidden2 * hidden1);
        let b2 = take(hidden2);
        let mut wp = take(file_policy_params * hidden2);
        let mut bp = take(file_policy_params);
        if file_policy_params != POLICY_PARAM_COUNT {
            wp.resize(POLICY_PARAM_COUNT * hidden2, 0.0);
            bp.resize(POLICY_PARAM_COUNT, 0.0);
        }
        let wv = take(NET_VALUE_OUT * hidden2);
        let bv = take(NET_VALUE_OUT);
        let (price_w1, price_b1, price_wp, price_bp) = if version == NET_VERSION {
            (
                take(PRICE_HIDDEN * features),
                take(PRICE_HIDDEN),
                take(PRICE_ROWS * PRICE_HIDDEN),
                take(PRICE_ROWS),
            )
        } else {
            let copy_rows = PRICE_HIDDEN.min(hidden1);
            let mut price_w1 = vec![0.0f32; PRICE_HIDDEN * features];
            price_w1[..copy_rows * features]
                .copy_from_slice(&w1[..copy_rows * features]);
            let mut price_b1 = vec![0.0f32; PRICE_HIDDEN];
            price_b1[..copy_rows].copy_from_slice(&b1[..copy_rows]);
            (
                price_w1,
                price_b1,
                vec![0.0f32; PRICE_ROWS * PRICE_HIDDEN],
                vec![0.0f32; PRICE_ROWS],
            )
        };
        let net = Net {
            features,
            hidden1,
            hidden2,
            policy_params: POLICY_PARAM_COUNT,
            w1,
            b1,
            w2,
            b2,
            wp,
            bp,
            wv,
            bv,
            price_w1,
            price_b1,
            price_wp,
            price_bp,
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
    /// vector (tanh, actor-relative) and fills `scratch.policy` with the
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

    fn price_row_logit(&self, row: usize, hidden: &[f32]) -> f32 {
        let bias = self.price_bp.get(row).copied().unwrap_or(0.0);
        let start = row * PRICE_HIDDEN;
        let weights = self.price_wp.get(start..start + PRICE_HIDDEN);
        bias + weights.map(|w| Self::dot(w, hidden)).unwrap_or(0.0)
    }

    fn price_action_logit(&self, action: &ActionSlots, hidden: &[f32]) -> f32 {
        if action.kind == KIND_SET_PRICE {
            let tile_row = 2 + (action.tile as usize).min(N_PRICE_TILE_SLOTS - 1);
            let price_slot = match action.amount {
                1 => 0,
                2 => 1,
                3 => 2,
                _ => N_PRICE_AMOUNT_SLOTS - 1,
            };
            let amount_row = 2 + N_PRICE_TILE_SLOTS + price_slot;
            self.price_row_logit(1, hidden)
                + self.price_row_logit(tile_row, hidden)
                + self.price_row_logit(amount_row, hidden)
        } else {
            self.price_row_logit(0, hidden)
        }
    }

    /// Policy logits for just the selected legal actions (sparse policy head).
    pub fn action_logits_into(
        &self,
        features: &[f32],
        actions: &[ActionSlots],
        scratch: &mut NetScratch,
    ) -> Vec<f32> {
        self.hidden_layers(features, scratch);
        let pricing = actions
            .iter()
            .any(|a| a.kind == KIND_SET_PRICE || a.kind == KIND_CONFIRM_PRICES);
        if pricing {
            let mut price_features = features.to_vec();
            price_features[PRICE_FEATURE_MASK_START..PRICE_FEATURE_MASK_END].fill(0.0);
            Self::dense_layer(
                &price_features,
                &self.price_w1,
                &self.price_b1,
                &mut scratch.price_hidden,
                true,
            );
        }
        let hidden = &scratch.hidden2;
        actions
            .iter()
            .map(|action| {
                if action.kind == KIND_SET_PRICE || action.kind == KIND_CONFIRM_PRICES {
                    return self.price_action_logit(action, &scratch.price_hidden);
                }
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
