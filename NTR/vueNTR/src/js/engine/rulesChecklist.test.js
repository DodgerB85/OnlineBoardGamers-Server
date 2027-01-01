// Rule checklist checks (rule 11, 12, 18): deep Santon ties, artillery in retreat, and shown faces.
import { describe, expect, it } from 'vitest'
import { AUSTERLITZ, SANTON_LOCALE } from './austerlitz.js'
import { Side } from './pieces.js'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'
import { CommandKind } from './attackTypes.js'
import { FeintEnd } from './attackDeclaration.js'
import { alliedTurn, artillery, assault, frenchTurn, infantry, TestGame } from './harness.js'
import { viewFor, visibleFace } from './units.js'
import { suggestedDeployment } from './suggestedDeployment.js'
import { applyActionDetailed } from './index.js'
import { attackerLossPoints, defenderLossPoints } from './combat.js'

const SANTON = SANTON_LOCALE
const BELOW = 64
const SIDE = 41
const approach = (from, into) => AUSTERLITZ.approachBetween(from, into).id

function santonGame(placements) {
  const game = alliedTurn(
    [
      { id: 'F-battery', side: Side.French, face: artillery(), locale: SANTON },
      ...placements,
    ],
    { santon: true }
  )
  game.arrange((state) => {
    const battery = state.unit('F-battery')
    battery.fixed = true
    battery.shown = { ...battery.face }
  })
  return game
}

function declareSantonAttack(game, orders, leaders) {
  const allied = game.playerOf(Side.Allied)
  const french = game.playerOf(Side.French)
  game.act(ActionType.ThreatenAttack, allied, { approach: approach(BELOW, SANTON) })
  game.act(ActionType.DeclareDefense, french, { unitIds: ['F-battery'] })
  game.act(ActionType.PressAttack, allied)
  game.act(ActionType.LeadDefense, french, { leaderIds: ['F-battery'] })
  return game.outcome(ActionType.DeclareAttack, allied, { orders, wide: false, leaderIds: leaders })
}

