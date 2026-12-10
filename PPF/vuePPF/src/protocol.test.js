import assert from "node:assert/strict";
import test from "node:test";
import { chatTimes, makeMove, replayURL } from "./protocol.js";
import { describeOption, optionCard, optionTarget, travelDestinations } from "./labels.js";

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

test("a starting loyalty choice names its printed turn order number", () => {
	const view = { decision: { kind: "setupLoyalty" }, context: { seatNumbers: { britain: 3, afghan: 6 } } };
	assert.equal(describeOption({ loyalty: "britain" }, view, null, new Map()), "Britain · Turn order 3");
	assert.equal(describeOption({ loyalty: "afghan" }, view, null, new Map()), "Afghan · Turn order 6");
	assert.equal(describeOption({ loyalty: "britain" }, { ...view, decision: { kind: "turn" } }, null, new Map()), "Britain");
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

test("options map to the board, card or player they are clicked on", () => {
	const view = { market: [[{ card: { id: 0 }, cost: 0 }]] };
	assert.equal(optionTarget({ purchase: { row: 0, col: 0 } }, view), "card:0");
	assert.equal(optionTarget({ ability: { card: 7, ability: "tax" } }, view), "card:7");
	assert.equal(optionTarget({ connection: 3 }, view), "connection:3");
	assert.equal(optionTarget({ recycle: { army: 2 } }, view), "location:2");
	assert.equal(optionTarget({ attack: { road: 4 } }, view), "connection:4");
	assert.equal(optionTarget({ attack: { tribe: 1 } }, view), "attack:tribe:1");
	assert.equal(optionTarget({ offer: 2 }, view), "player:2");
	assert.equal(optionTarget({ amount: 3 }, view), null);
	assert.equal(optionTarget("done", view), null);
});

test("a travelling spy reaches every card within its moves on the wrapping track", () => {
	const view = {
		turnOrder: [1, 0],
		players: [{ tableau: [{ id: 7 }, { id: 9, topple: true }] }, { tableau: [{ id: 3 }, { id: 5 }] }],
		context: { card: 3, steps: 2 },
	};
	assert.deepEqual(travelDestinations(view), [
		{ card: 7, dir: -1, k: 1 }, { card: 5, dir: -1, k: 2 },
		{ card: 5, dir: 1, k: 1 }, { card: 7, dir: 1, k: 2 },
	]);
});
