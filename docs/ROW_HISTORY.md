# ROW move history

Current behaviour and known gaps. It holds the code to account: update it when the history changes.
Paths are under `ROW/vueROW/src` unless they start with `ROW/`.

## Storage

- Entry: `[eventCode, playerIndex, secondsSincePrevious, params?, [dDollars, dCertificates, newCertTotal?]?]` (`js/ROWmodel.js` `addHistory`).
  - The optional 5th element is the actor's non-zero change in dollars and certificates (temporary + permanent) across that action and its auto follow-ups; when certificates changed, the third number is the new certificate total after the action. The controller passes the pre-action values as `before`. Hidden actions keep it too (money/certificates are public); old entries have none. `params` is `null` when only the delta exists. The server (`append_row_history`, `ROWreplay.js`) only reads indexes 0-3 and copies entries whole, so the extra element is safe.
  - `playerIndex` is -1 for admin.
  - `params[0]` is the compact action (`js/ROWserialize.js:665`). `params[1..]` are auto-run follow-up actions. Action params use the `ACTION_PARAM_KEYS` bitmask and value tables (including `choice`, with engine destinations stored numerically and `upTo` as 0/1). Trail moves also record `stepArts` (art id per step), `bankFees` (dollars paid to hazards/teepees) and, when other players were paid, `playerFees` (`{ recipientName: dollars }`).
  - `ADMIN_EDIT` params are compact `[fieldIndex, from, to]` tuples (`compactAdminChanges` in `ROWadmin.js`); object-shaped rows still load.
  - On load, older fallback/object-shaped rows are re-compacted in memory and saved in the compact numeric form (`normalizeHistoryEntry` / `normalizeHistoryParams` in `ROWfuncs.js`).
- Event codes:
  - 0-7 are system events: END_TURN, SKIP, UNDO, RESIGN, KICKOUT, REWIND, ADMIN_EDIT and RESET_WHOLE_TURN.
  - Actions are `16 + ActionType index` (`js/ROWreference.js:268-310`). Reordering the `ActionType` enum changes every saved code, and only an `EXPORT_VERSION` bump protects saved games.
- Hidden actions (`HIDDEN_HISTORY_ACTIONS`, such as card discards and objectives) keep only `[code, player, time]` (plus `null` and the delta) in public history. Their params live in the player's hidden blob and are merged back at game end (`ROWmodel.js:307`).
- History is persisted in the `EXPORT_HISTORY` slot of `gameData` and capped at 5000 entries. The client trims to the cap and folds each dropped entry's time delta into the next entry, adjusting hidden-history indexes; the server appends rows without trimming so it never shifts indexes stored in hidden blobs.
- The server appends RESIGN (`views.py:455`), KICKOUT (`:528`) and REWIND (`:608`) through `append_row_history`. That function returns the data unchanged if it cannot decode it (`views.py:303`), so such a row can be lost silently.

## Messages

Labels come from `HISTORY_LABELS` (`js/ROWview.js:155`) or `humanizeAction` (`:172`). Action rows are icon tokens built by `historyActionTokens` (`ROWview.js` ~275-449).

| Event | Emitted at | Shown as |
|---|---|---|
| END_TURN | `ROWcontroller.js:279` | closes the turn row, no bar of its own; a turn of only END_TURN (e.g. after an undo) shows a clickable ⏭ |
| SKIP | `:316` | small stop icon segment in the turn row |
| UNDO | `:223` | hidden in the panel together with the step it cancelled (`undoneIndexes`, same stack rule as the replay); the stored data is unchanged |
| RESET_WHOLE_TURN | `:333` | own compact row; label `row.history.resetWholeTurn` (added in all locales) |
| ADMIN_EDIT | `:208` | label plus `field from → to`, built in code (`ROWview.js:450`) |
| RESIGN / KICKOUT / REWIND | server (REWIND via `append_row_history` in the rewind handler, `views.py` ~654) | icon and text label; KICKOUT with a recorded kicker shows kicker chip ⚠ → kicked-out chip |
| Move | `:127` | from, disc, then every step in order with its recorded art; each other player paid shows their chip and `+N$`, and bank tolls show a Bank chip and `+N$`. The hover title lists the full path and fees. |
| PLACE_BID | | VP and points |
| BUY_CATTLE | | cards, $ and cowboys. Points and value are not shown. |
| DELIVER_TO_CITY | | locomotive → city, and certificates. Income is not shown. |
| EXTRAORDINARY_DELIVERY, MOVE_ENGINE, PAY_* | | locomotive → space number. The bare number reads like a quantity. |
| Station upgrade and downgrade | | locomotive ↑/↓ space |
| DISCARD/REMOVE_CARD and hidden actions | | card back ✕ until game end |
| Cattle and objective discards | | card → reward. The reward is parsed by regex from the enum name (`ROWview.js:238`). |
| UNLOCK_WHITE, UNLOCK_BLACK_OR_WHITE | | auxiliary icon, ↑ and the unlocked disc’s label |
| TAKE/ADD/PLAY_OBJECTIVE | | card, with ✓ for PLAY. The score is not shown. |
| PLACE_BUILDING* | | site image. The cost is not shown. |
| REMOVE_HAZARD* | | location. A cost appears only for the 2$ and 5$ variants. |
| HIRE_WORKER* | | worker and $ modifier. The total wage is not shown. |
| CHOOSE_FORESIGHT* | | the chosen Kansas City tile (worker, or hazard/teepee art), recorded at submit as `worker`/`locationArt`. Rows saved earlier keep auxiliary icon + `choice+1`. |
| SINGLE/DOUBLE_AUXILIARY | | auxiliary icon and 1 or 2 |
| PLACE_BRANCHLET | | the text glyph ● and a town |
| GAIN_*_PER_* | | source → $ or certificates |
| DRAW_* | | card back and count |
| Anything else | | regex rewards, often empty, so the row shows the translated label as text |