describe('rule 18 checklist: deep ties at the Santon', () => {
  it('lets the French win a tie against one attacker and keeps the battery', () => {
    const game = santonGame([{ id: 'A-lead', side: Side.Allied, face: infantry(2), locale: BELOW }])
    const result = declareSantonAttack(game, [{ kind: CommandKind.Unit, unitIds: ['A-lead'] }], ['A-lead'])
    expect(result).toMatchObject({ initialResult: 0, attackerWon: false })
    const state = game.hydrated
    expect(state.machineState).toBe(MachineState.Commanding)
    expect(state.unit('A-lead').face).toEqual(infantry(1))
    expect(state.unit('A-lead').position).toEqual({ locale: BELOW })
    expect(state.unit('F-battery').position).toEqual({ locale: SANTON })
  })

  it('gives a tie against greater numbers to the attackers and destroys the battery in the retreat', () => {
    const game = santonGame([
      { id: 'A-lead', side: Side.Allied, face: infantry(2), locale: BELOW, commanderId: 'langeron' },
      { id: 'A-second', side: Side.Allied, face: infantry(2), locale: BELOW, commanderId: 'langeron' },
    ])
    const result = declareSantonAttack(
      game,
      [{ kind: CommandKind.Corps, commanderId: 'langeron', unitIds: ['A-lead', 'A-second'] }],
      ['A-lead']
    )
    expect(result).toMatchObject({ initialResult: 0, attackerWon: true })
    expect(game.state.machineState).toBe(MachineState.Retreating)
    const french = game.playerOf(Side.French)
    game.act(ActionType.Retreat, french, { losses: {}, destinations: {}, kept: {} })
    const state = game.hydrated
    expect(state.machineState).toBe(MachineState.Commanding)
    expect(state.findUnit('F-battery')).toBeUndefined()
    expect(state.units.filter((unit) => unit.playerId === game.playerOf(Side.Allied)).every((unit) => unit.position?.locale === SANTON)).toBe(true)
    expect(state.playerOf(Side.French).morale).toBe(22)
  })

  it('can defend only one approach in a turn, so a second threat takes the hill', () => {
    const game = santonGame([
      { id: 'A-foot', side: Side.Allied, face: infantry(2), locale: BELOW },
      { id: 'A-horse', side: Side.Allied, face: infantry(2), locale: SIDE },
    ])
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.ThreatenAttack, allied, { approach: approach(BELOW, SANTON) })
    game.act(ActionType.DeclareDefense, french, { unitIds: ['F-battery'] })
    game.act(ActionType.DeclareFeint, allied, {
      orders: [{ kind: CommandKind.Unit, unitIds: ['A-foot'] }],
      end: FeintEnd.Reserve,
    })
    expect(game.state.machineState).toBe(MachineState.Commanding)
    game.act(ActionType.ThreatenAttack, allied, { approach: approach(SIDE, SANTON) })
    expect(() => game.act(ActionType.DeclareDefense, french, { unitIds: ['F-battery'] })).toThrow()
    game.act(ActionType.Retreat, french, { losses: {}, destinations: {}, kept: {} })
    game.act(ActionType.Occupy, allied, { orders: [{ kind: CommandKind.Unit, unitIds: ['A-horse'] }] })
    const state = game.hydrated
    expect(state.findUnit('F-battery')).toBeUndefined()
    expect(state.unit('A-horse').position).toEqual({ locale: SANTON })
    expect(state.playerOf(Side.French).morale).toBe(22)
  })

  it('gives French infantry in the Santon reserve the slope only while the battery stands there', () => {
    const attackFromBelow = (withBattery) => {
      const game = alliedTurn(
        [
          ...(withBattery ? [{ id: 'F-battery', side: Side.French, face: artillery(), locale: SANTON }] : []),
          { id: 'F-inf', side: Side.French, face: infantry(2), locale: SANTON },
          { id: 'A-lead', side: Side.Allied, face: infantry(3), locale: BELOW },
        ],
        { santon: true }
      )
      if (withBattery) {
        game.arrange((state) => {
          const battery = state.unit('F-battery')
          battery.fixed = true
          battery.shown = { ...battery.face }
        })
      }
      return assault(game, {
        attacker: Side.Allied,
        from: BELOW,
        into: SANTON,
        defenders: ['F-inf'],
        defenseLeaders: ['F-inf'],
        orders: [{ kind: CommandKind.Unit, unitIds: ['A-lead'] }],
        leaders: ['A-lead'],
      })
    }
    const sheltered = attackFromBelow(true)
    expect(sheltered).toMatchObject({ initialResult: 0, attackerWon: false })
    const exposed = attackFromBelow(false)
    expect(exposed).toMatchObject({ initialResult: 1, attackerWon: true })
  })

  it('lets no other artillery on the Santon hold its ground after a retreat before combat', () => {
    const game = frenchTurn(
      [
        { id: 'F-gun', side: Side.French, face: artillery(), locale: SANTON, facing: BELOW },
        { id: 'A-inf', side: Side.Allied, face: infantry(3), locale: BELOW },
      ],
      { santon: true }
    )
    const french = game.playerOf(Side.French)
    const allied = game.playerOf(Side.Allied)
    game.act(ActionType.ThreatenAttack, french, { approach: approach(SANTON, BELOW) })
    const loss = AUSTERLITZ.approachBetween(BELOW, SANTON).wide ? 2 : 1
    const refuge = AUSTERLITZ.passableApproachesOf(BELOW)
      .map((edge) => edge.neighbour)
      .find((locale) => locale !== SANTON)
    game.act(ActionType.Retreat, allied, {
      losses: { 'A-inf': loss },
      destinations: { 'A-inf': refuge },
      kept: {},
    })
    expect(() =>
      game.act(ActionType.Occupy, french, { orders: [{ kind: CommandKind.Unit, unitIds: ['F-gun'] }], artilleryStays: true })
    ).toThrow(/could have led/)
    game.act(ActionType.Occupy, french, { orders: [{ kind: CommandKind.Unit, unitIds: ['F-gun'] }] })
    expect(game.hydrated.unit('F-gun').position).toEqual({ locale: BELOW })
  })
})

