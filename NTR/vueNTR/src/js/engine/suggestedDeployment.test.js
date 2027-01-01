import { describe, expect, it } from 'vitest'
import { SANTON_LOCALE } from './austerlitz.js'
import { Side } from './pieces.js'
import { Scenario } from './timeTrack.js'
import { whyIllegal } from './legality.js'
import { deployArmy } from './setup.js'
import { TestGame } from './harness.js'
import { suggestedDeployment } from './suggestedDeployment.js'

describe('the set-up the specs deploy', () => {
  it('is legal for both armies however the blocks are dealt', () => {
    for (const scenario of Object.values(Scenario)) {
      for (let deal = 0; deal < 24; deal++) {
        const seed = (deal * 2654435761).toString(16).padStart(32, '0').slice(-32)
        const game = new TestGame({ scenario }, seed)
        for (const side of [Side.Allied, Side.French]) {
          const state = game.hydrated
          const suggested = suggestedDeployment(state, side)
          expect(whyIllegal(() => deployArmy(state, game.playerOf(side), suggested)), `${side}, ${scenario}, seed ${seed}`).toBeUndefined()
          game.deploy(side)
        }
      }
    }
  })

  it('keeps the French fixed battery in its own set-up locale', () => {
    const game = new TestGame()
    game.deploy(Side.Allied)
    expect(suggestedDeployment(game.hydrated, Side.French).detachments).toEqual([])
  })

  it('posts the French fixed battery on the Santon, in reserve, when the Santon rule is in use', () => {
    const game = new TestGame({ santon: true })
    game.deploy(Side.Allied)
    const suggested = suggestedDeployment(game.hydrated, Side.French)
    expect(suggested.fixedBattery?.approach).toBeUndefined()
    expect(suggested.detachments).toHaveLength(1)
    expect(suggested.detachments[0]).toMatchObject({ unitId: suggested.fixedBattery.unitId, position: { locale: SANTON_LOCALE } })

    game.deploy(Side.French)
    const fixed = game.state.units.find((unit) => unit.fixed)
    expect(fixed.position).toEqual({ locale: SANTON_LOCALE })
  })
})
