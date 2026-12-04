// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/sides.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Sides are fixed by seat and the morale auction is not ported: players[0] commands the Allies, players[1] the French.
import { COMMANDERS, STARTING_ARMIES, STARTING_MORALE, Side, unitId } from './pieces.js'
import { shuffle } from './rng.js'

function raiseArmies(state) {
  // Faces are dealt from the seeded generator so a unit's id says nothing about what it is.
  const random = () => state.random()
  state.units = []
  for (const side of [Side.French, Side.Allied]) {
    const player = state.playerOf(side)
    const playerId = player.playerId
    player.armyDisplay = STARTING_ARMIES[side].map((face) => ({ ...face }))
    const faces = player.armyDisplay.map((face) => ({ ...face }))
    shuffle(faces, random)
    faces.forEach((face, index) => {
      state.units.push({ id: unitId(side, index), playerId, face })
    })
  }
  state.commanders = COMMANDERS.map((definition) => ({
    id: definition.id,
    playerId: state.playerOf(definition.side).playerId
  }))
}

export function assignSides(state) {
  state.players.forEach((player, seat) => {
    player.side = seat === 0 ? Side.Allied : Side.French
    player.morale = STARTING_MORALE[player.side]
  })
  raiseArmies(state)
}
