import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ActionType } from './engine/index.js'
import { useModelStore } from '../stores/NTRstore'
import * as model from './NTRmodel'
import * as controller from './NTRcontroller'
import { importSave } from './NTRsave'

const saves = []

function start(overrides = {}) {
  setActivePinia(createPinia())
  globalThis.window = { initData: { gameID: 5, name: 'ann', pov: 0, playerNames: ['ann', 'ben'], startingMap: '{"scenario":"dec_02"}', startingOptions: [], latestUpdate: 1, gameData: '', ...overrides } }
  return useModelStore()
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  saves.length = 0
  globalThis.document = { querySelector: () => null, cookie: '' }
  globalThis.fetch = vi.fn(async (_url, { body }) => {
    saves.push(JSON.parse(body))
    return { ok: true, json: async () => ({ latestUpdate: 2 + saves.length }) }
  })
})

describe('NTR controller', () => {
  it('refuses an illegal play without saving', async () => {
    const store = start()
    model.initGame()
    expect(store.myMove).toBe(true)
    controller.act({ type: ActionType.DeployArmy, deployment: undefined })
    expect(store.gameMessages.errorText).not.toBe('') // illegal plays are refused, nothing saved
    expect(saves).toHaveLength(0)
  })

  it('hands off after a legal deployment and refuses to act out of turn', async () => {
    const store = start()
    model.initGame()
    const { suggestedDeployment } = await import('./engine/suggestedDeployment.js')
    const { Game } = await import('./engine/index.js')
    expect(controller.act({ type: ActionType.DeployArmy, deployment: suggestedDeployment(new Game(store.engineState), 'Allied') })).toBe(true)
    await settle()
    expect(saves).toHaveLength(1)
    expect(saves[0]).toMatchObject({ nextPlayer: ['ben'], nextPlayerSeats: [1], status: 'ACTIVE', saveRewind: true })
    expect(importSave(saves[0].gameData).actions).toHaveLength(1)
    expect(store.savedActions).toBe(1)
    expect(store.myMove).toBe(false)
    expect(controller.act({ type: ActionType.EndTurn })).toBe(false)
  })

  it('shows a v1 placeholder save as unplayable', () => {
    const store = start({ gameData: '{"board":{},"turn":2,"phase":1}' })
    model.initGame()
    expect(store.legacySave).toBe(true)
    expect(store.myMove).toBe(false)
  })

  it('a practice game lets one user play both seats', async () => {
    const store = start({ startingOptions: [102] })
    model.initGame()
    const { suggestedDeployment } = await import('./engine/suggestedDeployment.js')
    const { Game } = await import('./engine/index.js')
    controller.act({ type: ActionType.DeployArmy, deployment: suggestedDeployment(new Game(store.engineState), 'Allied') })
    expect(store.myMove).toBe(true)
    expect(store.actions.at(-1).playerId).toBe('0')
    expect(store.viewerId).toBe('1')
  })

  it('records a win for the remaining seat when the opponent has resigned', async () => {
    const store = start({ playerNames: ['ann', 'NtrBot'] })
    model.initGame()
    controller.resolveMissingSeats()
    await settle()
    expect(store.finishedGame).toBe(true)
    expect(saves[0]).toMatchObject({ status: 'FINISHED', winnerSeats: [0], winner: ['ann'], finalPositions: [0, 1], saveRewind: false })
  })
})
