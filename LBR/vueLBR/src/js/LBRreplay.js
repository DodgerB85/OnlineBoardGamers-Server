// LBR replay: the server rebuilds every position from the private deal and
// recorded draws, then projects each step for this viewer.
import { useModelStore } from "../stores/LBRstore.js";
import * as IO from "../backend/LBR_IO.js";

// Only these entries are decisions; war/revolt/evict/over are re-derived by the
// rules engine, and refresh carries the draws for the action before it.
const INPUT_ACTIONS = new Set([
	"tile",
	"leader",
	"withdraw",
	"cat",
	"swap",
	"treasure",
	"declineMonument",
	"monument",
	"warOrder",
	"support",
	"pass",
	"endTurn",
]);

export function isDecisionEntry(entry) {
	return !!entry && INPUT_ACTIONS.has(entry.a);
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
	if (store.viewSettings.saving || !isReplayable(store.game)) return false;
	let data;
	try {
		data = await IO.loadReplay();
	} catch (error) {
		console.error("Could not load LBR replay", error);
		return false;
	}
	if (!data || !data.positions.length) return false;
	store.liveGame = store.game;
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
}

export function stopReplay() {
	const store = useModelStore();
	if (store.replayIndex < 0) return;
	store.game = store.liveGame;
	store.liveGame = null;
	store.replayPoints = [];
	store.replayIndex = -1;
}
