/**
 * All communication with the Django backend for the URR scaffold.
 *
 * Generic actions supported: save turn, resign, kickout, chat, notes, bug
 * report, votes, rewind and polling for the latest data. Extend as needed.
 */

import * as funcs from "../js/URRfuncs.js"
import i18n from "../i18n.js"

const t = i18n.global.t
import * as rf from "../js/URRreference.js"
import * as model from "../js/URRmodel.js"
import * as controller from "../js/URRcontroller.js"
import * as WS from "./URRwebsocket.js"
import { useModelStore } from "../stores/URRstore.js"
import { usePersonalStore } from "../stores/URRpersonal.js"

export async function sendDiscordWebhook(message) {
	let csrftoken = funcs.getCookie("csrftoken")
	fetch("/sendAdminMessage/", {
		method: "POST",
		headers: { "Content-Type": "application/json", "X-CSRFToken": csrftoken },
		body: JSON.stringify({ message: message }),
	}).catch((error) => console.error("Error sending webhook:", error))
}

export function getNextCurrentPlayers() {
	const store = useModelStore()
	const personal = usePersonalStore()

	if (personal.trainingGame && store.gameflow.turnOrder.length > 0) {
		return {
			allIsCurrentPlayers: [personal.name],
			allRemainingPlayersInTurnOrder: [personal.name],
			allIsCurrentPlayerSeats: [store.gameflow.turnOrder[0]],
			allRemainingPlayerSeats: [store.gameflow.turnOrder[0]],
		}
	}

	const allIsCurrentPlayers = []
	let allIsCurrentPlayerSeats = []
	if (store.gameflow.turnOrder.length > 0) {
		const currentPlayer = store.players[store.gameflow.turnOrder[0]]
		// One remaining player persists bot moves so concurrent clients do not race.
		const actingPlayer = currentPlayer.isMissing ? store.players[controller.botTurnPlayerIndex()] : currentPlayer
		if (!actingPlayer) throw new Error(t("io.noActivePlayer"))
		allIsCurrentPlayers.push(actingPlayer.name)
		allIsCurrentPlayerSeats = [controller.botTurnPlayerIndex() >= 0 && currentPlayer.isMissing ? controller.botTurnPlayerIndex() : store.gameflow.turnOrder[0]]
	}
	const remainingSeats = store.gameflow.turnOrder.filter((idx) => !store.players[idx].isMissing)
	const allRemainingPlayersInTurnOrder = remainingSeats.map((idx) => store.players[idx].name)
	return { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats: remainingSeats }
}

export async function saveGame(saveRewind = true) {
	const store = useModelStore()
	const personal = usePersonalStore()

	let wsConnecting = null
	if (personal.liveWS) wsConnecting = WS.StartWebSocket()

	personal.haltPlay = true
	store.viewSettings.isSaving = true

	try {
		// A resignation or kickout down to the last player ends the game before any bot replay.
		if (!model.finishGameIfOnePlayerLeft()) {
			// Read the flags immediately before the save so a just-set auto-pass is not missed.
			if (store.gameflow.phase === rf.PHASE_SETTLEMENT) await refreshAutoPassData()
			model.playInactiveSeats(store.autoPassData)
		}
	} catch (error) {
		// The App.vue fallback retries the abandoned seat on the next load.
		console.error("Unable to resolve inactive seats:", error)
	}
	const { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats } = getNextCurrentPlayers()

	let postData = {
		action: "saveGame",
		latestUpdate: personal.latestUpdate,
		gameDataCompressed: funcs.exportURRmodel(store.gameflow.phase === rf.PHASE_GAME_OVER),
		// Plain JSON sidecar so the server never has to decode the msgpack save.
		openingMarker: JSON.stringify({ opening: true, players: store.players.map((player) => player.name), replayStart: store.history[0]?.[3] ?? [] }),
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		saveRewind: saveRewind,
		allIsCurrentPlayers: allIsCurrentPlayers,
		allRemainingPlayersInTurnOrder: allRemainingPlayersInTurnOrder,
		allIsCurrentPlayerSeats: allIsCurrentPlayerSeats,
		allRemainingPlayerSeats: allRemainingPlayerSeats,
	}
	if (personal.pov >= 0) postData.checkName = store.players[personal.pov]?.name

	console.log("Saving data....")

	if (store.gameflow.phase === rf.PHASE_GAME_OVER) {
		postData.status = "FINISHED"
		postData.saveRewind = false
		const finalPositions = store.gameflow.finalPositions?.length
			? store.gameflow.finalPositions
			: (() => {
				const groups = []
				for (const index of Array.from(store.players.keys()).filter((index) => !store.players[index].isMissing).sort((a, b) => store.players[b].score - store.players[a].score)) {
					const group = groups.at(-1)
					if (group && store.players[group[0]].score === store.players[index].score) group.push(index)
					else groups.push([index])
				}
				return groups
			})()
		postData.finalPositions = finalPositions
		postData.winnerUsername = finalPositions[0]?.map((index) => store.players[index].name) ?? []
		const tournamentData = []
		finalPositions.forEach((group, groupIndex) => {
			if (group.length === 0) return
			const names = group.map((index) => store.players[index].name)
			// The shared tournament parser takes every entry but the last as a name,
			// except the winner row which has names only.
			tournamentData.push(groupIndex === 0 ? names : [...names, store.players[group[0]].score])
		})
		postData.tournamentData = tournamentData
	}

	try {
		const response = await fetch("/URR/processURRturn/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (data.syncError === true) {
			store.gameMessages.errorText = t("io.olderVersion")
			return false
		}
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout

		if (personal.liveWS) WS.broadcastGameUpdate(wsConnecting)

		personal.haltPlay = false
		controller.startPlayerTurn()
		return true
	} catch (error) {
		console.error("Error saving game:", error)
		store.gameMessages.errorText = t("io.saveUnconfirmed")
		return false
	} finally {
		store.viewSettings.isSaving = false
		if (!personal.haltPlay) WS.refreshPendingGameUpdate()
	}
}

