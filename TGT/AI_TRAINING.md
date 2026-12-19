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
  and an unmasked dedicated pricing branch (`655 -> 32 -> 20`). Legacy v1/v2/v3
  files still load; v3 warm-starts v4 with an exact identity forward pass. When
  a network is loaded, search uses pure network priors and leaf values; the
  hand evaluator is only the no-weights fallback.
- Training uses 64-simulation teacher self-play visits as policy targets over
  all legal actions (including forced single-option decisions), trains value
  targets with next-state search bootstrapping (`td-lambda`, 0.9 default matching
  LBR; promoted candidates used explicit `--td-lambda 0.7`) and
  selects checkpoints on value validation loss, trains on GPU with PyTorch,
  and only promotes checkpoints that clear multi-seed paired gates without
  regressing any player count.

## 1. Runtime path in a real game

1. Django stores a game as `{config, log}` and uses `TGT/tgt_engine.pyd` to
   validate every submitted action and compute views. `views.py` emits
   `aiPolicy` with `sims=512`, `alpha=1.0`, `timeMs=600`, the selected weights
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
655 features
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
- The pricing branch previously zeroed feature indices 133..173 in its input;
  checkpoints migrated to the unmasked branch zero those `price_w1` columns to
  preserve their exact old function until retraining populates them.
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
- When a network is loaded, every node uses pure network policy priors and leaf
  values. At the root, the board-aware heuristic is still consulted only to flag
  obvious no-progress/dead-end actions (cancel, impossible raise, free-build
  pass, unchanged price, already-failed actions); vetoed actions are
  renormalized before the uniform floor (`ROOT_PRIOR_FLOOR = 0.02`) is blended,
  so every legal root action keeps at least its floor share. In pure-net mode
  only those veto flags are computed (no heuristic board scores or state clones
  for ordinary actions); heuristic root scores are built only for the
  no-weights fallback. Optional self-play
  Dirichlet noise is mixed before veto/floor; there is no random prior jitter.
  This veto is a soft prior guard, not an action filter, and removing it caused
  a large fixed-seed strength loss (2p score edge dropped from about +6.5 to
  +0.1 in the 120-game benchmark).
- Without network weights, search falls back to the board-aware heuristic
  evaluator at every node (`root_prior_distribution`, `evaluate_for`,
  `action_bias`); there is no board-blind `static_priors` path. The fallback
  applies dead-end score penalties plus the floor, never an action filter.
  Dead pre-prior caps, quota placement sampling, hard filters and legacy
  pricing bypasses have been removed from the engine/search path (legacy
  heuristic scoring still applies large dead-end penalties to every legal
  action).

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
- Leaf value: terminal states use final ranks in `[0, 1]`; with a loaded
  network, non-terminal leaves use pure network value (`0.5 + 0.5 * tanh`).
  Without a network they use the heuristic `evaluate_all` mapped through
  `tanh`. Cycle actions (e.g. cancelling back to an ancestor) get actor value 0
  for that edge.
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
rollout. Priors come from the dedicated pricing network branch (or the
price-aware heuristic in the no-weights fallback), and the root veto flags
unchanged staged-price no-ops. The engine enforces that each tile is repriced
at most once per session, so multi-tile pricing converges to confirm without a
legal-but-no-progress loop.

### Time budget

`search_full_session_timed` accepts a wall-clock budget in milliseconds; the
Wasm `TgtPolicy` reads `timeBudgetMs` from the request and the browser supplies
`gameplay.AI_TIME_MS = 600`. The loop checks the deadline between simulations
and stops further deepening when exceeded; at least one simulation always runs
(fast-path decisions return immediately). The persistent session, TT and leaf
cache stay intact for the next move. Native `gen`/gates call the unbounded path.

Live browser play uses `gameplay.AI_SIMS = 512` simulations per decision (the
same persistent worker/tree and 600 ms deadline). Same-checkpoint ladder tests
(seed 11000, 100 games) showed 256 beating 64 by `+0.84` edge at 4p and `+1.99`
at 5p, and 512 beating 256 by `+0.65` at 4p. Cold Wasm latency matrix across
2p/3p/4p/5p generated states (Node, this machine): 256 ~35-110 ms, 512
~75-220 ms, 1024 ~165-440 ms; two forced-action states return immediately.
512 was chosen because 1024 leaves too little margin on slower devices; the
600 ms deadline remains the hard cap. A same-net 1024-vs-512 screening
(alpha 1.0, 100 games/seed, seeds 18000/19000) was mixed at 4p (`+0.60`,
`-0.44`, CI95 `?1.03`/`?0.95`) and positive but noisy at 5p (`+0.67`,
`+1.26`, CI95 `?1.08`/`?1.09`), so live play stays at 512. Native `gen`/gates
use 64 simulations, so the benchmark/gates below remain directly comparable.

