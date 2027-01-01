import { describe, expect, it } from 'vitest'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'
import { MAX_BID, Side } from './index.js'
import { TestGame } from './harness.js'
import { STARTING_MORALE } from './pieces.js'

function gameWith(mode) {
  return new TestGame({ sideSelection: mode })
}

describe('choosing sides before set-up', () => {
  it('starts with no armies assigned and the first seat choosing', () => {
    const game = gameWith('choose')
    expect(game.state.machineState).toBe(MachineState.ChoosingSide)
    expect(game.state.activePlayerIds).toEqual(['p0'])
    expect(game.state.players.map((player) => player.side)).toEqual([undefined, undefined])
    expect(game.state.units).toEqual([])
    expect(game.validActionTypes('p0')).toEqual([ActionType.ChooseSide])
    expect(game.validActionTypes('p1')).toEqual([])
  })

  it('gives the chooser the side chosen and the opponent the other, even when that swaps the seats', () => {
    const game = gameWith('choose')
    const [action] = game.act(ActionType.ChooseSide, 'p0', { side: Side.French })
    expect(action.metadata).toEqual({ side: Side.French, bid: 0 })
    expect(action.revealsInfo).toBe(true)
    expect(game.state.players.find((player) => player.playerId === 'p0').side).toBe(Side.French)
    expect(game.state.players.find((player) => player.playerId === 'p1').side).toBe(Side.Allied)
    expect(game.state.players.find((player) => player.playerId === 'p1').morale).toBe(STARTING_MORALE[Side.Allied])
    expect(game.state.activePlayerIds).toEqual(['p1'])
    expect(game.state.machineState).toBe(MachineState.AlliedSetup)
    expect(game.state.commanders.every((commander) => commander.playerId)).toBe(true)
    expect(game.state.units.filter((unit) => unit.playerId === 'p1')).toHaveLength(44)
    expect(game.state.units.filter((unit) => unit.playerId === 'p0')).toHaveLength(36)
    expect(game.state.units.every((unit) => unit.face)).toBe(true)
  })
})

