#!/usr/bin/env python3
"""PyTorch/GPU trainer for TGT replay files (TGTN v4 and legacy v3/v2).

Drop-in alternative to train.py for larger models or faster experiments.
Replay parsing and weight-file format stay identical to train.py; models are
exported to TGTN v4 (independent policy/value torsos, separate branches,
policy interaction tables and pricing branch) or legacy v3/v2 and remain
readable by the Rust/Wasm runtime.
"""
from __future__ import annotations

import argparse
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

PARAM_NAMES = np_train.PARAM_NAMES


def transform_targets(
    data,
    target_temp: float,
    target_top_k: int,
    value_target_mode: str = "td-lambda",
    search_value_mix: float = 0.25,
    td_lambda: float = 0.9,
) -> None:
    np_train.apply_value_targets(data, value_target_mode, search_value_mix, td_lambda)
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


def _truncate_scaled(shape, old: np.ndarray, rng, scale: float = 1.0) -> np.ndarray:
    """Copy old weights into the leading slice of a zero/random expanded matrix."""
    new = (rng.standard_normal(shape) * scale).astype(np.float32)
    new[:old.shape[0], :old.shape[1]] = old
    return new


def expand_numpy_net(
    old: np_train.Net,
    h1_new: int,
    h2_new: int,
    policy_hidden_new: int,
    value_hidden_new: int,
    seed: int,
) -> np_train.Net:
    if old.is_v4():
        if (h1_new, h2_new, policy_hidden_new, value_hidden_new) == (
            old.h1, old.h2, old.policy_hidden, old.value_hidden
        ):
            return old
        raise SystemExit("v4 checkpoint resizing is not supported; keep v4 widths or start from v3")
    if h1_new < old.h1 or h2_new < old.h2:
        raise SystemExit("expanded hidden sizes must be >= the checkpoint sizes")
    if old.policy_hidden > 0 and policy_hidden_new < old.policy_hidden:
        raise SystemExit("expanded policy branch must be >= the checkpoint branch")
    if old.value_hidden > 0 and value_hidden_new < old.value_hidden:
        raise SystemExit("expanded value branch must be >= the checkpoint branch")
    rng = np.random.default_rng(seed)
    net = np_train.Net(h1_new, h2_new, seed, policy_hidden=policy_hidden_new, value_hidden=value_hidden_new)
    # Shared torso: preserve the old function on the leading rows/columns.
    net.w1 = np.zeros((h1_new, np_train.N_FEATURES), dtype=np.float32)
    net.w1[:old.h1] = old.w1
    if h1_new > old.h1:
        net.w1[old.h1:] = (
            rng.standard_normal((h1_new - old.h1, np_train.N_FEATURES))
            * np.sqrt(2.0 / np_train.N_FEATURES)
        ).astype(np.float32)
    net.b1 = np.zeros(h1_new, dtype=np.float32)
    net.b1[:old.h1] = old.b1
    net.w2 = np.zeros((h2_new, h1_new), dtype=np.float32)
    net.w2[:old.h2, :old.h1] = old.w2
    if h2_new > old.h2:
        net.w2[old.h2:] = (
            rng.standard_normal((h2_new - old.h2, h1_new))
            * np.sqrt(2.0 / h1_new)
            * 0.5
        ).astype(np.float32)
    net.b2 = np.zeros(h2_new, dtype=np.float32)
    net.b2[:old.h2] = old.b2

    # Policy branch.
    if policy_hidden_new > 0:
        net.pol_w1 = (rng.standard_normal((policy_hidden_new, h2_new)) * np.sqrt(2.0 / h2_new)).astype(np.float32)
        net.pol_b1 = np.zeros(policy_hidden_new, dtype=np.float32)
        net.wp = np.zeros((np_train.POLICY_PARAMS, policy_hidden_new), dtype=np.float32)
        net.bp = old.bp.copy()
        if old.policy_hidden > 0:
            net.pol_w1[:old.policy_hidden, :old.h2] = old.pol_w1
            net.pol_b1[:old.policy_hidden] = old.pol_b1
            net.wp[:, :old.policy_hidden] = old.wp
        else:
            # Old direct head: identity embedding of old hidden2 into the new
            # policy hidden layer keeps the exact old policy initially.
            if policy_hidden_new < old.h2:
                raise SystemExit("policy_hidden must be >= old hidden2 to warm-start a direct head")
            net.pol_w1[:old.h2, :] = 0.0
            net.pol_w1[:old.h2, :old.h2] = np.eye(old.h2, dtype=np.float32)
            net.wp[:, :old.h2] = old.wp
    else:
        if old.policy_hidden > 0:
            raise SystemExit("cannot flatten a branched policy head into a direct head")
        net.pol_w1 = np.zeros((0, h2_new), dtype=np.float32)
        net.pol_b1 = np.zeros(0, dtype=np.float32)
        net.wp = np.zeros((np_train.POLICY_PARAMS, h2_new), dtype=np.float32)
        net.wp[:, :old.h2] = old.wp
        net.bp = old.bp.copy()

    # Value branch.
    if value_hidden_new > 0:
        net.val_w1 = (rng.standard_normal((value_hidden_new, h2_new)) * np.sqrt(2.0 / h2_new)).astype(np.float32)
        net.val_b1 = np.zeros(value_hidden_new, dtype=np.float32)
        net.wv = np.zeros((np_train.VALUE_OUT, value_hidden_new), dtype=np.float32)
        net.bv = old.bv.copy()
        if old.value_hidden > 0:
            net.val_w1[:old.value_hidden, :old.h2] = old.val_w1
            net.val_b1[:old.value_hidden] = old.val_b1
            net.wv[:, :old.value_hidden] = old.wv
        else:
            if value_hidden_new < old.h2:
                raise SystemExit("value_hidden must be >= old hidden2 to warm-start a direct head")
            net.val_w1[:old.h2, :] = 0.0
            net.val_w1[:old.h2, :old.h2] = np.eye(old.h2, dtype=np.float32)
            net.wv[:, :old.h2] = old.wv
    else:
        if old.value_hidden > 0:
            raise SystemExit("cannot flatten a branched value head into a direct head")
        net.val_w1 = np.zeros((0, h2_new), dtype=np.float32)
        net.val_b1 = np.zeros(0, dtype=np.float32)
        net.wv = np.zeros((np_train.VALUE_OUT, h2_new), dtype=np.float32)
        net.wv[:, :old.h2] = old.wv
        net.bv = old.bv.copy()

    net.price_w1 = old.price_w1.copy()
    net.price_b1 = old.price_b1.copy()
    net.price_wp = old.price_wp.copy()
    net.price_bp = old.price_bp.copy()
    return net


