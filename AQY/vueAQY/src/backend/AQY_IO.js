import * as view from "../js/AQYview"
import { createResyncQueue } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"
import * as funcs from "../js/AQYfuncs.js"
import * as WS from "./AQYwebsocket.js"
import * as controller from "../js/AQYcontroller.js"
import * as rf from "../js/AQYreference.js"
import * as model from "../js/AQYmodel.js"
import * as Bot from "../js/AQYbot.js"
import * as city from "../js/AQYcity.js"

import { useModelStore } from "../stores/AQYstore.js"

import { usePersonalStore } from "../stores/AQYpersonal.js"

import i18n from "../i18n"

export { SUPER_USERS } from "../../../../Lobby/static/Lobby/common/superUsers.js"
export const DEBUG_USERS = ["BotKickStarter", "mihai_dev", "admin"]

export async function copyGameToNewPracticeGame() {
	const store = useModelStore()
	const personal = usePersonalStore()

	// Export the visible replay position with the history cut at that point.
	const historyCopy = [...store.history]
	let data
	try {
		store.history = store.history.slice(0, store.replayStep + 1)
		data = funcs.exportModel(true)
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
		console.error("Error copying AQY game:", error)
		return null
	}
}


export async function saveGame(saveRewind, saveContext = false, deleteMoves = false) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false
	store.topMenuViews.retrySave = null

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let exportData = funcs.exportModel(saveContext, false)
	//if (saveContext) exportData = funcs.exportModel(true)

	let postData = {
		action: "save",
		latestUpdate: personal.latestUpdate,
		data: exportData,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		saveRewind: saveRewind,
		deleteMoves: deleteMoves,
	}

	if (window.initData.gameData === "") postData.mapTiles = [...store.mapData.seed]

	// SHOULD BE NON-SIMUL
	if (store.gameflow.turnOrder.length > 0) {
		postData.nextPlayer = [store.players[store.gameflow.turnOrder[0]].name] // USED > goes to currentPlayers
		postData.nextPlayerSeats = [store.gameflow.turnOrder[0]]
	} else {
		// THIS IS JUST AN EMERGENCY CHECK ??
		store.gameflow.turnOrder.push(0)
		postData.nextPlayer = [store.players[store.gameflow.turnOrder[0]].name]
		postData.nextPlayerSeats = [store.gameflow.turnOrder[0]]
		rf.doAdminAlrt("RE-EXPORT")
		postData.data = funcs.exportModel()
	}

	if (controller.isSimulPhase(store.gameflow.phase)) {
		const filteredNames = store.players.filter((player) => player.displayName != rf.BOT_NAME).map((player) => player.displayName)
		const nonBotSeats = store.players.map((player, index) => (player.displayName != rf.BOT_NAME ? index : null)).filter((index) => index !== null)

		postData.nextPlayer = filteredNames //.join(",")
		postData.nextPlayerSeats = nonBotSeats
	}

	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		postData.status = "FINISHED" // USED
		let finalRes = model.endGame_core()
		postData.winner = finalRes[1] // USED
		postData.saveRewind = false

		let finalPositions = []
		//for (let i = 0; i < finalRes.length; i++) finalPositionsNames.push(store.players[finalRes[i][0]].name)
		finalPositions.push([...finalRes[1]])
		if (finalRes.length > 2) finalPositions.push([...finalRes[2]])
		postData.finalPositions = finalPositions
	}

	if (personal.pov >= 0) postData.checkName = store.players[personal.pov].name
	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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
		if (data.syncError) {
			store.topMenuViews.showLoader = false
			store.topMenuViews.retrySave = null
			store.topMenuViews.rewindErrorText = i18n.global.t("io.olderVersionRefresh")
			recoverFailedSave()
			return false
		}
		personal.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		// If pre move, stop here, process the move, and go back into the save
		if (data.preMove) {
			let preMoveJSON = funcs.decompressData(data.preMove)
			let errorFound = false
			if (preMoveJSON.phase !== store.gameflow.phase + 10) {
				errorFound = true
				rf.doAdminAlrt("Pre Move Phase Mismatch Error")
			}
			if (preMoveJSON.playerIndex !== controller.currentPlayerIndex()) {
				errorFound = true
				rf.doAdminAlrt("Pre Move Player Mismatch Error")
			}
			// If no error found, process the move, and stop this function early
			if (!errorFound) {
				let gameSavedDueModelEndGame = model.processPreMove(preMoveJSON)
				if (!gameSavedDueModelEndGame) return await saveGame(true, false, false)
				return true
			}
		}

		store.topMenuViews.showLoader = false
		personal.haltPlay = false

		// Broadcast update
		WS.broadcastGameUpdate(wsConnecting).catch((err) => console.warn("Broadcast failed:", err))

		await controller.startPlayerTurn()
		return true
	} catch (error) {
		console.error("Error fetching data:", error)
		store.topMenuViews.showLoader = false
		store.topMenuViews.rewindErrorText = i18n.global.t("io.errorSavingGame")
		store.topMenuViews.retrySave = () => saveGame(saveRewind, saveContext, deleteMoves)
		rf.doAdminAlrt(i18n.global.t("io.errorSavingGame"))
		recoverFailedSave()
		return false
	}
}

