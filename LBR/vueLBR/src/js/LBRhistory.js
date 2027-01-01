// Compact LBR history codec. Mirrors LBR/history.py: stored rows are
// [event, playerIndex, deltaSeconds, params?]; single-value params are packed
// into one integer. The Rust Wasm adapter speaks keyed objects internally, so
// the rules facade encodes/decodes at that boundary.
import {
	COLOURS,
	HIST_OVER_BAG,
	HIST_OVER_CODES,
	HIST_OVER_REASONS,
	HISTORY_ACTION_CODES,
	HISTORY_EVENT_NAMES,
	HISTORY_SYSTEM_CODES,
	MONUMENT_TYPES,
	OVER_REASONS,
} from "./LBRreference.js";

const number = (value) => typeof value === "number" && Number.isFinite(value);
const NORMAL_EVENTS = new Set(["tile", "leader", "withdraw", "cat", "swap", "pass", "endTurn"]);
const PENDING_EVENTS = new Set(["treasure", "monument", "declineMonument", "warOrder", "support", "war", "revolt", "evict"]);
const SYSTEM_EVENTS = new Set(["start", "kick", "leave", "rewind"]);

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
	const index = MONUMENT_TYPES.indexOf(value);
	return index >= 0 ? index : 0;
}

function monumentName(value) {
	return Number.isInteger(value) && value >= 0 && value < MONUMENT_TYPES.length ? MONUMENT_TYPES[value] : "";
}

function packTile(colour, pos, conflict = 0) {
	return (pos << 4) | (colourIndex(colour) << 2) | conflict;
}

function packSwap(values) {
	return values[0] | (values[1] << 8) | (values[2] << 16) | (values[3] << 24);
}

function unpackSwap(packed) {
	return [0, 1, 2, 3].map((index) => (packed >> (8 * index)) & 255);
}

function packConflict(colour, loser, pos) {
	return (pos << 5) | ((loser + 1) << 2) | colourIndex(colour);
}

function unpackConflict(packed) {
	return {
		colour: colourName(packed & 3),
		loser: ((packed >> 2) & 7) - 1,
		pos: packed >> 5,
	};
}

export function historyEvent(entry) {
	if (Array.isArray(entry)) {
		return typeof entry[0] === "string" ? entry[0] : HISTORY_EVENT_NAMES[entry[0]] ?? String(entry[0]);
	}
	return entry && typeof entry === "object" ? entry.a ?? "" : "";
}

export function historySeat(entry) {
	if (Array.isArray(entry)) return Number.isInteger(entry[1]) ? entry[1] : -1;
	return entry && typeof entry === "object" && Number.isInteger(entry.s) ? entry.s : -1;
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
		if (HIST_OVER_REASONS[entry[0]] !== undefined) return HIST_OVER_REASONS[entry[0]];
		const params = entry[3];
		if (Array.isArray(params) && params.length) {
			if (Number.isInteger(params[0]) && OVER_REASONS[params[0]] !== undefined) return OVER_REASONS[params[0]];
			if (typeof params[0] === "string") return params[0];
		}
		if (Number.isInteger(params) && OVER_REASONS[params] !== undefined) return OVER_REASONS[params];
		return "";
	}
	return entry && typeof entry === "object" ? entry.r ?? "" : "";
}

export function encodeEntry(entry, delta = 0) {
	if (Array.isArray(entry)) {
		if (historyEvent(entry) === "refresh") return null;
		const row = [entry[0] ?? HISTORY_SYSTEM_CODES.start, entry[1] ?? -1, Math.max(0, Number(delta) || 0)];
		if (entry.length > 3 && entry[3] != null) row.push(entry[3]);
		return row;
	}
	if (!entry || typeof entry !== "object") return null;
	const action = entry.a ?? "";
	if (action === "refresh") return null;
	const seat = Number.isInteger(entry.s) ? entry.s : -1;
	if (action === "over") {
		return [HIST_OVER_CODES[entry.r] ?? HIST_OVER_BAG, seat, Math.max(0, Number(delta) || 0)];
	}
	let params = null;
	switch (action) {
		case "start": {
			if (Number.isInteger(entry.n)) params = entry.n;
			else if (Array.isArray(entry.h) && entry.h.length) params = entry.h.length;
			break;
		}
		case "tile":
		case "leader": {
			const conflict = entry.x === "war" ? 1 : entry.x === "revolt" ? 2 : 0;
			params = packTile(entry.c, Number.isInteger(entry.p) ? entry.p : -1, conflict);
			break;
		}
		case "withdraw":
			params = colourIndex(entry.c);
			break;
		case "cat":
			params = Number.isInteger(entry.p) ? entry.p : -1;
			break;
		case "swap":
			params = packSwap(bag(entry.t));
			break;
		case "warOrder":
			params = colourIndex(entry.c ?? "R");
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
			params = cells.length ? [keep, cells] : keep;
			break;
		}
		case "support":
			params = ((Number(entry.n) || 0) << 2) | colourIndex(entry.c ?? "R");
			break;
		case "monument":
			params = ((Number.isInteger(entry.p) ? entry.p : -1) << 3) | monumentIndex(entry.t);
			break;
		case "war":
		case "revolt": {
			const packed = packConflict(entry.c ?? "R", Number.isInteger(entry.l) ? entry.l : -1, Number.isInteger(entry.p) ? entry.p : -1);
			const cells = Array.isArray(entry.cells) ? entry.cells.map(Number) : [];
			params = cells.length ? [packed, cells] : packed;
			break;
		}
		case "evict":
			if (entry.o != null && entry.c != null) {
				params = ((Number.isInteger(entry.p) ? entry.p : -1) << 4) | (colourIndex(entry.c) << 2) | Number(entry.o);
			}
			break;
		case "kick":
			if (Number.isInteger(entry.b) && entry.b >= 0) params = entry.b;
			break;
		default:
			break;
	}
	const code = HISTORY_ACTION_CODES[action] ?? HISTORY_SYSTEM_CODES[action] ?? action;
	const row = [code, seat, Math.max(0, Number(delta) || 0)];
	if (params !== null && !(Array.isArray(params) && !params.length)) row.push(params);
	return row;
}