class TorchNet(torch.nn.Module):
    def __init__(
        self,
        h1: int,
        h2: int,
        numpy_net: np_train.Net | None = None,
        seed: int = 1,
        policy_hidden: int = 0,
        value_hidden: int = 0,
        v4: bool = False,
    ):
        super().__init__()
        if numpy_net is None:
            numpy_net = np_train.Net(
                h1, h2, seed, policy_hidden=policy_hidden, value_hidden=value_hidden, v4=v4
            )
        self.h1 = numpy_net.h1
        self.h2 = numpy_net.h2
        self.policy_hidden = numpy_net.policy_hidden
        self.value_hidden = numpy_net.value_hidden
        self.is_v4 = bool(numpy_net.is_v4())
        for name in PARAM_NAMES:
            arr = np.ascontiguousarray(getattr(numpy_net, name), dtype=np.float32)
            self.register_parameter(name, torch.nn.Parameter(torch.from_numpy(arr.copy())))

    @classmethod
    def from_numpy(cls, net: np_train.Net) -> "TorchNet":
        return cls(net.h1, net.h2, net)

    def to_numpy(self) -> np_train.Net:
        net = np_train.Net(
            self.h1, self.h2,
            policy_hidden=self.policy_hidden,
            value_hidden=self.value_hidden,
            v4=bool(self.interactions.numel() > 0 or self.val_torso_w1.numel() > 0),
        )
        for name in PARAM_NAMES:
            param = getattr(self, name)
            setattr(net, name, param.detach().cpu().numpy().astype(np.float32, copy=True))
        return net

    def forward_actions(self, x, idx, action_mask):
        z1 = x @ self.w1.t() + self.b1
        h1 = F.relu(z1)
        z2 = h1 @ self.w2.t() + self.b2
        h2 = F.relu(z2)
        if self.policy_hidden > 0:
            zpol = h2 @ self.pol_w1.t() + self.pol_b1
            hpol = F.relu(zpol)
            policy = hpol @ self.wp.t() + self.bp
        else:
            policy = h2 @ self.wp.t() + self.bp
        if self.is_v4:
            vz1 = x @ self.val_torso_w1.t() + self.val_torso_b1
            vh1 = F.relu(vz1)
            vz2 = vh1 @ self.val_torso_w2.t() + self.val_torso_b2
            vh2 = F.relu(vz2)
            value_torso = vh2
        else:
            value_torso = h2
        if self.value_hidden > 0:
            zval = value_torso @ self.val_w1.t() + self.val_b1
            hval = F.relu(zval)
            value = torch.tanh(hval @ self.wv.t() + self.bv)
        else:
            value = torch.tanh(value_torso @ self.wv.t() + self.bv)
        bsz, n_actions, _ = idx.shape
        flat_idx = idx.reshape(bsz, n_actions * 9)
        base_logits = torch.gather(policy, 1, flat_idx).reshape(bsz, n_actions, 9).sum(dim=2)
        is_set = idx[:, :, 0] == np_train.KIND_SET_PRICE_SLOT
        is_confirm = idx[:, :, 0] == np_train.KIND_CONFIRM_PRICES_SLOT
        is_price_raw = is_set | is_confirm
        if self.is_v4:
            kind = torch.clamp(idx[:, :, 0], 0, 30)
            tile = torch.clamp(idx[:, :, 1] - np_train.TILE_OFFSET, 0, 13)
            rotation = torch.clamp(idx[:, :, 2] - np_train.ROTATION_OFFSET, 0, 2)
            square = torch.clamp(idx[:, :, 3] - np_train.SQUARE_OFFSET, 0, 324)
            god = torch.clamp(idx[:, :, 4] - np_train.GOD_OFFSET, 0, 31)
            spec = torch.clamp(idx[:, :, 5] - np_train.SPEC_OFFSET, 0, 5)
            resource = torch.clamp(idx[:, :, 6] - np_train.RESOURCE_OFFSET, 0, 13)
            amount = torch.clamp(idx[:, :, 7] - np_train.AMOUNT_OFFSET, 0, 255)
            extra = torch.clamp(idx[:, :, 8] - np_train.EXTRA_OFFSET, 0, 15)
            inter_ids = torch.stack([
                np_train.INTERACTION_KIND_TILE + kind * 14 + tile,
                np_train.INTERACTION_KIND_ROTATION + kind * 3 + rotation,
                np_train.INTERACTION_KIND_SQUARE + kind * 325 + square,
                np_train.INTERACTION_KIND_GOD + kind * 32 + god,
                np_train.INTERACTION_KIND_SPEC + kind * 6 + spec,
                np_train.INTERACTION_KIND_RESOURCE + kind * 14 + resource,
                np_train.INTERACTION_KIND_AMOUNT + kind * 256 + amount,
                np_train.INTERACTION_KIND_EXTRA + kind * 16 + extra,
                np_train.INTERACTION_TILE_ROTATION + tile * 3 + rotation,
            ], dim=2)
            inter_logits = self.interactions[inter_ids].sum(dim=2)
            base_logits = base_logits + torch.where(
                is_price_raw, torch.zeros_like(inter_logits), inter_logits
            )
        zp = x @ self.price_w1.t() + self.price_b1
        hp = F.relu(zp)
        price_rows = hp @ self.price_wp.t() + self.price_bp
        is_price = is_price_raw & action_mask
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