export async function sendNotification(name) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let postData = {
		action: "sendNotification",
		status: "ACTIVE",
		gameID: personal.gameID,
		nextPlayer: [name],
		nextPlayerSeats: [store.players.findIndex((player) => player.name === name)],
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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

		store.topMenuViews.showLoader = false
		personal.haltPlay = false

		WS.broadcastGameUpdate(wsConnecting)

		await controller.startPlayerTurn()
	} catch (error) {
		console.error("Error fetching data:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorSavingGame"))
		recoverFailedSave()
	}
}

export async function savePreTurn(prePhase, data) {
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false
	store.topMenuViews.retrySave = null
	const retryData = JSON.parse(JSON.stringify(data))

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let postData = {
		action: "preTurn",
		latestUpdate: personal.latestUpdate,
		data: funcs.compressData(data),
		prePhase: prePhase,
		gameID: personal.gameID,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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
		if (data.syncError) {
			store.topMenuViews.showLoader = false
			store.topMenuViews.retrySave = null
			store.topMenuViews.rewindErrorText = i18n.global.t("io.olderVersionRefresh")
			recoverFailedSave()
			return
		}

		store.topMenuViews.showLoader = false
		personal.haltPlay = false
		model.resetPreMove()
		store.players[personal.pov].preMoves.splice(0)
		store.players[personal.pov].preMoves = [...funcs.decompressData(data.data)]
	} catch (error) {
		console.error("Error saving pre-move:", error)
		store.topMenuViews.showLoader = false
		store.topMenuViews.rewindErrorText = i18n.global.t("io.errorSavingPreMove")
		store.topMenuViews.retrySave = () => savePreTurn(prePhase, retryData)
		rf.doAdminAlrt(i18n.global.t("io.errorSavingPreMove"))
		recoverFailedSave()
	}
}

export async function sendProposeTrade(selectedOpponent, yourResources, opponentsResources, yourPromise, opponentsPromise) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let moveData = funcs.simpleExportPlayerCityTurnData(personal.pov, true)

	let postData = {
		action: "proposeTrade",
		latestUpdate: personal.latestUpdate,
		selectedOpponent: selectedOpponent,
		yourResources: yourResources,
		opponentsResources: opponentsResources,
		yourPromise: yourPromise,
		opponentsPromise: opponentsPromise,
		gameID: personal.gameID,
		BKSN: store.players[personal.pov].name,
		moveData: moveData,
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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

		if (data.endMoveError) {
			store.clearVars()
			store.clearMessages()
			store.gameMessages.errorText = i18n.global.t("io.tradeAlreadyFinished", {
				name: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[selectedOpponent].colour) + `">${store.players[selectedOpponent].displayName}</span></div>`,
			})
			store.topMenuViews.showLoader = false
			personal.haltPlay = false
			return
		}
		if (data.resourceError) {
			store.clearVars()
			store.clearMessages()
			store.gameMessages.errorText = i18n.global.t("io.tradeNoResources", {
				name: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[selectedOpponent].colour) + `">${store.players[selectedOpponent].displayName}</span></div>`,
			})
			store.topMenuViews.showLoader = false
			personal.haltPlay = false
			return
		}
		if (data.success) {
			store.clearMessages()
			store.clearVars()
			//store.gameMessages.successText = `Your trade has been sent to 	<div class="playerScoreSummaryDiv"><span class="mainEntryPlayerNewTurn" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[selectedOpponent].colour)">{{ store.players[selectedOpponent].displayName }}</span>
			//	</div>" + store.players[selectedOpponent].displayName`
			store.gameMessages.successText = i18n.global.t("io.tradeSentTo", {
				name: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[selectedOpponent].colour) + `">${store.players[selectedOpponent].displayName}</span></div>`,
			})

			// Just a proposal, so no need to force update
			funcs.decompressTradeData(data.playerTradeData, false)

			store.gameMessages.successText = i18n.global.t("io.tradeProposedTo", { name: store.players[selectedOpponent].displayName })
			store.topMenuViews.showLoader = false
			personal.haltPlay = false

			WS.broadcastGameUpdate(wsConnecting)
		}
	} catch (error) {
		console.error("Error fetching data:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorProposingTrade"))
		recoverFailedSave()
	}
}

