import assert from "node:assert/strict";
import test from "node:test";
import { chatTimes, makeMove, replayURL, tf } from "./protocol.js";
import { contextCard, describeOption, endsTurn, historyLabel, optionCard, optionTarget, pickTargets } from "./labels.js";

test("Travel context shows the selected spy's source or destination after one is chosen", () => {
	const context = { card: 5, dest: 18 };
	assert.equal(contextCard({ decision: { kind: "travelStart" }, context: { card: 0, dest: 0 } }), null);
	assert.equal(contextCard({ decision: { kind: "travelStep" }, context }), 5);
	assert.equal(contextCard({ decision: { kind: "travelBand" }, context }), 18);
	assert.equal(contextCard({ decision: { kind: "travelBand" }, context: { card: 5, dest: 0 } }), 0);
	assert.equal(contextCard({ decision: { kind: "travelStep" }, context: { card: 0 } }), 0);
	assert.equal(contextCard({ decision: { kind: "playRoads" }, context: { card: 0 } }), 0);
	assert.equal(contextCard({ decision: { kind: "counterTarget" }, context: { card: 0 } }), null);
	assert.equal(contextCard({ decision: { kind: "counterTarget" }, context: { card: 84 } }), null);
	assert.equal(contextCard({ decision: { kind: "counterSpy" }, context: { card: 0 } }), 0);
});

test("the move payload contains the engine's exact option and the supplied retry ID", () => {
	const option = Object.freeze({ recycle: Object.freeze({ spy: Object.freeze({ card: 0, zone: "patriot" }) }) });
	const payload = makeMove(12, "1796000000000", 1, [option, "done"], "request-1");

	assert.equal(payload.actions[0], option);
	assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
		action: "move", gameID: 12, latestUpdate: "1796000000000", rulesVersion: 1,
		actionID: "request-1", actions: [{ recycle: { spy: { card: 0, zone: "patriot" } } }, "done"],
	});
	assert.deepEqual(makeMove(12, 1, 1, ["done"], "request-2").actions, ["done"]);
});

test("market and nested spy options identify the corresponding card even for ID zero", () => {
	const card = { id: 0, name: "Court card" };
	const view = { market: [[{ card, cost: 0 }]] };
	const option = { purchase: { row: 0, col: 0 } };

	assert.equal(optionCard(option, view), 0);
	assert.equal(describeOption(option, view, null, new Map()), "Buy Court card (0 ₹)");
	assert.equal(optionCard({ recycle: { spy: { card: 0 } } }, view), 0);
	assert.equal(optionCard("done", view), undefined);
});

test("a starting loyalty choice names its printed turn order number", () => {
	const view = { decision: { kind: "setupLoyalty" }, context: { seatNumbers: { britain: 3, afghan: 6 } } };
	assert.equal(describeOption({ loyalty: "britain" }, view, null, new Map()), "Britain · Turn order 3");
	assert.equal(describeOption({ loyalty: "afghan" }, view, null, new Map()), "Afghan · Turn order 6");
	assert.equal(describeOption({ loyalty: "britain" }, { ...view, decision: { kind: "turn" } }, null, new Map()), "Britain");
});

test("chat reads newest-first deltas and legacy absolute timestamps", () => {
	const created = 1_796_000_000;
	const rows = [["user2", 3, "new"], ["user1", 1_796_000_002_000, "legacy"], ["user1", 1, "old"]];
	assert.deepEqual(chatTimes(rows, created * 1000).map(([, stamp]) => stamp),
		[created + 5, created + 2, created + 1]);
});

test("translated messages fill numbered placeholders", () => {
	assert.equal(tf("Nudge {0}", "Ann"), "Nudge Ann");
	assert.equal(tf("Votes: {0}/{1}", 2, 3), "Votes: 2/3");
});

test("replay links keep the requested admin seat when moving between steps", () => {
	assert.equal(replayURL("/PPF/10/replay/0/", 18, 0), "/PPF/10/replay/19/?seat=0");
	assert.equal(replayURL("/PPF/10/replay/0/", 1, null), "/PPF/10/replay/2/");
});

