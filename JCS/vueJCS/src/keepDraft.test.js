import assert from "node:assert/strict";
import test from "node:test";
import { question, replayDraft } from "./keepDraft.js";

const legalUpTo = (n) => async (actions) => (actions.length <= n ? { gameData: "{}" } : { error: "no", reload: true });

test("a draft is kept whole when it is still legal, else up to its first illegal choice", async () => {
	const actions = ["a", "b", "c", "d"], steps = [1, 2, 1];
	assert.deepEqual((await replayDraft(actions, steps, legalUpTo(4))).kept, steps);
	assert.deepEqual((await replayDraft(actions, steps, legalUpTo(3))).kept, [1, 2]);
	assert.deepEqual((await replayDraft(actions, steps, legalUpTo(2))).kept, [1], "a form is not cut in half");
	assert.deepEqual(await replayDraft(actions, steps, legalUpTo(0)), { kept: [], data: null });
});

test("a sync error stops the replay and a failed request reaches the caller", async () => {
	assert.equal((await replayDraft(["a"], [1], async () => ({ syncError: true }))).data.syncError, true);
	await assert.rejects(replayDraft(["a"], [1], async () => { throw new Error("offline"); }), /offline/);
});

test("another proposal is another question", () => {
	const view = (manager) => ({ turn: 1, decision: { kind: "firmConsent" }, firm_prop: [{ takeover: { manager } }, 2], ctx: {} });
	assert.equal(question(view(0)), question(view(0)));
	assert.notEqual(question(view(0)), question(view(1)));
});
