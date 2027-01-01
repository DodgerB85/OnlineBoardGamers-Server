import { groupItems } from "./deal.js";
import { t } from "./protocol.js";
import { chinaDice } from "./odds.js";
import board from "../../engine/data/board.json" with { type: "json" };
import bridge from "../../engine/data/bridge_cards.json" with { type: "json" };
import mini from "../../engine/data/mini_cards.json" with { type: "json" };

// Sampled from the printed family pieces (assets/pieces/family), in art.js seatColourNames order.
export const seatColours = ["#90d8e8", "#d8d8d8", "#a8d890", "#f8b0b8", "#c0b0e0", "#f8e088"];
// Crown climates, engine data.rs CLIMATES order.
export const CLIMATES = ["bull", "stag", "lion", "bear", "peacock"];

// Action fields that hold a seat number.
const SEAT_FIELDS = new Set(["from", "to", "guarantor", "owner", "seat"]);

export function readable(word) {
	const text = String(word ?? "").replace(/([a-z])([A-Z])/g, "$1 $2");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

const TITLES = {
	deregCall: "Call the Deregulation vote?", vote: "Vote on the law", voteMore: "Keep voting?", coalitionConsent: "Agree to votes cast for you?",
	chooseLaw: "Choose a law", oldIdeas: "Bring back a discarded law", impeach: "Choose an officeholder to impeach", pickPolicy: "Turn the policy dial",
	powerSwap: "Swap two power markers", taxCollectors: "Play Tax Collectors?", taxCollectorsConsent: "Agree to Tax Collectors?", newPm: "Choose the new Prime Minister",
	taxPay: "Pay the tax or give something up", warShips: "Lose ships to the war", warOfficers: "Lose officers to the war",
	retire: "Retire to a prize", prestige: "Take or discard a London card", compliance: "Comply with the law", londonPromise: "Take the card in the guarantor's place?",
	familyPick: "Pick a family action", familyBuy: "Choose where to put it", familyExtra: "Take an extra family action?",
	firmsAct: "Firm action", firmConsent: "Agree to the firm deal?", firmClash: "Two firm plans clash: who goes first?", firmStrategy: "Set the firm's strategy", firmFill: "Fill orders for your firm",
	fillOrder: "Choose who fills orders next", firmEmergency: "Firm emergency", firmMerge: "Propose an emergency merger?", mergePrimary: "Choose the primary firm", takePiece: "Choose which prize box gives the piece",
	defenceChoice: "Choose the Company's defence", firmDividend: "Firm dividend", firmDividendForgo: "Forgo shares on the firm dividend?", firmDividendConsent: "Allow shareholders to forgo shares?",
	firmPayFrom: "Pay the firm's expenses", mergeDrop: "Plan the merger's share returns",
	stockBrokerConsent: "Allow the Stock Broker £1 share space?",
	hire: "Hire an officeholder", hireConsent: "Agree to the hire?", hirePromise: "Use a promise for the hire?", hirePreference: "Play Hiring Preference to force a hire?",
	chairmanSupport: "Chairman: choose supporters", chairmanPick: "Chairman: pick a player", chairmanDebt: "Chairman: raise Company debt",
	debtConsent: "Agree to more Company debt?", chairmanAllocate: "Chairman: allocate funds", envoy: "Send an envoy", envoyChoose: "Envoy: choose a target",
	envoyMove: "Envoy: move", shipping: "Manage shipping", militaryMove: "Military Affairs: move a piece", militaryAssign: "Military Affairs: assign an army",
	militaryAppoint: "Military Affairs: appoint a commander", presOrder: "Presidency: choose what to do", tradeDeclare: "Declare trade", tradeSpend: "Spend on trade",
	tradePlace: "Place trade", allyApprove: "Approve the ally?", allyBuy: "Buy a local ally", deployTarget: "Deploy to a region", deployExhaust: "Choose what to exhaust",
	administer: "Administer", administerChoose: "Administer: choose", governSpend: "Governor General: spend", governChoose: "Governor General: choose",
	governRegion: "Governor General: choose a region", chinaTrade: "Trade in China?", boardOfControl: "Board of Control", militaryOversight: "Military Oversight",
	oversightAppoint: "Military Oversight: appoint", bonusPromise: "Claim the officeholder bonus?", oversightConsent: "Agree to the appointment?",
	royalProtection: "The Company cannot pay its expenses: discard Royal Protection to avoid the loans?", dividends: "Dividends", upkeepPay: "Pay upkeep", blackmailWindow: "Play a blackmail card?",
	blackmailCancel: "Cancel the blackmail?", setupDraft: "Choose the setup card to give the Crown", crownFavor: "Buy a favor from the Crown?", over: "Game over",
};
export const decisionTitle = (kind, view, who = String) => (kind ? (contextTitle(kind, view, who) ?? t(TITLES[kind] ?? readable(kind))) : "");

// Names from the engine data files (indices are the engine's own).
const REGIONS = board.regions.map((r) => r.name);
const PRESIDENCIES = ["Bombay", "Madras", "Bengal"];
const ZONES = [...board.sea_zones.map((z) => z.name), "China"];
const ORDERS = board.regions.flatMap((r) => r.orders.map((o) => `${r.name} ${o.id.split("-")[1]}`));
const ALLY_DATA = board.tokens.local_alliances;
const ALLIES = ALLY_DATA.map((a) => a.name);
const orderRegion = (order) => board.regions.findIndex((r, i) => order < board.regions.slice(0, i + 1).reduce((n, { orders }) => n + orders.length, 0));
const SHIPS = mini.filter((c) => c.kind === "shipyard").map((c) => c.name);
const SETUP_CONTENTS = mini.filter((c) => c.kind === "setup").map((c) => c.contents);
const SETUP_CARDS = mini.filter((c) => c.kind === "setup").map((c) => c.name); // engine data().setup order
// Everything a setup card gives, in words (engine/data/mini_cards.json contents).
const GIVES = {
	office: (v) => t(v), commander: (v) => f("Commander, army of %s", v.army_of) + (v.presidency ? ` + ${f("writer in %s", v.presidency)}` : ""),
	company_share: (n) => sharesText(n), cash: (n) => `£${n}`, writer: (v) => f("writer in %s", v.presidency), officer: (v) => f("officer in the %s army", v.army_of),
	ship_placed: (n, card) => f("ship in the %s sea", card.sea_zone), unfitted_ship: (n) => f("%s × shipyard with an unfitted ship", n), workshop: (n) => f("%s × workshop", n), luxury: (n) => f("%s × luxury", n),
	officer_in_training: (n) => f("%s × officer in training", n), random_blackmail: (n) => f("%s × random blackmail card", n), prize: (n) => f("a retired family member (%s VP)", n), trophy: (n) => f("%s × trophy", n),
	company_ship: (n) => f("%s × Company ship", n), private_firm: () => t("a private firm"),
};
export const setupGives = (id) => SETUP_CONTENTS[id].map((item) => { const [kind, value] = Object.entries(item)[0]; return GIVES[kind](value, item); }).join(" · ");
// The setup draft variant depends on the player count (engine Config.setup_draft).
const draftPlayers = (view) => { const n = Number(view?.config?.players); return n === 1 ? 1 : n >= 3 ? n : 2; };
const setupCardName = (id) => SETUP_CARDS[id] ?? f("setup card %s", Number.isInteger(id) ? id + 1 : "?");
const setupDraftTitle = (view) => draftPlayers(view) === 1 ? t("Choose the setup card to keep") : draftPlayers(view) >= 3 ? t("Draft setup cards: choose one card to keep") : undefined;
const denyInvestmentOption = (view) => (view?.options ?? []).find((option) => option?.buyFavor?.favor === "denyInvestment");
const denyInvestmentOffer = (view) => denyInvestmentOption(view)?.buyFavor
	?? (Array.isArray(view?.options) ? null : view?.config?.players === 1 && crownDecision(view) === "firmsAct" ? {} : null);
const cards = (kinds) => bridge.filter((c) => kinds.includes(c.kind));
const LONDON_CARDS = cards(["blackmail", "spouse", "prestige"]).sort((a, b) => a.card_no - b.card_no);
const LONDON = LONDON_CARDS.map((c) => c.name);
const holderOf = (view, id) => view.card_loc?.[LONDON_CARDS.findIndex((c) => c.id === id)]?.hand; // seat holding an unplayed London card
const LAW_CARDS = cards(["law", "dilemma"]);
const LAWS = LAW_CARDS.map((c) => c.name);
const LAW_ICONS = cards(["law", "dilemma"]).map((c) => c.policy_type);
const TOKENS = ["Social", "Company Shares", "Shipping", "Manufacturing"];
const PRIZES = [2, 4, 8, 14, 20];
const UPKEEP = [0, 1, 2, 3, 4], PRIZE_VP = [0, 2, 4, 8, 12]; // engine data.rs PRIZES: upkeep and victory points per prize box
export const prizeName = (i) => f("£%s prize box", PRIZES[i]);
export const prizeText = (i) => f("£%s · %s VP · upkeep £%s", PRIZES[i], PRIZE_VP[i], UPKEEP[i]);
const EXPECT = [0, 4, 6, 8, 10, 12, 14, 16]; // engine data.rs EXPECT
export const expected = (view) => EXPECT[view.standing];
export const exchangeName = (i) => f("Stock Exchange £%s space", EXCHANGE_PRICES[i]);
const PROMISES = ["consent for nepotism", "take my London card", "take £2 or less", "officeholder's bonus", "vote with my enterprises"];
// The Prime Minister's policy dial, clockwise (engine data.rs DIAL): [consequence 0 tax / 1 bonus / 2 power, target token, window tax].
const DIAL = [[0, 1, 0], [2, 2, 0], [0, 0, 1], [2, 1, 0], [1, 3, 0], [2, 2, 0], [2, 0, 0], [0, 2, 1], [1, 1, 0], [0, 3, 0], [1, 3, 0], [0, 0, 1], [0, 2, 0], [2, 3, 0]];
const CONSEQUENCES = ["Tax", "Bonus", "Power"];
export const lawName = (i) => t(LAWS[i] ?? "");
export const londonCardName = (i) => t(LONDON[i] ?? "London card");
export const londonCardText = (i) => t(LONDON_CARDS[i].text);
export const policyName = (i) => {
	const [consequence, token, window] = DIAL[i];
	return f("%s: %s", t(CONSEQUENCES[consequence]), t(TOKENS[token])) + (window ? t(" + window tax") : "");
};
// The first dial space matching the law's icon, turning clockwise (dir 0) or counter-clockwise (dir 1), like the engine's pick_policies.
function dialStop(dir, { dial, vote, decision }) {
	if (decision?.kind === "newPm") return (vote.policy + (dir ? DIAL.length - 1 : 1)) % DIAL.length; // the new Prime Minister moves the marker one space
	const icon = LAW_ICONS[vote?.law];
	const matches = ([consequence, token]) => ({ tax: consequence === 0, bonus: consequence === 1, power: consequence === 2,
		social: token === 0, company_shares: token === 1, shipping: token === 2, manufacturing: token === 3 })[icon];
	for (let k = 1; k < DIAL.length; k++) {
		const i = (dial + (dir ? DIAL.length - k : k)) % DIAL.length;
		if (matches(DIAL[i])) return i;
	}
	return null;
}
const OFFICE_BY_NAME = { chairman: "Chairman", trade: "Director of Trade", shipping: "Manager of Shipping", military: "Military Affairs",
	governorGeneral: "Governor General", china: "Superintendent of Trade in China" };

// "%s" slots are filled in order, so translators get whole sentences.
const f = (message, ...values) => { let i = 0; return t(message).replace(/%s/g, () => values[i++]); };
const entry = (x) => (typeof x === "string" ? [x] : Object.entries(x)[0]);
// The office card's printed back (Chosen by / Candidates), matched by its English name.
const officeBack = (o) => { const name = typeof o === "string" ? OFFICE_BY_NAME[o] : "president" in o ? `President of ${PRESIDENCIES[o.president]}` : `Governor of ${REGIONS[o.governor]}`;
	return cards(["office"]).find((c) => c.name === name); };
const office = (o) => (typeof o === "string" ? t(OFFICE_BY_NAME[o]) : "president" in o ? f("President of %s", PRESIDENCIES[o.president]) : f("Governor of %s", REGIONS[o.governor]));
// The person in the office: "Hire the head of Military Affairs", "their Director of Trade", "as Chairman".
const officer = (o) => (o === "military" ? t("head of Military Affairs") : office(o));
export const ent = (e) => { const [k, i] = entry(e); return k === "shipyard" ? f("Shipyard %s", SHIPS[i]) : k === "prestige" ? LONDON[i] : t(readable(k)); };

const LAW_IDS = cards(["law", "dilemma"]).map((c) => c.id);
export const lawOn = (view, id) => !!view?.passed?.some((law) => LAW_IDS[law] === id);
// Votes cost £2 each under Masses Demand Franchise (engine vote_price).
export const votePrice = (view) => (lawOn(view, "masses_demand_franchise") ? 2 : 1);
export const ALLY_ARMY = [1, 1, 2, 2, 2, 0, 0]; // data.rs local_alliances: army index (Bombay 0, Madras 1, Bengal 2) per ally
// The presidency whose operation is running (engine: Operation step 4..6 is Bombay, Madras, Bengal).
const operating = (view) => (view?.phase === "operation" && view.ctx.i >= 4 && view.ctx.i <= 6 ? PRESIDENCIES[view.ctx.i - 4] : null);
const dice = (n) => (n === 1 ? t("1 die") : f("%s dice", n));
const cubes = (n) => (n === 1 ? t("1 promise cube") : f("%s promise cubes", n));
const sharesText = (n) => (n === 1 ? t("1 share") : f("%s shares", n));
const nameList = (names) => (names.length <= 1 ? (names[0] ?? "") : names.length === 2 ? f("%s and %s", names[0], names[1]) : `${names.slice(0, -1).join(", ")} ${t("and")} ${names[names.length - 1]}`);
const hasMergeMany = (view) => [...(view?.options ?? []), ...(view?.publicOptions ?? [])].some((o) => o && typeof o === "object" && "mergeMany" in o);
// The Crown's decision that the favors on offer change (engine FavorStep), if it is one.
export const crownDecision = (view) => view?.ctx?.offer?.step?.decision;
// The position as if the Crown were answering that decision: a bought choice reads and is clicked there.
const crownView = (view) => view && { ...view, decision: { ...view.decision, kind: crownDecision(view) } };

// The latest passed law that grants an extra family action (only that one counts), and what the action is.
const EXTRA = [["buy a workshop", "buy a workshop for £5"], ["enlist an officer", "enlist an officer (no cost)"], ["seek a share", "buy a Company share"],
	["buy a shipyard", "buy a shipyard for £2"], ["buy a luxury", "buy a luxury for £4"]];
function extraAction(view) {
	if (view?.decision?.kind === "familyExtra" && view.ctx?.j !== 3) return undefined; // the optional extra writer, or the marker's second use
	const law = [...(view?.passed ?? [])].reverse().map((i) => LAW_CARDS[i]).find((c) => c?.extra_action);
	return law && { law: law.name, what: t(EXTRA.find(([start]) => law.extra_action.startsWith(start))?.[1] ?? "enlist one writer (no cost)") };
}
// "writer in Bombay", "Governor of Bengal": the piece a hire proposes, without its owner.
function pieceText({ from }) {
	const [k, v] = entry(from);
	return k === "office" ? officer(v) : k === "writer" ? f("writer in %s", PRESIDENCIES[v]) : k === "officer" ? f("officer in the %s army", PRESIDENCIES[v])
		: k === "commander" ? f("Commander of the %s army", PRESIDENCIES[v]) : t(k === "training" ? "officer in training" : "share in the Court");
}
// A hire that needs the other candidates' consent (nepotism): who hires which of their own pieces as what, from ctx.cand.
const nepotism = (view, who) => view?.ctx?.cand && view.ctx.office != null && { hirer: who(view.ctx.cand.owner), piece: pieceText(view.ctx.cand), as: officer(view.ctx.office) };
// The seats that must act: every player still planning firm investments, else the deciding seat.
export const decidingSeats = (view) => view?.firmPlanning?.waiting ?? (view?.decision?.seat == null ? [] : [view.decision.seat]);
// A firm action as others read it: "Invest … in their firm".
export function firmStep(action, seat, who, view, you = null) {
	const text = describeOption(action, who, "firmsAct", { ...view, decision: { kind: "firmsAct", seat } });
	return (seat === you ? text : text.replace(/\byour\b/g, t("their"))).replace(/ \([^)]*\)/g, "");
}
// The consent being asked for: who proposes what (firm proposals carry the proposer, the ally purchase the commander).
function consent(view, who) {
	if (view?.firm_prop) {
		const [action, proposer] = view.firm_prop;
		return { who: who(proposer), text: firmStep(action, proposer, who, view) };
	}
	return null;
}
function mergerReturns(view, who) {
	const returns = view.merge_returns ?? [];
	return returns.length ? f("Shares to return: %s.", [...new Set(returns)].map((seat) => f("%s: %s", who(seat), returns.filter((owner) => owner === seat).length)).join(" · ")) : t(view.decision?.kind === "mergeDrop" ? "No returns chosen yet." : "No shares will be returned.");
}
// The highest-value firm takes over the others; on a tie the players pick it later.
function mergerManager(view, who) {
	const seats = mergeFirms(view.firm_prop[0], view.firm_prop[1]), top = Math.max(...seats.map((s) => view.firms[s].value)), first = seats.filter((s) => view.firms[s].value === top);
	return first.length === 1 ? f("%s's firm has the highest value, so %s manages the merged firm.", who(first[0]), who(first[0])) + " " : "";
}
// What a firm owes in Revenue (engine firm_expenses), and the sentence for one that cannot pay it.
const firmExpenses = (firm) => firm.ships.length + Math.max(firm.shares.length, firm.value);
function shortFirm(view, who) {
	const manager = view.outlook?.find((o) => o.firm != null)?.firm ?? view.decision?.seat, firm = view.firms?.[manager];
	return firm?.ships ? f("%s's firm owes £%s in expenses and has £%s.", who(manager), firmExpenses(firm), firm.london + firm.india) : t("The firm cannot pay its expenses.");
}
// The managers involved in a merge proposal (proposer first), or null when the action is not a merger.
function mergeFirms(action, proposer) {
	if (!action || typeof action !== "object") return null;
	if (action.merge && action.merge.with != null) return [proposer, action.merge.with];
	if (action.mergeMany && Array.isArray(action.mergeMany.with)) return [proposer, ...action.mergeMany.with];
	return null;
}
const allyAsk = (view, who) => {
	const ally = ALLY_DATA[view?.ctx?.target];
	const commander = view.armies?.[ALLY_ARMY[view.ctx.target]]?.commander;
	return ally && { name: ally.name, cost: ally.cost, strength: ally.strength, commander: commander == null ? t("The Commander") : who(commander) };
};

