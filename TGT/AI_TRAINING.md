# TGT AI: search v2, branched GPU training and gates

This document describes the TGT AI end to end: browser runtime, Rust rules
engine and search, the branched neural network, GPU/NumPy training, and the
fixed-seed paired gates used to promote checkpoints.

Short version:

- The Rust engine owns legality, scoring, state transitions and search. It
  runs authoritatively on the server and is compiled to WebAssembly for the
  browser.
- Search v2 is a multi-player PUCT MCTS with all legal actions available (no
  candidate cap), progressive widening at internal nodes, iterative deepening,
  a 128-bit state hash, a transposition table, cached leaf values and a
  persistent subtree session between decisions. Search runs as one shared tree
  per decision.
- The network file format is `TGTN` v3: a shared torso (`192 -> 96`) with wider
  separate policy (`128`) and value (`128`) hidden branches plus the dedicated
  pricing branch (`32 -> 20`). Legacy v1/v2 files still load.
- Training v2 uses deeper 64-simulation teacher self-play visits as policy
  targets over all legal actions, blends terminal outcomes with bootstrapped
  search values for the value head, anneals the heuristic floor through the
  loop (`alpha` schedule ending at `1.0`), trains on GPU with PyTorch, and only
  promotes checkpoints that win paired priority-weighted gates.

## 1. Runtime path in a real game

1. Django stores a game as `{config, log}` and uses `TGT/tgt_engine.pyd` to
   validate every submitted action and compute views.
2. When the current seat is an AI seat, `TGT/vueTGT/src/js/TGTvueRuntime.js`
   fetches the saved state (`/TGT/data/4/`) and calls `createAiPolicy` from
   `TGT/vueTGT/src/ai.js`.
3. The browser loads the Wasm policy and selected network once into a single
   Web Worker (`ai.worker.js`). The worker keeps one `TgtPolicy` instance and
   its persistent `SearchSession`, so the decision tree and leaf cache survive
   across moves.
4. On page start the browser logs `[TGT AI] players=... weights=...
   version=... alpha=... sims=... aiSeats=...`. `version` is a short SHA-256 of
   the selected weights file, and the weight URL carries `?v=...` to bust stale
   browser caches. `TGT/views.py` chooses `tgt_weights_<N>p.bin` for 2/3/4/5
   players when present, otherwise `tgt_weights.bin`, and computes the hash.
5. The browser submits the chosen action as `aiMove`; Django independently
   validates turn ownership, stale-update token, mutex and rules version, then
   replays and saves it. The browser is never trusted for legality.
6. If no weights file exists or fails to load, search runs with the heuristic
   path (`alpha = 0`). Weights are reloaded only when the page is loaded.

Deployment shape: `TGT/engine/weights/best.bin` is the shared/2p champion;
`best_3p.bin`, `best_4p.bin`, `best_5p.bin` override by player count. The Wasm
build copies them to `TGT/static/TGT/ai/tgt_weights*.bin`.

## 2. State and action representation

### Features (655 floats, version 1)

`TGT/engine/src/features.rs` encodes the actor's view into 655 normalised
floats: turn/phase/bids, actor flags, available gods/specialists and VR
values, remaining items, map tiles/board summary, up to five seat blocks
(actor first, then relative seats) with cows, score, VR, turn positions,
monuments, craftsmen/prices, gods, specialists and techs, plus pending-state
scalars. Unused seats are zero-padded.

`FEATURE_VERSION = 1` is in replay and network headers. The encoding has not
changed; v3 branch layers are a network-shape change only.

### Actions (`ActionSlots`, 31 kinds, 715 policy parameters)

Raw actions are factorised into nine small slot tables (kind 31, tile 14,
rotation 3, square 325, god 32, specialist 6, resource 14, amount 256, extra
16 = 697 legacy parameters). Pricing uses 14 tile slots and 4 price slots,
bringing the table to 715 parameters. A non-pricing action logit is the sum of
its nine table entries; `set_price` / `confirm_prices` use the dedicated
pricing branch. JSON actions exist only at API/UI/Wasm boundaries; internal
search/training uses `ActionSlots`.

The engine's `Pending::SetPrices` now tracks which tiles were adjusted in the
current pricing session, so a tile can be repriced at most once before
`confirm_prices`; this removes an unbounded legal-but-no-progress pricing loop
at the rule level. `legal_action_slots()` remains the single legality source.

