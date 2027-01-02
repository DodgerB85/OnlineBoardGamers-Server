# Unit Tests

All backend tests live in the root [`/tests/`](../tests/) package. There are no `tests.py` files inside the Django apps.

Run from the repo root:

```sh
# Everything
.venv/Scripts/python manage.py test

# One file (use the dotted module path)
.venv/Scripts/python manage.py test tests.test_game_creation

# One test class / one test
.venv/Scripts/python manage.py test tests.test_game_creation.RNBGameCreationTests
.venv/Scripts/python manage.py test tests.test_models.TestLockModel.test_is_expired_true

# Speed up repeated runs by keeping the test DB between runs
.venv/Scripts/python manage.py test --keepdb
```

Notes:

- Plain `unittest` via Django's `DiscoverRunner`. Nothing is needed beyond `manage.py test`; pytest is not used. Tests use the plain staticfiles storage (`settings.TESTING`), so `collectstatic` is not a prerequisite for rendering pages.
- Discovery pattern is the default `test*.py`, so new files must be named `test_*.py` in `/tests/`. No settings change is needed — a bare `manage.py test` scans from the project root and picks up the `tests` package.
- The suite uses whatever `settings.py` points at (the MySQL mirror on the server, sqlite locally); expect the harmless `django_q.Task: models.W037` warning at startup.
- A full run takes a few minutes.

## Momentum

- `tests/test_momentum.py`: shared UTC streak boundaries and resets, duplicate-day credit, practice exclusions, reminders, opt-outs, participant access, stale versions, expired-turn checks and nudge cooldowns. Queueing and delivery are mocked, so these tests do not send messages.
- `tests/test_urr_kickout.py`: timeout/flex-time eligibility, participant and target restrictions, stale kickout requests, polling votes without a game version change, majority and two-day solo kickouts, and rewind cleanup with seat indexes preserved.

Run on Linux with `.venv/bin/python manage.py test tests.test_momentum --keepdb` (Windows uses `.venv/Scripts/python`).

## Conventions

- `tests/test_bug_reports.py`: default Discord checkbox, per-game issue numbers,
  public game data by stage, snapshot access, image limits, 30-day cleanup, image validation and metadata
  removal, duplicate submissions, queue rollback, GitHub labels/recovery,
  always-on website Discord channel, optional dedicated game channel, independent delivery failures and DEBUG delivery guards.
- `tests/test_webhook_urls.py` / `tests/test_webhooks.py`: Discord/Slack URL
  checks, generic (ntfy-style) HTTPS webhook validation and SSRF guards, adding
  and testing a webhook from the profile, and plain-text delivery.
- `tests/test_direct_messages.py`: unread banner, inbox and top-bar unread
  count, live lobby refresh, access by other players, blacklisting and the
  block button, self-messages, abuse report email/webhook/rate limit, message
  length and the 90-day cleanup.

