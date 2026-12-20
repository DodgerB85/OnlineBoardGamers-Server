# TGT AI: simple PUCT, TGTN v5 graph net and BOB-style training

This document describes the TGT AI end to end: browser runtime, Rust rules
engine and search, observations, networks, replay data, training and gates.

Short version:

- The Rust engine owns legality, scoring, state transitions and search. It runs
  authoritatively on the Django server and is compiled to WebAssembly for the
  browser.
- **Search is deliberately simple (BOB-style):** one fresh PUCT tree per
  decision over all legal actions, network priors and leaf values, optional
  root Dirichlet noise and wall-clock cap. No progressive widening, transposition
  table, leaf cache, persistent subtree, root veto/floor, iterative deepening,
  pricing-only shortcut or stall guard. Single-choice decisions return directly
  without calling the network or running simulations. Callers skip moves that
  repeat a seen state; one guaranteed horizon line completes the pending chain
  and crosses `end_turn` so every non-forced decision looks one full turn ahead.
- **Observations:** legacy v1 is 655 actor-view floats. Current v2 keeps that
  summary, adds exact pending/bid details and appends packed per-square board
  tokens (28 floats per non-OOB square, including owner/monument/craftsman/
  resource/depleted/rotation/price). Every encoding rotates seats so the player
  to move is slot 0; unused seats are zero-padded.
- **Networks:** `TGTN` v5 is a BOB-style graph network with a **shared value
  and policy torso**: per-square encoder + position embedding + global
  broadcast + neighbour mean message passing, pooled mean/max/global into a
  128-wide shared torso, factorised 715 policy logits plus a low-rank
  kind/tile × square-token term, and 5 value outputs. Value targets are the
  simple final-rank scalar only. Legacy TGTN v1-v4 MLP files still load and
  receive v1 observations.
- **Training:** `train/az.py` is the BOB-style loop (self-play generation ->
  sliding window -> AdamW -> export -> optional ladder eval). `gen` skips
  single-choice decisions and records only network-search decisions on full
  searches; value target is the simple terminal rank. Legacy v4 training
  scripts remain for old checkpoints.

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
   `TgtPolicy::search_action` replays the saved log, rejects repeated-state
   moves via the seen-state guard, runs the simple search and returns the
   action.
4. On page start the browser logs `[TGT AI] players=... weights=...
   version=... alpha=... sims=... aiSeats=...`. `version` is a short SHA-256 of
   the selected weights file, and the weight URL carries `?v=...` to bust stale
   browser caches. `TGT/views.py` chooses `tgt_weights_<N>p.bin` for 2/3/4/5
   players when present, otherwise `tgt_weights.bin`, and computes the hash.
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

### Current v2 (`features_v2.rs`, packed cells)

First 655 floats are the legacy actor-relative summary, followed by extras:

- `board_side / 18`, per-seat bids this round, next-turn-order positions,
  `shad_last_paid`;
- exact pending details: selected-resource squares, up to 8 detailed offering
  records (square, tile, rotation, owner, hubs, cost, secondary flag and
  resource squares), build-monument squares, staged-price adjusted flags,
  pending shaman resource;
- then one 28-float block for every non-OOB map square in row-major order:
  row/col, base terrain one-hot (empty/water/start/wood/clay/ivory/diamond),
  current water, depleted, added resource, monument level + relative owner,
  craftsman anchor/relative owner/tile/rotation/price.

Cell order and row/col let the network rebuild the 18×18 neighbour grid and map
`action.square` to the right square token.

### Actions (`ActionSlots`, 31 kinds, 715 policy parameters)

Actions factorise into nine tables: kind (31), tile (14), rotation (3), square
(325), god (32), specialist (6), resource (14), amount (256), extra (16) plus
pricing-only tile (14) and price amount (4) slots = 715. A policy logit sums the
selected table entries; v5 adds `(q_kind[kind] + q_tile[tile]) · square_token`
for spatial actions. Rules engine `legal_action_slots()` remains the single
legality source and every legal action is scored.

## 3. Networks

### TGTN v5 graph network (`graph_net.rs`)

- Encoder per square: linear cell features (28) → `dim` (default 24), plus
  learned 16×16...18×18 position embedding and global linear embedding.