### Alpha and self-play root noise

Loaded networks always use pure network priors/values (`alpha > 0` enables the
network path; `alpha = 0` selects the heuristic fallback). Browser deployment,
self-play and gates run at `alpha = 1.0`; the pure-network gate is the
deployment gate. `alpha` remains a compatibility flag for diagnostics and
legacy CLI calls.

`gen` accepts `--root-dirichlet` (Dirichlet alpha) and `--root-dirichlet-mix`
to mix root noise into root priors during self-play; browser/gate searches use
no root noise. Teacher generation defaults to **off** (`--root-dirichlet 0`)
because at a 64-simulation small-data budget the noise measurably lowered
paired strength; the option remains for exploration experiments.

`gen --pool` enables an LBR-style opponent league. Pool entries are `self`
(learner network), `heur` (hand heuristic), or a checkpoint path, each with an
optional `=alpha` (for example `--pool self,heur,runs/old.bin=0.5`). In league
mode `--learner-seats N` seats are controlled by `--net` (default `players // 2`,
min 1, rotated between games); other seats are filled deterministically from
the pool per game/seat, and **only learner plies are recorded** (non-learner
`self`/checkpoint seats use argmax search, heuristic seats choose directly).
League mode uses one persistent search session per seat so leaf caches never
mix networks. `iterate.py --pool ... --learner-seats N` passes both flags to
`gen`; default remains pure self-play.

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
  Default `--value-target-mode td-lambda` builds a bootstrapped target from the
  next recorded state's actor-relative search value converted across the actor
  rotation: `(1 - lambda) * terminal + lambda * next_search_value` with
  `--td-lambda 0.9`; final decisions use the terminal target. `terminal` and
  `search-blend` (`--search-value-mix`) modes remain for ablation. Validation
  reports value MSE, value MAE, value sign accuracy, terminal-outcome MSE/sign
  accuracy and policy top-1; checkpoint selection supports `value`, `terminal`,
  `total` and `policy` (default `value`).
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
  overfit, TD-lambda actor rotation and v3/v4 save/load with interaction
  optimization).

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
2. Train a candidate (warm-start from the deployed checkpoint with `--arch v4`
   and exact `--expand-init`; `--trainer torch` uses GPU and v4 networks;
   `--init-best` can seed a new run from an existing checkpoint). Value targets
   default to `--value-target-mode td-lambda --td-lambda 0.9` and checkpoint
   selection defaults to `--select-metric value`, with value MSE/MAE/sign
   accuracy and policy top-1 logged per epoch.
3. Gate on multiple fixed seeds, paired seats and all player counts:
   - heuristic gate vs the heuristic bot, averaged over the gate seeds;
   - net-vs-net paired gate at pure-network deployment settings
     (`--gate-sims 64`, `--gate-games 100` per count per seed, default seeds
     `3000,4000`) against the previous champion, with priority weights
     `4:4,5:3,3:2,2:1`;
   - pure-network paired gate at `alpha=1.0` (`--pure-gate-games 60` per count
     per seed) as an explicit pure-net check.
4. Promote only when the priority-weighted net edge clears `--min-gain`
   (default `+0.5`), the pure-network edge clears `--min-pure-gain` (default
   `0.0`), and every `--guard-players` count (default `2,3,4,5`) has
   non-negative score edge both combined and on every seed. Per-count
   specialists are gated against the previous champion for that count; promote
   only after positive fresh held-out confirmation seeds.

A non-promoted candidate stays only as `itXXXX.bin`; old champions are replaced
only by paired wins. `iterate.py` logs the config (sims, gate seeds/games,
alpha, pure alpha, trainer, arch, branch widths, search-value mix) and gates to
`log.jsonl` / `best.json`.

### Current promoted lineup

The engine and trainers speak pure-network `TGTN` v4; the deployed files are
almost all v4 with the rejected 3p count kept on v3:

| file | arch | role / origin | latest accepted fresh-seed paired gate (sims 64, alpha 1.0) |
|---|---|---|---|
| `weights/best.bin` | v4 | shared / 2p: warm-start from previous v3 `best.bin` upgraded to v4, trained on 260 clean pure-search 64-sim teacher games (260 games / 53,850 samples), `td-lambda 0.7`, `--anchor 0.1`, `--lr 0.0005`, value-selected epoch 2 | seeds 7000/8000, 100 games/seed: 2p `+0.21`, `+0.57` (mean `+0.39`); promoted |
| `weights/best_3p.bin` | v3 | unchanged v3 specialist with pricing-branch masked columns zeroed for the unmasked runtime | seeds 7000/8000, 100 games/seed: candidate `-0.34`, `-0.36` (mean `-0.35`); rejected, old checkpoint kept |
| `weights/best_4p.bin` | v4 | 4p: warm-start from previous 4p v4 (`acd4a235379d`), trained on 1,600 clean pure-search 128-sim teacher games (421,865 samples, seed 2400), `td-lambda 0.9`, `--anchor 0.1`, `--lr 0.0005`, value-selected epoch 1 (seed 431) | seeds 14000/15000, 400 games/seed: 4p `+0.19` (CI95 `?0.47`), `+0.27` (`?0.48`), mean `+0.23`; promoted (`962bfc777d20`) |
| `weights/best_5p.bin` | v4 | 5p: warm-start from previous v3 `best_5p.bin` upgraded to v4, trained on 220 clean pure-search 64-sim teacher games (220 games / 78,706 samples), `td-lambda 0.7`, value-selected epoch 2 | seeds 7000/8000, 100 games/seed: 5p `+0.63`, `+0.32` (mean `+0.48`); promoted |

The initial 2p/4p/5p candidates were trained with the same pure-net,
no-Dirichlet 64-sim teacher pipeline (`--temp 1.0 --temp-actions 24
--root-dirichlet 0`, `--arch v4 --expand-init`, `--value-target-mode
td-lambda --td-lambda 0.7 --select-metric value`) and gated against the
previous deployed weights under the final pure-network search with root
dead-end prior veto; all gates had 0 errors. The 3p candidate was rejected on
both fresh seeds. A separate value-head-only pass (`--value-head-only`)
improved validation value MSE/MAE and sign accuracy (for example 3p MSE
`0.0136 -> 0.0121`, sign accuracy `0.8276 -> 0.8456`) but its paired gates
were negative, so value-only checkpoints were not promoted. Validation now
also logs terminal-outcome MSE and sign accuracy independently of the
bootstrap target.

Post-promotion retrain trials on earlier fresh seeds failed both-seed
promotion: a 600-game 3p candidate `-0.75`/`-0.93` on seeds 9000/10000; a 3p
value-head-only candidate `-0.08`/`-0.36`; a 600-game 4p candidate
`+0.41`/`-0.14`; the same 4p data selected on terminal-outcome validation
`+0.87`/`-0.64`; a mixed 4p candidate trained on the 600-game pure shard plus
a 500-game `self,heur` league shard (`--pool self,heur --learner-seats 2`,
learner plies only) `+0.12`/`-0.29`; and a 400-game 128-sim 4p candidate
(104,864 samples) `+0.77`/`-0.10` on seeds 12000/13000 (100 games/seed).
All were rejected and the then-deployed lineup was kept. The league generator
completed 500 games with 0 errors and remains available via `gen --pool` or
`iterate.py --pool self,heur --learner-seats 2`.

The 4p checkpoint was then replaced by a larger 1,600-game 128-sim teacher
run (421,865 samples, 0 gen errors, seed 2400; no Dirichlet root noise). The
v4 candidate was warm-started from the previous 4p checkpoint with
`--expand-init`, trained at `--lr 0.0005 --anchor 0.1 --value-target-mode
td-lambda --td-lambda 0.9 --select-metric value`; best epoch 1 logged
validation value MSE `0.0048`, terminal-outcome MSE `0.0552` / sign accuracy
`0.7285`, policy top-1 `0.8625`. It cleared fresh paired gates at 64 sims /
alpha 1.0 on seeds 14000 and 15000 with 400 games each: `+0.19` (CI95
`?0.47`, 33.5% wins, mean rank 2.14) and `+0.27` (CI95 `?0.48`, 39.0% wins,
mean rank 2.08), 0 errors, and was promoted to `best_4p.bin`.