describe('rule 11 checklist: attack control and counter-attacks', () => {
  it('keeps the attack actors on its steps until it resolves', () => {
    const game = frenchTurn([
      { id: 'F-inf', side: Side.French, face: infantry(3), locale: 95 },
      { id: 'A-inf', side: Side.Allied, face: infantry(2), locale: 108 },
    ])
    const french = game.playerOf(Side.French)
    const allied = game.playerOf(Side.Allied)
    game.act(ActionType.ThreatenAttack, french, { approach: approach(95, 108) })
    expect(game.state.machineState).toBe(MachineState.DefenseResponse)
    expect(game.validActionTypes(french)).toEqual([])
    expect([...game.validActionTypes(allied)].sort()).toEqual([ActionType.DeclareDefense, ActionType.Retreat].sort())
  })

  it('does not let artillery counter-attack, while the defender may decline', () => {
    const game = frenchTurn([
      { id: 'F-inf', side: Side.French, face: infantry(3), locale: 95 },
      { id: 'A-inf', side: Side.Allied, face: infantry(2), locale: 108, commanderId: 'langeron' },
      { id: 'A-gun', side: Side.Allied, face: artillery(), locale: 108, commanderId: 'langeron' },
    ])
    const french = game.playerOf(Side.French)
    const allied = game.playerOf(Side.Allied)
    game.act(ActionType.ThreatenAttack, french, { approach: approach(95, 108) })
    game.act(ActionType.DeclareDefense, allied, { unitIds: ['A-inf', 'A-gun'] })
    game.act(ActionType.PressAttack, french)
    game.act(ActionType.LeadDefense, allied, { leaderIds: ['A-inf'] })
    game.act(ActionType.DeclareAttack, french, {
      orders: [{ kind: CommandKind.Unit, unitIds: ['F-inf'] }],
      wide: false,
      leaderIds: ['F-inf'],
    })
    expect(game.state.machineState).toBe(MachineState.CounterAttackDecision)
    expect(() => game.act(ActionType.CounterAttack, allied, { unitIds: ['A-gun'] })).toThrow(/Artillery cannot counter-attack/)
    game.act(ActionType.CounterAttack, allied, { unitIds: [] })
    expect(game.state.machineState).toBe(MachineState.Retreating)
  })

  it('forces blocking pieces to defend rather than retreat before combat', () => {
    const game = frenchTurn([
      { id: 'F-inf', side: Side.French, face: infantry(3), locale: 95 },
      { id: 'A-block', side: Side.Allied, face: infantry(2), locale: 108, facing: 95 },
    ])
    game.act(ActionType.ThreatenAttack, game.playerOf(Side.French), { approach: approach(95, 108) })
    expect(game.state.machineState).toBe(MachineState.FeintDecision)
    expect(game.state.attack.defendingUnitIds).toEqual(['A-block'])
  })
})

describe('rule 11 checklist: combat loss points with artillery', () => {
  it('spares an artillery-led attacker and counts only the surplus against defenders', () => {
    expect(attackerLossPoints([artillery()], 2, -1)).toBe(0)
    expect(defenderLossPoints([artillery()], [infantry(2), artillery()], 2)).toBe(2)
    expect(defenderLossPoints([infantry(3)], [artillery()], 2)).toBe(2)
    expect(defenderLossPoints([infantry(3)], [infantry(2)], 2)).toBe(3)
  })
})