async function autoPassRequest(action, payload = {}) {
	const personal = usePersonalStore()
	const response = await fetch("/URR/processURRturn/", {
		method: "POST",
		body: JSON.stringify({ action, gameID: personal.gameID, ...payload }),
		headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
	})
	const data = await response.json()
	if (!response.ok || data.ok === false) throw new Error(data.error || "Network response was not ok")
	useModelStore().setAutoPassData(data.autoPassData || {})
	return data.autoPassData || {}
}

export async function saveAutoPass(mode, prices = [], target = null) {
	try {
		await autoPassRequest("setAutoPass", { mode, prices, target })
		return true
	} catch (error) {
		console.error("Error saving auto-pass:", error)
		return false
	}
}

export async function refreshAutoPassData() {
	try {
		return await autoPassRequest("getAutoPassData")
	} catch (error) {
		console.error("Error fetching auto-pass data:", error)
		return useModelStore().autoPassData
	}
}

export async function copyGameToNewPracticeGame(step) {
	const store = useModelStore()
	const personal = usePersonalStore()

	const historyCopy = [...store.history]
	let data
	try {
		store.history = store.history.slice(0, Math.max(1, step + 1))
		data = funcs.exportURRmodel()
	} finally {
		store.history = historyCopy
	}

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
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		return await response.json()
	} catch (error) {
		console.error("Error copying URR game:", error)
		return null
	}
}

