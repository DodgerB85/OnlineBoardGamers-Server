import { useModelStore } from "../stores/LBRstore.js";
import { isMissing, playerName } from "./LBRmodel.js";

export function bgStatsAllowed(store, personal, initData) {
	return initData?.bgStatsEnabled === 1 &&
		!personal.trainingGame &&
		store.aiSeats.length < (store.game?.numSeats ?? 0) - 1 &&
		store.replayIndex < 0 &&
		!store.viewSettings.saving &&
		!!store.game?.gameOver &&
		!!store.game?.standings &&
		store.playerNames.includes(personal.name);
}

export function buildBgStatsUrl() {
	const store = useModelStore();
	const groups = [];
	let previousScore;
	for (const { seat, score } of store.game.standings.rows) {
		if (store.aiSeats.includes(seat) || isMissing(seat)) continue;
		if (score !== previousScore) groups.push([]);
		groups.at(-1).push({ name: playerName(seat), score });
		previousScore = score;
	}
	if (!groups.length) return undefined;

	return window.OBGBgStats.buildUrl({
		title: "Land Between Rivers",
		bggId: 42,
		sourceGameId: "LBR",
		sourcePlayId: store.gameID,
		playDate: Number(store.latestUpdate) || Date.now(),
		groups,
		outPlayers: store.missingPlayers.slice(),
	});
}
