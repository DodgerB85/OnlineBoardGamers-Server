// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/{actions/{threatenAttack,declareDefense,declareFeint,pressAttack,leadDefense,declareAttack,counterAttack,assignLosses,regroup,advance,retreat,occupy,gameAction}.ts,stateHandlers/attack.ts} @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// The attack chain (rules 11 and 12). Who acts in each state is the handler's actor; see README.md.
import { ActionType } from './actions.js'
import { DecisionKind } from './attackTypes.js'
import { MachineState } from './states.js'
import { endedAttackOf, combatMetadata } from './attackEnd.js'
import { declareAttack, declareFeint } from './attackDeclaration.js'
import { advance, assignExcessLosses, assignOddLoss, forcedAdvance, nextDecision, regroup } from './attackDecisions.js'
import { afterRetreat, counterAttack, counterAttackAccountWith } from './attackResolution.js'
import { currentAttack } from './attackState.js'
import {
  canDefend,
  canPressAttack,
  declareDefense,
  forcedDefendingCommanders,
  forcedDefense,
  leadDefense,
  leaderlessDefenseIsForced,
  mustDefend,
  pressAttack,
  threatenAttack
} from './attackThreat.js'
import { legal } from './legality.js'
import { occupyAfterRetreat } from './occupation.js'
import { executeRetreat } from './retreat.js'
import { stepHandler } from './stepHandler.js'

const isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string')
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isOrders = (value) =>
  Array.isArray(value) && value.length > 0 && value.every((order) => isRecord(order) && isStrings(order.unitIds))

/** Rule 11, step 11 and rule 12: the action that ends an attack keeps the public record of it in its metadata. */
const keepingEndedAttack = (perform) => (game, action) => {
  const fought = game.attack
  const metadata = perform(game, action)
  return fought && !game.attack ? { ...metadata, endedAttack: endedAttackOf(fought, game) } : metadata
}

const performAttackAction = {
  [ActionType.ThreatenAttack](game, { playerId, approach, guardUnitId, plan }) {
    legal(guardUnitId === undefined || typeof guardUnitId === 'string', 'A Guard Attack names a unit')
    threatenAttack(game, playerId, approach, guardUnitId, plan)
  },

  [ActionType.DeclareDefense](game, { unitIds, commanderIds }) {
    legal(isStrings(unitIds), 'A defense names its units')
    legal(commanderIds === undefined || isStrings(commanderIds), 'A defense names its commanders')
    declareDefense(game, unitIds, commanderIds)
  },

  [ActionType.DeclareFeint](game, { orders, end }) {
    legal(isOrders(orders), 'A feint needs a command')
    declareFeint(game, orders, end)
  },

  [ActionType.PressAttack](game) {
    pressAttack(game)
  },

  // Naming is not secret; a block turned face-up is. Once this has shown the attacker a leading unit he could not see,
  // neither it nor his press before it can be taken back.
  [ActionType.LeadDefense](game, { leaderIds }) {
    legal(isStrings(leaderIds), 'Leading units are named in a list')
    const unseen = leaderIds.some((id) => game.findUnit(id)?.shown === undefined)
    leadDefense(game, leaderIds)
    if (unseen) {
      game.revealed = true
    }
  },

  [ActionType.DeclareAttack](game, { orders, wide, leaderIds, targetLeaderId }) {
    legal(isOrders(orders), 'An attack needs a command')
    legal(typeof wide === 'boolean', 'An attack is wide or narrow')
    legal(isStrings(leaderIds), 'Leading units are named in a list')
    const { outcome, initialResult, account } = declareAttack(game, { orders, wide, leaderIds, targetLeaderId })
    return combatMetadata(outcome, initialResult, account)
  },

  [ActionType.CounterAttack](game, { unitIds }) {
    legal(isStrings(unitIds) && unitIds.length <= 2, 'At most two units counter-attack')
    const { initialResult } = currentAttack(game)
    const account = counterAttackAccountWith(unitIds.flatMap((id) => game.findUnit(id) ?? []))
    return combatMetadata(counterAttack(game, unitIds), initialResult, account)
  },

  [ActionType.AssignLosses](game, { playerId, allocation }) {
    legal(
      isRecord(allocation) && Object.values(allocation).every((steps) => Number.isInteger(steps) && steps >= 1),
      'Losses are whole steps'
    )
    if (nextDecision(game)?.kind === DecisionKind.OddLoss) {
      const [unitId, ...rest] = Object.keys(allocation)
      legal(rest.length === 0 && allocation[unitId] === 1, 'An odd loss is one step on one unit')
      return combatMetadata(assignOddLoss(game, playerId, unitId))
    }
    return combatMetadata(assignExcessLosses(game, playerId, allocation))
  },

  [ActionType.Regroup](game, { playerId, keep }) {
    legal(isRecord(keep), 'A regroup names the unit kept with each commander')
    regroup(game, playerId, keep)
  },

  [ActionType.Advance](game, { playerId, unitIds, commanderIds }) {
    advance(game, playerId, unitIds, commanderIds)
  },

  [ActionType.Retreat](game, { losses, destinations, kept }) {
    legal(
      isRecord(losses) && isRecord(destinations) && isRecord(kept),
      'A retreat names its losses, destinations and kept units'
    )
    const attack = currentAttack(game)
    const beforeCombat = attack.attackerWon === undefined
    if (beforeCombat) {
      legal(!mustDefend(game), 'Pieces blocking the approach must defend it')
      attack.retreatBeforeCombat = true
    }
    const fromLocale = game.map.approach(attack.defenseApproach).locale
    const outcome = executeRetreat(game, { losses, destinations, kept })
    afterRetreat(game, outcome.demoralized)
    return { losses: outcome.losses, penalties: outcome.penalties, fromLocale, beforeCombat, demoralized: outcome.demoralized }
  },

  [ActionType.Occupy](game, { orders, artilleryStays }) {
    legal(isOrders(orders), 'An occupation needs a command')
    occupyAfterRetreat(game, orders, artilleryStays === true)
  }
}

