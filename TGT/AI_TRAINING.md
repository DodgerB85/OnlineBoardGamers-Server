# TGT AI: simple PUCT, TGTN v6 graph net and BOB-style training

This document describes the TGT AI end to end: browser runtime, Rust rules
engine and search, observations, networks, replay data, training and gates.

Short version:

- The Rust engine owns legality, scoring, state transitions and search. It runs
  authoritatively on the Django server and is compiled to WebAssembly for the
  browser.
- **Search is deliberately simple (BOB-style):** one persistent PUCT tree per
  game (re-rooted to the played child, reset on state/net mismatch) over all
  legal actions, network priors and leaf values, optional root Dirichlet noise
  and wall-clock cap. No progressive widening, transposition table, leaf cache,
  root veto/floor, iterative deepening, pricing-only shortcut. Single-choice
  decisions return directly without calling the network or running simulations.
  One real horizon simulation per decision follows the pending chain to
  `end_turn` and is backed up through the tree within the simulation budget.
  An exact-state cycle guard and a last-resort board-repeat breaker handle loops.
- **Observations:** legacy v1 (655 floats) and v2 are frozen for existing
  checkpoints. Current v3 removes the random colour one-hot, records ordered
  bid amounts, adds history-derived Elegua/raise state and a compact pending
  Cancel snapshot, legal new-monument site counts and per-cell placement/range
  features, and appends packed per-square board tokens (34 floats per non-OOB
  square). Every encoding rotates seats so the player to move is slot 0; unused
  seats are zero-padded.
- **Networks:** `TGTN` v6 is the current BOB-style graph network with a
  **shared value and policy torso**: per-square encoder + position embedding +
  global broadcast + neighbour mean message passing, pooled mean/max/global into
  a 128-wide shared torso, factorised 715 policy logits plus a low-rank
  kind/tile × square-token term, and 5 value logits. The value head is a masked
  softmax over active seats (CE against softmax of final-rank utilities).
  TGTN v5 (v2 observation, 5 tanh scalar values) and legacy v1-v4 MLPs still
  load with their frozen observations.
- **Training:** `train/az.py` is the BOB-style loop (self-play generation ->
  sliding window -> AdamW -> export -> optional ladder eval). `gen` skips
  single-choice decisions and records only network-search decisions on full
  searches; value target is the terminal rank converted to a softmax target
  over active seats. Legacy v4 training scripts remain for old checkpoints.
- **Cheap experiment baselines:** `tgt_train` also exposes `uct:N[:c]` plain
  UCT MCTS with uniform random rollouts to terminal, `random` uniform-legal
  policy, and `judge` (the one-ply heuristic with loadable `JudgeWeights`).
  `train/cma_judge.py` tunes those weights with CMA-ES against a baseline
  (`--baseline uct:N` by default).

## 1. Runtime path in a real game

1. Django stores a game as `{config, log}` and uses `TGT/tgt_engine.pyd` to
   validate every submitted action and compute views. `views.py` emits
   `aiPolicy` with `sims=512`, `alpha=1.0`, `timeMs=600`, the selected weights
   URL and its SHA-256 version prefix.
2. When the current seat is an AI seat, `TGT/vueTGT/src/js/TGTvueRuntime.js`
   fetches the saved state (`/TGT/data/4/`) and calls `createAiPolicy` from
   `TGT/vueTGT/src/ai.js`.
3. The browser loads the Wasm policy and selected network once into a single
   Web Worker (`ai.worker.js`). Each request carries `timeBudgetMs=600`.
   `TgtPolicy::search_action` replays the saved log, runs the simple search
   in a persistent session/tree and returns the action. Exact-state cycles and
   long repeated-board stalls are handled by the cycle/stall guards.
4. On page start the browser logs `[TGT AI] players=... weights=...
   version=... alpha=... sims=... aiSeats=...`. `version` is a short SHA-256 of
   the selected weights file, and the weight URL carries `?v=...` to bust stale
   browser caches. `TGT/views.py` requires `tgt_weights_<N>p.bin` for the
   game's player count (2/3/4/5) and computes the hash; there is no shared
   fallback file.
