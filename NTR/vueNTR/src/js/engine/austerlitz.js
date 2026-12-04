// Adapted from justinkwaugh/tabletop games/napoleons-triumph/src/components/austerlitz.ts and austerlitzData.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Locales, capacities, stars, set-up commanders, widths, impassable borders and penalties come from NTRboard.json
// (imported from their austerlitzData by NTR/tools/import_tabletop.py); border order, road groups, entries, hills
// and names, which NTRboard.json does not carry, come from austerlitzExtra.json.
import board from '../NTRboard.json'
import extra from './austerlitzExtra.json'
import { BattleMap, Star } from './battleMap.js'

const LETTERS = { infantry: 'I', cavalry: 'C', artillery: 'A', obstructed: 'O' }
const stars = (names) => names.map((name) => Star[name[0].toUpperCase() + name.slice(1)])
const symbols = (approach, locale) => approach.penalties[locale].map((kind) => LETTERS[kind] ?? '').join('')

function localeSpec([id, locale]) {
  const spec = { id: Number(id), capacity: locale.capacity }
  const name = extra.names[id]
  if (name) spec.name = name
  if (extra.hills.includes(spec.id)) spec.hill = true
  if (locale.objectives.length) spec.stars = stars(locale.objectives)
  if (locale.setup) spec.setup = locale.setup
  return spec
}

function borderSpec([a, b]) {
  const key = a < b ? `${a}-${b}` : `${b}-${a}`
  const approach = board.approaches[key]
  const border = { a, b, aSymbols: symbols(approach, a), bSymbols: symbols(approach, b) }
  if (approach.width === 'wide') border.wide = true
  if (approach.impassable) border.impassable = true
  return border
}

export const AUSTERLITZ_SPEC = {
  locales: Object.entries(board.locales).map(localeSpec),
  borders: extra.borders.map(borderSpec),
  roads: extra.roads,
  entries: extra.entries
}

export const AUSTERLITZ = new BattleMap(AUSTERLITZ_SPEC)

/** The Santon, the steep hill on the French left (rule 18). */
export const SANTON_LOCALE = 54
