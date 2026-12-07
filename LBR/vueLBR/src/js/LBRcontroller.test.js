import assert from "node:assert/strict";
import test from "node:test";
import { createPinia, setActivePinia } from "pinia";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { cloneState, createInitialState, initEngine } from "./LBRrules.js";
import { resetTurn, undoLastAction } from "./LBRcontroller.js";

await initEngine();

function changed(opening) {
	const next = cloneState(opening);
	next.history.push({ s: 0, a: "pass" });
	next.actionsUsed = 1;
	return next;
}

test("undo restores the position before the last local action", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	usePersonalStore().pov = 0;
	const opening = createInitialState(2, () => 0);
	store.game = changed(opening);
	store.turnStart = cloneState(opening);
	store.undoStack = [opening];

	assert.equal(undoLastAction(), true);
	assert.equal(store.game.history.length, 1);
	assert.equal(store.undoStack.length, 0);
});

test("reset returns to the start of the turn and keeps it as a checkpoint", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	usePersonalStore().pov = 0;
	const opening = createInitialState(2, () => 0);
	store.game = changed(opening);
	store.turnStart = cloneState(opening);
	store.undoStack = [opening];

	assert.equal(resetTurn(), true);
	assert.equal(store.game.history.length, 1);
	assert.equal(store.undoStack.length, 0);
	assert.ok(store.turnStart);
});
