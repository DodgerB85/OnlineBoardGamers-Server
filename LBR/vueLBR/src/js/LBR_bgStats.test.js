import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createPinia, setActivePinia } from "pinia";

import { useModelStore } from "../stores/LBRstore.js";
import { buildBgStatsUrl } from "./LBR_bgStats.js";

const OBGBgStats = createRequire(import.meta.url)("../../../../Lobby/static/Lobby/common/bgStats.js");

test("BG Stats shares tied ranks, skips actual bots and leaves departed players unscored", (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.gameID = 42;
	store.latestUpdate = "1796490000000";
	store.aiSeats = [0, 3];
	store.playerNames = ["LBRAI2", "alice", "bob", "carol"];
	store.missingPlayers = ["carol"];
	store.game = { standings: { rows: [
		{ seat: 0, score: 9 }, { seat: 1, score: 7 }, { seat: 2, score: 7 }, { seat: 3, score: 6 },
	] } };
	globalThis.window = { OBGBgStats };
	t.after(() => { delete globalThis.window; });
	const play = JSON.parse(new URL(buildBgStatsUrl()).searchParams.get("data"));
	assert.equal(play.game.bggId, 42);
	assert.deepEqual(play.players.map(({ name, rank, winner, score }) => [name, rank, winner, score]), [
		["alice", 1, true, 7], ["bob", 1, true, 7], ["carol", 3, false, undefined],
	]);
});
