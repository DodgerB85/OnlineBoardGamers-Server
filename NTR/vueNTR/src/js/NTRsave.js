// NTRsave.js - Pure helpers between the engine and the server: opening state, save format, replay and handoff.
// No Vue, no store. A seat's engine player id is the seat number as a string.

import { createGame, applyAction, activePlayers, MachineState, Side, SideSelection } from './engine/index.js'
import { activeTeamSeat, isFullTeam } from './engine/teamRules.js'
import { SCENARIO_ENGINE, SAVE_VERSION } from './NTRreference'

export const playerIdOfSeat = (seat) => String(seat)

// The opening position is a function of the game configuration and id, so every client and the replay agree on it.
export function openingState(scenario, gameID, options = {}) {
  const handicap = options.handicap ?? {}
  return createGame({
    scenario: SCENARIO_ENGINE[scenario] ?? SCENARIO_ENGINE.dec_01,
    playerIds: [playerIdOfSeat(0), playerIdOfSeat(1)],
    seed: gameID,
    santon: options.santon === true,
    sideSelection: options.sideSelection ?? SideSelection.Random,
    handicap: { Allied: Number(handicap.allied) || 0, French: Number(handicap.french) || 0 },
    teamSize: Number(options.teamSize) || 1,
    teamRules: options.teamRules === 'full' ? 'full' : 'shared',
  })
}

// shortcut: plain JSON, uncompressed; add gzip when late-game saves measure large.
export function exportSave(engineState, actions) {
  return JSON.stringify({ v: SAVE_VERSION, engineState, actions })
}

/** {engineState, actions}. Throws on anything else: playing on from a save that did not load would overwrite it. */
export function importSave(text) {
  const { v, engineState, actions } = JSON.parse(text)
  if (v !== SAVE_VERSION) throw new Error(`Unknown save version ${v}`)
  return { engineState, actions }
}

/** positions[i] is the state after the first i actions; positions[0] is the opening. */
export function rebuildPositions(opening, actions) {
  const positions = [opening]
  for (const action of actions) positions.push(applyAction(positions[positions.length - 1], action))
  return positions
}

export async function rebuildPositionsWithProgress(opening, actions, onProgress) {
  const positions = [opening]
  const total = Math.max(1, actions.length)
  let lastYield = performance.now()
  for (let index = 0; index < actions.length; index++) {
    positions.push(applyAction(positions[positions.length - 1], actions[index]))
    if (performance.now() - lastYield > 50) {
      onProgress(Math.round(((index + 1) / total) * 100))
      if (typeof requestAnimationFrame !== "undefined") await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
      else await new Promise((resolve) => setTimeout(resolve, 0))
      lastYield = performance.now()
    }
  }
  onProgress(100)
  return positions
}


