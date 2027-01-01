import { describe, expect, it } from 'vitest'
import { AUSTERLITZ, SANTON_LOCALE } from './austerlitz.js'
import { Side } from './pieces.js'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'
import { alliedTurn, artillery, assault, frenchTurn, infantry } from './harness.js'

const neighbours = AUSTERLITZ.passableApproachesOf(SANTON_LOCALE)
const intoSanton = (approach) => AUSTERLITZ.approach(approach.opposite)

function fixedBattery(game, batteryId = 'F-fixed') {
  game.arrange((state) => {
    const unit = state.unit(batteryId)
    unit.fixed = true
    unit.commanderId = undefined
    unit.shown = { ...unit.face }
  })
  return game
}

function prepared(turn, placements, { batteryId = 'F-fixed', santon = true } = {}) {
  const game = fixedBattery(turn(placements, { santon }), batteryId)
  return { game, french: game.playerOf(Side.French), allied: game.playerOf(Side.Allied) }
}

describe('rule 18: the fixed battery on the Santon', () => {
  it.each(neighbours)('can lead an attack from reserve into locale $neighbour', (approach) => {
    const { game, french, allied } = prepared(frenchTurn, [
      { id: 'F-fixed', side: Side.French, face: artillery(), locale: SANTON_LOCALE },
      { id: 'A-def', side: Side.Allied, face: infantry(2), locale: approach.neighbour },
    ])
    game.act(ActionType.ThreatenAttack, french, { approach: approach.id })
    game.act(ActionType.DeclareDefense, allied, { unitIds: ['A-def'] })
    game.act(ActionType.PressAttack, french)
    game.act(ActionType.LeadDefense, allied, { leaderIds: [] })
    expect(() =>
      game.act(ActionType.DeclareAttack, french, {
        orders: [{ kind: 'Unit', unitIds: ['F-fixed'] }],
        wide: false,
        leaderIds: ['F-fixed'],
      })
    ).not.toThrow()
  })

  it('cannot lead from reserve without the Santon rule', () => {
    const { game, french, allied } = prepared(
      frenchTurn,
      [
        { id: 'F-fixed', side: Side.French, face: artillery(), locale: SANTON_LOCALE },
        { id: 'A-def', side: Side.Allied, face: infantry(2), locale: neighbours[0].neighbour },
      ],
      { santon: false }
    )
    const approach = neighbours[0]
    expect(() => {
      game.act(ActionType.ThreatenAttack, french, { approach: approach.id })
      game.act(ActionType.DeclareDefense, allied, { unitIds: ['A-def'] })
      game.act(ActionType.PressAttack, french)
      game.act(ActionType.LeadDefense, allied, { leaderIds: [] })
      game.act(ActionType.DeclareAttack, french, {
        orders: [{ kind: 'Unit', unitIds: ['F-fixed'] }],
        wide: false,
        leaderIds: ['F-fixed'],
      })
    }).toThrow()
  })

  it('defends and leads from the reserve of the Santon', () => {
    const approach = intoSanton(neighbours[0])
    const { game, french, allied } = prepared(alliedTurn, [
      { id: 'A-lead', side: Side.Allied, face: infantry(3), locale: approach.locale },
      { id: 'F-fixed', side: Side.French, face: artillery(), locale: SANTON_LOCALE },
    ])
    game.act(ActionType.ThreatenAttack, allied, { approach: approach.id })
    game.act(ActionType.DeclareDefense, french, { unitIds: ['F-fixed'] })
    game.act(ActionType.PressAttack, allied)
    expect(() => game.act(ActionType.LeadDefense, french, { leaderIds: ['F-fixed'] })).not.toThrow()
    expect(game.state.machineState).toBe(MachineState.AttackDeclaration)
  })

  it('applies the printed approach penalties to reserve defenders while the fixed battery holds the Santon', () => {
    const approach = AUSTERLITZ.approachBetween(41, SANTON_LOCALE).id
    const fight = (withBattery) => {
      const placements = [
        { id: 'A-lead', side: Side.Allied, face: infantry(3), locale: 41 },
        { id: 'F-inf', side: Side.French, face: infantry(3), locale: SANTON_LOCALE },
      ]
      if (withBattery) {
        placements.push({ id: 'F-fixed', side: Side.French, face: artillery(), locale: SANTON_LOCALE })
      }
      const game = alliedTurn(placements, { santon: true })
      if (withBattery) {
        fixedBattery(game)
      }
      return assault(game, {
        attacker: Side.Allied,
        from: 41,
        into: SANTON_LOCALE,
        defenders: ['F-inf'],
        defenseLeaders: ['F-inf'],
        orders: [{ kind: 'Unit', unitIds: ['A-lead'] }],
        leaders: ['A-lead'],
      })
    }
    expect(approach).toBeDefined()
    expect(fight(true).initialResult).toBe(fight(false).initialResult - 1)
  })

  it('bars other artillery on the Santon from leading', () => {
    const approach = intoSanton(neighbours[0])
    const { game, french, allied } = prepared(
      alliedTurn,
      [
        { id: 'A-lead', side: Side.Allied, face: infantry(3), locale: approach.locale },
        { id: 'F-fixed', side: Side.French, face: artillery(), locale: SANTON_LOCALE },
        { id: 'F-gun', side: Side.French, face: artillery(), locale: SANTON_LOCALE },
      ],
      { batteryId: 'F-fixed' }
    )
    game.act(ActionType.ThreatenAttack, allied, { approach: approach.id })
    game.act(ActionType.DeclareDefense, french, { unitIds: ['F-gun'] })
    game.act(ActionType.PressAttack, allied)
    expect(() => game.act(ActionType.LeadDefense, french, { leaderIds: ['F-gun'] })).toThrow(/Santon/)
  })
})
