import { createResyncQueue } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"
import * as funcs from "../js/RNBfuncs.js"
import * as WS from "./RNBwebsocket.js"
import * as controller from "../js/RNBcontroller.js"
import * as rf from "../js/RNBreference.js"
import * as model from "../js/RNBmodel.js"
import * as Bot from "../js/RNBbot.js"
import * as context from "../js/RNBcontext.js"
import * as stack from "../js/RNBstack.js"
import * as wonder from "../js/RNBwonder.js"
import * as produce from "../js/RNBproduce.js"
import * as highlight from "../js/RNBhighlight.js"
import * as view from "../js/RNBview.js"
import * as productionSetup from "../js/RNBproductionSetup.js"
import * as teams from "../js/RNBteams.js"
import i18n from "../i18n"

const t = (key, named) => i18n.global.t(key, named)

import { useModelStore } from "../stores/RNBstore.js"

import { usePersonalStore } from "../stores/RNBpersonal.js"

//import { usePersonalStore } from "../stores/RNBpersonal.js"

export async function sendDiscordWebhook(message) {
	let csrftoken = funcs.getCookie("csrftoken")

	fetch("/sendAdminMessage/", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"X-CSRFToken": csrftoken, // Important for Django CSRF protection
		},
		body: JSON.stringify({ message: message }),
	})
		.then((response) => {
			if (!response.ok) {
				console.error("Error sending webhook:", response.status, response.statusText)
			}
		})
		.catch((error) => {
			console.error("Error sending webhook:", error)
		})
}

// A pending (pseudo-simul) player's pre-set move gets performed locally by loadCurrentMove()
// purely as a preview - it is only made canonical via saveStackMove's turn-order-aware
// transaction. saveGame()/saveConflictMove() export the WHOLE client model regardless of who
// triggered the save (eg a bystander clicking a kickout button, or the admin "Save Game"
// button), so a lingering preview must be undone first. Otherwise the previewer's move gets
// baked into the shared gameData while their turnOrder slot is untouched, and they get an
// extra "ghost" turn later when it's genuinely their turn. See issue #106.
// The dedicated snapshot is needed because processStacks() overwrites wholeTurnResetData
// after the preview is loaded, which used to make the rollback keep the preview.
export function clearUnfinalizedPreMoveBeforeExport() {
	const store = useModelStore()
	if (store.gameflow.phase === rf.PHASE_GAME_OVER) return
	if (store.stackControl.preMoveResetData) {
		const savedWonderTurnOrder = [...store.gameflow.wonderTurnOrder]
		// Use the snapshot taken before the preview, not wholeTurnResetData: processStacks()
		// overwrites that while catching up, which used to roll back to a state that already
		// contained the preview and then saved it as fact.
		store.wholeTurnResetData = store.stackControl.preMoveResetData
		context.resetWholeTurn()
		store.gameflow.wonderTurnOrder = savedWonderTurnOrder
	} else if (store.stackControl.loadedPreMove) {
		const savedWonderTurnOrder = [...store.gameflow.wonderTurnOrder]
		context.resetWholeTurn()
		store.gameflow.wonderTurnOrder = savedWonderTurnOrder
	}
}

export async function saveGame(saveRewind, saveContext = false) {
	const store = useModelStore()
	const personal = usePersonalStore()

	clearUnfinalizedPreMoveBeforeExport()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket() // No 'await'! Starts in background.
	}

	personal.haltPlay = true
	store.viewSettings.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")

	const { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats, pendingPlayersArr } = getNextCurrentPlayers()

	let gameDataB64 = funcs.exportRNBmodel(false)
	if (saveContext) {
		rf.doAdminAlrt("saving context in saveGame")
		gameDataB64 = funcs.exportRNBmodel(false)
	}
	let BKSN = personal.pov >= 0 ? store.players[personal.pov].name : personal.name

	let postData = {
		action: "saveGame",
		latestUpdate: personal.latestUpdate,
		gameDataB64: gameDataB64,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		saveRewind: saveRewind,
		BKSN: BKSN,
		allIsCurrentPlayers: allIsCurrentPlayers,
		allRemainingPlayersInTurnOrder: allRemainingPlayersInTurnOrder,
		allIsCurrentPlayerSeats: allIsCurrentPlayerSeats,
		allRemainingPlayerSeats: allRemainingPlayerSeats,
		pendingPlayersArr: pendingPlayersArr,
	}

	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		postData.status = "FINISHED" // USED
		postData.winnerUsername = store.players[store.gameflow.fullTurnOrder[0]].name
		postData.winnerSeat = store.gameflow.fullTurnOrder[0]
		postData.saveRewind = false
		postData.data = funcs.exportRNBmodel(true)
		postData.finalPositions = [...store.gameflow.fullTurnOrder]

		const turnOrder = store.gameflow.fullTurnOrder
		const winningPlayerScore = teams.isTeamGame() ? wonder.getTeamTotalScore(teams.teamOf(turnOrder[0])) : wonder.getPlayerTotalScore(turnOrder[0])
		postData.winningPlayerScore = winningPlayerScore
		postData.tournamentData = turnOrder.map((playerIdx, i) => {
			const player = store.players[playerIdx]

			// First player gets [Name], others get [Name, calculatedValue]
			if (i === 0) return [player.name]

			const playerScore = wonder.getPlayerTotalScore(playerIdx)
			const diffValue = Math.ceil((winningPlayerScore - playerScore) / 10)
			return [player.name, diffValue]
		})
	}

	// Use this to kickPass another player and remove their flexi time
	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			const errorData = await response.json() // Assuming the server returns JSON error data
			const errorMessage = errorData.error || "Network response was not ok"
			throw new Error(errorMessage)
		}
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			store.viewSettings.showLoader = false
			personal.haltPlay = false
			checkForLatestData()
			return
		}
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		// Broadcast update
		WS.broadcastGameUpdate(wsConnecting)

		store.viewSettings.showLoader = false
		personal.haltPlay = false
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = t("io.saveFailed")
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		const payloadInfo = `turn=${postData.turn}, phase=${postData.phase}, LU=${postData.latestUpdate}, action=${postData.action}`
		const gameInfo = `Game ${personal.gameID} - User ${personal.name || "unknown"} - ${payloadInfo}`
		const errorName = error && error.name ? error.name : "Error"
		const errorMsg = error && error.message ? error.message : String(error)
		const errorStack = error && error.stack ? String(error.stack).substring(0, 1200) : "no stack"
		const browserInfo = typeof navigator !== "undefined" ? navigator.userAgent : "unknown UA"
		sendDiscordWebhook(`RNB save error - ${gameInfo}: [${errorName}] ${errorMsg} | UA: ${browserInfo} | stack: ${errorStack}`)
		checkForLatestData()
	}
}

export function getNextCurrentPlayers() {
	const store = useModelStore()
	//const personal = usePersonalStore()
	let allIsCurrentPlayers = []
	let allRemainingPlayersInTurnOrder = []
	let allIsCurrentPlayerSeats = []
	let allRemainingPlayerSeats = []
	let pendingPlayers = []

	if (store.players.length === 1) {
		store.gameflow.fullTurnOrder = [0]
		store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder]
		allIsCurrentPlayers = [store.players[0].name]
		allRemainingPlayersInTurnOrder = [store.players[0].name]
		return {
			allIsCurrentPlayers: allIsCurrentPlayers,
			allRemainingPlayersInTurnOrder: allRemainingPlayersInTurnOrder,
			allIsCurrentPlayerSeats: [0],
			allRemainingPlayerSeats: [0],
			pendingPlayersArr: pendingPlayers,
		}
	}

	// Team mode is strict: only the head seat/team acts, and the whole team queue is kept.
	if (teams.isTeamGame()) {
		const queue = store.gameflow.turnOrder.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < store.players.length)
		if (queue.length === 0) {
			return { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats, pendingPlayersArr: pendingPlayers }
		}
		const activeSeat = queue[0]
		const decisionUnits = rf.PHASE_CONFLICT_DECISIONS.includes(store.gameflow.phase) ? queue.map((seat) => teams.leaderSeat(seat)) : [activeSeat]
		for (const idx of queue) {
			allRemainingPlayersInTurnOrder.push(store.players[idx].name)
			allRemainingPlayerSeats.push(idx)
		}
		for (const unitSeat of decisionUnits) {
			for (let idx = 0; idx < store.players.length; idx++) {
				if (store.players[idx].displayName === rf.BOT_NAME) continue
				if (allIsCurrentPlayerSeats.includes(idx)) continue
				if (teams.canPovPlayActive(idx, unitSeat, store.gameflow.phase)) {
					allIsCurrentPlayers.push(store.players[idx].name)
					allIsCurrentPlayerSeats.push(idx)
				}
			}
		}
		return { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats, pendingPlayersArr: pendingPlayers }
	}

	// If there is no one left, then that is fine, as phase ticks over later
	if (store.gameflow.turnOrder.length === 0)
		return {
			allIsCurrentPlayers: allIsCurrentPlayers,
			allRemainingPlayersInTurnOrder: allRemainingPlayersInTurnOrder,
			allIsCurrentPlayerSeats: [],
			allRemainingPlayerSeats: [],
			pendingPlayersArr: pendingPlayers,
		}

	//First check for practice game or strict TO move
	if (controller.isStrictTOphase()) {
		return {
			allIsCurrentPlayers: [store.players[store.gameflow.turnOrder[0]].name],
			allRemainingPlayersInTurnOrder: [store.players[store.gameflow.turnOrder[0]].name],
			allIsCurrentPlayerSeats: [store.gameflow.turnOrder[0]],
			allRemainingPlayerSeats: [store.gameflow.turnOrder[0]],
			pendingPlayersArr: [],
		}
	}
	// Then set up for simul turn order
	else if (controller.isSimulPhase()) {
		// start at the FIRST player
		let startingIndex = 0
		//if (rf.PHASE_CONFLICT_DECISIONS.includes(store.gameflow.phase)) startingIndex = 0
		for (let i = startingIndex; i < store.gameflow.turnOrder.length; i++) {
			if (store.players[store.gameflow.turnOrder[i]].displayName !== rf.BOT_NAME) {
				pendingPlayers.push(store.players[store.gameflow.turnOrder[i]].name)
				allIsCurrentPlayers.push(store.players[store.gameflow.turnOrder[i]].name)
				allRemainingPlayersInTurnOrder.push(store.players[store.gameflow.turnOrder[i]].name)
				allIsCurrentPlayerSeats.push(store.gameflow.turnOrder[i])
				allRemainingPlayerSeats.push(store.gameflow.turnOrder[i])
			}
		}
	} else if (controller.isMainPhaseAndPseudoSimul()) {
		// A kicked seat (RnbBot) can head the order straight after conflict resolution.
		// It never takes a main-phase turn, so skip it before naming the current player.
		while (store.gameflow.turnOrder.length > 0 && store.players[store.gameflow.turnOrder[0]].displayName === rf.BOT_NAME) {
			store.gameflow.turnOrder.shift()
		}
		if (store.gameflow.turnOrder.length > 0) {
			allIsCurrentPlayers.push(store.players[store.gameflow.turnOrder[0]].name)
			allRemainingPlayersInTurnOrder.push(store.players[store.gameflow.turnOrder[0]].name)
			allIsCurrentPlayerSeats.push(store.gameflow.turnOrder[0])
			allRemainingPlayerSeats.push(store.gameflow.turnOrder[0])
		}
		// start at the SECOND player in turnOrder
		let startingIndex = 1
		for (let i = startingIndex; i < store.gameflow.turnOrder.length; i++) {
			if (store.players[store.gameflow.turnOrder[i]].displayName !== rf.BOT_NAME) {
				pendingPlayers.push(store.players[store.gameflow.turnOrder[i]].name)
				allRemainingPlayersInTurnOrder.push(store.players[store.gameflow.turnOrder[i]].name)
				allRemainingPlayerSeats.push(store.gameflow.turnOrder[i])
			}
		}
	}

	return {
		allIsCurrentPlayers: allIsCurrentPlayers,
		allRemainingPlayersInTurnOrder: allRemainingPlayersInTurnOrder,
		allIsCurrentPlayerSeats: allIsCurrentPlayerSeats,
		allRemainingPlayerSeats: allRemainingPlayerSeats,
		pendingPlayersArr: pendingPlayers,
	}
}

