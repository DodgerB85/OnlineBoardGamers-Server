// LBR controller: turns UI intents into rules actions and saves.
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as IO from "../backend/LBR_IO.js";
import * as model from "./LBRmodel.js";
import { COLOURS, CODE_COLOUR } from "./LBRreference.js";
import { cellName, colourName, toggleSwapPick } from "./LBRview.js";
import i18n from "../i18n.js";
import {
	applyAction,
	cloneState,
	currentActor,
	legalCells as engineLegalCells,
} from "./LBRrules.js";

export function errorText(error) {
	const key = `error.${error}`;
	return i18n.global.te(key) ? i18n.global.t(key) : error;
}

export function resetSelection() {
	const store = useModelStore();
	store.viewSettings.mode = "idle";
	store.viewSettings.selectedColour = null;
	store.viewSettings.pendingMonumentAt = null;
	for (const colour of COLOURS) store.selectedSwap[colour] = {};
}

function conflictColourAt(game, pos) {
	for (const conflict of game.war?.conflicts || []) {
		const attacker = game.players[conflict.attacker]?.leaders[conflict.colour];
		const defender = game.players[conflict.defender]?.leaders[conflict.colour];
		if (pos === attacker || pos === defender) return conflict.colour;
	}
	return null;
}

function monumentOfferAt(game, pos) {
	return (game.pending?.offers || []).find((offer) => offer.at === pos) || null;
}

// New compact history rows get the delta since the previous row at the moment
// they are added, so the panel can show timestamps without storing absolute ones.
function stampNewHistory(game, startIndex) {
	const personal = usePersonalStore();
	const base = Number(personal.gameCreationTimestamp) || Date.now();
	const elapsed = Math.max(0, Math.floor((Date.now() - base) / 1000));
	let used = 0;
	for (let index = 0; index < startIndex; index++) {
		const entry = game.history[index];
		if (Array.isArray(entry)) used += Number(entry[2]) || 0;
	}
	const delta = Math.max(0, elapsed - used);
	for (let index = startIndex; index < game.history.length; index++) {
		const entry = game.history[index];
		if (Array.isArray(entry)) entry[2] = index === startIndex ? delta : 0;
	}
}

let flushing = false;

// Local actions stay local until the turn or the decision passes to another
// seat, or the player needs a draw result. The whole batch is then applied by
// the server in one request.
async function flushBatch() {
	const store = useModelStore();
	if (flushing || !store.pendingActions.length) return;
	const actions = store.pendingActions.slice();
	store.pendingActions = [];
	flushing = true;
	try {
		await IO.submitActions(actions);
	} finally {
		flushing = false;
	}
}

function commit(action) {
	const store = useModelStore();
	if (store.replayIndex >= 0) return false;
	if (store.viewSettings.saving) return false;
	if (!store.game || store.game.gameOver) {
		store.gameMessages.errorText = errorText("gameOver");
		return false;
	}
	const seat = currentActor(store.game);
	if (!model.isMyAction(seat)) {
		store.gameMessages.errorText = errorText("notYourTurn");
		return false;
	}
	const before = cloneState(store.game);
	const beforeHistory = before.history.length;
	const result = applyAction(store.game, seat, action);
	if (result.error) {
		store.gameMessages.errorText = errorText(result.error);
		return false;
	}
	store.gameMessages.errorText = "";
	store.viewSettings.aiHighlight = [];
	store.viewSettings.aiAction = null;
	const turnEnded = result.state.gameOver || result.state.activeSeat !== before.activeSeat;
	const handedToOtherSeat = currentActor(result.state) !== seat;
	const needsDraw = action.type === "swap";
	if (needsDraw || turnEnded || handedToOtherSeat) {
		// The server owns the draw, the refresh and the final scoring. Send the
		// whole batch and render its projected result instead of guessing here.
		store.pendingActions.push(action);
		store.undoStack = [];
		store.turnStart = cloneState(store.game);
		resetSelection();
		flushBatch();
		return true;
	}
	store.game = result.state;
	store.pendingActions.push(action);
	stampNewHistory(store.game, beforeHistory);
	resetSelection();
	if (!store.undoStack.length) store.turnStart = cloneState(before);
	store.undoStack.push(before);
	return true;
}

