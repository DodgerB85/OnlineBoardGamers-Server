//! TGTN v5: BOB-style graph network over packed board-square tokens.
//!
//! Shared torso for value and policy. Board tokens are encoded per square,
//! passed through neighbour-mean message-passing rounds on the 18x18 grid, and
//! pooled with the global embedding. Policy logits read factorised field
//! logits plus a low-rank square token term so spatial choices see the board.
use crate::action_codec::{
    ActionSlots, N_ACTION_KINDS, N_TILE_SLOTS, POLICY_PARAM_COUNT,
};
use crate::features_v3::MAX_CELLS;
use crate::nn::NET_VALUE_OUT;

pub const GRAPH_VERSION: u32 = 6;
pub const LEGACY_GRAPH_VERSION: u32 = 5;
pub const GRAPH_FEATURE_VERSION: u32 = 3;
pub const LEGACY_GRAPH_FEATURE_VERSION: u32 = 2;
pub const GRAPH_MAX_CELLS: usize = MAX_CELLS;
pub const GRAPH_DIM: usize = 24;
pub const GRAPH_ROUNDS: usize = 1;
pub const GRAPH_TORSO: usize = 128;
pub const GRAPH_SPATIAL_K: usize = 8;
const GRID_SIDE: usize = 18;

#[derive(Clone, Debug)]
pub struct GraphNet {
    pub version: u32,
    pub feature_version: u32,
    pub global_features: usize,
    pub cell_features: usize,
    pub dim: usize,
    pub rounds: usize,
    pub torso: usize,
    pub policy_params: usize,
    pub spatial_k: usize,
    pub cell_w: Vec<f32>,   // [dim][cell_features]
    pub cell_b: Vec<f32>,   // [dim]
    pub pos: Vec<f32>,      // [MAX_CELLS][dim]
    pub glob_w: Vec<f32>,   // [dim][global_features]
    pub glob_b: Vec<f32>,   // [dim]
    pub round_w1: Vec<f32>, // [rounds][dim][2*dim]
    pub round_b1: Vec<f32>, // [rounds][dim]
    pub round_w2: Vec<f32>, // [rounds][dim][dim]
    pub round_b2: Vec<f32>, // [rounds][dim]
    pub torso_w: Vec<f32>,  // [torso][3*dim]
    pub torso_b: Vec<f32>,  // [torso]
    pub value_w: Vec<f32>,  // [NET_VALUE_OUT][torso]
    pub value_b: Vec<f32>,  // [NET_VALUE_OUT]
    pub policy_w: Vec<f32>, // [policy_params][torso]
    pub policy_b: Vec<f32>, // [policy_params]
    pub sq_w: Vec<f32>,     // [spatial_k][dim]
    pub sq_b: Vec<f32>,     // [spatial_k]
    pub q_kind: Vec<f32>,   // [N_ACTION_KINDS][spatial_k]
    pub q_tile: Vec<f32>,   // [N_TILE_SLOTS][spatial_k]
}

pub struct GraphScratch {
    pub h: Vec<f32>,
    h_next: Vec<f32>,
    tmp: Vec<f32>,
    pair: Vec<f32>,
    glob: Vec<f32>,
    mean3: Vec<f32>,
    z: Vec<f32>,
    sq: Vec<f32>,
    grid: [i16; GRAPH_MAX_CELLS],
    square_to_cell: [i16; GRAPH_MAX_CELLS],
    sw: usize,
    ncells: usize,
}

impl GraphScratch {
    pub fn new(net: &GraphNet) -> Self {
        GraphScratch {
            h: vec![0.0; GRAPH_MAX_CELLS * net.dim],
            h_next: vec![0.0; GRAPH_MAX_CELLS * net.dim],
            tmp: vec![0.0; GRAPH_MAX_CELLS * net.dim],
            pair: vec![0.0; 2 * net.dim],
            glob: vec![0.0; net.dim],
            mean3: vec![0.0; 3 * net.dim],
            z: vec![0.0; net.torso],
            sq: vec![0.0; GRAPH_MAX_CELLS * net.spatial_k],
            grid: [-1; GRAPH_MAX_CELLS],
            square_to_cell: [-1; GRAPH_MAX_CELLS],
            sw: 18,
            ncells: 0,
        }
    }
}

fn dot(row: &[f32], input: &[f32]) -> f32 {
    let mut sum = 0.0f32;
    for (a, b) in row.iter().zip(input.iter()) {
        sum += *a * *b;
    }
    sum
}


