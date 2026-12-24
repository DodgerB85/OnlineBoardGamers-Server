/**
 * Turn / phase control. The controller applies rules mutations, records
 * history, opens the relevant modal and saves once per completed action.
 */

import * as rf from "./DDLreference.js"
import * as rules from "./DDLrules.js"
import * as model from "./DDLmodel.js"
import * as IO from "../backend/DDL_IO.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import i18n from "../i18n.js"

const t = i18n.global.t

const TRADE_OFFER_CODES = [rf.actionCode(rf.ActionType.PROPOSE_TRADE), rf.actionCode(rf.ActionType.ACCEPT_TRADE), rf.actionCode(rf.ActionType.DECLINE_TRADE)]

export function currentPlayerIndex() {
	const store = useModelStore()
	return store.gameflow.turnOrder.length > 0 ? store.gameflow.turnOrder[0] : -1
}

// A practice game lets one browser drive every seat, so the acting player is
// whoever's turn it is; otherwise it is the viewer's own seat.
export function actingPlayerIndex() {
	const personal = usePersonalStore()
	return personal.trainingGame ? currentPlayerIndex() : personal.pov
}

export function currentPlayerObj() {
	const store = useModelStore()
	const idx = currentPlayerIndex()
	return store.players[idx] || null
}

export function isMyTurn() {
	const personal = usePersonalStore()
	return personal.canPlay() && currentPlayerIndex() === actingPlayerIndex()
}

export function isSimulPhase() {
	const store = useModelStore()
	return store.gameflow.phase === rf.PHASE_SETUP && store.gameflow.setup.auction
}

export function startPlayerTurn() {
	const personal = usePersonalStore()
	const store = useModelStore()
	personal.haltPlay = false
	const previousAction = store.context.action
	const highwayCostsEnergy = store.context.highwayCostsEnergy
	const freeHighwaysFinished = store.context.freeHighwaysFinished
	store.resetContext()
	if (personal.pov === -99 || personal.pov === -9) return
	if (store.viewSettings.showReplay) return

	if (store.gameflow.phase === rf.PHASE_SETUP) {
		if (store.gameflow.setup.auction && !store.gameflow.setup.auctionResolved) {
			store.viewSettings.showAuction = true
			if (!personal.trainingGame) {
				const round = store.gameflow.setup.stage === rf.TURN_SETUP_TIEBREAK ? 2 : 1
				const tiedNames = store.gameflow.setup.tiebreakPlayers.map((index) => store.players[index].name)
				IO.getBids(round, tiedNames).then((data) => handleAuctionBids(data, round))
			}
		} else if (store.gameflow.setup.stage === rf.TURN_SETUP_GEAR) {
			store.viewSettings.showGearPicker = true
		}
		return
	}

	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		personal.pendingAction = null
		store.viewSettings.showDiscardCargo = false
		store.viewSettings.showDiscardEnergy = false
		return
	}
	const acting = personal.trainingGame || personal.pov === store.gameflow.turnOrder[0]
	if (!acting) {
		personal.myTradeOffers = store.board.trades.filter((t) => t.status === "pending" && t.to === personal.pov)
		return
	}
	if (store.gameflow.pendingExplore) return
	// Keep the active decision across saves: movement without steps would
	// otherwise fall back to the free-highway stage and hide the move targets.
	const inActionTurn = store.gameflow.turnType === rf.TURN_ACTION
	if (inActionTurn) {
		store.context.freeHighwaysFinished = freeHighwaysFinished
		if (store.gameflow.movement.remaining > 0) store.context.action = rf.ACT_MOVE
		else if ([rf.ACT_PATHWAY, rf.ACT_BUILD, rf.ACT_TRADE].includes(previousAction)) {
			store.context.action = previousAction
			store.context.highwayCostsEnergy = highwayCostsEnergy
		} else if (previousAction === rf.ACT_PLACE_HIGHWAYS && highwayCostsEnergy) {
			store.context.action = rf.ACT_PLACE_HIGHWAYS
			store.context.highwayCostsEnergy = true
		} else if (store.gameflow.freeHighwaysLeft > 0 && !freeHighwaysFinished) {
			store.context.action = rf.ACT_PLACE_HIGHWAYS
		}
	}
	if (personal.myTradeOffers.length === 0) personal.myTradeOffers = store.board.trades.filter((t) => t.status === "pending" && t.to === personal.pov)
	maybeRunCollectQueue()
}

