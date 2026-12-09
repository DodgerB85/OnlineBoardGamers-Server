import assert from "node:assert/strict";
import test from "node:test";
import { createReplay } from "./replay.js";

test("goTo clamps to the recorded steps and positions come from the loaded views", () => {
	const replay = createReplay({ rows: [], views: ["a", "b", "c"] }, "live");
	assert.equal(replay.step, 2);
	assert.equal(replay.goTo(-4), "a");
	assert.equal(replay.goTo("1"), "b");
	assert.equal(replay.goTo(99), "c");
	assert.equal(replay.goTo("x"), "a");
	assert.equal(replay.stop(), "live");
});