/** ActionType -> (game, action) => metadata | undefined, like performers.js. */
export const attackPerformers = Object.fromEntries(
  Object.entries(performAttackAction).map(([type, perform]) => [type, keepingEndedAttack(perform)])
)

const attacker = (game) => currentAttack(game).attackerId
const defender = (game) => currentAttack(game).defenderId

const DECISION_ACTIONS = {
  [DecisionKind.OddLoss]: ActionType.AssignLosses,
  [DecisionKind.ExcessLosses]: ActionType.AssignLosses,
  [DecisionKind.Regroup]: ActionType.Regroup,
  [DecisionKind.Advance]: ActionType.Advance
}

/** MachineState -> handler, in the shape documented at the top of stateHandlers.js. */
export const attackHandlers = {
  // Rule 11, step 2: pieces blocking the defense approach all defend and cannot retreat, so the defender has nothing to decide and is not asked.
  [MachineState.DefenseResponse]: stepHandler({
    actions: [
      { type: ActionType.DeclareDefense, allowed: canDefend },
      { type: ActionType.Retreat, allowed: (game) => !mustDefend(game) }
    ],
    actor: defender,
    forcedAction(game) {
      const unitIds = forcedDefense(game)
      return (
        unitIds && {
          type: ActionType.DeclareDefense,
          playerId: defender(game),
          unitIds,
          commanderIds: forcedDefendingCommanders(game)
        }
      )
    }
  }),

  [MachineState.FeintDecision]: stepHandler({
    actions: [{ type: ActionType.DeclareFeint }, { type: ActionType.PressAttack, allowed: canPressAttack }],
    actor: attacker
  }),

  [MachineState.DefenseDeclaration]: stepHandler({
    actions: [{ type: ActionType.LeadDefense }],
    actor: defender,
    forcedAction: (game) =>
      leaderlessDefenseIsForced(game) ? { type: ActionType.LeadDefense, playerId: defender(game), leaderIds: [] } : undefined
  }),

  [MachineState.AttackDeclaration]: stepHandler({ actions: [{ type: ActionType.DeclareAttack }], actor: attacker }),

  [MachineState.CounterAttackDecision]: stepHandler({ actions: [{ type: ActionType.CounterAttack }], actor: defender }),

  [MachineState.ResolvingAttack]: stepHandler({
    actions: Object.values(DecisionKind).map((kind) => ({
      type: DECISION_ACTIONS[kind],
      allowed: (game) => nextDecision(game)?.kind === kind
    })),
    actor: (game) => nextDecision(game).playerId,
    forcedAction(game) {
      const forced = forcedAdvance(game)
      return forced && { type: ActionType.Advance, ...forced }
    }
  }),

  [MachineState.Retreating]: stepHandler({ actions: [{ type: ActionType.Retreat }], actor: defender }),

  [MachineState.Occupying]: stepHandler({ actions: [{ type: ActionType.Occupy }], actor: attacker })
}
