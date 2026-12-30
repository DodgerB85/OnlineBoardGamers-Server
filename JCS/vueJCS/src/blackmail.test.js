import assert from "node:assert/strict";
import test from "node:test";
import { heldBlackmail, momentLabel } from "./blackmail.js";

test("each card has its default pause until its holder chooses, and cards without a pause are never marked", () => {
	const cards = heldBlackmail({ 1: { moments: ["revenue"], default: "revenue" }, 2: { moments: [], default: "" }, 6: { moments: ["family", "events"], default: "events" }, 9: { moments: ["cancel"], default: "cancel" } }, { 6: ["family"] });
	assert.deepEqual(cards.map(({ id, armed, unset }) => [id, armed, unset]), [[1, ["revenue"], false], [2, [], false], [6, ["family"], false], [9, ["cancel"], false]]);
	assert.equal(heldBlackmail({ 9: { moments: ["cancel"], default: "cancel" } }, { 9: [] })[0].unset, true);
});

test("one engine moment reads as the time that card is played", () => {
	assert.equal(momentLabel(1, "revenue"), "At the start of Revenue");
	assert.equal(momentLabel(3, "revenue"), "At the end of Revenue");
	assert.equal(momentLabel(7, "success"), "After a successful Trade roll");
	assert.equal(momentLabel(8, "failure"), "After a failed Deploy roll");
});
