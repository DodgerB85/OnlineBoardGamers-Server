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
  capacity: l.capacity,
  stars: l.objectives ?? [],
}]))

// All printed border bars, for the map-aid layer. Engine ids differ; these are only for drawing.
export const ALL_APPROACHES = Object.entries(board.approaches).map(([key, approach]) => ({
  key,
  line: approach.line,
  impassable: approach.impassable === true,
}))

export const ORIENTATIONS = ['north', 'allies', 'french']

/** The rotated board occupies the swapped width and height; the inner board group turns as one. */
export function orientationView(orientation) {
  if (orientation === 'allies') {
    return { width: BOARD_SIZE.height, height: BOARD_SIZE.width, angle: 90, transform: `translate(${BOARD_SIZE.height} 0) rotate(90)` }
  }
  if (orientation === 'french') {
    return { width: BOARD_SIZE.height, height: BOARD_SIZE.width, angle: -90, transform: `translate(0 ${BOARD_SIZE.width}) rotate(-90)` }
  }
  return { width: BOARD_SIZE.width, height: BOARD_SIZE.height, angle: 0, transform: 'translate(0 0)' }
}

/** A board point in the turned view box (same transform as orientationView). */
export function orientationPoint(orientation, point) {
  if (orientation === 'allies') return { x: BOARD_SIZE.height - point.y, y: point.x }
  if (orientation === 'french') return { x: point.y, y: BOARD_SIZE.width - point.x }
  return { x: point.x, y: point.y }
}

// The engine numbers each side of a border; the board draws one line per border (key "a-b", a < b).
export function approachSpec(id) {
  const approach = AUSTERLITZ.approach(id)
  const drawn = board.approaches[[approach.locale, approach.neighbour].toSorted((a, b) => a - b).join('-')]
  return { line: drawn.line, wide: drawn.width === 'wide' }
}

export const approachLine = (id) => approachSpec(id).line
