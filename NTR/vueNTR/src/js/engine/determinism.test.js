// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/definition/determinism.spec.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Not ported: 'either player Allies depending on the seed' and 'either player opens the morale auction' (seats fix the sides).
import { describe, expect, it } from 'vitest'
import { STARTING_ARMIES, Side, UnitType } from './pieces.js'
import { CommandKind } from './attackTypes.js'
import { FeintEnd } from './attackDeclaration.js'
import { AUSTERLITZ } from './austerlitz.js'
import { TestGame, arrangeBattlefield } from './harness.js'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'

const SEED = '5eed5eed5eed5eed5eed5eed5eed5eed'
const OTHER_SEED = '0ddba110ddba110ddba110ddba110dd0'

const BETWEEN = 94
const ST_HILAIRE = 93
const BAGRATION = 67

function facesById(game) {
  return Object.fromEntries(game.canonical.units.map((unit) => [unit.id, unit.face]))
}

function ordered(faces) {
  return faces.map((face) => JSON.stringify(face)).toSorted()
}

describe('starting a game from a master seed', () => {
  it('deals the same blocks to the same armies and players for the same seed', () => {
    const first = new TestGame({}, SEED)
    const second = new TestGame({}, SEED)
    expect(second.canonical).toEqual(first.canonical)
    expect(second.playerOf(Side.Allied)).toBe(first.playerOf(Side.Allied))
  })

  it('deals the same armies differently for another seed', () => {
    const first = new TestGame({}, SEED)
    const second = new TestGame({}, OTHER_SEED)
    expect(facesById(second)).not.toEqual(facesById(first))
    for (const game of [first, second]) {
      for (const side of [Side.French, Side.Allied]) {
        const army = game.canonical.units.filter((unit) => unit.playerId === game.playerOf(side))
        expect(ordered(army.map((unit) => unit.face))).toEqual(ordered(STARTING_ARMIES[side]))
      }
    }
  })
})

describe('playing the same actions from the same seed', () => {
  function opening(seed) {
    const game = new TestGame({}, seed)
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    const transcript = [...game.deploy(Side.Allied), ...game.deploy(Side.French)]
    const [picket] = game.hydrated.corpsUnits('langeron')
    const [feinter] = game.hydrated.corpsUnits('st-hilaire')
    const play = (type, playerId, payload) => transcript.push(...game.act(type, playerId, payload))

    play(ActionType.Move, allied, { order: { kind: CommandKind.Unit, unitIds: [picket.id] }, to: { locale: BETWEEN } })
    play(ActionType.EndTurn, allied)
    play(ActionType.ThreatenAttack, french, { approach: AUSTERLITZ.approachBetween(ST_HILAIRE, BETWEEN).id })
    play(ActionType.DeclareDefense, allied, { unitIds: [picket.id] })
    play(ActionType.DeclareFeint, french, { orders: [{ kind: CommandKind.Unit, unitIds: [feinter.id] }], end: FeintEnd.Reserve })
    play(ActionType.EndTurn, french)
    return { game, transcript }
  }

  it('reaches the same state through the same actions, the automatic ones included', () => {
    const first = opening(SEED)
    const second = opening(SEED)
    expect(first.game.state.machineState).toBe(MachineState.Commanding)
    expect(first.game.hydrated.round).toBe(1)
    expect(first.transcript.filter((action) => action.source === 'System').map((action) => action.type)).toEqual([
      ActionType.Advance
    ])
    expect(second.transcript).toEqual(first.transcript)
    expect(second.game.canonical).toEqual(first.game.canonical)
  })

  it('plays the same game on other blocks from another seed', () => {
    const first = opening(SEED)
    const second = opening(OTHER_SEED)
    expect(facesById(second.game)).not.toEqual(facesById(first.game))
  })
})

describe('the shuffle of blocks at the end of a turn (rule 7)', () => {
  const corps = [
    ...[1, 2, 3].map((strength) => ({ type: UnitType.Infantry, strength })),
    ...[1, 2, 3].map((strength) => ({ type: UnitType.Cavalry, strength })),
    { type: UnitType.Artillery, strength: 1 },
    { type: UnitType.Infantry, strength: 3, guard: true }
  ].map((face, index) => ({
    id: `A-${index}`,
    side: Side.Allied,
    face,
    locale: BAGRATION,
    commanderId: 'bagration'
  }))

  function shuffled(seed) {
    const game = new TestGame({}, seed)
    game.deployBoth()
    arrangeBattlefield(game, corps)
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    return game.canonical.units.map((unit) => unit.face)
  }

  it('comes out the same for the same seed and differently for another', () => {
    const dealt = corps.map((unit) => unit.face)
    const first = shuffled(SEED)
    expect(shuffled(SEED)).toEqual(first)
    expect(shuffled(OTHER_SEED)).not.toEqual(first)
    expect(first).not.toEqual(dealt)
    expect(ordered(first)).toEqual(ordered(dealt))
  })
})
