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
  - `search.rs` deterministic multi-player PUCT search used by the browser policy; optional net policy/value blending via `alpha`
  - `features.rs` versioned 655-float state encoder from the acting seat's viewpoint
  - `action_codec.rs` factorised 31-kind / 715-parameter action slot encoder
  - `nn.rs` pure-Rust MLP policy/value net (`655 -> 192 -> 96 -> 697 + 5` values plus a `655 -> 32 -> 20` pricing branch, 235,972 params) and `TGTN` v2 weight format
  - `replay.rs` `TGTR` binary replay shard reader/writer (features, root visit targets, search value, centered terminal value targets)
  - `train/train.py` pure-numpy trainer/export/check; `train/iterate.py` self-play -> train -> fixed-seed ladder loop; only numpy is required
  - `src/bin/tgt_train.rs` headless rollout/self-play/ladder/inference CLI (`--features cli`)
  - `wasm.rs` browser Wasm policy bindings (`TgtPolicy`: `plan`, `search_split`, `combine`, `load_weights`)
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
  `tgt_weights.bin` into each worker, then submit `aiMove`. If weights are absent
  or rejected, the policy automatically falls back to the heuristic search path.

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

End-to-end self-play -> train -> gate (pure numpy, `.venv` only needs `numpy`):

```sh
cd TGT/engine
cargo build --release --features cli --bin tgt_train
.\target\release\tgt_train.exe gen --out $env:TEMP\tgt.bin --games 240 --players 2,4 --sims 16 --seed 900 --threads 16
..\..\.venv\Scripts\python.exe train\train.py --replay $env:TEMP\tgt.bin --out weights\best.bin --epochs 4 --batch 256 --lr 0.002 --seed 900
.\target\release\tgt_train.exe ladder --players 2,4 --games 80 --seed 3000 --threads 16 --a search:16 --b heuristic --net weights\best.bin --alpha 0.85
```

`gen` records each decision's feature vector, the searched root candidates/visit
distribution, the search value and later the terminal value target (centered rank
plus overshoot margin, actor-relative). Early self-play decisions are sampled from
the visit distribution (`--temp`, `--temp-actions`) for game diversity; final
targets remain the visit distribution. `train.py` trains the MLP with Adam on those
shards (`--init` warm-starts, `--max-samples` uniformly subsamples all shards,
`--patience` restores the best validation epoch); `--check` self-tests the
format/trainer, and `infer` prints Rust forward-pass values/logits for parity checks.

For a long run use the loop harness, which accumulates replay shards, warms from
`best.bin`, ramps net blending (`--alpha-schedule 0,0.35,0.7,0.85`) and only promotes
a candidate when a fixed-seed, paired `search:N` net-vs-previous-best gate clears
`--min-gain`. Promotion is priority-weighted by player count
(`--gate-weights 4:4,5:3,3:2,2:1` by default, 4p most important); use
`--gen-players 4,4,4,4,5,5,5,3,3,2` to weight self-play generation similarly.
`train_torch.py` is an optional PyTorch/CUDA trainer exporting the same `TGTN` v2
file. The gate and browser use the same `--gate-alpha` (default 0.85) net blend;
keeping a 15% heuristic floor in priors and leaf values avoids early pure-net
pass loops while the value head is still weak
(raise toward 1.0 later once self-play at that blend stays stable). It also logs a
heuristic-bot gate for absolute progress (`gate`/`net_gate` in `log.jsonl`):

```sh
..\..\.venv\Scripts\python.exe train\iterate.py --run runs\az1 --iters 8 \
  --games 1000 --sims 32 --players 2,3,4,5 --threads 16 --epochs 6 \
  --gen-players 4,4,4,4,5,5,5,3,3,2 \
  --train-samples 300000 --window-shards 8 --temp 1.0 --temp-actions 24 \
  --gate-games 100
```

