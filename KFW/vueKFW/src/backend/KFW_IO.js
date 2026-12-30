import { createResyncQueue } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"
import * as funcs from "../js/KFWfuncs.js"
import * as WS from "./KFWwebsocket.js"
import * as controller from "../js/KFWcontroller.js"
import * as rf from "../js/KFWreference.js"
import * as model from "../js/KFWmodel.js"
import * as Bot from "../js/KFWbot.js"
import * as view from "../js/KFWview.js"
import * as village from "../js/KFWvillage.js"
import i18n from "../i18n"

import { useModelStore } from "../stores/KFWstore.js"

import { usePersonalStore } from "../stores/KFWpersonal.js"

export { SUPER_USERS } from "../../../../Lobby/static/Lobby/common/superUsers.js"
export const DEBUG_USERS = ["BotKickStarter", "mihai_dev", "admin"]


export async function getBoatMeeplesAndSkills(meeplesRequired, skillsRequired) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/KFW/processKFWturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "getBoatMeeplesAndSkills",
				gameID: personal.gameID,
				gameData: funcs.compressData([meeplesRequired, skillsRequired]),
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		let incomingData = funcs.decompressData(data.data)
		let meepleArr = incomingData[0]
		let skillsArr = incomingData[1]
		let meeples = []
		let skills = []
		for (let i = 0; i < meepleArr.length; i++) {
			for (let j = 0; j < meepleArr[i]; j++) meeples.push(i)
		}
		for (let i = 0; i < skillsArr.length; i++) {
			for (let j = 0; j < skillsArr[i]; j++) skills.push(i)
		}

		let gameData3 = funcs.decompressData(data.data3)
		store.availableMeeples = gameData3[0]
		store.availableSkills = gameData3[1]

		store.viewSettings.showLoader = false
		return [meeples, skills]
	} catch (error) {
		console.error("Error updating data:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorUpdating")
		store.viewSettings.performingRewind = false
		controller.startPlayerTurn()
	}
}

export async function simpleSave() {
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.haltPlay = true
	store.viewSettings.showLoader = true
	saveFailed = false
	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let postData = {
		action: "simpleSave", // USED
		latestUpdate: personal.latestUpdate, // USED
		data: funcs.exportKFWmodel(false),
		turn: store.gameflow.turn, // USED
		phase: store.gameflow.phase, // USED
		gameID: personal.gameID, // USED
		//saveRewind: global.saveRewind
	}
	//if (window.initData.gameData === "") postData.mapTiles = [...store.mapTiles]

	try {
		const response = await fetch("/KFW/processKFWturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.syncError) {
			alert(i18n.global.t("io.olderVersion"))
			recoverFailedSave()
			return
		}
		//personal.latestUpdate = data.latestUpdate
		if (!data.completed) alert(i18n.global.t("io.errorOccurred"))
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error fetching data:", error)
		alert(i18n.global.t("io.errorSaving"))
		recoverFailedSave()
	}
}

