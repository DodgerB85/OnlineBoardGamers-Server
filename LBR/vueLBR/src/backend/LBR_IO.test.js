import test from "node:test";
import assert from "node:assert/strict";

import { createPinia, setActivePinia } from "pinia";

import { gzipSync } from "node:zlib";

import { absoluteChatTimes, checkForLatestData, decompressChat, loadGame, nextChatDelta, submitActions } from "./LBR_IO.js";
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";

test("chat stores seconds since the previous message and loads absolute times", () => {
	setActivePinia(createPinia());
	usePersonalStore().gameCreationTimestamp = 1_796_000_000_000; // ms, as Django renders it
	// Newest first: 30 s after creation, then 5 s later.
	const rows = absoluteChatTimes([["b", 5, "second"], ["a", 30, "first"]]);
	assert.deepEqual(rows.map((r) => r[1]), [1_796_000_035, 1_796_000_030]);
	assert.equal(nextChatDelta(rows, 1_796_000_095_000), 60);
	assert.equal(nextChatDelta([], 1_796_000_010_000), 10, "the first message counts from game creation");
	assert.equal(absoluteChatTimes([["old", 1_700_000_000_000, "legacy ms"]])[0][1], 1_700_000_000, "old absolute ms still load");
	// The server's gzip+base64 payload decodes (pako 3 returns bytes, not a string).
	const stored = gzipSync(JSON.stringify([["user1", 60, "hi"]])).toString("base64");
	assert.deepEqual(decompressChat(stored), [["user1", 1_796_000_060, "hi"]]);
});

test("loading a position demotes a replaced player and imports kickout state", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	const personal = usePersonalStore();
	store.gameID = 7;
	store.latestUpdate = 1;
	personal.name = "alice";
	personal.pov = 0;
	const originalFetch = globalThis.fetch;
	const originalDocument = globalThis.document;
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => {
		globalThis.fetch = originalFetch;
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	});
	globalThis.fetch = async () => ({
		ok: true,
		json: async () => ({
			gameData: JSON.stringify({ ok: true }),
			missingPlayers: ["alice"],
			latestUpdate: 2,
			secondsToNextKickout: 120,
			kickoutRequired: 1,
			kickoutVotesData: { bob: ["carol", 123] },
			kickoutVoteThreshold: 2,
			KickoutFlexiDataArray: [["bob", 30]],
		}),
	});

	await loadGame();

	assert.equal(personal.pov, -9);
	assert.deepEqual(personal.kickoutFlexiData, [["bob", 30]]);
	assert.deepEqual(store.kickoutVotesData, { bob: ["carol", 123] });
	assert.equal(store.kickoutVoteThreshold, 2);
	assert.equal(store.latestUpdate, 2);

	personal.isAdmin = true;
	personal.pov = 0;
	await loadGame();
	assert.equal(personal.pov, -1);
});

test("a seat switch can keep the live draft and a missing kickout state means zero", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	const personal = usePersonalStore();
	store.gameID = 7;
	store.latestUpdate = 1;
	personal.name = "alice";
	personal.pov = 0;
	store.kickoutRequired = 1;
	store.viewSettings.mode = "tile";
	store.viewSettings.selectedColour = "R";
	store.pendingActions = [{ type: "pass" }];
	store.undoStack = [{ old: true }];
	const originalDocument = globalThis.document;
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => {
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	});
	t.mock.method(globalThis, "fetch", async () => ({
		ok: true,
		json: async () => ({ gameData: JSON.stringify({ activeSeat: 0 }), latestUpdate: 2 }),
	}));

	await loadGame({ preserveDraft: true });

	assert.equal(store.viewSettings.mode, "tile");
	assert.equal(store.viewSettings.selectedColour, "R");
	assert.deepEqual(store.pendingActions, [{ type: "pass" }]);
	assert.deepEqual(store.undoStack, [{ old: true }]);
	assert.equal(store.kickoutRequired, 0);
});

test("a live update arriving during an in-flight save is fetched after the save", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.gameID = 7;
	store.latestUpdate = "100";
	const originalDocument = globalThis.document;
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => {
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	});
	let releaseSave;
	const saveGate = new Promise((resolve) => { releaseSave = resolve; });
	const urls = [];
	t.mock.method(globalThis, "fetch", async (url) => {
		urls.push(url);
		if (urls.length === 1) {
			await saveGate;
			return { ok: true, json: async () => ({ gameData: JSON.stringify({ activeSeat: 0 }), latestUpdate: "101" }) };
		}
		return { ok: true, json: async () => ({ gameData: JSON.stringify({ activeSeat: 1 }), latestUpdate: "102" }) };
	});

	const saving = submitActions([{ type: "pass" }]);
	assert.equal(store.viewSettings.saving, true);
	await checkForLatestData();
	assert.equal(urls.length, 1, "no fetch while the save is in flight");
	releaseSave();
	await saving;
	for (let i = 0; i < 20 && store.latestUpdate !== "102"; i++) await new Promise((resolve) => setTimeout(resolve, 0));
	assert.equal(urls.length, 2, "the deferred update is fetched once the save finishes");
	assert.equal(store.latestUpdate, "102");
	assert.equal(store.game.activeSeat, 1);
});

