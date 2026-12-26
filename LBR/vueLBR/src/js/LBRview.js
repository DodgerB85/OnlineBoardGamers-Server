// Display helpers shared by the LBR components.
import { AI_LABELS, COLOUR_CODE, COLS, LEADER_COL, MONUMENT_TYPES, seatMarkRow } from "./LBRreference.js";
import { scoresAfterTreasures } from "./LBRrules.js";
import { decodeEntry, deriveHistoryTurns, historyDelta, historyEvent, historySeat } from "./LBRhistory.js";
import i18n from "../i18n.js";

export function historyNameFor(seat, { playerNames = [], displayNames = {}, missingPlayers = [] } = {}) {
	const username = playerNames[seat];
	if (!username) return i18n.global.t("common.seat", { seat: seat + 1 });
	if (AI_LABELS[username]) return AI_LABELS[username];
	const name = displayNames[username] || username;
	return missingPlayers.includes(username) ? `${name} ${i18n.global.t("player.loser")}` : name;
}

const STATIC_IMAGES = "/static/LBR/images/";

export function getImage(image) {
	const fixed = {
		"icon-house": "icon-house.svg",
		"icon-chat": "icon-chat.svg",
		"icon-stop": "icon-stop.svg",
		"icon-nextGame": "icon-nextGame.svg",
		"icon-rulebook": "icon-rulebook.svg",
		"icon-notebook": "icon-notebook.svg",
		"icon-scroll": "icon-scroll.svg",
		"icon-rewind": "icon-rewind.svg",
		"icon-replay": "icon-replay.svg",
		lbr_icon: "lbr_icon.png",
		lbr_box: "box.webp",
		resign: "resign.jpg",
		map: "map.jpg",
		tiles: "tiles.png",
		leaders: "leaders.png",
		dynasties: "dynasties.png",
		monuments: "monuments.png",
	};
	if (fixed[image]) return `${STATIC_IMAGES}${fixed[image]}`;
	if (typeof image === "string" && image.startsWith("map-")) return `${STATIC_IMAGES}${image}.jpg`;
	return "";
}

export function cellName(pos) {
	const row = Math.floor(pos / COLS) + 1;
	const col = String.fromCharCode(65 + (pos % COLS));
	return `${col}${row}`;
}

export function colourName(colour) {
	return ["R", "B", "G", "K"].includes(colour) ? i18n.global.t(`colour.${colour}`) : colour;
}

export function monumentName(type) {
	return type
		.split("")
		.map((c) => colourName(c))
		.join("/");
}

export function tileSpriteIndex(code, hasTreasure) {
	switch (code) {
		case 1:
			return hasTreasure ? 2 : 1;
		case 2:
			return 3;
		case 4:
			return 4;
		case 3:
			return 5;
		default:
			return -1;
	}
}

export function monumentSpriteIndex(type) {
	return MONUMENT_TYPES.indexOf(type);
}

export function leaderSpriteIndex(seat, colour) {
	const row = seatMarkRow(seat);
	const col = LEADER_COL[colour] || 0;
	return row * 4 + col;
}

// A hand tile drawn at any width, keeping the 12:13 sprite proportions.
function sheetStyle(index, width) {
	const scale = width / 12;
	return {
		width: `${width}px`,
		height: `${Math.round(13 * scale)}px`,
		backgroundImage: `url(${getImage("tiles")})`,
		backgroundSize: `${84 * scale}px ${13 * scale}px`,
		backgroundPosition: `${-index * width}px 0`,
	};
}

export function tileStyle(colour, width = 22) {
	return sheetStyle(tileSpriteIndex(COLOUR_CODE[colour], false), width);
}

// The last sprite on the tile sheet is the catastrophe.
export function catastropheStyle(width = 16) {
	return sheetStyle(6, width);
}