## 3. Network: `TGTN` v3

`TGT/engine/src/nn.rs` implements the forward pass in pure Rust (shared by
native inference and Wasm). `TGT/engine/train/train.py` and
`train_torch.py` implement matching training passes.

```
655 features
   -> 192 ReLU        shared torso
   ->  96 ReLU
      -> 128 ReLU    separate policy branch
         -> 715 factorised policy logits (697 legacy + 18 pricing slots)
      -> 128 ReLU    separate value branch
         -> 5 tanh value outputs, actor-relative in [-1, 1]
655 features (board/global counts masked)
   ->  32 ReLU        dedicated pricing branch
   ->  20 factorised rows (confirm / set_price kind, tile, price)
```

- Parameter count: **283,844 float32** (~1.14 MB) for the v3 default shape.
- Legacy `TGTN` v1 (697 policy params, no pricing branch) and v2 (shared torso
  with direct policy/value heads + pricing branch, 235,972 params) still load.
  `from_bytes` checks magic, version, feature version, feature count, hidden
  widths, branch widths, policy-parameter count, value-output count and exact
  float count; malformed files are rejected rather than misread.
- `--expand-init` warm-starts a v2 checkpoint into v3 with an exact identity
  embedding for the new policy/value branches: at step 0 the expanded network
  computes the same logits and values as the v2 source, then the wider branch
  parameters train normally.
- Value outputs are actor-relative (offset 0 = current actor, next seats in
  seat order), masked for inactive seats in training.

## 4. Search v2 (`TGT/engine/src/search.rs`)

Search is full-information multi-player PUCT. Each tree node keeps the complete
`Game` state.

### No action caps

- The root expands **every** legal action from `legal_action_slots()`. There is
  no top-12/18/48 truncation and no placement sampling. `SearchOutput.root`
  reports every legal root action (unvisited entries have weight 0 in replay
  targets).
- Internal nodes store the complete legal action list, sorted by prior for
  activation order, and use progressive widening: initial active children are
  `max(8, 4 * sqrt(visits+1))`, capped only by the size of the complete legal
  list. More legal actions unlock as visits grow; nothing is permanently
  dropped. Root nodes activate all legal children immediately.
- Heuristic priors still order/favour sensible moves and veto-prior no-ops,
  cancels, provably dead-end raises and free-build `end_turn` passes (tiny
  positive prior, still in the tree), but none are removed from legality.

### Tree/search mechanics

- One expansion/evaluation per simulation (standard MCTS): descend existing
  nodes, expand one new leaf, evaluate its leaf value, back up visits/values.
  Depth grows naturally with visits rather than being hard-capped at 8.
- Iterative deepening: simulations are split over increasing depth caps
  (`4, 8, 16, ...` up to `clamp(sims, 8, 128)`), reusing the same tree; the
  final pass gets 60% of the simulation budget. `depth_limit` only stops
  descending in shallow passes; tree nodes persist.
- State key: deterministic 128-bit hash (`state_hash.rs`) over config, players,
  board, turn/bidding state, pending state (including pricing adjusted flags),
  flags, snapshots, final standings and a cached cumulative history-chain hash.
  Identical states hash equally; relevant changes hash differently.
- Transposition table + leaf cache: `SearchSession` maps state keys to nodes
  and caches leaf value vectors. Transpositions within a search share child
  nodes; leaf evaluations are reused.
- Subtree reuse across decisions: when the next decision state exists in the
  persistent session, that node becomes the root (with root priors recomputed
  for its complete legal list); inherited statistics are discounted by `0.25`
  at promotion to keep new simulations dominant. `SearchSession` is reset on
  weight or alpha changes.
- Lipschitz/PUCT selection: `Q + 1.4 * prior * sqrt(visits+1)/(1+child_visits)`
  using the acting seat's value component. Unvisited children use the parent's
  current Q (first-play urgency) instead of a fixed optimistic 0.5. Root action
  is the highest-visit action (ties by Q then prior).
- Leaf value: terminal states use final ranks in `[0, 1]`; non-terminal leaves
  blend heuristic `evaluate_all` mapped through `tanh` with network value
  (`0.5 + 0.5 * tanh`) by `alpha`.
- Cycle actions (e.g. cancelling back to an ancestor) get actor value 0 for
  that edge.

### Pricing decisions

