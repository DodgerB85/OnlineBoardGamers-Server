// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/actions/undoBarrier.spec.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Not ported: the two morale auction cases. Added: isUndoBarrier() agrees with the flag on the processed actions and changes nothing.
import { describe, expect, it } from 'vitest'
import { Side } from './pieces.js'
import { ActionType } from './actions.js'
import { CommandKind } from './attackTypes.js'
import { isUndoBarrier } from './index.js'
import { TestGame, arrangeBattlefield, artillery, infantry, passTurns } from './harness.js'

const ATTACK_FROM = 38
const DEFEND_IN = 51

const placements = [
  { id: 'F-art', side: Side.French, face: artillery(), locale: ATTACK_FROM, facing: DEFEND_IN },
  { id: 'F-inf', side: Side.French, face: infantry(2), locale: ATTACK_FROM },
  { id: 'A-inf', side: Side.Allied, face: infantry(3), locale: DEFEND_IN, facing: ATTACK_FROM }
]

function frenchTurn() {
  const game = new TestGame()
  game.deployBoth()
  game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
  arrangeBattlefield(game, placements)
  return game
}

function barred(actions) {
  return actions.some((action) => action.revealsInfo === true)
}

describe('taking an action back', () => {
  it('stays possible after a move, which shows the mover nothing', () => {
    const game = frenchTurn()
    const moved = game.act(ActionType.Move, game.playerOf(Side.French), {
      order: { kind: CommandKind.Unit, unitIds: ['F-inf'] },
      to: { locale: ATTACK_FROM, approach: game.hydrated.map.approachBetween(ATTACK_FROM, DEFEND_IN).id }
    })
    expect(barred(moved)).toBe(false)
  })

  it('stays possible after a threat, which names the pieces blocking the approach as its defenders', () => {
    const game = frenchTurn()
    const threat = game.act(ActionType.ThreatenAttack, game.playerOf(Side.French), {
      approach: game.hydrated.map.approachBetween(ATTACK_FROM, DEFEND_IN).id
    })
    expect(threat.map((action) => action.type)).toEqual([ActionType.ThreatenAttack, ActionType.DeclareDefense])
    expect(game.state.attack?.defendingUnitIds).toEqual(['A-inf'])
    expect(barred(threat)).toBe(false)
  })

  it('stays possible after pressing the attack, which shows the attacker nothing: the leading units are the defender’s to name', () => {
    const game = frenchTurn()
    const french = game.playerOf(Side.French)
    game.act(ActionType.ThreatenAttack, french, {
      approach: game.hydrated.map.approachBetween(ATTACK_FROM, DEFEND_IN).id
    })
    expect(barred(game.act(ActionType.PressAttack, french))).toBe(false)
    expect(game.hydrated.unit('A-inf').shown).toBeUndefined()
  })

  it('is barred once naming the leading units has turned one face-up, and not by naming none: only what is shown is secret', () => {
    const pressed = () => {
      const game = frenchTurn()
      const french = game.playerOf(Side.French)
      game.act(ActionType.ThreatenAttack, french, {
        approach: game.hydrated.map.approachBetween(ATTACK_FROM, DEFEND_IN).id
      })
      game.act(ActionType.PressAttack, french)
      return game
    }
    const shown = pressed()
    expect(barred(shown.act(ActionType.LeadDefense, shown.playerOf(Side.Allied), { leaderIds: ['A-inf'] }))).toBe(true)
    const unled = pressed()
    expect(barred(unled.act(ActionType.LeadDefense, unled.playerOf(Side.Allied), { leaderIds: [] }))).toBe(false)
  })

  it('is barred once an attack’s losses have shown an enemy block that was hidden', () => {
    const game = frenchTurn()
    const french = game.playerOf(Side.French)
    game.act(ActionType.ThreatenAttack, french, {
      approach: game.hydrated.map.approachBetween(ATTACK_FROM, DEFEND_IN).id
    })
    game.act(ActionType.PressAttack, french)
    game.act(ActionType.LeadDefense, game.playerOf(Side.Allied), { leaderIds: [] })
    const fired = game.act(ActionType.DeclareAttack, french, {
      orders: [{ kind: CommandKind.Unit, unitIds: ['F-art'] }],
      wide: false,
      leaderIds: ['F-art']
    })
    expect(game.hydrated.unit('A-inf').shown).toEqual(infantry(2))
    expect(barred(fired)).toBe(true)
  })
})

describe('isUndoBarrier', () => {
  it('is false for a move, true for the last EndTurn, and never changes the state it is given', () => {
    const game = frenchTurn()
    const before = JSON.stringify(game.state)
    const french = game.playerOf(Side.French)
    const move = {
      type: ActionType.Move,
      playerId: french,
      order: { kind: CommandKind.Unit, unitIds: ['F-inf'] },
      to: { locale: ATTACK_FROM, approach: game.hydrated.map.approachBetween(ATTACK_FROM, DEFEND_IN).id }
    }
    expect(isUndoBarrier(game.state, move)).toBe(false)
    expect(JSON.stringify(game.state)).toBe(before)
    expect(() => isUndoBarrier(game.state, { ...move, playerId: game.playerOf(Side.Allied) })).toThrow()

    const last = new TestGame()
    last.deployBoth()
    passTurns(last, 19)
    expect(isUndoBarrier(last.state, { type: ActionType.EndTurn, playerId: last.playerOf(Side.French) })).toBe(true)
  })
})