export async function submitGear(gearKeys) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const actor = rules.currentSetupPlayer(model.stateFromStore())
	const result = model.submitGear(actor, gearKeys)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	store.viewSettings.showGearPicker = false
	model.advanceSetupTurn(model.stateFromStore())
	model.addHistory(rf.actionCode(rf.ActionType.SETUP_GEAR), actor, 0, model.actionHistoryParams({ type: rf.ActionType.SETUP_GEAR, gear: gearKeys }))
	await IO.saveGame(true)
	return true
}

export async function submitStartingPlanet(planetId) {
	const store = useModelStore()
	const actor = rules.currentSetupPlayer(model.stateFromStore())
	const result = model.submitStartingPlanet(actor, planetId)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.advanceSetupTurn(model.stateFromStore())
	model.addHistory(rf.actionCode(rf.ActionType.SETUP_PLANET), actor, 0, model.actionHistoryParams({ type: rf.ActionType.SETUP_PLANET, planet: planetId }))
	await IO.saveGame(true)
	return true
}

export async function chooseAuctionPosition(position) {
	const store = useModelStore()
	if (!isMyTurn()) return false
	const actor = rules.currentSetupPlayer(model.stateFromStore())
	const result = rules.chooseAuctionPosition(model.stateFromStore(), actor, position)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.advanceSetupTurn(model.stateFromStore())
	model.addHistory(rf.actionCode(rf.ActionType.SETUP_POSITION), actor, 0, model.actionHistoryParams({ type: rf.ActionType.SETUP_POSITION, position }))
	await IO.saveGame(true)
	return true
}

// Auction ----------------------------------------------------------------

export async function submitAuctionBid(bid) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!personal.canBid()) return false
	const round = store.gameflow.setup.stage === rf.TURN_SETUP_TIEBREAK ? 2 : 1
	const tiedNames = (store.gameflow.setup.tiebreakPlayers || []).map((idx) => store.players[idx].name)
	const result = await IO.saveBid(bid, round, tiedNames)
	if (!result || !result.ok) {
		store.gameMessages.actionError = (result && result.error) || t("errors.couldNotSaveBid")
		return false
	}
	personal.auctionSubmitted = true
	personal.auctionBid = Number(bid)
	return true
}

export async function pollAuction() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.pov < 0 || store.viewSettings.showReplay) return
	await IO.checkForLatestData()
	if (store.gameflow.phase !== rf.PHASE_SETUP || store.gameflow.setup.auctionResolved) return
	const round = store.gameflow.setup.stage === rf.TURN_SETUP_TIEBREAK ? 2 : 1
	const tiedNames = (store.gameflow.setup.tiebreakPlayers || []).map((idx) => store.players[idx].name)
	const data = await IO.getBids(round, tiedNames)
	await handleAuctionBids(data, round)
}