## Rendering (`components/HistoryTab.vue`, `components/HistoryTokens.vue`)

- `groupTurns` (`js/ROWhistory.js`) groups entries into turns: one player's entries up to and including END_TURN; SKIP is a mid-turn step and stays inside the row. System events (UNDO, RESET_WHOLE_TURN, ADMIN_EDIT, RESIGN, KICKOUT, REWIND) are their own compact rows and close an open turn.
- One row per turn: player chip, then one inline segment per action (thin divider between), then the `DD/MM HH:MM` time of the last entry. Each segment is its own button: click seeks in replay mode and otherwise highlights its targets (`js/ROWhistory.js`); it carries `currentReplay` and keyboard access. Auto follow-ups are nested after the main action behind a dotted left border.
- Segments end with `+3$` / `−2$` and certificate-icon `+X (new total)` / `−X (new total)` tokens from `entry[4]` (`historyDeltaTokens`).
- Position numbers (engine and station spaces) use the `historySpace` box style so they do not read as quantities.
- Start-of-game and final-scores boundary rows remain; the final row shows each player's chip and score.
- Cities, Kansas City and the start space have no artwork, so they show a crop of the board (`historyPlace` in `ROWview.js`); towns still fall back to a text box.
- trail art ids (`fromArt`/`toArt`/`stepArts`/`locationArt`) fixed the old "images read the current board" problem for new rows; rows saved before `stepArts` fall back to the current board for intermediate steps.
- The newest/oldest toggle reverses rows (turns).
- `ReplayArea.vue` renders the same tokens through `HistoryTokens.vue` instead of a text join.
- The panel is a 500px overlay at z-index 9999. All rows are rendered and recomputed on every `store.version` change.
- Debug users (`DEBUG_USERS`, including admin) see the raw stored history entry arrays as compact JSON under each history row, except during replay, mirroring RNB.

## Why it was inadequate (original review; status in brackets)

1. **Not clear.** [partly closed: spend/gain deltas, nested follow-ups, distinct position style, trail move path, bank tolls and fees paid to other players; other per-action costs such as objective score are still not shown] Gains and costs are missing for most actions: income, wages, building cost, objective score. Follow-ups merge into the main action. The ↑ glyph and bare numbers are ambiguous.
2. **Not language-independent.** [partly closed: RESET_WHOLE_TURN label added; location names, the admin detail and the hover `label — time` are still built in code]
   - RESET_WHOLE_TURN, the ADMIN_EDIT detail, location names (title-cased keys) and the `label — time` hover are English or built in code.
   - Many actions fall back to a text label because they have no tokens.
3. **Too tall.** [closed: one row per turn, no END_TURN bar, smaller icons]
   - Every action is its own card about 50px tall, and every turn adds an END_TURN bar.
   - Nothing groups a player's turn into a single row.
4. **Fragile.**
   - Codes depend on the order of the `ActionType` enum.
   - Location images read the current board, so old rows change when the board does (`ROWview.js` ~217).
   - Server-side appends fail silently (still open).
   - The replay label duplicated the tab's logic [closed: shared `HistoryTokens`].

## RNB reference (what to copy)

`RNB/vueRNB/src/components/History/HistoryEntry.vue`:
- Each event computes its display fields once (`computedEntry3`, :159).
- One entry holds the action **and its consequences**: for example, mine production renders hex → building → resources, and ⚡ plus the doubled resources (:1192-1222).
- Counts are drawn as repeated icons. Players are colour chips (`mainEntryPlayer*`). Locations use `MiniHex`. Turns are black separators.
- RNB is no more compact than ROW: each entry has a header line for the time. What to take from it is completeness, not density.

## Target (done unless noted above)

- One row per player turn. It ends at END_TURN, so the bar is gone: show the player chip at the start and the time on the right.
- Inside the row, one segment per action, with its follow-ups nested and set apart by a thin divider.
- Every segment shows what was spent and what was gained, as icons with counts: $, certificates, VP and cards.
- Use distinct icons for upgrade, unlock and Simmental, and a space or track icon in front of position numbers.
- Text only in the hover title, and always through `$t`. Add `row.history.resetWholeTurn`.
- Tests: extend `js/ROWhistory.test.js` for each new token rule, and `components/HistoryTab.test.js` for the per-turn grouping.
