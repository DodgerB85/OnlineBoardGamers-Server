// NTRsave.js - Pure helpers between the engine and the server: opening state, save format, replay and handoff.
// No Vue, no store. A seat's engine player id is the seat number as a string ('0' commands the Allies, '1' the French).

import { createGame, applyAction, activePlayers, MachineState } from './engine/index.js'
import { SCENARIO_ENGINE, SAVE_VERSION } from './NTRreference'

export const playerIdOfSeat = (seat) => String(seat)

// The opening position is a function of the scenario and the game id, so every client and the replay agree on it.
export function openingState(scenario, gameID) {
  return createGame({ scenario: SCENARIO_ENGINE[scenario] ?? SCENARIO_ENGINE.dec_01, playerIds: [playerIdOfSeat(0), playerIdOfSeat(1)], seed: gameID })
}

// shortcut: plain JSON, uncompressed; add gzip when late-game saves measure large.
export function exportSave(engineState, actions) {
  return JSON.stringify({ v: SAVE_VERSION, engineState, actions })
}

/** {engineState, actions}, or null for anything that is not a v2 save (empty, v1 placeholder, garbage). */
export function importSave(text) {
  try {
    const data = JSON.parse(text)
    return data?.v === SAVE_VERSION && data.engineState && Array.isArray(data.actions) ? { engineState: data.engineState, actions: data.actions } : null
  } catch {
    return null
  }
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

export const handoffSeats = (state) => activePlayers(state).map(Number)

const sameSeats = (a, b) => a.length === b.length && a.every((seat) => b.includes(seat))

/** The server's current player changes (or the game ends) between these two positions: that is a save point. */
export function isSavePoint(before, after) {
  return after.machineState === MachineState.EndOfGame || !sameSeats(handoffSeats(before), handoffSeats(after))
}

/** Fields of a FINISHED save: winners by username and seat, then the losers. */
export function finishPayload(winnerSeats, usernames) {
  const losers = usernames.map((_, seat) => seat).filter((seat) => !winnerSeats.includes(seat))
  return { winner: winnerSeats.map((seat) => usernames[seat]), winnerSeats, finalPositions: [...winnerSeats, ...losers] }
}

export const winnerSeatsOf = (state) => state.winningPlayerIds.map(Number)