export async function saveGame(saveRewind, saveContext = false) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	personal.haltPlay = true
	store.viewSettings.showLoader = true
	saveFailed = false

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate === -1) personal.latestUpdate = "9999999999999"

	/* data2 is actions to be performed on the server. They should be in the form
	SERV_MEEPLES_REMOVE_FROM_PLAYER: [playerIndex, serverAction, [MR, MR, ...]]

	SERV_GET_RADOM_MEEPLES_FROM_BAG_TO_PLAYER: [playerindex, serverAction, num, histindex, [histData]]
	

	*/
	let data2 = funcs.compressData(store.context.endTurnActions)
	store.context.endTurnActions.splice(0)

	let exportData = funcs.exportKFWmodel(false)
	if (saveContext) exportData = funcs.exportKFWmodel(true)
	let BKSN = store.players[personal.pov].name
	if (!personal.trainingGame) BKSN = store.players[personal.pov].name

	let postData = {
		action: "saveGame",
		latestUpdate: personal.latestUpdate,
		data: exportData,
		data2: data2,
		turn: store.gameflow.season,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		saveRewind: saveRewind,
		BKSN: BKSN,
	}

	// SHOULD BE NON-SIMUL
	if (store.gameflow.turnOrder.length > 0) {
		postData.nextPlayer = [store.players[store.gameflow.turnOrder[0]].name] // USED > goes to currentPlayers
		postData.nextPlayerSeats = [store.gameflow.turnOrder[0]]
	} else {
		// THIS IS JUST AN EMERGENCY CHECK
		store.gameflow.turnOrder.push(0)
		postData.nextPlayer = [store.players[store.gameflow.turnOrder[0]].name]
		postData.nextPlayerSeats = [store.gameflow.turnOrder[0]]
		alert("RE-EXPORT")
		postData.data = funcs.exportKFWmodel()
	}

	// But could be saving INTO simul
	if (controller.isSimulPhase(store.gameflow.phase)) {
		// Make sure there's no bots
		Bot.removeBotPlayers()
		let currentPlayerIndexes = [...store.gameflow.turnOrder]
		// Remove players who don't need to move
		if (store.gameflow.phase === rf.PHASE_VILLAGE_EXPANDING) {
			for (let i = currentPlayerIndexes.length - 1; i >= 0; i--) {
				let playerObj = store.players[currentPlayerIndexes[i]]
				if (playerObj.pendingVillageTiles.length === 0) {
					currentPlayerIndexes.splice(i, 1)
				}
			}
		}

		const filteredNames = currentPlayerIndexes.map((playerIndex) => store.players[playerIndex].name)
		postData.nextPlayer = filteredNames
		postData.nextPlayerSeats = [...currentPlayerIndexes]
	}

	// Use this to kickPass another player and remove their flexi time
	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	// If you are collecting boat resources, but have NO pending tiles, then submit your move now
	let IPM = ""
	if (personal.pov >= 0 && (store.gameflow.phase === rf.PHASE_COLLECT_BOAT_RESOURCES || store.gameflow.phase === rf.PHASE_VILLAGE_EXPANDING) && store.gameflow.season !== rf.WINTER && store.players[personal.pov].pendingVillageTiles.length === 0) {
		let moveData = funcs.compressData(funcs.exportPlayerVIllageMoveData(personal.pov))
		IPM = moveData
		window.initData.move = moveData
	}

	postData.IPM = IPM

	try {
		const response = await fetch("/KFW/processKFWturn/", {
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
		if (data.syncError === "12345") {
			store.gameMessages.errorText = i18n.global.t("io.olderVersion")
			recoverFailedSave()
			return
		}
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		// Check if you just finished boat collection into village phase with IPM and no new players
		if (store.gameflow.phase === rf.PHASE_VILLAGE_EXPANDING && IPM !== "") {
			await saveSimulMove(personal.pov, IPM)
			// If saving simul ended the phase, then don't need to broadcast
			if (data.phaseEnded) return
		}

		funcs.importCompressedGameData13(data.gameData1, data.gameData3)

		let newInformation = funcs.decompressData(data.newInformation)

		if (newInformation[0].length > 0 || newInformation[1].length > 0) {
			let message = ""
			if (personal.trainingGame) message = `${store.players[newInformation[2]].name} gained `
			else message = `You gained `

			for (let i = 0; i < newInformation[0].length; i++) {
				message += `<img class="meepleInMessage" src="${view.getImage("meeple_" + newInformation[0][i])}" />`
			}
			for (let i = 0; i < newInformation[1].length; i++) {
				message += `<img class="skillTileInMessage" src="${view.getImage("skillTile_" + newInformation[1][i])}" />`
			}

			store.gameMessages.endTurnMessage = message
		}

		// Broadcast update
		WS.broadcastGameUpdate(wsConnecting).catch((err) => console.warn("Broadcast failed:", err))

		store.viewSettings.showLoader = false
		personal.haltPlay = false
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorSaving")
		recoverFailedSave()
	}
}

export async function saveSimulMove(playerIndex, moveDataString) {
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.haltPlay = true
	store.viewSettings.showLoader = true
	saveFailed = false

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate === -1) personal.latestUpdate = "9999999999999"

	let postData = {
		action: "saveSimulMove",
		latestUpdate: personal.latestUpdate,
		moveData: moveDataString,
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
		const response = await fetch("/KFW/processKFWturn/", {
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
			store.gameMessages.errorText = i18n.global.t("io.olderVersion")
			recoverFailedSave()
			return
		}
		window.initData.move = moveDataString
		// If not ready
		const allReadyObject = data.find((item) => Object.hasOwn(item, "allReady"))
		const readyObject = data.find((item) => Object.hasOwn(item, "ready"))

		let allReadyJS = false // Default value in case "allReady" is not found

		if (allReadyObject) {
			allReadyJS = allReadyObject.allReady
		}

		if (!allReadyJS) {
			store.gameflow.turnOrder.splice(0)
			for (let i = 0; i < readyObject.ready.length; i++) {
				if (!readyObject.ready[i]) store.gameflow.turnOrder.push(i)
			}
		} else {
			// PROCESS SIMUL RETURNS
			if (store.gameflow.phase === rf.PHASE_CHOOSE_WINTER_TILES) {
				let histObj = []
				let chosenCount = []
				for (let i = 0; i < store.players.length; i++) {
					store.players[i].hiddenWinterTile_tileIDs.splice(0)
					if (data[i].content === "") chosenCount.push(0)
					if (data[i].content === "") continue
					let playerData = funcs.decompressData(data[i].content)
					chosenCount.push(playerData.length)
					for (let j = 0; j < playerData.length; j++) {
						let tileID = playerData[j]
						store.context.historyObj.push(tileID)
						let tile = JSON.parse(JSON.stringify(rf.ALL_TILES.find((tile) => tile.tileID.includes(tileID))))
						store.availableTiles.push(tile)
						histObj.push(tileID)
					}
				}
				histObj.unshift([...chosenCount])
				model.addHistory(rf.HIST_CHOSEN_WINTER_TILES, -1, 0, [...histObj])
			}
			// OTHERWISE - must be a village expansion
			else {
				// As it is a village expansion, if it is in winter, remove all available boats, in case that got out of sync
				if (store.gameflow.season === rf.WINTER) {
					store.availableBoatTiles.splice(0)
				}
				// IF you submitted form pre-phase, AND all players are now ready, you MUST reloead the history first to preserve boat collection history
				if (store.gameflow.phase === rf.PRE_PHASE_VILLAGE_EXPANDING) {
					store.gameflow.phase = rf.PHASE_VILLAGE_EXPANDING
					const gameDataBooObject = data.find((item) => Object.hasOwn(item, "GameDataBoo"))

					if (gameDataBooObject) {
						// Check if gameDataBooObject is found
						if (gameDataBooObject.GameDataBoo === true) {
							// Corrected: Access property with correct casing
							const gameDataObject = data.find((item) => Object.hasOwn(item, "GameData"))

							if (gameDataObject) {
								// Check if gameDataObject is found
								//await funcs.loadGameData(gameDataObject.GameData)
								await reloadGameData()
							} else {
								console.log("GameData object not found in data.") // Handle the case where GameData is missing
							}
						}
					} else {
						console.log("GameDataBoo object not found in data.") // Handle the case where GameDataBoo is missing
					}
				}

				// Reload the data
				let histData = []
				for (let i = 0; i < store.players.length; i++) {
					if (data[i].content === "") {
						histData.push([])
						continue
					}
					funcs.importPlayerVIllageMoveData(i, data[i].content)
					histData.push([data[i].timestamp, data[i].content])
				}
				// Process end of simul build (make the history)
				village.processEndOfSimulTurn(histData)
			}

			// End the phase
			await controller.endCurrentPhase()
			// save the game
			await saveGame(true, false)
		}

		// Final check to remove pre-phase
		if (store.gameflow.phase === rf.PRE_PHASE_VILLAGE_EXPANDING) store.gameflow.phase = rf.PHASE_VILLAGE_EXPANDING

		store.viewSettings.showLoader = false
		personal.haltPlay = false
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorSaving")
		recoverFailedSave()
	}
}

export async function saveFinalScoringMove(playerIndex, moveDataString) {
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.haltPlay = true
	store.viewSettings.showLoader = true
	saveFailed = false

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate === -1) personal.latestUpdate = "9999999999999"

	let BKSN = store.players[playerIndex].name
	if (!personal.trainingGame) BKSN = store.players[personal.pov].name

	let data2 = funcs.compressData(store.context.endTurnActions)
	store.context.endTurnActions.splice(0)

	let postData = {
		action: "saveFinalScoringMove",
		latestUpdate: personal.latestUpdate,
		moveData: moveDataString,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		BKSN: BKSN,
		data2: data2,
	}

	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	try {
		const response = await fetch("/KFW/processKFWturn/", {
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
			store.gameMessages.errorText = i18n.global.t("io.olderVersion")
			recoverFailedSave()
			return
		}
		if (!personal.trainingGame) window.initData.move = moveDataString
		// If not ready
		const allReadyObject = data.find((item) => Object.hasOwn(item, "allReady"))
		const readyObject = data.find((item) => Object.hasOwn(item, "ready"))

		let allReadyJS = false // Default value in case "allReady" is not found

		if (allReadyObject) {
			allReadyJS = allReadyObject.allReady
		}

		if (!allReadyJS) {
			store.gameflow.turnOrder.splice(0)
			for (let i = 0; i < readyObject.ready.length; i++) {
				if (!readyObject.ready[i]) store.gameflow.turnOrder.push(i)
			}
			store.gameflow.turnOrder.sort((a, b) => a - b)

			personal.haltPlay = false
			if (personal.trainingGame) controller.startPlayerTurn()
		}
		// OTHERWISE EVERYONE IS READY - SO PROCESS THE MOVE
		else {
			let allPlayerReturnData = data[0].allPlayerReturnData
			// Firstly, import the player data to overwrite score / contracts / village
			for (let i = 0; i < store.players.length; i++) {
				// ignore empty moves by bots
				if (allPlayerReturnData[i].content !== "") funcs.importPlayerFinalScoringMoveData(i, funcs.decompressData(allPlayerReturnData[i].content))
				//histData.push([data[i].timestamp, data[i].content])
			}
			// Next, import the uncensored data13
			funcs.importCompressedGameData13(data[1].gameData1, data[2].gameData3, true)

			// Now overwrite store.history with the revealed data
			for (let i = 0; i < store.players.length; i++) {
				for (let j = 0; j < store.players[i].hiddenHistory.length; j++) {
					let hiddenEntry = store.players[i].hiddenHistory[j]
					let entry3 = store.history[hiddenEntry[0]][3]
					if (store.history[hiddenEntry[0]][0] === rf.HIST_COLLECT_BOAT1A_RANDOM_MEEPLES) {
						entry3[0] = hiddenEntry[1][0]
						entry3[1] = hiddenEntry[1][1]
					} else entry3[entry3.length - 1] = [...hiddenEntry[1]]
				}
			}

			// Now save the game wholistic data, and get the server to wipe unneeded data

			await saveGameForGameOver()
		}

		store.viewSettings.showLoader = false
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorSaving")
		recoverFailedSave()
	}
}

export async function saveGameForGameOver() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	personal.haltPlay = true
	store.viewSettings.showLoader = true
	saveFailed = false

	model.endGame()

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate === -1) personal.latestUpdate = "9999999999999"

	store.context.endTurnActions.splice(0)

	for (let i = 0; i < store.players.length; i++) model.scoreAutoProcessingTilesAndMoveResources(i)

	let exportData = funcs.exportKFWmodelForGameOver()

	let postData = {
		action: "saveEndGame",
		latestUpdate: personal.latestUpdate,
		data: exportData,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "FINISHED",
		gameID: personal.gameID,
	}

	//let finalRes = [...store.gameflow.fullTurnOrder]
	//postData.winner = store.players[store.gameflow.fullTurnOrder[0]].name // NAME
	let finalRes = model.endGame_core()

	postData.winner = finalRes[0] // USED

	//let finalPositions = []
	//for (let i = 0; i < finalRes.length; i++) finalPositionsNames.push(store.players[finalRes[i][0]].name)
	/*finalPositions.push([...finalRes[1]])
		if (finalRes.length > 2) finalPositions.push([...finalRes[2]])
		postData.finalPositions = finalPositions*/
	postData.finalPositions = [...finalRes]

	try {
		const response = await fetch("/KFW/processKFWturn/", {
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
		if (data.syncError === "12345") {
			store.gameMessages.errorText = i18n.global.t("io.olderVersion")
			recoverFailedSave()
			return
		}
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		funcs.importKFWmodelForGameOver(exportData)

		// Broadcast update
		WS.broadcastGameUpdate(wsConnecting).catch((err) => console.warn("Broadcast failed:", err))

		store.viewSettings.showLoader = false
		personal.haltPlay = false
		//controller.startPlayerTurn()
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorSaving")
		recoverFailedSave()
	}
}

export async function copyGameToNewPracticeGame(step) {
	const store = useModelStore()
	const personal = usePersonalStore()

	// The hidden workers/skills/contracts live in server-only data and are not
	// part of the replay, so a mid-game copy cannot be both playable and safe.
	if (store.gameflow.phase !== rf.PHASE_GAME_OVER) return null

	const historyCopy = [...store.history]
	let data
	try {
		store.history = store.history.slice(0, Math.max(1, step + 1))
		data = funcs.exportKFWmodel(false)
	} finally {
		store.history = historyCopy
	}

	let csrftoken = funcs.getCookie("csrftoken")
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
		console.error("Error copying KFW game:", error)
		return null
	}
}

