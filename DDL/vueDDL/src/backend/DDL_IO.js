/**
 * All communication with the Django backend for Duck Dealer.
 */

import * as funcs from "../js/DDLfuncs.js"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as model from "../js/DDLmodel.js"
import * as controller from "../js/DDLcontroller.js"
import * as WS from "./DDLwebsocket.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import i18n from "../i18n.js"

const t = i18n.global.t

export async function sendDiscordWebhook(message) {
	const csrftoken = funcs.getCookie("csrftoken")
	fetch("/sendAdminMessage/", {
		method: "POST",
		headers: { "Content-Type": "application/json", "X-CSRFToken": csrftoken },
		body: JSON.stringify({ message }),
	}).catch((error) => console.error("Error sending webhook:", error))
}

export function getNextCurrentPlayers() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!store.players.length || !store.gameflow.turnOrder.length) {
		return { allIsCurrentPlayers: [], allRemainingPlayersInTurnOrder: [], allIsCurrentPlayerSeats: [], allRemainingPlayerSeats: [] }
	}
	const allRemainingPlayersInTurnOrder = store.gameflow.turnOrder.map((idx) => store.players[idx].name)
	const allIsCurrentPlayers = [allRemainingPlayersInTurnOrder[0]]
	const allRemainingPlayerSeats = [...store.gameflow.turnOrder]
	return { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats: allRemainingPlayerSeats.slice(0, 1), allRemainingPlayerSeats }
}

function buildTournamentData() {
	const store = useModelStore()
	const groups = store.gameflow.finalPositions
	const result = []
	for (let i = 0; i < groups.length; i++) {
		for (const idx of groups[i]) {
			result.push(i === 0 ? [store.players[idx].name] : [store.players[idx].name, store.gameflow.tournamentScores?.[idx] ?? rules.finalScore(store.players[idx])])
		}
	}
	return result
}

function parseVotes(value) {
	if (typeof value === "string") {
		try {
			return JSON.parse(value || "{}")
		} catch {
			return {}
		}
	}
	return value && typeof value === "object" ? value : {}
}

function serverMessage(error) {
	const data = error && error.data
	return data?.error || data?.errorMessage || data?.message || null
}

function reloadForVersion(message) {
	const store = useModelStore()
	store.gameMessages.errorText = message || t("errors.staleVersion")
	const loc = typeof window !== "undefined" ? window.location : typeof location !== "undefined" ? location : null
	if (loc && typeof loc.reload === "function") loc.reload()
	return null
}

async function postJson(url, body) {
	const response = await fetch(url, {
		method: "POST",
		body: JSON.stringify(body),
		headers: { "X-CSRFToken": funcs.getCookie("csrftoken") },
	})
	const parse = async () => {
		try {
			return await response.json()
		} catch {
			return null
		}
	}
	if (response.status === 409) {
		const data = await parse()
		return reloadForVersion(data?.error || data?.errorMessage || data?.message)
	}
	if (!response.ok) {
		const data = await parse()
		if (data && data.reload === true) return reloadForVersion(data.error || data.errorMessage || data.message)
		const error = new Error(data?.error || data?.errorMessage || data?.message || `HTTP ${response.status || "error"}`)
		error.status = response.status
		error.data = data || {}
		throw error
	}
	const data = await parse()
	if (data && data.reload === true) return reloadForVersion(data.error || data.errorMessage || data.message)
	return data
}

// Apply kickout/flexi-time fields shared by every save, poll, rewind and
// kickout response. Absent fields are left alone so a partial response cannot
// hide an active timer.
function applyKickoutState(data) {
	if (!data || typeof data !== "object") return
	const store = useModelStore()
	const personal = usePersonalStore()
	if (data.latestUpdate !== undefined) {
		personal.latestUpdate = data.latestUpdate
		if (typeof window !== "undefined" && window.initData) window.initData.latestUpdate = data.latestUpdate
	}
	if (data.secondsToNextKickout !== undefined) personal.secondsToNextKickout = data.secondsToNextKickout
	if (data.kickoutRequired !== undefined) personal.kickoutRequired = data.kickoutRequired
	if (Array.isArray(data.KickoutFlexiDataArray)) personal.kickoutFlexiData = data.KickoutFlexiDataArray
	if (data.kickoutVotesData !== undefined) store.kickoutVotesData = parseVotes(data.kickoutVotesData)
	if (data.kickoutVoteThreshold !== undefined) store.kickoutVoteThreshold = data.kickoutVoteThreshold
	if (data.votesData !== undefined && data.kickoutVotesData === undefined) store.kickoutVotesData = parseVotes(data.votesData)
	if (data.threshold !== undefined && data.kickoutVoteThreshold === undefined) store.kickoutVoteThreshold = data.threshold
	if (data.finishedGame !== undefined) personal.finishedGame = Boolean(data.finishedGame)
}

