---
name: add-new-game
description: Add a board game to OnlineBoardGamers, from rule and component transcription through client gameplay, Django integration, saves, replay and playable UI. Use for a new game implementation or its implementation plan; also use for aligning an existing game's show-page shell with site conventions. Ordinary rules fixes do not require this whole workflow.
---

# Add a game to OnlineBoardGamers

Deliver a game that people can create, join, play, reload and finish through the normal controls. A working rules engine alone is incomplete.

Read the repository's current `AGENTS.md` first. This skill adds lessons from URR; it does not override project rules or make URR the template for every game. Paths below are relative to the repository root.

Read [references/urr-lessons.md](references/urr-lessons.md) for saves, rewind, replay data and site-lifecycle lessons. Its UI notes are URR history, not a style reference: for page look and behaviour follow the shell contract, which names the donors.

## Establish the game and its boundaries

- Identify the authoritative rulebook, edition, errata and printed components. Keep rule sources separate from implementation reports. Transcribe board topology, prices, supply limits and tie-break order from the components; worked examples alone cannot establish every constant. Record the source or unresolved interpretation beside the relevant data or in the game's documentation.
- Turn the rulebook's worked examples into small executable scenarios with independently specified outcomes. Add invariants where useful: conserved resources, finite supplies, legal ownership, and no input mutation after an invalid action. Test phase transitions and special powers together, not only in isolation.
- State which player counts and modes the request includes. Practice play, normal multiplayer, private games, learning games, tournaments and statistics are separate integration decisions. Do not add a bot, expansion framework or tournament support merely because a donor has one.
- Trace the intended lifecycle before copying files: create → invite/join → start → first move → decision handoff → reload → rewind → missing player → finish. List the client, server, template, registry and test changes needed for it.

## Choose references by responsibility

Start with [docs/ADDING_A_NEW_GAME.md](../ADDING_A_NEW_GAME.md), [docs/ARCHITECTURE.md](../ARCHITECTURE.md) and a small sibling such as `WEB`. Verify their advice against current code: existing docs contain historical commands and optional choices. Use `RNB` for relevant map/solo flows and `FCM` only for relevant complex flows. Prefer an existing shared helper over copying a sibling's older local implementation.

URR is useful for deterministic actions, local drafts, contextual map selection and derived history. Its water engine, nation timing, fixed board and compact array slots belong to URR. Copy only the behavior the new game needs; remove unrelated simultaneous-turn queues, stack transactions, phase constants, debug fixtures and placeholder controls from the scaffold.

Keep the server's existing ownership of persistence, authorization and turn coordination. For a requested Rust backend, follow the [Rust backend guide](../rust-backend.md); LBR is the unreleased server-engine example and its first-pass persistence mistake is documented there. Use FCM as the released reference for positional saves and rewind points, and RNB for compact history and replay patterns (see Design saves below). For other games, implement move legality and gameplay in the client. A typical client split is rules/actions, model/store, controller, IO and Vue components. Follow the chosen game's conventions.

## Complete the site integration

Search each reference below and inspect its callers. There is no single registry that makes a game usable everywhere.

| Responsibility | Places to inspect or extend |
| --- | --- |
| Django app and routes | `OnlineBoardGamers/settings.py`, `OnlineBoardGamers/urls.py`, the game's `apps.py`, `urls.py`, migrations |
| Name, phase and presenter lookup | `Lobby/sharedFunctions/sharedRefs.py`, `Lobby/models.py::Game.PRESENTER_MAP`, `Lobby/presenters.py` |
| Lobby discovery and joining | `Lobby/views.py::GAME_NAMES_MODELS`, create/rematch views, `Lobby/urls.py`, `Lobby/templates/Lobby/gameDisplay/gameIcons.html` |
| Creation form | `Lobby/templates/Lobby/createXYZ.html`, `Lobby/static/Lobby/createXYZ.js`; reuse `createGamePage.js`, common options and kickout includes |
| Admin and URL compatibility | `Lobby/modelProxies.py`, `Lobby/admin.py`, `Lobby/middleware.py`, the game's legacy redirect if applicable |
| Show page and utility endpoints | `Lobby/gameViewHelpers.py`, game views/templates; shared notes, zoom, votes, bug-report and mutation helpers |
| Optional tournament/statistics support | Shared tournament creation dispatch, `siteUtils/AutoTournyStart.py`, relevant stats scripts; enable only the requested paths |