// Here you are saving a stack for the CURRENT phase, PLUS the next conflict phase
export async function saveStackMove(saveRewind = true, overrideBKSN = null, overridePlayerIndex = null) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket() // No 'await'! Starts in background.
	}

	personal.haltPlay = true
	store.viewSettings.showLoader = true

	// Check for stacks of ridiculouts lengths
	if (store.actionStack.length >= 100) {
		store.gameMessages.errorText = t("io.tooManyActions", { count: store.actionStack.length })
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		return
	}

	stack.resetStackControlData()
	let conflictPresetData = ""
	let mainPhaseSkipsData = []
	// Only save conflict at the end of a MAIN phase -- production setup is followed directly by production.
	// Team mode saves the choice only when this member actually touched it, so the last touched choice wins.
	const saveConflictPreset = !teams.isTeamGame() || store.conflictPresetTouched
	if (rf.MAIN_PHASES.includes(store.gameflow.phase) && store.gameflow.phase !== rf.PHASE_PRODUCTION_SETUP_TO && saveConflictPreset) {
		let conflictPresetMoves = []
		const teamPresetStamp = teams.isTeamGame() ? Date.now() : undefined
		// Add the directly upcoming conflict
		let conflictPresetMove = {
			turn: store.gameflow.turn,
			phase: store.gameflow.phase + 1,
			conflictPreset: [store.conflictPreset.conflictDecision, store.conflictPreset.prayingDecision, store.conflictPreset.turnOrderDecision],
		}
		if (teamPresetStamp !== undefined) conflictPresetMove.setAt = teamPresetStamp
		if (conflictPresetMove.phase === rf.MAX_PHASE_REACHED) {
			conflictPresetMove.phase = rf.PHASE_CONFLICT_PRODUCTION_DECISION
			conflictPresetMove.turn++
		}
		conflictPresetMoves.push(conflictPresetMove)

		if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase)) {
			if (store.conflictPreset.skipWonderPhaseDecision === rf.CONFLICT_SKIP_WONDER_PHASE_SKIP_ALL)
				// Skip Wonder Phase AND THEN PRODUCTION CONFLICT - this will be for the next turn
				conflictPresetMoves.push({
					turn: store.gameflow.turn + 1,
					phase: rf.PHASE_CONFLICT_PRODUCTION_DECISION,
					conflictPreset: [rf.CONFLICT_DECISION_NO_CONFLICT, 0, 0],
					...(teamPresetStamp !== undefined ? { setAt: teamPresetStamp } : {}),
				})
		}
		// Add any preset-conflicts
		if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase) || rf.PHASE_WONDERS.includes(store.gameflow.phase)) {
			if (store.conflictPreset.skipProductionPhaseDecision === rf.CONFLICT_SKIP_PRODUCTION_PHASE_SKIP_ALL)
				// Skip Wonder proudction phase AND THEN MOVEMENT Conflict - this will be for the next turn
				conflictPresetMoves.push({
					turn: store.gameflow.turn + 1,
					phase: rf.PHASE_CONFLICT_MOVEMENT_DECISION,
					conflictPreset: [rf.CONFLICT_DECISION_NO_CONFLICT, 0, 0],
					...(teamPresetStamp !== undefined ? { setAt: teamPresetStamp } : {}),
				})
		}
		conflictPresetData = funcs.compressData64(conflictPresetMoves)
		// Finally, add any preset skip moves
		if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase)) {
			if (store.conflictPreset.skipWonderPhaseDecision === rf.CONFLICT_SKIP_WONDER_PHASE_SKIP_ALL || store.conflictPreset.skipWonderPhaseDecision === rf.CONFLICT_SKIP_WONDER_PHASE_SKIP_WONDER_ONLY) {
				// Skip Wonder Phase
				mainPhaseSkipsData.push([store.gameflow.turn, rf.PHASE_WONDER_TO])
			}
		}
		// Add any preset-conflicts
		if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase) || rf.PHASE_WONDERS.includes(store.gameflow.phase)) {
			if (store.conflictPreset.skipProductionPhaseDecision === rf.CONFLICT_SKIP_PRODUCTION_PHASE_SKIP_ALL || store.conflictPreset.skipProductionPhaseDecision === rf.CONFLICT_SKIP_PRODUCTION_PHASE_SKIP_PRODUCTION_ONLY) {
				// Skip proudction phase, and its setup
				mainPhaseSkipsData.push([store.gameflow.turn + 1, rf.PHASE_PRODUCTION_SETUP_TO])
				mainPhaseSkipsData.push([store.gameflow.turn + 1, rf.PHASE_PRODUCTION_TO])
			}
		}
		// Now reset the conflict choices
		view.resetConflictPreferences()
	}
	let csrftoken = funcs.getCookie("csrftoken")

	// In multiplayer, auto-remove consecutive bots from the turn order. This must
	// happen before the isCurrent check: a kicked seat can head the order after a
	// conflict, and it would otherwise hide the real player behind it.
	// Team mode keeps kicked seats: their teammate plays both seats.
	if (!teams.isTeamGame()) {
		while (store.gameflow.turnOrder.length > 0 && store.players[store.gameflow.turnOrder[0]].displayName === rf.BOT_NAME) {
			store.gameflow.turnOrder.shift()
		}
	}

	// If we are first in TO, we SHOULD only be able to submit valid move data
	let isCurrent = false
	const rawEffectivePov = overridePlayerIndex !== null ? overridePlayerIndex : personal.pov
	const effectivePov = teams.isTeamGame() ? teams.actingSeatForPov(rawEffectivePov, store.gameflow.phase) : rawEffectivePov
	if (store.gameflow.turnOrder.length > 0 && store.gameflow.turnOrder[0] === effectivePov) {
		isCurrent = true
		store.gameflow.turnOrder.shift()
	}

	productionSetup.dropPlayersWithoutChoices()

	const { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats, pendingPlayersArr } = getNextCurrentPlayers()

	let gameDataB64 = funcs.exportRNBmodel(false)
	let actionStack = ""
	// If it is a MAIN PHASE, save the stack - THIS WILL ALWAYS BE A MAIN PHASE
	if (rf.MAIN_PHASES.includes(store.gameflow.phase) && Array.isArray(store.actionStack)) {
		// Check if any element in the stack is missing OR has a null in its history
		const hasError = store.actionStack.some((subArr) => {
			// 1. Ensure subArr itself isn't undefined/null
			if (!subArr || !subArr.historyEntry) return true

			// 2. Check for nulls inside the history
			return subArr.historyEntry.some((e) => e == null)
		})

		if (hasError) {
			rf.doAdminAlrt("SEND TO ADMIN: ERROR CODE 1 - IO stack error found")
		}

		actionStack = store.actionStack.length === 0 ? "SKIP" : funcs.compressData64(store.actionStack)
	}
	let BKSN = overrideBKSN !== null ? overrideBKSN : (personal.pov >= 0 ? store.players[personal.pov].name : personal.name)

	// Don't save a rewind with no TO
	if (allIsCurrentPlayers.length === 0) saveRewind = false

	let postData = {
		action: "saveStackMove",
		latestUpdate: personal.latestUpdate,
		gameDataB64: gameDataB64,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		actionStack: actionStack,
		mainPhaseSkipsData: mainPhaseSkipsData,
		BKSN: BKSN,
		isCurrent: isCurrent,
		conflictPresetData: conflictPresetData,
		saveRewind: saveRewind,
		knownArrayLengths: store.knownArrayLengths,
		knownFinalHistoryidx: store.knownFinalHistoryidx,
		playerIndex: teams.isTeamGame() ? effectivePov : overridePlayerIndex !== null ? overridePlayerIndex : personal.pov,
		expectedResPreProduction: store.expectedResPreProduction,
	}

	postData.allIsCurrentPlayers = allIsCurrentPlayers
	postData.allRemainingPlayersInTurnOrder = allRemainingPlayersInTurnOrder
	postData.allIsCurrentPlayerSeats = allIsCurrentPlayerSeats
	postData.allRemainingPlayerSeats = allRemainingPlayerSeats
	postData.pendingPlayersArr = pendingPlayersArr

	// Use this to kickPass another player and remove their flexi time
	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			const errorData = await response.json() // Assuming the server returns JSON error data
			const errorMessage = errorData.error || "Network response was not ok"
			throw new Error(errorMessage)
		}
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			store.viewSettings.showLoader = false
			personal.haltPlay = false
			checkForLatestData()
			return
		}
		// If your move was saved, then just store that
		if (data.savedMoveForLater) {
			// Remove the preset selection from actions
			context.resetContext()
			store.viewSettings.showLoader = false
			store.gameMessages.successText = t("io.moveSaved")
			// You have just done your stack, so it is loaded. Set this to allow premoves / cancel
			store.stackControl.loadedPreMove = true
			personal.currentMoveData = data.currentMoveData
			personal.allMyMoveData = data.allMyMoveData
			personal.gameDataB64 = data.gameDataB64
			personal.haltPlay = false

			return
		}
		// If the move was directly processed, do normal end of turn stuff
		if (data.savingFromStackMove) {
			personal.currentMoveData = {}
			personal.allMyMoveData = data.allMyMoveData
			personal.gameDataB64 = data.gameDataB64
			personal.transactionID = data.transactionID || ""

			personal.latestUpdate = data.latestUpdate
			window.initData.latestUpdate = data.latestUpdate
			personal.secondsToNextKickout = data.secondsToNextKickout
			const stackCurrentPlayers = data.stackCurrentPlayers
			let turnorder = []
			for (let i = 0; i < stackCurrentPlayers.length; i++) {
				let playerIndex = store.players.findIndex((player) => player.name === stackCurrentPlayers[i])
				if (playerIndex !== -1 && (teams.isTeamGame() || store.players[playerIndex].displayName !== rf.BOT_NAME)) {
					turnorder.push(playerIndex)
				}
			}
			store.gameflow.turnOrder = [...turnorder]

			// Your turn was directly saved in the game data, so now try to process any stacks
			let loadedPreMove = false
			let currentPlayerNeedsToFixMove = false
			if (data.allStackData) {
				store.allStackData = data.allStackData
				// result = 1(error) or 2(no move found)
				const result = processStacks(data.allStackData)
				currentPlayerNeedsToFixMove = result.needToStop === 1
				if (currentPlayerNeedsToFixMove) {
					context.resetWholeTurn()
				}
				//const phaseChanged = result.phaseChanged === true
				if (store.gameflow.phase !== rf.PHASE_GAME_OVER)
					loadedPreMove = await saveAndUpdateNotifictionsAfterStack(currentPlayerNeedsToFixMove) //, phaseChanged)
				else if (store.gameflow.phase === rf.PHASE_GAME_OVER) await saveGame(false, false)
			}

			store.viewSettings.showLoader = false
			personal.haltPlay = false
			if (currentPlayerNeedsToFixMove) {
				const savedRM = model.getAllInGameTransporters().map((t) => t.remainingMoves)
				controller.startPlayerTurn(loadedPreMove)
				for (let i = 0; i < model.getAllInGameTransporters().length; i++) {
					model.getAllInGameTransporters()[i].remainingMoves = savedRM[i]
				}
			} else {
				controller.startPlayerTurn(loadedPreMove)
			}

			// Broadcast update
			WS.broadcastGameUpdate(wsConnecting)

			return
		}
		// Server says we are current but our client was out of sync.
		// Import the server's authoritative game data, process all stacks
		// (including the move we just submitted), and save the results.
		if (data.immediateProcess) {
			funcs.importRNBmodel(data.gameDataB64, false)
			personal.currentMoveData = data.currentMoveData || {}
			personal.allMyMoveData = data.allMyMoveData || []
			personal.gameDataB64 = data.gameDataB64

			personal.latestUpdate = data.latestUpdate
			window.initData.latestUpdate = data.latestUpdate
			personal.secondsToNextKickout = data.secondsToNextKickout

			let loadedPreMove = false
			let currentPlayerNeedsToFixMove = false
			if (data.allStackData) {
				store.allStackData = data.allStackData
				const result = processStacks(data.allStackData)
				currentPlayerNeedsToFixMove = result.needToStop === 1
				if (currentPlayerNeedsToFixMove) {
					context.resetWholeTurn()
				}
				if (store.gameflow.phase !== rf.PHASE_GAME_OVER) loadedPreMove = await saveAndUpdateNotifictionsAfterStack(currentPlayerNeedsToFixMove)
				else if (store.gameflow.phase === rf.PHASE_GAME_OVER) await saveGame(false, false)
			}

			store.viewSettings.showLoader = false
			personal.haltPlay = false
			if (currentPlayerNeedsToFixMove) {
				const savedRM = model.getAllInGameTransporters().map((t) => t.remainingMoves)
				controller.startPlayerTurn(loadedPreMove)
				for (let i = 0; i < model.getAllInGameTransporters().length; i++) {
					model.getAllInGameTransporters()[i].remainingMoves = savedRM[i]
				}
			} else {
				controller.startPlayerTurn(loadedPreMove)
			}

			WS.broadcastGameUpdate(wsConnecting)
			return
		}
		// Finally, if the server has you as next player, but the browser didn't, reload the new state and try to process your move
	} catch (error) {
		console.error("Error fetching data:", error)
		sendDiscordWebhook(`saveStackMove failed: ${error.message}. Game may be in inconsistent state. GameID: ${personal.gameID}`)
		store.gameMessages.errorText = t("io.saveError")
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		checkForLatestData()
	}
}


