import * as view from "./CNSview"
import { createResyncQueue } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"
import * as funcs from "./CNSfuncs"
import * as WS from "./CNSwebsocket"
import * as controller from "./CNScontroller"
import * as rf from "./CNSreference"
import * as model from "./CNSmodel"
import * as Bot from "./CNSbot"
import i18n from "../i18n"

import { useModelStore } from "../stores/CNSstore.js"

import { usePersonalStore } from "../stores/CNSpersonal.js"


export async function saveGame(saveRewind, saveContext) {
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

	let exportData = funcs.exportModel(false)
	if (saveContext) exportData = funcs.exportModel(true)

	let postData = {
		action: "save",
		latestUpdate: personal.latestUpdate,
		data: exportData,
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		saveRewind: saveRewind,
	}
	if (store.gameflow.turnOrder.length > 0) {
		postData.nextPlayer = [store.players[store.gameflow.turnOrder[0]].name]
		postData.nextPlayerSeats = [store.gameflow.turnOrder[0]]
	}
	// USED > goes to currentPlayers
	else {
		// THIS IS JUST AN EMERGENCY CHECK ??
		store.gameflow.turnOrder.push(0)
		postData.nextPlayer = [store.players[store.gameflow.turnOrder[0]].name]
		postData.nextPlayerSeats = [store.gameflow.turnOrder[0]]
		alert("RE-EXPORT")
		postData.data = funcs.exportModel()
	}
	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		postData.status = "FINISHED" // USED
		let finalRes = model.endGame_core()
		postData.winner = store.players[finalRes[0][0]].name // USED
		postData.winnerSeat = finalRes[0][0]
		postData.saveRewind = false

		let finalPositionsNames = []
		let finalPositionsSeats = []
		for (let i = 0; i < finalRes.length; i++) {
			finalPositionsSeats.push(finalRes[i][0])
			finalPositionsNames.push(store.players[finalRes[i][0]].name)
		}
		postData.finalPositions = finalPositionsNames
		postData.finalPositionsSeats = finalPositionsSeats
	}

	if (personal.pov >= 0) postData.checkName = store.players[personal.pov].name
	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	try {
		const response = await fetch("/CNS/processCNSturn/", {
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
			alert(i18n.global.t("io.olderVersion"))
			recoverFailedSave()
			return
		}
		personal.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		store.topMenuViews.showLoader = false
		personal.haltPlay = false
		controller.startPlayerTurn()
		WS.broadcastGameUpdate(wsConnecting)
	} catch (error) {
		console.error("Error fetching data:", error)
		alert(i18n.global.t("io.errorSaving"))
		recoverFailedSave()
	}
}

