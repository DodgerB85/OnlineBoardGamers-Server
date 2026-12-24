import * as rf from "./DDLreference.js"
import * as rules from "./DDLrules.js"

export function advanceSetupTurn(state) {
	const next = rules.currentSetupPlayer(state)
	const order = state.gameflow.turnOrder
	const position = order.indexOf(next)
	if (position > 0) state.gameflow.turnOrder = [...order.slice(position), ...order.slice(0, position)]
}

export function removeMissingPlayers(state, missingIndices, reason = "missing", actorSeat = -1) {
	return rules.removeMissingPlayers(state, missingIndices, reason, actorSeat)
}

// Replay calls the same rules as live play. Random choices are recorded outcomes.
export function applyHistoryEntry(state, entry) {
	const [event, actor, , params = []] = entry
	let result
	switch (event) {
		case rf.HIST_NEW_GAME:
			if (params[0] === "gear") result = rules.submitGear(state, actor, params[1])
			else if (params[0] === "planet") result = rules.submitStartingPlanet(state, actor, params[1])
			else if (params[0] === "position") result = rules.chooseAuctionPosition(state, actor, params[1])
			advanceSetupTurn(state)
			break
		case rf.HIST_AUCTION:
			if (params[2] === "tiebreak") {
				state.gameflow.setup.stage = rf.TURN_SETUP_TIEBREAK
				state.gameflow.setup.tiebreakPlayers = [...params[1]]
				state.gameflow.setup.auctionBids = { ...params[0] }
			} else result = rules.resolveAuction(state, params[0], params[1])
			break
		case rf.HIST_ENERGY:
			result = rules.collectEnergy(state, actor, params[0], params[5])
			if (result.ok && params[4]) rules.consumeQueuedCollect(state, actor, params[0])
			break
		case rf.HIST_ACTION_START:
			result = rules.chooseAction(state, actor, params[1])
			break
		case rf.HIST_HIGHWAY:
			result = rules.placeHighway(state, actor, params[0], params[1], params[2])
			break
		case rf.HIST_MOVEMENT:
			if (params[0] === "start") result = rules.startMovement(state, actor)
			else rules.stopMovement(state)
			break
		case rf.HIST_MOVE:
			result = rules.moveToNode(state, actor, params[0])
			break
		case rf.HIST_EXPLORE:
			result = rules.explorePlanet(state, actor, params[0])
			break
		case rf.HIST_PATHWAY:
			result = params.length === 2 ? rules.placePathways(state, actor, ...params) : rules.usePathway(state, actor)
			break
		case rf.HIST_BUILD:
			if (params[0] === "factory") result = rules.buildFactory(state, actor, params[1])
			else if (params[0] === "site") result = rules.buildSite(state, actor, params[2], params[3])
			else result = rules.claimPrivilege(state, actor, params[1], params[2])
			break
		case rf.HIST_TRADE:
			if (params[0] === "mine") result = rules.tradeMine(state, actor)
			else if (params[0] === "factory") result = rules.tradeFactory(state, actor)
			else if (params[0] === "consumer") result = rules.tradeConsumer(state, actor)
			else result = rules.buyGear(state, actor, params[2], params[3])
			break
		case rf.HIST_TRADE_OFFER:
			if (params[0] === "propose") {
				result = rules.proposeTrade(state, actor, params[1], params[2], params[3])
				if (result.ok) result.trade.id = params[4]
			}
			else result = rules.respondTrade(state, params[1], actor, params[0] === "accept")
			break
		case rf.HIST_DISCARD:
			result = params[0] === "cargo" ? rules.discardGood(state, actor, params[1]) : rules.discardEnergy(state, actor, params[1])
			break
		case rf.HIST_END_TURN:
			result = params[0] === "skip" ? rules.skipTurn(state) : rules.finishActionTurn(state)
			break
		case rf.HIST_GAME_END: {
			const reason = typeof params[0] === "string" ? params[0] : typeof params[1] === "string" ? params[1] : undefined
			result = rules.endGame(state, reason)
			break
		}
		case rf.HIST_QUEUE:
			if (params[0] === "add") result = rules.queueCollect(state, actor, params[1])
			else if (params[0] === "remove") result = rules.removeQueuedCollect(state, actor, params[1])
			else result = rules.clearCollectQueue(state, actor)
			break
		case rf.HIST_MISSING: {
			// Old entries stored the indices array directly; new entries carry
			// [indices, reason, actorSeat].
			let indices = params
			let reason = "missing"
			let actorSeat = entry[1] >= 0 ? entry[1] : -1
			if (Array.isArray(params[0])) {
				indices = params[0]
				reason = params[1] || "missing"
				actorSeat = params[2] !== undefined ? params[2] : actorSeat
			}
			result = rules.removeMissingPlayers(state, indices, reason, actorSeat)
			break
		}
		case rf.HIST_REWIND:
			break
		default:
			throw new Error(`Unknown DDL history event: ${event}`)
	}
	if (result && !result.ok) throw new Error(`Cannot replay DDL event ${event}: ${result.message}`)
}