export function leaderStyle(seat, colour, size = 24) {
	const index = leaderSpriteIndex(seat, colour);
	return {
		width: `${size}px`,
		height: `${size}px`,
		backgroundImage: `url(${getImage("leaders")})`,
		backgroundSize: `${4 * size}px ${4 * size}px`,
		backgroundPosition: `${-(index % 4) * size}px ${-Math.floor(index / 4) * size}px`,
	};
}

// The dynasty mark sits on a gold field so it never reads as one of the four
// leader colours.
export function dynastyStyle(seat, size = 44) {
	return {
		width: `${size}px`,
		height: `${size}px`,
		backgroundImage: `url(${getImage("dynasties")})`,
		backgroundSize: `${size}px ${4 * size}px`,
		backgroundPosition: `0 ${-seatMarkRow(seat) * size}px`,
	};
}

export function monumentStyle(type, size = 40) {
	const index = monumentSpriteIndex(type);
	if (index < 0) return {};
	return {
		width: `${size}px`,
		height: `${size}px`,
		backgroundImage: `url(${getImage("monuments")})`,
		backgroundSize: `${6 * size}px ${size}px`,
		backgroundPosition: `${-index * size}px 0`,
	};
}

// Swapping picks tiles one at a time: clicking a picked tile puts only that
// tile back, and no more than six may be picked.
export function toggleSwapPick(selected, index, totalSelected, max = 6) {
	const key = String(index - 1);
	if (selected[key]) {
		const next = { ...selected };
		delete next[key];
		return next;
	}
	if (totalSelected >= max) return selected;
	return { ...selected, [key]: true };
}

