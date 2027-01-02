#!/usr/bin/env python3
"""Small CMA-ES tuner for the TGT one-ply heuristic action judge.

Optimises TGT/engine JudgeWeights against a fixed baseline agent (by default
the random-rollout UCT baseline) using paired `tgt_train ladder` games.
Writes best.json and log.jsonl into --run.
"""
import argparse
import json
import math
import os
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_BIN = ROOT / "TGT" / "engine" / "target" / "release" / (
    "tgt_train.exe" if os.name == "nt" else "tgt_train"
)


def cma_es(f, x0, sigma, popsize, generations, seed, on_generation=None):
    n = len(x0)
    rng = np.random.default_rng(seed)
    mu = popsize // 2
    weights = np.log(mu + 0.5) - np.log(np.arange(1, mu + 1))
    weights /= weights.sum()
    mueff = 1.0 / np.sum(weights ** 2)
    cc = (4.0 + mueff / n) / (n + 4.0 + 2.0 * mueff / n)
    cs = (mueff + 2.0) / (n + mueff + 5.0)
    c1 = 2.0 / ((n + 1.3) ** 2 + mueff)
    cmu = min(
        1.0 - c1,
        2.0 * (mueff - 2.0 + 1.0 / mueff) / ((n + 2.0) ** 2 + mueff),
    )
    damps = 1.0 + 2.0 * max(0.0, math.sqrt((mueff - 1.0) / (n + 1.0)) - 1.0) + cs
    chi_n = math.sqrt(n) * (1.0 - 1.0 / (4.0 * n) + 1.0 / (21.0 * n * n))
    pc = np.zeros(n)
    ps = np.zeros(n)
    B = np.eye(n)
    D = np.ones(n)
    C = np.eye(n)
    invsqrt_c = np.eye(n)
    own_eval = 0
    mean = np.array(x0, dtype=float)
    best_x = mean.copy()
    best_f = float(f(best_x))
    if on_generation:
        on_generation(-1, best_x, best_f, best_f, sigma)
    for gen in range(generations):
        arz = rng.standard_normal((popsize, n))
        ary = arz @ (B * D).T
        arx = mean + sigma * ary
        fit = np.array([f(x) for x in arx], dtype=float)
        order = np.argsort(fit)
        if fit[order[0]] < best_f:
            best_f = float(fit[order[0]])
            best_x = arx[order[0]].copy()
        yw = np.sum(ary[order[:mu]] * weights[:, None], axis=0)
        mean_new = mean + sigma * yw
        ps = (1.0 - cs) * ps + math.sqrt(cs * (2.0 - cs) * mueff) * (invsqrt_c @ yw)
        hsig = (
            np.linalg.norm(ps)
            / math.sqrt(1.0 - (1.0 - cs) ** (2.0 * (gen + 1)))
            / chi_n
            < 1.4 + 2.0 / (n + 1.0)
        )
        pc = (1.0 - cc) * pc + float(hsig) * math.sqrt(cc * (2.0 - cc) * mueff) * yw
        artmp = ary[order[:mu]]
        C = (
            (1.0 - c1 - cmu) * C
            + c1
            * (
                np.outer(pc, pc)
                + (1.0 - float(hsig)) * cc * (2.0 - cc) * C
            )
            + cmu * ((artmp.T * weights) @ artmp)
        )
        sigma *= math.exp((cs / damps) * (np.linalg.norm(ps) / chi_n - 1.0))
        mean = mean_new
        if gen - own_eval > popsize / (c1 + cmu) / n / 10.0:
            own_eval = gen
            C = np.triu(C) + np.triu(C, 1).T
            eigvals, B = np.linalg.eigh(C)
            D = np.sqrt(np.maximum(eigvals, 1e-20))
            invsqrt_c = (B * (1.0 / D)) @ B.T
        if on_generation:
            on_generation(gen, best_x, best_f, float(np.mean(fit)), sigma)
    return best_x, best_f


def parse_ladder(text):
    for line in reversed(text.splitlines()):
        if not line.startswith("players="):
            continue
        stats = {}
        for key in ("win_rate", "mean_rank", "score_edge", "finished", "errors"):
            match = re.search(rf"\b{key}=([+-]?[0-9.]+)", line)
            if match:
                stats[key] = float(match.group(1))
        if "score_edge" in stats:
            return stats
    raise ValueError(f"no ladder stats in output:\n{text}")


def metric_value(stats, metric, players):
    if metric == "edge":
        return stats["score_edge"]
    if metric == "win":
        return stats["win_rate"]
    if metric == "combined":
        expected_rank = (players + 1.0) / 2.0
        return (
            stats["win_rate"]
            + 10.0 * (expected_rank - stats["mean_rank"])
            + 0.5 * stats["score_edge"]
        )
    return -stats["mean_rank"]