- `rounds` (default 1) neighbour-mean message-passing rounds over the 18×18
  grid: `h = relu(h + W2 relu(W1 [mean_neighbours, h]))`.
- Pool `[mean(h), max(h), global_embedding]` into the **shared torso** (128).
- Heads from the shared torso: 5 tanh value outputs; 715 factorised policy
  logits; small spatial projection `K=8` used with kind/tile queries for the
  action's square token. No separate value torso and no dedicated pricing
  network branch.
- Binary format `TGTN` v5, header stores feature/cell/dim/rounds/torso/policy/
  value/spatial shapes and exact float count validated on load.

### Legacy TGTN v1-v4

`nn.rs` retains the old MLPs (v4 independent policy/value torsos, interaction
tables, unmasked pricing branch, exact v3→v4 warm-start) and v1-v4 binary
loading so deployed v4/v3 checkpoints keep working with v1 observations.

## 4. Search (`TGT/engine/src/search.rs`)

- One fresh PUCT tree per decision (`c_puct = 1.5`, FPU reduction 0.10). Root
  expands all legal actions; internal nodes expand all legal actions when first
  visited. Selection uses the acting seat's value component; backup stores all
  absolute seats' values.
- Network priors and leaf values come from the loaded network (v2 features for
  v5, v1 features for legacy). Without a network, heuristic priors/leaf values
  are the fallback. Optional `--root-dirichlet` noise is mixed at the root only.
- **Guaranteed horizon line:** before normal simulations, one isolated probe
  follows the heuristic completion policy until `end_turn` is legal, takes it,
  and evaluates the next-turn position with the network. It is not backed up
  into the PUCT tree, so it guarantees one full turn of lookahead without
  biasing early visits; the `tgt_train horizon` command and Rust test verify
  `reached_end_turn` at live sim counts.
- **Single-choice decisions** return immediately without calling the network,
  running simulations or entering replay/training data.
- **Seen-state guard:** callers (`gen`, `ladder` play, Wasm browser policy) track
  state keys and skip a top action that returns to an already seen state;
  this prevents cancel/pending loops while keeping every legal action in search.
- Optional wall-clock budget stops further simulations after at least one.

## 5. Replay data (`TGTR` v2)

Header: `TGTR`, version 2, feature version 2, variable feature count, 715 policy
params, 5 value outputs. Each record: game index, actor, players, action count
(always >1), legal actions with flat slot indices and visit targets, feature
count + packed v2 observation, search value and simple terminal rank value
target (actor-relative, `1 - 2*rank/(n-1)`; stalled/aborted games use zero).
Legacy v1 replay files remain readable by the Rust reader.

## 6. Training

### BOB-style loop (`train/az.py`, TGTN v5)

`python TGT/engine/train/az.py --run <dir> [--seed-replay FILE...] --gens N ...`

- Each generation calls `tgt_train gen` with the current weights (`--sims`
  full searches with Dirichlet noise and early-move sampling, `--fast-sims`
  unrecorded fast decisions; single-choice decisions are skipped in the engine).
- Samples join a sliding window; a fresh AdamW optimizer (default lr 1e-3,
  batch 512) trains on random batches from the window. Loss = policy CE over
  legal actions + value MSE on active seats against the simple terminal target.
- `--seed-replay` pretrains the fresh graph net on v2 teacher shards (e.g.
  generated with the incumbent legacy net) before generation; with
  `--init-weights FILE` a fresh run instead starts from an exported TGTN v5
  checkpoint file (writing `gen_0000.bin`/`model.pt` and skipping pretraining).
  `--resume` continues a run from its saved `model.pt`, data and weights.
  `--search-value-mix F` optionally blends root search value into the
  terminal-rank value target during training (evaluation always reports
  terminal MSE/sign).
  `--val-every-games N` holds out games with `game_index % N == 0` and logs
  validation policy CE, top-1 agreement, value MSE and value sign accuracy.
- Weights export to TGTN v5; optional ladder eval (`--eval-every`) logs score
  edge vs heuristic. `--check` trains a few steps, exports, and compares Rust
  `tgt_train infer` action logits/values against PyTorch.

### Legacy trainers

`train.py`, `train_torch.py`, `iterate.py` remain for old v1/v4 experiments and
`--check` self-tests; they do not load v2 replay observations.