export async function sendChatMessage(newEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.isSendingChat = true
	store.gameMessages.chatErrorText = ""
	try {
		const response = await fetch("/URR/sendChatMessageURR/", {
			method: "POST",
			body: JSON.stringify({ action: "sendChatMessage", player: personal.name, gameID: personal.gameID, newEntry: newEntry }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		store.chatData = funcs.decompressChatData(data.chatData)
		if (personal.liveWS) WS.broadcastChatUpdate()
		return true
	} catch (error) {
		console.error("Error sending chat:", error)
		store.gameMessages.chatErrorText = t("io.chatError")
		return false
	} finally {
		store.viewSettings.isSendingChat = false
	}
}

export async function reloadChatData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	try {
		const response = await fetch("/URR/data/2/", {
			method: "POST",
			body: JSON.stringify({ gameID: personal.gameID }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		store.chatData = funcs.decompressChatData(data.chatData)
		if (store.viewSettings.showHistory) {
			store.clearHistoryHelpers()
			store.viewSettings.showHistory = false
		}
		store.viewSettings.showChat = true
	} catch (error) {
		console.error("Error fetching chat data:", error)
	}
}

export async function reloadGameData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay || store.viewSettings.isSaving || store.viewSettings.performingRewind) return
	const requestedUpdate = personal.latestUpdate
	store.viewSettings.showLoader = true
	try {
		const response = await fetch("/URR/data/1/", {
			method: "POST",
			body: JSON.stringify({ gameID: personal.gameID }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (store.viewSettings.showReplay || store.viewSettings.isSaving || store.viewSettings.performingRewind || personal.latestUpdate !== requestedUpdate) return
		updateKickoutData(data)
		model.importGameData(data.gameData)
		model.setMissingPlayers(data.missingPlayers)
		personal.secondsToNextKickout = data.secondsToNextKickout
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
	} catch (error) {
		console.error("Error fetching game data:", error)
	} finally {
		store.viewSettings.showLoader = false
		controller.startPlayerTurn()
	}
}

export async function saveNotes() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.isSavingNotes = true
	store.gameMessages.notesErrorText = ""
	try {
		const response = await fetch("/URR/saveNotesURR/", {
			method: "POST",
			body: JSON.stringify({ action: "saveNotes", player: personal.name, gameID: personal.gameID, notes: funcs.htmlEscape(personal.notes) }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		const data = await response.json()
		if (data.error) {
			store.gameMessages.notesErrorText = data.error
			return
		}
		if (!response.ok) throw new Error("Network response was not ok")
		if (!data.notePosted) {
			store.gameMessages.notesErrorText = t("io.notesWebmaster")
			return
		}
	} catch (error) {
		console.error("Error saving notes:", error)
		store.gameMessages.notesErrorText = t("io.notesError")
	} finally {
		store.viewSettings.isSavingNotes = false
	}
}

export async function resign() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	try {
		const response = await fetch("/URR/processURRturn/", {
			method: "POST",
			body: JSON.stringify({ gameID: personal.gameID, action: "resign", user: personal.name }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		const data = await response.json()
		if (!response.ok) throw new Error(data.error || "Network response was not ok")
		model.setMissingPlayers(data.missingPlayers)
		// Finish before the resign entry so its state patch carries the final result.
		model.finishGameIfOnePlayerLeft()
		model.addHistory(rf.HIST_RESIGN, personal.pov)
		// No rewind point: rewinding cannot undo a resignation on the server.
		return await saveGame(false)
	} catch (error) {
		console.error("Error resigning:", error)
		store.gameMessages.errorText = t("io.resignError")
		return false
	} finally {
		store.viewSettings.showLoader = false
	}
}

function updateKickoutData(data) {
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.kickoutRequired = data.kickoutRequired
	personal.kickoutFlexiData = data.KickoutFlexiDataArray
	personal.kickoutSecondsRemaining = data.secondsToNextKickout
	personal.kickoutTimerUpdatedAt = Date.now()
	personal.secondsToNextKickout = data.secondsToNextKickout
	store.kickoutVotesData = data.kickoutVotesData
	store.kickoutVoteThreshold = data.kickoutVoteThreshold
	if (data.autoPassData) store.setAutoPassData(data.autoPassData)
	model.setMissingPlayers(data.missingPlayers)
}

export async function kickout() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	const kickedPlayerObj = controller.timedOutPlayerObj()
	const kickedPlayerIndex = store.gameflow.turnOrder[0]
	try {
		const response = await fetch("/URR/processURRturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "kickout",
				gameID: personal.gameID,
				kickedName: kickedPlayerObj.name,
				kickedSeat: kickedPlayerIndex,
				seat: personal.pov,
				latestUpdate: personal.latestUpdate,
			}),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		const data = await response.json()
		if (!response.ok) throw new Error(data.error || t("io.kickError"))
		if (data.syncError) {
			store.gameMessages.errorText = t("io.olderVersion")
			return
		}
		if (data.voteCast) {
			store.kickoutVotesData = JSON.parse(data.votesData)
			store.kickoutVoteThreshold = data.threshold
			store.gameMessages.successText = t("io.kickVoteRecorded")
			return data
		}
		personal.kickoutRequired = 0
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout
		model.setMissingPlayers(data.missingPlayers)
		// Finish before the kickout entry so its state patch carries the final result.
		model.finishGameIfOnePlayerLeft()
		model.addHistory(rf.HIST_KICKOUT, model.getPlayerIndexByName(kickedPlayerObj.name), null, personal.pov)
		// Save the abandoned seat without creating a rewind across the kickout.
		if (!await saveGame(false)) return
		return data
	} catch (error) {
		console.error("Error kicking:", error)
		store.gameMessages.errorText = error.message
	} finally {
		store.viewSettings.showLoader = false
	}
}

export async function castVote(topic) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	try {
		const response = await fetch("/URR/castVote/", {
			method: "POST",
			body: JSON.stringify({ action: "castVote", topic: topic, gameID: personal.gameID }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (data.voteChanged === true) {
			if (topic === rf.DELETE_VOTE_TOPIC) {
				personal.votedToDelete = true
				store.deleteVotesData = JSON.parse(data.votesData)
				if (data.redirect_url) window.location.href = data.redirect_url
			} else if (topic === rf.STATS_EXCLUDE_VOTE_TOPIC) {
				personal.votedToExclude = true
				store.statsExcludeVotesData = JSON.parse(data.votesData)
			}
		} else store.gameMessages.errorText = t("io.voteError")
	} catch (error) {
		console.error("Error casting vote:", error)
		store.gameMessages.errorText = t("io.voteError")
	}
	store.viewSettings.showLoader = false
}

export async function checkForLatestData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay || store.viewSettings.isSaving || store.viewSettings.performingRewind) return
	const requestedUpdate = personal.latestUpdate
	try {
		const response = await fetch("/URR/data/3/", {
			method: "POST",
			body: JSON.stringify({ gameID: personal.gameID, latestUpdate: personal.latestUpdate }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (store.viewSettings.showReplay || store.viewSettings.isSaving || store.viewSettings.performingRewind || personal.latestUpdate !== requestedUpdate) return
		if (data.gameDoesNotExist === true) {
			location.reload()
			return
		}
		updateKickoutData(data)
		if (data.latest === true) return
		model.importGameData(data.gameData)
		model.setMissingPlayers(data.missingPlayers)
		personal.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout
		window.initData.latestUpdate = data.latestUpdate
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error checking for latest data:", error)
	}
}

export async function submitBug(bugContent) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	try {
		const response = await fetch("/URR/bugEntry/", {
			method: "POST",
			body: JSON.stringify({ gameID: personal.gameID, action: "bugentry", description: bugContent, gameData: funcs.exportURRmodel() }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (data.bugEntrySuccess) {
			store.gameMessages.successText = t("io.bugSubmitted")
			store.viewSettings.showBug = false
		} else store.gameMessages.errorText = t("io.notesWebmaster")
	} catch (error) {
		console.error("Error submitting bug:", error)
		store.gameMessages.errorText = t("io.notesWebmaster")
	}
	store.viewSettings.showLoader = false
}

export async function loadRewind() {
	const store = useModelStore()
	if (store.turnDraft.start) {
		store.gameMessages.errorText = t("io.rewindResetFirst")
		return
	}
	if (store.viewSettings.performingRewind || store.viewSettings.showLoader || store.viewSettings.isSaving || store.viewSettings.showReplay) return
	const personal = usePersonalStore()
	const wasHalted = personal.haltPlay
	personal.haltPlay = true
	store.viewSettings.performingRewind = true
	store.viewSettings.showLoader = true
	store.gameMessages.errorText = ""
	store.gameMessages.successText = ""
	try {
		const response = await fetch("/URR/processURRturn/", {
			method: "POST",
			body: JSON.stringify({ action: "loadRewind", gameID: personal.gameID, latestUpdate: personal.latestUpdate }),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		if (data.syncError) {
			store.gameMessages.errorText = t("io.olderVersion")
			return
		}
		if (data.errorMessage) {
			store.gameMessages.errorText = data.errorMessage
			personal.haltPlay = wasHalted
			return
		}
		model.importGameData(data.gameData)
		model.addHistory(rf.HIST_REWIND, rf.SUPER_USERS.includes(personal.name) ? -1 : personal.pov, null, 0)
		// Forced moves would replay and save at once, so the next rewind could never go further back.
		store.turnDraft.pauseAutomatic = true
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		if (await updateDataFromLoadRewind()) {
			store.gameMessages.successText = t("io.rewindLoaded")
			store.viewSettings.showRewindPanel = false
		}
	} catch (error) {
		console.error("Error rewinding:", error)
		store.gameMessages.errorText = t("io.rewindUnconfirmed")
	} finally {
		store.viewSettings.showLoader = false
		store.viewSettings.performingRewind = false
		if (!personal.haltPlay) WS.refreshPendingGameUpdate()
	}
}

async function updateDataFromLoadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats } = getNextCurrentPlayers()
	try {
		const response = await fetch("/URR/processURRturn/", {
			method: "POST",
			body: JSON.stringify({
				action: "updateDataFromLoadRewind",
				turn: store.gameflow.turn,
				allIsCurrentPlayers: allIsCurrentPlayers,
				allRemainingPlayersInTurnOrder: allRemainingPlayersInTurnOrder,
				allIsCurrentPlayerSeats: allIsCurrentPlayerSeats,
				allRemainingPlayerSeats: allRemainingPlayerSeats,
				gameID: personal.gameID,
				phase: store.gameflow.phase,
				gameDataCompressed: funcs.exportURRmodel(store.gameflow.phase === rf.PHASE_GAME_OVER),
			}),
			headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
		})
		if (!response.ok) throw new Error("Network response was not ok")
		const data = await response.json()
		personal.latestUpdate = data.latestUpdate
		window.initData.latestUpdate = data.latestUpdate
		personal.secondsToNextKickout = data.secondsToNextKickout
		if (personal.liveWS) WS.broadcastGameUpdate()
		controller.startPlayerTurn()
		return true
	} catch (error) {
		console.error("Error updating after rewind:", error)
		personal.haltPlay = true
		store.gameMessages.errorText = t("io.rewoundUnconfirmed")
		return false
	}
}
