import assert from "node:assert/strict";
import test from "node:test";
import { buildBgStatsUrl } from "./bgStats.js";

test("BG Stats export ranks live players and lists departed seats without scores", () => {
	let captured;
	globalThis.window = { OBGBgStats: { buildUrl: (options) => { captured = options; return "url"; } } };
	const result = buildBgStatsUrl({
		initData: { gameID: 12, playerNames: ["Ann", "Bob", "Cy"], latestUpdate: 1796000000000 },
		view: { players: [{ vp: 5 }, { vp: 3 }, { vp: 3 }], winner: 0 },
		missing: ["Cy"],
	});
	assert.equal(result, "url");
	assert.equal(captured.title, "John Company");
	assert.equal(captured.sourceGameId, "JCS");
	assert.equal(captured.sourcePlayId, 12);
	assert.deepEqual(captured.groups, [[{ name: "Ann", score: 5 }], [{ name: "Bob", score: 3 }]]);
	assert.deepEqual(captured.outPlayers, ["Cy"]);
});

test("BG Stats names the Crown seat in solo games", () => {
	let captured;
	globalThis.window = { OBGBgStats: { buildUrl: (options) => { captured = options; return "url"; } } };
	const result = buildBgStatsUrl({
		initData: { gameID: 13, playerNames: ["Ann"], latestUpdate: 1796000000000 },
		view: { crown: 1, players: [{ vp: 4 }, { vp: 8 }], winner: 1 },
	});
	assert.equal(result, "url");
	assert.deepEqual(captured.groups, [[{ name: "The Crown", score: 8 }], [{ name: "Ann", score: 4 }]]);
});
