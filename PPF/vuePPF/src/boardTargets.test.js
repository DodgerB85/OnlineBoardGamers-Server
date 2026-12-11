import { test } from "node:test";
import assert from "node:assert/strict";
import { armyAttackKey } from "./boardTargets.js";

test("Campaign highlights only the defending empire's armies in the battle region", () => {
	const context = { location: 3, defender: "afghan" };
	assert.equal(armyAttackKey(3, "afghan", context), "attack:army");
	assert.equal(armyAttackKey(3, "russia", context), null);
	assert.equal(armyAttackKey(2, "afghan", context), null);
	assert.equal(armyAttackKey(3, "afghan", null), null);
});