export async function acceptTrade(entry) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let moveData = funcs.simpleExportPlayerCityTurnData(personal.pov, true)

	let postData = {
		action: "acceptTrade",
		latestUpdate: personal.latestUpdate,
		gameID: personal.gameID,
		BKSN: store.players[personal.pov].name,
		moveData: moveData,
		entry: entry,
	}
	try {
		const response = await fetch("/AQY/processAQYturn/", {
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

		if (data.endMoveError) {
			store.clearVars()
			store.topMenuViews.rewindErrorText = i18n.global.t("io.acceptTradeAlreadyFinished", { name: store.players[entry[0]].displayName })
			store.topMenuViews.showLoader = false
			personal.haltPlay = false
			return
		}
		if (data.resourceError) {
			store.clearVars()
			store.topMenuViews.rewindErrorText = i18n.global.t("io.acceptTradeNoResources", { name: store.players[entry[0]].displayName })
			store.topMenuViews.showLoader = false
			personal.haltPlay = false
			return
		}
		if (data.tradeExistError) {
			store.clearVars()
			store.topMenuViews.rewindErrorText = i18n.global.t("io.tradeNoLongerExists")
			store.topMenuViews.showLoader = false
			personal.haltPlay = false
			return
		}
		if (data.success) {
			// CHECK LOCKED DATA ON IMPORT AND UPDATE
			store.clearVars()
			// Trade accepted, so force update
			funcs.decompressTradeData(data.playerTradeData, true)

			//store.gameMessages.successText = "Your trade has been proposed to " + store.players[selectedOpponent].displayName
			store.topMenuViews.showLoader = false
			personal.haltPlay = false

			WS.broadcastGameUpdate(wsConnecting)
		}
	} catch (error) {
		console.error("Error fetching data:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorProcessingTrade"))
		recoverFailedSave()
	}
}

export async function rejectTrade(entry) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let postData = {
		action: "rejectTrade",
		latestUpdate: personal.latestUpdate,
		gameID: personal.gameID,
		BKSN: store.players[personal.pov].name,
		entry: entry,
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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

		if (data.success) {
			store.clearVars()
			// Trade rejected, so no need to force an update
			funcs.decompressTradeData(data.playerTradeData, false)
			store.gameMessages.successText = i18n.global.t("io.tradeRejectedWith", {
				name: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[entry[0]].colour) + `">${store.players[entry[0]].displayName}</span></div>`,
			})

			//store.gameMessages.successText = "Your trade has been proposed to " + store.players[selectedOpponent].displayName
			store.topMenuViews.showLoader = false
			personal.haltPlay = false

			WS.broadcastGameUpdate(wsConnecting)
		}
	} catch (error) {
		console.error("Error fetching data:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorRejectingTrade"))
		recoverFailedSave()
	}
}

export async function markPromiseComplete(playerIndex, promise) {
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let postData = {
		action: "markPromiseComplete",
		latestUpdate: personal.latestUpdate,
		gameID: personal.gameID,
		BKSN: store.players[personal.pov].name,
		idx: playerIndex,
		promise: promise,
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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

		if (data.success) {
			//let reversedPromise = promise.slice(0, 2).reverse().concat(promise.slice(2));
			// Remove promise localls
			for (let i = 0; i < store.players.length; i++) {
				for (let j = 0; j < store.players[i].promises.length; j++) {
					if (store.players[i].promises[j] === promise) store.players[i].promises.splice(j, 1)
					//if(store.players[i].promises[j] === reversedPromise) store.players[i].promises.splice(j,1)
				}
			}

			store.topMenuViews.showLoader = false
			personal.haltPlay = false
		}
	} catch (error) {
		console.error("Error fetching data:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorMarkingPromiseComplete"))
		recoverFailedSave()
	}
}

