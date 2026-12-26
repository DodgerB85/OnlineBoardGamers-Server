import test from "node:test";
import assert from "node:assert/strict";

import {
	boardChanges,
	decisionInstructionKey,
	getImage,
	historyCells,
	historyParts,
	historyRows,
	historyTitle,
	historyTokens,
	neededColours,
	scoreBreakdown,
	toggleSwapPick,
} from "./LBRview.js";
import { HIST_KICK, HIST_REFRESH, HIST_REWIND, HIST_START, HISTORY_ACTION_CODES } from "./LBRreference.js";
import en from "../locales/en.js";

test("swap tiles are picked one at a time and only the clicked one goes back", () => {
	assert.deepEqual(toggleSwapPick({}, 1, 0), { 0: true });
	assert.deepEqual(toggleSwapPick({}, 3, 0), { 2: true }, "a later tile picks only itself");
	assert.deepEqual(toggleSwapPick({ 0: true, 1: true, 2: true }, 2, 3), { 0: true, 2: true }, "the clicked tile alone is put back");
});

test("swap selection never goes past six tiles in total", () => {
	assert.deepEqual(toggleSwapPick({}, 1, 6), {}, "picking a seventh is refused");
	assert.deepEqual(toggleSwapPick({ 0: true }, 1, 6), {}, "putting one back is always allowed");
});

test("needed colours are the ones holding the lowest score", () => {
	assert.deepEqual(neededColours({ score: { R: 3, B: 1, G: 2, K: 0 }, treasures: 0 }), ["K"]);
	assert.deepEqual(neededColours({ score: { R: 2, B: 2, G: 1, K: 2 }, treasures: 0 }), ["G"]);
});

test("needed colours count treasures as wild cubes", () => {
	// Three treasures lift 3/1/2/0 to 3/2/2/2, so every bottom colour needs work.
	assert.deepEqual(neededColours({ score: { R: 3, B: 1, G: 2, K: 0 }, treasures: 3 }), ["B", "G", "K"]);
});

test("needed colours are all four when the scores are level", () => {
	assert.deepEqual(neededColours({ score: { R: 1, B: 1, G: 1, K: 1 }, treasures: 0 }), ["R", "B", "G", "K"]);
});

test("history uses tile icons and names the evicted leader's owner", () => {
	const names = ["Ann", "Bob"];
	const war = historyParts({ s: 0, a: "war", c: "R", n: 1 }, names);
	assert.deepEqual(war[1], { tile: "R" });
	const evict = historyParts({ s: 1, a: "evict", o: 0, c: "K", p: 5 }, names);
	assert.deepEqual(evict[0], { text: "Ann's " });
	assert.deepEqual(evict[1], { leader: { seat: 0, colour: "K" } });
	assert.deepEqual(historyParts({ s: 1, a: "evict", p: 5 }, names), [{ text: "A leader left the board (no adjacent temple)." }]);
});

test("rewind history names the player who rewound, or admin", () => {
	const names = ["Ann", "Bob"];
	assert.deepEqual(historyParts({ s: 0, a: "rewind" }, names), [{ text: "Ann rewound the game to here." }]);
	assert.deepEqual(historyParts({ s: -1, a: "rewind" }, names), [{ text: "Game rewound to here by admin." }]);
});

test("history names the loser in a war and draws swapped tiles", () => {
	const names = ["Ann", "Bob"];
	const war = historyParts({ s: 0, a: "war", c: "R", n: 2, l: 1 }, names);
	assert.equal(war[2].text, " war against Bob and destroyed 2 tile(s).");
	const swap = historyParts({ s: 0, a: "swap", n: 2, t: { R: 1, B: 1 } }, names);
	assert.deepEqual(swap.filter((part) => part.tile), [{ tile: "R" }, { tile: "B" }]);
});

test("a placement that opens a conflict says so", () => {
	const names = ["Ann", "Bob"];
	assert.equal(historyParts({ s: 0, a: "tile", c: "G", p: 0, x: "war" }, names).at(-1).text, " tile at A1, starting a war.");
	assert.equal(historyParts({ s: 0, a: "leader", c: "G", p: 0, x: "revolt" }, names).at(-1).text, " leader to A1, starting a revolt.");
	assert.equal(historyParts({ s: 0, a: "tile", c: "G", p: 0 }, names).at(-1).text, " tile at A1.");
});