5. The browser submits the chosen action as `aiMove`; Django independently
   validates turn ownership, stale-update token, mutex and rules version, then
   replays and saves it. The browser is never trusted for legality.
6. If no weights file exists or fails to load, search uses the heuristic
   fallback (`alpha = 0`). Weights are reloaded only when the page is loaded.

## 2. Observations and actions

### Legacy v1 (`features.rs`, 655 floats)

Used by legacy TGTN v1-v4 checkpoints: turn/phase/bids, current actor flags,
available gods/specialists and VR, remaining items, map tiles/board summary,
five relative seat blocks and pending scalars. `FEATURE_VERSION = 1`.

### Frozen v2 (`features_v2.rs`, deployed v5)

Kept for TGTN v5 checkpoints: legacy 655-float summary + pending/bid extras +
28-float per-square tokens. It has the known colour noise, misindexed bid list,
no history and no Cancel snapshot; do not train new models on it.

### Current v3 (`features_v3.rs`, 809 globals + 34 per-cell)

First 630 floats are the legacy actor-relative summary **without the random
colour one-hot**, followed by extras:

- `board_side / 18`, ordered `bids_this_round` count + up to 16 recent amounts
  (fixes the old seat-indexing error), next-turn-order positions,
  `shad_last_paid`, bids since last `new_turn` (Elegua state), and up to 8
  consecutive `raise_monument` history entries (raiser + square);
- compact pending Cancel snapshot: present flag, snapshot cows per relative
  seat, remaining-items total, actor craftsman prices; per-cell snapshot
  depleted/monument-level/craft-present flags;
- geometry/placement: legal new-monument site count per relative seat, plus
  per-cell actor legal-new-monument flag, rule-graph distance to actor's
  nearest monument and to any nearest monument (clipped at range 6; layers
  follow the same water/Simbi range expansion as the rules);
- exact pending details: selected-resource squares, up to 8 detailed offering
  records (square, tile, rotation, owner, hubs, cost, secondary flag and
  resource squares), build-monument squares, staged-price adjusted flags,
  pending shaman resource;
- then one 34-float block for every non-OOB map square in row-major order:
  row/col, base terrain one-hot (empty/water/start/wood/clay/ivory/diamond),
  current water, depleted, added resource, monument level + relative owner,
  craftsman anchor/relative owner/tile/rotation/price, snapshot depleted/level/
  craft-present, legal-new-monument flag, distance-to-actor-monument,
  distance-to-any-monument.

Cell order and row/col let the network rebuild the 18×18 neighbour grid and map
`action.square` to the right square token. v3 is 809 global floats plus 34
floats per non-OOB board square (variable length).

### Actions (`ActionSlots`, 31 kinds, 715 policy parameters)

Actions factorise into nine tables: kind (31), tile (14), rotation (3), square
(325), god (32), specialist (6), resource (14), amount (256), extra (16) plus
pricing-only tile (14) and price amount (4) slots = 715. A policy logit sums the
selected table entries; v5 adds `(q_kind[kind] + q_tile[tile]) · square_token`
for spatial actions. Rules engine `legal_action_slots()` remains the single
legality source and every legal action is scored.

## 3. Networks

### TGTN v6 graph network (`graph_net.rs`, legacy v5 supported)

- Encoder per square: linear cell features (34) → `dim` (default 24), plus
  learned 18×18 position embedding and global linear embedding.
- `rounds` (default 1) neighbour-mean message-passing rounds over the 18×18
  grid: `h = relu(h + W2 relu(W1 [mean_neighbours, h]))`.
- Pool `[mean(h), max(h), global_embedding]` into the **shared torso** (128).
- Heads from the shared torso: 5 raw value logits (masked softmax over active
  seats); 715 factorised policy logits; small spatial projection `K=8` used with
  kind/tile queries for the action's square token. No separate value torso and
  no dedicated pricing branch.
- v6 binary format validates feature version 3 (809 globals, 34 cells); v5
  files (feature version 2: 784/28, 5 tanh values) still load and keep the old
  scalar leaf-value conversion.
- Search leaf values for v6 are softmax probabilities over active seats; v1-v5
  keep `0.5 + 0.5*tanh`.

### Legacy TGTN v1-v4

