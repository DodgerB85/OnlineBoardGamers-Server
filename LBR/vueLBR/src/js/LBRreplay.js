// LBR replay: the server rebuilds every position from the private deal and
// recorded draws, then projects each step for this viewer.
import { useModelStore } from "../stores/LBRstore.js";
import { historyCells } from "./LBRview.js";
import { historySeat } from "./LBRhistory.js";
import * as IO from "../backend/LBR_IO.js";

// First replay frame of the seat's previous turn before `beforeStep`, using
// the deciding seat (pending overrides active) and including the opening frame.
export function previousOwnTurnStep(points, seat, beforeStep) {
	if (!Array.isArray(points) || seat < 0) return null;
	const own = (step) => {
		const point = points[step];
		return !!point && (point.pending?.seat ?? point.activeSeat) === seat;
	};
	for (let step = Math.min(beforeStep, points.length) - 1; step >= 0; step--) {
		if (!own(step)) continue;
		if (step === 0 || !own(step - 1)) return step;
	}
	return null;
}

export function isReplayable(game) {
	return !!game && Array.isArray(game.history) && game.history.length > 1;
}

/* ------------------------------------------------------------------ */
/* Replay mode: the live position is held aside until replay closes.   */
/* ------------------------------------------------------------------ */

export async function startReplay(step = 0) {
	const store = useModelStore();
	if (store.replayIndex >= 0) {
		goToStep(step);
		return true;
	}
	if (store.viewSettings.saving || store.viewSettings.generatingReplay || !isReplayable(store.game)) return false;
	store.viewSettings.generatingReplay = true;
	let data;
	try {
		data = await IO.loadReplay();
	} catch (error) {
		console.error("Could not load LBR replay", error);
		return false;
	} finally {
		store.viewSettings.generatingReplay = false;
	}
	if (!data || !data.positions.length) return false;
	store.liveGame = store.game;
	store.viewSettings.aiHighlight = [];
	store.viewSettings.aiAction = null;
	store.replayPoints = data.positions.map((position) => ({ ...position, history: data.history }));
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
	const entry = store.game?.history?.[index];
	store.viewSettings.historySelected = entry ? { index, cells: historyCells(entry), seat: historySeat(entry) } : null;
}

export function stopReplay() {
	const store = useModelStore();
	if (store.replayIndex < 0) return;
	store.game = store.liveGame;
	store.liveGame = null;
	store.replayPoints = [];
	store.replayIndex = -1;
	store.viewSettings.historySelected = null;
}
