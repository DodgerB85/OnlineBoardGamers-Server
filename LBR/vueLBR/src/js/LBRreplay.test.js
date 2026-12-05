import test from "node:test";
import assert from "node:assert/strict";
import { createPinia, setActivePinia } from "pinia";

import { applyAction, createInitialState, currentActor } from "./LBRrules.js";
import { isReplayable, previousOwnStep, replayPositions, startReplay, stopReplay } from "./LBRreplay.js";
import { checkForLatestData, kickout } from "../backend/LBR_IO.js";
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";

// Small deterministic generator so the test plays a real, varied game.
function rng(seed) {
	let x = seed;
	return () => {
		x = (x * 1103515245 + 12345) & 0x7fffffff;
		return x / 0x7fffffff;
	};
}

// Play the first legal tile, or pass when the seat has none.
function playSomething(state) {
	const seat = currentActor(state);
	for (const colour of ["R", "B", "G", "K"]) {
		for (let pos = 0; pos < state.tiles.length; pos++) {
			const result = applyAction(state, seat, { type: "placeTile", colour, pos });
			if (!result.error) return result.state;
		}
	}
	const passed = applyAction(state, seat, { type: "pass" });
	return passed.error ? state : passed.state;
}

function comparable(state) {
	return {
		tiles: state.tiles,
		leaders: state.leaders,
		treasures: state.treasures,
		catastrophes: state.catastrophes,
		monuments: state.monuments,
		players: state.players,
		bag: state.bag,
		activeSeat: state.activeSeat,
		turnNumber: state.turnNumber,
		actionsUsed: state.actionsUsed,
		pending: state.pending,
		war: state.war,
		revolt: state.revolt,
		unification: state.unification,
	};
}

test("replay rebuilds the live position from the recorded history", () => {
	let state = createInitialState(4, rng(42), { map: "long-bend" });
	// A swap records the tiles it drew; the end-of-turn refresh records its own.
	const held = state.players[0].hand;
	const swapColour = ["R", "B", "G", "K"].find((colour) => held[colour] > 0);
	const tiles = { R: 0, B: 0, G: 0, K: 0 };
	tiles[swapColour] = 2;
	const swapped = applyAction(state, 0, { type: "swap", tiles });
	state = swapped.error ? state : swapped.state;
	state = applyAction(state, currentActor(state), { type: "endTurn" }).state;
	for (let i = 0; i < 16; i++) state = playSomething(state);

	const points = replayPositions(state);
	assert.equal(points.length, state.history.length);
	assert.deepEqual(comparable(points[points.length - 1]), comparable(state));
});

test("every replay point matches the position saved after that history entry", () => {
	let state = createInitialState(3, rng(7), { map: "twin-bends" });
	for (let i = 0; i < 10; i++) state = playSomething(state);

	const points = replayPositions(state);
	// Entry 0 is the opening deal, every later entry is one saved position.
	assert.deepEqual(comparable(points[0]), comparable(createInitialState(3, null, { map: state.map, finishRound: state.finishRound, hands: state.history[0].h })));
	const last = points[points.length - 1];
	assert.equal(last.turnNumber, state.turnNumber);
	assert.equal(last.activeSeat, state.activeSeat);
	assert.deepEqual(last.players.map((p) => p.hand), state.players.map((p) => p.hand));
});

test("replay finds the viewer's previous decision and skips automatic rows", () => {
	const game = { history: [{ s: -1, a: "start" }, { s: 0, a: "tile" }, { s: -1, a: "refresh" }, { s: 1, a: "pass" }, { s: 0, a: "endTurn" }] };
	assert.equal(previousOwnStep(game, 0, 5), 4);
	assert.equal(previousOwnStep(game, 1, 5), 3);
	assert.equal(previousOwnStep(game, 2, 5), null);
});

test("saves from before draw recording are not replayable", () => {
	const state = createInitialState(2, rng(3), {});
	state.history = [{ s: -1, a: "start", n: 2 }];
	assert.equal(isReplayable(state), false);
	assert.equal(isReplayable({}), false);
});

test("replay advances through consecutive AI passes", () => {
	let state = createInitialState(2, rng(3));
	for (let i = 0; i < 2; i++) state = applyAction(state, 0, { type: "pass" }).state;
	assert.deepEqual(state.history.map(({ a }) => a), ["start", "pass", "pass", "refresh"]);
	assert.deepEqual(comparable(replayPositions(state).at(-1)), comparable(state));
});

test("replay uses the recorded refresh after a leader eviction", (t) => {
	let state = createInitialState(2, () => 0);
	for (const [seat, action] of [
		[0, { type: "placeTile", colour: "R", pos: 1 }],
		[0, { type: "placeLeader", colour: "R", pos: 0 }],
		[1, { type: "placeTile", colour: "R", pos: 3 }],
		[1, { type: "catastrophe", pos: 1 }],
	]) {
		state = applyAction(state, seat, action).state;
	}
	assert.deepEqual(state.history.slice(-3).map(({ a }) => a), ["cat", "evict", "refresh"]);
	t.mock.method(Math, "random", () => assert.fail("Replay drew unrecorded tiles"));
	assert.deepEqual(comparable(replayPositions(state).at(-1)), comparable(state));
});

test("a poll that returns during replay updates the live board and version together", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	usePersonalStore().name = "alice";
	store.gameID = 1;
	store.latestUpdate = "100";
	store.game = createInitialState(2, rng(3));
	const live = applyAction(store.game, 0, { type: "endTurn" }).state;

	t.mock.method(globalThis, "fetch", async () => ({
		ok: true,
		json: async () => ({ gameData: JSON.stringify(live), latestUpdate: "101" }),
	}));
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => { delete globalThis.document; });
	const poll = checkForLatestData();
	assert.equal(startReplay(), true);
	await poll;
	assert.equal(store.game.turnNumber, 1);
	stopReplay();
	assert.equal(store.latestUpdate, "101");
	assert.deepEqual(comparable(store.game), comparable(live));
});

test("kickout imports the history entry with the version in the response", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.gameID = 1;
	store.latestUpdate = "100";
	store.game = createInitialState(2, rng(3));
	const entry = { a: "kick", s: 0, b: 1 };
	const saved = { ...store.game, history: [...store.game.history, entry] };
	const fetch = t.mock.method(globalThis, "fetch", async () => ({
		ok: true,
		json: async () => ({ gameData: JSON.stringify(saved), latestUpdate: "101" }),
	}));
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => { delete globalThis.document; });
	await kickout("bob", 0);
	assert.equal(fetch.mock.callCount(), 1);
	assert.equal(store.latestUpdate, "101");
	assert.deepEqual(store.game.history.at(-1), entry);
});
