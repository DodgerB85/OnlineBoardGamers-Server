// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/commands.spec.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Not ported: 'the morale auction' and 'the first player choosing the army' (sides are fixed by seat).
import { describe, expect, it } from 'vitest'
import { Side, STARTING_MORALE } from './pieces.js'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'
import { TestGame, arrangeBattlefield, artillery, cavalry, infantry, defendWith } from './harness.js'
import { CommandKind } from './attackTypes.js'
import { FeintEnd } from './attackDeclaration.js'
import { nextDecision } from './attackDecisions.js'


const WEST = 93
const EAST = 94

function alliedTurn(placements) {
  const game = new TestGame()
  game.deployBoth()
  arrangeBattlefield(game, placements)
  return game
}

describe('the Allied limit of five corps commands', () => {
  const placements = [
    { id: 'A-1', side: Side.Allied, face: infantry(3), locale: EAST, commanderId: 'bagration' },
    { id: 'A-2', side: Side.Allied, face: infantry(2), locale: EAST, commanderId: 'bagration' },
    { id: 'A-3', side: Side.Allied, face: infantry(2), locale: EAST, commanderId: 'constantine' },
    { id: 'A-4', side: Side.Allied, face: infantry(2), locale: EAST, commanderId: 'constantine' },
    { id: 'F-inf', side: Side.French, face: infantry(2), locale: WEST }
  ]
  const together = [
    { kind: CommandKind.Corps, commanderId: 'bagration', unitIds: ['A-1', 'A-2'] },
    { kind: CommandKind.Corps, commanderId: 'constantine', unitIds: ['A-3', 'A-4'] }
  ]

  function pressed(alreadyUsed) {
    const game = alliedTurn(placements)
    const allied = game.playerOf(Side.Allied)
    game.arrange((state) => {
      state.getPlayerState(allied).corpsCommandsUsed = alreadyUsed
    })
    game.act(ActionType.ThreatenAttack, allied, { approach: game.hydrated.map.approachBetween(EAST, WEST).id })
    defendWith(game, game.playerOf(Side.French), ['F-inf'])
    game.act(ActionType.PressAttack, allied)
    game.act(ActionType.LeadDefense, game.playerOf(Side.French), { leaderIds: [] })
    return game
  }

  it('counts every command of a combined attack', () => {
    const declaration = { orders: together, wide: false, leaderIds: ['A-1'] }
    const overspent = pressed(4)
    expect(() => overspent.act(ActionType.DeclareAttack, overspent.playerOf(Side.Allied), declaration)).toThrow(
      /corps commands/
    )

    const affordable = pressed(3)
    affordable.act(ActionType.DeclareAttack, affordable.playerOf(Side.Allied), declaration)
    expect(affordable.hydrated.playerOf(Side.Allied).corpsCommandsUsed).toBe(5)
  })
})

describe('French corps commands', () => {
  function toFirstApproach(game, commanderId, kind, take) {
    const state = game.hydrated
    const locale = state.commander(commanderId).position?.locale
    if (locale === undefined) {
      throw new Error(`${commanderId} is not on the map`)
    }
    const unmoved = state
      .corpsUnits(commanderId)
      .filter((unit) => unit.movesThisTurn === undefined)
      .map((unit) => unit.id)
    return {
      order: { kind, commanderId, unitIds: unmoved.slice(0, take) },
      to: { locale, approach: state.map.passableApproachesOf(locale)[0].id }
    }
  }

  it('have no limit but one for each corps (rule 9)', () => {
    const game = new TestGame()
    game.deployBoth()
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    const french = game.playerOf(Side.French)
    const [first, ...others] = game.hydrated
      .commandersOf(french)
      .filter((commander) => commander.position !== undefined)
      .map((commander) => commander.id)
    expect(others).toHaveLength(5)

    game.act(ActionType.Move, french, toFirstApproach(game, first, CommandKind.Detach, 1))
    expect(() => game.act(ActionType.Move, french, toFirstApproach(game, first, CommandKind.Corps))).toThrow(
      /cannot give another command/
    )

    for (const commanderId of others) {
      game.act(ActionType.Move, french, toFirstApproach(game, commanderId, CommandKind.Corps))
    }
    expect(game.hydrated.getPlayerState(french).corpsCommandsUsed).toBe(6)
  })
})

describe('a corps is never just a commander', () => {
  function feinted() {
    const game = alliedTurn([
      { id: 'A-inf', side: Side.Allied, face: infantry(2), locale: EAST },
      { id: 'F-1', side: Side.French, face: infantry(2), locale: WEST, commanderId: 'lannes' },
      { id: 'F-2', side: Side.French, face: infantry(2), locale: WEST, commanderId: 'lannes' }
    ])
    const allied = game.playerOf(Side.Allied)
    game.act(ActionType.ThreatenAttack, allied, { approach: game.hydrated.map.approachBetween(EAST, WEST).id })
    defendWith(game, game.playerOf(Side.French), ['F-1', 'F-2'])
    game.act(ActionType.DeclareFeint, allied, {
      orders: [{ kind: CommandKind.Unit, unitIds: ['A-inf'] }],
      end: FeintEnd.Reserve
    })
    return game
  }

  it('sends the commander forward when every unit with it advances', () => {
    const game = feinted()
    const french = game.playerOf(Side.French)
    expect(nextDecision(game.hydrated)).toMatchObject({ playerId: french })
    expect(() => game.act(ActionType.Advance, french, { unitIds: ['F-1', 'F-2'], commanderIds: [] })).toThrow(/goes forward/)
    game.act(ActionType.Advance, french, { unitIds: ['F-1', 'F-2'], commanderIds: ['lannes'] })
    const state = game.hydrated
    expect(state.commander('lannes').position).toEqual(state.unit('F-1').position)
    expect(state.corpsUnits('lannes')).toHaveLength(2)
  })

  it('lets the commander stay with a unit that stays', () => {
    const game = feinted()
    game.act(ActionType.Advance, game.playerOf(Side.French), { unitIds: ['F-1'], commanderIds: [] })
    const state = game.hydrated
    expect(state.commander('lannes').position).toEqual({ locale: WEST })
    expect(state.unit('F-1').commanderId).toBeUndefined()
    expect(state.unit('F-2').commanderId).toBe('lannes')
  })
})