// History lines are split into text and sprite parts so the panel can draw
// tile, leader and monument icons inline instead of naming colours.
export function historyParts(rawEntry, seatNames, includeName = true) {
	const entry = decodeEntry(rawEntry);
	const t = i18n.global.t;
	const name = entry.s >= 0 ? seatNames[entry.s] || i18n.global.t("common.seat", { seat: entry.s + 1 }) : "";
	const who = includeName && name ? `${name} ` : "";
	const loser = entry.l >= 0 ? seatNames[entry.l] || i18n.global.t("common.seat", { seat: entry.l + 1 }) : "";
	const tile = (colour) => ({ tile: colour });
	const leader = (seat, colour) => ({ leader: { seat, colour } });
	const catastrophe = () => ({ catastrophe: true });
	const treasure = () => ({ treasure: true });
	// "War" / "Revolt" when the placement opened a conflict.
	const started = { war: "War", revolt: "Revolt" }[entry.x] || "";
	// Newer conflict rows list the removed cells; they also name the loser's leader.
	const removed = (kind) => [
		{ text: t("history.wonThe", { who }) },
		tile(entry.c),
		{ text: t(`history.${kind}Removing`, { loser }) },
		leader(entry.l, entry.c),
		{ text: entry.n === 0 ? t("history.removedLeaderOnly") : entry.n === 1 ? t("history.removedOneTile") : t("history.removedTiles", { count: entry.n }) },
	];
	switch (entry.a) {
		case "start":
			return [{ text: t("history.start", { count: entry.n }) }];
		case "tile": {
			const cell = cellName(entry.p);
			return [{ text: t("history.placedPrefix", { who }) }, tile(entry.c), { text: t(`history.placedSuffix${started}`, { cell }) }];
		}
		case "leader": {
			const cell = cellName(entry.p);
			return [{ text: t("history.movedPrefix", { who }) }, leader(entry.s, entry.c), { text: t(`history.movedSuffix${started}`, { cell }) }];
		}
		case "withdraw":
			return [{ text: t("history.withdrewPrefix", { who }) }, leader(entry.s, entry.c), { text: t("history.withdrewSuffix") }];
		case "cat": {
			const cell = cellName(entry.p);
			return [{ text: t("history.catastrophePrefix", { who }) }, catastrophe(), { text: t("history.catastropheSuffix", { cell }) }];
		}
		case "swap": {
			const parts = [{ text: t("history.swapPrefix", { who, count: entry.n }) }];
			for (const colour of ["R", "B", "G", "K"]) {
				for (let i = 0; i < (entry.t?.[colour] || 0); i++) parts.push(tile(colour));
			}
			parts.push({ text: "." });
			return parts;
		}
		case "pass":
			return [{ text: t("history.passed", { who }) }];
		case "endTurn":
			return [{ text: t("history.endedTurn", { who }) }];
		case "support":
			return [{ text: t("history.supportPrefix", { who, count: entry.n }) }, tile(entry.c), { text: t("history.supportSuffix") }];
		case "war":
			if (entry.cells) return removed("war");
			return [
				{ text: t("history.wonThe", { who }) },
				tile(entry.c),
				{ text: t(loser ? "history.warSuffixAgainst" : "history.warSuffix", { loser, count: entry.n }) },
			];
		case "revolt":
			if (entry.cells) return removed("revolt");
			return [
				{ text: t("history.wonThe", { who }) },
				tile(entry.c || "R"),
				{ text: t(loser ? "history.revoltSuffixAgainst" : "history.revoltSuffix", { loser }) },
			];
		case "treasure": {
			const cell = cellName(entry.keep);
			return [{ text: t("history.treasurePrefix", { who, count: entry.n }) }, treasure(), { text: t("history.treasureSuffix", { cell }) }];
		}
		case "monument":
			return [{ text: t("history.builtMonumentPrefix", { who }) }, { monument: entry.t }, { text: t("history.monumentSuffix") }];
		case "declineMonument":
			return [{ text: t("history.declinedMonument", { who }) }];
		case "warOrder":
			return [{ text: t("history.warOrder", { who }) }];
		case "refresh":
			return [{ text: t("history.refresh") }];
		case "kick":
			return [{ text: t("history.kicked", { who }) }];
		case "leave":
			return [{ text: t("history.resigned", { who }) }];
		case "rewind":
			return [{ text: entry.s >= 0 ? t("history.rewound", { name: seatNames[entry.s] || t("common.seat", { seat: entry.s + 1 }) }) : t("history.rewoundAdmin") }];
		case "evict": {
			// Older saves did not record whose leader was evicted.
			if (entry.c == null || entry.o == null) return [{ text: t("history.evictedUnknown") }];
			const owner = entry.o >= 0 ? seatNames[entry.o] || t("common.seat", { seat: entry.o + 1 }) : t("history.unknownPlayer");
			return [{ text: t("history.evictedPrefix", { name: owner }) }, leader(entry.o, entry.c), { text: t("history.evictedLeaderLeft") }];
		}
		case "over": {
			const reasons = {
				bag: t("history.overBag"),
				treasures: t("history.overTreasures"),
				lastPlayer: t("history.overLastPlayer"),
			};
			return [{ text: t("history.over", { reason: reasons[entry.r] || entry.r }) }];
		}
		default:
			return [{ text: entry.a }];
	}
}

// Board cells whose visible contents changed between two positions; used to
// glow the cells an AI action touched.
export function boardChanges(before, after) {
	const changed = new Set();
	if (!before || !after) return [];
	for (const field of ["tiles", "treasures", "catastrophes"]) {
		const old = before[field] || [];
		const next = after[field] || [];
		for (let pos = 0; pos < Math.max(old.length, next.length); pos++) {
			if ((old[pos] ?? 0) !== (next[pos] ?? 0)) changed.add(pos);
		}
	}
	const oldLeaders = before.leaders || [];
	const nextLeaders = after.leaders || [];
	for (let pos = 0; pos < Math.max(oldLeaders.length, nextLeaders.length); pos++) {
		const old = oldLeaders[pos];
		const next = nextLeaders[pos];
		if (!old !== !next || (old && (old.s !== next.s || old.c !== next.c))) changed.add(pos);
	}
	const monuments = (state) => new Map((state.monuments || []).map((monument) => [monument.at, monument.t]));
	const oldMonuments = monuments(before);
	const nextMonuments = monuments(after);
	for (const [at, type] of oldMonuments) if (nextMonuments.get(at) !== type) changed.add(at);
	for (const at of nextMonuments.keys()) if (!oldMonuments.has(at)) changed.add(at);
	if (before.unification !== after.unification) {
		for (const pos of [before.unification, after.unification]) {
			if (Number.isInteger(pos) && pos >= 0) changed.add(pos);
		}
	}
	return [...changed].sort((a, b) => a - b);
}

