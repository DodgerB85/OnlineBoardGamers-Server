"""AlphaZero-style training loop for the PPF engine (ported from bob-app).

Each generation: `selfplay play` (Rust, CPU threads) writes samples with the
current weights, the MLP trains on a sliding window of recent samples (GPU),
and the new weights are exported for the next generation. Every few
generations the net plays rollout search and its own past self.

    cargo build --release --bin selfplay
    python train/az.py --run runs/az1            # start or resume
    python train/az.py --run runs/az1 --check    # self-check, no training

Files under the run directory: data/gen_NNNN.bin (samples),
weights/gen_NNNN.bin (Rust format, see src/net.rs), model.pt (trainer state),
log.jsonl (one line per generation).
"""

import argparse
import json
import os
import struct
import subprocess
import tempfile
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parent.parent
SELFPLAY = ROOT / "target" / "release" / "selfplay"
SEATS = 5


def load_samples(path):
    """Read a PPFZ file (format in src/az.rs `write_samples`)."""
    b = Path(path).read_bytes()
    assert b[:4] == b"PPFZ", path
    n, obs_size, policy_size = struct.unpack_from("<3I", b, 4)
    at = 16

    def take(dtype, count):
        nonlocal at
        a = np.frombuffer(b, dtype=dtype, count=count, offset=at)
        at += a.nbytes
        return a

    out = {"obs_size": obs_size, "policy_size": policy_size, "n": n}
    for name in ("obs", "pol"):
        off = take("<u4", n + 1)
        out[name + "_off"] = off.astype(np.int64)
        out[name + "_idx"] = take("<u2", int(off[-1])).astype(np.int64)
        out[name + "_val"] = take("<f4", int(off[-1]))
    out["players"] = take("u1", n).astype(np.int64)
    out["value"] = take("<f4", n * SEATS).reshape(n, SEATS)
    assert at == len(b), f"{path}: {len(b) - at} trailing bytes"
    return out


class Window:
    """Recent samples kept on the GPU as flat sparse arrays."""

    def __init__(self, max_samples, device):
        self.max_samples, self.device, self.parts = max_samples, device, []

    def add(self, s):
        t = lambda a: torch.as_tensor(np.array(a), device=self.device)
        self.parts.append({k: t(v) if isinstance(v, np.ndarray) else v for k, v in s.items()})
        while sum(p["n"] for p in self.parts) - self.parts[0]["n"] >= self.max_samples:
            self.parts.pop(0)
        self._merge()

    def _merge(self):
        cat = lambda k: torch.cat([p[k] for p in self.parts])
        self.n = sum(p["n"] for p in self.parts)
        # Older data is narrower: newer observation features are appended at the end.
        self.obs_size, self.policy_size = max(p["obs_size"] for p in self.parts), self.parts[0]["policy_size"]
        for name in ("obs", "pol"):
            offs, base = [], 0
            for p in self.parts:
                offs.append(p[name + "_off"][:-1] + base)
                base += int(p[name + "_off"][-1])
            setattr(self, name + "_start", torch.cat(offs))
            setattr(self, name + "_len", torch.cat([p[name + "_off"].diff() for p in self.parts]))
            setattr(self, name + "_idx", cat(name + "_idx"))
            setattr(self, name + "_val", cat(name + "_val"))
        self.players, self.value = cat("players"), cat("value")
        # The GPU shares system memory: cached copies of old windows grew to ~85 GB and got the trainer killed.
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    def _dense(self, name, rows, width):
        start, length = getattr(self, name + "_start")[rows], getattr(self, name + "_len")[rows]
        b = len(rows)
        row = torch.repeat_interleave(torch.arange(b, device=self.device), length)
        first = torch.repeat_interleave(torch.cumsum(length, 0) - length, length)
        flat = torch.repeat_interleave(start, length) + torch.arange(len(row), device=self.device) - first
        dense = torch.zeros(b, width, device=self.device)
        dense[row, getattr(self, name + "_idx")[flat]] = getattr(self, name + "_val")[flat]
        mask = torch.zeros(b, width, dtype=torch.bool, device=self.device)
        mask[row, getattr(self, name + "_idx")[flat]] = True
        return dense, mask

    def batch(self, size):
        rows = torch.randint(0, self.n, (size,), device=self.device)
        obs, _ = self._dense("obs", rows, self.obs_size)
        policy, legal = self._dense("pol", rows, self.policy_size)
        seats = torch.arange(SEATS, device=self.device)[None, :] < self.players[rows][:, None]
        # Last column "nobody": the share the seats lost to discounting or a game that never ended.
        value = self.value[rows]
        value = torch.cat([value, (1 - value.sum(1, keepdim=True)).clamp(min=0)], 1)
        seats = torch.cat([seats, torch.ones_like(seats[:, :1])], 1)
        return obs, policy, legal, value, seats