impl GraphNet {
    pub fn header_words() -> usize {
        10
    }

    pub fn new_random(seed: u64) -> Self {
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
        let d = GRAPH_DIM;
        let r = GRAPH_ROUNDS;
        let h = GRAPH_TORSO;
        let k = GRAPH_SPATIAL_K;
        let global_features = crate::features_v3::GLOBAL_FEATURES;
        let cell_features = crate::features_v3::CELL_FEATURES;
        GraphNet {
            version: GRAPH_VERSION,
            feature_version: GRAPH_FEATURE_VERSION,
            global_features,
            cell_features,
            dim: d,
            rounds: r,
            torso: h,
            policy_params: POLICY_PARAM_COUNT,
            spatial_k: k,
            cell_w: scale(d * cell_features, &mut rng),
            cell_b: vec![0.0; d],
            pos: scale(GRAPH_MAX_CELLS * d, &mut rng),
            glob_w: scale(d * global_features, &mut rng),
            glob_b: vec![0.0; d],
            round_w1: scale(r * d * 2 * d, &mut rng),
            round_b1: vec![0.0; r * d],
            round_w2: scale(r * d * d, &mut rng),
            round_b2: vec![0.0; r * d],
            torso_w: scale(h * 3 * d, &mut rng),
            torso_b: vec![0.0; h],
            value_w: scale(NET_VALUE_OUT * h, &mut rng),
            value_b: vec![0.0; NET_VALUE_OUT],
            policy_w: scale(POLICY_PARAM_COUNT * h, &mut rng),
            policy_b: vec![0.0; POLICY_PARAM_COUNT],
            sq_w: scale(k * d, &mut rng),
            sq_b: vec![0.0; k],
            q_kind: scale(N_ACTION_KINDS * k, &mut rng),
            q_tile: scale(N_TILE_SLOTS * k, &mut rng),
        }
    }

    pub fn parameter_count(&self) -> usize {
        self.cell_w.len()
            + self.cell_b.len()
            + self.pos.len()
            + self.glob_w.len()
            + self.glob_b.len()
            + self.round_w1.len()
            + self.round_b1.len()
            + self.round_w2.len()
            + self.round_b2.len()
            + self.torso_w.len()
            + self.torso_b.len()
            + self.value_w.len()
            + self.value_b.len()
            + self.policy_w.len()
            + self.policy_b.len()
            + self.sq_w.len()
            + self.sq_b.len()
            + self.q_kind.len()
            + self.q_tile.len()
    }