// Older treasure rows have no taken cells; their kept treasure must not be marked.
export function historyCells(rawEntry) {
	const entry = decodeEntry(rawEntry);
	const cells = entry.cells ?? [];
	return entry.p != null && !cells.includes(entry.p) ? [...cells, entry.p] : cells;
}

// One-line instruction key for every decision kind; the action strip and
// tests share the mapping so no decision is left without guidance.
export function decisionInstructionKey(pending, mode, monumentTypeChosen = false) {
	if (pending) {
		switch (pending.kind) {
			case "treasure":
				return "action.keepTreasureInstruction";
			case "warOrder":
				return "action.chooseFirstConflict";
			case "warSupport":
			case "revoltSupport":
				return "action.supportInstruction";
			case "monument":
				return monumentTypeChosen ? "action.monumentTypeInstruction" : "action.monumentInstruction";
		}
	}
	if (mode === "tile") return "action.tileInstruction";
	if (mode === "leader") return "action.leaderInstruction";
	if (mode === "swap") return "action.swapInstruction";
	if (mode === "catastrophe") return "action.catastropheInstruction";
	return "action.turnInstruction";
}

// Stored compact rows plus a synthetic welcome card; turn numbers and elapsed
// times are derived here, never saved.
export function historyRows(history, seatNames, welcomeTitle, numSeats = 1) {
	const rows = [];
	const turns = deriveHistoryTurns(history, numSeats);
	let elapsed = 0;
	for (let index = 0; index < history.length; index++) {
		const raw = history[index];
		if (Array.isArray(raw)) elapsed += historyDelta(raw);
		else if (raw && typeof raw === "object") {
			if (raw._dt !== undefined) elapsed += historyDelta(raw);
			else if (typeof raw.ts === "number") elapsed = raw.ts;
			else if (typeof raw.t === "number") elapsed = raw.t;
		}
		const action = historyEvent(raw);
		if (action !== "start") {
			rows.push({
				index,
				seat: historySeat(raw),
				parts: historyTokens(raw),
				title: historyTitle(raw, seatNames),
				cells: historyCells(raw),
				time: elapsed,
				turn: turns[index] ?? 1,
				boundary: action === "endTurn" || action === "over",
			});
		}
	}
	if (!welcomeTitle) return rows;
	return [
		{ index: -1, welcome: true, seat: -1, parts: [], title: welcomeTitle, cells: [], time: null, turn: 0, boundary: false },
		...rows,
	];
}

export function buildComputedHistory(history, { playerNames = [], displayNames = {}, missingPlayers = [], numSeats = 1, welcomeTitle = null } = {}) {
	const labels = playerNames.map((_, seat) => historyNameFor(seat, { playerNames, displayNames, missingPlayers }));
	return historyRows(history, labels, welcomeTitle ?? i18n.global.t("history.welcome"), numSeats || 1);
}

