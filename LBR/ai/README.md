# AI seats in Land Between Rivers

The trained policy only plays AI seats created at game creation (`GamePlayer.is_ai`).
A kicked or resigned seat is a separate pass-only bot: the browser submits its
default pass action without loading this policy, and Django verifies it.

AI seats play when a human participant or game admin has the live game visible
in a browser. The creator can also run an all-AI game. Leaving the game closes
its search workers. If nobody eligible has the game open, the turn waits.

The browser runs the donor policy from `LBR/engine` in WebAssembly. It loads the weights for the current board and splits the
2,000-simulation budget across four possible hidden-hand deals. Up to four
Web Workers search those deals using separate memories and return their
results to the existing Rust merge. Standard Web Worker messaging works with
the site's current headers.

The browser submits a proposed AI action and the position's `latestUpdate`.
Django checks the logged-in user, version and seat under the game mutex, then
applies the action to the saved position with the Rust rules engine
(`LBR/engine/lbr-web`). An eligible browser fetches the full private position
when it starts a search, because the policy's search and network need the real
hands and bag. LBR AI games are solo, so a player inspecting that data to cheat
in their own game is accepted; live table responses and replays still omit bot
hands. A stale submission reloads the position. A rejected action cannot change
it.

A participating browser can choose which legal action to submit for the AI.
The server verifies legality and game version, and cannot confirm the action
came from the shipped model. The application sends the same board state it
already provides to the game page.

## Assets and settings

Django serves the policy Wasm module, its JavaScript bindings and the four
model files from `LBR/static/LBR/ai/`. The rules engine is served from
`LBR/static/LBR/engine/`. Run the usual LBR Vue build and Django static
collection when deploying. `LBR_AI_SIMS` (default `2000`) and `LBR_AI_ALPHA`
(default `0.7`) configure the browser policy.

The create page sets the AI's difficulty, stored in `startingOptions`:
`ai:easy` (500 simulations) or `ai:hard` (`LBR_AI_SIMS`,
also used by games created before the option existed). Two optional handicaps
ride beside the state in each policy request. `aiWeaker` draws the move in
proportion to its search visits among the top three moves within 0.05 of the
best mean per-deal evaluation. Only moves with at least 5% of one deal's
simulations overall, and sufficient exploration in at least two deals, qualify.
A clearly better move is always taken; second and third choices are never forced.
`aiForget` redeals the hidden tiles in the starting colour mix, so the search
stops counting which tiles have left the bag.

The default net, `best.bin`, is the engine's `runs/best.bin` at the pinned
submodule tag (the 5-factor policy with the `score` term). The three per-map
nets are the donor's `runs/<map>/best.bin` files trained at engine commit
`cf81336`, in the older 4-factor format, which the current policy still loads.
The game and models are first-party. The engine and its `minimax-local` crate
are MIT-licensed (`LBR/engine/LICENSE`). The four model files under
`LBR/static/LBR/ai/` are not committed; run `sh tools/fetch_ai_nets.sh` after
cloning or pulling to download them from the private nets repo (needs access).
Without them the rest of the game runs normally; LBR AI seats fail.

## Rebuilding the policy

Never copy engine builds by hand. After moving the `LBR/engine` submodule, run
`tools/build_lbr_engine.sh`: it builds the rules Wasm, the policy Wasm and the
default net in Docker with the engine's pinned toolchain and writes them here.
Commit the result; the `LBR engine` CI workflow fails while the committed copies
differ from a fresh build. The production image always uses fresh builds.

Open an LBR game with AI seats to verify worker loading and turn handoff.
Run `node LBR/ai/smoke.mjs` to exercise the shipped policy on the supported
maps, alternating normal and Impulsive decisions. The server side needs no
Node process: the donor engine behind `LBR/engine/lbr-web` validates proposals.

## Migrating from the Node rules step

Deploy the new `LBR/lbr_rules.so`, the Wasm engine and the Vue build together.
The old native binary and `LBR_AI_URL` / `LBR_AI_BIN` settings were already
gone. `LBR_AI_NODE` and `LBR_AI_STEP_TIMEOUT` are no longer used and can be
removed from the environment. Positions saved by the old client-side rules are
not migrated; deploy the new rules version and start new games.
