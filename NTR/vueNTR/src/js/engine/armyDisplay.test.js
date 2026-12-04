// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/armyDisplay.spec.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Skipped: 'fills in the display for a game begun before it was recorded' (the shim for tabletop saves is not ported).
// 'shows both players the display' reads a viewFor() copy instead of tabletop's server projection.
import { describe, expect, it } from 'vitest'
import { STARTING_ARMIES, Side } from './pieces.js'
import { TestGame, arrangeBattlefield, guard, infantry } from './harness.js'
import { viewFor } from './units.js'

const ALLIED_RESERVE = 106
const FRENCH_RESERVE = 23

function sorted(faces) {
  return faces.map((face) => JSON.stringify(face)).sort()
}

function arranged() {
  const game = new TestGame()
  game.deployBoth()
  arrangeBattlefield(game, [
    { id: 'A01', side: Side.Allied, face: guard(), locale: ALLIED_RESERVE },
    { id: 'A02', side: Side.Allied, face: infantry(2), locale: ALLIED_RESERVE },
    { id: 'F01', side: Side.French, face: infantry(3), locale: FRENCH_RESERVE }
  ])
  return game
}

describe("Napoleon's Triumph army display", () => {
  it('starts with the whole army once the sides are chosen', () => {
    const game = new TestGame()
    game.deployBoth()
    for (const side of [Side.French, Side.Allied]) {
      expect(sorted(game.hydrated.playerOf(side).armyDisplay ?? [])).toEqual(sorted(STARTING_ARMIES[side]))
    }
  })

  it('replaces a reduced unit with its weaker face', () => {
    const game = arranged()
    game.arrange((state) => {
      state.takeLoss(state.unit('A01'), 1)
    })
    expect(sorted(game.hydrated.playerOf(Side.Allied).armyDisplay ?? [])).toEqual(sorted([infantry(2), infantry(2)]))
  })

  it('takes an eliminated unit off the display', () => {
    const game = arranged()
    game.arrange((state) => {
      state.takeLoss(state.unit('A02'), 2)
    })
    expect(game.hydrated.playerOf(Side.Allied).armyDisplay).toEqual([guard()])
  })

  it('shows both players the display while the faces stay hidden', () => {
    const game = arranged()
    game.arrange((state) => {
      state.takeLoss(state.unit('A01'), 2)
    })
    const view = viewFor(game.canonical, game.playerOf(Side.French))
    const allied = view.players.find((player) => player.side === Side.Allied)
    expect(sorted(allied?.armyDisplay ?? [])).toEqual(sorted([infantry(1), infantry(2)]))
    expect(view.units.find((unit) => unit.id === 'A02')).not.toHaveProperty('face')
  })
})