`nn.rs` retains the old MLPs (v4 independent policy/value torsos, interaction
tables, unmasked pricing branch, exact v3→v4 warm-start) and v1-v4 binary
loading so deployed v4/v3 checkpoints keep working with v1 observations.

## 4. Search (`TGT/engine/src/search.rs`)

- One persistent PUCT tree per game (`c_puct = 1.5`, FPU reduction 0.10).
  `SearchSession::advance` re-roots to the played child after each move and
  keeps visits/value sums; a different state key or net resets the tree. Root
  expands all legal actions; internal nodes expand all legal actions when first
  visited. Selection uses the acting seat's value component; backup stores all
  absolute seats' values.
- Network priors and leaf values come from the loaded network (v3 features for
  v6, v2 for v5, v1 for legacy). Without a network, heuristic priors/leaf values
  are the fallback. Optional `--root-dirichlet` noise is mixed at the root only.
- **Horizon simulation:** the first simulation of each decision (counted in
  `sims`) follows the heuristic completion policy until `end_turn` is legal,
  expands and backs up that path with the next-turn network leaf value. It
  guarantees at least one real PUCT-backed line crosses `end_turn`; the
  `tgt_train horizon` command and Rust test verify `reached_end_turn` at live
  sim counts.
- **Single-choice decisions** return immediately without calling the network,
  running simulations or entering replay/training data.
- **Cycle/stall guards:** callers track exact state keys (`Game::state_key`)
  and, only when the chosen action returns to an exact already-seen state,
  `pick_non_cycling` picks the best root action whose result is new (old
  behaviour kept because it prevents pending cancel loops without affecting
  normal moves). Separately, after >80 consecutive unchanged board/economy
  keys (`Game::board_key`, ignoring turn/actor/cows/history),
  `choose_stall_escape` is a last-resort breaker picking an unseen-progress
  action, a bid pass, or a pending confirm/exit/end-turn.
- Optional wall-clock budget stops further simulations after at least one.
- Optional judge mixing (`--judge FILE --judge-leaf F --judge-prior F`) blends
  the tuned `JudgeWeights` evaluation into network leaf values and/or priors;
  without a network (`alpha = 0`) it uses the judge instead of the default
  heuristic fallback. `--judge-rollout-steps N` with a `uct:` agent truncates
  random rollouts at N steps and backs up the judge utility at the leaf.

### UCT + random rollout baseline (`search_uct`)

`tgt_train --a uct:<sims>[:c]` runs a small plain UCT tree per decision
(`DEFAULT_UCT_C = sqrt(2)`): uniform unvisited-first selection, all legal
actions expanded with shuffled order, uniform random legal rollouts skipping
cancel actions to terminal, and `terminal_utility` backup. Rollouts hitting
the 6000-action cap back up a 0.5 draw. It deliberately does not use the net,
priors, heuristic leaf values or the horizon simulation; the normal
cycle/stall guards still wrap the CLI agent. `--a random` is the cheap uniform
policy baseline. Full random rollouts cost roughly 10-20 ms of CPU each, so
start with low simulation counts (see the local rollout benchmark in
`README.md`).

## 5. Replay data (`TGTR` v2)

Header: `TGTR`, version 2, feature version 3, variable feature count, 715
policy params, 5 value outputs. Each record: game index, actor, players, action
count (always >1), legal actions with flat slot indices and visit targets,
feature count + packed v3 observation, search value and terminal rank value
target (actor-relative, `1 - 2*rank/(n-1)`; stalled/aborted games use zero).
The Rust reader still accepts v1 replay files and old v2-feature files.

## 6. Training

### BOB-style loop (`train/az.py`, TGTN v6)

`python TGT/engine/train/az.py --run <dir> [--seed-replay FILE...] --gens N ...`

- Each generation calls `tgt_train gen` with the current weights (`--sims`
  full searches with Dirichlet noise and early-move sampling, `--fast-sims`
  unrecorded fast decisions; single-choice decisions are skipped in the engine).
- Samples join a sliding window; AdamW (default lr 1e-3, batch 512) is created
  once, keeps its state across generations, and is saved in `model.pt`
  (`model`, `optimizer`, `gen`; old model-only checkpoints still resume). Loss
  = policy CE over legal actions + masked-softmax value CE over active seats
  against the softmax of blended rank utilities (`--search-value-mix F`
  optionally blends root search value first).
