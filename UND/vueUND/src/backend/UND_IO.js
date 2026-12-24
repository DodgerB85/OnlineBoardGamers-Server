/** Backend I/O for UND: the Django server stores opaque gameData + hidden blobs and passes turns. */
import { compressJSON, decompressJSON } from "../js/UNDcompress.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

export function getCookie(name) {
	const cookies = document.cookie ? document.cookie.split(";") : []
	for (const c of cookies) {
		const cookie = c.trim()
		if (cookie.startsWith(name + "=")) return decodeURIComponent(cookie.substring(name.length + 1))
	}
	return null
}

function post(url, body) {
	const csrftoken = getCookie("csrftoken")
	return fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", "X-CSRFToken": csrftoken ?? "" },
		body: JSON.stringify(body),
	})
}

function put(url, body) {
	const csrftoken = getCookie("csrftoken")
	return fetch(url, {
		method: "PUT",
		headers: { "Content-Type": "application/json", "X-CSRFToken": csrftoken ?? "" },
		body: JSON.stringify(body),
	})
}

export function compress(data) {
	return compressJSON(data)
}

export function decompress(input) {
	return decompressJSON(input)
}

export async function saveGame(payload) {
	const body = {
		action: "saveGame",
		gameID: payload.gameID,
		latestUpdate: payload.latestUpdate,
		gameData: payload.gameData,
		hiddenData: payload.hiddenData,
		turn: payload.turn,
		phase: payload.phase,
		status: payload.status,
		finalReveal: payload.finalReveal ?? false,
		allIsCurrentPlayers: payload.allIsCurrentPlayers,
		allRemainingPlayersInTurnOrder: payload.allRemainingPlayersInTurnOrder,
		allIsCurrentPlayerSeats: payload.allIsCurrentPlayerSeats,
		allRemainingPlayerSeats: payload.allRemainingPlayerSeats,
		saveRewind: payload.saveRewind ?? true,
		midTurnSave: payload.midTurnSave ?? false,
		gameStart: payload.gameStart ?? false,
		checkName: payload.actor,
		winnerUsername: payload.winner,
		winnerSeat: payload.winnerSeat,
		winnerSeats: payload.winnerSeats ?? payload.finalPositionsSeats?.[0] ?? payload.finalPositions?.[0],
		finalPositions: payload.finalPositions,
		finalPositionsSeats: payload.finalPositionsSeats,
	}
	const response = await post("/UND/processUNDturn/", body)
	if (!response.ok) {
		const error = await response.json().catch(() => ({}))
		throw new Error(error.error || "Network response was not ok")
	}
	return response.json()
}

export async function reloadGameData(gameID, latestUpdate) {
	const response = await post("/UND/data/3/", { gameID, latestUpdate })
	if (!response.ok) throw new Error("Network response was not ok")
	return response.json()
}

export async function loadChat(gameID) {
	const response = await post("/UND/data/2/", { gameID })
	if (!response.ok) throw new Error("Network response was not ok")
	const data = await response.json()
	return data.chatData
}

export async function saveZoom(gameID, zoomLevel) {
	const personal = usePersonalStore()
	// shared_save_zoom requires the seat index when not saving for all players.
	const response = await put("/UND/saveZoomUND/", { action: "zoom", gameID, zoomLevel, playerNumber: personal.pov, allPlayers: false })
	if (!response.ok) throw new Error("Network response was not ok")
}

export async function sendChatMessage(gameID, newEntry) {
	const response = await post("/UND/sendChatMessageUND/", { action: "sendChatMessage", gameID, newEntry })
	if (!response.ok) throw new Error("Network response was not ok")
	const data = await response.json()
	return data.chatData
}

export async function saveNotes(gameID, notes) {
	const response = await post("/UND/saveNotesUND/", { action: "saveNotes", gameID, notes })
	if (!response.ok) throw new Error("Network response was not ok")
}

export async function loadRewind(gameID, latestUpdate) {
	const response = await post("/UND/processUNDturn/", { action: "loadRewind", gameID, latestUpdate })
	if (!response.ok) throw new Error("Network response was not ok")
	return response.json()
}

export async function loadFinalReveal(gameID, latestUpdate) {
	const response = await post("/UND/data/4/", { gameID, latestUpdate })
	if (!response.ok) throw new Error("Network response was not ok")
	return response.json()
}

export async function updateDataFromLoadRewind(payload) {
	const response = await post("/UND/processUNDturn/", {
		action: "updateDataFromLoadRewind",
		gameID: payload.gameID,
		latestUpdate: payload.latestUpdate,
		turn: payload.turn,
		phase: payload.phase,
		gameData: payload.gameData,
		hiddenData: payload.hiddenData,
		allIsCurrentPlayers: payload.allIsCurrentPlayers,
		allRemainingPlayersInTurnOrder: payload.allRemainingPlayersInTurnOrder,
		allIsCurrentPlayerSeats: payload.allIsCurrentPlayerSeats,
		allRemainingPlayerSeats: payload.allRemainingPlayerSeats,
	})
	if (!response.ok) throw new Error("Network response was not ok")
	return response.json()
}

export async function resign(gameID, latestUpdate, seat = null) {
	const body = { action: "resign", gameID, latestUpdate }
	if (Number.isInteger(seat) && seat >= 0) body.seat = seat
	const response = await post("/UND/processUNDturn/", body)
	if (!response.ok) {
		const errorBody = await response.json().catch(() => ({}))
		throw new Error(errorBody.error || "Network response was not ok")
	}
	return response.json()
}

export async function passKickout(gameID, latestUpdate) {
	const response = await post("/UND/processUNDturn/", { action: "passKickout", gameID, latestUpdate })
	if (!response.ok) {
		const errorBody = await response.json().catch(() => ({}))
		throw new Error(errorBody.error || "Network response was not ok")
	}
	return response.json()
}

export async function castVote(gameID, topic, choice = true) {
	const response = await post("/UND/castVote/", { gameID, topic, choice })
	if (!response.ok) throw new Error("Network response was not ok")
	return response.json()
}

export async function kickout(gameID, kickedName, latestUpdate, kickedSeat, voterSeat = null) {
	const body = { action: "kickout", gameID, kickedName, kickedSeat, latestUpdate }
	if (Number.isInteger(voterSeat) && voterSeat >= 0) body.seat = voterSeat
	const response = await post("/UND/processUNDturn/", body)
	if (!response.ok) {
		const errorBody = await response.json().catch(() => ({}))
		throw new Error(errorBody.error || "Network response was not ok")
	}
	return response.json()
}