async function handleAuctionBids(data, round = 1) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!data || !data.ready) return
	const bids = data.bids || {}
	// The first seat still playing commits the shared result; the others poll for that save.
	const commitsResult = personal.trainingGame || personal.pov === store.gameflow.fullTurnOrder[0]
	const byIndex = {}
	for (let i = 0; i < store.players.length; i++) {
		byIndex[i] = Number(bids[store.players[i].name] !== undefined ? bids[store.players[i].name] : 0)
	}
	if (round === 1) {
		const order = rules.auctionOrder(byIndex, store.gameflow.fullTurnOrder)
		const groups = {}
		for (const idx of order) {
			const bid = byIndex[idx] || 0
			if (!groups[bid]) groups[bid] = []
			groups[bid].push(idx)
		}
		const tied = []
		for (const key of Object.keys(groups)) if (groups[key].length > 1) tied.push(...groups[key])
		if (tied.length > 0 && personal.trainingGame === false) {
			if (!commitsResult) return
			const registered = await IO.openAuctionTiebreak(tied.map((index) => store.players[index].name))
			if (!registered.ok) {
				store.gameMessages.actionError = registered.error
				return
			}
			store.gameflow.setup.stage = rf.TURN_SETUP_TIEBREAK
			store.gameflow.setup.tiebreakPlayers = tied
			store.gameflow.setup.auctionBids = { ...byIndex }
			model.addHistory(rf.HIST_AUCTION, -1, 0, [1, store.players.map((_, index) => Number(byIndex[index] ?? 0)), [...tied]])
			personal.auctionSubmitted = false
			store.viewSettings.showAuction = true
			await IO.saveGame(true)
			return
		}
		if (!commitsResult) return
		model.resolveAuction(byIndex, order)
		store.gameflow.setup.auctionResolved = true
		store.viewSettings.showAuction = false
		store.viewSettings.showGearPicker = false
		await IO.saveGame(true)
		return
	}

	if (!commitsResult) return

	// Round 2: tied players' new bids determine their order only inside their
	// original tie group; they do not jump past players who bid higher first.
	const finalBids = { ...(store.gameflow.setup.auctionBids || {}) }
	const tieBids = {}
	for (const idx of store.gameflow.setup.tiebreakPlayers || []) {
		tieBids[idx] = Number(bids[store.players[idx].name] || 0)
		finalBids[idx] = tieBids[idx]
	}
	const firstOrder = rules.auctionOrder(store.gameflow.setup.auctionBids || {}, store.gameflow.fullTurnOrder)
	const order = rules.orderWithTiebreak(firstOrder, store.gameflow.setup.auctionBids || {}, tieBids)
	model.resolveAuction(finalBids, order)
	store.gameflow.setup.auctionResolved = true
	store.viewSettings.showAuction = false
	store.viewSettings.showGearPicker = false
	await IO.saveGame(true)
}

// Click-first local helpers -------------------------------------------------
function clearActionContext(store) {
	store.context.action = rf.ACT_NONE
	store.context.panel = null
	store.context.selectedPlanet = -1
	store.context.selectedBuildKind = ""
	store.context.selectedFactoryId = -1
	store.context.selectedGearSlot = -1
	store.context.selectedRandomGood = -1
}

export function openTradeWith(playerIndex) {
	const store = useModelStore()
	if (!isMyTurn()) return false
	if (store.gameflow.phase !== rf.PHASE_MAIN || store.gameflow.turnType !== rf.TURN_ACTION || store.gameflow.pendingExplore) return false
	const from = actingPlayerIndex()
	const me = store.players[from]
	const other = store.players[playerIndex]
	if (!me || !other || from === playerIndex) return false
	if (!me.ship.node || me.ship.node !== other.ship.node || !rf.planetByNode(me.ship.node)) return false
	store.context.selectedTradePlayer = playerIndex
	store.context.selectedGive.splice(0)
	store.context.selectedReceive.splice(0)
	store.viewSettings.showTrade = true
	return true
}

export function setPendingAction(action) {
	usePersonalStore().pendingAction = action
}

export function clearPendingAction() {
	usePersonalStore().pendingAction = null
}

export async function resumePendingAction() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay) {
		personal.pendingAction = null
		return false
	}
	const pending = personal.pendingAction
	if (!pending) return false
	if (store.viewSettings.showDiscardCargo || store.viewSettings.showDiscardEnergy) return false
	personal.pendingAction = null
	if (pending.type === "endActionTurn") return endActionTurn()
	if (pending.type === "startMovement") return startMovement()
	if (pending.type === "usePathway") return usePathway()
	if (pending.type === "moveToTarget") return moveToTarget(...(pending.args || [pending.nodeId]))
	if (pending.type === "moveTo") return moveTo(...(pending.args || [pending.nodeId]))
	return false
}

// Main turn ---------------------------------------------------------------

// Undo --------------------------------------------------------------------
// Undo stops at the current decision's opening, including trade handoffs.
function inCurrentActionTurn(index, turn, actor) {
	const flow = model.getHistoryState(index)?.gameflow
	return flow && flow.turn === turn && flow.turnType === rf.TURN_ACTION && flow.turnOrder[0] === actor
}

