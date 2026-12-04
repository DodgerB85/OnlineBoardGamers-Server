// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/definition/visibility.spec.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Hiding is browser-side: viewFor(state, viewerPlayerId) is the projection (no viewerPlayerId is a spectator).
// Not ported: 'hides the deployment action from the other player' (server action projection).
import { describe, expect, it } from 'vitest'
import { Side } from './pieces.js'
import { CommandKind } from './attackTypes.js'
import { FeintEnd } from './attackDeclaration.js'
import { Game } from './gameState.js'
import { TestGame, arrangeBattlefield, cavalry, defendWith, frenchTurn, infantry } from './harness.js'
import { ActionType } from './actions.js'
import { viewFor, visibleFace } from './units.js'

describe("Napoleon's Triumph hidden blocks", () => {
  it('shows each player only the faces of their own blocks', () => {
    const game = new TestGame()
    game.deployBoth()
    const french = game.playerOf(Side.French)
    const view = viewFor(game.canonical, french)
    for (const unit of view.units) {
      if (unit.playerId === french) {
        expect(unit.face).toBeDefined()
      } else {
        expect(unit).not.toHaveProperty('face')
      }
    }
    const watching = viewFor(game.canonical, undefined)
    const known = watching.units.filter((unit) => 'face' in unit)
    expect(known).toEqual([])
    expect(watching.units.filter((unit) => unit.shown)).toHaveLength(1)
  })

  it('answers visibleFace the same way: own blocks, or what was shown', () => {
    const game = new TestGame()
    game.deployBoth()
    const french = game.playerOf(Side.French)
    for (const unit of game.state.units) {
      const face = visibleFace(game.state, unit, french)
      if (unit.playerId === french) expect(face).toEqual(unit.face)
      else expect(face).toEqual(unit.shown)
    }
    expect(game.state.units.filter((unit) => visibleFace(game.state, unit, undefined))).toHaveLength(1)
  })

  it('keeps positions, corps and counts public', () => {
    const game = new TestGame()
    game.deployBoth()
    const view = viewFor(game.canonical, game.playerOf(Side.French))
    const hydrated = new Game(view)
    expect(hydrated.corpsUnits('langeron').length).toBeGreaterThan(0)
    expect(hydrated.commander('langeron').position).toEqual({ locale: 106 })
  })

  it.skip('hides the deployment action from the other player (server action projection, not ported)', () => {})

  it('keeps what the attacker means to attack with to the attacker alone', () => {
    const game = new TestGame()
    game.deployBoth()
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    arrangeBattlefield(game, [
      { id: 'F-inf', side: Side.French, face: infantry(3), locale: 95 },
      { id: 'A-inf', side: Side.Allied, face: infantry(2), locale: 108 }
    ])
    const french = game.playerOf(Side.French)
    const allied = game.playerOf(Side.Allied)
    const approach = game.hydrated.map.approachBetween(95, 108).id
    const plan = { kind: CommandKind.Unit, unitIds: ['F-inf'] }
    expect(() =>
      game.act(ActionType.ThreatenAttack, french, { approach, plan: { kind: CommandKind.Unit, unitIds: ['A-inf'] } })
    ).toThrow(/own units/)

    game.act(ActionType.ThreatenAttack, french, { approach, plan })
    // Their server projection showed the defender only {playerId} of the attack plan; here the plan stays in state and the browser hides it.
    expect(game.state.attack?.attackPlan).toEqual({ playerId: french, order: plan })
    expect(allied).toBeDefined()
  })

  it('shows the defense leading units to nobody until the defender names them, after the attack is pressed', () => {
    const game = new TestGame()
    game.deployBoth()
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    arrangeBattlefield(game, [
      { id: 'F-inf', side: Side.French, face: infantry(3), locale: 95 },
      { id: 'A-inf', side: Side.Allied, face: infantry(2), locale: 108, facing: 95 },
      { id: 'A-cav', side: Side.Allied, face: cavalry(2), locale: 108, facing: 95 }
    ])
    const french = game.playerOf(Side.French)
    const allied = game.playerOf(Side.Allied)
    const [, defense] = game.act(ActionType.ThreatenAttack, french, {
      approach: game.hydrated.map.approachBetween(95, 108).id
    })
    expect(defense.type).toBe(ActionType.DeclareDefense)

    game.act(ActionType.PressAttack, french)
    for (const playerId of [french, allied]) {
      const view = viewFor(game.canonical, playerId)
      expect(view.attack?.defenseLeaderIds).toEqual([])
      expect(view.attack?.awaits).toBe('Leaders')
    }
    const beforeTheyAreNamed = viewFor(game.canonical, french)
    expect(beforeTheyAreNamed.units.find((unit) => unit.id === 'A-cav')).not.toHaveProperty('shown')

    game.act(ActionType.LeadDefense, allied, { leaderIds: ['A-cav'] })
    const pressed = viewFor(game.canonical, french)
    expect(pressed.attack?.defenseLeaderIds).toEqual(['A-cav'])
    expect(pressed.units.find((unit) => unit.id === 'A-cav')?.shown).toEqual(cavalry(2))
    expect(pressed.units.find((unit) => unit.id === 'A-inf')).not.toHaveProperty('shown')
  })

  it('forgets what was seen once blocks standing together are shuffled at the end of the turn', () => {
    const game = new TestGame()
    game.deployBoth()
    game.arrange((state) => {
      const [first, second] = state.corpsUnits('langeron')
      state.reveal(first)
      const loner = state.corpsUnits('bagration')[0]
      state.detach(loner)
      loner.position = { locale: 68 }
      state.reveal(loner)
      expect(second.shown).toBeUndefined()
    })
    const loner = game.hydrated.units.find((unit) => unit.position?.locale === 68)
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    const state = game.hydrated
    expect(state.corpsUnits('langeron').every((unit) => unit.shown === undefined)).toBe(true)
    expect(state.unit(loner?.id ?? '').shown).toEqual(loner?.face)
  })

  /** Bagration's corps cut down to two units, given these faces and both shown to the French. */
  function seenBagrationPair(first, second) {
    const game = new TestGame()
    game.deployBoth()
    game.arrange((state) => {
      const [kept, other, ...rest] = state.corpsUnits('bagration')
      for (const unit of rest) {
        state.detach(unit)
        unit.position = { locale: 68 }
      }
      kept.face = first
      other.face = second
      state.revealAll([kept, other])
    })
    return game
  }

  it('keeps blocks standing together seen when the opponent has seen them all with the same face', () => {
    const game = seenBagrationPair(cavalry(2), cavalry(2))
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    expect(game.hydrated.corpsUnits('bagration').map((unit) => unit.shown)).toEqual([cavalry(2), cavalry(2)])
  })

  it('forgets blocks standing together the opponent has seen with different faces', () => {
    const game = seenBagrationPair(cavalry(2), infantry(2))
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
    expect(game.hydrated.corpsUnits('bagration').every((unit) => unit.shown === undefined)).toBe(true)
  })

  it('keeps cavalry riding on by road hidden from the defender until its move is over', () => {
    const game = frenchTurn([
      { id: 'F-cav', side: Side.French, face: cavalry(2), locale: 53 },
      { id: 'A-screen', side: Side.Allied, face: cavalry(1), locale: 63 },
      { id: 'A-line', side: Side.Allied, face: infantry(2), locale: 64 }
    ])
    const french = game.playerOf(Side.French)
    const allied = game.playerOf(Side.Allied)
    const rider = { kind: CommandKind.Unit, unitIds: ['F-cav'] }
    const seenByAllies = () => viewFor(game.canonical, allied).units.find((unit) => unit.id === 'F-cav')?.shown
    game.act(ActionType.ThreatenAttack, french, { approach: game.hydrated.map.approachBetween(53, 63).id })
    game.act(ActionType.Retreat, allied, { losses: {}, destinations: { 'A-screen': 72 }, kept: {} })
    game.act(ActionType.Occupy, french, { orders: [{ ...rider, road: [] }] })
    expect(game.hydrated.roadMarch).toBeDefined()
    expect(seenByAllies()).toBeUndefined()

    game.act(ActionType.ThreatenAttack, french, { approach: game.hydrated.map.approachBetween(63, 64).id })
    expect(seenByAllies()).toBeUndefined()

    defendWith(game, allied, ['A-line'])
    game.act(ActionType.DeclareFeint, french, {
      orders: [{ ...rider, road: [], continues: true }],
      end: FeintEnd.Approach
    })
    expect(game.hydrated.roadMarch).toBeUndefined()
    expect(seenByAllies()).toEqual(cavalry(2))
  })
})