export function encodeHistory(history = []) {
	const rows = [];
	let cumulative = 0;
	for (const entry of history || []) {
		if (Array.isArray(entry)) {
			if (historyEvent(entry) === "refresh") continue;
			const delta = historyDelta(entry);
			cumulative += delta;
			const row = encodeEntry(entry, delta);
			if (row) rows.push(row);
		} else if (entry && typeof entry === "object") {
			if (entry.a === "refresh") continue;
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
			if (Number.isInteger(params)) row.n = params;
			break;
		case "over": {
			row.s = -1;
			const reason = overReason(entry);
			if (reason) row.r = reason;
			break;
		}
		case "tile":
		case "leader": {
			const packed = Number.isInteger(params) ? params : 0;
			row.c = colourName((packed >> 2) & 3);
			row.p = packed >> 4;
			const conflict = packed & 3;
			if (conflict === 1) row.x = "war";
			else if (conflict === 2) row.x = "revolt";
			break;
		}
		case "withdraw":
			row.c = colourName(Number.isInteger(params) ? params : 0);
			break;
		case "cat":
			row.p = Number.isInteger(params) ? params : -1;
			break;
		case "swap": {
			const counts = unpackSwap(Number.isInteger(params) ? params : 0);
			row.t = bagDict(counts);
			row.n = counts.reduce((sum, value) => sum + value, 0);
			break;
		}
		case "warOrder":
			if (Number.isInteger(params)) row.c = colourName(params & 3);
			break;
		case "pass":
		case "endTurn":
		case "declineMonument":
		case "leave":
		case "rewind":
			break;
		case "treasure":
			if (Number.isInteger(params)) {
				row.keep = params;
				row.cells = [];
			} else {
				const values = Array.isArray(params) ? params : [];
				row.keep = values[0] ?? -1;
				row.cells = Array.isArray(values[1]) ? values[1] : [];
			}
			row.n = row.cells.length;
			break;
		case "support": {
			const packed = Number.isInteger(params) ? params : 0;
			row.n = packed >> 2;
			row.c = colourName(packed & 3);
			break;
		}
		case "monument": {
			const packed = Number.isInteger(params) ? params : 0;
			row.p = packed >> 3;
			row.t = monumentName(packed & 7);
			break;
		}
		case "war":
		case "revolt": {
			let packed = 0;
			let cells = [];
			if (Number.isInteger(params)) packed = params;
			else if (Array.isArray(params)) {
				packed = Number.isInteger(params[0]) ? params[0] : 0;
				cells = Array.isArray(params[1]) ? params[1] : [];
			}
			const unpacked = unpackConflict(packed);
			row.c = unpacked.colour;
			row.l = unpacked.loser;
			row.p = unpacked.pos;
			row.cells = cells;
			row.n = cells.length;
			break;
		}
		case "evict":
			if (Number.isInteger(params)) {
				row.o = params & 3;
				row.c = colourName((params >> 2) & 3);
				row.p = params >> 4;
			}
			break;
		case "kick":
			if (Number.isInteger(params)) row.b = params;
			break;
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
	const rows = (history || []).map((entry) => [historyEvent(entry), historySeat(entry)]);
	let completed = 0;
	let actionsLeft = 2;
	let turnSeat = null;
	let pendingBoundary = false;
	const turns = [];
	for (let index = 0; index < rows.length; index++) {
		const [name, seat] = rows[index];
		if (SYSTEM_EVENTS.has(name)) {
			if (pendingBoundary) {
				let following = index + 1;
				while (following < rows.length && SYSTEM_EVENTS.has(rows[following][0])) following++;
				const nextName = following < rows.length ? rows[following][0] : null;
				if (!PENDING_EVENTS.has(nextName)) {
					completed += 1;
					pendingBoundary = false;
					actionsLeft = 2;
				}
			}
			turns.push(Math.floor(completed / seats) + 1);
			continue;
		}
		if (PENDING_EVENTS.has(name)) {
			turns.push(Math.floor(completed / seats) + 1);
			continue;
		}
		if (name === "over") {
			pendingBoundary = false;
			turns.push(Math.floor(completed / seats) + 1);
			continue;
		}
		if (NORMAL_EVENTS.has(name)) {
			if (pendingBoundary) {
				completed += 1;
				pendingBoundary = false;
				actionsLeft = 2;
			} else if (turnSeat === null) {
				turnSeat = seat;
				actionsLeft = 2;
			} else if (seat !== turnSeat) {
				completed += 1;
				actionsLeft = 2;
			}
			turnSeat = seat;
			actionsLeft = name === "endTurn" ? 0 : Math.max(0, actionsLeft - 1);
			if (actionsLeft === 0) pendingBoundary = true;
			turns.push(Math.floor(completed / seats) + 1);
			continue;
		}
		turns.push(Math.floor(completed / seats) + 1);
	}
	return turns;
}