- `--seed-replay` pretrains the fresh graph net on v3 teacher shards (e.g.
  generated with the incumbent net, which can still use v2 features) before
  generation; with `--init-weights FILE` a fresh run instead starts from an
  exported TGTN v6 checkpoint file (writing `gen_0000.bin`/`model.pt` and
  skipping pretraining). `--resume` continues a run from its saved model/data.
- `--val-every-games N` holds out games with `game_index % N == 0` and logs
  validation policy CE, top-1 agreement, value CE and a ranking sign accuracy
  (predicted probability above 1/n agrees with positive rank utility).
- Weights export to TGTN v6; optional ladder eval (`--eval-every`) logs score
  edge vs heuristic. Each `log.jsonl` generation records wall/profile timings:
  `gen_seconds`, `gen_minutes`, `train_seconds`, `train_minutes`, `val_seconds`,
  `eval_seconds`, `total_seconds`, `iteration_minutes`, `steps_per_sec`,
  `ms_per_train_step`, `data_ms_per_batch`, `compute_ms_per_batch`,
  `gen_games_per_sec`, `gen_samples_per_sec`, `games_per_sec_iteration`,
  `eval_games_per_sec`; pretrain passes log `pass_seconds`, `steps_per_sec`,
  `ms_per_step` and total `pretrain_minutes`. `--check` trains a few steps,
  verifies optimizer-state persistence, exports/imports, and compares Rust
  `tgt_train infer` action logits/value logits against PyTorch.

### Heuristic judge weights + CMA-ES (`train/cma_judge.py`)

The one-ply heuristic in `ai.rs` scores legal actions with `evaluate_for_with`
plus action biases. `JudgeWeights` exposes 46 scalars (progress/score/VR/cows/
income/tech/craftsman and opponent weights, price/pending multipliers, bid
pass/amount biases, 31 action-kind biases, plus monument-level and turn
weights); its defaults reproduce the original heuristic exactly (last two
default 0). Legacy 44-value vectors still load by padding those two zeros. JSON
weight vectors load via `--judge FILE` and `tgt_train judge-default [--out FILE]`
prints the default vector.

`cma_judge.py --run DIR` optimises those weights with a small dependency-free
(only numpy) CMA-ES against fixed paired `tgt_train ladder` seeds, saving
`best.json` and `log.jsonl`. Defaults are intentionally small (4p, 8 games,
pop 8, 5 generations, `uct:2` baseline); raise `--games`/`--popsize` and the
baseline sims once the smoke run looks sensible. `--metric
edge|win|rank|combined` selects the fitness; `combined` is `win_rate +
10*(expected_rank - mean_rank) + 0.5*score_edge`. `--self-check` verifies the
optimizer on a sphere test.

First 4p pilot (seed 1000, 16 games, pop 8, 5 generations, `uct:2` baseline)
lifted the training edge from `+19.31` to `+26.00`; weights are saved as
`weights/judge_4p.json`. Held-out validation against the default heuristic:
seeds 22000/23000 (400 games each) `+11.20` / `+10.34` score edge, 39.8% / 34.5%
wins, mean rank 2.35 / 2.48. Against `uct:4` on seed 24000 (32 games) the tuned
judge scored `+24.40` edge versus `+17.03` for the default heuristic. This is an
experimental 4p result only; no gates or deployment weights changed.

Win-objective continuation: a short 6-generation run against the default
heuristic (seed 5000, 128 games/eval) produced `weights/judge_4p_win.json`
(42.8%/42.5% held-out wins on seeds 22000/23000, rank 1.80/1.83, but negative
score edge). A harder 15-generation run from that checkpoint (seed 5000, 400
games/eval, pop 16, 43.2% training win) saved `weights/judge_4p_hard.json`.
Held-out 400-game seeds: 20000-range seeds 22000/23000/25000/26000 gave
50.8%/47.8%/48.8%/53.0% wins and mean ranks 1.83/1.92/1.83/1.79 (score edges
`+0.27`/`-0.66`/`+0.04`/`+0.75`), versus 38.8%/41.0% wins on seeds 25000/26000
for `judge_4p_win.json`. On seed 3000 (120 games) it scored 40.0% wins, rank
2.06, `+0.45` edge; deployed 4p net search:64 remains higher there (55.0%,
1.78, `+8.73`), but the judge is far cheaper (tens of games/sec vs ~3). Against
`uct:2`/`uct:4` it still wins 96.9%/93.8% of 4p games.

