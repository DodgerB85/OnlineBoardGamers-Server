// Units and commanders are plain objects in state. Unit: {id, playerId, face, shown?, commanderId?, position?, fixed?, movesThisTurn?,
// enteredThisTurn?, enteredReserveThisTurn?, marchedReserves?, arrivedByRoad?: {locale, roads}, defendedApproach?, retreatedAfterCombat?}.
// Commander: {id, playerId, position?, eliminated?, commandsThisTurn?, enteredThisTurn?, defendedApproach?}.
// Position: {locale, approach?}; no approach means in reserve.
// face is secret to the opponent: a browser shows `visibleFace(state, unit, viewerPlayerId)`; the server keeps it in state.
import { assertExists } from './legality.js'

export function samePosition(a, b) {
  return a !== undefined && b !== undefined && a.locale === b.locale && a.approach === b.approach
}

export function inReserve(position) {
  return position.approach === undefined
}

export function corpsCommanderIds(units) {
  return [...new Set(units.flatMap((unit) => unit.commanderId ?? []))]
}

export function knownFace(unit) {
  return unit.shown ?? unit.face
}

export function faceOf(unit) {
  const face = knownFace(unit)
  assertExists(face, `The face of unit ${unit.id} is not known`)
  return face
}

/** The face a viewer is entitled to: their own blocks, or what the opponent has been shown. A spectator has no playerId. */
export function visibleFace(_state, unit, viewerPlayerId) {
  return unit.playerId === viewerPlayerId ? unit.face : unit.shown
}

export function areTheUnits(unitIds, units) {
  return unitIds.length === units.length && units.every((unit) => unitIds.includes(unit.id))
}

export function standingGroupKey(unit) {
  const position = unit.position
  const where = position ? `${position.locale}:${position.approach ?? 'r'}` : 'off'
  return `${unit.playerId}|${where}|${unit.commanderId ?? ''}`
}

export function isOnMap(piece) {
  return piece.position !== undefined
}

/** A copy of the state as the viewer sees it: the faces and plans they may not see are removed. Browser-side projection, for tests and review. */
export function viewFor(state, viewerPlayerId) {
  const view = structuredClone(state)
  for (const unit of view.units) {
    if (unit.playerId !== viewerPlayerId) {
      delete unit.face
    }
  }
  for (const field of ['attackPlan', 'defensePlan']) {
    const plan = view.attack?.[field]
    if (plan && plan.playerId !== viewerPlayerId) delete view.attack[field]
  }
  return view
}