Pending `SetPrices` remains a dedicated decision step: all current legal
pricing actions are included. Heuristic price scores (using the price-aware
evaluator and no-op penalties) provide the heuristic index/fallback; when a
network is loaded, the dedicated pricing branch's probabilities are blended
with the heuristic for `alpha` and vetoed no-op actions are suppressed. Visits
are allocated proportionally to probabilities over all legal options. This
preserves contextual pricing (early low prices, late high prices, confirm when
staged prices are already optimal) while respecting the engine's adjusted-tile
rule.

### Alpha

`alpha` is the network blend weight for priors and leaf values:
`0.0` pure heuristic, `0.85` current browser/gate default, `1.0` pure network.
`iterate.py` supports an annealing schedule ending at `1.0`
(`--alpha-schedule 0.5,0.75,0.9,1.0` by default). Promotion still requires
paired wins and non-regressing 4p/5p guards, so the heuristic floor is only
dropped as the value/search estimates earn it.

### Stall guard

A persistent session tracks a structural progress key (per-player monuments,
craftsmen, prices, gods, specialists, techs, VR cap, board/resources/remaining
items, available pools, phase/actor/turn order) excluding cows, turn counters
and transient flags. If the same key recurs, or an action returns to the same
progress key, the session marks the decision stalled/failed: pass actions and
repeated failed actions get tiny priors, and root selection prefers a legal
progress action (all actions remain legal/available). This breaks pass and
cancel loops without changing the rules engine. The engine also enforces the
adjusted-tile pricing rule.

### Browser choice and self-play action choice

- Live browser play takes the highest-visit root action.
- `gen` samples early decisions (`--temp 1.0`, `--temp-actions 24`) from the
  root visit distribution for diversity, then uses the argmax. Recorded policy
  targets are always the visit distribution over all legal root actions.

## 5. Replay data (`TGT/engine/src/replay.rs`)

`tgt_train gen` writes binary `TGTR` v1 records. Each non-forced decision
records:

- `game_index`, actor, player count;
- **all legal root actions** as nine u16 slot indices plus policy target
  weights (root visits / total visits; unvisited actions recorded with 0);
- 655-float feature vector for the state;
- `search_value`: visit-weighted root value in `[-1, 1]`, actor-relative,
  computed from the search's child value sums (bootstrapped/search estimate);
- `value_target`: terminal outcome target from final standings (rank + overshoot
  margin, rotated actor-relative, `[-1, 1]`).

Header: `TGTR`, version 1, feature version, feature count, policy-parameter
count, value-output count. `ReplayReader` and the Python loaders validate
headers/strides and accept the full legal action lists (no 128-action cap).

## 6. Training v2 (`train.py` / `train_torch.py`)

### Policy and value targets

- **Policy:** softmax over every recorded legal action, cross-entropy against
  the full visit distribution. Because unvisited legal actions are present with
  target 0, the denominator includes all legal actions (not a truncated top-K
  subset). `--target-top-k` remains available only as an experiment flag and is
  off by default.
- **Value:** MSE on the five actor-relative outputs (masked to active seats).
  Target = `(1 - mix) * terminal_value_target + mix * search_value`, with
  `--search-value-mix` default `0.25` (`0.0` reproduces terminal-only v1).
  This trains the value head on real outcomes plus search bootstrapping rather
  than only terminal labels.
- Total loss = policy cross-entropy + value MSE (weight 1.0). Optional
  `--pricing-head-only`, `--value-head-only`, `--freeze-torso` (now freezes
  only `w1,b1,w2,b2`), `--anchor`, `--target-temp` remain for diagnostics.

### PyTorch/GPU trainer

`train_torch.py` has the same replay parser, TGTN writer, loss, validation
split and warm-start/expansion logic as `train.py`. Improvements in v2:

- **Separate policy/value branches** (`--policy-hidden`, `--value-hidden`,
  defaults 128/128 for fresh models) and full gradient support for branch
  layers.
- **Per-batch GPU collation**: action slot/target lists stay on CPU and only
  the requested minibatch is padded and moved to CUDA, avoiding huge
  `samples x max_actions` tensors when placement states have hundreds of legal
  actions. NumPy remains the dependency-light fallback.
- `--init old.bin --expand-init --policy-hidden H --value-hidden V` supports
  v2 -> v3 exact warm-start expansion and wider torso expansion.