export async function saveSimulTurn(playerIndex) {
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false
	store.topMenuViews.retrySave = null

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let moveData = funcs.simpleExportPlayerCityTurnData(playerIndex)
	//if (saveContext) exportData = funcs.exportModel(true)

	let postData = {
		action: "saveSimulMove",
		latestUpdate: personal.latestUpdate,
		moveData: moveData,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		BKSN: store.players[personal.pov].name,
	}

	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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

		if (data.syncError) {
			store.topMenuViews.showLoader = false
			store.topMenuViews.retrySave = null
			store.topMenuViews.rewindErrorText = i18n.global.t("io.olderVersionRefresh")
			recoverFailedSave()
			return
		}
		// If not ready
		if (!data[data.length - 1].allReady) {
			store.gameflow.turnOrder.splice(0)
			for (let i = 0; i < data[0].ready.length; i++) {
				if (!data[0].ready[i]) store.gameflow.turnOrder.push(i)
			}
		} else {
			// Reload the data
			let timestamps = []
			for (let i = 0; i < store.players.length; i++) {
				funcs.simpleImportPlayerCityTurnData(i, data[i].content)
				timestamps.push(data[i].timestamp)
			}
			// Process end of simul city phase (do famine, history)
			city.processEndOfSimulTurn(timestamps)

			// End the city phase
			controller.endCurrentPhase()
			// save the game
			const saved = await saveGame(true, false, true)
			if (!saved || store.topMenuViews.retrySave) return
		}

		store.topMenuViews.showLoader = false
		personal.haltPlay = false
	} catch (error) {
		console.error("Error fetching data:", error)
		store.topMenuViews.showLoader = false
		store.topMenuViews.rewindErrorText = i18n.global.t("io.errorSavingGame")
		store.topMenuViews.retrySave = () => saveSimulTurn(playerIndex)
		rf.doAdminAlrt(i18n.global.t("io.errorSavingGame"))
		recoverFailedSave()
	}
}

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

export async function kickstartGame() {
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.haltPlay = true
	store.topMenuViews.showLoader = true
	saveFailed = false
	store.topMenuViews.retrySave = null

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let postData = {
		action: "kickstartGame",
		latestUpdate: personal.latestUpdate,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		BKSN: store.players[personal.pov].name,
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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

		if (data.syncError) {
			store.topMenuViews.showLoader = false
			store.topMenuViews.retrySave = null
			store.topMenuViews.rewindErrorText = i18n.global.t("io.olderVersionRefresh")
			recoverFailedSave()
			return
		}
		// If not ready
		if (!data[data.length - 1].allReady) {
			store.gameflow.turnOrder.splice(0)
			for (let i = 0; i < data[0].ready.length; i++) {
				if (!data[0].ready[i]) store.gameflow.turnOrder.push(i)
			}
		} else {
			// Reload the data
			let timestamps = []
			for (let i = 0; i < store.players.length; i++) {
				funcs.simpleImportPlayerCityTurnData(i, data[i].content)
				timestamps.push(data[i].timestamp)
			}
			// Process end of simul city phase (do famine, history)
			city.processEndOfSimulTurn(timestamps)

			// End the city phase
			controller.endCurrentPhase()
			// save the game
			const saved = await saveGame(true, false, true)
			if (!saved || store.topMenuViews.retrySave) return
		}

		store.topMenuViews.showLoader = false
		personal.haltPlay = false
	} catch (error) {
		console.error("Error fetching data:", error)
		store.topMenuViews.showLoader = false
		store.topMenuViews.rewindErrorText = i18n.global.t("io.errorSavingGame")
		store.topMenuViews.retrySave = () => kickstartGame()
		rf.doAdminAlrt(i18n.global.t("io.errorSavingGame"))
		recoverFailedSave()
	}
}