test("options map to the board, card or player they are clicked on", () => {
	const view = { market: [[{ card: { id: 0 }, cost: 0 }]] };
	assert.equal(optionTarget({ purchase: { row: 0, col: 0 } }, view), "card:0");
	assert.equal(optionTarget({ ability: { card: 7, ability: "tax" } }, view), "card:7");
	assert.equal(optionTarget({ connection: 3 }, view), "connection:3");
	assert.equal(optionTarget({ recycle: { army: 2 } }, view), "location:2");
	assert.equal(optionTarget({ attack: { road: 4 } }, view), "connection:4");
	assert.equal(optionTarget({ attack: { tribe: 1 } }, view), "attack:tribe:1");
	assert.equal(optionTarget({ purchasePlayer: 2 }, view), "player:2");
	assert.equal(optionTarget({ amount: 3 }, view), null);
	assert.equal(optionTarget("done", view), null);
});

test("amounts, placement and expansion choices map to what is on screen", () => {
	const market = [[], [null, null, { card: { id: 9 } }]];
	const at = (kind, context) => ({ market, context, decision: { kind } });
	assert.equal(optionTarget({ amount: 1 }, at("campaignCount", { dest: 3 })), "location:3");
	// the engine names this step on context.kind; its decision kind is the generic "consolidate"
	assert.equal(optionTarget({ amount: 1 }, at("consolidate", { kind: "consolidateCount", location: 2 })), "location:2");
	assert.equal(optionTarget({ amount: 1 }, at("giftAmount", { recipient: 4 })), "player:4");
	assert.equal(optionTarget({ amount: 1 }, at("taxAmount", { target: 2 })), "player:2");
	assert.equal(optionTarget({ amount: 1 }, at("taxAmount", { target: 5 + 6 + 2 })), "card:9");
	assert.equal(optionTarget({ amount: 1 }, at("handSalePrice", {})), null);
	assert.equal(optionTarget({ battleGroup: { armies: 1, tribes: 0 } }, at("battleGroup", { location: 1 })), "location:1");
	assert.equal(optionTarget("yes", at("placement", { kind: "placement", source: { army: 4 } })), "location:4");
	assert.equal(optionTarget("no", at("expansionPurchase", { card: 130 })), "card:130");
	assert.equal(optionTarget("done", at("travelBand", { dest: 12 })), "card:12");
});

test("expansion actions target their native cards and map pieces", () => {
	const view = { market: [], locations: [{ name: "Kabul" }], connections: [] };
	assert.equal(optionTarget({ activate: 122 }, view), "card:122");
	assert.equal(optionTarget({ wazir: { card: 151, action: 0 } }, view), "card:151");
	assert.equal(optionTarget({ release: { owner: 1, card: 0 } }, view), "card:0");
	assert.equal(optionTarget({ placeUnit: { spy: { card: 0, zone: "center" } } }, view), "card:0");
	assert.equal(optionTarget({ removeUnit: { army: { empire: "britain", location: 0 } } }, view), "location:0");
	assert.equal(optionTarget({ removeUnit: { road: { empire: "russia", connection: 2 } } }, view), "connection:2");
	assert.equal(describeOption({ removeUnit: { army: { empire: "britain", location: 0 } } }, view, null, new Map()), "Remove a Britain army from Kabul");
});

test("native travel destinations and optional center remain explicit choices", () => {
	const view = { market: [], decision: { kind: "travelBand" }, context: { dest: 12 } };
	assert.equal(optionTarget({ card: 12 }, view), "card:12");
	assert.equal(optionTarget("done", view), "card:12");
	assert.equal(describeOption("done", view, null, new Map()), "Stay in the center");
});

test("shared event decisions keep their specific prompt in history", () => {
	assert.equal(historyLabel({ kind: "eventChoice", contextKind: "confidenceFailure" }), "Discard half your hand");
	assert.equal(historyLabel({ kind: "eventChoice", contextKind: "joinGroup" }), "Choose the full battle group, including units joining here");
});

