import { describe, expect, it } from 'vitest'
import { ActionType, Game, Side, applyAction } from './engine/index.js'
import { CommandKind } from './engine/attackTypes.js'
import { suggestedDeployment } from './engine/suggestedDeployment.js'
import { exportSave, finishPayload, handoffSeats, importSave, isSavePoint, openingState, rebuildPositions } from './NTRsave.js'

// A mid-game: both armies deployed, one Allied move made, the Allied turn ended.
function midGame() {
  const opening = openingState('dec_02', 7)
  const actions = []
  let state = opening
  const play = (action) => {
    actions.push(action)
    state = applyAction(state, action)
  }
  play({ type: ActionType.DeployArmy, playerId: '0', deployment: suggestedDeployment(new Game(state), Side.Allied) })
  play({ type: ActionType.DeployArmy, playerId: '1', deployment: suggestedDeployment(new Game(state), Side.French) })
  const game = new Game(state)
  const approach = game.map.approachBetween(106, 94).id
  play({ type: ActionType.Move, playerId: '0', order: { kind: CommandKind.Corps, commanderId: 'langeron', unitIds: game.corpsUnits('langeron').map((unit) => unit.id) }, to: { locale: 106, approach } })
  play({ type: ActionType.EndTurn, playerId: '0' })
  return { opening, actions, state }
}

describe('NTR save', () => {
  it('round-trips a mid-game position', () => {
    const { actions, state } = midGame()
    const text = exportSave(state, actions)
    expect(importSave(text)).toEqual({ engineState: state, actions })
    expect(exportSave(importSave(text).engineState, importSave(text).actions)).toBe(text)
  })

  it('refuses v1 placeholder saves and garbage', () => {
    expect(importSave(JSON.stringify({ board: {}, turn: 2, phase: 1 }))).toBeNull()
    expect(importSave('not json')).toBeNull()
  })

  it('rebuilds the live position by replaying the actions from the opening', () => {
    const { opening, actions, state } = midGame()
    const positions = rebuildPositions(opening, actions)
    expect(positions).toHaveLength(actions.length + 1)
    expect(positions[0]).toEqual(opening)
    expect(positions.at(-1)).toEqual(state)
  })

  it('opens the same position for the same game and a different one for another', () => {
    expect(openingState('dec_02', 7)).toEqual(openingState('dec_02', 7))
    expect(openingState('dec_02', 8)).not.toEqual(openingState('dec_02', 7))
  })
})

describe('NTR handoff', () => {
  it('saves when the acting seat changes, not when the same seat keeps acting', () => {
    const { opening, actions } = midGame()
    const [alliedDeploy, frenchDeploy, move, endTurn] = rebuildPositions(opening, actions).slice(1)
    expect(handoffSeats(opening)).toEqual([0])
    expect(isSavePoint(opening, alliedDeploy)).toBe(true)
    expect(handoffSeats(alliedDeploy)).toEqual([1])
    expect(isSavePoint(alliedDeploy, frenchDeploy)).toBe(true)
    expect(isSavePoint(frenchDeploy, move)).toBe(false)
    expect(isSavePoint(move, endTurn)).toBe(true)
    expect(handoffSeats(endTurn)).toEqual([1])
  })

  it('names the winners by seat and username, winners first', () => {
    expect(finishPayload([1], ['anna', 'ben'])).toEqual({ winner: ['ben'], winnerSeats: [1], finalPositions: [1, 0] })
  })
})
