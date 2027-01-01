# NTR rules engine

Plain JS, no Vue, no store. Client owns the rules; the server only stores the JSON state. Tests: `npx vitest run src/js/engine`.

## API (index.js)
`createGame({scenario, playerIds:[allied, french], seed, santon?, sideSelection?, handicap?, teamSize?, teamRules?})` -> state. `sideSelection` is `SideSelection.Random` (default; player 0 commands the Allies), `Choose` or `Auction`; those two open in `ChoosingSide` or `Bidding` with no sides assigned yet. `handicap: {Allied, French}` subtracts starting morale (at least 1 left) before any bid; `teamSize` (1-4) is stored for the UI's team-seat mapping while the engine keeps one player state per side. `teamRules` is `TeamRules.Shared` (default) or `TeamRules.Full` (rule 19: seniority sub-turns, own-corps commands, closest-commander independent commands; adds `teamPlay` when `teamSize > 1`). `MAX_BID`, `SideSelection` and `TeamRules` are exported. `applyAction(state, action)` -> new state (input untouched; throws Error,
IllegalPlay for rules refusals). `applyActionDetailed` -> `{state, actions, revealsInfo}`; `actions` = the action then forced System steps,
each `{...action, source:'User'|'System', metadata?, revealsInfo}`. `currentMachineState`, `activePlayers`, `validActionTypes(state, playerId)`,
`isUndoBarrier(state, action)`, `gameProgress(state)`, `visibleFace(state, unit, viewer)`, `viewFor(state, viewer)` (hides others' faces and private plans).

## State (plain JSON; see gameState.js and units.js headers)
`{scenario, santon, teamSize, teamRules, teamPlay?, sideSelection, handicap, maxBid, machineState, activePlayerIds, players[{playerId, side, morale, startingMorale, moraleLost, ..., armyDisplay, artilleryFire}], turnPlayerId,
rounds:{count, open}, units[], commanders[], frenchReinforcementsEntered, limits, attack?, roadMarch?, revealedRide?, victory?, winningPlayerIds, rng, sideChoice?}`. `teamPlay` is `{rules, members:{Allied,French}, assignments:{commanderId: seat}, activeSeat}` in full rule 19; team actions carry `seat` and are refused when it is not the acting seat.
`sideChoice` exists only before setup: `{mode, actorId, highBid, highBidderId?}`; once a side is chosen it is removed and both players have their side, starting morale and armies.
Faces stay in state (`unit.face`, `unit.shown` = what the enemy saw); hiding is the browser's job. `rng` is the seeded generator (rng.js).

## Layout (flat, one file per module)
pieces, timeTrack, battleMap, austerlitz (builds the map from ../NTRboard.json + austerlitzExtra.json), gameState (class `Game`), units, setup,
sides, turns, orders, movement, leaders, attach, victory, legality, playerState, armyDisplay, progression, attackTypes (enums), attackState,
actions (ActionType), states (MachineState), performers (core actions), stepHandler (stepHandler, playMachineState), stateHandlers,
the attack chain (attack.js = its performers and handlers; attackOrders, attackThreat, attackDeclaration, attackResolution, attackDecisions, combat, retreat,
occupation, attackEnd), index.js, harness/battles/suggestedDeployment/reinforcements (tests).

## Rule code style
A rule function takes `state`, which is a `Game`: `new Game(plain)` deep-copies, methods like `unit(id)`, `commit`, `takeLoss`, `reveal` mutate the copy,
`game.dehydrate()` gives plain JSON. Validate with `legal(cond, reason)` before mutating. Set `game.revealed = true` for an action that cannot be undone.

## Action format
`{type, playerId, ...payload}` with `type` from ActionType (ChooseSide `{side}`, PlaceBid `{amount}`, PassBid `{}`, Move `{order, to}`, DeployArmy `{deployment}`,
Attach `{commanderId, unitId}`, EndTurn/AcknowledgeReveal/StayInReserve `{}`). A turn needs `state.machineState`'s handler to list the type for that player.
Pre-game: `Bidding` acts for `sideChoice.actorId` with PlaceBid/PassBid (passing hands the side choice to the other player); `ChoosingSide` acts for the chooser with ChooseSide. Bidding alternates the bidder; the first bidder is the first player. A bid is 1..MAX_BID and higher than the standing bid; the chosen side must keep at least 1 morale.

## The attack chain (rules 11 and 12; attack.js)
`ThreatenAttack {approach, guardUnitId?, plan?}` (only from Commanding, not at night) creates `state.attack`; from then on `state.machineState` is read from
the attack itself (`attackStep` in attackState.js) and `activePlayers` is the one player the step waits for. `plan` (what the attacker means to attack with)
stays in `state.attack.attackPlan` for the browser to hide from the defender. Every step is one action by its actor; a step with nothing to decide is played
by the engine as a System action, at once, in the same `applyActionDetailed` call (its `actions` list shows it).

| machine state | who acts (activePlayers) | actions | System step instead of asking |
|---|---|---|---|
| DefenseResponse | defender | DeclareDefense `{unitIds, commanderIds?}`, Retreat (not when pieces block the defense approach) | blockers all defend: DeclareDefense |
| FeintDecision | attacker | DeclareFeint `{orders, end: 'Reserve'\|'Approach'}` (ends the attack), PressAttack (only if a piece in the attack locale could attack) | none |
| DefenseDeclaration | defender | LeadDefense `{leaderIds}` (turns them face-up; a Guard Attack comes here at once, it cannot be a feint) | no defender may lead and all are face-up: LeadDefense `[]` |
| AttackDeclaration | attacker | DeclareAttack `{orders, wide, leaderIds, targetLeaderId?}` | none |
| CounterAttackDecision | defender | CounterAttack `{unitIds}` (up to 2, may be empty) | none; with no candidate (artillery led, or all lead) the declaration resolves the combat itself |
| ResolvingAttack | the player of the first entry of `attack.pending` | AssignLosses `{allocation}` (odd step: the enemy of the owner picks; excess: the owner), Regroup `{keep: {commanderId: unitId}}`, Advance `{unitIds, commanderIds}` | one unit that must step up and nothing to choose: Advance |
| Retreating | defender | Retreat `{losses, destinations, kept}` (after a combat the attacker won) | none |
| Occupying | attacker | Occupy `{orders, artilleryStays?}` (after a Retreat before combat) | none |

Order: threat -> DefenseResponse -> (feint | press) -> DefenseDeclaration -> AttackDeclaration -> CounterAttackDecision -> ResolvingAttack (losses, then regroup/advance)
-> Retreating when the attacker won and the defender's pieces still stand in the locale. A retreat before combat goes to Occupying. When the attack ends the
state returns to Commanding (or EndingRide if cavalry has ridden to the end of its road, or EndOfGame when an army breaks: `state.victory`).
`DefenseAwaits` ('Feint' | 'Leaders') and `pending` ({kind: OddLoss|ExcessLosses|Regroup|Advance, playerId, ...}) in `state.attack` record where it waits.

Metadata of a processed action: DeclareAttack, CounterAttack, AssignLosses carry `{losses, penalties, initialResult?, account?, finalResult?, attackerWon?, loserId?,
moraleLost?, demoralizedId?}`; Retreat `{losses, penalties, fromLocale, beforeCombat, demoralized}`. The action that ends an attack adds `endedAttack` (the attack
without plan, orders, pending). Taking back is the client's: `isUndoBarrier` says when an action has shown an enemy block (a LeadDefense that turns a leader
face-up, losses on a hidden block, ...). Not ported: the server's visibility projection. Rule 18 (the Santon) is enabled by `santon: true`; its setup, leader, reserve-penalty and artillery-bar branches are live. Rule 17 side choice, morale auction and agreed handicap are `Choose`/`Auction` side selection and `handicap`. Team play stores `teamSize` and maps seats to sides in the UI layer; `teamRules: 'full'` enables full rule 19 (seniority sub-turns, own-corps commands, closest-commander independent commands and nearest-commander defense control). Conferences and written order passing are not enforced online.
Tests: attack.test.js, roadAttack, guardAttack, wideAttack, combat, regroup, artilleryReady, attackEnd, santon.test.js, sideChoice.test.js, teamRules.test.js, rulesChecklist.test.js, and scenarios.test.js (the UI repo's 14 build-scenarios positions,
compared with scenarios.golden.json, which holds the key fields of the UI's generated src/scenarios/*.json).