export async function sendChatMessage(newEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.topMenuViews.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")
	try {
		const response = await fetch("/AQY/sendChatMessage/", {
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
		// TODO - move this?
		WS.broadcastChatUpdate()
		return true
	} catch (error) {
		console.error("Error sending chat:", error)
		return false
	} finally {
		store.topMenuViews.showLoader = false
	}
}

export async function reloadGameData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")
	store.topMenuViews.showLoader = true

	// Function to fetch data from the database
	try {
		const response = await fetch("/AQY/data/1/", {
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
		funcs.importModel(data.gameData, false)
		personal.secondsToNextKickout = data.secondsToNextKickout
		personal.latestUpdate = data.latestUpdate
		if (data.preMove) {
			store.players[personal.pov].preMoves.splice(0)
			store.players[personal.pov].preMoves = [...funcs.decompressData(data.preMove)]
		}
		store.topMenuViews.showLoader = false
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error fetching data:", error)
	}
}

/** THIS ONLY COMES FROM WS. THIS UPDATES TRADE OFFERS, SO ONLY FORCE UPDATE WITH A FLAG */
export async function reloadTradeData() {
	//const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")
	//store.topMenuViews.showLoader = true

	// Function to fetch data from the database
	try {
		const response = await fetch("/AQY/data/4/", {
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
		// This only comes from WS, so only update with flag
		funcs.decompressTradeData(data.playerTradeData, false)
		//store.topMenuViews.showLoader = false
	} catch (error) {
		console.error("Error fetching data:", error)
	}
}

export async function reloadChatData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	// Function to fetch data from the database
	try {
		const response = await fetch("/AQY/data/2/", {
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
		store.topMenuViews.showChat = true
	} catch (error) {
		console.error("Error fetching data:", error)
	}
}

export async function saveNotes() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.topMenuViews.showLoader = true
	store.gameMessages.errorText = ""

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/AQY/saveNotes/", {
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
			store.topMenuViews.showLoader = false
			return
		}
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		if (!data.notePosted) {
			rf.doAdminAlrt(i18n.global.t("io.problemEmailWebmaster"))
			return
		}
		store.topMenuViews.showLoader = false
	} catch (error) {
		console.error("Error saving Notes:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorSavingNotes"))
	}
}

export async function loadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.topMenuViews.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	if (store.topMenuViews.showReplay) {
		store.topMenuViews.rewindErrorText = i18n.global.t("io.exitReplayFirst")
		store.topMenuViews.performingRewind = false
		store.topMenuViews.showLoader = false
		return
	}

	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		store.topMenuViews.rewindErrorText = i18n.global.t("io.gameEnded")
		store.topMenuViews.performingRewind = false
		store.topMenuViews.showLoader = false
		return
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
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
		if (data.syncError) {
			store.topMenuViews.rewindErrorText = i18n.global.t("io.olderVersionRefresh")
			store.topMenuViews.performingRewind = false
			return
		}

		// Hide the dropdown
		if (data.errorMessage) {
			store.topMenuViews.rewindErrorText = data.errorMessage
			store.topMenuViews.performingRewind = false
			controller.startPlayerTurn()
		} else {
			funcs.importModel(data.gameData, false)
			personal.latestUpdate = data.latestUpdate

			model.addHistory(rf.HIST_REWIND, -1, 0, [personal.pov])

			// Re kick booted players
			for (let i = 0; i < data.missingPlayers.length; i++) {
				for (let j = 0; j < store.players.length; j++) {
					if (store.players[j].name == data.missingPlayers[i]) {
						store.players[j].displayName = rf.BOT_NAME
						//model.players[j].score = 0
					}
				}
			}

			// Send back to DB with another save
			updateDataFromLoadRewind()
		}
		store.topMenuViews.showLoader = false
	} catch (error) {
		console.error("Error rewinding data:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorRewindingGame"))
		store.topMenuViews.performingRewind = false
	}
}

