import assert from "node:assert/strict";
import test from "node:test";
import { createPinia, setActivePinia } from "pinia";

import { useModelStore } from "../stores/LBRstore.js";
import { historyName, isAiSeat, isMissing, seatName } from "./LBRmodel.js";
import { legalCells } from "./LBRcontroller.js";

test("history names real AI seats as bots but keeps a departed human's name", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.playerNames = ["LBRAI2", "alice", "bob"];
	store.aiSeats = [0];
	store.missingPlayers = ["bob"];
	store.displayNames = { alice: "Alice" };

	assert.equal(historyName(0), "LBR AI 2");
	assert.equal(historyName(1), "Alice");
	assert.equal(historyName(2), "bob");
	assert.equal(seatName(0), "LBR AI 2");
	assert.equal(seatName(1), "Alice");
	assert.equal(seatName(2), "LBR Bot");
	assert.equal(isAiSeat(0), true);
	assert.equal(isAiSeat(2), false);
	assert.equal(isMissing(2), true);
});

test("pending decisions expose their board targets", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.game = {
		pending: { kind: "warOrder" },
		war: { conflicts: [{ attacker: 0, defender: 1, colour: "R" }] },
		players: [{ leaders: { R: 5 } }, { leaders: { R: 9 } }],
	};
	assert.deepEqual([...legalCells()], [5, 9]);

	store.game = { pending: { kind: "monument", offers: [{ at: 3, types: ["RG"] }, { at: 4, types: ["KB"] }] } };
	assert.deepEqual([...legalCells()], [3, 4]);
});
