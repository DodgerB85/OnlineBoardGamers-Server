#!/usr/bin/env python3
"""BOB-style self-play loop for TGTN v6 (graph net, softmax value distribution).

Each generation:
  1. `tgt_train gen` plays self-play games with the current weights (clean
     Dirichlet noise and early-move sampling; single-choice decisions are
     skipped by the engine and never enter replay).
  2. The new v3-observation samples are added to a sliding sample window.
  3. AdamW (optimizer state kept across generations and saved in model.pt)
     trains on random batches from the window (shared-torso graph net; policy
     CE over legal actions + masked-softmax value CE).
  4. Weights are exported to TGTN v6, per-generation timing/throughput
     profiling is logged, and an optional ladder evaluation is logged.
"""
from __future__ import annotations

import argparse
import json
import math
import mmap
import os
import re
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BIN = ROOT / "target" / "release" / ("tgt_train.exe" if os.name == "nt" else "tgt_train")
TRAIN_PY = Path(__file__).resolve().parent / "az.py"

GLOBAL_FEATURES = 809
BOARD_SIDE_OFFSET = 630
CELL_FEATURES = 34
MAX_CELLS = 324
POLICY_PARAM_COUNT = 715
VALUE_OUT = 5
KIND_SET_PRICE = 24
PRICE_TILE_OFFSET = 697
TILE_OFFSET = 31
SQUARE_OFFSET = 48
SQUARE_NONE = 324
GRAPH_VERSION = 6
GRAPH_FEATURE_VERSION = 3
LINE_RE = re.compile(
    r"players=(\d+).*?win_rate=([\d.]+)%.*?mean_rank=([\d.]+).*?score_edge=([+-][\d.]+)"
)
RATE_RE = re.compile(r"elapsed=([\d.]+)s games/sec=([\d.]+) samples/sec=([\d.]+)")
LADDER_RATE_RE = re.compile(r"elapsed=([\d.]+)s games/sec=([\d.]+)")


def load_replay(path: Path) -> dict:
    file = open(path, "rb")
    try:
        raw = mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ)
        if len(raw) < 24:
            raise SystemExit(f"{path}: truncated replay")
        magic, version, feat_ver, n_features, policy_params, value_out = struct.unpack_from("<4s5I", raw, 0)
        if magic != b"TGTR" or version != 2 or feat_ver != GRAPH_FEATURE_VERSION:
            raise SystemExit(f"{path}: expected TGTR v2 / feature v3, got {magic!r} v{version} fv{feat_ver}")
        if policy_params != POLICY_PARAM_COUNT or value_out != VALUE_OUT:
            raise SystemExit(f"{path}: replay shape mismatch")
        action_dtype = np.dtype([("idx", "<u2", (9,)), ("target", "<f4")])
        at = 24
        meta = []
        total_cells = 0
        total_acts = 0
        while at < len(raw):
            game_index, actor, players, n_actions = struct.unpack_from("<IBBH", raw, at)
            at += 8
            if n_actions == 0:
                raise SystemExit(f"{path}: sample with zero actions")
            acts_at = at
            at += n_actions * action_dtype.itemsize
            feature_count = struct.unpack_from("<I", raw, at)[0]
            at += 4
            feat_at = at
            at += feature_count * 4
            at += VALUE_OUT * 4 * 2
            if feature_count < GLOBAL_FEATURES or (feature_count - GLOBAL_FEATURES) % CELL_FEATURES != 0:
                raise SystemExit(f"{path}: bad v3 feature length {feature_count}")
            if n_actions <= 1:
                continue
            n_cells = (feature_count - GLOBAL_FEATURES) // CELL_FEATURES
            meta.append((int(players), n_actions, n_cells, acts_at, feat_at))
            total_cells += n_cells
            total_acts += n_actions
        n = len(meta)
        if n == 0:
            return empty_chunk()
        globals_arr = np.empty((n, GLOBAL_FEATURES), dtype=np.float32)
        cells_arr = np.empty((total_cells, CELL_FEATURES), dtype=np.float32)
        acts_arr = np.empty((total_acts, 9), dtype=np.int64)
        targets_arr = np.empty(total_acts, dtype=np.float32)
        players_arr = np.empty(n, dtype=np.int64)
        values_arr = np.empty((n, VALUE_OUT), dtype=np.float32)
        cell_offsets = np.zeros(n + 1, dtype=np.int64)
        act_offsets = np.zeros(n + 1, dtype=np.int64)
        for row, (players, na, nc, acts_at, feat_at) in enumerate(meta):
            row_actions = np.frombuffer(raw, dtype=action_dtype, count=na, offset=acts_at)
            a0, a1 = int(act_offsets[row]), int(act_offsets[row]) + na
            acts_arr[a0:a1] = row_actions["idx"]
            targets_arr[a0:a1] = row_actions["target"]
            feat_count = GLOBAL_FEATURES + nc * CELL_FEATURES
            globals_arr[row] = np.frombuffer(raw, dtype="<f4", count=GLOBAL_FEATURES, offset=feat_at)
            c0 = int(cell_offsets[row])
            c1 = c0 + nc
            cells_arr[c0:c1] = np.frombuffer(
                raw, dtype="<f4", count=nc * CELL_FEATURES, offset=feat_at + GLOBAL_FEATURES * 4
            ).reshape(nc, CELL_FEATURES)
            value_at = feat_at + feat_count * 4 + VALUE_OUT * 4
            values_arr[row] = np.frombuffer(raw, dtype="<f4", count=VALUE_OUT, offset=value_at)
            players_arr[row] = players
            cell_offsets[row + 1] = c1
            act_offsets[row + 1] = a1
        return {
            "n": n,
            "globals": globals_arr,
            "cells": cells_arr,
            "cell_offsets": cell_offsets,
            "acts": acts_arr,
            "act_offsets": act_offsets,
            "targets": targets_arr,
            "players": players_arr,
            "values": values_arr,
        }
    finally:
        try:
            raw.close()
        except Exception:
            pass
        file.close()

