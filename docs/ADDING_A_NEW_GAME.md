# Adding A New Game To The Site

For the implementation workflow, UI conventions and lessons from URR's development history, use [the add-new-game skill](add-new-game/SKILL.md). This page is the site-wiring checklist; verify specific commands and donor patterns against current code.

If the game is being built with a Rust backend, follow the [Rust backend guide](rust-backend.md) alongside this checklist. LBR is the reference implementation.

Every game is one Django app named after its 3-letter game code, registered in a handful of shared lists. Use an existing simple game as your template — **`WEB`** (or `DDL`/`URR`) is the cleanest reference; `RNB` shows solo/map handling and `FCM` shows the most complex case (modules, stats). When unsure how something should look or behave in the UI, look at `FCM` first: it is the most complete game. Do not copy from unfinished games; if unsure whether a game is finished, ask the user.

The values below are a checklist; grep each item to see it in use in existing games.

## 1. Pick the code and create the app

1. Choose a unique 3-letter code, e.g. `XYZ`, matching an actual board game name.
2. `django-admin startapp XYZ` (or copy the layout of `WEB/`: `views.py`, `common.py`, `models.py`, `urls.py`, `templates/`, `static/`).
3. Add `"XYZ",` to `INSTALLED_APPS` in `OnlineBoardGamers/settings.py`.
4. In `OnlineBoardGamers/urls.py` add `path("XYZ/", include("XYZ.urls")),`.

## 2. Register the game code in the shared registry

The code must appear everywhere the site enumerates games:

- `Lobby/sharedFunctions/sharedRefs.py` → `SR_GAMES_CODES_AND_NAMES_CHOICES` (display name + code; drives choices, game name display and stats filters). Changing the choices also needs `manage.py makemigrations Lobby` — `makemigrations --check` fails otherwise.
- `Lobby/models.py` → `Game.PRESENTER_MAP` (code → presenter class) and the `startingOptions` HTML helper import if you add one.
- `Lobby/views.py` → `GAME_NAMES_MODELS` (player profile, join links, delete-game and fair-play loops), plus `stats()` `game_codes` / `GAME_META` from section 9.
- `Lobby/gameViewHelpers.py` / middleware — the `ForceTrailingSlashMiddleware` game-code list in `Lobby/middleware.py` if game pages live under `/XYZ/`.
- Option icons: call your `SR_getXYZstartingOptionsHTML` from `SF_serializeGame` (`Lobby/sharedFunctions/sharedFunctions.py`) and from the tournament list views in `Lobby/views.py`, or lobby/tournament rows show `[None]`.
- Admin: add `XYZgame` (and `XYZMiniTournament` if mini tournaments are supported) to `Lobby/modelProxies.py` and register them in `Lobby/admin.py`; proxies need an app migration (`manage.py makemigrations XYZ`, e.g. `URR/migrations/0002_urrminitournament.py`).
- `Lobby/templates/Lobby/gameDisplay/gameIcons.html` (game icon) and `Lobby/templates/Lobby/admin/DBO.html` (admin show-page link).
- Tournaments: `start_next_any_tournament_round` in `Lobby/sharedFunctions/sharedFunctions.py` dispatches per game code — without a branch every generated game falls into the legacy call and 500s.
- `siteUtils/AutoSiteSweeper.py` → `GAME_CODES` (stale-game deletion; add it to `SINGLE_WINNER_GAMES`/`AT_LEAST_ONE_WINNER_GAMES` only if its end-game always marks winners).
- `siteUtils/AutoTournyStart.py` → `GAME_CODES` if season tournaments should be generated for it.
- Stats scripts in `siteUtils/` if you want a stats page.

## 3. Game creation

Create `XYZ/common.py` with `create_xyz_game(request, tournamentObj=None, ...)` — copy `WEB/common.py::create_web_game` as your template. It must:

- require POST for normal creation (`400` otherwise),
- read the invited players from POST for every seat the page can render (`player2..playerN`, where `N` is the highest value of the `playerNumber` select — not a shorter fixed range such as `range(2, 6)`), validate with `SF_validatePlayers(request, usernames, max_players, allow_creator=False)` (`Lobby/sharedFunctions/sharedFunctions.py`) — this enforces "cannot invite yourself" and "cannot invite unknown users",
- support the tournament path (called by `SF_createNextRoundGamesSetup` with `tournamentObj` + pre-assigned usernames) which returns the new game id instead of a redirect,
- create the `Game` (set `gameCode="XYZ"`, `latestUpdate`, `zoomLevels` sized to max players) and one `GamePlayer` per seat inside `transaction.atomic()`,
- call `presenter.startGame(request)` for auto-start cases (tournament, training/practice games, solo `playerNumber == 1`),
- send invite notifications through `presenter.sendInviteNotifications`,
- redirect to `indexListType` (`current` for started games, `waiting` otherwise).

Then add the create page:

- `Lobby/templates/Lobby/createXYZ.html` (copy `createWEB.html`). It comes with the shared create-page pieces already wired in: `Lobby/createGamePage.js` (autocomplete, `getCookie`, `removeOption`/`addOption`, `setKickoutOptions`, `showSeats`/`clearSeatNames`, `validateGameType`), `Lobby/createCommonOptions.html` (the Common Options card, parameterised by the practice-game sentence) and `Lobby/kickoutOptions.html` (translated kickout labels). Keep only the per-game `validateOptions` / `selectPlayers` / `initGameCreation` in `Lobby/createXYZ.js` - do not copy the shared helpers into it.
- Call `autocomplete()` on every seat input the page can show (`player2` through the highest seat), not just the first few. A seat without it still accepts a typed username but shows no suggestions (RNB shipped this way for 6-player seats 5 and 6).
- Only render a Game Options card when the game actually has options. Do not ship a placeholder "options will be added here" card. If the page ends up with two cards, add `setup-cards-grid-two` to the grid so a wide screen does not leave an empty third column.
- `createXYZpage` view in `Lobby/views.py` (copy `createWEBpage`; it also implements the rematch/`gameID` prefill). The rematch page must re-tick the game-type checkboxes from `startingOptions` (102 practice / 110 learning / 120 experienced) and restore the practice-game shadow seat names; `Lobby/static/Lobby/createURR.js::initGameCreation` is the reference.
- routes in `Lobby/urls.py`: `createXYZpage/` and `createXYZpage/<int:gameID>/`, plus `createXYZminiTournament/` and its view/reverse entries if mini tournaments are wanted. The mini route reuses this same create page with `MT_Creation=True` and creates a `Tournament`, not a `Game` — see section 10.

## 4. Presenter

Add `class XYZpresenter(GamePresenter):` in `Lobby/presenters.py` and register it in `PRESENTER_MAP`. Start by overriding only what differs:

- `startGame(self, request)` — copy the per-game pattern (set `ACTIVE`, shuffle seats by `playerOrderSeed`, set `is_current`, `serverCurrentPlayerNamesInTurnOrder`, then `_sendStartGameNotification`).
- End-game handling: `XYZpresenter` implements the end-of-game submission branch (winners, stats, `SN_M_sendEndGameNotificationAnyGame`).
- Skip inherited notification/voting behaviour unless the game needs it — the base `GamePresenter` covers invites, your-turn notifications, kickout timing and votes.

## 5. Views, urls, models, templates

Mirroring `WEB/RNB`:

- `XYZ/constants file` (`RNBconstants.py` / `FCMconstants.py` style): `PHASE_*` ids and any `SO_*` starting-option ids.
- `XYZ/models.py`: any game-specific tables (e.g. `RNBmap`); `migrations`.
- `XYZ/views.py` with:
  - `showXYZgame(request, game_id)` — thin wrapper over `build_show_game_data(...)` from `Lobby/gameViewHelpers.py`, rendering your shell,
  - `XYZdata(request, dataType)` — polling data endpoint (`JsonResponse` of state + `latestUpdate`; keep it light — the client compares `latestUpdate`),
  - `processXYZturn(request)` — **must** wrap your inner handler with `process_game_with_mutex(request, _processXYZturn, mutex_prefix="processTurn_")` and honour the `latestUpdate` check / `syncError` convention,
  - `sendChatMessageXYZ`, `saveNotesXYZ`, `saveZoom`, `castVote`, `bugEntry` — one-line wrappers around the shared helpers (`process_game_with_mutex` + `shared_*` functions),
  - `createXYZgame(request)` — POST-only wrapper delegating to `common.create_xyz_game`.
