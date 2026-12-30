# Adding a game with a Rust backend

Use one Rust rules crate with a native Django binding and a WASM build. LBR is the first example; PPF and JCS follow it. See LBR's [Django binding](../LBR/rules_engine.py), [turn views](../LBR/views.py), and [browser rules](../LBR/vueLBR/src/js/LBRrules.js). Django owns identity, authorization, saves, and notifications. Keep move highlighting, previews, and casual AI search in the browser.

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
[ADDING_A_NEW_GAME.md](ADDING_A_NEW_GAME.md) do not apply. LBR is the example:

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
- **Compact client export** (`rf.EXPORT_*`, setup recipe, positional `gameData`): the
  engine deals and stores the position; the client only receives projections.
  LBR still gzips its engine JSON at rest (legacy plain JSON loads too), and
  stores rewind points as a flat array of those compressed strings.

- **Replay data** (client rebuild from history, `RNBreplay.js`): the browser
  has neither the engine nor the hidden state, so the engine rebuilds instead.
  Expose an engine `replay(...)` that returns every position, projected for the
  viewer, in one pass; serve it from one POST endpoint; the client keeps the
  live game aside and steps through those positions locally, with no page load
  per step. LBR is the reference: `LBR/gameplay.py::replay_data`,
  `LBRreplayData` and `vueLBR/src/js/LBRreplay.js`.

Everything else in that guide (page shell, chat, history panel, replay UI,
Rocket Loader attributes) applies unchanged.

### Persistence target — LBR worked example

Store the engine position compactly, keep rewind points bounded and flat, and
keep readers for the old shapes. LBR is the reference for the server storage
boundary and legacy reads (`LBR/rules_engine.py`, `LBR/gameplay.py`,
`LBR/views.py`); its gzipped engine JSON is not a compact positional export —
see the gaps below before using it as a target for a new engine.

```python
# LBR/rules_engine.py — at-rest boundary; old plain JSON still loads.
# mtime=0 is required: rewind dedup compares compressed strings byte for byte.
def dump(state):
    raw = json.dumps(state, separators=(",", ":")).encode("utf-8")
    return base64.b64encode(gzip.compress(raw, compresslevel=9, mtime=0)).decode("ascii")

def load(stored):
    try:
        if stored.lstrip().startswith("{"):        # legacy plain JSON save
            state = json.loads(stored)
        else:
            raw = safe_gzip_decompress(base64.b64decode(stored)).decode("utf-8")
            state = json.loads(raw)
    except (TypeError, ValueError, UnicodeDecodeError) as error:
        raise EngineError("The saved position is not valid JSON.") from error
    if not isinstance(state, dict):
        raise EngineError("The saved position is not a position.")
    return state
```

- **Deterministic bytes:** pass `mtime=0` to `gzip.compress`. Without it the
  gzip header carries the current time, so two dumps of the same state differ
  after a second boundary. Rewind deduplication and `loadRewind` compare those
  stored strings (`rewindData[-1] != point`, `point == gameData`), so a
  non-deterministic dump can duplicate points or fail to skip a no-op rewind.
  Pin this with a test that patches the clock.
- **Invalid compressed saves:** `safe_gzip_decompress` raises `ValueError` for
  bad headers, truncated input and oversized output (it wraps `zlib.error`), so
  base64 and JSON failures all reach the same `EngineError` path instead of
  escaping as `zlib.error`/HTTP 500. Test corrupt compressed input too.
- **State:** `Game.gameData` is gzip+base64 JSON, not plain JSON. Every server
  path that reads or edits it goes through `dump`/`load` (history append,
  commit/departure saves, rewind load, copy-to-practice, rematch display names).
  Admin debug payloads decode it before sending JSON to the browser.
- **Rewind:** `Game.rewindData` is a flat JSON array of compressed state
  strings, capped at 20. `rewindTempData` is one JSON-encoded point. Readers
  accept the legacy nested `[[json]]` wrapper and legacy plain-JSON points.
  Rewind still refuses to cross a hidden draw; do not keep older points there.
  In LBR every end-of-turn hand refresh can draw from the bag, so normal games
  often clear the stack each round; state that in any rewind UX or measurement.
- **History:** rows stay `[event, seat, deltaSeconds, params]` compact arrays.
  Server-appended rows decode the state, append, and re-encode; never
  `json.dumps` a recently dumped payload.
- **Private engine fields:** the engine's `replay` log, the starting hands in
  its first history row and refresh draw params stay in the private server
  state because the Rust replay needs them; projections redact them. Do not
  copy them into public payloads, and do not delete them without changing the
  engine replay.
- **Compacted state is still a target:** gzip only removes repetition; it does
  not make the state compact. In an early 4-seat LBR AI game `gameData` went
  from 6,443 decoded JSON chars to 1,320 stored chars, but the decoded object
  still held fixed 176-slot `treasures`/`catastrophes`/`leaders` arrays and a
  verbose `replay` log (1,232 chars, 20 entries) duplicating `history` (648
  chars, 31 rows); every rewind point copied that whole state. The replay
  endpoint returned 136,611 chars for 31 projected positions (~4.4 KB per
  frame). Measure decoded state, compressed DB state, transfer payload and
  replay separately, then sparse/positional-encode defaults, omit engine logs
  that history can rebuild, and compress or delta replay responses. Do not call
  a compressed JSON dict the compact-state reference.

Measured in early LBR games: `gameData` dropped from ~6,300 to ~1,300 chars and
one rewind point from 6,756 to ~1,150 chars. `tests/test_lbr_setup.py` pins the
format with compressed-state, deterministic-dump, corrupt-payload, flat-rewind
and legacy plain-JSON/nested-rewind tests.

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
  rebuild the assets → OBG PR.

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
