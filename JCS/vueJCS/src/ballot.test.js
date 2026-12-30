import assert from "node:assert/strict";
import test from "node:test";
import { allocationActions, ballotActions } from "./ballot.js";
import { lawEffects } from "./lawEffects.js";

test("a ballot plays promised enterprises first and ends the vote", () => {
	const items = [{ owner: 0, ent: { workshop: 1 } }, { owner: 2, ent: { shipyard: 4 } }];
	assert.deepEqual(ballotActions({ dir: "against", cash: 3, partner: null, items, seat: 0 }), [
		{ useVoter: ["against", { ent: { shipyard: 4 } }] }, { useVoter: ["against", { ent: { workshop: 1 } }] }, { cast: { dir: "against", cash: 3 } }, "done",
	]);
});

test("a coalition is asked last and leaves the vote open for the answer", () => {
	assert.deepEqual(ballotActions({ dir: "against", cash: 2, partner: 1, items: [], seat: 0 }), [{ coalition: { to: 1, cash: 2 } }]);
	assert.deepEqual(ballotActions({ dir: "against", cash: 0, partner: 1, items: [], seat: 0 }), ["done"]);
});

test("allocation stops when the Balance is spent and leaves the last office unasked", () => {
	assert.deepEqual(allocationActions([3, 0, 2, 0, 5]), [{ amount: 3 }, { amount: 0 }, { amount: 2 }, { amount: 0 }]);
	assert.deepEqual(allocationActions([3, 0, 2, 0, 0]), [{ amount: 3 }, { amount: 0 }, { amount: 2 }]);
	assert.deepEqual(allocationActions([0, 4]), [{ amount: 0 }]);
});

test("law effects read the card's two outcomes", () => {
	assert.match(lawEffects({ law: 0, policy: 0 }).passed, /buy a workshop.*The policy takes effect: Tax/);
	const famine = Array.from({ length: 25 }, (_, law) => lawEffects({ law, policy: 0 })).find((e) => /Turmoil/.test(e.failed));
	assert.match(famine.passed, /^Enact this policy consequence a second time/);
	assert.match(lawEffects({ law: null }).failed, /stays in power/);
});
