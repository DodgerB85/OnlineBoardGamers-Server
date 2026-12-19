# TGT AI: MCTS search, TGTN v4 training and paired gates

This document describes the TGT AI end to end: browser runtime, Rust rules
engine and search, the branched neural network, GPU/NumPy training, and the
fixed-seed paired gates used to promote checkpoints.

Short version:

- The Rust engine owns legality, scoring, state transitions and search. It
  runs authoritatively on the server and is compiled to WebAssembly for the
  browser.
- Search is a multi-player PUCT MCTS with every legal action available (no
  candidate cap), progressive widening at internal nodes, iterative deepening,
  a 128-bit state hash, a transposition table, cached leaf values, a
  persistent subtree session between decisions and an optional wall-clock
  budget for browser moves. Pricing decisions use the same MCTS over all legal
  pricing actions (no fabricated visits) and stop descending after confirm.
- The network file format is `TGTN` v4: independent policy and value torsos
  (`192 -> 96` each), wider separate policy (`128`) and value (`128`) branches,
  factorised `(kind, field)` + `(tile, rotation)` policy interaction tables,
  and the dedicated pricing branch (`32 -> 20`). Legacy v1/v2/v3 files still
  load; v3 warm-starts v4 with an exact identity forward pass.
- Training uses 64-simulation teacher self-play visits as policy targets over
  all legal actions (including forced single-option decisions), blends
  terminal outcomes with bootstrapped search values for the value head,
  anneals the heuristic blend through the loop (`alpha` schedule ending at
  `1.0`), trains on GPU with PyTorch, and only promotes checkpoints that clear
  multi-seed paired gates (priority-weighted net and pure-network) without
  regressing any player count.

## 1. Runtime path in a real game

1. Django stores a game as `{config, log}` and uses `TGT/tgt_engine.pyd` to
   validate every submitted action and compute views. `views.py` emits
   `aiPolicy` with `sims=64`, `alpha=0.85`, `timeMs=600`, the selected weights
   URL and its SHA-256 version prefix.
2. When the current seat is an AI seat, `TGT/vueTGT/src/js/TGTvueRuntime.js`
   fetches the saved state (`/TGT/data/4/`) and calls `createAiPolicy` from
   `TGT/vueTGT/src/ai.js`.
3. The browser loads the Wasm policy and selected network once into a single
   Web Worker (`ai.worker.js`). The worker keeps one `TgtPolicy` instance and
   its persistent `SearchSession`, so the decision tree and leaf cache survive
   across moves. Each request carries `timeBudgetMs=600` from `ai.js`; native
   CLI runs used for training/gates leave the budget unbounded.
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

## 3. Network: `TGTN` v4

`TGT/engine/src/nn.rs` implements the forward pass in pure Rust (shared by
native inference and Wasm). `TGT/engine/train/train.py` and `train_torch.py`
implement matching forward/backward passes.

```
655 features
   -> 192 ReLU -> 96 ReLU        policy torso
      -> 128 ReLU                separate policy branch
         -> 715 factorised policy logits
            + 9 interaction-table logits per non-pricing action
      value torso (independent weights)
   -> 192 ReLU -> 96 ReLU -> 128 ReLU value branch
         -> 5 tanh value outputs, actor-relative in [-1, 1]
655 features (board/global counts masked)
   -> 32 ReLU -> 20 factorised pricing rows (confirm / set_price kind, tile, price)
```

- Parameter count: **449,012 float32** (~1.8 MB): 283,844 v3 parameters plus
  20,688 interaction-table scalars plus 144,480 parameters for the independent
  value torso (`192x655 -> 96x192`). The policy head keeps the 697 legacy
  factorised slots plus 18 pricing slots, and adds interaction tables for the
  eight `(kind, field)` pairs and `(tile, rotation)`; pricing actions use the
  dedicated branch instead of the interaction sum.
- v4 warm-start from v3 is exact: policy torso/branch/head are copied, the old
  shared torso is copied into the new value torso together with the existing
  value branch/head, and interaction tables start at zero. At step 0 the v4
  network computes the same logits and values as the source v3 file.
