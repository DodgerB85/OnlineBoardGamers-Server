// LBR model: init from the page payload and shared read-only helpers.
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { currentActor } from "./LBRrules.js";
import { colourName, decisionInstructionKey } from "./LBRview.js";
import { BOT_NAME, KICKOUT_SOLO_DELAY_MS, PASS_BOT_NAME, SEAT_COLOURS } from "./LBRreference.js";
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
	personal.gameCreationTimestamp = data.gameCreationTimestamp || 0;
	personal.isAdmin = !!data.isAdmin || personal.pov === -1;
	personal.preferredColour = Number((data.preferredLBRoptions || [-1])[0]);
	personal.yourTurnAudioType = Number(data.yourTurnAudioType) || 0;
	store.viewSettings.boardZoom = Number(data.myZoomLevel) > 0 ? Number(data.myZoomLevel) / 100 : 1;

	personal.trainingGame = !!data.trainingGame;
	store.gameID = data.gameID || 0;
	store.gameName = data.gameName || "";
	store.playerNames = data.playerNames || [];
	const shadowNames = ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4", "SHADOW_5"];
	const labels = Array.isArray(data.displayNames) ? data.displayNames : [];
	store.displayNames = {};
	for (let i = 0; i < labels.length && i < shadowNames.length; i++) {
		store.displayNames[shadowNames[i]] = labels[i];
	}
	store.missingPlayers = data.missingPlayers || [];
	store.aiSeats = Array.isArray(data.aiSeats) ? data.aiSeats : [];
	store.latestUpdate = data.latestUpdate || 0;
	store.finishedGame = !!data.finishedGame;
	store.notes = data.notes || "";
	store.chatData = data.chatData || "";
	store.secondsToNextKickout = data.secondsToNextKickout || 0;
	store.kickoutRequired = data.kickoutRequired || 0;
	store.kickoutVoteThreshold = data.kickoutVoteThreshold || 0;
	personal.kickoutFlexiData = Array.isArray(data.KickoutFlexiDataArray) ? data.KickoutFlexiDataArray : [];
	store.chatNotification = !!data.chatNotification;
	const readVotes = (value) => (typeof value === "string" ? JSON.parse(value || "{}") : value || {});
	store.kickoutVotesData = readVotes(data.kickoutVotesData);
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

	if (personal.name === "admin" && data.debugDBGameData) {
		try {
			const dbGame = JSON.parse(data.debugDBGameData);
			console.log("LBR DB history:", JSON.stringify(dbGame.history));
			console.log("LBR DB gameData:", JSON.stringify(dbGame));
		} catch (error) {
			console.error("Could not parse LBR DB gameData", error);
		}
	}
}

export function seatUsername(seat) {
	const store = useModelStore();
	return store.playerNames[seat] || "";
}

// Viewer-only colour swap: the seat colour is cosmetic and never saved.
export function seatColour(seat) {
	const personal = usePersonalStore();
	const own = personal.pov;
	const preferred = personal.preferredColour;
	if (preferred >= 0 && preferred < SEAT_COLOURS.length && own >= 0) {
		if (seat === own) return SEAT_COLOURS[preferred];
		if (seat === preferred) return SEAT_COLOURS[own];
	}
	return SEAT_COLOURS[seat] || "#555555";
}

export function playerName(seat) {
	const store = useModelStore();
	const username = store.playerNames[seat];
	if (!username) return i18n.global.t("common.seat", { seat: seat + 1 });
	return store.displayNames[username] || username;
}

export function seatName(seat) {
	const store = useModelStore();
	const username = store.playerNames[seat];
	if (!username) return i18n.global.t("common.seat", { seat: seat + 1 });
	if (isMissing(seat)) return PASS_BOT_NAME;
	if (isAiSeat(seat)) return AI_LABELS[username] || BOT_NAME;
	return store.displayNames[username] || username;
}

// History and final scores keep a departed human's real name, marked as the loser.
export function historyName(seat) {
	const store = useModelStore();
	const username = store.playerNames[seat];
	if (!username) return i18n.global.t("common.seat", { seat: seat + 1 });
	if (AI_LABELS[username]) return AI_LABELS[username];
	const name = store.displayNames[username] || username;
	return isMissing(seat) ? `${name} ${i18n.global.t("player.loser")}` : name;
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

export function mySeat() {
	const personal = usePersonalStore();
	const store = useModelStore();
	if (personal.trainingGame && store.game) return currentActor(store.game);
	return personal.pov;
}

export function isMissing(seat) {
	const store = useModelStore();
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

// One human seat with every other seat played by the AI.
export function isSoloAiGame() {
	const personal = usePersonalStore();
	const store = useModelStore();
	if (!store.game || personal.trainingGame || personal.pov < 0 || isAiSeat(personal.pov)) return false;
	return Array.from({ length: store.game.numSeats || 0 }, (_, seat) => seat).every(
		(seat) => seat === personal.pov || isAiSeat(seat),
	);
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

const SEAT_MARK_KEYS = ["player.markEyeOfHorus", "player.markWingedSunDisc", "player.markCorinthianHelmet", "player.markChineseDragon"];

export function markForSeat(seat) {
	return i18n.global.t(SEAT_MARK_KEYS[seat] || SEAT_MARK_KEYS[0]);
}

export function kickoutFlexiSeconds(usedSeconds, secondsToNextKickout) {
	return Math.max(0, 86400 - Number(usedSeconds || 0) + Number(secondsToNextKickout || 0));
}

export function kickoutVoteState(votesData, myName, targetName, threshold, now = Date.now()) {
	const entries = Object.entries(votesData || {});
	const voters = entries
		.filter(([name, vote]) => name !== targetName && vote?.[0] === targetName)
		.map(([name]) => name);
	const myVote = entries.find(([name]) => name === myName)?.[1]?.[0] === targetName ? votesData[myName] : null;
	const soloSeconds = myVote ? Math.max(0, Math.ceil((myVote[1] + KICKOUT_SOLO_DELAY_MS - now) / 1000)) : 0;
	return {
		voters,
		myVote,
		soloSeconds,
		canKickoutNow: threshold <= 1 || (!!myVote && soloSeconds === 0),
		isLastVote: !myVote && voters.length + 1 >= threshold,
	};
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

// One-line title shared by the action panel and the status banner.
export function actionPanelTitle() {
	const store = useModelStore();
	const game = store.game;
	if (!game || game.gameOver || store.finishedGame) return "";
	const t = i18n.global.t;
	const pending = game.pending || null;
	if (isMyTurn()) {
		const offer = pending?.kind === "monument"
			? (pending.offers || []).find((item) => item.at === store.viewSettings.pendingMonumentAt)
			: null;
		const key = decisionInstructionKey(pending, store.viewSettings.mode, !!offer);
		if (["action.tileInstruction", "action.leaderInstruction", "action.monumentInstruction", "action.monumentTypeInstruction"].includes(key)) {
			const colour = key.startsWith("action.monument") ? pending?.colour : store.viewSettings.selectedColour;
			return t(key, { colour: colourName(colour) });
		}
		return t(key);
	}
	if (!pending) return "";
	const name = seatName(pending.seat);
	if (pending.kind === "treasure") return t("action.waitingTreasure", { name });
	if (pending.kind === "warOrder") return t("action.waitingFirstConflict", { name });
	if (pending.kind === "warSupport" || pending.kind === "revoltSupport") return t("action.waitingSupport", { name });
	if (pending.kind === "monument") return t("action.waitingMonument", { name });
	return turnText();
}
