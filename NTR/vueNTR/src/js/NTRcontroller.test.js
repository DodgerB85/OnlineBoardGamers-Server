import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ActionType, Side } from './engine/index.js'
import { alliedTurn, cavalry, infantry } from './engine/harness.js'
import { waitOffMap } from './engine/reinforcements.js'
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

  it('lets the player choose which units of a waiting corps come on', () => {
    const store = start()
    model.initGame()
    const game = alliedTurn([{ id: 'A-far', side: Side.Allied, face: infantry(1), locale: 20 }])
    waitOffMap(game, 'langeron', [{ id: 'A-1', face: infantry(2) }, { id: 'A-2', face: cavalry(2) }])
    game.arrange((state) => {
      for (const piece of [...state.players, ...state.units, ...state.commanders]) piece.playerId = piece.playerId.replace('p', '')
      Object.assign(state, { activePlayerIds: ['0'], turnPlayerId: '0' })
    })
    store.engineState = game.state
    controller.clickPiece('langeron', 'commander')
    expect(store.selection.units).toEqual(['A-1', 'A-2'])
    controller.clickPiece('A-1', 'unit')
    expect(store.selection).toMatchObject({ kind: 'Corps', units: ['A-2'] })
    controller.setCommandKind('Unit')
    controller.clickPiece('A-1', 'unit')
    expect(store.selection).toMatchObject({ kind: 'Unit', commanderId: 'langeron', units: ['A-1'] })
  })

  it('asks which road when the routes differ, and moves at once when told', () => {
    const store = start()
    model.initGame()
    const target = { to: { locale: 119 }, order: {}, routes: [{ order: {} }, { order: {} }] }
    expect(controller.moveTo(target)).toBe(false)
    expect(store.selection.route).toEqual(target)
    expect(store.gameMessages.errorText).toBe('')
    controller.cancelRoute()
    expect(store.selection.route).toBeNull()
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

  it('saves and restores the viewer map view clamped to the frame', () => {
    const store = start()
    model.initGame()
    globalThis.document.getElementById = () => ({ getBoundingClientRect: () => ({ width: 500, height: 700 }) })
    const items = new Map()
    globalThis.localStorage = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) }
    store.viewSettings.mapView = { x: -900, y: 50, scale: 2 }
    store.viewSettings.mapAids.orientation = 'french'
    store.viewSettings.mapAids.localeNumbers = true
    store.viewSettings.mapAids.turnMoves = true
    controller.saveMapView()
    store.viewSettings.mapView = { x: 0, y: 0, scale: 1 }
    store.viewSettings.mapAids.orientation = 'north'
    store.viewSettings.mapAids.localeNumbers = false
    store.viewSettings.mapAids.turnMoves = false
    controller.restoreMapView()
    expect(store.viewSettings.mapView).toEqual({ x: -500, y: 0, scale: 2 })
    expect(store.viewSettings.mapAids).toMatchObject({ orientation: 'french', localeNumbers: true, turnMoves: true, capacities: false })
    delete globalThis.localStorage
    delete globalThis.document.getElementById
  })

  it('keeps the map covering its frame and never smaller than fit', () => {
    globalThis.document.getElementById = () => ({ getBoundingClientRect: () => ({ width: 500, height: 700 }) })
    const view = { x: 50, y: -30, scale: 0.5 }
    controller.clampMapView(view)
    expect(view).toEqual({ x: 0, y: 0, scale: 1 })
    view.scale = 2
    view.x = -900
    view.y = -900
    controller.clampMapView(view)
    expect(view).toEqual({ x: -500, y: -700, scale: 2 })
    view.x = 20
    view.y = 30
    controller.clampMapView(view)
    expect(view).toMatchObject({ x: 0, y: 0 })
    delete globalThis.document.getElementById
  })

  it('centres a board point in the turned board view', () => {
    const store = start()
    model.initGame()
    globalThis.document.getElementById = () => ({ getBoundingClientRect: () => ({ width: 500, height: 700 }) })
    store.viewSettings.mapAids.orientation = 'allies'
    expect(controller.panMapToPoint({ x: 2550, y: 3300 }, 2)).toBe(true)
    expect(store.viewSettings.mapView).toEqual({ x: -250, y: -350, scale: 2 })
    delete globalThis.document.getElementById
  })
})
