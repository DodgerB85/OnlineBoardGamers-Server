import { describe, it, expect } from 'vitest'
import board from './NTRboard.json'
import printed from './NTRprinted.json'
import { BAR_W, BAR_H, PITCH, groupGeometry, placeGroups, blockLayout, printedNear } from './NTRboardLayout.js'

const apart = (a, b) => Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2
const centreOf = (locale) => ({ x: locale.reserve[0], y: locale.reserve[1] })
// the biggest legal reserve: three corps and a detached pair, each corps with its commander named
const sizes = [4, 3, 3, 2].map((units, i) => groupGeometry(units, i < 3))

describe('groupGeometry', () => {
  it('sets bars at the printed size and pitch, the name beside them', () => {
    const group = groupGeometry(3, true)
    expect([BAR_W, BAR_H, PITCH]).toEqual([10.8, 58, 16]) // measured on the printed set-up bars
    expect(group.bars.map((bar) => bar.x - group.bars[0].x)).toEqual([0, PITCH, 2 * PITCH])
    expect(group.label.x).toBeGreaterThan(group.bars[2].x)
    expect(groupGeometry(2, false).commander).toBeNull()
  })
})

describe('placeGroups', () => {
  it('never overlaps groups, and keeps them in the locale where it can', () => {
    for (const [id, locale] of Object.entries(board.locales)) {
      const spots = placeGroups(locale.polygon, centreOf(locale), sizes)
      const boxes = spots.map((spot, i) => ({ ...spot, w: sizes[i].w, h: sizes[i].h }))
      boxes.forEach((box, i) => boxes.slice(i + 1).forEach((other) => expect(apart(box, other), `locale ${id}`).toBe(true)))
    }
  })

  it('keeps clear of blockers standing on the locale\'s borders', () => {
    for (const [id, locale] of Object.entries(board.locales)) {
      const obstacles = Object.values(board.approaches).filter((approach) => approach.locales.includes(id)).map((approach) => blockLayout(approach.line, approach.width === 'wide', 4, centreOf(locale)).box)
      const spots = placeGroups(locale.polygon, centreOf(locale), sizes, obstacles)
      spots.forEach((spot, i) => obstacles.forEach((box) => expect(apart({ ...spot, w: sizes[i].w, h: sizes[i].h }, box), `locale ${id}`).toBe(true)))
    }
  })
})

describe('printed marks', () => {
  it('keeps groups off the set-up symbols, capacity boxes and stars printed in and around the locale', () => {
    for (const [id, locale] of Object.entries(board.locales)) {
      const marks = printedNear(printed.marks, locale.polygon)
      const spots = placeGroups(locale.polygon, centreOf(locale), sizes, marks)
      spots.forEach((spot, i) => marks.forEach((mark) => expect(apart({ ...spot, w: sizes[i].w, h: sizes[i].h }, mark), `locale ${id}`).toBe(true)))
    }
  })
})

describe('blockLayout', () => {
  it('lines bars up along the approach, one wide on a narrow one and two on a wide one, never upside down', () => {
    for (const [id, approach] of Object.entries(board.approaches)) {
      const { angle, bars } = blockLayout(approach.line, approach.width === 'wide', 5, { x: 0, y: 0 })
      expect(angle, id).toBeGreaterThan(0)
      expect(angle, id).toBeLessThanOrEqual(180)
      expect(new Set(bars.map((bar) => Math.round(bar.x))).size, id).toBe(approach.width === 'wide' ? 2 : 1)
      bars.forEach((bar, i) => bars.slice(i + 1).forEach((other) => expect(Math.abs(bar.x - other.x) >= BAR_W || Math.abs(bar.y - other.y) >= BAR_H, id).toBe(true)))
    }
  })
})
