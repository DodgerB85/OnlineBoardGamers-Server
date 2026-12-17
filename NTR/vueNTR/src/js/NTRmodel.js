// NTRmodel.js - Loads the game from the page data and keeps the store's position in step with the server's

import { useModelStore } from '../stores/NTRstore'
import { usePersonalStore } from '../stores/NTRpersonal'
import { emptySelection } from './NTRui'
import * as rf from './NTRreference'
import { importSave, openingState, winnerSeatsOf } from './NTRsave'

export function initGame() {
  const store = useModelStore()
  const personal = usePersonalStore()
  const d = window.initData
  if (!d) return
  personal.name = d.name || ''
  store.gameID = d.gameID || 0
  store.gameName = d.gameName || ''
  store.finishedGame = d.finishedGame || false
  store.latestUpdate = d.latestUpdate || 0
  store.pov = d.pov ?? -99
  store.currentPlayers = d.currentPlayers || []
  store.chatData = decodeChat(d.chatData)
  store.notes = d.notes || ''
  store.deleteVotesData = d.deleteVotesData || {}
  store.statsExcludeVotesData = d.statsExcludeVotesData || {}
  store.secondsToNextKickout = d.secondsToNextKickout || 0
  store.kickoutRequired = d.kickoutRequired || 0
  store.practice = (d.startingOptions || []).includes(rf.SO_TRAINING_GAME)
  store.setPlayers(buildPlayers(d.playerNames || []))

  try {
    const startingMap = typeof d.startingMap === 'string' ? JSON.parse(d.startingMap) : d.startingMap
    store.scenario = startingMap?.scenario || 'dec_01'
  } catch (e) {
    console.warn('Failed to parse startingMap:', e)
  }
  loadPosition(d.gameData || '')
  // A shared spoiler-free link opens straight into replay at its step.
  if (d.spoilerFree) store.viewSettings.showReplay = true
}

// The server keeps chat as base64 gzip of [[name, ms, text], ...], newest first.
/* global pako */ // loaded by showNTRgame.html, as in URR
export function decodeChat(data) {
  if (!data) return []
  return JSON.parse(pako.ungzip(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), { to: 'string' }))
}

// Seat order decides the side: seat 0 is the Allies.
export function buildPlayers(playerNames) {
  return playerNames.map((name, seat) => ({
    name,
    username: name,
    seat,
    side: seat === 0 ? rf.SIDE_ALLIED : rf.SIDE_FRENCH,
  }))
}

// Replace the local position with the server's (or the opening one for a game nobody has saved yet).
// Drafts and selections are dropped: they refer to the old position.
export function loadPosition(gameData) {
  const store = useModelStore()
  store.selection = emptySelection()
  store.draft = {}
  store.undoStack = []
  store.replayState = null
  store.legacySave = false
  const save = gameData ? importSave(gameData) : { engineState: openingState(store.scenario, store.gameID), actions: [] }
  if (save) {
    store.engineState = save.engineState
    store.actions = save.actions
  } else {
    // A v1 placeholder save cannot be continued; show the opening position behind the message.
    store.legacySave = true
    store.engineState = openingState(store.scenario, store.gameID)
    store.actions = []
  }
  store.savedActions = store.actions.length
  store.gameData = gameData
  store.victory = store.engineState.victory ? { winner: winnerSeatsOf(store.engineState)[0] === 0 ? rf.SIDE_ALLIED : rf.SIDE_FRENCH } : null
  if (store.victory) store.finishedGame = true
}
