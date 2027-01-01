import { SANTON_LOCALE } from './austerlitz.js'
import { ALLIED_ADVANCE_GUARD_CORPS, DETACHMENT_REACH, nearAlliedObjective, setupLocaleOf } from './setup.js'
import { MAX_CORPS_UNITS, Side, UnitType, commanderDefinition, commandersOf } from './pieces.js'
import { Scenario } from './timeTrack.js'
import { assert, assertExists } from './legality.js'
import { faceOf } from './units.js'

function firstWith(pool, match) {
  return pool.find(match) ?? pool[0]
}

/** A legal set-up for specs that are not about set-up: every corps gets its minimum, the rest is dealt out evenly. */
export function suggestedDeployment(state, side) {
  const pool = state.unitsOf(state.playerOf(side).playerId).toSorted((a, b) => a.id.localeCompare(b.id))
  const commanders = commandersOf(side)
  const offMap = (commanderId) =>
    side === Side.French
      ? commanderDefinition(commanderId).reinforcement === true
      : state.scenario === Scenario.December1 &&
        commanders.findIndex((commander) => commander.id === commanderId) >= ALLIED_ADVANCE_GUARD_CORPS
  const assigned = new Map(commanders.map((commander) => [commander.id, []]))
  const unitIdsOf = (commanderId) => assertExists(assigned.get(commanderId), `${commanderId} does not command in this army`)
  const sizeOf = (commanderId) => unitIdsOf(commanderId).length
  const take = (commanderId, unit) => {
    assertExists(unit, 'Ran out of units while deploying')
    pool.splice(pool.indexOf(unit), 1)
    unitIdsOf(commanderId).push(unit.id)
  }
  const roomFor = (commanderId) =>
    offMap(commanderId) ? MAX_CORPS_UNITS : Math.min(MAX_CORPS_UNITS, setupLocaleOf(state.map, commanderId).capacity)
  const santonHost =
    side === Side.French && state.santon && !nearAlliedObjective(state, SANTON_LOCALE)
      ? commanders.find(
          (commander) =>
            !offMap(commander.id) &&
            roomFor(commander.id) > commander.minimumUnits &&
            state.map.distance(setupLocaleOf(state.map, commander.id).id, SANTON_LOCALE) <= DETACHMENT_REACH
        )?.id
      : undefined
  let hostHasGun = false
  for (const commander of commanders) {
    if (commander.reinforcement) {
      take(commander.id, firstWith(pool, (unit) => faceOf(unit).type === UnitType.Cavalry))
    }
    while (sizeOf(commander.id) < commander.minimumUnits) {
      const gun = commander.id === santonHost && !hostHasGun ? pool.find((unit) => faceOf(unit).type === UnitType.Artillery) : undefined
      if (gun) {
        hostHasGun = true
        take(commander.id, gun)
      } else {
        take(commander.id, firstWith(pool, (unit) => faceOf(unit).type === UnitType.Infantry))
      }
    }
  }
  while (pool.length > 0) {
    const open = commanders.filter((commander) => sizeOf(commander.id) < roomFor(commander.id))
    assert(open.length > 0, 'The army does not fit its set-up locales')
    const smallest = open.reduce((best, commander) => (sizeOf(commander.id) < sizeOf(best.id) ? commander : best))
    take(smallest.id, pool[0])
  }
  const corps = commanders.map((commander) =>
    offMap(commander.id)
      ? { commanderId: commander.id, unitIds: unitIdsOf(commander.id), offMap: true }
      : { commanderId: commander.id, unitIds: unitIdsOf(commander.id) }
  )
  const deployment = { corps, detachments: [] }
  if (side !== Side.French) {
    return deployment
  }
  const host = santonHost === undefined ? undefined : corps.find((entry) => entry.commanderId === santonHost)
  if (host) {
    const minimum = commanderDefinition(host.commanderId).minimumUnits
    if (host.unitIds.length === minimum) {
      const donor = corps.find(
        (entry) => entry !== host && entry.unitIds.length > commanderDefinition(entry.commanderId).minimumUnits
      )
      if (donor) {
        host.unitIds.push(donor.unitIds.pop())
      }
    }
    const battery = host.unitIds.find((id) => faceOf(state.unit(id)).type === UnitType.Artillery)
    if (host.unitIds.length > minimum && battery !== undefined) {
      deployment.detachments.push({ unitId: battery, position: { locale: SANTON_LOCALE } })
      deployment.fixedBattery = { unitId: battery }
      return deployment
    }
  }
  for (const entry of corps) {
    const battery = entry.unitIds.find((id) => faceOf(state.unit(id)).type === UnitType.Artillery)
    if (entry.offMap || battery === undefined) {
      continue
    }
    const [approach] = state.map.passableApproachesOf(setupLocaleOf(state.map, entry.commanderId).id)
    assertExists(approach, `The fixed battery of ${entry.commanderId} has no approach to block`)
    deployment.fixedBattery = { unitId: battery, approach: approach.id }
    break
  }
  return deployment
}