// The title of a Crown favor: the proposal that needs the Crown's consent, or what the Crown is about to do.
function favorTitle(view, who) {
	const deal = consent(view, who), nep = nepotism(view, who), decision = crownDecision(view);
	const ally = decision === "allyApprove" && allyAsk(view, who);
	if (deal) return f("%s proposes: %s. Buy the Crown's consent?", deal.who, deal.text);
	if (nep) return f("%s wants to hire their %s as %s. Buy the Crown's consent?", nep.hirer, nep.piece, nep.as);
	if (ally) return f("%s wants to buy the ally %s for £%s. Buy the Crown's consent?", ally.commander, ally.name, ally.cost);
	if (decision === "debtConsent") return t("The Chairman asks for one more Company Debt advance. Buy the Crown's consent?");
	if (view?.ctx?.office != null) return f("Hiring the %s: buy a favor from the Crown?", officer(view.ctx.office));
	if (["envoyMove", "militaryMove"].includes(decision)) return f("Buy a favor before the Crown makes transfer %s of 2", view.ctx.k + 1);
	if (decision === "deployExhaust") return f("Buy a favor before the Crown rolls to deploy into %s", REGIONS[view.ctx.target]);
	if (denyInvestmentOffer(view)) return t("The Crown is about to invest in your firm. Deny the investment?");
	return decision && f("Buy a favor before the Crown decides: %s", decisionTitle(decision, view, who));
}

// The decision title naming the office, army or presidency it is for (engine ctx), or undefined.
function contextTitle(kind, view, who) {
	const hiring = view?.ctx?.office != null && officer(view.ctx.office), nep = nepotism(view, who);
	const pres = operating(view);
	const governor = pres && view.ctx.target != null ? REGIONS[view.ctx.target] : null;
	const extra = kind === "familyExtra" && extraAction(view), asked = kind === "firmConsent" && consent(view, who), ally = kind === "allyApprove" && pres && allyAsk(view, who);
	const broker = kind === "stockBrokerConsent" && view?.stock_broker;
	const brokerHolder = broker?.holder != null ? (view.crown != null && broker.holder === view.crown ? t("The Crown") : who(broker.holder)) : null;
	const titles = {
		familyExtra: extra ? f("%s: take an extra family action?", extra.law)
			: view?.ctx?.j === 1 ? t("Take the optional extra writer?")
				: view?.ctx?.j === 2 ? t("Take this family action a second time?") : undefined, firmConsent: asked && f("%s proposes: %s. Agree?", asked.who, asked.text),
		coalitionConsent: view?.vote?.coalition && f("%s wants to cast votes against the law on your behalf?", who(view.vote.coalition[0])),
		debtConsent: view?.ctx != null && !view.ctx.flag && (view.ctx.list?.length ?? 0) === 0 ? t("Chairman: propose more Company Debt?") : undefined,
		blackmailWindow: view?.bm_card != null && f("%s: choose the target", LONDON[view.bm_card]),
		stockBrokerConsent: broker?.requester != null && (brokerHolder
			? f("%s: allow %s to use Stock Broker at £1 per share space?", brokerHolder, who(broker.requester))
			: f("Allow %s to use Stock Broker at £1 per share space?", who(broker.requester))),
		allyApprove: ally && f("President of %s: let %s buy the ally %s for £%s?", pres, ally.commander, ally.name, ally.cost),
		militaryAssign: view?.training?.length && f("Military Affairs: put %s's new officer into an army", who(view.training[0])),
		newPm: view?.vote?.law != null && t("The law failed: the new Prime Minister moves the policy"),
		crownFavor: kind === "crownFavor" && favorTitle(view, who),
		hire: hiring && (view.ctx.office === "military" ? t("Appoint to Military Affairs") : f("Hire the %s", hiring)), hireConsent: nep ? f("%s wants to hire their %s as %s", nep.hirer, nep.piece, nep.as) : hiring && f("Agree to the hire of the %s?", hiring),
		hirePromise: nep ? f("Use a promise to hire your %s as %s?", nep.piece, nep.as) : hiring && f("Use a promise to hire the %s?", hiring), hirePreference: hiring && f("Hiring Preference: force your piece in as the %s?", hiring),
		defenceChoice: view?.defence_ask && (view.defence_ask.order ? t("Choose which region the Company defends first") : view.defence_ask.army != null ? f("%s defence: choose what to exhaust", PRESIDENCIES[view.defence_ask.army]) : view.defence_ask.region != null ? f("%s is attacked with strength %s: choose which allies the Commander exhausts", REGIONS[view.defence_ask.region], view.defence_ask.need) : t("Choose which allies the Commander exhausts")),
		familyBuy: { share: t("Buy a Company share: choose a space on the Stock Exchange"), writer: t("Take a writer: choose a Presidency") }[view?.ctx?.a?.family],
		presOrder: pres && f("%s Presidency: choose what to do", pres),
		deployTarget: pres && f("Commander of the %s Army: choose a region to deploy into", pres),
		deployExhaust: pres && f("Commander of the %s Army: choose what to exhaust", pres),
		allyBuy: pres && f("Commander of the %s Army: buy a local ally?", pres),
		tradeDeclare: pres && f("President of %s: declare trade", pres), tradeSpend: pres && f("President of %s: spend on trade", pres),
		tradePlace: pres && f("President of %s: place trade", pres), fillOrder: pres && f("%s Presidency: choose who fills orders next", pres),
		administer: governor && f("Governor of %s: administer", governor), administerChoose: governor && f("Governor of %s: choose", governor),
		setupDraft: setupDraftTitle(view),
	};
	return titles[kind] || undefined;
}

// The allies a defence-choice bitmask picks (engine active_allies: this army's active allies in index order).
function defenceAllies(mask, { ally_active, armies, decision }) {
	const active = (army) => ALLIES.map((_, i) => i).filter((i) => ALLY_ARMY[i] === army && ally_active[i] === 1);
	const bits = 32 - Math.clz32(mask);
	const fits = [0, 1, 2].filter((a) => active(a).length >= bits);
	const army = fits.find((a) => armies[a].commander === decision.seat) ?? fits[0];
	return army == null ? [] : active(army).filter((_, k) => mask >> k & 1).map((i) => ALLIES[i]);
}

// What Yes / No mean for each decision kind (a function when the words depend on the position).
const yesNo = (kind, view) => { const pair = YES_NO[kind]; return (typeof pair === "function" ? pair(view) : pair) ?? ["Yes", "No"]; };
const AGREE = [t("Agree"), t("Refuse")];
const YES_NO = {
	deregCall: ["Call the vote", "Do not call it"], boardOfControl: ["Yes", "Dismiss no one"], voteMore: ["Keep voting", "Finish voting"], taxCollectors: ["Play Tax Collectors", "Do not play it"],
	tradeDeclare: ["Declare trade", "Skip trade"], londonPromise: ["Take the card", "Decline"], hirePromise: ["Use the promise", "Ask the guarantor"],
	bonusPromise: ["Claim the bonus", "Decline"], familyExtra: (view) => [extraAction(view) ? f("Take it: %s", extraAction(view).what)
		: view?.ctx?.j === 1 ? t("Take the extra writer") : view?.ctx?.j === 2 ? t("Take it again") : t("Take an extra action"), "Skip it"], firmMerge: ["Propose the merger", "Let the firm be dissolved"], blackmailCancel: ["Cancel it", "Let it stand"],
	royalProtection: ["Discard the law: no loans, expenses cancelled", "Keep the law and take the loans"], chinaTrade: ["Trade in China", "Skip China"],
	coalitionConsent: AGREE, taxCollectorsConsent: AGREE, hireConsent: AGREE, debtConsent: (view) => (view?.ctx != null && !view.ctx.flag && (view.ctx.list?.length ?? 0) === 0 ? [t("Propose the debt"), t("Stop")] : AGREE), oversightConsent: AGREE, firmConsent: AGREE, allyApprove: AGREE,
	firmDividendConsent: ["Accept the forgo plan", "Refuse the forgo plan"], stockBrokerConsent: ["Allow £1 share space", "Use normal prices"],
};

const PLAIN = { administer: "Administer", buildShip: "Build a ship", regiment: "Raise a regiment", dividend: "Pay a dividend", roll: "Roll the dice",
	drawLaw: "Draw a law", skipFavors: "Buy no favors for the rest of this phase", takeDeckTop: "Take the top card of the deck", takeDebt: "Take one more Company debt step", payOne: "Pay one prize now" };

const DONE = { envoy: "Spend nothing", envoyMove: "Finish transfers", governSpend: "Spend nothing", firmsAct: "Finish firm actions", hirePreference: "Do not play it", chairmanSupport: "Done supporting", mergeDrop: "Cancel merger", firmMerge: "Let the firm be dissolved", firmEmergency: "Do not invest",
	firmDividend: "Pay no dividend", crownFavor: "Buy nothing more", deployExhaust: "Do not roll", shipping: "Keep the last £2" };

// A power-marker swap (edge) or an elephant spot (region * 10 + head region + 1, 0 = centre); both arrive as a bare Amount.
// shortcut: edges 0..2 and elephant spots 0..2 collide, tell them apart by the card if that ever shows.
function blackmailTarget(n) {
	if (n >= 3) return n % 10 ? f("Target %s, towards %s", REGIONS[n / 10 | 0], REGIONS[n % 10 - 1]) : f("Target the centre of %s", REGIONS[n / 10 | 0]);
	const [a, b] = [[0, 1], [1, 2], [1, 3]][n];
	return f("Swap %s and %s", TOKENS[a], TOKENS[b]);
}
const AMOUNT = {
	chairmanAllocate: (n, view) => view ? f("Allocate £%s to %s", n, treasuryName(allocationOffice(view), view)) : f("Allocate £%s", n),
	chairmanDebt: (n) => (n ? f("Raise Company debt by %s", n) : t("No new debt")),
	tradeSpend: (n, view) => view ? f("Spend £%s on trade (%s)", n, dice(n - view.ctx.list.length)) : f("Spend £%s on trade", n),
	envoy: (n) => f("Spend £%s on the envoy (%s)", n, dice(n)),
	defenceChoice: (n, view) => defenceChoice(n, view),
	governSpend: (n) => f("Spend £%s", n),
	firmDividendForgo: (n) => (n ? f("Forgo %s", sharesText(n)) : t("Take all dividend")),
	firmPayFrom: (n) => f("Pay £%s from the London treasury", n),
	powerSwap: (n) => f("Swap %s and %s", TOKENS[n >> 2], TOKENS[n & 3]),
	blackmailWindow: blackmailTarget,
};

function seatOrCompany(who, n) { return n === 255 ? t("the Company") : who(n); }