export async function sendChatMessage(newEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.viewSettings.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")
	try {
		const response = await fetch("/KFW/sendChatMessage/", {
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

export async function reloadGameData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")
	store.viewSettings.showLoader = true
	store.clearMessages()
	personal.adminDataInspection = false

	// Function to fetch data from the database
	try {
		const response = await fetch("/KFW/data/1/", {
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
		if (data.finishedGame) funcs.importKFWmodelForGameOver(data.gameData, false, true)
		else funcs.importKFWmodel(data.gameData, false, false)
		funcs.importCompressedGameData13(data.gameData1, data.gameData3)

		window.initData.move = data.move

		// Now check if we should be looking for moveData
		if (store.gameflow.phase === rf.PHASE_VILLAGE_EXPANDING) {
			funcs.importPlayerVIllageMoveData(personal.pov, window.initData.move)
		} else if (store.gameflow.phase === rf.PHASE_FINAL_SCORING && window.initData.move !== "") {
			funcs.importPlayerFinalScoringMoveData(personal.pov, funcs.decompressData(window.initData.move))
		}

		personal.secondsToNextKickout = data.secondsToNextKickout
		personal.latestUpdate = data.latestUpdate

		window.initData.latestUpdate = data.latestUpdate
		window.initData.secondsToNextKickout = data.secondsToNextKickout
		window.initData.finishedGame = data.finishedGame
		if (data.finishedGame !== undefined) personal.finishedGame = data.finishedGame
		window.initData.gameData = data.gameData
		window.initData.gameData1 = data.gameData1
		window.initData.gameData3 = data.gameData3

		store.viewSettings.showLoader = false
		controller.startPlayerTurn()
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
		const response = await fetch("/KFW/data/2/", {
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
		store.viewSettings.showChat = true
	} catch (error) {
		console.error("Error fetching data:", error)
	}
}

export async function saveNotes() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	store.gameMessages.errorText = ""

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/KFW/saveNotes/", {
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
			store.gameMessages.errorText = i18n.global.t("io.webmasterProblem")
			return
		}
		store.viewSettings.showLoader = false
	} catch (error) {
		console.error("Error saving Notes:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorSavingNotes")
	}
}

export async function loadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.clearMessages()

	store.viewSettings.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	if (store.viewSettings.showReplay) {
		store.gameMessages.errorText = i18n.global.t("io.exitReplayFirst")
		store.viewSettings.performingRewind = false
		store.viewSettings.showLoader = false
		return
	}

	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		store.gameMessages.errorText = i18n.global.t("io.gameEnded")
		store.viewSettings.performingRewind = false
		store.viewSettings.showLoader = false
		return
	}

	try {
		const response = await fetch("/KFW/processKFWturn/", {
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
		if (data.syncError === "12345") {
			store.gameMessages.errorText = i18n.global.t("io.olderVersion")
			store.viewSettings.performingRewind = false
			return
		}

		// Hide the dropdown
		if (data.errorMessage) {
			store.gameMessages.errorText = data.errorMessage
			store.viewSettings.performingRewind = false
			controller.startPlayerTurn()
		} else {
			funcs.importKFWmodel(data.gameData, false)
			funcs.importCompressedGameData13(data.gameData1, data.gameData3)
			personal.latestUpdate = data.latestUpdate
			window.initData.latestUpdate = data.latestUpdate

			// remove any pass flags
			for (let i = 0; i < store.players.length; i++) {
				store.players[i].passFlag = 1
			}

			model.addHistory(rf.HIST_REWIND, personal.pov, 0, [])

			// Re kick booted players
			for (let i = 0; i < data.missingPlayers.length; i++) {
				for (let j = 0; j < store.players.length; j++) {
					if (store.players[j].name == data.missingPlayers[i]) {
						store.players[j].displayName = rf.BOT_NAME
						//model.players[j].score = 0
					}
				}
			}

			store.clearContext()
			// Send back to DB with another save
			updateDataFromLoadRewind()
		}
		store.viewSettings.showLoader = false
	} catch (error) {
		console.error("Error rewinding data:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorRewinding")
		store.viewSettings.performingRewind = false
	}
}

async function updateDataFromLoadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	store.viewSettings.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")
	// IF AT THE END OF NON-SIMUL PHASE, SET UP NEXT PLAYER
	let nextPlayer = [store.players[store.gameflow.turnOrder[0]].name]
	let nextPlayerSeats = [store.gameflow.turnOrder[0]]
	// But if simul, form the furn order
	if (controller.isSimulPhase(store.gameflow.phase)) {
		// Assume everyone can move except bots
		let playerIndexes = []
		for (let i = 0; i < store.players.length; i++) {
			if (store.players[i].displayName !== rf.BOT_NAME) playerIndexes.push(i)
		}
		// Now filter out people who don't need to move
		for (let i = playerIndexes.length - 1; i >= 0; i--) {
			let playerObj = store.players[playerIndexes[i]]
			if (store.gameflow.phase === rf.PHASE_VILLAGE_EXPANDING && playerObj.pendingVillageTiles.length === 0) playerIndexes.splice(i, 1)
		}

		store.gameflow.turnOrder = [...playerIndexes]
		let nextPlayerArr = []
		for (let i = 0; i < playerIndexes.length; i++) {
			nextPlayerArr.push(store.players[playerIndexes[i]].name)
		}
		nextPlayer = nextPlayerArr
		nextPlayerSeats = [...playerIndexes]
	}

	// Remove any current move
	window.initData.move = ""
	//window.initData.currentPlayers = nextPlayer

	try {
		const response = await fetch("/KFW/processKFWturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "updateDataFromLoadRewind",
				turn: store.gameflow.turn,
				nextPlayer: nextPlayer, // USED > goes to currentPlayers
				nextPlayerSeats: nextPlayerSeats,
				gameID: personal.gameID,
				phase: store.gameflow.phase,
				gameData: funcs.exportKFWmodel(false),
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
		WS.broadcastGameUpdate(wsConnecting).catch((err) => console.warn("Broadcast failed:", err))

		store.viewSettings.showLoader = false
		store.viewSettings.performingRewind = false
		Bot.removeBotPlayers()
		if (store.gameflow.turnOrder.length === 0) controller.endCurrentPhase()
		//if (store.gameflow.phase !== rf.PHASE_PRODUCTION && store.gameflow.phase !== rf.PHASE_MOVE_PIRATE) store.resetContext()
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error updating data:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorUpdating")
		store.viewSettings.performingRewind = false
		controller.startPlayerTurn()
	}
}

// Simply saves as a no kickout missing ALSO FOR GRAVE GAME OVER
export async function resign() {
	/* ONLY GET HERE WITH 0 HEX ACTIONS USED */
	const store = useModelStore()
	const personal = usePersonalStore()

	store.viewSettings.showLoader = true
	saveFailed = false
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/KFW/processKFWturn/", {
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
	} catch (error) {
		console.error("Error resiging:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorResigning")
		recoverFailedSave()
	}
}

export async function kickout() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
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
		const response = await fetch("/KFW/processKFWturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.syncError === "12345") {
			store.gameMessages.errorText = i18n.global.t("io.olderVersion")
			recoverFailedSave()
			return
		}
		if (data.voteCast) {
			store.kickoutVotesData = data.votesData ? JSON.parse(data.votesData) : {}
			if (data.threshold != null) store.kickoutVoteThreshold = data.threshold
			store.viewSettings.showLoader = false
			store.gameMessages.successText = i18n.global.t("io.kickoutVoteRecorded")
			return data
		}

		// Apply kickout result to local state so subsequent saves don't revert it
		store.kickoutVotesData = {}
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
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
			store.wholeTurnResetData = funcs.exportKFWmodel(true)
		}

		store.viewSettings.showLoader = false
		return data
	} catch (error) {
		console.error("Error kicking:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorKicking")
		recoverFailedSave()
	}
}

