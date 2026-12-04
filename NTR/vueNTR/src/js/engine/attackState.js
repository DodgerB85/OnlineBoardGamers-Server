// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/attackState.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
import { assertExists } from './legality.js'
import { MachineState } from './states.js'
import { DefenseAwaits } from './attackTypes.js'

export function currentAttack(state) {
  assertExists(state.attack, 'No attack is in progress')
  return state.attack
}

export function isNamedDefender(attack, commanderId) {
  return attack.defendingCommanderIds.includes(commanderId)
}

/** Rule 11: how far the attack procedure has come, read from what has been declared and resolved. */
export function attackStep(attack) {
  if (attack.retreatBeforeCombat) {
    return MachineState.Occupying
  }
  if (attack.feint) {
    return MachineState.ResolvingAttack
  }
  if (attack.defendingUnitIds.length === 0) {
    return MachineState.DefenseResponse
  }
  if (attack.defensePlan !== undefined || attack.awaits === DefenseAwaits.Feint) {
    return MachineState.FeintDecision
  }
  if (attack.awaits === DefenseAwaits.Leaders) {
    return MachineState.DefenseDeclaration
  }
  if (attack.initialResult === undefined) {
    return MachineState.AttackDeclaration
  }
  if (attack.attackerWon === undefined) {
    return MachineState.CounterAttackDecision
  }
  return attack.pending.length > 0 ? MachineState.ResolvingAttack : MachineState.Retreating
}

export function attackLocale(state, attack) {
  return state.map.approach(attack.attackApproach).locale
}

export function defenseLocale(state, attack) {
  return state.map.approach(attack.defenseApproach).locale
}

export function defensePosition(state, attack) {
  return { locale: defenseLocale(state, attack), approach: attack.defenseApproach }
}
