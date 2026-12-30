import assert from "node:assert/strict";
import test from "node:test";
import { diceChoices, odds, percent } from "./odds.js";

test("odds match a full count of every roll", () => {
	for (const dice of [1, 2, 3, 4]) {
		const seen = { success: 0, failure: 0, catastrophe: 0 }, total = 6 ** dice;
		for (let roll = 0; roll < total; roll++) {
			let low = 6;
			for (let k = 0, rest = roll; k < dice; k++, rest = Math.floor(rest / 6)) low = Math.min(low, rest % 6 + 1);
			seen[low <= 2 ? "success" : low <= 4 ? "failure" : "catastrophe"]++;
		}
		for (const key in seen) assert.ok(Math.abs(odds(dice)[key] - seen[key] / total) < 1e-12, `${dice} ${key}`);
	}
	assert.equal(odds(0), null);
	assert.equal(percent(odds(1).success), "33%");
	assert.equal(percent(odds(5).catastrophe), "<1%");
	assert.equal(percent(odds(20).success), ">99%");
});

test("the dice of each choice follow the engine", () => {
	const at = (kind, rest) => diceChoices({ decision: { kind }, options: [], ...rest });
	const amounts = (...list) => list.map((amount) => ({ amount }));
	assert.deepEqual(at("tradeSpend", { ctx: { list: [1, 2] }, options: amounts(3, 4) }), [{ pay: 3, dice: 1 }, { pay: 4, dice: 2 }]);
	assert.deepEqual(at("envoy", { options: ["done", ...amounts(1)] }), [{ pay: 1, dice: 1 }]);
	assert.deepEqual(at("tradeDeclare", { ctx: { i: 5, list: [1] }, treasury: [0, 0, 0, 0, 9, 4], options: ["no", "yes"] }), [{ pay: 4, dice: 3 }]);
	assert.deepEqual(at("tradeDeclare", { ctx: { i: 5, list: [1] }, treasury: [0, 0, 0, 0, 9, 1], options: ["no"] }), []);
	assert.deepEqual(at("administer", { ctx: { pool: 3 }, options: ["administer", "done"] }), [{ dice: 3 }]);
	assert.deepEqual(at("deployExhaust", { deploy: { force: 1, strength: 2, ready: 3 } }), [{ dice: 1, now: false }, { dice: 2, now: false }]);
	assert.deepEqual(at("deployExhaust", { deploy: { force: 3, strength: 2, ready: 1 } }), [{ dice: 1, now: true }, { dice: 2, now: false }]);
	assert.deepEqual(at("vote", {}), []);
});
