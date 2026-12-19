#!/usr/bin/env python3
"""Train the TGT policy/value MLP on Rust replay files (pure numpy).

Weight file layout matches TGT/engine/src/nn.rs:
  magic b"TGTN", version (v2 direct heads or v3 separate policy/value hidden
  branches), feature_version, n_features, hidden1, hidden2, policy_params,
  value_outputs (all u32 LE), plus policy_hidden/value_hidden for v3, then
  float32 arrays for torso, policy branch/head, value branch/head and pricing.

Replay layout matches TGT/engine/src/replay.rs.
"""
from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

import numpy as np

NET_MAGIC = b"TGTN"
NET_VERSION = 3
V2_NET_VERSION = 2
LEGACY_NET_VERSION = 1
REPLAY_MAGIC = b"TGTR"
VALUE_OUT = 5
FEATURE_VERSION = 1
N_FEATURES = 655
POLICY_PARAMS = 715
LEGACY_POLICY_PARAMS = 697
PRICE_HIDDEN = 32
PRICE_ROWS = 20
PRICE_FEATURE_MASK_START = 133
PRICE_FEATURE_MASK_END = 173
PRICE_TILE_SLOT_START = 697
PRICE_AMOUNT_SLOT_START = 711
KIND_SET_PRICE_SLOT = 24
KIND_CONFIRM_PRICES_SLOT = 13
DEFAULT_H1 = 192
DEFAULT_H2 = 96
DEFAULT_POLICY_HIDDEN = 128
DEFAULT_VALUE_HIDDEN = 128

RECORD_HEAD = struct.Struct("<IBBH")
ACTION_STRUCT = struct.Struct("<9Hf")
U32 = struct.Struct("<I")
HEADER_REPLAY = struct.Struct("<4s5I")
HEADER_NET = struct.Struct("<4s7I")
HEADER_NET_V3 = struct.Struct("<4s9I")


def _validate_replay(path: Path, data: bytes) -> int:
    if len(data) < HEADER_REPLAY.size:
        raise SystemExit(f"{path}: truncated replay")
    magic, version, feat_ver, n_feat, n_params, n_val = HEADER_REPLAY.unpack_from(data, 0)
    if magic != REPLAY_MAGIC or version != 1:
        raise SystemExit(f"{path}: not a TGT replay file")
    if feat_ver != FEATURE_VERSION or n_feat != N_FEATURES or n_params != POLICY_PARAMS or n_val != VALUE_OUT:
        raise SystemExit(f"{path}: replay header shape/version mismatch")
    pos = HEADER_REPLAY.size
    n = len(data)
    count = 0
    record_tail = N_FEATURES * 4 + VALUE_OUT * 8
    while pos < n:
        if pos + RECORD_HEAD.size > n:
            raise SystemExit(f"{path}: truncated replay record")
        _, _, _, n_actions = RECORD_HEAD.unpack_from(data, pos)
        if n_actions == 0:
            raise SystemExit(f"{path}: bad action count {n_actions}")
        pos += RECORD_HEAD.size + n_actions * ACTION_STRUCT.size + record_tail
        if pos > n:
            raise SystemExit(f"{path}: truncated replay record")
        count += 1
    return count


def load_replay(paths: list[str], max_samples: int | None = None):
    if max_samples is not None and max_samples <= 0:
        raise SystemExit("max_samples must be > 0")
    shard_counts = []
    for path_str in paths:
        path = Path(path_str)
        shard_counts.append((path_str, _validate_replay(path, path.read_bytes())))
    total = sum(count for _, count in shard_counts)
    if total == 0:
        raise SystemExit("no replay samples loaded")
    take = total if max_samples is None or max_samples >= total else max_samples
    keep = None
    if take < total:
        # Uniform stride over the concatenated shards so capped runs still see
        # recent self-play instead of only the oldest files.
        keep = np.floor((np.arange(take, dtype=np.int64) + 0.5) * total / take).astype(np.int64)
    features = np.empty((take, N_FEATURES), dtype=np.float32)
    value_targets = np.empty((take, VALUE_OUT), dtype=np.float32)
    search_values = np.empty((take, VALUE_OUT), dtype=np.float32)
    game_indices = np.empty(take, dtype=np.int64)
    players_arr = np.empty(take, dtype=np.int64)
    shard_arr = np.empty(take, dtype=np.int64)
    action_slots = []
    action_targets = []
    record_tail = N_FEATURES * 4 + VALUE_OUT * 8
    out = 0
    global_index = 0
    keep_pos = 0
    for shard_idx, (path_str, count) in enumerate(shard_counts):
        data = Path(path_str).read_bytes()
        pos = HEADER_REPLAY.size
        for _ in range(count):
            game_index, _, players, n_actions = RECORD_HEAD.unpack_from(data, pos)
            pos += RECORD_HEAD.size
            action_bytes = n_actions * ACTION_STRUCT.size
            if keep is None or (keep_pos < take and keep[keep_pos] == global_index):
                idx = np.empty((n_actions, 9), dtype=np.int64)
                weights = np.empty(n_actions, dtype=np.float32)
                for a in range(n_actions):
                    vals = ACTION_STRUCT.unpack_from(data, pos)
                    pos += ACTION_STRUCT.size
                    idx[a] = vals[:9]
                    weights[a] = vals[9]
                features[out] = np.frombuffer(data, dtype="<f4", count=N_FEATURES, offset=pos)
                pos += N_FEATURES * 4
                search_values[out] = np.frombuffer(data, dtype="<f4", count=VALUE_OUT, offset=pos)
                pos += VALUE_OUT * 4
                value_targets[out] = np.frombuffer(data, dtype="<f4", count=VALUE_OUT, offset=pos)
                pos += VALUE_OUT * 4
                game_indices[out] = game_index
                players_arr[out] = players
                shard_arr[out] = shard_idx
                action_slots.append(idx)
                action_targets.append(weights)
                out += 1
                keep_pos += 1
            else:
                pos += action_bytes + record_tail
            global_index += 1
    if out != take:
        raise SystemExit(f"replay sample count mismatch: {out} != {take}")
    return {
        "features": features,
        "value_targets": value_targets,
        "search_values": search_values,
        "game_indices": game_indices,
        "players": players_arr,
        "shards": shard_arr,
        "action_slots": action_slots,
        "action_targets": action_targets,
    }


