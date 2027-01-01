import assert from "node:assert/strict";
import test from "node:test";
import { createPinia, setActivePinia } from "pinia";

import { useModelStore } from "../stores/LBRstore.js";
import {
	HIST_KICK,
	HIST_REFRESH,
	HIST_REWIND,
	HIST_START,
	HISTORY_ACTION_CODES,
} from "./LBRreference.js";
import { decodeEntry, decodeHistory, deriveHistoryTurns, encodeHistory } from "./LBRhistory.js";

test("compact history rows carry event codes, deltas and positional params", () => {
	const rows = encodeHistory([
		{ s: -1, a: "start", n: 2, h: [{ R: 2, B: 3, G: 0, K: 1 }, { R: 1, B: 1, G: 2, K: 2 }] },
		{ s: 0, a: "tile", c: "G", p: 7 },
		{ s: 0, a: "swap", t: { R: 1, B: 0, G: 1, K: 0 }, n: 2, d: { R: 2, B: 0, G: 0, K: 0 } },
		{ s: -1, a: "refresh", d: [{ R: 1, B: 0, G: 0, K: 0 }, { R: 0, B: 0, G: 0, K: 0 }] },
		{ s: 1, a: "warOrder", c: "K" },
	]);
	assert.deepEqual(rows, [
		[HIST_START, -1, 0, [2, 2, 3, 0, 1, 1, 1, 2, 2]],
		[HISTORY_ACTION_CODES.tile, 0, 0, [2, 7]],
		[HISTORY_ACTION_CODES.swap, 0, 0, [1, 0, 1, 0]],
		[HIST_REFRESH, -1, 0],
		[HISTORY_ACTION_CODES.warOrder, 1, 0, [3]],
	]);
	const decoded = decodeHistory(rows);
	assert.deepEqual(decoded[0].h, [{ R: 2, B: 3, G: 0, K: 1 }, { R: 1, B: 1, G: 2, K: 2 }]);
	assert.equal(decoded[1].c, "G");
	assert.equal(decoded[1].p, 7);
	assert.deepEqual(decoded[2].t, { R: 1, B: 0, G: 1, K: 0 });
	assert.equal(decoded[2].d, undefined);
	assert.equal(decoded[3].d, undefined);
	assert.equal(decoded[4].c, "K");
	// Projected rows omit the hidden hands/draws; the public shape survives.
	const projected = encodeHistory(decodeHistory(rows).map((row) => {
		const copy = { ...row };
		delete copy.h;
		delete copy.d;
		return copy;
	}));
	assert.deepEqual(projected[0], [HIST_START, -1, 0, [2]]);
	assert.deepEqual(projected[2], [HISTORY_ACTION_CODES.swap, 0, 0, [1, 0, 1, 0]]);
	assert.deepEqual(projected[3], [HIST_REFRESH, -1, 0]);
});

test("derived turns advance every full round and ignore a finish refresh", () => {
	const pass = HISTORY_ACTION_CODES.pass;
	const history = [
		[HIST_START, -1, 0, [2]],
		[pass, 0, 0],
		[HIST_REFRESH, -1, 0],
		[pass, 1, 0],
		[HIST_REFRESH, -1, 0],
		[pass, 0, 0],
		[HIST_REFRESH, -1, 0],
		[5, -1, 0, [0]],
	];
	assert.deepEqual(deriveHistoryTurns(history, 2), [1, 1, 1, 1, 2, 2, 2, 2]);
});

test("computedHistory derives the welcome row, timestamps and turn headings without saving them", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.playerNames = ["Ann", "Bob"];
	const pass = HISTORY_ACTION_CODES.pass;
	const history = [
		[HIST_START, -1, 0, [2]],
		[pass, 0, 10],
		[HIST_REFRESH, -1, 5],
		[pass, 1, 20],
		[HIST_REFRESH, -1, 10],
		[HIST_REWIND, 0, 321],
		[HIST_KICK, 1, 400, [0]],
	];
	store.game = { numSeats: 2, history };
	const rows = store.computedHistory;
	assert.equal(rows[0].welcome, true);
	assert.equal(rows[0].title, "Welcome to Land Between Rivers!");
	assert.equal(rows[1].time, 10);
	assert.equal(rows[1].turn, 1);
	assert.equal(rows[2].time, 35);
	assert.equal(rows[2].turn, 1);
	assert.equal(rows[3].time, 366);
	assert.equal(rows[3].turn, 2);
	assert.equal(rows[3].seat, 0);
	assert.equal(rows[3].parts[0].text, "Rewind");
	assert.equal(rows[4].seat, 1);
	assert.equal(rows[4].time, 766);
	assert.equal(rows[4].turn, 2);
	assert.equal(rows.length, 5);
	assert.ok(history.every(Array.isArray));
	assert.ok(history.every((entry) => entry[2] !== undefined && entry[2] < 1000));
	assert.deepEqual(decodeEntry(history[5]), { s: 0, a: "rewind", _dt: 321 });
});