function actionTurnStartIndex() {
	const store = useModelStore()
	const turn = store.gameflow.turn
	const actor = store.gameflow.turnOrder[0]
	for (let i = store.history.length - 1; i >= 0; i--) {
		if (!inCurrentActionTurn(i, turn, actor)) return i + 1
		if (TRADE_OFFER_CODES.includes(store.history[i][0]) || [rf.HIST_REWIND, rf.HIST_MISSING].includes(store.history[i][0])) return i
	}
	return 0
}

export function actionStepsTaken() {
	const store = useModelStore()
	if (store.gameflow.turnType !== rf.TURN_ACTION) return 0
	return Math.max(0, store.history.length - 1 - actionTurnStartIndex())
}

function canStepBack() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay || !personal.canPlay()) return false
	if (store.gameflow.turnType !== rf.TURN_ACTION) return false
	if (!isMyTurn()) return false
	return actionStepsTaken() > 0
}

export function canUndoAction() {
	return canStepBack()
}

export function canRedoAction() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay || !personal.canPlay()) return false
	if (store.gameflow.turnType !== rf.TURN_ACTION) return false
	const entry = personal.redoStack[personal.redoStack.length - 1]
	return !!entry && entry.turn === store.gameflow.turn && entry.actor === store.gameflow.turnOrder[0]
}

export function canResetActionTurn() {
	return canStepBack()
}

function rememberForRedo(entry) {
	const store = useModelStore()
	usePersonalStore().redoStack.push({
		state: model.getHistoryState(store.history.length - 1),
		entry,
		turn: store.gameflow.turn,
		actor: store.gameflow.turnOrder[0],
	})
}

export async function undoActionStep() {
	const store = useModelStore()
	if (!canStepBack()) return false
	const last = store.history.length - 1
	rememberForRedo(store.history[last])
	model.applySnapshot(model.getHistoryState(last - 1))
	store.history.splice(last, 1)
	store.gameMessages.successText = t("messages.actionUndone")
	await IO.saveGame(false)
	return true
}

export async function redoActionStep() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!canRedoAction()) {
		personal.redoStack.splice(0)
		return false
	}
	const step = personal.redoStack.pop()
	store.history.push(step.entry)
	model.applySnapshot(step.state)
	await IO.saveGame(false)
	return true
}

// Back to the moment the turn started, cube already on the turn track: a clean
// board, so a plan can be tried out and dropped.
export async function resetActionTurn() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!canStepBack()) return false
	const start = actionTurnStartIndex()
	const opening = model.getHistoryState(start)
	store.history.splice(start + 1)
	model.applySnapshot(opening)
	personal.redoStack.splice(0)
	store.gameMessages.successText = t("messages.actionTurnReset")
	await IO.saveGame(false)
	return true
}

// Collect-energy pre-orders ------------------------------------------------
// The queue is stored per player in gameData and collected one marker per turn
// by that player's own client, so the choice of colour is still made one turn
// at a time and the limited stock order is unchanged.

export async function queueCollect(colour) {
	const store = useModelStore()
	const result = rules.queueCollect(model.stateFromStore(), actingPlayerIndex(), colour)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	usePersonalStore().collectQueueTouched = Date.now()
	model.addHistory(rf.actionCode(rf.ActionType.QUEUE_ADD), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.QUEUE_ADD, colour }))
	await IO.saveGame(false)
	return true
}

export async function unqueueCollect(index) {
	const store = useModelStore()
	const result = rules.removeQueuedCollect(model.stateFromStore(), actingPlayerIndex(), index)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	usePersonalStore().collectQueueTouched = Date.now()
	model.addHistory(rf.actionCode(rf.ActionType.QUEUE_REMOVE), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.QUEUE_REMOVE, index }))
	await IO.saveGame(false)
	return true
}

export async function clearCollectQueue() {
	rules.clearCollectQueue(model.stateFromStore(), actingPlayerIndex())
	usePersonalStore().collectQueueTouched = Date.now()
	model.addHistory(rf.actionCode(rf.ActionType.QUEUE_CLEAR), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.QUEUE_CLEAR }))
	await IO.saveGame(false)
	return true
}

// One queued collect per turn, and only while this player's own client is on a
// collect turn. A shortage stops here: the free action turn is played by hand.
// Editing the queue holds the collector back for a moment so the player can
// finish choosing before their turn is taken.
const QUEUE_HOLD_MS = 8000
let collectTimer = null

