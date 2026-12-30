import * as model from "./BUSmodel.js"
import * as controller from "./BUScontroller.js"
import * as funcs from "../js/BUSfuncs.js"
import * as pitts from "./BUSpitts.js"
import * as rf from "./BUSreference.js"

import i18n from "../i18n"

import { useModelStore } from "../stores/BUSstore.js"
import { usePersonalStore } from "../stores/BUSpersonal.js"

export function goToReplayStep(step) {
	const store = useModelStore()

	store.replayStep = step
	performStep(0)
}

export function closeReplay() {
	const store = useModelStore()
	store.clearHistoryHelpers()
	store.topMenuViews.showReplay = false
	store.topMenuViews.generatingReplay = false
	store.topMenuViews.replayProgress = 0
	store.replayData.splice(0)
	store.replayStep = 0
}

export function exitReplay() {
	const store = useModelStore()
	closeReplay()
	funcs.importBUSmodel(store.endReplayResetData, false, true)
}

export function performStep(amount) {
	const store = useModelStore()

	store.clearHistoryHelpers()
	if (amount === -99) store.replayStep = 0
	if (amount === -9) store.replayStep -= 5
	if (amount === -1) store.replayStep--
	if (amount === 1) store.replayStep++
	if (amount === 9) store.replayStep += 5
	if (amount === 99) store.replayStep = store.replayData.length - 1

	if (store.replayStep < 0) store.replayStep = 0
	if (store.replayStep > store.replayData.length - 1) store.replayStep = store.replayData.length - 1

	// replayStep+1: snapshot k is the state after history[0..k], so only count
	// that prefix when rebuilding buses/timeStones/etc from the embedded history
	funcs.importBUSmodel(store.replayData[store.replayStep], false, false, store.replayStep + 1, true)

	const currentEntry = store.history[store.replayStep]
	if (currentEntry) setupHistoryHighlight(currentEntry[0], currentEntry[3])
}

export function setupHistoryHighlight(action, entry3) {
	const store = useModelStore()

	store.clearHistoryHelpers()
	if (!entry3) return

	if (action === rf.HIST_ADD_BLDG) store.historyHelpers.buildingsToHighlight = [...entry3]
	else if (action === rf.HIST_ADD_LINE) store.historyHelpers.linesToHighlight = [...entry3]
	else if (action === rf.HIST_ADD_PAX) {
		const junctions = []
		for (let i = 0; i < entry3.length; i++) {
			if (Array.isArray(entry3[i])) junctions.push(entry3[i][0])
			else if (entry3[i] !== -1) junctions.push(entry3[i])
		}
		store.historyHelpers.junctionsToHighlight = [...new Set(junctions)]
	}
	else if (action === rf.HIST_VROM) {
		let junctions = []
		let buildings = []

		for (let i = 0; i < entry3.length; i++) {
			if (entry3[i].length > 1) {
				junctions.push(entry3[i][0])
				// Splotter Designer move [origin, junction, destination, designerIdx] - highlight the destination junction
				if (entry3[i].length > 3) junctions.push(entry3[i][1])
				else buildings.push([-1, entry3[i][1], entry3[i][2]])
			}
		}
		store.historyHelpers.buildingsToHighlight = [...buildings]
		store.historyHelpers.junctionsToHighlight = [...junctions]
	}
}

function resetDataForReplay() {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.replayData.splice(0)

	for (let i = 0; i < store.players.length; i++) {
		store.players[i].score = 0.5 // Start at ZERO POINT FIVE
		store.players[i].maxScore = 0.5
		store.players[i].remainingActions = 20 // Start with 20
		store.players[i].timeStones = 0
		store.players[i].buses = 1 // Total of 5, start with 1
		store.players[i].endJunctions.splice(0)
		store.players[i].endLines.splice(0)
		store.players[i].playerJunctions.splice(0)
		if (!personal.trainingGame) store.players[i].displayName = store.players[i].name
	}
	for (let i = 0; i < store.junctions.length; i++) {
		for (let j = 0; j < store.junctions[i].length; j++) {
			if (personal.selectedBoard === rf.BOARD_PITTS) {
				store.junctions[i][j] = rf.initialJunctionsStateArrayPitts[i][j]
			} else {
				store.junctions[i][j] = rf.initialJunctionsStateArray[i][j]
			}
		}
	}
	store.desiredBuilding = rf.BLDG_HOME
	store.remainingTimeStones = 5
	if (store.players.length === 3) store.remainingTimeStones--
	store.remainingPassengers = 11

	for (let i = 0; i < store.lines.length; i++) store.lines[i].splice(0)
	store.jeroenStatus = rf.DESIGNER_NOT_ARRIVED
	store.jorisStatus = rf.DESIGNER_NOT_ARRIVED
	store.bridges.splice(0)
	store.remainingBridgeMarkers = 5
	// actionAreaData
	for (let i = 0; i < store.actionAreaData.length; i++) {
		for (let j = 0; j < store.actionAreaData[i].length; j++) {
			store.actionAreaData[i][j] = -1
		}
	}
	store.gameflow.turn = 0
	store.gameflow.phase = rf.PHASE_SETUP_BLDGS
	store.gameflow.turnOrder.splice(0)
	store.gameflow.fullTurnOrder.splice(0)
	for (let i = 0; i < store.players.length; i++) {
		store.gameflow.turnOrder.push(i)
		store.gameflow.fullTurnOrder.push(i)
	}
	store.gameflow.gameEnded = 0

	store.resetVarsOnTurnEnd()
	store.clearHistoryHelpers()
}

