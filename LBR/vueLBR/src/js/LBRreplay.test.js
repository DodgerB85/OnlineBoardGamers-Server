import test from "node:test";
import assert from "node:assert/strict";
import { createPinia, setActivePinia } from "pinia";

import { createInitialState, initEngine } from "./LBRrules.js";
import { goToStep, isReplayable, previousOwnTurnStep, startReplay, stopReplay } from "./LBRreplay.js";
import { kickout } from "../backend/LBR_IO.js";
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";

await initEngine();

function rng(seed) {
	let x = seed;
	return () => {
		x = (x * 1103515245 + 12345) & 0x7fffffff;
		return x / 0x7fffffff;
	};
}

test("replay finds the first step of the viewer's previous turn", () => {
	const points = [
		{ activeSeat: 1 },
		{ activeSeat: 0 },
		{ activeSeat: 0 },
		{ activeSeat: 1 },
		{ activeSeat: 0 },
	];
	assert.equal(previousOwnTurnStep(points, 0, 4), 1);
	assert.equal(previousOwnTurnStep(points, 1, 4), 3);
	assert.equal(previousOwnTurnStep(points, 2, 4), null);
});

test("replay uses the pending decision seat and includes the opening frame", () => {
	const pendingSeat = [
		{ activeSeat: 1 },
		{ activeSeat: 1, pending: { seat: 0 } },
		{ activeSeat: 1, pending: { seat: 0 } },
		{ activeSeat: 1 },
	];
	assert.equal(previousOwnTurnStep(pendingSeat, 0, 3), 1);

	const openingFrame = [{ activeSeat: 0 }, { activeSeat: 0 }, { activeSeat: 1 }];
	assert.equal(previousOwnTurnStep(openingFrame, 0, 3), 0);
});

test("saves with only the opening deal are not replayable", () => {
	const state = createInitialState(2, rng(3), {});
	state.history = [{ s: -1, a: "start", n: 2 }];
	assert.equal(isReplayable(state), false);
	assert.equal(isReplayable({}), false);
	assert.equal(isReplayable({ history: [{ s: -1, a: "start" }, { s: 0, a: "pass" }] }), true);
});

test("startReplay loads server-projected positions and restores the live board", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	usePersonalStore().name = "alice";
	store.gameID = 1;
	store.game = createInitialState(2, rng(3));
	store.game.history.push({ s: 0, a: "pass" });
	const live = store.game;
	const first = createInitialState(2, rng(3));
	const second = createInitialState(2, rng(3));
	const history = [{ s: -1, a: "start" }, { s: 0, a: "pass" }];

	t.mock.method(globalThis, "fetch", async () => ({
		ok: true,
		json: async () => ({ positions: [first, second], history }),
	}));
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => { delete globalThis.document; });

	assert.equal(await startReplay(1), true);
	assert.equal(store.replayIndex, 1);
	assert.equal(store.game, store.replayPoints[1]);
	assert.deepEqual(store.game.history, history);
	assert.equal(store.liveGame, live);

	stopReplay();
	assert.equal(store.replayIndex, -1);
	assert.equal(store.game, live);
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

test("replay selection marks every changed cell in a history row", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	const history = [
		{ a: "treasure", s: 0, keep: 9, cells: [2, 3] },
		{ a: "war", s: 1, p: 4, cells: [5, 6] },
	];
	store.replayPoints = history.map(() => ({ history }));
	goToStep(0);
	assert.deepEqual(store.viewSettings.historySelected.cells, [2, 3]);
	goToStep(1);
	assert.deepEqual(store.viewSettings.historySelected.cells, [5, 6, 4]);
});