// A favor on the Crown's family board: v.cubes promise cubes gained when positive, paid when negative.
function crownTrade(v, who) {
	const [kind, item] = entry(v.trade), price = cubes(Math.abs(v.cubes));
	if (kind === "take") return f("Take %s from the Crown for %s", ent(item), price);
	if (kind === "cash") return f("Give £3 to the Crown for %s", price);
	if (kind === "pound") return f("Give £1 to the Crown for %s", price);
	if (kind === "takeShare") return f("Take a Company share from the Crown for %s", price);
	if (kind === "giveShare") return v.cubes > 0 ? f("Give a Company share to the Crown for %s", price) : f("Pay %s to give the Crown a Company share", price);
	if (kind === "takeImmatureShare") return f("Take a new Company share from the Crown for %s (cannot invest this turn)", price);
	if (kind === "giveImmatureShare") return v.cubes > 0 ? f("Give a new Company share to the Crown for %s (cannot invest this turn)", price) : f("Pay %s to give the Crown a new Company share (cannot invest this turn)", price);
	if (kind === "removePromise") return f("Remove %s's promise (%s) from the game for %s", who(item.guarantor), PROMISES[item.kind], price);
	return f("Give %s to the Crown for %s", ent(item), price);
}

// Pieces a Commander exhausts (engine Unit), like ones counted together.
function unitsText(units, who) {
	const texts = uniqueBy(units, JSON.stringify).map((unit) => {
		const [kind, i] = entry(unit), n = units.filter((other) => JSON.stringify(other) === JSON.stringify(unit)).length;
		if (kind === "ally") return f("ally %s", ALLIES[i]);
		if (kind === "officer") return n > 1 ? f("%s of %s's officers", n, who(i)) : f("%s's officer", who(i));
		return n > 1 ? f("%s regiments", n) : t("a regiment");
	});
	return texts.join(` ${t("and")} `);
}

// A Crown Handbook favor bought with promise cubes (engine PaidFavor).
const favorPrice = (n) => (n ? cubes(n) : t("free"));
// What it means to have the Crown choose "done".
const CROWN_DONE = { envoy: "Have the Crown send no more Special Envoys", administer: "Have the Crown take no Administer action",
	allyBuy: "Have the Crown buy no ally", deployTarget: "Stop the Crown from deploying again" };
function buyFavor({ favor, cubes: n }, who, _kind, view) {
	const [kind, item] = entry(favor), decision = crownDecision(view);
	const crownChoice = () => describeOption(item, who, decision, crownView(view));
	const what = {
		choose: () => (item === "done" && CROWN_DONE[decision] ? t(CROWN_DONE[decision]) : f("Have the Crown choose “%s”", crownChoice())),
		prevent: () => f("Stop the Crown from choosing “%s”", crownChoice()),
		takeCash: () => t("Take £1 from the Crown"), takePrestige: () => f("Take %s from the Crown", LONDON[item]),
		takeBlackmail: () => t("Take one of the Crown's blackmail cards at random"), consent: () => t("Buy the Crown's consent"),
		invest: () => t("Have the Crown invest in your firm"), bribe: () => t("Bribe the Crown to elect you Chairman"),
		support: () => (n > 1 ? f("Have %s Crown shares support you as Chairman", n) : t("Have 1 Crown share support you as Chairman")),
		hire: () => t("Make the Crown's hiring decision yourself"), moreDebt: () => t("Have the Crown raise 1 more Company debt"),
		lessDebt: () => t("Have the Crown raise 1 less Company debt"), allocate: () => f("Have the Crown allocate £%s to the %s", item.amount, officer(item.office)),
		moreDice: () => t("Have the Crown need 1 more die"), lessDice: () => t("Have the Crown need 1 less die"),
		govern: () => f("Have the Crown choose %s for every Company region", t({ tax: "Tax", ships: "a Company ship", regiments: "a regiment" }[item])),
		fit: () => t("Have the Crown fit one of your ships first"), leaveUnspent: () => t("Have the Crown leave £2 unspent"),
		companyShips: () => (item === 1 ? t("Have the Crown buy 1 Company ship") : f("Have the Crown buy %s Company ships", item || t("no"))),
		sendShip: () => f("Have the Crown place 1 ship in the %s sea", ZONES[item]),
		anotherAlly: () => f("Have the Crown also buy ally %s", ALLIES[item]), deployAgain: () => t("Have the Crown deploy again"),
		exchange: () => f("Have the Crown exhaust %s instead of %s", unitsText(item.exhaust, who), unitsText(item.ready, who)),
		moreDividends: () => t("Have the Crown pay 1 more dividend"), lessDividends: () => t("Have the Crown pay 1 less dividend"),
		denyInvestment: () => t("Deny the Crown's investment in your firm"),
	}[kind];
	return f("%s for %s", what ? what() : t(readable(kind ?? "favor")), favorPrice(n));
}

// One entry per action; v is its payload, who names a seat, kind is the decision being answered.
const ACTIONS = {
	giveCash: (v, who) => f("Give £%s to %s", v.amount, who(v.to)),
	giveEnterprise: (v, who) => f("Give %s to %s", ent(v.item), who(v.to)),
	giveBlackmail: (v, who) => f("Give %s to %s", LONDON[v.card] ?? t("a facedown blackmail card"), who(v.to)),
	giveShare: (v, who) => f("Give a Company share to %s", who(v.to)),
	giveImmatureShare: (v, who) => f("Give a new Company share to %s (cannot invest this turn)", who(v.to)),
	giveFirmShare: (v, who) => f("Give a share in %s's firm to %s", who(v.manager), who(v.to)),
	callPromise: (v, who) => f("Call in %s's promise (%s)", who(v.guarantor), PROMISES[v.kind]),
	givePromise: (v, who) => f("Give %s a promise from %s (%s)", who(v.to), who(v.guarantor), PROMISES[v.kind]),
	giveCubes: (v, who) => f("Give %s to %s", cubes(v.amount), who(v.to)),
	giveButton: (v, who) => f("Give the Player Button to %s", who(v.to)),
	crownTrade,
	buyFavor,
	seat: (v, who, kind, view) => ({
		chairmanSupport: () => f("Support %s for Chairman", who(v)), chairmanPick: () => f("Elect %s Chairman", who(v)),
		mergeDrop: () => view?.merge_excess != null ? f("Remove %s's share from the firm", who(v)) : f("Propose returning one of %s's firm shares", who(v)),
		mergePrimary: () => f("Make %s's firm the primary firm", who(v)),
		firmClash: () => {
			const step = view?.firm_round?.clash?.find(([seat]) => seat === v)?.[1];
			return step ? f("%s first: %s", who(v), firmStep(step, v, who, view)) : f("%s first", who(v));
		},
		oversightAppoint: () => (view ? f("Appoint %s Commander of the %s army", who(v), PRESIDENCIES[view.ctx.target]) : f("Appoint %s Commander", who(v))),
	}[kind]?.() ?? who(v)),
	amount: (v, who, kind, view) => (AMOUNT[kind] ?? ((n) => f("Choose %s", n)))(v, view),
	region: (v) => REGIONS[v],
	order: (v) => f("The %s order", ORDERS[v]),
	office: (v, who, kind) => (kind === "boardOfControl" ? f("Dismiss the %s", officer(v)) : office(v)),
	zone: (v) => f("%s sea", ZONES[v]),
	army: (v, who, kind) => f(kind === "warOfficers" ? "Lose a regiment from the %s army" : kind === "boardOfControl" ? "Dismiss the Commander of the %s army" : "%s army", PRESIDENCIES[v]),
	law: (v) => LAWS[v],
	select: (v, who, kind) => (kind === "fillOrder" ? seatOrCompany(who, v) : kind === "upkeepPay" ? f("Pay £%s upkeep on the £%s prize", UPKEEP[v], PRIZES[v]) : LAWS[v]),
	card: (v, who, kind, view) => (kind === "setupDraft" ? (draftPlayers(view) === 2 ? f("Give %s to the Crown", setupCardName(v)) : f("Keep %s", setupCardName(v)))
		: kind === "warShips" ? f("Lose ship %s", SHIPS[v]) : f("Ship %s", SHIPS[v])),
	policy: (v, who, kind, view) => {
		const stop = view?.vote ? dialStop(v, view) : null;
		return f(v ? "Turn the dial counter-clockwise%s" : "Turn the dial clockwise%s", stop == null ? "" : t(" to ") + policyName(stop));
	},
	play: (v) => f("Play %s", LONDON[v]),
	takeCard: (v) => f("Take %s", LONDON[v]),
	discardCard: (v) => f("Discard %s", LONDON[v]),
	retire: (v) => f("Retire to the £%s prize %s%s (pay £%s, gain %s VP, upkeep £%s)", PRIZES[v.prize], v.from === "firm" ? t("using the firm's supply") : t("from the Pensioners"), v.letters ? t(", with Letters of Introduction") : "", PRIZES[v.prize], PRIZE_VP[v.prize], UPKEEP[v.prize]),
	family: (v) => t({ writer: "Take a writer", officer: "Take an officer", luxury: "Buy a luxury", shipyard: "Buy a shipyard", workshop: "Buy a workshop", share: "Buy a Company share" }[v]),
	writer: (v) => f("Send a writer to %s", PRESIDENCIES[v.presidency]),
	shareSlot: (v) => f("Buy the share on the £%s space", EXCHANGE_PRICES[v]),
	fromPrize: (v) => f("Take it from the £%s prize box", PRIZES[v]),
	hire: (v, who, kind, view) => (view?.ctx.office != null ? f("Hire %s as %s", cand(v.from, who), officer(view.ctx.office)) : f("Hire %s", cand(v.from, who))),
	playHiringPreference: (v, who, kind, view) => (view?.ctx.office != null ? f("Play Hiring Preference: hire %s as %s", cand(v.from, who), officer(view.ctx.office)) : f("Play Hiring Preference: hire %s", cand(v.from, who))),
	move: (v, who) => move(v, who),
	act: (v) => { const [k, i] = entry(v); return k === "governor" ? f("Operate as Governor of %s", REGIONS[i]) : k === "trade" ? t("Operate Trade") : t("Operate as Commander"); },
	fitShip: (v, who) => f("Fit out %s's ship in the %s sea", who(v.owner), ZONES[v.zone]),
	leaseShip: (v) => f("Lease a ship in the %s sea", ZONES[v]),
	buyCompanyShip: (v) => f("Buy a Company ship in the %s sea", ZONES[v]),
	assign: (v) => f("Assign to the %s army", PRESIDENCIES[v.army]),
	appoint: (v, who, kind) => f(kind === "warOfficers" ? "Lose %s's officer from the %s army" : "Appoint %s to the %s army", who(v.seat), PRESIDENCIES[v.army]),
	declare: (v) => f("Declare %s", v),
	exhaust: (v, who) => f("Exhaust %s", unitsText([v], who)),
	buyAlly: (v) => f("Buy ally %s", ALLIES[v]),
	place: (v, who) => (v.owner === 255 ? f("Fill %s with the Company's token", ORDERS[v.order]) : f("Fill %s with %s's writer", ORDERS[v.order], who(v.owner))),
	tax: (v) => t(v.to_company ? "Tax: £2 to the Company" : "Tax: £2 to the Presidency"),
	cast: (v, who, kind, view) => castText(v.dir, v.cash, view),
	useVoter: (v, who, kind, view) => f("Vote %s %s with %s", t(v[0] === "for" ? "for" : "against"), voted(view), ent(v[1].ent)),
	coalition: (v, who, kind, view) => f("Back %s's votes against %s with %s", who(v.to), voted(view), cashText(v.cash, view)),
	return: (v) => { const [k, i] = entry(v); return f("Give up %s", k === "ent" ? ent(i) : k === "prize" ? f("the piece on the £%s prize (lose %s VP)", PRIZES[i], PRIZE_VP[i]) : t(k === "share" ? "a Company share" : "the Chairman's share")); },
	formFirm: (v) => f("Start your own firm: %s (it begins with £5)", source(v.with)),
	invest: (v, who, kind, view) => f("Invest in %s's firm: %s, adds £5 and a firm share%s", who(v.manager), source(v.with), v.manager === view?.decision.seat || kind === "firmEmergency" ? "" : t(" (needs their OK)")),
	firmShip: (v, who, kind, view) => f("Fit a ship from %s's shipyard for the firm, £%s from its London treasury%s", who(v.owner), lawOn(view, "ship_subsidy") ? 2 : 3, v.owner === v.manager ? "" : t(" (needs their OK)")),
	buyback: (v, who, kind, view) => {
		const fatigued = view?.ships?.[v.ship]?.fatigued;
		if (fatigued == null) return f("Buy ship %s back from the Company for the firm", SHIPS[v.ship]);
		return f("Buy ship %s back from the Company for the firm, £%s from its London treasury", SHIPS[v.ship], fatigued ? 2 : 3);
	},
	takeover: (v, who) => f("Hostile takeover of %s's firm (needs its shareholders' OK)", who(v.manager)),
	merge: (v, who) => f("Merge your firm with %s's (every shareholder must agree)", who(v.with)),
	mergeMany: (v, who) => f("Merge with %s (every shareholder must agree)", nameList(v.with.map(who))),
	dissolve: (v, who, kind, view) => f("Dissolve %s (all shareholders must agree)", v.manager === view?.decision.seat ? t("your firm") : f("%s's firm", who(v.manager))),
	strategy: (v) => (v.zone == null ? t("Hobnob: do not trade this turn") : f("Trade in the %s sea with £%s", ZONES[v.zone], v.cash)),
	fill: (v) => f("Fill %s", ORDERS[v]),
};