// Undo and Reset work on the unsaved local actions since the last committed
// position. A committed draw is past the undo point.
export function undoLastAction() {
	const store = useModelStore();
	if (store.replayIndex >= 0 || store.viewSettings.saving || !store.undoStack.length) return false;
	store.game = store.undoStack.pop();
	store.pendingActions.pop();
	store.viewSettings.aiHighlight = [];
	store.viewSettings.aiAction = null;
	resetSelection();
	return true;
}

export function resetTurn() {
	const store = useModelStore();
	if (store.replayIndex >= 0 || store.viewSettings.saving || !store.turnStart) return false;
	store.game = cloneState(store.turnStart);
	store.undoStack = [];
	store.pendingActions = [];
	store.viewSettings.aiHighlight = [];
	store.viewSettings.aiAction = null;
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
		} else if (game.pending.kind === "warOrder") {
			for (const conflict of game.war?.conflicts || []) {
				const attacker = game.players[conflict.attacker]?.leaders[conflict.colour];
				const defender = game.players[conflict.defender]?.leaders[conflict.colour];
				if (Number.isInteger(attacker)) set.add(attacker);
				if (Number.isInteger(defender)) set.add(defender);
			}
		} else if (game.pending.kind === "monument") {
			for (const offer of game.pending.offers || []) {
				if (Number.isInteger(offer.at)) set.add(offer.at);
			}
		}
		return set;
	}
	if (!model.isMyTurn()) return set;
	const seat = currentActor(game);
	const mode = store.viewSettings.mode;
	const colour = store.viewSettings.selectedColour;
	if (mode === "idle" || (mode !== "catastrophe" && !colour)) return set;
	for (const pos of engineLegalCells(game, seat, mode, colour)) set.add(pos);
	return set;
}

export function clickCell(pos) {
	const store = useModelStore();
	const game = store.game;
	if (!game) return;
	if (game.pending) {
		if (game.pending.kind === "treasure") {
			if (game.pending.keepOptions.includes(pos)) commit({ type: "treasure", keep: pos });
			else store.gameMessages.errorText = i18n.global.t("error.chooseTreasure");
		} else if (game.pending.kind === "warOrder") {
			const colour = conflictColourAt(game, pos);
			if (colour) commit({ type: "warOrder", colour });
		} else if (game.pending.kind === "monument") {
			const offer = monumentOfferAt(game, pos);
			if (!offer) return;
			if (offer.types.length === 1) commit({ type: "monument", build: { at: pos, type: offer.types[0] } });
			else store.viewSettings.pendingMonumentAt = pos;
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
	if (leader) return i18n.global.t("board.leaderOf", { cell: cellName(pos), colour: colourName(leader.c), name: model.seatName(leader.s) });
	if (game.catastrophes[pos]) return i18n.global.t("board.catastrophe", { cell: cellName(pos) });
	if (game.tiles[pos] === 5) return i18n.global.t("board.monument", { cell: cellName(pos) });
	if (game.tiles[pos]) return i18n.global.t("board.tile", { cell: cellName(pos), colour: colourName(CODE_COLOUR[game.tiles[pos]]) });
	if (game.treasures[pos]) return i18n.global.t("board.treasure", { cell: cellName(pos) });
	return i18n.global.t("board.empty", { cell: cellName(pos) });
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
		store.gameMessages.errorText = i18n.global.t("error.noTileOfColour");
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
		store.gameMessages.errorText = "";
		await IO.resign();
		return !store.gameMessages.errorText;
	} catch (error) {
		store.gameMessages.errorText = error?.message || i18n.global.t("error.couldNotResign");
		return false;
	}
}

// A survivor can also finish a game left active by an older client.
export async function finishIfLastHumanStanding() {
	const store = useModelStore();
	const personal = usePersonalStore();
	const game = store.game;
	if (!game || game.gameOver || store.finishedGame || store.replayIndex >= 0 || store.viewSettings.saving || !store.missingPlayers.length) return false;
	if (personal.pov < 0) return false;
	if (model.mySeat() < 0) return false;
	const opponents = Array.from({ length: game.numSeats }, (_, seat) => seat).filter((seat) => seat !== model.mySeat());
	const allGone = opponents.every(
		(seat) => store.aiSeats.includes(seat) || store.missingPlayers.includes(model.seatUsername(seat)),
	);
	if (!allGone) return false;
	try {
		return !!(await IO.finishLastPlayer());
	} catch {
		return false;
	}
}

export async function doRewind() {
	const store = useModelStore();
	try {
		await IO.loadRewind();
		resetSelection();
	} catch {
		store.gameMessages.errorText = i18n.global.t("error.couldNotRewind");
	}
}