After that promotion, a second parallel deep round (1,600-game
128-sim teachers run on 4p and 5p; fresh gates seeds 16000/17000, 400
games/seed) was rejected for both counts: 4p round-two candidate
`-0.21`/`-0.18` (val value MSE `0.0044`, terminal sign accuracy `0.7503`,
policy top-1 `0.8858`); 5p deep candidate `+0.05`/`-0.33` (val value MSE
`0.0066`, terminal sign accuracy `0.6908`, policy top-1 `0.8496`). Both
incumbents were kept.

Final seed-3000 heuristic benchmark (`--sims 64 --alpha 1.0`, 120 games per
count, pure-network search; `TGT/engine/weights/benchmark.json`):

| players | weights | win rate | mean rank | score edge |
|---:|---|---:|---:|---:|
| 2 | `best.bin` (v4) | 69.2% | 1.31 | +6.13 |
| 3 | `best_3p.bin` (v3) | 74.2% | 1.32 | +10.84 |
| 4 | `best_4p.bin` (v4) | 85.8% | 1.19 | +14.61 |
| 5 | `best_5p.bin` (v4) | 76.7% | 1.40 | +15.17 |

Priority-weighted summary: **79.09% wins, mean rank 1.291, mean edge +13.18**
(weights 4:4,5:3,3:2,2:1). Compared with the pre-pure benchmark (`+12.89`
priority edge, `81.52%` wins), the pure-network v4 lineup improves the
priority-weighted score edge by `+0.29` and the 4p edge by `+1.34` (`+14.61`
vs `+13.27`), while 2p/3p fall back to pure-net scores (`+6.13`/`+10.84`).
The new 4p benchmark row compares with the prior 4p row (`87.5%`, rank
`1.18`, `+14.53`) on the same seed-3000 120-game block; promotion is decided
by fresh-seed paired gates, not the heuristic benchmark. Weight file hashes
(first 12 hex chars of SHA-256): `best.bin 3fd04d061d8b`, `best_3p.bin
d645cbea475e`, `best_4p.bin 962bfc777d20`, `best_5p.bin 569adbc0dba9`.

Important search finding: the root soft heuristic veto (cancel, uncompletable
raise, free-build pass, unchanged price, already-failed action) is required for
strength even with pure network priors/values. Removing it dropped the 120-game
pure-net benchmark from roughly `+6.5/+10.8/+14.1/+16.1` to
`+0.1/+8.7/+11.0/+12.1` edge on 2p/3p/4p/5p. The veto only down-weights the
heuristic prior before renormalisation and the root floor; every legal action
stays in the tree with at least its floor share.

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
# Rust tests (37 tests: search caps/time budget/reuse/stall/hash, pricing, rules, v1-v4 nn)
cargo test --manifest-path TGT\engine\Cargo.toml

# Rebuild native server binding, Wasm assets and Vite bundle
TGT\Compile_Engine.cmd
TGT\Compile_Wasm.cmd
node tools\build_vue.mjs

# Trainer self-checks
.venv\Scripts\python.exe TGT\engine\train\train.py --check
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check

# Generate a 64-sim teacher shard and train a v4 specialist (example 4p)
.\TGT\engine\target\release\tgt_train.exe gen --out $env:TEMP\4p.bin --games 220 --players 4 --sims 64 --seed 1500 --threads 16 --net TGT\engine\weights\best_4p.bin --alpha 1.0 --temp 1.0 --temp-actions 24 --root-dirichlet 0
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --replay $env:TEMP\4p.bin --init TGT\engine\weights\best_4p.bin --expand-init --arch v4 --policy-hidden 128 --value-hidden 128 --out $env:TEMP\cand_4p.bin --epochs 10 --batch 256 --lr 0.0005 --seed 301 --val-every 10 --patience 3 --value-target-mode td-lambda --td-lambda 0.7 --select-metric value --anchor 0.1 --device auto

# Paired gates at deployment simulations (both sides same search; multi-seed + pure net)
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 100 --seed 3000 --threads 16 --a search:64 --b search:64 --net $env:TEMP\cand_4p.bin --alpha 1.0 --net-b TGT\engine\weights\best_4p.bin --alpha-b 1.0
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 60 --seed 3000 --threads 16 --a search:64 --b search:64 --net $env:TEMP\cand_4p.bin --alpha 1.0 --net-b TGT\engine\weights\best_4p.bin --alpha-b 1.0

# Priority benchmark (single net) or per-count heuristic ladders
.venv\Scripts\python.exe TGT\engine\train\benchmark.py --net TGT\engine\weights\best.bin --players 2,3,4,5 --games 120 --sims 64 --seeds 3000,4000 --alpha 1.0 --threads 16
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
