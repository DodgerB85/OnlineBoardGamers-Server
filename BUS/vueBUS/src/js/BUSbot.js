import * as model from "./BUSmodel.js"
import * as controller from "./BUScontroller.js"
import * as IO from "../backend/BUS_IO"
import * as rf from "../js/BUSreference.js"

import { useModelStore } from "../stores/BUSstore.js"
import { usePersonalStore } from "../stores/BUSpersonal.js"

export function actionAnyBotMooves() {
	const store = useModelStore()

	if (store.gameflow.gameEnded > 0) return
	while (store.gameflow.turnOrder.length > 0 && controller.currentPlayerObj().displayName === rf.BOT_NAME) {
		if (store.gameflow.phase === rf.PHASE_ALTER_TIME) controller.advanceTimeAutomatically()
		store.gameflow.turnOrder.shift()
	}

	if (store.gameflow.turnOrder.length === 0) controller.endCurrentPhase()
	controller.startPlayerTurn()
}

/**================================================================================================ */

export async function actionPlayerKickout() {
	const personal = usePersonalStore()
	if (personal.kickoutRequired === 2) {
		// Ask the server first: 3p+ games need a majority vote to kick,
		// so this may only record a vote rather than actually kick.
		// A confirmed kick is actioned locally inside saveGameDataAfterKickout -
		// it has to happen before that function saves, so the kicked player is
		// already out of the turn order and the save names the real next player.
		await IO.saveGameDataAfterKickout()
	}
}

export function actionResign() {
	const personal = usePersonalStore()
	removePlayer(personal.pov)
	IO.saveGame(true)
}

export function removePlayer(playerIndex) {
	const store = useModelStore()
	model.replaceWithBot(store.players[playerIndex])

	if (model.isLastPlayerStanding()) model.endGame(4)
}