/** Pieces, locales and approaches changed between two consecutive replay positions, all of it public: `face` is left out, since the end-of-turn shuffle swaps hidden faces and a loss turns its unit face-up. */
export function diffPositions(before, after) {
  const out = { unitIds: [], commanderIds: [], locales: [], approaches: [], moves: [] }
  if (!before || !after) return out
  const add = (list, value) => {
    if (value === undefined || value === null) return
    if (!list.includes(value)) list.push(value)
  }
  const addMove = (from, to, playerId) => {
    if (!from || !to) return
    const same = JSON.stringify(from) === JSON.stringify(to)
    if (same) return
    const key = JSON.stringify([playerId, from, to])
    if (!out.moves.some((move) => JSON.stringify([move.playerId, move.from, move.to]) === key)) {
      out.moves.push({ from: { ...from }, to: { ...to }, ...(playerId === undefined ? {} : { playerId }) })
    }
  }
  const addPosition = (position) => {
    if (!position) return
    add(out.locales, String(position.locale))
    if (position.approach !== undefined) add(out.approaches, position.approach)
  }
  const beforeUnits = new Map((before.units || []).map((unit) => [unit.id, unit]))
  const afterUnits = new Map((after.units || []).map((unit) => [unit.id, unit]))
  for (const [id, unit] of afterUnits) {
    const previous = beforeUnits.get(id)
    if (!previous) {
      if (unit.position) {
        add(out.unitIds, id)
        addPosition(unit.position)
      }
      continue
    }
    const moved = JSON.stringify(previous.position) !== JSON.stringify(unit.position)
    const revealed = unit.shown && JSON.stringify(previous.shown) !== JSON.stringify(unit.shown)
    if (moved || revealed) {
      add(out.unitIds, id)
      addPosition(unit.position)
      if (moved) {
        addPosition(previous.position)
        addMove(previous.position, unit.position, unit.playerId ?? previous.playerId)
      }
    }
  }
  for (const [id, previous] of beforeUnits) {
    if (!afterUnits.has(id)) addPosition(previous.position)
  }

  const onMap = (commander) => !!(commander && commander.position && !commander.eliminated)
  const beforeCommanders = new Map((before.commanders || []).map((commander) => [commander.id, commander]))
  const afterCommanders = new Map((after.commanders || []).map((commander) => [commander.id, commander]))
  for (const [id, commander] of afterCommanders) {
    const previous = beforeCommanders.get(id)
    if (!onMap(commander)) continue
    if (!onMap(previous) || JSON.stringify(previous.position) !== JSON.stringify(commander.position)) {
      add(out.commanderIds, id)
      addPosition(commander.position)
      if (previous?.position) {
        addPosition(previous.position)
        addMove(previous.position, commander.position, commander.playerId ?? previous.playerId)
      }
    }
  }
  for (const [id, previous] of beforeCommanders) {
    if (onMap(previous) && !onMap(afterCommanders.get(id))) addPosition(previous.position)
  }
  return out
}

/** Movement arrows for the current player turn: moves made since the last EndTurn, one per side and path. */
export function turnMoves(positions, actions) {
  let start = 0
  for (let index = actions.length - 1; index >= 0; index--) {
    if (actions[index]?.type === 'EndTurn') {
      start = index + 1
      break
    }
  }
  const moves = []
  const seen = new Set()
  for (let index = start; index < actions.length; index++) {
    if (!positions[index] || !positions[index + 1]) continue
    for (const move of diffPositions(positions[index], positions[index + 1]).moves) {
      const key = JSON.stringify([move.playerId, move.from, move.to])
      if (seen.has(key)) continue
      seen.add(key)
      moves.push(move)
    }
  }
  return moves
}

const teamSeats = (state, side) => {
  const size = state.teamSize ?? 1
  const first = side === Side.Allied ? 0 : size
  return Array.from({ length: size }, (_, index) => first + index)
}

/** All seats that may act now: one per side normally, the active team's seats in team play. */
export const handoffSeats = (state) => {
  if (isFullTeam(state)) return [activeTeamSeat(state)]
  const active = activePlayers(state)
  if ((state.teamSize ?? 1) <= 1) return active.map(Number)
  return active.flatMap((playerId) => {
    const side = state.players.find((player) => player.playerId === playerId)?.side
    return side ? teamSeats(state, side) : []
  })
}

const sameSeats = (a, b) => a.length === b.length && a.every((seat) => b.includes(seat))

/** The server's current player changes, the game ends, or sides are chosen: that is a save point. */
export function isSavePoint(before, after) {
  return (
    after.machineState === MachineState.EndOfGame ||
    (before.machineState === MachineState.ChoosingSide && after.machineState !== MachineState.ChoosingSide) ||
    !sameSeats(handoffSeats(before), handoffSeats(after))
  )
}

/** Fields of a FINISHED save: winners by username and seat, then the losers. */
export function finishPayload(winnerSeats, usernames) {
  const losers = usernames.map((_, seat) => seat).filter((seat) => !winnerSeats.includes(seat))
  return { winner: winnerSeats.map((seat) => usernames[seat]), winnerSeats, finalPositions: [...winnerSeats, ...losers] }
}

export const winnerSeatsOf = (state) => {
  if ((state.teamSize ?? 1) <= 1) return state.winningPlayerIds.map(Number)
  return state.winningPlayerIds.flatMap((playerId) => {
    const side = state.players.find((player) => player.playerId === playerId)?.side
    return side ? teamSeats(state, side) : []
  })
}