class Mlp(nn.Module):
    """Must match src/net.rs."""

    def __init__(self, obs_size, policy_size, hidden=256):
        super().__init__()
        self.l1, self.l2 = nn.Linear(obs_size, hidden), nn.Linear(hidden, hidden)
        self.policy, self.value = nn.Linear(hidden, policy_size), nn.Linear(hidden, SEATS + 1)

    def forward(self, x):
        h = F.relu(self.l2(F.relu(self.l1(x))))
        return self.policy(h), self.value(h)


def masked_ce(logits, target, mask):
    """Cross-entropy of `target` (zero outside `mask`) against masked logits."""
    logp = F.log_softmax(logits.masked_fill(~mask, -1e9), dim=1)
    return -(target * logp.masked_fill(~mask, 0.0)).sum(1).mean()


def export(model, path):
    """Rust weights file: header then f32 arrays in net.rs order."""
    header = b"PPFM" + struct.pack("<4I", model.l1.in_features, model.l1.out_features, model.policy.out_features, SEATS + 1)
    arrays = [model.l1.weight.T, model.l1.bias, model.l2.weight, model.l2.bias,
              model.policy.weight, model.policy.bias, model.value.weight, model.value.bias]
    tmp = f"{path}.tmp"
    with open(tmp, "wb") as f:
        f.write(header)
        for a in arrays:
            f.write(a.detach().float().cpu().contiguous().numpy().astype("<f4").tobytes())
    os.replace(tmp, path)


def train(model, opt, window, steps, batch):
    model.train()
    totals = np.zeros(2)
    for _ in range(steps):
        obs, policy, legal, value, seats = window.batch(batch)
        plog, vlog = model(obs)
        lp, lv = masked_ce(plog, policy, legal), masked_ce(vlog, value, seats)
        opt.zero_grad(set_to_none=True)
        (lp + lv).backward()
        opt.step()
        totals += [lp.item(), lv.item()]
    return totals / max(steps, 1)


@torch.no_grad()
def evaluate(model, window, size=8192):
    """Losses on a batch of `window` (no training)."""
    model.eval()
    obs, policy, legal, value, seats = window.batch(size)
    plog, vlog = model(obs)
    return masked_ce(plog, policy, legal).item(), masked_ce(vlog, value, seats).item()


def selfplay(*args):
    # stderr passes through, so engine errors land in the run's log.
    out = subprocess.run([str(SELFPLAY), *map(str, args)], check=True, stdout=subprocess.PIPE, text=True)
    return json.loads(out.stdout.strip().splitlines()[-1])


def check(device):
    """Train a few steps on rollout self-play, export, and make sure the Rust
    net gives the same outputs as PyTorch and plays an eval game."""
    tmp = Path(tempfile.mkdtemp(prefix="ppf_az_check_"))
    selfplay("play", "--out", tmp / "d.bin", "--games", 8, "--full-sims", 16, "--fast-sims", 4)
    s = load_samples(tmp / "d.bin")
    w = Window(100_000, device)
    w.add(s)
    obs, policy, legal, value, seats = w.batch(64)
    assert torch.allclose(policy.sum(1), torch.ones(64, device=device), atol=1e-3)
    assert (policy[~legal] == 0).all() and torch.allclose(value.sum(1), torch.ones(64, device=device), atol=1e-4)
    model = Mlp(s["obs_size"], s["policy_size"]).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=1e-3)
    first = train(model, opt, w, 1, 256)
    last = train(model, opt, w, 60, 256)
    assert last.sum() < first.sum(), (first, last)
    export(model, tmp / "w.bin")
    model.eval()
    with torch.no_grad():
        plog, vlog = model(obs)
    with open(tmp / "in.bin", "wb") as f:
        for i in range(16):
            n, slots = int(seats[i].sum()) - 1, legal[i].nonzero().flatten().tolist()
            f.write(struct.pack(f"<2I{len(slots)}I", n, len(slots), *slots))
            f.write(obs[i].cpu().numpy().astype("<f4").tobytes())
    out = subprocess.run([str(SELFPLAY), "infer", "--weights", tmp / "w.bin", "--input", tmp / "in.bin"],
                         check=True, capture_output=True, text=True).stdout.splitlines()
    for i, line in enumerate(out):
        r = json.loads(line)
        n = int(seats[i].sum()) - 1
        want_v = torch.softmax(torch.cat([vlog[i, :n], vlog[i, SEATS:]]), 0)[:n].cpu()
        want_l = plog[i][legal[i]].cpu()
        assert torch.allclose(torch.tensor(r["value"][:n]), want_v, atol=1e-4), (i, r["value"], want_v)
        assert torch.allclose(torch.tensor(r["logits"]), want_l, atol=1e-3), i
    print("check ok:", first.round(3), "->", last.round(3),
          selfplay("eval", "--weights", tmp / "w.bin", "--games", 2, "--sims", 16))


