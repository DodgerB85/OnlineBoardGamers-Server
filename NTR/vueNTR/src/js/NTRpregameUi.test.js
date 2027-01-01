import { describe, expect, it } from 'vitest'
import { ActionType, MachineState, Side, SideSelection, applyAction, createGame } from './engine/index.js'
import { enginePlayerIdForSeat, errorText, previewAction, sideKey, sideOfPlayer, sideOfSeat, startingMoraleOf, stepKey } from './NTRui.js'

const t = (key, params) => `${key}${params ? ':' + JSON.stringify(params) : ''}`

describe('pre-game UI helpers', () => {
  it('reads sides and starting morale from the engine, not the seat number', () => {
    let state = createGame({ playerIds: ['0', '1'], seed: 7, sideSelection: SideSelection.Auction })
    expect(sideOfSeat(state, 0)).toBeUndefined()
    expect(sideKey(sideOfSeat(state, 0))).toBeUndefined()
    state = applyAction(state, { type: ActionType.PlaceBid, playerId: '0', amount: 6 })
    state = applyAction(state, { type: ActionType.PassBid, playerId: '1' })
    state = applyAction(state, { type: ActionType.ChooseSide, playerId: '0', side: Side.French })
    expect(sideKey(sideOfSeat(state, 0))).toBe('french')
    expect(sideKey(sideOfSeat(state, 1))).toBe('allied')
    expect(sideKey(sideOfPlayer(state, '0'))).toBe('french')
    expect(startingMoraleOf(state, 0)).toBe(17)
    expect(startingMoraleOf(state, 1)).toBe(27)
  })

  it('maps team seats to sides and canonical engine player ids', () => {
    const state = createGame({ playerIds: ['0', '1'], seed: 7, teamSize: 2 })
    expect([0, 1, 2, 3].map((seat) => sideKey(sideOfSeat(state, seat)))).toEqual(['allied', 'allied', 'french', 'french'])
    expect([0, 1, 2, 3].map((seat) => enginePlayerIdForSeat(state, seat))).toEqual(['0', '0', '1', '1'])
    expect(startingMoraleOf(state, 3)).toBe(23)
  })

  it('names the pre-game steps and translates their refusals', () => {
    expect(stepKey({ machineState: MachineState.Bidding })).toBe('step.Bidding')
    expect(stepKey({ machineState: MachineState.ChoosingSide })).toBe('step.ChoosingSide')
    expect(errorText('A bid must be higher than 4', t)).toBe('err.bid')
    expect(errorText('French cannot be chosen at a bid of 23', t)).toBe('err.sideChoice')
    expect(errorText('Artillery on the Santon cannot lead', t)).toBe('err.santon')
  })

  it('previews legal and illegal bids and side choices without changing the position', () => {
    const state = createGame({ playerIds: ['0', '1'], seed: 7, sideSelection: SideSelection.Auction })
    const before = JSON.stringify(state)
    expect(previewAction(state, { type: ActionType.PlaceBid, playerId: '0', amount: 1 })).toMatchObject({ ok: true })
    expect(previewAction(state, { type: ActionType.PlaceBid, playerId: '0', amount: 0 })).toMatchObject({ ok: false })
    expect(previewAction(state, { type: ActionType.PassBid, playerId: '0' })).toMatchObject({ ok: true })
    expect(JSON.stringify(state)).toBe(before)
  })
})
