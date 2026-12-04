// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/components/battleMap.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Spec shapes (see austerlitz.js, which builds one from NTRboard.json):
//   locales: [{id, capacity, name?, hill?, stars?, setup?}]
//   borders: [{a, b, wide?, impassable?, aSymbols?, bSymbols?}]  symbols: I C A infantry/cavalry/artillery penalty, O obstructed
//   roads:   [[localeA, groupA, localeB, groupB, main 0|1]]
//   entries: [[id, side, locale, group, main 0|1]]
import { assert, assertExists } from './legality.js'
import { UnitType } from './pieces.js'

/** Rule 4: a wide approach takes two units abreast, a narrow one a single unit. */
export function unitsAbreast(wide) {
  return wide ? 2 : 1
}

export const Star = { Blue: 'Blue', Red: 'Red', Green: 'Green', Black: 'Black' }

export const MAIN_ROAD_REACH = 3
export const LOCAL_ROAD_REACH = 2

const PENALTY_LETTERS = { I: UnitType.Infantry, C: UnitType.Cavalry, A: UnitType.Artillery }

export class BattleMap {
  constructor(spec) {
    this.locales = new Map()
    this.approaches = new Map()
    this.roadLinks = []
    this.roadEntries = []
    this.setupLocales = new Map()
    this.stepsBetween = new Map()
    this.roadPaths = new Map()
    for (const locale of spec.locales) {
      assert(!this.locales.has(locale.id), `Duplicate locale ${locale.id}`)
      this.locales.set(locale.id, {
        id: locale.id,
        name: locale.name,
        capacity: locale.capacity,
        hill: locale.hill === true,
        stars: locale.stars ?? [],
        setupCommanderId: locale.setup,
        approaches: []
      })
    }
    for (const locale of this.locales.values()) {
      if (locale.setupCommanderId !== undefined) {
        this.setupLocales.set(locale.setupCommanderId, locale)
      }
    }
    spec.borders.forEach((border, index) => {
      this.addApproach(index * 2, border.a, border.b, border, border.aSymbols ?? '')
      this.addApproach(index * 2 + 1, border.b, border.a, border, border.bSymbols ?? '')
    })
    for (const [a, groupA, b, groupB, main] of spec.roads) {
      this.roadLinks.push(
        this.roadLink(a, groupA, b, groupB, main === 1),
        this.roadLink(b, groupB, a, groupA, main === 1)
      )
    }
    for (const [id, side, locale, group, main] of spec.entries) {
      this.roadEntries.push({ id, side, locale: this.locale(locale).id, group, main: main === 1 })
    }
  }

  roadLink(from, fromGroup, to, toGroup, main) {
    return { exit: this.approachBetween(from, to).id, from, fromGroup, to, toGroup, main }
  }

  addApproach(id, locale, neighbour, border, symbols) {
    this.approaches.set(id, {
      id,
      locale,
      neighbour,
      opposite: id % 2 === 0 ? id + 1 : id - 1,
      wide: border.wide === true,
      impassable: border.impassable === true,
      obstructed: symbols.includes('O'),
      penalties: [...symbols].flatMap((letter) => PENALTY_LETTERS[letter] ?? [])
    })
    this.locale(locale).approaches.push(id)
  }

  get localeIds() {
    return [...this.locales.keys()]
  }

  get allLocales() {
    return [...this.locales.values()]
  }

  get allApproaches() {
    return [...this.approaches.values()]
  }

  label(id) {
    return this.locale(id).name ?? `locale ${id}`
  }

  locale(id) {
    return assertExists(this.locales.get(id), `Unknown locale ${id}`)
  }

  approach(id) {
    return assertExists(this.approaches.get(id), `Unknown approach ${id}`)
  }

  opposite(id) {
    return this.approach(this.approach(id).opposite)
  }

  approachesOf(locale) {
    return this.locale(locale).approaches.map((id) => this.approach(id))
  }

  passableApproachesOf(locale) {
    return this.approachesOf(locale).filter((approach) => !approach.impassable)
  }

  findApproachBetween(from, to) {
    return this.approachesOf(from).find((approach) => approach.neighbour === to)
  }

  approachBetween(from, to) {
    return assertExists(this.findApproachBetween(from, to), `Locales ${from} and ${to} do not share an approach`)
  }

