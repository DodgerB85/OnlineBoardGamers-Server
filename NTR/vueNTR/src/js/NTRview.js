// NTRview.js - Rendering helpers and visual utilities

import * as rf from './NTRreference'
import { t } from '../i18n'
import { getStatusBannerLabels } from '../../../../Lobby/static/Lobby/common/statusBannerLabels.js'

// Static image URLs, resolved by Vite in dev and build (RNB pattern).
// Filenames must match NTR/static/NTR/images/ exactly.
const IMAGES = {
  // Board - JPG (5100x6600, NTRboard.json coordinates)
  map: new URL('../../../static/NTR/images/map.jpg', import.meta.url).href,
  // UI icons - SVG (need transparency)
  // Menu icons, copied from WEB
  'icon-house': new URL('../../../static/NTR/images/icon-house.svg', import.meta.url).href,
  'icon-chat': new URL('../../../static/NTR/images/icon-chat.svg', import.meta.url).href,
  'icon-stop': new URL('../../../static/NTR/images/icon-stop.svg', import.meta.url).href,
  'icon-nextGame': new URL('../../../static/NTR/images/icon-nextGame.svg', import.meta.url).href,
  'icon-rulebook': new URL('../../../static/NTR/images/icon-rulebook.svg', import.meta.url).href,
  'icon-notebook': new URL('../../../static/NTR/images/icon-notebook.svg', import.meta.url).href,
  'icon-scroll': new URL('../../../static/NTR/images/icon-scroll.svg', import.meta.url).href,
  'icon-replay': new URL('../../../static/NTR/images/icon-replay.svg', import.meta.url).href,
  'icon-rewind': new URL('../../../static/NTR/images/icon-rewind.svg', import.meta.url).href,
  resign: new URL('../../../static/NTR/images/resign.jpg', import.meta.url).href,
  // Loading bar - GIF
  'loading-bar-black': new URL('../../../static/NTR/images/loading-bar-black.gif', import.meta.url).href,
}

export function getImage(name) {
  return IMAGES[name]
}

export function getMoraleColor(side) {
  return side === 'allied' ? '#ad2d2a' : '#0060a8' // the printed set-up bars, sampled from map.jpg
}

// The header and the status bar both say "Turn 3 · Allied Turn"
export const phaseLabel = (phase) => t(phase === rf.PHASE_ALLIED_TURN ? 'phases.alliedTurn' : phase === rf.PHASE_FRENCH_TURN ? 'phases.frenchTurn' : 'phases.gameOver')
export const turnLabel = (turn) => getStatusBannerLabels(window.initData.locale, { turn }).turn

export function getPhaseColor(phase) {
  if (phase === rf.PHASE_ALLIED_TURN) return getMoraleColor('allied')
  if (phase === rf.PHASE_FRENCH_TURN) return getMoraleColor('french')
  return '#95a5a6'
}