async function updateDataFromLoadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	store.topMenuViews.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")
	// IF AT THE END OF NON-SIMUL PHASE, SET UP NEXT PLAYER

	try {
		const response = await fetch("/AQY/processAQYturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "updateDataFromLoadRewind",
				turn: store.gameflow.turn,
				nextPlayer: [store.players[store.gameflow.turnOrder[0]].name], // USED > goes to currentPlayers
				nextPlayerSeats: [store.gameflow.turnOrder[0]],
				gameID: personal.gameID,
				phase: store.gameflow.phase,
				gameData: funcs.exportModel(),
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		personal.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout
		store.topMenuViews.showLoader = false
		store.topMenuViews.performingRewind = false
		Bot.removeBotPlayers()
		if (store.gameflow.turnOrder.length === 0) controller.endCurrentPhase()
		//if (store.gameflow.phase !== rf.PHASE_PRODUCTION && store.gameflow.phase !== rf.PHASE_MOVE_PIRATE) store.resetContext()
		controller.startPlayerTurn()
		WS.broadcastGameUpdate(wsConnecting)
	} catch (error) {
		console.error("Error updating data:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorUpdatingGame"))
		store.topMenuViews.performingRewind = false
		controller.startPlayerTurn()
	}
}

// Simply saves as a no kickout missing ALSO FOR GRAVE GAME OVER
export async function resign(lossDueToGraves) {
	/* ONLY GET HERE WITH 0 HEX ACTIONS USED */
	const store = useModelStore()
	const personal = usePersonalStore()

	store.topMenuViews.showLoader = true
	saveFailed = false
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/AQY/processAQYturn/", {
			method: "POST",
			body: JSON.stringify({
				gameID: personal.gameID,
				action: "resign",
				user: personal.name,
				lossDueToGraves: lossDueToGraves,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
	} catch (error) {
		console.error("Error resiging:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorResigning"))
		recoverFailedSave()
	}
}

export async function kickout() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.topMenuViews.showLoader = true
	saveFailed = false
	let csrftoken = funcs.getCookie("csrftoken")

	var postData = {
		action: "kickout",
		gameID: personal.gameID,
		kickedName: controller.currentPlayerObj().name,
		kickedSeat: controller.currentPlayerIndex(),
		seat: personal.pov,
		latestUpdate: personal.latestUpdate,
	}

	try {
		const response = await fetch("/AQY/processAQYturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.syncError) {
			store.topMenuViews.showLoader = false
			store.topMenuViews.retrySave = null
			store.topMenuViews.rewindErrorText = i18n.global.t("io.olderVersionRefresh")
			recoverFailedSave()
			return
		}
		if (data.voteCast) {
			// Vote recorded but no kickout (yet): show the updated vote state
			store.kickoutVotesData = JSON.parse(data.votesData)
			store.kickoutVoteThreshold = data.threshold
			store.gameMessages.successText = i18n.global.t("io.kickoutVoteRecorded")
			store.topMenuViews.showLoader = false
			return data
		}

		// Apply kickout result to local state so subsequent saves don't revert it
		personal.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		if (data.missingPlayers && data.missingPlayers.length > 0) {
			// Find all missing player indices in the players array
			const missingIndices = []
			for (const missingName of data.missingPlayers) {
				const idx = store.players.findIndex(p => p.name === missingName)
				if (idx >= 0) {
					missingIndices.push(idx)
				}
			}

			// Remove from ACTIVE turn orders only (keep in fullTurnOrder as placeholders)
			const filterTurnOrder = (arr) => arr.filter(idx => !missingIndices.includes(idx))
			store.gameflow.turnOrder = filterTurnOrder(store.gameflow.turnOrder)
			store.gameflow.fullTurnOrder = filterTurnOrder(store.gameflow.fullTurnOrder)
			store.gameflow.wonderTurnOrder = filterTurnOrder(store.gameflow.wonderTurnOrder)
			store.gameflow.wonderPrayingOrder = filterTurnOrder(store.gameflow.wonderPrayingOrder)
			store.gameflow.newWonderTurnOrder = filterTurnOrder(store.gameflow.newWonderTurnOrder)
			store.gameflow.newWonderPrayingOrder = filterTurnOrder(store.gameflow.newWonderPrayingOrder)
			// NOTE: fullTurnOrder is NOT filtered - kicked players remain as placeholders

			// Mark kicked players as bots
			for (const idx of missingIndices) {
				store.players[idx].displayName = rf.BOT_NAME
			}

			// Update wholeTurnResetData so resetWholeTurn() doesn't revert the kickout
			store.wholeTurnResetData = funcs.simpleExportWholeModel()
		}

		store.topMenuViews.showLoader = false
		return data
	} catch (error) {
		console.error("Error kicking:", error)
		rf.doAdminAlrt(i18n.global.t("io.errorKicking"))
		recoverFailedSave()
		return false
	}
}

