// Validate browser proposals against the saved position.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const STEP = new URL("./lbr_step.mjs", import.meta.url).pathname;

function run(payload) {
	const result = spawnSync(process.execPath, [STEP], {
		input: JSON.stringify(payload),
		encoding: "utf8",
	});
	return { status: result.status, out: JSON.parse(result.stdout || "{}"), err: result.stderr };
}

function initialState(numSeats = 4, options = {}) {
	const { status, out } = run({
		mode: "init",
		numSeats,
		playerNames: ["a", "b", "c", "d"].slice(0, numSeats),
		...options,
	});
	assert.equal(status, 0);
	assert.equal(out.status, "ACTIVE");
	return { state: JSON.parse(out.stateJson), out };
}

test("init deals a complete opening position", () => {
	const { state, out } = initialState(4);
	assert.equal(state.numSeats, 4);
	assert.equal(state.tiles.length, 176);
	assert.equal(state.activeSeat, 0);
	assert.deepEqual(out.nextPlayer, ["a"]);
	assert.equal(state.players[0].hand.R + state.players[0].hand.B + state.players[0].hand.G + state.players[0].hand.K, 6);
});

test("init deals the chosen board and round rule", () => {
	const { state } = initialState(4, { map: "the-fork", finishRound: true });
	assert.equal(state.map, "the-fork");
	assert.equal(state.finishRound, true);
	assert.equal(state.treasures.filter(Boolean).length, 8);
	assert.equal(state.tiles.filter((code) => code === 1).length, 8);
});

test("a legal action is applied by LBRrules", () => {
	const { state } = initialState(2);
	const { status, out } = run({ state, seat: 0, action: { type: "pass" }, playerNames: ["a", "b"] });
	assert.equal(status, 0);
	const next = JSON.parse(out.stateJson);
	assert.equal(next.actionsUsed, 1);
	assert.equal(next.activeSeat, 0);
	assert.deepEqual(next.history.at(-1), { s: 0, a: "pass" });
});

test("illegal or malformed browser moves cannot be saved", () => {
	const { state } = initialState(2, { map: "long-bend" });
	const occupied = state.tiles.findIndex((code) => code !== 0);
	const hand = state.players[0].hand;
	const colour = Object.keys(hand).find((key) => hand[key] > 0);
	for (const [action, expected] of [
		[{ type: "placeTile", colour, pos: occupied }, "occupied"],
		[{ type: "catastrophe", pos: "2" }, "badCell"],
		[{ type: "catastrophe", pos: 15 }, "badCell"],
		[{ type: "swap", tiles: { R: 0, B: 0 } }, "badSwap"],
	]) {
		const { status, out } = run({ state, seat: 0, action, playerNames: ["a", "b"] });
		assert.equal(status, 0);
		assert.deepEqual(out, { error: expected });
	}
});

test("a normal action cannot bypass a pending decision", () => {
	const { state } = initialState(2);
	state.pending = { kind: "monument", seat: 0, colour: "R", offers: [] };
	const request = { state, seat: 0, playerNames: ["a", "b"] };
	assert.deepEqual(run({ ...request, action: { type: "pass" } }).out, { error: "badAction" });

	const next = JSON.parse(run({ ...request, action: { type: "monument", build: null } }).out.stateJson);
	assert.equal(next.pending, null);
	assert.equal(next.actionsUsed, 1);
});
