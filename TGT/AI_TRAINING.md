# TGT AI: how it works and what training does

This document explains the TGT AI from the board engine up through self-play,
training and browser play. The short version:

- The **Rust engine** owns all legal moves, state transitions and scoring. It is
  authoritative on the server and is also compiled to WebAssembly for the browser.
- The **AI** is a PUCT search over the Rust engine. Its move priors and leaf
  evaluations can be supplied by a small neural network, blended with the
  existing hand-written heuristic.
- **Training** is supervised imitation of the search plus regression on final
  game results. It is not gradient-based reinforcement learning and there is no
  backpropagation through the game tree.

```
                       self-play (gen)
                 current net + heuristic search
                              │
                              ▼
                    TGTR replay shards
           (features, searched actions, visit targets,
              search value, final value targets)
                              │
                              ▼
                  supervised MLP training (train.py)
                              │
                              ▼
                  candidate TGTN weights file
                              │
              ┌───────────────┴───────────────┐
              ▼                               ▼
    heuristic-bot gate            previous-best net-vs-net gate
   (absolute sanity check)         (does the candidate improve?)
              │                               │
              └───────────────┬───────────────┘
                              ▼
                    promote to best.bin
                 (browser Wasm + next self-play)
```

## 1. Runtime path in a real game

1. The Django server stores a game as `{config, log}` and uses
   `TGT/tgt_engine.pyd` to validate every submitted action and compute views.
2. When the current seat is an AI seat, the page hands the saved state to the
   browser policy (`TGT/vueTGT/src/ai.js` + `ai.worker.js`).
3. The browser loads three static assets from `TGT/static/TGT/ai/`:
   - `tgt_policy.mjs` / `tgt_policy_bg.wasm` — the Rust engine plus search,
     compiled to WebAssembly;
   - optional `tgt_weights.bin` — copied from `TGT/engine/weights/best.bin` at
     build time.
4. `ai.js` splits the decision budget (64 simulations by default) across up to
   four Web Workers. Each worker calls the Wasm `TgtPolicy.search_split`; the
   page combines the root visit counts, picks the action and submits `aiMove`.
   On page start the browser logs `[TGT AI] players=... weights=... version=...
   alpha=... sims=... aiSeats=...`; `version` is a short SHA-256 of the selected
   weights file and the weight URL carries it as `?v=...`, so console values
   prove which checkpoint is loaded and bust stale browser caches.
5. Django independently checks turn ownership, stale-update token, mutex and
   rules version, then replays and validates the action before saving it. The
   browser is never trusted for legality.

If no weights file exists, or the file fails to load, the same search runs with
the heuristic only (`alpha = 0`). If `weights/best_<N>p.bin` exists for the
game's player count, the build copies it to `tgt_weights_<N>p.bin` and the page
loads that checkpoint instead of the shared `tgt_weights.bin`.

## 2. How a position and an action are represented

### State features (655 floats)

The network never sees raw JSON. `TGT/engine/src/features.rs` builds a fixed
655-float vector from the acting player's point of view, normalised to
`[-1, 1]` (zero-padded for unused seats):

- turn / phase / current bid / end-of-turn flags and resource pools;
- available gods, available specialists, god and specialist VR values, remaining
  tiles;
- map tiles and a summary of every board cell type;
- for each of up to five seats, in actor-relative order (actor first, then the
  following seats): cows, score, VR, turn position, monuments by level,
  craftsmen by type and price, gods with their accumulated data, specialists,
  techs;
- the pending decision type (raise step, placement, pricing, shaman/water) and
  its scalar values.

`FEATURE_VERSION = 1` is written into every replay and network header; changing
the encoder requires bumping the version and retraining from scratch.

### Actions (`ActionSlots`, 31 kinds, 715 policy parameters)

The full action space is huge if written as raw combinations
(square × tile × rotation × ...). Actions are instead represented by nine
small slots:

| slot | table size |
|---|---:|
| action kind | 31 |
| tile | 14 |
| rotation | 3 |
| square | 325 |
| god | 32 |
| specialist | 6 |
| resource | 14 |
| amount | 256 |
| extra | 16 |
| **total** (legacy table) | **697** |
| pricing tile (dedicated) | 14 |
| pricing amount (dedicated) | 4 |
| **policy total** | **715** |