const NOTHING = 0
const PUSH_SHIFT = 1
const SHIFT = 2

// Each history entry is added at the end of a turn, so the previous turn is only ended once the next entry is replayed.
// This returns how the previous turn needs to be ended
function turnEndToPerform(historyIndex) {
	const store = useModelStore()
	const [type, playerIndex] = store.history[historyIndex]
	const previousEntry = store.history
		.slice(0, historyIndex)
		.filter((entry) => entry[0] !== rf.HIST_REWIND)
		.pop()

	// First turn of the game
	if (!previousEntry) return NOTHING
	// No one had a turn to create these entries
	if (type === rf.HIST_ADD_BUS) return NOTHING
	if ((type === rf.HIST_ALTER_TIME || type === rf.HIST_STARTING_PLAYER) && playerIndex === -1) return NOTHING

	// Choosing an action rotates the turn order, unless the player passed or left the game
	if (store.gameflow.phase === rf.PHASE_CHOOSE_ACTIONS) {
		if (previousEntry[0] === rf.HIST_NEW_TURN) return NOTHING
		if (previousEntry[0] === rf.HIST_CHOOSE_ACTION && previousEntry[3][0] < 10) return PUSH_SHIFT
	}
	return SHIFT
}

// Kicked out players, and players with no actions left to choose, get skipped without a history entry
function skipTurnsWithoutHistory(historyIndex) {
	const store = useModelStore()
	const [type, playerIndex] = store.history[historyIndex]
	const isChoosingActions = store.gameflow.phase === rf.PHASE_CHOOSE_ACTIONS

	while (store.gameflow.turnOrder.length > 0) {
		const nextPlayer = store.gameflow.turnOrder[0]
		const hasHistory = nextPlayer === playerIndex && type === controller.PHASE_HISTORY_TYPES[store.gameflow.phase]
		const isBot = store.players[nextPlayer].displayName === rf.BOT_NAME
		const hasNoActions = isChoosingActions && store.players[nextPlayer].remainingActions === 0
		if (hasHistory || !(isBot || hasNoActions)) return
		store.gameflow.turnOrder.shift()
	}
}

function performReplayEndTurn(historyIndex) {
	const store = useModelStore()

	const turnEnd = turnEndToPerform(historyIndex)
	if (turnEnd === PUSH_SHIFT) store.gameflow.turnOrder.push(store.gameflow.turnOrder[0])
	if (turnEnd !== NOTHING) store.gameflow.turnOrder.shift()
	skipTurnsWithoutHistory(historyIndex)
	if (turnEnd === NOTHING) return

	// Move on to the next phase where someone has a turn, like endCurrentPhase() does during play
	while (store.gameflow.turnOrder.length === 0 && store.gameflow.phase < rf.PHASE_CHANGE_START_PLAYER) {
		// Skip phases that no one has chosen
		do {
			store.gameflow.phase++
		} while (controller.canSkipPhase())

		if (store.gameflow.phase === rf.PHASE_SETUP_LINES) controller.setSetupLinesTurnOrder()
		else if ([rf.PHASE_LINE_EXPANSION, rf.PHASE_ADD_PAX, rf.PHASE_ADD_BLDGS].includes(store.gameflow.phase)) controller.setPhaseTurnOrder()
		else if (store.gameflow.phase === rf.PHASE_ALTER_TIME && store.actionAreaData[4][0] !== -1) {
			store.gameflow.turnOrder = [controller.getPlayerIndexFromColour(store.actionAreaData[4][0])]
		} else if (store.gameflow.phase === rf.PHASE_VROM) {
			model.moveAllPassengersOntoCorrectBuilding(store.desiredBuilding)
			controller.setPhaseTurnOrder()
		}
		skipTurnsWithoutHistory(historyIndex)
	}
}