// Here you are saving a CONFLICT move - either starting conflict, being last to reject conflict, or pray/TO
export async function saveConflictMove(saveRewind = true, overrideBKSN = null, overridePlayerIndex = null) {
	const store = useModelStore()
	const personal = usePersonalStore()

	clearUnfinalizedPreMoveBeforeExport()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket() // No 'await'! Starts in background.
	}

	if (rf.PHASE_CONFLICT_PRAYINGS.includes(store.gameflow.phase) && store.gameflow.turnOrder.length === 2) {
		saveRewind = false
	}

	if (rf.PHASE_CONFLICT_TURN_ORDERS.includes(store.gameflow.phase) && store.gameflow.turnOrder.length === 2) {
		//controller.processOnePlayerLeftDuringConflict()
		// 1 player left will process during stack processing and cause a save
		// FOR SOME REASON WE DO NEED TO CHECK THAT THE LENFTH IS 2 NOT 1
		saveRewind = false
	}

	//let localPhaseChangedFromConflictDecision = false

	personal.haltPlay = true
	store.viewSettings.showLoader = true

	stack.resetStackControlData()
	let conflictPresetData = ""
	// Only save conflict at the end of a MAIN phase
	let conflictPresetMove = {
		turn: store.gameflow.turn,
		phase: rf.getBaseConflictPhase(store.gameflow.phase),
		conflictPreset: [store.conflictPreset.conflictDecision, store.conflictPreset.prayingDecision, store.conflictPreset.turnOrderDecision],
	}
	if (teams.isTeamGame()) conflictPresetMove.setAt = Date.now()
	// Now reset the conflict choices
	view.resetConflictPreferences()

	conflictPresetData = funcs.compressData64(conflictPresetMove)

	let csrftoken = funcs.getCookie("csrftoken")

	let gameDataB64 = funcs.exportRNBmodel(false)
	let BKSN = overrideBKSN !== null ? overrideBKSN : (personal.pov >= 0 ? store.players[personal.pov].name : personal.name)
	const rawEffectivePov = overridePlayerIndex !== null ? overridePlayerIndex : personal.pov
	const effectivePov = teams.isTeamGame() && teams.isTeamUnitPhase(store.gameflow.phase) ? teams.leaderSeat(rawEffectivePov) : rawEffectivePov
	let clientNextPlayerNames = []
	let clientNextPlayerSeats = []
	// Decision is simul, so add everyone who hasn't moved
	if (rf.PHASE_CONFLICT_DECISIONS.includes(store.gameflow.phase)) {
		for (let i = 0; i < store.gameflow.turnOrder.length; i++) {
			const seat = store.gameflow.turnOrder[i]
			const botsOnly = teams.isTeamGame() ? teams.teamMembers(teams.teamOf(seat)).every((member) => store.players[member].displayName === rf.BOT_NAME) : store.players[seat].displayName === rf.BOT_NAME
			// After a page load the order holds both teammates, and one answer covers the team
			if (!teams.isSameTeam(seat, effectivePov) && !botsOnly) {
				clientNextPlayerNames.push(store.players[seat].name)
				clientNextPlayerSeats.push(seat)
			}
		}
	} else if (rf.PHASE_CONFLICT_PRAYINGS.concat(rf.PHASE_CONFLICT_TURN_ORDERS).includes(store.gameflow.phase)) {
		if (store.gameflow.turnOrder.length > 0) {
			clientNextPlayerNames.push(store.players[store.gameflow.turnOrder[0]].name)
			clientNextPlayerSeats.push(store.gameflow.turnOrder[0])
		}
	}

	let nextSinglePlayerUsername = store.gameflow.turnOrder.length > 0 ? store.players[store.gameflow.turnOrder[0]].name : ""

	// When the conflict ends and this save lands IN a main phase (eg movement after turn-order
	// selection), send the FULL remaining turn order so the server's
	// serverCurrentPlayerNamesInTurnOrder stays complete. A single-player list makes
	// page-loading clients rebuild a broken turn order (initLoadGame), which can let a
	// wrong player take the phase. Conflict phases stay single-player as before.
	let allRemainingPlayersInTurnOrder = [nextSinglePlayerUsername]
	let allRemainingPlayerSeats = store.gameflow.turnOrder.length > 0 ? [store.gameflow.turnOrder[0]] : []
	if (rf.MAIN_PHASES.includes(store.gameflow.phase)) {
		const next = getNextCurrentPlayers()
		allRemainingPlayersInTurnOrder = next.allRemainingPlayersInTurnOrder
		allRemainingPlayerSeats = next.allRemainingPlayerSeats
		// getNextCurrentPlayers skips a leading kicked bot, so name that real player
		// as current instead of the bot seat that just headed the conflict order.
		nextSinglePlayerUsername = allRemainingPlayersInTurnOrder[0] || ""
	}

	let postData = {
		action: "saveConflictMove",
		latestUpdate: personal.latestUpdate,
		gameDataB64: gameDataB64,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		BKSN: BKSN,
		conflictPresetData: conflictPresetData,
		saveRewind: saveRewind,
		clientNextPlayerNames: clientNextPlayerNames,
		clientNextPlayerSeats: clientNextPlayerSeats,
		nextSinglePlayerUsername: nextSinglePlayerUsername,
		allRemainingPlayersInTurnOrder: allRemainingPlayersInTurnOrder,
		allRemainingPlayerSeats: allRemainingPlayerSeats,
	}

	// Use this to kickPass another player and remove their flexi time
	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			const errorData = await response.json() // Assuming the server returns JSON error data
			const errorMessage = errorData.error || "Network response was not ok"
			throw new Error(errorMessage)
		}
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			store.viewSettings.showLoader = false
			personal.haltPlay = false
			checkForLatestData()
			return
		}

		// FIRST, TRY TO PROCESS ANY PRE-SET MOVES

		// If the move was directly processed, do normal end of turn stuff
		if (data.checkAnyRemainingConflictDecicions) {
			personal.secondsToNextKickout = data.secondsToNextKickout
			personal.transactionID = data.transactionID || ""
			const isCurrentPlayersArr = data.isCurrentPlayersArr
			let turnorder = []
			for (let i = 0; i < isCurrentPlayersArr.length; i++) {
				let playerIndex = store.players.findIndex((player) => player.name === isCurrentPlayersArr[i])
				if (playerIndex !== -1 && (teams.isTeamGame() || store.players[playerIndex].displayName !== rf.BOT_NAME)) {
					turnorder.push(playerIndex)
				}
			}
			// result = 1(error) or 2(no move found)
			store.allStackData = data.allStackData
			//const _result = processStacks(data.allStackData)
			processStacks(data.allStackData)
			// ONLY NEED to broadcast an update IF conflict has ended, OR moved on from conflict decision
			if (rf.MAIN_PHASES.includes(store.gameflow.phase) || rf.PHASE_CONFLICT_PRAYINGS.includes(store.gameflow.phase) || rf.PHASE_CONFLICT_TURN_ORDERS.includes(store.gameflow.phase)) {
				//const phaseChanged = (result.phaseChanged === true || localPhaseChangedFromConflictDecision)
				const loadedPreMove = await saveAndUpdateNotifictionsAfterStack(false) //, phaseChanged)
				// Broadcast update
				WS.broadcastGameUpdate(wsConnecting)

				store.viewSettings.showLoader = false
				personal.haltPlay = false
				controller.startPlayerTurn(loadedPreMove)
				return
			}

			store.viewSettings.showLoader = false
			personal.haltPlay = false
			controller.startPlayerTurn()
			return
		}
		// Otherwise, if we are STILL in conflict, it must be praying/TO with a decision to make
		else if (rf.PHASE_CONFLICT_PRAYINGS.includes(store.gameflow.phase) || rf.PHASE_CONFLICT_TURN_ORDERS.includes(store.gameflow.phase)) {
			personal.latestUpdate = data.latestUpdate
			window.initData.latestUpdate = data.latestUpdate
			personal.secondsToNextKickout = data.secondsToNextKickout
			personal.transactionID = data.transactionID || ""
			//const isCurrentPlayersArr = data.isCurrentPlayersArr
			/*let turnorder = []
			for (let i = 0; i < isCurrentPlayersArr.length; i++) {
				let playerIndex = store.players.findIndex((player) => player.name === isCurrentPlayersArr[i])
				turnorder.push(playerIndex)
			}
			store.gameflow.turnOrder = [...turnorder]*/
			// Your turn was directly saved in the game data, so now try to process any stacks
			store.allStackData = data.allStackData
			// result = 1(error) or 2(no move found)

			//const result = processStacks(data.allStackData)
			processStacks(data.allStackData)
			//const phaseChanged = result.phaseChanged === true

			const loadedPreMove = await saveAndUpdateNotifictionsAfterStack(false) //, phaseChanged)

			// Broadcast update
			WS.broadcastGameUpdate(wsConnecting)

			store.viewSettings.showLoader = false
			personal.haltPlay = false
			controller.startPlayerTurn(loadedPreMove)
			return
		}
		// Otherwise, you are saving INTO a main phase
		else {
			personal.latestUpdate = data.latestUpdate
			window.initData.latestUpdate = data.latestUpdate
			personal.secondsToNextKickout = data.secondsToNextKickout

			store.allStackData = data.allStackData
			//const result = processStacks(data.allStackData)
			processStacks(data.allStackData)
			// ONLY NEED to broadcast an update IF conflict has ended, OR moved on from conflict decision
			//const phaseChanged = (result.phaseChanged === true || localPhaseChangedFromConflictDecision)
			const loadedPreMove = await saveAndUpdateNotifictionsAfterStack(false) //, phaseChanged)
			// Broadcast update
			WS.broadcastGameUpdate(wsConnecting)

			store.viewSettings.showLoader = false
			personal.haltPlay = false
			controller.startPlayerTurn(loadedPreMove)
			return
		}
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = t("io.saveFailed")
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		const payloadInfo = `turn=${postData.turn}, phase=${postData.phase}, LU=${postData.latestUpdate}, action=${postData.action}`
		const gameInfo = `Game ${personal.gameID} - User ${personal.name || "unknown"} - ${payloadInfo}`
		const errorName = error && error.name ? error.name : "Error"
		const errorMsg = error && error.message ? error.message : String(error)
		const errorStack = error && error.stack ? String(error.stack).substring(0, 1200) : "no stack"
		const browserInfo = typeof navigator !== "undefined" ? navigator.userAgent : "unknown UA"
		sendDiscordWebhook(`RNB conflict move save error - ${gameInfo}: [${errorName}] ${errorMsg} | UA: ${browserInfo} | stack: ${errorStack}`)
		checkForLatestData()
	}
}

export async function savePrePhaseConflict() {
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.haltPlay = true
	store.viewSettings.showLoader = true

	// A live reload can close the conflict panel while its Save button is still
	// in flight in the DOM. Never save a preset from a phase that is no longer a
	// pre-phase conflict.
	if (!rf.ALL_PRE_PHASE_CONFLICTS.includes(store.gameflow.phase)) {
		personal.haltPlay = false
		store.viewSettings.showLoader = false
		return
	}

	let conflictPresetData = ""
	// Derive the conflict's real phase/turn from the row that opened the panel.
	// A live reload can reset the visible pre-phase numbers while it is open.
	const unboundedConflict = store.gameflow.futureUnboundedConflictPhaseNum
	const savingPhase = rf.getBaseConflictPhase(unboundedConflict % 16)
	const baseTurn = store.actualGameState.turn >= 0 ? store.actualGameState.turn : store.gameflow.turn
	const basePhase = store.actualGameState.phase >= 0 ? store.actualGameState.phase : store.gameflow.currentPhase
	const savingTurn = rf.getPrePhaseConflictTurn(baseTurn, basePhase, unboundedConflict)
	const savedConflictPreset = [store.conflictPreset.conflictDecision, store.conflictPreset.prayingDecision, store.conflictPreset.turnOrderDecision]

	if (!Number.isInteger(unboundedConflict) || savingPhase < 0) {
		personal.haltPlay = false
		store.viewSettings.showLoader = false
		return
	}

	// If editing the CURRENT conflict section and choosing to call conflict,
	// process it as an actual conflict call instead of saving a preset
	if (store.conflictPreset.conflictDecision === rf.CONFLICT_DECISION_CONFLICT && savingTurn === store.actualGameState.turn && rf.getBaseConflictPhase(savingPhase) === rf.getBaseConflictPhase(store.actualGameState.phase)) {
		store.gameflow.phase = store.actualGameState.phase
		store.gameflow.turn = store.actualGameState.turn
		controller.endPlayerTurn()
		return
	}

	let conflictPresetMove = {
		turn: savingTurn,
		phase: savingPhase,
		conflictPreset: savedConflictPreset,
	}
	if (teams.isTeamGame()) conflictPresetMove.setAt = Date.now()
	// Now reset the conflict choices
	view.resetConflictPreferences()

	conflictPresetData = funcs.compressData64(conflictPresetMove)

	let csrftoken = funcs.getCookie("csrftoken")

	let BKSN = personal.pov >= 0 ? store.players[personal.pov].name : personal.name

	let postData = {
		action: "saveConflictPreset",
		latestUpdate: personal.latestUpdate,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		BKSN: BKSN,
		conflictPresetData: conflictPresetData,
		savingPhase: savingPhase,
		savingTurn: savingTurn,
	}

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			const errorData = await response.json() // Assuming the server returns JSON error data
			const errorMessage = errorData.error || "Network response was not ok"
			throw new Error(errorMessage)
		}
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			store.viewSettings.showLoader = false
			personal.haltPlay = false
			checkForLatestData()
			return
		}
		// If the move was directly processed, do normal end of turn stuff
		if (data.savedConflictPreset) {
			funcs.importRNBmodel(data.gameDataB64, false)
			personal.currentMoveData = data.currentMoveData
			personal.allMyMoveData = data.allMyMoveData || []
			// The server accepted the save. If its move list was read before this
			// preset was stored (or filters it), keep the saved preset visible.
			if (!personal.allMyMoveData.some((entry) => entry.turn === savingTurn && entry.phase === savingPhase)) {
				personal.allMyMoveData.push({
					turn: savingTurn,
					phase: savingPhase,
					status: "pending",
					username: BKSN,
					conflictPreset: savedConflictPreset,
				})
			}
			personal.gameDataB64 = data.gameDataB64
			store.viewSettings.showLoader = false
			loadCurrentMove()
			personal.haltPlay = false
			controller.startPlayerTurn()
			return
		}
	} catch (error) {
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = t("io.saveFailed")
		const payloadInfo = `turn=${postData.turn}, phase=${postData.phase}, LU=${postData.latestUpdate}, action=${postData.action}, BKSN=${postData.BKSN}`
		const gameInfo = `Game ${personal.gameID} - User ${personal.name || "unknown"} - ${payloadInfo}`
		const errorName = error && error.name ? error.name : "Error"
		const errorMsg = error && error.message ? error.message : String(error)
		const errorStack = error && error.stack ? String(error.stack).substring(0, 1200) : "no stack"
		const browserInfo = typeof navigator !== "undefined" ? navigator.userAgent : "unknown UA"
		sendDiscordWebhook(`RNB pre-phase conflict save error - ${gameInfo}: [${errorName}] ${errorMsg} | UA: ${browserInfo} | stack: ${errorStack}`)
		checkForLatestData()
	}
}

