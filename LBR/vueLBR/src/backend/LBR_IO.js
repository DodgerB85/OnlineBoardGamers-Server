// Server communication for Land Between Rivers.
import { ungzip } from "pako";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { RULES_VERSION } from "../js/LBRrules.js";
import { historySeat } from "../js/LBRhistory.js";
import { boardChanges } from "../js/LBRview.js";
import i18n from "../i18n.js";
import { retryDelay } from "../../../../Lobby/static/Lobby/common/liveRecovery.js";
import { broadcastChatUpdate, broadcastGameUpdate } from "./LBRwebsocket.js";

const API_BASE = "/LBR/";

function getCsrfToken() {
	const input = document.querySelector('input[name="csrfmiddlewaretoken"]');
	if (input) return input.value;
	const cookies = document.cookie.split(";");
	for (const cookie of cookies) {
		const [name, value] = cookie.trim().split("=");
		if (name === "csrftoken") return value;
	}
	return "";
}

async function sendJson(url, method, body, { redirectOnForbidden = true } = {}) {
	const response = await fetch(url, {
		method,
		credentials: "same-origin",
		headers: {
			"Content-Type": "application/json",
			"X-CSRFToken": getCsrfToken(),
		},
		body: JSON.stringify(body),
	});
	if (!response.ok) {
		if (response.status === 403 && redirectOnForbidden) {
			window.location.href = "/login/";
			return null;
		}
		const errorData = await response.json().catch(() => ({}));
		const error = Object.assign(new Error(errorData.error || `HTTP error ${response.status}`), { reload: !!errorData.reload });
		if (error.reload) {
			useModelStore().gameMessages.errorText = error.message || i18n.global.t("error.rulesVersionReload");
			if (typeof window !== "undefined" && window.location?.reload) window.location.reload();
		}
		throw error;
	}
	return response.json();
}

function postJson(url, body, options) {
	return sendJson(url, "POST", body, options);
}

// A game admin can ask the server to project another seat. Everyone else's
// seat is the one the server already assigned them.
function seatBody() {
	const personal = usePersonalStore();
	return personal.pov >= 0 ? { seat: personal.pov } : {};
}

let saveQueue = Promise.resolve();
let savingCount = 0;
let refreshQueued = false;
let refreshRetry = null;
let refreshFailures = 0;