## 7. Gates and current lineup

Only candidates that beat the incumbent on both fresh-seed paired gates are
promoted. Current deployed weights:

| file | arch | origin | last accepted gate (64 sims, alpha 1.0) |
|---|---|---|---|
| `weights/best.bin` | v4 | 2p/shared, 260 games 64-sim teacher | seeds 7000/8000, 100g: `+0.21`, `+0.57`; promoted |
| `weights/best_3p.bin` | v3 | retained legacy v3 specialist | candidate `-0.34`, `-0.36`; rejected |
| `weights/best_4p.bin` | v5 | clean 1200-game v2 teacher (400+800, 128 sims), 3 pretrain passes, D24 R1 shared torso; then 3 BOB-style self-play gens (teacher+selfplay window 500k, 200 games/gen, 128/32 sims), gen2 selected | seeds 24000/25000, 400g: `+0.80`, `+1.06`; promoted (1 unfinished stall at seed 24099) |
| `weights/best_5p.bin` | v4 | 220-game 64-sim teacher | seeds 7000/8000, 100g: `+0.63`, `+0.32`; promoted |

Current hashes (SHA-256 prefix): `3fd04d061d8b`, `d645cbea475e`,
`44019a18b07e`, `569adbc0dba9`. The first v5 4p pilot (clean 400-game v2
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
2p `-5.81`, 3p `+5.61`, 4p `+9.29` (51.7% wins, rank 1.76), 5p `+10.44`;
priority mean 49.28% wins / rank 1.852 / `+7.39` edge. Self-play is improving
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
| `TGT/engine/src/features.rs` | legacy v1 observation (655) |
| `TGT/engine/src/features_v2.rs` | current graph observation (globals + packed cells) |
| `TGT/engine/src/graph_net.rs` | TGTN v5 graph network forward/format |
| `TGT/engine/src/nn.rs` | `Net` wrapper: v5 graph + legacy v1-v4 |
| `TGT/engine/src/search.rs` | simple PUCT, horizon line, seen-state helper |
| `TGT/engine/src/replay.rs` | TGTR v2 replay + v1 reader |
| `TGT/engine/src/wasm.rs` | browser Wasm policy bindings |
| `TGT/engine/src/bin/tgt_train.rs` | CLI: smoke, duel, ladder, gen, horizon, rollout, infer |
| `TGT/engine/train/az.py` | BOB-style v5 self-play trainer + parity check |
| `TGT/engine/train/train*.py`, `iterate.py` | legacy v4 trainers/loop |
| `TGT/engine/weights/` | deployed weights + `benchmark.json` |

```powershell
# Rust tests (35 tests: rules, search, v2 obs, v5 graph, horizon, legacy nn)
cargo test --manifest-path TGT\engine\Cargo.toml

# Rebuild native server binding, Wasm assets and Vue bundle
TGT\Compile_Engine.cmd
TGT\Compile_Wasm.cmd
cd TGT\vueTGT; npm run build

# Self-checks
.venv\Scripts\python.exe TGT\engine\train\az.py --run $env:TEMP\check --check
.venv\Scripts\python.exe TGT\engine\train\train.py --check
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check

# Generate teacher data, train v5, gate
tgt_train gen --out $env:TEMP\seed.bin --games 400 --players 4 --sims 128 --threads 20 --net TGT/engine/weights/best_4p.bin --alpha 1.0 --temp 1.0 --temp-actions 24 --root-dirichlet 0
.venv\Scripts\python.exe TGT\engine\train\az.py --run $env:TEMP\v5_4p --seed-replay $env:TEMP\seed.bin --gens 1 --players 4 --full-sims 64 --fast-sims 16 --full-prob 0.25 --sample-moves 60 --root-dirichlet 0.3 --root-dirichlet-mix 0.25 --device auto
tgt_train ladder --players 4 --games 400 --seed 14000 --threads 20 --a search:64 --b search:64 --net $env:TEMP\v5_4p\weights\gen_0001.bin --alpha 1.0 --net-b TGT/engine/weights/best_4p.bin --alpha-b 1.0
tgt_train horizon --players 4 --games 6 --actions 80 --sims 512 --net TGT/engine/weights/best_4p.bin --alpha 1.0
```
