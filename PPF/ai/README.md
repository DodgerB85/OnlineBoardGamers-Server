# AI seats in Pax Pamir

Tick "Play against the Pax Pamir AI" when creating a game. The creator plays
one seat and `PPFAI`… users take the others (`GamePlayer.is_ai`). The game
starts at once and stays out of stats.

AI seats play while a human in the game, or a game admin, has it open in a
browser. A Web Worker runs the engine and the policy net in WebAssembly
(`Ai` in `PPF/engine/src/wasm.rs`): 800 simulations of the search, sampling the
cards the AI seat cannot see. If nobody has the game open, the AI's turn waits.

The browser fetches the saved game (`aiPosition`), searches, and submits
`aiMove`. Django checks the user, `latestUpdate`, rules version and the seat
under the game mutex, then applies the move through the Rust rules engine like
any other. A stale submission is ignored and the page reloads the position.

The AI never gives rupees to another player (the Gifts rupee transfer, E10.4):
it cannot make deals, so a transfer only ever funds a rival. Gift cubes are
unaffected, and so are human players. The engine flag is `State::ai_rules`,
set for search and the browser AI.

"Aggressive" on the create page (`aiAggressive` in `startingOptions`, AI games
only) makes the search also value pulling the leader back, not just its own
chance to win: `State::standing` at weight `search::AGGRESSIVE`. Same net, about 1%
slower. See "Aggressive AI" in `PPF/engine/README.md`.

Known limits:
- `aiPosition` sends the full record, deck order included, to the browser
  playing the AI. The search only uses what the AI seat can see, but a curious
  player could read it. Fix: send a per-seat projection once the engine can
  rebuild a search state from one.
- A player can submit any legal move for the AI; the server checks legality,
  not that the move came from the shipped net.

## Assets

`PPF/static/PPF/ai/`: `ppf_ai.mjs` and `ppf_ai_bg.wasm` come from
`tools/build_ppf_engine.sh` (Docker, pinned toolchain; never build them by hand).
`best.bin` is a policy net. To ship a new net, replace `best.bin`.
`best.bin` is not committed. Run `sh tools/fetch_ai_nets.sh` after cloning or
pulling to download it from the private nets repo (needs access). Without it
the rest of the game runs normally; PPF AI seats fail.

Speed in Node, one core, mid-game: about 1 ms a simulation at any player
count (50 sims 0.05 s, 400 sims 0.4 s, 1600 sims 1.5 s per decision).
