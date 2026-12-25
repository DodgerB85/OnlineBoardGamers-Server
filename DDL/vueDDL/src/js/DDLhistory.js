import * as rf from "./DDLreference.js"
import * as rules from "./DDLrules.js"
import * as codec from "./DDLcodec.js"

export function advanceSetupTurn(state) {
	const next = rules.currentSetupPlayer(state)
	const order = state.gameflow.turnOrder
	const position = order.indexOf(next)
	if (position > 0) state.gameflow.turnOrder = [...order.slice(position), ...order.slice(0, position)]
}

export function removeMissingPlayers(state, missingIndices, reason = "missing", actorSeat = -1) {
	return rules.removeMissingPlayers(state, missingIndices, reason, actorSeat)
}

function bidsFromArray(values, players) {
	const bids = {}
	for (let index = 0; index < (players || 0); index++) bids[index] = Number(values?.[index] ?? 0)
	return bids
}

// Replay calls the same rules as live play. Random choices are recorded outcomes.
export function applyHistoryEntry(state, entry) {
	const [event, actor, , params = []] = entry
	let result
	const action = rf.actionTypeByCode(event) ? codec.expandHistoryAction(event, Array.isArray(params[0]) ? params[0] : null) : null
	if (action) {
		switch (action.type) {
			case rf.ActionType.SETUP_GEAR:
				result = rules.submitGear(state, actor, action.gear)
				advanceSetupTurn(state)
				break
			case rf.ActionType.SETUP_PLANET:
				result = rules.submitStartingPlanet(state, actor, action.planet)
				advanceSetupTurn(state)
				break
			case rf.ActionType.SETUP_POSITION:
				result = rules.chooseAuctionPosition(state, actor, action.position)
				advanceSetupTurn(state)
				break
			case rf.ActionType.COLLECT_ENERGY:
				result = rules.collectEnergy(state, actor, action.colour, action.reuseHighwayNode ?? null)
				if (result.ok && action.fromQueue) rules.consumeQueuedCollect(state, actor, action.colour)
				break
			case rf.ActionType.ACTION_START:
				result = rules.chooseAction(state, actor, action.reuseHighwayNode ?? null)
				break
			case rf.ActionType.PLACE_HIGHWAY:
				result = rules.placeHighway(state, actor, action.node, action.free, action.reuseHighwayNode ?? null)
				break
			case rf.ActionType.MOVE:
				result = rules.moveToNode(state, actor, action.node)
				break
			case rf.ActionType.EXPLORE:
				result = rules.explorePlanet(state, actor, action.column)
				break
			case rf.ActionType.PLACE_PATHWAYS:
				result = rules.placePathways(state, actor, action.pathways[0], action.pathways[1])
				break
			case rf.ActionType.USE_PATHWAY:
				result = rules.usePathway(state, actor)
				break
			case rf.ActionType.BUILD_FACTORY:
				result = rules.buildFactory(state, actor, action.factory)
				break
			case rf.ActionType.BUILD_SITE:
				result = rules.buildSite(state, actor, action.randomGood, action.gearSlot)
				break
			case rf.ActionType.CLAIM_PRIVILEGE:
				result = rules.claimPrivilege(state, actor, action.kind, action.sourcePlanet !== null && action.sourceKind !== null ? { planetId: action.sourcePlanet, kind: action.sourceKind } : null)
				break
			case rf.ActionType.TRADE_MINE:
				result = rules.tradeMine(state, actor)
				break
			case rf.ActionType.TRADE_FACTORY:
				result = rules.tradeFactory(state, actor)
				break
			case rf.ActionType.TRADE_CONSUMER:
				result = rules.tradeConsumer(state, actor)
				break
			case rf.ActionType.BUY_GEAR:
				result = rules.buyGear(state, actor, action.gearSlot, action.randomGood)
				break
			case rf.ActionType.PROPOSE_TRADE:
				result = rules.proposeTrade(state, actor, action.to, action.give, action.receive)
				if (result.ok) result.trade.id = action.tradeId
				break
			case rf.ActionType.ACCEPT_TRADE:
			case rf.ActionType.DECLINE_TRADE:
				result = rules.respondTrade(state, action.tradeId, actor, action.type === rf.ActionType.ACCEPT_TRADE)
				break
			case rf.ActionType.DISCARD_CARGO:
				result = rules.discardGood(state, actor, action.good)
				break
			case rf.ActionType.DISCARD_ENERGY:
				result = rules.discardEnergy(state, actor, action.colour)
				break
			case rf.ActionType.START_MOVEMENT:
				result = rules.startMovement(state, actor)
				break
			case rf.ActionType.STOP_MOVEMENT:
				rules.stopMovement(state)
				break
			case rf.ActionType.QUEUE_ADD:
				result = rules.queueCollect(state, actor, action.colour)
				break
			case rf.ActionType.QUEUE_REMOVE:
				result = rules.removeQueuedCollect(state, actor, action.index)
				break
			case rf.ActionType.QUEUE_CLEAR:
				rules.clearCollectQueue(state, actor)
				break
			default:
				throw new Error(`Unknown DDL action type: ${action.type}`)
		}
	} else {
		switch (event) {
			case rf.HIST_NEW_GAME:
			case rf.HIST_REWIND:
				break
			case rf.HIST_END_TURN:
				result = rules.finishActionTurn(state)
				break
			case rf.HIST_SKIP_TURN:
				result = rules.skipTurn(state)
				break
			case rf.HIST_AUCTION: {
				const mode = Number(params[0]) || 0
				const bids = bidsFromArray(params[1], state.players.length)
				if (mode === 1) {
					state.gameflow.setup.stage = rf.TURN_SETUP_TIEBREAK
					state.gameflow.setup.tiebreakPlayers = [...(params[2] || [])]
					state.gameflow.setup.auctionBids = { ...bids }
				} else result = rules.resolveAuction(state, bids, params[2] || [])
				break
			}
			case rf.HIST_GAME_END: {
				const reason = params[0] !== undefined ? rf.END_REASON_VALUES[params[0]] : undefined
				result = rules.endGame(state, reason)
				break
			}
			case rf.HIST_MISSING: {
				const indices = Array.isArray(params[0]) ? params[0] : []
				const reason = rf.MISSING_REASON_VALUES[params[1]] || "missing"
				const actorSeat = params[2] !== undefined ? params[2] : -1
				result = rules.removeMissingPlayers(state, indices, reason, actorSeat)
				break
			}
			default:
				throw new Error(`Unknown DDL history event: ${event}`)
		}
	}
	if (result && !result.ok) throw new Error(`Cannot replay DDL event ${event}: ${result.message}`)
}