describe('rule 12 checklist: artillery and retreats', () => {
  it('destroys retreating artillery even when no loss is assigned to it', () => {
    const game = alliedTurn([
      { id: 'A-inf', side: Side.Allied, face: infantry(3), locale: 95 },
      { id: 'F-inf', side: Side.French, face: infantry(2), locale: 108 },
      { id: 'F-gun', side: Side.French, face: artillery(), locale: 108 },
    ])
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.ThreatenAttack, allied, { approach: approach(95, 108) })
    game.act(ActionType.DeclareDefense, french, { unitIds: ['F-inf'] })
    game.act(ActionType.PressAttack, allied)
    game.act(ActionType.LeadDefense, french, { leaderIds: ['F-inf'] })
    game.act(ActionType.DeclareAttack, allied, {
      orders: [{ kind: CommandKind.Unit, unitIds: ['A-inf'] }],
      wide: false,
      leaderIds: ['A-inf'],
    })
    expect(game.state.machineState).toBe(MachineState.Retreating)
    game.act(ActionType.Retreat, french, { losses: {}, destinations: { 'F-inf': 96 }, kept: {} })
    const state = game.hydrated
    expect(state.findUnit('F-gun')).toBeUndefined()
    expect(state.unit('A-inf').position).toEqual({ locale: 108 })
  })
})

describe('rule 7 checklist: shown faces and the fixed battery', () => {
  it('keeps an attack plan private to the attacker in the viewer projection', () => {
    const game = frenchTurn([
      { id: 'F-inf', side: Side.French, face: infantry(3), locale: 95 },
      { id: 'A-inf', side: Side.Allied, face: infantry(2), locale: 108 },
    ])
    const french = game.playerOf(Side.French)
    const allied = game.playerOf(Side.Allied)
    const plan = { kind: CommandKind.Unit, unitIds: ['F-inf'] }
    game.act(ActionType.ThreatenAttack, french, { approach: approach(95, 108), plan })
    expect(viewFor(game.state, french).attack.attackPlan).toEqual({ playerId: french, order: plan })
    expect(viewFor(game.state, allied).attack).not.toHaveProperty('attackPlan')
    expect(viewFor(game.state, undefined).attack).not.toHaveProperty('attackPlan')
  })

  it('shelters French infantry in the Santon reserve from guns firing up the slope while the battery stands', () => {
    const climbExposedToGuns = (withBattery) => {
      const game = alliedTurn(
        [
          ...(withBattery ? [{ id: 'F-battery', side: Side.French, face: artillery(), locale: SANTON }] : []),
          { id: 'F-inf', side: Side.French, face: infantry(2), locale: SANTON },
          { id: 'A-gun', side: Side.Allied, face: artillery(), locale: BELOW, facing: SANTON },
        ],
        { santon: true }
      )
      if (withBattery) {
        game.arrange((state) => {
          const battery = state.unit('F-battery')
          battery.fixed = true
          battery.shown = { ...battery.face }
        })
      }
      return assault(game, {
        attacker: Side.Allied,
        from: BELOW,
        into: SANTON,
        defenders: ['F-inf'],
        defenseLeaders: [],
        orders: [{ kind: CommandKind.Unit, unitIds: ['A-gun'] }],
        leaders: ['A-gun'],
      })
    }
    const sheltered = climbExposedToGuns(true)
    expect(sheltered.initialResult).toBeLessThan(climbExposedToGuns(false).initialResult)
  })

  it('shows the fixed battery face-up to both players from deployment', () => {
    const game = new TestGame()
    game.deploy(Side.Allied)
    const deployment = suggestedDeployment(game.hydrated, Side.French)
    const state = applyActionDetailed(game.state, {
      type: ActionType.DeployArmy,
      playerId: game.playerOf(Side.French),
      deployment,
    }).state
    const battery = state.units.find((unit) => unit.fixed === true)
    expect(battery.shown).toEqual(battery.face)
    for (const viewer of [game.playerOf(Side.French), game.playerOf(Side.Allied), undefined]) {
      expect(visibleFace(state, battery, viewer)).toEqual(battery.face)
    }
    const alliedView = viewFor(state, game.playerOf(Side.Allied))
    expect(alliedView.units.find((unit) => unit.id === battery.id).face).toBeUndefined()
    expect(alliedView.units.find((unit) => unit.id === battery.id).shown).toEqual(battery.face)
  })
})