describe('an advance that leaves nothing to choose', () => {
  function feintAgainst(defenders, named) {
    const game = alliedTurn([{ id: 'A-inf', side: Side.Allied, face: infantry(2), locale: EAST }, ...defenders])
    const allied = game.playerOf(Side.Allied)
    game.act(ActionType.ThreatenAttack, allied, { approach: game.hydrated.map.approachBetween(EAST, WEST).id })
    defendWith(game, game.playerOf(Side.French), named)
    const processed = game.act(ActionType.DeclareFeint, allied, {
      orders: [{ kind: CommandKind.Unit, unitIds: ['A-inf'] }],
      end: FeintEnd.Reserve
    })
    return { game, processed }
  }

  const blocking = (game) => ({ locale: WEST, approach: game.hydrated.map.approachBetween(WEST, EAST).id })

  it('is made at once by a single detached defender', () => {
    const { game, processed } = feintAgainst([{ id: 'F-1', side: Side.French, face: infantry(2), locale: WEST }], ['F-1'])
    expect(processed.map((action) => [action.type, action.source])).toEqual([
      [ActionType.DeclareFeint, 'User'],
      [ActionType.Advance, 'System']
    ])
    const state = game.hydrated
    expect(state.unit('F-1').position).toEqual(blocking(game))
    expect(state.attack).toBeUndefined()
    expect(state.machineState).toBe(MachineState.Commanding)
  })

  it('takes the commander along when the unit is the last standing with it', () => {
    const { game } = feintAgainst(
      [{ id: 'F-1', side: Side.French, face: infantry(2), locale: WEST, commanderId: 'lannes' }],
      ['F-1']
    )
    const state = game.hydrated
    expect(state.attack).toBeUndefined()
    expect(state.unit('F-1').position).toEqual(blocking(game))
    expect(state.commander('lannes').position).toEqual(blocking(game))
    expect(state.unit('F-1').commanderId).toBe('lannes')
  })

  it('is still asked when the commander could stay behind with another unit', () => {
    const { game, processed } = feintAgainst(
      [
        { id: 'F-1', side: Side.French, face: infantry(2), locale: WEST, commanderId: 'lannes' },
        { id: 'F-2', side: Side.French, face: infantry(2), locale: WEST, commanderId: 'lannes' }
      ],
      ['F-1']
    )
    expect(processed).toHaveLength(1)
    expect(nextDecision(game.hydrated)).toMatchObject({ unitIds: ['F-1'] })
    expect(game.state.machineState).toBe(MachineState.ResolvingAttack)
  })
})

describe('elite commitment of defense leading units', () => {
  it('spares a leading unit that a narrow attack passes by', () => {
    const game = new TestGame()
    game.deployBoth()
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    arrangeBattlefield(game, [
      { id: 'F-inf', side: Side.French, face: infantry(3), locale: WEST },
      { id: 'A-heavy', side: Side.Allied, face: cavalry(3), locale: EAST, facing: WEST },
      { id: 'A-light', side: Side.Allied, face: cavalry(2), locale: EAST, facing: WEST }
    ])
    const french = game.playerOf(Side.French)
    game.act(ActionType.ThreatenAttack, french, { approach: game.hydrated.map.approachBetween(WEST, EAST).id })
    defendWith(game, game.playerOf(Side.Allied), ['A-heavy', 'A-light'])
    game.act(ActionType.PressAttack, french)
    game.act(ActionType.LeadDefense, game.playerOf(Side.Allied), { leaderIds: ['A-heavy', 'A-light'] })
    expect(game.hydrated.unit('A-heavy').shown).toEqual(cavalry(3))
    game.act(ActionType.DeclareAttack, french, {
      orders: [{ kind: CommandKind.Unit, unitIds: ['F-inf'] }],
      wide: false,
      leaderIds: ['F-inf'],
      targetLeaderId: 'A-light'
    })
    const allied = game.hydrated.playerOf(Side.Allied)
    expect(game.state.machineState).toBe(MachineState.CounterAttackDecision)
    expect(allied.heavyCavalryCommitted).toBe(false)
    expect(allied.morale).toBe(STARTING_MORALE[Side.Allied])
  })
})

describe('attaching', () => {
  it('takes the fixed battery into a corps like any other unit', () => {
    const game = new TestGame()
    game.deployBoth()
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    arrangeBattlefield(game, [
      { id: 'F-inf', side: Side.French, face: infantry(2), locale: WEST, facing: EAST, commanderId: 'lannes' },
      { id: 'F-fixed', side: Side.French, face: artillery(), locale: WEST, facing: EAST }
    ])
    game.arrange((state) => {
      state.unit('F-fixed').fixed = true
    })
    game.act(ActionType.Attach, game.playerOf(Side.French), { commanderId: 'lannes', unitId: 'F-fixed' })
    expect(game.hydrated.unit('F-fixed').commanderId).toBe('lannes')
  })
})