Per-count hard runs (seed 5000, pop 16, 10 generations, win objective against
the default heuristic; 400 games/eval for 2p/3p, 250 for 5p) produced:
- 2p (`weights/judge_2p_hard.json`): training wins 50.0% -> 100.0%; held-out
  seeds 22000/23000/25000/26000 (400 games each) 99.0%/99.8%/99.5%/99.0% wins,
  rank 1.00-1.01, edges +1.16/+1.57/+1.39/+1.66; seed 3000 (120 games) 99.2%,
  rank 1.01, +1.72 versus deployed 2p net 23.3%, 1.77, -6.91. Copied.
- 3p (`weights/judge_3p_hard.json`): training 33.2% -> 58.2%; held-out seeds
  gave 54.0%/59.2%/58.8%/59.5% wins, rank 1.66-1.78, edges
  +7.52/+9.31/+8.84/+8.72; seed 3000 gave 58.3%, rank 1.68, +8.92 versus
  deployed 3p net 46.7%, 1.84, +4.09. Copied.
- 5p: training 20.0% -> 54.0%; held-out seeds 22000/23000 gave 38.0%/48.5%
  wins, rank 2.36/2.04, edges +6.02/+6.32; seed 3000 gave 38.3%, rank 2.12,
  +5.95 versus deployed 5p net 57.5%, 2.02, +9.93; fresh seeds 22000/23000
  net 400-game checks were 66.0%/59.2%, rank 1.79/1.89, +9.61/+9.47. Net is
  clearly stronger, so `judge_5p_hard.json` was not copied.

Combined-objective 4p continuation (seed 5000, 400 games/eval, pop 16, 10
generations from the hard checkpoint, then 8 generations with the extra
monument/turn fields) updated `weights/judge_4p_hard.json` (46-value vector):
held-out 400-game seeds 22000/23000/25000/26000 gave 54.2%/52.2%/54.0%/55.5%
wins, rank 1.70/1.76/1.72/1.74, edges +0.80/-0.37/+0.27/+0.87; seed-3000 120g
43.3% wins, rank 1.89, +0.66. It still trails the deployed 4p net on that
benchmark (55.0%, 1.78, +8.73) but is much cheaper.

4p search experiments: net+judge leaf/prior blends at 0.25 on seed 3000 120g
were roughly neutral (win 50.0-53.3%, rank 1.76-1.82, edge +8.59-9.01 versus
net-only 55.0%/1.78/+8.73); judge-only PUCT (`alpha=0`) was poor (~1% wins),
and judge-guided truncated UCT (`uct:8`, 8-step rollouts) also trailed (~14%
wins). The net-v6 4p retrain from a 400-game 64-sim teacher shard (110,652
samples, `--search-value-mix 0.25`, 8 pretrain passes) reached 60.0% wins /
rank 1.77 / +9.96 edge on seed 3000 120g, but a 60-game fresh head-to-head
gate versus deployed `best_4p.bin` was `-0.28` edge (within CI, not promoted).
No deployed `.bin` or `best_*` files changed.

### Legacy trainers

`train.py`, `train_torch.py`, `iterate.py` remain for old v1/v4 experiments and
`--check` self-tests; they do not load v2/v3 replay observations.

## 7. Gates and current lineup

Only candidates that beat the incumbent on both fresh-seed paired gates are
promoted. Current deployed weights:

