//! Replay data format for TGT self-play training.
//!
//! Header (24 bytes, little-endian):
//!   magic "TGTR", version u32, feature_version u32, n_features u32,
//!   policy_params u32, value_outputs u32
//! Sample record:
//!   game_index u32, actor u8, players u8, n_actions u16,
//!   n_actions * (9 x u16 slot indices + f32 target probability),
//!   features [f32; n_features], search_value [f32; 5],
//!   value_target [f32; 5]
//! Value vectors are actor-relative (seat offset 0 = actor); centered in [-1, 1].
use crate::action_codec::{ActionSlots, POLICY_PARAM_COUNT};
use crate::features::{FEATURE_VERSION as LEGACY_FEATURE_VERSION, N_FEATURES as LEGACY_N_FEATURES};
use crate::model::Game;
use serde_json::Value;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;

pub const REPLAY_MAGIC: [u8; 4] = *b"TGTR";
pub const REPLAY_VERSION: u32 = 2;
pub const LEGACY_REPLAY_VERSION: u32 = 1;
pub const VALUE_OUT: usize = 5;

#[derive(Clone, Debug)]
pub struct ReplaySample {
    pub game_index: u32,
    pub actor: u8,
    pub players: u8,
    pub actions: Vec<ActionSlots>,
    pub policy_target: Vec<f32>,
    pub features: Vec<f32>,
    pub search_value: [f32; VALUE_OUT],
    pub value_target: [f32; VALUE_OUT],
}

fn write_u16<W: Write>(w: &mut W, v: u16) -> std::io::Result<()> {
    w.write_all(&v.to_le_bytes())
}
fn write_u32<W: Write>(w: &mut W, v: u32) -> std::io::Result<()> {
    w.write_all(&v.to_le_bytes())
}
fn write_f32<W: Write>(w: &mut W, v: f32) -> std::io::Result<()> {
    w.write_all(&v.to_le_bytes())
}

pub fn write_replay_header<W: Write>(w: &mut W) -> std::io::Result<()> {
    w.write_all(&REPLAY_MAGIC)?;
    write_u32(w, REPLAY_VERSION)?;
    write_u32(w, crate::features_v3::FEATURE_VERSION)?;
    write_u32(w, 0)?; // variable-length feature blocks
    write_u32(w, POLICY_PARAM_COUNT as u32)?;
    write_u32(w, VALUE_OUT as u32)
}

pub fn write_sample<W: Write>(w: &mut W, sample: &ReplaySample) -> std::io::Result<()> {
    write_u32(w, sample.game_index)?;
    w.write_all(&[sample.actor, sample.players])?;
    write_u16(w, sample.actions.len() as u16)?;
    for (action, weight) in sample.actions.iter().zip(sample.policy_target.iter()) {
        for index in action.flat_indices() {
            write_u16(w, index as u16)?;
        }
        write_f32(w, *weight)?;
    }
    write_u32(w, sample.features.len() as u32)?;
    for value in &sample.features {
        write_f32(w, *value)?;
    }
    for offset in 0..VALUE_OUT {
        write_f32(w, sample.search_value[offset])?;
    }
    for offset in 0..VALUE_OUT {
        write_f32(w, sample.value_target[offset])?;
    }
    Ok(())
}

fn read_u16<R: Read>(r: &mut R) -> std::io::Result<u16> {
    let mut buf = [0u8; 2];
    r.read_exact(&mut buf)?;
    Ok(u16::from_le_bytes(buf))
}
fn read_u32<R: Read>(r: &mut R) -> std::io::Result<u32> {
    let mut buf = [0u8; 4];
    r.read_exact(&mut buf)?;
    Ok(u32::from_le_bytes(buf))
}
fn read_f32<R: Read>(r: &mut R) -> std::io::Result<f32> {
    let mut buf = [0u8; 4];
    r.read_exact(&mut buf)?;
    Ok(f32::from_le_bytes(buf))
}

pub struct ReplayReader<R: Read> {
    reader: R,
    variable_features: bool,
    feature_count: usize,
}

