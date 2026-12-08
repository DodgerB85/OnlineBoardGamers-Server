import assert from "node:assert/strict";
import test from "node:test";
import { chatTimes, makeMove, replayURL } from "./protocol.js";
import { describeOption, optionCard } from "./labels.js";

test("the move payload contains the engine's exact option and the supplied retry ID", () => {
	const option = Object.freeze({ recycle: Object.freeze({ spy: Object.freeze({ card: 0, zone: "patriot" }) }) });
	const payload = makeMove(12, "1796000000000", 1, [option, "done"], "request-1");

	assert.equal(payload.actions[0], option);
	assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
		action: "move", gameID: 12, latestUpdate: "1796000000000", rulesVersion: 1,
		actionID: "request-1", actions: [{ recycle: { spy: { card: 0, zone: "patriot" } } }, "done"],
	});
	assert.deepEqual(makeMove(12, 1, 1, ["done"], "request-2").actions, ["done"]);
});

test("market and nested spy options identify the corresponding card even for ID zero", () => {
	const card = { id: 0, name: "Court card" };
	const view = { market: [[{ card, cost: 0 }]] };
	const option = { purchase: { row: 0, col: 0 } };

	assert.equal(optionCard(option, view), 0);
	assert.equal(describeOption(option, view, null, new Map()), "Buy Court card (0 ₹)");
	assert.equal(optionCard({ recycle: { spy: { card: 0 } } }, view), 0);
	assert.equal(optionCard("done", view), undefined);
});

test("chat reads newest-first deltas and legacy absolute timestamps", () => {
	const created = 1_796_000_000;
	const rows = [["user2", 3, "new"], ["user1", 1_796_000_002_000, "legacy"], ["user1", 1, "old"]];
	assert.deepEqual(chatTimes(rows, created * 1000).map(([, stamp]) => stamp),
		[created + 5, created + 2, created + 1]);
});

test("replay links keep the requested admin seat when moving between steps", () => {
	assert.equal(replayURL("/PPF/10/replay/0/", 18, 0), "/PPF/10/replay/18/?seat=0");
	assert.equal(replayURL("/PPF/10/replay/0/", 1, null), "/PPF/10/replay/1/");
});