export async function savePrePhaseMain() {
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.haltPlay = true
	store.viewSettings.showLoader = true

	stack.resetStackControlData()
	let conflictPresetData = ""
	let mainPhaseSkipsData = []
	// Only save conflict at the end of a MAIN phase -- IE EVERY TIME, as this only hapens for main phases
	let conflictPresetMoves = []
	// Add the directly upcoming conflict
	//const additionalTurns = Math.floor(store.gameflow.futureUnboundedMainPhaseNum / 16)
	const additionalTurns = 0
	const turnRequired = store.gameflow.turn + additionalTurns
	let conflictPresetMove = {
		turn: turnRequired,
		phase: store.gameflow.phase - rf.PRE_PHASE_OFFSET + 1,
		conflictPreset: [store.conflictPreset.conflictDecision, store.conflictPreset.prayingDecision, store.conflictPreset.turnOrderDecision],
	}

	if (conflictPresetMove.phase === rf.MAX_PHASE_REACHED) {
		conflictPresetMove.phase = rf.PHASE_CONFLICT_PRODUCTION_DECISION
		conflictPresetMove.turn++
	}
	conflictPresetMoves.push(conflictPresetMove)

	if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase)) {
		if (store.conflictPreset.skipWonderPhaseDecision === rf.CONFLICT_SKIP_WONDER_PHASE_SKIP_ALL)
			// Skip Wonder Phase AND THEN PRODUCTION CONFLICT - this will be for the next turn
			conflictPresetMoves.push({
				turn: store.gameflow.turn + 1,
				phase: rf.PHASE_CONFLICT_PRODUCTION_DECISION,
				conflictPreset: [rf.CONFLICT_DECISION_NO_CONFLICT, 0, 0],
			})
	}
	// Add any preset-conflicts
	if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase) || rf.PHASE_WONDERS.includes(store.gameflow.phase)) {
		if (store.conflictPreset.skipProductionPhaseDecision === rf.CONFLICT_SKIP_PRODUCTION_PHASE_SKIP_ALL)
			// Skip Wonder proudction phase AND THEN MOVEMENT Conflict - this will be for the next turn
			conflictPresetMoves.push({
				turn: store.gameflow.turn + 1,
				phase: rf.PHASE_CONFLICT_MOVEMENT_DECISION,
				conflictPreset: [rf.CONFLICT_DECISION_NO_CONFLICT, 0, 0],
			})
	}
	// Team mode saves the choice only when this member touched it, stamped so the last touched choice wins
	if (teams.isTeamGame()) conflictPresetMoves.forEach((move) => (move.setAt = Date.now()))
	if (!teams.isTeamGame() || store.conflictPresetTouched) conflictPresetData = funcs.compressData64(conflictPresetMoves)
	// Finally, add any preset skip moves
	if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase)) {
		if (store.conflictPreset.skipWonderPhaseDecision === rf.CONFLICT_SKIP_WONDER_PHASE_SKIP_ALL || store.conflictPreset.skipWonderPhaseDecision === rf.CONFLICT_SKIP_WONDER_PHASE_SKIP_WONDER_ONLY) {
			// Skip Wonder Phase
			mainPhaseSkipsData.push([store.gameflow.turn, rf.PHASE_WONDER_TO])
		}
	}
	// Add any preset-conflicts
	if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase) || rf.PHASE_WONDERS.includes(store.gameflow.phase)) {
		if (store.conflictPreset.skipProductionPhaseDecision === rf.CONFLICT_SKIP_PRODUCTION_PHASE_SKIP_ALL || store.conflictPreset.skipProductionPhaseDecision === rf.CONFLICT_SKIP_PRODUCTION_PHASE_SKIP_PRODUCTION_ONLY) {
			// Skip proudction phase, and its setup
			mainPhaseSkipsData.push([store.gameflow.turn + 1, rf.PHASE_PRODUCTION_SETUP_TO])
			mainPhaseSkipsData.push([store.gameflow.turn + 1, rf.PHASE_PRODUCTION_TO])
		}
	}
	// Now reset the conflict choices
	view.resetConflictPreferences()

	let csrftoken = funcs.getCookie("csrftoken")

	let actionStack = ""
	// If it is a MAIN PHASE, save the stack - THIS WILL ALWAYS BE A MAIN PHASE
	// Check if any element in the stack is missing OR has a null in its history
	const hasError = store.actionStack.some((subArr) => {
		// 1. Ensure subArr itself isn't undefined/null
		if (!subArr || !subArr.historyEntry) return true

		// 2. Check for nulls inside the history
		return subArr.historyEntry.some((e) => e == null)
	})

	if (hasError) {
		rf.doAdminAlrt("SEND TO ADMIN: ERROR CODE 1 - IO stack error found")
	}

	// A production preset's setup choice is saved as its own move for the setup phase
	let mainStack = store.actionStack
	let setupActionStack = ""
	if (store.gameflow.phase === rf.PRE_PHASE_PRODUCTION) {
		const setupItems = mainStack.filter((a) => a.action === rf.STACK_PRODUCTION_SETUP)
		mainStack = mainStack.filter((a) => a.action !== rf.STACK_PRODUCTION_SETUP)
		if (setupItems.length > 0) setupActionStack = funcs.compressData64(setupItems)
	}
	actionStack = mainStack.length === 0 ? "SKIP" : funcs.compressData64(mainStack)

	let BKSN = personal.pov >= 0 ? store.players[personal.pov].name : personal.name

	let postData = {
		action: "savePrePhaseMain",
		setupActionStack: setupActionStack,
		latestUpdate: personal.latestUpdate,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		//futureTurn: model.getCorrectTurnForPhasePreseet(store.gameflow.turn, store.gameflow.currentPhase, store.gameflow.phase - rf.PRE_PHASE_OFFSET),
		futureTurn: store.gameflow.turn,
		futurePhase: store.gameflow.phase - rf.PRE_PHASE_OFFSET,
		knownArrayLengths: store.knownArrayLengths,
		knownFinalHistoryidx: store.knownFinalHistoryidx,
		playerIndex: personal.pov,
		expectedResPreProduction: store.expectedResPreProduction,
		status: "ACTIVE",
		gameID: personal.gameID,
		actionStack: actionStack,
		mainPhaseSkipsData: mainPhaseSkipsData,
		BKSN: BKSN,
		conflictPresetData: conflictPresetData,
	}

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			const errorData = await response.json() // Assuming the server returns JSON error data
			const errorMessage = errorData.error || "Network response was not ok"
			throw new Error(errorMessage)
		}
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			store.viewSettings.showLoader = false
			personal.haltPlay = false
			checkForLatestData()
			return
		}
		// If your move was saved, then just store that
		if (data.savedMoveForLater) {
			// Remove the preset selection from actions
			context.resetContext()
			store.viewSettings.showLoader = false
			store.gameMessages.successText = t("io.moveSaved")
			// You have just done your stack, so it is loaded. Set this to allow premoves / cancel
			store.stackControl.loadedPreMove = true
			personal.currentMoveData = data.currentMoveData
			personal.allMyMoveData = data.allMyMoveData
			personal.gameDataB64 = data.gameDataB64
			// LEAVE THIS TRUE - otherwise nothing to stop you from playing!
			personal.haltPlay = false
			resetGameStateToLoadedPreMove()
			return
		}
	} catch (error) {
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = t("io.saveFailed")
		const payloadInfo = `turn=${postData.turn}, phase=${postData.phase}, LU=${postData.latestUpdate}, action=${postData.action}, BKSN=${postData.BKSN}`
		const gameInfo = `Game ${personal.gameID} - User ${personal.name || "unknown"} - ${payloadInfo}`
		const errorName = error && error.name ? error.name : "Error"
		const errorMsg = error && error.message ? error.message : String(error)
		const errorStack = error && error.stack ? String(error.stack).substring(0, 1200) : "no stack"
		const browserInfo = typeof navigator !== "undefined" ? navigator.userAgent : "unknown UA"
		sendDiscordWebhook(`RNB pre-phase main save error - ${gameInfo}: [${errorName}] ${errorMsg} | UA: ${browserInfo} | stack: ${errorStack}`)
		checkForLatestData()
	}
}

// By default this is a SUB FUNCTION of another save: it clears the transactionID on success but
// leaves the loader / haltPlay / broadcast to the caller (which usually has its own startPlayerTurn).
// Pass finalize = true when this is the terminal step of a transaction (eg disconnect recovery): it
// then self-completes everything (hide loader, resume play, broadcast) so completion does not depend
// on the caller and a disconnect right after the POST cannot leave the client half-finished.
export async function saveAndUpdateNotifictionsAfterStack(currentPlayerNeedsToFixMove, finalize = false /*phaseChanged*/) {
	const store = useModelStore()
	const personal = usePersonalStore()

	clearUnfinalizedPreMoveBeforeExport()

	// Also clear the stored currentMoveData so loadCurrentMove() below cannot reload
	// the already-cleared preview and bake it into the exported gameDataB64.
	// This prevents the "ghost turn" where a pending player gets an extra turn
	// after an unrelated save (eg admin Save Game, WS broadcast, bot auto-move).
	personal.currentMoveData = {}

	personal.haltPlay = true
	store.viewSettings.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")

	const { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats, pendingPlayersArr } = getNextCurrentPlayers()

	let gameDataB64 = funcs.exportRNBmodel(false)
	personal.gameDataB64 = gameDataB64
	let BKSN = personal.pov >= 0 ? store.players[personal.pov].name : personal.name

	let postData = {
		action: "saveAndUpdateNotifictionsAfterStack",
		latestUpdate: personal.latestUpdate,
		gameDataB64: gameDataB64,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		BKSN: BKSN,
	}

	// Double check this at some point. 
	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		postData.status = "FINISHED"
		postData.winnerUsername = store.players[store.gameflow.fullTurnOrder[0]].name
		postData.winnerSeat = store.gameflow.fullTurnOrder[0]
		postData.saveRewind = false
		postData.data = funcs.exportRNBmodel(true)
		postData.finalPositions = [...store.gameflow.fullTurnOrder]

		const turnOrder = store.gameflow.fullTurnOrder
		const winningPlayerScore = teams.isTeamGame() ? wonder.getTeamTotalScore(teams.teamOf(turnOrder[0])) : wonder.getPlayerTotalScore(turnOrder[0])
		postData.winningPlayerScore = winningPlayerScore
		postData.tournamentData = turnOrder.map((playerIdx, i) => {
			const player = store.players[playerIdx]

			// First player gets [Name], others get [Name, calculatedValue]
			if (i === 0) return [player.name]

			const playerScore = wonder.getPlayerTotalScore(playerIdx)
			const diffValue = Math.ceil((winningPlayerScore - playerScore) / 10)
			return [player.name, diffValue]
		})
	}

	postData.allIsCurrentPlayers = allIsCurrentPlayers
	postData.allRemainingPlayersInTurnOrder = allRemainingPlayersInTurnOrder
	postData.allIsCurrentPlayerSeats = allIsCurrentPlayerSeats
	postData.allRemainingPlayerSeats = allRemainingPlayerSeats
	postData.pendingPlayersArr = pendingPlayersArr
	postData.currentPlayerNeedsToFixMove = currentPlayerNeedsToFixMove
	postData.transactionID = personal.transactionID
	//postData.phaseChanged = phaseChanged // NOT USED

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			const errorData = await response.json() // Assuming the server returns JSON error data
			const errorMessage = errorData.error || "Network response was not ok"
			throw new Error(errorMessage)
		}
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			if (finalize) {
				store.viewSettings.showLoader = false
				personal.haltPlay = false
			}
			return false
		}
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout
		personal.currentMoveData = data.currentMoveData || {}
		personal.allMyMoveData = data.allMyMoveData || []
		// The server cleared its transactionID in this same save, so the transaction is complete here.
		personal.transactionID = ""
		const loadedPreMove = loadCurrentMove()
		if (finalize) {
			store.viewSettings.showLoader = false
			personal.haltPlay = false
			WS.broadcastGameUpdate(null)
		}
		return loadedPreMove
	} catch (error) {
		console.error("Error fetching data:", error)
		sendDiscordWebhook(`saveAndUpdateNotifictionsAfterStack failed: ${error.message}. Game may be in inconsistent state. GameID: ${personal.gameID}`)
		store.gameMessages.errorText = t("io.saveError")
		// Even on failure, don't leave the UI frozen when this was the terminal step.
		if (finalize) {
			store.viewSettings.showLoader = false
			personal.haltPlay = false
		}
		return false
	}
}

export async function cancelPresetMoves(turn, futureUnboundedMainPhaseNum) {
	const store = useModelStore()
	const personal = usePersonalStore()

	// 17 is out of the 0-15 sequence and must not wrap to 1.
	const phase = futureUnboundedMainPhaseNum === rf.PHASE_PRODUCTION_SETUP_TO ? rf.PHASE_PRODUCTION_SETUP_TO : futureUnboundedMainPhaseNum % 16

	personal.haltPlay = true
	store.viewSettings.showLoader = true

	stack.resetStackControlData()

	let csrftoken = funcs.getCookie("csrftoken")

	let BKSN = personal.pov >= 0 ? store.players[personal.pov].name : personal.name

	let postData = {
		action: "cancelPresetMoves",
		latestUpdate: personal.latestUpdate,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		startingTurn: turn,
		startingPhase: phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		BKSN: BKSN,
	}

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			const errorData = await response.json() // Assuming the server returns JSON error data
			const errorMessage = errorData.error || "Network response was not ok"
			throw new Error(errorMessage)
		}
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			return
		}
		// If the move was directly processed, do normal end of turn stuff
		if (data.deletedMoves) {
			funcs.importRNBmodel(data.gameDataB64, false)
			personal.currentMoveData = data.currentMoveData
			personal.allMyMoveData = data.allMyMoveData
			personal.gameDataB64 = data.gameDataB64
			loadCurrentMove()

			store.viewSettings.showLoader = false
			personal.haltPlay = false
			controller.startPlayerTurn()
			return
		}
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = t("io.saveFailed")
		const payloadInfo = `turn=${postData.turn}, phase=${postData.phase}, LU=${postData.latestUpdate}, action=${postData.action}, BKSN=${postData.BKSN}`
		const gameInfo = `Game ${personal.gameID} - User ${personal.name || "unknown"} - ${payloadInfo}`
		const errorName = error && error.name ? error.name : "Error"
		const errorMsg = error && error.message ? error.message : String(error)
		const errorStack = error && error.stack ? String(error.stack).substring(0, 1200) : "no stack"
		const browserInfo = typeof navigator !== "undefined" ? navigator.userAgent : "unknown UA"
		sendDiscordWebhook(`RNB cancel preset moves error - ${gameInfo}: [${errorName}] ${errorMsg} | UA: ${browserInfo} | stack: ${errorStack}`)
	}
}

export async function loadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let currentParam = []
	if (store.history[store.history.length - 1][0] === rf.HIST_REWIND) {
		currentParam = JSON.parse(JSON.stringify(store.history[store.history.length - 1][3]))
	}

	store.clearMessages()
	context.resetContext()

	store.viewSettings.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	if (store.viewSettings.showReplay) {
		store.gameMessages.errorText = t("io.exitReplayFirst")
		store.viewSettings.performingRewind = false
		store.viewSettings.showLoader = false
		return
	}

	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		store.gameMessages.errorText = t("io.gameEnded")
		store.viewSettings.performingRewind = false
		store.viewSettings.showLoader = false
		return
	}

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "loadRewind",
				gameID: personal.gameID,
				latestUpdate: personal.latestUpdate,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			store.viewSettings.performingRewind = false
			return
		}

		// Hide the dropdown
		if (data.errorMessage) {
			store.gameMessages.errorText = data.errorMessage
			store.viewSettings.performingRewind = false
			controller.startPlayerTurn()
		} else {
			funcs.importRNBmodel(data.gameDataB64, false)
			personal.gameDataB64 = data.gameDataB64
			personal.latestUpdate = data.latestUpdate
			window.initData.latestUpdate = data.latestUpdate
			personal.currentMoveData = {}
			personal.allMyMoveData.splice(0)

			if (!currentParam.includes(personal.pov)) currentParam.push(personal.pov)
			if (rf.SUPER_USERS.includes(personal.name)) model.addHistory(rf.HIST_REWIND, -1, 0, [...currentParam])
			else model.addHistory(rf.HIST_REWIND, personal.pov, 0, [...currentParam])

			// Re kick booted players
			for (let i = 0; i < data.missingPlayers.length; i++) {
				for (let j = 0; j < store.players.length; j++) {
					if (store.players[j].name == data.missingPlayers[i]) {
						store.players[j].displayName = rf.BOT_NAME
					}
				}
			}

			// Send back to DB with another save
			updateDataFromLoadRewind()
		}
		store.viewSettings.showLoader = false
	} catch (error) {
		console.error("Error rewinding data:", error)
		store.gameMessages.errorText = t("io.rewindError")
		store.viewSettings.performingRewind = false
	}
}

