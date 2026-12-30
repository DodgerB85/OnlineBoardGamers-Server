// Compact LBR history codec. Mirrors LBR/history.py: stored rows are
// [event, playerIndex, deltaSeconds, params?]; the Rust Wasm adapter still
// speaks keyed objects, so the rules facade encodes/decodes at that boundary.
import {
	COLOURS,
	HISTORY_ACTION_CODES,
	HISTORY_EVENT_NAMES,
	HISTORY_SYSTEM_CODES,
	MONUMENT_TYPES,
	OVER_REASONS,
} from "./LBRreference.js";

const number = (value) => typeof value === "number" && Number.isFinite(value);

function bag(value) {
	if (Array.isArray(value)) return COLOURS.map((_, index) => (number(value[index]) ? value[index] : 0));
	if (value && typeof value === "object") return COLOURS.map((colour) => Number(value[colour] || 0));
	return [0, 0, 0, 0];
}

function bagDict(values) {
	return Object.fromEntries(COLOURS.map((colour, index) => [colour, values[index] ?? 0]));
}

function colourIndex(value) {
	const index = COLOURS.indexOf(value);
	return index >= 0 ? index : 0;
}

function colourName(value) {
	return Number.isInteger(value) && value >= 0 && value < COLOURS.length ? COLOURS[value] : "R";
}

function monumentIndex(value) {
	return MONUMENT_TYPES.indexOf(value);
}

export function historyEvent(entry) {
	if (Array.isArray(entry)) {
		return typeof entry[0] === "string" ? entry[0] : HISTORY_EVENT_NAMES[entry[0]] ?? String(entry[0]);
	}
	return entry && typeof entry === "object" ? entry.a ?? "" : "";
}

export function historySeat(entry) {
	if (Array.isArray(entry)) return Number.isInteger(entry[1]) ? entry[1] : -1;
	return entry && typeof entry === "object" ? entry.s ?? -1 : -1;
}

export function historyDelta(entry) {
	if (Array.isArray(entry)) return number(entry[2]) ? Math.max(0, entry[2]) : 0;
	if (entry && typeof entry === "object") {
		if (number(entry._dt)) return Math.max(0, entry._dt);
		if (number(entry.ts)) return Math.max(0, entry.ts);
		if (number(entry.t)) return Math.max(0, entry.t);
	}
	return 0;
}

export function overReason(entry) {
	if (Array.isArray(entry)) {
		const params = entry[3];
		if (Array.isArray(params) && params.length) {
			if (Number.isInteger(params[0]) && OVER_REASONS[params[0]] !== undefined) return OVER_REASONS[params[0]];
			if (typeof params[0] === "string") return params[0];
		}
		return "";
	}
	return entry && typeof entry === "object" ? entry.r ?? "" : "";
}

export function encodeEntry(entry, delta = 0) {
	if (Array.isArray(entry)) {
		const row = [entry[0] ?? HISTORY_SYSTEM_CODES.start, entry[1] ?? -1, Math.max(0, Number(delta) || 0)];
		if (entry.length > 3 && entry[3] != null) row.push(entry[3]);
		return row;
	}
	if (!entry || typeof entry !== "object") return null;
	const action = entry.a ?? "";
	const seat = Number.isInteger(entry.s) ? entry.s : -1;
	let params = null;
	switch (action) {
		case "start": {
			const hands = Array.isArray(entry.h) ? entry.h : null;
			if (hands && hands.length) {
				params = [Number.isInteger(entry.n) ? entry.n : hands.length];
				for (const hand of hands) params.push(...bag(hand));
			} else if (Number.isInteger(entry.n)) params = [entry.n];
			break;
		}
		case "refresh":
			// Hidden draws come from the seeded replay; keep only the row.
			params = null;
			break;
		case "tile":
		case "leader":
			params = [colourIndex(entry.c), Number.isInteger(entry.p) ? entry.p : -1];
			if (entry.x === "war") params.push(1);
			else if (entry.x === "revolt") params.push(2);
			break;
		case "withdraw":
			params = [colourIndex(entry.c)];
			break;
		case "cat":
			params = [Number.isInteger(entry.p) ? entry.p : -1];
			break;
		case "swap": {
			params = bag(entry.t);
			const drawn = entry.d != null ? bag(entry.d) : [0, 0, 0, 0];
			if (drawn.some(Boolean)) params.push(...drawn);
			break;
		}
		case "warOrder":
			params = [colourIndex(entry.c ?? "R")];
			break;
		case "pass":
		case "endTurn":
		case "declineMonument":
		case "leave":
		case "rewind":
			params = null;
			break;
		case "treasure": {
			const keep = Number.isInteger(entry.keep) ? entry.keep : -1;
			const cells = Array.isArray(entry.cells) ? entry.cells.map(Number) : [];
			params = cells.length ? [keep, cells] : [keep];
			break;
		}
		case "support":
			params = [Number(entry.n) || 0, colourIndex(entry.c ?? "R")];
			break;
		case "monument":
			params = [Number.isInteger(entry.p) ? entry.p : -1, monumentIndex(entry.t)];
			break;
		case "war":
		case "revolt": {
			params = [colourIndex(entry.c ?? "R"), Number.isInteger(entry.l) ? entry.l : -1, Number.isInteger(entry.p) ? entry.p : -1];
			const cells = Array.isArray(entry.cells) ? entry.cells.map(Number) : [];
			if (cells.length) params.push(cells);
			break;
		}
		case "evict":
			if (entry.o != null && entry.c != null) {
				params = [Number(entry.o), colourIndex(entry.c), Number.isInteger(entry.p) ? entry.p : -1];
			}
			break;
		case "kick":
			if (Number.isInteger(entry.b) && entry.b >= 0) params = [entry.b];
			break;
		case "over":
			if (OVER_REASONS.includes(entry.r)) params = [OVER_REASONS.indexOf(entry.r)];
			else if (entry.r != null) params = [entry.r];
			break;
		default:
			break;
	}
	const code = HISTORY_ACTION_CODES[action] ?? HISTORY_SYSTEM_CODES[action] ?? action;
	const row = [code, seat, Math.max(0, Number(delta) || 0)];
	if (params && params.length) row.push(params);
	return row;
}

