// LBR controller: turns UI intents into rules actions and saves.
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as IO from "../backend/LBR_IO.js";
import * as model from "./LBRmodel.js";
import { COLOURS, CELLS, CODE_COLOUR } from "./LBRreference.js";
import { cellName, colourName, toggleSwapPick } from "./LBRview.js";
import {
	applyAction,
	canPlaceCatastrophe,
	canPlaceLeader,
	canPlaceTile,
	cloneState,
	computeStandings,
	currentActor,
} from "./LBRrules.js";

const ERROR_TEXT = {
	notYourTurn: "It is not your decision.",
	gameOver: "The game is over.",
	badColour: "Choose a colour.",
	badCell: "That space is not on the board.",
	noTile: "You have no tile of that colour.",
	occupied: "That space is not empty.",
	blueOnLand: "Farms (blue) can only be placed on river spaces.",
	landOnRiver: "Only farms (blue) can be placed on river spaces.",
	threeKingdoms: "A tile may not join three kingdoms.",
	noCatastrophes: "You have no catastrophes left.",
	catastrophe: "That space is permanently ruined.",
	treasure: "You cannot place a catastrophe on a treasure.",
	leader: "You cannot place a catastrophe on a leader.",
	monument: "You cannot place there: monument.",
	river: "Leaders cannot stand on a river.",
	notAdjacentTemple: "A leader must be placed next to a red temple.",
	joinTwoKingdoms: "A leader may not join two kingdoms.",
	splitRejoin: "A leader may not split its kingdom and rejoin it in one move.",
	noLeader: "That leader is not on the board.",
	notEnoughTiles: "You do not have that many tiles.",
	badTreasure: "Keep one of the highlighted treasures.",
	noTrader: "That kingdom has no green trader.",
	badMonument: "That monument cannot be built there.",
	badSupport: "That support choice is not legal.",
	badAction: "Unknown action.",
	noTiles: "Choose at least one tile to swap.",
	bagEmpty: "The bag is empty.",
};

export function errorText(error) {
	return ERROR_TEXT[error] || error;
}

export function bootGame() {
	const store = useModelStore();
	const personal = usePersonalStore();
	if (store.game || personal.pov < 0) return;
	if (!store.playerNames.length) return;
	const game = model.newGameState(store.playerNames.length, Math.random, {
		map: store.mapName,
		finishRound: store.finishRound,
	});
	game.displayNames = { ...store.displayNames };
	store.game = game;
	store.undoStack = [];
	store.turnStart = null;
	store.gameMessages.successText = "The game has started.";
	IO.saveGame({ saveRewind: true });
}

export function resetSelection() {
	const store = useModelStore();
	store.viewSettings.mode = "idle";
	store.viewSettings.selectedColour = null;
	for (const colour of COLOURS) store.selectedSwap[colour] = {};
}

// New history rows get an elapsed-seconds stamp at the moment they are saved,
// so the panel can show when each decision happened without storing prose.
function stampNewHistory(game, startIndex, beforeTurn, afterTurn) {
	const personal = usePersonalStore();
	const base = Number(personal.gameCreationTimestamp) || Date.now();
	const elapsed = Math.max(0, Math.floor((Date.now() - base) / 1000));
	for (let index = startIndex; index < game.history.length; index++) {
		const entry = game.history[index];
		if (entry.ts === undefined) entry.ts = elapsed;
		if (entry.turn === undefined) entry.turn = entry.a === "refresh" ? afterTurn : beforeTurn;
	}
}

