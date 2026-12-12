// LBR model: init from the page payload and shared read-only helpers.
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { currentActor } from "./LBRrules.js";
import { BOT_NAME, SEAT_COLOURS, SEAT_MARKS } from "./LBRreference.js";
import i18n from "../i18n.js";

const AI_LABELS = {
	LBRAI: BOT_NAME,
	LBRAI2: `${BOT_NAME} 2`,
	LBRAI3: `${BOT_NAME} 3`,
	LBRAI4: `${BOT_NAME} 4`,
};

export function initGame() {
	const store = useModelStore();
	const personal = usePersonalStore();
	const data = window.initData || {};

	personal.name = data.name || "";
	personal.pov = typeof data.pov === "number" ? data.pov : -99;
	personal.gameID = data.gameID || 0;
	personal.gameCreationTimestamp = data.gameCreationTimestamp || 0;
	personal.chatNotification = !!data.chatNotification;
	personal.isAdmin = !!data.isAdmin || personal.pov === -1;
	personal.preferredColour = Number((data.preferredLBRoptions || [-1])[0]);
	personal.yourTurnAudioType = Number(data.yourTurnAudioType) || 0;
	personal.boardZoom = Number(data.myZoomLevel) > 0 ? Number(data.myZoomLevel) / 100 : 1;
	store.viewSettings.boardZoom = personal.boardZoom;

	const options = data.startingOptions || [];
	personal.trainingGame = options.includes(102);
	personal.learningGame = options.includes(110);
	personal.experiencedGame = options.includes(120);
	const mapOption = options.find((option) => typeof option === "string" && option.startsWith("map:"));
	store.mapName = mapOption ? mapOption.slice(4) : "default";
	store.finishRound = options.includes("finishRound");

	store.gameID = data.gameID || 0;
	store.gameName = data.gameName || "";
	store.playerNames = data.playerNames || [];
	const shadowNames = ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4", "SHADOW_5"];
	const labels = Array.isArray(data.displayNames) ? data.displayNames : [];
	store.displayNames = {};
	for (let i = 0; i < labels.length && i < shadowNames.length; i++) {
		store.displayNames[shadowNames[i]] = labels[i];
	}
	store.currentPlayers = Array.isArray(data.currentPlayers) ? data.currentPlayers : [];
	store.missingPlayers = data.missingPlayers || [];
	store.aiSeats = Array.isArray(data.aiSeats) ? data.aiSeats : [];
	store.latestUpdate = data.latestUpdate || 0;
	store.finishedGame = !!data.finishedGame;
	store.notes = data.notes || "";
	store.chatData = data.chatData || "";
	store.secondsToNextKickout = data.secondsToNextKickout || 0;
	store.kickoutRequired = data.kickoutRequired || 0;
	store.kickoutVotesData = data.kickoutVotesData || {};
	store.kickoutVoteThreshold = data.kickoutVoteThreshold || 0;
	store.chatNotification = !!data.chatNotification;
	const readVotes = (value) => (typeof value === "string" ? JSON.parse(value || "{}") : value || {});
	store.statsExcludeVotesData = readVotes(data.statsExcludeVotesData);
	store.deleteVotesData = readVotes(data.deleteVotesData);
	personal.votedToExclude = !!store.statsExcludeVotesData[personal.name];
	personal.votedToDelete = !!store.deleteVotesData[personal.name];

	if (data.gameData) {
		try {
			store.game = JSON.parse(data.gameData);
			if (store.game?.displayNames) store.displayNames = store.game.displayNames;
		} catch (error) {
			console.error("Could not parse LBR game data", error);
			store.game = null;
		}
	}
	personal.selectedSeat = personal.pov >= 0 ? personal.pov : 0;
}

export function seatUsername(seat) {
	const store = useModelStore();
	return store.playerNames[seat] || "";
}

// The player's own name, even after the AI has taken the seat over. History
// rows use this so a kicked or resigned seat still reads as its owner.
// Viewer-only colour swap: the seat colour is cosmetic and never saved.
export function seatColour(seat) {
	const personal = usePersonalStore();
	const own = personal.pov;
	const preferred = personal.preferredColour;
	if (!personal.trainingGame && preferred >= 0 && preferred < SEAT_COLOURS.length && own >= 0) {
		if (seat === own) return SEAT_COLOURS[preferred];
		if (seat === preferred) return SEAT_COLOURS[own];
	}
	return SEAT_COLOURS[seat] || "#555555";
}

export function playerName(seat) {
	const store = useModelStore();
	const username = store.playerNames[seat];
	if (!username) return `Seat ${seat + 1}`;
	return store.displayNames[username] || username;
}

export function seatName(seat) {
	const store = useModelStore();
	const username = store.playerNames[seat];
	if (!username) return `Seat ${seat + 1}`;
	if (isAiSeat(seat)) return AI_LABELS[username] || BOT_NAME;
	return store.displayNames[username] || username;
}

export function isAiSeat(seat) {
	const store = useModelStore();
	return store.aiSeats.includes(seat);
}

export function seatOfName(name) {
	const store = useModelStore();
	return store.playerNames.indexOf(name);
}

export function actorSeat() {
	const store = useModelStore();
	return store.game ? currentActor(store.game) : -1;
}

export function actorName() {
	return seatName(actorSeat());
}

export function actorUsername() {
	return seatUsername(actorSeat());
}

export function mySeat() {
	const personal = usePersonalStore();
	const store = useModelStore();
	if (personal.trainingGame && store.game) return currentActor(store.game);
	return personal.pov;
}

export function isMissing(seat) {
	const store = useModelStore();
	if (isAiSeat(seat)) return false;
	return store.missingPlayers.includes(seatUsername(seat));
}

export function isMyTurn() {
	const personal = usePersonalStore();
	const store = useModelStore();
	if (!store.game || store.game.gameOver || store.finishedGame) return false;
	const actor = currentActor(store.game);
	if (personal.trainingGame) return true;
	if (personal.pov < 0 || isAiSeat(personal.pov)) return false;
	return personal.pov === actor;
}

export function isMyAction(seat) {
	const personal = usePersonalStore();
	if (personal.trainingGame) return true;
	if (isAiSeat(seat)) return false;
	return personal.pov === seat;
}

export function visibleScore(seat) {
	const personal = usePersonalStore();
	const store = useModelStore();
	if (personal.trainingGame) return true;
	if (store.game && store.game.gameOver) return true;
	if (isAiSeat(seat)) return false;
	return personal.pov === seat;
}

export function markForSeat(seat) {
	return SEAT_MARKS[seat] || "Eye of Horus";
}

export function seatColourClass(seat) {
	return ["mark-bull", "mark-urn", "mark-lion", "mark-bow"][seat] || "mark-bull";
}

export function turnText() {
	const store = useModelStore();
	if (!store.game) return "";
	const game = store.game;
	const t = i18n.global.t;
	if (game.gameOver) return t("status.gameOver");
	const values = { turn: game.turnNumber, name: seatName(game.pending?.seat ?? game.activeSeat) };
	if (game.pending) {
		if (game.pending.kind === "treasure") return t("status.treasures", values);
		if (game.pending.kind === "warOrder") return t("status.conflict", values);
		if (game.pending.kind === "warSupport" || game.pending.kind === "revoltSupport") return t("status.support", values);
		if (game.pending.kind === "monument") return t("status.monument", values);
	}
	return t("status.turn", { ...values, actions: 2 - game.actionsUsed });
}