def make_batch(data, indices, device: str):
    """Collate only the requested samples onto the target device."""
    indices = np.asarray(indices, dtype=np.int64)
    x_np = data["features"][indices]
    targets_np = data["value_targets"][indices]
    players_np = data["players"][indices]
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
    sums = weights.sum(axis=1, keepdims=True)
    weights = np.divide(weights, sums, out=np.zeros_like(weights), where=sums > 0)
    x = torch.from_numpy(np.ascontiguousarray(x_np)).to(device)
    targets = torch.from_numpy(np.ascontiguousarray(targets_np)).to(device)
    players = torch.from_numpy(np.ascontiguousarray(players_np)).long().to(device)
    seat_mask = torch.arange(np_train.VALUE_OUT, device=device)[None, :] < players[:, None]
    return {
        "x": x,
        "targets": targets,
        "seat_mask": seat_mask,
        "idx": torch.from_numpy(idx).to(device),
        "weights": torch.from_numpy(weights).to(device),
        "action_mask": torch.from_numpy(action_mask).to(device),
    }


def compute_loss(net: TorchNet, batch, value_coef: float = 1.0):
    logits, value = net.forward_actions(batch["x"], batch["idx"], batch["action_mask"])
    action_mask = batch["action_mask"]
    masked_logits = logits.masked_fill(~action_mask, -1e9)
    log_probs = F.log_softmax(masked_logits, dim=1)
    policy_loss = -(batch["weights"] * log_probs * action_mask).sum(dim=1).mean()
    seat_mask = batch["seat_mask"]
    seat_count = seat_mask.sum(dim=1, keepdim=True).clamp(min=1)
    diff = (value - batch["targets"]) * seat_mask
    value_loss = ((diff * diff).sum(dim=1, keepdim=True) / (seat_count * np_train.VALUE_OUT)).mean()
    return policy_loss + value_coef * value_loss, policy_loss.detach(), value_loss.detach()


