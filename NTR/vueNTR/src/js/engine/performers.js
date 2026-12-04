// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/actions/{deployArmy,move,attach,endTurn,stayInReserve,acknowledgeReveal}.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// A performer is (game, action) => metadata | undefined. It validates, then mutates the Game (a private copy of the state).
// Throw (legal(...)) to refuse; applyAction then returns nothing and the caller's state is untouched.
import { ActionType } from './actions.js'
import { attach } from './attach.js'
import { legal } from './legality.js'
import { endRideInReserve, executeMove } from './movement.js'
import { deployArmy } from './setup.js'
import { hideRevealedRide } from './turns.js'
import { faceOf } from './units.js'

export const performers = {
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