- `django.test.TestCase` / `SimpleTestCase`, no fixtures — data is created in `setUp` with `User.objects.create_user` etc.
- View tests use `self.client.force_login(...)` + `reverse()`; validation-error messages are asserted via `get_messages(response.wsgi_request)`.
- `PrintSuccessTestCase` (in `test_shared_functions.py` / `test_tourny_generator.py`) prints a `PASS:` line per test so progress is visible in long runs.
- Time-dependent logic is pinned with `unittest.mock.patch` on `time.time`.
- Add new files as `tests/test_<topic>.py` in `/tests/`; the module path for running is `tests.<file_name>`.
- Tests must never reach Discord. `SN_sendAdminErrorMessage` short-circuits on a test database (`test_*` or the sqlite in-memory DB), and `tests/test_admin_webhook_guard.py` enforces it. Several error paths call it deliberately (FCM's map-sync guard is one), so without that guard a suite run posts to the real admin webhook.

## Known expected failure

`tests/test_rnb_transaction_recovery.py::TransactionRecoveryTest::test_F_FAILING_recovery_player_gets_no_notification` is marked `@unittest.expectedFailure`: it documents the open bug in issue #64 where the notification filter in `RNB/views.py` excludes `request.user`, so the player who triggers recovery is never told it is their turn. Remove the decorator when that filter is fixed.

## Live recovery and turn signals

`manage.py test tests.test_live_recovery tests.test_shared_notifications` covers unchanged-version countdown/flex-bank responses and notification delivery gates.

From `FCM/vueFCM`, run `npm test -- src/js/liveRecovery.test.js src/js/replaySince.test.js src/js/replayEntry.test.js` for cross-game replay/save deferral, stale responses, overlapping notices, countdown restart, submitted KFW villages and FCM moves, automatic failed-save polling, HLC's recovered reset snapshot, version announcements on socket open, replay entry during saves/rewinds, pre-move turn alerts and favicon races. These tests exercise client handlers with mocked browser/network boundaries; they do not replace multi-client browser checks. ROW's `src/js/ROWcontroller.test.js` and `src/js/ROWreplay.test.js` also cover refreshes during rewind/replay generation, replay exit catch-up, and active-game history review without a hidden opening.

## TGZ frontend tests

Run `npm test` from `TGZ/vueTGZ/`. The Vitest suite covers VR modifiers (including Alajire + Xango and Gu technology rebates), monument scoring, Yemoja upgrade splitting, and Anyanwu’s Level 1/2 monument restriction.

## AQY frontend tests

Run `npm test` from `AQY/vueAQY/`. It uses Node's built-in test runner (no extra dependency) and covers San Nicolo house pairing, trade-rollback array replacement, the famine clamp, and acting-player selection for training games.

## KFW frontend tests

Run `npm test` from `KFW/vueKFW/`. The Vitest suite covers the Farmers expansion: field regions and the union of fields across grass edges (roads block, boat tiles never join another boat tile), placing animals, the purple marker's animal/wheat declaration, breeding (including the mixed-field rule of boat 5a), and spending wheat for a move.

## ROW frontend tests

Run `npm test` from `ROW/vueROW/` (Vitest). The suites cover the engine, setup
parity, actions, rulebook/audit fixes, map helpers, automa, replay fixtures,
compact export/import round-trips, finished-game full-state exports, hidden
state and final reveal, history art ids and replay, colour preferences,
chat, kickout/timer handling, BG Stats export, top-menu panels, shared
panel-top offset and keyboard semantics. Backend ROW coverage is in
`manage.py test tests.test_row_game tests.test_row_hidden tests.test_row_rewind`.

## NTR checks

Run `npm test` from `NTR/vueNTR/` (Vitest: rules engine, save/replay and UI helpers, including the Santon rule, first-player side choice, the morale auction, shared-command team play and full rule 19). Run `npm run test:e2e` from the same folder for the Playwright browser suite (it starts Vite and mocks the server; set `CHROME_PATH` or let Playwright use its installed browser); it covers auction, Santon setup, map tools/board image, moves/Undo, history/replay, battle/retreat breakdown, team handoff and a full pass playthrough. Backend NTR coverage is in `manage.py test tests.test_ntr_setup` (including the optional-rule creation options, team rules and tournament seat precedence).

## DDL checks

Run `python manage.py test tests.test_ddl` for creation/join/start, tied results,
turn permissions, stale saves and rewind completion, immutable sealed bids,
coordinator-owned tie-break rosters, and validated chat from authenticated
spectators with server-assigned senders.

Focused Vitest runs from `DDL/vueDDL/`:

- `npm test -- src/js/DDLhistory.test.js src/js/DDLreplay.test.js src/js/DDLcontroller.test.js`: compact opening-plus-event reconstruction, reload, undo/redo/reset boundaries, movement energy, separate exploration/discard steps, trade identities, long histories and replay exit/navigation.
- `npm test -- src/backend/DDL_IO.test.js`: rewind versions and history ordering, stale/network failures, resignation results, failed saves and tie-break registration.
- `npm test -- src/components/DDLcontrols.test.js src/components/MapArea.test.js`: action controls, quantities, resignation confirmation and map interaction.
- `npm test -- src/js/DDLrules.test.js src/js/DDLmap.test.js`: setup, finite energy, movement, construction, trading, scoring and the printed road graph.

## HEX, BSL and EST checks

Backend coverage lives in `tests/test_hex_game.py`, `tests/test_bsl_game.py` and
`tests/test_est_game.py` (rules transitions, compact codecs, saves, rewinds,
resign/kickout and flexi-time responses). `tests/test_alpha_games_site.py`
covers practice rematch aliases, mini-tournament creation/start and EST hidden
data headers/copy rejection.

Run `npm test` from `HEX/vueHEX`, `BSL/vueBSL` or `EST/vueEST` for the Node rule
suites plus `src/js/*live.test.js`: socket live updates, kickout flexi/vote
helpers, chat delta timestamps and BG Stats URLs.

## RNB frontend tests

Run `npm test` from `RNB/vueRNB/`. It runs both suites:

- Vitest (`src/js/*.test.js`): production-setup preset draws, explicit carried fuel selection, and style-2 track offsets.
- Node's test runner (`tests/*.test.js`): city and polder building, trains, presets, exhibitions/art, research, map thumbnails, pre-placed scenario map elements, resetting one transporter mid-turn, manager doubling across production reloads, solo custom turn limits, and the transaction/preview regressions.

To run only the Node suite: `node --test tests/*.test.js`. Pass the glob rather than the `tests` directory: on Windows, Node 21+ treats a bare directory as a path and fails.

## LBR checks

Initialise the engine submodule (`git submodule update --init LBR/engine`).
Build the native binding with `LBR/engine/lbr-web/build_native.sh`, or
`LBR/Compile_Engine.cmd` on Windows (it writes `LBR/lbr_rules.pyd`). The rules
are the donor engine's tests (`cd LBR/engine && cargo test --lib`). The
JSON/binding adapter tests are in `LBR/engine/lbr-web` (`cargo test`); together
they cover the rulebook cases, leaderless groups in placement and scoring,
draws, replay and the per-seat projection.

Run `npm --prefix LBR/vueLBR test` from the repo root. The Wasm suite covers the
same rules through the browser facade, plus hand selection, final-score
ordering with gold allocations, taken-gold and removed-leader history highlights,
history naming, pending-decision board targets, server replay, live updates,
kickout history, and BG Stats export.
The Django tests cover server-authoritative moves, stale and retried batches,
the private deal, visibility by seat, anonymous public data, superuser seat
projection and moves, the final standings with departed seats, AI hand
delivery, compact positional state/rewind storage, deterministic compression,
replay-log reconstruction from history, refresh rows/start hands and hidden
draws not stored, packed history params, corrupt and malformed compressed
payloads, unknown storage versions, rejection of old save formats (plain JSON,
old gzip JSON and longer tuples), clean endpoint errors for corrupt saved
state/rewinds, and gzip transfer
responses:
`manage.py test tests.test_lbr_setup tests.test_lbr_ai`. `tests.test_lbr_parity`
applies the same position and actions through the native and Wasm bindings and
compares the result.

## PPF checks

Build the native binding first: `PPF/engine/build_native.sh`, or
`PPF/Compile_Engine.cmd` on Windows (it writes `PPF/ppf_engine.pyd`). The dev
and production images run the `.sh` in a `ppf-engine` stage; Alpine needs
`RUSTFLAGS=-C target-feature=-crt-static`. `cd PPF/engine && cargo test` covers
the public API through setup, living-rules actions, expansion decisions, revised Nation Building and deterministic expanded 2–5 player playthroughs with supply/privacy invariants. Run
`npm --prefix PPF/vuePPF test` for option targets, a clickable tile for every printed card action, defending-army highlights,
context and placement labels, history lines, regional lead, replay helpers, utility-panel focus behavior and the shared bug-report form validation.
`node --test PPF/vuePPF/src/main.test.js` checks that the loading screen waits for initial artwork and releases the game if an image fails.
`manage.py test tests.test_ppf_setup` covers the server deal, engine-applied
batches, wrong-seat and stale rejection, spectator and per-seat projections, the
departed-seat pass, hotseat previews, resign, kickout, rewind, replay, the market and money changes in history rows, and display preferences.
It also replays a legal Confidence Failure fixture through an off-turn private discard, opaque preview, blocked batch crossing, reload and replay projections.
`manage.py test tests.test_ppf_options` covers canonical Khyber Knives/Nation Building/Wazirs options, crafted creation, rematch restoration, option labels and tied VP results.

## JCS checks

Same setup as PPF: build `JCS/engine/build_native.sh` (or `JCS/Compile_Engine.cmd`,
which writes `JCS/jcs_engine.pyd`). `cd JCS/engine && cargo test --features python`
covers rulebook worked examples, every scenario with 2-6 players, solo mode against the Crown,
the 2-player Crown setup draft, the 3-6 player setup draft variant, difficulty, Crown Handbook
decisions (including v18 shortcuts, formation order, connected trade routes, extra-action swap
and automatic decision notes), promise cube trades, automatic and bought favors, optional firm
dividends and consent, Stock Broker permissions, multi-firm mergers, anytime blackmail windows,
component limits, the outcome shown for emergency choices, the power breakdown staying hidden
until game over, opening blackmail followed by every family's action starting with the Chairman,
illegal-action immutability, determinism, and the Django binding
(batch boundaries, hotseat, projections, replay of every prefix).
`cargo test --release --locked --test rulebook_shares` covers Company-share maturity
through gifts and Crown trades, explicit mature/immature choices, legacy gift replay,
and firm-share gifts without changing the manager or invalidating shareholder consent.
`cargo test --features python` also runs the rulebook review regressions for vacant/non-trading
President firm fills, optional family repeats and extra writers, Shipping company-ship timing,
firm order filling, Man on the Inside cancellation, Governor General/Envoy/Army Spending laws,
trade declarations, City elections/firm mergers, and legacy replay boundaries.
`npm --prefix JCS/vueJCS test` covers the move payload, action labels (including optional
dividends, Stock Broker consent, multi-firm mergers, solo favors and setup drafts), option
targets, read-only off-turn preview targets, dice odds per choice, ballot and allocation
actions, law effects, error-page handling, history rows/groups/search and final scores, replay
state clamping/reactivity, BG Stats ranking and replay links. `manage.py test tests.test_jcs_setup` covers the server deal of the chosen
scenario, the opening current seat, the 2-player and solo Crown seats and difficulty, optional
setup draft configuration, engine-applied
moves, off-turn binding transfers, wrong-seat and stale rejection, spectator projections, the
departed-seat pass, replay and spoiler-free replay caps, practice display aliases/finished
practice/rewind, poll status fields, the help page, rematch prefill, the finish order and the
refused practice copy. Targeted
`manage.py test tests.test_jcs_rules_upgrade` checks that historical rule cutoffs stay fixed
when moves are appended and when a rewind creates a new branch.
`src/firm_plans.rs` tests the simultaneous firm rounds (order, clashes and their decider, refusals,
empty round, random plans), `tests/firm_plans_v18.rs` that v18 games replay unchanged, and
`JCSTurnTests.test_*firm_plan*`, `test_departed_planners_*` and `test_kickout_time_*` the sealed plans,
redo, secrecy and reveal on the server. `src/keepDraft.test.js` covers keeping a draft when the table changes.
`JCSTurnTests` also covers deals: private offers, all-or-nothing acceptance, counteroffers, outcome
notices, facedown blackmail, removal of dead offers, old one-item requests, and refusal of a `deal`
sent as a move. `tests.test_direct_messages` covers the private chat endpoint; `deal.test.js` the terms.
See [JCS deals and private chat](JCS_ASYNC_REQUESTS.md).

## UND checks

`manage.py test tests.test_und_game tests.test_und_hidden tests.test_und_rewind`
covers creation and practice start, join/start, show/data projection and cache
headers, saves and final reveal, resign/kickout end snapshots, rewind points
and history, chat/notes/zoom/votes/bug entry and superuser selected seats.
The Vue client is in `UND/vueUND/`: `npm test` runs its Vitest suites and
`npm run build` builds into gitignored `UND/static/UND/UNDvuedist/`.
For UI changes, `npm test -- src/js/UNDinteraction.test.js src/js/UNDcomponents.test.js`
covers card availability, reversible selection, inspection, the collapsible Cards
reserve and Bolster flow, mission objectives/progress, combat feedback and pre-turn
instructions alongside the existing shell controls.

## URR frontend checks

Run `node --test URR/vueURR/src/components/CurrencyText.test.js` for accessible SPL icons, keeping amounts with their units, and safe text rendering.

Run `node URR/vueURR/rulesCheck.mjs` from the repo root. Run `node --test URR/vueURR/src/js/URRgame.test.js URR/vueURR/src/js/URRwaterPlan.test.js URR/vueURR/src/js/URRwaterPlayback.test.js URR/vueURR/src/js/URRwaterForecast.test.js URR/vueURR/src/js/URRhistoryStorage.test.js URR/vueURR/src/js/URRmodelStorage.test.js URR/vueURR/src/js/URRhistory.test.js` for Barahshum own-turn restrictions, uninterrupted development, old between-state saves, deferred waterwork agreements, editable declined plans, completed water playback (including fully automatic routing, returned water the undiverted share of a split river, full canal batches returning after irrigation, and reservoirs passing water through without empty splits), and the compressed/game-over save round-trips, omitted board defaults, and finished replay opening corrections. In addition to the rule scenarios, it checks incomplete maintenance-funding previews, input preservation, sale pricing, and throne/overselling restrictions, plus numeric action-code replay records, parameterless actions storing only a code, action rows re-encoded into the current shape on save, on-demand position replay, cache truncation on undo, inserted/deleted properties and changed arrays, inferred history entries, input preservation, invalid replay change rejection, crew purchase summaries across era supply changes, grouped crew totals, the reservoir/crew/reservoir purchase sequence across an era boundary, First Akkadians dissolution in the hire preview with the undo snapshot preserved, turn review boundaries, including successive states governed by the same king and required routing/harvest/consent choices, and settlement auto-pass turn stamping with missing-seat handoff and the last-pass primogeniture hint. Water plan tests cover land-before-pump ordering regardless of click order, validation without mutating the position, invalid pump amounts, downstream decision boundaries, and previewing the queued plan without changing the live position. Forecast tests cover starting a rainy season on a clone, stopping at the current owner's decision, irrigating only in the preview, and automatic seasons conserving all source water.