def evaluate(net: TorchNet, data, indices: np.ndarray, batch_size: int, device: str):
    sums = {"total": 0.0, "policy": 0.0, "value": 0.0,
            "value_mae": 0.0, "value_sign_acc": 0.0, "policy_top1": 0.0,
            "terminal_mse": 0.0, "terminal_sign_acc": 0.0}
    count = 0
    net.eval()
    with torch.no_grad():
        for start in range(0, len(indices), batch_size):
            part = indices[start:start + batch_size]
            n_batch = max(1, len(part))
            batch = make_batch(data, part, device)
            logits, value = net.forward_actions(batch["x"], batch["idx"], batch["action_mask"])
            action_mask = batch["action_mask"]
            masked_logits = logits.masked_fill(~action_mask, -1e9)
            log_probs = F.log_softmax(masked_logits, dim=1)
            policy_loss = -(batch["weights"] * log_probs * action_mask).sum(dim=1).mean()
            seat_mask = batch["seat_mask"]
            seat_count = seat_mask.sum(dim=1, keepdim=True).clamp(min=1)
            diff = (value - batch["targets"]) * seat_mask
            value_loss = ((diff * diff).sum(dim=1, keepdim=True) / (seat_count * np_train.VALUE_OUT)).mean()
            mae = diff.abs().sum() / seat_mask.sum().clamp(min=1)
            sign_mask = seat_mask & (batch["targets"].abs() >= 0.05)
            sign_acc = ((value * batch["targets"] > 0) & sign_mask).sum() / sign_mask.sum().clamp(min=1)
            target_idx = batch["weights"].masked_fill(~action_mask, -1.0).argmax(dim=1)
            top1 = (masked_logits.argmax(dim=1) == target_idx).float().mean()
            if "terminal_value_targets" in data:
                term_targets = torch.from_numpy(
                    np.ascontiguousarray(data["terminal_value_targets"][part])
                ).to(device)
            else:
                term_targets = batch["targets"]
            term_diff = (value - term_targets) * seat_mask
            term_mse = ((term_diff * term_diff).sum(dim=1, keepdim=True) / (seat_count * np_train.VALUE_OUT)).mean()
            term_sign_mask = seat_mask & (term_targets.abs() >= 0.05)
            term_sign = ((value * term_targets > 0) & term_sign_mask).sum() / term_sign_mask.sum().clamp(min=1)
            sums["terminal_mse"] += float(term_mse) * n_batch
            sums["terminal_sign_acc"] += float(term_sign) * n_batch
            sums["total"] += float(policy_loss + value_loss) * n_batch
            sums["policy"] += float(policy_loss) * n_batch
            sums["value"] += float(value_loss) * n_batch
            sums["value_mae"] += float(mae) * n_batch
            sums["value_sign_acc"] += float(sign_acc) * n_batch
            sums["policy_top1"] += float(top1) * n_batch
            count += n_batch
    net.train()
    count = max(1, count)
    return {key: value / count for key, value in sums.items()}