describe('rule 17: the morale auction', () => {
  it('alternates bids, gives the choice to the player who did not pass, and applies the bid to the chosen army', () => {
    const game = gameWith('auction')
    expect(game.state.machineState).toBe(MachineState.Bidding)
    expect(game.validActionTypes('p0')).toEqual([ActionType.PlaceBid, ActionType.PassBid])
    game.act(ActionType.PlaceBid, 'p0', { amount: 4 })
    expect(game.state.activePlayerIds).toEqual(['p1'])
    expect(game.state.sideChoice).toMatchObject({ highBid: 4, highBidderId: 'p0' })
    game.act(ActionType.PlaceBid, 'p1', { amount: 6 })
    game.act(ActionType.PassBid, 'p0')
    expect(game.state.machineState).toBe(MachineState.ChoosingSide)
    expect(game.state.activePlayerIds).toEqual(['p1'])
    game.act(ActionType.ChooseSide, 'p1', { side: Side.French })
    const p1 = game.state.players.find((player) => player.playerId === 'p1')
    const p0 = game.state.players.find((player) => player.playerId === 'p0')
    expect(p1.side).toBe(Side.French)
    expect(p1.morale).toBe(STARTING_MORALE[Side.French] - 6)
    expect(p1.startingMorale).toBe(STARTING_MORALE[Side.French] - 6)
    expect(p1.moraleLost).toBe(0)
    expect(p0.side).toBe(Side.Allied)
    expect(p0.morale).toBe(STARTING_MORALE[Side.Allied])
    expect(game.state.sideChoice).toBeUndefined()
    expect(game.state.machineState).toBe(MachineState.AlliedSetup)
    expect(game.state.activePlayerIds).toEqual(['p0'])
  })

  it('gives the choice to the other player for nothing when the first bidder passes at once', () => {
    const game = gameWith('auction')
    game.act(ActionType.PassBid, 'p0')
    expect(game.state.activePlayerIds).toEqual(['p1'])
    game.act(ActionType.ChooseSide, 'p1', { side: Side.Allied })
    const p1 = game.state.players.find((player) => player.playerId === 'p1')
    expect(p1.side).toBe(Side.Allied)
    expect(p1.morale).toBe(STARTING_MORALE[Side.Allied])
  })

  it('rejects a bid that is not higher, above the cap, or not whole', () => {
    const game = gameWith('auction')
    expect(() => game.act(ActionType.PlaceBid, 'p0', { amount: 0 })).toThrow()
    expect(() => game.act(ActionType.PlaceBid, 'p0', { amount: 2.5 })).toThrow()
    expect(() => game.act(ActionType.PlaceBid, 'p0', { amount: MAX_BID + 1 })).toThrow()
    expect(() => game.act(ActionType.PlaceBid, 'p1', { amount: 2 })).toThrow()
    game.act(ActionType.PlaceBid, 'p0', { amount: 7 })
    expect(() => game.act(ActionType.PlaceBid, 'p1', { amount: 7 })).toThrow()
    game.act(ActionType.PlaceBid, 'p1', { amount: 8 })
  })

  it('only allows passing once the bid is at the cap', () => {
    const game = gameWith('auction')
    game.act(ActionType.PlaceBid, 'p0', { amount: MAX_BID })
    expect(game.validActionTypes('p1')).toEqual([ActionType.PassBid])
  })

  it('only lets the auction winner choose an army the bid leaves with at least one morale', () => {
    const game = gameWith('auction')
    game.act(ActionType.PlaceBid, 'p0', { amount: 23 })
    game.act(ActionType.PassBid, 'p1')
    expect(() => game.act(ActionType.ChooseSide, 'p0', { side: Side.French })).toThrow()
    expect(game.state.activePlayerIds).toEqual(['p0'])
    game.act(ActionType.ChooseSide, 'p0', { side: Side.Allied })
    expect(game.state.players.find((player) => player.playerId === 'p0').morale).toBe(STARTING_MORALE[Side.Allied] - 23)
  })

  it('does not make bids or passing undo barriers, but choosing a side is one', () => {
    const game = gameWith('auction')
    const [bid] = game.act(ActionType.PlaceBid, 'p0', { amount: 3 })
    expect(bid.revealsInfo).toBe(false)
    const [pass] = game.act(ActionType.PassBid, 'p1')
    expect(pass.revealsInfo).toBe(false)
    const [choice] = game.act(ActionType.ChooseSide, 'p0', { side: Side.Allied })
    expect(choice.revealsInfo).toBe(true)
  })
})

describe('rule 17: agreed morale handicap', () => {
  it('lowers each army before play', () => {
    const game = new TestGame({ handicap: { Allied: 5, French: 2 } })
    expect(game.state.players.find((player) => player.playerId === 'p0').startingMorale).toBe(STARTING_MORALE[Side.Allied] - 5)
    expect(game.state.players.find((player) => player.playerId === 'p1').startingMorale).toBe(STARTING_MORALE[Side.French] - 2)
    expect(game.state.players.find((player) => player.playerId === 'p0').morale).toBe(STARTING_MORALE[Side.Allied] - 5)
  })

  it('reduces the bid cap and is counted when choosing a side after an auction', () => {
    const game = new TestGame({ sideSelection: 'auction', handicap: { Allied: 5, French: 2 } })
    expect(game.state.maxBid).toBe(STARTING_MORALE[Side.Allied] - 5 - 1)
    expect(() => game.act(ActionType.PlaceBid, 'p0', { amount: STARTING_MORALE[Side.Allied] - 5 })).toThrow()
    game.act(ActionType.PlaceBid, 'p0', { amount: STARTING_MORALE[Side.Allied] - 5 - 1 })
    game.act(ActionType.PassBid, 'p1')
    expect(() => game.act(ActionType.ChooseSide, 'p0', { side: Side.French })).toThrow()
    game.act(ActionType.ChooseSide, 'p0', { side: Side.Allied })
    expect(game.state.players.find((player) => player.playerId === 'p0').morale).toBe(1)
    expect(game.state.players.find((player) => player.playerId === 'p1').morale).toBe(STARTING_MORALE[Side.French] - 2)
  })
})
