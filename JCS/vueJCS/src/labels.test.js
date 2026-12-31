import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setupGives, aiCardText, chipsFor, exchangeName, prizeName, optionTarget, decisionHint, failedStepText, decisionTitle, describeOption, pickQuestion, shortOption, historyLabel, lawName, noteText, withoutEmptyPhases, resultRows, rollText, autoText, policyName, targetName, uniqueBy } from "./labels.js";

const names = ["Ann", "Bob", "Cy"];
const who = (seat) => names[seat];
const label = (option, kind) => describeOption(option, who, kind);

test("share transfers distinguish firm shares and new Company shares", () => {
	assert.equal(label({ giveShare: { from: 0, to: 1 } }), "Give a Company share to Bob");
	assert.equal(label({ giveImmatureShare: { from: 0, to: 1 } }), "Give a new Company share to Bob (cannot invest this turn)");
	assert.equal(label({ giveFirmShare: { from: 0, to: 1, manager: 2 } }), "Give a share in Cy's firm to Bob");
	assert.equal(label({ crownTrade: { seat: 0, trade: "takeImmatureShare", cubes: -2 } }), "Take a new Company share from the Crown for 2 promise cubes (cannot invest this turn)");
});

test("revealed firm plans, their clash and a failed step read as sentences", () => {
	const form = { formFirm: { with: { workshop: 2 } } }, takeover = { takeover: { manager: 0 } };
	const row = historyLabel({ kind: "firmsAct", seat: 0, choice: { firmPlans: [[0, []], [1, [takeover, { seat: 1 }]], [2, [form]]] }, before: {} }, who);
	assert.match(row, /^Firm investments revealed: Ann: nothing · Bob: .*Ann.* · Cy: /);
	assert.doesNotMatch(row, /object|undefined|formFirm/);
	const view = { ctx: {}, decision: { kind: "firmClash", seat: 0 }, firm_round: { clash: [[1, takeover], [2, takeover]] } };
	assert.match(describeOption({ seat: 2 }, who, "firmClash", view), /^Cy first: .*Ann/);
	assert.equal(shortOption({ seat: 2 }, who, "firmClash", view).text, "Cy: Hostile takeover");
	assert.match(decisionHint("firmClash", view, [], who), /^Both concern Ann's firm/);
	assert.equal(optionTarget({ seat: 2 }, view), null);
	assert.equal(failedStepText({ seat: 0, action: form, winner: null }, who, {}, 0).split(":")[1], " Start your own firm");
	assert.match(noteText({ note: "firmStepFailed", seat: 1, action: takeover, winner: 2 }, who), /^Bob could not: .*Ann.* \(Cy went first\)$/);
});

test("another manager's sealed strategy history does not invent a zone or bid", () => {
	assert.equal(historyLabel({ kind: "firmStrategy", seat: 1, choice: "strategy" }, who), "Bob committed a sealed firm strategy");
});

test("upkeep nobody can pay says the piece is given up", () => {
	assert.match(decisionHint("upkeepPay", { decision: { seat: 0 }, players: [{ cash: 0 }], options: [{ return: { prize: 3 } }] }, [], who), /cannot pay upkeep.*give up its piece/);
});

test("an extra Crown ally warns that another President can refuse it", () => {
	const view = { crown: 2, decision: { seat: 0 }, options: [{ buyFavor: { favor: { anotherAlly: 0 }, cubes: 2 } }, "done"], offices: Array(7).fill({ holder: 1 }) };
	assert.match(decisionHint("crownFavor", view, [], who), /Bob must agree as President.*not returned/);
	view.offices = Array(7).fill({ holder: 0 });
	assert.doesNotMatch(decisionHint("crownFavor", view, [], who), /must agree/);
});

test("Results add up one kind of money, group attrition and shorten the Crown's choices", () => {
	const rows = resultRows([{ note: "cash", why: "tax", cash: [-3, 0, 0] }, { note: "cash", why: "tax", cash: [-1, -3, 0] }, { note: "phase", phase: "upkeep" }, { note: "phase", phase: "retire" },
		{ note: "attrition", offices: [{ office: 0, seat: 1, result: "retired" }, { office: 2, seat: 0, result: "tired" }, { office: 3, seat: 0, result: "stays" }] },
		{ note: "crownDecision", kind: "retire", seat: 2, action: { retire: { prize: 0, from: "pensioner" } } }], who);
	assert.deepEqual(rows.map(({ phase, lines }) => [phase, ...lines.map(({ text }) => text)]), [
		["", "Tax: Ann −£4 · Bob −£3"],
		["Retire", "Retired: Bob Chairman", "Tired: Ann Manager of Shipping", "Cy: Retire to the £2 prize"],
	]);
});

test("merger planning and consent disclose the binding share returns", () => {
	const view = { ctx: {}, decision: { kind: "mergeDrop", seat: 0 }, firm_prop: [{ merge: { with: 1 } }, 0],
		firms: [{ value: 1, shares: [0, 0, 0, 2, 2, 2] }, { value: 2, shares: [1, 1, 1, 2, 2, 2] }], merge_returns: [2] };
	assert.equal(describeOption({ seat: 2 }, who, "mergeDrop", view), "Propose returning one of Cy's firm shares");
	assert.equal(describeOption("done", who, "mergeDrop", view), "Cancel merger");
	assert.match(decisionHint("mergeDrop", view, [], who), /next share \(1 left\)/);
	assert.match(decisionHint("mergeDrop", view, [], who), /Shares to return: Cy: 1/);
	view.decision.kind = "firmConsent";
	view.merge_returns = [2, 2];
	assert.match(decisionHint("firmConsent", view, [], who), /Shares to return: Cy: 2/);
	assert.match(decisionHint("firmConsent", view, [], who), /Bob's firm has the highest value, so Bob manages the merged firm/);
	assert.match(historyLabel({ kind: "firmConsent", seat: 2, choice: "yes", before: view }, who), /Shares to return: Cy: 2/);
});

test("options read as plain English with real names", () => {
	assert.equal(label({ giveCash: { from: 0, to: 2, amount: 3 } }), "Give £3 to Cy");
	assert.equal(label({ writer: { presidency: 0 } }), "Send a writer to Bombay");
	assert.equal(label({ act: "trade" }), "Operate Trade");
	assert.equal(label({ act: { governor: 2 } }), "Operate as Governor of Bengal");
	assert.equal(label({ tax: { to_company: true } }), "Tax: £2 to the Company");
	assert.equal(label({ cast: { dir: "for", cash: 1 } }), "Cast £1 for the law");
	assert.equal(label({ law: 0 }), "Calico Acts");
	assert.equal(label({ buyAlly: 6 }), "Buy ally Sikhs");
	assert.equal(label({ giveEnterprise: { from: 0, to: 1, item: { shipyard: 0 } } }), "Give Shipyard Atlas to Bob");
	assert.equal(label({ hire: { from: { owner: 1, from: { office: "shipping" } } } }), "Hire Bob's Manager of Shipping");
});

test("2-player transfers name the promise cubes they move", () => {
	assert.equal(label({ giveCubes: { from: 0, to: 1, amount: 1 } }), "Give 1 promise cube to Bob");
	assert.equal(label({ giveButton: { from: 1, to: 0 } }), "Give the Player Button to Ann");
	assert.equal(label({ crownTrade: { seat: 0, trade: { give: { shipyard: 0 } }, cubes: 2 } }), "Give Shipyard Atlas to the Crown for 2 promise cubes");
	assert.equal(label({ crownTrade: { seat: 0, trade: { take: { workshop: 3 } }, cubes: -6 } }), "Take Workshop from the Crown for 6 promise cubes");
	assert.equal(label({ crownTrade: { seat: 0, trade: { removePromise: { guarantor: 1, kind: 1 } }, cubes: 2 } }), "Remove Bob's promise (take my London card) from the game for 2 promise cubes");
	assert.equal(label({ crownTrade: { seat: 0, trade: "giveShare", cubes: 2 } }), "Give a Company share to the Crown for 2 promise cubes");
	assert.equal(label({ crownTrade: { seat: 0, trade: "giveShare", cubes: -3 } }), "Pay 3 promise cubes to give the Crown a Company share");
});

test("Crown Handbook favors say what the promise cubes buy", () => {
	assert.equal(label({ buyFavor: { favor: "takeCash", cubes: 2 } }), "Take £1 from the Crown for 2 promise cubes");
	assert.equal(label({ buyFavor: { favor: { allocate: { office: { president: 1 }, amount: 3 } }, cubes: 1 } }), "Have the Crown allocate £3 to the President of Madras for 1 promise cube");
	assert.equal(label({ buyFavor: { favor: "support", cubes: 2 } }), "Have 2 Crown shares support you as Chairman for 2 promise cubes");
	assert.equal(label({ buyFavor: { favor: { govern: "ships" }, cubes: 2 } }), "Have the Crown choose a Company ship for every Company region for 2 promise cubes");
	assert.equal(label({ buyFavor: { favor: { companyShips: 0 }, cubes: 1 } }), "Have the Crown buy no Company ships for 1 promise cube");
	assert.equal(decisionTitle("crownFavor", { ctx: { office: "chairman" } }), "Hiring the Chairman: buy a favor from the Crown?");
	assert.equal(label("done", "crownFavor"), "Buy nothing more");
	assert.equal(label("skipFavors", "crownFavor"), "Buy no favors for the rest of this phase");
	const title = (view) => decisionTitle("crownFavor", { decision: { seat: 0 }, ctx: {}, ...view }, who);
	assert.equal(title({ firm_prop: [{ takeover: { manager: 1 } }, 0] }).endsWith(". Buy the Crown's consent?"), true);
	assert.match(title({ ctx: { office: "shipping", cand: { owner: 0, from: { writer: 0 } } } }), /wants to hire their writer in Bombay as Manager of Shipping\. Buy the Crown's consent\?/);
	assert.match(title({ ctx: { offer: { step: { decision: "debtConsent" } } } }), /Company Debt advance\. Buy the Crown's consent\?/);
});

test("a choice bought for the Crown reads and is clicked like the choice itself", () => {
	const before = (decision) => ({ ctx: { offer: { step: { decision } }, k: 1 }, decision: { kind: "crownFavor" } });
	const bought = (favor, cubes, decision) => describeOption({ buyFavor: { favor, cubes } }, who, "crownFavor", before(decision));
	assert.equal(decisionTitle("crownFavor", before("shipping")), "Buy a favor before the Crown decides: Manage shipping");
	assert.equal(decisionTitle("crownFavor", before("militaryMove")), "Buy a favor before the Crown makes transfer 2 of 2");
	assert.equal(bought({ choose: { amount: 5 } }, 2, "envoy"), "Have the Crown choose “Spend £5 on the envoy (5 dice)” for 2 promise cubes");
	assert.equal(bought({ choose: "done" }, 0, "envoy"), "Have the Crown send no more Special Envoys for free");
	const officer = (seat, from) => ({ move: { piece: { officer: seat }, from, to: 1 } });
	assert.equal(bought({ prevent: officer(1, 0) }, 1, "militaryMove"), "Stop the Crown from choosing “Move Bob's officer from the Bombay army to the Madras army” for 1 promise cube");
	const options = [{ prevent: officer(1, 0) }, { choose: officer(0, 2) }].map((favor) => ({ buyFavor: { favor, cubes: 1 } }));
	assert.deepEqual(options.map((option) => optionTarget(option, before("militaryMove"))), ["army:1", "army:1"]);
	assert.deepEqual(chipsFor(options, who, "crownFavor", before("militaryMove")).map((chip) => chip.text), ["Stop: Bob's officer from Bombay · 1 cube", "Ann's officer from Bengal · 1 cube"]);
	assert.equal(pickQuestion(options, who, "crownFavor", before("militaryMove")), "Move what to the Madras army?");
	assert.equal(optionTarget({ buyFavor: { favor: { sendShip: 3 }, cubes: 1 } }), "zone:3");
	const pounds = [1, 2].map((amount) => ({ buyFavor: { favor: { allocate: { office: "trade", amount } }, cubes: 1 } }));
	assert.deepEqual(chipsFor(pounds, who, "crownFavor", {}).map((chip) => chip.text), ["£1 · 1 cube", "£2 · 1 cube"]);
	assert.equal(pickQuestion(pounds, who, "crownFavor", {}), null);
});

test("favors before the Crown's Presidency and Parliament decisions name and point at what it does instead", () => {
	const before = (decision) => ({ phase: "operation", ctx: { i: 5, target: 6, offer: { step: { decision } } }, decision: { kind: "crownFavor", seat: 0 },
		armies: [{}, { commander: 0 }, {}], regions: Array.from({ length: 8 }, () => ({ ctrl: 1 })), dial: 0, vote: { law: 0, policy: 5 } });
	const title = (decision) => decisionTitle("crownFavor", before(decision), who);
	assert.equal(title("administer"), "Buy a favor before the Crown decides: Governor of Mysore: administer");
	assert.equal(title("deployExhaust"), "Buy a favor before the Crown rolls to deploy into Mysore");
	assert.equal(decisionTitle("crownFavor", { ...before("allyApprove"), ctx: { ...before("allyApprove").ctx, target: 1 } }, who), "Ann wants to buy the ally Arcot for £4. Buy the Crown's consent?");
	const label = (favor, decision) => describeOption({ buyFavor: { favor, cubes: 2 } }, who, "crownFavor", before(decision));
	assert.equal(label({ choose: "done" }, "administer"), "Have the Crown take no Administer action for 2 promise cubes");
	assert.equal(label({ choose: { policy: 0 } }, "newPm"), "Have the Crown choose “Turn the dial clockwise to Power: Social” for 2 promise cubes");
	assert.equal(label({ exchange: { ready: [{ ally: 5 }], exhaust: [{ officer: 1 }, "regiment", "regiment"] } }, "deployExhaust"),
		"Have the Crown exhaust Bob's officer and 2 regiments instead of ally Rajput Prince for 2 promise cubes");
	const target = (favor, decision) => optionTarget({ buyFavor: { favor, cubes: 2 } }, before(decision));
	assert.equal(target({ choose: "regiment" }, "administerChoose"), "army:1");
	assert.equal(target({ anotherAlly: 1 }, "allyBuy"), "ally:1");
	assert.equal(target({ choose: "done" }, "envoy"), null);
	assert.equal(target({ choose: { amount: 5 } }, "envoy"), "chip:5");
	assert.equal(target({ choose: { select: 0 } }, "chooseLaw"), "law:0");
	assert.equal(target({ choose: { policy: 0 } }, "newPm"), "dial:6");
});

test("Crown favor notes say who gained or paid cubes, and why", () => {
	const who = (seat) => ["Ann", "Bob"][seat];
	assert.equal(noteText({ note: "favor", favor: "fitCrownShip", seat: 1, cubes: 1 }, who), "Bob gains 1 promise cube from the Crown for fitting a Crown ship");
	assert.equal(noteText({ note: "returned", seat: 0, item: "share" }, who), "Ann cannot pay and loses a Company share");
	assert.deepEqual(withoutEmptyPhases([{ note: "phase", phase: "retire" }, { note: "phase", phase: "family" }, { note: "storm" }]).map((n) => n.phase ?? n.note), ["family", "storm"]);
	assert.equal(noteText({ note: "favor", favor: "privateFirm", seat: 0, cubes: -3 }, who), "Ann pays 3 promise cubes to the Crown for forming a private firm");
	assert.equal(noteText({ note: "favor", favor: "upkeepWriters", seat: 0, cubes: 1 }, who),
		"Ann gains 1 promise cube from the Crown for a writer in a Crown Presidency with no writer returning from an order");
	assert.equal(noteText({ note: "favor", favor: "newFavor", seat: 1, cubes: -2 }, who), "Bob pays 2 promise cubes to the Crown for New Favor");
	assert.equal(noteText({ note: "favor", seat: 0, cubes: 1 }, who), "Ann gains 1 promise cube from the Crown for Favor");
	const crownNote = (kind, action) => noteText({ note: "crownDecision", kind, seat: 1, action }, (seat) => seat === 1 ? "The Crown" : "Ann");
	assert.equal(crownNote("retire", { retire: { prize: 1, from: "pensioner", letters: false } }), "The Crown chose: Retire to the £4 prize from the Pensioners (pay £4, gain 2 VP, upkeep £1)");
	assert.equal(crownNote("prestige", { takeCard: 21 }), "The Crown chose: Take Tax Collectors");
	assert.equal(crownNote("prestige", "takeBlackmail"), "The Crown took a blackmail card");
	assert.equal(crownNote("chairmanAllocate", { office: 4, amount: 3 }), "The Crown allocated £3 to President of Bombay");
	assert.equal(crownNote("pickPolicy", { policy: 0 }), "The Crown moved the policy to Tax: Company Shares");
});

test("the Crown's own transfers read like a player's", () => {
	const note = { note: "transfer", choice: { move: { piece: { writer: 2 }, from: 1, to: 0 } } };
	const who = (seat) => ["Ann", "Bob", "The Crown"][seat];
	assert.equal(noteText(note, who), "The Crown chose: Move The Crown's writer from Madras to Bombay");
});

test("the AI card says in words how the Crown breaks ties", () => {
	const text = aiCardText({ presidencies: [2, 0, 1], regions: [0, 1], clockwise: false, splay: 2 });
	assert.deepEqual(text.split("\n").slice(1), ["Presidency: Bengal, Bombay, Madras", "Region: Punjab, Delhi", "Direction: counter-clockwise", "One of three cards: the right one"]);
});

test("Yes, No and Amount depend on the decision kind", () => {
	assert.equal(label("yes", "tradeDeclare"), "Declare trade");
	assert.equal(label("no", "hireConsent"), "Refuse");
	assert.equal(label({ amount: 2 }, "chairmanAllocate"), "Allocate £2");
	assert.equal(label({ amount: 7 }, "powerSwap"), "Swap Company Shares and Manufacturing");
});

test("history rows use the same wording", () => {
	assert.equal(historyLabel({ kind: "tradeDeclare", choice: "no", seat: 1 }, who), "Bob skipped trade");
});

test("amounts, firm actions and policies name what they do", () => {
	const view = { ctx: { n: 3, list: ["a", "b"] }, decision: { seat: 0 }, ships: [{ fatigued: true }], dial: 13, vote: { law: 0 } };
	assert.equal(describeOption({ amount: 3 }, who, "chairmanAllocate", view), "Allocate £3 to President of Madras");
	assert.equal(describeOption({ amount: 3 }, who, "chairmanAllocate", { ...view, ctx: { n: 0, office: { president: 0 } } }), "Allocate £3 to President of Bombay");
	assert.equal(describeOption({ amount: 5 }, who, "tradeSpend", view), "Spend £5 on trade (3 dice)");
	assert.equal(label("done", "firmsAct"), "Finish firm actions");
	assert.match(describeOption({ dissolve: { manager: 0 } }, who, "firmsAct", view), /^Dissolve your firm/);
	assert.match(describeOption({ buyback: { manager: 0, ship: 0 } }, who, "firmsAct", view), /£2 from its London/);
	assert.equal(describeOption({ policy: 0 }, who, "pickPolicy", view), "Turn the dial clockwise to Bonus: Manufacturing");
	assert.equal(policyName(2), "Tax: Social + window tax");
});

test("hints, duplicates and target names", () => {
	assert.equal(decisionHint("shipping", { treasury: [0, 0, 7] }), "Click a highlighted sea zone · treasury £7, spend until £2 or less remains");
	assert.match(decisionHint("vote", {}), /^Vote For or Against/);
	assert.match(decisionHint("chairmanPick", {}, ["seat:1"]), /highlighted player board/);
	assert.match(decisionHint("unknownKind", {}, ["region:1"]), /highlighted place on the map/);
	assert.deepEqual(uniqueBy(["a", "b", "a"], (x) => x), ["a", "b"]);
	assert.equal(targetName("Bengal", ["Bengal"]), "Bengal");
	assert.equal(targetName("Bengal", ["Bengal army", "Bengal"]), "Bengal army, Bengal");
	assert.equal(targetName("Bengal", ["Assign"]), "Bengal: Assign");
});

test("dice results and automatic phases read as plain lines", () => {
	assert.equal(rollText({ dice: [5, 3, 2], result: "success", what: "trade" }), "Trade: success (a 1 or 2 succeeds)");
	assert.equal(rollText({ dice: [5, 3, 2], result: "success", what: "deploy" }, true), "War (Deploy): rolled 5, 3, 2 — success (a 1 or 2 succeeds)");
	const auto = { phases: ["revenue", "events"], events: [], vacated: [], balance: 4, standing: 0, cash: [2, 0, -1], vp: [0, 0, 0] };
	assert.equal(autoText(auto, who), "Revenue, Events · Balance +4 · Cash: Ann +2, Cy -1");
});

test("results say who gained, lost or left what", () => {
	const text = (note) => noteText(note, who);
	assert.equal(text({ note: "cash", why: "bonuses", cash: [2, 0, -1] }), "Bonuses: Ann +£2, Cy −£1");
	assert.equal(text({ note: "attrition", offices: [{ office: 0, seat: 0, die: 6, plus: 1, result: "retired" }, { office: 1, seat: 1, die: 2, plus: 0, result: "stays" }] }), "Attrition: Ann, Chairman retires (6+1)");
	assert.equal(text({ note: "elected", seat: 1, votes: [0, 3, 1] }), "Bob is elected Chairman (Bob 3, Cy 1)");
	assert.equal(text({ note: "event", event: "crisis", region: 2, closed: [], opened: [], lost: [2], towers: [] }), "Crisis (Bengal): the Company loses Bengal");
	assert.match(text({ note: "trade", presidency: 0, orders: [0], value: 5 }), /£5 to the Company \(\w+\)/);
});

test("every setup card says what it gives", () => {
	for (let id = 0; id < 54; id += 1) assert.ok(!/undefined|NaN/.test(setupGives(id)) && setupGives(id), String(id));
	assert.equal(setupGives(0), "Chairman · 1 share · £1");
});

test("the optional extra writer is not mistaken for a law's extra action", () => {
	const view = (law, j) => ({ passed: [law], ctx: { j }, decision: { kind: "familyExtra", seat: 0 } });
	const granting = [...Array(20).keys()].filter((law) => /^Granted by/.test(decisionHint("familyExtra", view(law, 3))));
	assert.ok(granting.length);
	for (const law of granting) assert.match(decisionHint("familyExtra", view(law, 1)), /additional writer/);
});

test("decisions name the office, army or presidency they are for", () => {
	const hiring = { ctx: { office: "china", i: 0 }, phase: "hiring" };
	assert.equal(decisionTitle("hire", hiring), "Hire the Superintendent of Trade in China");
	assert.equal(describeOption({ hire: { from: { owner: 1, from: { office: { president: 0 } } } } }, who, "hire", hiring),
		"Hire Bob's President of Bombay as Superintendent of Trade in China");
	const military = { ctx: { office: "military", i: 0 }, phase: "hiring" };
	assert.equal(decisionTitle("hire", military), "Appoint to Military Affairs");
	assert.equal(describeOption({ hire: { from: { owner: 1, from: { writer: 0 } } } }, who, "hire", military), "Hire Bob's writer in Bombay as head of Military Affairs");
	assert.match(decisionHint("hire", hiring), /Chosen by: Chairman · Candidates: writers\.$/);
	assert.match(decisionHint("hire", { ctx: { office: { governor: 1 } } }), /Chosen by: Its President · Candidates: writers and officers in this Presidency\.$/);
	const deploy = { phase: "operation", ctx: { i: 5, office: null } };
	assert.equal(decisionTitle("deployTarget", deploy), "Commander of the Madras Army: choose a region to deploy into");
	assert.equal(decisionTitle("presOrder", deploy), "Madras Presidency: choose what to do");
	assert.equal(decisionTitle("deployTarget", { phase: "operation", ctx: { i: 1 } }), "Deploy to a region");
	assert.equal(decisionTitle("presOrder"), "Presidency: choose what to do");
});

test("envoy, votes, ship fitting and defence read from the position", () => {
	assert.equal(label({ amount: 3 }, "envoy"), "Spend £3 on the envoy (3 dice)");
	assert.equal(label({ cast: { dir: "against", cash: 2 } }), "Cast £2 against the law");
	const franchise = { passed: [23], vote: { law: 23 } }; // Masses Demand Franchise: votes cost £2
	assert.equal(describeOption({ cast: { dir: "for", cash: 3 } }, who, "vote", franchise), "Cast 3 votes (£6) for the law");
	assert.equal(describeOption({ cast: { dir: "for", cash: 1 } }, who, "vote", { passed: [], vote: { law: null } }), "Cast £1 for Deregulation");
	const fit = { firmShip: { owner: 0, manager: 0 } };
	assert.match(describeOption(fit, who, "firmsAct", { passed: [] }), /£3 from its London/);
	assert.match(describeOption(fit, who, "firmsAct", { passed: [8] }), /£2 from its London/);
	assert.equal(label("yes", "royalProtection"), "Discard the law: no loans, expenses cancelled");
	assert.equal(label({ seat: 1 }, "chairmanSupport"), "Support Bob for Chairman");
	const armies = [{ commander: 2 }, { commander: null }, { commander: null }];
	const defence = { defence_ask: { seat: 2, order: false }, ally_active: [0, 0, 0, 0, 0, 1, 1], armies, decision: { seat: 2 } };
	assert.equal(describeOption({ amount: 2 }, who, "defenceChoice", defence), "Exhaust ally Sikhs");
	assert.equal(describeOption({ amount: 0 }, who, "defenceChoice", defence), "Exhaust no ally");
	assert.equal(describeOption({ amount: 3 }, who, "defenceChoice", { ...defence, defence_ask: { seat: 2, order: true } }), "Defend Bombay first");
	assert.equal(decisionTitle("defenceChoice", { ...defence, defence_ask: { seat: 2, order: false, region: 3, need: 5 } }, who),
		"Bombay is attacked with strength 5: choose which allies the Commander exhausts");
});

test("every engine decision Kind has a hint", () => {
	const source = readFileSync(new URL("../../engine/src/action.rs", import.meta.url), "utf8");
	const body = source.match(/pub enum Kind \{([^}]*)\}/)[1].replace(/\/\/.*$/gm, "");
	const kinds = [...body.matchAll(/^\s*([A-Z]\w*)\s*,/gm)].map(([, name]) => name[0].toLowerCase() + name.slice(1));
	assert.ok(kinds.length > 70);
	for (const kind of kinds) assert.notEqual(decisionHint(kind, { treasury: [0, 0, 0], balance: 0 }, []), "Choose with the buttons.", kind);
});

test("hints name the real button labels", () => {
	const who = (seat) => "P" + seat;
	for (const kind of ["voteMore", "deregCall", "hireConsent", "coalitionConsent", "firmMerge", "chinaTrade", "royalProtection"]) {
		const hint = decisionHint(kind, {}, [], who);
		assert.ok(hint.includes(shortOption("yes", who, kind).text) && hint.includes(shortOption("no", who, kind).text), kind + ": " + hint);
		assert.ok(!/\bYes\b|\bNo\b|\{/.test(hint), hint);
	}
	assert.match(decisionHint("envoy", { treasury: [0, 4, 0] }, [], who), /Spend nothing/);
});

test("the consent prompts say who asks, what and the price", () => {
	const who = (seat) => "P" + seat;
	const firm = { firm_prop: [{ merge: { with: 1 } }, 2], decision: { seat: 0 }, phase: "firms", ctx: {} };
	assert.match(decisionTitle("firmConsent", firm, who), /P2 proposes: Merge their firm with P1/);
	const ally = { phase: "operation", ctx: { i: 4, target: 1 }, armies: [{}, { commander: 3 }, {}], decision: { seat: 0 } };
	assert.match(decisionTitle("allyApprove", ally, who), /Bombay: let P3 buy the ally Arcot for £4/);
	assert.match(decisionHint("militaryAssign", { training: [1] }, [], who), /P1's new officer/);
});

test("the extra family action names the law and the action", () => {
	const view = { passed: [Array.from({ length: 60 }, (_, i) => i).find((i) => lawName(i) === "Calico Acts")], decision: { seat: 0 } };
	assert.match(decisionTitle("familyExtra", view), /Calico Acts: take an extra family action/);
	assert.equal(describeOption("yes", String, "familyExtra", view), "Take it: buy a workshop for £5");
});

test("deploy: the Roll button and hint say how many dice and why Roll may be missing", () => {
	const view = (force) => ({ deploy: { force, strength: 2 }, treasury: [0, 0, 0] });
	assert.equal(describeOption("roll", String, "deployExhaust", view(5)), "Roll 3 dice");
	assert.match(decisionHint("deployExhaust", view(5), []), /Roll throws 3 dice/);
	assert.match(decisionHint("deployExhaust", view(2), []), /Nothing is left to exhaust/);
});

test("a clicked target with several follow-ups asks once and offers short chips", () => {
	const hire = (owner) => ({ hire: { from: { owner, from: { writer: 0 } } } });
	const view = { ctx: { office: "china" }, decision: { seat: 0 } };
	const options = [hire(1), hire(2)];
	assert.equal(pickQuestion(options, who, "hire", view), "Hire whose writer as Superintendent of Trade in China?");
	const chips = chipsFor(options, who, "hire", view);
	assert.deepEqual(chips.map(({ seat, text }) => [seat, text]), [[1, "Bob"], [2, "Cy"]]);
	assert.equal(chips[0].label, "Hire Bob's writer in Bombay as Superintendent of Trade in China");
	const moves = [{ move: { piece: { writer: 1 }, from: 2, to: 1 } }, { move: { piece: "regiment", from: 0, to: 1 } }];
	assert.deepEqual(chipsFor(moves, who, "militaryMove", {}).map((c) => c.text), ["Bob's writer from Bengal", "Regiment from Bombay"]);
	assert.equal(pickQuestion(moves, who, "militaryMove", {}), "Move what to Madras?");
	assert.deepEqual(chipsFor([{ takeCard: 25 }, { discardCard: 25 }], who, "prestige", {}).map((c) => c.text), ["Take", "Discard"]);
});

test("strip buttons that stay show only the part that differs", () => {
	assert.equal(shortOption({ act: { governor: 2 } }, who, "presOrder", {}).text, "Governor of Bengal");
	assert.equal(shortOption({ amount: 6 }, who, "powerSwap", {}).text, "Company Shares ↔ Shipping");
	assert.equal(shortOption({ formFirm: { with: "workshop" } }, who, "firmsAct", {}).text, "Start a firm: flip a workshop");
	assert.equal(shortOption("yes", who, "royalProtection", {}).text, "Discard the law");
	assert.equal(shortOption({ place: { owner: 255, order: 3 } }, who, "tradePlace", {}).text, "The Company's token");
});

test("war and Board of Control options say what is lost or dismissed", () => {
	assert.equal(describeOption({ appoint: { army: 1, seat: 2 } }, who, "warOfficers"), "Lose Cy's officer from the Madras army");
	assert.equal(describeOption({ appoint: { army: 1, seat: 2 } }, who, "militaryAppoint"), "Appoint Cy to the Madras army");
	assert.equal(describeOption({ army: 1 }, who, "warOfficers"), "Lose a regiment from the Madras army");
	assert.equal(describeOption({ office: { president: 0 } }, who, "boardOfControl"), "Dismiss the President of Bombay");
});

test("hire rows name the office being filled and the consent who asks for what", () => {
	const before = { ctx: { office: { president: 2 } } };
	const hire = { owner: 0, from: { office: { governor: 2 } } };
	assert.equal(historyLabel({ kind: "hire", seat: 1, choice: { hire: { from: hire } }, before }, who), "Bob promoted Ann's Governor of Bengal to President of Bengal");
	assert.equal(historyLabel({ kind: "hire", seat: 0, choice: { hire: { from: { owner: 2, from: { officer: 2 } } } }, before: { ctx: { office: { governor: 2 } } } }, who), "Ann hired Cy's officer in the Bengal army as Governor of Bengal");
	const consent = { ctx: { office: { governor: 2 }, cand: { owner: 1, from: { writer: 0 } }, list: [0] }, decision: { seat: 0 } };
	assert.equal(decisionTitle("hireConsent", consent, who), "Bob wants to hire their writer in Bombay as Governor of Bengal");
	assert.equal(historyLabel({ kind: "hireConsent", seat: 0, choice: "yes", before: consent }, who), "Ann agreed to Bob hiring their writer in Bombay as Governor of Bengal");
});

test("connection and war rolls are named by what they reroll or are", () => {
	const trade = { dice: [4], result: "Failure", what: "trade" }, again = { dice: [1], result: "Success", what: "connection" };
	assert.match(rollText(again, false, trade), /^Mercantile Connection \(reroll\): /);
	assert.match(rollText(again, false, { what: "deploy" }), /^Diplomatic Connection \(reroll\): /);
	assert.match(rollText(again, true, null, 7), /^Mercantile Connection/);
});

test("hints explain what each choice does instead of repeating the button", () => {
	const who = (seat) => "P" + seat;
	const view = { decision: { seat: 0 }, pm: 1, ctx: { list: [1] }, bm_attempt: [7, 2, 0], card_loc: [], firms: [{ london: 3, india: 2, ships: [1], shares: [0], value: 3 }] };
	for (const kind of ["bonusPromise", "hirePromise", "londonPromise", "taxCollectors", "taxCollectorsConsent", "chinaTrade", "firmPayFrom", "retire", "hireConsent", "deregCall", "voteMore"]) {
		const hint = decisionHint(kind, view, [], who);
		assert.ok(!/\b(Cancel it|Let it stand|Use the promise|Ask the guarantor|Take the card|Decline|Play Tax Collectors|Do not play it|Trade in China|Skip China|Claim the bonus) (cancels|lets|spends|asks|takes|leaves|plays|keeps|trades|skips|claims)/.test(hint), hint);
	}
	assert.equal(rollText({ what: "fraud", dice: [3, 5], result: "fraud", amount: 10 }), "Company Fraud: £10 from the Company Balance (twice the highest die)");
	assert.match(decisionHint("firmPayFrom", view, [], who), /expenses of £4 .*London £3, India £2/);
	const china = { ships: [], company_ships: [0, 0, 0, 1], extra_ships: [0, 0, 0, 0], passed: [1] }; // Envoy to China: £5 an icon
	assert.match(decisionHint("chinaTrade", china), /£5 per export icon/);
});

test("trade declaration explains why Declare trade is missing and Skip stays out once regions are chosen", () => {
	const base = { phase: "operation", ctx: { i: 6, list: [3] }, treasury: [0, 0, 0, 0, 0, 0, 1], decision: { seat: 0 } };
	assert.match(decisionHint("tradeDeclare", { ...base, options: ["no"] }, [], who), /cannot cover 1 declared region/);
	assert.match(decisionHint("tradeDeclare", { ...base, options: ["no", "yes"] }, [], who), /Then click Declare trade to spend on dice/);
});

test("hire hint names the office, prizes and share spaces are named by what they are, and upkeep is a choice at the prize", () => {
	assert.equal(decisionHint("hire", { ctx: { office: { governor: 2 } } }, [], who), "Click a highlighted office, army or Writers box: the piece there becomes the Governor of Bengal. Chosen by: President of Bengal · Candidates: writers and officers in this Presidency.");
	assert.equal(exchangeName(1), "Stock Exchange £3 space");
	assert.equal(prizeName(2), "£8 prize box");
	const view = { decision: { kind: "upkeepPay", seat: 0 } };
	assert.equal(optionTarget({ select: 2 }, view), "prize:2");
	assert.equal(describeOption({ select: 2 }, who, "upkeepPay"), "Pay £2 upkeep on the £8 prize");
	assert.deepEqual(chipsFor([{ select: 1 }, { return: { prize: 1 } }], who, "upkeepPay", view).map((c) => c.text), ["Pay £1 upkeep", "Give up the piece (−2 VP)"]);
});

test("presidency, administer and firm options are clicked on the board", () => {
	const op = { phase: "operation", ctx: { i: 6 }, decision: { kind: "presOrder", seat: 0 } };
	assert.equal(optionTarget({ act: "trade" }, op), "office:6");
	assert.equal(optionTarget({ act: { governor: 2 } }, op), "office:6");
	const admin = { decision: { kind: "administerChoose", seat: 0 }, ctx: { target: 7 }, regions: Array.from({ length: 8 }, () => ({ ctrl: 2 })) };
	assert.equal(optionTarget("administer", { ...admin, decision: { kind: "administer" } }), "region:7");
	assert.equal(optionTarget("buildShip", admin), "region:7");
	assert.equal(optionTarget("regiment", admin), "army:2");
	assert.equal(optionTarget({ tax: { to_company: true } }, admin), "office:6");
	assert.equal(optionTarget({ formFirm: { with: "workshop" } }, { decision: { kind: "firmsAct", seat: 3 } }), "seat:3");
});

test("shipping chips show the price", () => {
	const view = { passed: [] };
	assert.deepEqual(chipsFor([{ leaseShip: 0 }, { fitShip: { owner: 1, zone: 0 } }, { buyCompanyShip: 0 }], who, "shipping", view).map((c) => c.text), ["Lease · £2", "Fit out Bob's ship · £3", "Buy a Company ship · £5"]);
});

test("storm die notes say where the storm hit and, in Events, how many tiles are drawn", () => {
	assert.equal(noteText({ note: "storm", face: "1", zone: -2, events: 1 }), "Storm die: storms in every sea; 1 event tile(s) drawn");
	assert.equal(noteText({ note: "storm", face: "4", zone: -1, events: 4 }), "Storm die: no storm; 4 event tile(s) drawn");
	assert.match(noteText({ note: "storm", face: "2w", zone: 0 }), /^Storm die: storm in the .+ sea$/);
});

test("trimmed history rows never crash labels that need view fields", () => {
	assert.equal(historyLabel({ kind: "firmsAct", seat: 0, choice: { buyback: { manager: 0, ship: 1 } }, before: { ctx: {}, decision: { kind: "firmsAct", seat: 0 } } }, who), "Ann chose: Buy ship Britannia back from the Company for the firm");
	assert.equal(historyLabel({ kind: "rewind", seat: 2 }, who), "Cy rewound the game");
	assert.equal(historyLabel({ kind: "rewind", seat: 255 }, who), "An admin rewound the game");
});

test("coalition consent names the caster and cash, and firmMerge's Done reads like its hint", () => {
	const view = { decision: { kind: "coalitionConsent", seat: 0 }, vote: { law: 1, coalition: [1, 0, 1] } };
	const hint = decisionHint("coalitionConsent", view, [], who);
	assert.match(hint, /Bob wants to cast £1 against the law on Ann's behalf/);
	assert.ok(hint.includes("Agree") && hint.includes("Refuse"));
	assert.equal(decisionHint("firmMerge", { decision: { kind: "firmMerge" } }, [], who), "The firm cannot pay its expenses. Propose the merger (every shareholder must agree) or choose Let the firm be dissolved.");
});

test("v16 firm dividend forgoes, manager consent and optional dividends read from the position", () => {
	const view = { decision: { kind: "firmDividendForgo", seat: 1 },
		dividend: { manager: 0, holders: [0, 1], forgo: [[0, 0]], consent: null },
		firms: [{ shares: [0, 0, 1, 1], india: 8, london: 0 }] };
	assert.equal(decisionTitle("firmDividendForgo", view, who), "Forgo shares on the firm dividend?");
	assert.equal(describeOption({ amount: 0 }, who, "firmDividendForgo", view), "Take all dividend");
	assert.equal(describeOption({ amount: 1 }, who, "firmDividendForgo", view), "Forgo 1 share");
	assert.equal(describeOption({ amount: 2 }, who, "firmDividendForgo", view), "Forgo 2 shares");
	assert.equal(shortOption({ amount: 0 }, who, "firmDividendForgo", view).text, "Forgo none");
	assert.equal(shortOption({ amount: 2 }, who, "firmDividendForgo", view).text, "Forgo 2 shares");
	assert.equal(optionTarget({ amount: 2 }, view), null);
	assert.match(decisionHint("firmDividendForgo", view, [], who), /Ann's firm dividend/);
	assert.match(decisionHint("firmDividendForgo", view, [], who), /each share forgone saves the firm £1/);
	assert.equal(historyLabel({ kind: "firmDividendForgo", seat: 1, choice: { amount: 1 }, before: view }, who), "Bob chose: Forgo 1 share");
	const consent = { ...view, decision: { kind: "firmDividendConsent", seat: 0 }, dividend: { ...view.dividend, forgo: [[0, 0], [1, 1]] } };
	assert.equal(decisionTitle("firmDividendConsent", consent, who), "Allow shareholders to forgo shares?");
	assert.equal(describeOption("yes", who, "firmDividendConsent", consent), "Accept the forgo plan");
	assert.equal(describeOption("no", who, "firmDividendConsent", consent), "Refuse the forgo plan");
	const hint = decisionHint("firmDividendConsent", consent, [], who);
	assert.match(hint, /forgo 1 share/);
	assert.match(hint, /pays £4 \(3 shares plus the manager's £1\)/);
	assert.match(hint, /full £5 dividend \(4 shares plus the manager's £1\)/);
	assert.equal(historyLabel({ kind: "firmDividendConsent", seat: 0, choice: "yes", before: consent }, who), "Ann accepted the forgo plan on the firm dividend");
	assert.equal(historyLabel({ kind: "firmDividendConsent", seat: 0, choice: "no", before: consent }, who), "Ann refused the forgo plan on the firm dividend");
	assert.match(decisionHint("firmDividendConsent", { treasury: [0, 0, 0], balance: 0 }, [], who), /forgo firm shares/);
	const dividend = { decision: { kind: "firmDividend", seat: 0 }, firms: [{ shares: [0, 1], india: 3, london: 0 }] };
	assert.equal(describeOption("dividend", who, "firmDividend", dividend), "Pay a dividend");
	assert.equal(describeOption("done", who, "firmDividend", dividend), "Pay no dividend");
	const dividendHint = decisionHint("firmDividend", dividend, [], who);
	assert.match(dividendHint, /India treasury £3; the full dividend costs £3 \(2 shares plus the manager's £1\)/);
	assert.match(dividendHint, /forgo/);
});

test("v16 Stock Broker consent names holder and requester and explains the £1 share space", () => {
	const view = { decision: { kind: "stockBrokerConsent", seat: 2 },
		stock_broker: { requester: 0, holder: 2, granted: null }, crown: 1 };
	assert.equal(decisionTitle("stockBrokerConsent", view, who), "Cy: allow Ann to use Stock Broker at £1 per share space?");
	assert.equal(describeOption("yes", who, "stockBrokerConsent", view), "Allow £1 share space");
	assert.equal(describeOption("no", who, "stockBrokerConsent", view), "Use normal prices");
	const hint = decisionHint("stockBrokerConsent", view, [], who);
	assert.match(hint, /Ann asks to use your Stock Broker/);
	assert.match(hint, /Allow £1 share space: Ann pays £1 on any empty Stock Exchange space/);
	assert.match(hint, /Use normal prices: Ann pays the normal Stock Exchange price instead/);
	assert.equal(historyLabel({ kind: "stockBrokerConsent", seat: 2, choice: "yes", before: view }, who), "Cy allowed Ann to use Stock Broker at £1 per share space");
	assert.equal(historyLabel({ kind: "stockBrokerConsent", seat: 2, choice: "no", before: view }, who), "Cy refused Ann the Stock Broker £1 share space (normal Exchange prices apply)");
	assert.equal(historyLabel({ kind: "stockBrokerConsent", seat: 2, choice: "yes" }, who), "Cy allowed the £1 Stock Broker share space");
	const crown = { ...view, decision: { kind: "stockBrokerConsent", seat: 1 }, stock_broker: { requester: 0, holder: 1, granted: null } };
	assert.equal(decisionTitle("stockBrokerConsent", crown, who), "The Crown: allow Ann to use Stock Broker at £1 per share space?");
	const crownHint = decisionHint("stockBrokerConsent", crown, [], who);
	assert.match(crownHint, /The Crown holds Stock Broker and its Handbook never gives permission/);
	assert.match(crownHint, /normal Stock Exchange price/);
	assert.match(decisionHint("stockBrokerConsent", { treasury: [0, 0, 0], balance: 0 }, [], who), /holder of Stock Broker may allow/);
});

test("v16 multi-firm mergers read clearly and live in the buttons", () => {
	const names4 = ["Ann", "Bob", "Cy", "Dee"], who4 = (seat) => names4[seat];
	const mergeMany = { mergeMany: { with: [1, 2] } };
	assert.equal(describeOption(mergeMany, who), "Merge with Bob and Cy (every shareholder must agree)");
	assert.equal(describeOption({ mergeMany: { with: [1, 2, 3] } }, who4), "Merge with Bob, Cy and Dee (every shareholder must agree)");
	assert.equal(shortOption(mergeMany, who, "firmsAct", {}).text, "Merge with Bob and Cy");
	assert.equal(optionTarget(mergeMany, {}), null);
	assert.deepEqual(chipsFor([mergeMany, { merge: { with: 1 } }], who, "firmsAct", {}).map((c) => c.text), ["Merge with Bob and Cy", "Merge"]);
	assert.equal(pickQuestion([mergeMany], who, "firmsAct", {}), "Merge with Bob and Cy?");
	assert.equal(historyLabel({ kind: "firmsAct", seat: 0, choice: mergeMany }, who), "Ann chose: Merge with Bob and Cy (every shareholder must agree)");
	const firmsAct = { decision: { kind: "firmsAct", seat: 0 }, options: [mergeMany, { merge: { with: 1 } }, "done"] };
	assert.match(decisionHint("firmsAct", firmsAct, [], who), /then click Finish firm actions\.$/);
	const firmMerge = { decision: { kind: "firmMerge", seat: 0 }, options: [mergeMany] };
	assert.match(decisionHint("firmMerge", firmMerge, [], who), /To merge with two or more firms at once, use the Merge with … buttons/);
	const proposal = { decision: { kind: "firmConsent", seat: 0 }, firm_prop: [mergeMany, 0], merge_returns: [2],
		firms: [{ shares: [0, 0, 0, 2, 2, 2] }, { shares: [1, 1, 1, 2, 2, 2] }, { shares: [2, 2, 2, 2, 2, 2] }] };
	assert.match(decisionTitle("firmConsent", proposal, who), /Ann proposes: Merge with Bob and Cy\. Agree\?/);
	assert.match(decisionHint("firmConsent", proposal, [], who), /Shares to return: Cy: 1/);
	assert.match(decisionHint("mergeDrop", { ...proposal, decision: { kind: "mergeDrop", seat: 0 } }, [], who), /next share \(7 left\)/);
});

test("v17 solo deny investment is a strip button with clear wording and history", () => {
	const option = { buyFavor: { favor: "denyInvestment", cubes: 4 } };
	const view = { config: { players: 1 }, decision: { kind: "crownFavor", seat: 0 }, ctx: { offer: { step: { decision: "firmsAct" } } }, options: [option, "done"] };
	assert.equal(describeOption(option, who, "crownFavor", view), "Deny the Crown's investment in your firm for 4 promise cubes");
	assert.equal(shortOption(option, who, "crownFavor", view).text, "Deny investment · 4 cubes");
	assert.deepEqual(chipsFor([option], who, "crownFavor", view).map((chip) => chip.text), ["Deny investment · 4 cubes"]);
	assert.equal(optionTarget(option, view), null);
	assert.equal(pickQuestion([option], who, "crownFavor", view), null);
	assert.match(decisionTitle("crownFavor", view, who), /invest in your firm/);
	assert.match(decisionTitle("crownFavor", { ...view, options: undefined }, who), /invest in your firm/);
	assert.match(decisionHint("crownFavor", view, [], who), /Pay 4 promise cubes to stop the investment/);
	assert.equal(historyLabel({ kind: "crownFavor", seat: 0, choice: option, before: view }, who), "Ann chose: Deny the Crown's investment in your firm for 4 promise cubes");
});

test("v17 setup draft titles, hints and labels follow the player count", () => {
	const two = { config: { players: 2, setupDraft: true } };
	assert.equal(decisionTitle("setupDraft", two), "Choose the setup card to give the Crown");
	assert.equal(decisionHint("setupDraft", two), "You drew 3 setup cards: keep 2 and give the third to the Crown. Choose the card to give away.");
	assert.equal(describeOption({ card: 0 }, who, "setupDraft", two), "Give Chairman to the Crown");
	const solo = { config: { players: 1, setupDraft: true } };
	assert.equal(decisionTitle("setupDraft", solo), "Choose the setup card to keep");
	assert.equal(decisionHint("setupDraft", solo), "You drew 3 setup cards: keep 1 and give the other 2 to the Crown. Choose the card to keep.");
	assert.equal(describeOption({ card: 0 }, who, "setupDraft", solo), "Keep Chairman");
	const multi = { config: { players: 4, setupDraft: true }, draft: { drawn: [0, 1, 2], hands: [[0, 1, 2], [255, 255, 255], [255, 255, 255], [255, 255, 255]], dealt: [] } };
	assert.equal(decisionTitle("setupDraft", multi), "Draft setup cards: choose one card to keep");
	assert.equal(decisionHint("setupDraft", multi), "Draft setup cards: choose one card from your hand to keep; the rest pass to the player on your left.");
	assert.equal(describeOption({ card: 5 }, who, "setupDraft", multi), "Keep Prime Minister");
	assert.equal(describeOption({ card: 99 }, who, "setupDraft", multi), "Keep setup card 100");
	assert.equal(optionTarget({ card: 5 }, multi), null);
	assert.equal(pickQuestion([{ card: 5 }], who, "setupDraft", multi), null);
	assert.equal(historyLabel({ kind: "setupDraft", seat: 0, choice: { card: 0 }, before: solo }, who), "Ann chose: Keep Chairman");
	assert.equal(historyLabel({ kind: "setupDraft", seat: 0, choice: { card: 5 }, before: {} }, who, multi), "Ann chose: Keep Prime Minister");
	assert.equal(historyLabel({ kind: "setupDraft", seat: 1, choice: "setupDraft", before: multi }, who), "Bob chose a setup card privately");
});