export function maybeRunCollectQueue() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (collectTimer || store.viewSettings.showReplay) return
	if (!personal.canPlay() || !isMyTurn()) return
	if (store.gameflow.phase !== rf.PHASE_MAIN || store.gameflow.turnType !== rf.TURN_CHOOSE) return
	const actor = actingPlayerIndex()
	if (rules.collectQueue(store.players[actor]).length === 0) return
	if (Date.now() - personal.collectQueueTouched < QUEUE_HOLD_MS) return
	const turn = store.gameflow.turn
	collectTimer = setTimeout(() => {
		collectTimer = null
		if (store.viewSettings.showReplay || !personal.canPlay() || !isMyTurn()) return
		if (store.gameflow.phase !== rf.PHASE_MAIN || store.gameflow.turnType !== rf.TURN_CHOOSE || store.gameflow.turn !== turn || currentPlayerIndex() !== actor) return
		if (Date.now() - personal.collectQueueTouched < QUEUE_HOLD_MS) return
		const queue = rules.collectQueue(store.players[actor])
		if (queue.length > 0) collectEnergy(queue[0], { fromQueue: true })
	}, 1200)
}

export async function collectEnergy(colour, options = {}) {
	const store = useModelStore()
	const actor = actingPlayerIndex()
	const result = rules.collectEnergy(model.stateFromStore(), actor, colour, options.reuseHighwayNode)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	if (options.fromQueue) rules.consumeQueuedCollect(model.stateFromStore(), actor, colour)
	model.addHistory(rf.actionCode(rf.ActionType.COLLECT_ENERGY), actor, 0, model.actionHistoryParams({ type: rf.ActionType.COLLECT_ENERGY, colour, count: result.produced, shortage: result.virtual > 0, gains: result.gains, fromQueue: options.fromQueue === true, reuseHighwayNode: options.reuseHighwayNode || null }))
	const energyKeys = ["movement", "build", "trade"]
	const collected = result.gains.map((n, i) => (n ? n + " " + t("energy." + energyKeys[i]) : "")).filter(Boolean).join(", ")
	if (options.fromQueue) {
		store.gameMessages.successText = t("energy.collectedPreOrder", { colour: t("energy." + energyKeys[colour]) })
		if (result.virtual) store.gameMessages.successText += " " + result.message
	} else {
		store.gameMessages.successText = result.virtual ? result.message : t("energy.collectedGains", { gains: collected })
	}
	await IO.saveGame(true)
	return true
}

export async function chooseAction(reuseHighwayNode = null) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.chooseAction(model.stateFromStore(), actingPlayerIndex(), reuseHighwayNode)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.ACTION_START), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.ACTION_START, turn: store.gameflow.turn, reuseHighwayNode: reuseHighwayNode || null }))
	store.context.freeHighwaysFinished = false
	store.context.highwayCostsEnergy = false
	store.context.panel = null
	store.context.selectedPlanet = -1
	store.context.action = store.gameflow.freeHighwaysLeft > 0 ? rf.ACT_PLACE_HIGHWAYS : rf.ACT_NONE
	await IO.saveGame(true)
	return true
}

export async function placeHighway(nodeId, free = true, reuseHighwayNode = null) {
	const store = useModelStore()
	const result = rules.placeHighway(model.stateFromStore(), actingPlayerIndex(), nodeId, free, reuseHighwayNode)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.PLACE_HIGHWAY), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.PLACE_HIGHWAY, node: nodeId, free, reuseHighwayNode: reuseHighwayNode || null }))
	store.context.highlightNodes.splice(0)
	store.gameMessages.successText = t("messages.highwayPlaced")
	const actor = store.players[actingPlayerIndex()]
	const yellowLeft = actor ? actor.energy[rf.YELLOW_ENERGY] + actor.virtual[rf.YELLOW_ENERGY] : 0
	if (free) {
		if (store.gameflow.freeHighwaysLeft > 0) {
			store.context.action = rf.ACT_PLACE_HIGHWAYS
			store.context.highwayCostsEnergy = false
		} else {
			store.context.action = rf.ACT_NONE
			store.context.highwayCostsEnergy = false
		}
	} else if (yellowLeft > 0) {
		store.context.action = rf.ACT_PLACE_HIGHWAYS
		store.context.highwayCostsEnergy = true
	} else {
		store.context.action = rf.ACT_NONE
		store.context.highwayCostsEnergy = false
	}
	await IO.saveGame(true)
	return true
}