    pub fn to_bytes(&self) -> Result<Vec<u8>, String> {
        self.validate()?;
        let mut out = Vec::with_capacity(4 + Self::header_words() * 4 + self.parameter_count() * 4);
        out.extend_from_slice(&crate::nn::NET_MAGIC[..]);
        let header = [
            self.version,
            self.feature_version,
            self.global_features as u32,
            self.cell_features as u32,
            self.dim as u32,
            self.rounds as u32,
            self.torso as u32,
            self.policy_params as u32,
            NET_VALUE_OUT as u32,
            self.spatial_k as u32,
        ];
        for value in header {
            out.extend_from_slice(&value.to_le_bytes());
        }
        for slice in [
            &self.cell_w,
            &self.cell_b,
            &self.pos,
            &self.glob_w,
            &self.glob_b,
            &self.round_w1,
            &self.round_b1,
            &self.round_w2,
            &self.round_b2,
            &self.torso_w,
            &self.torso_b,
            &self.value_w,
            &self.value_b,
            &self.policy_w,
            &self.policy_b,
            &self.sq_w,
            &self.sq_b,
            &self.q_kind,
            &self.q_tile,
        ] {
            for value in slice {
                out.extend_from_slice(&value.to_le_bytes());
            }
        }
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let words = Self::header_words();
        let header_bytes = 4 + words * 4;
        if bytes.len() < header_bytes || bytes.get(..4) != Some(&crate::nn::NET_MAGIC[..]) {
            return Err("not a TGT graph network file".into());
        }
        let word = |i: usize| -> usize {
            u32::from_le_bytes(bytes[4 + i * 4..8 + i * 4].try_into().unwrap()) as usize
        };
        let version = word(0) as u32;
        let feature_version = word(1) as u32;
        let global_features = word(2);
        let cell_features = word(3);
        let dim = word(4);
        let rounds = word(5);
        let torso = word(6);
        let policy_params = word(7);
        let value_out = word(8);
        let spatial_k = word(9);
        let shape_ok = match (version, feature_version) {
            (LEGACY_GRAPH_VERSION, LEGACY_GRAPH_FEATURE_VERSION) => {
                global_features == crate::features_v2::GLOBAL_FEATURES
                    && cell_features == crate::features_v2::CELL_FEATURES
            }
            (GRAPH_VERSION, GRAPH_FEATURE_VERSION) => {
                global_features == crate::features_v3::GLOBAL_FEATURES
                    && cell_features == crate::features_v3::CELL_FEATURES
            }
            _ => false,
        };
        if !shape_ok
            || value_out != NET_VALUE_OUT
            || policy_params != POLICY_PARAM_COUNT
            || dim == 0
            || torso == 0
            || spatial_k == 0
        {
            return Err("graph network header shape mismatch".into());
        }
        if (bytes.len() - header_bytes) % 4 != 0 {
            return Err("truncated graph network file".into());
        }
        let floats: Vec<f32> = bytes[header_bytes..]
            .chunks_exact(4)
            .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
            .collect();
        let expected = GRAPH_MAX_CELLS * dim
            + dim * cell_features
            + dim
            + dim * global_features
            + dim
            + rounds * (dim * 2 * dim + dim + dim * dim + dim)
            + torso * 3 * dim
            + torso
            + value_out * torso
            + value_out
            + policy_params * torso
            + policy_params
            + spatial_k * dim
            + spatial_k
            + N_ACTION_KINDS * spatial_k
            + N_TILE_SLOTS * spatial_k;
        if floats.len() != expected {
            return Err(format!(
                "graph network size mismatch: {} floats, expected {}",
                floats.len(),
                expected
            ));
        }
        let mut at = 0usize;
        let mut take = |n: usize| -> Vec<f32> {
            let v = floats[at..at + n].to_vec();
            at += n;
            v
        };
        let net = GraphNet {
            version,
            feature_version,
            global_features,
            cell_features,
            dim,
            rounds,
            torso,
            policy_params,
            spatial_k,
            cell_w: take(dim * cell_features),
            cell_b: take(dim),
            pos: take(GRAPH_MAX_CELLS * dim),
            glob_w: take(dim * global_features),
            glob_b: take(dim),
            round_w1: take(rounds * dim * 2 * dim),
            round_b1: take(rounds * dim),
            round_w2: take(rounds * dim * dim),
            round_b2: take(rounds * dim),
            torso_w: take(torso * 3 * dim),
            torso_b: take(torso),
            value_w: take(value_out * torso),
            value_b: take(value_out),
            policy_w: take(policy_params * torso),
            policy_b: take(policy_params),
            sq_w: take(spatial_k * dim),
            sq_b: take(spatial_k),
            q_kind: take(N_ACTION_KINDS * spatial_k),
            q_tile: take(N_TILE_SLOTS * spatial_k),
        };
        net.validate()?;
        Ok(net)
    }

    pub fn is_softmax_value(&self) -> bool {
        self.version == GRAPH_VERSION && self.feature_version == GRAPH_FEATURE_VERSION
    }

    pub fn validate(&self) -> Result<(), String> {
        let d = self.dim;
        let r = self.rounds;
        let h = self.torso;
        let k = self.spatial_k;
        let total = self.parameter_count();
        let expected = GRAPH_MAX_CELLS * d
            + d * self.cell_features
            + d
            + d * self.global_features
            + d
            + r * (d * 2 * d + d + d * d + d)
            + h * 3 * d
            + h
            + NET_VALUE_OUT * h
            + NET_VALUE_OUT
            + self.policy_params * h
            + self.policy_params
            + k * d
            + k
            + N_ACTION_KINDS * k
            + N_TILE_SLOTS * k;
        let shape_ok = match (self.version, self.feature_version) {
            (LEGACY_GRAPH_VERSION, LEGACY_GRAPH_FEATURE_VERSION) => {
                self.global_features == crate::features_v2::GLOBAL_FEATURES
                    && self.cell_features == crate::features_v2::CELL_FEATURES
            }
            (GRAPH_VERSION, GRAPH_FEATURE_VERSION) => {
                self.global_features == crate::features_v3::GLOBAL_FEATURES
                    && self.cell_features == crate::features_v3::CELL_FEATURES
            }
            _ => false,
        };
        if !shape_ok
            || self.policy_params != POLICY_PARAM_COUNT
            || d == 0
            || h == 0
            || k == 0
            || total != expected
        {
            return Err("graph network weight shapes are inconsistent".into());
        }
        Ok(())
    }