Use shared player validation and practice shadow setup. Keep creation atomic and preserve seat order, seeded shuffling, invitations, current-player flags and notification ordering. Verify display names separately from account names: practice aliases must survive saves without becoming personal notes or changing participant identity.

Keep the mutex and stale-version checks in their established locations. Resolve participant/admin permissions server-side using the shared permission helpers. The client owning rules does not authorize a spectator to save, forge a chat sender, kick another seat or impersonate an administrator. Use translated errors and context-appropriate escaping for template data; use the shared bounded decompressor on server paths that decompress client data.

Only the accounts in the shared `Lobby/static/Lobby/common/superUsers.js` list are allowed to act for any seat; that bypasses the turn check. Do not add other humans or administrators. Administrators without a seat observe with `pov = -1`.

Exercise the final join that starts a normal game. URR could be created while its missing lobby whitelist entry still prevented PvP joining. Removing a practice-only checkbox is insufficient if backend creation still forces practice mode.

## Make gameplay, saving and review agree

Prefer actions that take plain state and return a new state, with validation before committing a change. Reuse those rules for previews and final actions; incomplete previews may need a narrow shared validation helper. Do not put a second version of legality in Vue click handlers.

For editable turns, distinguish form/map selection, locally applied actions and a saved decision. Undo restores the preceding action and history length; Reset restores the decision's opening state and clears form drafts. Stop at a change of decision context, even when the same person controls both contexts. Agreement responses and state/subphase handoffs can be boundaries without a username change.

Clear a draft only after a confirmed save or after importing a newer authoritative position, explaining the latter to the user. Preserve recoverable choices on a failed save. Import the matching position before advancing `latestUpdate`; defer incoming updates during replay or an in-flight save without losing them. Equal WebSocket versions must stop, older versions may need correction, newer versions trigger a fetch. Check the polling fallback too.

Automate forced outcomes, not strategic choices. Execute forced steps through the same actions, re-evaluating after each step and stopping at the next choice/boundary. Undo/Reset must pause the watcher so the undone move does not instantly recur. URR's sole-pump and sufficient-water irrigation rules are examples, not generic rules for another game.

Finish the missing-player flow using the game's own rules. Preserve seat identity/indexes, apply the server's missing-seat result locally, and ensure a subsequent save/reset does not resurrect the player. Assign one client to persist automatic moves, resolve the abandoned seat before notifying the next real actor, and preserve kickout/flex-time and rewind cleanup. Reuse an existing policy only when it fits the new game.

## Design saves for a complete game

Specify persisted gameplay state separately from local drafts, replay caches, display rows, highlights and animation state. Keep readable objects in the engine; compact only at the storage boundary when size warrants it. Do not copy URR's codec before establishing a need.

