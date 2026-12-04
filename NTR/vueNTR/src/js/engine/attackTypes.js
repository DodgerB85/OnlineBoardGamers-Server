// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/attack.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Only the enums and the order shapes the movement code needs. The attack chain adds its own data under state.attack.
// MoveOrder: {kind, commanderId?, unitIds, road?: locale[], entryId?, continues?}
// RoadMarch (state.roadMarch): {kind, commanderId?, unitIds, start?, startRoads?, entryId?, path, stopped?}
// RevealedRide (state.revealedRide): {unitIds}
// ThreatOrder, AttackPlan, DefensePlan, Attack (state.attack) and the decisions are documented in the tabletop source.

export const CommandKind = { Corps: 'Corps', Detach: 'Detach', Unit: 'Unit' }

export const DecisionKind = {
  OddLoss: 'OddLoss',
  ExcessLosses: 'ExcessLosses',
  Regroup: 'Regroup',
  Advance: 'Advance'
}

/** Rule 11: whose answer the attack waits for once the defending pieces are named. */
export const DefenseAwaits = {
  /** Step 3: the attacker presses the attack or calls it a feint. */
  Feint: 'Feint',
  /** Step 4: the defender names the leading units, which are then turned face-up. */
  Leaders: 'Leaders'
}

export const MoralePenaltyKind = {
  HeavyCavalryCommitted: 'HeavyCavalryCommitted',
  GuardCommitted: 'GuardCommitted',
  GuardAttackDefeated: 'GuardAttackDefeated'
}

export const ResultTermKind = {
  AttackLeaders: 'AttackLeaders',
  InfantryAgainstBlockers: 'InfantryAgainstBlockers',
  ApproachPenalty: 'ApproachPenalty',
  DefenseLeaders: 'DefenseLeaders',
  GuardAttack: 'GuardAttack',
  ArtilleryLeads: 'ArtilleryLeads',
  CounterAttack: 'CounterAttack'
}
