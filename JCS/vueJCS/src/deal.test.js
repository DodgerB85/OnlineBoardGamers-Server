import assert from "node:assert/strict";
import test from "node:test";
import { dealItems, dealRows, groupItems, pickedFrom } from "./deal.js";
import { historyLabel } from "./labels.js";

const share = { giveShare: { from: 0, to: 1 } };
const card = { givePromise: { from: 0, to: 1, guarantor: 2, kind: 1 } };
const cash = (amount, to = 1) => ({ giveCash: { from: 0, to, amount } });
const view = { court: [0, 0, 0, 1], immature: [1, 0], firms: [] };
const rows = dealRows([cash(1), cash(7), cash(9, 2), share, card], 0, 1, view);

test("a player's rows carry the most of each thing that can move", () => {
	assert.deepEqual(rows.map((row) => row.max), [7, 2, 1]);
});

test("picked terms become items and come back for a counteroffer", () => {
	const picked = { giveCash: 3, [JSON.stringify(share)]: 2, [JSON.stringify(card)]: 0 };
	const items = dealItems(rows, picked);
	assert.deepEqual(items, [cash(3), share, share]);
	assert.deepEqual(dealItems(rows, pickedFrom(items)), items);
	assert.deepEqual(groupItems(items).map((group) => group.n), [1, 2]);
	assert.deepEqual(dealItems(rows, { giveCash: 99 }), [cash(7)]);
	assert.deepEqual(dealItems(rows, { giveCash: "" }), []);
});

test("a deal is one history row with both sides, and names no hidden card", () => {
	const who = (seat) => ["Ann", "Bob", "Cy"][seat];
	const deal = { from: 0, to: 1, give: [cash(3), share, share], take: [{ giveBlackmail: { from: 1, to: 0 } }] };
	assert.equal(historyLabel({ kind: "vote", seat: 1, choice: { deal } }, who),
		"Bob accepted a deal with Ann. Ann gave £3 and 2 Company shares. Bob gave a facedown blackmail card.");
	assert.equal(historyLabel({ kind: "vote", seat: 1, choice: { deal: { ...deal, take: [] } } }, who),
		"Bob accepted a deal with Ann. Ann gave £3 and 2 Company shares.");
});
