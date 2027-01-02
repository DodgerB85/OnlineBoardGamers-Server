# Adding a game with a Rust backend

Use one Rust rules crate with a native Django binding and a WASM build. LBR is the first released Rust example; PPF and JCS follow it. Use the released FCM game as the reference for positional saves and rewind points, and RNB for compact history and history-rebuilt replay (FCM's split history timestamps are legacy). See LBR's [Django binding](../LBR/rules_engine.py), [turn views](../LBR/views.py), and [browser rules](../LBR/vueLBR/src/js/LBRrules.js). Django owns identity, authorization, saves, and notifications. Keep move highlighting, previews, and casual AI search in the browser.

- **Commit choices.** Accept a batch of actions with a position version, rules version, and retry ID. Resolve the acting seat from the saved game. Apply the batch under the game mutex, save the resulting state in one transaction, and notify after saving.
- **Commit before showing a draw.** The server owns the seed and draws. Keep the seed, bag composition, and draw log private. End a batch on a draw or a handoff, enforce that boundary on the server, and reject rewind across a hidden reveal. Retries must preserve a committed draw. The engine knows nothing of Undo or End turn: those live in the client, which keeps the player's choices and submits them as one batch on End turn. The engine only applies a batch and reports a boundary (handoff, reveal, game end); a preview past a handoff may return its view, a preview past a reveal must not. Practice games (one human, every seat visible) may rewind past reveals.
- **Project every response.** Derive a view for the authenticated viewer. Keep human hands private through reload, replay, and after the game ends. A practice copy must preserve the source game's visibility. LBR allows copying an active practice game owned by the requester. Use per-seat storage such as `GamePlayer.moveDataJSON` where appropriate. LBR stores the canonical position together on the server.
- **Give the bot only what it needs.** Fetch the current bot's position on demand, scoped to the current version and an eligible browser. Give it public information plus its own hand. Keep that hand out of normal responses, the UI, and replay. A seat becoming a bot cannot expose its earlier human hands.
  - Accepted exception: LBR's browser policy fetches the full position (hands, bag, seed/RNG) during AI turns. LBR AI games are solo (one human plus AI seats); inspecting that data to cheat in a solo game is accepted. Normal page/data/replay responses still project per viewer. See `SECURITY.md`.
- **Keep option order deterministic.** Legal options must come out in a fixed order: no `HashMap`/`HashSet` iteration in move generation. The client relies on order for stable buttons, and replay relies on it to reproduce games.
- **Expose randomness and automatic steps in the view.** Record each check (dice, target, outcome) where the binding can return it. Give each history row the rolls it caused and a summary of any automatic phases it ran through (changes in money, score and tracks, events drawn, offices vacated). Diff the state before and after when the engine keeps no log. Mark where the latest action's log starts, so the view can return only that action's rolls and notes. Tag each roll with what it was for. History rows carry the few fields of the position before them that their labels need (decision context, dial, vote), so the history panel never loads the full replay.
- **Rules fixes break saved games.** Replaying an old log under changed rules can fail mid-game ("not your decision"). Before launch, throwaway test games can be deleted. After launch, store the rules version in each game, and on a mismatch show a clear message (or replay under the old rules) instead of a server error.
- **Preserve the game lifecycle.** Test resignation and kickout with multiple humans remaining, a solo-AI game, and the last-player finish. A departure finish counts active human seats, not AI seats: with no human left the game ends with the engine standings ranking the remaining AI seats so a finished game still has a winner. Verify native/WASM parity, stale and illegal actions, first-action swap and retry, rewind, and visibility on each response and copy path. Keep replay payloads small and measure peak CPU and database reads and writes before launch.

## Deliberate differences from ADDING_A_NEW_GAME

A Rust backend keeps the canonical position on the server and projects it per
viewer, so these client-owned rules from
[ADDING_A_NEW_GAME.md](ADDING_A_NEW_GAME.md) do not apply. The released server-engine example is LBR:

- **History rows** use the compact `[event, playerIndex, secondsSincePrevious, params]`
  shape, with numeric event codes and positional params (`LBR/history.py` and
  `LBR/vueLBR/src/js/LBRhistory.js`; keep the two codecs and
  `LBR/LBRconstants.py` in step). The Rust adapter keeps its older keyed-row
  shape internally, and `rules_engine.py` / `LBRrules.js` translate at the
  boundary. Server-appended rows (`append_history_event` in `LBR/views.py`) are
  written compact; redaction still strips hidden `h`/`d` fields from
  projections. Keep a test that loads a server-appended row.
- **Hidden-state tiers** (`Game.serverData` / `GamePlayer.hiddenData`), the
  final-reveal request and hidden-blob save permissions: the client never holds
  or sends the hidden position, so there is nothing to split or permit.
  Responses still need `Cache-Control: private, no-store` (`@never_cache`).
- **Compact client export** (`rf.EXPORT_*`, setup recipe, positional `gameData`):
  the engine deals and stores the position; the client only receives
  projections. FCM is the released reference for the compact positional save
  shape and flat compressed rewind points; RNB is the reference for compact
  history rows and history-rebuilt replay. LBR is
  the server-engine example: it encodes its persisted position as a gzip+base64
  versioned positional tuple at the storage boundary, and stores rewind points
  as a flat array of those compressed strings. The engine's in-memory JSON view
  is expanded from / packed to that tuple by `LBR/rules_engine.py`; it is never
  the persisted shape. LBR discarded its pre-release formats; future changes
  must preserve its published format. See the persistence lesson below.

- **Replay data** (client rebuild from history, `RNBreplay.js`): the browser
  has neither the engine nor the hidden state, so the engine rebuilds instead.
  Expose an engine `replay(...)` that returns every position, projected for the
  viewer, in one pass; serve it from one POST endpoint; the client keeps the
  live game aside and steps through those positions locally, with no page load
  per step. For a released client-owned reference, RNB rebuilds positions from
  compact history in `RNBreplay.js`. For a server-owned engine, LBR is the
  example: `LBR/gameplay.py::replay_data`, `LBRreplayData` and
  `vueLBR/src/js/LBRreplay.js`. Decorate large JSON/HTML
  endpoints (`show`, `data`, `replay`, turn responses) with `@gzip_page`; the
  browser decompresses transparently and a replay response at 31 frames drops
  from ~165 KB of response bytes to ~2.3 KB on the wire.

Everything else in that guide (page shell, chat, history panel, replay UI,
Rocket Loader attributes) applies unchanged.

### Persistence from the first save/load implementation

Define the compact persisted schema **before implementing the first save/load
path** and implement it fully then. This is required from the beginning, not a
later optimization or release task. Audit each saved field: canonical state,
necessary history or essential metadata only. Compact nested records and
history params as well as the outer tuple. Reconstruct derived values, seeded
opening data and reproducible bookkeeping at consumer boundaries, adapting
replay/display consumers rather than persisting redundant data for them.

Include exact stored-shape and forbidden-field tests, independent reconstruction
checks, deterministic dump/round-trip tests and a side-by-side decoded payload
example in the first persistence implementation. Verify timestamps, turn numbers,
replay-frame alignment, final standings and hidden-information boundaries when
removing fields/events. Keep rewind points bounded and flat, and compress large
HTTP responses. Released games keep
readers for their published shapes; alpha and beta games reset old saves instead
(see the compatibility policy in
[ADDING_A_NEW_GAME.md](ADDING_A_NEW_GAME.md#game-stage-and-backwards-compatibility)).

**Released references:**

- **FCM** is the released reference for the persisted positional shape:
  `gameData` is gzip+base64 of a positional tuple (about 13 baseline slots in a
  standard mid-game save, with optional module slots placed by their feature
  block and game-over saves omitting turn-only/context slots), with
  sparse/default trimming, shape detection on import, flat compressed rewind
  points and client-side replay. Do **not** copy FCM's history storage: it uses
  the legacy split shape (`[tRef, [player, event, params], ...]` plus a parallel
  timestamp-delta array), which this project is moving away from.
- **RNB** is the released reference for compact history and replay:
  oldest-first rows `[event, seatIndex, deltaSeconds, params]` with numeric
  event codes, and `RNBreplay.js` rebuilding each position from history.
- **LBR** is the released server-engine storage-boundary example
  (`LBR/rules_engine.py`, `LBR/history.py`, `LBR/gameplay.py`, `LBR/views.py`);
  do not use it as the general UI or history donor. Its earlier full-JSON and
  string-keyed passes are kept below as cautionary examples.

#### LBR persistence comparison

These are historical intermediate formats and the released result. The released
design is the required starting standard for a new game's first persistence
implementation; these steps are not an implementation plan to repeat.

The client-owned game guide had concrete export constants, a positional tuple
and round-trip tests; the server-engine guide only said "store compactly" and
pointed at LBR — unreleased, and then gzipping its full in-memory engine JSON —
as "the reference". So the only worked example demonstrated compression:
fixed 176-slot board arrays, a duplicate `replay` action log and hidden draw
params all survived inside the gzip payload, and every rewind point copied the
whole expanded object. Its tests only asserted `len(stored) < len(plain_json)`,
which passes even when nothing is compact. Treat "compressed" (gzip envelope)
and "compact" (small persisted shape) as separate requirements: a gzip of a
full engine object is still full-size decoded, copied into every rewind point,
and sent across the wire and replay responses. Keep the engine/client model
readable; put the compact codec at the storage boundary (`rules_engine.dump` /
`load`), and measure four things separately: stored DB chars, decoded stored
payload chars, runtime expanded state, and transfer/replay response bytes.

The December 30 compaction (`8a1871b1d`) fixed those problems, but stopped at a
30-slot tuple whose nested values were only partly compact. Its guide explicitly
retained refresh rows for turn numbering and initial hands for native replay.
The December 31 change (`efa4fce2b`) hid refresh rows in the UI without removing
them from saves. Roger's January 1 commits (`d2dd96794`, `dd3412ac4`) compacted
nested values and changed consumers to reconstruct the redundant data. The
release commit (`73872d100`) removed the unused `followUp` slot and redundant
start-row seat count, shortened retry receipts, and marked LBR released. The
intermediate schema and tests accepted remaining redundancy; a round trip and
size reduction did not establish that each saved field was necessary.

| Area | Intermediate implementation after `8a1871b1d` / `efa4fce2b` | Released implementation; required design from the outset |
| --- | --- | --- |
| Save schema | Storage version 1, 30 slots | Storage version 3, 25 slots |
| Sparse tiles | `[[143,1],[144,2]]` | `[1145,1154]`: `cell*8 + tileCode` |
| Sparse leaders | `[[107,"K",2]]` | `[1726]`: `cell*16 + colourIndex*4 + seat` |
| Enums / nested records | Map and monument strings; keyed pending/conflict objects | Numeric codes, masks and positional records |
| Green tile at cell 7 causing war | `[16,0,0,[2,7,1]]` | `[16,0,0,121]`: position, colour and conflict flags packed together |
| Swap params (RGBK) | `[1,0,1,0]` | `65537`: four counts packed into one integer |
| Refresh history | Stored `[1,-1,delta]`, later hidden in UI | Omitted; turns derived from action/follow-up boundaries |
| Opening history | Seat count and initial hands | `[0,-1,0]`; native replay receives hands regenerated from the seed |
| Derived state | Stored `bagCount`, `gameOver`, `standings`, `startPlayer` | Reconstructed from canonical state, history and seat records |
| Unused `followUp` | Occupies a save slot | Omitted |
| Retry receipt | Full action ID | Fixed 16-character digest |
| Authorized storage-debug output | Expanded runtime state from `load()` | Actual stored tuple and history slot |

Keep the first implementation's tests specific enough to reject the intermediate
column: check nested records and permitted strings, forbidden derived fields and
events, and independent reconstruction of engine actions and seeded opening data.
Document each packing's codes and bounds; preserve published meanings once released.

**Server-engine shape** (`STORAGE_VERSION = 3`, 25 positional slots;
`HISTORY_SLOT = 20`; see
`_pack`/`_unpack` in `LBR/rules_engine.py` for the exact codec):

```python
# [version, v, numSeats, map, finishRound,
#  tiles_sparse, leaders_sparse, treasures_idx, catastrophes_idx, unification,
#  monuments, availableMonuments, players_compact, bag, activeSeat,
#  actionsUsed, turnNumber, pending, war, revolt,
#  history, displayNames, lastActionID, seed, rng]
#
# All enums are numeric indexes; default/absent optional records are 0.
#   map:                 index in MAP_NAMES
#   tiles:               [cell*8 + tileCode] only for non-zero cells
#   leaders:             [cell*16 + colourIndex*4 + seat]
#   treasures/catastrophes: [true cell indexes, ...]
#   monuments:           [cell*6 + monumentTypeIndex]
#   availableMonuments:  bitmask in STORAGE_MONUMENTS order
#   players:             [[hand RGBK, score RGBK, treasures, catastrophes,
#                          leaders RGBK (-1 off board)], ...]
#   bag:                 [R,B,G,K]
#   pending:             0 or [kindCode, seat, colourCode (-1 none),
#                          keepOptions, offers [[at, [typeCode...]], ...],
#                          at (-1 none), takeCount (-1 none)]
#   war:                 0 or [at, colourCode, conflicts
#                          [[colourCode, attacker, attackerPos, defender,
#                            defenderPos, attackerSupport, defenderSupport,
#                            sentFlags], ...]]
#   revolt:              0 or one conflict tuple
#   history:             compact rows [event, seat, delta, packedParams?];
#                          single-value params are integers/bitfields
#                          (tile/leader pos+colour+conflict flags, swap RGBK
#                          bytes, support count+colour, monument pos+type,
#                          conflict colour+loser+pos, evict owner+colour+pos);
#                          over reason is folded into the over event code
#   displayNames/lastActionID: 0 when absent (displayNames keeps genuine user
#                          labels; lastActionID is a 16-character retry digest)
#
# Derived, not stored: bagCount is the sum of bag; gameOver is an over event
# in history; startPlayer is the first decision seat (else 0); final standings
# are recomputed from scores, over reason and departed-seat flags.
# No followUp slot; the start history row has no params (seat count is numSeats).
```

- **Deterministic bytes:** `dump()` gzips the compact tuple with
  `gzip.compress(raw, compresslevel=9, mtime=0)`. Without `mtime=0` the gzip
  header carries the current time, so two dumps of the same state differ after
  a second boundary. Rewind deduplication and `loadRewind` compare those
  stored strings (`rewindData[-1] != point`, `point == gameData`), so a
  non-deterministic dump can duplicate points or fail to skip a no-op rewind.
  Pin this with a test that patches the clock; also assert
  `dump(load(dump(state))) == dump(state)`.
- **Invalid compressed saves:** `safe_gzip_decompress` raises `ValueError` for
  bad headers, truncated input and oversized output (it wraps `zlib.error`), so
  base64, gzip, JSON and malformed-tuple failures all reach the same
  `EngineError` path instead of escaping as `zlib.error`/HTTP 500. Test corrupt
  compressed input and an unknown tuple version.
- **Compatibility follows the game stage:** check `<GAME>/.in-dev.txt` (alpha assumes no backwards compatibility for anything; beta is the same but tell the user clearly when saves/formats will break; released games keep readers, migrations and old fixtures — see [ADDING_A_NEW_GAME.md](ADDING_A_NEW_GAME.md#game-stage-and-backwards-compatibility)). Reset or delete alpha/beta test games when the shape changes instead of carrying readers. LBR is released: its loader rejects discarded pre-release formats and unknown versions, but future changes must support its published 25-slot version-3 format. The keyed history rows accepted by the history codec are the current Rust adapter boundary, not a stored format.
- **State:** `Game.gameData` is gzip+base64 of the compact tuple, not the
  engine view. Every server path that reads or edits it goes through
  `dump`/`load` (history append, commit/departure saves, rewind load,
  copy-to-practice, rematch display names). Admin debug payloads expose the
  compact tuple and its history slot for the browser console; the engine view is
  only expanded in memory.
- **Derive duplicated engine logs from history:** the engine's private `replay`
  action log duplicates the decision rows already in `history`. Do not persist
  it; `_engine_state` rebuilds it from compact history rows before calling the
  Rust engine (`history.replay_steps`). This also means every compact history
  codec must preserve every field needed to rebuild its action (e.g. `warOrder`
  keeps its colour parameter; `tile`/`leader` keep colour/pos, `swap` keeps its
  tiles, `monument` keeps position/type).
- **History:** rows stay `[event, seat, deltaSeconds, params]` compact arrays
  and every history row the engine can derive must stay representable. Do not
  store hidden refresh rows, refresh/swap draw arrays or opening hands:
  replay regenerates draws and the seeded deal from the saved seed, and both
  server and client derive turn numbers from the normal-action/follow-up
  sequence (`LBR/history.py::derive_turns` and its JS mirror). The server
  reinjects the seeded starting hands into the decoded adapter row only for
  the native replay call. Server-appended rows decode the state, append, and
  re-encode; never `json.dumps` a recently dumped payload.
- **Rewind:** `Game.rewindData` is a flat JSON array of compressed state
  strings, capped at 20. `rewindTempData` is one JSON-encoded point. Rewind
  still refuses to cross a hidden draw; do not keep older points there.
  In LBR every end-of-turn hand refresh can draw from the bag, so normal games
  often clear the stack each round; state that in any rewind UX or measurement.
- **Transfer and replay:** decorate `showLBRgame`, `processLBRturn`, `LBRdata`
  and `LBRreplayData` with `@gzip_page` (also keep `@never_cache` for private
  responses). The browser's fetch transparently decodes the gzip body. Raw
  replay JSON still holds one projected position per history row; if late games
  push that too high, add a compact/delta replay format next. Never add
  per-position snapshots to the persisted state.

**Historical measurements before numeric compaction, on LBR game #650 while it was unreleased (4 seats, turn 3, 31 history rows). These measure the initial correction, not Roger's released format:**

| measure | first pass (gzip full engine JSON) | intermediate 30-slot tuple |
|---|---|---|
| stored `gameData` | 1,320 chars | 592 chars |
| stored payload decoded JSON | 6,443 chars | 1,079 chars |
| runtime expanded state | 6,443 chars (incl. `replay` 1,232) | 5,121 chars (no persisted replay) |
| stored history rows | 648 chars | 444 chars (hidden refresh draws dropped) |
| one rewind point | ~1,320 chars | 592 chars |
| projection payload | 4,852 raw chars | 674 gzip bytes |
| replay response (31 frames) | 164,776 bytes | 2,316 gzip bytes |

`tests/test_lbr_setup.py` pins the format with compressed-state, deterministic
dump, corrupt and malformed-version payload rejection, compact-tuple
round-trip, replay-log reconstruction for every decision event, refresh/start-
hand removal, packed history params, flat-rewind and gzip-transfer tests. The
v2 tuple replaced string enum/nested-object slots with numeric and sparse
forms; v3 removes the derived bagCount/gameOver/standings/startPlayer slots,
drops refresh rows and start hands, and packs single-value history params
(including the over reason in the event code). The release commit also removes
the unused `followUp` slot and start-row seat count, leaving 25 slots and history
at index 20. The historical table above does not measure this final schema;
compare identical representative positions when measuring a new codec.
`tests.test_lbr_parity` proves the native and Wasm engines still agree.

Dev tool: [`tools/playtest/rust_game_fixture.py`](../tools/playtest/README.md) saves a game's `gameData` as a fixture and loads it as a new game, and PPF's `find_decision` example finds positions with a given pending decision.

## Engine location, builds and releases

Add each item only when the game needs it. PPF and JCS build the native module
(`<GAME>/engine/build_native.sh`, a `ppf-engine` / `jcs-engine` stage in `Dockerfile.prod`): their
browser draws the server's per-seat view and sends back one of its `options`.
JCS ships no Wasm. PPF ships Wasm only for its AI seats (`PPF/ai/README.md`):
`tools/build_ppf_engine.sh` exports the `ppf-assets` stage into `PPF/static/PPF/ai/`.

**Where the engine lives.** Two layouts:

- **In this repo** (`<GAME>/engine`, like PPF and JCS). The default. The engine changes
  in the same PR as the game. No tags, no submodule bump.
- **Separate repo as a submodule** (LBR, because the engine has its own
  training runs, nets and CI). Pin the submodule to a release tag, never a
  branch commit. The OBG adapter (`lbr-web`) must be on the engine's `main`
  before tagging. Release order: engine PR → tag → move the submodule →
  rebuild the assets → OBG PR. A private engine repo needs a read-only CI token
  with access to both repos in the `LBR_ENGINE_TOKEN` secret.

**When the server loads a native module:**

- Build it in a Rust stage of `Dockerfile.prod` ([LBR's](../Dockerfile.prod)).
  On Alpine the `cdylib` needs `RUSTFLAGS=-C target-feature=-crt-static` and the
  runtime image needs `libgcc`.
- Pin an exact Rust version in the engine's `rust-toolchain.toml`, not `stable`.

**When the browser loads Wasm (or other engine output such as AI nets):**

- One build path: a script that exports a Docker stage into the repo
  ([`tools/build_lbr_engine.sh`](../tools/build_lbr_engine.sh)). Never copy
  builds by hand. The image always uses fresh builds; the committed copies exist
  only for the git-pull deploy.
- Byte-identical output needs the same toolchain and the same paths, so only
  Docker produces the committed files. Strip symbols (`-C strip=symbols`).
- CI rebuilds and fails when the committed copies differ
  ([`lbr-engine.yml`](../.github/workflows/lbr-engine.yml)). List every output:
  LBR has the rules Wasm, the AI policy Wasm and the default net.
- AI net binaries are not committed and builds do not require them; without
  nets the neural AI seats are unavailable/broken. `tools/fetch_ai_nets.sh`
  downloads them from the private nets repo for a full build; `build-image.yml`
  runs it before the Docker build. PR checks that only compile the Wasm touch
  placeholder files instead.

**Engine CI.** If `.cargo/config.toml` sets `target-cpu=native`, override it in
CI (`RUSTFLAGS=-C target-cpu=generic`). Cached proc-macros built for one
runner's CPU crash rustc on another. Each `<game>-engine.yml` also triggers on
`Dockerfile.prod`, because a change to that engine's build stage must still
compile; `tools/changed_engine_stage.sh` skips the job when the pull request only
touched another engine's stage.

PPF, JCS and TGT run `cargo test --release --locked` in dedicated `*-tests`
stages of `Dockerfile.prod`, sharing the crate and target caches with the engine
build. These stages are CI-only; the production image does not run them. Build a
single test stage locally with, for example:

```sh
docker build -f Dockerfile.prod --target jcs-tests .
```

The workflows check both the engine and test stages for changes (TGT also checks
`tgt-wasm`). BuildKit cache mounts persist on the same builder, but the GitHub
Actions cache exports build layers without those mounts. A fresh runner can
reuse a complete cached stage; a stage that must run may still download and
compile dependencies again. LBR uses separate target caches for the engine and
its `lbr-web` adapter because they are separate Cargo projects.

**After any engine change** run the engine, adapter, server and browser tests.
Browser tests that hand-build a position can break on a legitimate rules change.
