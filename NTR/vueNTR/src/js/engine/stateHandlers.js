// A handler is {actor(game) -> playerId, actions: [{type, allowed?(game, playerId)}], enter?(game), forcedAction?(game), onAction?(game, action) -> MachineState}.
// enter runs on every arrival (also back into the same state), before the actor is marked active.
// forcedAction, if it returns {type, ...payload}, is applied at once as a System action by the same player's authority.
import { ActionType } from './actions.js'
import { Side } from './pieces.js'
import { MAX_BID, SideSelection } from './sides.js'
import { MachineState } from './states.js'
import { canAttachAUnit } from './attach.js'
import { attackHandlers } from './attack.js'
import { playMachineState, stepHandler } from './stepHandler.js'
import { VictoryKind } from './gameState.js'
import { canCommandAMove } from './orders.js'
import { beginRound, finishTurn } from './turns.js'
import { declareVictory, marginalVictor } from './victory.js'
import { advanceTeamSeat } from './teamRules.js'

const turnPlayer = (game) => game.turnPlayerId
const sideChooser = (game) => game.sideChoice.actorId
const otherPlayer = (game, playerId) => game.players.find((player) => player.playerId !== playerId).playerId

const setupHandler = (side, next) =>
  stepHandler({
    actions: [{ type: ActionType.DeployArmy }],
    actor: (game) => game.playerOf(side).playerId,
    onAction: () => next
  })

export const stateHandlers = {
  [MachineState.Bidding]: stepHandler({
    actions: [{ type: ActionType.PlaceBid, allowed: (game) => game.sideChoice.highBid < (game.maxBid ?? MAX_BID) }, { type: ActionType.PassBid }],
    actor: sideChooser,
    onAction(game, action) {
      game.sideChoice.actorId = otherPlayer(game, game.sideChoice.actorId)
      return action.type === ActionType.PassBid ? MachineState.ChoosingSide : MachineState.Bidding
    }
  }),

  [MachineState.ChoosingSide]: stepHandler({
    actions: [{ type: ActionType.ChooseSide, allowed: (game) => game.sideChoice.mode !== SideSelection.Auction || game.sideChoice.highBid <= (game.maxBid ?? MAX_BID) }],
    actor: sideChooser,
    onAction: () => MachineState.AlliedSetup
  }),

  [MachineState.AlliedSetup]: setupHandler(Side.Allied, MachineState.FrenchSetup),
  [MachineState.FrenchSetup]: setupHandler(Side.French, MachineState.Commanding),

  [MachineState.Commanding]: stepHandler({
    actions: [
      { type: ActionType.Move, allowed: canCommandAMove },
      { type: ActionType.Attach, allowed: canAttachAUnit },
      { type: ActionType.ThreatenAttack, allowed: (game) => !game.currentRound.night },
      { type: ActionType.EndTurn }
    ],
    actor: turnPlayer,
    // The first arrival starts the first round.
    enter(game) {
      if (!game.roundInProgress) {
        beginRound(game)
      }
    },
    onAction(game, action) {
      if (action.type !== ActionType.EndTurn) {
        return playMachineState(game)
      }
      // Full rule 19: each teammate takes a sub-turn in seniority order before the side's turn ends.
      if (advanceTeamSeat(game)) {
        return MachineState.Commanding
      }
      if (finishTurn(game)) {
        return game.revealedRide ? MachineState.RideRevealed : MachineState.Commanding
      }
      declareVictory(game, marginalVictor(game), VictoryKind.Marginal)
      game.revealed = true
      return MachineState.EndOfGame
    }
  }),

  // Rule 11: a turn opens on the enemy cavalry still riding when the last one ended, until its player has seen it.
  [MachineState.RideRevealed]: stepHandler({
    actions: [{ type: ActionType.AcknowledgeReveal }],
    actor: turnPlayer,
    onAction: () => MachineState.Commanding
  }),

  // Rule 10: cavalry that can ride no farther ends its move in reserve or blocking an approach its road crosses, before any other command.
  [MachineState.EndingRide]: stepHandler({
    actions: [{ type: ActionType.Move }, { type: ActionType.StayInReserve }],
    actor: turnPlayer
  }),

  [MachineState.EndOfGame]: {
    actions: [],
    actor: () => undefined,
    enter(game) {
      game.activePlayerIds = []
    },
    onAction() {
      throw Error('The game is over')
    }
  },

  ...attackHandlers
}

export function validActionsForPlayer(game, playerId) {
  const handler = stateHandlers[game.machineState]
  if (playerId !== handler.actor(game)) {
    return []
  }
  return handler.actions.filter((candidate) => candidate.allowed?.(game, playerId) ?? true).map((candidate) => candidate.type)
}