Each `ActionSlots` action maps to nine flat indices, one per table. The legacy
policy head produces 697 numbers; the logit of a non-pricing action is the
**sum of its nine table entries** (shared parameters, no separate output per
combination). `set_price` actions encode tile and price in the dedicated
pricing slots (base indices 697 and 711), and `confirm_prices` stays a plain
kind action. Replay files store the nine flat indices; the reader decodes the
dedicated pricing slots back to tile and price. A
softmax over the legal candidate actions turns those logits into search priors
or a training distribution. JSON actions appear only at API/UI/Wasm boundaries;
all internal AI/search code uses `ActionSlots`.

## 3. The neural network

`TGT/engine/src/nn.rs` implements a small MLP directly in Rust:

```
655 features
   -> 192 ReLU
   ->  96 ReLU
      ├─ 715 factorised policy logits (697 legacy + 18 pricing slots)
      └─   5 tanh value outputs, each in [-1, 1]
655 features
   ->  32 ReLU
   ->  20 pricing rows (confirm / set_price kind, tile, price)
```

- Default parameter count: **235,972 float32** (~922 KB), including the
dedicated pricing branch (32-hidden ReLU on features with global map/board
counts masked out, 20 factorised output rows).
- Value outputs are **actor-relative**: offset 0 is the acting seat, offset 1
  the next seat in seat order, and so on; unused seat slots are masked out in
  training and ignored. This lets one network play 2–5 players.
- The weight file format is `TGTN` version 2 (magic, version, feature version,
  feature count, hidden widths, policy-parameter count, value-output count,
  then raw little-endian float arrays for the base MLP followed by the pricing
  branch). Legacy version-1 files still load with the pricing branch zeroed so
  old checkpoints can warm-start. The same file is read by the Rust trainer CLI,
  native inference and browser Wasm. Shape/version mismatches are rejected.

### What the value outputs mean

At the end of a game, `terminal_value_target` turns the final standings into a
per-seat value in `[-1, 1]`:

- `rank_term = 1 - 2 * rank / (n - 1)` (+1 for first, -1 for last);
- `margin = tanh((overshoot - mean_overshoot) / 6)`, where overshoot is the
  engine's final standings overshoot value;
- `absolute[seat] = clamp(0.5 * rank_term + 0.5 * margin, -1, 1)`.

Each decision then stores those values in actor-relative order:
`target[offset] = absolute[(actor + offset) % n]` (zeros for unused offsets).
So a value head output is the network's estimate of how good that final result
is for each seat, from the current actor's viewpoint.

## 4. Search: how the AI picks a move

`TGT/engine/src/search.rs` runs a deterministic multi-player PUCT search.

- Each node keeps the complete `Game` state (full information, no hidden info).
- **Action candidates:**
  - pending raise states use the deterministic `raise_plan_slots` planner;
  - pending pricing states offer the real legal `set_price` options that change
    an unadjusted tile (1/2/3 where allowed) plus `confirm_prices`; a tile is
    repriced at most once per pricing session. Pricing scores blend the
    dedicated network pricing branch (`PRICE_HIDDEN = 32`, 20 rows) with the
    price-aware heuristic (`price_choice_scores`); the heuristic is used alone
    when no weights are loaded;
  - cancel actions are dropped when a real alternative exists;
  - AI dead-end filters remove uncompletable raises and dead-end craftsman
    openings;
  - an AI-specific filter removes a no-op `confirm_placements` that would place
    no craftsman (this previously caused infinite build-action loops);
  - while a new monument is still free to build this turn (the build action has
    not been used and legal `build_monument` options exist), AI/search
    candidates drop `end_turn` so the bot cannot pass up a free victory point
    and stall a game; the engine rule itself still allows human passing;
  - the root keeps at most 48 actions and then the top 12 by prior; deeper
    nodes keep up to 18; bulk placement/offer actions are grouped so different
    squares/tiles/amounts stay represented;
  - after normalising root priors, a uniform floor is mixed in:
    `prior = 0.65 * prior + 0.35 / candidates` (`ROOT_PRIOR_FLOOR = 0.35`).
    With only 16–32 simulations, a tiny network prior otherwise gets zero
    visits and PUCT can lock onto a myopic `end_turn` when the value estimate
    says the position is already good (observed on a few seeds before this
    floor was added).
