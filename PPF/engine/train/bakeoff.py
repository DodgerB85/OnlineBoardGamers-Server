"""Offline architecture bake-off on stored self-play samples.

Trains each candidate net from scratch on the same samples and reports
held-out policy/value loss, to tell whether the net or the data limits play.

    python train/bakeoff.py --run runs/az2 --first-gen 1144 --steps 30000

Prints one JSON line per evaluation. The newest --val-gens files are held out.
"""

import argparse
import json
import struct
import subprocess
import tempfile
import time
from pathlib import Path

import torch
import torch.nn as nn

from az import SEATS, SELFPLAY, Mlp, Window, evaluate, load_samples, selfplay, train

# Observation layout (src/state/rl.rs): per-card block, per-seat block, globals.
CARDS, CARD_F, SEAT_F = 157, 50, 69


class CardTransformer(nn.Module):
    """Reads the observation as tokens: one per card, one per seat, one global.
    Each token type has its own input projection plus a learned embedding per
    token (which card, which seat), so cards alike can share what is learned."""

    def __init__(self, obs_size, policy_size, d=128, layers=3, heads=4):
        super().__init__()
        self.g_size = obs_size - CARDS * CARD_F - SEATS * SEAT_F
        self.card, self.seat, self.glob = nn.Linear(CARD_F, d), nn.Linear(SEAT_F, d), nn.Linear(self.g_size, d)
        self.token = nn.Parameter(torch.randn(CARDS + SEATS + 1, d) * 0.02)
        layer = nn.TransformerEncoderLayer(d, heads, 4 * d, dropout=0.0, batch_first=True, norm_first=True)
        self.enc = nn.TransformerEncoder(layer, layers)
        self.policy, self.value = nn.Linear(2 * d, policy_size), nn.Linear(2 * d, SEATS + 1)

    def forward(self, x):
        b = x.shape[0]
        c = x[:, :CARDS * CARD_F].view(b, CARDS, CARD_F)
        s = x[:, CARDS * CARD_F:CARDS * CARD_F + SEATS * SEAT_F].view(b, SEATS, SEAT_F)
        g = x[:, CARDS * CARD_F + SEATS * SEAT_F:]
        t = torch.cat([self.card(c), self.seat(s), self.glob(g)[:, None]], 1) + self.token
        h = self.enc(t)
        z = torch.cat([h[:, -1], h.mean(1)], 1)
        return self.policy(z), self.value(z)


class VisibleCardTransformer(CardTransformer):
    """As CardTransformer, but only cards someone can see get their own token;
    hidden ones (deck, other hands, unused) are averaged into one extra token.
    Attention then runs over ~60 tokens instead of 163."""

    def __init__(self, obs_size, policy_size, d=128, layers=3, heads=4):
        super().__init__(obs_size, policy_size, d, layers, heads)
        self.token = nn.Parameter(torch.randn(CARDS + SEATS + 2, d) * 0.02)

    def forward(self, x):
        b = x.shape[0]
        c = x[:, :CARDS * CARD_F].view(b, CARDS, CARD_F)
        s = x[:, CARDS * CARD_F:CARDS * CARD_F + SEATS * SEAT_F].view(b, SEATS, SEAT_F)
        g = x[:, CARDS * CARD_F + SEATS * SEAT_F:]
        # Feature 0 marks a card the viewer cannot see; all-zero cards are not in this game.
        visible = (c[:, :, 0] < 0.5) & (c.abs().sum(-1) > 0)
        hidden = (c[:, :, 0] > 0.5).float()[..., None]
        ct = self.card(c) + self.token[:CARDS]
        pool = (ct * hidden).sum(1) / hidden.sum(1).clamp(min=1)
        # Global and pool tokens first, then seats and cards; token order does not change the result.
        t = torch.cat([(self.glob(g) + self.token[-2])[:, None], (pool + self.token[-1])[:, None],
                       self.seat(s) + self.token[CARDS:CARDS + SEATS], ct], 1)
        keep = torch.cat([torch.ones(b, SEATS + 2, dtype=torch.bool, device=x.device), visible], 1)
        # Pack kept tokens to the front and drop columns nobody keeps: ~60 tokens instead of 164.
        order = torch.argsort(~keep, dim=1, stable=True)[:, :int(keep.sum(1).max())]
        t = t.gather(1, order[..., None].expand(-1, -1, t.shape[-1]))
        keep = keep.gather(1, order)
        h = self.enc(t, src_key_padding_mask=~keep)
        mean = (h * keep[..., None]).sum(1) / keep.sum(1, keepdim=True)
        z = torch.cat([h[:, 0], mean], 1)
        return self.policy(z), self.value(z)