// What a vote is for: the passed-in view tells Deregulation from a law (history rows have no view).
const voted = (view) => (view?.vote && view.vote.law == null ? t("Deregulation") : t("the law"));
const cashText = (cash, view) => (votePrice(view) === 1 ? f("£%s", cash) : f("%s votes (£%s)", cash, cash * votePrice(view)));
export const castText = (dir, cash, view) => {
	const side = t(dir === "for" ? "for" : "against");
	return !cash ? f("Vote %s %s", side, voted(view)) : votePrice(view) === 1 ? f("Cast £%s %s %s", cash, side, voted(view)) : f("Cast %s votes (£%s) %s %s", cash, cash * votePrice(view), side, voted(view));
};
const EXCHANGE_PRICES = [2, 3, 3, 4, 5]; // data.rs EXCHANGE, board geometry order
function defenceChoice(n, view) {
	const q = view?.defence_ask;
	if (!q) return f("Choose %s", n);
	if (q.order) return f("Defend %s first", REGIONS[n]);
	const allies = defenceAllies(n, view);
	return !n ? t("Exhaust no ally") : allies.length ? f("Exhaust ally %s", allies.join(" and ")) : f("Choose %s", n);
}
const source = (s) => t(s === "companyShare" ? "give up a Company share" : "flip one of your workshops");
function cand({ owner, from }, who) {
	const [k, v] = entry(from), o = who(owner);
	if (k === "office") return f("%s's %s", o, officer(v));
	if (k === "writer") return f("%s's writer in %s", o, PRESIDENCIES[v]);
	if (k === "officer") return f("%s's officer in the %s army", o, PRESIDENCIES[v]);
	if (k === "commander") return f("%s, Commander of the %s army", o, PRESIDENCIES[v]);
	return k === "training" ? f("%s's officer in training", o) : f("%s's share in the Court", o);
}
function move({ piece, from, to }, who) {
	const [k, i] = entry(piece);
	if (k === "writer") return f("Move %s's writer from %s to %s", who(i), PRESIDENCIES[from], PRESIDENCIES[to]);
	if (k === "officer") return f("Move %s's officer from the %s army to the %s army", who(i), PRESIDENCIES[from], PRESIDENCIES[to]);
	if (k === "regiment") return f("Move a regiment from the %s army to the %s army", PRESIDENCIES[from], PRESIDENCIES[to]);
	const what = k === "ship" ? f("ship %s", SHIPS[i]) : k === "companyShip" ? t("a Company ship") : t("an Extra ship");
	return f("Move %s from the %s sea to the %s sea", what, ZONES[from], ZONES[to]);
}

// Fallback for a shape this file does not know: readable key and values.
function describeValue(key, value, playerName) {
	if (SEAT_FIELDS.has(key) && typeof value === "number") return playerName(value);
	if (value && typeof value === "object") {
		const parts = Array.isArray(value)
			? value.map((item) => describeValue("", item, playerName))
			: Object.entries(value).map(([field, item]) => `${t(readable(field))} ${describeValue(field, item, playerName)}`);
		return parts.join(", ");
	}
	return typeof value === "string" ? t(readable(value)) : String(value);
}

// The engine's actions are serde externally tagged: "done" or { giveCash: { from, to, amount } }.
// kind is the decision being answered; Yes, No and Amount mean different things per kind.
export function describeOption(option, playerName, kind, view) {
	if (typeof option === "string") {
		if (option === "done") {
			if (kind === "blackmailWindow" && view?.bm_card != null) return t("Cancel blackmail");
			return t(DONE[kind] ?? "Done");
		}
		if (option === "setupDraft") return t("a setup card (hidden)");
		if (option === "roll" && kind === "deployExhaust" && view?.deploy) return f("Roll %s", dice(view.deploy.force - view.deploy.strength));
		const [yes, no] = yesNo(kind, view);
		if (option === "yes" || option === "no") return t(option === "yes" ? yes : no);
		return t(PLAIN[option] ?? readable(option));
	}
	const [[key, value]] = Object.entries(option);
	return ACTIONS[key]?.(value, (seat) => playerName(seat) ?? f("Seat %s", seat + 1), kind, view) ?? `${t(readable(key))}: ${describeValue(key, value, playerName)}`;
}

// Engine Office (serde: "chairman" | {president: n} | {governor: n}) -> Office::ix.
export function officeIndex(office) {
	if (typeof office === "string") return { chairman: 0, trade: 1, shipping: 2, military: 3, governorGeneral: 7, china: 8 }[office];
	if ("president" in office) return 4 + office.president;
	return 9 + office.governor;
}

// The board/card element a player clicks for an option, or null for a plain button.
// Keys: debt:n (n steps on the Company Debt track), chip:n (amount chip beside an office box), spend:office (spend popover on the box), writers:p (a Presidency's Writers box), region:i, order:i, zone:i, army:i, office:i, london:i (London card id), law:i, seat:i, exchange:i (Stock Exchange space), dial:i (dial space).
// The view is only needed where the target depends on the position (dial stop, the operating army).
export function optionTarget(option, view) {
	if (option === "takeDebt") return "debt:1"; // one more step on the Company Debt track
	const governed = ["administer", "administerChoose"].includes(view?.decision?.kind) ? view.ctx.target : null; // the region whose Governor administers
	if (option === "administer" || option === "buildShip") return governed == null ? null : `region:${governed}`;
	if (option === "regiment") return governed == null ? null : `army:${view.regions[governed].ctrl}`;
	if (typeof option !== "object") return null;
	const [[kind, value]] = Object.entries(option);
	if (["region", "order", "zone", "army"].includes(kind)) return `${kind}:${value}`;
	if (kind === "office") return `office:${officeIndex(value)}`;
	if (kind === "place") return `order:${value.order}`;
	if (kind === "play") return `london:${value}`;
	if (kind === "select" && view?.decision?.kind === "fillOrder") return value === 255 ? null : `seat:${value}`; // a player's board; the Company is a button
	if (kind === "select" && view?.decision?.kind === "upkeepPay") return `prize:${value}`;
	if (kind === "select" || kind === "law") return `law:${value}`;
	if (kind === "act") return operating(view) ? `office:${4 + PRESIDENCIES.indexOf(operating(view))}` : null; // the Presidency box: Trade, Commander or a Governor
	if (kind === "tax") return governed == null ? null : `office:${4 + view.regions[governed].ctrl}`; // £2 to the Company or to the Presidency's treasury
	if (kind === "buyFavor") {
		const [favor, item] = entry(value.favor);
		if (favor === "takePrestige") return `london:${item}`;
		if (favor === "sendShip") return `zone:${item}`;
		if (favor === "anotherAlly") return `ally:${item}`;
		// Bought choices use the underlying board or card target.
		if (["choose", "prevent"].includes(favor)) return optionTarget(item, crownView(view));
		if (favor === "govern") return "office:7";
		if (favor === "exchange") return operating(view) ? `army:${PRESIDENCIES.indexOf(operating(view))}` : null;
		if (favor !== "allocate") return null;
		return `office:${item.office === "trade" && view?.offices?.[7].in_play ? 7 : officeIndex(item.office)}`; // a Governor General uses the Director of Trade's treasury
	}
	if (kind === "formFirm") return `seat:${view.decision.seat}`; // your own player board
	if (kind === "seat") return view?.decision?.kind === "firmClash" ? null : `seat:${value}`; // the clashing steps are spelled out on buttons
	if (kind === "assign") return `army:${value.army}`;
	if (kind === "writer") return `writers:${value.presidency}`; // the Writers box of the Presidency
	if (["fitShip", "leaseShip", "buyCompanyShip"].includes(kind)) return `zone:${kind === "fitShip" ? value.zone : value}`;
	if (kind === "buyAlly") return `ally:${value}`;
	if (["takeCard", "discardCard"].includes(kind)) return `london:${value}`;
	if (kind === "fill") return `order:${value}`;
	if (kind === "appoint") return `army:${value.army}`;
	if (kind === "fromPrize") return `prize:${value}`;
	if (kind === "retire") return `prize:${value.prize}`;
	if (kind === "useVoter") return entKey(value[1].ent);
	if (kind === "return") return value.ent ? entKey(value.ent) : value.prize != null ? `prize:${value.prize}` : null;
	if (kind === "amount" && view?.defence_ask?.order) return `region:${value}`; // defence order: the region to defend first
	if (kind === "amount" && view?.decision?.kind === "blackmailWindow" && value >= 3) return `region:${value / 10 | 0}`; // elephant spot: the region, then which way
	if (kind === "amount") return amountTarget(value, view);
	if (kind === "shareSlot") return `exchange:${value}`;
	if (kind === "policy") return view?.vote ? dialKey(value, view) : null;
	if (kind === "exhaust" && view?.defence_ask?.army != null) return value.ally != null ? `ally:${value.ally}` : `army:${view.defence_ask.army}`;
	if (kind === "exhaust") return value.officer != null ? `seat:${value.officer}` : value.ally != null ? `ally:${value.ally}` : value === "regiment" && operating(view) ? `army:${PRESIDENCIES.indexOf(operating(view))}` : null;
	if (kind === "hire" || kind === "playHiringPreference") return candTarget(value.from.from);
	if (kind === "move") return moveTarget(value);
	if (["invest", "firmShip", "buyback", "takeover", "dissolve"].includes(kind)) return `firm:${value.manager}`;
	if (kind === "merge") return `firm:${value.with}`;
	if (kind === "mergeMany") return null; // a strip button: several firms cannot share one board target
	return null;
}

// Amounts with a place on the board: Debt track spaces (value = steps), chips beside an office box (up to 6 amounts) or one spend popover on the box.
// The others (firm dividend, London treasury share, defence allies, blackmail targets) have no anchor and stay in the strip.
const SPEND_OFFICE = { envoy: 1, governSpend: 7 };
// Chairman allocation order: Director of Trade, Manager of Shipping, the three Presidencies.
// The engine names the treasury being funded in ctx.office; the index fallback serves older views.
const ALLOCATION_OFFICES = [1, 2, 4, 5, 6];
const allocationOffice = (view) => (view?.ctx?.office != null ? officeIndex(view.ctx.office) : ALLOCATION_OFFICES[view?.ctx?.n ?? 0] ?? 6);
// The Governor General spends the Director of Trade's treasury.
export const treasuryName = (index, view) => officeName(index === 1 && view?.offices?.[7]?.in_play ? 7 : index);
// Whether another Company Debt advance needs the shareholders (engine debt_consent).
export function debtNote(view) {
	const c = view?.debtConsent;
	if (!c) return "";
	const poll = !c.others ? t("You hold every Company share, so no one else has to agree.")
		: c.own * 2 > c.total ? f("Your own %s of %s shares are enough: it passes whatever the others answer.", c.own, c.total)
			: f("Shareholders must agree: it needs more than half of the %s shares and you hold %s.", c.total, c.own);
	return c.free > 1 ? f("The next %s advances need no consent.", c.free) + " " + t("After that:") + " " + poll[0].toLowerCase() + poll.slice(1)
		: c.free ? t("The next advance needs no consent.") + " " + t("After that:") + " " + poll[0].toLowerCase() + poll.slice(1) : poll;
}
export const CHIP_MAX = 6;
export const optionAmount = (option) => option?.amount ?? option?.buyFavor?.favor.choose?.amount ?? option?.buyFavor?.favor.prevent?.amount;
export function amountOffice(view) {
	const kind = crownDecision(view) ?? view?.decision?.kind;
	if (kind === "chairmanAllocate") return allocationOffice(view);
	if (kind === "tradeSpend") {
		const presidency = operating(view);
		return presidency == null ? 1 : 4 + PRESIDENCIES.indexOf(presidency);
	}
	return SPEND_OFFICE[kind];
}
function amountTarget(n, view) {
	if (view?.decision?.kind === "chairmanDebt") return `debt:${n}`; // 0 = stay: the pawn's own space
	const office = amountOffice(view);
	if (office == null) return null;
	const options = view.options?.length ? view.options : view.publicOptions ?? []; // off-turn viewers have only the public ones
	return options.filter((o) => optionAmount(o) != null).length > CHIP_MAX ? `spend:${office}` : `chip:${n}`;
}

const dialKey = (dir, view) => { const stop = dialStop(dir, view); return stop == null ? null : `dial:${stop}`; };

// Engine Ent (serde {shipyard: i} etc.) -> the enterprise card; prestige cards are London cards.
function entKey(ent) {
	const [[kind, n]] = Object.entries(ent);
	return kind === "prestige" ? `london:${n}` : `ent:${kind}:${n}`;
}

function candTarget(from) {
	if (typeof from === "string") return null;
	const [[kind, n]] = Object.entries(from);
	if (kind === "office") return `office:${officeIndex(n)}`;
	if (kind === "writer") return `writers:${n}`;
	return `army:${n}`; // officer, commander
}

// A move is clicked at its destination; the chooser then names the piece.
function moveTarget({ piece, to }) {
	const kind = typeof piece === "string" ? piece : Object.keys(piece)[0];
	if (kind === "writer") return `writers:${to}`;
	return ["officer", "regiment"].includes(kind) ? `army:${to}` : `zone:${to}`;
}

