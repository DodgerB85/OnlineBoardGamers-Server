# AI seats in Land Between Rivers

AI seats play when a human participant or game admin has the live game visible in a browser.
The creator can also run an all-AI game. Leaving the game closes its search
workers. If nobody eligible has the game open, the turn waits.

The browser runs the donor policy from [Tigris](https://github.com/MihaiAnca13/tigris)
in WebAssembly. It loads the weights for the current board and splits the
2,000-simulation budget across four possible hidden-hand deals. Up to four
Web Workers search those deals using separate memories and return their
results to the existing Rust merge. Standard Web Worker messaging works with
the site's current headers.

The browser submits a proposed AI action and the position's `latestUpdate`.
Django checks the logged-in user, version and seat under the game mutex.
`lbr_step.mjs` applies the action to the saved position using `LBRrules.js`.
This retains turn coordination, notifications, rewind and end-game cleanup.
A stale submission reloads the position. A rejected action cannot change it.

A participating browser can choose which legal action to submit for the AI.
The server verifies legality and game version, and cannot confirm the action
came from the shipped model. The application sends the same board state it
already provides to the game page.

## Assets and settings

Django serves the Wasm module, its JavaScript bindings and the four model files
from `LBR/static/LBR/ai/`. Run the usual LBR Vue build and Django static
collection when deploying. The host needs Node.js for the rules step.
`LBR_AI_NODE` and `LBR_AI_STEP_TIMEOUT` configure that call. `LBR_AI_SIMS`
(default `2000`) and `LBR_AI_ALPHA` (default `0.7`) configure the browser
policy.

The weights are the donor's `runs/<map>/best.bin` files trained by the per-map
pipeline at Tigris commit `cf81336`. They use the donor's 243-input feature
format. The game and models are first-party. The engine includes the MIT-licensed
`minimax-local` crate.

## Rebuilding the policy

Run this from the Tigris checkout's `tigris-and-euphrates/` directory, using
the engine source that includes the `wasm` feature and `src/lbr_wasm.rs`.

```sh
RUSTFLAGS="-C target-feature=+simd128" wasm-pack build \
  --target web --out-dir /tmp/lbr-policy-wasm --release --no-opt --features wasm
cp /tmp/lbr-policy-wasm/tne.js <OBG>/LBR/static/LBR/ai/tne.mjs
cp /tmp/lbr-policy-wasm/tne_bg.wasm <OBG>/LBR/static/LBR/ai/
```

Open an LBR game with AI seats to verify worker loading and turn handoff.
Run `node LBR/ai/smoke.mjs` to exercise the shipped policy on the supported
maps, and `node --test LBR/ai/lbr_step.test.mjs` to check proposal validation.

## Migrating from the server policy

Deploy the browser assets and the updated Django code together. Retire queued
`LBR.ai_worker.play_ai_turn` tasks from the previous release before restarting
the worker. The old native binary and `LBR_AI_URL` / `LBR_AI_BIN` settings
have been removed. Existing seat and game data need no migration.