function commit(action) {
	const store = useModelStore();
	if (store.replayIndex >= 0) return false;
	if (store.viewSettings.saving) return false;
	if (!store.game || store.game.gameOver) {
		store.gameMessages.errorText = ERROR_TEXT.gameOver;
		return false;
	}
	const seat = currentActor(store.game);
	if (!model.isMyAction(seat)) {
		store.gameMessages.errorText = ERROR_TEXT.notYourTurn;
		return false;
	}
	const before = cloneState(store.game);
	const beforeTurn = before.turnNumber;
	const beforeHistory = before.history.length;
	const result = applyAction(store.game, seat, action);
	if (result.error) {
		store.gameMessages.errorText = errorText(result.error);
		return false;
	}
	store.gameMessages.errorText = "";
	store.game = result.state;
	stampNewHistory(store.game, beforeHistory, beforeTurn, store.game.turnNumber);
	const turnEnded = store.game.gameOver || store.game.turnNumber !== beforeTurn;
	const handedToOtherSeat = currentActor(store.game) !== seat;
	if (turnEnded || handedToOtherSeat) {
		store.undoStack = [];
		store.turnStart = store.game.gameOver ? null : cloneState(store.game);
	} else {
		if (!store.turnStart) store.turnStart = cloneState(before);
		store.undoStack.push(before);
	}
	resetSelection();
	if (store.game.gameOver) store.gameMessages.successText = "Game over.";
	// Keep the first actions of a turn local until the turn or the decision
	// passes to another seat. This halves the saved states and lets the turn
	// be undone without a server round-trip.
	if (turnEnded || handedToOtherSeat) IO.saveGame({ saveRewind: turnEnded });
	return true;
}

// Undo and Reset work on the unsaved local actions of the current turn; the
// server still holds the turn's opening position, so they need no save.
export function undoLastAction() {
	const store = useModelStore();
	if (store.replayIndex >= 0 || store.viewSettings.saving || !store.undoStack.length) return false;
	store.game = store.undoStack.pop();
	resetSelection();
	return true;
}

export function resetTurn() {
	const store = useModelStore();
	if (store.replayIndex >= 0 || store.viewSettings.saving || !store.turnStart) return false;
	store.game = cloneState(store.turnStart);
	store.undoStack = [];
	store.turnStart = cloneState(store.game);
	resetSelection();
	return true;
}

export function legalCells() {
	const store = useModelStore();
	const set = new Set();
	const game = store.game;
	if (!game || game.gameOver) return set;
	if (game.pending) {
		if (game.pending.kind === "treasure") {
			for (const pos of game.pending.keepOptions) set.add(pos);
		}
		return set;
	}
	if (!model.isMyTurn()) return set;
	const seat = currentActor(game);
	const mode = store.viewSettings.mode;
	const colour = store.viewSettings.selectedColour;
	if (mode === "idle") return set;
	for (let pos = 0; pos < CELLS; pos++) {
		let err;
		if (mode === "tile" && colour) err = canPlaceTile(game, seat, colour, pos);
		else if (mode === "leader" && colour) err = canPlaceLeader(game, seat, colour, pos);
		else if (mode === "catastrophe") err = canPlaceCatastrophe(game, seat, pos);
		else continue;
		if (!err) set.add(pos);
	}
	return set;
}

export function clickCell(pos) {
	const store = useModelStore();
	const game = store.game;
	if (!game) return;
	if (game.pending) {
		if (game.pending.kind === "treasure" && game.pending.keepOptions.includes(pos)) {
			commit({ type: "treasure", keep: pos });
		} else {
			store.gameMessages.errorText = "Choose one of the highlighted treasures.";
		}
		return;
	}
	const mode = store.viewSettings.mode;
	const colour = store.viewSettings.selectedColour;
	if (mode === "swap") return;
	if (mode === "tile" && colour) commit({ type: "placeTile", colour, pos });
	else if (mode === "leader" && colour) commit({ type: "placeLeader", colour, pos });
	else if (mode === "catastrophe") commit({ type: "catastrophe", pos });
	else {
		const leader = game.leaders[pos];
		if (leader && leader.s === model.mySeat() && model.isMyTurn()) {
			selectLeader(leader.c);
			return;
		}
		store.gameMessages.successText = describeCell(game, pos);
	}
}

function describeCell(game, pos) {
	const leader = game.leaders[pos];
	if (leader) return `${cellName(pos)}: ${colourName(leader.c).toLowerCase()} leader of ${model.seatName(leader.s)}.`;
	if (game.catastrophes[pos]) return `${cellName(pos)}: ruined by a catastrophe.`;
	if (game.tiles[pos] === 5) return `${cellName(pos)}: monument.`;
	if (game.tiles[pos]) return `${cellName(pos)}: ${colourName(CODE_COLOUR[game.tiles[pos]]).toLowerCase()} tile.`;
	if (game.treasures[pos]) return `${cellName(pos)}: treasure.`;
	return `${cellName(pos)}: empty space.`;
}

export function clickHandTile(colour, index) {
	const store = useModelStore();
	if (store.viewSettings.mode === "swap") pickSwapTile(colour, index);
	else selectTile(colour);
}