// Saves are queued so two actions in quick succession cannot drop one: the old
// code returned early while a previous save was still in flight.
let saveQueue = Promise.resolve()

export function saveGame(saveRewind = true, options = {}) {
	const run = saveQueue.then(() => performSave(saveRewind, options))
	saveQueue = run.catch(() => {})
	return run
}

async function performSave(saveRewind = true, options = {}) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.haltPlay || store.viewSettings.showReplay) return
	let wsConnecting = null
	if (personal.liveWS && !personal.trainingGame && typeof WS.StartWebSocket === "function") {
		try {
			wsConnecting = WS.StartWebSocket()
		} catch {
			wsConnecting = null
		}
	}

	personal.haltPlay = true
	store.viewSettings.showLoader = true

	const { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats } = getNextCurrentPlayers()
	const finished = store.gameflow.phase === rf.PHASE_GAME_OVER
	const postData = {
		action: "saveGame",
		latestUpdate: personal.latestUpdate,
		gameData: model.exportGameData(finished),
		turn: store.gameflow.turn,
		phase: store.gameflow.phase,
		status: "ACTIVE",
		gameID: personal.gameID,
		saveRewind: saveRewind,
		allIsCurrentPlayers,
		allRemainingPlayersInTurnOrder,
		allIsCurrentPlayerSeats,
		allRemainingPlayerSeats,
		noNotify: options.noNotify === true,
	}

	if (options.checkName) postData.checkName = options.checkName
	if (personal.removeCurrentFlexTime && personal.removeCurrentFlexTimeName) {
		postData.checkName = personal.removeCurrentFlexTimeName
	}
	if (rf.SUPER_USERS.includes(personal.name) && personal.pov >= 0) postData.checkName = store.players[personal.pov].name

	if (finished) {
		postData.status = "FINISHED"
		postData.saveRewind = false
		postData.winnerUsername = store.gameflow.winnerNames
		postData.winnerSeats = store.gameflow.finalPositions?.[0] || []
		postData.finalPositions = store.gameflow.finalPositions
		postData.finalPositionsSeats = store.gameflow.finalPositions
		postData.tournamentData = buildTournamentData()
	}

	try {
		const data = await postJson("/DDL/processDDLturn/", postData)
		if (!data) return
		if (data.syncError === true) {
			store.gameMessages.errorText = t("errors.staleVersion")
			return
		}
		if (data.errorMessage || data.error) {
			store.gameMessages.errorText = data.errorMessage || data.error
			return
		}
		applyKickoutState(data)
		// Any accepted save reset the server turn clock.
		if (data.kickoutRequired === undefined) personal.kickoutRequired = 0
		if (finished) personal.finishedGame = true
		if (typeof WS.broadcastGameUpdate === "function" && (personal.liveWS || wsConnecting)) {
			try {
				Promise.resolve(WS.broadcastGameUpdate(wsConnecting)).catch(() => {})
			} catch {
				/* notification failures must not fail the save */
			}
		}
		store.viewSettings.showLoader = false
		personal.haltPlay = false
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error saving game:", error)
		store.gameMessages.errorText = serverMessage(error) || t("errors.saveGame")
		store.viewSettings.showLoader = false
		personal.haltPlay = false
	} finally {
		if (store.viewSettings.showLoader) store.viewSettings.showLoader = false
		if (personal.haltPlay) personal.haltPlay = false
		// A notice that arrived while this save was in flight is fetched now.
		if (personal.liveWS && !personal.trainingGame && typeof WS.refreshPendingGameUpdate === "function") WS.refreshPendingGameUpdate()
	}
}

export async function saveBid(bid, round = 1, tiedPlayers = []) {
	const personal = usePersonalStore()
	try {
		const data = await postJson("/DDL/processDDLturn/", { action: "saveBid", gameID: personal.gameID, bid, round, tiedPlayers })
		return data || { ok: false, error: t("errors.couldNotSaveBid") }
	} catch (error) {
		console.error("Error saving bid:", error)
		return { ok: false, error: serverMessage(error) || t("errors.couldNotSaveBid") }
	}
}

export async function getBids(round = 1, tiedPlayers = []) {
	const personal = usePersonalStore()
	try {
		const data = await postJson("/DDL/processDDLturn/", { action: "getBids", gameID: personal.gameID, round, tiedPlayers })
		return data || { ready: false }
	} catch (error) {
		console.error("Error getting bids:", error)
		return { ready: false }
	}
}

export async function openAuctionTiebreak(tiedPlayers) {
	const personal = usePersonalStore()
	try {
		const data = await postJson("/DDL/processDDLturn/", { action: "openTiebreak", gameID: personal.gameID, latestUpdate: personal.latestUpdate, tiedPlayers })
		return data || { ok: false, error: t("errors.couldNotSaveBid") }
	} catch (error) {
		console.error("Error opening tie-break:", error)
		return { ok: false, error: serverMessage(error) || t("errors.couldNotSaveBid") }
	}
}

