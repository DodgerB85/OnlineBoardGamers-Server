import { describe, expect, it } from 'vitest'
import { ALL_APPROACHES, BOARD_SIZE, LOCALES, ORIENTATIONS, orientationPoint, orientationView } from './NTRmap.js'

describe('map aid data', () => {
  it('carries every printed locale capacity', () => {
    expect(Object.keys(LOCALES)).toHaveLength(168)
    expect(Object.values(LOCALES).every((locale) => Number.isInteger(locale.capacity) && locale.capacity > 0)).toBe(true)
    expect(LOCALES['54'].capacity).toBe(2)
  })

  it('draws all border bars and marks the impassable ones', () => {
    expect(ALL_APPROACHES).toHaveLength(293)
    expect(ALL_APPROACHES.filter((approach) => approach.impassable)).toHaveLength(12)
    expect(ALL_APPROACHES.every((approach) => approach.line.length === 2)).toBe(true)
  })

  it('swaps width and height for the two turned board views', () => {
    expect(ORIENTATIONS).toEqual(['north', 'allies', 'french'])
    expect(orientationView('north')).toEqual({ width: BOARD_SIZE.width, height: BOARD_SIZE.height, angle: 0, transform: 'translate(0 0)' })
    expect(orientationView('allies')).toEqual({
      width: BOARD_SIZE.height,
      height: BOARD_SIZE.width,
      angle: 90,
      transform: `translate(${BOARD_SIZE.height} 0) rotate(90)`,
    })
    expect(orientationView('french')).toEqual({
      width: BOARD_SIZE.height,
      height: BOARD_SIZE.width,
      angle: -90,
      transform: `translate(0 ${BOARD_SIZE.width}) rotate(-90)`,
    })
  })

  it('maps a board point into each turned view box', () => {
    const point = { x: 400, y: 1100 }
    expect(orientationPoint('north', point)).toEqual({ x: 400, y: 1100 })
    expect(orientationPoint('allies', point)).toEqual({ x: BOARD_SIZE.height - 1100, y: 400 })
    expect(orientationPoint('french', point)).toEqual({ x: 1100, y: BOARD_SIZE.width - 400 })
  })
})