const PIECE_NOUN = { writer: "writer", officer: "officer", commander: "commander", training: "officer in training", office: "officeholder", court: "share" };
const swap = (n) => f("%s ↔ %s", TOKENS[n >> 2], TOKENS[n & 3]);
const FIRM_SOURCE = (s) => t(s === "companyShare" ? "give up a Company share" : "flip a workshop");
const moveChip = ({ piece, from }, who) => {
	const [k, i] = entry(piece);
	if (k === "writer") return { seat: i, text: f("%s's writer from %s", who(i), PRESIDENCIES[from]) };
	if (k === "officer") return { seat: i, text: f("%s's officer from %s", who(i), PRESIDENCIES[from]) };
	if (k === "regiment") return { text: f("Regiment from %s", PRESIDENCIES[from]) };
	return { text: k === "ship" ? f("Ship %s (%s)", SHIPS[i], ZONES[from]) : f("%s ship (%s)", k === "companyShip" ? t("Company") : t("Extra"), ZONES[from]) };
};
const ENTERPRISES = Object.fromEntries(["luxury", "shipyard", "workshop"].map((kind) => [kind, mini.find((c) => c.kind === kind)]));
// What an enterprise is worth once bought, from the printed card.
export function enterpriseWorth(kind) {
	const card = ENTERPRISES[kind];
	return card ? [card.income && f("£%s income a turn", card.income), card.votes && (card.votes === 1 ? t("1 vote") : f("%s votes", card.votes)), card.vp && f("%s VP", card.vp)].filter(Boolean).join(" · ") : "";
}
// What a family action costs now: £0 for a writer or officer, the cheapest free space for a share (engine flow.rs, data.rs).
export function familyPrice(action, view) {
	if (action === "share") return Math.min(...EXCHANGE_PRICES.filter((_, i) => view.exchange[i] == null));
	if (action === "workshop") return lawOn(view, "industry_subsidy") && view.players[view.decision.seat]?.marker !== "workshop" ? 3 : 5;
	return { luxury: 4, shipyard: 2 }[action] ?? 0;
}
// The short form of an option: what differs between the choices at one click target (a player's seat dot and name, an amount, a verb).
// The full sentence stays the aria-label/title (describeOption).
const SHORT = {
	family: (v, who, kind, view) => ({ text: `${describeOption({ family: v }, who, kind, view)}${familyPrice(v, view) ? ` · £${familyPrice(v, view)}` : ""}` }),
	buyFavor: ({ favor, cubes: n }, who, _kind, view) => {
		const price = n === 1 ? t("1 cube") : n ? f("%s cubes", n) : t("free");
		const [kind, item] = entry(favor);
		const plain = { denyInvestment: "Deny investment", takeCash: "Take £1", takeBlackmail: "Take blackmail", consent: "Consent", invest: "Invest in my firm",
			bribe: "Elect me Chairman", hire: "Choose the hire", moreDebt: "+1 debt", lessDebt: "−1 debt", moreDice: "+1 die", lessDice: "−1 die",
			fit: "Fit my ship first", leaveUnspent: "Leave £2 unspent", deployAgain: "Deploy again", moreDividends: "+1 dividend", lessDividends: "−1 dividend" };
		let short;
		if (plain[kind]) short = { text: t(plain[kind]) };
		else if (kind === "allocate") short = { text: `£${item.amount}` };
		else if (kind === "govern") short = { text: t({ tax: "Tax", ships: "Company ships", regiments: "Regiments" }[item]) };
		else if (kind === "exchange") short = { text: f("%s → %s", unitsText(item.ready, who), unitsText(item.exhaust, who)) };
		else if (kind === "support") short = { text: f("Support with %s", sharesText(n)) };
		else if (kind === "companyShips") short = { text: f("%s Company ships", item) };
		else if (kind === "sendShip") short = { text: t("Send a ship") };
		else if (kind === "anotherAlly") short = { text: t("Buy this ally too") };
		else if (kind === "takePrestige") short = { text: t("Take this card") };
		else if (["choose", "prevent"].includes(kind)) {
			short = item === "done" ? { text: t({ envoy: "No envoy", administer: "No administration", allyBuy: "No ally", deployTarget: "Stop deploying" }[crownDecision(view)] ?? "Stop") }
				: item?.amount != null ? { text: `£${item.amount}` } : shortOption(item, who, crownDecision(view), crownView(view));
			if (kind === "prevent") short = { ...short, text: f("Stop: %s", short.text) };
		}
		return short && { ...short, text: f("%s · %s", short.text, price) };
	},
	hire: (v, who) => ({ seat: v.from.owner, text: who(v.from.owner) }),
	playHiringPreference: (v, who) => ({ seat: v.from.owner, text: who(v.from.owner) }),
	exhaust: (v, who) => ({ text: unitsText([v], who) }),
	appoint: (v, who, kind) => ({ seat: v.seat, text: kind === "warOfficers" ? t("Officer") : who(v.seat) }),
	army: (v, who, kind) => (kind === "warOfficers" ? { text: t("Regiment") } : undefined),
	move: (v, who) => moveChip(v, who),
	fitShip: (v, who, kind, view) => ({ seat: v.owner, text: f("Fit out %s's ship · £%s", who(v.owner), lawOn(view, "ship_subsidy") ? 2 : 3) }), // engine fit_cost
	leaseShip: () => ({ text: t("Lease · £2") }),
	buyCompanyShip: () => ({ text: t("Buy a Company ship · £5") }),
	invest: (v) => ({ text: f("Invest: %s", FIRM_SOURCE(v.with)) }),
	firmShip: (v, who) => ({ seat: v.owner, text: f(v.owner === v.manager ? "Fit a ship from your yard · £3" : "Fit a ship from %s's yard · £3", who(v.owner)) }),
	buyback: (v, who, kind, view) => ({ text: f("Buy back ship %s · £%s", SHIPS[v.ship], view.ships[v.ship]?.fatigued ? 2 : 3) }),
	takeover: () => ({ text: t("Hostile takeover") }),
	merge: () => ({ text: t("Merge") }),
	mergeMany: (v, who) => ({ text: f("Merge with %s", nameList(v.with.map(who))) }),
	dissolve: () => ({ text: t("Dissolve") }),
	seat: (v, who, kind, view) => {
		const step = kind === "firmClash" && view?.firm_round?.clash?.find(([seat]) => seat === v)?.[1];
		return step ? { text: `${who(v)}: ${shortOption(step, who, "firmsAct", view).text}` } : undefined;
	},
	coalition: (v, who) => ({ seat: v.to, text: f("Back %s's votes", who(v.to)) }),
	useVoter: (v) => ({ text: t(v[0] === "for" ? "For" : "Against") }),
	retire: (v) => ({ text: (v.from === "firm" ? t("Firm's supply") : t("Pensioners")) + (v.letters ? t(" + Letters") : "") }),
	takeCard: () => ({ text: t("Take") }),
	discardCard: () => ({ text: t("Discard") }),
	formFirm: (v, who, kind, view) => { const cubes = view?.crown == null ? 0 : Math.min(3, view.cubes[view.decision.seat]); return { text: f("Start a firm: %s", FIRM_SOURCE(v.with)) + (cubes ? ` · −${cubes === 1 ? t("1 cube") : f("%s cubes", cubes)}` : "") }; },
	place: (v, who) => (v.owner === 255 ? { text: t("The Company's token") } : { seat: v.owner, text: who(v.owner) }),
	act: (v) => { const [k, i] = entry(v); return { text: k === "governor" ? f("Governor of %s", REGIONS[i]) : t(k === "trade" ? "Trade" : "Commander") }; },
	amount: (v, who, kind) => (kind === "powerSwap" ? { text: swap(v) } : kind === "blackmailWindow" ? blackmailShort(v) : kind === "firmPayFrom" ? { text: f("£%s", v) } : kind === "firmDividendForgo" ? { text: v ? f("Forgo %s", sharesText(v)) : t("Forgo none") } : undefined),
	select: (v, who, kind) => (kind === "upkeepPay" ? { text: f("Pay £%s upkeep", UPKEEP[v]) } : kind === "fillOrder" && v === 255 ? { text: t("The Company") } : undefined),
	return: (v) => (v.prize != null ? { text: f("Give up the piece (−%s VP)", PRIZE_VP[v.prize]) } : undefined),
};
function blackmailShort(n) {
	if (n < 3) return { text: swap([[0, 1], [1, 2], [1, 3]][n].reduce((a, b) => a << 2 | b)) };
	return { text: n % 10 ? f("Towards %s", REGIONS[n % 10 - 1]) : t("Centre") };
}
// Yes/No buttons whose full sentence is long; the instruction says the rest.
const SHORT_YES_NO = { familyExtra: { yes: "Take it" }, royalProtection: { yes: "Discard the law", no: "Keep it, take the loans" } };
// { seat?, text }: the short chip/button for an option; the long text when nothing shorter is known.
export function shortOption(option, who, kind, view) {
	const [[key, value]] = typeof option === "string" ? [[option]] : Object.entries(option);
	if (kind === "crownFavor" && option === "done") return { text: t("Continue") };
	if (kind === "crownFavor" && option === "skipFavors") return { text: t("Skip phase favors") };
	const name = (seat) => who(seat) ?? f("Seat %s", seat + 1);
	const short = typeof option === "object" ? SHORT[key]?.(value, name, kind, view) : SHORT_YES_NO[kind]?.[option] && { text: t(SHORT_YES_NO[kind][option]) };
	return short || { text: describeOption(option, who, kind, view) };
}
// Short chips for the options at one target; a clash (same text twice) falls back to each full sentence.
export function chipsFor(options, who, kind, view) {
	const chips = options.map((option) => ({ option, ...shortOption(option, who, kind, view), label: describeOption(option, who, kind, view) }));
	return new Set(chips.map((c) => c.text)).size === chips.length ? chips : chips.map((c) => ({ ...c, text: c.label }));
}
// What is being asked once a click opens a chooser (the instruction while the bubble is open), or null for the decision's own title.
export function pickQuestion(options, who, kind, view) {
	const [[key, v]] = Object.entries(options[0]);
	const name = (seat) => who(seat) ?? f("Seat %s", seat + 1);
	const ofKey = { hire: "", playHiringPreference: t("Hiring Preference: ") }[key];
	if (ofKey != null) { const as = view?.ctx?.office != null ? f(" as %s", officer(view.ctx.office)) : ""; return ofKey + f("Hire whose %s%s?", t(PIECE_NOUN[entry(v.from.from)[0]] ?? "piece"), as); }
	if (key === "exhaust" && kind === "defenceChoice") return f("Exhaust what? %s strength still needed.", view.defence_ask.need);
	if (v.favor?.govern) return t("Choose for every Company region.");
	if (v.favor?.exchange) return t("Choose what the Crown exhausts instead.");
	if (key === "buyFavor" && typeof v.favor === "string") return null; // a plain button (e.g. denyInvestment)
	const bought = v.favor?.choose ?? v.favor?.prevent; // a choice bought or stopped for the Crown asks what the choice asks
	if (bought) return pickQuestion([bought], who, crownDecision(view), crownView(view));
	if (kind === "warOfficers" && ["appoint", "army"].includes(key)) return f("Lose what from the %s army?", PRESIDENCIES[key === "army" ? v : v.army]);
	if (key === "appoint") return f("Appoint whom Commander of the %s army?", PRESIDENCIES[v.army]);
	if (key === "move") { const to = ["writer"].includes(entry(v.piece)[0]) ? PRESIDENCIES[v.to] : ["officer", "regiment"].includes(entry(v.piece)[0]) ? f("the %s army", PRESIDENCIES[v.to]) : f("the %s sea", ZONES[v.to]); return f("Move what to %s?", to); }
	if (["fitShip", "leaseShip", "buyCompanyShip"].includes(key)) return f("What to do in the %s sea?", ZONES[key === "fitShip" ? v.zone : v]);
	if (key === "mergeMany") return f("Merge with %s?", nameList(v.with.map(name)));
	if (["invest", "firmShip", "buyback", "takeover", "dissolve", "merge"].includes(key)) {
		const manager = key === "merge" ? v.with : v.manager;
		return manager === view?.decision.seat ? t("Your firm: what to do?") : f("%s's firm: what to do?", name(manager));
	}
	if (key === "useVoter") return f("Vote %s with %s?", voted(view), ent(v[1].ent));
	if (key === "retire") return f("Retire to the £%s prize: where from?", PRIZES[v.prize]);
	if (["takeCard", "discardCard"].includes(key)) return f("What to do with %s?", LONDON[v]);
	if (key === "amount" && kind === "blackmailWindow" && v >= 3) return f("Target %s: which way?", REGIONS[v / 10 | 0]);
	return null;
}

// A yes/no answer as a past-tense clause (the actor goes in front); `view` is the position the answer was given in, when known.
const ANSWERS = {
	deregCall: ["called the Deregulation vote", "did not call the Deregulation vote"], voteMore: ["kept voting", "finished voting"],
	coalitionConsent: ["let the coalition use their votes", "kept their votes out of the coalition"], taxCollectors: ["played Tax Collectors", "kept Tax Collectors"],
	taxCollectorsConsent: ["agreed to the window tax from Tax Collectors", "refused the window tax from Tax Collectors"], tradeDeclare: ["declared trade", "skipped trade"],
	londonPromise: ["spent a promise to take the London card", "left the London card to the guarantor"], hireConsent: ["agreed to the hire", "refused the hire"],
	hirePromise: ["spent a promise instead of asking for consent", "asked the guarantor for consent"], bonusPromise: ["claimed the bonus with a promise", "left the bonus"],
	familyExtra: ["took the extra family action", "skipped the extra family action"], firmMerge: ["proposed the merger", "let the firm be dissolved"],
	blackmailCancel: ["cancelled the blackmail", "let the blackmail stand"], royalProtection: ["discarded Royal Protection", "kept Royal Protection and took the loans"],
	chinaTrade: ["traded in China", "skipped China trade"], debtConsent: ["agreed to more Company debt", "refused more Company debt"],
	oversightConsent: ["accepted the appointment", "refused the appointment"], firmConsent: ["agreed to the firm deal", "refused the firm deal"], allyApprove: ["approved the ally purchase", "refused the ally purchase"],
	boardOfControl: ["took part", "dismissed no one"],
	firmDividendConsent: ["accepted the forgo plan on the firm dividend", "refused the forgo plan on the firm dividend"],
	stockBrokerConsent: ["allowed the £1 Stock Broker share space", "refused the £1 Stock Broker share space"],
};
function answerText(row, who, view) {
	const [yes, no] = ANSWERS[row.kind] ?? ["said yes", "said no"], text = row.choice === "yes" ? yes : no;
	const nep = nepotism(view, who), card = view?.bm_attempt;
	const deal = row.kind === "firmConsent" && consent(view, who);
	if (deal) return `${t(text)} (${deal.who}: ${deal.text})` + (mergeFirms(...view.firm_prop) && view.merge_returns?.length ? `. ${mergerReturns(view, who)}` : "");
	if (row.kind === "stockBrokerConsent" && view?.stock_broker?.requester != null) {
		const requester = who(view.stock_broker.requester);
		return row.choice === "yes"
			? f("allowed %s to use Stock Broker at £1 per share space", requester)
			: f("refused %s the Stock Broker £1 share space (normal Exchange prices apply)", requester);
	}
	if (row.kind === "hireConsent" && nep) return f(row.choice === "yes" ? "agreed to %s hiring their %s as %s" : "refused to let %s hire their %s as %s", nep.hirer, nep.piece, nep.as);
	if (row.kind === "hirePromise" && nep) return f("%s (hiring their %s as %s)", t(text), nep.piece, nep.as);
	if (row.kind === "blackmailCancel" && card) return f("%s: %s played by %s", t(text), LONDON[card[0]], who(card[1]));
	if (row.kind === "bonusPromise" && view?.bonus_log?.[view.ctx.cur]) { const [ix, seat] = view.bonus_log[view.ctx.cur]; return f("%s (%s's bonus as %s)", t(text), who(seat), officeName(ix)); }
	return t(text);
}
// What changes hands in a deal, without its players: "£3 and 2 Company shares".
const ITEMS = {
	giveCash: (v) => `£${v.amount}`,
	giveEnterprise: (v) => ent(v.item),
	giveBlackmail: (v) => LONDON[v.card] ?? t("a facedown blackmail card"),
	giveShare: (v, who, n) => (n === 1 ? t("a Company share") : f("%s Company shares", n)),
	giveImmatureShare: (v, who, n) => (n === 1 ? t("a new Company share") : f("%s new Company shares", n)),
	giveFirmShare: (v, who, n) => (n === 1 ? f("a share in %s's firm", who(v.manager)) : f("%s shares in %s's firm", n, who(v.manager))),
	givePromise: (v, who) => f("a promise from %s (%s)", who(v.guarantor), t(PROMISES[v.kind])),
	giveCubes: (v) => cubes(v.amount),
	giveButton: () => t("the Player Button"),
};
export const itemText = (item, who, n = 1) => { const [kind, v] = entry(item); return ITEMS[kind](v, who, n); };
const itemsText = (items, who) => nameList(groupItems(items).map(({ item, n }) => itemText(item, who, n)));
// One history row as a sentence: who did what to whom. `row.before` is the position the choice was made in (the replay data).

// Board/card/player targets a history row points at; falls back to the acting player's board.
export function historyTargets(row, view) {
	const keys = [];
	const add = (key) => {
		if (key && !keys.includes(key)) keys.push(key);
	};
	if (row && row.choice != null) {
		const context = {
			...(view ?? {}),
			...(row.before ?? {}),
			decision: row.before?.decision ?? { kind: row.kind },
		};
		if (!context.regions && view?.regions) context.regions = view.regions;
		try {
			add(optionTarget(row.choice, context));
		} catch {
			// A missing positional detail only means this row has no board target.
		}
	}
	if (!keys.length && row?.seat != null) add(`seat:${row.seat}`);
	return keys;
}