export function encodeHistory(history = []) {
	const rows = [];
	let cumulative = 0;
	for (const entry of history || []) {
		if (Array.isArray(entry)) {
			const delta = historyDelta(entry);
			cumulative += delta;
			rows.push(encodeEntry(entry, delta));
		} else if (entry && typeof entry === "object") {
			let delta = 0;
			if (number(entry._dt)) {
				delta = Math.max(0, entry._dt);
				cumulative += delta;
			} else if (number(entry.ts)) {
				const stamp = Math.trunc(entry.ts);
				delta = Math.max(0, stamp - cumulative);
				cumulative = Math.max(cumulative, stamp);
			} else if (number(entry.t)) {
				const stamp = Math.trunc(entry.t);
				delta = Math.max(0, stamp - cumulative);
				cumulative = Math.max(cumulative, stamp);
			}
			const row = encodeEntry(entry, delta);
			if (row) rows.push(row);
		}
	}
	return rows;
}

export function decodeEntry(entry) {
	if (!Array.isArray(entry)) return entry;
	const [code, seat = -1, rawDelta = 0, params = null] = entry;
	const action = typeof code === "string" ? code : HISTORY_EVENT_NAMES[code] ?? String(code);
	const row = { s: Number.isInteger(seat) ? seat : -1, a: action };
	switch (action) {
		case "start":
			row.s = -1;
			if (Array.isArray(params) && params.length) {
				row.n = params[0];
				const remaining = params.slice(1);
				const hands = [];
				for (let index = 0; index + 3 < remaining.length; index += 4) {
					hands.push(bagDict(remaining.slice(index, index + 4)));
				}
				if (hands.length) row.h = hands;
			}
			break;
		case "refresh":
			row.s = -1;
			if (Array.isArray(params) && params.length >= 4) {
				row.d = [];
				for (let index = 0; index + 3 < params.length; index += 4) {
					row.d.push(bagDict(params.slice(index, index + 4)));
				}
			}
			break;
		case "tile":
		case "leader": {
			const values = Array.isArray(params) ? params : [];
			row.c = colourName(values[0] ?? 0);
			row.p = values[1] ?? -1;
			if (values.length > 2) {
				if (values[2] === 1) row.x = "war";
				else if (values[2] === 2) row.x = "revolt";
			}
			break;
		}
		case "withdraw": {
			const values = Array.isArray(params) ? params : [];
			row.c = colourName(values[0] ?? 0);
			break;
		}
		case "cat": {
			const values = Array.isArray(params) ? params : [];
			row.p = values[0] ?? -1;
			break;
		}
		case "swap": {
			const values = Array.isArray(params) ? params : [];
			const counts = [0, 1, 2, 3].map((index) => values[index] ?? 0);
			row.t = bagDict(counts);
			row.n = counts.reduce((sum, value) => sum + value, 0);
			if (values.length >= 8) row.d = bagDict(values.slice(4, 8));
			break;
		}
		case "warOrder": {
			const values = Array.isArray(params) ? params : [];
			if (values.length) row.c = colourName(values[0]);
			break;
		}
		case "pass":
		case "endTurn":
		case "declineMonument":
		case "leave":
		case "rewind":
			break;
		case "treasure": {
			const values = Array.isArray(params) ? params : [];
			row.keep = values[0] ?? -1;
			row.cells = Array.isArray(values[1]) ? values[1] : [];
			row.n = row.cells.length;
			break;
		}
		case "support": {
			const values = Array.isArray(params) ? params : [];
			row.n = values[0] ?? 0;
			row.c = colourName(values[1] ?? 0);
			break;
		}
		case "monument": {
			const values = Array.isArray(params) ? params : [];
			row.p = values[0] ?? -1;
			row.t = MONUMENT_TYPES[values[1]] ?? "";
			break;
		}
		case "war":
		case "revolt": {
			const values = Array.isArray(params) ? params : [];
			row.c = colourName(values[0] ?? 0);
			row.l = values[1] ?? -1;
			row.p = values[2] ?? -1;
			row.cells = Array.isArray(values[3]) ? values[3] : [];
			row.n = row.cells.length;
			break;
		}
		case "evict": {
			const values = Array.isArray(params) ? params : [];
			if (values.length >= 2) {
				row.o = values[0];
				row.c = colourName(values[1]);
				row.p = values[2] ?? -1;
			}
			break;
		}
		case "kick": {
			const values = Array.isArray(params) ? params : [];
			if (values.length) row.b = values[0];
			break;
		}
		case "over": {
			const reason = overReason(entry);
			if (reason) row.r = reason;
			break;
		}
		default:
			break;
	}
	row._dt = number(rawDelta) ? Math.max(0, rawDelta) : 0;
	return row;
}

export function decodeHistory(history = []) {
	return (history || []).map(decodeEntry);
}

export function deriveHistoryTurns(history = [], numSeats = 1) {
	const seats = Math.max(1, Number(numSeats) || 1);
	let completed = 0;
	return (history || []).map((entry, index) => {
		if (historyEvent(entry) === "refresh") {
			const next = index + 1 < history.length ? historyEvent(history[index + 1]) : null;
			if (next !== "over") completed += 1;
		}
		return Math.floor(completed / seats) + 1;
	});
}