| file | arch | origin | last accepted gate (64 sims, alpha 1.0) |
|---|---|---|---|
| `weights/best_2p.bin` | v4 | 2p specialist, 260 games 64-sim teacher (old v1 obs, until retrained) | seeds 7000/8000, 100g: `+0.21`, `+0.57`; promoted |
| `weights/best_3p.bin` | v3 | retained legacy v3 specialist | candidate `-0.34`, `-0.36`; rejected |
| `weights/best_4p.bin` | v5 | clean 1200-game v2 teacher (400+800, 128 sims), 3 pretrain passes, D24 R1 shared torso; then 3 BOB-style self-play gens (teacher+selfplay window 500k, 200 games/gen, 128/32 sims), gen2 selected | seeds 24000/25000, 400g: `+0.80`, `+1.06`; promoted (1 unfinished stall at seed 24099) |
| `weights/best_5p.bin` | v4 | 220-game 64-sim teacher | seeds 7000/8000, 100g: `+0.63`, `+0.32`; promoted |

Each count has its own required checkpoint (`best_2p.bin`, `best_3p.bin`,
`best_4p.bin`, `best_5p.bin`); there is no shared fallback. Current hashes
(SHA-256 prefix): `3fd04d061d8b`, `d645cbea475e`,
`44019a18b07e`, `569adbc0dba9`. The engine now supports TGTN v6 (v3 observation
without colour + fixed bid/history/snapshot features + masked-softmax value)
alongside frozen v1-v5 loaders; the live files above are still their old
formats until retrained. The first v5 4p pilot (clean 400-game v2
teacher data, 117,411 samples, graph net D24 R1 shared torso, 2 pretrain passes,
terminal-rank value target) was gated against deployed v4 on fresh seeds
20000/21000 (100 games/seed, 64 sims): `-1.62` and `-1.97` (one unfinished
stall); rejected. Scaling the clean teacher set to 400+800 games (365,695
samples, 3 passes on 328,646 train / 37,049 validation) flipped the same seed
pair to positive: seeds 20000/21000, 400 games/seed, 64 sims -> `+0.57` and
`+0.30` (1 unfinished stall, seed 21001 seat 3); promoted to `best_4p.bin`
(hash `8e079296fe97`). An experimental un-divided per-seat value MSE retrain
(run8) had slightly worse held-out metrics (policy 0.8732, value 0.0691, top1
87.9%) and was not promoted.

The BOB-style self-play loop then ran 3 generations from that promoted
checkpoint with the two teacher shards kept in a 500k sliding window (200 games
and 128 sims vs 32 fast sims at 25% full per generation, root Dirichlet 0.3/mix
0.25, ~15k training samples and 30 steps per generation). Fixed seed-3000
120-game heuristic benchmark: gen1 48.3% / `+8.23`, gen2 51.7% / `+9.29`, gen3
45.0% / `+7.84` (starting run7 34.2% / `+7.17`). Gen2 screened positively on
seeds 22000/23000 (100g: `+1.28`, `+1.60`; 2 unfinished stalls) and cleared
fresh acceptance gates on seeds 24000/25000 (400g: `+0.80`, `+1.06`; 1
unfinished stall at seed 24099), so gen2 (`44019a18b07e`) is now promoted.
An experimental run8 value-loss experiment is noted in `benchmark.json`.

Under the simplified search the seed-3000 120-game heuristic benchmark is now
2p `-6.91`, 3p `+4.09`, 4p `+8.73` (55.0% wins, rank 1.78), 5p `+9.93`;
priority mean 50.92% wins / rank 1.863 / `+6.60` edge (all 480 games finished,
0 errors) after persistent tree reuse, the real horizon sim and exact-state
cycle guard. Self-play is improving
the 4p model from a weak start, but it still scores below legacy v4 against the
heuristic, and held-out diagnostics show the main gap remains value calibration:
policy CE 0.8531 vs target entropy 0.7886 (top-1 88.7%; 99.8% on low-entropy
positions), while value MSE is 0.3417, sign accuracy 71.9%, regression slope
0.40 (predictions compressed toward zero; targets +/-1 predict about +/-0.42).
Self-play validation value barely moved (~0.068 logged / raw ~0.34). A follow-up
scaled self-play round (3 gens x 400 games, reuse 2.0, 300k window, ~117-129
steps/gen) degraded policy and never beat live gen2 (seed-3000 edge +8.44 /
+6.60 / +4.09). A teacher retrain with `--search-value-mix 0.25` reached
68.3% / +11.73 against the heuristic but lost both fresh paired gates to gen2
(seeds 26000/27000: `-0.05` with 400 finished, `-0.74` with 398 finished and 2
stalls). Both were rejected, so gen2 remains live. See
`weights/benchmark.json` for exact rows, gates and rejected trials. Fresh-seed
gates are the promotion criterion; losses/validation metrics are tracked in
trainer logs but never promote by themselves.

