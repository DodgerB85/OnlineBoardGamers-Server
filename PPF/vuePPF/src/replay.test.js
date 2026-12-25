import assert from "node:assert/strict";
import test from "node:test";
import { createReplay, previousOwnTurnStep } from "./replay.js";

test("goTo clamps to the recorded steps and positions come from the loaded views", () => {
	const replay = createReplay({ rows: [], views: ["a", "b", "c"] }, "live");
	assert.equal(replay.step, 2);
	assert.equal(replay.goTo(-4), "a");
	assert.equal(replay.goTo("1"), "b");
	assert.equal(replay.goTo(99), "c");
	assert.equal(replay.goTo("x"), "a");
	assert.equal(replay.stop(), "live");
});

test("a history link outside a replay starts the replay at that step", async () => {
	const { readFileSync } = await import("node:fs");
	const app = readFileSync(new URL("./App.vue", import.meta.url), "utf8");
	assert.match(app, /@step="replay \? showStep\(\$event\) : startReplay\(\$event\)"/);
});

test("Back to my last turn finds the start of the viewer's previous turn", () => {
	const turn = (currentPlayer, index) => ({ currentPlayer, decision: { kind: "turn", player: currentPlayer }, turn: index });
	const opening = { currentPlayer: 0, decision: { kind: "setupLoyalty", player: 0 }, turn: 1 };
	const views = [opening, turn(0, 1), turn(0, 1), turn(1, 1), turn(1, 1), turn(0, 2)];
	assert.equal(previousOwnTurnStep(views, 0, 6), 5, "inside the current turn, land on its start");
	assert.equal(previousOwnTurnStep(views, 0, 5), 1, "before the current turn, landing on the previous turn");
	assert.equal(previousOwnTurnStep(views, 1, 4), 3);
	assert.equal(previousOwnTurnStep(views, 2, 6), null);
	assert.equal(previousOwnTurnStep(views, -1, 6), null);
});
