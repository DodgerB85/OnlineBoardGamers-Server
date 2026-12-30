import { autoText, historyLabel, historyTargets, noteText, rollText, withoutEmptyPhases } from "./labels.js";
import { finalScores } from "./finalScores.js";
import { t } from "./protocol.js";

// Site history conventions: short dd/mm hh:mm row time with a localized full timestamp in title/aria.
export function historyTimestamp(seconds) {
	if (seconds == null) return "";
	const date = new Date(Number(seconds) * 1000);
	const pad = (value) => String(value).padStart(2, "0");
	return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function historyFullTimestamp(seconds, locale = "en") {
	if (seconds == null) return "";
	return new Intl.DateTimeFormat(locale || "en", { dateStyle: "short", timeStyle: "short" }).format(Number(seconds) * 1000);
}

export function historyPlainName(seat, playerNames = [], crown = null) {
	if (seat == null) return "";
	if (seat === 255 || seat < 0) return t("admin");
	if (crown != null && seat === crown) return t("The Crown");
	return playerNames[seat] ?? `${t("Seat")} ${seat + 1}`;
}

export function departedHistorySeats(events = [], playerNames = [], missing = []) {
	const seats = new Set();
	for (const event of events ?? []) {
		if (event && ["resign", "kickout"].includes(event.kind) && event.seat != null) seats.add(event.seat);
	}
	for (const name of missing ?? []) {
		const seat = playerNames.indexOf(name);
		if (seat >= 0) seats.add(seat);
	}
	return seats;
}

export function historySeatLabel(seat, playerNames = [], departed = new Set(), crown = null) {
	if (seat == null) return "";
	if (seat === 255 || seat < 0) return t("admin");
	const name = historyPlainName(seat, playerNames, crown);
	return departed.has(seat) ? `${name} (L)` : name;
}

export function buildHistoryRows({ events = [], view = null, playerNames = [], gameName = "", missing = [], newestFirst = true, locale = "en" } = {}) {
	const crown = view?.crown ?? null;
	const departed = departedHistorySeats(events, playerNames, missing);
	const seatLabel = (seat) => historySeatLabel(seat, playerNames, departed, crown);
	const seatCount = Math.max(playerNames.length, view?.players?.length ?? 0, crown != null ? crown + 1 : 0);
	const rows = [{
		key: "welcome",
		welcome: true,
		title: gameName ? t("Welcome to %s").replace("%s", gameName) : t("Welcome"),
		players: Array.from({ length: seatCount }, (_, seat) => ({ seat, name: historyPlainName(seat, playerNames, crown) })).filter((player) => player.name),
	}];
	for (const event of events ?? []) {
		if (!event || event.kind === "start") continue;
		const label = historyLabel(event, seatLabel, view);
		const time = event.time != null ? historyTimestamp(event.time) : "";
		const fullTime = event.time != null ? historyFullTimestamp(event.time, locale) : "";
		const boundary = ["rewind", "resign", "kickout"].includes(event.kind);
		const player = event.seat == null ? "" : seatLabel(event.seat);
		const rolls = event.rolls ?? [];
		rows.push({
			key: `step-${event.step}`,
			step: event.step,
			turn: event.turn,
			phase: event.phase,
			event,
			label,
			boundary,
			finished: !!event.finished,
			player,
			playerSeat: event.seat,
			time,
			fullTime,
			title: fullTime ? `${label} · ${fullTime}` : label,
			aria: `${player ? player + " · " : ""}${label}${fullTime ? " · " + fullTime : ""}`,
			targets: historyTargets(event, view),
			rolls: rolls.map((roll, i) => ({ dice: roll.dice, text: rollText(roll, false, rolls[i - 1], event.choice?.play) })),
			notes: withoutEmptyPhases(event.notes ?? []).map((note) => noteText(note, seatLabel)).filter(Boolean),
			auto: event.auto ? autoText(event.auto, seatLabel) : "",
		});
	}
	if (view?.over) {
		const scores = finalScores(view, { playerName: seatLabel, missing, departed });
		if (scores.length) rows.push({
			key: "final-scores",
			final: true,
			label: t("Final scores"),
			scores: scores.map((score) => ({
				seat: score.seat,
				name: score.name,
				left: score.left,
				points: score.total,
				place: score.place,
			})),
			aria: `${t("Final scores")}: ${scores.map((score) => `${score.name} ${score.total}`).join(", ")}`,
		});
	}
	return newestFirst ? [...rows].reverse() : rows;
}

const rowText = (row) => [row.player, row.label, ...(row.rolls ?? []).map((roll) => roll.text), ...(row.notes ?? []), row.auto].filter(Boolean).join(" ").toLowerCase();

// Chronological rows -> [{ row }] for the cards outside the game and [{ turn, step, phases: [{ phase, rows }] }] for the moves,
// keeping the rows that contain every word of `query`. A turn's `step` is the position before its first move.
export function groupHistory(rows, query = "") {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const groups = [];
	let turn = null, part = null;
	for (const row of rows) {
		if (row.step == null) {
			if (!words.length) groups.push({ key: row.key, row });
			continue;
		}
		// system rows (rewind, resign) belong where they happened; a law's vote is part of Parliament
		const number = row.turn ?? turn?.turn ?? 1;
		const phase = row.phase == null ? part?.phase ?? "setup" : row.phase === "vote" && turn?.turn === number && part?.phase === "parliament" ? "parliament" : row.phase;
		if (turn?.turn !== number) {
			groups.push(turn = { key: `turn-${row.step}`, turn: number, step: Math.max(0, row.step - 1), phases: [] });
			part = null;
		}
		if (part?.phase !== phase) turn.phases.push(part = { key: `phase-${row.step}`, phase, rows: [] });
		const text = words.length ? rowText(row) : "";
		if (words.every((word) => text.includes(word))) part.rows.push(row);
	}
	return groups.filter((group) => {
		if (group.row) return true;
		group.phases = group.phases.filter((entry) => entry.rows.length);
		return group.phases.length > 0;
	});
}
