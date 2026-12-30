import { createResyncQueue } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"
import * as funcs from "../js/BUSfuncs.js"
import * as WS from "./BUSwebsocket"
import * as Bot from "../js/BUSbot"
import * as rf from "../js/BUSreference.js"
import * as controller from "../js/BUScontroller.js"
import * as view from "../js/BUSview.js"

import { useModelStore } from "../stores/BUSstore.js"
import * as model from "../js/BUSmodel.js"

import { usePersonalStore } from "../stores/BUSpersonal.js"

import i18n from "../i18n"

export const SPLOTTER_CON_USERS = ["admin", "DodgerB", "agundlachi", "pgh_gamer", "cheen"]

function clearLoader() {
	const store = useModelStore()
	store.topMenuViews.showLoader = false
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""
}

// Keep the loader up on failure, show the reason and offer a retry.
function failLoader(retry, message) {
	const store = useModelStore()
	store.topMenuViews.showLoader = true
	store.topMenuViews.retryAction = retry
	store.gameMessages.errorText = message
}

export async function saveGame(saveRewind) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) {
		wsConnecting = WS.StartWebSocket()
	}

	store.topMenuViews.showLoader = true
	saveFailed = false
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""

	let csrftoken = funcs.getCookie("csrftoken")

	if (personal.latestUpdate == undefined) personal.latestUpdate = "9999999999999"

	let postData = {
		action: "save", // USED
		latestUpdate: personal.latestUpdate, // USED
		data: funcs.exportBUSmodel(false),
		turn: store.gameflow.turn, // USED
		phase: store.gameflow.phase, // USED
		status: "ACTIVE", // USED - only if FINISHED
		gameID: personal.gameID, // USED
		saveRewind: saveRewind,
		nextPlayer: [], // USED > goes to currentPlayers
	}
	if (store.gameflow.turnOrder.length > 0) {
		postData.nextPlayer = [store.players[store.gameflow.turnOrder[0]].name]
		postData.nextPlayerSeats = [store.gameflow.turnOrder[0]]
	} else if (store.gameflow.gameEnded === 0) {
		alert(i18n.global.t("io.zeroToLength"))
		store.gameflow.turnOrder.push(0)
		postData.nextPlayer = [store.players[store.gameflow.turnOrder[0]].name]
		postData.nextPlayerSeats = [store.gameflow.turnOrder[0]]
		postData.data = funcs.exportBUSmodel(false)
	}

	// GAME ENDED
	if (store.gameflow.gameEnded > 0) {
		postData.status = "FINISHED" // USED
		const finalRanking = model.getFinalRanking()
		const finalRankingIndices = model.getFinalRankingIndices()
		postData.winner = finalRanking.length > 0 ? finalRanking[0].name : undefined // server expects a username
		postData.winnerSeat = finalRankingIndices.length > 0 ? finalRankingIndices[0] : undefined
		postData.saveRewind = false
		postData.finalPositions = finalRanking.map((player) => player.name)
		postData.finalPositionsSeats = finalRankingIndices
		postData.data = funcs.exportBUSmodel(true)
	}
	if (personal.pov >= 0) postData.checkName = store.players[personal.pov].name
	if (personal.removeCurrentFlexTime) {
		personal.removeCurrentFlexTime = false
		postData.checkName = personal.removeCurrentFlexTimeName
		personal.removeCurrentFlexTimeName = ""
	}

	try {
		const response = await fetch("/BUS/processBUSturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.syncError) {
			failLoader(() => saveGame(saveRewind), i18n.global.t("io.olderVersion"))
			recoverFailedSave()
			return
		}
		personal.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		clearLoader()
		controller.startPlayerTurn()

		WS.broadcastGameUpdate(wsConnecting)
	} catch (error) {
		console.error("Error fetching data:", error)
		failLoader(() => saveGame(saveRewind), i18n.global.t("io.saveError"))
		recoverFailedSave()
	}
}

export async function sendChatMessage(newEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.topMenuViews.showLoader = true
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/BUS/sendChatMessage/", {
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
		clearLoader()
	}
}

