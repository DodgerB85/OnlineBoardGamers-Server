//! Policy/value MLP for TGT, with a hand-rolled forward pass and binary weight
//! file shared by native training/self-play and browser Wasm.
//!
//! TGTN v2: shared torso + direct policy/value heads + pricing branch.
//! TGTN v3: adds wider separate policy/value hidden branches after the torso.
//! TGTN v4: independent policy and value torsos plus factorised (kind, field)
//! policy interaction tables (kept zero for warm-start compatibility with v3).
//! Legacy v1/v2/v3 files keep loading unchanged.
use crate::action_codec::{
    ActionSlots, KIND_CONFIRM_PRICES, KIND_SET_PRICE,
    LEGACY_POLICY_PARAM_COUNT, N_PRICE_AMOUNT_SLOTS, N_PRICE_TILE_SLOTS,
    POLICY_INTERACTION_PARAMS, POLICY_PARAM_COUNT,
};
use crate::features::{FEATURE_VERSION, N_FEATURES};
use crate::graph_net::{
    GraphNet, GraphScratch, GRAPH_FEATURE_VERSION, GRAPH_VERSION, LEGACY_GRAPH_VERSION,
};
use std::fs;
use std::path::Path;

pub const NET_MAGIC: [u8; 4] = *b"TGTN";
pub const NET_VERSION: u32 = 4;
pub const V3_NET_VERSION: u32 = 3;
pub const V2_NET_VERSION: u32 = 2;
pub const LEGACY_NET_VERSION: u32 = 1;
pub const NET_VALUE_OUT: usize = 5;
pub const PRICE_HIDDEN: usize = 32;
pub const PRICE_ROWS: usize = 2 + N_PRICE_TILE_SLOTS + N_PRICE_AMOUNT_SLOTS;
#[derive(Clone, Debug)]
pub struct Net {
    pub graph: Option<Box<GraphNet>>,
    pub features: usize,
    pub hidden1: usize,
    pub hidden2: usize,
    pub policy_params: usize,
    pub policy_hidden: usize, // 0 = direct head from hidden2 (v1/v2)
    pub value_hidden: usize,  // 0 = direct head from hidden2 (v1/v2)
    pub w1: Vec<f32>, // policy/shared torso [hidden1][features]
    pub b1: Vec<f32>,
    pub w2: Vec<f32>, // [hidden2][hidden1]
    pub b2: Vec<f32>,
    pub pol_w1: Vec<f32>, // [policy_hidden][hidden2] when policy_hidden > 0
    pub pol_b1: Vec<f32>,
    pub wp: Vec<f32>, // [policy_params][policy_input]
    pub bp: Vec<f32>,
    pub val_w1: Vec<f32>, // [value_hidden][hidden2] when value_hidden > 0
    pub val_b1: Vec<f32>,
    pub wv: Vec<f32>, // [5][value_input]
    pub bv: Vec<f32>,
    pub price_w1: Vec<f32>, // [PRICE_HIDDEN][features]
    pub price_b1: Vec<f32>,
    pub price_wp: Vec<f32>, // [PRICE_ROWS][PRICE_HIDDEN]
    pub price_bp: Vec<f32>,
    pub interactions: Vec<f32>, // v4 scalar pair tables; empty in v1-v3
    pub val_torso_w1: Vec<f32>, // v4 independent value torso
    pub val_torso_b1: Vec<f32>,
    pub val_torso_w2: Vec<f32>,
    pub val_torso_b2: Vec<f32>,
}

