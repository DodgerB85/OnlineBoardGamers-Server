// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/stateHandlers/stepStateHandler.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Split from stateHandlers.js so that attack.js can use it without an import cycle.
import { MachineState } from './states.js'
import { attackStep } from './attackState.js'

export function playMachineState(state) {
  if (state.victory !== undefined) {
    return MachineState.EndOfGame
  }
  if (state.attack) {
    return attackStep(state.attack)
  }
  return state.roadMarch?.stopped ? MachineState.EndingRide : MachineState.Commanding
}

export function stepHandler({ actions, actor, enter, forcedAction, onAction }) {
  return {
    actions,
    actor,
    forcedAction,
    enter(game) {
      enter?.(game)
      game.activePlayerIds = [actor(game)]
    },
    onAction: onAction ?? ((game) => playMachineState(game))
  }
}
