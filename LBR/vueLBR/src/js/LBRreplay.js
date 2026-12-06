// LBR replay: rebuild every position from the opening deal and the recorded
// history actions. Every draw (opening deal, swaps, end-of-turn refresh) is
// stored in the history, so replay never needs the live random state.
import { applyAction, cloneState, createInitialState } from "./LBRrules.js";
import { useModelStore } from "../stores/LBRstore.js";

// Only these entries are decisions; war/revolt/evict/over are re-derived by the
// rules engine, and refresh carries the draws for the action before it.
const INPUT_ACTIONS = {
	tile: (e) => ({ type: "placeTile", colour: e.c, pos: e.p }),
	leader: (e) => ({ type: "placeLeader", colour: e.c, pos: e.p }),
	withdraw: (e) => ({ type: "withdrawLeader", colour: e.c }),
	cat: (e) => ({ type: "catastrophe", pos: e.p }),
	swap: (e) => ({ type: "swap", tiles: e.t }),
	treasure: (e) => ({ type: "treasure", keep: e.keep }),
	declineMonument: () => ({ type: "monument", build: null }),
	monument: (e) => ({ type: "monument", build: { at: e.p, type: e.t } }),
	warOrder: (e) => ({ type: "warOrder", colour: e.c }),
	support: (e) => ({ type: "support", count: e.n }),
	pass: () => ({ type: "pass" }),
	endTurn: () => ({ type: "endTurn" }),
};
const DERIVED_EVENTS = new Set(["evict", "revolt", "war"]);

export function isDecisionEntry(entry) {
	return !!entry && !!INPUT_ACTIONS[entry.a];
}

// Replay jumps need the previous decision made by this player, skipping
// automatic and administrative rows.
export function previousOwnStep(game, seat, beforeStep) {
	if (!game) return null;
	for (let index = beforeStep - 1; index > 0; index--) {
		const entry = game.history[index];
		if (entry?.s === seat && isDecisionEntry(entry)) return index;
	}
	return null;
}

// Saves made before draw recording cannot be replayed faithfully.
export function isReplayable(game) {
	return !!game && Array.isArray(game.history) && game.history.length > 0 && Array.isArray(game.history[0].h);
}

export function replayPositions(game) {
	const history = game.history;
	let state = createInitialState(history[0].n, null, {
		map: game.map,
		finishRound: game.finishRound,
		hands: history[0].h,
	});
	state.history = [];
	const points = [snapshot(state, history)];

	for (let i = 1; i < history.length; i++) {
		const entry = history[i];
		const action = INPUT_ACTIONS[entry.a];
		if (!action) {
			if (entry.a === "over" && entry.r === "lastPlayer") {
				state = {
					...state,
					gameOver: true,
					pending: null,
					followUp: null,
					war: null,
					revolt: null,
					standings: game.standings,
				};
				points.push(snapshot(state, history));
			} else {
				points.push(points[i - 1]);
			}
			continue;
		}
		let next = i + 1;
		while (DERIVED_EVENTS.has(history[next]?.a)) next++;
		const refresh = history[next];
		if (refresh?.a === "refresh") state.replayRefresh = { d: refresh.d, short: refresh.short };
		if (entry.a === "swap") state.replaySwapDraw = { tiles: entry.d };
		const result = applyAction(state, entry.s, action(entry));
		if (result.error) {
			state.replayRefresh = null;
			state.replaySwapDraw = null;
			points.push(points[i - 1]);
			continue;
		}
		state = result.state;
		state.history = [];
		state.replayRefresh = null;
		state.replaySwapDraw = null;
		points.push(snapshot(state, history));
	}
	return points;
}

function snapshot(state, history) {
	const copy = cloneState(state);
	// One shared history reference: replay points add no per-position history.
	copy.history = history;
	return copy;
}

/* ------------------------------------------------------------------ */
/* Replay mode: the live position is held aside until replay closes.   */
/* ------------------------------------------------------------------ */

export function startReplay(step = 0) {
	const store = useModelStore();
	if (store.replayIndex >= 0) {
		goToStep(step);
		return true;
	}
	if (store.viewSettings.saving || !isReplayable(store.game)) return false;
	store.liveGame = store.game;
	store.replayPoints = replayPositions(store.game);
	goToStep(step);
	return true;
}

export function goToStep(step) {
	const store = useModelStore();
	const last = store.replayPoints.length - 1;
	if (last < 0) return;
	const index = Math.max(0, Math.min(last, Number(step) || 0));
	store.replayIndex = index;
	store.game = store.replayPoints[index];
}

export function stopReplay() {
	const store = useModelStore();
	if (store.replayIndex < 0) return;
	store.game = store.liveGame;
	store.liveGame = null;
	store.replayPoints = [];
	store.replayIndex = -1;
}
