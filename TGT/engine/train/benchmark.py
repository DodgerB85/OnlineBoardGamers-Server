#!/usr/bin/env python3
"""Fixed-seed benchmark for TGT weights across 2-5 players.

Runs the native CLI's paired-seat ladder against the heuristic bot and,
optionally, against another network checkpoint.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BIN = ROOT / "target" / "release" / ("tgt_train.exe" if os.name == "nt" else "tgt_train")
LINE_RE = re.compile(
    r"players=(\d+).*?win_rate=([\d.]+)%.*?mean_rank=([\d.]+).*?score_edge=([+-][\d.]+)"
)


def parse_rows(output: str) -> dict[str, dict[str, float]]:
    rows = {}
    for line in output.splitlines():
        match = LINE_RE.search(line)
        if match:
            players, win, rank, edge = match.groups()
            rows[players] = {
                "win_rate": float(win),
                "mean_rank": float(rank),
                "score_edge": float(edge),
            }
    if not rows:
        raise SystemExit("could not parse ladder output")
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


def priority_summary(
    rows: dict[str, dict[str, float]], weights: dict[int, float]
) -> dict[str, float]:
    selected = [(int(players), row, weights.get(int(players), 0.0)) for players, row in rows.items()]
    selected = [(players, row, weight) for players, row, weight in selected if weight > 0]
    if not selected:
        selected = [(int(players), row, 1.0) for players, row in rows.items()]
    total = sum(weight for _, _, weight in selected)
    return {
        "mean_win": round(sum(row["win_rate"] * weight for _, row, weight in selected) / total, 2),
        "mean_rank": round(sum(row["mean_rank"] * weight for _, row, weight in selected) / total, 2),
        "mean_edge": round(sum(row["score_edge"] * weight for _, row, weight in selected) / total, 2),
    }


def run_ladder(args: list[str]) -> dict[str, dict[str, float]]:
    cmd = [str(DEFAULT_BIN), "ladder", *args]
    print("+", " ".join(cmd), flush=True)
    result = subprocess.run(cmd, text=True, capture_output=True)
    if result.stdout:
        print(result.stdout.rstrip(), flush=True)
    if result.stderr:
        print(result.stderr.rstrip(), flush=True)
    if result.returncode != 0:
        raise SystemExit(f"ladder failed ({result.returncode})")
    return parse_rows(result.stdout)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--net", required=True, help="candidate network weights")
    parser.add_argument("--net-b", help="optional baseline network to compare against")
    parser.add_argument("--players", default="2,3,4,5")
    parser.add_argument("--games", type=int, default=300, help="games per player count")
    parser.add_argument("--seed", type=int, default=3000)
    parser.add_argument("--sims", type=int, default=16)
    parser.add_argument("--threads", type=int, default=os.cpu_count() or 1)
    parser.add_argument("--alpha", type=float, default=0.85)
    parser.add_argument(
        "--priority-weights",
        default="4:4,5:3,3:2,2:1",
        help="player-count weights for the broker priority summary",
    )
    parser.add_argument("--out", help="optional JSON output path")
    args = parser.parse_args()
    weights = parse_weights(args.priority_weights)

    common = [
        "--players", args.players, "--games", str(args.games),
        "--seed", str(args.seed), "--threads", str(args.threads),
    ]
    heuristic = run_ladder([
        *common, "--a", f"search:{args.sims}", "--b", "heuristic",
        "--net", args.net, "--alpha", str(args.alpha),
    ])
    payload = {
        "config": {
            "games_per_players": args.games,
            "seed": args.seed,
            "sims": args.sims,
            "alpha": args.alpha,
            "priority_weights": args.priority_weights,
        },
        "heuristic": heuristic,
        "priority_heuristic": priority_summary(heuristic, weights),
    }
    if args.net_b:
        net_b = run_ladder([
            *common, "--a", f"search:{args.sims}", "--b", f"search:{args.sims}",
            "--net", args.net, "--alpha", str(args.alpha),
            "--net-b", args.net_b, "--alpha-b", str(args.alpha),
        ])
        payload["net_b"] = net_b
        payload["priority_net_b"] = priority_summary(net_b, weights)
    text = json.dumps(payload, indent=2)
    print(text)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