async function updateDataFromLoadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()

	// Rewinding wipes all trade proposals
	funcs.decompressTradeData("")

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket() // No 'await'! Starts in background.
	}

	store.viewSettings.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	const { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats, pendingPlayersArr } = getNextCurrentPlayers()

	let gameDataB64 = funcs.exportRNBmodel(false)

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "updateDataFromLoadRewind",
				turn: store.gameflow.turn,
				allIsCurrentPlayers: allIsCurrentPlayers, // USED > goes to currentPlayers
				allRemainingPlayersInTurnOrder: allRemainingPlayersInTurnOrder,
				allIsCurrentPlayerSeats: allIsCurrentPlayerSeats,
				allRemainingPlayerSeats: allRemainingPlayerSeats,
				pendingPlayersArr: pendingPlayersArr,
				gameID: personal.gameID,
				phase: store.gameflow.phase,
				gameDataB64: gameDataB64,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		// Broadcast update
		WS.broadcastGameUpdate(wsConnecting)
		WS.broadcastTradeUpdate()

		store.viewSettings.showLoader = false
		store.viewSettings.performingRewind = false
		Bot.removeBotPlayers()
		if (store.gameflow.turnOrder.length === 0) controller.endCurrentPhase()
		//if (store.gameflow.phase !== rf.PHASE_PRODUCTION && store.gameflow.phase !== rf.PHASE_MOVE_PIRATE) store.resetContext()

		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error updating data:", error)
		store.gameMessages.errorText = t("io.updateError")
		store.viewSettings.performingRewind = false
		controller.startPlayerTurn()
	}
}

