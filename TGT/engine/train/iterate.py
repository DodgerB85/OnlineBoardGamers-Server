#!/usr/bin/env python3
"""Self-play -> train -> ladder loop for TGT.

Example:
  python TGT/engine/train/iterate.py --run TGT/engine/runs/az1 \
      --iters 4 --games 1000 --sims 32 --players 2,4 --threads 16

Each iteration:
  1. generates self-play replay shards with the current checkpoint (Dirichlet
     root noise, early actions sampled by visit temperature; later argmax),
  2. trains a warm-started policy/value net on a uniformly capped sample of the
     accumulated replay shards, early-stopping on validation loss,
  3. reports multi-seed heuristic and, once a best exists, paired same-search
     net-vs-previous-best gates (normal and pure-network alpha), all player
     counts, with every guarded count required non-negative on every seed,
  4. promotes the candidate to `best.bin` only when it clears the priority
     weighted margin and guards.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BIN = ROOT / "target" / "release" / ("tgt_train.exe" if os.name == "nt" else "tgt_train")
TRAIN = Path(__file__).resolve().parent / "train.py"
TRAIN_TORCH = Path(__file__).resolve().parent / "train_torch.py"
GATE_RE = re.compile(r"players=(\d+).*?win_rate=([\d.]+)%.*?mean_rank=([\d.]+).*?score_edge=([+-][\d.]+)")


def run(cmd: list[str]) -> str:
    print("+", " ".join(str(c) for c in cmd), flush=True)
    result = subprocess.run(cmd, text=True, capture_output=True)
    if result.stdout:
        print(result.stdout.rstrip(), flush=True)
    if result.stderr:
        print(result.stderr.rstrip(), file=sys.stderr, flush=True)
    if result.returncode != 0:
        raise SystemExit(f"command failed with exit code {result.returncode}: {cmd[0]}")
    return result.stdout


def parse_gate(output: str) -> dict[int, dict[str, float]]:
    rows = {}
    for line in output.splitlines():
        match = GATE_RE.search(line)
        if match:
            players, win, rank, edge = match.groups()
            rows[int(players)] = {
                "win_rate": float(win),
                "mean_rank": float(rank),
                "score_edge": float(edge),
            }
    if not rows:
        raise SystemExit("could not parse ladder gate output")
    return rows


def parse_weights(text: str) -> dict[int, float]:
    weights = {}
    for item in text.split(","):
        item = item.strip()
        if not item:
            continue
        players, weight = item.split(":", 1)
        weights[int(players)] = float(weight)
    return weights


def weighted_gate(
    gate: dict[int, dict[str, float]], weights: dict[int, float]
) -> tuple[float, float]:
    selected = [(players, row, weights.get(players, 0.0)) for players, row in gate.items()]
    selected = [(players, row, weight) for players, row, weight in selected if weight > 0]
    if not selected:
        selected = [(players, row, 1.0) for players, row in gate.items()]
    total = sum(weight for _, _, weight in selected)
    win = sum(row["win_rate"] * weight for _, row, weight in selected) / total
    edge = sum(row["score_edge"] * weight for _, row, weight in selected) / total
    return win, edge


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", required=True, help="run directory (checkpoints, data, log)")
    parser.add_argument("--iters", type=int, default=4)
    parser.add_argument("--games", type=int, default=1000, help="self-play games per iteration")
    parser.add_argument("--sims", type=int, default=64, help="teacher search simulations per decision")
    parser.add_argument("--players", default="2,4")
    parser.add_argument(
        "--gen-players",
        default="",
        help="optional weighted player list for gen (duplicates allowed); defaults to --players",
    )
    parser.add_argument(
        "--gate-weights",
        default="4:4,5:3,3:2,2:1",
        help="player-count weights for promotion decisions (4p > 5p > 3p > 2p by default)",
    )
    parser.add_argument(
        "--guard-players",
        default="2,3,4,5",
        help="player counts that must not regress in the net gate on every seed (empty disables)",
    )
    parser.add_argument("--threads", type=int, default=os.cpu_count() or 1)
    parser.add_argument("--epochs", type=int, default=6)
    parser.add_argument("--patience", type=int, default=2, help="validation early-stop patience; 0 disables")
    parser.add_argument("--train-samples", type=int, default=300000, help="uniform replay sample cap per update; 0 = all")
    parser.add_argument("--window-shards", type=int, default=0, help="train on only the newest N shards; 0 = all")
    parser.add_argument("--temp", type=float, default=1.0, help="self-play early visit sampling temperature; 0 disables")
    parser.add_argument("--temp-actions", type=int, default=24, help="early decisions sampled at --temp")
    parser.add_argument("--batch", type=int, default=256)
    parser.add_argument("--lr", type=float, default=2e-3)
    parser.add_argument("--alpha-schedule", default="1.0",
                        help="network blend flag passed to search (loaded networks use pure net values/priors)")
    parser.add_argument("--trainer", choices=["numpy", "torch"], default="numpy",
                        help="training backend; torch uses GPU and separate policy/value branches")
    parser.add_argument("--policy-hidden", type=int, default=None,
                        help="separate policy branch width (torch default 128)")
    parser.add_argument("--value-hidden", type=int, default=None,
                        help="separate value branch width (torch default 128)")
    parser.add_argument("--value-target-mode", choices=["terminal", "search-blend", "td-lambda"], default="td-lambda",
                        help="value target construction for training")
    parser.add_argument("--td-lambda", type=float, default=0.9, help="td-lambda return weight (1 = terminal Monte Carlo)")
    parser.add_argument("--select-metric", choices=["value", "terminal", "total", "policy"], default="value",
                        help="validation metric used for checkpoint selection")
    parser.add_argument("--search-value-mix", type=float, default=0.25,
                        help="search_value blend for search-blend mode")
    parser.add_argument("--torch-device", default="auto", help="auto, cpu or cuda for the torch trainer")
    parser.add_argument("--gate-alpha", type=float, default=1.0, help="net blend used by both gate and browser")
    parser.add_argument("--gate-games", type=int, default=100)
    parser.add_argument("--gate-sims", type=int, default=64)
    parser.add_argument("--gate-seeds", default="3000,4000", help="comma-separated fixed gate seeds (averaged for promotion)")
    parser.add_argument("--pure-gate-alpha", type=float, default=1.0, help="pure-network gate alpha; <=0 disables")
    parser.add_argument("--pure-gate-games", type=int, default=60, help="games per count per seed for the pure-net gate")
    parser.add_argument("--min-gain", type=float, default=0.5, help="minimum mean net-gate score-edge gain to promote")
    parser.add_argument("--min-pure-gain", type=float, default=0.0, help="minimum pure-net priority gate gain to promote")
    parser.add_argument("--arch", choices=["v3", "v4"], default="v4", help="network architecture")
    parser.add_argument("--root-dirichlet", type=float, default=0.0,
                        help="Dirichlet alpha for self-play root noise (0 disables; 64-sim teacher data trains better clean)")
    parser.add_argument("--root-dirichlet-mix", type=float, default=0.25, help="Dirichlet noise fraction mixed into root priors")
    parser.add_argument("--pool", default="",
                        help="opponent league for gen (e.g. self,heur or self,heur,path=0.5); empty = pure self-play")
    parser.add_argument("--learner-seats", type=int, default=0,
                        help="learner seats per game when --pool is set (0 = players//2, min 1)")
    parser.add_argument("--start-iter", type=int, default=0)
    parser.add_argument("--init-best", default="", help="optional checkpoint copied to RUN/best.bin before iteration 0")
    parser.add_argument("--binary", default=str(DEFAULT_BIN))
    args = parser.parse_args()

    run_dir = Path(args.run)
    data_dir = run_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    best = run_dir / "best.bin"
    if args.init_best and not best.exists():
        shutil.copy2(Path(args.init_best), best)
    best_metric_path = run_dir / "best.json"
    alphas = [float(v) for v in args.alpha_schedule.split(",") if v.strip()]
    binary = str(args.binary)
    train_py = str(TRAIN)
    gate_weights = parse_weights(args.gate_weights)
    guard_players = [int(v) for v in args.guard_players.split(",") if v.strip()]
    gate_seeds = [int(v) for v in args.gate_seeds.split(",") if v.strip()]
    if not gate_seeds:
        gate_seeds = [3000]
    gen_players = args.gen_players or args.players

    for iteration in range(args.start_iter, args.start_iter + args.iters):
        started = time.time()
        alpha = alphas[min(iteration, len(alphas) - 1)]
        data_path = data_dir / f"it{iteration:04d}.bin"
        candidate = run_dir / f"it{iteration:04d}.bin"
        had_best = best.exists()
        use_net = had_best and alpha > 0
        gen_cmd = [
            binary, "gen", "--out", str(data_path),
            "--games", str(args.games), "--players", gen_players,
            "--sims", str(args.sims), "--threads", str(args.threads),
            "--seed", str(100 + iteration), "--alpha", str(alpha if use_net else 0.0),
            "--temp", str(args.temp), "--temp-actions", str(args.temp_actions),
            "--root-dirichlet", str(args.root_dirichlet),
            "--root-dirichlet-mix", str(args.root_dirichlet_mix),
        ]
        if use_net:
            gen_cmd += ["--net", str(best)]
        if args.pool:
            gen_cmd += ["--pool", args.pool, "--learner-seats", str(args.learner_seats)]
        gen_started = time.time()
        run(gen_cmd)
        gen_seconds = time.time() - gen_started

        shards = sorted(str(p) for p in data_dir.glob("it*.bin"))
        if args.window_shards > 0:
            shards = shards[-args.window_shards:]
        train_py = str(TRAIN_TORCH if args.trainer == "torch" else TRAIN)
        train_cmd = [
            sys.executable, train_py, "--replay", *shards,
            "--out", str(candidate), "--epochs", str(args.epochs),
            "--batch", str(args.batch), "--lr", str(args.lr),
            "--seed", str(iteration + 1), "--patience", str(args.patience),
            "--search-value-mix", str(args.search_value_mix),
            "--value-target-mode", args.value_target_mode,
            "--td-lambda", str(args.td_lambda),
            "--select-metric", args.select_metric,
        ]
        if args.train_samples > 0:
            train_cmd += ["--max-samples", str(args.train_samples)]
        if args.trainer == "torch":
            train_cmd += ["--device", args.torch_device, "--arch", args.arch]
            if args.policy_hidden is not None:
                train_cmd += ["--policy-hidden", str(args.policy_hidden)]
            elif args.policy_hidden is None:
                train_cmd += ["--policy-hidden", "128"]
            if args.value_hidden is not None:
                train_cmd += ["--value-hidden", str(args.value_hidden)]
            elif args.value_hidden is None:
                train_cmd += ["--value-hidden", "128"]
            if had_best:
                train_cmd += ["--init", str(best), "--expand-init"]
        elif had_best:
            train_cmd += ["--init", str(best)]
        if args.trainer == "numpy":
            train_cmd += ["--arch", args.arch]
            if args.policy_hidden is not None:
                train_cmd += ["--policy-hidden", str(args.policy_hidden)]
            if args.value_hidden is not None:
                train_cmd += ["--value-hidden", str(args.value_hidden)]
        train_started = time.time()
        run(train_cmd)
        train_seconds = time.time() - train_started

        gate_started = time.time()

        def average_rows(rows_by_seed):
            players = sorted({p for rows in rows_by_seed.values() for p in rows})
            out = {}
            for p in players:
                vals = [rows[p] for rows in rows_by_seed.values() if p in rows]
                if not vals:
                    continue
                out[p] = {
                    "win_rate": round(sum(v["win_rate"] for v in vals) / len(vals), 2),
                    "mean_rank": round(sum(v["mean_rank"] for v in vals) / len(vals), 3),
                    "score_edge": round(sum(v["score_edge"] for v in vals) / len(vals), 2),
                }
            return out

        def guarded(rows_by_seed, combined):
            for player in guard_players:
                if combined.get(player, {}).get("score_edge", 0.0) < 0.0:
                    return False
                for rows in rows_by_seed.values():
                    if player in rows and rows[player]["score_edge"] < 0.0:
                        return False
            return True

        heur_seed_gates = {}
        for seed in gate_seeds:
            heur_cmd = [
                binary, "ladder", "--players", args.players,
                "--games", str(args.gate_games), "--seed", str(seed),
                "--threads", str(args.threads), "--a", f"search:{args.gate_sims}",
                "--b", "heuristic", "--net", str(candidate), "--alpha", str(args.gate_alpha),
            ]
            heur_seed_gates[seed] = parse_gate(run(heur_cmd))
        heur_gate = average_rows(heur_seed_gates)
        heur_win = sum(row["win_rate"] for row in heur_gate.values()) / len(heur_gate)
        heur_edge = sum(row["score_edge"] for row in heur_gate.values()) / len(heur_gate)
        heur_weighted_win, heur_weighted_edge = weighted_gate(heur_gate, gate_weights)

        net_seed_gates = {}
        net_gate = None
        net_win = net_edge = None
        net_weighted_win = net_weighted_edge = None
        pure_seed_gates = {}
        pure_gate = None
        pure_weighted_win = pure_weighted_edge = None
        guard_ok = True
        pure_guard_ok = True
        if had_best:
            for seed in gate_seeds:
                net_cmd = [
                    binary, "ladder", "--players", args.players,
                    "--games", str(args.gate_games), "--seed", str(seed),
                    "--threads", str(args.threads),
                    "--a", f"search:{args.gate_sims}", "--b", f"search:{args.gate_sims}",
                    "--net", str(candidate), "--alpha", str(args.gate_alpha),
                    "--net-b", str(best), "--alpha-b", str(args.gate_alpha),
                ]
                net_seed_gates[seed] = parse_gate(run(net_cmd))
            net_gate = average_rows(net_seed_gates)
            net_win = sum(row["win_rate"] for row in net_gate.values()) / len(net_gate)
            net_edge = sum(row["score_edge"] for row in net_gate.values()) / len(net_gate)
            net_weighted_win, net_weighted_edge = weighted_gate(net_gate, gate_weights)
            guard_ok = guarded(net_seed_gates, net_gate)
            if args.pure_gate_alpha > 0.0:
                for seed in gate_seeds:
                    pure_cmd = [
                        binary, "ladder", "--players", args.players,
                        "--games", str(args.pure_gate_games), "--seed", str(seed),
                        "--threads", str(args.threads),
                        "--a", f"search:{args.gate_sims}", "--b", f"search:{args.gate_sims}",
                        "--net", str(candidate), "--alpha", str(args.pure_gate_alpha),
                        "--net-b", str(best), "--alpha-b", str(args.pure_gate_alpha),
                    ]
                    pure_seed_gates[seed] = parse_gate(run(pure_cmd))
                pure_gate = average_rows(pure_seed_gates)
                pure_weighted_win, pure_weighted_edge = weighted_gate(pure_gate, gate_weights)
                pure_guard_ok = guarded(pure_seed_gates, pure_gate)
            promote = (
                net_weighted_edge >= args.min_gain
                and guard_ok
                and (args.pure_gate_alpha <= 0.0 or (pure_weighted_edge >= args.min_pure_gain and pure_guard_ok))
            )
        else:
            promote = True
        gate_seconds = time.time() - gate_started

        best_payload = {
            "iteration": iteration,
            "alpha": alpha,
            "mean_win": round(heur_win, 2),
            "mean_edge": round(heur_edge, 2),
            "weighted_win": round(heur_weighted_win, 2),
            "weighted_edge": round(heur_weighted_edge, 2),
            "gate": heur_gate,
            "heur_seed_gates": heur_seed_gates,
            "net_mean_win": None if net_win is None else round(net_win, 2),
            "net_mean_edge": None if net_edge is None else round(net_edge, 2),
            "net_weighted_win": None if net_weighted_win is None else round(net_weighted_win, 2),
            "net_weighted_edge": None if net_weighted_edge is None else round(net_weighted_edge, 2),
            "pure_gate": pure_gate,
            "pure_seed_gates": pure_seed_gates,
            "pure_weighted_win": None if pure_weighted_win is None else round(pure_weighted_win, 2),
            "pure_weighted_edge": None if pure_weighted_edge is None else round(pure_weighted_edge, 2),
            "pure_guard_ok": pure_guard_ok,
            "gate_weights": args.gate_weights,
            "guard_players": guard_players,
            "gate_seeds": gate_seeds,
            "guard_ok": guard_ok,
            "net_gate": net_gate,
            "net_seed_gates": net_seed_gates,
            "trainer": args.trainer,
            "arch": args.arch,
            "policy_hidden": args.policy_hidden,
            "value_hidden": args.value_hidden,
            "search_value_mix": args.search_value_mix,
            "value_target_mode": args.value_target_mode,
            "td_lambda": args.td_lambda,
            "select_metric": args.select_metric,
        }
        if promote:
            shutil.copy2(candidate, best)
            best_metric_path.write_text(json.dumps(best_payload, indent=2), encoding="utf-8")
        row = {
            "iteration": iteration,
            "alpha": alpha,
            "sims": args.sims,
            "gate_sims": args.gate_sims,
            "gate_alpha": args.gate_alpha,
            "pure_gate_alpha": args.pure_gate_alpha,
            "gate_seeds": gate_seeds,
            "arch": args.arch,
            "value_target_mode": args.value_target_mode,
            "td_lambda": args.td_lambda,
            "select_metric": args.select_metric,
            "seconds": round(time.time() - started, 1),
            "gen_seconds": round(gen_seconds, 1),
            "train_seconds": round(train_seconds, 1),
            "gate_seconds": round(gate_seconds, 1),
            "mean_win": round(heur_win, 2),
            "mean_edge": round(heur_edge, 2),
            "weighted_win": round(heur_weighted_win, 2),
            "weighted_edge": round(heur_weighted_edge, 2),
            "net_mean_win": None if net_win is None else round(net_win, 2),
            "net_mean_edge": None if net_edge is None else round(net_edge, 2),
            "net_weighted_win": None if net_weighted_win is None else round(net_weighted_win, 2),
            "net_weighted_edge": None if net_weighted_edge is None else round(net_weighted_edge, 2),
            "pure_weighted_win": None if pure_weighted_win is None else round(pure_weighted_win, 2),
            "pure_weighted_edge": None if pure_weighted_edge is None else round(pure_weighted_edge, 2),
            "guard_ok": guard_ok,
            "pure_guard_ok": pure_guard_ok,
            "promoted": promote,
            "gate": heur_gate,
            "heur_seed_gates": heur_seed_gates,
            "net_gate": net_gate,
        }
        with open(run_dir / "log.jsonl", "a", encoding="utf-8") as handle:
            handle.write(json.dumps(row) + "\n")
        print(json.dumps(row), flush=True)


if __name__ == "__main__":
    main()