Every run directory keeps `data/it*.bin`, candidate checkpoints, `best.bin`,
`best.json` and `log.jsonl`. For a 2-player/4-player long run, use
`--players 2,4`; add 3/5-player counts as throughput allows. To train a strong
LBR-style agent: scale `--games` and `--iters` substantially (millions of
decisions), raise `--sims` as the net improves (32 â†’ 64 â†’ 128), keep the gate
fixed-seed and independent, and retrain from scratch if `FEATURE_VERSION`, the
action schema or the net shape changes. Legacy finished TGZ games are not used for
bootstrap training (see Known limits); generate TGT replays with `gen` in canonical
format.

Local 16-thread throughput (after compact actions, shared geometry caches, bitmask
visited sets and persistent O(1) history pushes):

- uniform-legal `rollout` (512 games, 2p/4p mixed): ~820 games/sec (~223k actions/sec)
- heuristic-vs-heuristic `ladder` self-play: ~294 games/sec 2p, ~184 games/sec 4p
- `gen --sims 16` (2p/4p mixed): ~30 games/sec, ~3.7k replay samples/sec
- starter 240-game/4-epoch net vs heuristic (80 games each, fixed seed, `--alpha 1.0`):
  2p 52.5% wins, score edge +4.28; 4p 65.0% wins, +8.92 score edge
- pilot 2 net (iterations 0-2, 600 games/iter, `--gate-alpha 0.85`): heuristic gate
  82-84% wins 2p / 81-83% 4p, score edges +9.4 to +10.7 (2p) and +15.4 to +16.4 (4p)
- az1 run (two 8-iteration blocks, 1,200 games/iter, 32 sims): block 1 (2p/4p)
  promoted through iteration 7; block 2 added 3p/5p, 200-game gates, root prior
  floor and forced-build fixes, promoting iterations 10 (+0.61) and 12 (+0.75).
  Final shipped best is iteration 12: fresh seed-7000 net-vs-iter7 check 68% / +2.80
  (2p), 59% / +5.11 (3p), 36% / +1.29 (4p), 33% / -0.02 (5p); seed-8000 heuristic
  check 75% / +10.20, 76% / +12.81, 82% / +14.39, 87% / +16.91 across 2/3/4/5p

Remaining rollout time is dominated by legal-move generation (raise feasibility and
range/hub geometry); the geometry caches are what lifted heuristic self-play from
~22/13 games/sec (2p/4p) to the numbers above.

## Known limits

- Temporary test app; old TGZ saved games are not imported.
- No chat, notes, votes, kickout/flexi-time, rewind, stats or notifications; the
  copied UI keeps those visual controls, but the unsupported endpoints are stubbed.
- AI is heuristic-guided PUCT search (64 simulations per decision, split across up
  to 4 browser Wasm workers). It blends a trained MLP policy/value net at
  `AI_ALPHA = 0.85` (weights from `TGT/engine/weights/best.bin` are built into the
  static AI assets; optional `weights/best_<N>p.bin` checkpoints are selected
  per player count — currently `best_3p.bin`, `best_4p.bin` and `best_5p.bin`
  override the shared model) and falls back to heuristic priors/values when no weights are
  present. Heuristic search ranks root candidates by heuristic priors (top 12
  searched), uses a deterministic planner for multi-step raises, scores legal
  1/2/3 craftsman prices with a dedicated net pricing branch blended with a
  market/endgame price heuristic (cheap prices to attract buyers, higher prices
  to block when opponents threaten to finish, with secondary goods more
  elastic; the heuristic is used alone when no weights are loaded), and filters
  uncompletable raise/build openings so the bot cannot cancel-loop. On
  fixed-seed local benchmarks (16 sims per worker, vs the heuristic bot) the
  heuristic search won 27/40 2-player games (avg score 33.0 vs 22.2), 13/32
  4-player games (27.3 vs 24.2) and 7/20 5-player games (24.6 vs 22.4); full
  games completed for 2-5
  players across seeds 42, 5, 9 and 11. Locally, run `TGT\Compile_Wasm.cmd`
  before playing against bots so `TGT/static/TGT/ai/` exists.
- `WATERTOLL` god id 99 is not selectable by any create-page setup option and is not
  implemented.
- Finished legacy TGZ saves are not imported into TGT. They store compressed legacy
  arrays/history rather than canonical TGT action logs, so they are useful for
  statistics sanity checks or a future legacy converter, not bootstrap training data.
