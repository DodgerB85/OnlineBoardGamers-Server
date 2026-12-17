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

export function exitReplay() {
	const store = useModelStore()
	store.clearHistoryHelpers()
	store.topMenuViews.showReplay = false
	store.topMenuViews.generatingReplay = false
	store.topMenuViews.replayProgress = 0
	funcs.importBUSmodel(store.endReplayResetData, false, true)
	store.replayData.splice(0)
	store.replayStep = 0
}

export function performStep(amount) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.clearHistoryHelpers()
	if (amount === -99) store.replayStep = 0
	if (amount === -9) store.replayStep -= 5
	if (amount === -1) store.replayStep--
	if (amount === 1) store.replayStep++
	if (amount === 9) store.replayStep += 5
	if (amount === 99) store.replayStep = store.replayData.length - 1

	// Performing back to my last
	if (amount === -999) {
		let idx = store.replayStep
		idx--
		while (idx >= 0) {
			let histEntry = store.history[idx]
			if (histEntry[1] === personal.pov) {
				store.replayStep = idx
				break
			}
			idx--
		}
	}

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

async function resetDataForReplay() {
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

function turnEndToPerform(historyIndex) {
	const store = useModelStore()

	const NOTHING = 0
	const PUSH_SHIFT = 1
	const SHIFT = 2

	if (store.gameflow.turnOrder.length === 0) {
		if (store.gameflow.phase === rf.PHASE_SETUP_BLDGS) return NOTHING
		if (store.history[historyIndex][0] === rf.HIST_VROM) return SHIFT
		if (store.history[historyIndex][0] === rf.HIST_ALTER_TIME) return SHIFT
		return SHIFT
	}
	let entriesToIgnore = [rf.HIST_REWIND, rf.HIST_RESIGN, rf.HIST_KICKOUT]

	if (store.gameflow.turn === 0 && store.history[historyIndex][0] === rf.HIST_ADD_BLDG) {
		let index = historyIndex
		while (index >= 0 /*&& !entriesToIgnore.includes(store.history[index][0])*/) {
			if (index === 0) return NOTHING
			index--
			// if previous entry was differnt phase, do nothing. Else shift
			if (!entriesToIgnore.includes(store.history[index][0]) && store.history[index][0] !== rf.HIST_ADD_BLDG) return NOTHING
			else if (!entriesToIgnore.includes(store.history[index][0]) && store.history[index][0] === rf.HIST_ADD_BLDG) return SHIFT
		}
	} else if (store.history[historyIndex][0] === rf.HIST_ADD_LINE) return SHIFT
	else if (store.history[historyIndex][0] === rf.HIST_CHOOSE_ACTION) {
		// Need to find if the previous entry was a pass or not
		historyIndex--
		while (entriesToIgnore.includes(store.history[historyIndex][0])) historyIndex--
		if (store.history[historyIndex][0] === rf.HIST_NEW_TURN) return NOTHING
		if (store.history[historyIndex][3][0] >= 10) return SHIFT
		return PUSH_SHIFT
	} else if (store.history[historyIndex][0] === rf.HIST_ADD_BUS) return NOTHING
	else if (store.history[historyIndex][0] === rf.HIST_ADD_PAX) return SHIFT
	else if (store.gameflow.turn > 0 && store.history[historyIndex][0] === rf.HIST_ADD_BLDG) return SHIFT
	else if (store.history[historyIndex][0] === rf.HIST_ALTER_TIME) {
		// Auto-alter (player -1): no one took a turn, just an info entry. Don't shift.
		if (store.history[historyIndex][1] === -1) return NOTHING
		return SHIFT
	}
	else if (store.history[historyIndex][0] === rf.HIST_VROM) return SHIFT
	else if (store.history[historyIndex][0] === rf.HIST_STARTING_PLAYER) {
		// No one chose starting player: info entry, don't shift.
		if (store.history[historyIndex][1] === -1) return NOTHING
		return SHIFT
	}
	return SHIFT
}

function replayCanSkipPhase() {
	const store = useModelStore()

	if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION && funcs.removeItemAll(store.actionAreaData[0], -1).length === 0) return true
	if (store.gameflow.phase === rf.PHASE_ADD_BUS && funcs.removeItemAll(store.actionAreaData[1], -1).length === 0) return true
	if (store.gameflow.phase === rf.PHASE_ADD_PAX && funcs.removeItemAll(store.actionAreaData[2], -1).length === 0) return true
	if (store.gameflow.phase === rf.PHASE_ADD_BLDGS && funcs.removeItemAll(store.actionAreaData[3], -1).length === 0) return true
	if (store.gameflow.phase === rf.PHASE_VROM && funcs.removeItemAll(store.actionAreaData[5], -1).length === 0) return true
	return false
}

