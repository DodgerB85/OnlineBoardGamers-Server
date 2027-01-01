// Test harness. BattleGame (src/testing/battles.ts) is in battles.js.
import { AUSTERLITZ } from './austerlitz.js'
import { Side, UnitType, opposingSide } from './pieces.js'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'
import { Game } from './gameState.js'
import { facesOfArmy } from './armyDisplay.js'
import { viewFor } from './units.js'
import { applyActionDetailed, createGame, validActionTypes } from './index.js'
import { suggestedDeployment } from './suggestedDeployment.js'
import { assertExists } from './legality.js'

const MASTER_SEED = '0123456789abcdef0123456789abcdef'

export class TestGame {
  /** config: {scenario?, santon?, sideSelection?}. Players are p0 and p1. */
  constructor(config = {}, masterSeed = MASTER_SEED) {
    this.state = createGame({
      scenario: config.scenario,
      playerIds: ['p0', 'p1'],
      seed: masterSeed,
      santon: config.santon,
      sideSelection: config.sideSelection,
      handicap: config.handicap,
      teamSize: config.teamSize,
      teamRules: config.teamRules
    })
    this.actionNumber = 0
  }

  get hydrated() {
    return new Game(this.state)
  }

  /** The position as the player of that side is shown it. */
  seenBy(side) {
    return new Game(viewFor(this.state, this.playerOf(side)))
  }

  get canonical() {
    return this.state
  }

  playerOf(side) {
    return this.hydrated.playerOf(side).playerId
  }

  get activePlayerId() {
    const [playerId] = this.state.activePlayerIds
    return assertExists(playerId, 'Expected an acting player')
  }

  validActionTypes(playerId) {
    return validActionTypes(this.state, playerId)
  }

  act(type, playerId, payload = {}) {
    return this.play({ id: `action-${this.actionNumber++}`, playerId, type, ...payload })
  }

  play(action) {
    const result = applyActionDetailed(this.state, action)
    this.state = result.state
    return result.actions
  }

  outcome(type, playerId, payload = {}) {
    const [action] = this.act(type, playerId, payload)
    return action.metadata
  }

  arrange(edit) {
    const hydrated = this.hydrated
    edit(hydrated)
    this.state = hydrated.dehydrate()
  }

  deploy(side, adjust) {
    const deployment = suggestedDeployment(this.hydrated, side)
    adjust?.(deployment)
    return this.act(ActionType.DeployArmy, this.playerOf(side), { deployment })
  }

  deployBoth() {
    this.deploy(Side.Allied)
    this.deploy(Side.French)
    if (this.state.machineState !== MachineState.Commanding) {
      throw new Error(`Expected play to begin, but the game is in ${this.state.machineState}`)
    }
  }
}

// placement: {id, side, face, locale, facing?, commanderId?}
export function arrangeBattlefield(game, placements) {
  game.arrange((state) => {
    const positionOf = (placement) => ({
      locale: placement.locale,
      approach: placement.facing === undefined ? undefined : state.map.approachBetween(placement.locale, placement.facing).id
    })
    state.units = placements.map((placement) => ({
      id: placement.id,
      playerId: state.playerOf(placement.side).playerId,
      face: { ...placement.face },
      commanderId: placement.commanderId,
      position: positionOf(placement)
    }))
    for (const player of state.players) {
      player.armyDisplay = facesOfArmy(state.units, player.playerId)
    }
    for (const commander of state.commanders) {
      const lead = placements.find((placement) => placement.commanderId === commander.id)
      commander.position = lead ? positionOf(lead) : undefined
      commander.eliminated = lead ? undefined : true
    }
  })
}

function battleIn(turn, placements, config) {
  const game = new TestGame(config)
  game.deployBoth()
  if (turn === Side.French) {
    game.act(ActionType.EndTurn, game.playerOf(Side.Allied))
  }
  arrangeBattlefield(game, placements)
  return game
}

export function alliedTurn(placements, config = {}) {
  return battleIn(Side.Allied, placements, config)
}

export function frenchTurn(placements, config = {}) {
  return battleIn(Side.French, placements, config)
}

export function passTurns(game, turns) {
  for (let turn = 0; turn < turns; turn++) {
    if (game.state.machineState === MachineState.RideRevealed) {
      game.act(ActionType.AcknowledgeReveal, game.activePlayerId)
    }
    game.act(ActionType.EndTurn, game.activePlayerId)
  }
}

export function playOut(game) {
  while (game.state.machineState !== MachineState.EndOfGame) {
    passTurns(game, 1)
  }
}

/** Rule 11, step 2: the defender names these units to defend. Pieces blocking the approach are named for it, so then this only checks them. */
export function defendWith(game, defenderId, unitIds) {
  if (game.state.machineState === MachineState.DefenseResponse) {
    game.act(ActionType.DeclareDefense, defenderId, { unitIds })
    return
  }
  const standing = game.state.attack?.defendingUnitIds ?? []
  if (standing.length !== unitIds.length || !unitIds.every((id) => standing.includes(id))) {
    throw new Error(`Expected ${unitIds.join()} to defend, not ${standing.join()}`)
  }
}

/**
 * Rule 11, steps 1 to 6: a threat the defender stands against and the attacker presses home.
 * plan: {attacker: Side, from, into, guardUnitId?, defenders, defenseLeaders, orders, wide?, leaders, target?}
 */
export function assault(game, plan) {
  const attacker = game.playerOf(plan.attacker)
  const approach = AUSTERLITZ.approachBetween(plan.from, plan.into).id
  game.act(ActionType.ThreatenAttack, attacker, plan.guardUnitId === undefined ? { approach } : { approach, guardUnitId: plan.guardUnitId })
  const defender = game.playerOf(opposingSide(plan.attacker))
  defendWith(game, defender, plan.defenders)
  if (game.state.machineState === MachineState.FeintDecision) {
    game.act(ActionType.PressAttack, attacker)
  }
  game.act(ActionType.LeadDefense, defender, { leaderIds: plan.defenseLeaders })
  const declaration = { orders: plan.orders, wide: plan.wide ?? false, leaderIds: plan.leaders }
  return game.outcome(
    ActionType.DeclareAttack,
    attacker,
    plan.target === undefined ? declaration : { ...declaration, targetLeaderId: plan.target }
  )
}

export const infantry = (strength) => ({ type: UnitType.Infantry, strength })
export const cavalry = (strength) => ({ type: UnitType.Cavalry, strength })
export const artillery = () => ({ type: UnitType.Artillery, strength: 1 })
export const guard = () => ({ type: UnitType.Infantry, strength: 3, guard: true })
