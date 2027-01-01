// NTRmodel.js - Loads the game from the page data and keeps the store's position in step with the server's

import { useModelStore } from '../stores/NTRstore'
import { usePersonalStore } from '../stores/NTRpersonal'
import { emptySelection, sideKey, sideOfSeat } from './NTRui'
import * as rf from './NTRreference'
import { importSave, openingState, winnerSeatsOf } from './NTRsave'
import { SideSelection } from './engine/index.js'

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
    store.santon = startingMap?.santon === true
    store.sideSelection = Object.values(SideSelection).includes(startingMap?.sideSelection) ? startingMap.sideSelection : SideSelection.Random
    store.handicap = {
      allied: Math.max(0, Number(startingMap?.handicap?.allied) || 0),
      french: Math.max(0, Number(startingMap?.handicap?.french) || 0),
    }
    const teamSize = Number(startingMap?.teamSize) || 1
    store.teamSize = teamSize >= 1 && teamSize <= 4 ? teamSize : 1
    store.teamRules = startingMap?.teamRules === 'full' ? 'full' : 'shared'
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

// Seat names only: the side each player commands lives in the engine state.
export function buildPlayers(playerNames) {
  return playerNames.map((name, seat) => ({ name, username: name, seat }))
}

// Replace the local position with the server's (or the opening one for a game nobody has saved yet).
// Drafts and selections are dropped: they refer to the old position.
export function loadPosition(gameData) {
  const store = useModelStore()
  store.selection = emptySelection()
  store.draft = {}
  store.undoStack = []
  store.replayState = null
  const save = gameData
    ? importSave(gameData)
    : {
        engineState: openingState(store.scenario, store.gameID, {
          santon: store.santon,
          sideSelection: store.sideSelection,
          handicap: store.handicap,
          teamSize: store.teamSize,
          teamRules: store.teamRules,
        }),
        actions: [],
      }
  store.engineState = save.engineState
  store.actions = save.actions
  store.savedActions = store.actions.length
  store.gameData = gameData
  const winnerSide = store.engineState.victory ? sideKey(sideOfSeat(store.engineState, winnerSeatsOf(store.engineState)[0])) : undefined
  store.victory = winnerSide ? { winner: winnerSide } : null
  if (store.victory) store.finishedGame = true
}