class GraphCardTransformer(VisibleCardTransformer):
    """As VisibleCardTransformer, plus attention biases per head: a learned one
    for every pair of tokens (static links such as same or neighbouring region),
    and one for tokens of the same player (a seat and its tableau cards)."""

    def __init__(self, obs_size, policy_size, d=128, layers=3, heads=4):
        super().__init__(obs_size, policy_size, d, layers, heads)
        n = CARDS + SEATS + 2
        self.heads = heads
        self.pair = nn.Parameter(torch.zeros(heads, n, n))
        self.same_owner = nn.Parameter(torch.zeros(heads))

    def forward(self, x):
        b = x.shape[0]
        c = x[:, :CARDS * CARD_F].view(b, CARDS, CARD_F)
        s = x[:, CARDS * CARD_F:CARDS * CARD_F + SEATS * SEAT_F].view(b, SEATS, SEAT_F)
        g = x[:, CARDS * CARD_F + SEATS * SEAT_F:]
        visible = (c[:, :, 0] < 0.5) & (c.abs().sum(-1) > 0)
        hidden = (c[:, :, 0] > 0.5).float()[..., None]
        ct = self.card(c) + self.token[:CARDS]
        pool = (ct * hidden).sum(1) / hidden.sum(1).clamp(min=1)
        t = torch.cat([ct, self.seat(s) + self.token[CARDS:CARDS + SEATS],
                       (self.glob(g) + self.token[-2])[:, None], (pool + self.token[-1])[:, None]], 1)
        keep = torch.cat([visible, torch.ones(b, SEATS + 2, dtype=torch.bool, device=x.device)], 1)
        # Owner: the tableau seat (features 4..9, relative to the viewer) for cards, the seat for seat tokens.
        tab = c[:, :, 4:9]
        owner = torch.where(tab.sum(-1) > 0.5, tab.argmax(-1), -1)
        owner = torch.cat([owner, torch.arange(SEATS, device=x.device).expand(b, SEATS),
                           torch.full((b, 2), -1, device=x.device)], 1)
        same = ((owner[:, :, None] == owner[:, None, :]) & (owner[:, :, None] >= 0)).float()
        bias = self.pair[None] + self.same_owner[None, :, None, None] * same[:, None]
        bias = bias.masked_fill(~keep[:, None, None, :], float("-inf"))
        h = self.enc(t, mask=bias.reshape(b * self.heads, *bias.shape[2:]))
        mean = (h * keep[..., None]).sum(1) / keep.sum(1, keepdim=True)
        z = torch.cat([h[:, -2], mean], 1)
        return self.policy(z), self.value(z)


def tf_arrays(model):
    """A VisibleCardTransformer's weights in the order of net.rs `Tf`, each as stored (matrices input-major)."""
    arrays = [model.card.weight.T, model.card.bias, model.seat.weight.T, model.seat.bias,
              model.glob.weight.T, model.glob.bias, model.token]
    for l in model.enc.layers:
        arrays += [l.norm1.weight, l.norm1.bias, l.self_attn.in_proj_weight.T, l.self_attn.in_proj_bias,
                   l.self_attn.out_proj.weight.T, l.self_attn.out_proj.bias, l.norm2.weight, l.norm2.bias,
                   l.linear1.weight.T, l.linear1.bias, l.linear2.weight.T, l.linear2.bias]
    return arrays + [model.policy.weight, model.policy.bias, model.value.weight, model.value.bias]


def export_tf(model, path):
    """Rust weights file for a VisibleCardTransformer: the layout in net.rs `Tf`."""
    d, layers = model.card.out_features, model.enc.layers
    header = b"PPFT" + struct.pack("<6I", model.card.in_features * CARDS + model.seat.in_features * SEATS + model.g_size,
                                   d, len(layers), layers[0].self_attn.num_heads, model.policy.out_features, SEATS + 1)
    with open(path, "wb") as f:
        f.write(header)
        for a in tf_arrays(model):
            f.write(a.detach().float().cpu().contiguous().numpy().astype("<f4").tobytes())


@torch.no_grad()
def import_tf(path):
    """The VisibleCardTransformer an export_tf file holds."""
    b = Path(path).read_bytes()
    assert b[:4] == b"PPFT", path
    obs, d, layers, heads, policy, _ = struct.unpack_from("<6I", b, 4)
    model = VisibleCardTransformer(obs, policy, d, layers, heads)
    flat, at = torch.frombuffer(bytearray(b[28:]), dtype=torch.float32), 0
    for a in tf_arrays(model):
        a.copy_(flat[at:at + a.numel()].view(a.shape))  # a may be a transposed view: copy_ writes through
        at += a.numel()
    assert at == flat.numel(), path
    return model


