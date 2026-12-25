// NTRmap.js - Map drawing data (client-side); positions and rules come from ./engine
// Napoleon's Triumph - Battle of Austerlitz
// Topology comes from NTRboard.json, extracted from images/map.jpg (coordinates are map pixels).

import board from './NTRboard.json'
import { AUSTERLITZ } from './engine/austerlitz.js'

export const BOARD_SIZE = { width: board.size[0], height: board.size[1] }

// Locale ids are the numbers printed on the reference map; `entry` names the side whose reinforcements wait there.
export const LOCALES = Object.fromEntries(Object.entries(board.locales).map(([id, l]) => [id, {
  id,
  polygon: l.polygon,
  position: { x: l.reserve[0], y: l.reserve[1] },
  entry: l.entry,
}]))

// The engine numbers each side of a border; the board draws one line per border (key "a-b", a < b).
export function approachSpec(id) {
  const approach = AUSTERLITZ.approach(id)
  const drawn = board.approaches[[approach.locale, approach.neighbour].toSorted((a, b) => a - b).join('-')]
  return { line: drawn.line, wide: drawn.width === 'wide' }
}

export const approachLine = (id) => approachSpec(id).line