test("a war outcome names the loser's leader and the tiles removed besides it", () => {
	const names = ["Ann", "Bob"];
	const war = historyParts({ s: 0, a: "war", c: "G", l: 1, n: 3, cells: [1, 2, 3] }, names);
	assert.deepEqual(war.slice(1), [
		{ tile: "G" },
		{ text: " war against Bob, removing their " },
		{ leader: { seat: 1, colour: "G" } },
		{ text: " and 3 tiles." },
	]);
	assert.equal(historyParts({ s: 0, a: "war", c: "G", l: 1, n: 1, cells: [1] }, names).at(-1).text, " and 1 tile.");
	assert.equal(historyParts({ s: 1, a: "revolt", c: "K", l: 0, n: 0, cells: [] }, names).at(-1).text, ".");
});

test("the score breakdown orders final totals and shows gold allocations", () => {
	const rows = scoreBreakdown({ score: { R: 3, B: 1, G: 5, K: 0 }, treasures: 3 });
	assert.deepEqual(
		rows.map(({ colour, value, treasures }) => [colour, value, treasures]),
		[["K", 0, 2], ["B", 1, 1], ["R", 3, 0], ["G", 5, 0]],
	);
	assert.deepEqual(rows.map(({ total }) => total), [2, 2, 3, 5], "gold still counts toward each final total");
});

test("equal totals put the larger gold allocation first", () => {
	const rows = scoreBreakdown({ score: { R: 1, B: 0, G: 0, K: 0 }, treasures: 2 });
	assert.deepEqual(rows.map(({ colour, treasures }) => [colour, treasures]), [["B", 0], ["G", 1], ["K", 1], ["R", 0]]);
});

test("gold and needed colours follow the engine tie order", () => {
	const player = { score: { R: 5, B: 9, G: 6, K: 5 }, treasures: 3 };
	assert.deepEqual(neededColours(player), ["R", "K"]);
	assert.deepEqual(
		scoreBreakdown(player).map(({ colour, total }) => [colour, total]),
		[["R", 6], ["K", 6], ["G", 7], ["B", 9]],
	);
});

test("gold cannot put a higher total in the lowest column", () => {
	const rows = scoreBreakdown({ score: { R: 4, B: 4, G: 6, K: 8 }, treasures: 1 });
	assert.deepEqual(
		rows.map(({ colour, value, treasures }) => [colour, value, treasures]),
		[["B", 4, 0], ["R", 4, 1], ["G", 6, 0], ["K", 8, 0]],
	);
	assert.deepEqual(rows.map(({ total }) => total), [4, 5, 6, 8]);
});

test("history highlights taken gold and removed leaders as well as tiles", () => {
	assert.deepEqual(historyCells({ a: "treasure", keep: 7, cells: [3, 5] }), [3, 5]);
	assert.deepEqual(historyCells({ a: "treasure", keep: 7 }), [], "old rows never mark the kept gold");
	assert.deepEqual(historyCells({ a: "war", p: 8, cells: [1, 2] }), [1, 2, 8]);
	assert.deepEqual(historyCells({ a: "revolt", p: 8, cells: [] }), [8]);
	assert.deepEqual(historyCells({ a: "war", cells: [1, 2] }), [1, 2], "old conflicts keep their tile highlights");
	assert.deepEqual(historyCells({ a: "tile", p: 0 }), [0]);
	assert.deepEqual(historyCells({ p: 1, cells: [1] }), [1]);
	assert.deepEqual(historyCells({ a: "pass" }), []);
});

test("assets resolve through the view helper", () => {
	assert.equal(getImage("lbr_icon"), "/static/LBR/images/lbr_icon.png");
	assert.equal(getImage("lbr_box"), "/static/LBR/images/box.webp");
	assert.equal(getImage("resign"), "/static/LBR/images/resign.jpg");
	assert.equal(getImage("map"), "/static/LBR/images/map.jpg");
	assert.equal(getImage("map-twin-bends"), "/static/LBR/images/map-twin-bends.jpg");
	assert.equal(getImage("tiles"), "/static/LBR/images/tiles.png");
	assert.equal(getImage("leaders"), "/static/LBR/images/leaders.png");
	assert.equal(getImage("dynasties"), "/static/LBR/images/dynasties.png");
	assert.equal(getImage("monuments"), "/static/LBR/images/monuments.png");
	assert.equal(getImage("unknown"), "");
});

test("history rows synthesize the welcome card and mark turn and game boundaries", () => {
	const history = [
		{ s: -1, a: "start", n: 2, turn: 1 },
		{ s: 0, a: "pass", turn: 1 },
		{ s: -1, a: "refresh", turn: 1 },
		{ s: 0, a: "endTurn", turn: 1 },
		{ s: 1, a: "over", r: "treasures", turn: 2 },
	];
	const rows = historyRows(history, ["Ann", "Bob"], "Welcome!");
	assert.deepEqual(rows.map((row) => row.index), [-1, 1, 2, 3, 4]);
	assert.equal(rows[0].welcome, true);
	assert.equal(rows[1].boundary, false);
	assert.equal(rows[2].boundary, false);
	assert.equal(rows[3].boundary, true);
	assert.equal(rows[4].boundary, true);
});

