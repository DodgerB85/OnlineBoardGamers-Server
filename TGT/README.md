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
  - `ai.rs` deterministic heuristic evaluator/fallback bot
  - `search.rs` multi-player PUCT MCTS: all legal root actions (no cap), progressive widening without permanent caps, iterative deepening, 128-bit state hash/TT, leaf cache, persistent subtree session, stall guard, real pricing MCTS (stops after confirm), root floor `0.02` with no prior jitter, optional Dirichlet root noise for self-play, wall-clock time budget; loaded networks use pure network priors/values at every node, with the board-aware heuristic only as the no-weights fallback
  - `features.rs` versioned 655-float state encoder from the acting seat's viewpoint
  - `action_codec.rs` factorised 31-kind / 715-parameter action slot encoder plus v4 interaction-table indices
  - `nn.rs` pure-Rust v4 MLP (`655 -> 192 -> 96` policy torso + `128` policy branch -> 715 factorised logits plus 9 policy interaction-table sums, independent `655 -> 192 -> 96 -> 128` value torso/branch -> 5 values, plus unmasked `655 -> 32 -> 20` pricing branch, 449,012 params), `TGTN` v4 format with exact v3->v4 warm-start and legacy v1/v2/v3 loading
  - `replay.rs` `TGTR` binary replay shard reader/writer (features, all legal root visit targets including forced decisions, search value, centered terminal value targets)
  - `train/train.py` pure-numpy trainer/export/check; `train/train_torch.py` PyTorch/CUDA trainer for v4 (and legacy v3) with per-batch collation, interaction/value-torso gradients, exact v3->v4 warm-start and TD(lambda) value targets; `train/iterate.py` self-play -> train -> multi-seed priority and pure-net gates loop
  - `src/bin/tgt_train.rs` headless rollout/self-play/ladder/inference CLI (`--features cli`), with LBR-style `gen --pool` opponent league/learner-seat data recording
  - `wasm.rs` browser Wasm policy bindings (`TgtPolicy`: `search_action` one shared tree, `plan`, `search_split`, `combine`, `load_weights`; persistent `SearchSession` across decisions)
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
  saving. `ai.js` / `ai.worker.js` load the Wasm policy and optional trained
  `tgt_weights.bin` into a single shared-tree worker, run each move with the
  `timeMs=600` budget, then submit `aiMove`. With `AI_SIMS = 512` the browser
  tree stays fast (~75-220 ms cold on local 2p-5p fixtures) while the 600 ms
  budget caps slower devices; same-net ladder checks showed 256 sims beating 64
  at 4p and 5p and 512 beating 256 at 4p; a 1024-vs-512 screening was mixed at
  4p and noisy-positive at 5p, so 512 was kept. The page logs `[TGT AI] players=... weights=... version=...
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
containers build them automatically (`tgt-wasm` stage). If
`TGT/engine/weights/best.bin` exists, the Wasm build copies it to
`TGT/static/TGT/ai/tgt_weights.bin` and the game page advertises it to the browser;
otherwise the browser bot uses the heuristic instead of the trained net.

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
```

`ladder` plays each seed across every candidate seat (paired seats) using fixed seeds,
trusted engine actions (`apply_for_ai`, no legality re-check unless `--verify`) and OS
threads; it reports win rate, mean rank, score edge with a 95% interval, and games/sec.
`--net`/`--alpha` apply to the candidate (`--a`) and `--net-b`/`--alpha-b` apply to the
opponent (`--b`) for net-vs-previous-best gates.
`features.rs` and `action_codec.rs` are versioned contracts for replay/NN training:
features are 655 floats, actions map to 31 kinds and 715 factorised policy
parameters (697 legacy slots + 18 pricing-only slots), and pricing options also
use a dedicated 32-hidden / 20-row policy branch inside the network.

Search and training CLI examples:

```sh
cargo run --manifest-path TGT/engine/Cargo.toml --release --features cli --bin tgt_train -- gen --out $env:TEMP\teacher.bin --games 220 --players 4 --sims 64 --seed 1500 --threads 16 --net TGT/engine/weights/best_4p.bin --alpha 1.0 --root-dirichlet 0
.venv\Scripts\python.exe TGT/engine/train/train_torch.py --replay $env:TEMP\teacher.bin --init TGT/engine/weights/best_4p.bin --expand-init --arch v4 --policy-hidden 128 --value-hidden 128 --out $env:TEMP\cand.bin --epochs 10 --batch 256 --lr 0.0005 --value-target-mode td-lambda --td-lambda 0.7 --select-metric value --anchor 0.1 --device auto
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 100 --seed 3000 --threads 16 --a search:64 --b search:64 --net $env:TEMP\cand.bin --alpha 1.0 --net-b TGT/engine/weights/best_4p.bin --alpha-b 1.0
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 60 --seed 3000 --threads 16 --a search:64 --b search:64 --net $env:TEMP\cand.bin --alpha 1.0 --net-b TGT/engine/weights/best_4p.bin --alpha-b 1.0
```

`gen` records every legal root action (including forced single-option decisions)
with its visit probability, features, search value and final terminal value
target; Dirichlet root noise is available as an option but defaults off for
64-sim teacher data. `train_torch.py` trains TGTN v4's independent policy/value
torsos and policy interaction tables on GPU, builds value targets with next-state
`td-lambda` bootstrapping (`--td-lambda 0.9` default matching LBR; promoted
candidates used explicit 0.7; terminal/search-blend modes remain
for ablation), selects checkpoints by value-validation loss, and logs value
MSE/MAE/sign accuracy plus policy top-1. `iterate.py --trainer torch` runs the
AlphaZero-style loop with pure-network search and multi-seed priority-weighted
paired gates plus a pure-network gate (4p > 5p > 3p > 2p, guards all 2p-5p).
Only candidates with paired wins are promoted. The current lineup uses v4
checkpoints for 2p (`best.bin`), 4p (`best_4p.bin`) and 5p (`best_5p.bin`), and
the retained v3 `best_3p.bin` (candidate rejected on fresh gates). Initial
fresh-seed 64-sim gates (`7000,8000`, alpha 1.0, 100 games/seed) were 2p
`+0.21/+0.57`, 3p `-0.34/-0.36`, 4p `+0.49/+0.86`, 5p `+0.63/+0.32`; all 0
errors. The 4p checkpoint was then replaced by a 1,600-game, 128-sim teacher
retrain that cleared larger fresh gates on seeds `14000,15000` (400
games/seed, 64 sims): `+0.19`/`+0.27` (mean `+0.23`, 0 errors). Seed-3000
120-game pure-net heuristic benchmark: 2p 69.2%/+6.13, 3p 74.2%/+10.84,
4p 85.8%/+14.61, 5p 76.7%/+15.17 (priority mean 79.09% wins / +13.18 edge).
The root dead-end prior veto must stay even with pure network search; removing
it collapses 2p/3p strength. See `TGT/engine/weights/benchmark.json` and
`AI_TRAINING.md` for full results.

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
- AI is PUCT MCTS (512 simulations per decision in one shared browser Wasm tree
  with a persistent session and a 600 ms wall-clock budget). The default
  checkpoint line-up uses `TGT/engine/weights/best.bin` for 2p/fallback and
  optional per-count overrides `best_3p.bin`, `best_4p.bin`, `best_5p.bin`;
  TGTN v1-v4 files all load (the engine and trainers write v4 by default).
  Loaded networks use pure network priors and leaf values (`AI_ALPHA = 1.0`);
  the hand evaluator is only the no-weights fallback and the root soft veto for
  no-progress/dead-end candidates (floor still applies to every legal action).
  Search keeps every legal
  action available with no candidate cap, uses progressive widening and
  iterative deepening, a transposition table/leaf cache and subtree reuse;
  pricing uses the same MCTS over all legal pricing actions and stops
  descending after confirm, and an engine/stall guard avoids no-op loops. Locally, run `TGT\Compile_Wasm.cmd` before playing against bots
  so `TGT/static/TGT/ai/` is rebuilt with the current Wasm and weights.
- `WATERTOLL` god id 99 is not selectable by any create-page setup option and is not
  implemented.
- Finished legacy TGZ saves are not imported into TGT. They store compressed legacy
  arrays/history rather than canonical TGT action logs, so they are useful for
  statistics sanity checks or a future legacy converter, not bootstrap training data.