- **Stall guards in the harness:** `gen` and `ladder` treat a rare unfinished
  game (2,000-action cap) as an error for that game only; a single bad seed no
  longer aborts a whole iteration or promotion gate, while a high error rate
  still fails the command. Training/promotion statistics use finished games.
- **Prior for each action:**
  - heuristic prior: apply the action to a clone and evaluate with the
    hand-written heuristic (`evaluate_for`, with special handling for raises
    and craftsman placement), then softmax;
  - network prior: softmax of the summed action logits over the candidates;
  - final prior: `heuristic * (1 - alpha) + network * alpha`, then a small
    deterministic ±20% jitter per expansion.
- **Leaf value:** at depth 8 (or an unexpanded state) the search evaluates the
  position with:
  - terminal games: final ranks converted to `[0, 1]` utilities;
  - heuristic `evaluate_all` mapped into `[0, 1]`;
  - network value mapped to `[0, 1]` as `0.5 + 0.5 * tanh_value`;
  - blended with the same `alpha`.
- **PUCT:** selection maximises `Q + 1.4 * prior * sqrt(visits+1) /
  (1 + child_visits)` using the current actor's value component. Values are
  backed up per absolute seat. The chosen root action is the child with the
  most visits (ties broken by Q, then prior).

### What `alpha` means

`alpha` is the network blend weight in both priors and leaf values:

- `alpha = 0.0`: pure heuristic search (no network needed);
- `alpha = 0.5`: equal blend;
- `alpha = 0.85`: the current default used by the browser and gates — 85%
  network + 15% heuristic;
- `alpha = 1.0`: pure network priors and values.

Pure-network self-play (`alpha = 1.0`) stalled early: with a small value head
trained on little data, search sometimes preferred endlessly ending turns over
building/raising because future value was poorly calibrated. Keeping a 15%
heuristic floor makes early self-play stable while the network still dominates.
The long-term goal is to raise the blend toward 1.0 once the value head is
better trained.

### Browser vs self-play action choice

- In a real game the browser takes the highest-visit root action.
- In `gen`, the first 24 decisions of each game can instead be **sampled from
  the root visit distribution** (`--temp 1.0`, `--temp-actions 24`) for game
  diversity. Later decisions use the argmax, as in the browser. The recorded
  training policy target is always the visit distribution, regardless of which
  action was actually played.

Search itself does not train weights during play; it only produces an action
and (in `gen`) the visit statistics and root value that become training data.

## 5. Self-play data generation (`tgt_train gen`)

The native CLI (`TGT/engine/src/bin/tgt_train.rs`, built with
`--features cli`) plays complete games with the Rust engine and search, then
writes binary `TGTR` replay shards (`TGT/engine/src/replay.rs`).

For each decision in a game (only when search has more than one root
candidate), a replay sample records:

- `game_index`, acting seat, player count;
- the list of searched root candidate actions (up to 12);
- `policy_target`: each candidate's root visit count divided by total visits
  (unvisited candidates may be present with weight 0);
- the 655-float feature vector for that state;
- `search_value`: the visit-weighted root value in `[-1, 1]` (stored for future
  use; the current trainer does not use it as a loss);
- `value_target`: filled in after the game ends from the terminal targets above,
  rotated into that sample's actor-relative seat order.

Forced single-option decisions are not recorded because they provide no policy
choice. A typical 600-game mixed 2p/4p shard at 32 simulations contains about
62,000–71,000 samples (~180–210 MB on disk).

### Files and contracts

- Replay magic `TGTR`, version 1; header stores feature version, feature count,
  policy-parameter count and value-output count.
- Network magic `TGTN`, version 2; header stores the same schema plus hidden
  widths. Version 2 appends the dedicated 32-hidden / 20-row pricing branch;
  version-1 weights remain readable with a zeroed pricing branch.