export function historyLabel(row, playerName = (seat) => String(seat), wholeView = null) {
	if (row.kind === "start") return t("Game started");
	const who = (seat) => playerName(seat) ?? f("Seat %s", seat + 1), actor = row.seat == null ? "" : who(row.seat) + " ";
	const before = row.before?.config || !wholeView?.config ? row.before : { ...(row.before ?? {}), config: wholeView.config };
	if (row.kind === "rewind") return (row.seat === 255 ? t("An admin") : row.seat == null ? "" : who(row.seat)) + " " + t("rewound the game");
	if (row.kind === "resign") return actor + t("resigned");
	if (row.kind === "kickout") return actor + t("was kicked out");
	if (row.choice?.firmPlans) {
		// answers a merger asked its own proposer for (a seat, a prize piece) are part of that step
		const steps = ([seat, plan]) => plan.filter((a) => a.seat == null && a.fromPrize == null).map((a) => firmStep(a, seat, who, before)).join(", ") || t("nothing");
		return t("Firm investments revealed") + (row.choice.firmPlans.length ? ": " : "") + row.choice.firmPlans.map((entry) => f("%s: %s", who(entry[0]), steps(entry))).join(" · ");
	}
	if (row.choice === "giveBlackmail") return actor + t("gave a blackmail card");
	if (row.choice?.deal) {
		const { from, to, give, take } = row.choice.deal;
		const sides = [[from, give], [to, take]].filter(([, items]) => items.length);
		return [actor + f("accepted a deal with %s.", who(from)), ...sides.map(([seat, items]) => f("%s gave %s.", who(seat), itemsText(items, who)))].join(" ");
	}
	if (row.choice === "strategy") return actor + t("committed a sealed firm strategy");
	if (row.choice === "setupDraft") return actor + t("chose a setup card privately");
	if (row.choice == null) return actor + decisionTitle(row.kind, before, who);
	if (row.choice === "yes" || row.choice === "no") return actor + answerText(row, who, before);
	const hire = typeof row.choice === "object" && row.choice.hire;
	const filling = before?.ctx?.office != null && officer(before.ctx.office);
	if (hire && filling) {
		const [k] = entry(hire.from.from), piece = hire.from.owner === row.seat ? f("their %s", pieceText(hire.from)) : cand(hire.from, who);
		return actor + (k === "office" ? f("promoted %s to %s", piece, filling) : f("hired %s as %s", piece, filling));
	}
	return actor + f("chose: %s", describeOption(row.choice, who, row.kind, before));
}

// Office index order of the engine's Office::ix.
const OFFICES = ["Chairman", "Director of Trade", "Manager of Shipping", "Military Affairs",
	"President of Bombay", "President of Madras", "President of Bengal", "Governor General", "Superintendent of Trade in China"];
export const officeName = (index) => (index >= OFFICES.length ? f("Governor of %s", REGIONS[index - OFFICES.length]) : t(OFFICES[index]));

// One plain instruction per decision kind: what to do and where (rulebook wording). Kinds not listed fall back to placeHint.
const HINTS = {
	deregCall: "The Prime Minister may call a special session now to vote on Deregulation. {Y} opens that vote before the London Season; {N} goes straight on.",
	vote: "Vote For or Against in the ballot below with cash and enterprises, or pass.",
	voteMore: "{Y}: another round where players may add cash votes (£1 = 1 vote). {N}: the votes are counted now.",
	coalitionConsent: "Each player may cast votes on behalf of another player with that player's consent, if they voted against the law (or commit to) and count those votes toward the Opposition Leader. {Y} accepts; {N} refuses and the caster gets their cash back.",
	hire: "Click the highlighted office, army or Writers box to hire there.",
	hireConsent: "Nepotism: a player may hire their own family member only if every other candidate agrees. {Y}: the hire stands. {N}: it is blocked.",
	hirePromise: "Hiring your own family member needs the guarantor's consent. {Y}: their \"consent for nepotism\" promise is spent and no one is asked. {N}: the guarantor is asked instead (you keep the promise).",
	taxCollectors: "Tax Collectors adds a window tax to the policy: every player pays £1 per window icon on their prizes and enterprises, or loses the piece. {Y}: the policy also taxes windows. {N}: the card stays in your hand.",
	taxCollectorsConsent: "A player wants a window tax added to this policy: every player pays £1 per window icon on their prizes and enterprises, or loses the piece. {Y}: the policy taxes windows too. {N}: the policy stays as printed.",
	londonPromise: "A guarantor promised you the London card they would take. {Y}: you spend the promise and the card is yours. {N}: they take it.",
	bonusPromise: "You hold an officeholder's-bonus promise on the bonus just paid. {Y}: you collect the money from them and the promise is spent. {N}: they keep it and you keep the promise.",
	setupDraft: "You drew 3 setup cards: keep 2 and give the third to the Crown. Choose the card to give away.",
	crownFavor: "Buy a favor with promise cubes, or continue.",
	firmPayFrom: "The firm's expenses are paid from its London and India treasuries. Choose how much comes from London; the rest comes from India.",
	chinaTrade: "Roll one die per ship in China (a 1 or 2 succeeds, one attempt only). Success raises the Company balance by £4 per export icon in Company-controlled regions and pays you £1 per icon. {Y}: the roll is made. {N}: no roll this turn.",
	allyApprove: "A Commander wants to buy a local ally from your Presidency's treasury. {Y}: the ally joins their army and you pay. {N}: no purchase.",
	tradeDeclare: "Click the regions you will trade in (each one outside your home region costs a die). Then click {Y}, or {N}.",
	administer: "Click the highlighted region to roll for an administration, or click {D}.",
	chooseLaw: "Click one of the highlighted laws in the Parliament row to put it to the vote, or draw a new one with the button.",
	oldIdeas: "Click one of the highlighted discarded laws in the Parliament row to bring it back.",
	impeach: "Click the highlighted office to impeach its holder.",
	pickPolicy: "Click one of the two lit spaces on the dial, or one of the policy buttons beside it, to turn the arm there.",
	powerSwap: "Choose which two power markers swap places, using the buttons.",
	newPm: "The law failed. You led the opposition, so you are the new Prime Minister: move the policy one space either way on the dial (click a lit space or a button), then its effect applies.",
	taxPay: "Click a highlighted prize box on the board to return the piece there and pay the tax.",
	warShips: "Click a highlighted sea zone to lose a Company ship there, or choose a family ship with the buttons.",
	warOfficers: "Click a highlighted army to lose a regiment or an officer there.",
	retire: "Click a highlighted prize box at the left of the board: you pay its cost and the retired family member scores its victory points (it also costs upkeep each turn).",
	prestige: "You retired a pensioner, so you take or discard one card from the London Season display. Taking is free. Click a card to take it or discard it.",
	compliance: "A spouse card restricts what you may hold: trade or give away what it forbids (Give…), then click {D}.",
	familyPick: "Pick one family action.",
	familyBuy: "Click a highlighted place on the map or on your player board to put the new piece there.",
	familyExtra: "{Y}: one more family action. {N}: your family phase ends.",
	blackmailCancel: "{Y} spends your Man on the Inside. {N}: the card takes effect.",
	firmsAct: "Planning repeats until nobody plans anything. Click a firm to act on it, or your own board to start one; then click {D}.",
	firmClash: "The other step may then fail. Everyone affected is still asked for consent.",
	firmConsent: "This firm deal needs your consent: {Y} lets it go ahead, {N} blocks it.",
	firmDividendForgo: "Each share not forgone pays £1 from the firm's India treasury (plus the manager's £1). Choose how many of your shares to forgo; each share forgone saves the firm £1.",
	firmDividendConsent: "Shareholders may forgo firm shares to lower the dividend the firm pays from its India treasury. {Y}: the firm pays only the shares not forgone plus the manager's £1. {N}: the firm pays the full normal dividend, or no more dividends if it cannot afford it.",
	stockBrokerConsent: "The holder of Stock Broker may allow another player to buy one Company share at £1 on any empty Stock Exchange space. {Y}: the purchase uses the £1 share space. {N}: the purchase uses the normal Stock Exchange price instead.",
	firmStrategy: "Set the firm's strategy using the buttons.",
	firmFill: "Click a highlighted order on the map to fill it for your firm.",
	fillOrder: "Equal initiative: choose who fills orders first.",
	firmEmergency: "The firm cannot pay its expenses. Invest to save it or decline; each choice says what follows.",
	firmMerge: "{Y}: the firm merges with a partner if every shareholder agrees, which saves it. {N}: the firm is dissolved. In the Firms phase, the Merge with … buttons can merge two or more firms at once.",
	takePiece: "Click a highlighted prize box on the board to take the family piece from it.",
	defenceChoice: "Choose which allies a successful defence exhausts, using the buttons.",
	firmDividend: "Choose whether to pay the firm's dividend or pay no dividend. If paid, each shareholder then chooses how many shares to forgo; if a non-manager shareholder forgoes any, you are asked to consent (or the firm pays the full dividend if you refuse).",
	mergeDrop: "Click a highlighted player board to propose returning one of their shares. Every shareholder must agree before the merger takes effect.",
	hirePreference: "Click a highlighted piece to force that hire, or click {D}.",
	chairmanSupport: "Whom do your Company shares support as Chairman?",
	chairmanPick: "Click a highlighted player board to pick that player.",
	chairmanDebt: "Click a space on the Company Debt track: each step adds £5 to the balance; the pawn's own space is no new debt.",
	debtConsent: "The Chairman wants to raise Company debt (each step adds £5 to the Company balance). {Y} lets them; {N} blocks it.",
	envoyChoose: "Click a highlighted order or the China office to send the envoy there.",
	envoyMove: "Click a highlighted Writers box, army or sea zone on the board to move the envoy's piece there, or click {D}.",
	shipping: "Click a highlighted sea zone.",
	militaryMove: "Click a highlighted army or office on the board to move a piece there, or click {D}.",
	militaryAssign: "Click a highlighted army on the board to assign the officer to it.",
	militaryAppoint: "Click a highlighted army on the board to appoint its commander.",
	presOrder: "Click the highlighted Presidency box: the President can Trade (spend the treasury on dice to fill orders) or act as Commander (deploy the army); a Governor can administer.",
	tradePlace: "Click a highlighted order on the map, then choose who fills it.",
	allyBuy: "Click a highlighted ally on the map to buy it, or click {D}.",
	deployTarget: "Click a highlighted region on the map to deploy there, or click {D}.",
	deployExhaust: "Click a highlighted piece to exhaust it.",
	administerChoose: "The administration succeeded and earns £1. Click the highlighted place for its effect: tax (£2), a ship or a regiment.",
	governChoose: "Once per Company region: £2 tax (adds unrest), a Company ship, or a regiment.",
	governRegion: "Tax adds unrest: click the region that gets it.",
	boardOfControl: "Click a highlighted officeholder or army to dismiss its holder (the piece returns to its supply), or click {N}.",
	militaryOversight: "The law Military Oversight lets you replace a Commander: click an army, or click {D} to change none.",
	oversightAppoint: "Click a highlighted player board to appoint that player.",
	oversightConsent: "Military Oversight proposes to appoint you Commander. {Y} accepts; {N} refuses.",
	royalProtection: "{Y}: no loans and the expenses are cancelled. {N}: the Company takes the loans.",
	dividends: "Pay a dividend?",
	upkeepPay: "You cannot pay all upkeep. Click a highlighted prize box: pay that prize's upkeep to keep its piece, or give the piece up (and lose its victory points).",
	blackmailWindow: "Click a highlighted card to play a blackmail card (a highlighted office, region or button then picks its target), or click {D} to pass.",
	over: "The game is over.",
};
const BOARD_KEYS = ["region", "order", "zone", "army", "prize", "exchange", "ally", "firm"], BELOW_KEYS = ["seat", "ent", "london", "office"];
// Fallback for a kind without a hint: say where the choices are (board, cards below, dial) from the clickable target keys.
function placeHint(keys) {
	const kinds = new Set(keys.map((key) => key.split(":")[0]));
	const where = [kinds.has("dial") && t("a highlighted space on the dial"), BOARD_KEYS.some((k) => kinds.has(k)) && t("a highlighted place on the map"),
		BELOW_KEYS.some((k) => kinds.has(k)) && t("a highlighted card on the player boards below"), kinds.has("law") && t("a highlighted law in the Parliament row")].filter(Boolean);
	return where.length ? f("Click %s, or use the buttons.", where.join(` ${t("or")} `)) : t("Choose with the buttons.");
}
const spendHow = (keys) => keys.some((key) => key.startsWith("spend:")) ? t("Click the highlighted office box on the board, then choose how much to spend")
	: keys.some((key) => key.startsWith("chip:")) ? t("Click a chip beside the office box on the board to spend that much") : t("There is no cash to spend");