def widen(old, new):
    """A checkpoint tensor fitted to `new`: observation features are only appended,
    so an input layer that grew gets zero input columns and computes what it did."""
    if old.shape == new.shape:
        return old
    assert old.dim() == 2 and old.shape[0] == new.shape[0] and old.shape[1] < new.shape[1], (old.shape, new.shape)
    return torch.cat([old, old.new_zeros(old.shape[0], new.shape[1] - old.shape[1])], 1)


def make_model(arch, obs_size, policy_size):
    if arch == "mlp":
        return Mlp(obs_size, policy_size)
    import bakeoff  # imports this module: only at call time
    return {"tf64vis": lambda: bakeoff.VisibleCardTransformer(obs_size, policy_size, d=64),
            "tf128vis": lambda: bakeoff.VisibleCardTransformer(obs_size, policy_size)}[arch]()


def export_any(model, path):
    if isinstance(model, Mlp):
        return export(model, path)
    import bakeoff
    tmp = f"{path}.tmp"
    bakeoff.export_tf(model, tmp)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--gens", type=int, default=1000)
    ap.add_argument("--games", type=int, default=256, help="self-play games per generation")
    ap.add_argument("--players", default="2,3,4,5")
    ap.add_argument("--threads", type=int, default=os.cpu_count())
    ap.add_argument("--full-sims", type=int, default=400)
    ap.add_argument("--fast-sims", type=int, default=80)
    ap.add_argument("--worlds", type=int, default=4, help="determinizations per decision")
    ap.add_argument("--gamma", type=float, default=0.999,
                    help="value discount per step so the leader wants to finish (1 = off); see README 'Value discount'")
    ap.add_argument("--mix-pct", type=int, default=50,
                    help="starting percent of each leaf value from a random rollout (net value is weak early on)")
    ap.add_argument("--mix-step", type=int, default=10,
                    help="after each eval: lower the rollout share this much if the net clearly beats rollout "
                         "search at 2p, raise it if it clearly loses (0 keeps it fixed)")
    ap.add_argument("--window", type=int, default=300_000, help="samples kept for training")
    ap.add_argument("--reuse", type=float, default=1.0, help="times each new sample is trained on")
    ap.add_argument("--batch", type=int, default=512)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--eval-every", type=int, default=40)
    ap.add_argument("--eval-games", type=int, default=50, help="setups per eval (each played once per seat)")
    ap.add_argument("--eval-past", type=int, default=50, help="also play the net from this many generations ago")
    ap.add_argument("--eval-ref-gen", type=int, default=0, help="also play this fixed generation's net (0: off)")
    ap.add_argument("--arch", help="mlp or a bakeoff.py transformer (tf64vis, tf128vis); default: the checkpoint's, else mlp")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    if a.check:
        return check(device)

    run = Path(a.run)
    (run / "data").mkdir(parents=True, exist_ok=True)
    (run / "weights").mkdir(exist_ok=True)
    ck = torch.load(run / "model.pt", map_location=device) if (run / "model.pt").exists() else None
    gen = ck["gen"] if ck else 0
    arch = a.arch or (ck or {}).get("arch", "mlp")
    # --mix-step 0 pins the share at --mix-pct; otherwise it resumes from the checkpoint.
    mix = ck.get("mix", a.mix_pct) if ck and a.mix_step else a.mix_pct
    # Resume: refill the window with the newest data files.
    window, recent, total = Window(a.window, device), [], 0
    for f in sorted(run.joinpath("data").glob("gen_*.bin"), reverse=True):
        if total >= a.window:
            break
        recent.insert(0, f)
        total += struct.unpack_from("<I", f.read_bytes()[:8], 4)[0]
    for f in recent:
        window.add(load_samples(f))
    model = opt = None
    sp_args = ["--players", a.players, "--threads", a.threads, "--worlds", a.worlds,
               "--gamma-permille", round(a.gamma * 1000)]
    for gen_i in range(gen, gen + a.gens):
        t0 = time.time()
        weights = run / "weights" / f"gen_{gen_i:04d}.bin"
        data = run / "data" / f"gen_{gen_i:04d}.bin"
        sp = selfplay("play", "--out", data, "--games", a.games, "--seed", gen_i + 1,
                      "--full-sims", a.full_sims, "--fast-sims", a.fast_sims, "--mix-pct", mix, *sp_args,
                      *(["--weights", weights] if weights.exists() else []))
        t_play = time.time() - t0
        s = load_samples(data)
        val = None
        if model is not None:  # newest games are unseen: a held-out check
            fresh = Window(s["n"], device)
            fresh.add(s)
            val = evaluate(model, fresh)
        window.add(s)
        if model is None:
            model = make_model(arch, s["obs_size"], s["policy_size"]).to(device)
            opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-4)
            if ck:
                model.load_state_dict({k: widen(v, model.state_dict()[k]) for k, v in ck["model"].items()})
                if "opt" in ck:  # a model started from bakeoff.py weights has none
                    params = list(model.parameters())
                    for i, st in ck["opt"]["state"].items():
                        for k in ("exp_avg", "exp_avg_sq"):
                            st[k] = widen(st[k], params[i])
                    opt.load_state_dict(ck["opt"])
                for g in opt.param_groups:  # --lr wins over the saved rate
                    g["lr"] = a.lr
        steps = max(1, int(s["n"] * a.reuse / a.batch))
        loss_p, loss_v = train(model, opt, window, steps, a.batch)
        new = run / "weights" / f"gen_{gen_i + 1:04d}.bin"
        export_any(model, new)
        line = {
            "gen": gen_i + 1, "selfplay": sp, "window": window.n, "steps": steps,
            "loss_policy": round(loss_p, 4), "loss_value": round(loss_v, 4),
            **({"val_policy": round(val[0], 4), "val_value": round(val[1], 4)} if val else {}),
            "t_play": round(t_play, 1), "mix_pct": mix,
        }
        if (gen_i + 1) % a.eval_every == 0:
            ev = ["eval", "--weights", new, "--games", a.eval_games, "--sims", a.full_sims,
                  "--threads", a.threads, "--worlds", a.worlds, "--mix-pct", mix, "--seed", gen_i + 1,
                  "--gamma-permille", round(a.gamma * 1000)]
            if a.mix_step:  # the match only steers the rollout share
                # 2p only: the net already clearly beats rollout search at 4p.
                r = line["vs_rollout_2p"] = selfplay(*ev, "--players", 2)
                edge = (r["share"] - r["fair"]) / max(r["ci95"], 1e-6)  # beyond +-1: outside the 95% interval
                if edge > 1:
                    mix = max(0, mix - a.mix_step)
                elif edge < -1:
                    mix = min(100, mix + a.mix_step)
            past = run / "weights" / f"gen_{gen_i + 1 - a.eval_past:04d}.bin"
            if past.exists():
                line[f"vs_past{a.eval_past}_3p"] = selfplay(*ev, "--players", 3, "--vs", past)
            ref = run / "weights" / f"gen_{a.eval_ref_gen:04d}.bin"
            if a.eval_ref_gen and ref.exists():  # a fixed opponent, so progress adds up across tests
                line[f"vs_gen{a.eval_ref_gen}_3p"] = selfplay(*ev, "--players", 3, "--vs", ref)
        torch.save({"gen": gen_i + 1, "mix": mix, "arch": arch, "model": model.state_dict(), "opt": opt.state_dict()},
                   run / "model.pt.tmp")
        os.replace(run / "model.pt.tmp", run / "model.pt")
        line["t_total"] = round(time.time() - t0, 1)
        with open(run / "log.jsonl", "a") as f:
            f.write(json.dumps(line) + "\n")
        print(json.dumps(line), flush=True)


if __name__ == "__main__":
    main()