test("the last AI move highlights changed board cells until a human move", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	const personal = usePersonalStore();
	store.gameID = 7;
	store.latestUpdate = 1;
	personal.name = "alice";
	personal.pov = 0;
	store.playerNames = ["alice", "LBRAI"];
	store.aiSeats = [1];
	store.canPlayAi = true;
	const before = { activeSeat: 1, tiles: [0, 1, 0], leaders: [null, null, null], treasures: [false, false, false], catastrophes: [false, false, false], monuments: [], unification: -1, history: [{ s: 0, a: "tile" }] };
	const aiMove = { ...before, tiles: [1, 1, 0], history: [{ s: 0, a: "tile" }, { s: 1, a: "tile" }, { s: -1, a: "refresh" }] };
	const humanMove = { ...aiMove, activeSeat: 0, tiles: [1, 0, 1], history: [...aiMove.history, { s: 0, a: "tile" }] };
	store.game = before;
	const originalDocument = globalThis.document;
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => {
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	});
	t.mock.method(globalThis, "fetch", async () => ({
		ok: true,
		json: async () => ({ gameData: JSON.stringify(store.latestUpdate === 1 ? aiMove : humanMove), latestUpdate: store.latestUpdate + 1 }),
	}));

	await loadGame();
	assert.deepEqual(store.viewSettings.aiHighlight, [0]);
	assert.equal(store.viewSettings.aiPaused, true, "an AI action pauses before the next AI action");
	assert.equal(store.viewSettings.aiAction.a, "tile");

	store.viewSettings.aiPaused = false;
	await loadGame();
	assert.deepEqual(store.viewSettings.aiHighlight, [], "a human move clears the AI glow");
	assert.equal(store.viewSettings.aiAction, null);
	assert.equal(store.viewSettings.aiPaused, false);
});

test("a rules-version reload error shows the server message", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.gameID = 7;
	store.latestUpdate = "1";
	const originalDocument = globalThis.document;
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => {
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	});
	t.mock.method(console, "error", () => {});
	t.mock.method(globalThis, "fetch", async () => ({
		ok: false,
		status: 409,
		json: async () => ({ error: "This game needs a reload.", reload: true }),
	}));

	await loadGame();
	assert.equal(store.gameMessages.errorText, "This game needs a reload.");
});

test("a catch-up response is discarded if replay opens while it is in flight", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.gameID = 7;
	store.latestUpdate = "100";
	store.game = { activeSeat: 0 };
	const originalDocument = globalThis.document;
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => {
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	});
	let release;
	t.mock.method(globalThis, "fetch", async () => ({
		ok: true,
		json: () => new Promise((resolve) => { release = resolve; }),
	}));
	const pending = checkForLatestData();
	await new Promise((resolve) => setImmediate(resolve));
	store.replayIndex = 2;
	release({ gameData: JSON.stringify({ activeSeat: 1 }), latestUpdate: "101" });
	await pending;
	assert.equal(store.latestUpdate, "100");
	assert.equal(store.game.activeSeat, 0);
});

test("a failed catch-up is retried until the newer position arrives", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.gameID = 7;
	store.latestUpdate = "100";
	const originalDocument = globalThis.document;
	globalThis.document = { querySelector: () => null, cookie: "" };
	t.after(() => {
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	});
	t.mock.timers.enable({ apis: ["setTimeout"] });
	t.mock.method(console, "error", () => {});
	let fetches = 0;
	t.mock.method(globalThis, "fetch", async () => {
		fetches++;
		if (fetches === 1) throw new Error("offline");
		return { ok: true, json: async () => ({ gameData: JSON.stringify({ activeSeat: 1 }), latestUpdate: "101" }) };
	});

	await checkForLatestData();
	assert.equal(store.latestUpdate, "100");
	t.mock.timers.tick(2000);
	for (let i = 0; i < 20 && store.latestUpdate !== "101"; i++) await new Promise((resolve) => setImmediate(resolve));
	assert.equal(fetches, 2);
	assert.equal(store.latestUpdate, "101");
});