export async function saveBoardPreference(boardNumber) {
	const personal = usePersonalStore()

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/BUS/changeBUSviewport/", {
			method: "PUT",
			body: JSON.stringify({
				action: "saveBoardPreference",
				playerNumber: personal.pov,
				gameID: personal.gameID,
				boardNumber: boardNumber,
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
		//const data = await response.json()
	} catch (error) {
		console.error("Error zooming:", error)
	}
}

function applyGameData(data) {
	const personal = usePersonalStore()
	if (data.finishedGame) personal.finishedGame = true
	if (data.seatPlayerNames) window.initData.seatPlayerNames = data.seatPlayerNames
	if (data.myName) window.initData.name = data.myName
	funcs.importBUSmodel(data.gameData, personal.finishedGame, false)
	resyncKickoutCountdown(data)
	personal.latestUpdate = data.latestUpdate
	if (typeof window !== "undefined" && window.initData) window.initData.latestUpdate = data.latestUpdate
}

export async function reloadGameData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")
	store.topMenuViews.showLoader = true
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""

	// Function to fetch data from the database
	try {
		const response = await fetch("/BUS/data/2/", {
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
		applyGameData(data)
		clearLoader()
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error fetching data:", error)
		failLoader(() => reloadGameData(), i18n.global.t("io.updateError"))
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
	return Boolean((!saveFailed && (personal.haltPlay || store.topMenuViews.showLoader)) || store.topMenuViews.showReplay || store.topMenuViews.generatingReplay || store.performingRewind)
}

export const checkForLatestData = createResyncQueue(async () => {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.trainingGame || personal.tutorial || window.initData?.spoilerFree || !personal.gameID || personal.gameID < 0) return
	if (isLiveRefreshBlocked()) return false
	const requestedUpdate = personal.latestUpdate
	let csrftoken = funcs.getCookie("csrftoken")

	const response = await fetch("/BUS/data/2/", {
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
	if (data.latest === true) {
		resyncKickoutCountdown(data)
		return saveFailed ? false : undefined
	}
	applyGameData(data)
	if (saveFailed) {
		saveFailed = false
		personal.haltPlay = false
		store.topMenuViews.showLoader = false
		store.topMenuViews.retryAction = null
		WS.broadcastGameUpdate()
	}
	controller.startPlayerTurn()

})

export async function reloadChatData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	// Function to fetch data from the database
	try {
		const response = await fetch("/BUS/data/3/", {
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
		if (data.gameDoesNotExist === true) location.reload()

		store.chatData = funcs.decompressChatData(data.chatData)
		if (!personal.inhibitChatPopup) store.topMenuViews.showChat = true
	} catch (error) {
		console.error("Error fetching data:", error)
	}
}

export async function saveNotes() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.topMenuViews.showLoader = true
	store.gameMessages.errorText = ""
	store.topMenuViews.retryAction = null

	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/BUS/saveNotes/", {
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
			failLoader(() => saveNotes(), data.error)
			return
		}
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		if (!data.notePosted) {
			failLoader(() => saveNotes(), i18n.global.t("io.webmasterProblem"))
			return
		}

		clearLoader()
	} catch (error) {
		console.error("Error saving Notes:", error)
		failLoader(() => saveNotes(), i18n.global.t("io.saveNotesError"))
	}
}

export async function loadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.topMenuViews.showLoader = true
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""
	let csrftoken = funcs.getCookie("csrftoken")

	if (store.gameflow.gameEnded > 0) {
		store.rewindErrorText = i18n.global.t("io.rewindGameEnded")
		store.performingRewind = false
		store.topMenuViews.showLoader = false
		return
	}
	if (store.topMenuViews.showReplay) {
		store.rewindErrorText = i18n.global.t("io.rewindExitReplay")
		store.performingRewind = false
		store.topMenuViews.showLoader = false
		return
	}

	try {
		const response = await fetch("/BUS/processBUSturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "loadRewind",
				gameID: personal.gameID,
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.syncError) {
			store.performingRewind = false
			failLoader(() => loadRewind(), i18n.global.t("io.olderVersion"))
			return
		}
		personal.latestUpdate = data.latestUpdate
		// Hide the dropdown
		if (data.errorMessage) {
			store.rewindErrorText = data.errorMessage
			store.performingRewind = false
			controller.startPlayerTurn()
		} else {
			funcs.importBUSmodel(data.gameData, false, false)

			store.history.push([rf.HIST_REWIND, personal.pov, Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), []])

			// Re kick booted players
			for (let i = 0; i < data.missingPlayers.length; i++) {
				for (let j = 0; j < store.players.length; j++) {
					if (store.players[j].name == data.missingPlayers[i]) {
						store.players[j].displayName = rf.BOT_NAME
						store.players[j].score = 0
					}
				}
			}

			// Send back to DB with another save
			updateDataFromLoadRewind()
		}
		clearLoader()
	} catch (error) {
		console.error("Error rewinding data:", error)
		store.performingRewind = false
		failLoader(() => loadRewind(), i18n.global.t("io.rewindError"))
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
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""
	let csrftoken = funcs.getCookie("csrftoken")
	// IF AT THE END OF NON-SIMUL PHASE, SET UP NEXT PLAYER

	try {
		const response = await fetch("/BUS/processBUSturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "updateDataFromLoadRewind",
				turn: store.gameflow.turn,
				nextPlayer: [store.players[store.gameflow.turnOrder[0]].name], // USED > goes to currentPlayers
				nextPlayerSeats: [store.gameflow.turnOrder[0]],
				gameID: personal.gameID,
				phase: store.gameflow.phase,
				gameData: funcs.exportBUSmodel(false),
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		personal.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout
		clearLoader()
		store.performingRewind = false
		Bot.actionAnyBotMooves()
		store.resetVarsOnTurnEnd()
		controller.startPlayerTurn()

		// BroadcasT UpDATE
		WS.broadcastGameUpdate(wsConnecting)
	} catch (error) {
		console.error("Error updating data:", error)
		store.performingRewind = false
		controller.startPlayerTurn()
		failLoader(() => updateDataFromLoadRewind(), i18n.global.t("io.updateError"))
	}
}

export async function resign() {
	/* ONLY GET HERE DURING ACTION SELECTION IF NOT LAST PERSON */
	const store = useModelStore()
	const personal = usePersonalStore()

	// Add history, and remove player
	store.history.push([rf.HIST_RESIGN, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), []])
	store.resetVarsOnTurnEnd()
	store.gameflow.turnOrder.shift()

	store.topMenuViews.showLoader = true
	saveFailed = false
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/BUS/processBUSturn/", {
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
		//const data = await response.json()
		clearLoader()
		Bot.actionResign()
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error resiging:", error)
		failLoader(() => reloadGameData(), i18n.global.t("io.resignError"))
		recoverFailedSave()
	}
}