export async function sendChatMessage(newEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.viewSettings.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")
	try {
		const response = await fetch("/RNB/sendChatMessageRNB/", {
			method: "POST",
			body: JSON.stringify({
				action: "sendChatMessage",
				player: personal.name,
				gameID: personal.gameID,
				newEntry: newEntry,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (!data.chatData) return false
		store.chatData = funcs.decompressChatData(data.chatData)
		WS.broadcastChatUpdate()
		return true
	} catch (error) {
		console.error("Error sending chat:", error)
		return false
	} finally {
		store.viewSettings.showLoader = false
	}
}

export async function reloadChatData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	// Function to fetch data from the database
	try {
		const response = await fetch("/RNB/data/2/", {
			method: "POST",
			body: JSON.stringify({
				gameID: personal.gameID,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})

		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()

		store.chatData = funcs.decompressChatData(data.chatData)
		if (store.viewSettings.showHistory) {
			store.clearHistoryHelpers()
			store.viewSettings.showHistory = false
		}
		store.viewSettings.showChat = true
	} catch (error) {
		console.error("Error fetching data:", error)
	}
}

export async function reloadGameData(updatingFromWSAndCanPlay = false, forceRepair = false, liveRefresh = false) {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")
	const requestedUpdate = personal.latestUpdate
	let applyingLiveRefresh = false
	if (!liveRefresh) store.viewSettings.showLoader = true
	store.clearMessages()

	let oldPhase = store.gameflow.phase
	let oldTurn = store.gameflow.turn
	// If you are in the middle of setting a pre-phase, we must ensure we check against the actual current phase and turn
	if (oldPhase >= rf.PRE_PHASE_OFFSET) {
		oldPhase = store.gameflow.currentPhase
		oldTurn = store.actualGameState.turn
	}
	const oldTurnOrder = [...store.gameflow.turnOrder]

	// Function to fetch data from the database
	try {
		const response = await fetch("/RNB/data/1/", {
			method: "POST",
			body: JSON.stringify({
				gameID: personal.gameID,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})

		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (liveRefresh && (isLiveRefreshBlocked() || String(personal.latestUpdate) !== String(requestedUpdate))) return false
		if (liveRefresh) {
			applyingLiveRefresh = true
			store.viewSettings.showLoader = true
			personal.haltPlay = true
		}
		stack.resetStackControlData()
		const wasInPrePhase = store.gameflow.phase >= rf.PRE_PHASE_OFFSET
		let storedActionStackCopy = []
		let turnOrderNeedsRepair = false
		if (data.finishedGame) funcs.importRNBmodel(data.gameDataB64, false)
		else {
			// If updating from WS, AND mid play, Store the action stack and undo points, then reset, then reload
			storedActionStackCopy = JSON.parse(JSON.stringify(store.actionStack))
			if (store?.actionStack?.some((subArr) => subArr?.historyEntry?.some((e) => e == null))) rf.doAdminAlrt("SEND TO ADMIN: ERROR CODE 2 - IO stack error found")

			funcs.importRNBmodel(data.gameDataB64, false)
			// Clear any stale pre-phase / in-progress data that importRNBmodel doesn't reset
			store.gameflow.currentPhase = store.gameflow.phase
			store.gameflow.futureUnboundedMainPhaseNum = 16
			store.gameflow.futureUnboundedConflictPhaseNum = 16
			store.stackControl.previewingPhase = null

			// Remove this
			store.context.action = rf.ACT_NONE
			store.wholeTurnResetData = funcs.simpleExportWholeRNBmodel()
			window.initData.gameDataB64 = data.gameDataB64
			personal.gameDataB64 = data.gameDataB64

			// A player who already has this main phase in the turn's history has finished it.
			// Drop them from the turn order so a stale preset/save cannot give them a second phase.
			const turnOrderBeforeHistoryFilter = store.gameflow.turnOrder.map((idx) => store.players[idx]?.name).filter(Boolean)
			if (rf.MAIN_PHASES.includes(store.gameflow.phase)) {
				store.gameflow.turnOrder = store.gameflow.turnOrder.filter((idx) => !model.hasPlayerActedInPhaseThisTurn(idx, store.gameflow.phase))
			}
			const turnOrderAfterHistoryFilter = store.gameflow.turnOrder.map((idx) => store.players[idx]?.name).filter(Boolean)
			turnOrderNeedsRepair = model.turnOrderNeedsKickstart(turnOrderBeforeHistoryFilter, turnOrderAfterHistoryFilter)
		}

		resyncKickoutCountdown(data)
		personal.latestUpdate = data.latestUpdate

		window.initData.latestUpdate = data.latestUpdate
		window.initData.secondsToNextKickout = data.secondsToNextKickout
		window.initData.finishedGame = data.finishedGame
		if (data.finishedGame !== undefined) personal.finishedGame = data.finishedGame

		// Check if the load is a rewind
		let loadingFromRewind = false
		let loadedPreMove = false
		// If the turn has gone down, or the turn is the same but the phase has gone down, or turn and phase is same, but new turnorder is now longer
		if (oldTurn > store.gameflow.turn) {
			loadingFromRewind = true
		} else if (oldTurn === store.gameflow.turn) {
			if (rf.phaseOrder(oldPhase) > rf.phaseOrder(store.gameflow.phase)) {
				loadingFromRewind = true
			} else if (oldPhase === store.gameflow.phase && store.gameflow.turnOrder.length > oldTurnOrder.length) {
				loadingFromRewind = true
			}
		}

		personal.currentMoveData = data.currentMoveData || {}
		personal.allMyMoveData = data.allMyMoveData || []

		let repaired = false

		// Transaction recovery: if server has a stuck transaction lock, process stacks and clear it.
		// saveAndUpdateNotifictionsAfterStack clears personal.transactionID itself on success; left as a
		// sub-step (finalize = false) because reloadGameData finishes loading below.
		// Skip if game is already over - no need to process stacks or save
		if (data.transactionID && personal.pov >= 0 && store.gameflow.phase !== rf.PHASE_GAME_OVER) {
			personal.transactionID = data.transactionID
			const allStackData = data.allStackData || []
			store.allStackData = allStackData
			processStacks(allStackData)
			await saveAndUpdateNotifictionsAfterStack(false)
			repaired = true
		}

		// KICKSTART: a main/simul phase with no current players, or a queue that still names
		// a player already filtered out by the history, is only valid mid-saveStackMove.
		// Seeing it on a WS reload means the phase never advanced, so drive it forward now.
		// Skip if a transactionID is set (handled above) or the game is already over.
		if (!data.transactionID && personal.pov >= 0 && store.gameflow.phase !== rf.PHASE_GAME_OVER && (store.gameflow.turnOrder.length === 0 || turnOrderNeedsRepair) && (controller.isSimulPhase() || controller.isMainPhaseAndPseudoSimul())) {
			const allStackData = data.allStackData || []
			store.allStackData = allStackData
			processStacks(allStackData)
			await saveAndUpdateNotifictionsAfterStack(false)
			repaired = true
		}

		// BOT RECOVERY: if the current player is a bot, auto-process to end its turn and advance the game.
		// processStacks already strips/handles bots in all phases (main, conflict decision, praying, TO).
		const firstPlayerIdx = store.gameflow.turnOrder[0]
		if (!teams.isTeamGame() && !data.transactionID && personal.pov >= 0 && store.gameflow.phase !== rf.PHASE_GAME_OVER && Number.isInteger(firstPlayerIdx) && firstPlayerIdx >= 0 && firstPlayerIdx < store.players.length && store.players[firstPlayerIdx].displayName === rf.BOT_NAME) {
			const allStackData = data.allStackData || []
			store.allStackData = allStackData
			processStacks(allStackData)
			await saveAndUpdateNotifictionsAfterStack(false)
			repaired = true
		}

		// BKS can force a repair when it takes a seat: none of the heuristics above
		// fired, but the server's current seat/queue may still be stale. Process the
		// stacks and persist the client's derived current player so it is authoritative.
		if (forceRepair && !repaired && personal.pov >= 0 && (rf.MAIN_PHASES.includes(store.gameflow.phase) || rf.ALL_PHASE_CONFLICTS.includes(store.gameflow.phase))) {
			const allStackData = data.allStackData || []
			store.allStackData = allStackData
			processStacks(allStackData)
			await saveAndUpdateNotifictionsAfterStack(false)
		}

		if (loadingFromRewind) {
			personal.gameDataB64 = data.gameDataB64
			// turn 1 movement phase comes after setup phase
			if (store.gameflow.turn !== 1 && store.gameflow.phase !== rf.PHASE_MOVEMENT_TO) store.gameMessages.successText = t("io.loadedFromRewind")
			store.actionStack.splice(0)
		} else if (wasInPrePhase || !updatingFromWSAndCanPlay || storedActionStackCopy.length === 0 || oldTurn !== store.gameflow.turn || oldPhase !== store.gameflow.phase) {
			loadedPreMove = loadCurrentMove()
		} else {
			let tempMoveData = {
				actionStack: funcs.compressData64(storedActionStackCopy),
			}
			stack.attemptToLoadWholeCurrentMoveStack(tempMoveData, store.gameflow.phase)
			if (store.actionStack.length > 0) {
				loadedPreMove = true
				store.gameMessages.successText = t("io.updatedRedone")
			} else store.gameMessages.successText = t("io.updated")
		}
		personal.haltPlay = false
		store.viewSettings.showLoader = false
		if (updatingFromWSAndCanPlay && personal.canPlay()) {
			context.resetContext()
			highlight.updateAllHighlightsForTransporterMode()
			// Rewinding into choose home tile needs a startPlayerTurnTrigger
			if (store.gameflow.phase === rf.PHASE_CHOOSE_HOME_TILE) controller.startPlayerTurn()
		} else {
			controller.startPlayerTurn(loadedPreMove)
		}
	} catch (error) {
		console.error("Error fetching data:", error)
		if (liveRefresh) {
			if (applyingLiveRefresh) {
				store.viewSettings.showLoader = false
				personal.haltPlay = false
			}
			throw error
		}
	}
}

export async function saveNotes() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	store.gameMessages.errorText = ""

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/RNB/saveNotesRNB/", {
			method: "POST",
			body: JSON.stringify({
				action: "saveNotes",
				player: personal.name,
				gameID: personal.gameID,
				notes: funcs.htmlEscape(personal.notes),
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		const data = await response.json()
		if (data.error) {
			store.gameMessages.errorText = data.error
			store.viewSettings.showLoader = false
			return
		}
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		if (!data.notePosted) {
			store.gameMessages.errorText = t("io.webmasterProblem")
			return
		}
		store.viewSettings.showLoader = false
		if (data.changed && teams.isTeamGame()) WS.broadcastNotesUpdate()
	} catch (error) {
		console.error("Error saving Notes:", error)
		store.gameMessages.errorText = t("io.notesError")
	}
}

export async function loadNotes() {
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")
	try {
		const response = await fetch("/RNB/loadNotesRNB/", {
			method: "POST",
			body: JSON.stringify({ gameID: personal.gameID }),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) return
		const data = await response.json()
		personal.notes = funcs.htmlUnescape(data.notes || "")
		personal.notesNotification = false
	} catch (error) {
		console.error("Error loading Notes:", error)
	}
}

// Simply saves as a no kickout missing ALSO FOR GRAVE GAME OVER
export async function resign() {
	/* ONLY GET HERE WITH 0 HEX ACTIONS USED */
	const store = useModelStore()
	const personal = usePersonalStore()

	store.viewSettings.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify({
				gameID: personal.gameID,
				action: "resign",
				user: personal.name,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		if (data.secondsToNextKickout !== undefined) personal.secondsToNextKickout = data.secondsToNextKickout
		return data
	} catch (error) {
		console.error("Error resiging:", error)
		store.gameMessages.errorText = t("io.resignError")
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		return null
	}
}

export async function kickout() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	const kickedPlayerObj = controller.timedOutPlayerObj()
	const kickedPlayerIndex = controller.timedOutPlayerIndex()

	var postData = {
		action: "kickout",
		gameID: personal.gameID,
		kickedName: kickedPlayerObj.name,
		kickedSeat: kickedPlayerIndex,
		latestUpdate: personal.latestUpdate,
		// A super-user (BotKickStarter) votes as the seat it is currently POV-ing
		BKSN: personal.pov >= 0 ? store.players[personal.pov].name : personal.name,
	}

	try {
		const response = await fetch("/RNB/processRNBturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.syncError) {
			store.gameMessages.errorText = t("io.olderVersion")
			store.viewSettings.showLoader = false
			checkForLatestData()
			return
		}
		if (data.voteCast) {
			store.kickoutVotesData = typeof data.votesData === "string" ? JSON.parse(data.votesData || "{}") : data.votesData || {}
			if (data.threshold) store.kickoutVoteThreshold = data.threshold
			store.viewSettings.showLoader = false
			store.gameMessages.successText = t("io.kickoutVoteRecorded")
			return data
		}

		// Only update latestUpdate and secondsToNextKickout here.
		// The caller (actionPlayerKickout in RNBbot.js) handles all local state changes
		// (removing transporters/goods, updating displayName, filtering turnOrders)
		// using timedOutPlayerIndex. This avoids double-modification and index mismatch.
		personal.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		store.viewSettings.showLoader = false
		return data
	} catch (error) {
		console.error("Error kicking:", error)
		rf.doAdminAlrt("Error Kicking")
		store.viewSettings.showLoader = false
		checkForLatestData()
	}
}

export async function saveZoom() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let csrftoken = funcs.getCookie("csrftoken")

	let zoomLevel = store.refSize / 100

	try {
		const response = await fetch("/RNB/saveZoomRNB/", {
			method: "PUT",
			body: JSON.stringify({
				action: "zoom",
				zoomLevel: String(zoomLevel),
				playerNumber: personal.pov,
				allPlayers: personal.trainingGame,
				gameID: personal.gameID,
			}),
			headers: {
				Accept: "application/json",
				"Content-Type": "application/json; charset=UTF-8",
				"X-CSRFToken": csrftoken,
			},
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
	} catch (error) {
		console.error("Error zooming:", error)
	}
}

export async function castVote(topic) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.viewSettings.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	let postData = {
		action: "castVote", // USED
		topic: topic, // USED
		gameID: personal.gameID, // USED
	}

	try {
		const response = await fetch("/RNB/castVote/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			store.gameMessages.errorText = t("io.contactAdmin")
			throw new Error("Network response was not ok")
		}
		const data = await response.json()

		store.viewSettings.showLoader = false
		if (data.voteChanged === true) {
			store.gameMessages.successText = t("io.voteSaved")

			if (topic === rf.DELETE_VOTE_TOPIC) {
				personal.votedToDelete = true
				store.deleteVotesData = JSON.parse(data.votesData)
				if (data.redirect_url) window.location.href = data.redirect_url
			} else if (topic === rf.STATS_EXCLUDE_VOTE_TOPIC) {
				personal.votedToExclude = true
				store.statsExcludeVotesData = JSON.parse(data.votesData)
			}
		} else store.gameMessages.errorText = t("io.contactAdmin")
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = t("io.contactAdmin")
		return false
	}
}

function resyncKickoutCountdown(data) {
	const personal = usePersonalStore()
	if (data.secondsToNextKickout != null) personal.secondsToNextKickout = Number(data.secondsToNextKickout)
	if (data.kickoutRequired != null) personal.kickoutRequired = Number(data.kickoutRequired)
	if (Array.isArray(data.KickoutFlexiDataArray)) window.initData.KickoutFlexiDataArray = data.KickoutFlexiDataArray
	clearInterval(personal.kickoutCountdownIntervalTimer)
	clearInterval(personal.kickoutFlexiCountdownIntervalTimer)
	if (personal.finishedGame || personal.trainingGame) return
	if (personal.secondsToNextKickout <= 1200) personal.kickoutCountdownIntervalTimer = setInterval(view.kickoutTimerTicker, 1000)
	if (personal.kickoutRequired === 1) {
		const name = controller.currentPlayerObj()?.name
		const used = (window.initData.KickoutFlexiDataArray || []).find((entry) => entry[0] === name)?.[1] || 0
		personal.flexiSecondsToNextKickout = Math.max(0, 86400 - used + personal.secondsToNextKickout)
		personal.kickoutFlexiCountdownIntervalTimer = setInterval(view.kickoutFlexiTimerTicker, 1000)
	}
}

function isLiveRefreshBlocked() {
	const store = useModelStore()
	const personal = usePersonalStore()
	return Boolean(personal.haltPlay || store.viewSettings.showLoader || store.viewSettings.showReplay || store.viewSettings.generatingReplay || store.viewSettings.performingRewind)
}

export const checkForLatestData = createResyncQueue(async () => {
	const personal = usePersonalStore()
	if (personal.trainingGame || personal.tutorial || window.initData?.spoilerFree || !personal.gameID || personal.gameID < 0) return
	if (isLiveRefreshBlocked()) return false
	const requestedUpdate = personal.latestUpdate
	let csrftoken = funcs.getCookie("csrftoken")
	const response = await fetch("/RNB/data/3/", {
		method: "POST",
		body: JSON.stringify({
			gameID: personal.gameID,
			latestUpdate: personal.latestUpdate,
		}),
		headers: { "X-CSRFToken": csrftoken },
	})

	if (!response.ok) {
		throw new Error("Network response was not ok")
	}
	const data = await response.json()
	if (isLiveRefreshBlocked() || String(personal.latestUpdate) !== String(requestedUpdate)) return false
	if (data.gameDoesNotExist === true) location.reload()
	if (data.notesNotification !== undefined) personal.notesNotification = data.notesNotification
	if (data.latest === true) {
		resyncKickoutCountdown(data)
		return
	}
	return await reloadGameData(personal.canPlay(), false, true)

})

export async function submitStatsExcludeConsent() {
	//const store = useModelStore()
	//const personal = usePersonalStore()

	await simulateServer("submitStatsExcludeConsent")
}

async function simulateServer(flag) {
	const store = useModelStore()
	rf.doAdminAlrt(flag)
	store.viewSettings.showLoader = true
	await funcs.sleep(500)
	store.viewSettings.showLoader = false
}

export async function copyGameToNewPracticeGame() {
	const store = useModelStore()
	const personal = usePersonalStore()

	const historyCopy = [...store.history]
	let data
	try {
		const cutoff = Math.max(0, Math.min(store.history.length, store.replayStep.computedHistoryIndex))
		store.history = store.history.slice(0, cutoff)
		data = funcs.exportRNBmodel(false)
	} finally {
		store.history = historyCopy
	}

	var csrftoken = funcs.getCookie("csrftoken")
	try {
		const response = await fetch("/createGameCopy/", {
			method: "POST",
			body: JSON.stringify({
				action: "copyGame",
				gameID: personal.gameID,
				pov: personal.pov,
				turn: store.gameflow.turn,
				phase: store.gameflow.phase,
				data,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		return await response.json()
	} catch (error) {
		console.error("Error copying RNB game:", error)
		return null
	}
}


export function processStacks(allStackData) {
	const store = useModelStore()
	let needToStop = 0
	let phaseChanged = false
	while (needToStop === 0) {
		// PROCESS MAIN PHASE
		store.wholeTurnResetData = funcs.simpleExportWholeRNBmodel()
		if (rf.MAIN_PHASES.includes(store.gameflow.phase)) {
			// Recovery: turnOrder may contain -1 placeholders if it was rebuilt from incomplete arrays
			store.gameflow.turnOrder = store.gameflow.turnOrder.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < store.players.length)
			// In multiplayer, skip bot players when processing stacks sequentially.
			// Team mode keeps bot seats because their teammate plays both seats.
			if (!teams.isTeamGame()) {
				while (store.gameflow.turnOrder.length > 0 && store.players[store.gameflow.turnOrder[0]].displayName === rf.BOT_NAME) {
					store.gameflow.turnOrder.shift()
				}
			}
			productionSetup.dropPlayersWithoutChoices()

			let errorFree = processMainMoveStacks(allStackData)
			// If there WAS an error, exit, save, send notification
			if (!errorFree) {
				// Reset to the start of the turn
				funcs.simpleImportWholeRNBmodel(store.wholeTurnResetData, false)
				needToStop = 1
				return {
					needToStop: 1,
					phaseChanged: phaseChanged,
				}
			}
			// If there were no errors, but there IS a current player, then that player has not submitted anything yet
			if (errorFree && store.gameflow.turnOrder.length > 0) {
				needToStop = 2
				return {
					needToStop: 2,
					phaseChanged: phaseChanged,
				}
			}
			// If there are no current players, then end the phase
			if (store.gameflow.turnOrder.length === 0) {
				// This also sets up the next phase TO
				controller.endCurrentPhase()
				phaseChanged = true
			}
		}
		// PROCESS CONFLICT PHASE
		else if (rf.ALL_PHASE_CONFLICTS.includes(store.gameflow.phase)) {
			// This only shows if there was an error or not, NOT why it stopped.
			// But actually we only stop if someone wants a choice. So that must be the reason.

			if (rf.PHASE_CONFLICT_DECISIONS.includes(store.gameflow.phase)) {
				const result = processConflictMoveStacks(allStackData)
				// If any error is found, alrt again
				if (result !== 0) {
					needToStop = 1
					rf.doAdminAlrt(`Error processing conflict, please submit bug report. Error code: ${result}`)
					return {
						needToStop: 1,
						phaseChanged: phaseChanged,
					}
				}
				// If we are in conflict decision, someone must have not set it, so need to stop
				if (rf.PHASE_CONFLICT_DECISIONS.includes(store.gameflow.phase)) {
					needToStop = 2
					return {
						needToStop: 2,
						phaseChanged: true,
					}
				}
				// Otherwise, carry on to the next check
			}
			if (rf.PHASE_CONFLICT_PRAYINGS.includes(store.gameflow.phase)) {
				//const result2 = processConflictMoveStacks(allStackData)
				processConflictMoveStacks(allStackData)
				// If more than 1 player left, need a move
				if (store.gameflow.turnOrder.length > 1) {
					needToStop = 2
					return {
						needToStop: 2,
						phaseChanged: phaseChanged,
					}
				}
				// Otherwise, with a single player left, process that
				if (store.gameflow.turnOrder.length === 1) {
					controller.processOnePlayerLeftDuringConflict()
					phaseChanged = true
					needToStop = 2
					return {
						needToStop: 2,
						phaseChanged: phaseChanged,
					}
				}
				// If all remaining players were bots and got processed, advance the phase
				if (store.gameflow.turnOrder.length === 0) {
					controller.processOnePlayerLeftDuringConflict()
					phaseChanged = true
					needToStop = 2
					return {
						needToStop: 2,
						phaseChanged: phaseChanged,
					}
				}
			}

			if (rf.PHASE_CONFLICT_TURN_ORDERS.includes(store.gameflow.phase)) {
				//const result3 = processConflictMoveStacks(allStackData)
				processConflictMoveStacks(allStackData)
				// If more than 1 player left, need a move
				if (store.gameflow.turnOrder.length > 1) {
					needToStop = 2
					return {
						needToStop: 2,
						phaseChanged: phaseChanged,
					}
				}
				// Otherwise, with a single player left, process that
				if (store.gameflow.turnOrder.length === 1) {
					controller.processOnePlayerLeftDuringConflict()
					phaseChanged = true
					// Don't return here — processOnePlayerLeftDuringConflict transitions
					// to a main phase. Let the loop continue so processMainMoveStacks
					// can pick up pre-set moves for the first player in the new turn order.

						// Same — let the loop continue to handle the new main phase
					// This code might prevent an extra turn being processed. 
					// But might also stop the first player from correctly being processed. 
					/*needToStop = 2
					return {
						needToStop: 2,
						phaseChanged: phaseChanged,
					}*/
				}
				// If all remaining players were bots and got processed, advance the phase
				if (store.gameflow.turnOrder.length === 0) {
					controller.processOnePlayerLeftDuringConflict()
					phaseChanged = true
					// Same — let the loop continue to handle the new main phase
					// This code might prevent an extra turn being processed. 
					// But might also stop the first player from correctly being processed. 
					/*needToStop = 2
					return {
						needToStop: 2,
						phaseChanged: phaseChanged,
					}*/
				}
			}
		} else if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
			return {
				needToStop: 0,
				phaseChanged: false,
			}
		} else rf.doAdminAlrt(`Error: unexpected phase ${store.gameflow.phase}`)
	}

	return {
		needToStop: needToStop,
	}
}

export function processMainMoveStacks(allStackData) {
	const store = useModelStore()
	const personal = usePersonalStore()

	// A player whose phase is already in this turn's history has finished it,
	// even if a preset is still stored or the turn order was rebuilt around them.
	// Keep the local player's unfinalized preview, which is their turn in progress.
	store.gameflow.turnOrder = store.gameflow.turnOrder.filter((idx) => (idx === personal.pov && store.stackControl.loadedPreMove) || !model.hasPlayerActedInPhaseThisTurn(idx, store.gameflow.phase))

	// Drop their stored preset for this phase too, otherwise it is replayed.
	const activeNames = new Set(store.gameflow.turnOrder.map((idx) => store.players[idx].name))
	for (let i = allStackData.length - 1; i >= 0; i--) {
		const data = allStackData[i]
		if (data.turn === store.gameflow.turn && data.phase === store.gameflow.phase && !activeNames.has(data.username)) allStackData.splice(i, 1)
	}

	// NO! DO NOT SKIP OUT OF ORDER!
	// Otherwise we end up being unable to cancel the skip move if we're not first in TO
	/*
	// Process any skip entries for the current turn/phase regardless of turn order position
	// This handles cases where a skip preset was saved but turnOrder[0] hasn't submitted yet
	let skipIndex = allStackData.findIndex((data) => data.actionStack === "SKIP" && data.turn === store.gameflow.turn && data.phase === store.gameflow.phase)
	while (skipIndex !== -1) {
		const skipData = allStackData[skipIndex]
		const playerIndex = store.players.findIndex((p) => p.name === skipData.username)
		if (playerIndex !== -1 && store.gameflow.turnOrder.includes(playerIndex)) {
			if (rf.PHASE_PRODUCTIONS.includes(store.gameflow.phase)) model.addHistory(rf.HIST_NO_PRODUCTION_ACTIONS, playerIndex, 0, [])
			else if (rf.PHASE_MOVEMENTS.includes(store.gameflow.phase)) model.addHistory(rf.HIST_NO_MOVEMENT_ACTIONS, playerIndex, 0, [])
			else if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase)) model.addHistory(rf.HIST_NO_BUILDING_ACTIONS, playerIndex, 0, [])
			else if (rf.PHASE_WONDERS.includes(store.gameflow.phase)) model.addHistory(rf.HIST_NO_WONDER_ACTIONS, playerIndex, 0, [])

			allStackData.splice(skipIndex, 1)
			store.allStackData = allStackData
			store.gameflow.turnOrder = store.gameflow.turnOrder.filter((idx) => idx !== playerIndex)
		} else {
			// Skip entry for a player not in turnOrder, remove it to avoid infinite loop
			allStackData.splice(skipIndex, 1)
			store.allStackData = allStackData
		}
		skipIndex = allStackData.findIndex((data) => data.actionStack === "SKIP" && data.turn === store.gameflow.turn && data.phase === store.gameflow.phase)
	}
		*/

	// Find out if there's data for the next player that matches the current turn/phase
	let nextDataIndex = -1
	if (store.gameflow.turnOrder.length > 0) nextDataIndex = allStackData.findIndex((data) => data.turn === store.gameflow.turn && data.phase === store.gameflow.phase && data.username === store.players[store.gameflow.turnOrder[0]].name)
	while (nextDataIndex !== -1) {
		const nextData = allStackData[nextDataIndex]

		// Presets are kept for a couple of phases, so a player who already finished
		// this phase (eg a preset applied just after a conflict) must not play it again.
		// Consume the stale entry so it cannot resurface on a later stack pass.
		// The local player's loaded preview is not a completed move.
		const actingPlayerIndex = store.gameflow.turnOrder[0]
		if (!(actingPlayerIndex === personal.pov && store.stackControl.loadedPreMove) && model.hasPlayerActedInPhaseThisTurn(actingPlayerIndex, store.gameflow.phase)) {
			allStackData.splice(nextDataIndex, 1)
			store.allStackData = allStackData
			store.gameflow.turnOrder.shift()
			productionSetup.dropPlayersWithoutChoices()
			if (store.gameflow.turnOrder.length > 0) nextDataIndex = allStackData.findIndex((data) => data.turn === store.gameflow.turn && data.phase === store.gameflow.phase && data.username === store.players[store.gameflow.turnOrder[0]].name)
			else nextDataIndex = -1
			continue
		}

		// First, check for a skipped move
		if (nextData.actionStack === "SKIP") {
			if (rf.PHASE_PRODUCTIONS.includes(store.gameflow.phase)) model.addHistory(rf.HIST_NO_PRODUCTION_ACTIONS, store.gameflow.turnOrder[0], 0, [])
			else if (rf.PHASE_MOVEMENTS.includes(store.gameflow.phase)) model.addHistory(rf.HIST_NO_MOVEMENT_ACTIONS, store.gameflow.turnOrder[0], 0, [])
			else if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase)) model.addHistory(rf.HIST_NO_BUILDING_ACTIONS, store.gameflow.turnOrder[0], 0, [])
			else if (rf.PHASE_WONDERS.includes(store.gameflow.phase)) model.addHistory(rf.HIST_NO_WONDER_ACTIONS, store.gameflow.turnOrder[0], 0, [])

			// Remove the data from the stack
			allStackData.splice(nextDataIndex, 1)
			store.allStackData = allStackData
			store.gameflow.turnOrder.shift()
			productionSetup.dropPlayersWithoutChoices()
			if (store.gameflow.turnOrder.length > 0) nextDataIndex = allStackData.findIndex((data) => data.turn === store.gameflow.turn && data.phase === store.gameflow.phase && data.username === store.players[store.gameflow.turnOrder[0]].name)
			else nextDataIndex = -1
			continue
		}

		let importedStack
		try {
			importedStack = funcs.decompressData64(nextData.actionStack)
		} catch {
			rf.doAdminAlrt(`Decompress failed for ${nextData.username} turn: ${nextData.turn} phase: ${nextData.phase}`)
			return false
		}
		let result = stack.verifyAndPerformStack(importedStack, true, nextData)
		// If there is an error here, break and notify the player
		if (result.verified === false) {
			rf.doAdminConsolLg(`Error processing stack for ${nextData.username} turn: ${nextData.turn} phase: ${nextData.phase}`)
			return false
		}

		if (result.verified === true) {
			// If you processed movement, make sure all geese are dropped
			if (rf.PHASE_MOVEMENTS.includes(store.gameflow.phase)) {
				model.dropAllGeeseForPlayerIndex(store.gameflow.turnOrder[0])
			}

			// Remove the data from the stack
			allStackData.splice(nextDataIndex, 1)
			store.allStackData = allStackData
			store.gameflow.turnOrder.shift()
			productionSetup.dropPlayersWithoutChoices()
			if (store.gameflow.turnOrder.length > 0) nextDataIndex = allStackData.findIndex((data) => data.turn === store.gameflow.turn && data.phase === store.gameflow.phase && data.username === store.players[store.gameflow.turnOrder[0]].name)
			else nextDataIndex = -1
		}
	}

	// In multiplayer, remove any bot players that remain at the front of the turn order
	// (team mode keeps kicked seats: their teammate plays both seats).
	if (!teams.isTeamGame() && store.gameflow.turnOrder.length > 0) {
		while (store.gameflow.turnOrder.length > 0 && store.players[store.gameflow.turnOrder[0]].displayName === rf.BOT_NAME) {
			store.gameflow.turnOrder.shift()
		}
	}

	return true
}

// Team mode: either teammate may submit a conflict decision; the latest touched submission wins.
function findConflictPresetEntry(allStackData, unitSeat, turn, phase) {
	const store = useModelStore()
	if (!teams.isTeamGame()) {
		const username = store.players[unitSeat]?.name
		return allStackData.find((data) => data.turn === turn && data.phase === phase && data.username === username) ?? null
	}
	const usernames = new Set(teams.teamMembers(teams.teamOf(unitSeat)).map((seat) => store.players[seat].name))
	let best = null
	let bestStamp = -1
	for (const data of allStackData) {
		if (data.turn !== turn || data.phase !== phase || data.actionStack || !usernames.has(data.username)) continue
		const stamp = typeof data.setAt === "number" ? data.setAt : -1
		if (stamp > bestStamp) {
			best = data
			bestStamp = stamp
		}
	}
	return best
}

// Return 0 for no error, or flag if error found (except only 0 is returned, apparently)
export function processConflictMoveStacks(allStackData) {
	const store = useModelStore()
	const teamGame = teams.isTeamGame()
	const unitSeats = teamGame ? teams.allUnitSeats() : store.players.map((_p, idx) => idx)
	// const conflictPreset = [callingConflict T=1,F=0, prayingDecisionVal wait=0,cash=1,pray=2, turnOrderDecisionVal 0/Early/Late]
	// First find out if there's any conflict, or any wait & see
	if (rf.PHASE_CONFLICT_DECISIONS.includes(store.gameflow.phase)) {
		let conflictResult = Array(unitSeats.length).fill(-1)
		for (let u = 0; u < unitSeats.length; u++) {
			const presetEntry = findConflictPresetEntry(allStackData, unitSeats[u], store.gameflow.turn, store.gameflow.phase)
			if (presetEntry && presetEntry.conflictPreset) conflictResult[u] = presetEntry.conflictPreset[0]
		}
		// Kicked seats: normal multiplayer bots always choose "no conflict"; in team mode only a fully inactive team does.
		for (let u = 0; u < unitSeats.length; u++) {
			const members = teamGame ? teams.teamMembers(teams.teamOf(unitSeats[u])) : [unitSeats[u]]
			if (members.every((seat) => store.players[seat].displayName === rf.BOT_NAME)) conflictResult[u] = rf.CONFLICT_DECISION_NO_CONFLICT
		}

		// Firstly, if ANYONE has ALREADY called conflict, move to conflict praying
		if (conflictResult.includes(rf.CONFLICT_DECISION_CONFLICT)) {
			// Add history for units who called conflict
			const conflictPlayerIndexes = conflictResult.reduce((acc, val, idx) => (val === rf.CONFLICT_DECISION_CONFLICT ? [...acc, unitSeats[idx]] : acc), [])
			model.addHistory(rf.HIST_CHOOSE_CONFLICT, -1, 0, [...conflictPlayerIndexes])
			// Go to the next phase - DECISION > PRAYING
			store.gameflow.phase++
			controller.startPhase()
			return 0
		}
		// Check all conflict presets have been filled in
		// If not, it could be a rewind deleting data. So go to "conflict wait & see"
		if (conflictResult.includes(-1) || conflictResult.includes(0)) {
			// Set the turn order with the missing units
			let missingConflictDecisions = []
			for (let i = 0; i < conflictResult.length; i++) {
				if (conflictResult[i] === -1 || conflictResult[i] === 0) missingConflictDecisions.push(unitSeats[i])
			}
			store.gameflow.fullTurnOrder = [...unitSeats]
			store.gameflow.turnOrder = [...missingConflictDecisions]

			return 0
		}
		// If every entry is 1, then there is no conflict
		if (conflictResult.every((c) => c === 1)) {
			// Go to the next phase - DECISION > PRAYING
			if (rf.PHASE_CONFLICT_PRODUCTIONS.includes(store.gameflow.phase)) store.gameflow.phase = rf.PHASE_PRODUCTION_SETUP_TO
			else if (rf.PHASE_CONFLICT_MOVEMENTS.includes(store.gameflow.phase)) store.gameflow.phase = rf.PHASE_MOVEMENT_TO
			else if (rf.PHASE_CONFLICT_BUILDINGS.includes(store.gameflow.phase)) store.gameflow.phase = rf.PHASE_BUILDING_TO
			else if (rf.PHASE_CONFLICT_WONDERS.includes(store.gameflow.phase)) store.gameflow.phase = rf.PHASE_WONDER_TO
			store.gameflow.fullTurnOrder = [...store.gameflow.wonderTurnOrder]
			store.gameflow.turnOrder = teams.expandTeamOrder(store.gameflow.fullTurnOrder)

			controller.startPhase()
			return 0
		}

		// That should be it
		rf.doAdminAlrt(`Error processing conflict for turn ${store.gameflow.turn} phase ${store.gameflow.phase} conflictResult: ${JSON.stringify(conflictResult)}`)
	}

	// Otherwise, someone has chosen conflict, so try to process prayer presets
	if (rf.PHASE_CONFLICT_PRAYINGS.includes(store.gameflow.phase)) {
		// data is stored under decision. So compare currentPhase-1 wtih stored phase
		// Recovery: turnOrder may contain -1 placeholders if it was rebuilt from incomplete arrays
		store.gameflow.turnOrder = store.gameflow.turnOrder.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < store.players.length)
		// In multiplayer, bots always cash in praying (team mode kept seats are played by the survivor)
		if (!teamGame) {
			while (store.gameflow.turnOrder.length > 1 && store.players[store.gameflow.turnOrder[0]].displayName === rf.BOT_NAME) {
				wonder.cashInPraying(controller.currentPlayerIndex(), true)
				store.gameflow.turnOrder.shift()
			}
			// If the last remaining player is a bot, process it too so
			// newWonderPrayingOrder is fully populated before phase advance
			if (store.gameflow.turnOrder.length === 1 && store.players[store.gameflow.turnOrder[0]].displayName === rf.BOT_NAME) {
				wonder.cashInPraying(controller.currentPlayerIndex(), true)
				store.gameflow.turnOrder.shift()
			}
		}

		if (store.gameflow.turnOrder.length === 0) return 0
		let nextEntry = store.gameflow.turnOrder.length > 0 ? findConflictPresetEntry(allStackData, store.gameflow.turnOrder[0], store.gameflow.turn, store.gameflow.phase - 1) : null
		// Only process if there's data AND more than 1 player to move

		while (nextEntry && store.gameflow.turnOrder.length > 1) {
			const prayerPreset = nextEntry.conflictPreset[1]
			// Check if we are in prayers phase
			if (store.gameflow.newWonderPrayingOrder.length > 0) {
				// If no preset, stop processing
				if (prayerPreset === rf.CONFLICT_PRAYING_WAIT_AND_SEE) {
					return 0
				}
				if (prayerPreset === rf.CONFLICT_PRAYING_CASH_IN) {
					wonder.cashInPraying(controller.currentPlayerIndex(), true)
					store.gameflow.turnOrder.shift()
				} else if (prayerPreset === rf.CONFLICT_PRAYING_KEEP_PRAYING) {
					wonder.keepPraying(controller.currentPlayerIndex(), true)
					store.gameflow.turnOrder.shift()
				}

				nextEntry = store.gameflow.turnOrder.length > 1 ? findConflictPresetEntry(allStackData, store.gameflow.turnOrder[0], store.gameflow.turn, store.gameflow.phase - 1) : null
			}
		}
	}
	// Otherwise we are in TO phase
	if (rf.PHASE_CONFLICT_TURN_ORDERS.includes(store.gameflow.phase)) {
		// data is stored under decision. So compare currentPhase-1 wtih stored phase
		// Recovery: turnOrder may contain -1 placeholders if it was rebuilt from incomplete arrays
		store.gameflow.turnOrder = store.gameflow.turnOrder.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < store.players.length)
		// In multiplayer, bots always choose earliest turn order (team mode kept seats are played by the survivor)
		if (!teamGame) {
			while (store.gameflow.turnOrder.length > 1 && store.players[store.gameflow.turnOrder[0]].displayName === rf.BOT_NAME) {
				wonder.setNewTurnOrderPosition(controller.currentPlayerIndex(), -1, true, false, true)
				store.gameflow.turnOrder.shift()
			}
		}

		if (store.gameflow.turnOrder.length === 0) return 0
		let nextEntry = findConflictPresetEntry(allStackData, store.gameflow.turnOrder[0], store.gameflow.turn, store.gameflow.phase - 2)
		// Only process if there's data AND more than 1 player to move
		while (nextEntry && store.gameflow.turnOrder.length > 1) {
			const turnOrderDecisionVal = nextEntry.conflictPreset[2]
			// If no preset, stop processing
			if (turnOrderDecisionVal === rf.CONFLICT_TURN_ORDER_WAIT_AND_SEE) {
				return 0
			}
			if (turnOrderDecisionVal === rf.CONFLICT_TURN_ORDER_EARLIEST) {
				wonder.setNewTurnOrderPosition(controller.currentPlayerIndex(), -1, true, false, true)
				store.gameflow.turnOrder.shift()
			} else if (turnOrderDecisionVal === rf.CONFLICT_TURN_ORDER_LATEST) {
				wonder.setNewTurnOrderPosition(controller.currentPlayerIndex(), -1, false, true, true)
				store.gameflow.turnOrder.shift()
			}
			if (store.gameflow.turnOrder.length > 1) nextEntry = findConflictPresetEntry(allStackData, store.gameflow.turnOrder[0], store.gameflow.turn, store.gameflow.phase - 2)
			else {
				controller.processOnePlayerLeftDuringConflict()
				nextEntry = null
			}
		}
	}
	return 0 // error free
}

export function loadCurrentMove() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.pov < 0) return false
	// Reset conflict preferences to defaults first, then override with preset if one exists
	view.resetConflictPreferences()
	const currentMoveData = personal.currentMoveData

	if (Object.keys(currentMoveData).length === 0) return false
	if (currentMoveData.actionStack === "SKIP") {
		store.stackControl.loadedPreMove = true
		store.stackControl.loadedPreMoveIsSkip = true
		return true
	}
	if (rf.MAIN_PHASES.includes(store.gameflow.phase) && currentMoveData.actionStack !== "" && personal.pov >= 0) {
		// Reload the pre-move for the current phase whenever the player is still in the turn
		// order (current or pending) — this is what lets them see / continue it when opening
		// the game, and lets the pre-set flow redo the already-done pre-moves.
		// Skip it if they already completed this phase this turn: loading it again would
		// apply a prefix/suffix of the move a second time (the "two movement phases" bug).
		if (currentMoveData.turn === store.gameflow.turn && currentMoveData.phase === store.gameflow.phase && currentMoveData.username === store.players[personal.pov].name && store.gameflow.turnOrder.includes(personal.pov) && !model.hasPlayerActedInPhaseThisTurn(personal.pov, store.gameflow.phase)) {
			// A recovery reload can reach here twice; keep the reset snapshot free of the first preview.
			clearUnfinalizedPreMoveBeforeExport()
			// Dedicated snapshot: processStacks() overwrites wholeTurnResetData while catching up,
			// but any later save must still roll back to this clean pre-preview state.
			store.stackControl.preMoveResetData = funcs.simpleExportWholeRNBmodel()
			stack.attemptToLoadWholeCurrentMoveStack(currentMoveData, store.gameflow.phase)
			if (store.actionStack.length > 0) {
				store.stackControl.loadedPreMove = true
				store.stackControl.loadedPreMoveIsSkip = false
			} else {
				// Empty stack means it was a skip/no-op pre-move
				store.stackControl.loadedPreMove = true
				store.stackControl.loadedPreMoveIsSkip = true
			}
			// If loading the pre-move ended the game, save it so all players see game over
			if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
				saveGame(false, false)
			}
		}
	}
	// Otherwise match the pre-set conflict settings
	else if (rf.ALL_PHASE_CONFLICTS.includes(store.gameflow.phase)) {
		if (currentMoveData.conflictPreset && currentMoveData.conflictPreset.length === 3 && currentMoveData.turn === store.gameflow.turn && currentMoveData.phase >= store.gameflow.phase - rf.PHASE_LOOKBACK_AMOUNT && currentMoveData.username === store.players[personal.pov].name) {
			store.conflictPreset.conflictDecision = currentMoveData.conflictPreset[0]
			store.conflictPreset.prayingDecision = currentMoveData.conflictPreset[1]
			store.conflictPreset.turnOrderDecision = currentMoveData.conflictPreset[2]
		}
	}
	return true
}

export function resetGameStateToLoadedPreMove() {
	const store = useModelStore()
	const personal = usePersonalStore()
	funcs.importRNBmodel(personal.gameDataB64, false)
	// When resetting the game, save the DEFINITIVELY KNOWN lengths
	stack.saveKnownLengths()

	store.gameflow.currentPhase = store.gameflow.phase
	loadCurrentMove()
}

export function saveActualGameState() {
	const store = useModelStore()
	store.actualGameState.turn = store.gameflow.turn
	store.actualGameState.phase = store.gameflow.phase
}

/*export function previewPresetPhase(futureUnboundedMainPhaseNum) {
	const store = useModelStore()
	const personal = usePersonalStore()

	saveActualGameState()
	resetGameStateToLoadedPreMove()
	store.gameflow.currentPhase = store.gameflow.phase
	const futureMainPhaseNum = futureUnboundedMainPhaseNum % 16
	store.gameflow.phase = futureMainPhaseNum + rf.PRE_PHASE_OFFSET
	store.gameflow.futureUnboundedMainPhaseNum = futureUnboundedMainPhaseNum
	let processingPhase = store.gameflow.currentPhase
	while (![rf.PHASE_BUILDING_TO, rf.PHASE_MOVEMENT_TO, rf.PHASE_PRODUCTION_TO, rf.PHASE_WONDER_TO].includes(processingPhase)) {
		processingPhase--
		if (processingPhase === 0) processingPhase = 16
	}
	processingPhase = (processingPhase + 4) % 16
	let moveFound = true
	while (moveFound && processingPhase !== futureMainPhaseNum) {
		if (rf.PHASE_PRODUCTIONS.includes(processingPhase)) {
			store.gameflow.turn++
		}
		moveFound = false
		let turnRequired = store.gameflow.turn
		const prePhaseData = personal.allMyMoveData.find((entry) => entry.phase === processingPhase && entry.turn === turnRequired)
		if (prePhaseData) {
			moveFound = true
			stack.attemptToLoadWholeCurrentMoveStack(prePhaseData, processingPhase)
		}
		processingPhase = (processingPhase + 4) % 16
	}
	// If at the START of prod pre phase, increment turn now
	if (rf.PHASE_PRODUCTIONS.includes(futureMainPhaseNum)) {
		store.gameflow.turn++
	}
	// Also load the target phase itself
	{
		let turnRequired = store.gameflow.turn
		const prePhaseData = personal.allMyMoveData.find((entry) => entry.phase === futureMainPhaseNum && entry.turn === turnRequired)
		if (prePhaseData) {
			stack.attemptToLoadWholeCurrentMoveStack(prePhaseData, futureMainPhaseNum)
		}
	}
	store.stackControl.previewingPhase = futureUnboundedMainPhaseNum
}
*/
// Pre-phase previews: run the start of production, including this player's preset
// setup choice. advanceTurn is false when previewing the current turn from setup.
// deferForSetup: when presetting production with a setup choice still to make, stop
// before primaries produce; productionSetup.finishPresetSetup runs them afterwards.
export function simulateProductionStart(deferForSetup = false, advanceTurn = true) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (advanceTurn) {
		// At end of wonder phase, add a neutral brick
		wonder.addBrickToWonder_core(8, [])
		store.gameflow.turn++
		produce.doMineProduction(false, [], true)
	} else productionSetup.resolveSetupMineOutputs(true)
	model.resetBuildingsAfterProduction()
	const turnRequired = store.gameflow.turn
	const setupData = personal.allMyMoveData.find((entry) => entry.phase === rf.PHASE_PRODUCTION_SETUP_TO && entry.turn === turnRequired)
	store.context.productionSetupPending = false
	if (setupData) stack.attemptToLoadWholeCurrentMoveStack(setupData, rf.PHASE_PRODUCTION_SETUP_TO)
	else if (deferForSetup && (store.gameOptions.useManagement || store.gameOptions.useElectricity) && productionSetup.hasChoices(personal.pov)) {
		store.context.productionSetupPending = true
		return
	}
	controller.performAllPreProductionExceptMines()
	store.context.researchHexIDpossibilities = produce.findAllResearchHexIDpossibilities(personal.pov)
}

export function backFromPreview() {
	const store = useModelStore()
	resetGameStateToLoadedPreMove()
	store.gameflow.phase = store.gameflow.currentPhase
	store.stackControl.previewingPhase = null
}

export async function cancelPreviewAndRedo() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const phase = store.stackControl.previewingPhase
	store.stackControl.previewingPhase = null
	resetGameStateToLoadedPreMove()
	store.gameflow.phase = store.gameflow.currentPhase
	const futureMainPhaseNum = phase % 16
	const turnRequired = model.getCorrectTurnForPhasePreseet(store.gameflow.turn, store.gameflow.phase, futureMainPhaseNum)
	await cancelPresetMoves(turnRequired, phase)
	// After cancel completes, enter pre-phase panel for this phase
	// We need to call the same logic as presetMainPhase in ActionAreaPrePhase
	saveActualGameState()
	resetGameStateToLoadedPreMove()
	store.gameflow.currentPhase = store.gameflow.phase
	const fromSetup = store.gameflow.currentPhase === rf.PHASE_PRODUCTION_SETUP_TO
	store.gameflow.phase = futureMainPhaseNum + rf.PRE_PHASE_OFFSET
	store.gameflow.futureUnboundedMainPhaseNum = phase
	let processingPhase = store.gameflow.currentPhase
	while (![rf.PHASE_BUILDING_TO, rf.PHASE_MOVEMENT_TO, rf.PHASE_PRODUCTION_TO, rf.PHASE_WONDER_TO].includes(processingPhase)) {
		processingPhase--
		if (processingPhase === 0) processingPhase = 16
	}

	processingPhase = (processingPhase + 4) % 16
	let moveFound = true
	while (moveFound && processingPhase !== futureMainPhaseNum) {
		if (rf.PHASE_PRODUCTIONS.includes(processingPhase)) {
			simulateProductionStart(false, !(fromSetup && processingPhase === rf.PHASE_PRODUCTION_TO))
		}

		moveFound = false
		let turnRequired = store.gameflow.turn
		const prePhaseData = personal.allMyMoveData.find((entry) => entry.phase === processingPhase && entry.turn === turnRequired)
		if (prePhaseData) {
			moveFound = true
			stack.attemptToLoadWholeCurrentMoveStack(prePhaseData, processingPhase)
			if (rf.PHASE_PRODUCTIONS.includes(processingPhase)) {
				store.context.historyObj.splice(0)
				store.context.historyObj.push([])
				produce.doAutoSecondaryProduction(false)
				model.addHistory(rf.HIST_POST_PRODUCTION, -1, 0, [...store.context.historyObj])
				model.resetBuildingsAfterProduction()
			}
			if (rf.PHASE_MOVEMENTS.includes(processingPhase)) {
				model.dropAllGeeseForPlayerIndex(personal.pov)
			}
			processingPhase = (processingPhase + 4) % 16
		}
	}

	if (rf.PHASE_PRODUCTIONS.includes(futureMainPhaseNum)) {
		simulateProductionStart(true, !(fromSetup && futureMainPhaseNum === rf.PHASE_PRODUCTION_TO))
	}
	// Save remainingMoves so the intermediate phase processing above is not undone
	// This may fix allowing too many moves?
	const savedRemainingMoves = model.getAllInGameTransporters().map((t) => t.remainingMoves)
	controller.startPlayerMainPhasePreTurn()
	for (let i = 0; i < model.getAllInGameTransporters().length; i++) {
		model.getAllInGameTransporters()[i].remainingMoves = savedRemainingMoves[i]
	}
}

// ===== PLAYER TRADE FUNCTIONS =====

export async function proposeTrade(targetIdx, yourResIDs, theirResIDs) {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/RNB/processTrade/", {
			method: "POST",
			body: JSON.stringify({
				action: "proposeTrade",
				gameID: personal.gameID,
				latestUpdate: personal.latestUpdate,
				turn: store.gameflow.turn,
				phase: store.gameflow.phase,
				targetIdx: targetIdx,
				yourResIDs: yourResIDs,
				theirResIDs: theirResIDs,
				BKSN: personal.pov >= 0 ? store.players[personal.pov].name : personal.name,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (data.syncError) return
		if (data.tradeError) {
			store.gameMessages.actionError = data.tradeError
			return
		}
		if (data.playerTradeData) funcs.decompressTradeData(data.playerTradeData)
		WS.broadcastTradeUpdate()
	} catch (error) {
		console.error("Error proposing trade:", error)
	}
}

export async function acceptTrade(tradeEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/RNB/processTrade/", {
			method: "POST",
			body: JSON.stringify({
				action: "acceptTrade",
				gameID: personal.gameID,
				latestUpdate: personal.latestUpdate,
				turn: store.gameflow.turn,
				phase: store.gameflow.phase,
				tradeEntry: tradeEntry,
				BKSN: personal.pov >= 0 ? store.players[personal.pov].name : personal.name,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (data.syncError) {
			store.gameMessages.actionError = t("io.olderVersion")
			await checkForLatestData()
			return
		}
		if (data.tradeError) {
			store.gameMessages.actionError = data.tradeError
			// A stale offer is removed server-side; refresh it and tell the other clients
			if (data.playerTradeData) {
				funcs.decompressTradeData(data.playerTradeData)
				WS.broadcastTradeUpdate()
			}
			return
		}
		if (data.success) {
			if (data.playerTradeData) funcs.decompressTradeData(data.playerTradeData)
			await checkForLatestData()
			WS.broadcastGameUpdate()
			WS.broadcastTradeUpdate()
		}
	} catch (error) {
		console.error("Error accepting trade:", error)
	}
}

export async function rejectTrade(tradeEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/RNB/processTrade/", {
			method: "POST",
			body: JSON.stringify({
				action: "rejectTrade",
				gameID: personal.gameID,
				latestUpdate: personal.latestUpdate,
				turn: store.gameflow.turn,
				phase: store.gameflow.phase,
				tradeEntry: tradeEntry,
				BKSN: personal.pov >= 0 ? store.players[personal.pov].name : personal.name,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (data.syncError) return
		if (data.playerTradeData) funcs.decompressTradeData(data.playerTradeData)
		WS.broadcastTradeUpdate()
	} catch (error) {
		console.error("Error rejecting trade:", error)
	}
}

export async function cancelTrade(tradeEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/RNB/processTrade/", {
			method: "POST",
			body: JSON.stringify({
				action: "cancelTrade",
				gameID: personal.gameID,
				latestUpdate: personal.latestUpdate,
				turn: store.gameflow.turn,
				phase: store.gameflow.phase,
				tradeEntry: tradeEntry,
				BKSN: personal.pov >= 0 ? store.players[personal.pov].name : personal.name,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (data.syncError) return
		if (data.playerTradeData) funcs.decompressTradeData(data.playerTradeData)
		WS.broadcastTradeUpdate()
	} catch (error) {
		console.error("Error cancelling trade:", error)
	}
}

export async function reloadTradeData() {
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/RNB/data/4/", {
			method: "POST",
			body: JSON.stringify({
				gameID: personal.gameID,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		funcs.decompressTradeData(data.playerTradeData)
	} catch (error) {
		console.error("Error fetching trade data:", error)
	}
}