- These headers are compatibility guards: a replay or weight file from a
  different feature/action schema is rejected rather than silently misread.

## 6. What `train.py` actually does

`TGT/engine/train/train.py` is a pure-NumPy trainer (the only dependency is
`numpy`). Given replay shards, it performs **supervised learning on the
search's decisions and final results**:

1. Loads replay records (optionally uniformly subsampled to
   `--max-samples` records across all supplied shards).
2. For each decision, runs the MLP forward pass:
   - policy head produces 715 factorised table logits for non-pricing actions;
     pricing candidates (`set_price` / `confirm_prices`) use the dedicated
     32->20 pricing branch instead;
   - gathers the nine logits for each recorded candidate action (or sums the
     pricing rows for pricing candidates) to get the candidate logit;
   - takes a softmax over the recorded candidates;
   - **policy loss** is cross-entropy against the recorded root visit
     fractions. Gradient flows back through each of the nine shared table
     entries used by each candidate.
   - value head produces five tanh values; **value loss** is mean-squared error
     against the terminal value targets, masking seats that do not exist in
     that player count.
   - total loss = policy cross-entropy + value MSE (weight 1.0).
   - `--pricing-head-only` freezes the existing policy/value MLP and updates
     only the pricing branch, so pricing can be learned from self-play pricing
     states without changing non-pricing play.
   - `--value-head-only` freezes everything except the value output head; this
     is the safest fine-tune when policy updates regress the paired gate.
   - `--freeze-torso` freezes `w1,b1,w2,b2`; `--anchor F` adds an L2 pull
     toward the starting weights; `--target-temp T` and `--target-top-k K`
     reshape replay policy targets before training (soften/sharpen or keep
     only the top-K visited candidates).
3. Optimises with Adam (`lr = 0.002`, batch 256 by default), warm-starting from
   the previous `best.bin` when available. Adam state is not saved between
   iterations.
4. Holds out games whose `game_index % 10 == 0` as validation. Each epoch
   prints training and validation loss; if validation loss has not improved for
   `patience = 2` epochs, early stopping restores the best-validation snapshot.
   In current small-data runs validation loss usually bottoms after epoch 1 and
   rises afterwards, so each iteration effectively applies about one useful
   epoch before validation guards against overfitting.
5. Saves the selected weights as `TGTN` (`itXXXX.bin`).

### What is being learned (and what is not)

- The policy is **not** directly told which move won. It imitates the
  distribution of moves the search visited in the recorded state. As the
  network improves and `alpha` rises, new self-play targets reflect a stronger
  search, so repeating the loop progressively sharpens the policy.
- The value head **is** trained on real game outcomes (centered final rank and
  score margin). Search uses its predictions at non-terminal leaves, replacing
  part of the heuristic evaluation.
- There is no gradient through the game simulator or search tree, no explicit
  win/loss reward optimisation, and no rule learning: the Rust engine remains
  the fixed source of truth for legality and scoring.

## 7. The self-play → train → gate loop (`train/iterate.py`)

Each iteration does four things:

1. **Generate** a new shard `data/itXXXX.bin` with `tgt_train gen` using the
   current `best.bin`. The alpha schedule is `0, 0.35, 0.7, 0.85` by iteration
   (iteration 0 is pure heuristic data; later iterations blend the network).
2. **Train** a candidate `itXXXX.bin` warm-started from `best.bin` on the
   accumulated shards (optionally only the newest `--window-shards N`), capped
   to `--train-samples` uniformly sampled records per pass.
3. **Gate** the candidate on fixed seeds, paired seats and both player counts:
   - **heuristic gate:** candidate search (`search:16`, blend `0.85`) against
     the hand-written heuristic bot over 100 games per player count. Reports
     win rate, mean rank and mean score edge (candidate score minus average
     opponent score), with a 95% interval. This is an absolute progress and
     sanity check.
   - **net-vs-net gate** (when a `best.bin` exists): candidate network against
     the previous `best.bin` network, both at identical search settings. Since
     both sides use the engine and search, this directly measures whether the
     candidate is stronger than the current champion. The candidate is promoted
     only if its mean score edge across player counts is at least
     `--min-gain` (default 0.5).
