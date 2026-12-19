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
  - `search.rs` multi-player PUCT MCTS (search v2): all legal root actions (no cap), progressive widening without permanent caps, iterative deepening, 128-bit state hash/TT, leaf cache, persistent subtree session, stall guard, pricing decision step and optional net blending via `alpha`
  - `features.rs` versioned 655-float state encoder from the acting seat's viewpoint
  - `action_codec.rs` factorised 31-kind / 715-parameter action slot encoder
  - `nn.rs` pure-Rust branched MLP (`655 -> 192 -> 96` torso, separate `128` policy branch -> 715 factorised logits, separate `128` value branch -> 5 values, plus a `655 -> 32 -> 20` pricing branch, 283,844 params) and `TGTN` v3 format with legacy v1/v2 loading
  - `replay.rs` `TGTR` binary replay shard reader/writer (features, root visit targets, search value, centered terminal value targets)
  - `train/train.py` pure-numpy trainer/export/check; `train/train_torch.py` PyTorch/CUDA trainer for v3 branches with per-batch collation and exact v2->v3 warm-start; `train/iterate.py` self-play -> train -> fixed-seed priority gates loop
  - `src/bin/tgt_train.rs` headless rollout/self-play/ladder/inference CLI (`--features cli`)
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
  `tgt_weights.bin` into a single shared-tree worker, then submit `aiMove`. The
  page logs `[TGT AI] players=... weights=... version=... alpha=... sims=...
  aiSeats=...` with a SHA-256 prefix of the selected checkpoint. If weights are
  absent or rejected, the policy automatically falls back to the heuristic path.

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

Search v2 CLI examples:

```sh
cargo run --manifest-path TGT/engine/Cargo.toml --release --features cli --bin tgt_train -- gen --out $env:TEMP\teacher.bin --games 220 --players 4 --sims 64 --seed 1500 --threads 16 --net TGT/engine/weights/best_4p.bin --alpha 0.85
.venv\Scripts\python.exe TGT/engine/train/train_torch.py --replay $env:TEMP\teacher.bin --init TGT/engine/weights/best_4p.bin --expand-init --policy-hidden 128 --value-hidden 128 --out $env:TEMP\cand.bin --epochs 7 --batch 256 --lr 0.0008 --search-value-mix 0.25 --anchor 0.05 --device auto
.\TGT\engine\target\release\tgt_train.exe ladder --players 4 --games 60 --seed 3000 --threads 16 --a search:64 --b search:64 --net $env:TEMP\cand.bin --alpha 0.85 --net-b TGT/engine/weights/best_4p.bin --alpha-b 0.85
```

`gen` records every legal root action with its visit probability, features,
search value and final terminal value target. `train_torch.py` blends
`search_value` into value targets (`--search-value-mix`, default 0.25) and trains
the separate policy/value branches on GPU. `iterate.py --trainer torch` runs the
AlphaZero-style loop with an annealing alpha schedule (`0.5,0.75,0.9,1.0`) and
priority-weighted paired gates (4p > 5p > 3p > 2p, guard counts 4 and 5). Only
candidates with paired wins are promoted. The final v3 lineup (`best.bin` shared
2p, `best_3p.bin`, `best_4p.bin`, `best_5p.bin`) was promoted on paired gates at
64 sims over seeds 3000 and 4000 (all positive, 0 errors); its seed-3000
heuristic gate at 64 sims/120 games per count was 2p 76.7%/+8.36, 3p 79.2%/+11.47,
4p 85.8%/+11.75, 5p 80.8%/+15.11 (priority mean 82.07% wins / +12.36 edge).
See `TGT/engine/weights/benchmark.json` and `AI_TRAINING.md` for full results.

Local 16-thread throughput (after compact actions, shared geometry caches, bitmask
visited sets and persistent O(1) history pushes):

- uniform-legal `rollout` (512 games, 2p/4p mixed): ~820 games/sec (~223k actions/sec)
- heuristic-vs-heuristic `ladder` self-play: ~294 games/sec 2p, ~184 games/sec 4p
- `gen --sims 64` (priority-weighted 4p/4p/4p/4p/5p/5p/5p/3p/3p/2p mix): ~4.2 games/sec, ~810 replay samples/sec; 4p-only / 5p-only 64-sim teacher shards ~3.4 / ~2.75 games/sec
- 3p-only 64-sim teacher shard: ~4.2 games/sec (~730 samples/sec)
- `ladder` candidate search:64 vs heuristic (seed 3000, 120 games/count): 2p 9.5 games/sec, 3p 9.8, 4p 9.5, 5p 8.5 (16 threads)
- paired net-vs-net search:64 gates (both sides search): 2p ~5.9 games/sec, 3p ~4.7, 4p ~3.6, 5p ~2.6

Remaining rollout time is dominated by legal-move generation (raise feasibility and
range/hub geometry); the geometry caches are what lifted heuristic self-play from
~22/13 games/sec (2p/4p) to the numbers above.

## Known limits

- Temporary test app; old TGZ saved games are not imported.
- No chat, notes, votes, kickout/flexi-time, rewind, stats or notifications; the
  copied UI keeps those visual controls, but the unsupported endpoints are stubbed.
- AI is PUCT MCTS search v2 (64 simulations per decision in one shared browser
  Wasm tree with a persistent session). The default checkpoint line-up uses
  `TGT/engine/weights/best.bin` for 2p/fallback and optional per-count overrides
  `best_3p.bin`, `best_4p.bin`, `best_5p.bin`; all current files are branched
  TGTN v3 networks used at `AI_ALPHA = 0.85`. Search keeps every legal action
  available with no candidate cap, uses progressive widening and iterative
  deepening, a transposition table/leaf cache and subtree reuse; pricing keeps
  its dedicated network branch blended with the price-aware heuristic, and an
  engine/stall guard avoids no-op loops. Locally, run `TGT\Compile_Wasm.cmd`
  before playing against bots so `TGT/static/TGT/ai/` is rebuilt with the
  current Wasm and weights.
- `WATERTOLL` god id 99 is not selectable by any create-page setup option and is not
  implemented.
- Finished legacy TGZ saves are not imported into TGT. They store compressed legacy
  arrays/history rather than canonical TGT action logs, so they are useful for
  statistics sanity checks or a future legacy converter, not bootstrap training data.
