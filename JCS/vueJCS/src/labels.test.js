import assert from "node:assert/strict";
import test from "node:test";
import { describeOption, historyLabel } from "./labels.js";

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