def empty_chunk() -> dict:
    return {
        "n": 0,
        "globals": np.zeros((0, GLOBAL_FEATURES), dtype=np.float32),
        "cells": np.zeros((0, CELL_FEATURES), dtype=np.float32),
        "cell_offsets": np.zeros(1, dtype=np.int64),
        "acts": np.zeros((0, 9), dtype=np.int64),
        "act_offsets": np.zeros(1, dtype=np.int64),
        "targets": np.zeros(0, dtype=np.float32),
        "players": np.zeros(0, dtype=np.int64),
        "values": np.zeros((0, VALUE_OUT), dtype=np.float32),
    }


class GraphNet(nn.Module):
    def __init__(self, dim=24, rounds=1, torso=128, spatial_k=8):
        super().__init__()
        self.dim = dim
        self.rounds = rounds
        self.torso_hidden = torso
        self.spatial_k = spatial_k
        self.cell = nn.Linear(CELL_FEATURES, dim)
        self.pos = nn.Parameter(torch.zeros(MAX_CELLS, dim))
        self.glob = nn.Linear(GLOBAL_FEATURES, dim)
        self.rounds_mod = nn.ModuleList(
            [
                nn.ModuleDict(
                    {
                        "w1": nn.Linear(2 * dim, dim),
                        "w2": nn.Linear(dim, dim),
                    }
                )
                for _ in range(rounds)
            ]
        )
        self.torso = nn.Linear(3 * dim, torso)
        self.value = nn.Linear(torso, VALUE_OUT)
        self.policy = nn.Linear(torso, POLICY_PARAM_COUNT)
        self.sq = nn.Linear(dim, spatial_k)
        self.q_kind = nn.Parameter(torch.zeros(31, spatial_k))
        self.q_tile = nn.Parameter(torch.zeros(14, spatial_k))
        nn.init.normal_(self.q_kind, std=0.02)
        nn.init.normal_(self.q_tile, std=0.02)
        nn.init.normal_(self.pos, std=0.02)

    def forward_batch(self, batch):
        xg = batch["globals"]
        xc = batch["cells"]
        cmask = batch["cell_mask"]
        acts = batch["actions"]
        amask = batch["action_mask"]
        bsz, tlen, _ = xc.shape
        _al = acts.shape[1]
        device = xg.device
        d = self.dim
        k = self.spatial_k

        row = (xc[..., 0] * 18.0).round().long().clamp(0, 17)
        col = (xc[..., 1] * 18.0).round().long().clamp(0, 17)
        grid_idx = row * 18 + col
        glob = self.glob(xg)
        h = torch.relu(self.cell(xc) + self.pos[grid_idx] + glob[:, None, :])
        h = h * cmask.unsqueeze(-1).float()

        scatter_idx = torch.where(cmask, grid_idx, torch.full_like(grid_idx, 324))
        for round_mod in self.rounds_mod:
            grid = h.new_zeros((bsz, 325, d))
            grid.scatter_(1, scatter_idx.unsqueeze(-1).expand(-1, -1, d), h)
            mask_grid = h.new_zeros((bsz, 325))
            mask_grid.scatter_(1, scatter_idx, cmask.float())
            g = grid[:, :324].view(bsz, 18, 18, d)
            mg = mask_grid[:, :324].view(bsz, 18, 18)
            nb = torch.zeros_like(g)
            cnt = torch.zeros_like(mg)
            # neighbour above (row-1)
            nb[:, 1:].add_(g[:, :-1])
            cnt[:, 1:].add_(mg[:, :-1])
            nb[:, :-1].add_(g[:, 1:])
            cnt[:, :-1].add_(mg[:, 1:])
            nb[:, :, 1:].add_(g[:, :, :-1])
            cnt[:, :, 1:].add_(mg[:, :, :-1])
            nb[:, :, :-1].add_(g[:, :, 1:])
            cnt[:, :, :-1].add_(mg[:, :, 1:])
            mean_grid = nb / cnt.unsqueeze(-1).clamp_min(1.0)
            mean_tok = mean_grid.view(bsz, 324, d).gather(
                1, grid_idx.unsqueeze(-1).expand(-1, -1, d)
            )
            pair = torch.cat([mean_tok, h], dim=-1)
            tmp = torch.relu(round_mod["w1"](pair))
            h = torch.relu(h + round_mod["w2"](tmp)) * cmask.unsqueeze(-1).float()

        denom = cmask.sum(dim=1, keepdim=True).clamp_min(1).float()
        mean_h = (h * cmask.unsqueeze(-1).float()).sum(dim=1) / denom
        any_tok = cmask.any(dim=1, keepdim=True)
        h_masked = h.masked_fill(~cmask.unsqueeze(-1), -1e9)
        max_h = h_masked.max(dim=1).values
        max_h = torch.where(any_tok, max_h, torch.zeros_like(max_h))
        z = torch.relu(self.torso(torch.cat([mean_h, max_h, glob], dim=-1)))
        value = self.value(z)  # raw logits; masked softmax gives seat probabilities
        pvec = self.policy(z)
        sq_emb = self.sq(h)  # [B,T,K]

        flat = acts.long().reshape(bsz, -1)
        field_logits = pvec.gather(1, flat.clamp(0, POLICY_PARAM_COUNT - 1)).view(bsz, -1, 9).sum(-1)
        kind = acts[..., 0].long().clamp(0, 30)
        raw_tile = acts[..., 1].long()
        tile = torch.where(
            kind == KIND_SET_PRICE, raw_tile - PRICE_TILE_OFFSET, raw_tile - TILE_OFFSET
        ).clamp(0, 13)
        square = acts[..., 3].long() - SQUARE_OFFSET
        sw = (xg[:, BOARD_SIDE_OFFSET] * 18.0).round().long().clamp(1, 18)
        tok_sq = row * sw[:, None] + col
        sq_map = torch.full((bsz, 325), -1, dtype=torch.long, device=device)
        tok_ids = torch.arange(tlen, device=device).unsqueeze(0).expand(bsz, tlen)
        scatter_sq = torch.where(cmask, tok_sq, torch.full_like(tok_sq, 324))
        sq_map.scatter_(1, scatter_sq, tok_ids)
        cell_slot = sq_map.gather(1, square.clamp(0, SQUARE_NONE))
        spatial_valid = amask & (square >= 0) & (square < SQUARE_NONE) & (cell_slot >= 0)
        sq_g = sq_emb.gather(1, cell_slot.clamp(0, tlen - 1).unsqueeze(-1).expand(-1, -1, k))
        q = self.q_kind[kind] + self.q_tile[tile]
        spatial = (sq_g * q).sum(-1) * spatial_valid.float()
        logits = field_logits + spatial
        return value, logits, amask