4. **Promote** the candidate to `best.bin` and record `best.json` if it passes;
   every iteration appends a row with timings, losses (printed by the trainer),
   gate results and promotion status to `log.jsonl`.

Run directory layout:

```
TGT/engine/runs/<run-name>/
  best.bin          current champion weights
  best.json         metrics of the promoted iteration
  log.jsonl         one summary row per iteration
  itXXXX.bin        candidate weights for iteration XXXX
  data/itXXXX.bin   replay shard for iteration XXXX
```

### Pilot results so far (2p/4p, 600 games/iteration, 32 sims, 100-game gates)

These runs validated the loop and found two practical stability fixes (the
no-op craftsman confirmation filter and the 0.85 alpha floor). A later
seed-4000 benchmark also exposed the root-prior lock-up fixed by the root prior
floor described above.

| iteration | alpha | heuristic gate (2p / 4p win, edge) | net gate vs previous best (mean edge, 2p / 4p) | promoted |
|---:|---:|---|---|---|
| 0 | 0.00 | 84% / +10.74 · 81% / +15.41 | — (first checkpoint) | yes |
| 1 | 0.35 | 83% / +9.59 · 83% / +15.65 | +2.63 (+2.30 / +2.96) | yes |
| 2 | 0.70 | 82% / +9.36 · 83% / +16.41 | +1.91 (+4.25 / −0.44) | yes |
| 3 | 0.85 | 88% / +9.92 · 78% / +14.61 | −0.42 (−1.96 / +1.12) | no |

### `az1` scaled run (2p/4p, 1,200 games/iteration, 32 sims)

`runs/az1` completed 8 iterations with `--train-samples 300000`,
`--window-shards 6`, 100-game gates, warm-started from the pilot-2 checkpoint.
Iteration 0 generated fresh alpha-0 data and its warm-started candidate lost
the net gate to pilot-2 `best.bin`, so it was not promoted. Iterations 1–7:

| iteration | alpha | heuristic gate edge (2p / 4p) | net gate mean edge | promoted |
|---:|---:|---|---:|---|
| 1 | 0.35 | +10.42 / +14.98 | +1.75 | yes |
| 2 | 0.70 | +10.86 / +15.41 | +3.21 | yes |
| 3 | 0.85 | +11.84 / +15.65 | +0.73 | yes |
| 4 | 0.85 | +10.38 / +16.34 | +1.57 | yes |
| 5 | 0.85 | +11.83 / +15.13 | +0.38 | no |
| 6 | 0.85 | +11.16 / +15.62 | +1.91 | yes |
| 7 | 0.85 | +10.58 / +16.01 | +0.55 | yes |

`TGT/engine/weights/best.bin` is now the `az1` iteration-7 checkpoint
(`TGT/engine/runs/az1/best.bin`). After adding the root prior floor, a fresh
seed-4000 100-game check had iteration 7 beating pilot-2 best by 64% wins /
+7.42 edge in 2p and 56% / +6.34 in 4p (both 100/100 finished), and beating the
heuristic bot at seed 3000 by 80% / +9.91 in 2p and 85% / +15.44 in 4p.
Validation loss at iteration 7 reached ~1.886 (policy ~1.824, value ~0.061),
down from ~1.95 early in the runs. The browser uses these weights at
`AI_ALPHA = 0.85` with 64 simulations split across up to four workers.
`TGT/engine/runs/` contains untracked training artifacts and can be deleted or
moved freely.

Typical timings on the 16-thread local machine: a 600-game 32-sim iteration
takes ~80–100 s; a 1,200-game iteration takes ~155–190 s (generation
~100–135 s, NumPy training ~32–59 s, gates ~13–16 s), so the 8-iteration az1 run
took about 20 minutes.

### Fixed benchmark and recent v2 pricing block