    fn encode(&self, features: &[f32], sc: &mut GraphScratch) -> Result<[f32; NET_VALUE_OUT], String> {
        if features.len() < self.global_features {
            return Err("graph observation too short".into());
        }
        let tail = features.len() - self.global_features;
        if tail % self.cell_features != 0 {
            return Err("graph observation cell block is misaligned".into());
        }
        let ncells = tail / self.cell_features;
        if ncells > GRAPH_MAX_CELLS {
            return Err("graph observation has too many cells".into());
        }
        let board_offset = if self.feature_version == GRAPH_FEATURE_VERSION {
            crate::features_v3::BOARD_SIDE_OFFSET
        } else {
            crate::features_v2::BOARD_SIDE_OFFSET
        };
        let sw = ((features[board_offset] * 18.0).round() as isize).clamp(1, 18) as usize;
        sc.sw = sw;
        sc.ncells = ncells;
        sc.grid.fill(-1);
        sc.square_to_cell.fill(-1);
        let d = self.dim;
        // Global embedding.
        let glob = &features[..self.global_features];
        for o in 0..d {
            let row = &self.glob_w[o * self.global_features..(o + 1) * self.global_features];
            sc.glob[o] = self.glob_b[o] + dot(row, glob);
        }
        // Per-cell tokens.
        for i in 0..ncells {
            let cell = &features[self.global_features + i * self.cell_features..][..self.cell_features];
            let row = ((cell[0] * 18.0).round() as isize).clamp(0, 17) as usize;
            let col = ((cell[1] * 18.0).round() as isize).clamp(0, 17) as usize;
            let grid_idx = row * GRID_SIDE + col;
            sc.grid[grid_idx] = i as i16;
            let square = row * sw + col;
            if square < GRAPH_MAX_CELLS {
                sc.square_to_cell[square] = i as i16;
            }
            let pos_base = grid_idx * d;
            for o in 0..d {
                let row_w = &self.cell_w[o * self.cell_features..(o + 1) * self.cell_features];
                let mut value = self.cell_b[o] + sc.glob[o] + self.pos[pos_base + o] + dot(row_w, cell);
                if value < 0.0 {
                    value = 0.0;
                }
                sc.h[i * d + o] = value;
            }
        }
        // Neighbour-mean message passing.
        for round in 0..self.rounds {
            let w1 = &self.round_w1[round * d * 2 * d..(round + 1) * d * 2 * d];
            let b1 = &self.round_b1[round * d..(round + 1) * d];
            let w2 = &self.round_w2[round * d * d..(round + 1) * d * d];
            let b2 = &self.round_b2[round * d..(round + 1) * d];
            for i in 0..ncells {
                let cell = &features[self.global_features + i * self.cell_features..][..self.cell_features];
                let row = ((cell[0] * 18.0).round() as isize).clamp(0, 17) as usize;
                let col = ((cell[1] * 18.0).round() as isize).clamp(0, 17) as usize;
                let mut count = 0.0f32;
                sc.pair[..d].fill(0.0);
                let neighbors = [
                    (row.wrapping_sub(1), col),
                    (row + 1, col),
                    (row, col.wrapping_sub(1)),
                    (row, col + 1),
                ];
                for (nr, nc) in neighbors {
                    if nr >= GRID_SIDE || nc >= GRID_SIDE {
                        continue;
                    }
                    let idx = sc.grid[nr * GRID_SIDE + nc];
                    if idx >= 0 {
                        let src = idx as usize * d;
                        for o in 0..d {
                            sc.pair[o] += sc.h[src + o];
                        }
                        count += 1.0;
                    }
                }
                if count > 0.0 {
                    for value in &mut sc.pair[..d] {
                        *value /= count;
                    }
                }
                for o in 0..d {
                    sc.pair[d + o] = sc.h[i * d + o];
                }
                for o in 0..d {
                    let row1 = &w1[o * 2 * d..(o + 1) * 2 * d];
                    let mut value = b1[o] + dot(row1, &sc.pair[..2 * d]);
                    if value < 0.0 {
                        value = 0.0;
                    }
                    sc.tmp[i * d + o] = value;
                }
                for o in 0..d {
                    let row2 = &w2[o * d..(o + 1) * d];
                    let mut value = sc.h[i * d + o] + b2[o] + dot(row2, &sc.tmp[i * d..(i + 1) * d]);
                    if value < 0.0 {
                        value = 0.0;
                    }
                    sc.h_next[i * d + o] = value;
                }
            }
            std::mem::swap(&mut sc.h, &mut sc.h_next);
        }
        // Pool [mean_h, max_h, global] into the shared torso.
        sc.mean3[..d].fill(0.0);
        if ncells > 0 {
            for value in &mut sc.mean3[..d] {
                *value = 0.0;
            }
            for i in 0..ncells {
                for o in 0..d {
                    sc.mean3[o] += sc.h[i * d + o];
                }
            }
            let inv = 1.0 / ncells as f32;
            for value in &mut sc.mean3[..d] {
                *value *= inv;
            }
            sc.mean3[d..2 * d].copy_from_slice(&sc.h[..d]);
            for i in 1..ncells {
                for o in 0..d {
                    let v = sc.h[i * d + o];
                    if v > sc.mean3[d + o] {
                        sc.mean3[d + o] = v;
                    }
                }
            }
        } else {
            sc.mean3[..2 * d].fill(0.0);
        }
        sc.mean3[2 * d..3 * d].copy_from_slice(&sc.glob);
        for o in 0..self.torso {
            let row = &self.torso_w[o * 3 * d..(o + 1) * 3 * d];
            let mut value = self.torso_b[o] + dot(row, &sc.mean3[..3 * d]);
            if value < 0.0 {
                value = 0.0;
            }
            sc.z[o] = value;
        }
        let mut raw = [0.0f32; NET_VALUE_OUT];
        for o in 0..NET_VALUE_OUT {
            let row = &self.value_w[o * self.torso..(o + 1) * self.torso];
            let value = self.value_b[o] + dot(row, &sc.z);
            raw[o] = if self.is_softmax_value() { value } else { value.tanh() };
        }
        Ok(raw)
    }

