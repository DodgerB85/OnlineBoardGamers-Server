# TGT (TGZ Two)

Temporary, unlinked test app for The Great Zimbabwe using a Rust rules engine.
It is not registered in the lobby, stats, tournaments, reminders or sweeper.

- Create / game page: `/TGT/` (login required). Creating a game starts it immediately
  and redirects to `/TGT/<id>/show/`. Other seats open that URL directly.
- Practice / hotseat: one account controls every seat (shadow seats).
- AI seats: tick `Fill blank seats with AI bots` and leave those seat fields empty.
  The seated player's browser runs the Rust engine compiled to WebAssembly in a
  worker, then submits `aiMove`; Django validates and saves the bot's action like
  any other move.

## Architecture

- `TGT/engine` â€” in-repo Rust crate (same shape as PPF/JCS):
  - `model.rs` state, setup, VR/score/revenue/endgame helpers, config+log saved state
  - `mapfns.rs` map geometry, ranges, hubs, craftsman placement legality
  - `actions.rs` legal actions and transitions for every TGZ action
  - `view.rs` per-viewer JSON view and decision/options payload
  - `ai.rs` deterministic heuristic evaluator/fallback bot and tunable `JudgeWeights` action judge
  - `search.rs` simple BOB-style PUCT: persistent tree re-rooted to the played child between moves (reset on state/net mismatch), all legal actions, network priors/leaf values, heuristic fallback only without weights, optional Dirichlet root noise and time budget; one real horizon simulation per decision completes pending decisions, crosses `end_turn`, and is backed up through the tree within the sim budget; single-choice decisions return directly without calling the net or running simulations; an exact-state cycle breaker replaces an action only when it returns to the exact already-seen state, and a last-resort consecutive-board-repeat breaker (>80 unchanged board keys) picks an unseen progress action, bid pass, or pending confirm/exit/end-turn; also holds the plain UCT + uniform random rollout baseline (`search_uct`)
  - `features.rs` frozen legacy v1 encoder (655 floats, kept for old checkpoints); `features_v2.rs` frozen v2 graph observation; `features_v3.rs` current observation: actor-relative seats without the random colour one-hot, exact ordered bid history, history-derived Elegua/raise state, pending-cancel snapshot summary, legal new-monument site counts, per-cell legal-site/range-distance geometry, and 34 features per non-OOB square
  - `action_codec.rs` factorised 31-kind / 715-parameter action slot encoder
  - `graph_net.rs` + `nn.rs`: pure-Rust `TGTN` network; current v6 graph net (shared value/policy torso, per-square encoder + neighbour message passing, pooled mean/max/global -> shared torso 128, factorised 715 logits + low-rank kind/tile square-token term, 5-seat masked-softmax value logits), while v5 graph files and legacy v1-v4 MLPs still load
  - `replay.rs` `TGTR` v2 binary replay (variable-length v3 observations, full legal root visit targets, search value and terminal rank target; v1 and older v2-feature files remain readable)
  - `train/az.py` BOB-style PyTorch self-play loop for v6 (generation -> sliding window -> AdamW training -> export; optional seed-replay pretrain, `--check` Rust/PyTorch parity); `train/cma_judge.py` CMA-ES tuner for heuristic judge weights against a UCT/random baseline; legacy `train.py`/`train_torch.py`/`iterate.py` remain for v1-v4 checkpoints
  - `src/bin/tgt_train.rs` headless rollout/self-play/ladder/inference/horizon CLI (`--features cli`), with `gen --pool` opponent league, skip-forced-action recording, and heuristic/random/judge/search/uct agents
  - `wasm.rs` browser Wasm policy bindings (`TgtPolicy`: `search_action`, `load_weights`; keeps one persistent search session/tree per worker across requests)
  - `python.rs` PyO3 bindings: `new_game`, `run`, `batch`, `replay`, `ai_action`, `ai_search`, `ai_turn`
- Saved game (`Game.gameData`) is `{config, log, receipt?}`. Config holds players,
  seed, startingOptions and optional custom mapTiles; log holds the canonical actions.
  All game information is public, so no hidden blobs or projections are needed.
