import { COMMANDERS, STARTING_ARMIES, STARTING_MORALE, Side, unitId } from './pieces.js'
import { assert, assertExists } from './legality.js'
import { shuffle } from './rng.js'

export const SideSelection = { Random: 'random', Choose: 'choose', Auction: 'auction' }
export const MAX_BID = Math.max(...Object.values(STARTING_MORALE)) - 1
export const HANDICAP_SIDES = [Side.Allied, Side.French]

/** Rule 17: the players may agree to lower either or both armies' starting morale before play. */
export function normalizeHandicap(handicap = {}) {
  const result = { [Side.Allied]: 0, [Side.French]: 0 }
  for (const side of HANDICAP_SIDES) {
    const value = Number(handicap?.[side] ?? 0)
    if (!Number.isInteger(value) || value < 0 || STARTING_MORALE[side] - value < 1) {
      throw new Error(`Invalid morale handicap for ${side}: ${handicap?.[side]}`)
    }
    result[side] = value
  }
  return result
}

export function startingMoraleFor(side, handicap = {}, bid = 0, chosenSide) {
  return STARTING_MORALE[side] - (handicap?.[side] ?? 0) - (side === chosenSide ? bid : 0)
}

export function maxBidFor(handicap = {}) {
  return Math.max(...HANDICAP_SIDES.map((side) => STARTING_MORALE[side] - (handicap?.[side] ?? 0))) - 1
}

/** Rule 17: a bid may leave the chosen army at one morale point, never none. */
export function canChooseSide(side, bid = 0, handicap = {}) {
  return startingMoraleFor(side, handicap, bid, side) >= 1
}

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

/** Seats are the engine player ids; chosenSide's army starts at its handicap- and bid-adjusted morale. */
export function assignSides(state, { alliedPlayerId, frenchPlayerId, chosenSide, bid = 0 }) {
  const handicap = state.handicap ?? {}
  assert(alliedPlayerId !== frenchPlayerId, 'The two players command different armies')
  const bySide = { [Side.Allied]: alliedPlayerId, [Side.French]: frenchPlayerId }
  for (const side of [Side.Allied, Side.French]) {
    assertExists(
      state.players.find((player) => player.playerId === bySide[side]),
      `Unknown player ${bySide[side]}`
    )
  }
  for (const player of state.players) {
    player.side = player.playerId === alliedPlayerId ? Side.Allied : Side.French
    player.startingMorale = startingMoraleFor(player.side, handicap, bid, chosenSide)
    player.morale = player.startingMorale
    player.moraleLost = 0
  }
  raiseArmies(state)
}