// `keys`: the clickable target keys now, to say when the choices are below the fold on the player boards.
export function decisionHint(kind, view, keys = [], who = String) {
	const extra = extraAction(view), asked = consent(view, who), ally = kind === "allyApprove" && allyAsk(view, who), nep = nepotism(view, who);
	const hints = {
		defenceChoice: () => view?.defence_ask?.army != null ? f("Exhaust %s more strength. Click the highlighted army or ally.", view.defence_ask.need) : null,
		setupDraft: () => draftPlayers(view) === 1 ? t("You drew 3 setup cards: keep 1 and give the other 2 to the Crown. Choose the card to keep.")
			: draftPlayers(view) >= 3 ? t("Draft setup cards: choose one card from your hand to keep; the rest pass to the player on your left.") : null,
		crownFavor: () => {
			const ally = view?.options?.map((o) => o.buyFavor?.favor?.anotherAlly).find((item) => item != null);
			const president = ally != null ? view.offices?.[4 + ALLY_ARMY[ally]]?.holder : null;
			if (president != null && president !== view.decision.seat && president !== view.crown)
				return f("Have the Crown buy one more ally, or Continue. %s must agree as President; if they refuse, your cubes are not returned.", who(president));
			if (!denyInvestmentOffer(view)) return null;
			const deny = denyInvestmentOption(view);
			return deny ? f("Pay %s to stop the investment, or Continue.", cubes(deny.buyFavor.cubes)) : t("Stop the investment, or Continue.");
		},
		shipping: () => f("Click a highlighted sea zone · treasury £%s, spend until £2 or less remains", view.treasury[2]),
		firmDividendForgo: () => view?.dividend?.manager != null && f("%s's firm dividend: each share not forgone pays £1 from the firm's India treasury (the manager also takes £1). Choose how many of your shares to forgo; each share forgone saves the firm £1.", who(view.dividend.manager)),
		firmDividendConsent: () => {
			const d = view?.dividend, shares = d && view?.firms?.[d.manager]?.shares;
			if (!Array.isArray(shares)) return null;
			const forgone = (Array.isArray(d.forgo) ? d.forgo : []).reduce((sum, pair) => sum + (Array.isArray(pair) ? Number(pair[1]) || 0 : 0), 0);
			const paidShares = Math.max(0, shares.length - forgone);
			return f("Shareholders chose to forgo %s on this firm dividend. {Y}: the firm pays £%s (%s plus the manager's £1). {N}: the firm pays the full £%s dividend (%s plus the manager's £1); if the India treasury cannot afford that, nothing is paid and the firm's dividends end.", sharesText(forgone), paidShares + 1, sharesText(paidShares), shares.length + 1, sharesText(shares.length));
		},
		stockBrokerConsent: () => {
			const sb = view?.stock_broker;
			if (sb?.requester == null) return null;
			const requester = who(sb.requester);
			if (sb.holder != null && view?.crown != null && sb.holder === view.crown) return f("The Crown holds Stock Broker and its Handbook never gives permission: %s cannot use the £1 share space and pays the normal Stock Exchange price instead.", requester);
			return f("%s asks to use your Stock Broker for one Company share. {Y}: %s pays £1 on any empty Stock Exchange space. {N}: %s pays the normal Stock Exchange price instead. The permission covers this purchase only.", requester, requester, requester);
		},
		firmDividend: () => {
			const firm = view?.firms?.[view?.decision?.seat];
			if (firm?.india == null || !Array.isArray(firm.shares)) return null;
			return f("India treasury £%s; the full dividend costs £%s (%s plus the manager's £1). Choose %s or %s; then each shareholder chooses how many shares to forgo and you may be asked to consent.", firm.india, firm.shares.length + 1, sharesText(firm.shares.length), t(PLAIN.dividend), t(DONE.firmDividend));
		},
		firmEmergency: () => view?.firms && `${shortFirm(view, who)} ${t("Invest to save it or decline; each choice says what follows.")}`,
		firmClash: () => {
			const managers = new Set((view?.firm_round?.clash ?? []).map(([, step]) => Object.values(step)[0]?.manager));
			return managers.size === 1 && !managers.has(undefined) && f("Both concern %s's firm: the other step may then fail. Everyone affected is still asked for consent.", who([...managers][0]));
		},
		familyExtra: () => extra
			? f("Granted by %s (only the latest such law counts): {Y} takes the extra action (%s). It does not move your opportunity marker; {N} ends your family phase.", extra.law, extra.what)
			: view?.ctx?.j === 1 ? t("Four or more offices are vacant: {Y} places an additional writer this turn (choose a Presidency next); {N} continues without the extra writer.")
				: view?.ctx?.j === 2 ? t("Your opportunity marker is already on this action: {Y} takes it a second time; {N} uses it only once this turn.")
					: t("{Y} takes an extra family action; {N} skips it."),
		debtConsent: () => {
			const proposing = view?.ctx != null && !view.ctx.flag && (view.ctx.list?.length ?? 0) === 0;
			return proposing
				? t("You have already raised three Company Debt steps this turn. {Y} asks the other shareholders to approve one more advance (+£5 to the Company balance); {N} stops raising debt and continues allocating.") + (view.debtConsent ? " " + debtNote(view) : "")
				: t("The Chairman wants to raise one more step of Company debt (+£5 to the Company balance). {Y} agrees; {N} blocks it.");
		},
		chairmanSupport: () => view?.court && f("Whom do you support as Chairman? Shares left: %s. More than half of %s are needed.", view.court.filter((seat) => seat === view.decision.seat).length - view.ctx.cur, view.court.length)
			+ (view.ctx.amounts.some(Boolean) ? ` ${t("So far:")} ${view.ctx.amounts.map((n, seat) => n && `${who(seat)} ${n}`).filter(Boolean).join(", ")}.` : ""),
		dividends: () => view?.court && f("£1 per share: £%s of the £%s balance. Paying more than £%s in all raises Standing; £%s paid so far.", view.court.length, view.balance, expected(view), view.ctx.k),
		chairmanAllocate: () => t("Share out the whole Company Balance between the offices, then confirm."),
		chairmanDebt: () => view?.debtConsent && t(HINTS.chairmanDebt) + " " + debtNote(view),
		blackmailWindow: () => view?.bm_card != null
			? f("%s: choose the card's target — click a highlighted place or one of the buttons.", LONDON[view.bm_card])
			: t("Click a highlighted blackmail card to play it, or click {D} to pass."),
		envoyMove: () => t("Click a highlighted Writers box or sea zone to move a writer or ship there (up to two transfers), or click {D}."),
		firmConsent: () => asked && (mergeFirms(view.firm_prop[0], view.firm_prop[1])
			? (view.phase === "revenue" ? t("The merged firm pays both firms' expenses.") : t("The merged firm keeps both treasuries, ships and shares.")) + " " + mergerManager(view, who) + mergerReturns(view, who)
			: t("This deal needs your consent. {Y} lets it go ahead; {N} blocks it.")),
		coalitionConsent: () => {
			const [caster, to, cash] = view?.vote?.coalition ?? [];
			return caster != null && f("%s wants to cast %s against the law on %s's behalf; these votes count toward %s's Opposition Leader tally. {Y} accepts; {N} refuses and %s gets the cash back.", who(caster), cashText(cash, view), who(to), who(to), who(caster));
		},
		firmMerge: () => {
			const base = shortFirm(view, who) + " " + t("Propose the merger (every shareholder must agree) or choose {D}.");
			return hasMergeMany(view) ? base + " " + t("To merge with two or more firms at once, use the Merge with … buttons.") : base;
		},
		vote: () => {
			const dirs = [...new Set((view?.options ?? []).filter((o) => (typeof o === "object" && "cast" in o)).map((o) => o.cast.dir))];
			const price = votePrice(view);
			const side = dirs.length === 1 ? (dirs[0] === "for" ? t("For") : t("Against")) : t("For or Against");
			const restriction = view?.pm != null && view?.decision?.seat === view.pm && !dirs.includes("against") ? " " + t("The Prime Minister cannot vote against the law.") : "";
			return f("Vote %s %s in the ballot below with cash (£%s = 1 vote) and enterprises, or pass.%s", side, voted(view), price, restriction);
		},
		retire: () => t("Click a highlighted prize box at the left of the board; the label shows its cost, victory points and upkeep. Each spouse discount can be used once per London Season."),
		upkeepPay: () => {
			const onlyGiveUp = (view?.options ?? []).length > 0 && (view.options ?? []).every((o) => typeof o === "object" && "return" in o);
			const cash = view?.players?.[view.decision.seat]?.cash;
			return onlyGiveUp ? f("You have £%s and cannot pay upkeep. Click a highlighted prize box to give up its piece and lose its victory points.", cash) : f("Your £%s does not cover all upkeep (£1 on the £4 prize, £2 on the £8, £3 on the £14, £4 on the £20). Click a prize box: pay its upkeep to keep the piece, or give the piece up and lose its victory points.", cash);
		},
		mergePrimary: () => (view?.firm_prop?.[0]?.mergeMany
			? t("The tied firms have the same value: click the highlighted player board whose firm becomes the primary firm (it keeps its manager, board and history).")
			: t("Both firms have the same value: click the highlighted player board whose firm becomes the primary firm (it keeps its manager, board and history).")),
		mergeDrop: () => {
			const [action, proposer] = view.firm_prop ?? [], managers = mergeFirms(action, proposer), many = action?.mergeMany != null;
			if (!managers || view.merge_excess != null) return null;
			const shares = managers.reduce((sum, m) => sum + (view.firms?.[m]?.shares?.length ?? 0), 0);
			const remaining = shares - 10 - (view.merge_returns?.length ?? 0);
			return f(many ? "Choose who returns the next share (%s left), then every shareholder will be asked to agree. %s {D} leaves the firms unchanged." : "Choose who returns the next share (%s left), then every shareholder will be asked to agree. %s {D} leaves both firms unchanged.", remaining, mergerReturns(view, who));
		},
		allyApprove: () => ally && f("%s wants the local ally %s (strength %s) for £%s from your Presidency's treasury. {Y}: the ally joins their army and you pay. {N}: no purchase.", ally.commander, ally.name, ally.strength, ally.cost),
		taxCollectors: () => f("Tax Collectors adds a window tax to this policy%s: every player pays £1 per window icon on their prizes and enterprises, or loses the piece. {Y}: the policy also taxes windows%s. {N}: the card stays in your hand.",
			view.vote?.policy != null ? ` (${policyName(view.vote.policy)})` : "", view.decision?.seat === view.pm ? "" : t(", if the Prime Minister agrees")),
		taxCollectorsConsent: () => f("%s wants a window tax added to this policy: every player pays £1 per window icon on their prizes and enterprises, or loses the piece. {Y}: the policy taxes windows too. {N}: the policy stays as printed.", holderOf(view, "tax_collectors") == null ? t("The Tax Collectors holder") : who(holderOf(view, "tax_collectors"))),
		hireConsent: () => (view.config?.players === 1 && view.options && !view.options.includes("no")) ? t("You must agree while the Crown holds 2 or more promise cubes. It pays you 2.") : nep && t("Nepotism: hiring their own family member needs every other candidate's agreement. {Y}: the hire stands. {N}: it is blocked, so they hire someone else."),
		hirePromise: () => nep && f("Hiring your own %s as %s needs %s's consent. You hold their \"consent for nepotism\" promise: {Y}: the promise is spent and no one is asked. {N}: the guarantor is asked instead (you keep the promise).", nep.piece, nep.as, who(view.ctx?.list?.[0])),
		hire: () => { const o = view.ctx?.office, back = o != null && officeBack(o);
			return o != null && f("Click a highlighted office, army or Writers box: the piece there becomes the %s.", officer(o)) + (back ? " " + f("Chosen by: %s · Candidates: %s", t(back.chosen_by.replace(/\.$/, "")), t(back.candidates.replace(/^Consider /, ""))) : ""); },
		chinaTrade: () => { if (!view.ships) return null;
			return f("Roll %s (one per ship in China, a 1 or 2 succeeds, one attempt only). Success raises the Company balance by £%s per export icon in Company-controlled regions and pays you £1 per icon. {Y}: the roll is made. {N}: no roll this turn.", dice(chinaDice(view)), lawOn(view, "envoy_to_china") ? 5 : 4); },
		bonusPromise: () => { const [ix, seat, n] = view.bonus_log?.[view.ctx?.cur] ?? []; return n != null && f("%s (%s) just earned a bonus of £%s. You hold their \"officeholder's bonus\" promise: {Y}: you collect that £%s from them and the promise is spent. {N}: they keep it and you keep the promise.", who(seat), officeName(ix), n, n); },
		londonPromise: () => f("%s promised you the London card they would take. {Y}: you spend the promise and the card is yours. {N}: they take it.", who(view.ctx?.list?.[view.ctx.i ?? 0])),
		firmPayFrom: () => { const firm = view.firms?.[view.decision?.seat]; return firm?.ships && f("The firm's expenses of £%s are paid from its two treasuries (London £%s, India £%s). Choose how much comes from London; the rest comes from India.", firmExpenses(firm), firm.london, firm.india); },
		tradeDeclare: () => { const home = view.tradeShips ? f("Up to %s orders (one per ship), starting at %s, which is free.", view.tradeShips, operating(view)) + " " : ""; const left = view.options?.includes("yes"), n = view.ctx?.list.length, treasury = view.treasury?.[4 + PRESIDENCIES.indexOf(operating(view))]; return !n ? home && home + t(HINTS.tradeDeclare)
			: left ? home + f("%s region(s) declared: click another to add it, or a green one to remove it. Then click {Y} to spend on dice (treasury £%s).", n, treasury)
				: f("The treasury (£%s) cannot cover %s declared region(s) and still roll: click a green region to remove it.", treasury, n); },
		envoy: () => f("Trade treasury £%s · each £1 spent rolls a die (a 1 or 2 succeeds). %s, or click {D}.", view.treasury[1], spendHow(keys)),
		tradeSpend: () => f("Each declared region outside your home region costs £1; every £ beyond that rolls a die (1s and 2s succeed). %s.", spendHow(keys)),
		governSpend: () => t("Success: £1 and one choice per Company region. Otherwise: 1 unrest in each. Every 6 rolled adds 1 more to each.") + " " + f("%s, or click {D}.", spendHow(keys)),
		deployExhaust: () => { if (!view.deploy) return null;
			const { force, strength, ready } = view.deploy, now = f("Force %s against strength %s.", force, strength) + " ";
			if (force > strength) return now + f("Roll throws %s; each piece you exhaust adds one.", dice(force - strength));
			return now + (ready ? t("Click highlighted pieces to exhaust them until your force is higher.") : t("Nothing is left to exhaust.")); },
		militaryAssign: () => view.training?.length && f("Click the army on the board that %s's new officer joins.", who(view.training[0])),
		firmStrategy: () => t("Pick the sea the firm trades in, then how much cash from its London treasury to spend on the trade (one attempt this turn, so allocate enough). Or choose Hobnob: the firm does not trade and pays no dividend this turn, but still pays its expenses and keeps its dividend marker."),
	};
	const raw = hints[kind]?.() || (HINTS[kind] ? t(HINTS[kind]) : placeHint(keys));
	const [yes, no] = ["yes", "no"].map((option) => shortOption(option, who, kind, view).text), done = t(kind === "firmsAct" && view?.firmPlanning ? "End turn" : DONE[kind] ?? "Done");
	return raw.replace(/\{Y\}/g, yes).replace(/\{N\}/g, no).replace(/\{D\}/g, kind === "blackmailWindow" && view?.bm_card != null ? t("Cancel blackmail") : done);
}

// Keep the first of several options that read the same.
export function uniqueBy(items, text) {
	const seen = new Set();
	return items.filter((item) => !seen.has(text(item)) && seen.add(text(item)));
}

// "Place: labels" for a hover/aria name, without repeating the place when the label already starts with it.
export const targetName = (name, labels) => (labels.every((text) => text.startsWith(name)) ? labels : [`${name}: ${labels.join(", ")}`]).join(", ");

