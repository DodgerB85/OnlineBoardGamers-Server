#!/usr/bin/env python3
"""PyTorch/GPU trainer for TGT replay files (same TGTN v2 format).

Drop-in alternative to train.py for larger models or faster experiments.
Replay parsing and weight-file format stay identical to train.py; models are
exported back to TGTN v2 and remain readable by the Rust/Wasm runtime.
"""
from __future__ import annotations

import argparse
import gc
import json
import sys
import time
from pathlib import Path

import numpy as np

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import train as np_train  # noqa: E402

try:
    import torch
    import torch.nn.functional as F
except ImportError as exc:  # pragma: no cover
    raise SystemExit("train_torch.py needs PyTorch: pip install torch --index-url https://download.pytorch.org/whl/cu128") from exc

PARAM_NAMES = (
    "w1", "b1", "w2", "b2", "wp", "bp", "wv", "bv",
    "price_w1", "price_b1", "price_wp", "price_bp",
)


def transform_targets(data, target_temp: float, target_top_k: int) -> None:
    if target_top_k <= 0 and target_temp == 1.0:
        return
    for weights in data["action_targets"]:
        if target_top_k > 0 and len(weights) > target_top_k:
            keep = np.argsort(weights)[-target_top_k:]
            mask = np.zeros(len(weights), dtype=bool)
            mask[keep] = True
            weights[~mask] = 0.0
        if target_temp != 1.0:
            weights[:] = np.power(np.maximum(weights, 0.0), 1.0 / target_temp)
        total = weights.sum()
        if total > 0:
            weights /= total


def expand_numpy_net(old: np_train.Net, h1_new: int, h2_new: int, seed: int) -> np_train.Net:
    if h1_new < old.h1 or h2_new < old.h2:
        raise SystemExit("expanded hidden sizes must be >= the checkpoint sizes")
    rng = np.random.default_rng(seed)
    net = np_train.Net(h1_new, h2_new, seed)
    net.w1 = np.zeros((h1_new, np_train.N_FEATURES), dtype=np.float32)
    net.w1[:old.h1] = old.w1
    if h1_new > old.h1:
        net.w1[old.h1:] = (rng.standard_normal((h1_new - old.h1, np_train.N_FEATURES))
                           * np.sqrt(2.0 / np_train.N_FEATURES)).astype(np.float32)
    net.b1 = np.zeros(h1_new, dtype=np.float32)
    net.b1[:old.h1] = old.b1
    net.w2 = np.zeros((h2_new, h1_new), dtype=np.float32)
    net.w2[:old.h2, :old.h1] = old.w2
    if h2_new > old.h2:
        net.w2[old.h2:] = (rng.standard_normal((h2_new - old.h2, h1_new))
                           * np.sqrt(2.0 / h1_new) * 0.5).astype(np.float32)
    net.b2 = np.zeros(h2_new, dtype=np.float32)
    net.b2[:old.h2] = old.b2
    net.wp = np.zeros((np_train.POLICY_PARAMS, h2_new), dtype=np.float32)
    net.wp[:, :old.h2] = old.wp
    net.bp = old.bp.copy()
    net.wv = np.zeros((np_train.VALUE_OUT, h2_new), dtype=np.float32)
    net.wv[:, :old.h2] = old.wv
    net.bv = old.bv.copy()
    net.price_w1 = old.price_w1.copy()
    net.price_b1 = old.price_b1.copy()
    net.price_wp = old.price_wp.copy()
    net.price_bp = old.price_bp.copy()
    return net