export async function saveZoom() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let csrftoken = funcs.getCookie("csrftoken")

	let zoomLevel = store.refSize / 100

	try {
		const response = await fetch("/KFW/saveZoom/", {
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
	return Boolean((!saveFailed && (personal.haltPlay || store.viewSettings.showLoader)) || store.viewSettings.showReplay || store.viewSettings.generatingReplay || store.viewSettings.performingRewind)
}

export const checkForLatestData = createResyncQueue(async () => {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.trainingGame || personal.tutorial || window.initData?.spoilerFree || !personal.gameID || personal.gameID < 0) return
	if (isLiveRefreshBlocked()) return false
	const requestedUpdate = personal.latestUpdate

	let csrftoken = funcs.getCookie("csrftoken")
	const response = await fetch("/KFW/data/3/", {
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
		if (store.gameflow.phase === rf.PHASE_FINAL_SCORING && !personal.canPlay()) {
			window.location.reload()
			return
		}
		if (store.gameflow.phase === rf.PRE_PHASE_VILLAGE_EXPANDING && personal.canPlay() && !saveFailed) {
			resyncKickoutCountdown(data)
			personal.latestUpdate = data.latestUpdate
			window.initData.latestUpdate = data.latestUpdate
			return
		}
		if (data.finishedGame) personal.finishedGame = true
		if (data.finishedGame) funcs.importKFWmodelForGameOver(data.gameData, false, true)
		else funcs.importKFWmodel(data.gameData, false, false)
		funcs.importCompressedGameData13(data.gameData1, data.gameData3)
		window.initData.move = data.move
		if (store.gameflow.phase === rf.PHASE_VILLAGE_EXPANDING && personal.pov >= 0) funcs.importPlayerVIllageMoveData(personal.pov, data.move)
		else if (store.gameflow.phase === rf.PHASE_FINAL_SCORING && data.move !== "") funcs.importPlayerFinalScoringMoveData(personal.pov, funcs.decompressData(data.move))
		resyncKickoutCountdown(data)
		personal.latestUpdate = data.latestUpdate
		store.viewSettings.showLoader = false
		window.initData.latestUpdate = data.latestUpdate
		if (saveFailed) {
			saveFailed = false
			personal.haltPlay = false
			WS.broadcastGameUpdate()
		}
		controller.startPlayerTurn()
		model.doturnStartHighlights()
	}

})

export async function submitStatsExcludeConsent() {
	//const store = useModelStore()
	//const personal = usePersonalStore()
	//await simulateServer()
}

export function nudgeTourneyAdmins() {
	alert("Nudge")
}

export async function adminDataInspection() {
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.haltPlay = true
	store.viewSettings.showLoader = true
	personal.adminDataInspection = true

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/KFW/processKFWturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "adminDataInspection",
				gameID: personal.gameID,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()

		funcs.importCompressedGameData13(data.gameData1, data.gameData3)
		personal.haltPlay = false
	} catch (error) {
		console.error("Error updating data:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorUpdating")
		store.viewSettings.performingRewind = false
		controller.startPlayerTurn()
	}
}
