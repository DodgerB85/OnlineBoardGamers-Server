// BG Stats link for the finished game. The server only sends
// bgStatsEnabled === 1 to a seated player who opted in on their profile.
import { t } from "./protocol.js";

export function buildBgStatsUrl({ initData, view, missing = [] } = {}) {
	const init = initData ?? globalThis.window?.initData;
	const players = view?.players ?? [];
	if (!init || !players.length) return undefined;
	const names = init.playerNames ?? [];
	const crown = view?.crown ?? null;
	const departed = new Set(missing ?? []);
	const scored = players.map((player, seat) => ({
		seat,
		name: crown != null && seat === crown ? t("The Crown") : names[seat] ?? `${t("Seat")} ${seat + 1}`,
		score: Number(player.vp) || 0,
		left: departed.has(names[seat]),
	}));
	const live = scored.filter((row) => !row.left);
	if (!live.length) return undefined;
	const groups = [];
	const winner = view.winner == null ? null : live.find((row) => row.seat === view.winner);
	if (winner) groups.push([{ name: winner.name, score: winner.score }]);
	let previous = null;
	for (const row of live.filter((r) => r !== winner).sort((a, b) => b.score - a.score)) {
		if (!groups.length || previous === null || row.score !== previous) {
			groups.push([]);
			previous = row.score;
		}
		groups.at(-1).push({ name: row.name, score: row.score });
	}
	return globalThis.window?.OBGBgStats?.buildUrl({
		title: "John Company",
		sourceGameId: "JCS",
		sourcePlayId: init.gameID,
		playDate: Number(init.latestUpdate) || Number(init.gameCreationTimestamp) * 1000 || Date.now(),
		groups,
		outPlayers: scored.filter((row) => row.left).map((row) => row.name),
	});
}