const RESULTS = { success: "success", failure: "failure", catastrophe: "catastrophe" };
// What each dice check is for (engine flow.rs roll_check tags).
const ROLL_FOR = { governorGeneral: "Governor General", trade: "Trade", deploy: "War (Deploy)", administer: "Governor's administration", envoy: "Special Envoy", china: "China trade", firmTrade: "Firm trade", connection: "Connection", climate: "Crown climate" };
const RESULT_NOTE = { success: "a 1 or 2 succeeds", failure: "lowest die 3 or 4", catastrophe: "lowest die 5 or 6" };
// A connection card's roll rerolls the check before it: Mercantile for a Trade check, Diplomatic for a Deploy check (the engine tag is only "connection").
const CONNECTION = { trade: 7, firmTrade: 7, deploy: 8 };
function rollCause(roll, prev, card, who) {
	if (roll.what === "firmTrade" && roll.by != null) return f("%s's firm trade", who(roll.by));
	if (roll.what === "deploy" && roll.by != null) return f("%s army deploys", PRESIDENCIES[roll.by]);
	if (roll.by != null) return roll.what === "trade" ? f("%s: trade", officeName(roll.by)) : officeName(roll.by);
	if (roll.what !== "connection") return ROLL_FOR[roll.what] ? t(ROLL_FOR[roll.what]) : "";
	const ix = card ?? CONNECTION[prev?.what];
	return ix == null ? t("Connection card reroll") : f("%s (reroll)", LONDON[ix]);
}
// withDice: spell the faces out where no dice are drawn (history).
export function rollText(roll, withDice = false, prev = null, card = null, who = (seat) => String(seat)) {
	const result = roll.result.toLowerCase();
	if (roll.what === "fraud") return f("Company Fraud: £%s from the Company Balance (twice the highest die)", roll.amount);
	const cause = rollCause(roll, prev, card, who), head = cause ? cause + ": " : "";
	if (!roll.dice.length) return head + t("no dice to roll") + " — " + t(RESULTS[result] ?? result);
	if (roll.what === "climate") return f("Crown climate: %s of 6 dice succeed", roll.dice.filter((d) => d <= 2).length);
	const faces = withDice ? `${t("rolled")} ${roll.dice.join(", ")} — ` : "";
	return `${head}${faces}${t(RESULTS[result] ?? result)} (${t(RESULT_NOTE[result] ?? "")})`;
}

// Crown Handbook favors the engine makes by itself (2 players and solo), by the engine's id.
const FAVORS = {
	privateFirm: "forming a private firm", electCrown: "electing the Crown Chairman", hireCrown: "hiring a Crown family member",
	crownNepotism: "consenting to the Crown's nepotism", chairman: "being Chairman", moneyToCrown: "money for a Crown office",
	envoyOrder: "an order opened for a Crown Presidency", evenPresidencies: "Presidencies left even in ships and writers",
	shipToCrown: "a ship for the Crown", regimentToCrown: "a regiment for a Crown Presidency", fitCrownShip: "fitting a Crown ship",
	fitPlayerShip: "fitting their ship",
	crownCommander: "appointing the Crown Commander", crownAlliance: "consenting to the Crown's Local Alliance",
	deployCrownOfficers: "a Deploy with Crown officers", deployCrownRegion: "a Deploy for a Crown Presidency",
	crownWriter: "placing a Crown writer", firmDividends: "firm dividends paid to the Crown",
	upkeepWriters: "a writer in a Crown Presidency with no writer returning from an order",
};

// The Crown's AI card in words (rulebook "AI Deck"): what the Crown picks when its choices are equally good.
export const aiCardText = ({ presidencies, regions, clockwise, splay }) => [
	t("How the Crown breaks ties:"),
	f("Presidency: %s", presidencies.map((i) => PRESIDENCIES[i]).join(", ")),
	f("Region: %s", regions.map((i) => REGIONS[i]).join(", ")),
	f("Direction: %s", t(clockwise ? "clockwise" : "counter-clockwise")),
	f("One of three cards: the %s one", t(["left", "middle", "right"][splay])),
].join("\n");

// The Results strip: one row per phase, in the order things happened, as short lines. `who` marks a player's name (RollResult
// draws the seat's dot there). Money of one kind is added up, attrition is grouped, and the Crown's choices are named briefly.
export function resultRows(results, who) {
	const rows = [], signed = (n) => (n > 0 ? "+" : "−") + "£" + Math.abs(n);
	let row = { phase: "", lines: [] }, roll;
	rows.push(row);
	const add = (text, extra) => text && row.lines.push({ text, ...extra });
	for (const line of results) {
		if (line.note === "phase") {
			rows.push(row = { phase: readable(line.phase), lines: [] });
		} else if (line.dice) {
			add(rollText(line, false, roll, null, who), { roll: roll = line });
		} else if (line.note === "cash") {
			const same = row.lines.find((other) => other.why === line.why);
			const cash = line.cash.map((n, seat) => n + (same?.cash[seat] ?? 0));
			const title = t(CASH_FOR[line.why] ?? readable(line.why));
			const text = `${title === row.phase ? "" : title + ": "}${cash.map((n, seat) => n && `${who(seat)} ${signed(n)}`).filter(Boolean).join(" · ")}`;
			if (same) Object.assign(same, { cash, text });
			else add(text, { why: line.why, cash });
		} else if (line.note === "attrition") {
			for (const [result, title] of [["retired", "Retired"], ["tired", "Tired"]]) {
				const offices = line.offices.filter((o) => o.result === result).map((o) => `${who(o.seat)} ${officeName(o.office)}`);
				add(offices.length && `${t(title)}: ${offices.join(" · ")}`);
			}
		} else if (line.note === "crownDecision" && line.action && typeof line.action === "object" && line.action.office == null) {
			let text;
			try {
				text = line.action.retire ? f("Retire to the £%s prize", PRIZES[line.action.retire.prize]) : describeOption(line.action, who, line.kind, { decision: { kind: line.kind, seat: line.seat } });
			} catch { /* an old note: the full sentence below */ }
			add(text ? `${who(line.seat)}: ${text}` : noteText(line, who));
		} else {
			add(noteText(line, who));
		}
	}
	return rows.filter(({ lines }) => lines.length);
}
// The lines worth showing: a phase heading only when something happened in that phase.
export const withoutEmptyPhases = (notes) => notes.filter((note, i) => note.note !== "phase" || (notes[i + 1] && notes[i + 1].note !== "phase"));
// An outcome the engine recorded with an action (law vote result, loot taken, a favor's cubes, the Crown's own transfer).
// A planned firm action that did not happen, and why.
export function failedStepText({ seat, action, winner }, playerName, view, you = null) {
	const step = firmStep(action, seat, playerName, view, you);
	if (seat === you) return winner == null ? f("Did not happen: %s", step) : f("Did not happen: %s (%s went first)", step, playerName(winner));
	return winner == null ? f("%s could not: %s (no longer possible)", playerName(seat), step) : f("%s could not: %s (%s went first)", playerName(seat), step, playerName(winner));
}
export function noteText(note, playerName = (seat) => String(seat)) {
	if (!note || typeof note !== "object") return "";
	if (note.note === "firmStep") return f("Revealed · %s: %s", playerName(note.seat), firmStep(note.action, note.seat, playerName));
	if (note.note === "firmStepFailed") return failedStepText(note, playerName);
	if (note.note === "transfer") return f("The Crown chose: %s", describeOption(note.choice, playerName));
	if (note.note === "favor") {
		const why = t(FAVORS[note.favor] ?? readable(note.favor ?? "favor"));
		return note.cubes > 0 ? f("%s gains %s from the Crown for %s", playerName(note.seat), cubes(note.cubes), why)
			: f("%s pays %s to the Crown for %s", playerName(note.seat), cubes(-note.cubes), why);
	}
	if (note.note === "crownDecision") {
		const who = playerName(note.seat), kind = note.kind, view = { decision: { kind, seat: note.seat } };
		if (note.action === "takeBlackmail") return f("%s took a blackmail card", who);
		if (note.action === "discardBlackmail") return f("%s discarded a blackmail card", who);
		if (kind === "chairmanAllocate" && note.action && typeof note.action === "object" && note.action.office != null) {
			return f("%s allocated £%s to %s", who, note.action.amount, officeName(note.action.office));
		}
		const chosen = kind === "pickPolicy" || kind === "newPm"
			? (typeof note.action === "object" ? note.action?.policy : note.action)
			: null;
		if (typeof chosen === "number") return f("%s moved the policy to %s", who, policyName(chosen));
		let what;
		try {
			what = describeOption(note.action, playerName, kind, view);
		} catch {
			what = readable(kind);
		}
		return f("%s chose: %s", who, what);
	}
	if (note.note === "law") return f(note.passed ? "Law passed: %s" : "Law failed: %s (discarded)", LAWS[note.law]);
	if (note.note === "deregulation") return t(note.passed ? "Deregulation passed" : "Deregulation failed");
	if (note.note === "storm") {
		const where = note.zone === -2 ? t("storms in every sea") : note.zone === -1 ? t("no storm") : f("storm in the %s sea", ZONES[note.zone]);
		return note.events != null ? f("Storm die: %s; %s event tile(s) drawn", where, note.events) : f("Storm die: %s", where);
	}
	const signed = (n) => (n > 0 ? "+" : "−") + "£" + Math.abs(n);
	const shares = (list) => list.map((n, seat) => n && `${playerName(seat)} ${signed(n)}`).filter(Boolean).join(", ");
	const places = (list) => [...new Set(list)].map((r) => t(REGIONS[r])).join(", ");
	const ofOrders = (list) => places(list.map(orderRegion));
	if (note.note === "governorIncome") return f("The Governor General brings the Company £%s (£3 per Company region)", note.amount);
	if (note.note === "phase") return readable(note.phase);
	if (note.note === "unretired") return f("Not retired (no prize bought): %s", [...new Set(note.seats)].map(playerName).join(", "));
	if (note.note === "returned") return f("%s cannot pay and loses %s", playerName(note.seat), note.item.ent ? ent(note.item.ent) : note.item.prize != null ? prizeName(note.item.prize) : note.item === "chairShare" ? t("the Chairman's share") : t("a Company share"));
	if (note.note === "cash") return `${t(CASH_FOR[note.why] ?? readable(note.why))}: ${shares(note.cash)}`;
	if (note.note === "standing") return note.failed ? t("Company Standing fell to 0: the Company fails") : f(note.delta > 0 ? "Company Standing rises: £%s expected from now on" : "Company Standing falls: £%s expected from now on", note.expected);
	if (note.note === "expenses") return f("Company expenses £%s (£1 per debt, regiment, officer and ship), from a balance of £%s", note.amount, note.balance);
	if (note.note === "loans") return f("%s emergency loan(s): Company Debt is now %s", note.loans, note.debt);
	if (note.note === "expectations") return f("Balance £%s is below the £%s expected", note.balance, note.expected);
	if (note.note === "dismissed") return f("%s loses the office %s", playerName(note.seat), officeName(note.office));
	if (note.note === "commanderLost") return f("%s is removed as Commander of the %s army", playerName(note.seat), PRESIDENCIES[note.army]);
	if (note.note === "officerLost") return f("%s loses an officer in the %s army", playerName(note.seat), PRESIDENCIES[note.army]);
	if (note.note === "elected") return f("%s is elected Chairman", playerName(note.seat)) + (note.votes.some(Boolean) ? ` (${note.votes.map((n, seat) => n && `${playerName(seat)} ${n}`).filter(Boolean).join(", ")})` : "");
	if (note.note === "newPm") return f("%s becomes Prime Minister", playerName(note.seat));
	if (note.note === "noTrade") return f(note.ships ? "%s cannot trade: no open order in reach" : "%s cannot trade: no ship in its sea", PRESIDENCIES[note.presidency]);
	if (note.note === "trade") return f("%s trade fills %s order(s): £%s to the Company (%s)", PRESIDENCIES[note.presidency], note.orders.length, note.value, ofOrders(note.orders));
	if (note.note === "china") return f("China trade: £%s to the Company, £%s to %s", note.balance, note.cash, playerName(note.seat));
	if (note.note === "attrition") {
		const said = { retired: t("retires"), tired: t("tires") };
		const changed = note.offices.filter((o) => said[o.result]).map((o) => `${playerName(o.seat)}, ${officeName(o.office)} ${said[o.result]}${o.die ? ` (${o.die}${o.plus ? `+${o.plus}` : ""})` : ""}`);
		return note.offices.length ? `${t("Attrition")}: ${changed.join("; ") || t("everyone stays")}` : "";
	}
	if (note.note === "ships") return [note.sunk.length && f("Sunk: %s", note.sunk.map((i) => SHIPS[i]).join(", ")), note.tired.length && f("Damaged: %s", note.tired.map((i) => SHIPS[i]).join(", "))].filter(Boolean).join(" · ") || t("The storm harms no ship");
	if (note.note === "event") {
		const did = [note.lost.length && f("the Company loses %s", places(note.lost)), note.closed.length && f("orders close in %s", ofOrders(note.closed)),
			note.opened.length && f("orders open in %s", ofOrders(note.opened)), note.towers.length && f("a tower rises in %s", places(note.towers))].filter(Boolean);
		return `${t(EVENTS[note.event] ?? readable(note.event))}${note.region != null ? ` (${t(REGIONS[note.region])})` : ""}: ${did.join(", ") || t("nothing changes hands")}`;
	}
	if (note.note === "loot") return f(note.toBalance ? "Loot from %s: £%s, added to the Company balance" : note.bank ? "Loot from %s: £%s, shared out (£%s to the bank for regiments and allies)" : "Loot from %s: £%s, shared out", REGIONS[note.region], note.amount, note.bank);
	return "";
}

// Event tile names (rulebook headings).
const EVENTS = { crisis: "Crisis", windfall: "Windfall", turmoil: "Turmoil", leader: "Leader", peace: "Peace", foreign_invasion: "Foreign Invasion", shuffle: "Event tiles reshuffled" };
const CASH_FOR = { bonuses: "Bonuses", dividend: "Dividend", event: "Event", policy: "Policy", tax: "Tax", upkeep: "Upkeep", trade: "Trade bonuses", loot: "Loot" };
const AUTO_PHASES = { londonAttrition: "Attrition", bonuses: "Bonuses", revenue: "Revenue", events: "Events", upkeep: "Upkeep" };
// What the automatic phases did between two decisions, from the history row's `auto`.
export function autoText(auto, playerName = (seat) => String(seat)) {
	const signed = (n) => (n > 0 ? "+" : "") + n;
	const parts = [auto.phases.map((p) => t(AUTO_PHASES[p] ?? p)).join(", ")];
	auto.events?.length && parts.push(f("Event: %s", auto.events.map((e) => t(EVENTS[e] ?? readable(e))).join(", ")));
	auto.vacated?.length && parts.push(f("Offices left vacant: %s", auto.vacated.map(officeName).join(", ")));
	auto.balance && parts.push(f("Balance %s", signed(auto.balance)));
	auto.standing && parts.push(f("Standing %s", signed(auto.standing)));
	const per = (key, unit) => auto[key].map((n, seat) => n && `${playerName(seat)} ${signed(n)}${unit}`).filter(Boolean).join(", ");
	per("cash", "") && parts.push(f("Cash: %s", per("cash", "")));
	per("vp", " VP") && parts.push(f("VP: %s", per("vp", " VP")));
	return parts.join(" · ");
}