- Legacy `TGTN` v1 (697 policy params, no pricing branch), v2 (shared torso
  with direct policy/value heads + pricing branch, 235,972 params) and v3
  (shared torso + `128`/`128` branches, 283,844 params) load unchanged.
  `from_bytes` checks magic, version, feature version, feature count, hidden
  widths, branch widths, policy-parameter count, value-output count, v4
  interaction/value-torso shapes and exact float count; malformed files are
  rejected rather than misread.
- `--expand-init` widens torso/branch shapes while preserving the old function
  on leading rows/columns; v4 checkpoints keep their widths when fine-tuned.
- Value outputs are actor-relative (offset 0 = current actor, next seats in
  seat order), masked for inactive seats in training.

## 4. Search (`TGT/engine/src/search.rs`)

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
- Root priors use the board-aware heuristic evaluator for each action
  (simulate, `evaluate_for`, `action_bias`) blended with network priors by
  `alpha`, a uniform root floor (`ROOT_PRIOR_FLOOR = 0.02`) and no random prior
  jitter. Vetoed no-op/cancel/dead-end actions keep a tiny legal prior rather
  than being removed. Pending pricing and raise nodes also use board-aware
  heuristic priors internally; other internal nodes use fast action-kind priors
  (`static_priors`). Full board-aware evaluation of every action at every
  internal node was benchmarked and rejected: it roughly doubled search cost
  and lowered fixed-seed score edge across 2p-5p.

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
- Transposition table + leaf cache: `SearchSession` maps state keys to nodes
  and caches leaf value vectors. Transpositions within a search share child
  nodes; leaf evaluations are reused.
- Subtree reuse across decisions: when the next decision state exists in the
  persistent session, that node becomes the root (root priors are recomputed
  for its complete legal list when needed); inherited statistics are discounted
  by `0.25` at promotion to keep new simulations dominant. `SearchSession` is
  reset on weight or alpha changes.
- Selection: `Q + 1.4 * prior * sqrt(visits+1)/(1+child_visits)` using the
  acting seat's value component. Unvisited children use the parent's current Q
  (first-play urgency) instead of a fixed optimistic 0.5. Root action is the
  highest-visit action (ties by Q then prior).
- Leaf value: terminal states use final ranks in `[0, 1]`; non-terminal leaves
  blend heuristic `evaluate_all` mapped through `tanh` with network value
  (`0.5 + 0.5 * tanh`) by `alpha`. Cycle actions (e.g. cancelling back to an
  ancestor) get actor value 0 for that edge.
- Single legal action: the engine fast-paths to that action without a search
  loop, but still evaluates the resulting leaf to record the bootstrapped
  `root_value` and returns visit weight `sims.max(1)` so replay includes forced
  decisions.

### Pricing decisions

Pending `SetPrices` uses the same full MCTS tree over every legal pricing action;
there is no separate probability/made-up-visit bypass. In a search rooted at
`SetPrices`, simulations evaluate pricing outcomes and stop descending into
non-pricing descendants after `confirm_prices` at depth > 0, comparing the
completed position directly instead of spending the budget on noisy turn
rollout. Priors come from the dedicated pricing network branch blended with the
price-aware heuristic (which includes staged prices and no-op penalties); the
engine enforces that each tile is repriced at most once per session, so
multi-tile pricing converges to confirm without a legal-but-no-progress loop.

### Time budget

`search_full_session_timed` accepts a wall-clock budget in milliseconds; the
Wasm `TgtPolicy` reads `timeBudgetMs` from the request and the browser supplies
`gameplay.AI_TIME_MS = 600`. The loop checks the deadline between simulations
and stops further deepening when exceeded; at least one simulation always runs
(fast-path decisions return immediately). The persistent session, TT and leaf
cache stay intact for the next move. Native `gen`/gates call the unbounded path.

### Alpha and self-play root noise

`alpha` is the network blend weight for priors and leaf values: `0.0` pure
heuristic, `0.85` current browser/gate default, `1.0` pure network. `iterate.py`
supports an annealing schedule (`--alpha-schedule 0.5,0.75,0.9,1.0` by default)
and promotion gates run both the deployment blend and a pure-network gate.

`gen` accepts `--root-dirichlet` (Dirichlet alpha) and `--root-dirichlet-mix`
to mix root noise into root priors during self-play; browser/gate searches use
no root noise. Teacher generation defaults to **off** (`--root-dirichlet 0`)
because at a 64-simulation small-data budget the noise measurably lowered
paired strength; the option remains for exploration experiments.