    pub fn value_only_into(&self, features: &[f32], sc: &mut GraphScratch) -> Result<[f32; NET_VALUE_OUT], String> {
        self.encode(features, sc)
    }

    pub fn forward_into(
        &self,
        features: &[f32],
        sc: &mut GraphScratch,
        policy: &mut Vec<f32>,
    ) -> Result<[f32; NET_VALUE_OUT], String> {
        let value = self.encode(features, sc)?;
        policy.resize(self.policy_params, 0.0);
        for o in 0..self.policy_params {
            let row = &self.policy_w[o * self.torso..(o + 1) * self.torso];
            policy[o] = self.policy_b[o] + dot(row, &sc.z);
        }
        Ok(value)
    }

    pub fn action_logits_into(
        &self,
        features: &[f32],
        actions: &[ActionSlots],
        sc: &mut GraphScratch,
        policy: &mut Vec<f32>,
    ) -> Result<Vec<f32>, String> {
        let _ = self.forward_into(features, sc, policy)?;
        let d = self.dim;
        let k = self.spatial_k;
        sc.sq[..sc.ncells * k].fill(0.0);
        for i in 0..sc.ncells {
            for j in 0..k {
                let row = &self.sq_w[j * d..(j + 1) * d];
                sc.sq[i * k + j] = self.sq_b[j] + dot(row, &sc.h[i * d..(i + 1) * d]);
            }
        }
        let mut out = Vec::with_capacity(actions.len());
        for action in actions {
            let mut logit = 0.0f32;
            for index in action.flat_indices() {
                logit += policy.get(index).copied().unwrap_or(0.0);
            }
            let square = action.square as usize;
            if square < GRAPH_MAX_CELLS {
                let cell = sc.square_to_cell[square];
                if cell >= 0 {
                    let kind = (action.kind as usize).min(N_ACTION_KINDS - 1);
                    let tile = (action.tile as usize).min(N_TILE_SLOTS - 1);
                    let base = cell as usize * k;
                    let qk = &self.q_kind[kind * k..(kind + 1) * k];
                    let qt = &self.q_tile[tile * k..(tile + 1) * k];
                    for j in 0..k {
                        logit += (qk[j] + qt[j]) * sc.sq[base + j];
                    }
                }
            }
            out.push(logit);
        }
        Ok(out)
    }
}

pub fn graph_header_words() -> usize {
    GraphNet::header_words()
}