test("placement confirmation names the piece and its destination", () => {
	const view = { decision: { kind: "consolidate" }, context: { kind: "placement", source: { tribe: 4 } }, locations: [{}, {}, {}, {}, { name: "Kandahar" }] };
	assert.equal(describeOption("yes", view, null, new Map()), "Place a tribe in Kandahar");
});

test("paying the tribes names the full price, counting agreed discounts", () => {
	const view = { decision: { kind: "playPay" }, context: { owed: [0, 3, 2], accepted: [0, 1, 0], resolved: [false, true, false] } };
	assert.equal(describeOption("done", view, null, new Map()), "Pay 3 ₹");
	assert.equal(describeOption("no", view, null, new Map()), "Cancel play");
});

test("a preview says when saving the choice ends the turn", () => {
	const at = (currentPlayer, player, kind, options = []) => ({ currentPlayer, decision: { player, kind }, options });
	const mine = at(0, 0, "turn", ["done"]);
	assert.equal(endsTurn(mine, at(0, 0, "turn")), true);
	assert.equal(endsTurn(mine, at(1, 1, "turn")), true);
	assert.equal(endsTurn(at(0, 0, "cleanupDiscard"), at(0, 0, "cleanupDiscard", [{ card: 1 }])), true);
	assert.equal(endsTurn(mine, at(0, 1, "handSaleCard")), false);
	assert.equal(endsTurn(at(0, 1, "discountResponse"), at(0, 0, "turn")), false);
});

test("one click on a spy or unit answers both the target and the piece", () => {
	const view = {
		market: [], players: [{ loyalty: "russia" }, { loyalty: "afghan" }], decision: { kind: "counterTarget", player: 0 },
		spies: [{ card: 7, patriot: [0, 0], center: [1, 2], prize: [0, 1] }], context: {},
	};
	assert.deepEqual(pickTargets({ card: 7 }, view), [
		{ target: "spy:7:center:1", follow: { removeSpy: { player: 1, zone: "center" } } },
		{ target: "spy:7:prize:1", follow: { removeSpy: { player: 1, zone: "prize" } } },
	]);
	assert.deepEqual(pickTargets({ card: 7 }, { ...view, decision: { kind: "assassinTarget", player: 0 } }), [
		{ target: "spy:7:center:0", follow: { spy: { card: 7, zone: "center" } } },
	]);
	const campaign = (attacks) => ({ ...view, decision: { kind: "campaignDefender", player: 0 }, context: { location: 3, attacks: { afghan: attacks } } });
	assert.deepEqual(pickTargets({ empire: "afghan" }, campaign([{ attack: "army" }, { attack: { road: 2 } }, "done"])), [
		{ target: "army:3:afghan", follow: { attack: "army" } },
		{ target: "road:2:afghan", follow: { attack: { road: 2 } } },
	]);
	// a rank boost has to be paid before the attack, so the click must not attack yet
	assert.deepEqual(pickTargets({ empire: "afghan" }, campaign([{ attack: { tribe: 1 } }, "yes", "done"])), [{ target: "tribe:3:1" }]);
});

test("printed actions, bands and returned pieces are their own targets", () => {
	const view = { market: [], players: [{ loyalty: "russia" }], decision: { kind: "travelBand", player: 0 }, context: { dest: 9 } };
	const target = (option) => pickTargets(option, view).map((pick) => pick.target);
	assert.deepEqual(target({ ability: { card: 4, ability: "tax" } }), ["action:4:tax"]);
	assert.deepEqual(target({ wazir: { card: 151, action: 1 } }), ["action:151:1"]);
	assert.deepEqual(target({ band: "prize" }), ["zone:9:prize"]);
	assert.deepEqual(target("done"), ["zone:9:center"]);
	assert.deepEqual(target({ recycle: { army: 2 } }), ["army:2:russia"]);
	assert.deepEqual(target({ recycle: { tribe: 2 } }), ["tribe:2:0"]);
	assert.deepEqual(target({ removeUnit: { road: { empire: "britain", connection: 5 } } }), ["road:5:britain"]);
	assert.deepEqual(target({ purchasePlayer: 2 }), ["hand:2"]);
	assert.deepEqual(target({ step: 1 }), []);
});