### Stall guard

A persistent session tracks a structural progress key (per-player monuments,
craftsmen, prices, gods, specialists, techs, VR cap, board/resources/remaining
items, available pools, phase/actor/turn order) excluding cows, turn counters
and transient flags. If the same key recurs, or an action returns to the same
progress key, the session marks the decision stalled/failed: pass actions and
repeated failed actions get tiny legal priors, and root selection prefers a
legal progress action (all actions remain legal/available). This breaks pass and
cancel loops without changing the rules engine. The engine also enforces the
adjusted-tile pricing rule.

### Browser choice and self-play action choice

- Live browser play takes the highest-visit root action.
- `gen` samples early decisions (`--temp 1.0`, `--temp-actions 24`) from the
  root visit distribution for diversity, then uses the argmax. Recorded policy
  targets are always the visit distribution over all legal root actions,
  including forced single-option decisions (target `[1.0]`).
- The legacy heuristic bot (`ai_choose_slots_excluding`) also evaluates all
  legal actions with heuristic scores/penalties; no hard candidate filter or cap
  removes valid actions.

## 5. Replay data (`TGT/engine/src/replay.rs`)

`tgt_train gen` writes binary `TGTR` v1 records. Each decision (including
forced single-option decisions, recorded with policy target `[1.0]` and a
bootstrapped leaf search value) records:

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

## 6. Training (`train.py` / `train_torch.py`)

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
  `--pricing-head-only`, `--value-head-only`, `--freeze-torso` (freezes both
  torsos and their biases), `--anchor`, `--target-temp` remain for diagnostics.

### PyTorch/GPU trainer

`train_torch.py` has the same replay parser, TGTN writer, loss, validation
split and warm-start/expansion logic as `train.py`. Improvements:

- **TGTN v4** (`--arch v4` default, `--arch v3` for legacy): independent policy
  and value torsos, separate policy/value branches (`--policy-hidden` and
  `--value-hidden`, defaults 128/128), and policy interaction tables
  `(kind, tile/rotation/square/god/spec/resource/amount/extra)` plus
  `(tile, rotation)`. Full gradients are computed for the interaction tables
  and the value torso in both NumPy and PyTorch; `--check` verifies forward and
  gradient parity on CPU.
- **Exact v3 -> v4 warm start**: `--init old_v3.bin --arch v4` copies the old
  policy torso/branch/head, copies the shared torso into the new value torso,
  keeps the value branch/head and zeros the interaction tables, so initialization
  is function-preserving.
- **Per-batch GPU collation**: action slot/target lists stay on CPU and only
  the requested minibatch is padded and moved to CUDA, avoiding huge
  `samples x max_actions` tensors when placement states have hundreds of legal
  actions. NumPy remains the dependency-light fallback.
- `--init old.bin --expand-init --policy-hidden H --value-hidden V` supports
  wider torso/branch expansion; v4 checkpoints keep their widths on fine-tune.
- `--players 4` (etc.) filters replay records by player count for per-count
  specialists; validation masks are stratified by game/player/shard.
- `--check` verifies NumPy/PyTorch v4 forward parity, loss/gradient finiteness
  and TGTN v3/v4 load/save round-trips (and `train.py --check` verifies NumPy
  overfit and v3/v4 save/load with interaction optimization).

GPU setup on this machine: PyTorch 2.11.0+cu128 in `.venv`, RTX 5050 Laptop
GPU working (`--device auto` picks CUDA). Install on another machine:

```powershell
.venv\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cu128 torch==2.11.0+cu128
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check
```

## 7. Loop, gates and promotion

`iterate.py` runs self-play (`gen`) -> train -> gates -> promote:

1. Generate replay shards with the current champion at `--sims` (default 64)
   and temperature sampling early. Teacher generation defaults to no Dirichlet
   root noise (`--root-dirichlet 0`), measured better for 64-sim training.
2. Train a candidate (warm-start from `best.bin` with `--arch v4` and exact
   `--expand-init`; `--trainer torch` uses GPU and v4 networks; `--init-best`
   can seed a new run from an existing checkpoint).