## 8. File map and commands

| path | role |
|---|---|
| `TGT/engine/src/model.rs`, `actions.rs`, `mapfns.rs`, `helpers.rs`, `view.rs` | rules/state/views |
| `TGT/engine/src/features.rs` | frozen legacy v1 observation (655, old colour one-hot for old MLPs) |
| `TGT/engine/src/features_v2.rs` | frozen v2 observation for deployed v5 weights |
| `TGT/engine/src/features_v3.rs` | current v3 observation (630 summary + extras + 31 cell) |
| `TGT/engine/src/graph_net.rs` | TGTN v6 softmax graph + v5 compatibility forward/format |
| `TGT/engine/src/nn.rs` | `Net` wrapper: v6/v5 graph + legacy v1-v4 |
| `TGT/engine/src/search.rs` | simple persistent PUCT, UCT + random rollout baseline, stall escape |
| `TGT/engine/src/replay.rs` | TGTR v2 replay (v3/v2 features) + v1 reader |
| `TGT/engine/src/wasm.rs` | browser Wasm policy bindings |
| `TGT/engine/src/ai.rs` | heuristic action judge + loadable `JudgeWeights` |
| `TGT/engine/src/bin/tgt_train.rs` | CLI: smoke, duel, ladder, gen, horizon, rollout, infer, judge-default; agents heuristic/random/judge/search/uct |
| `TGT/engine/train/az.py` | BOB-style v6 self-play trainer + parity check |
| `TGT/engine/train/cma_judge.py` | CMA-ES tuner for heuristic judge weights |
| `TGT/engine/train/train*.py`, `iterate.py` | legacy v4 trainers/loop |
| `TGT/engine/weights/` | `best_2p/3p/4p/5p.bin` + `benchmark.json` |

```powershell
# Rust tests (41 tests: rules, search/tree reuse/stall escape, UCT baseline, judge weights/tuned search, v3 obs/snapshots/history/geometry, v6 graph, horizon, legacy nn)
cargo test --manifest-path TGT\engine\Cargo.toml

# Rebuild native server binding, Wasm assets and Vue bundle
TGT\Compile_Engine.cmd
TGT\Compile_Wasm.cmd
cd TGT\vueTGT; npm run build

# Self-checks
.venv\Scripts\python.exe TGT\engine\train\az.py --run $env:TEMP\check --check
.venv\Scripts\python.exe TGT\engine\train\train.py --check
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check

# Cheap baselines + judge tuning
tgt_train duel --players 4 --seed 2 --a uct:2 --b random --verify
tgt_train ladder --players 4 --games 16 --seed 1000 --threads 8 --a judge --b uct:2
.venv\Scripts\python.exe TGT\engine\train\cma_judge.py --run $env:TEMP\judge_cma --players 4 --games 8 --popsize 8 --generations 5 --baseline uct:2

# Generate teacher data, train v6, gate
tgt_train gen --out $env:TEMP\seed.bin --games 400 --players 4 --sims 128 --threads 20 --net TGT/engine/weights/best_4p.bin --alpha 1.0 --temp 1.0 --temp-actions 24 --root-dirichlet 0
.venv\Scripts\python.exe TGT\engine\train\az.py --run $env:TEMP\v6_4p --seed-replay $env:TEMP\seed.bin --gens 1 --players 4 --full-sims 64 --fast-sims 16 --full-prob 0.25 --sample-moves 60 --root-dirichlet 0.3 --root-dirichlet-mix 0.25 --device auto
tgt_train ladder --players 4 --games 400 --seed 14000 --threads 20 --a search:64 --b search:64 --net $env:TEMP\v6_4p\weights\gen_0001.bin --alpha 1.0 --net-b TGT/engine/weights/best_4p.bin --alpha-b 1.0
tgt_train horizon --players 4 --games 6 --actions 80 --sims 512 --net TGT/engine/weights/best_4p.bin --alpha 1.0
```
