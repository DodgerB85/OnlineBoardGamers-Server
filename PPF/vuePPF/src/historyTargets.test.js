import assert from "node:assert/strict";
import test from "node:test";
import { historyTargets } from "./labels.js";

test("history rows map choices to their board card or player target", () => {
	const view = { market: [[{ card: { id: 7 }, rupees: 2 }]], decision: { kind: "turn" }, context: {} };
	assert.deepEqual(historyTargets({ kind: "turn", seat: 0, choice: { location: 2 } }, view), ["location:2"]);
	assert.deepEqual(historyTargets({ kind: "turn", seat: 0, choice: { purchase: { row: 0, col: 0 } } }, view), ["card:7"]);
	assert.deepEqual(historyTargets({ kind: "turn", seat: 1, choice: "done" }, view), ["player:1"]);
	assert.deepEqual(historyTargets({ kind: "start", seat: null }, view), []);
});