pub struct NetScratch {
    pub hidden1: Vec<f32>,
    pub hidden2: Vec<f32>,
    pub val_hidden1: Vec<f32>,
    pub val_hidden2: Vec<f32>,
    pub policy_hidden_act: Vec<f32>,
    pub value_hidden_act: Vec<f32>,
    pub policy: Vec<f32>,
    pub price_hidden: Vec<f32>,
    pub graph: Option<Box<GraphScratch>>,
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
        Net::new_branched(features, hidden1, hidden2, 0, 0, policy_params, seed)
    }

    pub fn new_branched(
        features: usize,
        hidden1: usize,
        hidden2: usize,
        policy_hidden: usize,
        value_hidden: usize,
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
        let policy_input = if policy_hidden > 0 { policy_hidden } else { hidden2 };
        let value_input = if value_hidden > 0 { value_hidden } else { hidden2 };
        Net {
            graph: None,
            features,
            hidden1,
            hidden2,
            policy_params,
            policy_hidden,
            value_hidden,
            w1: scale(hidden1 * features, &mut rng),
            b1: vec![0.0; hidden1],
            w2: scale(hidden2 * hidden1, &mut rng),
            b2: vec![0.0; hidden2],
            pol_w1: if policy_hidden > 0 {
                scale(policy_hidden * hidden2, &mut rng)
            } else {
                Vec::new()
            },
            pol_b1: vec![0.0; policy_hidden],
            wp: scale(policy_params * policy_input, &mut rng),
            bp: vec![0.0; policy_params],
            val_w1: if value_hidden > 0 {
                scale(value_hidden * hidden2, &mut rng)
            } else {
                Vec::new()
            },
            val_b1: vec![0.0; value_hidden],
            wv: scale(NET_VALUE_OUT * value_input, &mut rng),
            bv: vec![0.0; NET_VALUE_OUT],
            price_w1: scale(PRICE_HIDDEN * features, &mut rng),
            price_b1: vec![0.0; PRICE_HIDDEN],
            price_wp: scale(PRICE_ROWS * PRICE_HIDDEN, &mut rng),
            price_bp: vec![0.0; PRICE_ROWS],
            interactions: Vec::new(),
            val_torso_w1: Vec::new(),
            val_torso_b1: Vec::new(),
            val_torso_w2: Vec::new(),
            val_torso_b2: Vec::new(),
        }
    }

    pub fn new_v4(
        features: usize,
        hidden1: usize,
        hidden2: usize,
        policy_hidden: usize,
        value_hidden: usize,
        policy_params: usize,
        seed: u64,
    ) -> Self {
        let mut net = Net::new_branched(
            features,
            hidden1,
            hidden2,
            policy_hidden,
            value_hidden,
            policy_params,
            seed,
        );
        net.interactions = vec![0.0; POLICY_INTERACTION_PARAMS];
        net.val_torso_w1 = net.w1.clone();
        net.val_torso_b1 = net.b1.clone();
        net.val_torso_w2 = net.w2.clone();
        net.val_torso_b2 = net.b2.clone();
        net
    }

    pub fn default_shape(seed: u64) -> Self {
        Net::new_v4(N_FEATURES, 192, 96, 128, 128, POLICY_PARAM_COUNT, seed)
    }

    pub fn is_branched(&self) -> bool {
        self.policy_hidden > 0 || self.value_hidden > 0
    }

    pub fn is_v4(&self) -> bool {
        !self.interactions.is_empty() || !self.val_torso_w1.is_empty()
    }

    pub fn parameter_count(&self) -> usize {
        if let Some(graph) = &self.graph {
            return graph.parameter_count();
        }
        self.w1.len()
            + self.b1.len()
            + self.w2.len()
            + self.b2.len()
            + self.pol_w1.len()
            + self.pol_b1.len()
            + self.wp.len()
            + self.bp.len()
            + self.val_w1.len()
            + self.val_b1.len()
            + self.wv.len()
            + self.bv.len()
            + self.price_w1.len()
            + self.price_b1.len()
            + self.price_wp.len()
            + self.price_bp.len()
            + self.interactions.len()
            + self.val_torso_w1.len()
            + self.val_torso_b1.len()
            + self.val_torso_w2.len()
            + self.val_torso_b2.len()
    }

    pub fn scratch(&self) -> NetScratch {
        if let Some(graph) = &self.graph {
            return NetScratch {
                hidden1: Vec::new(),
                hidden2: Vec::new(),
                val_hidden1: Vec::new(),
                val_hidden2: Vec::new(),
                policy_hidden_act: Vec::new(),
                value_hidden_act: Vec::new(),
                policy: vec![0.0; self.policy_params],
                price_hidden: Vec::new(),
                graph: Some(Box::new(GraphScratch::new(graph))),
            };
        }
        let v4 = self.is_v4();
        NetScratch {
            hidden1: vec![0.0; self.hidden1],
            hidden2: vec![0.0; self.hidden2],
            val_hidden1: if v4 { vec![0.0; self.hidden1] } else { Vec::new() },
            val_hidden2: if v4 { vec![0.0; self.hidden2] } else { Vec::new() },
            policy_hidden_act: vec![0.0; self.policy_hidden],
            value_hidden_act: vec![0.0; self.value_hidden],
            policy: vec![0.0; self.policy_params],
            price_hidden: vec![0.0; PRICE_HIDDEN],
            graph: None,
        }
    }

    pub fn is_graph(&self) -> bool {
        self.graph.is_some()
    }

    pub fn feature_version(&self) -> u32 {
        match &self.graph {
            Some(graph) => graph.feature_version,
            None => FEATURE_VERSION,
        }
    }

    pub fn is_softmax_value(&self) -> bool {
        self.graph
            .as_ref()
            .is_some_and(|graph| graph.feature_version == GRAPH_FEATURE_VERSION)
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
        let policy_input = if self.policy_hidden > 0 {
            self.policy_hidden
        } else {
            self.hidden2
        };
        let value_input = if self.value_hidden > 0 {
            self.value_hidden
        } else {
            self.hidden2
        };
        let has_interactions = !self.interactions.is_empty();
        let has_value_trunk = !self.val_torso_w1.is_empty()
            || !self.val_torso_b1.is_empty()
            || !self.val_torso_w2.is_empty()
            || !self.val_torso_b2.is_empty();
        if has_interactions != has_value_trunk {
            return Err("network v4 interaction/value-trunk fields must be present together".into());
        }
        if has_interactions && self.interactions.len() != POLICY_INTERACTION_PARAMS {
            return Err("network interaction table shape mismatch".into());
        }
        let value_trunk_ok = if has_value_trunk {
            self.val_torso_w1.len() == self.hidden1 * self.features
                && self.val_torso_b1.len() == self.hidden1
                && self.val_torso_w2.len() == self.hidden2 * self.hidden1
                && self.val_torso_b2.len() == self.hidden2
        } else {
            self.val_torso_w1.is_empty()
                && self.val_torso_b1.is_empty()
                && self.val_torso_w2.is_empty()
                && self.val_torso_b2.is_empty()
        };
        let valid = self.w1.len() == self.hidden1 * self.features
            && self.b1.len() == self.hidden1
            && self.w2.len() == self.hidden2 * self.hidden1
            && self.b2.len() == self.hidden2
            && self.pol_w1.len()
                == if self.policy_hidden > 0 {
                    self.policy_hidden * self.hidden2
                } else {
                    0
                }
            && self.pol_b1.len() == self.policy_hidden
            && self.wp.len() == self.policy_params * policy_input
            && self.bp.len() == self.policy_params
            && self.val_w1.len()
                == if self.value_hidden > 0 {
                    self.value_hidden * self.hidden2
                } else {
                    0
                }
            && self.val_b1.len() == self.value_hidden
            && self.wv.len() == NET_VALUE_OUT * value_input
            && self.bv.len() == NET_VALUE_OUT
            && self.price_w1.len() == PRICE_HIDDEN * self.features
            && self.price_b1.len() == PRICE_HIDDEN
            && self.price_wp.len() == PRICE_ROWS * PRICE_HIDDEN
            && self.price_bp.len() == PRICE_ROWS
            && value_trunk_ok;
        if !valid {
            return Err("network weight shapes are inconsistent".into());
        }
        Ok(())
    }

    pub fn to_bytes(&self) -> Result<Vec<u8>, String> {
        if let Some(graph) = &self.graph {
            return graph.to_bytes();
        }
        self.validate()?;
        let version = if self.is_v4() {
            NET_VERSION
        } else if self.is_branched() {
            V3_NET_VERSION
        } else {
            V2_NET_VERSION
        };
        let header_words = if version >= V3_NET_VERSION { 9 } else { 7 };
        let count = header_words + self.parameter_count();
        let mut out = Vec::with_capacity(4 + count * 4);
        out.extend_from_slice(&NET_MAGIC);
        let mut header = vec![
            version,
            FEATURE_VERSION,
            self.features as u32,
            self.hidden1 as u32,
            self.hidden2 as u32,
            self.policy_params as u32,
            NET_VALUE_OUT as u32,
        ];
        if version >= V3_NET_VERSION {
            header.push(self.policy_hidden as u32);
            header.push(self.value_hidden as u32);
        }
        for value in header {
            out.extend_from_slice(&value.to_le_bytes());
        }
        let write_slice = |slice: &[f32], out: &mut Vec<u8>| {
            for value in slice {
                out.extend_from_slice(&value.to_le_bytes());
            }
        };
        write_slice(&self.w1, &mut out);
        write_slice(&self.b1, &mut out);
        write_slice(&self.w2, &mut out);
        write_slice(&self.b2, &mut out);
        if self.policy_hidden > 0 {
            write_slice(&self.pol_w1, &mut out);
            write_slice(&self.pol_b1, &mut out);
        }
        write_slice(&self.wp, &mut out);
        write_slice(&self.bp, &mut out);
        if self.value_hidden > 0 {
            write_slice(&self.val_w1, &mut out);
            write_slice(&self.val_b1, &mut out);
        }
        write_slice(&self.wv, &mut out);
        write_slice(&self.bv, &mut out);
        write_slice(&self.price_w1, &mut out);
        write_slice(&self.price_b1, &mut out);
        write_slice(&self.price_wp, &mut out);
        write_slice(&self.price_bp, &mut out);
        if version == NET_VERSION {
            write_slice(&self.interactions, &mut out);
            write_slice(&self.val_torso_w1, &mut out);
            write_slice(&self.val_torso_b1, &mut out);
            write_slice(&self.val_torso_w2, &mut out);
            write_slice(&self.val_torso_b2, &mut out);
        }
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 32 || bytes[0..4] != NET_MAGIC {
            return Err("not a TGT network file".into());
        }
        let version = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
        if version == GRAPH_VERSION || version == LEGACY_GRAPH_VERSION {
            let graph = GraphNet::from_bytes(bytes)?;
            let policy_params = graph.policy_params;
            return Ok(Net {
                graph: Some(Box::new(graph)),
                features: 0,
                hidden1: 0,
                hidden2: 0,
                policy_params,
                policy_hidden: 0,
                value_hidden: 0,
                w1: Vec::new(),
                b1: Vec::new(),
                w2: Vec::new(),
                b2: Vec::new(),
                pol_w1: Vec::new(),
                pol_b1: Vec::new(),
                wp: Vec::new(),
                bp: Vec::new(),
                val_w1: Vec::new(),
                val_b1: Vec::new(),
                wv: Vec::new(),
                bv: Vec::new(),
                price_w1: Vec::new(),
                price_b1: Vec::new(),
                price_wp: Vec::new(),
                price_bp: Vec::new(),
                interactions: Vec::new(),
                val_torso_w1: Vec::new(),
                val_torso_b1: Vec::new(),
                val_torso_w2: Vec::new(),
                val_torso_b2: Vec::new(),
            });
        }
        if version != NET_VERSION
            && version != V3_NET_VERSION
            && version != V2_NET_VERSION
            && version != LEGACY_NET_VERSION
        {
            return Err(format!("unsupported network version {version}"));
        }
        let header_words = if version >= V3_NET_VERSION { 9 } else { 7 };
        let header_bytes = 4 + header_words * 4;
        if bytes.len() < header_bytes {
            return Err("truncated network file".into());
        }
        let mut words = Vec::with_capacity(header_words);
        for index in 0..header_words {
            let at = 4 + index * 4;
            words.push(u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()));
        }
        let feature_version = words[1];
        if feature_version != FEATURE_VERSION {
            return Err(format!(
                "feature version mismatch: net {} vs engine {}",
                feature_version, FEATURE_VERSION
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
        let (policy_hidden, value_hidden) = if version >= V3_NET_VERSION {
            (words[7] as usize, words[8] as usize)
        } else {
            (0, 0)
        };
        let policy_input = if policy_hidden > 0 { policy_hidden } else { hidden2 };
        let value_input = if value_hidden > 0 { value_hidden } else { hidden2 };
        let tail = bytes.len() - header_bytes;
        if tail % 4 != 0 {
            return Err("truncated network file".into());
        }
        let count_f32 = tail / 4;
        let base_expected = hidden1 * features
            + hidden1
            + hidden2 * hidden1
            + hidden2
            + if policy_hidden > 0 {
                policy_hidden * hidden2 + policy_hidden
            } else {
                0
            }
            + file_policy_params * policy_input
            + file_policy_params
            + if value_hidden > 0 {
                value_hidden * hidden2 + value_hidden
            } else {
                0
            }
            + NET_VALUE_OUT * value_input
            + NET_VALUE_OUT;
        let price_expected = PRICE_HIDDEN * features
            + PRICE_HIDDEN
            + PRICE_ROWS * PRICE_HIDDEN
            + PRICE_ROWS;
        let v4_expected = POLICY_INTERACTION_PARAMS
            + hidden1 * features
            + hidden1
            + hidden2 * hidden1
            + hidden2;
        let mut expected = if version >= V2_NET_VERSION {
            base_expected + price_expected
        } else {
            base_expected
        };
        if version == NET_VERSION {
            expected += v4_expected;
        }
        if count_f32 != expected {
            return Err(format!(
                "network size mismatch: {} floats, expected {}",
                count_f32, expected
            ));
        }
        let floats: Vec<f32> = bytes[header_bytes..]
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
        let (pol_w1, pol_b1) = if policy_hidden > 0 {
            (take(policy_hidden * hidden2), take(policy_hidden))
        } else {
            (Vec::new(), Vec::new())
        };
        let mut wp = take(file_policy_params * policy_input);
        let mut bp = take(file_policy_params);
        if file_policy_params != POLICY_PARAM_COUNT {
            let legacy_policy_input = if policy_hidden > 0 { policy_hidden } else { hidden2 };
            let mut padded_wp = vec![0.0f32; POLICY_PARAM_COUNT * legacy_policy_input];
            padded_wp[..wp.len()].copy_from_slice(&wp);
            wp = padded_wp;
            let mut padded_bp = vec![0.0f32; POLICY_PARAM_COUNT];
            padded_bp[..bp.len()].copy_from_slice(&bp);
            bp = padded_bp;
        }
        let (val_w1, val_b1) = if value_hidden > 0 {
            (take(value_hidden * hidden2), take(value_hidden))
        } else {
            (Vec::new(), Vec::new())
        };
        let wv = take(NET_VALUE_OUT * value_input);
        let bv = take(NET_VALUE_OUT);
        let (price_w1, price_b1, price_wp, price_bp) = if version >= V2_NET_VERSION {
            (
                take(PRICE_HIDDEN * features),
                take(PRICE_HIDDEN),
                take(PRICE_ROWS * PRICE_HIDDEN),
                take(PRICE_ROWS),
            )
        } else {
            let copy_rows = PRICE_HIDDEN.min(hidden1);
            let mut price_w1 = vec![0.0f32; PRICE_HIDDEN * features];
            price_w1[..copy_rows * features].copy_from_slice(&w1[..copy_rows * features]);
            let mut price_b1 = vec![0.0f32; PRICE_HIDDEN];
            price_b1[..copy_rows].copy_from_slice(&b1[..copy_rows]);
            (
                price_w1,
                price_b1,
                vec![0.0f32; PRICE_ROWS * PRICE_HIDDEN],
                vec![0.0f32; PRICE_ROWS],
            )
        };
        let (
            interactions,
            val_torso_w1,
            val_torso_b1,
            val_torso_w2,
            val_torso_b2,
        ) = if version == NET_VERSION {
            (
                take(POLICY_INTERACTION_PARAMS),
                take(hidden1 * features),
                take(hidden1),
                take(hidden2 * hidden1),
                take(hidden2),
            )
        } else {
            (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new())
        };
        let net = Net {
            graph: None,
            features,
            hidden1,
            hidden2,
            policy_params: POLICY_PARAM_COUNT,
            policy_hidden,
            value_hidden,
            w1,
            b1,
            w2,
            b2,
            pol_w1,
            pol_b1,
            wp,
            bp,
            val_w1,
            val_b1,
            wv,
            bv,
            price_w1,
            price_b1,
            price_wp,
            price_bp,
            interactions,
            val_torso_w1,
            val_torso_b1,
            val_torso_w2,
            val_torso_b2,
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

    fn value_torso_layers(&self, features: &[f32], scratch: &mut NetScratch) {
        if self.is_v4() {
            Self::dense_layer(
                features,
                &self.val_torso_w1,
                &self.val_torso_b1,
                &mut scratch.val_hidden1,
                true,
            );
            Self::dense_layer(
                &scratch.val_hidden1,
                &self.val_torso_w2,
                &self.val_torso_b2,
                &mut scratch.val_hidden2,
                true,
            );
        } else {
            self.hidden_layers(features, scratch);
        }
    }

    fn value_from_hidden2(&self, hidden2: &[f32], value_hidden_act: &mut [f32]) -> ValueOut {
        let mut raw = [0.0f32; NET_VALUE_OUT];
        if self.value_hidden > 0 {
            Self::dense_layer(hidden2, &self.val_w1, &self.val_b1, value_hidden_act, true);
            Self::dense_layer(value_hidden_act, &self.wv, &self.bv, &mut raw, false);
        } else {
            Self::dense_layer(hidden2, &self.wv, &self.bv, &mut raw, false);
        }
        for value in &mut raw {
            *value = value.tanh();
        }
        ValueOut(raw)
    }

    fn policy_layer(&self, scratch: &mut NetScratch) {
        if self.policy_hidden > 0 {
            Self::dense_layer(
                &scratch.hidden2,
                &self.pol_w1,
                &self.pol_b1,
                &mut scratch.policy_hidden_act,
                true,
            );
            Self::dense_layer(
                &scratch.policy_hidden_act,
                &self.wp,
                &self.bp,
                &mut scratch.policy,
                false,
            );
        } else {
            Self::dense_layer(
                &scratch.hidden2,
                &self.wp,
                &self.bp,
                &mut scratch.policy,
                false,
            );
        }
    }

    /// Forward pass with reusable scratch buffers. Returns the network value
    /// vector (tanh, actor-relative) and fills `scratch.policy` with the
    /// factorised policy parameter logits.
    pub fn forward_into(&self, features: &[f32], scratch: &mut NetScratch) -> ValueOut {
        if let Some(graph) = &self.graph {
            let graph: &GraphNet = graph;
            let gs = scratch.graph.as_mut().expect("graph scratch");
            let raw = graph
                .forward_into(features, gs, &mut scratch.policy)
                .unwrap_or([0.0; NET_VALUE_OUT]);
            return ValueOut(raw);
        }
        self.hidden_layers(features, scratch);
        self.policy_layer(scratch);
        if self.is_v4() {
            self.value_torso_layers(features, scratch);
            self.value_from_hidden2(&scratch.val_hidden2, &mut scratch.value_hidden_act)
        } else {
            self.value_from_hidden2(&scratch.hidden2, &mut scratch.value_hidden_act)
        }
    }

    /// Value-only forward pass (skips policy branch matrices).
    pub fn value_only_into(&self, features: &[f32], scratch: &mut NetScratch) -> ValueOut {
        if let Some(graph) = &self.graph {
            let graph: &GraphNet = graph;
            let gs = scratch.graph.as_mut().expect("graph scratch");
            let raw = graph.value_only_into(features, gs).unwrap_or([0.0; NET_VALUE_OUT]);
            return ValueOut(raw);
        }
        self.value_torso_layers(features, scratch);
        if self.is_v4() {
            self.value_from_hidden2(&scratch.val_hidden2, &mut scratch.value_hidden_act)
        } else {
            self.value_from_hidden2(&scratch.hidden2, &mut scratch.value_hidden_act)
        }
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
        if let Some(graph) = &self.graph {
            let graph: &GraphNet = graph;
            let gs = scratch.graph.as_mut().expect("graph scratch");
            return graph
                .action_logits_into(features, actions, gs, &mut scratch.policy)
                .unwrap_or_else(|_| vec![0.0; actions.len()]);
        }
        self.hidden_layers(features, scratch);
        self.policy_layer(scratch);
        let pricing = actions
            .iter()
            .any(|a| a.kind == KIND_SET_PRICE || a.kind == KIND_CONFIRM_PRICES);
        if pricing {
            Self::dense_layer(
                features,
                &self.price_w1,
                &self.price_b1,
                &mut scratch.price_hidden,
                true,
            );
        }
        let policy_input_len = if self.policy_hidden > 0 {
            self.policy_hidden
        } else {
            self.hidden2
        };
        actions
            .iter()
            .map(|action| {
                if action.kind == KIND_SET_PRICE || action.kind == KIND_CONFIRM_PRICES {
                    return self.price_action_logit(action, &scratch.price_hidden);
                }
                let mut logit = 0.0f32;
                for index in action.flat_indices() {
                    let bias = self.bp.get(index).copied().unwrap_or(0.0);
                    let row_start = index * policy_input_len;
                    let input = if self.policy_hidden > 0 {
                        &scratch.policy_hidden_act[..]
                    } else {
                        &scratch.hidden2[..]
                    };
                    let row = self
                        .wp
                        .get(row_start..row_start + policy_input_len)
                        .unwrap_or(&[]);
                    logit += bias + if row.len() == input.len() {
                        Self::dot(row, input)
                    } else {
                        0.0
                    };
                }
                if !self.interactions.is_empty() {
                    for index in action.interaction_indices() {
                        logit += self.interactions.get(index).copied().unwrap_or(0.0);
                    }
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
        let mut logit: f32 = action
            .flat_indices()
            .iter()
            .map(|index| policy.get(*index).copied().unwrap_or(0.0))
            .sum();
        if !self.interactions.is_empty()
            && action.kind != KIND_SET_PRICE
            && action.kind != KIND_CONFIRM_PRICES
        {
            for index in action.interaction_indices() {
                logit += self.interactions.get(index).copied().unwrap_or(0.0);
            }
        }
        logit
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