impl<R: Read> ReplayReader<R> {
    pub fn new(mut reader: R) -> Result<Self, String> {
        let mut magic = [0u8; 4];
        reader
            .read_exact(&mut magic)
            .map_err(|e| format!("replay header: {e}"))?;
        if magic != REPLAY_MAGIC {
            return Err("not a TGT replay file".into());
        }
        let version = read_u32(&mut reader).map_err(|e| e.to_string())?;
        let feature_version = read_u32(&mut reader).map_err(|e| e.to_string())?;
        let n_features = read_u32(&mut reader).map_err(|e| e.to_string())?;
        let policy_params = read_u32(&mut reader).map_err(|e| e.to_string())?;
        let value_out = read_u32(&mut reader).map_err(|e| e.to_string())?;
        let variable_features;
        let feature_count;
        if version == REPLAY_VERSION {
            if feature_version != crate::features_v2::FEATURE_VERSION
                && feature_version != crate::features_v3::FEATURE_VERSION
            {
                return Err(format!(
                    "replay feature version {feature_version} is not v2 or v3"
                ));
            }
            variable_features = true;
            feature_count = 0;
        } else if version == LEGACY_REPLAY_VERSION {
            if feature_version != LEGACY_FEATURE_VERSION
                || n_features as usize != LEGACY_N_FEATURES
            {
                return Err("legacy replay header shape mismatch".into());
            }
            variable_features = false;
            feature_count = n_features as usize;
        } else {
            return Err(format!("unsupported replay version {version}"));
        }
        if policy_params as usize != POLICY_PARAM_COUNT {
            return Err("replay header shape mismatch".into());
        }
        if value_out as usize != VALUE_OUT {
            return Err("replay value output count mismatch".into());
        }
        Ok(ReplayReader {
            reader,
            variable_features,
            feature_count,
        })
    }

    pub fn read_sample(&mut self) -> Result<Option<ReplaySample>, String> {
        let mut first = [0u8; 4];
        match self.reader.read_exact(&mut first) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
            Err(error) => return Err(error.to_string()),
        }
        let game_index = u32::from_le_bytes(first);
        let mut meta = [0u8; 4];
        self.reader
            .read_exact(&mut meta)
            .map_err(|e| format!("replay meta: {e}"))?;
        let actor = meta[0];
        let players = meta[1];
        let n_actions = u16::from_le_bytes([meta[2], meta[3]]) as usize;
        if n_actions == 0 {
            return Err(format!("invalid replay action count {n_actions}"));
        }
        let mut actions = Vec::with_capacity(n_actions);
        let mut policy_target = Vec::with_capacity(n_actions);
        for _ in 0..n_actions {
            let mut flat = [0u16; 9];
            for value in &mut flat {
                *value = read_u16(&mut self.reader).map_err(|e| e.to_string())?;
            }
            let indices: [usize; 9] = [
                flat[0] as usize,
                flat[1] as usize,
                flat[2] as usize,
                flat[3] as usize,
                flat[4] as usize,
                flat[5] as usize,
                flat[6] as usize,
                flat[7] as usize,
                flat[8] as usize,
            ];
            // Rebuild ActionSlots from its nine flat table indices.
            use crate::action_codec::*;
            let field = |index: usize, offset: usize, max: usize| -> Result<u16, String> {
                index
                    .checked_sub(offset)
                    .filter(|value| *value <= max)
                    .map(|value| value as u16)
                    .ok_or_else(|| "corrupt replay action slot".to_string())
            };
            let mut action = ActionSlots::empty();
            action.kind = field(indices[0], KIND_OFFSET, N_ACTION_KINDS - 1)?;
            if action.kind == KIND_SET_PRICE {
                action.tile = field(indices[1], PRICE_TILE_OFFSET, N_PRICE_TILE_SLOTS - 1)?;
                action.amount = match field(indices[7], PRICE_AMOUNT_OFFSET, N_PRICE_AMOUNT_SLOTS - 1)? {
                    0 => 1,
                    1 => 2,
                    2 => 3,
                    _ => 0,
                };
            } else {
                action.tile = field(indices[1], TILE_OFFSET, N_TILE_SLOTS - 1)?;
                action.amount = field(indices[7], AMOUNT_OFFSET, N_AMOUNT_SLOTS - 1)?;
            }
            action.rotation = field(indices[2], ROTATION_OFFSET, N_ROTATION_SLOTS - 1)?;
            action.square = field(indices[3], SQUARE_OFFSET, N_SQUARE_SLOTS - 1)?;
            action.god = field(indices[4], GOD_OFFSET, N_GOD_SLOTS - 1)?;
            action.spec = field(indices[5], SPEC_OFFSET, N_SPEC_SLOTS - 1)?;
            action.resource = field(indices[6], RESOURCE_OFFSET, N_RESOURCE_SLOTS - 1)?;
            action.extra = field(indices[8], EXTRA_OFFSET, N_EXTRA_SLOTS - 1)?;
            actions.push(action);
            policy_target.push(read_f32(&mut self.reader).map_err(|e| e.to_string())?);
        }
        let count = if self.variable_features {
            read_u32(&mut self.reader).map_err(|e| e.to_string())? as usize
        } else {
            self.feature_count
        };
        if count > crate::features_v3::MAX_FEATURES {
            return Err(format!("invalid replay feature count {count}"));
        }
        let mut features = Vec::with_capacity(count);
        for _ in 0..count {
            features.push(read_f32(&mut self.reader).map_err(|e| e.to_string())?);
        }
        let mut search_value = [0.0f32; VALUE_OUT];
        let mut value_target = [0.0f32; VALUE_OUT];
        for slot in &mut search_value {
            *slot = read_f32(&mut self.reader).map_err(|e| e.to_string())?;
        }
        for slot in &mut value_target {
            *slot = read_f32(&mut self.reader).map_err(|e| e.to_string())?;
        }
        Ok(Some(ReplaySample {
            game_index,
            actor,
            players,
            actions,
            policy_target,
            features,
            search_value,
            value_target,
        }))
    }
}