function performReplayEndTurn(historyIndex) {
	const NOTHING = 0
	const PUSH_SHIFT = 1
	const SHIFT = 2

	const store = useModelStore()

	if (turnEndToPerform(historyIndex) === NOTHING) return
	else if (turnEndToPerform(historyIndex) === PUSH_SHIFT) {
		store.gameflow.turnOrder.push(store.gameflow.turnOrder.shift())
		return
	} else if (turnEndToPerform(historyIndex) === SHIFT && store.gameflow.turnOrder.length > 0) store.gameflow.turnOrder.shift()

	if (store.gameflow.turnOrder.length === 0) {
		// Advance past pass-through phases (ADD_BUS, ALTER_TIME auto, CHANGE_START_PLAYER)
		// that don't set turnOrder, matching how the real endCurrentPhase() recurses.
		let safetyCounter = 0
		do {
			// Skip phases that no one has chosen
			do {
				store.gameflow.phase++
				if (store.gameflow.phase > rf.PHASE_CHANGE_START_PLAYER) store.gameflow.phase = rf.PHASE_CHOOSE_ACTIONS
			} while (replayCanSkipPhase())

			if (store.gameflow.phase === rf.PHASE_SETUP_LINES) {
				store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder].concat([...store.gameflow.fullTurnOrder].reverse())
				store.gameflow.turnOrder.splice(store.players.length, 1)
			}
			// Phase Line Expansion
			else if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION) {
				store.gameflow.turnOrder = funcs.removeItemAll([...store.actionAreaData[0]], -1)
				// Swap colour number for array index number
				for (let i = 0; i < store.gameflow.turnOrder.length; i++) store.gameflow.turnOrder[i] = controller.getPlayerIndexFromColour(store.gameflow.turnOrder[i])
				store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
			}
			// Phase Add Bus - pass-through, bus given by replayAddBus handler
			else if (store.gameflow.phase === rf.PHASE_ADD_BUS) {
				// turnOrder stays empty → loop continues past this phase
			}
			// Phase Add Pax
			else if (store.gameflow.phase === rf.PHASE_ADD_PAX) {
				store.gameflow.turnOrder = funcs.removeItemAll([...store.actionAreaData[2]], -1)
				// Swap colour number for array index number
				for (let i = 0; i < store.gameflow.turnOrder.length; i++) store.gameflow.turnOrder[i] = controller.getPlayerIndexFromColour(store.gameflow.turnOrder[i])
				store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
			}
			// Phase Add Bldgs
			else if (store.gameflow.phase === rf.PHASE_ADD_BLDGS) {
				store.gameflow.turnOrder = funcs.removeItemAll([...store.actionAreaData[3]], -1)
				// Swap colour number for array index number
				for (let i = 0; i < store.gameflow.turnOrder.length; i++) store.gameflow.turnOrder[i] = controller.getPlayerIndexFromColour(store.gameflow.turnOrder[i])
				store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
			}
			// Phase alter time
			else if (store.gameflow.phase === rf.PHASE_ALTER_TIME) {
				if (store.actionAreaData[4][0] !== -1) {
					let playerIdx = controller.getPlayerIndexFromColour(store.actionAreaData[4][0])
					if (store.players[playerIdx].displayName !== rf.BOT_NAME) {
						store.gameflow.turnOrder = [playerIdx]
						store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
					}
					// Bot: turnOrder stays empty → loop continues past this phase
				}
				// No one chose it: turnOrder stays empty → loop continues
			}
			// Phase VROM
			else if (store.gameflow.phase === rf.PHASE_VROM) {
				model.moveAllPassengersOntoCorrectBuilding(store.desiredBuilding)
				store.gameflow.turnOrder = funcs.removeItemAll([...store.actionAreaData[5]], -1)
				// Swap colour number for array index number
				for (let i = 0; i < store.gameflow.turnOrder.length; i++) store.gameflow.turnOrder[i] = controller.getPlayerIndexFromColour(store.gameflow.turnOrder[i])
				store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
			}
			// Phase Change Start Player - pass-through
			else if (store.gameflow.phase === rf.PHASE_CHANGE_START_PLAYER) {
				// turnOrder stays empty → loop continues
			}

			safetyCounter++
		} while (store.gameflow.turnOrder.length === 0 && store.gameflow.phase !== rf.PHASE_CHANGE_START_PLAYER && safetyCounter < 20)
	}
}