export async function removePlayerFromHardTradeReset(playerIndex) {
	//const store = useModelStore()
	const personal = usePersonalStore()

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/AQY/processAQYturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "removePlayerFromHardTradeReset",
				playerIndex: playerIndex,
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
		console.error("Error adjusting trade:", error)
	}
}

export async function saveZoom() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let csrftoken = funcs.getCookie("csrftoken")

	let zoomLevel = store.refSize / 10

	try {
		const response = await fetch("/AQY/saveZoom/", {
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

function resyncKickoutCountdown(data) {
	const personal = usePersonalStore()
	if (data.secondsToNextKickout != null) personal.secondsToNextKickout = Number(data.secondsToNextKickout)
	if (data.kickoutRequired != null) personal.kickoutRequired = Number(data.kickoutRequired)
	if (data.KickoutFlexiDataArray) window.initData.KickoutFlexiDataArray = data.KickoutFlexiDataArray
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

let saveFailed = false

// After a rejected or unconfirmed save, let a newer server version replace the
// stuck position. While the version is unchanged, the error and any retry stay up.
function recoverFailedSave() {
	saveFailed = true
	checkForLatestData()
}

function isLiveRefreshBlocked() {
	const store = useModelStore()
	const personal = usePersonalStore()
	return Boolean((!saveFailed && (personal.haltPlay || store.topMenuViews.showLoader)) || store.topMenuViews.showReplay || store.topMenuViews.generatingReplay || store.topMenuViews.performingRewind)
}

export const checkForLatestData = createResyncQueue(async () => {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.trainingGame || personal.tutorial || window.initData?.spoilerFree || !personal.gameID || personal.gameID < 0) return
	if (isLiveRefreshBlocked()) return false
	const requestedUpdate = personal.latestUpdate

	let csrftoken = funcs.getCookie("csrftoken")

	const response = await fetch("/AQY/data/3/", {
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
	if (data.latest === true) {
		resyncKickoutCountdown(data)
		return saveFailed ? false : undefined
	}
	else {
		funcs.importModel(data.gameData, false)
		if (data.preMove && personal.pov >= 0) store.players[personal.pov].preMoves = [...funcs.decompressData(data.preMove)]
		resyncKickoutCountdown(data)
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		store.topMenuViews.showLoader = false
		if (saveFailed) {
			saveFailed = false
			personal.haltPlay = false
			store.topMenuViews.retrySave = null
			WS.broadcastGameUpdate()
		}
		await controller.startPlayerTurn()
	}

})

export async function submitStatsExcludeConsent() {
	//const store = useModelStore()
	//const personal = usePersonalStore()

	await simulateServer()
}

async function simulateServer() {
	const store = useModelStore()
	store.topMenuViews.showLoader = true
	await funcs.sleep(500)
	store.topMenuViews.showLoader = false
}

export async function castVote(topic) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.topMenuViews.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	let postData = {
		action: "castVote", // USED
		topic: topic, // USED
		gameID: personal.gameID, // USED
	}

	try {
		const response = await fetch("/AQY/castVote/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			store.topMenuViews.rewindErrorText = i18n.global.t("io.contactAdmin")
			throw new Error("Network response was not ok")
		}
		const data = await response.json()

		store.topMenuViews.showLoader = false
		if (data.voteChanged === true) {
			store.gameMessages.successText = i18n.global.t("io.voteSaved")

			if (topic === rf.DELETE_VOTE_TOPIC) {
				personal.votedToDelete = true
				store.deleteVotesData = JSON.parse(data.votesData)
				if (data.redirect_url) window.location.href = data.redirect_url
			} else if (topic === rf.STATS_EXCLUDE_VOTE_TOPIC) {
				personal.votedToExclude = true
				store.statsExcludeVotesData = JSON.parse(data.votesData)
			}
		} else store.topMenuViews.rewindErrorText = i18n.global.t("io.contactAdmin")
	} catch (error) {
		console.error("Error fetching data:", error)
		store.topMenuViews.rewindErrorText = i18n.global.t("io.contactAdmin")
		return false
	}
}
