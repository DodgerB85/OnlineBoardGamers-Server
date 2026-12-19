#!/usr/bin/env python3
"""Train the TGT policy/value MLP on Rust replay files (pure numpy).

Weight file layout matches TGT/engine/src/nn.rs:
  magic b"TGTN", version, feature_version, n_features, hidden1, hidden2,
  policy_params, value_outputs (all u32 LE), then float32 arrays:
  w1[h1*nfeat], b1[h1], w2[h2*h1], b2[h2], wp[P*h2], bp[P], wv[5*h2], bv[5].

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
NET_VERSION = 1
REPLAY_MAGIC = b"TGTR"
VALUE_OUT = 5
FEATURE_VERSION = 1
N_FEATURES = 655
POLICY_PARAMS = 697
DEFAULT_H1 = 192
DEFAULT_H2 = 96

RECORD_HEAD = struct.Struct("<IBBH")
ACTION_STRUCT = struct.Struct("<9Hf")
U32 = struct.Struct("<I")
HEADER_REPLAY = struct.Struct("<4s5I")
HEADER_NET = struct.Struct("<4s7I")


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
        if n_actions == 0 or n_actions > 128:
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
    game_indices = np.empty(take, dtype=np.int64)
    players_arr = np.empty(take, dtype=np.int64)
    action_slots = []
    action_targets = []
    record_tail = N_FEATURES * 4 + VALUE_OUT * 8
    out = 0
    global_index = 0
    keep_pos = 0
    for path_str, count in shard_counts:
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
                pos += N_FEATURES * 4 + VALUE_OUT * 4
                value_targets[out] = np.frombuffer(data, dtype="<f4", count=VALUE_OUT, offset=pos)
                pos += VALUE_OUT * 4
                game_indices[out] = game_index
                players_arr[out] = players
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
        "game_indices": game_indices,
        "players": players_arr,
        "action_slots": action_slots,
        "action_targets": action_targets,
    }


class Net:
    def __init__(self, h1: int = DEFAULT_H1, h2: int = DEFAULT_H2, seed: int = 1):
        rng = np.random.default_rng(seed)
        self.h1 = h1
        self.h2 = h2
        self.w1 = (rng.standard_normal((h1, N_FEATURES)) * np.sqrt(2.0 / N_FEATURES)).astype(np.float32)
        self.b1 = np.zeros(h1, dtype=np.float32)
        self.w2 = (rng.standard_normal((h2, h1)) * np.sqrt(2.0 / h1)).astype(np.float32)
        self.b2 = np.zeros(h2, dtype=np.float32)
        self.wp = (rng.standard_normal((POLICY_PARAMS, h2)) * 0.05).astype(np.float32)
        self.bp = np.zeros(POLICY_PARAMS, dtype=np.float32)
        self.wv = (rng.standard_normal((VALUE_OUT, h2)) * np.sqrt(1.0 / h2)).astype(np.float32)
        self.bv = np.zeros(VALUE_OUT, dtype=np.float32)

    @classmethod
    def load(cls, path: str) -> "Net":
        data = Path(path).read_bytes()
        if len(data) < HEADER_NET.size:
            raise SystemExit(f"{path}: truncated network")
        magic, version, feat_ver, n_feat, h1, h2, p, v = HEADER_NET.unpack_from(data, 0)
        if magic != NET_MAGIC or version != NET_VERSION:
            raise SystemExit(f"{path}: not a TGT network")
        if (feat_ver, n_feat, p, v) != (FEATURE_VERSION, N_FEATURES, POLICY_PARAMS, VALUE_OUT):
            raise SystemExit(f"{path}: network shape/version mismatch")
        floats = np.frombuffer(data, dtype="<f4", offset=HEADER_NET.size).astype(np.float32)
        expected = h1 * n_feat + h1 + h2 * h1 + h2 + p * h2 + p + v * h2 + v
        if floats.size != expected:
            raise SystemExit(f"{path}: network float count {floats.size} != {expected}")
        net = cls(h1, h2)
        at = 0
        for name, shape in [
            ("w1", (h1, n_feat)), ("b1", (h1,)),
            ("w2", (h2, h1)), ("b2", (h2,)),
            ("wp", (p, h2)), ("bp", (p,)),
            ("wv", (v, h2)), ("bv", (v,)),
        ]:
            size = int(np.prod(shape))
            setattr(net, name, floats[at:at + size].reshape(shape).copy())
            at += size
        return net

    def save(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        header = HEADER_NET.pack(
            NET_MAGIC, NET_VERSION, FEATURE_VERSION, N_FEATURES,
            self.h1, self.h2, POLICY_PARAMS, VALUE_OUT,
        )
        with open(path, "wb") as handle:
            handle.write(header)
            for arr in (self.w1, self.b1, self.w2, self.b2, self.wp, self.bp, self.wv, self.bv):
                handle.write(np.ascontiguousarray(arr, dtype="<f4").tobytes())

    def forward(self, x: np.ndarray):
        z1 = x @ self.w1.T + self.b1
        h1 = np.maximum(z1, 0.0)
        z2 = h1 @ self.w2.T + self.b2
        h2 = np.maximum(z2, 0.0)
        policy = h2 @ self.wp.T + self.bp
        value = np.tanh(h2 @ self.wv.T + self.bv)
        return z1, h1, z2, h2, policy, value


class Adam:
    def __init__(self, net: Net, lr: float = 2e-3):
        self.lr = lr
        self.t = 0
        self.m = {}
        self.v = {}
        for name in ("w1", "b1", "w2", "b2", "wp", "bp", "wv", "bv"):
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


def loss_and_grads(net: Net, data, indices, value_coef: float = 1.0):
    x, targets, seat_mask, idx, weights, action_mask = make_batch(data, indices)
    bsz = len(indices)
    z1, h1, z2, h2, policy, value = net.forward(x)
    # Gather factorised action logits: sum the 9 parameter logits per action.
    gathered = policy[np.arange(bsz)[:, None, None], idx]
    logits = gathered.sum(axis=2)
    masked_logits = np.where(action_mask, logits, -1e9)
    max_logit = masked_logits.max(axis=1, keepdims=True)
    exp_logits = np.exp(masked_logits - max_logit) * action_mask
    denom = np.maximum(exp_logits.sum(axis=1, keepdims=True), 1e-30)
    probs = exp_logits / denom
    policy_loss = -(weights * np.log(np.maximum(probs, 1e-30)) * action_mask).sum(axis=1).mean()

    dlogits = (probs - weights) * action_mask / bsz
    d_policy = np.zeros_like(policy)
    rows = np.broadcast_to(np.arange(bsz)[:, None], action_mask.shape)
    valid_rows = rows[action_mask]
    valid_idx = idx[action_mask]
    valid_grad = dlogits[action_mask]
    for slot in range(9):
        np.add.at(d_policy, (valid_rows, valid_idx[:, slot]), valid_grad)

    seat_count = np.maximum(seat_mask.sum(axis=1, keepdims=True), 1)
    diff = (value - targets) * seat_mask
    value_loss = (diff * diff).sum(axis=1, keepdims=True) / (seat_count * VALUE_OUT)
    value_loss = value_loss.mean()
    d_value = (2.0 * diff / (seat_count * VALUE_OUT * bsz)) * value_coef
    d_raw = d_value * (1.0 - value * value)

    grads = {}
    grads["wp"] = (d_policy.T @ h2).astype(np.float32)
    grads["bp"] = d_policy.sum(axis=0).astype(np.float32)
    dh2 = d_policy @ net.wp + d_raw @ net.wv
    grads["wv"] = (d_raw.T @ h2).astype(np.float32)
    grads["bv"] = d_raw.sum(axis=0).astype(np.float32)
    dz2 = dh2 * (z2 > 0)
    grads["w2"] = (dz2.T @ h1).astype(np.float32)
    grads["b2"] = dz2.sum(axis=0).astype(np.float32)
    dh1 = dz2 @ net.w2
    dz1 = dh1 * (z1 > 0)
    grads["w1"] = (dz1.T @ x).astype(np.float32)
    grads["b1"] = dz1.sum(axis=0).astype(np.float32)
    total = float(policy_loss + value_coef * value_loss)
    return total, float(policy_loss), float(value_loss), grads


def evaluate(net: Net, data, indices, batch: int):
    total = p = v = 0.0
    for start in range(0, len(indices), batch):
        part = indices[start:start + batch]
        x, targets, seat_mask, idx, weights, action_mask = make_batch(data, part)
        _, _, _, _, policy, value = net.forward(x)
        gathered = policy[np.arange(len(part))[:, None, None], idx]
        logits = gathered.sum(axis=2)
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
    print(json.dumps({"check": "ok", "first_loss": round(first, 4), "final_loss": round(total, 4), "policy": round(pl, 4), "value": round(vl, 4)}))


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
    parser.add_argument("--val-every", type=int, default=10, help="hold out games where game_index %% val_every == 0")
    parser.add_argument("--patience", type=int, default=2, help="early stop without val improvement; 0 disables")
    parser.add_argument("--max-samples", type=int, default=None)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        check()
        return
    if not args.replay or not args.out:
        parser.error("--replay and --out are required unless --check")
    net = Net.load(args.init) if args.init else Net(args.hidden1, args.hidden2, args.seed)
    data = load_replay(args.replay, args.max_samples)
    games = data["game_indices"]
    if args.val_every > 0 and len(np.unique(games)) > 2:
        val_mask = (games % args.val_every) == 0
        if val_mask.all() or not val_mask.any():
            val_mask = np.zeros(len(games), dtype=bool)
        train_idx = np.flatnonzero(~val_mask)
        val_idx = np.flatnonzero(val_mask)
    else:
        train_idx = np.arange(len(games))
        val_idx = np.array([], dtype=np.int64)
    rng = np.random.default_rng(args.seed)
    opt = Adam(net, args.lr)
    print(json.dumps({
        "samples": int(len(games)),
        "games": int(len(np.unique(games))),
        "train": int(len(train_idx)),
        "val": int(len(val_idx)),
        "hidden1": net.h1,
        "hidden2": net.h2,
    }), flush=True)
    final = None
    best_val = None
    best_state = None
    best_final = None
    stale = 0
    param_names = ("w1", "b1", "w2", "b2", "wp", "bp", "wv", "bv")
    for epoch in range(args.epochs):
        order = rng.permutation(train_idx)
        sums = [0.0, 0.0, 0.0]
        batches = 0
        for start in range(0, len(order), args.batch):
            batch_idx = order[start:start + args.batch]
            total, pl, vl, grads = loss_and_grads(net, data, batch_idx)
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
    print(json.dumps({"saved": str(out), "params": int(sum(arr.size for arr in (net.w1, net.b1, net.w2, net.b2, net.wp, net.bp, net.wv, net.bv))), "final": final}), flush=True)


if __name__ == "__main__":
    main()
