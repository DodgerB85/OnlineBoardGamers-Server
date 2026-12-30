import assert from "node:assert/strict";
import test from "node:test";
import { amountOffice, historyTargets, optionAmount, optionTarget } from "./labels.js";

test("options map to the board or card element the player clicks", () => {
	const cases = [
		[{ fitShip: { owner: 1, zone: 2 } }, "zone:2"],
		[{ leaseShip: 1 }, "zone:1"],
		[{ buyAlly: 4 }, "ally:4"],
		[{ useVoter: ["for", { ent: { workshop: 2 } }] }, "ent:workshop:2"],
		[{ useVoter: ["against", { ent: { prestige: 22 } }] }, "london:22"],
		[{ return: { ent: { shipyard: 3 } } }, "ent:shipyard:3"],
		[{ return: { prize: 1 } }, "prize:1"],
		[{ return: "share" }, null],
		[{ hire: { from: { owner: 0, from: { office: { president: 1 } } } } }, "office:5"],
		[{ hire: { from: { owner: 0, from: { writer: 2 } } } }, "writers:2"],
		[{ hire: { from: { owner: 0, from: { officer: 1 } } } }, "army:1"],
		[{ hire: { from: { owner: 0, from: "training" } } }, null],
		[{ move: { piece: { writer: 0 }, from: 0, to: 2 } }, "writers:2"],
		[{ move: { piece: "companyShip", from: 0, to: 2 } }, "zone:2"],
		[{ move: { piece: "regiment", from: 0, to: 1 } }, "army:1"],
		[{ exhaust: { officer: 2 } }, "seat:2"],
		[{ exhaust: "regiment" }, null],
		[{ shareSlot: 3 }, "exchange:3"],
		[{ merge: { with: 3 } }, "firm:3"],
		[{ takeover: { manager: 1 } }, "firm:1"],
		[{ place: { owner: 1, order: 7 } }, "order:7"],
		[{ buyFavor: { favor: { allocate: { office: { president: 1 }, amount: 2 } }, cubes: 1 } }, "office:5"],
		[{ buyFavor: { favor: { allocate: { office: "trade", amount: 2 } }, cubes: 1 } }, "office:1"],
		[{ buyFavor: { favor: { takePrestige: 22 }, cubes: 5 } }, "london:22"],
		[{ buyFavor: { favor: "consent", cubes: 2 } }, null],
		[{ play: 250 }, "london:250"],
		[{ takeCard: 252 }, "london:252"],
	];
	const dial = { dial: 13, vote: { law: 0 } }; // Calico Acts: clockwise from space 13 stops on Bonus: Manufacturing
	assert.equal(optionTarget({ policy: 0 }, dial), "dial:4");
	assert.equal(optionTarget({ policy: 0 }), null);
	assert.equal(optionTarget({ amount: 2 }, { defence_ask: { order: true } }), "region:2");
	assert.equal(optionTarget({ exhaust: "regiment" }, { phase: "operation", ctx: { i: 5 } }), "army:1");
	const at = (kind, extra = {}) => ({ decision: { kind }, ...extra });
	const amounts = (n) => ({ options: Array.from({ length: n }, (_, i) => ({ amount: i })) });
	assert.equal(optionTarget("takeDebt"), "debt:1");
	assert.equal(optionTarget({ amount: 2 }, at("chairmanDebt")), "debt:2");
	assert.equal(optionTarget({ amount: 0 }, at("chairmanDebt")), "debt:0");
	assert.equal(optionTarget({ amount: 3 }, at("chairmanAllocate", { ctx: { n: 2 }, ...amounts(6) })), "chip:3");
	assert.equal(optionTarget({ amount: 3 }, at("envoy", amounts(4))), "chip:3");
	assert.equal(optionTarget({ amount: 3 }, at("envoy", amounts(9))), "spend:1");
	const operating = (i) => at("tradeSpend", { phase: "operation", ctx: { i }, ...amounts(9) });
	assert.equal(optionTarget({ amount: 3 }, operating(4)), "spend:4");
	assert.equal(optionTarget({ amount: 3 }, operating(5)), "spend:5");
	assert.equal(optionTarget({ amount: 3 }, operating(6)), "spend:6");
	assert.equal(optionTarget({ amount: 2 }, at("tradeSpend", { phase: "operation", ctx: { i: 4 }, ...amounts(4) })), "chip:2");
	assert.equal(optionTarget({ amount: 3 }, at("governSpend", amounts(9))), "spend:7");
	assert.equal(optionTarget({ amount: 3 }, at("firmDividend", amounts(4))), null);
	assert.equal(optionTarget({ select: 2 }, at("fillOrder")), "seat:2"); // a player's board, not a law
	assert.equal(optionTarget({ select: 255 }, at("fillOrder")), null); // the Company: a button
	assert.equal(optionTarget({ select: 2 }, at("oldIdeas")), "law:2");
	assert.equal(optionTarget({ amount: 31 }, at("blackmailWindow")), "region:3"); // elephant spot: the region, then which way
	assert.equal(optionTarget({ amount: 2 }, at("blackmailWindow")), null); // power swap: no place on the board
	for (const [option, key] of cases) assert.equal(optionTarget(option), key, JSON.stringify(option));
});

test("history rows map choices to their board or player target", () => {
	assert.deepEqual(historyTargets({ kind: "buildShip", seat: 0, choice: { region: 1 } }), ["region:1"]);
	assert.deepEqual(historyTargets({ kind: "play", seat: 1, choice: { play: 3 } }), ["london:3"]);
	assert.deepEqual(historyTargets({ kind: "tax", seat: 2, choice: "done" }), ["seat:2"]);
	assert.deepEqual(historyTargets({ kind: "start", seat: null }), []);
});

test("Crown favors stay on their law, office, dial and operating army", () => {
	const favor = (favor) => ({ buyFavor: { favor, cubes: 1 } });
	const view = { decision: { kind: "crownFavor" }, phase: "operation", ctx: { i: 5, offer: { step: { decision: "envoy" } } } };
	view.options = [1, 3, 5, 7, 9, 11, 13].map((amount) => favor({ choose: { amount } }));
	assert.equal(amountOffice(view), 1);
	assert.equal(optionAmount(view.options[2]), 5);
	assert.equal(optionTarget(view.options[2], view), "spend:1");
	assert.equal(optionTarget(favor({ choose: { select: 9 } }), view), "law:9");
	assert.equal(optionTarget(favor({ govern: "tax" }), view), "office:7");
	assert.equal(optionTarget(favor({ exchange: { ready: ["regiment"], exhaust: [{ officer: 0 }] } }), view), "army:1");
	const defence = { decision: { kind: "defenceChoice" }, defence_ask: { army: 2, need: 2 } };
	assert.equal(optionTarget({ exhaust: { officer: 0 } }, defence), "army:2");
	assert.equal(optionTarget({ exhaust: "regiment" }, defence), "army:2");
	assert.equal(optionTarget({ exhaust: { ally: 3 } }, defence), "ally:3");
});
