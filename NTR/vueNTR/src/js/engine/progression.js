// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/definition/progression.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
import { Side } from './pieces.js'
import { ROUNDS, isLastRound, roundDefinition, roundLabel } from './timeTrack.js'

function sharePlayed(state) {
  if (!state.rounds.open) return 1
  const side = state.players.find((player) => player.playerId === state.turnPlayerId)?.side
  return side === Side.French ? 0.5 : 0
}

/** {fraction, label, final?} for a progress bar: how far along the time track the game is. */
export function gameProgress(state) {
  if (state.rounds.count === 0) return { fraction: 0, label: 'Setup' }
  const round = state.rounds.count - 1
  const lastRound = isLastRound(state.scenario, round)
  const clock = roundLabel(roundDefinition(state.scenario, round), true)
  return {
    fraction: (round + sharePlayed(state)) / ROUNDS[state.scenario].length,
    label: lastRound ? `${clock} · Last hour` : clock,
    ...(lastRound ? { final: true } : {})
  }
}