def check() -> None:
    rng = np.random.default_rng(7)
    n = 4
    slots = rng.integers(0, 10, size=(n, 4, 9), dtype=np.int64)
    slots[:, :, 0] = np.array([24, 13, 0, 1], dtype=np.int64)
    slots[:, :, 1] = np.where(slots[:, :, 0] == 24, 697 + rng.integers(0, 14, size=(n, 4)), slots[:, :, 1])
    slots[:, :, 7] = np.where(slots[:, :, 0] == 24, 711 + rng.integers(0, 3, size=(n, 4)), slots[:, :, 7])
    weights = np.zeros((n, 4), dtype=np.float32)
    weights[:, :3] = 1.0 / 3.0
    data = {
        "features": rng.standard_normal((n, np_train.N_FEATURES)).astype(np.float32),
        "value_targets": rng.uniform(-1, 1, (n, np_train.VALUE_OUT)).astype(np.float32),
        "search_values": rng.uniform(-1, 1, (n, np_train.VALUE_OUT)).astype(np.float32),
        "game_indices": np.arange(n),
        "players": np.full(n, 2, dtype=np.int64),
        "action_slots": [slots[i].copy() for i in range(n)],
        "action_targets": [weights[i].copy() for i in range(n)],
    }
    for policy_hidden, value_hidden, v4 in [(0, 0, False), (12, 6, False), (12, 6, True)]:
        numpy_net = np_train.Net(8, 4, seed=3, policy_hidden=policy_hidden, value_hidden=value_hidden, v4=v4)
        if v4:
            numpy_net.interactions = (rng.standard_normal(np_train.POLICY_INTERACTIONS) * 0.05).astype(np.float32)
        numpy_net.price_w1 = (rng.standard_normal((np_train.PRICE_HIDDEN, np_train.N_FEATURES)) * 0.05).astype(np.float32)
        numpy_net.price_b1 = rng.standard_normal(np_train.PRICE_HIDDEN).astype(np.float32) * 0.1
        numpy_net.price_wp = rng.standard_normal((np_train.PRICE_ROWS, np_train.PRICE_HIDDEN)).astype(np.float32) * 0.1
        numpy_net.price_bp = rng.standard_normal(np_train.PRICE_ROWS).astype(np.float32) * 0.1
        torch_net = TorchNet.from_numpy(numpy_net)
        batch = make_batch(data, np.arange(n), "cpu")
        ids = np.arange(n)
        old_batch = np_train.make_batch(data, ids)
        logits_np, value_np, _ = np_train.forward_actions(numpy_net, old_batch[0], old_batch[3], old_batch[5])
        logits_t, value_t = torch_net.forward_actions(batch["x"], batch["idx"], batch["action_mask"])
        assert np.allclose(logits_np, logits_t.detach().numpy(), atol=1e-5), (policy_hidden, value_hidden, v4)
        assert np.allclose(value_np, value_t.detach().numpy(), atol=1e-5)
        loss, pl, vl = compute_loss(torch_net, batch)
        loss.backward()
        assert torch.isfinite(loss)
        path = Path(f"tgt_torch_check_{policy_hidden}_{value_hidden}_{int(v4)}.tmp")
        torch_net.to_numpy().save(path)
        loaded = np_train.Net.load(str(path))
        for name in PARAM_NAMES:
            assert getattr(loaded, name).shape == getattr(torch_net, name).shape, name
            assert np.allclose(getattr(loaded, name), getattr(torch_net, name).detach().numpy(), atol=1e-6), name
        path.unlink()
    print(json.dumps({"check": "ok", "device": "cpu"}))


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
    parser.add_argument("--arch", choices=["v3", "v4"], default="v4",
                        help="v4 adds policy interactions and an independent value torso; v3 is legacy branched")
    parser.add_argument("--policy-hidden", type=int, default=None,
                        help="separate policy branch width (default 128 for fresh models; keep init width when loading)")
    parser.add_argument("--value-hidden", type=int, default=None,
                        help="separate value branch width (default 128 for fresh models; keep init width when loading)")
    parser.add_argument("--expand-init", action="store_true", help="warm-start wider torso and/or branches from a smaller checkpoint")
    parser.add_argument("--val-every", type=int, default=10)
    parser.add_argument("--patience", type=int, default=2)
    parser.add_argument("--max-samples", type=int, default=None)
    parser.add_argument("--players", default="", help="optional comma-separated player counts to keep (e.g. 4)")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--pricing-head-only", action="store_true")
    parser.add_argument("--value-head-only", action="store_true")
    parser.add_argument("--freeze-torso", action="store_true")
    parser.add_argument("--anchor", type=float, default=0.0)
    parser.add_argument("--target-temp", type=float, default=1.0)
    parser.add_argument("--target-top-k", type=int, default=0)
    parser.add_argument("--value-target-mode", choices=["terminal", "search-blend", "td-lambda"], default="td-lambda",
                        help="terminal, search-value blend, or next-state bootstrapped value targets")
    parser.add_argument("--td-lambda", type=float, default=0.9, help="td-lambda return weight (1 = terminal Monte Carlo)")
    parser.add_argument("--search-value-mix", type=float, default=0.25,
                        help="search_value blend for search-blend mode")
    parser.add_argument("--select-metric", choices=["value", "terminal", "total", "policy"], default="value",
                        help="validation metric used for early stopping")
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
        default_ph = np_train.DEFAULT_POLICY_HIDDEN if args.arch == "v4" else 0
        default_vh = np_train.DEFAULT_VALUE_HIDDEN if args.arch == "v4" else 0
        want_ph = args.policy_hidden if args.policy_hidden is not None else (
            numpy_net.policy_hidden if numpy_net.policy_hidden > 0 else default_ph
        )
        want_vh = args.value_hidden if args.value_hidden is not None else (
            numpy_net.value_hidden if numpy_net.value_hidden > 0 else default_vh
        )
        if (want_h1, want_h2, want_ph, want_vh) != (
            numpy_net.h1, numpy_net.h2, numpy_net.policy_hidden, numpy_net.value_hidden
        ):
            if not args.expand_init:
                raise SystemExit("--init shape differs; pass --expand-init to widen it")
            numpy_net = expand_numpy_net(numpy_net, want_h1, want_h2, want_ph, want_vh, args.seed)
        if args.arch == "v4" and not numpy_net.is_v4():
            numpy_net = np_train.upgrade_to_v4(numpy_net)
        elif args.arch == "v3" and numpy_net.is_v4():
            raise SystemExit("--arch v3 cannot load a v4 checkpoint")
    else:
        h1 = args.hidden1 or np_train.DEFAULT_H1
        h2 = args.hidden2 or np_train.DEFAULT_H2
        ph = args.policy_hidden if args.policy_hidden is not None else np_train.DEFAULT_POLICY_HIDDEN
        vh = args.value_hidden if args.value_hidden is not None else np_train.DEFAULT_VALUE_HIDDEN
        numpy_net = np_train.Net(
            h1, h2, args.seed, policy_hidden=ph, value_hidden=vh, v4=(args.arch == "v4")
        )
    net = TorchNet.from_numpy(numpy_net).to(device)

    data = np_train.load_replay(args.replay, args.max_samples)
    transform_targets(
        data, args.target_temp, args.target_top_k,
        args.value_target_mode, args.search_value_mix, args.td_lambda,
    )
    games = data["game_indices"]
    keep = np.ones(len(games), dtype=bool)
    if args.players.strip():
        allowed = [int(v) for v in args.players.split(",") if v.strip()]
        keep &= np.isin(data["players"], allowed)
    if args.val_every > 0 and len(np.unique(games)) > 2:
        val_mask = np_train.validation_mask(data, args.val_every)
        train_idx = np.flatnonzero(keep & ~val_mask)
        val_idx = np.flatnonzero(keep & val_mask)
    else:
        train_idx = np.flatnonzero(keep)
        val_idx = np.array([], dtype=np.int64)
    if len(train_idx) == 0:
        raise SystemExit("no training samples matched the filters")
    print(json.dumps({
        "samples": int(len(games)), "kept": int(len(train_idx) + len(val_idx)),
        "games": int(len(np.unique(games[keep]))),
        "train": int(len(train_idx)), "val": int(len(val_idx)),
        "hidden1": net.h1, "hidden2": net.h2,
        "policy_hidden": net.policy_hidden, "value_hidden": net.value_hidden,
        "arch": "v4" if net.is_v4 else "v3",
    }), flush=True)

    train_names = list(PARAM_NAMES)
    if args.freeze_torso:
        train_names = [
            name for name in train_names
            if name not in ("w1", "b1", "w2", "b2", "val_torso_w1", "val_torso_b1", "val_torso_w2", "val_torso_b2")
        ]
    if args.pricing_head_only:
        train_names = [name for name in train_names if name.startswith("price_")]
    if args.value_head_only:
        train_names = [
            name for name in train_names
            if name in ("val_w1", "val_b1", "wv", "bv", "val_torso_w1", "val_torso_b1", "val_torso_w2", "val_torso_b2")
        ]
    anchor_base = {}
    for name in PARAM_NAMES:
        param = getattr(net, name)
        param.requires_grad = name in train_names
        if args.anchor > 0 and name in train_names:
            anchor_base[name] = param.detach().clone()
    optimizer = torch.optim.Adam([getattr(net, name) for name in train_names], lr=args.lr, betas=(0.9, 0.999), eps=1e-8)
    rng = np.random.default_rng(args.seed)
    best_val = None
    best_metric = None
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
            part = order[start:start + args.batch]
            batch = make_batch(data, part, device)
            optimizer.zero_grad(set_to_none=True)
            loss, pl, vl = compute_loss(net, batch)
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
        val = evaluate(net, data, val_idx, args.batch, device) if len(val_idx) else None
        final = {
            "epoch": epoch + 1,
            "loss": round(avg[0], 4),
            "loss_policy": round(avg[1], 4),
            "loss_value": round(avg[2], 4),
            **({
                "val_loss": round(val["total"], 4),
                "val_policy": round(val["policy"], 4),
                "val_value": round(val["value"], 4),
                "val_value_mae": round(val["value_mae"], 4),
                "val_value_sign_acc": round(val["value_sign_acc"], 4),
                "val_terminal_mse": round(val["terminal_mse"], 4),
                "val_terminal_sign_acc": round(val["terminal_sign_acc"], 4),
                "val_policy_top1": round(val["policy_top1"], 4),
            } if val is not None else {}),
        }
        print(json.dumps(final), flush=True)
        if val is not None and args.patience > 0:
            key = "terminal_mse" if args.select_metric == "terminal" else args.select_metric
            metric = val[key]
            if best_metric is None or metric < best_metric - 1e-4:
                best_metric = metric
                best_val = val
                best_state = {name: getattr(net, name).detach().clone() for name in PARAM_NAMES}
                best_final = final
                stale = 0
            else:
                stale += 1
                if stale >= args.patience:
                    print(json.dumps({"early_stop": epoch + 1, "best_epoch": best_final["epoch"],
                                      "best_val_metric": round(best_metric, 4)}), flush=True)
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