- `--players 4` (etc.) filters replay records by player count for per-count
  specialists; validation masks are stratified by game/player/shard.
- `--check` verifies NumPy/PyTorch forward parity, gradient finiteness, TGTN v2
  and v3 load/save round-trips (and `train.py --check` verifies NumPy overfit
  and v3 save/load).

GPU setup on this machine: PyTorch 2.11.0+cu128 in `.venv`, RTX 5050 Laptop
GPU working (`--device auto` picks CUDA). Install on another machine:

```powershell
.venv\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cu128 torch==2.11.0+cu128
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check
```

## 7. Loop, gates and promotion

`iterate.py` runs self-play (`gen`) -> train -> gates -> promote:

1. Generate a priority-weighted shard with the current champion at `--sims`
   (default 64 teacher simulations) and temperature sampling early.
2. Train a candidate (warm-start from `best.bin` when present; `--trainer
   torch` uses GPU and v3 branches; `--init-best` can seed a new run from an
   existing checkpoint).
3. Gate on fixed seeds, paired seats and all player counts:
   - heuristic gate vs the hand-written bot;
   - net-vs-net paired gate at deployment search settings (`--gate-sims 64`
     default) against the previous champion, with priority weights
     `4:4,5:3,3:2,2:1` (4p most important, then 5p, 3p, 2p).
4. Promote only when the priority-weighted mean score edge clears
   `--min-gain` (default `+0.5`) **and** `--guard-players` (default `4,5`) do
   not regress (score edge >= 0 for each). Per-count specialists use the same
   paired rule on their count before replacing `best_<N>p.bin`.

A non-promoted candidate stays only as `itXXXX.bin`; old champions are replaced
only by paired wins. `iterate.py` logs the config (sims, gate sims, alpha,
trainer, branch widths, search-value mix) and gates to `log.jsonl` /
`best.json`.

### Final promoted lineup

The v3 training runs used up to 64-simulation teacher shards generated by the
previous champion of that player count, `train_torch.py` warm-started with
exact `--expand-init` from the old v2 checkpoint, `--search-value-mix 0.25`,
Adam with anchor `0.05`, validation early stopping, and policy targets over all
legal actions:

| checkpoint | file | source / data | paired gate vs old champion (sims 64, 60 games per seed) |
|---|---|---|---|
| shared / 2p | `weights/best.bin` | 500-game priority-weighted shard + 120-game pilot, warm from shared v2 | 2p: seed3000 `+0.42`, seed4000 `+0.50` |
| 3p specialist | `weights/best_3p.bin` | 220-game 3p 64-sim teacher shard from `best_3p`, warm from `best_3p` v2 | 3p: seed3000 `+1.97`, seed4000 `+0.41` |
| 4p specialist | `weights/best_4p.bin` | 220-game 4p 64-sim teacher shard from `best_4p`, warm from `best_4p` v2 | 4p: seed3000 `+2.47`, seed4000 `+1.48` |
| 5p specialist | `weights/best_5p.bin` | 220-game 5p 64-sim teacher shard from `best_5p`, warm from `best_5p` v2 | 5p: seed3000 `+0.31`, seed4000 `+0.64` |

All paired gates had 0 errors and every promoted count was positive on both
seeds (priority-weighted mean edge `+1.22`, guards 4p/5p non-regressing).
Heuristic gate at seed 3000 (`--sims 64 --alpha 0.85`, 120 games per count):

| players | weights | win rate | mean rank | score edge |
|---:|---|---:|---:|---:|
| 2 | `best.bin` | 76.7% | 1.23 | +8.36 |
| 3 | `best_3p.bin` | 79.2% | 1.28 | +11.47 |
| 4 | `best_4p.bin` | 85.8% | 1.20 | +11.75 |
| 5 | `best_5p.bin` | 80.8% | 1.30 | +15.11 |

Priority-weighted heuristic summary: **82.07% wins, mean rank 1.25, mean edge
+12.36** (weights 4:4,5:3,3:2,2:1). `TGT/engine/weights/benchmark.json` stores
this final benchmark and the paired promotion edges. Weight file hashes (first
12 hex chars of SHA-256; shown on the browser console as `version=`):
`best.bin 15a4eb489c22`, `best_3p.bin 790a9cc7b7ba`,
`best_4p.bin 176149392392`, `best_5p.bin 72afe4abca62`.

