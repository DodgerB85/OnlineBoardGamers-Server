# AI seats in Land Between Rivers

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
(`LBR/engine/lbr-web`). An eligible browser fetches only the current bot's hand
when it starts a search. Live table responses and replays omit bot hands.
A stale submission reloads the position. A rejected
action cannot change it.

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

The weights are the donor's `runs/<map>/best.bin` files trained by the per-map
pipeline in `LBR/engine` at commit `cf81336`. They use the donor's 243-input
feature format. The game and models are first-party. The engine and its
`minimax-local` crate are MIT-licensed (`LBR/engine/LICENSE`).

## Rebuilding the policy

Run this from `LBR/engine`, using the engine source that includes the `wasm`
feature and `src/lbr_wasm.rs`.

```sh
RUSTFLAGS="-C target-feature=+simd128" wasm-pack build \
  --target web --out-dir /tmp/lbr-policy-wasm --release --no-opt --features wasm
cp /tmp/lbr-policy-wasm/tne.js <OBG>/LBR/static/LBR/ai/lbr_policy.mjs
cp /tmp/lbr-policy-wasm/tne_bg.wasm <OBG>/LBR/static/LBR/ai/lbr_policy_bg.wasm
```

Open an LBR game with AI seats to verify worker loading and turn handoff.
Run `node LBR/ai/smoke.mjs` to exercise the shipped policy on the supported
maps. The server side needs no Node process: the donor engine behind `LBR/engine/lbr-web` validates proposals.

## Migrating from the Node rules step

Deploy the new `LBR/lbr_rules.so`, the Wasm engine and the Vue build together.
The old native binary and `LBR_AI_URL` / `LBR_AI_BIN` settings were already
gone. `LBR_AI_NODE` and `LBR_AI_STEP_TIMEOUT` are no longer used and can be
removed from the environment. Positions saved by the old client-side rules are
not migrated; deploy the new rules version and start new games.
