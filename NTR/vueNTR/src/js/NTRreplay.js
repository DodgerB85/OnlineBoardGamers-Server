// NTRreplay.js - Replay: positions are rebuilt in memory from the opening state and the saved actions, never stored.

import { watch } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import { replayStartIndex } from './NTRui'
import { diffPositions, openingState, rebuildPositions, rebuildPositionsWithProgress, turnMoves } from './NTRsave'

let positions = [] // positions[i] is the position after the first i actions; positions[0] is the opening one
let liveCache = null // lazy rebuilt positions for history clicks outside replay: { key, positions }
let generation = 0

async function yieldForPaint() {
  if (typeof requestAnimationFrame !== 'undefined') await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
  else await new Promise((resolve) => setTimeout(resolve, 0))
}

// The menu and the replay panel only flip showReplay; build or drop the positions when it changes.
export function initReplay() {
  const store = useModelStore()
  watch(() => store.viewSettings.showReplay, (on) => (on ? startReplay() : exitReplay()), { immediate: true })
}

async function startReplay() {
  const store = useModelStore()
  const token = ++generation
  store.viewSettings.generatingReplay = true
  store.viewSettings.replayProgress = 0
  positions = []
  store.replayState = null
  store.replayIndex = -1
  store.clearHistoryHighlights()
  try {
    await yieldForPaint()
    const opened = openingState(store.scenario, store.gameID, {
      santon: store.santon,
      sideSelection: store.sideSelection,
      handicap: store.handicap,
      teamSize: store.teamSize,
      teamRules: store.teamRules,
    })
    const built = await rebuildPositionsWithProgress(opened, store.actions, (progress) => {
      if (token === generation) store.viewSettings.replayProgress = progress
    })
    if (token !== generation) return
    positions = built
    const last = positions.length - 1
    jumpTo(replayStartIndex(window.initData, last))
  } catch {
    // A record that does not replay from its opening position: stay on the live game.
    if (token !== generation) return
    store.gameMessages.errorText = t('replay.failed')
    store.viewSettings.showReplay = false
    store.viewSettings.generatingReplay = false
    positions = []
  } finally {
    if (token === generation) {
      store.viewSettings.generatingReplay = false
      store.viewSettings.replayProgress = 0
    }
  }
}

function exitReplay() {
  generation++
  const store = useModelStore()
  positions = []
  store.replayState = null
  store.replayIndex = -1
  store.clearHistoryHighlights()
  store.viewSettings.generatingReplay = false
  store.viewSettings.replayProgress = 0
}

export function performStep(direction) {
  const store = useModelStore()
  if (store.replayState) jumpTo(store.replayIndex + direction)
}

function applyHighlights(diff) {
  const store = useModelStore()
  store.clearHistoryHighlights()
  store.historyHighlights.unitIds.push(...diff.unitIds)
  store.historyHighlights.commanderIds.push(...diff.commanderIds)
  store.historyHighlights.locales.push(...diff.locales)
  store.historyHighlights.approaches.push(...diff.approaches)
  store.historyHighlights.moves.push(...(diff.moves ?? []))
}

export function jumpTo(index) {
  const store = useModelStore()
  if (!positions.length) return
  const next = Math.max(0, Math.min(positions.length - 1, Math.trunc(Number(index)) || 0))
  store.replayIndex = next
  store.replayState = positions[next]
  applyHighlights(next > 0 ? diffPositions(positions[next - 1], positions[next]) : { unitIds: [], commanderIds: [], locales: [], approaches: [] })
}

function positionsForHistory() {
  const store = useModelStore()
  if (positions.length) return positions
  const key = `${store.gameID}|${store.scenario}|${store.santon}|${store.sideSelection}|${store.handicap.allied}|${store.handicap.french}|${store.teamSize}|${store.teamRules}`
  if (!liveCache || liveCache.key !== key || liveCache.actions !== store.actions) {
    liveCache = {
      key,
      actions: store.actions,
      positions: rebuildPositions(
        openingState(store.scenario, store.gameID, {
          santon: store.santon,
          sideSelection: store.sideSelection,
          handicap: store.handicap,
          teamSize: store.teamSize,
          teamRules: store.teamRules,
        }),
        store.actions
      ),
    }
  }
  return liveCache.positions
}

/** Unique movement arrows made in the current player turn for the map's move-trail aid. */
export function currentTurnMoves() {
  const store = useModelStore()
  return turnMoves(positionsForHistory(), store.actions)
}

/** Highlight one history entry out of replay without changing the live position. */
export function highlightHistoryEntry(historyIndex) {
  if (!Number.isFinite(historyIndex) || historyIndex < 0) return
  const built = positionsForHistory()
  applyHighlights(diffPositions(built[historyIndex], built[historyIndex + 1]))
}

export function goToHistoryStep(historyIndex) {
  const store = useModelStore()
  if (!store.viewSettings.showReplay || !store.replayState || historyIndex < 0) return
  jumpTo(historyIndex + 1)
}

// Position after the player's last own action before the current position.
export function previousOwnMoveIndex() {
  const store = useModelStore()
  if (store.pov < 0 || !store.replayState) return null
  const current = store.replayIndex
  for (let actionIndex = current - 2; actionIndex >= 0; actionIndex--) {
    if (Number(store.actions[actionIndex]?.playerId) === store.pov) return actionIndex + 1
  }
  return null
}