function replayAddLine(historyIndex, playerIndex, entry3) {
	performReplayEndTurn(historyIndex)

	for (let i = 0; i < entry3.length; i++) {
		model.addLine_core(playerIndex, entry3[i][0])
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

function replayNewTurn(historyIndex, _playerIndex, _entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	/** Cheat detection - check for real time end game */
	if (model.getEmptyBuildingSpots(true).length === 0) store.gameflow.gameEnded = 2
	var eligiblePlayers = 0
	for (let i = 0; i < store.players.length; i++) {
		if (store.players[i].remainingActions > 0) eligiblePlayers++
	}
	if (eligiblePlayers <= 1) store.gameflow.gameEnded = 3
	if (store.gameflow.gameEnded > 0) {
		store.gameflow.phase = rf.PHASE_GAME_OVER
		model.endGame()
		return
	}

	store.gameflow.turn++
	store.gameflow.phase = rf.PHASE_CHOOSE_ACTIONS
	store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder]
	// remove all non players
	for (let i = store.gameflow.turnOrder.length - 1; i >= 0; i--) {
		if (store.players[store.gameflow.turnOrder[i]].displayName === rf.BOT_NAME || store.players[store.gameflow.turnOrder[i]].remainingActions === 0) {
			store.gameflow.turnOrder.splice(i, 1)
		}
	}
	for (let i = 0; i < store.actionAreaData.length; i++) {
		for (let j = 0; j < store.actionAreaData[i].length; j++) {
			store.actionAreaData[i][j] = -1
		}
	}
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
	if (store.history[historyIndex][1] === -1 || entry3[1] === 0) {
		store.desiredBuilding++
		if (store.desiredBuilding > rf.BLDG_PUB) store.desiredBuilding = rf.BLDG_HOME
	} else if (entry3[1] === 1) {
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
			if (entry3[i][2] !== rf.VROM_DEST_AIRPORT && pitts.designerPlacedAtAirportThisRound(designerIdx, historyIndex)) {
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

function replayStartingPlayer(historyIndex, _playerIndex, _entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	model.moveAllPassengersOntoJunctions()
	// change start plasyer
	if (store.actionAreaData[6][0] !== -1) {
		store.gameflow.turnOrder = [controller.getPlayerIndexFromColour(store.actionAreaData[6][0])]
		let newStartPlayer = controller.getPlayerIndexFromColour(store.actionAreaData[6][0])
		var i = 0
		do {
			store.gameflow.fullTurnOrder.push(store.gameflow.fullTurnOrder.shift())
			i++
			if (i === 10) break
		} while (store.gameflow.fullTurnOrder[0] !== newStartPlayer)
	}
	// Otherwise player to the left is now starting
	else {
		store.gameflow.fullTurnOrder.push(store.gameflow.fullTurnOrder.shift())
	}

	// Required as pausing here in replay
	store.gameflow.phase = rf.PHASE_CHANGE_START_PLAYER
}

function replayGameEnd(_historyIndex, _playerIndex, _entry3) {
	const store = useModelStore()
	store.gameflow.phase = rf.PHASE_GAME_OVER
	const order = model.getFinalRankingIndices()
	if (order.length > 0) store.gameflow.turnOrder.push(order[0])
}

function replayMissingPlayer(historyIndex, _playerIndex, _entry3) {
	const store = useModelStore()

	performReplayEndTurn(historyIndex)

	store.players[store.history[historyIndex][1]].displayName = rf.BOT_NAME
	store.players[store.history[historyIndex][1]].remainingActions = 0
	store.players[store.history[historyIndex][1]].score = 0
}

export async function generateReplayData(spoilerFree = false) {
	const store = useModelStore()
	store.topMenuViews.generatingReplay = true
	store.topMenuViews.replayProgress = 0
	store.replayData.splice(0)
	let lastYield = performance.now()
	try {
	// Reset the data
	await resetDataForReplay()
	await funcs.sleep(0)
	for (let i = 0; i < store.history.length; i++) {
		if (store.history[i][0] === rf.HIST_ADD_LINE) replayAddLine(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_ADD_BLDG) replayAddBuilding(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_CHOOSE_ACTION) replayChooseAction(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_NEW_TURN) replayNewTurn(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_ADD_BUS) replayAddBus(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_ADD_PAX) replayAddPax(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_ALTER_TIME) replayAlterTime(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_VROM) replayVrom(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_STARTING_PLAYER) replayStartingPlayer(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_KICKOUT) replayMissingPlayer(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_RESIGN) replayMissingPlayer(i, store.history[i][1], store.history[i][3])
		else if (store.history[i][0] === rf.HIST_GAME_END) replayGameEnd(i, store.history[i][1], store.history[i][3])

		store.replayData.push(funcs.exportBUSmodel(false, undefined, true))

		if (performance.now() - lastYield > 50) {
			store.topMenuViews.replayProgress = Math.round(((i + 1) / store.history.length) * 100)
			if (typeof requestAnimationFrame !== "undefined") await new Promise((resolve) => requestAnimationFrame(resolve))
			else await funcs.sleep(0)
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