/// Streaming writer with a BufWriter and header already written.
pub struct ReplayWriter {
    writer: BufWriter<File>,
    pub samples: usize,
}

impl ReplayWriter {
    pub fn create(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).ok();
            }
        }
        let file = File::create(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let mut writer = BufWriter::new(file);
        write_replay_header(&mut writer).map_err(|e| e.to_string())?;
        Ok(ReplayWriter { writer, samples: 0 })
    }

    pub fn write_sample(&mut self, sample: &ReplaySample) -> Result<(), String> {
        write_sample(&mut self.writer, sample).map_err(|e| e.to_string())?;
        self.samples += 1;
        Ok(())
    }

    pub fn flush(&mut self) -> Result<(), String> {
        self.writer.flush().map_err(|e| e.to_string())
    }

    pub fn append_from<R: Read>(&mut self, reader: &mut ReplayReader<R>) -> Result<(), String> {
        while let Some(sample) = reader.read_sample()? {
            self.write_sample(&sample)?;
        }
        Ok(())
    }
}

pub fn open_reader(path: &Path) -> Result<ReplayReader<BufReader<File>>, String> {
    let file = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    ReplayReader::new(BufReader::new(file))
}

/// Final utility target per absolute seat, centered in [-1, 1].
pub fn terminal_value_target(game: &Game) -> Vec<f32> {
    let n = game.players.len();
    if n == 0 {
        return Vec::new();
    }
    let mut rows: Vec<(i64, usize)> = Vec::with_capacity(n);
    if let Some(array) = game.standings_json.get("rows").and_then(Value::as_array) {
        for row in array {
            if let (Some(over), Some(seat)) = (
                row.get(0).and_then(Value::as_i64),
                row.get(1).and_then(Value::as_u64),
            ) {
                if (seat as usize) < n {
                    rows.push((over, seat as usize));
                }
            }
        }
    }
    if rows.len() != n {
        rows = (0..n)
            .map(|seat| ((game.get_score(seat) - game.get_vr(seat)) as i64, seat))
            .collect();
        rows.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    }
    let mut out = vec![0.0f32; n];
    for (rank, (_over, seat)) in rows.iter().enumerate() {
        out[*seat] = if n <= 1 {
            0.0
        } else {
            1.0 - 2.0 * rank as f32 / (n - 1) as f32
        };
    }
    out
}

/// Convert absolute-seat values into actor-relative [f32; 5].
pub fn relative_values(actor: usize, players: usize, absolute: &[f32]) -> [f32; VALUE_OUT] {
    let mut out = [0.0f32; VALUE_OUT];
    if players == 0 {
        return out;
    }
    for offset in 0..players.min(VALUE_OUT) {
        let seat = (actor + offset) % players;
        out[offset] = absolute.get(seat).copied().unwrap_or(0.0);
    }
    out
}
