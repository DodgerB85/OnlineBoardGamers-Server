// NTR_IO.js - Server communication for Napoleon's Triumph
import * as model from '../js/NTRmodel'
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import { broadcastChatUpdate, broadcastGameUpdate } from './NTRwebsocket'

export { SUPER_USERS } from "../../../../Lobby/static/Lobby/common/superUsers.js"

const API_BASE = '/NTR/'
export const DELETE_VOTE_TOPIC = 'delete_game_votes'
export const STATS_EXCLUDE_VOTE_TOPIC = 'stats_exclude_votes'
const POLL_INTERVAL_MS = 5000

let saveQueue = Promise.resolve()

async function fetchWithAuth(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': getCsrfToken(),
      ...options.headers,
    },
    credentials: 'same-origin',
  })

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    // A refusal explains itself; a bare 403 is a lost session.
    if (response.status === 403 && !errorData.error) {
      window.location.href = '/login/'
      return
    }
    throw new Error(errorData.error || `HTTP error! status: ${response.status}`)
  }

  return response.json()
}

function getCsrfToken() {
  const csrfInput = document.querySelector('input[name="csrfmiddlewaretoken"]')
  if (csrfInput) return csrfInput.value
  const csrfMeta = document.querySelector('meta[name="csrf-token"]')
  if (csrfMeta) return csrfMeta.getAttribute('content')
  // Try to get from cookie
  const cookies = document.cookie.split(';')
  for (const cookie of cookies) {
    const [name, value] = cookie.trim().split('=')
    if (name === 'csrftoken') return value
  }
  return ''
}

// Every game response carries these.
function applyStatus(data) {
  const store = useModelStore()
  store.latestUpdate = data.latestUpdate
  store.secondsToNextKickout = data.secondsToNextKickout
  store.kickoutRequired = data.kickoutRequired
  store.kickoutFlexiData = data.KickoutFlexiDataArray
  store.winnerSeats = data.winnerSeats
}

const serverError = (error, key) => (error.message?.startsWith('HTTP') || error instanceof TypeError ? t(key) : error.message)

// Saves are serialised: a second action handed in while the first request is in
// flight would otherwise post the same latestUpdate and be rejected as stale.
// payload: {gameData, turn, phase, nextPlayer, nextPlayerSeats} for a turn, plus {status:'FINISHED', winner, winnerSeats, finalPositions} at the end.
// Resolves true once the server has the position.
export function saveGame(payload) {
  saveQueue = saveQueue.then(() => doSaveGame(payload))
  return saveQueue
}

async function doSaveGame({ status = 'ACTIVE', nextPlayer = [], nextPlayerSeats = [], ...rest }) {
  const store = useModelStore()
  if (!store.gameID) return false

  const postData = {
    action: 'saveGame',
    gameID: store.gameID,
    latestUpdate: store.latestUpdate,
    nextPlayer,
    nextPlayerSeats,
    status,
    saveRewind: status !== 'FINISHED',
    ...rest,
  }

  store.viewSettings.showLoader = true
  try {
    const data = await fetchWithAuth(`${API_BASE}processNTRturn/`, {
      method: 'POST',
      body: JSON.stringify(postData),
    })
    if (!data) return false
    if (data.syncError) {
      store.gameMessages.errorText = t('io.movedFirst')
      store.gameMessages.successText = ''
      await checkForLatestData(true)
      return false
    }
    // The game ended before this move arrived: show how.
    if (data.alreadyFinished) {
      await checkForLatestData(true)
      return false
    }
    applyStatus(data)
    broadcastGameUpdate()
    store.gameMessages.errorText = ''
    store.gameMessages.successText = ''
    return true
  } catch (error) {
    console.error('Error saving:', error)
    store.gameMessages.errorText = serverError(error, 'io.saveError')
    store.gameMessages.successText = ''
    return false
  } finally {
    store.viewSettings.showLoader = false
  }
}

// Poll endpoint: returns only latestUpdate unless something changed.
export async function checkForLatestData(force = false) {
  const store = useModelStore()
  if (!store.gameID) return
  // Spectators have no logged-in identity; the data endpoint requires one.
  if (!window.initData || !window.initData.name) return
  if (!force && (store.viewSettings.performingRewind || store.viewSettings.showReplay)) return

  try {
    const data = await fetchWithAuth(`${API_BASE}data/3/`, {
      method: 'POST',
      body: JSON.stringify({ gameID: store.gameID, latestUpdate: store.latestUpdate }),
    })
    store.connected = true
    if (!data) return
    if (data.gameDoesNotExist) return
    applyStatus(data)
    store.finishedGame = data.finishedGame
    if (data.latest) return
    importServerData(data.gameData, data.playerNames)
  } catch (error) {
    store.connected = false
    console.error('Error fetching data:', error)
  }
}

// Replace the local position with the server's; unsaved local moves and the selection are dropped.
export function importServerData(gameData, playerNames) {
  const store = useModelStore()
  if (playerNames) store.setPlayers(model.buildPlayers(playerNames))
  model.loadPosition(gameData)
  store.currentPlayers = store.activeSeats.map((seat) => store.players[seat].username)
  store.finishedGame = store.finishedGame || store.engineState.machineState === 'EndOfGame'
}

export async function loadGame(gameID) {
  return fetchWithAuth(`${API_BASE}data/1/`, {
    method: 'POST',
    body: JSON.stringify({ gameID, latestUpdate: window.initData.latestUpdate }),
  })
}