- `TGT/views.py` - create/show/process/replay/poll/AI-position endpoints. Preview
  batches do not save; move commits under the shared game mutex with stale-write
  (`latestUpdate`), rules-version and retry-receipt checks. `aiMove` commits a bot
  action after checking that the current actor is an AI seat and the caller may
  drive it. Saving happens before the response; there are no notifications.
- `TGT/vueTGT` - the vueTGZ Vue UI/components copied into TGT (same layout,
  board, action area, history and replay). `TGT/vueTGT/src/js/TGTengine.js` and
  `TGTvueRuntime.js` bridge that UI to the Rust engine: UI actions are translated
  into engine action batches, every committed batch is validated/saved by Django,
  and engine views/history are converted back into the store. The copied UI keeps
  vueTGZ's client-side preview/highlight model, while the Rust engine stays
  authoritative: every submitted batch is replayed/validated server-side before
  saving. `ai.js` / `ai.worker.js` load the Wasm policy and the player-count
  checkpoint `tgt_weights_<N>p.bin` into a single shared-tree worker, run each
  move with the `timeMs=600` budget, then submit `aiMove`. With `AI_SIMS = 512`
  the browser tree stays fast (legacy v4 ~75-220 ms cold on local 2p-5p
  fixtures; v5/v6 graph 4p ~330-450 ms in Node Wasm) while the 600 ms budget
  caps slower devices. The page logs `[TGT AI] players=... weights=... version=...
  alpha=... sims=... aiSeats=...` with a SHA-256 prefix of the selected
  checkpoint. If weights are absent or rejected, the policy automatically falls
  back to the heuristic path.

## Build and run (local Windows)

```bat
TGT\Compile_Engine.cmd
TGT\Compile_Wasm.cmd
cd TGT\vueTGT && npm install && npm run build
```

Linux: `sh TGT/engine/build_native.sh` and `sh TGT/engine/build_wasm.sh`.
The Wasm policy assets in `TGT/static/TGT/ai/` are generated and gitignored; the
production image builds them automatically (`Dockerfile.prod`, `tgt-wasm`
stage). The development image uses the checkout mounted at `/app` and does not
build Wasm; run `sh TGT/engine/build_wasm.sh` (or `TGT\Compile_Wasm.cmd` on
Windows) in the checkout before using AI seats. The weight files are not
committed; run `sh tools/fetch_ai_nets.sh` after cloning or pulling to install
them from the private nets repo. The Wasm build requires
`TGT/engine/weights/best_2p.bin`, `best_3p.bin`, `best_4p.bin` and
`best_5p.bin`, copying each to `TGT/static/TGT/ai/tgt_weights_<N>p.bin`; there
is no shared fallback weight file. A missing count checkpoint means that count
uses the heuristic path.

Or run the Vite dev server from `TGT/vueTGT` (`npm run dev`, port 3007) with
`TGT_USE_SOURCE_CODE=True` in the environment.

Tests:

```sh
cargo test --manifest-path TGT/engine/Cargo.toml
.venv/Scripts/python.exe manage.py test tests.test_tgt --noinput
```

## AI training harness

See [`AI_TRAINING.md`](AI_TRAINING.md) for the end-to-end explanation of the
search, neural net, replay format, training losses, loop gates and results.
The native CLI is feature-gated so the Python/Wasm builds do not include it:

```sh
cargo run --manifest-path TGT/engine/Cargo.toml --release --features cli --bin tgt_train -- smoke
cargo run --manifest-path TGT/engine/Cargo.toml --release --features cli --bin tgt_train -- duel --players 2 --seed 1 --a search:16 --b heuristic --verify
cargo run --manifest-path TGT/engine/Cargo.toml --release --features cli --bin tgt_train -- ladder --players 2,4 --games 200 --seed 5000 --a heuristic --b heuristic --threads 16
cargo run --manifest-path TGT/engine/Cargo.toml --release --features cli --bin tgt_train -- ladder --players 4 --games 16 --seed 1000 --a judge --b uct:2 --threads 8
.venv\Scripts\python.exe TGT/engine/train/cma_judge.py --run $env:TEMP\judge_cma --players 4 --games 8 --popsize 8 --generations 5 --baseline uct:2
```