def export_graph(model: GraphNet, path: Path):
    model = model.eval()
    d = model.dim
    header = b"TGTN" + struct.pack(
        "<10I",
        GRAPH_VERSION,
        GRAPH_FEATURE_VERSION,
        GLOBAL_FEATURES,
        CELL_FEATURES,
        d,
        len(model.rounds_mod),
        model.torso_hidden,
        POLICY_PARAM_COUNT,
        VALUE_OUT,
        model.spatial_k,
    )
    arrays = [
        model.cell.weight,
        model.cell.bias,
        model.pos,
        model.glob.weight,
        model.glob.bias,
    ]
    if len(model.rounds_mod) > 0:
        arrays += [
            torch.cat([mod["w1"].weight for mod in model.rounds_mod], dim=0),
            torch.cat([mod["w1"].bias for mod in model.rounds_mod], dim=0),
            torch.cat([mod["w2"].weight for mod in model.rounds_mod], dim=0),
            torch.cat([mod["w2"].bias for mod in model.rounds_mod], dim=0),
        ]
    arrays += [
        model.torso.weight,
        model.torso.bias,
        model.value.weight,
        model.value.bias,
        model.policy.weight,
        model.policy.bias,
        model.sq.weight,
        model.sq.bias,
        model.q_kind,
        model.q_tile,
    ]
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "wb") as f:
        f.write(header)
        for arr in arrays:
            a = arr.detach().cpu().contiguous().numpy().astype("<f4")
            f.write(a.tobytes())
    os.replace(tmp, path)


def save_checkpoint(path: Path, model: GraphNet, optimizer, gen: int):
    state = {"model": model.state_dict(), "gen": gen}
    if optimizer is not None:
        state["optimizer"] = optimizer.state_dict()
    tmp = path.with_suffix(path.suffix + ".tmp")
    torch.save(state, tmp)
    os.replace(tmp, path)


def load_checkpoint(path: Path, model: GraphNet, device: torch.device):
    loaded = torch.load(path, map_location=device, weights_only=False)
    if isinstance(loaded, dict) and "model" in loaded:
        model.load_state_dict(loaded["model"])
        return loaded.get("optimizer")
    model.load_state_dict(loaded)
    return None


def import_graph(model: GraphNet, path: Path):
    data = Path(path).read_bytes()
    if len(data) < 44 or data[:4] != b"TGTN":
        raise SystemExit(f"{path}: not a TGTN weight file")
    fields = struct.unpack_from("<10I", data, 4)
    version, feat_ver, globals_n, cells_n, dim, rounds, torso, params, values, spatial_k = fields
    if (version, feat_ver, globals_n, cells_n, params, values) != (
        GRAPH_VERSION, GRAPH_FEATURE_VERSION, GLOBAL_FEATURES, CELL_FEATURES,
        POLICY_PARAM_COUNT, VALUE_OUT,
    ):
        raise SystemExit(f"{path}: graph header mismatch {fields}")
    if (dim, rounds, torso, spatial_k) != (
        model.dim, model.rounds, model.torso_hidden, model.spatial_k,
    ):
        raise SystemExit(f"{path}: graph shape mismatch {fields}")
    at = 44

    def take(shape):
        nonlocal at
        count = 1
        for size in shape:
            count *= size
        if at + count * 4 > len(data):
            raise SystemExit(f"{path}: truncated graph weights")
        arr = np.frombuffer(data, dtype="<f4", count=count, offset=at).reshape(shape).copy()
        at += count * 4
        return torch.from_numpy(arr)

    d, r, h, k = dim, rounds, torso, spatial_k
    with torch.no_grad():
        model.cell.weight.copy_(take((d, CELL_FEATURES)))
        model.cell.bias.copy_(take((d,)))
        model.pos.copy_(take((MAX_CELLS, d)))
        model.glob.weight.copy_(take((d, GLOBAL_FEATURES)))
        model.glob.bias.copy_(take((d,)))
        if r:
            w1 = take((r, d, 2 * d))
            b1 = take((r, d))
            w2 = take((r, d, d))
            b2 = take((r, d))
            for i, mod in enumerate(model.rounds_mod):
                mod["w1"].weight.copy_(w1[i])
                mod["w1"].bias.copy_(b1[i])
                mod["w2"].weight.copy_(w2[i])
                mod["w2"].bias.copy_(b2[i])
        model.torso.weight.copy_(take((h, 3 * d)))
        model.torso.bias.copy_(take((h,)))
        model.value.weight.copy_(take((VALUE_OUT, h)))
        model.value.bias.copy_(take((VALUE_OUT,)))
        model.policy.weight.copy_(take((POLICY_PARAM_COUNT, h)))
        model.policy.bias.copy_(take((POLICY_PARAM_COUNT,)))
        model.sq.weight.copy_(take((k, d)))
        model.sq.bias.copy_(take((k,)))
        model.q_kind.copy_(take((31, k)))
        model.q_tile.copy_(take((14, k)))
    if at != len(data):
        raise SystemExit(f"{path}: trailing graph weight bytes")