export async function sendChatMessage(newEntry) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	try {
		const data = await postJson("/DDL/sendChatMessageDDL/", { action: "sendChatMessage", player: personal.name, gameID: personal.gameID, newEntry })
		if (!data) return false
		if (data.error) {
			store.gameMessages.errorText = data.error
			return false
		}
		store.chatData = funcs.decompressChatData(data.chatData, personal.gameCreationTimestamp)
		if (personal.liveWS && typeof WS.broadcastChatUpdate === "function") WS.broadcastChatUpdate()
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
	try {
		const data = await postJson("/DDL/data/2/", { gameID: personal.gameID })
		if (!data) return
		store.chatData = funcs.decompressChatData(data.chatData, personal.gameCreationTimestamp)
	} catch (error) {
		console.error("Error fetching chat data:", error)
	}
}

export async function saveNotes() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	store.gameMessages.errorText = ""
	try {
		const data = await postJson("/DDL/saveNotesDDL/", {
			action: "saveNotes",
			player: personal.name,
			gameID: personal.gameID,
			notes: personal.notes,
		})
		if (!data) return
		if (data.error) {
			store.gameMessages.errorText = data.error
			return
		}
		if (!data.notePosted) {
			store.gameMessages.errorText = t("errors.webmaster")
		}
	} catch (error) {
		console.error("Error saving notes:", error)
		store.gameMessages.errorText = serverMessage(error) || t("errors.saveNotes")
	} finally {
		store.viewSettings.showLoader = false
	}
}

export async function resign() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	try {
		const data = await postJson("/DDL/processDDLturn/", {
			gameID: personal.gameID,
			action: "resign",
			user: personal.name,
			latestUpdate: personal.latestUpdate,
			seat: personal.pov,
		})
		if (!data) return false
		if (data.syncError) {
			store.gameMessages.errorText = t("errors.staleVersion")
			return false
		}
		if (data.error || data.errorMessage) {
			store.gameMessages.errorText = data.error || data.errorMessage
			return false
		}
		applyKickoutState(data)
		if (Array.isArray(data.missingPlayers) && data.missingPlayers.length > 0) {
			await dropMissingPlayers(data.missingPlayers, "resign", personal.pov)
		}
		return true
	} catch (error) {
		console.error("Error resigning:", error)
		store.gameMessages.errorText = serverMessage(error) || t("errors.resigning")
		return false
	} finally {
		store.viewSettings.showLoader = false
	}
}

// Resigned and kicked seats leave both turn orders, then the next real player's
// turn is saved. A missing current player's turn is closed first.
async function dropMissingPlayers(missingNames, reason = "missing", actorSeat = -1) {
	const store = useModelStore()
	const missingIndices = (missingNames || []).map((name) => store.players.findIndex((p) => p.name === name)).filter((idx) => idx >= 0)
	model.dropMissingPlayers(missingIndices, reason, actorSeat)
	await saveGame(true)
}

export async function kickout() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay) return false
	store.viewSettings.showLoader = true
	const kickedPlayerObj = controller.currentPlayerObj()
	const kickedSeat = controller.currentPlayerIndex()
	try {
		const data = await postJson("/DDL/processDDLturn/", {
			action: "kickout",
			gameID: personal.gameID,
			kickedName: kickedPlayerObj?.name,
			kickedSeat,
			seat: personal.pov,
			latestUpdate: personal.latestUpdate,
		})
		if (!data) return false
		if (data.syncError) {
			store.gameMessages.errorText = t("errors.staleVersion")
			return false
		}
		if (data.error || data.errorMessage) {
			store.gameMessages.errorText = data.error || data.errorMessage
			return false
		}
		applyKickoutState(data)
		if (data.voteCast) {
			if (data.votesData !== undefined) store.kickoutVotesData = parseVotes(data.votesData)
			if (data.threshold !== undefined) store.kickoutVoteThreshold = data.threshold
			store.gameMessages.successText = t("messages.kickoutVote")
			return data
		}
		if (Array.isArray(data.missingPlayers) && data.missingPlayers.length > 0) {
			await dropMissingPlayers(data.missingPlayers, "kickout", personal.pov >= 0 ? personal.pov : -1)
		}
		return data
	} catch (error) {
		console.error("Error kicking:", error)
		store.gameMessages.errorText = serverMessage(error) || t("errors.kicking")
		return false
	} finally {
		store.viewSettings.showLoader = false
	}
}