class TorchNet(torch.nn.Module):
    def __init__(self, h1: int, h2: int, numpy_net: np_train.Net | None = None, seed: int = 1):
        super().__init__()
        if numpy_net is None:
            numpy_net = np_train.Net(h1, h2, seed)
        self.h1 = numpy_net.h1
        self.h2 = numpy_net.h2
        for name in PARAM_NAMES:
            arr = np.ascontiguousarray(getattr(numpy_net, name), dtype=np.float32)
            self.register_parameter(name, torch.nn.Parameter(torch.from_numpy(arr.copy())))

    @classmethod
    def from_numpy(cls, net: np_train.Net) -> "TorchNet":
        return cls(net.h1, net.h2, net)

    def to_numpy(self) -> np_train.Net:
        net = np_train.Net(self.h1, self.h2)
        for name in PARAM_NAMES:
            param = getattr(self, name)
            setattr(net, name, param.detach().cpu().numpy().astype(np.float32, copy=True))
        return net

    def forward_actions(self, x, idx, action_mask):
        z1 = x @ self.w1.t() + self.b1
        h1 = F.relu(z1)
        z2 = h1 @ self.w2.t() + self.b2
        h2 = F.relu(z2)
        policy = h2 @ self.wp.t() + self.bp
        value = torch.tanh(h2 @ self.wv.t() + self.bv)
        bsz, n_actions, _ = idx.shape
        flat_idx = idx.reshape(bsz, n_actions * 9)
        base_logits = torch.gather(policy, 1, flat_idx).reshape(bsz, n_actions, 9).sum(dim=2)
        price_x = x.clone()
        price_x[:, np_train.PRICE_FEATURE_MASK_START:np_train.PRICE_FEATURE_MASK_END] = 0.0
        zp = price_x @ self.price_w1.t() + self.price_b1
        hp = F.relu(zp)
        price_rows = hp @ self.price_wp.t() + self.price_bp
        is_set = idx[:, :, 0] == np_train.KIND_SET_PRICE_SLOT
        is_confirm = idx[:, :, 0] == np_train.KIND_CONFIRM_PRICES_SLOT
        is_price = (is_set | is_confirm) & action_mask
        zeros = torch.zeros_like(idx[:, :, 0])
        ones = torch.ones_like(idx[:, :, 0])
        kind_row = torch.where(is_set, ones, zeros)
        tile_row = 2 + torch.clamp(idx[:, :, 1] - np_train.PRICE_TILE_SLOT_START, 0, 13)
        amount_row = 16 + torch.clamp(idx[:, :, 7] - np_train.PRICE_AMOUNT_SLOT_START, 0, 3)
        kind_logit = torch.gather(price_rows, 1, kind_row)
        tile_logit = torch.gather(price_rows, 1, tile_row)
        amount_logit = torch.gather(price_rows, 1, amount_row)
        price_logits = kind_logit + torch.where(is_set, tile_logit + amount_logit, torch.zeros_like(kind_logit))
        logits = torch.where(is_price, price_logits, base_logits)
        return logits, value


def collate(data, device: str):
    max_actions = max(len(w) for w in data["action_targets"])
    n = len(data["action_slots"])
    idx = np.zeros((n, max_actions, 9), dtype=np.int64)
    weights = np.zeros((n, max_actions), dtype=np.float32)
    mask = np.zeros((n, max_actions), dtype=bool)
    for row, (slots, target) in enumerate(zip(data["action_slots"], data["action_targets"])):
        count = len(target)
        idx[row, :count] = slots
        weights[row, :count] = target
        mask[row, :count] = True
    sums = weights.sum(axis=1, keepdims=True)
    weights = np.divide(weights, sums, out=np.zeros_like(weights), where=sums > 0)
    to_t = lambda arr: torch.from_numpy(arr).to(device)
    x = to_t(data["features"])
    targets = to_t(data["value_targets"])
    players = torch.from_numpy(data["players"]).long().to(device)
    seat_mask = torch.arange(np_train.VALUE_OUT, device=device)[None, :] < players[:, None]
    return {
        "x": x,
        "targets": targets,
        "seat_mask": seat_mask,
        "idx": to_t(idx),
        "weights": to_t(weights),
        "action_mask": to_t(mask),
    }


def compute_loss(net: TorchNet, batch, indices: torch.Tensor, value_coef: float = 1.0):
    x = batch["x"][indices]
    targets = batch["targets"][indices]
    seat_mask = batch["seat_mask"][indices]
    idx = batch["idx"][indices]
    weights = batch["weights"][indices]
    action_mask = batch["action_mask"][indices]
    logits, value = net.forward_actions(x, idx, action_mask)
    masked_logits = logits.masked_fill(~action_mask, -1e9)
    log_probs = F.log_softmax(masked_logits, dim=1)
    policy_loss = -(weights * log_probs * action_mask).sum(dim=1).mean()
    seat_count = seat_mask.sum(dim=1, keepdim=True).clamp(min=1)
    diff = (value - targets) * seat_mask
    value_loss = ((diff * diff).sum(dim=1, keepdim=True) / (seat_count * np_train.VALUE_OUT)).mean()
    return policy_loss + value_coef * value_loss, policy_loss.detach(), value_loss.detach()


def evaluate(net: TorchNet, batch, indices: np.ndarray, batch_size: int, device: str):
    total = policy = value = 0.0
    net.eval()
    with torch.no_grad():
        for start in range(0, len(indices), batch_size):
            part = torch.as_tensor(indices[start:start + batch_size], dtype=torch.long, device=device)
            loss, pl, vl = compute_loss(net, batch, part)
            total += float(loss) * len(part)
            policy += float(pl) * len(part)
            value += float(vl) * len(part)
    net.train()
    n = max(1, len(indices))
    return total / n, policy / n, value / n