Backwards compatibility follows the game stage in `<GAME>/.in-dev.txt` (see [ADDING_A_NEW_GAME.md](../ADDING_A_NEW_GAME.md#game-stage-and-backwards-compatibility)): in **alpha** assume no backwards compatibility is needed for anything (saves, rewind points, history rows, payloads, formats), so change freely and drop legacy readers; in **beta** the same applies, but state clearly to the user when a save/payload format will break and old games need a reset; in **released** games keep readers, migrations and old fixtures for published saves and preserve published codes/slots. LBR is alpha and therefore has strict current-format loading with no legacy stored-format readers.

The storage target is a **compact persisted shape** (not merely gzip of the in-memory model) and flat, bounded rewind points for **both** client-owned and server-engine games. Use the released **FCM** game as the reference for the persisted positional/gzip shape and flat compressed rewind points (positional tuple with baseline mid-game slots, sparse/default trimming, optional module slots placed per feature and shape-detected on import; game-over saves omit turn-only/context slots), and released **RNB** for compact `[event, seat, deltaSeconds, params]` history rows plus client replay rebuilt from history (`RNBreplay.js`). Do not copy FCM's legacy split history shape (`[player, event, params]` plus a parallel timestamp-delta array); it is not the target. LBR is unreleased: it is the server-engine storage-boundary example in [rust-backend.md](../rust-backend.md) — versioned 30-slot positional tuple with sparse fixed arrays and compact players, compact history rows, the replay action log rebuilt from history instead of stored twice, hidden draw params omitted, strict current-format loading with no legacy stored-format readers (reset old test games), `mtime=0` deterministic gzip, and HTTP gzip on large responses — and its first pass is the warning below.

What went wrong on LBR's first pass, so it is not repeated: the client-game guide was concrete (export slot constants, round-trip tests), while the server-engine guide only said "store compactly" and used LBR — unreleased, and then gzipping its full engine JSON — as "the reference". Its only size test asserted stored < plain JSON, so full 176-slot arrays, a duplicated `replay` log and hidden refresh draws survived inside the gzip and were copied into every rewind point, and replay responses went over the wire uncompressed. Define the persisted shape separately from the engine/client model, drop derived fields, and measure stored DB chars, decoded stored payload, runtime expanded state, transfer bytes and replay bytes separately. Do not copy a codec snippet without pinning its hidden properties: pass `mtime=0` so equal states produce equal compressed strings (rewind dedup compares them), and turn corrupt gzip/base64/malformed payloads into the game's own load error instead of a raw `zlib.error`. Add tests for the stored shape and failure modes, not only a round-trip: compact tuple/version, deterministic dump and dump(load(dump)) equality, replay log rebuilt from history equal to the engine log, flat deduplicated rewind points, corrupt payload and unknown version raise the game error, HTTP gzip transfer, and representative sizes before/after for stored payload, runtime state, transfer and replay. Keep legacy readers only for released games' published saves; an unreleased game (like LBR) should reset its old saves instead of carrying compatibility code.

Measure a representative late-game payload, compressed transfer, DB state, rewind stack, load/save time and browser memory. Avoid histories containing full prior histories and rewind points containing repeated replay snapshots. Never store a full model snapshot in each history row: history is exported with every save, so per-action snapshots multiply save size. Build replay points in memory from compact history actions (RNB's `RNBreplay.js`) and keep the points raw for the slider (no msgpack/base64). Compression alone does not remove that amplification. Large byte-to-base64 conversions need bounded chunks rather than one spread call.

If using deterministic action replay, preserve the opening state/seed, stable identifiers, timestamps and exceptional changes such as renamed players or kickouts. Rule changes can change old replay results: use an explicit compatibility strategy and real old fixtures. Stable numeric codes/table slots must retain their published meanings. Test current state and reconstructed history independently; a round-trip through the same mistaken encoder and decoder is insufficient evidence.

Rewind points represent the state **before** a saved decision. Check the first move, opening reconstruction, repeated rewind/play-on, duplicate detection across supported encodings, retention limits and kickout boundaries. Append a history event naming who rewound (`-1` for `BotKickStarter`/admin); include its code in the save's replay filter, give it an empty change patch so replay is a no-op, and skip it when finding a player's previous move. Keep replay navigation distinct from shared rewind: replay must make no saves, block live actions and restore the captured live position through every close path.

Keep decoders for published saves unless a reset/migration is explicitly part of the request. Test old formats with fixtures from the old encoder. A later format change is not evidence that all users' old saves were migrated. Do not copy URR's current compatibility gaps into a new game.

For display performance, derive history rows and reconstructed positions outside persisted state. Append incrementally and invalidate on undo/import/replacement. Subscribe the map only to the history data it uses. Profile long sessions in the affected browser and distinguish development instrumentation from production cost before adding caches.

## Reuse the show-page shell

The show-page shell contract (history, replay, resign and game over follow the common game page of RNB, KFW, WEB, CNS, IND, TGZ, BUS and FCM; URR/WEB for header and buttons; browser comparison with the local test accounts) lives in [ADDING_A_NEW_GAME.md](../ADDING_A_NEW_GAME.md#show-page-shell). Read it before writing any UI.

## Build an interface around the decision

Observed URR taste, to adapt to the new game's needs:

- Keep the board, current actor/state, relevant economy and next action understandable together. Use game artwork, player markers and recognizable pieces; keep enlarged card inspection available where useful.
- Show the current stage and relevant controls. Avoid repeated instructions, redundant map shortcuts, oversized headings, blanket bold text and generic confirmation lists that replace the decision being reviewed.
- Keep completed choices in their original panel with selections, previews and costs until committed. Put the final cost/consequence on the action button where useful. Accepted/declined agreements must lead to a coherent continuation; retain valid earlier approvals when reopening a declined plan.
- Moves are made by clicking the map, cards, pieces and players, not by a list of option buttons; buttons only for done/pass/confirm/amounts. Use the rulebook's own icons (extracted into the game's static images, with optional pre-processed copies under `<GAME>/assets/icons/`), never look-alikes, and do not overlay important art. See [Interaction](../ADDING_A_NEW_GAME.md#interaction-click-the-game-not-buttons).
- Share selection between map and form controls. Preserve a path while its crew/form synchronizes; invalid clicks explain the restriction without destroying the draft. Use visible targets above pieces and distinguish selection from legal continuation/completion. Inspection should suppress action highlights.
- Show actual remaining supply and impending losses/era effects before confirmation. Summaries use the pre-action card/price, not the next available card after the purchase.
- Hide action controls the viewer cannot use instead of rendering them disabled: bid forms, buy/pass and auction controls should not appear for non-actors. Keep read-only prices, bids and ownership visible. Controls that remain visible may still disable themselves for their own reasons, such as not enough money.
- Keep scrolling predictable. URR deliberately retains a desktop-width board; do not promise a mobile redesign or copy a fixed viewport without assessing the new board. Check lower-resolution desktop, zoom and long panels. Sticky bottom controls were removed because content slid behind them.
- Prefer local confirmation/cancel controls to browser alerts. Preserve ordinary keyboard operation, labels, safe text rendering and reduced motion. Currency images still need accessible units. Keep user-facing text translated; do not store translated display prose as game state.
- Explain automatic sequences through recorded history/playback where helpful. Animation presents recorded outcomes, never drives game rules or saves. Manual stepping must show the same state, including waiting/returned resources.

Follow the show-page shell contract above. Verify the Django template and Vite config use the same dev port, entry URL and static paths. URR required both a port correction and a Django-image proxy after the initial implementation. Use existing permissioned artwork where available, prefer WebP for new raster art (JPEG only for the join-link box art, which some social previews still need as `.jpg`), and keep temporary extraction sheets out of the deliverable.

## Verify observable outcomes

Choose focused tests from the actual package scripts and neighboring tests; the repo has multiple frontend runners. New non-trivial logic needs a small lasting regression test. Backend tests live in root `tests/test_*.py` and run with `manage.py test tests.test_name`.

Before calling the game playable, collect evidence for the requested modes:

| Area | Evidence |
| --- | --- |
| Rules | Published examples match expected results; special-rule/transition regressions and resource invariants pass |
| Site lifecycle | Create, invite/join, start, current-player handoff, missing-player handling and finish work through real endpoints; stored state, flags and results agree |
| Authorization and concurrency | Spectator/forged actor rejected; stale submission rejected without mutation; two independent accounts/tabs converge; equal WS messages do not echo |
| Persistence | Reload during a meaningful intermediate phase; current and old fixtures load; late-game size/time measured; rewind and replay retain the expected states |
| Shell | Named donor compared in-browser; header, SVG icons, buttons, utility panels and footer follow the contract above |
| UI | Normal controls can reach the tested rules; Undo/Reset, selection, review, save failure and every replay exit behave correctly; intended viewports/locales checked |
| Build | Production frontend build passes, Django shell loads the bundle and images; no generated output enters the change |

Use local disposable games for endpoint/browser verification. Mock saves when testing presentation against an existing game; explicitly distinguish those checks from real multiplayer submissions. Mock outbound notification delivery while checking recipients and save ordering.

Build with the workspace's actual command. The checked-in `.bat` scripts use maintainer Windows paths; on Linux use `npm run build`, then remove only the generated stray `images/` directory (RNB also `help/`). Never edit dist by hand or include build output in the commit. Preserve any pre-existing user changes.

Report what passed, what was simulated, what remains untested and any unresolved rule source or compatibility risk. A merged PR, unchecked test plan or old audit report is not a fresh validation result. Update affected docs without turning historical playtest reports into claims about the current build.