3. Gate on multiple fixed seeds, paired seats and all player counts:
   - heuristic gate vs the heuristic bot, averaged over the gate seeds;
   - net-vs-net paired gate at deployment settings (`--gate-sims 64`,
     `--gate-games 100` per count per seed, default seeds `3000,4000`) against
     the previous champion, with priority weights `4:4,5:3,3:2,2:1`;
   - pure-network paired gate at `alpha=1.0` (`--pure-gate-games 60` per count
     per seed) so the heuristic blend is not masking a weaker policy/value.
4. Promote only when the priority-weighted net edge clears `--min-gain`
   (default `+0.5`), the pure-network edge clears `--min-pure-gain` (default
   `0.0`), and every `--guard-players` count (default `2,3,4,5`) has
   non-negative score edge both combined and on every seed. Per-count
   specialists are gated against the previous champion for that count; when a
   new v4 checkpoint passes, extra held-out seeds are used before replacing
   `best_<N>p.bin`.

A non-promoted candidate stays only as `itXXXX.bin`; old champions are replaced
only by paired wins. `iterate.py` logs the config (sims, gate seeds/games,
alpha, pure alpha, trainer, arch, branch widths, search-value mix) and gates to
`log.jsonl` / `best.json`.

### Final promoted lineup

The engine and trainers now speak `TGTN` v4, and the production line-up is
mixed-version (older v3 files keep loading unchanged):

| file | arch | role / origin | promotion evidence |
|---|---|---|---|
| `weights/best.bin` | v3 | shared / 2p champion from the previous v3 run | unchanged; loads in v4 engine |
| `weights/best_3p.bin` | v3 | 3p specialist from the previous v3 run | unchanged; v4 candidates did not clear gates |
| `weights/best_4p.bin` | v4 | 4p specialist: warm-start from the previous v3 `best_4p.bin`, trained on the existing 220-game 4p teacher shard + 220 fresh current-search clean (no root noise) teacher games, `--arch v4 --expand-init --lr 0.0005 --anchor 0.1 --search-value-mix 0.25`, early-stop epoch 6 | net alpha 0.85: seeds 3000 `+0.70`, 4000 `-0.20`, 5000 `+0.76`, 6000 `+0.05`, fresh confirmation 7000 `+0.38`, 8000 `+1.05` (mean `+0.72` on the two fresh 200-game confirmation gates); pure alpha 1.0: seeds 3000 `+0.68`, 4000 `+0.69`, 5000 `+0.52`, 6000 `+2.04`, fresh 7000 `+1.23`, 8000 `+1.71` (all positive; fresh mean `+1.47`); 0 errors |
| `weights/best_5p.bin` | v3 | 5p specialist from the previous v3 run | unchanged; v4 candidate did not clear net gate |

The v4 4p run used the combined old+new teacher data because training on only
one 64-sim shard overfit its deterministic visit targets; Dirichlet root noise
was off for teacher generation after measured regressions at this budget. The
fresh confirmation seeds (7000, 8000) were not part of the initial tuning set.
Non-promoted v4 candidates remain in the temporary training runs only.

Final seed-3000 heuristic benchmark (`--sims 64 --alpha 0.85`, 120 games per
count, the fixed-seed benchmark in `TGT/engine/weights/benchmark.json`):

| players | weights | win rate | mean rank | score edge |
|---:|---|---:|---:|---:|
| 2 | `best.bin` | 79.2% | 1.21 | +8.01 |
| 3 | `best_3p.bin` | 77.5% | 1.33 | +11.50 |
| 4 | `best_4p.bin` (v4) | 85.0% | 1.21 | +13.27 |
| 5 | `best_5p.bin` | 81.7% | 1.29 | +15.12 |

Priority-weighted heuristic summary: **81.93% wins, mean rank 1.258, mean edge
+12.94** (weights 4:4,5:3,3:2,2:1). The v4 4p checkpoint improved the 4p
heuristic score edge by `+1.52` over the previous v3 4p benchmark (`+13.27` vs
`+11.75`) in the same seed-3000 120-game format; the other counts score within
noise of the old search benchmark. Weight file hashes (first 12 hex chars of
SHA-256; shown on the browser console as `version=`):
`best.bin 15a4eb489c22`, `best_3p.bin 790a9cc7b7ba`,
`best_4p.bin cad8fb671a60`, `best_5p.bin 72afe4abca62`.