`TGT/engine/train/benchmark.py` runs a fixed paired-seat benchmark across
2-5 players (`--games 300 --seed 3000 --sims 16 --alpha 0.85` by default).
Promotion and reporting weight player counts by expected real play:
`4:4,5:3,3:2,2:1` via `--priority-weights` (4p most important, then 5p, 3p,
2p). `iterate.py` uses the same default weights for `--gate-weights`, and
`--gen-players` can weight self-play generation independently, e.g.
`--gen-players 4,4,4,4,5,5,5,3,3,2` for a 40/30/20/10% mix.
`TGT/engine/weights/benchmark.json` records the champion's baseline against the
heuristic bot: 2p `69.0% / +9.07`, 3p `57.3% / +8.78`, 4p `81.3% / +12.75`,
5p `75.7% / +13.49` (win rate / mean score edge), priority mean edge `+11.81`.
The previous champion was 2p `81.7% / +10.90`, 3p `76.0% / +10.93`, 4p
`80.0% / +14.00`, 5p `85.0% / +15.56`; the promotion trades some heuristic
score for a priority-weighted paired net-vs-net edge of `+1.06` (4p `+0.76`,
5p `+1.97`, 3p `-0.50`, 2p `+2.64`).

The v2 pricing block generated four 1,000-game shards at 32 sims across
2/3/4/5 players (416,312 samples). Full-model fine-tunes regressed the paired
gate by 2-3 score edge; value-only was neutral, and frozen-torso/head-only
variants with softened or top-4/3 targets were neutral or mixed.

A two-shard 64-sim teacher block (207,488 samples) trained with
`--freeze-torso --target-top-k 2` produced the promoted champion: paired
net-vs-net mean score edge `+1.22` on seed 3000 (`2p +2.64, 3p -0.50,
4p +0.76, 5p +1.97`) and `+0.91` on seed 4000 (`2p +1.59, 3p -0.73,
4p +1.08, 5p +1.69`). Priority-weighted edges were `+1.06` and `+0.95`.
The 3-player result is the main weak spot; one 2-player game in the seed-3000
gate hit the 2,000-action cap.

A priority-weighted 64-sim block then generated three 1,000-game shards with
the 40/30/20/10% mix above (353,054 samples). Frozen-torso/top-2 candidates
trained on it did not beat the champion (weighted seed-3000 edge `-0.06`, with
3p `-1.39`); longer training, top-1/top-3 targets, value-only, and expanded
384/192 models (486,436 params) were neutral or negative on the paired gate and
were rejected. Validation splitting was also fixed at this point: the old
`game_index % 10` rule was accidentally selecting one player count whenever the
`gen --players` list length divided 10; `validation_mask` now hashes
game/player/shard so every player count and shard is represented.

The priority-weighted block shows the remaining bottleneck is policy-target /
generalization quality on 3p/4p/5p rather than trainer throughput: lower
validation loss and faster GPU epochs did not translate into gate strength.

For the 3-player gap, 3p-only 64-sim fine-tunes also regressed, but the
previous champion checkpoint is stronger at 3p than the current shared
champion: direct 3p paired gates gave `+0.39` (seed 3000) and `+1.06`
(seed 4000) in the previous champion's favour. It is shipped as
`TGT/engine/weights/best_3p.bin`; the page selects `tgt_weights_3p.bin` for
3-player games while 2p/4p/5p keep the shared champion. Further work should use
3p-heavy data or a dedicated 3p tune, but no candidate beat that override yet.

4p-only and 5p-only specialists were then trained on two 64-sim shards per
count (2,000 games each) with the frozen-torso recipe and gated on 300 games
per seed. The 4p top-1 specialist beat the shared champion by `+0.69`
(seed 3000) and `+0.63` (seed 4000) and is shipped as `best_4p.bin`; its
seed-3000 heuristic gate was `79.0% / +11.18`. The 5p top-2 specialist beat
the shared champion by `+0.07` (seed 3000) and `+0.32` (seed 4000) and is
shipped as `best_5p.bin`; its heuristic gate was `80.7% / +13.10`. Current
selection is: shared `best.bin` for 2p, `best_3p.bin` for 3p, `best_4p.bin`
for 4p, and `best_5p.bin` for 5p.

## 8. GPU training (`train_torch.py`)