// Compact art/count tokens for the history panel; the row title keeps the
// full translated sentence and location for tooltips and screen readers.
export function historyTokens(rawEntry) {
	const entry = decodeEntry(rawEntry);
	const t = i18n.global.t;
	const cell = (pos) => ({ cell: pos });
	const conflict = entry.x === "war"
		? { text: t("action.war") }
		: entry.x === "revolt" ? { text: t("action.revolt") } : null;
	const loserLeader = (colour) => (entry.l >= 0 ? [{ leader: { seat: entry.l, colour } }] : []);
	const count = (n) => ({ text: `×${n ?? 0}` });
	switch (entry.a) {
		case "tile":
			return [{ tile: entry.c }, cell(entry.p), ...(conflict ? [conflict] : [])];
		case "leader":
			return [{ leader: { seat: entry.s, colour: entry.c } }, cell(entry.p), ...(conflict ? [conflict] : [])];
		case "withdraw":
			return [{ leader: { seat: entry.s, colour: entry.c } }];
		case "cat":
			return [{ catastrophe: true }, cell(entry.p)];
		case "swap": {
			const parts = [];
			for (const colour of ["R", "B", "G", "K"]) {
				for (let i = 0; i < (entry.t?.[colour] || 0); i++) parts.push({ tile: colour });
			}
			return parts;
		}
		case "pass":
			return [{ text: t("history.shortPass") }];
		case "endTurn":
			return [{ text: t("history.shortEndTurn") }];
		case "support":
			return [{ tile: entry.c || "R" }, count(entry.n)];
		case "war":
			return [{ tile: entry.c }, ...loserLeader(entry.c), count(entry.n)];
		case "revolt": {
			const colour = entry.c || "R";
			return [{ tile: colour }, ...loserLeader(colour), count(entry.n)];
		}
		case "treasure": {
			const parts = [{ treasure: true }];
			if ((entry.n ?? 0) > 1) parts.push(count(entry.n));
			if (entry.keep != null && entry.keep >= 0) parts.push(cell(entry.keep));
			return parts;
		}
		case "monument": {
			const parts = [{ monument: entry.t }];
			if (entry.p != null && entry.p >= 0) parts.push(cell(entry.p));
			return parts;
		}
		case "declineMonument":
			return [{ text: t("history.shortDeclined") }];
		case "warOrder":
			return [{ text: t("history.shortOrder") }];
		case "refresh":
			return [{ text: t("history.shortRefresh") }];
		case "kick":
			return [{ text: t("history.shortKick") }];
		case "leave":
			return [{ text: t("history.shortLeave") }];
		case "rewind":
			return [{ text: entry.s >= 0 ? t("history.shortRewind") : t("history.shortRewindAdmin") }];
		case "evict":
			if (entry.c == null || entry.o == null) return [{ text: t("history.evictedUnknown") }];
			return [{ leader: { seat: entry.o, colour: entry.c } }, ...(entry.p != null && entry.p >= 0 ? [cell(entry.p)] : [])];
		case "over":
			return [{ text: t("history.shortOver") }];
		default:
			return entry.a ? [{ text: entry.a }] : [];
	}
}

function historyPartText(part) {
	if (part.text) return part.text;
	if (part.tile) return colourName(part.tile);
	if (part.leader) return colourName(part.leader.colour);
	if (part.monument) return monumentName(part.monument);
	if (part.treasure) return i18n.global.t("history.treasureWord");
	if (part.cell != null && part.cell >= 0) return cellName(part.cell);
	return "";
}

export function historyTitle(entry, seatNames) {
	let title = "";
	for (const part of historyParts(entry, seatNames, true)) {
		const text = historyPartText(part);
		if (!text) continue;
		if (title && !/\s$/.test(title) && !/^\s/.test(text) && !/^[,.;:!?)]/.test(text)) title += " ";
		title += text;
	}
	return title.replace(/\s+/g, " ").trim();
}

// Sort by the final totals, keeping the gold allocation visible.
export function scoreBreakdown(player) {
	const totals = scoresAfterTreasures(player);
	return ["R", "B", "G", "K"]
		.map((colour) => ({ colour, value: player.score[colour], treasures: totals[colour] - player.score[colour], total: totals[colour] }))
		.sort((a, b) => a.total - b.total || b.treasures - a.treasures);
}

export function scoreRows(score) {
	return ["R", "B", "G", "K"].map((colour) => ({ colour, value: score[colour] }));
}

// The colours holding the player's current score (treasures count as wild), so
// these are the ones that need raising. All four equal means any will do.
export function neededColours(player) {
	const scores = scoresAfterTreasures(player);
	const lowest = Math.min(scores.R, scores.B, scores.G, scores.K);
	return ["R", "B", "G", "K"].filter((colour) => scores[colour] === lowest);
}