- `XYZ/urls.py` with `app_name = "XYZ"` and the routes above.
- `XYZ/templates/XYZ/showXYZgame.html` — shell template loading the client bundle and passing the init payload (copy `RNB/templates/RNB/showRNBgame.html`; `WEB/templates/WEB/showWEBgame.html` shows the block structure), plus a `XYZhelp.html` that extends `Lobby/help_shell.html`. Every value must be valid JavaScript: quote strings with `escapejs` and pass JSON blobs as escaped strings the client parses, because one unquoted value breaks the whole init script (the client then never gets `latestUpdate`, `pov` or `name`). The live site's reverse proxy runs Rocket Loader, which rewrites module scripts and reorders the page's inline/init and shared scripts; add `data-cfasync="false"` to every script tag on the game page (the shared `Lobby/common/*.js` files, the production module bundle, and the inline `initData` script), e.g. `<script type="module" crossorigin="" data-cfasync="false" src="{% static 'XYZ/XYZvuedist/main.js' %}">`. Keep the attribute before `src`; otherwise Rocket Loader logs a "preloaded but not used" warning and can run the client before `initData` exists.
- Hidden state is three separate tiers. Only public information belongs in `gameData`:
  - **Public**: the board, face-up markets/tiles, player supplies, played/face-up cards, counts that everyone can see. This is the normal compact `gameData`.
  - **Hidden general** (`Game.serverData`): common secrets such as draw-stack order, supply piles, RNG state, the opening recipe and any server-only deck. Store one opaque blob per game; the server must never decode it. Deliver it only to the current player (plus training/admin).
  - **Hidden personal** (`GamePlayer.hiddenData`): that seat's own hand, draw/discard order, private objectives, automa deck and other private state. One opaque blob per seat; deliver it only to that seat (plus training/admin).
  - **Known personal**: what a particular viewer has learned about other seats (revealed cards, known item counts, private action details). If every viewer can derive the same facts from public history, derive them on the client instead of storing anything. If the game tracks per-viewer knowledge (KFW's hidden-information levels are the reference), keep it in that viewer's own `hiddenData` under a separate key such as `known`, and deliver it only to them. Never copy one viewer's knowledge into every player's state or into `gameData`.
- Keep `gameData` compact: replace hidden cards/tiles with null placeholders of the same length so hand counts, draw-pile counts and backs still render; put the real arrays in the hidden blobs. The engine must tolerate null/unknown cards for seats the viewer is not allowed to see.
- Delivery and saves: spectators and non-participants get only public `gameData`. A participant gets their own `hiddenData` and their own known-personal data; `serverData` only while that participant is current. The training owner gets every seat's hidden state; game admins may inspect all seats. On save, accept hidden blobs only for the writer's own seat, the current seat, an AI/missing seat being driven, or the training owner/admin; preserve every other seat's stored blob. Use `Cache-Control: private, no-store` for responses containing hidden data.
- Rewind must snapshot `[public, serverData, {seat: hiddenData}]`; restoring a point must restore all seats, not just the requester's. A rewind response projects only the requester's view.
- Final scoring needs every seat: add a final-reveal request that the current player (or the training owner/admin) calls before the `FINISHED` save; the client merges all hidden state, computes scores, then saves. The presenter's `endGame` clears `hiddenData` but may keep the opening in `serverData` so finished-game replay still works. Finished public history may merge private action details at that point.
- Practice games: gate the client's training flag to the creator/participating seat, not to every spectator of a training game. The training owner receives all seats, all boards are face up, and their saves write all seats; another viewer of the same practice game must still receive public data only.
- Existing games need a one-time backfill that splits full payloads and rewind points (`ROW/management/commands/backfill_row_hidden.py` is the worked example). Old plain-JSON/pre-compression saves cannot be split; report and reset them.
- KFW is the reference (`Game.serverData` bags, `GamePlayer.hiddenData` `[meeples, skills, hiddenHistory]`); ROW is the worked example for the public-shadow/null-placeholder + common/player split. Never put hidden or known-personal state in `gameData` or `moveDataJSON`. Copy-to-practice still needs the hidden blobs remapped onto the practice seats; ROW blocks it until that exists.

## 6. Client

After copying a donor's files, grep the new app for the donor's game code, name and dev-server port. A leftover port in the show template silently runs the donor's client.

### Show-page shell

The game page must look and behave like the site's established game pages. Game-specific artwork and interactions do not authorize a new theme for navigation, buttons or page chrome. Apply this section to shell corrections too, without rewriting rules or persistence.

There is no shared game-shell component or stylesheet to import. Copy and adapt the donor components and local styles below, changing game identifiers, translations and bindings. Name the donor in the implementation plan. The newest game is not automatically a style reference; a bespoke `TopBar` with similar labels does not satisfy this requirement.

**History, replay, resign and game over follow the site's common game page**, shared by RNB, KFW, WEB, CNS, IND, TGZ, BUS and FCM. Pick the sibling closest to your game (board, player count, hidden information) as the donor, and check one or two others in a browser before writing UI. Where they agree, that is the convention. Where they differ, the difference usually comes from the game, so choose what suits yours and say why. URR and DDL have their own history and resign layouts, so do not use them as references for these:

- History panel (`HistoryTab.vue` + `HistoryEntry.vue` in those games): pinned on the left under the menu with `top: 60px` and `margin: 0` so it touches the menu, with an Oldest/Newest first toggle. Each row is a boxed card with a small right-aligned timestamp, the player's colour tag and name, the action text, and any action details below. Start-of-game and final-score cards are black.
- History storage: oldest-first rows `[event, playerIndex, secondsSincePreviousEntry, params]` written through one `addHistory(event, playerIndex, timeOffset, params)` helper, with player indexes and no keys or absolute timestamps. Omit `params` for turn/system events; store `[action, ...followups]` for actions and the change list for `ADMIN_EDIT`, so replay reads structured data without duplicated display strings. Derive labels and details at render time. Append server-side resign/kickout/rewind rows in the same shape; both sides compute the delta from the game-creation timestamp.
- Opening history: the panel fades in, and on wide screens the board slides right (`.slideRight` in their `App.vue`) instead of being covered. Respect reduced motion.
- Replay: the sibling's `ReplayArea.vue` for the step bar and controls; the replay data rules are in [Other client rules](#other-client-rules). Replay steps in the page without reloading it, also for server-engine games ([rust-backend.md](rust-backend.md)).
- Resign: a button in the action area on the viewer's own turn (RNB, KFW, WEB, NTR), never in practice or finished games. It is not a top-menu item.
- Game over: an overview with a breakdown, not a bare rankings list (see the game-over bullet below). ROW's results table and URR's `GameOverview.vue` show per-category breakdowns; RNB also closes the history with a final-scores card.

Use URR/WEB below for the header shell and button styles.

| Element | Required pattern and source |
| --- | --- |
| Header structure | Copy [URR TopMenu.vue](../URR/vueURR/src/components/TopMenu.vue): `#top` contains `#menu`, `#topInfos` and `#topRight`. Keep the approximately 60px dark `#333` header, icon-and-label navigation, centered game/phase/player information, and viewer/connection/zoom area. Assess width against the board instead of blindly copying URR's minimum width. |
| Header width and viewer | `#top` must never scroll: no `overflow-x`, no fixed `min-width`. Let `#topInfos` take the remaining width (`flex: 1 1 auto; min-width: 0`) and ellipsize long game/player text, so menu items, viewer name and zoom stay visible at 1366–1400px. Show the viewer's username as text beside the `#WSstatus` dot, including for spectators, not as "Spectator" or a bare player marker. Order the zoom controls whole-map/fit, zoom in, zoom out. Keep labels short ("Prices", not "Land prices"), and show each turn-order player's marker followed by their display name. |
| Menu controls | Use `.topMenuItem`, `.topMenuItemSelected`, `.menuDivider` and `.hasNotes`. Items have transparent backgrounds, roughly 38px icons and labels underneath; selected/hover states use the donor's light-blue treatment. Use real buttons for toggles, links for navigation, translated labels, `aria-expanded` for panels, visible keyboard focus and appropriate disabled states. Do not copy older clickable-span semantics. |
| Utilities and panels | Preserve Home, Chat, Bug report, Next game, Rules/help, Notes, History, Replay and Rewind where supported and eligible. Follow participant/spectator and game-state visibility rules. Wire actual handlers; panel look and motion follow the common game page (above). Resign lives in the action area, not the menu. Dummy controls or omitting site utilities for a first version are incomplete integration. Trace actual routes and init data, including `nextURL`; do not guess creation URLs. |
| Turn status | Place the shared full-width status bar directly below the header (`Lobby/static/Lobby/common/GameStatusBanner.vue`, wired like [BUS App.vue](../BUS/vueBUS/src/App.vue)). On your turn show a "YOUR TURN" badge and the current action; otherwise show the acting player's colour chip, display name and action. Use the same bar for "Game over" and "Replay". Reuse the action panel's title helper so the bar and the panel cannot disagree. |
| Action buttons | Default to `.actionsLineButton` from [WEB App.vue](../WEB/vueWEB/src/App.vue): `margin: 10px`, `width: fit-content`, `border: 2px solid green`, `border-radius: 5px`, `font-weight: bolder`, `padding: 5px`, light-grey hover and dark-grey active backgrounds. In dense panels, keep component-scoped margins and padding instead of the 10px margin, as URR does. Preserve native focus/disabled behavior or the donor's explicit states. No yellow/ghost buttons or invented palette. Buttons are only for choices with no on-screen object; see [Interaction](#interaction-click-the-game-not-buttons). |
| Page and footer | Copy zero body margin, Arial/sans-serif typography and light-blue `#d4eafd` page background. Keep artwork within the game area; do not theme the shell with gradients, gold controls, new fonts or decorative shadows. Copy [FooterBar.vue](../WEB/vueWEB/src/components/FooterBar.vue), its `#footer` styles and the normal loading shell. Retain implementation, artwork/permission and icon credits as applicable. |
| Viewport | The page is a fixed-width canvas: `<meta name="viewport" content="width=NNNN, interactive-widget=resizes-content">` with your design width (FCM 1050, URR 1400, LBR 1460). A phone then shows the desktop layout scaled down; there is no responsive reflow and no `max-width` media queries for small screens. Do not copy `width=device-width`. |
| Page background | `#wholeMiddleArea` is light blue (`#d4eafd`) when it is your turn and for spectators, grey while a seated player waits for another player's turn and while replaying, with a 1s colour transition. Practice games stay blue. Do not grey the game-over screen. |

#### Icons and SVG

- Reuse the menu SVGs from [WEB's images](../WEB/static/WEB/images): `icon-house.svg`, `icon-chat.svg`, `icon-stop.svg` (bug report), `icon-nextGame.svg`, `icon-rulebook.svg`, `icon-notebook.svg`, `icon-scroll.svg` (history), `icon-replay.svg` and `icon-rewind.svg`. Copy needed assets into the new game's static images directory and adapt [URRview.js](../URR/vueURR/src/js/URRview.js)'s build-resolved image lookup. Do not introduce a new icon pack, hand-draw substitutes, or replace navigation with emoji or text-only buttons. Resign and game-specific icons may use donor raster assets.
- Decorative icons beside visible labels use `alt=""`; icon-only controls need an accessible name. Preserve selected/hover icon treatment and icon credits. Verify asset loading in the production bundle as well as development.
- For a scalable fixed-map board, inspect [URR MapArea.vue](../URR/vueURR/src/components/MapArea.vue) and [WEB MapArea.vue](../WEB/vueWEB/src/components/MapArea.vue): an SVG `viewBox` places artwork, targets and markers in one coordinate system. Reuse supplied board artwork through an image layer; do not redraw the printed board as invented SVG art. Keep geometry separate from rules and saved state, with keyboard-accessible targets. A different renderer needs a game-specific reason; it does not justify different site chrome. A shell correction need not replace a working board renderer.

#### Interaction: click the game, not buttons

The page speaks the table's language, not the engine's. Mapping engine options to buttons one by one gives a UI that works and that every playtest then picks apart: sentence-long buttons, choices far from the click, places named but not lit, results without causes, and pieces that look bolted on. Design each decision kind from the table first, then check it against this list:

1. Ask once, choose short. The instruction asks the question ("Hire whose writer as Superintendent of Trade in China?"). Each choice shows only what differs: a player chip (seat colour and name), an amount chip, a space. A button that repeats the whole question ("Hire SHADOW's writer in Madras as …") is a bug.
2. Choose where you clicked. Follow-ups to a click (whose piece, how much, which ability) open as a chip bubble or a small popover at that spot, never in the action strip.
3. Light what you name. Every place an instruction mentions is highlighted on the board. If nothing glows, the instruction is wrong or the target is missing.
4. Say what happened and why. Every result names its cause and outcome ("Special Envoy: success (a 1 or 2 succeeds)") and uses the page's visual style (drawn dice, not a text line in a corner).
5. Draw it like the board. New elements (chips, dice, bubbles, popovers) share the pieces' border, shadow and type. Anything that looks pasted on gets redone.
6. Keep the site's turn controls: Undo, Reset turn and an explicit End turn, as in FCM.
7. The action strip holds only the instruction and the buttons that have no object (Done, Skip, Undo, Reset turn, End turn).

Before handing over, screenshot every decision kind as the deciding player and check each against this list. Do not rely on the owner's playtest to find these one by one.

Players make a move by clicking what they would touch at the table: a region, road or square on the map, a card in the market, hand or tableau, a piece, a player's board. A generic list of labelled buttons ("Buy X", "Place road on A – B", "Tax Alice") is not an acceptable UI, even if it covers every engine option.

- Click targets: the map is one SVG `viewBox` with a transparent hit shape per target. Legal targets get a highlight class, a pointer cursor, `role="button"`, `tabindex` and Enter/Space handlers. Non-targets are not clickable. Examples: URR `MapArea.vue` (`areaHit` polygons with mode classes `actionSite`, `reachable`, `removalTarget`), RNB `MapArea.vue` (`.highlightPath`), WEB `MapArea.vue` (`selectableSquare` over `store.context.indexesToHighlight`), FCM `MapHighlight.vue` (`.higlightSquareToClick`, spelling as in the code).
- Cards and tiles: legal ones are highlighted and clickable; selected differs from legal. Examples: WEB `AvailableTiles.vue` (`selectableTile`) and `PlayerTable.vue` (`selectedTile`), FCM `ActionArea.vue` (`.selectable`, `selected`). Keep card inspection (magnifier or the inspector) separate from choosing.
- One choice per target: choose it on click. Several on one target (play left/right or discard; several card abilities): open a small menu on that target, not a global list.
- Buttons remain for things with no object: done/end turn, pass/skip, yes/no, confirm/cancel, undo, amounts, resign/kickout. Use `.actionsLineButton`.
- The engine's option list is not a UI. Before drawing, group options by what they act on: one target, one recipient, one amount. More than a few amounts become one number control (stepper or slider) with a confirm button that says what it does ("Allocate £3 to Trade"). A choice made of two parts (For/Against plus cash) is a toggle plus that control, never every combination as buttons.
- Some decisions toggle a selection and then confirm it (pick regions, then declare). Show the selected items differently from legal ones, and name the confirm button after the action ("Declare trade"), not "Yes".
- Off-turn actions (gifts, trades, binding transfers) get one compact control, such as a "Give…" popover: recipient, then amount or card. They do not go as a list in the action strip.
- Highlight style: legal targets get a light tint, an outline following the printed shape and a glow on hover/focus, the same for every target kind. Never fill a target with an opaque box over the art. A state or zone the board does not print (an off-map area, a track kept elsewhere) gets a deliberate panel placed in empty space, shown only when the state says it exists. Do not guess a spot across printed lines.
- Small pieces on busy art (pawns, cubes, markers) get a thin dark border and a slight shadow. Tooltips need no special cursor: no `cursor: help`.
- Rules stay in the client engine: it lists the legal options; the view only maps each option to its target (PPF `labels.js::optionTarget`) and highlights those. Clicks still go through the engine, so a highlight is a hint, not the guard.
- Write labels for a player who does not know the game. Labels take the decision kind and the game's data names ("Buy ally Sikhs", "Spend £3 on trade (3 dice)"), never raw engine words ("Presidency 0", "Amount: 3", "to_company true") and never a bare "Yes". Every decision kind also gets a one-line instruction in the action strip saying what to do and where ("Spend cash to vote For or Against the law below, or Done to stop"). If the targets are below the fold, the instruction says so. When a decision has no exit because a rule requires continuing ("spend until £2 remains"), the instruction states the stop condition. Keep a test that every decision kind has a title and an instruction.
- Show every random result and automatic step. Each roll (dice, target, outcome) appears next to the action and in history. Phases that run without a decision (income, events, upkeep, attrition) leave a history summary of what changed. Otherwise a returning player sees results without causes. Show a roll only with the action that caused it; a "last roll" that lingers into later decisions reads as their result. Report outcomes, not just their effects ("Law failed", "Invasion succeeded, loot £4"), including why the game ended.
- Prompts that ask for consent or confirmation say who asks, for what, and at what cost ("user2 asks you to back their £3 against the law"). An instruction names the buttons by their exact labels. A control with a single legal value is a single button: no slider for one amount, no toggle for one side.
- Place pieces where the rulebook puts them (on a border, beside a stack, facing a target), and keep printed names and other pieces readable. Check every piece position in a screenshot against the rulebook text, not against the code's coordinates.
- Show state with game art and icons, not prose: pieces drawn on the map in player/faction colour (FCM `boardHouseImg` with a count overlaid, URR `assets.getPlayerMarkerImage`), money and resources as an icon with a number (URR `CurrencyText`/`CurrencyIcon`), card spies/markers as pieces on the card. Text belongs in tooltips, aria labels and history. No "Map pieces" text list instead of drawing the pieces.
- Layout: design for a 1440x900 window. The central play areas (map, market or other shared board) take most of the space and are fully visible below the header without zooming or scrolling; the action strip is compact and must not push the board down. Player boards/courts go beside or below them.
- Use the game's own icons, exactly as the rulebook defines them. Before drawing any icon, find it in the rulebook, board or cards and extract it (crop the board/card art or render the rulebook PDF page) into `<GAME>/assets/icons/`. A stat chip uses the icon the rules tie to that stat (in PPF the suit icons drive hand size, court size, tax shelter and military stars; money is the rulebook's coin). A generic coin, star or shield that only looks similar is wrong; "we had not extracted it yet" is not a reason to invent one. Look at every extracted icon enlarged and in the page before using it: a crop that cuts off part of the emblem is wrong.
- Show every piece of game state as the component the physical game uses, where the game puts it: regime/round cards in their printed board box, favor or bonus cards as card art in the holder's area, loyalty with the faction emblem. Plain text for a state that has a printed component is unfinished.
- Look up what an icon means in the rulebook before choosing it. Pick the icon the rules tie to that stat (PPF: hand size comes from intelligence stars, so the eye; court size from political, so the hat), not one that merely looks plausible.
- Take player and faction colours from the printed art, not from memory.
- Treat the assets README's unused list as a checklist: each unused component means either a missing UI feature or a deliberate omission, and the README says which.
- Check every visual enlarged and in the page yourself, including work done by subagents: their "verified" is not a check.
- Never cover important card or board art with overlays. Put information where the physical game puts it: PPF prints market prices as a cost row above the market columns, so the UI does too; tokens sitting on a card go in a small corner badge.
- Player boards: the header shows the name in the seat colour, a marker for whose decision it is and one for the viewer's own board, with stat icons that have tooltips. Repeated components (identical starting cards) collapse into a stack with a count. Boards share the width evenly.
- Site-wide features (game votes, rewind, chat, notes) go where FCM puts them. The delete-game and exclude-from-stats votes sit at the bottom of the Rewind panel, as in FCM's `TopMenuViews.vue`, not in the action strip.
- Card captions under card art make cards of uneven height when names wrap; the name is on the art, so put it in `aria-label`/`title`.

#### Game assets

Source art (print files, rulebook, expansion files) lives in `<GAME>/assets/`, organised by kind (`board/`, `cards/fronts`, `cards/backs`, `icons/`, `rules/`, `expansion/<name>/…`) with a short `README.md` saying what the frontend uses. Do not leave a `tempAssets/` dump: move what you use into `assets/` during development, and check every card or piece the engine can show has art (expansions included).

#### Verify visual consistency

Compare donor and new page in a browser at the same desktop viewport. Locally, use headless Chrome with the dev accounts `user1` / `user1` (and `user2` / `user1` for a second seat): log in, create a game of the new type, join with the second account, play a few turns, then screenshot your game next to its donor with history open, during replay, on the game-over screen, on your turn (resign visible) and on the other player's turn. These accounts exist only in local development. [tools/playtest](../tools/playtest/README.md) has a headless Chrome driver, a session helper and a game-creation example for this. Check header structure, icon sizes/labels, font, background, button states, panels, footer, zoom and long content. Include participant and spectator views, keyboard focus and an open utility panel. Similar component names or a History button do not establish visual consistency. Record the donor and comparison evidence; if browser comparison cannot run, report the shell as unverified.

Judge layout from screenshots, not from the code. After each layout change, take screenshots at 1440x900 and 1920x1080 as the deciding player and as a waiting player, with every popover and panel open, plus one with phone emulation (`cdp.mjs --mobile 1`). Look at them enlarged: scrollbars inside the board, clipped popovers (`overflow: hidden` on a parent), controls pushed off the strip, the board pushed down by stacked rows, and repeated text from separately built components. Review the whole page as one composition at the end of each round.

Playtest early, before polishing, with two kinds of run:
- A deliberate playtest: a person or agent plays purposeful moves through every phase with the rulebook open and judges the flow against it. This finds rules bugs, dead actions and confusing decisions.
- A random sweep: random legal moves across player counts and scenarios, loading each position as the acting and a waiting player, to find crashes, console errors and stuck positions.

A helper that says "verified" has not checked anything unless it looked at the screenshot and clicked the target in a real game. A unit test of the option-to-target mapping is not a click.

LBR's initial implementation illustrates the gap this contract closes: a custom gradient `TopBar.vue`, Trebuchet typography, yellow/ghost buttons and text-only navigation passed the old vague instruction to match the site. Those choices must not become a donor for future shells. Game-specific board artwork is a separate concern.

### Other client rules

- Replay must be rebuilt from the compact history actions, not from saved state snapshots. Reset to the opening state and apply the same model mutations (`_core` helpers) that live play uses, one history entry at a time; snapshot each reconstructed position in memory for the slider. RNB's `RNBreplay.js` is the reference. Never append a full model snapshot to each history entry: `history` is written into every save, so per-action snapshots make `gameData` grow with the whole game state on every move. Keep the in-memory replay points raw (no msgpack/base64) so the slider reloads one per drag, and expose `/GAME/<id>/replay/<step>/` for copied links. KFW's `KFW/vueKFW/src/js/KFWreplay.js` now follows this pattern and is the compact-history example.
- Persist through a compact `funcs.exportXYZmodel(forGameOver)` (ROW's `ROW/vueROW/src/js/ROWfuncs.js` is the reference), not through the in-memory snapshot. Return gzip level 9 + base64 of a versioned positional tuple: `[version, compactState, history, turn, compactOpening, displayNames]`, with the slot numbers in the client reference constants (`rf.EXPORT_*`). Compact state uses `rf.STATE_*`/`rf.PS_*` slots, stores every enum as an index into an `rf.*_VALUES` table, uses player indexes instead of player names outside the one player list, stores cattle cards, Kansas City tiles and hazards as value tuples, omits empty trail/city entries and printed station fields, and rebuilds defaults plus the city strip in `importXYZmodel`. Only user names, display aliases and genuine user text may remain as strings. History uses numeric event codes: system events are `rf.HIST_*` (0-15), actions are `rf.actionCode(ActionType)` (from `rf.HIST_ACTION_BASE`), and action parameters use the `rf.ACTION_PARAM_KEYS` mask/value layout rather than objects with keys. For example, a move is `[rf.actionCode(ActionType.MOVE), 0, 36, [[rf.ACTION_PARAM_BIT.steps, [locationIndex]]]]`; a turn end is `[rf.HIST_END_TURN, 1, 4]`. Action codes follow `ActionType` order: append actions only, and bump `rf.EXPORT_VERSION` plus a migration if the order changes. `forGameOver` drops turn-only slots such as the action stack and RNG state; keep the opening snapshot, history and any bot state that still affects final scoring or the final screen. Server code that edits `gameData` (resign/kickout/rewind history appends) must use the matching `rfROW.EXPORT_*`, `rfROW.STATE_STATUS`, `rfROW.STATUS_*`, `rfROW.HIST_*` and `rfROW.SETUP_RECIPE` constants in `ROW/ROWconstants.py`, decode gzip+base64, edit, and re-encode; never `JSON.stringify` an already-exported payload or reintroduce a name where an index belongs. Add a round-trip test that exports every action and compares the rebuilt position and final scores, plus a compressed-payload test for the server-appended rows. Render `gameData` into `window.initData` as an opaque escaped string (`initData.gameData = "{{ gameData }}"`); never `JSON.parse` it in the Django template, because production payloads are gzip+base64, not JSON. There is no legacy plain-JSON reader: import accepts only the current compressed version.
- Store the opening as a setup recipe instead of a second full state: `[rf.SETUP_RECIPE, seed, [playerIndex, ...]]`, where the indexes are the original input order mapped onto the current player list. Capture that original order in `store.setupPlayers`; never use `state.players` after setup, because `Game.start` shuffles/reorders it and the seed would rebuild a different opening. The setup bags, shuffles and orders already live in the engine's `Game.start` and reference data, so replaying the seed rebuilds them exactly; duplicate bag definitions in `reference.js` are not needed. `importXYZmodel` calls `Game.start` with the recipe plus the compact state's options, so options and edition are not stored twice. Keep the full compact opening only for copied/custom positions (training copies), where the seed does not describe the position. The server cannot expand a recipe, so never put one in the compact-state slot of a server-created rewind point. Trim trailing null/default slots and rebuild fixed-length arrays (stations, job-market rows) from their reference length on import; do not write a null just to keep a slot position. Keep the full final board in a game-over export (job and cattle markets, train and trail positions, hazards, teepees, buildings, RTTN medium towns/branchlets, foresights, objective market, player supplies and the turns/stops statistics); only the action stack and RNG state are turn-only and get dropped.
- Copy-to-practice must not leak hidden information: `/createGameCopy/` always adds the training option, so sanitise the exported state in the client before posting it. Keep the copier's own private knowledge, re-randomise other seats' hidden items and every future hidden deck/order, and start the copied game with a clean history so the original seeds/actions cannot rebuild hidden state. Finished games are public and can be copied verbatim. KFW blocks mid-game copies because its hidden worker/skill state is server-only and absent from the replay.
- Hide action controls the viewer cannot use; do not render them disabled. Disabled buy/bid/pass buttons on another player's turn confuse spectators. Leave read-only information (prices, bids, ownership) visible.
- Utility panels opened from the top menu (chat, history) must stay pinned while the board scrolls: `position: fixed` with `top` from the menu height and `max-height: calc(100vh - …)`, as in RNB's `HistoryTab.vue` and URR's `TopMenuViews.vue` chat. `position: absolute` scrolls the panel away with the page, because the page scrolls, not a wrapper. Chat follows RNB's `TopMenuViews.vue` layout: composer first, messages below with a date, and `margin: 0` with `top: 60px` so the panel's border touches the menu instead of leaving a gap. Store chat timestamps as whole seconds elapsed since the next newer message (the oldest is relative to game creation), not absolute times; accept and convert legacy absolute seconds/milliseconds on load. Append the localized `WelcomeBot` message client-side at the game-creation timestamp instead of persisting it.
- Resignations and kickouts leave missing seats. End the game as soon as fewer than two non-missing players remain instead of replaying those seats' turns: the client owns the rule (WEB's `WEBbot.actionResign`, URR's `finishGameIfOnePlayerLeft` in the save path with `URRgame.finishGame`). Save with `status: "FINISHED"` and the final positions, and never rank a resigned seat. Without this the last save cannot name a next player, so the game stays `ACTIVE` forever. While the game continues, a missing seat never holds the turn: play its forced actions and pass its optional decisions before saving (URR's `playMissingSeats`), and let the next live player's client drive any remaining bot action.
- Every kickout also appends a history entry. The row names the kicked player; the kicker's seat index is private metadata after the state patch (`URRmodel.addHistory(rf.HIST_KICKOUT, kickedIndex, null, kickerIndex)`), so history never shows who performed the kick. vueFCM's `FCMbot.actionPlayerKickout` records `[kicked, kicker]` in its param slot as the reference.
- The server appends some history rows itself (kick, resign, rewind, game over; see `LBR/views.py::append_history_event`). Those rows must use exactly the field names the client reads, timestamp and turn included. LBR lost a round to the server writing `t` while the client read `ts`. Name the fields once in the client reference and add a test that loads a server-appended row.
- Resolve kickout targets by seat (`GamePlayer` / `kickedSeat`), not by username. Send both from the client; the server prefers the seat and keeps `kickedName` only as a fallback for a stale tab. Pass the resolved `GamePlayer` to `processKickoutVote`; the stored vote is already `[target GamePlayer id, vote_time_ms]`.
- Resolve game-end winners and positions the same way. Send `winnerSeat`/`winnerSeats` and `finalPositionsSeats` alongside the legacy names, and let the presenter map seats to current usernames before calling `SF_M_ProcessAnyTournamentEndGame`. The tournament rows still use usernames and their existing per-type shapes (`[names...]`, `[name, tiebreak]`, flat notification rows); do not change those when switching the client to seats.
- Turn saves send seat arrays too: `nextPlayerSeats`, plus `allIsCurrentPlayerSeats` / `allRemainingPlayerSeats` for games whose payload uses `allIsCurrentPlayers` / `allRemainingPlayersInTurnOrder`. Keep the name arrays until cached bundles age out; the server resolves seats first and names only as fallback.
- Every rewind also appends a history entry naming who rewound. Record the `BotKickStarter`/unseated case as `-1` so the row reads "Game rewound to here by admin" (vueFCM's `HIST_REWIND` and `history.rewindBy` are the reference). The event must survive saves: include its code in the client's export/replay filter, give it an empty change patch so replay is a no-op, and add a history-row label. Otherwise the row disappears on the next save or breaks replay.
- Game over is an explicit overview panel, not just a rankings list; agents forget this, so check it in the browser. For layout, see the donors named in the shell section above: state the reason (invasion, revolution, or last player standing), mark the winner or joint winners, number the runners-up, and show each player's total with its breakdown (URR: `private cash + land value = assets`). RNB's `ActionArea.vue` game-over block is the donor; URR implements it in `GameActions.vue`. End it with the site's rematch link (`actions.rematch` / `actions.rematchLink` through `<i18n-t>`, pointing at `/createXYZpage/<gameID>/`), as WEB's `ActionArea.vue` does; the create view already prefills a new game from that id.
- An inactive (resigned or kicked) seat plays under the game's bot name, not the player's: keep a `<Code>Bot` constant in the client reference (WEB's `BOT_NAME = "WebBot"`, URR's `"UrBot"`) and set `displayName = BOT_NAME` when marking the seat missing, so the top bar, turn order and board read "UrBot". History maps it back to the real name (`personal.getHistoryName`), and the bot name belongs in `Lobby/sharedFunctions/constants.py::RESERVED_USERNAMES`.
- `SUPER_USERS` is imported from `Lobby/static/Lobby/common/superUsers.js` (currently `BotKickStarter` and `mihai_dev`) and is for accounts the owner has explicitly authorized to act for any seat. Do not add other humans or administrators: that bypasses the turn check and submits actions for whichever seat is active. Administrators without a seat observe with `pov = -1`.
- Clicking the viewer's username must cycle the seat a `SUPER_USERS` account views (`pov` through the seats with wraparound, starting at seat 0 when it loads with a negative `pov`), and show the seat in the game-name line (`0  :  Alice`). Let the reactive view redraw from the new `pov`; do not reset the turn draft on later seat-to-seat clicks. `RNB/vueRNB/src/components/TopMenu.vue::clickedLoggedInDiv` is the reference. RNB also reloads the server state on the first negative-to-seat transition, so its recovery/kickstart code can repair a stuck turn before the admin acts. Without the POV cycle an observing game admin stays at `pov = -1` and never sees a seat's controls.
- For a Vue client create `XYZ/vueXYZ/` (Vite + Pinia; copy the structure of `CNS/vueCNS` or `RNB/vueRNB`: `model/`, `controller/`, `js/`, `stores/`, `IO/`). The build outputs to `XYZ/static/XYZ/XYZvuedist` (or similar) which Django serves — **never edit the dist**; add a `XYZ.bat` build/dev script like `FCM/vueFCM/FCM.bat`.
- Wire it into the local dev routes: add `XYZ_USE_SOURCE_CODE=True` to `.env.docker` and `False` to `.env.prod.example`, a `vueXYZ/.dockerignore` containing `node_modules`, a service block in `docker-compose.yml`, a `start` line in `QuickRun.bat`, and a process in `process-compose.yaml`.
- The production stack has no Vite service: `Dockerfile.prod` runs `node tools/build_vue.mjs --ci`, which discovers `XYZ/vueXYZ` and builds it into `XYZ/static/XYZ/XYZvuedist`. The dist is gitignored build output; never commit it.
- The client implements all rules: it computes moves locally, polls the data endpoint, and submits via `processXYZturn` with `latestUpdate`. Refer to the client conventions in [ARCHITECTURE.md](ARCHITECTURE.md).
- Live game updates are pushed over websockets from the shared socket service; polling stays as the fallback. To add a socket to a new game, follow the channel pattern of an existing game (`Home<CODE>channel<gameID>`, with the `NEWDATATS`/`NEWCHATTS` messages, as in `LBR/vueLBR/src/backend/LBRwebsocket.js` and its test). Reply only to *older* versions, never equal ones, or two clients loop (see URR's `6714b11e`). Open the socket only after `gameID` is set, and skip it in tutorial and practice games (FCM does, see [ARCHITECTURE.md](ARCHITECTURE.md)). Then ask the website admin to authorise and enable the new channel; after that live updates work in the game.

## 7. Config and finishing touches

- Player profile preferences (colour/board) if wanted → new fields on `Profile` (`Lobby/models.py`) + migration. See [Per-game colour preferences](#8-per-game-colour-preferences) below.
- BG Stats export: if the game has an end screen, wire the shared opt-in export. In `showXYZgame.html` load `Lobby/common/qrcode.js` and `Lobby/common/bgStats.js` inside `{% if bgStatsEnabled %}` and set `initData.bgStatsEnabled = {{ bgStatsEnabled|default:0 }}` in the authenticated block; then add a `XYZ_bgStats.js` builder that calls `window.OBGBgStats.buildUrl({ title, bggId, sourceGameId, sourcePlayId, playDate, noPoints, groups, outPlayers })` with the final standings (best group first, real bot accounts excluded) and the names of seats that resigned or were kicked in `outPlayers` so they are listed last under their own username with no score; then render the link/QR block on the game-over screen (copy `TGZ/vueTGZ/src/components/ActionArea.vue`). The flag, the profile toggle and the migration already exist; only the per-game wiring is new.
- Experience gate: `SF_getRequiredExp` in `Lobby/sharedFunctions/sharedFunctions.py` — add your code if it should require N completed games before creating/joining.
- Practice/shadow conventions: reuse `SHADOW`-family accounts via `SF_setupTrainingGameShadows`; add your code to `should_auto_start_game` semantics in the auto-tournament helpers if applicable.
- i18n (optional): `XYZ/locale/` and message ids; site already wires `statici18n`.
- Tests in `tests/test_<game>_*.py` — see [UNIT_TESTS.md](UNIT_TESTS.md) (`SF_validatePlayers`, `create_xyz_game` happy paths, and turn-processing gotchas are the highest-value tests).

## 8. Per-game colour preferences

URR is the minimal current example; RNB shows the same pattern with extra options. A colour preference lets a player swap their seat colour for another one on their own screen only. It never changes saved game data.

1. **Profile field** — add one JSON string per game to `Profile` in `Lobby/models.py`:
   ```python
   preferredXYZoptions = models.CharField(max_length=30, blank=True)
   ```
   Run `manage.py makemigrations Lobby`. Store a JSON array, not a bare number, so later options can be appended. For colour only the value is `[colour]` or `[-1]` for none; RNB stores `[colour, playerAid, colourOverlay]`.
2. **Profile page** — add a labelled row to `Lobby/templates/Lobby/profile.html` (URR puts **Ur Colour** under **Web Colour**). Use a radio group with `name="xyzColour"`, a `None` option with `value="-1"`, then one radio per colour. Use the game's own marker images or colour swatches so the icons match the board; URR uses the six `URR/images/ownership-marker-*.png` files. Add the wrapper class to `Lobby/static/Lobby/CSS/profile.css` if the options need sizing.
3. **Save** — in the `updateProfileFavourites` branch of `profile()` in `Lobby/views.py`, read with `.get(..., -1)` so older forms and tests do not fail, then dump a one-element array:
   ```python
   profile.preferredXYZoptions = json.dumps([int(request.POST.get("xyzColour", -1))], separators=(",", ":"))
   ```
4. **Load on the profile page** — read the field in the GET branch, treating blank as none, and pass it to the template:
   ```python
   preferredXYZoptions = json.loads(profile.preferredXYZoptions) if profile.preferredXYZoptions else [-1]
   favXYZcolour = preferredXYZoptions[0]
   ```
   Add `favXYZcolour` to the render context. If you add more options later, pad the list with defaults so old profiles keep loading (`RNB/views.py::profileRNB` and `IND/views.py` show this).
5. **Pass to the game** — in `showXYZgame`, put a safe default in the base payload (`"preferredXYZoptions": [-1]`) so logged-out spectators and non-players still render. For authenticated users, read `result["user_profile"].preferredXYZoptions`, fall back to `[-1]` when blank, and override the payload. Emit it in `showXYZgame.html`:
   ```html
   initData.preferredXYZoptions = {{ preferredXYZoptions|default:"[-1]"|safe }};
   ```
6. **Client** — keep the preference in the personal store because it is viewer-specific, not game state. Set it during model init:
   ```js
   const options = window.initData.preferredXYZoptions || [-1]
   personal.preferredColour = options[0]
   ```
   Add `getCorrectedColour(colour)` to the personal store. When the player has a preference, swap their own seat colour with the preferred colour and leave every other colour alone; return the original colour when the preference is `-1` or the viewer has no seat. Route **all** player colour lookups through that helper (or through it inside a shared asset helper), including board markers, history chips and the turn-order chip. Fixing only the top bar makes the board disagree with the player list.
7. **Test** — cover the profile POST, the blank default and the value reaching the show page. `tests/test_urr_show_options.py` is the small template; `tests/test_bus_tgz_show_options.py` and `tests/test_fcm_show_route.py` show other games' versions.

For more than a colour or two, use a separate `profileXYZ` page and link it from the profile page instead of growing `profile.html` — see `profileRNB`, `profileIND` and `profileAQY` in `Lobby/views.py` and `Lobby/templates/Lobby/`.

## 9. Lobby, landing page and notification wiring

A game can create, save and finish correctly and still be invisible. Grep each file below for an existing code (`WEB` and `URR` are the current references) and add `XYZ` everywhere the site enumerates games.

- `Lobby/templates/Lobby/newGames.html` — add the create tile in the intended order:
  ```django
  {% include "Lobby/create_tile.html" with url="createXYZpage" title=_("Game Name") img="XYZ/images/box.jpg" %}
  ```
- `Lobby/templates/Lobby/index.html` (logged-out landing page) — add the game to the JSON-LD top-level `"description"` and `"hasPart"` list, the hero sentence, one `Lobby/game_card.html` include (`players` and `tagline`), and one `<details id="game-xyz">` block in `.game-flavour`. The card's `full_id="game-xyz"` is what opens the matching details block.
- `Lobby/templates/Lobby/layout.html` — title, meta description, keywords and footer text if the game should be advertised globally.
- `Lobby/templates/Lobby/lobby_icons.html` — game icon in the "What are the icons?" legend.
- `Lobby/templates/Lobby/lobbyHelp.html` — help pill, required-experience table row (`SF_getRequiredExp`), the no-specific-starting-options note if it applies, and the resign rule.
- `Lobby/templates/Lobby/about.html` — "Current Games" list.
- `Lobby/templates/Lobby/lobby.html` — release banner/teaser and, if main tournaments are supported, a branch in the `availableTournaments` icon list. If the teaser is a countdown, at launch replace the timer with a link to `createXYZpage`, remove the dark overlay and delete the countdown script.
- `Lobby/sharedFunctions/sharedNotifications.py` → `getGameStrings(game)` — without an `XYZ` branch every notification and email falls back to the generic "Game" wording. Add `boxName`, your-turn, click-here-to-play, bug report, invite, tournament and reminder subjects.
- Every template that maps a game code to a show URL: `Lobby/templates/Lobby/gameEmails/gameStartEmail.html`, `gameEndEmail.html`, `stuckTransactionEmail.html`, `tournamentGameStart.html`, `yourPendingTurnEmail.html`, `yourTurnEmail.html`, `yourTurnFixRNBemail.html`, and `Lobby/templates/Lobby/email/gameReminderEmail.html` / `gameReminderExpiredEmail.html`. Grep `showRNBgame` to find the current list.
- `Lobby/static/Lobby/Lobby.js` — join/leave parsing uses the first three characters of `<GAMECODE>gamesRow<ID>`; there is no `ALL_GAMES` list to update.
- `Lobby/static/Lobby/playerInfo.js` — the stats tabs are generic (`#playerStatsTabs .tablinks`); add the game to `GAME_NAMES_MODELS` in `Lobby/views.py`, use `playerStatsDiv<CODE>` IDs, and add the delete-training-game branch for the new code.
- `Lobby/static/Lobby/stats.js` + `Lobby/templates/Lobby/game_tabs.html` — add the stats tab button; IDs are code-keyed (`fairPlayDiv<CODE>`, `winTotalsTotalDiv<CODE>`), not numeric indexes. Add the game's player-count visibility branch if it does not support all of 2–6 players.
- `Lobby/views.py` → `stats()` `game_codes` list and `GAME_META` (and `GAME_NAMES_MODELS` for `playerInfo`), otherwise the game is missing from site stats.
- `Lobby/templates/Lobby/newMiniTournaments.html` — tile if mini tournaments are supported; the full mini-tournament checklist is in section 10.
- `tests/test_game_creation_all_games.py` — add the game to `GAMES` (creation POST coverage) and `CREATE_PAGE_FIELDS` (create-page markup coverage).
- `Lobby/templates/Lobby/gameDisplay/gameIcons.html` and `Lobby/templates/Lobby/admin/DBO.html` are already required in section 2; re-check them after UI additions.

## 10. Mini tournaments

Mini tournaments reuse the normal create page and `create_xyz_game` tournament path. The missing pieces are the creation route, the `MT_Creation` branch and the round dispatch.

- Creation page — branch on `MT_Creation` exactly like `createWEB.html` / `createKFW.html`:
  - title and back link (`newMiniTournaments` instead of `newGamesPage`),
  - form action `{% url 'createXYZminiTournament' %}` instead of the game creation route,
  - a "Mini Tournament Setup Options" card with tournament name, description, format, players per game, total players and the private checkbox,
  - the Common Options invite card (`playerToInviteMT`, `invtePlayersListMT`, `invitePlayerMTbutton`) instead of the normal game-type card,
  - `Lobby/miniTournament.js` loaded so the total-players select rebuilds to multiples of players-per-game.
- `createXYZ.js` — in `initGameCreation`, when `global.MT_Creation` is true, set `global.invitedPlayersArr = []`, attach `autocomplete(playerToInviteMT)`, bind `invitePlayerMTbutton` to `invitePlayerMT`, then return before touching normal-only fields (`playerNumber`, `trainingGame`, `pace`, etc.).
- View and route — add `createXYZminiTournament` to `Lobby/views.py` and `Lobby/urls.py`. It creates a `Tournament` with `tournamentCategory="Mini"`, `gameCode="XYZ"`, `maxGamePlayers`, `maxTournamentPlayers`, `roundsBeforeKnockout=4`, optional private status, and sends `SN_sendMiniTournamentInvite`. Validate the game's legal per-game player range server-side (URR: 3–6).
- Tournament start — `start_next_any_tournament_round` in `Lobby/sharedFunctions/sharedFunctions.py` needs an `elif tournamentObj.gameCode == "XYZ": newGameID = create_xyz_game(...)` branch. Without it the legacy `else` call 500s.
- Byes — if the game cannot be played with 2 players, add it to the `["HLC", "BUS", "URR"]` list in `SF_createNextRoundGamesSetup` so 1–2 leftovers get byes instead of a short game.
- Admin — add the `XYZMiniTournament` proxy to `Lobby/modelProxies.py`, register `XYZMiniTournamentAdmin` in `Lobby/admin.py`, then `manage.py makemigrations XYZ`.
- Tiles — add the game to `Lobby/templates/Lobby/newMiniTournaments.html` in the intended order.
- Tests — cover the GET page fields, creation POST, illegal player-count rejection, starting the tournament creates an `ACTIVE` game, and the bye rule. `tests/test_urr_mini_tournament.py` is the current template.

## Final smoke test

1. Create 3 test users, create/join a game from the lobby, verify statuses on the index lists (`current`/`available`/`waiting`).
2. Submit a move, check `Game.latestUpdate` + `GamePlayer.is_current` updated, notification queued.
3. Submit a stale move (replay the same POST with an old `latestUpdate`) and confirm a `syncError` response.
4. Kickout timer unfurls on the lobby; end the game and check winners/points.
5. Check the new game appears on `/newGames/`, the logged-out `/`, the help page and the icon legend, and that notification/email links resolve to `/XYZ/<id>/show/`.
6. Create a mini tournament, fill it, start it, and verify the generated games are `ACTIVE`, have the intended number of players, and advance to the next round.
7. `python manage.py test` still green.