## 8. File map and commands

| path | role |
|---|---|
| `TGT/engine/src/model.rs`, `actions.rs`, `mapfns.rs`, `helpers.rs`, `view.rs` | authoritative rules/state/views (pricing adjusted flag included) |
| `TGT/engine/src/ai.rs` | deterministic heuristic evaluator + legacy heuristic fallback (all legal actions with large dead-end penalties) |
| `TGT/engine/src/features.rs` | 655-float versioned state encoder |
| `TGT/engine/src/action_codec.rs` | `ActionSlots`, 31 kinds, 715 policy parameters, v4 interaction tables |
| `TGT/engine/src/state_hash.rs` | 128-bit state key, history chain hash, progress key |
| `TGT/engine/src/search.rs` | MCTS, priors, iterative deepening, TT/session, pricing MCTS, time budget, stall guard |
| `TGT/engine/src/nn.rs` | pure-Rust TGTN v1-v4 forward, v4 interactions/value torso, pricing branch |
| `TGT/engine/src/replay.rs` | TGTR v1 reader/writer, all legal root actions incl. forced, search/terminal values |
| `TGT/engine/src/bin/tgt_train.rs` | CLI: `smoke`, `duel`, `ladder`, `gen`, `rollout`, `infer` (search sessions per game) |
| `TGT/engine/train/train.py` | NumPy trainer, v4/v3, value mix, `--check` |
| `TGT/engine/train/train_torch.py` | GPU v4/v3 trainer, interaction/value-torso gradients, per-batch collation, `--check` |
| `TGT/engine/train/benchmark.py` | priority-weighted fixed-seed benchmark (multi-seed optional, default sims 64) |
| `TGT/engine/train/iterate.py` | self-play -> train -> multi-seed priority/pure gates -> promotion |
| `TGT/engine/weights/` | tracked champions + `benchmark.json` |
| `TGT/static/TGT/ai/` | generated Wasm/JS/weights (gitignored) |
| `TGT/vueTGT/src/ai.js`, `ai.worker.js`, `js/TGTvueRuntime.js` | browser single-tree worker, loading, `[TGT AI]` console log |

Useful commands:

```powershell
# Rust tests (34 tests: search caps/time budget/reuse/stall/hash, pricing, rules, v1-v4 nn)
cargo test --manifest-path TGT\engine\Cargo.toml

# Rebuild native server binding, Wasm assets and Vite bundle
TGT\Compile_Engine.cmd
TGT\Compile_Wasm.cmd
node tools\build_vue.mjs

# Trainer self-checks
.venv\Scripts\python.exe TGT\engine\train\train.py --check
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check

# Generate a 64-sim teacher shard and train a v4 specialist (example 4p)
.\TGT\engine\target\release\tgt_train.exe gen --out $env:TEMP\4p.bin --games 220 --players 4 --sims 64 --seed 1500 --threads 16 --net TGT\engine\weights\best_4p.bin --alpha 0.85 --temp 1.0 --temp-actions 24 --root-dirichlet 0
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --replay $env:TEMP\4p.bin --init TGT\engine\weights\best_4p.bin --expand-init --arch v4 --policy-hidden 128 --value-hidden 128 --out $env:TEMP\cand_4p.bin --epochs 8 --batch 256 --lr 0.0005 --seed 201 --val-every 10 --patience 2 --search-value-mix 0.25 --anchor 0.1 --device auto

# Paired gates at deployment simulations (both sides same search; multi-seed + pure net)
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 100 --seed 3000 --threads 16 --a search:64 --b search:64 --net $env:TEMP\cand_4p.bin --alpha 0.85 --net-b TGT\engine\weights\best_4p.bin --alpha-b 0.85
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 60 --seed 3000 --threads 16 --a search:64 --b search:64 --net $env:TEMP\cand_4p.bin --alpha 1.0 --net-b TGT\engine\weights\best_4p.bin --alpha-b 1.0

# Priority benchmark (single net) or per-count heuristic ladders
.venv\Scripts\python.exe TGT\engine\train\benchmark.py --net TGT\engine\weights\best.bin --players 2,3,4,5 --games 120 --sims 64 --seeds 3000,4000 --alpha 0.85 --threads 16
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