function replayAddLine(historyIndex, playerIndex, entry3) {
	performReplayEndTurn(historyIndex)

	for (const [lineID, , chosenEnd] of entry3) {
		model.addLine_core(playerIndex, lineID)
		// Older games didn't save which end was chosen
		if (chosenEnd !== undefined) model.setLoopEnd(playerIndex, lineID, chosenEnd)
	}
}

function replayAddBuilding(historyIndex, _playerIndex, entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	for (let i = 0; i < entry3.length; i++) {
		store.junctions[entry3[i][1]][entry3[i][2]] = entry3[i][0]
	}
}

function replayChooseAction(historyIndex, playerIndex, entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	if (entry3[0] < 10) {
		store.players[playerIndex].remainingActions--
		store.actionAreaData[entry3[0]][entry3[1]] = store.players[playerIndex].colour
	}
}

function replayNewTurn(_historyIndex, _playerIndex, _entry3) {
	const store = useModelStore()

	// Older games could carry on for another turn after they had ended
	if (model.getRoundEndReason() > 0) {
		store.gameflow.phase = rf.PHASE_GAME_OVER
		return
	}

	store.gameflow.turn++
	store.gameflow.phase = rf.PHASE_CHOOSE_ACTIONS
	controller.resetActionSelection()
}

function replayAddBus(historyIndex, playerIndex, entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	if (entry3[1] === undefined || entry3[1] === 1) store.players[playerIndex].buses++
}

function replayAddPax(historyIndex, _playerIndex, entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	for (let i = 0; i < entry3.length; i++) {
		// Designer markers are [junction, designer] arrays - place the designer at that junction
		if (Array.isArray(entry3[i])) {
			if (entry3[i][1] === rf.DESIGNER_JEROEN) store.jeroenStatus = entry3[i][0]
			else if (entry3[i][1] === rf.DESIGNER_JORIS) store.jorisStatus = entry3[i][0]
			continue
		}
		if (entry3[i].length != undefined) alert(i18n.global.t("io.anomalyDetected"))
		if (entry3[i] !== -1) {
			store.junctions[entry3[i]][rf.paxIdx]++
			store.remainingPassengers--
		}
	}
}

function replayAlterTime(historyIndex, playerIndex, entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	// If no player, or not stopping
	if (playerIndex === -1 || entry3[1] === 0) model.advanceTime()
	else if (entry3[1] === 1) {
		store.players[playerIndex].timeStones++
		model.decreaseScore(store.players[playerIndex])
		store.remainingTimeStones--
		// ADD GAME END CHECK
	}
}

function replayVrom(historyIndex, playerIndex, entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	for (let i = 0; i < entry3.length; i++) {
		// Splotter Designer move: [origin, junction, buildingIndex, designerIdx]
		if (entry3[i].length > 3) {
			const designerIdx = entry3[i][3]
			if (entry3[i][2] === rf.VROM_DEST_AIRPORT) {
				if (designerIdx === rf.DESIGNER_JEROEN) store.jeroenStatus = rf.DESIGNER_REMOVED
				else store.jorisStatus = rf.DESIGNER_REMOVED
			} else if (entry3[i][2] < 0) {
				// Parked on the convention-centre spot (attended); returns to the convention junction at round end
				if (designerIdx === rf.DESIGNER_JEROEN) store.jeroenStatus = rf.DESIGNER_ON_BUILDING_FLAG + rf.DESIGNER_CON_FLAG + rf.PITTS_CONVENTION_JUNCTION
				else store.jorisStatus = rf.DESIGNER_ON_BUILDING_FLAG + rf.DESIGNER_CON_FLAG + rf.PITTS_CONVENTION_JUNCTION
			} else {
				// Designer parked on the destination building (21-23 Jeroen, 31-33 Joris)
				store.junctions[entry3[i][1]][entry3[i][2]] += designerIdx === rf.DESIGNER_JEROEN ? 20 : 30
				if (designerIdx === rf.DESIGNER_JEROEN) {
					const attended = pitts.hasDesignerAttendedCon(store.jeroenStatus)
					store.jeroenStatus = rf.DESIGNER_ON_BUILDING_FLAG + (attended ? rf.DESIGNER_CON_FLAG : 0) + entry3[i][1]
				} else {
					const attended = pitts.hasDesignerAttendedCon(store.jorisStatus)
					store.jorisStatus = rf.DESIGNER_ON_BUILDING_FLAG + (attended ? rf.DESIGNER_CON_FLAG : 0) + entry3[i][1]
				}
			}
			model.increaseScore(store.players[playerIndex])
			// PITTS bonus: 2 points if delivered to Convention in the same round they arrived at Airport
			if ([rf.VROM_DEST_JEROEN_CON, rf.VROM_DEST_JORIS_CON].includes(entry3[i][2]) && pitts.designerPlacedAtAirportThisRound(designerIdx, historyIndex)) {
				model.increaseScore(store.players[playerIndex])
			}
			continue
		}
		if (entry3[i].length > 1) {
			// Remove a pax from the junction
			store.junctions[entry3[i][0]][rf.paxIdx]--
			// Add onto the building
			store.junctions[entry3[i][1]][entry3[i][2]] += 10
			// Increase scre
			model.increaseScore(store.players[playerIndex])
		}
	}
}