export async function startMovement() {
	const store = useModelStore()
	const result = rules.startMovement(model.stateFromStore(), actingPlayerIndex())
	if (!result.ok) {
		if (result.needsCargoDiscard) {
			setPendingAction({ type: "startMovement" })
			store.viewSettings.showDiscardCargo = true
			return false
		}
		store.gameMessages.actionError = result.message
		return false
	}
	store.context.action = rf.ACT_MOVE
	store.context.panel = null
	store.gameMessages.successText = t("messages.movement", { steps: result.remaining })
	model.addHistory(rf.actionCode(rf.ActionType.START_MOVEMENT), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.START_MOVEMENT }))
	await IO.saveGame(true)
	return true
}

export async function stopMovement() {
	if (!isMyTurn()) return false
	const store = useModelStore()
	rules.stopMovement(model.stateFromStore())
	model.addHistory(rf.actionCode(rf.ActionType.STOP_MOVEMENT), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.STOP_MOVEMENT }))
	store.context.action = rf.ACT_NONE
	store.context.panel = null
	await IO.saveGame(true)
}

export async function moveTo(nodeId) {
	const store = useModelStore()
	const from = currentPlayerObj().ship.node
	const result = rules.moveToNode(model.stateFromStore(), actingPlayerIndex(), nodeId)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.MOVE), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.MOVE, node: nodeId, path: result.path, from }))
	store.context.highlightNodes.splice(0)
	store.context.action = store.gameflow.movement.remaining === 0 ? rf.ACT_NONE : rf.ACT_MOVE
	await IO.saveGame(true)
	return true
}

// One click on a reachable dot/planet starts movement if needed and moves in
// a single validated step/save. Both history rows replay on their own.
export async function moveToTarget(nodeId) {
	const store = useModelStore()
	if (store.viewSettings.showReplay) return false
	const actor = actingPlayerIndex()
	const freeHighwaysFinished = store.context.freeHighwaysFinished
	const state = model.stateFromStore()
	const working = rules.clone({ players: state.players, board: state.board, gameflow: state.gameflow })
	const from = working.players[actor]?.ship?.node
	if (!from) {
		store.gameMessages.actionError = t("errors.planetRequired")
		return false
	}
	let started = null
	if (working.gameflow.movement.remaining <= 0) {
		const start = rules.startMovement(working, actor)
		if (!start.ok) {
			if (start.needsCargoDiscard) {
				setPendingAction({ type: "moveToTarget", args: [nodeId] })
				store.viewSettings.showDiscardCargo = true
				return false
			}
			store.gameMessages.actionError = start.message
			return false
		}
		started = start
	}
	const result = rules.moveToNode(working, actor, nodeId)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	// Record history against the pre-move live state before committing the clone.
	if (started) model.addHistory(rf.actionCode(rf.ActionType.START_MOVEMENT), actor, 0, model.actionHistoryParams({ type: rf.ActionType.START_MOVEMENT }))
	model.addHistory(rf.actionCode(rf.ActionType.MOVE), actor, 0, model.actionHistoryParams({ type: rf.ActionType.MOVE, node: nodeId, path: result.path, from }))
	model.applySnapshot({ players: working.players, board: working.board, gameflow: working.gameflow })
	store.context.highlightNodes.splice(0)
	store.context.freeHighwaysFinished = freeHighwaysFinished
	store.context.action = working.gameflow.movement.remaining > 0 && !working.gameflow.pendingExplore ? rf.ACT_MOVE : rf.ACT_NONE
	store.context.panel = null
	store.context.selectedPlanet = -1
	store.gameMessages.successText = ""
	await IO.saveGame(true)
	return true
}

export async function explore(column) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const planetId = store.gameflow.pendingExplore?.planetId
	const result = rules.explorePlanet(model.stateFromStore(), actingPlayerIndex(), column)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.EXPLORE), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.EXPLORE, column, planet: planetId, tile: rules.planetState(store, planetId).site.tileId }))
	store.gameMessages.successText = t("messages.planetExplored")
	await IO.saveGame(true)
	return true
}

