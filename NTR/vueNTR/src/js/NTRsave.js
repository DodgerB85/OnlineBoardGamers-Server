// NTRsave.js - Pure helpers between the engine and the server: opening state, save format, replay and handoff.
// No Vue, no store. A seat's engine player id is the seat number as a string.

import { createGame, applyAction, activePlayers, MachineState, SideSelection } from './engine/index.js'
import { SCENARIO_ENGINE, SAVE_VERSION } from './NTRreference'

export const playerIdOfSeat = (seat) => String(seat)

// The opening position is a function of the game configuration and id, so every client and the replay agree on it.
export function openingState(scenario, gameID, options = {}) {
  return createGame({
    scenario: SCENARIO_ENGINE[scenario] ?? SCENARIO_ENGINE.dec_01,
    playerIds: [playerIdOfSeat(0), playerIdOfSeat(1)],
    seed: gameID,
    santon: options.santon === true,
    sideSelection: options.sideSelection ?? SideSelection.Random,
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
  const out = { unitIds: [], commanderIds: [], locales: [], approaches: [] }
  if (!before || !after) return out
  const add = (list, value) => {
    if (value === undefined || value === null) return
    if (!list.includes(value)) list.push(value)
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
      if (moved) addPosition(previous.position)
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
      if (previous?.position) addPosition(previous.position)
    }
  }
  for (const [id, previous] of beforeCommanders) {
    if (onMap(previous) && !onMap(afterCommanders.get(id))) addPosition(previous.position)
  }
  return out
}

export const handoffSeats = (state) => activePlayers(state).map(Number)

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

export const winnerSeatsOf = (state) => state.winningPlayerIds.map(Number)