export async function saveGameDataAfterKickout() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.topMenuViews.showLoader = true
	saveFailed = false
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""
	let csrftoken = funcs.getCookie("csrftoken")

	var postData = {
		action: "saveGameDataAfterKickout",
		gameID: personal.gameID,
		kickedName: store.players[store.gameflow.turnOrder[0]].name,
		kickedSeat: store.gameflow.turnOrder[0],
		seat: personal.pov,
		latestUpdate: personal.latestUpdate,
	}

	try {
		const response = await fetch("/BUS/processBUSturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (response.status === 400) {
			// Server refused: the target is no longer on turn, or the clock was reset
			// after this dialog opened. Nothing changed, so just drop the dialog.
			clearLoader()
			return { kickoutRejected: true }
		}
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.syncError) {
			failLoader(() => reloadGameData(), i18n.global.t("io.olderVersion"))
			recoverFailedSave()
			return
		}
		if (data.voteCast) {
			store.kickoutVotesData = typeof data.votesData === "string" ? JSON.parse(data.votesData || "{}") : data.votesData || {}
			if (data.threshold) store.kickoutVoteThreshold = data.threshold
			clearLoader()
			store.gameMessages.successText = i18n.global.t("io.kickoutVoteRecorded")
			return data
		}
		personal.kickoutRequired = 0
		personal.latestUpdate = data.latestUpdate
		// Action the kick locally before the follow-up save, the way resign() does:
		// until the kicked player leaves the turn order, saveGame still names them as
		// nextPlayer and no player ends up is_current - the lobby's "no current player".
		store.history.push([rf.HIST_KICKOUT, personal.pov, Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [store.gameflow.turnOrder[0]]])
		store.resetVarsOnTurnEnd()
		store.players[store.gameflow.turnOrder[0]].displayName = rf.BOT_NAME
		store.players[store.gameflow.turnOrder[0]].score = 0
		store.players[store.gameflow.turnOrder[0]].remainingActions = 0
		store.gameflow.turnOrder.shift()
		// actionAnyBotMooves() returns early in PHASE_ADD_BUS / PHASE_ALTER_TIME,
		// so an emptied turn order would otherwise reach saveGame unhandled
		if (store.gameflow.turnOrder.length === 0) controller.endCurrentPhase()
		// Now set the game to the next state
		// Count non players and end game if only 1 left
		var nbNonPlayers = 0
		for (let i = 0; i < store.players.length; i++) if (store.players[i].displayName === rf.BOT_NAME) nbNonPlayers++

		if (nbNonPlayers >= store.players.length - 1) {
			// Only 1 player left, so end game
			store.gameflow.phase = rf.PHASE_GAME_OVER
			store.gameflow.gameEnded = 4
			model.endGame()
			saveGame(false)
			return
		} else {
			Bot.actionAnyBotMooves()
			saveGame(true)
			controller.startPlayerTurn()
		}
	} catch (error) {
		console.error("Error kicking:", error)
		failLoader(() => reloadGameData(), i18n.global.t("io.kickError"))
		recoverFailedSave()
	}
}

export async function saveZoom(zoomLevel) {
	//const store = useModelStore()
	const personal = usePersonalStore()
	let csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/BUS/changeBUSviewport/", {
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

export async function copyGameToNewPracticeGame() {
	const store = useModelStore()
	const personal = usePersonalStore()

	// Export the visible replay position with the history cut at that point.
	const historyCopy = [...store.history]
	let data
	try {
		store.history = store.history.slice(0, store.replayStep + 1)
		data = funcs.exportBUSmodel(false)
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
		console.error("Error copying BUS game:", error)
		return null
	}
}

export async function castVote(topic) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.topMenuViews.showLoader = true
	store.topMenuViews.retryAction = null
	store.gameMessages.errorText = ""
	let csrftoken = funcs.getCookie("csrftoken")

	let postData = {
		action: "castVote", // USED
		topic: topic, // USED
		gameID: personal.gameID, // USED
	}

	try {
		const response = await fetch("/BUS/castVote/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			store.rewindErrorText = i18n.global.t("io.contactAdmin")
			throw new Error("Network response was not ok")
		}
		const data = await response.json()

		clearLoader()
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
		} else store.rewindErrorText = i18n.global.t("io.contactAdmin")
	} catch (error) {
		console.error("Error fetching data:", error)
		failLoader(() => castVote(topic), i18n.global.t("io.contactAdmin"))
		return false
	}
}