export async function placePathways(inPlanetId, outPlanetId) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.placePathways(model.stateFromStore(), actingPlayerIndex(), inPlanetId, outPlanetId)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.PLACE_PATHWAYS), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.PLACE_PATHWAYS, pathways: [inPlanetId, outPlanetId] }))
	store.viewSettings.showInfo = false
	store.context.action = rf.ACT_NONE
	store.context.panel = null
	store.context.selectedPathwayIn = -1
	store.context.selectedPathwayOut = -1
	await IO.saveGame(true)
	return true
}

export async function usePathway() {
	const store = useModelStore()
	const result = rules.usePathway(model.stateFromStore(), actingPlayerIndex())
	if (!result.ok) {
		if (result.needsCargoDiscard) {
			setPendingAction({ type: "usePathway" })
			store.viewSettings.showDiscardCargo = true
			return false
		}
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.USE_PATHWAY), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.USE_PATHWAY }))
	clearActionContext(store)
	await IO.saveGame(true)
	return true
}

export async function buildFactory(factoryTypeId) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.buildFactory(model.stateFromStore(), actingPlayerIndex(), factoryTypeId)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.BUILD_FACTORY), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.BUILD_FACTORY, factory: factoryTypeId, points: result.points }))
	store.gameMessages.successText = t("messages.factoryBuilt", { points: result.points })
	clearActionContext(store)
	await IO.saveGame(true)
	return true
}

export async function buildSite(randomGoodId, gearSlotIndex = -1) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.buildSite(model.stateFromStore(), actingPlayerIndex(), randomGoodId, gearSlotIndex)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.BUILD_SITE), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.BUILD_SITE, points: result.points, randomGood: randomGoodId, gearSlot: gearSlotIndex }))
	store.gameMessages.successText = result.points ? t("messages.siteBuiltPoints", { points: result.points }) : t("messages.siteBuilt")
	if (result.gear) store.gameMessages.successText += " " + t("messages.gearInstalled")
	clearActionContext(store)
	await IO.saveGame(true)
	return true
}

export async function claimPrivilege(kind, source = null) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.claimPrivilege(model.stateFromStore(), actingPlayerIndex(), kind, source)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.CLAIM_PRIVILEGE), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.CLAIM_PRIVILEGE, kind, sourcePlanet: source ? source.planetId : null, sourceKind: source ? source.kind : null }))
	store.gameMessages.successText = t("messages.privilegeClaimed")
	store.context.action = rf.ACT_NONE
	store.context.panel = null
	await IO.saveGame(true)
	return true
}

export async function tradeMine() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.tradeMine(model.stateFromStore(), actingPlayerIndex())
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.TRADE_MINE), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.TRADE_MINE, good: result.good }))
	clearActionContext(store)
	await IO.saveGame(true)
	return true
}

export async function tradeFactory() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.tradeFactory(model.stateFromStore(), actingPlayerIndex())
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.TRADE_FACTORY), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.TRADE_FACTORY, good: result.good }))
	clearActionContext(store)
	await IO.saveGame(true)
	return true
}

export async function tradeConsumer() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.tradeConsumer(model.stateFromStore(), actingPlayerIndex())
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.TRADE_CONSUMER), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.TRADE_CONSUMER, points: result.points }))
	store.gameMessages.successText = t("messages.goodsSold", { points: result.points })
	clearActionContext(store)
	await IO.saveGame(true)
	return true
}

export async function buyGear(slotIndex, randomGoodId) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.buyGear(model.stateFromStore(), actingPlayerIndex(), slotIndex, randomGoodId)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.BUY_GEAR), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.BUY_GEAR, gear: result.gear, gearSlot: slotIndex, randomGood: randomGoodId }))
	store.gameMessages.successText = t("messages.gearInstalled")
	clearActionContext(store)
	await IO.saveGame(true)
	return true
}

export async function proposeTrade(toIndex, give, receive) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.proposeTrade(model.stateFromStore(), actingPlayerIndex(), toIndex, give, receive)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.PROPOSE_TRADE), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.PROPOSE_TRADE, to: toIndex, give, receive, tradeId: result.trade.id }))
	store.viewSettings.showTrade = false
	store.context.selectedTradePlayer = -1
	await IO.saveGame(true)
	return true
}