export async function loadRewind(gameID, latestUpdate) {
  return fetchWithAuth(`${API_BASE}processNTRturn/`, {
    method: 'POST',
    body: JSON.stringify({
      action: 'loadRewind',
      gameID,
      latestUpdate,
    }),
  })
}

export async function resign(gameID, latestUpdate, checkName) {
  const payload = { action: 'resign', gameID, latestUpdate }
  if (checkName) payload.checkName = checkName
  return fetchWithAuth(`${API_BASE}processNTRturn/`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

async function kickoutAction(payload) {
  const store = useModelStore()
  try {
    const data = await fetchWithAuth(`${API_BASE}processNTRturn/`, {
      method: 'POST',
      body: JSON.stringify({ gameID: store.gameID, latestUpdate: store.latestUpdate, ...payload }),
    })
    if (!data) return
    if (data.syncError) store.gameMessages.errorText = t('io.movedFirst')
    await checkForLatestData(true)
    broadcastGameUpdate()
  } catch (error) {
    console.error('Error in kickout:', error)
    store.gameMessages.errorText = serverError(error, 'kickout.failed')
  }
}

// Remove the timed-out player; in this two-player game that ends it.
export function kickout(kickedSeat) {
  const store = useModelStore()
  return kickoutAction({ action: 'kickout', kickedSeat, kickedName: store.players[kickedSeat].username, seat: store.pov })
}

// Keep the timed-out player: the server restarts their clock.
export const passKickout = () => kickoutAction({ action: 'passKickout' })

// Chat
export async function sendChatMessage(gameID, message) {
  const store = useModelStore()
  store.viewSettings.isSendingChat = true
  store.gameMessages.chatErrorText = ''
  try {
    const data = await fetchWithAuth(`${API_BASE}sendChatMessage/`, {
      method: 'POST',
      body: JSON.stringify({ action: 'sendChatMessage', gameID, newEntry: [window.initData.name, Date.now(), message] }),
    })
    store.chatData = model.decodeChat(data.chatData)
    broadcastChatUpdate()
    return true
  } catch (error) {
    console.error('Error sending chat:', error)
    store.gameMessages.chatErrorText = t('io.chatError')
    return false
  } finally {
    store.viewSettings.isSendingChat = false
  }
}

// Opening the chat reloads it; the same request clears the server's unread-chat mark.
export async function loadChat(gameID) {
  const store = useModelStore()
  try {
    const data = await fetchWithAuth(`${API_BASE}data/2/`, { method: 'POST', body: JSON.stringify({ gameID }) })
    store.chatData = model.decodeChat(data.chatData)
  } catch (error) {
    console.error('Error loading chat:', error)
  }
}

// Notes
export async function saveNotes(gameID, notes) {
  const store = useModelStore()
  store.viewSettings.isSavingNotes = true
  store.gameMessages.notesErrorText = ''
  try {
    const data = await fetchWithAuth(`${API_BASE}saveNotesNTR/`, { method: 'POST', body: JSON.stringify({ gameID, notes }) })
    if (!data.notePosted) store.gameMessages.notesErrorText = data.error || t('io.notesWebmaster')
  } catch (error) {
    console.error('Error saving notes:', error)
    store.gameMessages.notesErrorText = t('io.notesError')
  } finally {
    store.viewSettings.isSavingNotes = false
  }
}

// Votes
export async function castVote(gameID, topic, choice = true) {
  const store = useModelStore()
  try {
    const data = await fetchWithAuth(`${API_BASE}castVote/`, { method: 'POST', body: JSON.stringify({ gameID, topic, choice }) })
    if (!data.voteChanged) throw new Error('vote not recorded')
    if (topic === DELETE_VOTE_TOPIC) store.deleteVotesData = JSON.parse(data.votesData)
    else store.statsExcludeVotesData = JSON.parse(data.votesData)
    if (data.redirect_url) window.location.href = data.redirect_url
  } catch (error) {
    console.error('Error casting vote:', error)
    store.gameMessages.errorText = t('io.voteError')
  }
}

// Bug report
export async function submitBugReport(gameID, description, gameData) {
  const store = useModelStore()
  try {
    const data = await fetchWithAuth(`${API_BASE}bugEntry/`, { method: 'POST', body: JSON.stringify({ gameID, description, gameData }) })
    if (!data.bugEntrySuccess) throw new Error('bug report refused')
    store.gameMessages.successText = t('io.bugSubmitted')
    store.viewSettings.showBug = false
  } catch (error) {
    console.error('Error submitting bug report:', error)
    store.gameMessages.errorText = error.message?.startsWith('HTTP') ? t('io.notesWebmaster') : error.message
  }
}

// Step back to the previous saved position; the server hands back the position and the new latestUpdate.
export async function rewindGame() {
  const store = useModelStore()
  store.viewSettings.showLoader = true
  try {
    const data = await loadRewind(store.gameID, store.latestUpdate)
    if (data.syncError || data.errorMessage) {
      store.gameMessages.errorText = data.errorMessage || t('resign.sync')
      if (data.syncError) await checkForLatestData(true)
      return
    }
    if (data.alreadyFinished) {
      await checkForLatestData(true)
      return
    }
    applyStatus(data)
    store.viewSettings.showRewindPanel = false
    importServerData(data.gameData)
    broadcastGameUpdate()
  } catch (error) {
    console.error('Error rewinding:', error)
    store.gameMessages.errorText = serverError(error, 'io.rewindError')
  } finally {
    store.viewSettings.showLoader = false
  }
}

export { POLL_INTERVAL_MS }
