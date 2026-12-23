import assert from "node:assert/strict";
import test from "node:test";
import { historyLabel, historyTargets } from "./labels.js";

test("history rows map choices to their board card or player target", () => {
	const view = { market: [[{ card: { id: 7 }, rupees: 2 }]], decision: { kind: "turn" }, context: {} };
	assert.deepEqual(historyTargets({ kind: "turn", seat: 0, choice: { location: 2 } }, view), ["location:2"]);
	assert.deepEqual(historyTargets({ kind: "turn", seat: 0, choice: { purchase: { row: 0, col: 0 } } }, view), ["card:7"]);
	assert.deepEqual(historyTargets({ kind: "turn", seat: 1, choice: "done" }, view), ["player:1"]);
	assert.deepEqual(historyTargets({ kind: "start", seat: null }, view), []);
});

test("history rows read as past-tense lines", () => {
	const view = { locations: [{ name: "Herat" }, { name: "Persia" }], connections: [{ a: 0, b: 1 }] };
	const names = (seat) => ["Ann", "Bob"][seat];
	for (const [row, text] of [
		[{ kind: "taxTake", choice: { market: { row: 0, col: 1 } }, card: "Hajj Mirza Aghasi" }, "Taxed Hajj Mirza Aghasi"],
		[{ kind: "taxTake", choice: { player: 1 } }, "Taxed Bob"],
		[{ kind: "playRoads", choice: { connection: 0 } }, "Placed a road on Herat – Persia"],
		[{ kind: "turn", choice: "play", card: "The Ark", events: ["play 3"] }, "Played The Ark"],
		[{ kind: "turn", choice: "play", card: null, events: [] }, "Chose a card to play"],
		[{ kind: "playPay", choice: null, card: "The Ark", events: ["play 3"] }, "Paid the tribe owners and played The Ark"],
		[{ kind: "playPay", choice: null, events: ["play cancelled"] }, "Took back the card instead of paying"],
		[{ kind: "playPay", choice: null, events: [] }, "Asked for a discount"],
		[{ kind: "consolidate", choice: { placeUnit: { road: 0 } } }, "Placed a road on Herat – Persia"],
		[{ kind: "taxTake", choice: "done" }, "Finished"],
	]) assert.equal(historyLabel(row, view, names), text);
});
