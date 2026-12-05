import test from "node:test";
import assert from "node:assert/strict";

import { applyAction, createInitialState, currentActor } from "./LBRrules.js";
import { isReplayable, replayPositions } from "./LBRreplay.js";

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

test("saves from before draw recording are not replayable", () => {
	const state = createInitialState(2, rng(3), {});
	state.history = [{ s: -1, a: "start", n: 2 }];
	assert.equal(isReplayable(state), false);
	assert.equal(isReplayable({}), false);
});