def collate(chunks: list[dict], batch_size: int, device: torch.device):
    weights = np.array([c["n"] for c in chunks], dtype=np.float64)
    probs = weights / weights.sum()
    chosen = np.random.choice(len(chunks), size=batch_size, p=probs)
    refs = []
    for ci in chosen:
        c = chunks[ci]
        refs.append((c, int(np.random.randint(c["n"]))))
    max_t = max(int(c["cell_offsets"][i + 1] - c["cell_offsets"][i]) for c, i in refs)
    max_a = max(int(c["act_offsets"][i + 1] - c["act_offsets"][i]) for c, i in refs)
    bsz = len(refs)
    globals_arr = np.empty((bsz, GLOBAL_FEATURES), dtype=np.float32)
    cells_arr = np.zeros((bsz, max_t, CELL_FEATURES), dtype=np.float32)
    cell_mask = np.zeros((bsz, max_t), dtype=bool)
    acts_arr = np.zeros((bsz, max_a, 9), dtype=np.int64)
    act_mask = np.zeros((bsz, max_a), dtype=bool)
    targets_arr = np.zeros((bsz, max_a), dtype=np.float32)
    players_arr = np.empty(bsz, dtype=np.int64)
    values_arr = np.empty((bsz, VALUE_OUT), dtype=np.float32)
    for row, (c, i) in enumerate(refs):
        globals_arr[row] = c["globals"][i]
        c0, c1 = int(c["cell_offsets"][i]), int(c["cell_offsets"][i + 1])
        nc = c1 - c0
        cells_arr[row, :nc] = c["cells"][c0:c1]
        cell_mask[row, :nc] = True
        a0, a1 = int(c["act_offsets"][i]), int(c["act_offsets"][i + 1])
        na = a1 - a0
        acts_arr[row, :na] = c["acts"][a0:a1]
        t = c["targets"][a0:a1].astype(np.float64)
        total = t.sum()
        if total > 0:
            t = t / total
        targets_arr[row, :na] = t.astype(np.float32)
        act_mask[row, :na] = True
        players_arr[row] = c["players"][i]
        values_arr[row] = c["values"][i]
    to = lambda a, dtype=None: torch.as_tensor(np.asarray(a), device=device, dtype=dtype)
    targets = value_target_probs(values_arr, players_arr)
    return {
        "globals": to(globals_arr, torch.float32),
        "cells": to(cells_arr, torch.float32),
        "cell_mask": to(cell_mask, torch.bool),
        "actions": to(acts_arr, torch.long),
        "action_mask": to(act_mask, torch.bool),
        "targets": to(targets_arr, torch.float32),
        "players": to(players_arr, torch.long),
        "values": to(values_arr, torch.float32),
        "terminal_values": to(values_arr, torch.float32),
        "value_target": to(targets, torch.float32),
        "terminal_target": to(targets, torch.float32),
    }