def validation_mask(data, val_every: int) -> np.ndarray:
    """Hold out whole games evenly across shards and player counts."""
    n = len(data["game_indices"])
    if val_every <= 0 or n == 0:
        return np.zeros(n, dtype=bool)
    games = data["game_indices"].astype(np.int64)
    players = data["players"].astype(np.int64)
    shards = data.get("shards", np.zeros(n, dtype=np.int64)).astype(np.int64)
    key = games * 1000003 + players * 9176 + shards * 5381
    mask = ((key * 2654435761) & 0xFFFFFFFF) % val_every == 0
    if mask.all() or not mask.any():
        return np.zeros(n, dtype=bool)
    return mask


class Net:
    def __init__(
        self,
        h1: int = DEFAULT_H1,
        h2: int = DEFAULT_H2,
        seed: int = 1,
        policy_hidden: int = 0,
        value_hidden: int = 0,
    ):
        rng = np.random.default_rng(seed)
        self.h1 = h1
        self.h2 = h2
        self.policy_hidden = policy_hidden
        self.value_hidden = value_hidden
        policy_input = policy_hidden if policy_hidden > 0 else h2
        value_input = value_hidden if value_hidden > 0 else h2
        self.w1 = (rng.standard_normal((h1, N_FEATURES)) * np.sqrt(2.0 / N_FEATURES)).astype(np.float32)
        self.b1 = np.zeros(h1, dtype=np.float32)
        self.w2 = (rng.standard_normal((h2, h1)) * np.sqrt(2.0 / h1)).astype(np.float32)
        self.b2 = np.zeros(h2, dtype=np.float32)
        self.pol_w1 = (
            (rng.standard_normal((policy_hidden, h2)) * np.sqrt(2.0 / h2)).astype(np.float32)
            if policy_hidden > 0 else np.zeros((0, h2), dtype=np.float32)
        )
        self.pol_b1 = np.zeros(policy_hidden, dtype=np.float32)
        self.wp = (rng.standard_normal((POLICY_PARAMS, policy_input)) * 0.05).astype(np.float32)
        self.bp = np.zeros(POLICY_PARAMS, dtype=np.float32)
        self.val_w1 = (
            (rng.standard_normal((value_hidden, h2)) * np.sqrt(2.0 / h2)).astype(np.float32)
            if value_hidden > 0 else np.zeros((0, h2), dtype=np.float32)
        )
        self.val_b1 = np.zeros(value_hidden, dtype=np.float32)
        self.wv = (rng.standard_normal((VALUE_OUT, value_input)) * np.sqrt(1.0 / value_input)).astype(np.float32)
        self.bv = np.zeros(VALUE_OUT, dtype=np.float32)
        self.price_w1 = (rng.standard_normal((PRICE_HIDDEN, N_FEATURES)) * np.sqrt(2.0 / N_FEATURES)).astype(np.float32)
        self.price_b1 = np.zeros(PRICE_HIDDEN, dtype=np.float32)
        self.price_wp = (rng.standard_normal((PRICE_ROWS, PRICE_HIDDEN)) * 0.05).astype(np.float32)
        self.price_bp = np.zeros(PRICE_ROWS, dtype=np.float32)

    def is_branched(self) -> bool:
        return self.policy_hidden > 0 or self.value_hidden > 0

    @classmethod
    def load(cls, path: str) -> "Net":
        data = Path(path).read_bytes()
        if len(data) < HEADER_NET.size:
            raise SystemExit(f"{path}: truncated network")
        magic, version, feat_ver, n_feat, h1, h2, p, v = HEADER_NET.unpack_from(data, 0)
        if magic != NET_MAGIC or version not in (NET_VERSION, V2_NET_VERSION, LEGACY_NET_VERSION):
            raise SystemExit(f"{path}: not a TGT network")
        if (feat_ver, n_feat, v) != (FEATURE_VERSION, N_FEATURES, VALUE_OUT):
            raise SystemExit(f"{path}: network shape/version mismatch")
        if version == NET_VERSION:
            if len(data) < HEADER_NET_V3.size:
                raise SystemExit(f"{path}: truncated v3 network")
            words = HEADER_NET_V3.unpack_from(data, 0)
            policy_hidden, value_hidden = words[8], words[9]
            header_size = HEADER_NET_V3.size
        else:
            policy_hidden, value_hidden = 0, 0
            header_size = HEADER_NET.size
        if p != POLICY_PARAMS and not (version == LEGACY_NET_VERSION and p == LEGACY_POLICY_PARAMS):
            raise SystemExit(f"{path}: network policy size mismatch")
        policy_input = policy_hidden if policy_hidden > 0 else h2
        value_input = value_hidden if value_hidden > 0 else h2
        floats = np.frombuffer(data, dtype="<f4", offset=header_size).astype(np.float32)
        expected = (
            h1 * n_feat + h1 + h2 * h1 + h2
            + (policy_hidden * h2 + policy_hidden if policy_hidden > 0 else 0)
            + p * policy_input + p
            + (value_hidden * h2 + value_hidden if value_hidden > 0 else 0)
            + v * value_input + v
        )
        if version >= V2_NET_VERSION:
            expected += PRICE_HIDDEN * n_feat + PRICE_HIDDEN + PRICE_ROWS * PRICE_HIDDEN + PRICE_ROWS
        if floats.size != expected:
            raise SystemExit(f"{path}: network float count {floats.size} != {expected}")
        at = 0
        def take(n: int) -> np.ndarray:
            nonlocal at
            arr = floats[at:at + n].copy()
            at += n
            return arr
        net = cls.__new__(cls)
        net.h1, net.h2 = h1, h2
        net.policy_hidden, net.value_hidden = policy_hidden, value_hidden
        net.w1 = take(h1 * n_feat).reshape(h1, n_feat)
        net.b1 = take(h1)
        net.w2 = take(h2 * h1).reshape(h2, h1)
        net.b2 = take(h2)
        if policy_hidden > 0:
            net.pol_w1 = take(policy_hidden * h2).reshape(policy_hidden, h2)
            net.pol_b1 = take(policy_hidden)
        else:
            net.pol_w1 = np.zeros((0, h2), dtype=np.float32)
            net.pol_b1 = np.zeros(0, dtype=np.float32)
        wp = take(p * policy_input).reshape(p, policy_input)
        bp = take(p)
        if p != POLICY_PARAMS:
            padded_wp = np.zeros((POLICY_PARAMS, policy_input), dtype=np.float32)
            padded_wp[:p] = wp
            wp = padded_wp
            padded_bp = np.zeros(POLICY_PARAMS, dtype=np.float32)
            padded_bp[:p] = bp
            bp = padded_bp
        net.wp = wp
        net.bp = bp
        if value_hidden > 0:
            net.val_w1 = take(value_hidden * h2).reshape(value_hidden, h2)
            net.val_b1 = take(value_hidden)
        else:
            net.val_w1 = np.zeros((0, h2), dtype=np.float32)
            net.val_b1 = np.zeros(0, dtype=np.float32)
        net.wv = take(v * value_input).reshape(v, value_input)
        net.bv = take(v)
        if version >= V2_NET_VERSION:
            net.price_w1 = take(PRICE_HIDDEN * n_feat).reshape(PRICE_HIDDEN, n_feat)
            net.price_b1 = take(PRICE_HIDDEN)
            net.price_wp = take(PRICE_ROWS * PRICE_HIDDEN).reshape(PRICE_ROWS, PRICE_HIDDEN)
            net.price_bp = take(PRICE_ROWS)
        else:
            rows = min(PRICE_HIDDEN, h1)
            net.price_w1 = np.zeros((PRICE_HIDDEN, n_feat), dtype=np.float32)
            net.price_w1[:rows] = net.w1[:rows]
            net.price_b1 = np.zeros(PRICE_HIDDEN, dtype=np.float32)
            net.price_b1[:rows] = net.b1[:rows]
            net.price_wp = np.zeros((PRICE_ROWS, PRICE_HIDDEN), dtype=np.float32)
            net.price_bp = np.zeros(PRICE_ROWS, dtype=np.float32)
        return net

    def save(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        version = NET_VERSION if self.is_branched() else V2_NET_VERSION
        if version == NET_VERSION:
            header = HEADER_NET_V3.pack(
                NET_MAGIC, version, FEATURE_VERSION, N_FEATURES,
                self.h1, self.h2, POLICY_PARAMS, VALUE_OUT,
                self.policy_hidden, self.value_hidden,
            )
            arrays = (
                self.w1, self.b1, self.w2, self.b2,
                self.pol_w1, self.pol_b1, self.wp, self.bp,
                self.val_w1, self.val_b1, self.wv, self.bv,
                self.price_w1, self.price_b1, self.price_wp, self.price_bp,
            )
        else:
            header = HEADER_NET.pack(
                NET_MAGIC, version, FEATURE_VERSION, N_FEATURES,
                self.h1, self.h2, POLICY_PARAMS, VALUE_OUT,
            )
            arrays = (
                self.w1, self.b1, self.w2, self.b2, self.wp, self.bp, self.wv, self.bv,
                self.price_w1, self.price_b1, self.price_wp, self.price_bp,
            )
        with open(path, "wb") as handle:
            handle.write(header)
            for arr in arrays:
                handle.write(np.ascontiguousarray(arr, dtype="<f4").tobytes())

    def forward_full(self, x: np.ndarray):
        z1 = x @ self.w1.T + self.b1
        h1 = np.maximum(z1, 0.0)
        z2 = h1 @ self.w2.T + self.b2
        h2 = np.maximum(z2, 0.0)
        if self.policy_hidden > 0:
            zpol = h2 @ self.pol_w1.T + self.pol_b1
            hpol = np.maximum(zpol, 0.0)
            policy = hpol @ self.wp.T + self.bp
        else:
            zpol = hpol = None
            policy = h2 @ self.wp.T + self.bp
        if self.value_hidden > 0:
            zval = h2 @ self.val_w1.T + self.val_b1
            hval = np.maximum(zval, 0.0)
            value = np.tanh(hval @ self.wv.T + self.bv)
        else:
            zval = hval = None
            value = np.tanh(h2 @ self.wv.T + self.bv)
        return z1, h1, z2, h2, zpol, hpol, zval, hval, policy, value

    def forward(self, x: np.ndarray):
        z1, h1, z2, h2, _, _, _, _, policy, value = self.forward_full(x)
        return z1, h1, z2, h2, policy, value


class Adam:
    def __init__(self, net: Net, lr: float = 2e-3):
        self.lr = lr
        self.t = 0
        self.m = {}
        self.v = {}
        for name in (
            "w1", "b1", "w2", "b2", "pol_w1", "pol_b1", "wp", "bp",
            "val_w1", "val_b1", "wv", "bv",
            "price_w1", "price_b1", "price_wp", "price_bp",
        ):
            param = getattr(net, name)
            self.m[name] = np.zeros_like(param)
            self.v[name] = np.zeros_like(param)

    def step(self, net: Net, grads: dict[str, np.ndarray]):
        self.t += 1
        b1, b2, eps = 0.9, 0.999, 1e-8
        bc1 = 1.0 - b1 ** self.t
        bc2 = 1.0 - b2 ** self.t
        for name, grad in grads.items():
            self.m[name] = b1 * self.m[name] + (1.0 - b1) * grad
            self.v[name] = b2 * self.v[name] + (1.0 - b2) * (grad * grad)
            mhat = self.m[name] / bc1
            vhat = self.v[name] / bc2
            param = getattr(net, name)
            param -= (self.lr * mhat / (np.sqrt(vhat) + eps)).astype(param.dtype)


def make_batch(data, indices):
    x = data["features"][indices]
    targets = data["value_targets"][indices]
    players = data["players"][indices]
    batch_actions = [data["action_slots"][i] for i in indices]
    batch_weights = [data["action_targets"][i] for i in indices]
    max_actions = max(len(w) for w in batch_weights)
    bsz = len(indices)
    idx = np.zeros((bsz, max_actions, 9), dtype=np.int64)
    weights = np.zeros((bsz, max_actions), dtype=np.float32)
    action_mask = np.zeros((bsz, max_actions), dtype=bool)
    for row, (slots, weight) in enumerate(zip(batch_actions, batch_weights)):
        n = len(weight)
        idx[row, :n] = slots
        weights[row, :n] = weight
        action_mask[row, :n] = True
    # Normalize targets defensively.
    sums = weights.sum(axis=1, keepdims=True)
    weights = np.divide(weights, sums, out=np.zeros_like(weights), where=sums > 0)
    seat_mask = np.arange(VALUE_OUT)[None, :] < players[:, None]
    return x, targets, seat_mask, idx, weights, action_mask


def forward_actions(net: Net, x: np.ndarray, idx: np.ndarray, action_mask: np.ndarray):
    z1, h1, z2, h2, zpol, hpol, zval, hval, policy, value = net.forward_full(x)
    bsz, n_actions, _ = idx.shape
    base_logits = policy[np.arange(bsz)[:, None, None], idx].sum(axis=2)
    price_x = x.copy()
    price_x[:, PRICE_FEATURE_MASK_START:PRICE_FEATURE_MASK_END] = 0.0
    zp = price_x @ net.price_w1.T + net.price_b1
    hp = np.maximum(zp, 0.0)
    price_outputs = hp @ net.price_wp.T + net.price_bp
    is_set = idx[:, :, 0] == KIND_SET_PRICE_SLOT
    is_confirm = idx[:, :, 0] == KIND_CONFIRM_PRICES_SLOT
    is_price = (is_set | is_confirm) & action_mask
    price_logits = np.zeros((bsz, n_actions), dtype=np.float32)
    rows = np.arange(bsz)
    for a in range(n_actions):
        set_m = is_set[:, a] & action_mask[:, a]
        confirm_m = is_confirm[:, a] & action_mask[:, a]
        if not (set_m.any() or confirm_m.any()):
            continue
        kind_row = np.where(set_m, 1, 0)
        vals = price_outputs[rows, kind_row]
        tile_row = 2 + np.clip(idx[:, a, 1] - PRICE_TILE_SLOT_START, 0, 13)
        amount_row = 16 + np.clip(idx[:, a, 7] - PRICE_AMOUNT_SLOT_START, 0, 3)
        vals = vals + np.where(
            set_m,
            price_outputs[rows, tile_row] + price_outputs[rows, amount_row],
            0.0,
        )
        price_logits[:, a] = vals
    logits = np.where(is_price, price_logits, base_logits)
    details = (
        z1, h1, z2, h2, zpol, hpol, zval, hval, policy,
        zp, hp, price_outputs, is_set, is_confirm, is_price,
    )
    return logits, value, details


def loss_and_grads(net: Net, data, indices, value_coef: float = 1.0):
    x, targets, seat_mask, idx, weights, action_mask = make_batch(data, indices)
    bsz = len(indices)
    logits, value, details = forward_actions(net, x, idx, action_mask)
    (
        z1, h1, z2, h2, zpol, hpol, zval, hval, policy,
        zp, hp, price_outputs, is_set, is_confirm, is_price,
    ) = details
    masked_logits = np.where(action_mask, logits, -1e9)
    max_logit = masked_logits.max(axis=1, keepdims=True)
    exp_logits = np.exp(masked_logits - max_logit) * action_mask
    denom = np.maximum(exp_logits.sum(axis=1, keepdims=True), 1e-30)
    probs = exp_logits / denom
    policy_loss = -(weights * np.log(np.maximum(probs, 1e-30)) * action_mask).sum(axis=1).mean()

    dlogits = (probs - weights) * action_mask / bsz
    dlogits_base = np.where(is_price, 0.0, dlogits)
    d_policy = np.zeros_like(policy)
    rows = np.broadcast_to(np.arange(bsz)[:, None], action_mask.shape)
    valid_rows = rows[action_mask]
    valid_idx = idx[action_mask]
    valid_grad = dlogits_base[action_mask]
    for slot in range(9):
        np.add.at(d_policy, (valid_rows, valid_idx[:, slot]), valid_grad)

    d_price_outputs = np.zeros_like(price_outputs)
    for a in range(idx.shape[1]):
        set_m = action_mask[:, a] & is_set[:, a]
        confirm_m = action_mask[:, a] & is_confirm[:, a]
        if set_m.any():
            br = np.flatnonzero(set_m)
            d = dlogits[br, a]
            tile_row = 2 + np.clip(idx[br, a, 1] - PRICE_TILE_SLOT_START, 0, 13)
            amount_row = 16 + np.clip(idx[br, a, 7] - PRICE_AMOUNT_SLOT_START, 0, 3)
            np.add.at(d_price_outputs, (br, np.ones(len(br), dtype=np.int64)), d)
            np.add.at(d_price_outputs, (br, tile_row), d)
            np.add.at(d_price_outputs, (br, amount_row), d)
        if confirm_m.any():
            br = np.flatnonzero(confirm_m)
            d = dlogits[br, a]
            np.add.at(d_price_outputs, (br, np.zeros(len(br), dtype=np.int64)), d)

    seat_count = np.maximum(seat_mask.sum(axis=1, keepdims=True), 1)
    diff = (value - targets) * seat_mask
    value_loss = (diff * diff).sum(axis=1, keepdims=True) / (seat_count * VALUE_OUT)
    value_loss = value_loss.mean()
    d_value = (2.0 * diff / (seat_count * VALUE_OUT * bsz)) * value_coef
    d_raw = d_value * (1.0 - value * value)

    grads = {}
    if net.policy_hidden > 0:
        grads["wp"] = (d_policy.T @ hpol).astype(np.float32)
        grads["bp"] = d_policy.sum(axis=0).astype(np.float32)
        dhpol = d_policy @ net.wp
        dzpol = dhpol * (zpol > 0)
        grads["pol_w1"] = (dzpol.T @ h2).astype(np.float32)
        grads["pol_b1"] = dzpol.sum(axis=0).astype(np.float32)
        dh2_policy = dzpol @ net.pol_w1
    else:
        grads["wp"] = (d_policy.T @ h2).astype(np.float32)
        grads["bp"] = d_policy.sum(axis=0).astype(np.float32)
        grads["pol_w1"] = np.zeros_like(net.pol_w1)
        grads["pol_b1"] = np.zeros_like(net.pol_b1)
        dh2_policy = d_policy @ net.wp
    if net.value_hidden > 0:
        grads["wv"] = (d_raw.T @ hval).astype(np.float32)
        grads["bv"] = d_raw.sum(axis=0).astype(np.float32)
        dhval = d_raw @ net.wv
        dzval = dhval * (zval > 0)
        grads["val_w1"] = (dzval.T @ h2).astype(np.float32)
        grads["val_b1"] = dzval.sum(axis=0).astype(np.float32)
        dh2_value = dzval @ net.val_w1
    else:
        grads["wv"] = (d_raw.T @ h2).astype(np.float32)
        grads["bv"] = d_raw.sum(axis=0).astype(np.float32)
        grads["val_w1"] = np.zeros_like(net.val_w1)
        grads["val_b1"] = np.zeros_like(net.val_b1)
        dh2_value = d_raw @ net.wv
    dh2 = dh2_policy + dh2_value
    dz2 = dh2 * (z2 > 0)
    grads["w2"] = (dz2.T @ h1).astype(np.float32)
    grads["b2"] = dz2.sum(axis=0).astype(np.float32)
    dh1 = dz2 @ net.w2
    dz1 = dh1 * (z1 > 0)
    grads["w1"] = (dz1.T @ x).astype(np.float32)
    grads["b1"] = dz1.sum(axis=0).astype(np.float32)
    d_price_hidden = d_price_outputs @ net.price_wp
    d_price_raw = d_price_hidden * (zp > 0)
    price_x = x.copy()
    price_x[:, PRICE_FEATURE_MASK_START:PRICE_FEATURE_MASK_END] = 0.0
    grads["price_wp"] = (d_price_outputs.T @ hp).astype(np.float32)
    grads["price_bp"] = d_price_outputs.sum(axis=0).astype(np.float32)
    grads["price_w1"] = (d_price_raw.T @ price_x).astype(np.float32)
    grads["price_b1"] = d_price_raw.sum(axis=0).astype(np.float32)
    total = float(policy_loss + value_coef * value_loss)
    return total, float(policy_loss), float(value_loss), grads


def evaluate(net: Net, data, indices, batch: int):
    total = p = v = 0.0
    for start in range(0, len(indices), batch):
        part = indices[start:start + batch]
        x, targets, seat_mask, idx, weights, action_mask = make_batch(data, part)
        logits, value, _ = forward_actions(net, x, idx, action_mask)
        masked_logits = np.where(action_mask, logits, -1e9)
        max_logit = masked_logits.max(axis=1, keepdims=True)
        probs = np.exp(masked_logits - max_logit) * action_mask
        probs /= np.maximum(probs.sum(axis=1, keepdims=True), 1e-30)
        policy_loss = float(-(weights * np.log(np.maximum(probs, 1e-30)) * action_mask).sum(axis=1).mean())
        seat_count = np.maximum(seat_mask.sum(axis=1, keepdims=True), 1)
        diff = (value - targets) * seat_mask
        value_loss = float(((diff * diff).sum(axis=1, keepdims=True) / (seat_count * VALUE_OUT)).mean())
        total += policy_loss + value_loss
        p += policy_loss
        v += value_loss
    n = max(1, (len(indices) + batch - 1) // batch)
    return total / n, p / n, v / n


def check():
    """Small self-check: overfit a tiny synthetic batch and round-trip weights."""
    rng = np.random.default_rng(7)
    n = 16
    data = {
        "features": rng.standard_normal((n, N_FEATURES)).astype(np.float32),
        "value_targets": rng.uniform(-1, 1, (n, VALUE_OUT)).astype(np.float32),
        "game_indices": np.arange(n, dtype=np.int64),
        "players": np.full(n, 2, dtype=np.int64),
        "action_slots": [np.array([[0, 0, 0, 0, 0, 0, 0, 0, 0],
                                   [1, 0, 0, 0, 0, 0, 0, 0, 0]], dtype=np.int64)
                         for _ in range(n)],
        "action_targets": [np.array([1.0, 0.0], dtype=np.float32) for _ in range(n)],
    }
    for i in range(n):
        # Distinct legal slot indices per action.
        data["action_slots"][i] = np.array([
            [31 + i, 0, 0, 0, 0, 0, 0, 0, 0],
            [31 + ((i + 1) % n), 0, 0, 0, 0, 0, 0, 0, 0],
        ], dtype=np.int64)
    net = Net(16, 8, seed=3)
    opt = Adam(net, 0.05)
    first = None
    for epoch in range(30):
        total, pl, vl, grads = loss_and_grads(net, data, np.arange(n))
        if first is None:
            first = total
        opt.step(net, grads)
    total, pl, vl, _ = loss_and_grads(net, data, np.arange(n))
    assert np.isfinite(total) and total < first, (first, total)
    path = Path("tgt_train_check.tmp")
    net.save(path)
    loaded = Net.load(str(path))
    x = data["features"][:2]
    a, b = net.forward(x), loaded.forward(x)
    assert all(np.allclose(p, q, atol=1e-6) for p, q in zip(a, b))
    path.unlink()
    net3 = Net(16, 8, seed=5, policy_hidden=12, value_hidden=6)
    opt3 = Adam(net3, 0.05)
    first3 = None
    for _ in range(8):
        total3, _, _, grads3 = loss_and_grads(net3, data, np.arange(n))
        if first3 is None:
            first3 = total3
        opt3.step(net3, grads3)
    total3, _, _, _ = loss_and_grads(net3, data, np.arange(n))
    assert np.isfinite(total3) and total3 < first3
    path = Path("tgt_train_check_v3.tmp")
    net3.save(path)
    loaded3 = Net.load(str(path))
    a3, b3 = net3.forward(x), loaded3.forward(x)
    assert all(np.allclose(p, q, atol=1e-6) for p, q in zip(a3, b3))
    path.unlink()
    print(json.dumps({"check": "ok", "first_loss": round(first, 4), "final_loss": round(total, 4), "policy": round(pl, 4), "value": round(vl, 4), "v3_loss": round(total3, 4)}))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--replay", nargs="+", help="replay shard files")
    parser.add_argument("--out", help="output weight path")
    parser.add_argument("--init", help="warm-start weight path")
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--batch", type=int, default=256)
    parser.add_argument("--lr", type=float, default=2e-3)
    parser.add_argument("--hidden1", type=int, default=DEFAULT_H1)
    parser.add_argument("--hidden2", type=int, default=DEFAULT_H2)
    parser.add_argument("--policy-hidden", type=int, default=0, help="separate policy branch width (0 = legacy direct head)")
    parser.add_argument("--value-hidden", type=int, default=0, help="separate value branch width (0 = legacy direct head)")
    parser.add_argument("--search-value-mix", type=float, default=0.25, help="blend replay search_value into value targets")
    parser.add_argument("--val-every", type=int, default=10, help="hold out games where game_index %% val_every == 0")
    parser.add_argument("--patience", type=int, default=2, help="early stop without val improvement; 0 disables")
    parser.add_argument("--max-samples", type=int, default=None)
    parser.add_argument("--players", default="", help="optional comma-separated player counts to keep (e.g. 4)")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--pricing-head-only", action="store_true", help="train only the dedicated pricing branch")
    parser.add_argument("--value-head-only", action="store_true", help="train only the value output head")
    parser.add_argument("--freeze-torso", action="store_true", help="freeze the shared hidden layers")
    parser.add_argument("--anchor", type=float, default=0.0, help="L2 anchor strength toward the initial weights")
    parser.add_argument("--target-temp", type=float, default=1.0, help="temperature applied to replay policy targets (>1 softens)")
    parser.add_argument("--target-top-k", type=int, default=0, help="keep only the top K replay policy targets (0 = all)")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        check()
        return
    if not args.replay or not args.out:
        parser.error("--replay and --out are required unless --check")
    net = Net.load(args.init) if args.init else Net(
        args.hidden1, args.hidden2, args.seed,
        policy_hidden=args.policy_hidden, value_hidden=args.value_hidden,
    )
    data = load_replay(args.replay, args.max_samples)
    if args.search_value_mix > 0.0:
        mix = float(args.search_value_mix)
        data["value_targets"] = (
            (1.0 - mix) * data["value_targets"] + mix * data["search_values"]
        ).astype(np.float32)
    if args.target_top_k > 0 or args.target_temp != 1.0:
        for weights in data["action_targets"]:
            if args.target_top_k > 0 and len(weights) > args.target_top_k:
                keep = np.argsort(weights)[-args.target_top_k:]
                mask = np.zeros(len(weights), dtype=bool)
                mask[keep] = True
                weights[~mask] = 0.0
            if args.target_temp != 1.0:
                weights[:] = np.power(np.maximum(weights, 0.0), 1.0 / args.target_temp)
            total = weights.sum()
            if total > 0:
                weights /= total
    games = data["game_indices"]
    keep = np.ones(len(games), dtype=bool)
    if args.players.strip():
        allowed = [int(v) for v in args.players.split(",") if v.strip()]
        keep &= np.isin(data["players"], allowed)
    if args.val_every > 0 and len(np.unique(games)) > 2:
        val_mask = validation_mask(data, args.val_every)
        train_idx = np.flatnonzero(keep & ~val_mask)
        val_idx = np.flatnonzero(keep & val_mask)
    else:
        train_idx = np.flatnonzero(keep)
        val_idx = np.array([], dtype=np.int64)
    if len(train_idx) == 0:
        raise SystemExit("no training samples matched the filters")
    rng = np.random.default_rng(args.seed)
    opt = Adam(net, args.lr)
    anchor_base = None
    if args.anchor > 0.0:
        anchor_base = {
            name: getattr(net, name).copy()
            for name in (
                "w1", "b1", "w2", "b2", "pol_w1", "pol_b1", "wp", "bp",
                "val_w1", "val_b1", "wv", "bv",
                "price_w1", "price_b1", "price_wp", "price_bp",
            )
        }
    print(json.dumps({
        "samples": int(len(games)),
        "kept": int(len(train_idx) + len(val_idx)),
        "games": int(len(np.unique(games[keep]))),
        "train": int(len(train_idx)),
        "val": int(len(val_idx)),
        "hidden1": net.h1,
        "hidden2": net.h2,
        "policy_hidden": net.policy_hidden,
        "value_hidden": net.value_hidden,
    }), flush=True)
    final = None
    best_val = None
    best_state = None
    best_final = None
    stale = 0
    param_names = (
        "w1", "b1", "w2", "b2", "pol_w1", "pol_b1", "wp", "bp",
        "val_w1", "val_b1", "wv", "bv",
        "price_w1", "price_b1", "price_wp", "price_bp",
    )
    for epoch in range(args.epochs):
        order = rng.permutation(train_idx)
        sums = [0.0, 0.0, 0.0]
        batches = 0
        for start in range(0, len(order), args.batch):
            batch_idx = order[start:start + args.batch]
            total, pl, vl, grads = loss_and_grads(net, data, batch_idx)
            if args.freeze_torso:
                grads = {name: grad for name, grad in grads.items()
                         if name not in ("w1", "b1", "w2", "b2")}
            if args.pricing_head_only:
                grads = {name: grad for name, grad in grads.items() if name.startswith("price_")}
            if args.value_head_only:
                grads = {name: grad for name, grad in grads.items() if name in ("val_w1", "val_b1", "wv", "bv")}
            if anchor_base is not None:
                for name in list(grads):
                    grads[name] = grads[name] + args.anchor * (getattr(net, name) - anchor_base[name])
            opt.step(net, grads)
            sums[0] += total
            sums[1] += pl
            sums[2] += vl
            batches += 1
        avg = [s / max(1, batches) for s in sums]
        val = evaluate(net, data, val_idx, args.batch) if len(val_idx) else None
        final = {
            "epoch": epoch + 1,
            "loss": round(avg[0], 4),
            "loss_policy": round(avg[1], 4),
            "loss_value": round(avg[2], 4),
            **({"val_loss": round(val[0], 4), "val_policy": round(val[1], 4), "val_value": round(val[2], 4)} if val else {}),
        }
        print(json.dumps(final), flush=True)
        if val is not None and args.patience > 0:
            if best_val is None or val[0] < best_val - 1e-4:
                best_val = val[0]
                best_state = {name: getattr(net, name).copy() for name in param_names}
                best_final = final
                stale = 0
            else:
                stale += 1
                if stale >= args.patience:
                    print(json.dumps({"early_stop": epoch + 1, "best_epoch": best_final["epoch"], "best_val_loss": round(best_val, 4)}), flush=True)
                    break
    if best_state is not None:
        for name, value in best_state.items():
            setattr(net, name, value)
        final = best_final
    out = Path(args.out)
    net.save(out)
    print(json.dumps({"saved": str(out), "params": int(sum(arr.size for arr in (
        net.w1, net.b1, net.w2, net.b2, net.pol_w1, net.pol_b1, net.wp, net.bp,
        net.val_w1, net.val_b1, net.wv, net.bv,
        net.price_w1, net.price_b1, net.price_wp, net.price_bp,
    ))), "final": final}), flush=True)


if __name__ == "__main__":
    main()
