// Full rule 19 team command: seniority sub-turns, own-corps commands and closest-commander independent commands.
import { AUSTERLITZ } from './austerlitz.js'
import { commandersOf, Side } from './pieces.js'
import { legal } from './legality.js'

export const TeamRules = { Shared: 'shared', Full: 'full' }

/** Build the team metadata used by full rule 19; seniority follows seat order within each team. */
export function buildTeamPlay(teamSize) {
  const members = {
    [Side.Allied]: Array.from({ length: teamSize }, (_, index) => index),
    [Side.French]: Array.from({ length: teamSize }, (_, index) => teamSize + index)
  }
  const assignments = {}
  for (const side of [Side.Allied, Side.French]) {
    commandersOf(side).forEach((commander, index) => {
      assignments[commander.id] = members[side][index % teamSize]
    })
  }
  return { rules: TeamRules.Full, members, assignments, activeSeat: 0 }
}

export function isFullTeam(state) {
  return state?.teamRules === TeamRules.Full && (state?.teamSize ?? 1) > 1 && state?.teamPlay !== undefined
}

export function setSeniorTeamSeat(state, playerId) {
  if (!isFullTeam(state)) return
  const side = state.players.find((player) => player.playerId === playerId)?.side
  if (side) state.teamPlay.activeSeat = state.teamPlay.members[side][0]
}

/** Advance to the next senior teammate; returns false when the last member has ended the team turn. */
export function advanceTeamSeat(state) {
  if (!isFullTeam(state)) return false
  const side = state.players.find((player) => player.playerId === state.turnPlayerId)?.side
  if (!side) return false
  const members = state.teamPlay.members[side]
  const index = members.indexOf(state.teamPlay.activeSeat)
  if (index >= 0 && index < members.length - 1) {
    state.teamPlay.activeSeat = members[index + 1]
    return true
  }
  return false
}

function sideOfCanonical(state, playerId) {
  return state.players.find((player) => player.playerId === playerId)?.side
}

function ownersOfDefenders(state, attack, defenderSide) {
  const owners = []
  const team = state.teamPlay
  for (const commanderId of attack.defendingCommanderIds ?? []) {
    if (team.assignments[commanderId] !== undefined) owners.push(team.assignments[commanderId])
  }
  for (const unitId of attack.defendingUnitIds ?? []) {
    const unit = state.units.find((candidate) => candidate.id === unitId)
    if (unit?.commanderId !== undefined && team.assignments[unit.commanderId] !== undefined) {
      owners.push(team.assignments[unit.commanderId])
    }
  }
  return owners
}

function nearestDefenderOwner(state, attack, defenderSide) {
  const locale = AUSTERLITZ.approach(attack.defenseApproach).locale
  let best
  for (const commander of state.commanders) {
    if (!commander.position || commander.eliminated) continue
    if (sideOfCanonical(state, commander.playerId) !== defenderSide) continue
    const owner = state.teamPlay.assignments[commander.id]
    if (owner === undefined) continue
    const distance = AUSTERLITZ.distance(commander.position.locale, locale)
    if (distance === undefined) continue
    if (!best || distance < best.distance || (distance === best.distance && owner < best.owner)) {
      best = { distance, owner }
    }
  }
  return best?.owner
}

/** The single teammate whose seat may act now in full rule 19. */
export function activeTeamSeat(state) {
  if (!isFullTeam(state)) return undefined
  const team = state.teamPlay
  const machine = state.machineState
  if (machine === 'AlliedSetup') return team.members[Side.Allied][0]
  if (machine === 'FrenchSetup') return team.members[Side.French][0]
  if (state.attack && state.activePlayerIds?.length) {
    const activeSide = sideOfCanonical(state, state.activePlayerIds[0])
    const attack = state.attack
    const attackerSide = sideOfCanonical(state, attack.attackerId)
    const defenderSide = sideOfCanonical(state, attack.defenderId)
    if (activeSide === defenderSide) {
      if (machine === 'DefenseResponse') {
        const nearest = nearestDefenderOwner(state, attack, defenderSide)
        if (nearest !== undefined) return nearest
      } else {
        const owners = ownersOfDefenders(state, attack, defenderSide)
        if (owners.length > 0) return Math.min(...owners)
      }
      return team.members[defenderSide][0]
    }
    if (activeSide === attackerSide) {
      if (attack.attackerSeat !== undefined) return attack.attackerSeat
      return team.activeSeat ?? team.members[attackerSide][0]
    }
  }
  return team.activeSeat ?? team.members[Side.Allied][0]
}

function closestCommanderOwner(state, side, locale) {
  const team = state.teamPlay
  let best
  for (const commander of state.commanders) {
    if (!commander.position || commander.eliminated) continue
    if (sideOfCanonical(state, commander.playerId) !== side) continue
    const owner = team.assignments[commander.id]
    if (owner === undefined) continue
    const distance = AUSTERLITZ.distance(commander.position.locale, locale)
    if (distance === undefined) continue
    if (!best || distance < best.distance || (distance === best.distance && owner < best.owner)) {
      best = { distance, owner }
    }
  }
  return best?.owner
}

/** Whether this seat may give a commander's corps orders in full rule 19. */
export function canSeatCommandCommander(state, seat, commanderId) {
  if (!isFullTeam(state) || seat === undefined) return true
  return state.teamPlay.assignments[commanderId] === Number(seat)
}

/** Whether this seat may give a detached unit its independent order in full rule 19. */
export function canSeatCommandUnit(state, seat, unit) {
  if (!isFullTeam(state) || seat === undefined) return true
  if (!unit?.position) return true
  const side = sideOfCanonical(state, unit.playerId)
  if (!side) return false
  const owner = closestCommanderOwner(state, side, unit.position.locale)
  return owner === undefined || owner === Number(seat)
}

export function assertTeamOrder(state, seat, order) {
  if (!isFullTeam(state) || order === undefined || seat === undefined) return
  if (order.commanderId !== undefined) {
    legal(state.teamPlay.assignments[order.commanderId] === seat, 'That commander belongs to another teammate')
    return
  }
  if (order.kind !== 'Unit') return
  const unit = state.units.find((candidate) => candidate.id === order.unitIds?.[0])
  if (!unit?.position) return
  const owner = closestCommanderOwner(state, sideOfCanonical(state, unit.playerId), unit.position.locale)
  if (owner !== undefined) {
    legal(owner === seat, 'Only the player with the closest commander may command that unit')
  }
}

/** Refuse actions from the wrong teammate and orders over another teammate's corps in full rule 19. */
export function assertTeamAction(state, action) {
  if (!isFullTeam(state) || action.seat === undefined) return
  const seat = Number(action.seat)
  legal(seat === activeTeamSeat(state), 'It is another teammate’s turn')
  if (action.type === 'Move') {
    assertTeamOrder(state, seat, action.order)
  } else if (action.type === 'Attach') {
    legal(state.teamPlay.assignments[action.commanderId] === seat, 'That commander belongs to another teammate')
  } else if (action.type === 'ThreatenAttack') {
    assertTeamOrder(state, seat, action.plan)
  } else if (['DeclareFeint', 'DeclareAttack', 'Occupy'].includes(action.type)) {
    for (const order of action.orders ?? []) assertTeamOrder(state, seat, order)
  }
}