export async function sendChatMessage(newEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.topMenuViews.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/CNS/sendChatMessage/", {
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
		const response = await fetch("/CNS/data/1/", {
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
		if (data.finishedGame) {
			window.initData.finishedGame = true
			personal.finishedGame = true
		}
		if (data.seatPlayerNames) window.initData.seatPlayerNames = data.seatPlayerNames
		if (data.myName) window.initData.name = data.myName
		funcs.importModel(data.gameData, false)
		personal.secondsToNextKickout = data.secondsToNextKickout
		personal.latestUpdate = data.latestUpdate
		store.topMenuViews.showLoader = false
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
		const response = await fetch("/CNS/data/2/", {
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
		const response = await fetch("/CNS/saveNotes/", {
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
			console.log(JSON.stringify(response))
			throw new Error("Network response was not ok")
		}
		if (!data.notePosted) {
			store.gameMessages.errorText = i18n.global.t("io.webmasterProblem")
			return
		}
		store.topMenuViews.showLoader = false
	} catch (error) {
		console.error("Error saving Notes:", error)
		store.gameMessages.errorText = i18n.global.t("io.errorSavingNotes")

	}
}

export async function loadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.topMenuViews.showLoader = true
	let csrftoken = funcs.getCookie("csrftoken")

	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		store.topMenuViews.rewindErrorText = i18n.global.t("io.gameEnded")
		store.topMenuViews.performingRewind = false
		store.topMenuViews.showLoader = false
		return
	}

	try {
		const response = await fetch("/CNS/processCNSturn/", {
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
			alert(i18n.global.t("io.olderVersion"))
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
					}
				}
			}

			// Send back to DB with another save
			updateDataFromLoadRewind()
		}
		store.topMenuViews.showLoader = false
	} catch (error) {
		console.error("Error rewinding data:", error)
		alert(i18n.global.t("io.errorRewinding"))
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
		const response = await fetch("/CNS/processCNSturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "updateDataFromLoadRewind",
				turn: store.gameflow.turn,
				nextPlayer: [store.players[store.gameflow.turnOrder[0]].name], // USED > goes to currentPlayers
				nextPlayerSeats: [store.gameflow.turnOrder[0]],
				gameID: personal.gameID,
				phase: store.gameflow.phase,
				gameData: funcs.exportModel(false),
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
		Bot.actionAnyBotMooves()
		if (store.gameflow.phase !== rf.PHASE_PRODUCTION && store.gameflow.phase !== rf.PHASE_MOVE_PIRATE) store.resetContext()
		controller.startPlayerTurn()
		WS.broadcastGameUpdate(wsConnecting)
	} catch (error) {
		console.error("Error updating data:", error)
		alert(i18n.global.t("io.errorUpdating"))
		store.topMenuViews.performingRewind = false
		controller.startPlayerTurn()
	}
}

// Simply saves as a no kickout missing
export async function resign() {
	/* ONLY GET HERE WITH 0 HEX ACTIONS USED */
	const store = useModelStore()
	const personal = usePersonalStore()

	store.topMenuViews.showLoader = true
	saveFailed = false
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/CNS/processCNSturn/", {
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
		alert(i18n.global.t("io.errorResigning"))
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
		const response = await fetch("/CNS/processCNSturn/", {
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
			store.wholeTurnResetData = funcs.exportModel(true)
		}

		store.topMenuViews.showLoader = false
		return data
	} catch (error) {
		console.error("Error kicking:", error)
		alert(i18n.global.t("io.errorKicking"))
		recoverFailedSave()
		return false
	}
}

export async function saveZoom() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let csrftoken = funcs.getCookie("csrftoken")

	let zoomLevel = store.refSize / 100

	if (store.topMenuViews.showWholeTable) zoomLevel++

	try {
		const response = await fetch("/CNS/changeCNSzoom/", {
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

	const response = await fetch("/CNS/data/3/", {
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
		if (data.finishedGame) {
			personal.finishedGame = true
			window.initData.finishedGame = true
		}
		if (data.seatPlayerNames) window.initData.seatPlayerNames = data.seatPlayerNames
		if (data.myName) window.initData.name = data.myName
		funcs.importModel(data.gameData, false)
		resyncKickoutCountdown(data)
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		store.topMenuViews.showLoader = false
		if (saveFailed) {
			saveFailed = false
			personal.haltPlay = false
			WS.broadcastGameUpdate()
		}
		controller.startPlayerTurn()
	}

})

export async function submitStatsExcludeConsent() {
	const store = useModelStore()
	const personal = usePersonalStore()

	let checkbox = document.querySelector("#checkStatsExclude")
	if (!checkbox || !checkbox.checked) {
		store.topMenuViews.rewindErrorText = i18n.global.t("io.checkBoxFirst")
		return
	}
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/CNS/processStatsExcludeConsent/", {
			method: "PUT",
			headers: {
				Accept: "application/json",
				"Content-Type": "application/json; charset=UTF-8",
				"X-CSRFToken": csrftoken,
			},
			body: JSON.stringify({
				playerNumber: personal.pov,
				gameID: personal.gameID,
			}),
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		personal.myStatsExcludeConsent = 1
		if (data.statsExcludedGame) personal.statsExcludedGame = true
	} catch (error) {
		console.error("Error zooming:", error)
	}
}

export async function copyGameToNewPracticeGame() {
	const store = useModelStore()
	const personal = usePersonalStore()

	// Export the visible replay position with the history cut at that point.
	const historyCopy = [...store.history]
	let data
	try {
		store.history = store.history.slice(0, store.replayStep + 1)
		data = funcs.exportModel(false, false, true)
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
		console.error("Error copying CNS game:", error)
		return null
	}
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
		const response = await fetch("/CNS/castVote/", {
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
		console.log(data)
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