export function selectTile(colour) {
	const store = useModelStore();
	const game = store.game;
	if (!game || game.pending || !model.isMyTurn()) return;
	const seat = model.mySeat();
	if (game.players[seat].hand[colour] <= 0) {
		store.gameMessages.errorText = "You have no tile of that colour.";
		return;
	}
	resetSelection();
	store.viewSettings.mode = "tile";
	store.viewSettings.selectedColour = colour;
	store.gameMessages.errorText = "";
	store.gameMessages.successText = "";
}

export function selectLeader(colour) {
	const store = useModelStore();
	const game = store.game;
	if (!game || game.pending || !model.isMyTurn()) return;
	if (store.viewSettings.mode === "leader" && store.viewSettings.selectedColour === colour) {
		resetSelection();
		return;
	}
	resetSelection();
	store.viewSettings.mode = "leader";
	store.viewSettings.selectedColour = colour;
	store.gameMessages.errorText = "";
	store.gameMessages.successText = "";
}

export function selectCatastrophe() {
	const store = useModelStore();
	const game = store.game;
	if (!game || game.pending || !model.isMyTurn()) return;
	resetSelection();
	store.viewSettings.mode = "catastrophe";
	store.gameMessages.errorText = "";
	store.gameMessages.successText = "";
}

export function selectSwapMode() {
	const store = useModelStore();
	const game = store.game;
	if (!game || game.pending || !model.isMyTurn()) return;
	resetSelection();
	store.viewSettings.mode = "swap";
	store.gameMessages.errorText = "";
	store.gameMessages.successText = "";
}

export function pickSwapTile(colour, index) {
	const store = useModelStore();
	const game = store.game;
	if (!game || store.viewSettings.mode !== "swap") return;
	store.selectedSwap[colour] = toggleSwapPick(store.selectedSwap[colour], index, swapTotal());
	store.gameMessages.errorText = "";
}

export function swapTotal() {
	const store = useModelStore();
	return COLOURS.reduce((sum, colour) => sum + Object.keys(store.selectedSwap[colour]).length, 0);
}

export function withdrawLeader(colour) {
	commit({ type: "withdrawLeader", colour });
}

export function endTurn() {
	commit({ type: "endTurn" });
}

export function swapSelected() {
	const store = useModelStore();
	const tiles = {};
	for (const colour of COLOURS) tiles[colour] = Object.keys(store.selectedSwap[colour]).length;
	commit({ type: "swap", tiles });
}

export function keepTreasure(pos) {
	commit({ type: "treasure", keep: pos });
}

export function orderConflict(colour) {
	commit({ type: "warOrder", colour });
}

export function sendSupport(count) {
	commit({ type: "support", count });
}

export function buildMonument(at, type) {
	commit({ type: "monument", build: { at, type } });
}

export function declineMonument() {
	commit({ type: "monument", build: null });
}

export async function doResign() {
	const store = useModelStore();
	try {
		await IO.resign(departureFinalRows(usePersonalStore().pov));
	} catch {
		store.gameMessages.errorText = "Could not resign.";
	}
}

export function departureFinalRows(departingSeat) {
	const store = useModelStore();
	const rows = computeStandings(store.game).rows.filter(
		({ seat }) => seat !== departingSeat && !model.isAiSeat(seat),
	);
	return rows.length < 2 ? rows : null;
}

// A survivor can also finish a game left active by an older client.
export function finishIfLastHumanStanding() {
	const store = useModelStore();
	const personal = usePersonalStore();
	const game = store.game;
	if (!game || game.gameOver || store.finishedGame || store.replayIndex >= 0 || store.viewSettings.saving || !store.missingPlayers.length) return false;
	const rows = departureFinalRows();
	if (rows?.length !== 1 || model.seatUsername(rows[0].seat) !== personal.name) return false;
	store.game = {
		...game,
		gameOver: true,
		pending: null,
		followUp: null,
		war: null,
		revolt: null,
		standings: { rows, winners: [rows[0].seat] },
		history: [...game.history, { s: -1, a: "over", r: "lastPlayer" }],
	};
	IO.saveGame();
	return true;
}

export async function doRewind() {
	const store = useModelStore();
	try {
		await IO.loadRewind();
		resetSelection();
	} catch {
		store.gameMessages.errorText = "Could not rewind.";
	}
}
