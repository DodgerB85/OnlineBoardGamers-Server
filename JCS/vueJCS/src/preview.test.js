import assert from "node:assert/strict";
import test from "node:test";
import { previewTargetKeys } from "./preview.js";

test("off-turn public options become read-only target keys", () => {
	const view = {
		decision: { kind: "blackmailWindow", seat: 0 },
		display: [250, 251, 252],
		publicOptions: ["done", { play: 250 }, { amount: 31 }, { region: 1 }, { play: 250 }],
	};
	assert.deepEqual(previewTargetKeys(view), ["london:250", "region:3", "region:1"]);
});

test("preview targets are empty on your turn, at game over, in replay and while ending a turn", () => {
	const view = { decision: { kind: "envoy", seat: 0 }, publicOptions: [{ region: 1 }] };
	assert.deepEqual(previewTargetKeys(view, { myTurn: true }), []);
	assert.deepEqual(previewTargetKeys(view, { gameOver: true }), []);
	assert.deepEqual(previewTargetKeys(view, { replay: true }), []);
	assert.deepEqual(previewTargetKeys(view, { endTurnReady: true }), []);
	assert.deepEqual(previewTargetKeys({ decision: { kind: "envoy", seat: 0 }, publicOptions: [] }), []);
	assert.deepEqual(previewTargetKeys(null), []);
});

test("off-turn firm public options keep their board targets and skip mergeMany buttons", () => {
	const view = { decision: { kind: "firmsAct", seat: 0 },
		publicOptions: [{ merge: { with: 1 } }, { mergeMany: { with: [1, 2] } }, { takeover: { manager: 2 } }] };
	assert.deepEqual(previewTargetKeys(view), ["firm:1", "firm:2"]);
});

test("off-turn amounts share one spend box when there are too many for chips", () => {
	const amounts = (n) => Array.from({ length: n }, (_, i) => ({ amount: i + 1 }));
	const view = (n) => ({ decision: { kind: "governSpend", seat: 0 }, options: [], publicOptions: amounts(n) });
	assert.deepEqual(previewTargetKeys(view(15)), ["spend:7"]);
	assert.deepEqual(previewTargetKeys(view(2)), ["chip:1", "chip:2"]);
});
