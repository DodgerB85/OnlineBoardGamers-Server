// One pure function per entry point, no mutation of the state passed in.
// state is plain JSON (see gameState.js); an action is {type, playerId, ...payload} (see README.md).
import { performers } from './performers.js'
import { Scenario } from './timeTrack.js'
import { MachineState } from './states.js'
import { Game, emptyTurnLimits } from './gameState.js'
import { newPlayerState } from './playerState.js'
import { seedRng } from './rng.js'
import { SideSelection, assignSides, maxBidFor, normalizeHandicap } from './sides.js'
import { TeamRules, assertTeamAction, buildTeamPlay } from './teamRules.js'
import { attackPerformers } from './attack.js'
import { stateHandlers, validActionsForPlayer } from './stateHandlers.js'
import { IllegalPlay } from './legality.js'

export { Game, VictoryKind } from './gameState.js'
export { ActionType } from './actions.js'
export { MachineState } from './states.js'
export { Scenario } from './timeTrack.js'
export { Side } from './pieces.js'
export { SideSelection, MAX_BID } from './sides.js'
export { TeamRules } from './teamRules.js'
export { visibleFace, viewFor } from './units.js'
export { FeintEnd } from './attackDeclaration.js'
export { gameProgress } from './progression.js'
export { IllegalPlay }

/** Random: playerIds[0] commands the Allies, who move first. Otherwise sides wait on a choice or auction. Deterministic for a given seed. */
export function createGame({
  scenario = Scenario.December2,
  playerIds,
  seed,
  santon = false,
  sideSelection = SideSelection.Random,
  handicap,
  teamSize = 1,
  teamRules = TeamRules.Shared
}) {
  if (!Object.values(Scenario).includes(scenario)) throw new Error(`Unknown scenario ${scenario}`)
  if (!Array.isArray(playerIds) || playerIds.length !== 2 || playerIds[0] === playerIds[1]) {
    throw new Error('Napoleon’s Triumph is a two-player game')
  }
  if (!Number.isInteger(teamSize) || teamSize < 1 || teamSize > 4) throw new Error(`Unknown team size ${teamSize}`)
  if (!Object.values(TeamRules).includes(teamRules)) throw new Error(`Unknown team rules ${teamRules}`)
  if (seed === undefined) throw new Error('A seed is needed so the game can be replayed')
  if (!Object.values(SideSelection).includes(sideSelection)) throw new Error(`Unknown side selection ${sideSelection}`)
  const moraleHandicap = normalizeHandicap(handicap)
  const machineState =
    sideSelection === SideSelection.Auction ? MachineState.Bidding : sideSelection === SideSelection.Choose ? MachineState.ChoosingSide : MachineState.AlliedSetup
  const game = new Game({
    scenario,
    santon: santon === true,
    teamSize,
    teamRules,
    ...(teamSize > 1 && teamRules === TeamRules.Full ? { teamPlay: buildTeamPlay(teamSize) } : {}),
    sideSelection,
    handicap: moraleHandicap,
    maxBid: maxBidFor(moraleHandicap),
    machineState,
    activePlayerIds: [],
    players: playerIds.map(newPlayerState),
    rounds: { count: 0, open: false },
    units: [],
    commanders: [],
    frenchReinforcementsEntered: false,
    limits: emptyTurnLimits(),
    winningPlayerIds: [],
    rng: seedRng(seed),
    ...(sideSelection === SideSelection.Random ? {} : { sideChoice: { mode: sideSelection, actorId: playerIds[0], highBid: 0 } })
  })
  if (sideSelection === SideSelection.Random) {
    assignSides(game, { alliedPlayerId: playerIds[0], frenchPlayerId: playerIds[1] })
  }
  stateHandlers[game.machineState].enter(game)
  return game.dehydrate()
}

export function currentMachineState(state) {
  return state.machineState
}

/** The players who must act now (one, or none once the game is over). */
export function activePlayers(state) {
  return [...state.activePlayerIds]
}

/** The action types a player may play now. */
export function validActionTypes(state, playerId) {
  return state.machineState === MachineState.EndOfGame ? [] : validActionsForPlayer(new Game(state), playerId)
}

function performOne(game, action, source) {
  const { type, playerId } = action
  if (game.machineState === MachineState.EndOfGame) throw new Error('The game is over')
  if (typeof playerId !== 'string') throw new IllegalPlay('An action names its player')
  const perform = performers[type] ?? attackPerformers[type]
  if (!perform) throw new IllegalPlay(`Unknown action ${type}`)
  if (!validActionsForPlayer(game, playerId).includes(type)) {
    throw new IllegalPlay(`${playerId} cannot play ${type} in ${game.machineState}`)
  }
  assertTeamAction(game, action)
  const hidden = game.unitsHiddenFrom(playerId).map((unit) => unit.id)
  game.revealed = false
  const metadata = perform(game, action)
  // Rule 7: an action that shows its player an enemy block it could not see is not taken back.
  const revealed = hidden.some((id) => game.findUnit(id)?.shown !== undefined || !game.findUnit(id))
  const handler = stateHandlers[game.machineState]
  const next = handler.onAction(game, action)
  const processed = { ...action, source, ...(metadata === undefined ? {} : { metadata }), revealsInfo: revealed || game.revealed }
  game.machineState = next
  const arrival = stateHandlers[next]
  arrival.enter?.(game)
  return { processed, forced: arrival.forcedAction?.(game) }
}

/**
 * Plays the action and any forced steps that follow. Returns {state, actions, revealsInfo}: the new state, every action processed
 * (the one given first, then System ones, each with source, metadata and revealsInfo), and whether any of them cannot be taken back.
 * Throws an Error (an IllegalPlay for a rules refusal) and leaves `state` alone when the action is illegal.
 */
export function applyActionDetailed(state, action) {
  const game = new Game(state)
  const actions = []
  let step = { action, source: 'User' }
  while (step) {
    const { processed, forced } = performOne(game, step.action, step.source)
    actions.push(processed)
    step = forced && { action: forced, source: 'System' }
  }
  return { state: game.dehydrate(), actions, revealsInfo: actions.some((processed) => processed.revealsInfo) }
}

export function applyAction(state, action) {
  return applyActionDetailed(state, action).state
}

/** Whether the action shows its player something secret, so the client must not offer to take it back. Throws if it is illegal. */
export function isUndoBarrier(state, action) {
  return applyActionDetailed(state, action).revealsInfo
}