function replayStartingPlayer(historyIndex, playerIndex, _entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	model.moveAllPassengersOntoJunctions()
	controller.changeStartPlayer(playerIndex)
	if (playerIndex !== -1) store.gameflow.turnOrder = [playerIndex]

	// Required as pausing here in replay
	store.gameflow.phase = rf.PHASE_CHANGE_START_PLAYER
}

function replayGameEnd(_historyIndex, _playerIndex, _entry3) {
	const store = useModelStore()
	store.gameflow.phase = rf.PHASE_GAME_OVER
	const order = model.getFinalRankingIndices()
	if (order.length > 0) store.gameflow.turnOrder.push(order[0])
}

function replayMissingPlayer(historyIndex, playerIndex, entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	// A kickout entry belongs to the player who kicked, and holds the player who was kicked out
	const missingPlayer = entry3[0] ?? playerIndex
	model.replaceWithBot(store.players[missingPlayer])
}

const REPLAY_FUNCTIONS = {
	[rf.HIST_ADD_LINE]: replayAddLine,
	[rf.HIST_ADD_BLDG]: replayAddBuilding,
	[rf.HIST_CHOOSE_ACTION]: replayChooseAction,
	[rf.HIST_NEW_TURN]: replayNewTurn,
	[rf.HIST_ADD_BUS]: replayAddBus,
	[rf.HIST_ADD_PAX]: replayAddPax,
	[rf.HIST_ALTER_TIME]: replayAlterTime,
	[rf.HIST_VROM]: replayVrom,
	[rf.HIST_STARTING_PLAYER]: replayStartingPlayer,
	[rf.HIST_KICKOUT]: replayMissingPlayer,
	[rf.HIST_RESIGN]: replayMissingPlayer,
	[rf.HIST_GAME_END]: replayGameEnd,
}

export async function generateReplayData(spoilerFree = false) {
	const store = useModelStore()
	store.topMenuViews.generatingReplay = true
	store.topMenuViews.replayProgress = 0
	store.replayData.splice(0)
	let lastYield = performance.now()
	try {
	await funcs.sleep(0)
	store.endReplayResetData = funcs.exportBUSmodel(false, true)
	// Reset the data
	resetDataForReplay()
	for (let i = 0; i < store.history.length; i++) {
		const [type, playerIndex, , entry3] = store.history[i]
		// Rewinds have nothing to replay
		REPLAY_FUNCTIONS[type]?.(i, playerIndex, entry3)

		store.replayData.push(funcs.exportBUSmodel(false, undefined, true))

		if (performance.now() - lastYield > 50) {
			store.topMenuViews.replayProgress = Math.round(((i + 1) / store.history.length) * 100)
			if (typeof requestAnimationFrame !== "undefined") await new Promise((resolve) => requestAnimationFrame(resolve))
			else await funcs.sleep(0)
			// The replay may have been closed in the meantime
			if (!store.topMenuViews.generatingReplay) return
			lastYield = performance.now()
		}
	}
	store.replayStep = store.replayData.length - 1
	if (spoilerFree) {
		const requested = Math.floor(Number(window.initData.replayStep))
		if (Number.isFinite(requested)) store.replayStep = Math.max(0, Math.min(requested - 1, store.replayData.length - 1))
	}
	if (store.replayData.length > 0) store.topMenuViews.showReplay = true
	goToReplayStep(store.replayStep)
	} finally {
		store.topMenuViews.generatingReplay = false
		store.topMenuViews.replayProgress = 0
	}
}