function newActionId() {
	if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
	return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Send the whole local batch at once. The server applies every action to its
// private position and returns the viewer's next visible position.
export function submitActions(actions) {
	if (!actions.length) return Promise.resolve();
	const store = useModelStore();
	savingCount += 1;
	store.viewSettings.saving = true;
	saveQueue = saveQueue
		.then(() => doSubmitActions(actions))
		.finally(() => {
			savingCount -= 1;
			if (savingCount === 0) {
				store.viewSettings.saving = false;
				if (refreshQueued) {
					refreshQueued = false;
					checkForLatestData(true);
				}
			}
		});
	return saveQueue;
}

async function doSubmitActions(actions) {
	const store = useModelStore();
	if (!store.gameID) return;
	try {
		const data = await postJson(`${API_BASE}processLBRturn/`, {
			action: "move",
			gameID: store.gameID,
			latestUpdate: store.latestUpdate,
			rulesVersion: RULES_VERSION,
			actionID: newActionId(),
			actions,
			...seatBody(),
		});
		if (!data) return;
		if (data.syncError) {
			store.gameMessages.errorText = i18n.global.t("error.syncMoved");
			store.viewSettings.mode = "idle";
			store.viewSettings.selectedColour = null;
			await loadGame();
			return;
		}
		importPosition(store, data);
		store.gameMessages.errorText = "";
		await broadcastGameUpdate(data.latestUpdate);
	} catch (error) {
		console.error("Error saving LBR move", error);
		store.gameMessages.errorText = error.message || i18n.global.t("error.saveMoveFailed");
		if (error.reload) return;
		await loadGame();
	}
}

function parseVotes(value) {
	return typeof value === "string" ? JSON.parse(value || "{}") : value || {};
}

function importPosition(store, data, { preserveDraft = false } = {}) {
	const personal = usePersonalStore();
	if (data.gameData !== undefined) {
		const previous = store.game;
		const position = data.gameData ? JSON.parse(data.gameData) : null;
		// A response already in flight can arrive after the replay opens.
		if (store.replayIndex >= 0) store.liveGame = position;
		else store.game = position;
		if (!preserveDraft) {
			const added = position?.history?.slice(previous?.history?.length || 0) || [];
			const lastSeat = added[0] ? historySeat(added[0]) : -1;
			const lastPlayer = lastSeat >= 0 ? store.playerNames[lastSeat] : "";
			const botMove = lastSeat >= 0 && (store.aiSeats.includes(lastSeat) || (lastPlayer && store.missingPlayers.includes(lastPlayer)));
			store.viewSettings.aiHighlight = store.replayIndex < 0 && previous && position && botMove ? boardChanges(previous, position) : [];
			store.viewSettings.aiAction = store.replayIndex < 0 && previous && position && botMove ? added[0] || null : null;
			// Hold after each bot action while another bot move is due: the next
			// action is decided only when the player continues.
			const nextSeat = position?.pending ? position.pending.seat : position?.activeSeat;
			if (botMove && store.canPlayAi && store.viewSettings.pauseOnAi && store.replayIndex < 0 && !position?.gameOver && store.aiSeats.includes(nextSeat)) {
				store.viewSettings.aiPaused = true;
			}
			store.viewSettings.mode = "idle";
			store.viewSettings.selectedColour = null;
			store.viewSettings.pendingMonumentAt = null;
			store.undoStack = [];
			store.pendingActions = [];
			store.turnStart = position ? JSON.parse(JSON.stringify(position)) : null;
		}
	}
	if (data.finishedGame !== undefined) store.finishedGame = data.finishedGame;
	if (data.missingPlayers) {
		store.missingPlayers = data.missingPlayers;
		if (store.missingPlayers.includes(personal.name)) personal.pov = personal.isAdmin ? -1 : -9;
	}
	if (data.aiSeats) store.aiSeats = Array.isArray(data.aiSeats) ? data.aiSeats : JSON.parse(data.aiSeats);
	if (data.canPlayAi !== undefined) store.canPlayAi = data.canPlayAi;
	store.kickoutRequired = data.kickoutRequired ?? 0;
	if (data.secondsToNextKickout !== undefined) store.secondsToNextKickout = data.secondsToNextKickout;
	if (Array.isArray(data.KickoutFlexiDataArray)) personal.kickoutFlexiData = data.KickoutFlexiDataArray;
	if (data.kickoutVotesData !== undefined) store.kickoutVotesData = parseVotes(data.kickoutVotesData);
	if (data.kickoutVoteThreshold !== undefined) store.kickoutVoteThreshold = data.kickoutVoteThreshold;
	if (data.latestUpdate !== undefined) store.latestUpdate = data.latestUpdate;
	if (data.chatData !== undefined) applyChat(store, data.chatData);
}

function applyChat(store, chatData) {
	if (!chatData || chatData === store.chatData) return;
	store.chatData = chatData;
	store.chatMessages = decompressChat(chatData);
	if (!store.viewSettings.showChat) store.chatNotification = true;
}

export async function loadAiPosition(latestUpdate) {
	const store = useModelStore();
	const data = await postJson(`${API_BASE}data/4/`, {
		gameID: store.gameID,
		latestUpdate,
	}, { redirectOnForbidden: false });
	if (data.syncError) await checkForLatestData(true);
	return data.position;
}

export async function submitAiMove(move, latestUpdate) {
	const store = useModelStore();
	const data = await postJson(`${API_BASE}processLBRturn/`, {
		action: "aiMove",
		gameID: store.gameID,
		latestUpdate,
		rulesVersion: RULES_VERSION,
		actionID: newActionId(),
		move,
		...seatBody(),
	}, { redirectOnForbidden: false });
	if (data.syncError) {
		await checkForLatestData(true);
		return;
	}
	if (store.latestUpdate !== latestUpdate) return;

	importPosition(store, data);
	await broadcastGameUpdate(data.latestUpdate);
}

export async function loadGame({ preserveDraft = false } = {}) {
	const store = useModelStore();
	try {
		const latestUpdate = store.latestUpdate;
		const data = await postJson(`${API_BASE}data/1/`, {
			gameID: store.gameID,
			latestUpdate,
			...seatBody(),
		});
		if (data && latestUpdate === store.latestUpdate) importPosition(store, data, { preserveDraft });
	} catch (error) {
		console.error("Error loading LBR game", error);
	}
}

export async function checkForLatestData(force = false) {
	const store = useModelStore();
	const personal = usePersonalStore();
	if (!store.gameID) return;
	if (store.viewSettings.saving) {
		refreshQueued = true;
		return;
	}
	if (!force && store.replayIndex >= 0) return;

	clearTimeout(refreshRetry);
	try {
		const latestUpdate = store.latestUpdate;
		const data = await postJson(`${API_BASE}data/3/`, {
			gameID: store.gameID,
			latestUpdate,
			...seatBody(),
		});
		refreshFailures = 0;
		if (store.viewSettings.saving) refreshQueued = true;
		else if (store.replayIndex >= 0 || store.viewSettings.generatingReplay) return;
		else if (data && latestUpdate !== store.latestUpdate) {
			clearTimeout(refreshRetry);
			refreshRetry = setTimeout(() => checkForLatestData(), retryDelay(0));
			return;
		} else if (data) importPosition(store, data);
	} catch (error) {
		console.error("Error loading LBR game", error);
		if (error.reload) return;
		clearTimeout(refreshRetry);
		refreshRetry = setTimeout(() => checkForLatestData(), retryDelay(refreshFailures++));
	}
}

export async function loadChat() {
	const store = useModelStore();
	const data = await postJson(`${API_BASE}data/2/`, { gameID: store.gameID });
	if (!data) return;
	store.chatData = data.chatData || "";
	store.chatMessages = decompressChat(store.chatData);
	store.chatNotification = false;
}

export function nextChatDelta(messages, now = Date.now()) {
	let newest = messages[0]?.[1] ?? Number(usePersonalStore().gameCreationTimestamp);
	if (newest > 1e12) newest /= 1000;
	return Math.max(0, Math.round(now / 1000 - newest));
}

export async function sendChat(message) {
	const store = useModelStore();
	const personal = usePersonalStore();
	const data = await postJson(`${API_BASE}sendChatMessage/`, {
		action: "sendChatMessage",
		gameID: store.gameID,
		newEntry: [personal.name, nextChatDelta(store.chatMessages), message],
	});
	if (!data) return;
	store.chatData = data.chatData || "";
	store.chatMessages = decompressChat(store.chatData);
	await broadcastChatUpdate();
}

let zoomTimer = null;
export function saveZoom(zoomLevel) {
	const personal = usePersonalStore();
	const store = useModelStore();
	clearTimeout(zoomTimer);
	zoomTimer = setTimeout(() => {
		sendJson(`${API_BASE}saveZoomLBR/`, "PUT", {
			action: "zoom",
			gameID: store.gameID,
			zoomLevel: String(Math.round(zoomLevel * 100)),
			playerNumber: personal.pov,
			allPlayers: personal.trainingGame,
		}).catch(() => {});
	}, 500);
}

export async function castVote(topic) {
	const store = useModelStore();
	const personal = usePersonalStore();
	const data = await postJson(`${API_BASE}castVote/`, { action: "castVote", topic, gameID: store.gameID });
	if (!data?.voteChanged) return false;
	store.gameMessages.successText = i18n.global.t("error.voteSaved");
	if (topic === "delete_game_votes") {
		personal.votedToDelete = true;
		store.deleteVotesData = typeof data.votesData === "string" ? JSON.parse(data.votesData || "{}") : data.votesData || {};
	} else {
		personal.votedToExclude = true;
		store.statsExcludeVotesData = typeof data.votesData === "string" ? JSON.parse(data.votesData || "{}") : data.votesData || {};
	}
	if (data.redirect_url) window.location.href = data.redirect_url;
	return true;
}

export async function copyToPractice() {
	const store = useModelStore();
	const personal = usePersonalStore();
	const data = await postJson("/createGameCopy/", {
		action: "copyGame",
		gameID: store.gameID,
		pov: personal.pov,
	});
	return data?.newID ? data : null;
}

export async function saveNotes(notes) {
	const store = useModelStore();
	return postJson(`${API_BASE}saveNotesLBR/`, { gameID: store.gameID, notes });
}


export async function loadReplay() {
	const store = useModelStore();
	const data = await postJson(`${API_BASE}replay/`, { gameID: store.gameID, ...seatBody() });
	return data && Array.isArray(data.positions) ? data : null;
}

export async function finishLastPlayer() {
	const store = useModelStore();
	const data = await postJson(`${API_BASE}processLBRturn/`, {
		action: "finish",
		gameID: store.gameID,
		latestUpdate: store.latestUpdate,
		actionID: newActionId(),
		...seatBody(),
	}, { redirectOnForbidden: false });
	if (!data) return null;
	if (data.syncError) {
		await checkForLatestData(true);
		return null;
	}
	importPosition(store, data);
	await broadcastGameUpdate(data.latestUpdate);
	return data;
}

export async function loadRewind() {
	const store = useModelStore();
	const latestUpdate = store.latestUpdate;
	const data = await postJson(`${API_BASE}processLBRturn/`, {
		action: "loadRewind",
		gameID: store.gameID,
		latestUpdate,
		...seatBody(),
	});
	if (!data) return;
	if (data.syncError) {
		await checkForLatestData(true);
		return;
	}
	if (data.errorMessage) {
		store.gameMessages.errorText = data.errorMessage;
		return;
	}
	if (latestUpdate === store.latestUpdate) importPosition(store, data);
	await broadcastGameUpdate(data.latestUpdate);
}

export async function kickout(target, targetSeat) {
	const store = useModelStore();
	const latestUpdate = store.latestUpdate;
	const data = await postJson(`${API_BASE}processLBRturn/`, {
		action: "kickout",
		gameID: store.gameID,
		latestUpdate,
		kickedName: target,
		kickedSeat: targetSeat,
		...seatBody(),
	});
	if (!data) return null;
	if (data.syncError) {
		store.gameMessages.errorText = i18n.global.t("error.syncMoved");
		await checkForLatestData(true);
		return null;
	}
	if (data.voteCast) {
		store.kickoutVotesData = typeof data.votesData === "string" ? JSON.parse(data.votesData || "{}") : data.votesData || {};
		if (data.threshold) store.kickoutVoteThreshold = data.threshold;
		store.gameMessages.successText = i18n.global.t("error.kickoutVoteSaved");
		return data;
	}
	if (latestUpdate === store.latestUpdate) {
		if (data.gameData === undefined) await checkForLatestData(true);
		else importPosition(store, data);
	}
	await broadcastGameUpdate(data.latestUpdate);
	return data;
}

export async function passKickout() {
	const store = useModelStore();
	const latestUpdate = store.latestUpdate;
	const data = await postJson(`${API_BASE}processLBRturn/`, {
		action: "passKickout",
		gameID: store.gameID,
		latestUpdate,
		...seatBody(),
	});
	if (!data) return;
	if (data.syncError) {
		store.gameMessages.errorText = i18n.global.t("error.syncMoved");
		await checkForLatestData(true);
		return;
	}
	if (latestUpdate === store.latestUpdate) importPosition(store, data);
	await broadcastGameUpdate(data.latestUpdate);
}

export async function resign() {
	const store = useModelStore();
	const latestUpdate = store.latestUpdate;
	const data = await postJson(`${API_BASE}processLBRturn/`, {
		action: "resign",
		gameID: store.gameID,
		latestUpdate,
		...seatBody(),
	});
	if (!data) return;
	if (data.syncError) {
		await checkForLatestData(true);
		store.gameMessages.errorText = i18n.global.t("error.syncMoved");
		return;
	}
	if (latestUpdate === store.latestUpdate) {
		if (data.gameData === undefined) await checkForLatestData(true);
		else importPosition(store, data);
	}
	await broadcastGameUpdate(data.latestUpdate);
}

// Stored chat times are whole seconds since the previous (older) message, the
// oldest relative to game creation. Older saves hold absolute s/ms; accept them.
export function absoluteChatTimes(rows) {
	const created = Number(usePersonalStore().gameCreationTimestamp) || 0;
	let current = created > 1e12 ? created / 1000 : created;
	const out = rows.filter(Array.isArray).map((row) => [row[0], Number(row[1]) || 0, row[2]]);
	for (let i = out.length - 1; i >= 0; i--) {
		const stamp = out[i][1];
		current = stamp > 1e9 ? (stamp > 1e12 ? stamp / 1000 : stamp) : current + stamp;
		out[i][1] = current;
	}
	return out;
}

export function decompressChat(base64) {
	if (!base64) return [];
	try {
		const binary = atob(base64);
		const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
		const text = new TextDecoder().decode(ungzip(bytes)); // pako 3 dropped { to: "string" }
		const rows = JSON.parse(text);
		return Array.isArray(rows) ? absoluteChatTimes(rows) : [];
	} catch (error) {
		console.error("Could not decompress chat", error);
		return [];
	}
}