## 8. File map and commands

| path | role |
|---|---|
| `TGT/engine/src/model.rs`, `actions.rs`, `mapfns.rs`, `helpers.rs`, `view.rs` | authoritative rules/state/views (pricing adjusted flag included) |
| `TGT/engine/src/ai.rs` | deterministic heuristic evaluator + legacy heuristic bot/filters |
| `TGT/engine/src/features.rs` | 655-float versioned state encoder |
| `TGT/engine/src/action_codec.rs` | `ActionSlots`, 31 kinds, 715 policy parameters |
| `TGT/engine/src/state_hash.rs` | 128-bit state key, history chain hash, progress key |
| `TGT/engine/src/search.rs` | search v2 MCTS, priors, iterative deepening, TT/session, stall guard |
| `TGT/engine/src/nn.rs` | pure-Rust TGTN v1/v2/v3 forward, pricing branch, branched policy/value |
| `TGT/engine/src/replay.rs` | TGTR v1 reader/writer, all legal root actions, search/terminal values |
| `TGT/engine/src/bin/tgt_train.rs` | CLI: `smoke`, `duel`, `ladder`, `gen`, `rollout`, `infer` (search sessions per game) |
| `TGT/engine/train/train.py` | NumPy trainer, v2/v3, value mix, `--check` |
| `TGT/engine/train/train_torch.py` | GPU trainer, separate branches, per-batch collation, `--check` |
| `TGT/engine/train/benchmark.py` | priority-weighted fixed-seed benchmark (default sims 64) |
| `TGT/engine/train/iterate.py` | self-play -> train -> paired priority gates -> promotion |
| `TGT/engine/weights/` | tracked champions + `benchmark.json` |
| `TGT/static/TGT/ai/` | generated Wasm/JS/weights (gitignored) |
| `TGT/vueTGT/src/ai.js`, `ai.worker.js`, `js/TGTvueRuntime.js` | browser single-tree worker, loading, `[TGT AI]` console log |

Useful commands:

```powershell
# Rust tests (32 tests: search caps/reuse/stall/hash, pricing, rules, v1/v2/v3 nn)
cargo test --manifest-path TGT\engine\Cargo.toml

# Rebuild native server binding, Wasm assets and Vite bundle
TGT\Compile_Engine.cmd
TGT\Compile_Wasm.cmd
node tools\build_vue.mjs

# Trainer self-checks
.venv\Scripts\python.exe TGT\engine\train\train.py --check
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check

# Generate a 64-sim teacher shard and train a v3 specialist (example 4p)
.\TGT\engine\target\release\tgt_train.exe gen --out $env:TEMP\4p.bin --games 220 --players 4 --sims 64 --seed 1500 --threads 16 --net TGT\engine\weights\best_4p.bin --alpha 0.85 --temp 1.0 --temp-actions 24
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --replay $env:TEMP\4p.bin --init TGT\engine\weights\best_4p.bin --expand-init --policy-hidden 128 --value-hidden 128 --out $env:TEMP\cand_4p.bin --epochs 7 --batch 256 --lr 0.0008 --seed 101 --val-every 10 --patience 2 --search-value-mix 0.25 --anchor 0.05 --device auto

# Paired gate at deployment simulations (both sides same search)
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 60 --seed 3000 --threads 16 --a search:64 --b search:64 --net $env:TEMP\cand_4p.bin --alpha 0.85 --net-b TGT\engine\weights\best_4p.bin --alpha-b 0.85

# Priority benchmark (single net) or per-count heuristic ladders
.venv\Scripts\python.exe TGT\engine\train\benchmark.py --net TGT\engine\weights\best.bin --players 2,3,4,5 --games 120 --sims 64 --seed 3000 --alpha 0.85 --threads 16
```

Key invariants:

- Never change feature counts/order, action table sizes, or `TGTN`/`TGTR`
  headers without incrementing versions and retraining; old files must be
  rejected, not misread.
- Search must keep all legal actions available at the root (no candidate cap);
  progressive widening may activate internal children gradually but must store
  the complete legal list and eventually unlock all of it.
- Browser submits `aiMove`; Django continues to validate every action through
  the authoritative Rust engine before saving.
- Promotion requires paired wins and non-regressing priority guards; benchmark
  and gate numbers are stored in `benchmark.json` / run logs.
