# DDL development review and fixes

Reviewed 2026-12-23 against `cadd6fc5` in the separate `ddl-review` worktree.
Three subagents split rules, integration and frontend flow; the main agent
checked the browser and production build.

Sources: [local rulebook](../DDL/Duck-Dealer-Rules.md),
[adding a game](ADDING_A_NEW_GAME.md), [game module guide](ADDING_A_GAME_MODULE.md),
and [add-new-game skill](add-new-game/SKILL.md).

## Accepted development scope

DDL remains in development under the existing `GAMES_IN_DEV` configuration.
The owner explicitly accepted the existing discovery/access behavior: do not
add admin-only enforcement to direct endpoints. No access configuration changed.
Public launch features and backward compatibility with earlier DDL development
saves are outside this work. Start fresh development games with this version.

## Fixed findings

The original review had 14 findings. Finding 1 was accepted as intended; the
remaining 13 are addressed:

| Original finding | Result |
| --- | --- |
| 2. Sealed bids revealed early | Bids stay hidden until the round is complete. Submitted bids are immutable, with identical retries allowed. The coordinator registers an immutable tie-break roster so requests cannot narrow it to reveal a partial round. |
| 3. Stale rewind completion overwrites a move | Completion now checks `latestUpdate`; the client sends it and reports rejected or failed completion. Mutex and save ordering remain in place. |
| 4. Forged or oversized chat | The server binds sender identity to the authenticated user and validates message shape and the 2,000-character cap. Authenticated spectator chat remains open. |
| 5. Gear replacement requires expansion | Purchases and spaceyard rewards offer occupied slots plus the next empty slot. Replacing gear preserves ship size. |
| 6. Crew quarters ignore finite stock | Setup, purchases and replacements remove or return the corresponding energy disk, including payment that frees a real disk. |
| 7. Exhausted markers cannot be chosen for reuse | Players choose an owned privilege or highway to relocate when the corresponding stock is exhausted. Rejected actions preserve state. |
| 8. Auction ranks force play order | Bid order determines who chooses first; players explicitly select any unoccupied position, including last. Setup also advances after departures. |
| 9. Trades cannot contain duplicate goods | Both sides have quantity controls bounded by inventory. Accepted trades retain quantities and identities through replay/reload. |
| 10. Movement energy cannot be undone immediately | Starting movement is a recorded action, so Undo/Redo/Restart work before the first move and after reload. |
| 11. Exploration and other changes have no replay event | Movement start/stop, exploration, discards, queue changes, departures and auction tie-break checkpoints are recorded. |
| 12. Previous-own-turn replay targets the last action | Navigation identifies the first frame of the previous own turn. Closing replay restores the live position. |
| 13. History stores snapshots and truncates at 400 | Saves contain one opening position plus compact action rows with elapsed seconds. Replay reconstructs positions in memory using the rules. History is retained beyond 400 actions. |
| 14. Show-page shell requirements | History is a left panel that shifts and rescales the board, with order switch, welcome row, time, quantities and action art. Inline resignation remains open on failure. Game over shows construction, deliveries, auction deduction and final score for each player. |

## Validation and proof

- All 134 focused DDL frontend tests passed, covering rules, controller, replay/history, map,
  components and IO. See [test output](../scratchpad/ddl-review/fixed/frontend-fixed-tests.txt).
- All 18 DDL backend tests passed with the full project virtualenv and
  middleware against disposable in-memory SQLite.
  [Output](../scratchpad/ddl-review/fixed/backend-fixed-tests.txt).
- A controller test plays all 24 action turns from genuine setup, including
  collects, highways, movement, mine trades and discards. Export/import and every
  completed-turn reconstruction match the recorded live states exactly.
  Additional tests cover auction tie-break reloads, more than 400 events, and
  pending collect timers that must not act on replay or a changed turn.
- DDL-only production build passed. The built bundle loaded the compact save,
  history and replay with no page or HTTP errors. Generated output is ignored
  and not part of this change. [Build output](../scratchpad/ddl-review/fixed/build-fixed.txt),
  [production browser output](../scratchpad/ddl-review/fixed/production-browser-results.txt),
  [production screenshot](../scratchpad/ddl-review/fixed/12-production-history.png).
- Headless Chrome exercised three-seat setup through actual controls, gear
  replacement, multi-copy trade/acceptance, movement undo/redo, save reload,
  history/replay, failed resignation and auction position selection. Prepared
  endgame positions used real construction and delivery actions for the score
  breakdown. Desktop views were checked at 1440×1000 and 1366×768; screenshots
  were visually inspected.
- Browser saves and polling were simulated and WebSockets disabled. These are
  UI checks, not end-to-end multiplayer persistence evidence.
  [Browser script](../scratchpad/ddl-review/fixed/fixed-browser.py),
  [output](../scratchpad/ddl-review/fixed/fixed-browser-results.txt).

Selected proof:
[gear replacement](../scratchpad/ddl-review/fixed/04-gear-replacement.png),
[trade quantities](../scratchpad/ddl-review/fixed/05-trade-quantities.png),
[movement undo](../scratchpad/ddl-review/fixed/06-movement-undo.png),
[history](../scratchpad/ddl-review/fixed/07-history-desktop.png),
[replay](../scratchpad/ddl-review/fixed/08-replay.png),
[resignation failure](../scratchpad/ddl-review/fixed/09-resign-failure.png),
[auction positions](../scratchpad/ddl-review/fixed/10-auction-position.png),
[score breakdown](../scratchpad/ddl-review/fixed/11-results-breakdown.png).

Proof files are local under gitignored `scratchpad/ddl-review/fixed/`.
The original checkout was left untouched. Skipped the full repository suite,
live-server checks, end-to-end multiplayer, exhaustive strategic play,
translation quality and donor pages in-browser. Earlier DDL saves require
fresh games; existing discovery/access behavior is deliberately unchanged.
