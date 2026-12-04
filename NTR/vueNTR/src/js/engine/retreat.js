// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/retreat.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
import { unitsAbreast } from './battleMap.js'
import { UnitType } from './pieces.js'
import { currentAttack, attackLocale, defenseLocale } from './attackState.js'
import { faceOf } from './units.js'
import { legal } from './legality.js'

// RetreatLossGroup: {unitIds, steps}, units that must give up steps between them (rule 12).
// RetreatPlan: {losses: unitId -> steps, destinations: unitId -> locale, kept: commanderId -> unitId}.

function strength(units) {
  return units.reduce((sum, unit) => sum + faceOf(unit).strength, 0)
}

export function retreatingUnits(state) {
  const attack = currentAttack(state)
  return state.unitsIn(defenseLocale(state, attack), attack.defenderId)
}

function isHorseOrFoot(unit) {
  return faceOf(unit).type !== UnitType.Artillery
}

export function retreatLossGroups(state) {
  const attack = currentAttack(state)
  const locale = defenseLocale(state, attack)
  const groups = []
  for (const approach of state.map.approachesOf(locale)) {
    if (approach.id === attack.defenseApproach) {
      continue
    }
    const blockers = state.blockers(approach.id, attack.defenderId).filter(isHorseOrFoot)
    if (blockers.length > 0) {
      groups.push({
        unitIds: blockers.map((unit) => unit.id),
        steps: Math.min(unitsAbreast(approach.wide), strength(blockers))
      })
    }
  }
  const idleInfantry = state
    .reserveUnits(locale, attack.defenderId)
    .filter((unit) => faceOf(unit).type === UnitType.Infantry && !attack.defendingUnitIds.includes(unit.id))
  if (idleInfantry.length > 0) {
    const wide = state.map.approach(attack.defenseApproach).wide
    groups.push({
      unitIds: idleInfantry.map((unit) => unit.id),
      steps: Math.min(unitsAbreast(wide), strength(idleInfantry))
    })
  }
  return groups
}

/** Locale -> how many more units it holds, for each locale the defender may retreat into. */
export function retreatRoom(state) {
  const attack = currentAttack(state)
  const from = defenseLocale(state, attack)
  const barred = attackLocale(state, attack)
  const room = new Map()
  for (const approach of state.map.passableApproachesOf(from)) {
    const locale = approach.neighbour
    if (locale === barred || state.isEnemyOccupied(locale, attack.defenderId)) {
      continue
    }
    room.set(locale, Math.max(0, state.freeCapacity(locale, attack.defenderId)))
  }
  return room
}

function validateLosses(state, groups, losses) {
  const assigned = Object.entries(losses).filter(([, steps]) => steps > 0)
  for (const [unitId, steps] of assigned) {
    legal(Number.isInteger(steps), 'Losses are whole steps')
    legal(
      groups.some((group) => group.unitIds.includes(unitId)),
      `Unit ${unitId} owes no retreat loss`
    )
    legal(steps <= faceOf(state.unit(unitId)).strength, 'A unit cannot lose more steps than it has')
  }
  for (const group of groups) {
    const total = group.unitIds.reduce((sum, id) => sum + (losses[id] ?? 0), 0)
    legal(total === group.steps, `Those units must lose ${group.steps} steps between them`)
  }
}

/** Rule 12. Returns {losses, penalties, stepsLost, eliminatedForRoom, demoralized}. */
export function executeRetreat(state, plan) {
  legal(plan.losses && plan.destinations && plan.kept, 'A retreat names its losses, destinations and kept units')
  const attack = currentAttack(state)
  const afterCombat = attack.attackerWon === true
  const retreating = retreatingUnits(state)
  state.revealAll(retreating)
  const penalties = retreating.flatMap((unit) => state.commit(unit))
  const groups = retreatLossGroups(state)
  validateLosses(state, groups, plan.losses)

  const records = []
  for (const unit of retreating) {
    if (faceOf(unit).type === UnitType.Artillery) {
      records.push(state.takeLoss(unit, faceOf(unit).strength))
    } else if ((plan.losses[unit.id] ?? 0) > 0) {
      records.push(state.takeLoss(unit, plan.losses[unit.id]))
    }
  }

  const survivors = retreatingUnits(state)
  const room = retreatRoom(state)
  const arrivals = new Map()
  for (const unit of survivors) {
    const destination = plan.destinations[unit.id]
    if (destination === undefined) {
      continue
    }
    legal(room.has(destination), `Unit ${unit.id} cannot retreat to locale ${destination}`)
    arrivals.set(destination, (arrivals.get(destination) ?? 0) + 1)
  }
  for (const [locale, count] of arrivals) {
    legal(count <= (room.get(locale) ?? 0), `Locale ${locale} cannot hold that many units`)
  }
  const stranded = survivors.filter((unit) => plan.destinations[unit.id] === undefined)
  const spare = [...room].reduce((sum, [locale, free]) => sum + free - (arrivals.get(locale) ?? 0), 0)
  legal(stranded.length === 0 || spare === 0, 'Units are lost only when no locale has room for them')

  const corpsIds = [...new Set(survivors.flatMap((unit) => unit.commanderId ?? []))]
  for (const commanderId of corpsIds) {
    const corps = survivors.filter((unit) => unit.commanderId === commanderId && plan.destinations[unit.id] !== undefined)
    if (corps.length === 0) {
      continue
    }
    const keptId = corps.length === 1 ? corps[0].id : plan.kept[commanderId]
    const kept = corps.find((unit) => unit.id === keptId)
    legal(kept !== undefined, `Name the unit that stays with ${commanderId}`)
    state.detachAllBut(kept, corps)
    state.place([state.commander(commanderId)], { locale: plan.destinations[kept.id] })
  }
  for (const unit of stranded) {
    records.push(state.takeLoss(unit, faceOf(unit).strength))
  }
  for (const unit of survivors) {
    const destination = plan.destinations[unit.id]
    if (destination === undefined) {
      continue
    }
    state.place([unit], { locale: destination })
    if (afterCombat) {
      unit.retreatedAfterCombat = true
    }
  }
  const stepsLost = records.reduce((sum, record) => sum + record.steps, 0)
  state.loseMorale(attack.defenderId, stepsLost)
  return {
    losses: records,
    penalties,
    stepsLost,
    eliminatedForRoom: stranded.map((unit) => unit.id),
    demoralized: state.isDemoralized(attack.defenderId)
  }
}