export async function respondTrade(tradeId, accept) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay) return false
	// A practice game drives every seat, so the offer itself names the answerer.
	const trade = store.board.trades.find((t) => t.id === tradeId)
	const responder = personal.trainingGame && trade ? trade.to : actingPlayerIndex()
	const result = rules.respondTrade(model.stateFromStore(), tradeId, responder, accept)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(accept ? rf.ActionType.ACCEPT_TRADE : rf.ActionType.DECLINE_TRADE), responder, 0, model.actionHistoryParams({ type: accept ? rf.ActionType.ACCEPT_TRADE : rf.ActionType.DECLINE_TRADE, tradeId }))
	personal.myTradeOffers = store.board.trades.filter((t) => t.status === "pending" && t.to === actingPlayerIndex())
	await IO.saveGame(true, { noNotify: true })
	return true
}

export async function discardCargo(goodId) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.discardGood(model.stateFromStore(), actingPlayerIndex(), goodId)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.DISCARD_CARGO), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.DISCARD_CARGO, good: goodId }))
	await IO.saveGame(true)
	return true
}

export async function discardEnergy(colour) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const result = rules.discardEnergy(model.stateFromStore(), actingPlayerIndex(), colour)
	if (!result.ok) {
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.actionCode(rf.ActionType.DISCARD_ENERGY), actingPlayerIndex(), 0, model.actionHistoryParams({ type: rf.ActionType.DISCARD_ENERGY, colour }))
	await IO.saveGame(true)
	return true
}

export async function endActionTurn() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const actor = actingPlayerIndex()
	const endingTurn = store.gameflow.turn
	const result = rules.finishActionTurn(model.stateFromStore())
	if (!result.ok) {
		if (result.needsEnergyDiscard) {
			setPendingAction({ type: "endActionTurn" })
			store.viewSettings.showDiscardEnergy = true
			return false
		}
		if (result.needsCargoDiscard) {
			setPendingAction({ type: "endActionTurn" })
			store.viewSettings.showDiscardCargo = true
			return false
		}
		store.gameMessages.actionError = result.message
		return false
	}
	model.addHistory(rf.HIST_END_TURN, actor, 0)
	if (result.gameOver) model.addHistory(rf.HIST_GAME_END, -1, 0, [Math.max(0, rf.END_REASON_VALUES.indexOf(result.endReason || "actionTrack"))])
	personal.pendingAction = null
	clearActionContext(store)
	store.viewSettings.showDiscardCargo = false
	store.viewSettings.showDiscardEnergy = false
	await IO.saveGame(!result.gameOver)
	if (result.gameOver) personal.finishedGame = true
	return true
}

export async function skipMissingPlayerTurn() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay) return false
	const currentIdx = currentPlayerIndex()
	const current = currentPlayerObj()
	if (!current) return false
	personal.removeCurrentFlexTime = true
	personal.removeCurrentFlexTimeName = current.name
	const result = rules.skipTurn(model.stateFromStore())
	model.addHistory(rf.HIST_SKIP_TURN, currentIdx, 0)
	if (result.gameOver) model.addHistory(rf.HIST_GAME_END, -1, 0, [Math.max(0, rf.END_REASON_VALUES.indexOf(result.endReason || "actionTrack"))])
	await IO.saveGame(!result.gameOver)
	if (result.gameOver) personal.finishedGame = true
	personal.removeCurrentFlexTime = false
	personal.removeCurrentFlexTimeName = ""
	return true
}

export async function gameOverNow() {
	const store = useModelStore()
	if (!window.confirm(t("confirm.endGameNow"))) return false
	const result = rules.endGame(model.stateFromStore(), "admin")
	model.addHistory(rf.HIST_GAME_END, -1, 0, [rf.END_REASON_VALUES.indexOf("admin")])
	clearActionContext(store)
	await IO.saveGame(false)
	return true
}

export function setupPlayer() {
	const store = useModelStore()
	return rules.currentSetupPlayer(model.stateFromStore()) >= 0 ? store.players[rules.currentSetupPlayer(model.stateFromStore())] : currentPlayerObj()
}
