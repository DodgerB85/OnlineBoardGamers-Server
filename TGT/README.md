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
  - `search.rs` simple BOB-style PUCT: persistent tree re-rooted to the played child between moves (reset on state/net mismatch), all legal actions, network priors/leaf values, heuristic fallback only without weights, optional Dirichlet root noise and time budget; one real horizon simulation per decision completes pending decisions, crosses `end_turn`, and is backed up through the tree within the sim budget; single-choice decisions return directly without calling the net or running simulations; an exact-state cycle breaker replaces an action only when it returns to the exact already-seen state, and a last-resort consecutive-board-repeat breaker (>80 unchanged board keys) picks an unseen progress action, bid pass, or pending confirm/exit/end-turn
  - `features.rs` frozen legacy v1 encoder (655 floats, kept for old checkpoints); `features_v2.rs` frozen v2 graph observation; `features_v3.rs` current observation: actor-relative seats without the random colour one-hot, exact ordered bid history, history-derived Elegua/raise state, pending-cancel snapshot summary, legal new-monument site counts, per-cell legal-site/range-distance geometry, and 34 features per non-OOB square
  - `action_codec.rs` factorised 31-kind / 715-parameter action slot encoder
  - `graph_net.rs` + `nn.rs`: pure-Rust `TGTN` network; current v6 graph net (shared value/policy torso, per-square encoder + neighbour message passing, pooled mean/max/global -> shared torso 128, factorised 715 logits + low-rank kind/tile square-token term, 5-seat masked-softmax value logits), while v5 graph files and legacy v1-v4 MLPs still load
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
committed. The Wasm build works without them: any missing
`TGT/engine/weights/best_<N>p.bin` is skipped, and that count uses the
heuristic path. To install the neural checkpoints, run
`sh tools/fetch_ai_nets.sh` (needs access to the private nets repo); existing
`TGT/engine/weights/best_<N>p.bin` files are copied to
`TGT/static/TGT/ai/tgt_weights_<N>p.bin`. There is no shared fallback weight
file.

Or run the Vite dev server from `TGT/vueTGT` (`npm run dev`, port 3007) with
`TGT_USE_SOURCE_CODE=True` in the environment.

Tests:

```sh
cargo test --manifest-path TGT/engine/Cargo.toml
.venv/Scripts/python.exe manage.py test tests.test_tgt --noinput
```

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
  `TGT/static/TGT/ai/` is rebuilt with the current Wasm and any local weights.
- `WATERTOLL` god id 99 is not selectable by any create-page setup option and is not
  implemented.
- Finished legacy TGZ saves are not imported into TGT. They store compressed legacy
  arrays/history rather than canonical TGT action logs, so they are useful for
  statistics sanity checks or a future legacy converter, not a data source.
