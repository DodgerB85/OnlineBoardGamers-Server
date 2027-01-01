// A performer is (game, action) => metadata | undefined. It validates, then mutates the Game (a private copy of the state).
// Throw (legal(...)) to refuse; applyAction then returns nothing and the caller's state is untouched.
import { ActionType } from './actions.js'
import { attach } from './attach.js'
import { assertExists, legal } from './legality.js'
import { endRideInReserve, executeMove } from './movement.js'
import { Side } from './pieces.js'
import { deployArmy } from './setup.js'
import { MAX_BID, SideSelection, assignSides, canChooseSide } from './sides.js'
import { MachineState } from './states.js'
import { hideRevealedRide } from './turns.js'
import { faceOf } from './units.js'

const otherPlayerId = (game, playerId) =>
  assertExists(game.players.find((player) => player.playerId !== playerId), 'The other player is missing').playerId

export const performers = {
  [ActionType.PlaceBid](game, { playerId, amount }) {
    const maxBid = game.maxBid ?? MAX_BID
    legal(game.machineState === MachineState.Bidding && game.sideChoice?.mode === SideSelection.Auction, 'There is no morale auction')
    legal(Number.isInteger(amount), 'A bid is a whole number of morale points')
    legal(amount > game.sideChoice.highBid, `A bid must be higher than ${game.sideChoice.highBid}`)
    legal(amount <= maxBid, `A bid can be at most ${maxBid}`)
    game.sideChoice.highBid = amount
    game.sideChoice.highBidderId = playerId
    return { amount }
  },

  [ActionType.PassBid](game) {
    legal(game.machineState === MachineState.Bidding && game.sideChoice?.mode === SideSelection.Auction, 'There is no morale auction')
    return { highBid: game.sideChoice.highBid }
  },

  [ActionType.ChooseSide](game, { playerId, side }) {
    const choice = game.sideChoice
    legal(choice !== undefined, 'No side choice is pending')
    legal(Object.values(Side).includes(side), 'Choose the Allies or the French')
    const bid = choice.mode === SideSelection.Auction ? choice.highBid : 0
    legal(canChooseSide(side, bid, game.handicap), `${side} cannot be chosen at a bid of ${bid}`)
    const opponentId = otherPlayerId(game, playerId)
    assignSides(game, {
      alliedPlayerId: side === Side.Allied ? playerId : opponentId,
      frenchPlayerId: side === Side.French ? playerId : opponentId,
      chosenSide: side,
      bid
    })
    delete game.sideChoice
    game.revealed = true
    return { side, bid }
  },

  [ActionType.DeployArmy](game, { playerId, deployment }) {
    legal(deployment && Array.isArray(deployment.corps), 'A deployment names its corps')
    legal(Array.isArray(deployment.detachments), 'A deployment lists its detachments')
    deployArmy(game, playerId, deployment)
  },

  [ActionType.Move](game, { playerId, order, to }) {
    legal(order && Array.isArray(order.unitIds), 'A move needs an order naming its units')
    legal(to && Number.isInteger(to.locale), 'A move needs a destination')
    const outcome = executeMove(game, playerId, order, to)
    return {
      from: outcome.from,
      revealed: outcome.revealedCavalry ? order.unitIds.map((id) => faceOf(game.unit(id))) : undefined,
      frenchMoraleGain: outcome.frenchMoraleGain > 0 ? outcome.frenchMoraleGain : undefined
    }
  },

  [ActionType.Attach](game, { playerId, commanderId, unitId }) {
    attach(game, playerId, commanderId, unitId)
  },

  [ActionType.EndTurn](game, { playerId }) {
    legal(game.attack === undefined, 'An attack is still being resolved')
    legal(game.turnPlayerId === playerId, 'It is not that player’s turn')
  },

  [ActionType.StayInReserve](game, { playerId }) {
    legal(game.turnPlayerId === playerId, 'It is not that player’s turn')
    return endRideInReserve(game)
  },

  [ActionType.AcknowledgeReveal](game, { playerId }) {
    legal(game.revealedRide !== undefined, 'No cavalry is waiting to be seen')
    legal(game.turnPlayerId === playerId, 'It is not that player’s turn')
    hideRevealedRide(game)
    // Taking it back would only turn the cavalry face-up again.
    game.revealed = true
  }
}