`ladder` plays each seed across every candidate seat (paired seats) using fixed seeds,
trusted engine actions (`apply_for_ai`, no legality re-check unless `--verify`) and OS
threads; it reports win rate, mean rank, score edge with a 95% interval, and games/sec.
`--net`/`--alpha` apply to the candidate (`--a`) and `--net-b`/`--alpha-b` apply to the
opponent (`--b`) for net-vs-previous-best gates.
`features.rs` is the frozen legacy 655-float v1 observation (with the old
colour one-hot, required by v1-v4 checkpoints); `features_v2.rs` is frozen v2
for deployed v5 weights; `features_v3.rs` is the current observation (v1 layout
minus colour, ordered bid history, Elegua/raise history state, snapshot summary,
legal monument-site mask/counts and rule-range monument distances, and 34
features per non-OOB square). `action_codec.rs` maps actions to 31 kinds
and 715 factorised policy parameters. TGTN v6 is the current graph net with a
shared value/policy torso, spatial square-token policy term and masked-softmax
value head over active seats; v5 graph and legacy v1-v4 MLP files still load.

Search and training CLI examples (BOB-style v6 loop):

```sh
.\TGT\engine\target\release\tgt_train.exe gen --out $env:TEMP\seed.bin --games 400 --players 4 --sims 128 --seed 5300 --threads 20 --net TGT/engine/weights/best_4p.bin --alpha 1.0
.venv\Scripts\python.exe TGT/engine/train/az.py --run $env:TEMP\v6_4p --seed-replay $env:TEMP\seed.bin --gens 1 --players 4 --full-sims 64 --fast-sims 16 --full-prob 0.25 --sample-moves 60 --root-dirichlet 0.3 --root-dirichlet-mix 0.25 --device auto
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 400 --seed 14000 --threads 20 --a search:64 --b search:64 --net $env:TEMP\v6_4p\weights\gen_0001.bin --alpha 1.0 --net-b TGT/engine/weights/best_4p.bin --alpha-b 1.0
```

`gen` records every legal root action on full searches (single-choice decisions
are applied directly and skipped for network calls and training), with visit
probability, v3 features, search value and terminal rank value target.
`train/az.py` is the BOB-style loop: generation with full/fast simulation
randomisation and early-move sampling, sliding sample window, AdamW training
keeping optimizer state across generations (policy cross-entropy + masked-softmax
value CE over active seats, shared torso), per-generation throughput/time
profiling in `log.jsonl` (`games_per_sec_iteration`, `gen_samples_per_sec`,
`steps_per_sec`, `ms_per_train_step`, `train_minutes`, `iteration_minutes`, eval
timing), export to TGTN v6, and optional ladder evaluation; `--check` verifies
Rust/PyTorch parity and optimizer-state persistence. Legacy `train_torch.py`/`iterate.py` remain for v1-v4
checkpoints (TD-lambda value targets, independent value torso). `tgt_train
horizon` verifies live sims reach at least one full turn ahead. Only candidates
positive on both fresh-seed gates are promoted. The current lineup uses v4
checkpoints for 2p (`best_2p.bin`) and 5p (`best_5p.bin`), the retained v3
`best_3p.bin` (candidate rejected on fresh gates), and the promoted TGTN v5
graph-net `best_4p.bin` (hash `44019a18b07e`); these existing files use the
frozen v1/v2 observations until retrained under v3/v6. Initial fresh-seed 64-sim gates
(`7000,8000`, alpha 1.0, 100 games/seed) were 2p `+0.21/+0.57`, 3p
`-0.34/-0.36`, 4p `+0.49/+0.86`, 5p `+0.63/+0.32`; all 0 errors. The legacy 4p
checkpoint was later replaced by a 1,600-game, 128-sim teacher retrain that
cleared larger fresh gates on seeds `14000,15000` (400 games/seed, 64 sims):
`+0.19`/`+0.27` (0 errors). After simplifying to BOB-style PUCT, the first v5
4p pilot (400 clean teacher games) was rejected (`-1.62/-1.97`), but scaling to
1,200 clean teacher games (365,695 samples, 3 pretrain passes, shared torso,
terminal rank target) cleared both 400-game gates against v4: seeds
20000/21000 -> `+0.57`/`+0.30` (1 unfinished stall at seed 21001), so v5 was
deployed for 4p. Three BOB-style self-play generations then ran from that
checkpoint with the teacher shards kept in a 500k window (200 games/gen, 128/32
sims, 25% full); gen2 scored 51.7%/+9.29 on the seed-3000 heuristic benchmark
and cleared fresh acceptance gates on seeds 24000/25000 (400 games/seed, 64
sims): `+0.80`/`+1.06` (1 unfinished stall), replacing the 4p weights with hash
`44019a18b07e`. Seed-3000 120-game heuristic benchmark after persistent tree
reuse, real horizon simulation and exact-state cycle guard (all 0 errors):
2p 23.3%/-6.91, 3p 46.7%/+4.09, 4p 55.0%/+8.73, 5p 57.5%/+9.93 (priority mean
50.92% wins / rank 1.863 / +6.60 edge). The v5 4p model is improving but still scores below
legacy v4 against the heuristic; held-out diagnostics point to value
calibration as the main gap, and further self-play generations should increase
games/reuse or adjust the window/mixture. See
`TGT/engine/weights/benchmark.json` and `AI_TRAINING.md` for full results.