PyTorch 2.11.0+cu128 is installed in `.venv` for the RTX 5050 Laptop GPU
(8 GB, Blackwell `sm_120`). `TGT/engine/train/train_torch.py` is an optional
drop-in trainer with the same replay parser, TGTN v2 exporter, loss, validation
split, Adam settings, `--freeze-torso`/`--anchor`/`--target-*` options and
`--check` parity mode as `train.py`. It also supports `--device cpu|cuda|auto`
and `--expand-init --hidden1 H1 --hidden2 H2` to widen an existing checkpoint
by padding clean random extra units while preserving the old function at step
0. `train.py` remains the lightweight NumPy fallback.

GPU training does not change deployment: browser inference stays in the CPU
Wasm policy and self-play search remains CPU Rust. It is useful for wider
models, larger batches, and faster hyperparameter sweeps while training is the
bottleneck; current small-model runs still spend most wall time in self-play
generation. Install command for another machine:

```powershell
.venv\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cu128 torch==2.11.0+cu128
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check
```

## 9. File map and common commands

| path | role |
|---|---|
| `TGT/engine/src/model.rs`, `actions.rs`, `mapfns.rs`, `helpers.rs`, `view.rs` | authoritative rules/state/views |
| `TGT/engine/src/ai.rs` | deterministic heuristic bot + AI action filters |
| `TGT/engine/src/features.rs` | 655-float versioned state encoder |
| `TGT/engine/src/action_codec.rs` | `ActionSlots`, 31 kinds, 715-param factorised tables (including dedicated pricing slots) |
| `TGT/engine/src/nn.rs` | `TGTN` v2 weights + pure-Rust MLP and pricing-branch forward pass |
| `TGT/engine/src/search.rs` | PUCT search, priors, values, alpha blend |
| `TGT/engine/src/replay.rs` | `TGTR` replay reader/writer + value targets |
| `TGT/engine/src/bin/tgt_train.rs` | CLI: `smoke`, `duel`, `ladder`, `gen`, `rollout`, `infer` |
| `TGT/engine/train/train.py` | NumPy trainer, validation early stop, `--check`, `--pricing-head-only`, `--value-head-only` |
| `TGT/engine/train/train_torch.py` | optional PyTorch/CUDA trainer with the same TGTN v2 contract |
| `TGT/engine/train/benchmark.py` | fixed 2-5p paired-seat benchmark runner |
| `TGT/engine/train/iterate.py` | self-play → train → gates → promotion loop |
| `TGT/engine/weights/best.bin` | promoted shared weights copied into static assets by Wasm build (optional `best_<N>p.bin` overrides per player count) |
| `TGT/static/TGT/ai/` | generated `tgt_policy.mjs`, `.wasm`, `tgt_weights.bin` |
| `TGT/vueTGT/src/ai.js`, `ai.worker.js` | browser worker pool + Wasm policy loading |
| `TGT/views.py`, `TGT/gameplay.py` | page wiring, `AI_SIMS = 64`, `AI_ALPHA = 0.85`, `aiMove` validation |

Build, test and run:

```powershell
# Native Rust tests + engine binding
cargo test --manifest-path TGT/engine/Cargo.toml
TGT\Compile_Engine.cmd

# Browser Wasm + copied weights (weights/best.bin -> static/TGT/ai/tgt_weights.bin)
TGT\Compile_Wasm.cmd

# Trainer self-checks (format, forward/backward, overfit and round-trip)
.venv\Scripts\python.exe TGT\engine\train\train.py --check
.venv\Scripts\python.exe TGT\engine\train\train_torch.py --check

# Short smoke loop
cd TGT\engine
..\..\.venv\Scripts\python.exe train\iterate.py --run runs\smoke --iters 2 `
  --games 8 --players 2 --sims 4 --threads 4 --epochs 2 --gate-games 8
```

Key invariants to preserve when changing the system:

- Never change feature counts/order, action table sizes or `TGTN`/`TGTR` shape
  without incrementing the version fields and retraining; old weight/replay
  files must be rejected, not misread.
- Search/no-op filters protect against legal-but-pointless action loops; keep
  the regression tests in `TGT/engine/src/tests.rs`.
- Browser submits `aiMove`; Django must continue validating it with the Rust
  engine before saving.