export async function copyGameToNewPracticeGame() {
	const store = useModelStore()
	const personal = usePersonalStore()

	// Frame k is the state after history[k]; the last frame is the live state.
	const historyCopy = [...store.history]
	let gameData
	try {
		store.history = store.history.slice(0, Math.min(store.replayStep + 1, store.history.length))
		gameData = model.exportGameData()
	} finally {
		store.history = historyCopy
	}

	try {
		const data = await postJson("/createGameCopy/", {
			action: "copyGame",
			gameID: personal.gameID,
			pov: personal.pov,
			turn: store.gameflow.turn,
			phase: store.gameflow.phase,
			data: gameData,
		})
		return data || null
	} catch (error) {
		console.error("Error copying DDL game:", error)
		return null
	}
}

export async function castVote(topic) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	try {
		const data = await postJson("/DDL/castVote/", { action: "castVote", topic, gameID: personal.gameID })
		if (!data) return
		if (data.voteChanged === true) {
			if (topic === rf.DELETE_VOTE_TOPIC) {
				personal.votedToDelete = true
				store.deleteVotesData = parseVotes(data.votesData)
				if (data.redirect_url) window.location.href = data.redirect_url
			} else if (topic === rf.STATS_EXCLUDE_VOTE_TOPIC) {
				personal.votedToExclude = true
				store.statsExcludeVotesData = parseVotes(data.votesData)
			}
		} else store.gameMessages.errorText = data.error || t("errors.castingVote")
	} catch (error) {
		console.error("Error casting vote:", error)
		store.gameMessages.errorText = serverMessage(error) || t("errors.castingVote")
	} finally {
		store.viewSettings.showLoader = false
	}
}

export async function checkForLatestData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	try {
		const data = await postJson("/DDL/data/3/", { gameID: personal.gameID, latestUpdate: personal.latestUpdate })
		if (!data) return
		if (data.gameDoesNotExist === true) {
			reloadForVersion(t("errors.staleVersion"))
			return
		}
		if (data.latest === true) {
			applyKickoutState(data)
			return
		}
		if (data.errorMessage || data.error) {
			store.gameMessages.errorText = data.errorMessage || data.error
			return
		}
		if (data.finishedGame !== undefined) personal.finishedGame = Boolean(data.finishedGame)
		if (data.gameData !== undefined) {
			model.importGameData(data.gameData, { finished: data.finishedGame === true })
			model.rebuildTurnOrder()
		}
		applyKickoutState(data)
		controller.startPlayerTurn()
	} catch (error) {
		console.error("Error checking for latest data:", error)
	}
}

export async function loadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.viewSettings.showLoader = true
	try {
		const data = await postJson("/DDL/processDDLturn/", { action: "loadRewind", gameID: personal.gameID, latestUpdate: personal.latestUpdate })
		if (!data) return
		if (data.syncError) {
			store.gameMessages.errorText = t("errors.staleVersion")
			return
		}
		if (data.errorMessage || data.error) {
			store.gameMessages.errorText = data.errorMessage || data.error
			return
		}
		applyKickoutState(data)
		model.importGameData(data.gameData)
		model.addHistory(rf.HIST_REWIND, personal.pov >= 0 ? personal.pov : -1, 0)
		if (!(await updateDataFromLoadRewind())) return
		store.gameMessages.successText = t("messages.rewindLoaded")
	} catch (error) {
		console.error("Error rewinding:", error)
		store.gameMessages.errorText = serverMessage(error) || t("errors.rewind")
	} finally {
		store.viewSettings.showLoader = false
		store.viewSettings.performingRewind = false
	}
}

async function updateDataFromLoadRewind() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const { allIsCurrentPlayers, allRemainingPlayersInTurnOrder, allIsCurrentPlayerSeats, allRemainingPlayerSeats } = getNextCurrentPlayers()
	try {
		const data = await postJson("/DDL/processDDLturn/", {
			action: "updateDataFromLoadRewind",
			latestUpdate: personal.latestUpdate,
			turn: store.gameflow.turn,
			allIsCurrentPlayers,
			allRemainingPlayersInTurnOrder,
			allIsCurrentPlayerSeats,
			allRemainingPlayerSeats,
			gameID: personal.gameID,
			phase: store.gameflow.phase,
			gameData: model.exportGameData(),
		})
		if (!data) return false
		if (data.syncError) {
			store.gameMessages.errorText = t("errors.staleVersion")
			return false
		}
		if (data.errorMessage || data.error) {
			store.gameMessages.errorText = data.errorMessage || data.error
			return false
		}
		applyKickoutState(data)
		if (personal.liveWS && typeof WS.broadcastGameUpdate === "function") WS.broadcastGameUpdate()
		controller.startPlayerTurn()
		return true
	} catch (error) {
		console.error("Error updating after rewind:", error)
		store.gameMessages.errorText = serverMessage(error) || t("errors.rewind")
		return false
	}
}
