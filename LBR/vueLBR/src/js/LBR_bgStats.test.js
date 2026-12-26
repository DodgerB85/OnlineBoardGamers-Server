import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createPinia, setActivePinia } from "pinia";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { bgStatsAllowed, buildBgStatsUrl } from "./LBR_bgStats.js";

const OBGBgStats = createRequire(import.meta.url)("../../../../Lobby/static/Lobby/common/bgStats.js");

test("BG Stats shares tied ranks, skips actual bots and leaves departed players unscored", (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.gameID = 42;
	store.latestUpdate = "1796490000000";
	store.aiSeats = [0];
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
		["alice", 1, true, 7], ["bob", 1, true, 7], ["carol", 3, false, 0],
	]);
});

test("BG Stats is hidden for practice, AI-only and non-seated viewers", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	const personal = usePersonalStore();
	personal.name = "alice";
	personal.pov = 0;
	store.playerNames = ["alice", "bob"];
	store.game = { numSeats: 2, gameOver: true, standings: { rows: [], winners: [] } };
	const initData = { bgStatsEnabled: 1 };

	assert.equal(bgStatsAllowed(store, personal, initData), true);

	personal.trainingGame = true;
	assert.equal(bgStatsAllowed(store, personal, initData), false);
	personal.trainingGame = false;

	store.aiSeats = [1];
	assert.equal(bgStatsAllowed(store, personal, initData), false);
	store.aiSeats = [];

	personal.name = "spectator";
	assert.equal(bgStatsAllowed(store, personal, initData), false);
	personal.name = "alice";

	store.replayIndex = 0;
	assert.equal(bgStatsAllowed(store, personal, initData), false);
	store.replayIndex = -1;

	assert.equal(bgStatsAllowed(store, personal, { bgStatsEnabled: 0 }), false);
});
