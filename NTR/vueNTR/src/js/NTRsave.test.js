import { describe, expect, it } from 'vitest'
import { ActionType, Game, MachineState, Side, SideSelection, applyAction } from './engine/index.js'
import { CommandKind } from './engine/attackTypes.js'
import { suggestedDeployment } from './engine/suggestedDeployment.js'
import { exportSave, finishPayload, handoffSeats, importSave, isSavePoint, openingState, rebuildPositions, turnMoves, winnerSeatsOf } from './NTRsave.js'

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

  it('throws on a save it cannot read instead of starting over', () => {
    expect(() => importSave('{"turn":2}')).toThrow()
    expect(() => importSave('not json')).toThrow()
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

  it('collects one movement arrow per side and path for the current turn only', () => {
    const { opening, actions } = midGame()
    expect(turnMoves(rebuildPositions(opening, actions), actions)).toEqual([])
    const current = actions.slice(0, -1)
    const moves = turnMoves(rebuildPositions(opening, current), current)
    expect(moves).toHaveLength(1)
    expect(moves[0].playerId).toBe('0')
    expect(moves[0].from).not.toEqual(moves[0].to)
  })

  it('opens with the Santon and side-choice options the game was created with', () => {
    const choice = openingState('dec_02', 7, { santon: true, sideSelection: SideSelection.Choose })
    expect(choice.machineState).toBe(MachineState.ChoosingSide)
    expect(choice.santon).toBe(true)
    expect(choice.players.every((player) => player.side === undefined)).toBe(true)
    const auction = openingState('dec_02', 7, { sideSelection: SideSelection.Auction })
    expect(auction.machineState).toBe(MachineState.Bidding)
    expect(auction.santon).toBe(false)
    expect(openingState('dec_02', 7)).toMatchObject({ santon: false, sideSelection: SideSelection.Random, machineState: MachineState.AlliedSetup })
  })

  it('saves the side choice even when the chooser keeps the next turn', () => {
    const before = openingState('dec_02', 7, { sideSelection: SideSelection.Choose })
    const after = applyAction(before, { type: ActionType.ChooseSide, playerId: '0', side: Side.Allied })
    expect(before.machineState).toBe(MachineState.ChoosingSide)
    expect(after.machineState).toBe(MachineState.AlliedSetup)
    expect(handoffSeats(before)).toEqual([0])
    expect(handoffSeats(after)).toEqual([0])
    expect(isSavePoint(before, after)).toBe(true)
  })

  it('maps a team play turn to every seat of the active side and expands winner seats', () => {
    const state = openingState('dec_02', 7, { teamSize: 2 })
    expect(state.teamSize).toBe(2)
    expect(handoffSeats(state)).toEqual([0, 1])
    expect(winnerSeatsOf({ ...state, winningPlayerIds: ['1'] })).toEqual([2, 3])
    const next = applyAction(state, { type: ActionType.DeployArmy, playerId: '0', deployment: suggestedDeployment(new Game(state), Side.Allied) })
    expect(handoffSeats(next)).toEqual([2, 3])
  })

  it('advances full rule 19 team play one senior seat at a time', () => {
    const state = openingState('dec_02', 7, { teamSize: 2, teamRules: 'full' })
    expect(state.teamRules).toBe('full')
    expect(handoffSeats(state)).toEqual([0])
    const next = applyAction(state, {
      type: ActionType.DeployArmy,
      playerId: '0',
      seat: 0,
      deployment: suggestedDeployment(new Game(state), Side.Allied),
    })
    expect(handoffSeats(next)).toEqual([2])
  })

  it('replays bids, a pass and the side choice from the configured opening', () => {
    const opening = openingState('dec_02', 7, { sideSelection: SideSelection.Auction })
    const actions = [
      { type: ActionType.PlaceBid, playerId: '0', amount: 5 },
      { type: ActionType.PassBid, playerId: '1' },
      { type: ActionType.ChooseSide, playerId: '0', side: Side.French },
    ]
    let state = opening
    for (const action of actions) state = applyAction(state, action)
    expect(state.players.find((player) => player.playerId === '0').side).toBe(Side.French)
    expect(state.players.find((player) => player.playerId === '0').morale).toBe(18)
    expect(rebuildPositions(opening, actions).at(-1)).toEqual(state)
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