def load_defaults(binary):
    proc = subprocess.run(
        [str(binary), "judge-default"], capture_output=True, text=True, check=True
    )
    return np.array(json.loads(proc.stdout.strip()), dtype=float)


def evaluate(binary, args, weights_path, weights):
    weights_path.write_text(json.dumps([float(value) for value in weights]))
    cmd = [
        str(binary),
        "ladder",
        "--players",
        str(args.players),
        "--games",
        str(args.games),
        "--seed",
        str(args.seed),
        "--threads",
        str(args.threads),
        "--a",
        "judge",
        "--b",
        args.baseline,
        "--judge",
        str(weights_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(f"ladder failed: {proc.stderr.strip() or proc.stdout.strip()}", file=sys.stderr)
        return None
    try:
        return parse_ladder(proc.stdout)
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return None


def self_check():
    rng = np.random.default_rng(7)
    x0 = np.ones(5)
    best_x, best_f = cma_es(
        lambda x: float(np.sum((x - 0.3) ** 2)),
        x0,
        0.5,
        10,
        120,
        123,
    )
    if best_f > 1e-8:
        raise SystemExit(f"cma self-check failed: best_f={best_f}")
    print(f"cma self-check ok: best_f={best_f:.3e} best_x={np.round(best_x, 4).tolist()}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-check", action="store_true")
    parser.add_argument("--run", type=Path)
    parser.add_argument("--tgt-train", type=Path, default=DEFAULT_BIN)
    parser.add_argument("--players", type=int, default=4)
    parser.add_argument("--generations", type=int, default=5)
    parser.add_argument("--popsize", type=int, default=8)
    parser.add_argument("--sigma", type=float, default=0.5)
    parser.add_argument("--games", type=int, default=8)
    parser.add_argument("--seed", type=int, default=1000)
    parser.add_argument("--threads", type=int, default=os.cpu_count() or 1)
    parser.add_argument("--baseline", default="uct:2")
    parser.add_argument("--metric", choices=["edge", "win", "rank", "combined"], default="edge")
    parser.add_argument("--init", type=Path)
    parser.add_argument("--scale-frac", type=float, default=0.25)
    parser.add_argument("--min-scale", type=float, default=0.5)
    parser.add_argument("--cma-seed", type=int, default=1)
    args = parser.parse_args()

    if args.self_check:
        self_check()
        return
    if args.run is None:
        parser.error("--run is required unless --self-check is used")
    if not args.tgt_train.exists():
        parser.error(f"tgt_train not found: {args.tgt_train}")
    if args.popsize < 4:
        parser.error("--popsize must be >= 4")
    if args.generations < 1:
        parser.error("--generations must be >= 1")

    args.run.mkdir(parents=True, exist_ok=True)
    default = load_defaults(args.tgt_train)
    init = np.array(json.loads(args.init.read_text()), dtype=float) if args.init else default.copy()
    if init.ndim != 1 or len(init) > len(default):
        parser.error(f"--init must have at most {len(default)} values")
    if len(init) < len(default):
        init = np.pad(init, (0, len(default) - len(init)))
    scales = np.maximum(np.abs(default) * args.scale_frac, args.min_scale)
    candidate_path = args.run / "_candidate.json"
    log_path = args.run / "log.jsonl"
    best_path = args.run / "best.json"

    def weights_from_z(z):
        return default + scales * z

    def objective(z):
        stats = evaluate(args.tgt_train, args, candidate_path, weights_from_z(z))
        if stats is None:
            return 1e9
        return -metric_value(stats, args.metric, args.players)

    log_file = log_path.open("w", encoding="utf-8")

    def on_generation(gen, best_z, best_f, mean_f, sigma):
        best_weights = weights_from_z(best_z)
        best_path.write_text(json.dumps([float(v) for v in best_weights], indent=2))
        record = {
            "generation": gen,
            "best_metric": -best_f,
            "mean_metric": -mean_f,
            "sigma": sigma,
            "players": args.players,
            "games": args.games,
            "seed": args.seed,
            "baseline": args.baseline,
            "metric": args.metric,
            "best_file": str(best_path),
        }
        log_file.write(json.dumps(record) + "\n")
        log_file.flush()
        print(
            f"gen={gen} best_{args.metric}={-best_f:.3f} "
            f"mean_{args.metric}={-mean_f:.3f} sigma={sigma:.3f}",
            flush=True,
        )

    x0 = (init - default) / scales
    try:
        best_z, best_f = cma_es(
            objective,
            x0,
            args.sigma,
            args.popsize,
            args.generations,
            args.cma_seed,
            on_generation,
        )
        best_path.write_text(
            json.dumps([float(v) for v in weights_from_z(best_z)], indent=2)
        )
        print(
            f"done best_{args.metric}={-best_f:.3f} weights={best_path}",
            flush=True,
        )
    finally:
        log_file.close()


if __name__ == "__main__":
    main()