  /** Locales on the other side of any approach, passable or not (rule 4). */
  adjacentLocales(locale) {
    return this.approachesOf(locale).map((approach) => approach.neighbour)
  }

  reachableNeighbours(locale) {
    return this.passableApproachesOf(locale).map((approach) => approach.neighbour)
  }

  distance(from, to) {
    return this.stepsFrom(from).get(to)
  }

  stepsFrom(from) {
    const known = this.stepsBetween.get(from)
    if (known) {
      return known
    }
    const steps = new Map([[from, 0]])
    for (const [locale, taken] of steps) {
      for (const next of this.reachableNeighbours(locale)) {
        if (!steps.has(next)) {
          steps.set(next, taken + 1)
        }
      }
    }
    this.stepsBetween.set(from, steps)
    return steps
  }

  localesWithStar(star) {
    return this.allLocales.filter((locale) => locale.stars.includes(star))
  }

  setupLocale(commanderId) {
    return this.setupLocales.get(commanderId)
  }

  roadLinksFrom(locale) {
    return this.roadLinks.filter((link) => link.from === locale)
  }

  entries(side) {
    return this.roadEntries.filter((entry) => entry.side === side)
  }

  findEntry(entryId) {
    return this.roadEntries.find((entry) => entry.id === entryId)
  }

  entryLocales(side) {
    return [...new Set(this.entries(side).map((entry) => entry.locale))]
  }

  /** start: {entryId} or {locale, roads?}. Returns the road arrivals {locale, group?, main}. */
  traceRoad(start, path) {
    if (path.length > MAIN_ROAD_REACH) {
      return []
    }
    let arrivals
    let remaining = path
    if ('entryId' in start) {
      const entry = this.findEntry(start.entryId)
      if (!entry || path[0] !== entry.locale) {
        return []
      }
      arrivals = [{ locale: entry.locale, group: entry.group, main: entry.main }]
      remaining = path.slice(1)
    } else {
      const { locale, roads } = start
      arrivals = roads ? roads.map((group) => ({ locale, group, main: true })) : [{ locale, main: true }]
    }
    for (const next of remaining) {
      const stepped = []
      for (const arrival of arrivals) {
        for (const link of this.roadLinksFrom(arrival.locale)) {
          const onRoad = arrival.group === undefined || link.fromGroup === arrival.group
          if (link.to !== next || !onRoad) {
            continue
          }
          const main = arrival.main && link.main
          if (!stepped.some((other) => other.group === link.toGroup && other.main === main)) {
            stepped.push({ locale: next, group: link.toGroup, main })
          }
        }
      }
      arrivals = stepped
    }
    return arrivals.filter((arrival) => path.length <= (arrival.main ? MAIN_ROAD_REACH : LOCAL_ROAD_REACH))
  }

  roadPathsFrom(start) {
    let paths = this.roadPaths.get(start)
    if (paths === undefined) {
      paths = this.traceRoadPaths(start)
      this.roadPaths.set(start, paths)
    }
    return paths
  }

  traceRoadPaths(start) {
    const paths = []
    const extend = (path, locale) => {
      if (path.length >= MAIN_ROAD_REACH) {
        return
      }
      for (const next of new Set(this.roadLinksFrom(locale).map((link) => link.to))) {
        if (next !== start && !path.includes(next)) {
          paths.push([...path, next])
          extend([...path, next], next)
        }
      }
    }
    extend([], start)
    return paths
  }

  approachesOnRoad(arrivals) {
    const approaches = arrivals.flatMap((arrival) =>
      this.roadLinksFrom(arrival.locale)
        .filter((link) => arrival.group === undefined || link.fromGroup === arrival.group)
        .map((link) => link.exit)
    )
    return [...new Set(approaches)]
  }

  /** Whether a road path joins two locales, optionally avoiding some locales (rule 16). */
  roadConnects(from, to, blocked) {
    const seen = new Set()
    const queue = [{ locale: from }]
    for (const current of queue) {
      if (current.locale === to) {
        return true
      }
      for (const link of this.roadLinksFrom(current.locale)) {
        if (current.group !== undefined && link.fromGroup !== current.group) {
          continue
        }
        const key = `${link.to}:${link.toGroup}`
        if (seen.has(key) || blocked(link.to)) {
          continue
        }
        seen.add(key)
        queue.push({ locale: link.to, group: link.toGroup })
      }
    }
    return false
  }
}