Local 16-thread throughput (after compact actions, shared geometry caches, bitmask
visited sets and persistent O(1) history pushes):

- uniform-legal `rollout` (512 games, 2p/4p mixed): ~820 games/sec (~223k actions/sec)
- heuristic-vs-heuristic `ladder` self-play: ~294 games/sec 2p, ~184 games/sec 4p
- `gen --sims 64` with clean teacher data: 4p ~4.0 games/sec (~1015 samples/sec), 5p ~3.15 (~900), 3p ~4.3 (~810), 2p ~5.2 (~765), 16 threads
- `ladder` candidate search:64 vs heuristic (16 threads): 2p ~12 games/sec, 3p ~9.5, 4p ~9-12, 5p ~11-12
- paired net-vs-net search:64 gates (both sides search, 16 threads): 2p ~6-7 games/sec, 3p ~4.5-6.5, 4p ~3-4.4, 5p ~2.8-3.0

Remaining rollout time is dominated by legal-move generation (raise feasibility and
range/hub geometry); the geometry caches are what lifted heuristic self-play from
~22/13 games/sec (2p/4p) to the numbers above.

## Known limits

- Temporary test app; old TGZ saved games are not imported.
- No chat, notes, votes, kickout/flexi-time, rewind, stats or notifications; the
  copied UI keeps those visual controls, but the unsupported endpoints are stubbed.
- AI is simple BOB-style PUCT MCTS (512 simulations per decision in a browser
  Wasm worker with a 600 ms wall-clock budget). The tree is retained and
  re-rooted between moves; single-choice decisions never call the net or run
  simulations; one horizon simulation is counted in the budget and backed up
  through the tree. An exact-state cycle guard only replaces a move when it
  returns to an exact already-seen state; a last-resort board-repeat breaker
  acts after 80 consecutive unchanged board states. The deployed checkpoint line-up uses one required file
  per count: legacy `best_2p.bin`, `best_3p.bin`, `best_5p.bin` and promoted
  v5 graph-net `best_4p.bin`; there is no shared weight fallback. TGTN v6
  (v3 observation, softmax value), v5 (v2 observation, tanh value) and legacy
  v1-v4 MLPs all load.
  Loaded networks use pure network priors and leaf values (`AI_ALPHA = 1.0`);
  the hand evaluator is the no-weights fallback (and one horizon completion
  line). All legal actions stay available with no candidate cap. Locally, run
  `TGT\Compile_Wasm.cmd` before playing against bots so
  `TGT/static/TGT/ai/` is rebuilt with the current Wasm and weights.
- `WATERTOLL` god id 99 is not selectable by any create-page setup option and is not
  implemented.
- Finished legacy TGZ saves are not imported into TGT. They store compressed legacy
  arrays/history rather than canonical TGT action logs, so they are useful for
  statistics sanity checks or a future legacy converter, not bootstrap training data.
