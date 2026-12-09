import assert from "node:assert/strict";
import test from "node:test";
import { chatTimes, makeMove, replayURL } from "./protocol.js";
import { describeOption, historyLabel } from "./labels.js";

const names = ["Ann", "Bob", "Cy"];
const playerName = (seat) => names[seat];

test("the move payload contains the engine's exact action and the retry ID", () => {
	const option = Object.freeze({ giveCash: Object.freeze({ from: 0, to: 2, amount: 3 }) });
	const payload = makeMove(12, "1796000000000", 1, [option, "done"], "request-1");
	assert.equal(payload.actions[0], option);
	assert.deepEqual(JSON.parse(JSON.stringify(payload)).actions, [{ giveCash: { from: 0, to: 2, amount: 3 } }, "done"]);
});

test("actions read with player names for seat fields", () => {
	assert.equal(describeOption("done", playerName), "Done");
	assert.equal(describeOption({ seat: 1 }, playerName), "Seat: Bob");
	assert.equal(describeOption({ giveCash: { from: 0, to: 2, amount: 3 } }, playerName), "Give Cash: From Ann, To Cy, Amount 3");
	assert.equal(describeOption({ office: { president: 2 } }, playerName), "Office: President 2");
});

test("history rows: system events, hidden blackmail and engine actions", () => {
	assert.equal(historyLabel({ kind: "resign", seat: 1 }), "Resigned");
	assert.equal(historyLabel({ kind: "vote", choice: "giveBlackmail" }), "Gave a blackmail card");
	assert.equal(historyLabel({ kind: "vote", choice: "yes" }), "Yes");
	assert.equal(historyLabel({ kind: "hire", choice: null }), "Hire");
});

test("chat reads newest-first deltas", () => {
	const created = 1_796_000_000;
	assert.deepEqual(chatTimes([["b", 3, "new"], ["a", 1, "old"]], created * 1000).map(([, s]) => s), [created + 4, created + 1]);
});

test("replay links keep the requested admin seat", () => {
	assert.equal(replayURL("/JCS/10/replay/0/", 18, 0), "/JCS/10/replay/18/?seat=0");
});
