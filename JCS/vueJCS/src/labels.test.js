import assert from "node:assert/strict";
import test from "node:test";
import { decisionHint, describeOption, historyLabel, rollText, autoText, policyName, targetName, uniqueBy } from "./labels.js";

const names = ["Ann", "Bob", "Cy"];
const who = (seat) => names[seat];
const label = (option, kind) => describeOption(option, who, kind);

test("options read as plain English with real names", () => {
	assert.equal(label({ giveCash: { from: 0, to: 2, amount: 3 } }), "Give £3 to Cy");
	assert.equal(label({ writer: { presidency: 0 } }), "Send a writer to Bombay");
	assert.equal(label({ act: "trade" }), "Operate Trade");
	assert.equal(label({ act: { governor: 2 } }), "Operate as Governor of Bengal");
	assert.equal(label({ tax: { to_company: true } }), "Tax: £2 to the Company");
	assert.equal(label({ cast: { dir: "for", cash: 1 } }), "Vote for with £1");
	assert.equal(label({ law: 0 }), "Calico Acts");
	assert.equal(label({ buyAlly: 6 }), "Buy ally Sikhs");
	assert.equal(label({ giveEnterprise: { from: 0, to: 1, item: { shipyard: 0 } } }), "Give Shipyard Atlas to Bob");
	assert.equal(label({ hire: { from: { owner: 1, from: { office: "shipping" } } } }), "Hire Bob's Manager of Shipping");
});

test("Yes, No and Amount depend on the decision kind", () => {
	assert.equal(label("yes", "tradeDeclare"), "Declare trade");
	assert.equal(label("no", "hireConsent"), "Refuse");
	assert.equal(label({ amount: 2 }, "chairmanAllocate"), "Allocate £2");
	assert.equal(label({ amount: 7 }, "powerSwap"), "Swap Company Shares and Manufacturing");
});

test("history rows use the same wording", () => {
	assert.equal(historyLabel({ kind: "tradeDeclare", choice: "no" }, who), "Skip trade");
});

test("amounts, firm actions and policies name what they do", () => {
	const view = { ctx: { n: 3, list: ["a", "b"] }, decision: { seat: 0 }, ships: [{ fatigued: true }], dial: 13, vote: { law: 0 } };
	assert.equal(describeOption({ amount: 3 }, who, "chairmanAllocate", view), "Allocate £3 to President of Bombay");
	assert.equal(describeOption({ amount: 5 }, who, "tradeSpend", view), "Spend £5 on trade (3 dice)");
	assert.equal(label("done", "firmsAct"), "Finish firm actions");
	assert.match(describeOption({ dissolve: { manager: 0 } }, who, "firmsAct", view), /^Dissolve your firm/);
	assert.match(describeOption({ buyback: { manager: 0, ship: 0 } }, who, "firmsAct", view), /£2 from its London/);
	assert.equal(describeOption({ policy: 0 }, who, "pickPolicy", view), "Turn the dial clockwise to Bonus: Manufacturing");
	assert.equal(policyName(2), "Tax: Social + window tax");
});

test("hints, duplicates and target names", () => {
	assert.equal(decisionHint("shipping", { treasury: [0, 0, 7] }), "Treasury £7 · spend until £2 or less remains");
	assert.equal(decisionHint("vote", {}), "");
	assert.deepEqual(uniqueBy(["a", "b", "a"], (x) => x), ["a", "b"]);
	assert.equal(targetName("Bengal", ["Bengal"]), "Bengal");
	assert.equal(targetName("Bengal", ["Bengal army", "Bengal"]), "Bengal army, Bengal");
	assert.equal(targetName("Bengal", ["Assign"]), "Bengal: Assign");
});

test("dice results and automatic phases read as plain lines", () => {
	assert.equal(rollText({ dice: [5, 3, 2], result: "success" }), "rolled 5, 3, 2: success");
	const auto = { phases: ["revenue", "events"], events: [], vacated: [], balance: 4, standing: 0, cash: [2, 0, -1], vp: [0, 0, 0] };
	assert.equal(autoText(auto, who), "Revenue, Events · Balance +4 · Cash: Ann +2, Cy -1");
});