@torch.no_grad()
def check_tf(rows=256):
    """The Rust transformer gives PyTorch's outputs on rollout self-play positions; prints its speed."""
    tmp = Path(tempfile.mkdtemp(prefix="ppf_tf_check_"))
    selfplay("play", "--out", tmp / "d.bin", "--games", 8, "--full-sims", 16, "--fast-sims", 4)
    s = load_samples(tmp / "d.bin")
    w = Window(100_000, "cpu")
    w.add(s)
    obs, _, legal, _, seats = w.batch(rows)
    torch.manual_seed(1)
    model = VisibleCardTransformer(s["obs_size"], s["policy_size"]).eval()
    for p in model.parameters():  # untrained LayerNorms are 1/0: shake every weight
        p.add_(torch.randn_like(p) * 0.05)
    plog, vlog = model(obs)
    export_tf(model, tmp / "w.bin")
    with open(tmp / "in.bin", "wb") as f:
        for i in range(rows):
            n, slots = int(seats[i].sum()) - 1, legal[i].nonzero().flatten().tolist()
            f.write(struct.pack(f"<2I{len(slots)}I", n, len(slots), *slots))
            f.write(obs[i].numpy().astype("<f4").tobytes())
    t = time.time()
    out = subprocess.run([str(SELFPLAY), "infer", "--weights", tmp / "w.bin", "--input", tmp / "in.bin"],
                         check=True, capture_output=True, text=True).stdout.splitlines()
    ms = (time.time() - t) * 1000 / rows
    for i, line in enumerate(out):
        r = json.loads(line)
        n = int(seats[i].sum()) - 1
        want_v = torch.softmax(torch.cat([vlog[i, :n], vlog[i, SEATS:]]), 0)[:n]
        assert torch.allclose(torch.tensor(r["value"][:n]), want_v, atol=1e-4), (i, r["value"], want_v)
        assert torch.allclose(torch.tensor(r["logits"]), plog[i][legal[i]], atol=1e-3), i
    print(f"check ok: {len(out)} positions match; Rust {ms:.2f} ms per position (incl. process start and parsing)")


def window_of(files, device):
    w = Window(10**12, device)
    w.parts = [{k: torch.as_tensor(v, device=device) if hasattr(v, "dtype") else v for k, v in load_samples(f).items()}
               for f in files]
    w._merge()
    return w


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run")
    ap.add_argument("--first-gen", type=int, default=0)
    ap.add_argument("--val-gens", type=int, default=8)
    ap.add_argument("--steps", type=int, default=30000)
    ap.add_argument("--batch", type=int, default=512)
    ap.add_argument("--eval-every", type=int, default=3000)
    ap.add_argument("--models", default="mlp256,mlp1024,tf128")
    ap.add_argument("--check", action="store_true", help="compare the Rust transformer to PyTorch, then exit")
    a = ap.parse_args()
    if a.check:
        return check_tf()
    if "tf128graph" in a.models:  # the eval-mode fast path gives NaN with its per-head masks
        torch.backends.mha.set_fastpath_enabled(False)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    files = [f for f in sorted(Path(a.run, "data").glob("gen_*.bin")) if int(f.stem[4:]) >= a.first_gen]
    tr, va = window_of(files[:-a.val_gens], device), window_of(files[-a.val_gens:], device)
    print(json.dumps({"train_samples": tr.n, "val_samples": va.n, "files": len(files)}), flush=True)
    makers = {
        "mlp256": lambda: Mlp(tr.obs_size, tr.policy_size, 256),
        "mlp1024": lambda: Mlp(tr.obs_size, tr.policy_size, 1024),
        "tf128": lambda: CardTransformer(tr.obs_size, tr.policy_size),
        "tf128vis": lambda: VisibleCardTransformer(tr.obs_size, tr.policy_size),
        "tf64vis": lambda: VisibleCardTransformer(tr.obs_size, tr.policy_size, d=64),
        "tf128graph": lambda: GraphCardTransformer(tr.obs_size, tr.policy_size),
    }
    for name in a.models.split(","):
        torch.manual_seed(0)
        model = makers[name]().to(device)
        opt = torch.optim.AdamW(model.parameters(), lr=1e-3 if name.startswith("mlp") else 3e-4, weight_decay=1e-4)
        params = sum(p.numel() for p in model.parameters())
        t0, done = time.time(), 0
        while done < a.steps:
            lp, lv = train(model, opt, tr, a.eval_every, a.batch)
            done += a.eval_every
            vals = [evaluate(model, va) for _ in range(4)]
            print(json.dumps({"model": name, "params": params, "step": done, "train_policy": round(lp, 4),
                              "train_value": round(lv, 4), "val_policy": round(sum(v[0] for v in vals) / 4, 4),
                              "val_value": round(sum(v[1] for v in vals) / 4, 4),
                              "minutes": round((time.time() - t0) / 60, 1)}), flush=True)
        torch.save(model.state_dict(), Path(a.run, f"bakeoff_{name}.pt"))
        if type(model) is VisibleCardTransformer:
            export_tf(model, Path(a.run, f"bakeoff_{name}.bin"))


if __name__ == "__main__":
    main()
