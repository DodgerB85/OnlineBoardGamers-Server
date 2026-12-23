// BG Stats link for the finished game. The server only sends
// bgStatsEnabled === 1 to a seated player who opted in on their profile.
import { t } from "../protocol.js";

const BGG_ID = 155255; // Pax Pamir, first edition

export function buildBgStatsUrl({ initData, view, missing = [] } = {}) {
	const init = initData ?? globalThis.window?.initData;
	const standings = view?.standings ?? [];
	if (!init || !standings.length) return undefined;
	const names = init.playerNames ?? [];
	const aiSeats = new Set(init.aiSeats ?? []);
	const aiNames = new Set([...aiSeats].map((seat) => names[seat]).filter(Boolean));
	const departed = new Set(
		standings
			.filter((row) => !aiSeats.has(row.seat) && (row.left || missing.includes(names[row.seat])))
			.map((row) => row.seat),
	);
	const groups = [];
	let previousScore;
	for (const row of standings) {
		if (aiSeats.has(row.seat) || departed.has(row.seat)) continue;
		const score = Number(row.points) || 0;
		if (!groups.length || score !== previousScore) groups.push([]);
		groups.at(-1).push({ name: names[row.seat] ?? `${t("Seat")} ${row.seat + 1}`, score });
		previousScore = score;
	}
	if (!groups.length) return undefined;
	const outPlayers = [...new Set([
		...missing,
		...[...departed].map((seat) => names[seat]),
	])].filter(Boolean).filter((name) => !aiNames.has(name));
	return globalThis.window?.OBGBgStats?.buildUrl({
		title: "Pax Pamir",
		bggId: BGG_ID,
		sourceGameId: "PPF",
		sourcePlayId: init.gameID,
		playDate: Number(init.latestUpdate) || Number(init.gameCreationTimestamp) * 1000 || Date.now(),
		groups,
		outPlayers,
	});
}