class ReplayShard:
    """Memory-mapped replay file; metadata index only, samples read on demand."""

    def __init__(self, path: Path):
        self.path = Path(path)
        self.file = open(self.path, "rb")
        try:
            raw = mmap.mmap(self.file.fileno(), 0, access=mmap.ACCESS_READ)
        except Exception:
            self.file.close()
            raise
        if len(raw) < 24:
            self.file.close()
            raise SystemExit(f"{self.path}: truncated replay")
        magic, version, feat_ver, n_features, policy_params, value_out = struct.unpack_from("<4s5I", raw, 0)
        if magic != b"TGTR" or version != 2 or feat_ver != GRAPH_FEATURE_VERSION:
            raw.close(); self.file.close()
            raise SystemExit(f"{self.path}: expected TGTR v2 / feature v3, got {magic!r} v{version} fv{feat_ver}")
        if policy_params != POLICY_PARAM_COUNT or value_out != VALUE_OUT:
            raw.close(); self.file.close()
            raise SystemExit(f"{self.path}: replay shape mismatch")
        self.raw = raw
        self.action_dtype = np.dtype([("idx", "<u2", (9,)), ("target", "<f4")])
        game_idx, players, n_actions, n_cells, acts_at, feat_at = [], [], [], [], [], []
        at = 24
        while at < len(raw):
            gi, actor, pl, na = struct.unpack_from("<IBBH", raw, at)
            at += 8
            if na == 0:
                raise SystemExit(f"{self.path}: sample with zero actions")
            aa = at
            at += na * self.action_dtype.itemsize
            fc = struct.unpack_from("<I", raw, at)[0]
            at += 4
            fa = at
            at += fc * 4 + VALUE_OUT * 4 * 2
            if fc < GLOBAL_FEATURES or (fc - GLOBAL_FEATURES) % CELL_FEATURES != 0:
                raise SystemExit(f"{self.path}: bad v3 feature length {fc}")
            if na <= 1:
                continue
            game_idx.append(int(gi))
            players.append(int(pl))
            n_actions.append(int(na))
            n_cells.append((fc - GLOBAL_FEATURES) // CELL_FEATURES)
            acts_at.append(aa)
            feat_at.append(fa)
        self.game_index = np.asarray(game_idx, dtype=np.int64)
        self.players = np.asarray(players, dtype=np.int64)
        self.n_actions = np.asarray(n_actions, dtype=np.int64)
        self.n_cells = np.asarray(n_cells, dtype=np.int64)
        self.acts_at = np.asarray(acts_at, dtype=np.int64)
        self.feat_at = np.asarray(feat_at, dtype=np.int64)
        self.n = len(game_idx)
        self.max_cells = int(self.n_cells.max()) if self.n else 0
        self.max_actions = int(self.n_actions.max()) if self.n else 0

    def read(self, i: int):
        na, nc = int(self.n_actions[i]), int(self.n_cells[i])
        aa, fa = int(self.acts_at[i]), int(self.feat_at[i])
        rows = np.frombuffer(self.raw, dtype=self.action_dtype, count=na, offset=aa)
        actions = np.array(rows["idx"], dtype=np.int64)
        targets = np.array(rows["target"], dtype=np.float32)
        globals_arr = np.frombuffer(self.raw, dtype="<f4", count=GLOBAL_FEATURES, offset=fa)
        cells = np.frombuffer(
            self.raw, dtype="<f4", count=nc * CELL_FEATURES, offset=fa + GLOBAL_FEATURES * 4
        ).reshape(nc, CELL_FEATURES)
        feat_count = GLOBAL_FEATURES + nc * CELL_FEATURES
        search_at = fa + feat_count * 4
        search = np.frombuffer(self.raw, dtype="<f4", count=VALUE_OUT, offset=search_at)
        values = np.frombuffer(self.raw, dtype="<f4", count=VALUE_OUT, offset=search_at + VALUE_OUT * 4)
        return globals_arr, cells, actions, targets, search, values, int(self.players[i])

    def close(self):
        try:
            self.raw.close()
        except Exception:
            pass
        try:
            self.file.close()
        except Exception:
            pass


class Window:
    """Sliding view over sample references; data stays in mmap-backed shards."""

    def __init__(self, max_samples: int):
        self.max_samples = max_samples
        self.entries = []  # [shard, np.ndarray of train indices]

    @property
    def n(self) -> int:
        return sum(len(idxs) for _, idxs in self.entries)

    def add(self, shard: ReplayShard, indices):
        indices = np.asarray(indices, dtype=np.int64)
        if len(indices) == 0:
            return
        self.entries.append([shard, indices])
        self.trim()

    def trim(self):
        if self.max_samples <= 0:
            return
        total = self.n
        while total > self.max_samples and self.entries:
            shard, idxs = self.entries[0]
            excess = total - self.max_samples
            if len(idxs) <= excess:
                total -= len(idxs)
                self.entries.pop(0)
            else:
                self.entries[0][1] = idxs[excess:]
                total -= excess

    def sample_refs(self, batch_size: int, rng: np.random.Generator):
        counts = np.asarray([len(idxs) for _, idxs in self.entries], dtype=np.float64)
        if counts.sum() <= 0:
            raise SystemExit("empty training window")
        chunks = rng.choice(len(self.entries), size=batch_size, p=counts / counts.sum())
        refs = []
        for ci in chunks:
            shard, idxs = self.entries[int(ci)]
            refs.append((shard, int(idxs[rng.integers(len(idxs))])))
        return refs


def value_target_probs(values: np.ndarray, players: np.ndarray) -> np.ndarray:
    out = np.zeros_like(values, dtype=np.float32)
    for row in range(len(values)):
        n = int(players[row])
        if n <= 0:
            continue
        logits = values[row, :n].astype(np.float64)
        logits = logits - logits.max()
        exp = np.exp(logits)
        out[row, :n] = (exp / exp.sum()).astype(np.float32)
    return out


def collate_refs(refs, device: torch.device, value_mix: float = 0.0):
    bsz = len(refs)
    samples = [shard.read(i) for shard, i in refs]
    max_t = max(len(s[1]) for s in samples)
    max_a = max(len(s[2]) for s in samples)
    globals_arr = np.empty((bsz, GLOBAL_FEATURES), dtype=np.float32)
    cells_arr = np.zeros((bsz, max_t, CELL_FEATURES), dtype=np.float32)
    cell_mask = np.zeros((bsz, max_t), dtype=bool)
    acts_arr = np.zeros((bsz, max_a, 9), dtype=np.int64)
    act_mask = np.zeros((bsz, max_a), dtype=bool)
    targets_arr = np.zeros((bsz, max_a), dtype=np.float32)
    players_arr = np.empty(bsz, dtype=np.int64)
    terminal_arr = np.empty((bsz, VALUE_OUT), dtype=np.float32)
    values_arr = np.empty((bsz, VALUE_OUT), dtype=np.float32)
    for row, (g, cells, actions, targets, search, values, players) in enumerate(samples):
        globals_arr[row] = g
        nc = len(cells)
        cells_arr[row, :nc] = cells
        cell_mask[row, :nc] = True
        na = len(actions)
        acts_arr[row, :na] = actions
        t = targets.astype(np.float64)
        total = t.sum()
        if total > 0:
            t = t / total
        targets_arr[row, :na] = t.astype(np.float32)
        act_mask[row, :na] = True
        terminal_arr[row] = values
        if value_mix > 0.0:
            values_arr[row] = (1.0 - value_mix) * values + value_mix * search
        else:
            values_arr[row] = values
        players_arr[row] = players
    to = lambda a, dtype=None: torch.as_tensor(np.asarray(a), device=device, dtype=dtype)
    return {
        "globals": to(globals_arr, torch.float32),
        "cells": to(cells_arr, torch.float32),
        "cell_mask": to(cell_mask, torch.bool),
        "actions": to(acts_arr, torch.long),
        "action_mask": to(act_mask, torch.bool),
        "targets": to(targets_arr, torch.float32),
        "players": to(players_arr, torch.long),
        "values": to(values_arr, torch.float32),
        "terminal_values": to(terminal_arr, torch.float32),
        "value_target": to(value_target_probs(values_arr, players_arr), torch.float32),
        "terminal_target": to(value_target_probs(terminal_arr, players_arr), torch.float32),
    }


def evaluate_refs(model: GraphNet, refs, device: torch.device, batch_size: int = 512):
    if not refs:
        return None
    was_training = model.training
    model.eval()
    totals = {"policy": 0.0, "value": 0.0, "top1": 0.0, "sign": 0.0}
    sign_total = 0.0
    sign_seen = 0.0
    seen = 0
    with torch.no_grad():
        for start in range(0, len(refs), batch_size):
            chunk = refs[start:start + batch_size]
            batch = collate_refs(chunk, device)
            value, logits, amask = model.forward_batch(batch)
            masked = logits.masked_fill(~amask, -1e30)
            logp = F.log_softmax(masked, dim=1)
            pl = -(batch["targets"] * logp.masked_fill(~amask, 0.0)).sum(dim=1)
            seat_bool = torch.arange(VALUE_OUT, device=device)[None, :] < batch["players"][:, None]
            vlogp = F.log_softmax(value.masked_fill(~seat_bool, -1e30), dim=1)
            target = batch["terminal_target"]
            vl = -(target * vlogp.masked_fill(~seat_bool, 0.0)).sum(dim=1)
            probs = vlogp.exp()
            terminal = batch["terminal_values"]
            top1 = (masked.argmax(dim=1) == batch["targets"].argmax(dim=1)).float()
            n_float = batch["players"].clamp_min(1).float()[:, None]
            sign_mask = seat_bool & (terminal.abs() >= 0.05)
            sign_ok = (((probs - 1.0 / n_float) * terminal) > 0) & sign_mask
            bsz = len(chunk)
            totals["policy"] += float(pl.mean().item()) * bsz
            totals["value"] += float(vl.mean().item()) * bsz
            totals["top1"] += float(top1.mean().item()) * bsz
            sign_total += float(sign_ok.sum().item())
            sign_seen += float(sign_mask.sum().item())
            seen += bsz
    if was_training:
        model.train()
    result = {k: round(v / max(seen, 1), 4) for k, v in totals.items() if k != "sign"}
    result["sign_acc"] = round(sign_total / max(sign_seen, 1.0), 4)
    return result


def split_shard(shard: ReplayShard, val_every_games: int):
    if val_every_games <= 1:
        return np.arange(shard.n, dtype=np.int64), np.zeros(0, dtype=np.int64)
    is_val = (shard.game_index % val_every_games) == 0
    return np.flatnonzero(~is_val), np.flatnonzero(is_val)


def train_step(model: GraphNet, optimizer, batch):
    model.train()
    value, logits, amask = model.forward_batch(batch)
    masked = logits.masked_fill(~amask, -1e30)
    logp = F.log_softmax(masked, dim=1)
    policy_loss = -(batch["targets"] * logp.masked_fill(~amask, 0.0)).sum(dim=1).mean()
    seat_bool = torch.arange(VALUE_OUT, device=value.device)[None, :] < batch["players"][:, None]
    vlogp = F.log_softmax(value.masked_fill(~seat_bool, -1e30), dim=1)
    value_loss = -(batch["value_target"] * vlogp.masked_fill(~seat_bool, 0.0)).sum(dim=1).mean()
    loss = policy_loss + value_loss
    optimizer.zero_grad(set_to_none=True)
    loss.backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
    optimizer.step()
    return float(policy_loss.item()), float(value_loss.item())


def run_cmd(cmd: list[str], capture: bool = True) -> str:
    result = subprocess.run([str(c) for c in cmd], text=True, capture_output=True)
    if result.stdout:
        print(result.stdout.rstrip(), flush=True)
    if result.stderr:
        print(result.stderr.rstrip(), file=sys.stderr, flush=True)
    if result.returncode != 0:
        raise SystemExit(f"command failed ({result.returncode}): {cmd[0]}")
    return result.stdout


def check(device: torch.device):
    with tempfile.TemporaryDirectory() as tmp:
        tmpdir = Path(tmp)
        replay = tmpdir / "tiny.bin"
        run_cmd([
            DEFAULT_BIN, "gen", "--out", replay, "--games", "3", "--players", "2",
            "--sims", "8", "--seed", "7", "--threads", "1",
        ])
        chunk = load_replay(replay)
        assert chunk["n"] > 0
        torch.manual_seed(1)
        model = GraphNet().to(device)
        opt = torch.optim.AdamW(model.parameters(), lr=1e-3)
        batch = collate([chunk], min(32, chunk["n"]), device)
        loss0 = train_step(model, opt, batch)
        for _ in range(4):
            batch = collate([chunk], min(32, chunk["n"]), device)
            train_step(model, opt, batch)
        opt_reloaded = torch.optim.AdamW(model.parameters(), lr=1e-3)
        opt_reloaded.load_state_dict(opt.state_dict())
        assert opt_reloaded.state_dict()["state"], "optimizer state was not persisted"
        weights = tmpdir / "w.bin"
        export_graph(model, weights)
        loaded = GraphNet().to(device)
        import_graph(loaded, weights)
        assert all(
            torch.allclose(a.detach().cpu(), b.detach().cpu())
            for a, b in zip(model.state_dict().values(), loaded.state_dict().values())
        )
        out = run_cmd([DEFAULT_BIN, "infer", "--net", weights, "--replay", replay, "--index", "0"])
        rust = json.loads(out.strip().splitlines()[-1])
        model.eval()
        with torch.no_grad():
            # Rebuild sample 0 directly so padding is deterministic.
            c = chunk
            idx = 0
            c0, c1 = int(c["cell_offsets"][idx]), int(c["cell_offsets"][idx + 1])
            a0, a1 = int(c["act_offsets"][idx]), int(c["act_offsets"][idx + 1])
            one = {
                "globals": torch.as_tensor(c["globals"][:1], device=device),
                "cells": torch.as_tensor(c["cells"][c0:c1][None], device=device),
                "cell_mask": torch.ones((1, c1 - c0), dtype=torch.bool, device=device),
                "actions": torch.as_tensor(c["acts"][a0:a1][None], device=device),
                "action_mask": torch.ones((1, a1 - a0), dtype=torch.bool, device=device),
                "targets": torch.ones((1, a1 - a0), device=device),
                "players": torch.as_tensor(c["players"][:1], device=device),
                "values": torch.as_tensor(c["values"][:1], device=device),
            }
            value, logits, _ = model.forward_batch(one)
        rv = torch.tensor(rust["value"], dtype=torch.float32)
        rl = torch.tensor(rust["action_logits"], dtype=torch.float32)
        assert torch.allclose(value[0].cpu(), rv, atol=2e-4), (value[0].cpu(), rv)
        assert torch.allclose(logits[0].cpu(), rl, atol=2e-4), (logits[0].cpu(), rl)
        print(f"check ok: sample0 loss {loss0}, rust/torch parity passed", flush=True)


def make_val_refs(val_entries, seed: int, max_samples: int):
    refs = []
    for shard, idxs in val_entries:
        for i in idxs:
            refs.append((shard, int(i)))
    if max_samples > 0 and len(refs) > max_samples:
        rng = np.random.default_rng(seed)
        chosen = rng.choice(len(refs), size=max_samples, replace=False)
        refs = [refs[int(i)] for i in chosen]
    return refs


def main():
    global DEFAULT_BIN
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--gens", type=int, default=100)
    ap.add_argument("--games", type=int, default=200, help="self-play games per generation")
    ap.add_argument("--players", default="4")
    ap.add_argument("--threads", type=int, default=os.cpu_count() or 1)
    ap.add_argument("--full-sims", type=int, default=128)
    ap.add_argument("--fast-sims", type=int, default=32)
    ap.add_argument("--full-prob", type=float, default=0.25)
    ap.add_argument("--sample-moves", type=int, default=60)
    ap.add_argument("--root-dirichlet", type=float, default=0.3)
    ap.add_argument("--root-dirichlet-mix", type=float, default=0.25)
    ap.add_argument("--window", type=int, default=200_000)
    ap.add_argument("--batch", type=int, default=512)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--lr-schedule", choices=["cosine", "constant"], default="cosine")
    ap.add_argument("--reuse", type=float, default=1.0)
    ap.add_argument("--eval-every", type=int, default=5)
    ap.add_argument("--eval-games", type=int, default=100)
    ap.add_argument("--device", default="auto")
    ap.add_argument("--binary", default=str(DEFAULT_BIN))
    ap.add_argument("--seed-replay", nargs="*", default=[])
    ap.add_argument("--pretrain-passes", type=float, default=1.0)
    ap.add_argument("--val-every-games", type=int, default=10,
                    help="hold out games where game_index %% N == 0 for validation; <=1 disables")
    ap.add_argument("--val-max-samples", type=int, default=8192)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--search-value-mix", type=float, default=0.0,
                    help="blend root search value into the terminal-rank target")
    ap.add_argument("--init-weights", help="start a fresh run from a TGTN v6 weight file")
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    DEFAULT_BIN = Path(args.binary)
    if args.device == "auto":
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    else:
        device = torch.device(args.device)
    if args.check:
        check(device)
        return

    run = Path(args.run)
    data_dir, weights_dir = run / "data", run / "weights"
    data_dir.mkdir(parents=True, exist_ok=True)
    weights_dir.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    model = GraphNet().to(device)
    optimizer = None
    resume_optimizer = None
    log_path = run / "log.jsonl"
    start_gen = 1
    window = Window(args.window)
    val_entries = []
    shards = []
    if args.init_weights:
        if args.resume:
            raise SystemExit("--init-weights cannot be combined with --resume")
        if list(weights_dir.glob("gen_*.bin")) or list(data_dir.glob("gen_*.bin")):
            raise SystemExit("--init-weights needs a fresh run directory")
        import_graph(model, Path(args.init_weights))
        export_graph(model, weights_dir / "gen_0000.bin")
        save_checkpoint(run / "model.pt", model, None, 0)
        print(f"init: {args.init_weights} -> gen_0000.bin", flush=True)
    if args.resume:
        model_path = run / "model.pt"
        if model_path.exists():
            resume_optimizer = load_checkpoint(model_path, model, device)
        for path in sorted(data_dir.glob("gen_*.bin")):
            shard = ReplayShard(path)
            shards.append(shard)
            train_idx, val_idx = split_shard(shard, args.val_every_games)
            window.add(shard, train_idx)
            if len(val_idx):
                val_entries.append((shard, val_idx))
        epochs = [int(p.stem.split("_")[1]) for p in weights_dir.glob("gen_*.bin")]
        start_gen = (max(epochs) + 1) if epochs else 1
    for path in args.seed_replay:
        shard = ReplayShard(Path(path))
        shards.append(shard)
        train_idx, val_idx = split_shard(shard, args.val_every_games)
        window.add(shard, train_idx)
        if len(val_idx):
            val_entries.append((shard, val_idx))
    print(
        f"start: gen={start_gen} train_window={window.n} val={sum(len(v) for _, v in val_entries)} device={device}",
        flush=True,
    )

    if args.seed_replay and window.n and not args.resume and not args.init_weights:
        steps_per_pass = max(1, window.n // args.batch)
        total_steps = max(1, int(round(steps_per_pass * args.pretrain_passes)))
        optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
        scheduler = (
            torch.optim.lr_scheduler.CosineAnnealingLR(
                optimizer, T_max=total_steps, eta_min=args.lr * 0.1
            )
            if args.lr_schedule == "cosine" and total_steps > 1
            else None
        )
        val_refs = make_val_refs(val_entries, args.seed, args.val_max_samples)
        best_state = None
        best_metric = float("inf")
        totals = np.zeros(2)
        pass_index = 0
        pretrain_start = time.time()
        pass_start = time.time()
        pass_steps = 0
        for step in range(total_steps):
            batch = collate_refs(window.sample_refs(args.batch, rng), device, args.search_value_mix)
            pl, vl = train_step(model, optimizer, batch)
            totals += [pl, vl]
            pass_steps += 1
            if scheduler is not None:
                scheduler.step()
            done = step + 1
            if done % steps_per_pass == 0 or done == total_steps:
                pass_index += 1
                pass_seconds = time.time() - pass_start
                metrics = evaluate_refs(model, val_refs, device, args.batch) if val_refs else None
                entry = {
                    "gen": 0,
                    "pretrain": True,
                    "pass": pass_index,
                    "step": done,
                    "steps": total_steps,
                    "loss_policy": round(float(totals[0] / max(pass_steps, 1)), 4),
                    "loss_value": round(float(totals[1] / max(pass_steps, 1)), 4),
                    "lr": round(float(optimizer.param_groups[0]["lr"]), 6),
                    "pass_seconds": round(pass_seconds, 2),
                    "steps_per_sec": round(pass_steps / max(pass_seconds, 1e-9), 3),
                    "ms_per_step": round(1000.0 * pass_seconds / max(pass_steps, 1), 2),
                }
                totals[:] = 0.0
                pass_steps = 0
                pass_start = time.time()
                if metrics is not None:
                    entry.update({
                        "val_policy": metrics["policy"],
                        "val_value": metrics["value"],
                        "val_top1": metrics["top1"],
                        "val_sign_acc": metrics["sign_acc"],
                    })
                    metric = metrics["policy"] + metrics["value"]
                    if metric < best_metric:
                        best_metric = metric
                        best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
                with open(log_path, "a", encoding="utf-8") as f:
                    f.write(json.dumps(entry) + "\n")
                print(json.dumps(entry), flush=True)
        pretrain_seconds = time.time() - pretrain_start
        if best_state is not None:
            model.load_state_dict(best_state)
        for group in optimizer.param_groups:
            group["lr"] = args.lr
        export_graph(model, weights_dir / "gen_0000.bin")
        save_checkpoint(run / "model.pt", model, optimizer, 0)
        print(
            json.dumps({
                "gen": 0,
                "pretrain_done": True,
                "steps": total_steps,
                "best_val": round(best_metric, 4) if best_state is not None else None,
                "pretrain_seconds": round(pretrain_seconds, 2),
                "pretrain_minutes": round(pretrain_seconds / 60.0, 3),
                "steps_per_sec": round(total_steps / max(pretrain_seconds, 1e-9), 3),
            }),
            flush=True,
        )

    if optimizer is None:
        optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
        if resume_optimizer is not None:
            optimizer.load_state_dict(resume_optimizer)
    for group in optimizer.param_groups:
        group["lr"] = args.lr

    for gen in range(start_gen, start_gen + args.gens):
        iteration_start = time.time()
        prev = weights_dir / f"gen_{gen - 1:04d}.bin"
        data_path = data_dir / f"gen_{gen:04d}.bin"
        gen_cmd = [
            DEFAULT_BIN, "gen", "--out", data_path,
            "--games", str(args.games), "--players", args.players,
            "--sims", str(args.full_sims), "--fast-sims", str(args.fast_sims),
            "--full-prob", str(args.full_prob),
            "--temp", "1.0", "--temp-actions", str(args.sample_moves),
            "--root-dirichlet", str(args.root_dirichlet),
            "--root-dirichlet-mix", str(args.root_dirichlet_mix),
            "--seed", str(args.seed * 1000 + gen), "--threads", str(args.threads),
        ]
        if prev.exists():
            gen_cmd += ["--net", prev, "--alpha", "1.0"]
        t0 = time.time()
        gen_out = run_cmd(gen_cmd)
        gen_seconds = time.time() - t0
        gen_rate = RATE_RE.search(gen_out)
        shard = ReplayShard(data_path)
        shards.append(shard)
        train_idx, val_idx = split_shard(shard, args.val_every_games)
        window.add(shard, train_idx)
        if len(val_idx):
            val_entries.append((shard, val_idx))
        if len(train_idx) == 0:
            raise SystemExit("no training samples after generation")
        steps = max(1, int(round(len(train_idx) * args.reuse / args.batch)))
        totals = np.zeros(2)
        data_seconds = 0.0
        step_seconds = 0.0
        t1 = time.time()
        model.train()
        for _ in range(steps):
            ts = time.time()
            batch = collate_refs(window.sample_refs(args.batch, rng), device, args.search_value_mix)
            data_seconds += time.time() - ts
            ts = time.time()
            pl, vl = train_step(model, optimizer, batch)
            step_seconds += time.time() - ts
            totals += [pl, vl]
        train_seconds = time.time() - t1
        val_start = time.time()
        val_refs = make_val_refs(val_entries, args.seed, args.val_max_samples)
        metrics = evaluate_refs(model, val_refs, device, args.batch) if val_refs else None
        val_seconds = time.time() - val_start
        new_weights = weights_dir / f"gen_{gen:04d}.bin"
        export_graph(model, new_weights)
        save_checkpoint(run / "model.pt", model, optimizer, gen)
        entry = {
            "gen": gen,
            "samples": int(len(train_idx)),
            "val_samples": int(len(val_idx)),
            "window": int(window.n),
            "steps": steps,
            "loss_policy": round(float(totals[0] / steps), 4),
            "loss_value": round(float(totals[1] / steps), 4),
            "gen_seconds": round(gen_seconds, 2),
            "gen_minutes": round(gen_seconds / 60.0, 3),
            "train_seconds": round(train_seconds, 2),
            "train_minutes": round(train_seconds / 60.0, 3),
            "val_seconds": round(val_seconds, 2),
            "steps_per_sec": round(steps / max(train_seconds, 1e-9), 3),
            "ms_per_train_step": round(1000.0 * train_seconds / steps, 2),
            "data_ms_per_batch": round(1000.0 * data_seconds / steps, 2),
            "compute_ms_per_batch": round(1000.0 * step_seconds / steps, 2),
            "gen_games_per_sec": round(
                float(gen_rate.group(2)) if gen_rate else args.games / max(gen_seconds, 1e-9), 3
            ),
            "gen_samples_per_sec": round(
                float(gen_rate.group(3)) if gen_rate else len(train_idx) / max(gen_seconds, 1e-9), 3
            ),
        }
        optimizer_step = optimizer.state.get(next(iter(model.parameters())), {}).get("step")
        if optimizer_step is not None:
            try:
                entry["optimizer_step"] = float(optimizer_step)
            except (TypeError, ValueError):
                pass
        if metrics is not None:
            entry.update({"val_policy": metrics["policy"], "val_value": metrics["value"], "val_top1": metrics["top1"], "val_sign_acc": metrics["sign_acc"]})
        eval_seconds = 0.0
        if args.eval_every > 0 and gen % args.eval_every == 0:
            te = time.time()
            ev = run_cmd([
                DEFAULT_BIN, "ladder", "--players", args.players.split(",")[0],
                "--games", str(args.eval_games), "--seed", str(2000 + gen),
                "--threads", str(args.threads),
                "--a", f"search:{args.full_sims}", "--b", "heuristic",
                "--net", new_weights, "--alpha", "1.0",
            ])
            eval_seconds = time.time() - te
            m = LINE_RE.search(ev)
            if m:
                entry["eval_win_rate"] = float(m.group(2))
                entry["eval_mean_rank"] = float(m.group(3))
                entry["eval_score_edge"] = float(m.group(4))
            rate = LADDER_RATE_RE.search(ev)
            if rate:
                entry["eval_games_per_sec"] = round(float(rate.group(2)), 3)
            entry["eval_games_per_sec_wall"] = round(args.eval_games / max(eval_seconds, 1e-9), 3)
        total_seconds = time.time() - iteration_start
        entry.update({
            "eval_seconds": round(eval_seconds, 2),
            "eval_minutes": round(eval_seconds / 60.0, 3),
            "total_seconds": round(total_seconds, 2),
            "iteration_minutes": round(total_seconds / 60.0, 3),
            "games_per_sec_iteration": round(args.games / max(total_seconds, 1e-9), 3),
        })
        with open(log_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry) + "\n")
        print(json.dumps(entry), flush=True)

if __name__ == "__main__":
    main()