def check() -> None:
    rng = np.random.default_rng(7)
    n = 4
    numpy_net = np_train.Net(8, 4, seed=3)
    numpy_net.price_w1 = (rng.standard_normal((np_train.PRICE_HIDDEN, np_train.N_FEATURES)) * 0.05).astype(np.float32)
    numpy_net.price_b1 = rng.standard_normal(np_train.PRICE_HIDDEN).astype(np.float32) * 0.1
    numpy_net.price_wp = rng.standard_normal((np_train.PRICE_ROWS, np_train.PRICE_HIDDEN)).astype(np.float32) * 0.1
    numpy_net.price_bp = rng.standard_normal(np_train.PRICE_ROWS).astype(np.float32) * 0.1
    torch_net = TorchNet.from_numpy(numpy_net)
    slots = rng.integers(0, 10, size=(n, 4, 9), dtype=np.int64)
    slots[:, :, 0] = np.array([24, 13, 0, 1], dtype=np.int64)
    slots[:, :, 1] = np.where(slots[:, :, 0] == 24, 697 + rng.integers(0, 14, size=(n, 4)), slots[:, :, 1])
    slots[:, :, 7] = np.where(slots[:, :, 0] == 24, 711 + rng.integers(0, 3, size=(n, 4)), slots[:, :, 7])
    mask = np.ones((n, 4), dtype=bool)
    mask[:, 3] = False
    weights = np.zeros((n, 4), dtype=np.float32)
    weights[:, :3] = 1.0 / 3.0
    data = {
        "features": rng.standard_normal((n, np_train.N_FEATURES)).astype(np.float32),
        "value_targets": rng.uniform(-1, 1, (n, np_train.VALUE_OUT)).astype(np.float32),
        "game_indices": np.arange(n),
        "players": np.full(n, 2, dtype=np.int64),
        "action_slots": [slots[i].copy() for i in range(n)],
        "action_targets": [weights[i].copy() for i in range(n)],
    }
    batch = collate(data, "cpu")
    ids = torch.arange(n)
    old_batch = np_train.make_batch(data, np.arange(n))
    logits_np, value_np, _ = np_train.forward_actions(numpy_net, old_batch[0], old_batch[3], old_batch[5])
    logits_t, value_t = torch_net.forward_actions(batch["x"], batch["idx"], batch["action_mask"])
    assert np.allclose(logits_np, logits_t.detach().numpy(), atol=1e-5)
    assert np.allclose(value_np, value_t.detach().numpy(), atol=1e-5)
    loss, pl, vl = compute_loss(torch_net, batch, ids)
    loss.backward()
    assert torch.isfinite(loss)
    path = Path("tgt_torch_check.tmp")
    torch_net.to_numpy().save(path)
    loaded = np_train.Net.load(str(path))
    for name in PARAM_NAMES:
        assert np.allclose(getattr(loaded, name), getattr(torch_net, name).detach().numpy(), atol=1e-6), name
    path.unlink()
    print(json.dumps({"check": "ok", "device": "cpu", "loss": round(float(loss.detach()), 6)}))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--replay", nargs="+", help="replay shard files")
    parser.add_argument("--out", help="output weight path")
    parser.add_argument("--init", help="warm-start TGTN checkpoint")
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--batch", type=int, default=512)
    parser.add_argument("--lr", type=float, default=2e-3)
    parser.add_argument("--hidden1", type=int, default=None)
    parser.add_argument("--hidden2", type=int, default=None)
    parser.add_argument("--expand-init", action="store_true", help="expand a smaller checkpoint into wider hidden layers")
    parser.add_argument("--val-every", type=int, default=10)
    parser.add_argument("--patience", type=int, default=2)
    parser.add_argument("--max-samples", type=int, default=None)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--pricing-head-only", action="store_true")
    parser.add_argument("--value-head-only", action="store_true")
    parser.add_argument("--freeze-torso", action="store_true")
    parser.add_argument("--anchor", type=float, default=0.0)
    parser.add_argument("--target-temp", type=float, default=1.0)
    parser.add_argument("--target-top-k", type=int, default=0)
    parser.add_argument("--device", default="auto", help="auto, cpu or cuda")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        check()
        return
    if not args.replay or not args.out:
        parser.error("--replay and --out are required unless --check")
    if args.device == "auto":
        device = "cuda" if torch.cuda.is_available() else "cpu"
    else:
        device = args.device
    if device.startswith("cuda") and not torch.cuda.is_available():
        raise SystemExit("CUDA is not available")
    print(json.dumps({"device": device, "cuda": torch.cuda.get_device_name(0) if device.startswith("cuda") else None}), flush=True)

    if args.init:
        numpy_net = np_train.Net.load(args.init)
        want_h1 = args.hidden1 or numpy_net.h1
        want_h2 = args.hidden2 or numpy_net.h2
        if want_h1 != numpy_net.h1 or want_h2 != numpy_net.h2:
            if not args.expand_init:
                raise SystemExit("--init hidden size differs; pass --expand-init to widen it")
            numpy_net = expand_numpy_net(numpy_net, want_h1, want_h2, args.seed)
    else:
        h1 = args.hidden1 or np_train.DEFAULT_H1
        h2 = args.hidden2 or np_train.DEFAULT_H2
        numpy_net = np_train.Net(h1, h2, args.seed)
    net = TorchNet.from_numpy(numpy_net).to(device)

    data = np_train.load_replay(args.replay, args.max_samples)
    transform_targets(data, args.target_temp, args.target_top_k)
    games = data["game_indices"]
    if args.val_every > 0 and len(np.unique(games)) > 2:
        val_mask = np_train.validation_mask(data, args.val_every)
        train_idx = np.flatnonzero(~val_mask)
        val_idx = np.flatnonzero(val_mask)
    else:
        train_idx = np.arange(len(games))
        val_idx = np.array([], dtype=np.int64)
    batch = collate(data, device)
    print(json.dumps({
        "samples": int(len(games)), "games": int(len(np.unique(games))),
        "train": int(len(train_idx)), "val": int(len(val_idx)),
        "hidden1": net.h1, "hidden2": net.h2,
    }), flush=True)
    del data
    gc.collect()
    if device.startswith("cuda"):
        torch.cuda.empty_cache()

    train_names = list(PARAM_NAMES)
    if args.freeze_torso:
        train_names = [name for name in train_names if name not in ("w1", "b1", "w2", "b2")]
    if args.pricing_head_only:
        train_names = [name for name in train_names if name.startswith("price_")]
    if args.value_head_only:
        train_names = [name for name in train_names if name in ("wv", "bv")]
    anchor_base = {}
    for name in PARAM_NAMES:
        param = getattr(net, name)
        param.requires_grad = name in train_names
        if args.anchor > 0 and name in train_names:
            anchor_base[name] = param.detach().clone()
    optimizer = torch.optim.Adam([getattr(net, name) for name in train_names], lr=args.lr, betas=(0.9, 0.999), eps=1e-8)
    rng = np.random.default_rng(args.seed)
    best_val = None
    best_state = None
    best_final = None
    stale = 0
    started = time.time()
    for epoch in range(args.epochs):
        net.train()
        order = rng.permutation(train_idx)
        sums = [0.0, 0.0, 0.0]
        batches = 0
        for start in range(0, len(order), args.batch):
            part = torch.as_tensor(order[start:start + args.batch], dtype=torch.long, device=device)
            optimizer.zero_grad(set_to_none=True)
            loss, pl, vl = compute_loss(net, batch, part)
            anchor_penalty = None
            if anchor_base:
                anchor_penalty = 0.5 * args.anchor * sum(
                    (getattr(net, name) - anchor_base[name]).pow(2).sum() for name in train_names
                )
                (loss + anchor_penalty).backward()
            else:
                loss.backward()
            optimizer.step()
            sums[0] += float(loss.detach())
            sums[1] += float(pl)
            sums[2] += float(vl)
            batches += 1
        avg = [value / max(1, batches) for value in sums]
        val = evaluate(net, batch, val_idx, args.batch, device) if len(val_idx) else None
        final = {
            "epoch": epoch + 1,
            "loss": round(avg[0], 4),
            "loss_policy": round(avg[1], 4),
            "loss_value": round(avg[2], 4),
            **({
                "val_loss": round(val[0], 4),
                "val_policy": round(val[1], 4),
                "val_value": round(val[2], 4),
            } if val is not None else {}),
        }
        print(json.dumps(final), flush=True)
        if val is not None and args.patience > 0:
            if best_val is None or val[0] < best_val - 1e-4:
                best_val = val[0]
                best_state = {name: getattr(net, name).detach().clone() for name in PARAM_NAMES}
                best_final = final
                stale = 0
            else:
                stale += 1
                if stale >= args.patience:
                    print(json.dumps({"early_stop": epoch + 1, "best_epoch": best_final["epoch"],
                                      "best_val_loss": round(best_val, 4)}), flush=True)
                    break
    if best_state is not None:
        with torch.no_grad():
            for name, value in best_state.items():
                getattr(net, name).copy_(value)
        final = best_final
    out_path = Path(args.out)
    net.to_numpy().save(out_path)
    params = int(sum(getattr(net, name).numel() for name in PARAM_NAMES))
    print(json.dumps({"saved": str(out_path), "params": params, "seconds": round(time.time() - started, 2),
                      "device": device, "final": final}), flush=True)


if __name__ == "__main__":
    main()
