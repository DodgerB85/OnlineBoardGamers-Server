// NTRreplay.js - Replay: positions are rebuilt in memory from the opening state and the saved actions, never stored.

import { watch } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import { openingState, rebuildPositions } from './NTRsave'

let positions = [] // positions[i] is the position after the first i actions; positions[0] is the opening one

// The menu and the replay panel only flip showReplay; build or drop the positions when it changes.
export function initReplay() {
  const store = useModelStore()
  watch(() => store.viewSettings.showReplay, (on) => (on ? startReplay() : exitReplay()))
}

function startReplay() {
  const store = useModelStore()
  try {
    positions = rebuildPositions(openingState(store.scenario, store.gameID), store.actions)
  } catch {
    // A record that does not replay from its opening position: stay on the live game.
    store.gameMessages.errorText = t('replay.failed')
    store.viewSettings.showReplay = false
    return
  }
  jumpTo(positions.length - 1)
}

function exitReplay() {
  const store = useModelStore()
  positions = []
  store.replayState = null
  store.replayIndex = -1
}

export function performStep(direction) {
  const store = useModelStore()
  if (store.replayState) jumpTo(store.replayIndex + direction)
}

export function jumpTo(index) {
  const store = useModelStore()
  if (index < 0 || index >= positions.length) return
  store.replayIndex = index
  store.replayState = positions[index]
}