test("compact history rows derive timestamps and turns from deltas and refreshes", () => {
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
	const rows = historyRows(history, ["Ann", "Bob"], "Welcome!", 2);
	const rewind = rows.find((row) => row.index === 5);
	const kick = rows.find((row) => row.index === 6);
	assert.equal(rewind.time, 366);
	assert.equal(rewind.turn, 2);
	assert.equal(kick.seat, 1);
	assert.equal(kick.time, 766);
	assert.equal(kick.turn, 2);
	assert.deepEqual(rewind.parts, [{ text: en.history.shortRewind }]);
	assert.equal(historyTitle(history[5], ["Ann", "Bob"]), "Ann rewound the game to here.");
	assert.deepEqual(kick.parts, [{ text: en.history.shortKick }]);
	assert.equal(rows[0].welcome, true);
	const legacy = historyRows([{ s: 0, a: "pass", t: 12, turn: 1 }], ["Ann"], "")[0];
	assert.equal(legacy.time, 12);
});

test("history titles name icon-only colours and monuments", () => {
	const names = ["Ann", "Bob"];
	assert.equal(historyTitle({ s: 0, a: "tile", c: "G", p: 0 }, names), "Ann placed a Market tile at A1.");
	assert.equal(historyTitle({ s: 0, a: "leader", c: "R", p: 0 }, names), "Ann moved the Temple leader to A1.");
	assert.equal(historyTitle({ s: 0, a: "monument", t: "RB", p: 0 }, names), "Ann built the Temple/Farm monument.");
	assert.equal(historyTitle({ s: 0, a: "treasure", keep: 7, n: 2 }, names), "Ann took 2 treasure, keeping the one at H1.");
	assert.equal(historyTitle({ s: 0, a: "swap", n: 2, t: { R: 1, B: 1 } }, names), "Ann swapped 2 tiles: Temple Farm.");
});

test("history tokens use art and counts instead of prose", () => {
	const tile = historyTokens({ s: 0, a: "tile", c: "R", p: 5 });
	assert.deepEqual(tile, [{ tile: "R" }, { cell: 5 }]);
	const refresh = historyRows([{ s: -1, a: "refresh", turn: 1 }], ["Ann"], "Welcome!")[1];
	assert.equal(refresh.parts[0].text, en.history.shortRefresh);
	const war = historyTokens({ s: 0, a: "war", c: "G", l: 1, n: 3, cells: [1] });
	assert.deepEqual(war, [{ tile: "G" }, { leader: { seat: 1, colour: "G" } }, { text: "×3" }]);
});

test("board changes include moved, placed and removed pieces", () => {
	const before = {
		tiles: [0, 1, 0, 0],
		treasures: [false, false, false, false],
		catastrophes: [false, false, false, false],
		leaders: [null, { s: 0, c: "R" }, null, null],
		monuments: [],
		unification: -1,
	};
	const after = {
		tiles: [1, 0, 0, 0],
		treasures: [false, false, true, false],
		catastrophes: [false, false, false, true],
		leaders: [null, null, { s: 1, c: "B" }, null],
		monuments: [{ at: 0, t: "RB" }],
		unification: 2,
	};
	assert.deepEqual(boardChanges(before, after), [0, 1, 2, 3]);
	assert.deepEqual(boardChanges(before, before), []);
});

test("every decision kind has an instruction string", () => {
	const decisionKeys = [
		decisionInstructionKey({ kind: "treasure" }, "idle"),
		decisionInstructionKey({ kind: "warOrder" }, "idle"),
		decisionInstructionKey({ kind: "warSupport" }, "idle"),
		decisionInstructionKey({ kind: "revoltSupport" }, "idle"),
		decisionInstructionKey({ kind: "monument" }, "idle"),
		decisionInstructionKey({ kind: "monument" }, "idle", true),
		decisionInstructionKey(null, "tile"),
		decisionInstructionKey(null, "leader"),
		decisionInstructionKey(null, "swap"),
		decisionInstructionKey(null, "catastrophe"),
		decisionInstructionKey(null, "idle"),
	];
	for (const key of decisionKeys) {
		assert.equal(typeof en.action[key.slice("action.".length)], "string", `${key} should have a locale string`);
	}
});
