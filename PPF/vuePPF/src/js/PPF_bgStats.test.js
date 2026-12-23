import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { buildBgStatsUrl } from "./PPF_bgStats.js";

const OBGBgStats = createRequire(import.meta.url)("../../../../Lobby/static/Lobby/common/bgStats.js");

test("BG Stats shares tied ranks, skips AI seats and leaves departed players unscored", (t) => {
	globalThis.window = { OBGBgStats };
	t.after(() => {
		delete globalThis.window;
	});
	const initData = {
		gameID: 42,
		latestUpdate: "1796490000000",
		aiSeats: [0],
		playerNames: ["PPFAI", "alice", "bob", "carol"],
	};
	const view = {
		standings: [
			{ seat: 0, place: 1, points: 9 },
			{ seat: 1, place: 1, points: 7 },
			{ seat: 2, place: 1, points: 7 },
			{ seat: 3, place: 3, points: 6, left: true },
		],
	};
	const url = buildBgStatsUrl({ initData, view, missing: ["carol"] });
	const play = JSON.parse(new URL(url).searchParams.get("data"));
	assert.equal(play.game.name, "Pax Pamir");
	assert.equal(play.game.bggId, 155255);
	assert.equal(play.game.sourceGameId, "PPF");
	assert.equal(play.sourcePlayId, "42");
	assert.deepEqual(play.players.map(({ name, rank, winner, score }) => [name, rank, winner, score]), [
		["alice", 1, true, 7],
		["bob", 1, true, 7],
		["carol", 3, false, 0],
	]);
});
