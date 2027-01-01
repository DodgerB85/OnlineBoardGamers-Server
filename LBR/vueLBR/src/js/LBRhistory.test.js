import assert from "node:assert/strict";
import test from "node:test";
import { createPinia, setActivePinia } from "pinia";

import { useModelStore } from "../stores/LBRstore.js";
import {
	HIST_KICK,
	HIST_OVER_BAG,
	HIST_OVER_LAST_PLAYER,
	HIST_OVER_TREASURES,
	HIST_REWIND,
	HIST_START,
	HISTORY_ACTION_CODES,
} from "./LBRreference.js";
import { decodeEntry, decodeHistory, deriveHistoryTurns, encodeHistory, overReason } from "./LBRhistory.js";

test("compact history rows carry event codes, deltas and packed integer params", () => {
	const rows = encodeHistory([
		{ s: -1, a: "start", n: 2, h: [{ R: 2, B: 3, G: 0, K: 1 }, { R: 1, B: 1, G: 2, K: 2 }] },
		{ s: 0, a: "tile", c: "G", p: 7, x: "war" },
		{ s: 0, a: "swap", t: { R: 1, B: 0, G: 1, K: 0 }, n: 2, d: { R: 2, B: 0, G: 0, K: 0 } },
		{ s: -1, a: "refresh", d: [{ R: 1, B: 0, G: 0, K: 0 }, { R: 0, B: 0, G: 0, K: 0 }] },
		{ s: 1, a: "warOrder", c: "K" },
		{ s: -1, a: "over", r: "treasures" },
	]);
	assert.deepEqual(rows, [
		[HIST_START, -1, 0, 2],
		[HISTORY_ACTION_CODES.tile, 0, 0, (7 << 4) | (2 << 2) | 1],
		[HISTORY_ACTION_CODES.swap, 0, 0, 1 | (1 << 16)],
		[HISTORY_ACTION_CODES.warOrder, 1, 0, 3],
		[HIST_OVER_TREASURES, -1, 0],
	]);
	const decoded = decodeHistory(rows);
	assert.equal(decoded[0].h, undefined);
	assert.equal(decoded[0].n, 2);
	assert.equal(decoded[1].c, "G");
	assert.equal(decoded[1].p, 7);
	assert.equal(decoded[1].x, "war");
	assert.deepEqual(decoded[2].t, { R: 1, B: 0, G: 1, K: 0 });
	assert.equal(decoded[2].d, undefined);
	assert.equal(decoded[3].c, "K");
	assert.equal(decoded[4].r, "treasures");
	assert.equal(overReason(rows[4]), "treasures");
	// Projected rows omit the hidden hands/draws; the public shape survives.
	const projected = encodeHistory(decodeHistory(rows));
	assert.deepEqual(projected[0], [HIST_START, -1, 0, 2]);
	assert.deepEqual(projected[2], [HISTORY_ACTION_CODES.swap, 0, 0, 1 | (1 << 16)]);
	assert.equal(projected.some((entry) => entry[0] === 1), false);
});

test("over reasons fold into the event code", () => {
	const rows = encodeHistory([
		{ s: -1, a: "over", r: "bag" },
		{ s: -1, a: "over", r: "treasures" },
		{ s: -1, a: "over", r: "lastPlayer" },
	]);
	assert.deepEqual(rows, [
		[HIST_OVER_BAG, -1, 0],
		[HIST_OVER_TREASURES, -1, 0],
		[HIST_OVER_LAST_PLAYER, -1, 0],
	]);
	assert.deepEqual(rows.map((row) => decodeEntry(row).r), ["bag", "treasures", "lastPlayer"]);
	assert.deepEqual(rows.map(overReason), ["bag", "treasures", "lastPlayer"]);
});

test("derived turns advance every full round without stored refresh rows", () => {
	const pass = HISTORY_ACTION_CODES.pass;
	const history = [
		[HIST_START, -1, 0, 2],
		[pass, 0, 0],
		[pass, 0, 0],
		[pass, 1, 0],
		[pass, 1, 0],
		[pass, 0, 0],
		[pass, 0, 0],
		[HIST_OVER_LAST_PLAYER, -1, 0],
	];
	assert.deepEqual(deriveHistoryTurns(history, 2), [1, 1, 1, 1, 1, 2, 2, 2]);
});

test("computedHistory derives the welcome row, timestamps and turn headings without saving them", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.playerNames = ["Ann", "Bob"];
	const pass = HISTORY_ACTION_CODES.pass;
	const history = [
		[HIST_START, -1, 0, 2],
		[pass, 0, 10],
		[pass, 0, 0],
		[pass, 1, 20],
		[pass, 1, 0],
		[HIST_REWIND, 0, 321],
		[HIST_KICK, 1, 400, 0],
	];
	store.game = { numSeats: 2, history };
	const rows = store.computedHistory;
	assert.equal(rows[0].welcome, true);
	assert.equal(rows[0].title, "Welcome to Land Between Rivers!");
	assert.equal(rows[1].time, 10);
	assert.equal(rows[1].turn, 1);
	assert.equal(rows[2].time, 10);
	assert.equal(rows[2].turn, 1);
	assert.equal(rows[3].time, 30);
	assert.equal(rows[3].turn, 1);
	assert.equal(rows[4].time, 30);
	assert.equal(rows[4].turn, 1);
	assert.equal(rows[5].time, 351);
	assert.equal(rows[5].turn, 2);
	assert.equal(rows[5].seat, 0);
	assert.equal(rows[5].parts[0].text, "Rewind");
	assert.equal(rows[6].seat, 1);
	assert.equal(rows[6].time, 751);
	assert.equal(rows[6].turn, 2);
	assert.equal(rows.length, 7);
	assert.ok(history.every(Array.isArray));
	assert.ok(history.every((entry) => entry[2] === undefined || entry[2] < 1000));
	assert.deepEqual(decodeEntry(history[5]), { s: 0, a: "rewind", _dt: 321 });
});
