import { t } from "./protocol.js";

export const empires = ["britain", "russia", "afghan"];
export const empireNames = () => [t("Britain"), t("Russia"), t("Afghan")];
export const empireName = (empire) => empireNames()[empires.indexOf(empire)] ?? t("Undecided");
export const empireColours = ["#c62f2c", "#1b6ea8", "#1f7f45"]; // printed faction colours: Britain red, Russia blue, Afghan green
export const seatColours = ["#c3c3c3", "#262626", "#e07b1a", "#ffdd64", "#be6cee"]; // rulebook cubes white, black, orange, yellow, purple; shades tuned for contrast by the designer

export function readable(word) {
	const text = String(word ?? "").replace(/([a-z])([A-Z])/g, "$1 $2");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

// History names keep the real seat name for a departed player with the site's
// (L) loser marker; the 255 seat is the server's admin/rewind pseudo-seat.
export function historyName(seat, names, departed = []) {
	if (seat == null) return "";
	if (seat === 255 || seat < 0) return t("admin");
	const name = names?.[seat] ?? `${t("Seat")} ${seat + 1}`;
	return departed.includes(seat) ? `${name} (L)` : name;
}

// The end-of-tableau slots for the picked card (or bribed card side choices).
export function playSlots(entries) {
	return Object.fromEntries(entries
		.filter(({ option }) => option?.play || option?.side)
		.map((entry) => [entry.option.play?.side ?? entry.option.side, entry]));
}

const historyIconByKind = {
	taxTake: "action-tax", taxAmount: "action-tax",
	commerceTake: "action-commerce", bonusRupee: "action-commerce", paymentRow: "action-commerce",
	giftSlot: "action-gifts", giftAmount: "action-gifts",
	travelStart: "action-travel", travelStep: "action-travel", travelBand: "action-travel",
	bribeTarget: "action-bribe", bribeSide: "action-bribe",
	assassinTarget: "action-assassinate", assassinSpy: "action-assassinate",
	counterTarget: "action-counter-espionage", counterSpy: "action-counter-espionage",
	campaignLocation: "action-campaign", campaignMove: "action-campaign", campaignCount: "action-campaign",
	campaignDefender: "action-campaign", campaignAttack: "action-campaign", overthrow: "action-campaign",
	consolidate: "action-campaign", playRoads: "piece-road",
};

// Icon key for a history row's art; "back" is the card back for hidden discards.
export function historyIcon(kind, choice) {
	if (["discard", "cleanupDiscard", "cullDiscard", "purgeCard"].includes(kind)) return "back";
	if (choice && typeof choice === "object") {
		const source = choice.placeUnit ?? choice.recycle ?? choice.removeUnit;
		if (source && typeof source === "object") {
			const [piece] = Object.keys(source);
			if (["army", "road", "tribe", "spy"].includes(piece)) return `piece-${piece}`;
		}
	}
	return historyIconByKind[kind] ?? null;
}

export function decisionTitle(kind, context) {
	const detail = ({
		activation: t("Activate this Capability?"),
		confidenceFailure: t("Discard half your hand"),
		overhead: t("Pay upkeep or discard Capabilities"),
		removeUnits: t("Choose units to remove"),
		persianArmies: t("Place a loyal army in Persia, or finish"),
		collect: context?.destroy ? t("Choose rupees to remove from the game") : t("Choose rupees to take"),
		placement: t("Place the unit, or return a unit when the supply is empty"),
		safeHouse: t("Choose a destination for the assassination spy"),
		battleGroup: t("Choose the armies and tribes for this Campaign"),
		joinGroup: t("Choose the full battle group, including units joining here"),
		consolidateCount: t("Choose how many units to place (2 ₹ each)"),
		casualty: t("Choose an army or tribe as your Campaign casualty"),
		release: t("Release a prisoner onto your tableau, or pass"),
	})[context?.kind];
	if (detail) return detail;
	return ({
		setupLoyalty: t("Choose your starting loyalty"),
		turn: t("Choose an action"),
		playRoads: t("Choose a road to place"),
		bonusRupee: t("Take a bonus rupee"),
		cleanupDiscard: t("Discard for cleanup"),
		purgeCard: t("Choose a card for the purge"),
		cullDiscard: t("Discard any hand cards for free, or finish"),
		travelStart: t("Choose one of your spies to move"),
		travelStep: t("Choose a card to move your spy to"),
		travelBand: t("Choose where on the card your spy goes"),
		counterTarget: t("Choose a spy to remove"),
		counterSpy: t("Choose a spy to remove"),
		bribeTarget: t("Choose a card to bribe"),
		bribeSide: t("Place the bribed card"),
		assassinTarget: t("Choose the spy to give up (2 ₹): its card is assassinated"),
		assassinSpy: t("Choose a spy for the assassination"),
		takePrize: t("Take this loyalty prize?"),
		commerceTake: t("Take a rupee from the market"),
		giftSlot: t("Choose a gift"),
		taxTake: t("Choose a player or market card to tax"),
		taxAmount: t("Choose how much to tax"),
		campaignLocation: t("Choose where to campaign"),
		campaignMove: t("Choose where to move your battle group"),
		campaignCount: t("Choose which units to move"),
		battleGroup: t("Choose the armies and tribes for this Campaign"),
		casualty: t("Choose a Campaign casualty"),
		campaignDefender: t("Choose a unit to attack"),
		campaignAttack: t("Choose a unit to attack"),
		overthrow: t("Choose a card to overthrow"),
		badalSpend: t("Spend Badal tokens"),
		badalTake: t("Take a Badal token?"),
		badalSource: t("Choose a player to take Badal from"),
		leveragedChoice: t("Resolve the Leveraged shortfall"),
		recycle: t("Choose a piece to return"),
		honeymoonCard: t("Choose a card for the Honeymoon"),
		campaignConsent: t("Ask for Intel consent"),
		consentResponse: t("Grant Intel consent?"),
		handSaleCard: t("Choose a hand card to sell"),
		handSalePrice: t("Set the card's price"),
		handSaleResponse: t("Purchase this card?"),
		giftAmount: t("Choose how many rupees to give"),
		paymentRow: t("Choose the market row for the unmatched rupee"),
		headline: t("Resolve the Headline"),
		expansionPurchase: t("Choose how to use this Capability"),
		augmentTarget: t("Choose a card to augment"),
		capabilityAction: t("Resolve the Capability action"),
		wazirHost: t("Choose an unused card to host the Wazir"),
		consolidate: t("Choose a unit to place"),
		reaction: t("Use your interrupt, or pass"),
		eventChoice: t("Resolve the event"),
		playPay: t("Pay the tribes to play this card"),
		discountAmount: t("Choose the payment to offer"),
		discountResponse: t("Accept the proposed payment?"),
	})[kind] ?? readable(kind);
}

export function cardIndex(view) {
	const cards = view.players.flatMap((player) => [
		...player.tableau, ...player.prizes, ...(player.capabilities ?? []), ...(Array.isArray(player.hand) ? player.hand : []),
	]);
	cards.push(...(view.wazirs ?? []));
	for (const player of view.players) for (const host of player.tableau) cards.push(...(host.attachments ?? []));
	if (view.context?.offeredCard) cards.push(view.context.offeredCard);
	if (view.context?.purchasedCard) cards.push(view.context.purchasedCard);
	for (const row of view.market) {
		for (const slot of row) if (slot) cards.push(slot.card);
	}
	return new Map(cards.map((card) => [card.id, card]));
}

export function contextCard(view) {
	if (view.decision.kind === "travelStart" || view.decision.kind === "counterTarget") return null;
	return view.decision.kind === "travelBand" ? view.context?.dest : view.context?.card;
}

export function optionCard(option, view) {
	const market = option.purchase ?? option.market;
	return market ? view.market[market.row]?.[market.col]?.card.id : (
		option.play?.card ?? option.discard?.card ?? option.ability?.card ??
		option.spy?.card ?? option.capture?.card ?? option.recycle?.spy?.card ?? option.placeUnit?.spy?.card ??
		option.wazir?.card ?? option.release?.card ?? option.activate ?? option.capability ?? option.augment ?? option.card
	);
}

// The on-screen thing a player clicks for an option; null keeps it a button (done, yes/no, amounts, spy steps).
export function optionTarget(option, view) {
	if (typeof option !== "object") {
		const { context } = view;
		if (option === "yes" && context?.kind === "placement") return optionTarget({ placeUnit: context.source }, view);
		if (view.decision?.kind === "expansionPurchase") return `card:${context.card}`;
		if (option === "done" && view.decision?.kind === "travelBand") return `card:${context.dest}`;
		return null;
	}
	const card = optionCard(option, view);
	if (card != null) return `card:${card}`;
	const [[kind, value]] = Object.entries(option);
	if (kind === "location") return `location:${value}`;
	if (kind === "connection") return `connection:${value}`;
	if (kind === "player" || kind === "purchasePlayer") return `player:${value}`;

	if (kind === "loyalty" || kind === "empire") return `empire:${value}`;
	if (kind === "gift" || kind === "slot") return `gift:${value}`;
	if (kind === "battleGroup") return `location:${view.context.location}`;
	if (kind === "amount") return amountTarget(view);
	if (kind === "attack") return value === "army" ? "attack:army" : "tribe" in value ? `attack:tribe:${value.tribe}` : `connection:${value.road}`;
	if (kind === "recycle" || kind === "placeUnit") {
		const [[source, id]] = Object.entries(value);
		if (source === "army" || source === "tribe") return `location:${id}`;
		if (source === "road") return `connection:${id}`;
	}
	if (kind === "removeUnit") {
		const [[source, unit]] = Object.entries(value);
		return source === "road" ? `connection:${unit.connection}` : `location:${unit.location}`;
	}
	return null;
}

// The exact pieces a player can click for an option, as [{ target, follow }]. `follow` is the answer to the next
// question that the same click already gives (which spy, which unit); it is sent only if the engine then offers it.
// Options without an exact piece fall back to optionTarget; an empty list keeps the option a button.
export function pickTargets(option, view) {
	const { context, decision } = view;
	const me = decision?.player;
	const kind = decision?.kind;
	if (option === "yes" && context?.kind === "persianArmies") return [{ target: `location:${context.location}` }];
	if (option === "done" && kind === "travelBand") return [{ target: `zone:${context.dest}:center` }];
	if (typeof option === "object") {
		if (option.step) return []; // the neighbouring cards themselves are the targets
		if (option.ability) return [{ target: `action:${option.ability.card}:${option.ability.ability}` }];
		if (option.wazir) return [{ target: `action:${option.wazir.card}:${option.wazir.action}` }];
		if (option.purchasePlayer != null) return [{ target: `hand:${option.purchasePlayer}` }];
		if (option.band) return [{ target: `zone:${context.dest}:${option.band}` }];
		if (kind === "counterTarget" && option.card != null) return spiesOn(option.card, view)
			.filter(({ seat }) => seat !== me)
			.map(({ zone, seat }) => ({ target: `spy:${option.card}:${zone}:${seat}`, follow: { removeSpy: { player: seat, zone } } }));
		if (kind === "assassinTarget" && option.card != null) return spiesOn(option.card, view)
			.filter(({ seat }) => seat === me)
			.map(({ zone }) => ({ target: `spy:${option.card}:${zone}:${me}`, follow: { spy: { card: option.card, zone } } }));
		if (kind === "campaignDefender" && option.empire) {
			const attacks = context.attacks?.[option.empire] ?? [];
			// A rank boost must be paid before the attack, so then the click only picks the defender.
			const boost = attacks.includes("yes");
			const units = attacks.filter((attack) => attack.attack)
				.map((follow) => ({ target: attackTarget(follow.attack, context.location, option.empire), ...(boost ? {} : { follow }) }));
			if (units.length) return units;
		}
		const spy = option.spy ?? option.recycle?.spy;
		if (spy) return [{ target: `spy:${spy.card}:${spy.zone}:${me}` }];
		if (option.removeSpy) return [{ target: `spy:${context.card}:${option.removeSpy.zone}:${option.removeSpy.player}` }];
		if (option.capture) return [{ target: `spy:${option.capture.card}:${option.capture.zone}:${option.capture.player}` }];
		if (option.recycle) {
			const [[source, id]] = Object.entries(option.recycle);
			if (source === "gift") return [{ target: `gift:${id}` }];
			return [{ target: unitTarget(source, id, source === "tribe" ? me : view.players[me].loyalty) }];
		}
		if (option.removeUnit) {
			const [[source, unit]] = Object.entries(option.removeUnit);
			return [{ target: unitTarget(source, unit.connection ?? unit.location, unit.player ?? unit.empire) }];
		}
		if (option.attack) return [{ target: attackTarget(option.attack, context.location, context.defender) }];
	}
	const target = optionTarget(option, view);
	return target ? [{ target }] : [];
}

const unitTarget = (unit, place, owner) => `${unit}:${place}:${owner}`; // owner: a seat for tribes, an empire for armies and roads
const attackTarget = (attack, location, empire) => attack === "army" ? unitTarget("army", location, empire)
	: attack.tribe != null ? unitTarget("tribe", location, attack.tribe) : unitTarget("road", attack.road, empire);

const spiesOn = (card, view) => {
	const spies = view.spies.find((entry) => entry.card === card);
	return ["patriot", "center", "prize"].flatMap((zone) => (spies?.[zone] ?? []).flatMap((count, seat) => count ? [{ zone, seat }] : []));
};

// Why a printed action cannot be taken now, in the engine's words for it.
export const blockReason = (code) => ({
	used: t("this card was already used this turn"),
	noActions: t("you have used both paid actions, and the regime does not make this one free"),
	noSpies: t("you have no spies on any court card"),
	noEnemySpies: t("no other player has a spy on a card where you have one"),
	noBribeTarget: t("you have no spy on another player's court card"),
	bribeProtected: t("Propaganda protects the cards your spies are on"),
	noMoney: t("you cannot afford it"),
	noMarketRupees: t("there are no rupees on market cards"),
	famine: t("Famine in India suspends it"),
	notRuler: t("you need a tribe and the most units in this card's region"),
	nothingToTax: t("nobody with a card of this region has unsheltered rupees, and its market cards hold none"),
	weather: t("Bad Weather suspends campaigns"),
	noArmies: t("your empire has no armies on the map"),
})[code] ?? t("not available now");

// Where an amount is spent on screen; null (a button or the amounts popover) when it has no place.
function amountTarget({ decision, context, market }) {
	if (decision?.kind === "campaignCount") return `location:${context.dest}`;
	if (context?.kind === "consolidateCount") return `location:${context.location}`;
	if (decision?.kind === "giftAmount") return `player:${context.recipient}`;
	if (decision?.kind === "discountAmount") return `player:${context.target}`;
	if (decision?.kind === "badalSpend") return `card:${context.card}`;
	if (context?.kind === "wazirBoost") return `card:${context.host}`;
	if (decision?.kind !== "taxAmount") return null;
	if (context.target < 5) return `player:${context.target}`; // seats 0-4; higher values are market slots, six per row
	const slot = market[Math.floor((context.target - 5) / 6)]?.[(context.target - 5) % 6];
	return slot ? `card:${slot.card.id}` : null;
}

// Agreed amounts plus the full price of every tribe owner not asked for a discount.
const playCost = ({ owed, accepted, resolved }) => owed.reduce((sum, amount, seat) => sum + (resolved[seat] ? accepted[seat] : amount), 0);

// Whether the previewed choice, once saved, passes the turn on.
export function endsTurn(before, after) {
	const seat = before.currentPlayer;
	if (before.decision.player !== seat || before.decision.kind === "setupLoyalty") return false;
	return before.decision.kind === "cleanupDiscard" || after.currentPlayer !== seat ||
		(after.decision.kind === "turn" && after.decision.player === seat && !after.options.length);
}

export function describeOption(option, view, playerName, cards, onCard = false) {
	const card = (id) => cards.get(id)?.name ?? `#${id + 1}`;
	const location = (id) => view.locations[id]?.name ?? `#${id + 1}`;
	const connection = (id) => {
		const road = view.connections[id];
		return road ? `${location(road.a)} – ${location(road.b)}` : `#${id + 1}`;
	};
	const fill = (message, ...values) => message.replace(/\{(\d+)\}/g, (_, i) => values[i]);
	const describe = (kind, value) => {
		switch (kind) {
			case "purchase": {
				const slot = view.market[value.row][value.col];
				return onCard ? fill(t("Buy ({0} ₹)"), slot.cost) : fill(t("Buy {0} ({1} ₹)"), slot.card.name, slot.cost);
			}
			case "market": {
				const slot = view.market[value.row][value.col];
				if (view.decision?.kind === "paymentRow") return onCard ? t("Pay here") : fill(t("Pay onto {0}"), slot.card.name);
				return onCard ? fill(t("Take ({0} ₹)"), slot.rupees) : fill(t("Take from {0} ({1} ₹)"), slot.card.name, slot.rupees);
			}
			case "play":
				return value.side === "left" ? fill(t("Play {0} on the left"), card(value.card)) : fill(t("Play {0} on the right"), card(value.card));
			case "discard": return onCard ? t("Discard") : fill(t("Discard {0}"), card(value.card));
			case "ability": return onCard ? readable(value.ability) : fill(t("{0} on {1}"), readable(value.ability), card(value.card));
			case "card": return view.decision?.kind === "travelStep" && onCard ? t("Move spy here") : card(value);
			case "loyalty":
			case "empire": {
				const order = view.decision?.kind === "setupLoyalty" ? view.context?.seatNumbers?.[value] : null;
				return order ? `${empireName(value)} · ${t("Turn order")} ${order}` : empireName(value);
			}
			case "location": return location(value);
			case "connection": return connection(value);
			case "player": return playerName(value);
			case "purchasePlayer": return fill(onCard ? t("Ask {0} to sell you a hand card. They choose the card and price.") : t("Buy a hand card from {0}"), playerName(value));
			case "activate": return onCard ? t("Activate") : fill(t("Activate {0}"), card(value));
			case "capability": return onCard ? t("Use Capability") : fill(t("Use {0}"), card(value));
			case "augment": return fill(t("Augment {0}"), card(value));
			case "wazir": {
				if (value.action === 0) return t("Consolidate (2 ₹ per unit)");
				const change = (mode) => fill(onCard ? t("{0} (6 ₹)") : t("Change to {0} (6 ₹)"), mode);
				return ({
					55: t("Campaign"), 56: change(t("Economic Boom")),
					57: change(t("Military Struggle")), 58: t("Travel"),
					59: change(t("Political Fragmentation")), 60: change(t("Intelligence War")),
				})[cards.get(value.card)?.expansionAsset];
			}
			case "release": return fill(t("Release {0}’s prisoner onto {1}"), playerName(value.owner), card(value.card));
			case "capture": return fill(t("Capture {0}’s spy ({1})"), playerName(value.player), readable(value.zone));
			case "amount":
				if (view.decision.kind === "campaignCount" || view.context?.kind === "consolidateCount") return fill(value === 1 ? t("{0} unit") : t("{0} units"), value);
				if (view.decision.kind === "badalSpend" || view.context?.kind === "wazirBoost") return fill(t("Rank +{0}"), value);
				if (["taxAmount", "giftAmount", "handSalePrice", "discountAmount"].includes(view.decision.kind)) return fill(t("{0} ₹"), value);
				return String(value);
			case "battleGroup": return fill(t("{0} armies and {1} tribes"), value.armies, value.tribes);
			case "slot":
			case "gift": return fill(t("Gift ({0} ₹)"), view.giftCosts[value]);
			case "spy": return onCard ? fill(t("Spy ({0})"), readable(value.zone)) : fill(t("Spy on {0} ({1})"), card(value.card), readable(value.zone));
			case "removeSpy": return fill(t("{0}’s spy ({1})"), playerName(value.player), readable(value.zone));
			case "band": return value === "patriot" ? t("Patriot band") : t("Prize band");
			case "side": return value === "left" ? t("Place on the left") : t("Place on the right");
			case "step": return value < 0 ? t("Move left") : t("Move right");
			case "attack": {
				if (value === "army") return t("Attack an army");
				if ("tribe" in value) return fill(t("Attack {0}’s tribe"), playerName(value.tribe));
				return fill(t("Attack road on {0}"), connection(value.road));
			}
			case "recycle": {
				const [[source, id]] = Object.entries(value);
				if (source === "army") return fill(t("Return an army from {0}"), location(id));
				if (source === "tribe") return fill(t("Return a tribe from {0}"), location(id));
				if (source === "road") return fill(t("Return a road from {0}"), connection(id));
				return fill(t("Return {0}"), describe(source, id));
			}
			case "placeUnit": {
				const [[source, id]] = Object.entries(value);
				if (source === "army") return fill(t("Place an army in {0}"), location(id));
				if (source === "tribe") return fill(t("Place a tribe in {0}"), location(id));
				if (source === "road") return fill(t("Place a road on {0}"), connection(id));
				return fill(t("Place a spy on {0}"), card(id.card));
			}
			case "removeUnit": {
				const [[source, unit]] = Object.entries(value);
				if (source === "army") return fill(t("Remove a {0} army from {1}"), empireName(unit.empire), location(unit.location));
				if (source === "tribe") return fill(t("Remove {0}’s tribe from {1}"), playerName(unit.player), location(unit.location));
				return fill(t("Remove a {0} road from {1}"), empireName(unit.empire), connection(unit.connection));
			}
			default: return readable(value);
		}
	};
	if (typeof option === "string") {
		if (option === "done" && view.decision.kind === "travelBand") return t("Stay in the center");
		if (view.decision.kind === "playPay") return option === "done" ? fill(t("Pay {0} ₹"), playCost(view.context)) : t("Cancel play");
		if (option === "done" && view.decision.kind === "campaignMove") return fill(t("Stay in {0}"), location(view.context.location));
		if (option === "yes" && view.decision.kind === "campaignAttack") return t("Pay 1 ₹ for one more attack");
		if (option === "done") return view.decision.kind === "turn" ? t("End turn") : t("Done");
		if (option === "no" && view.decision.kind === "discountAmount") return t("Cancel play");
		if (option === "no" && view.decision.kind === "headline") return t("Sabotage");
		if (option === "yes" && view.decision.kind === "headline") return t("Resolve Headline");
		if (view.decision.kind === "expansionPurchase") return option === "yes" ? t("Play as a Capability") : t("Use as an augment");
		if (option === "yes" && view.context?.kind === "overhead") return fill(t("Pay {0} ₹"), view.context.amount);
		if (option === "yes" && view.context?.kind === "persianArmies") return describe("placeUnit", { army: view.context.location });
		if (option === "no" && view.context?.kind === "persianArmies") return t("Done");
		if (option === "yes" && view.context?.kind === "placement") return describe("placeUnit", view.context.source);
		return option === "yes" ? t("Yes") : option === "no" ? t("No") : readable(option);
	}
	const [[kind, value]] = Object.entries(option);
	return describe(kind, value);
}


// Board/card/player targets a history row points at; falls back to the acting player's court.
export function historyTargets(row, view) {
	const keys = [];
	const add = (key) => {
		if (key && !keys.includes(key)) keys.push(key);
	};
	if (row && row.choice != null) {
		try {
			add(optionTarget(row.choice, view));
		} catch {
			// A missing positional detail only means this row has no board target.
		}
	}
	if (!keys.length && row?.card != null && (typeof row.card === "number" || /^\d+$/.test(String(row.card)))) add(`card:${row.card}`);
	if (!keys.length && row?.seat != null) add(`player:${row.seat}`);
	return keys;
}

// A past-tense line for a history row. `view` only supplies place names, so any position of the game will do.
export function historyLabel(row, view, playerName = (seat) => `${t("Seat")} ${seat + 1}`) {
	const { choice, card, kind } = row;
	const fill = (message, ...values) => message.replace(/\{(\d+)\}/g, (_, i) => values[i]);
	const place = (id) => view?.locations?.[id]?.name ?? `#${id + 1}`;
	const road = (id) => {
		const ends = view?.connections?.[id];
		return ends ? `${place(ends.a)} – ${place(ends.b)}` : `#${id + 1}`;
	};
	const piece = (source) => source.army != null ? fill(t("an army in {0}"), place(source.army))
		: source.tribe != null ? fill(t("a tribe in {0}"), place(source.tribe))
		: source.road != null ? fill(t("a road on {0}"), road(source.road))
		: source.gift != null ? t("a gift cube") : fill(t("a spy on {0}"), card);
	const played = row.events?.some((event) => event.startsWith("play ") && event !== "play cancelled");
	const cancelled = row.events?.includes("play cancelled");

	if (kind === "start") return t("Game started");
	if (kind === "rewind") return t("Rewound the game");
	if (kind === "resign") return t("Resigned");
	if (kind === "kickout") return t("Was kicked out");
	if (kind === "setupLoyalty") return t("Chose a starting loyalty");
	if (kind === "playPay" || kind === "discountAmount") {
		if (cancelled) return t("Took back the card instead of paying");
		if (played) return fill(t("Paid the tribe owners and played {0}"), card);
		return kind === "playPay" ? t("Asked for a discount") : t("Offered a payment");
	}
	if (kind === "discountResponse") return played ? fill(t("Answered the offer; {0} was played"), card) : t("Answered the offer");
	if (kind === "handSaleCard" || kind === "handSalePrice") return t("Answered the request to buy a hand card");
	if (kind === "handSaleResponse") return t("Answered the price of the hand card");

	if (choice?.placeUnit) return fill(t("Placed {0}"), piece(choice.placeUnit));
	if (choice?.recycle) return fill(t("Returned {0}"), piece(choice.recycle));
	if (choice?.removeUnit) {
		const [[source, unit]] = Object.entries(choice.removeUnit);
		return fill(t("Removed {0}"), piece({ [source]: unit.connection ?? unit.location }));
	}
	if (choice?.removeSpy) return fill(t("Removed {0}’s spy"), playerName(choice.removeSpy.player));
	if (choice?.attack) {
		if (choice.attack === "army") return t("Eliminated an army");
		return choice.attack.tribe != null ? fill(t("Eliminated {0}’s tribe"), playerName(choice.attack.tribe)) : fill(t("Eliminated a road on {0}"), road(choice.attack.road));
	}
	if (choice?.battleGroup) return fill(t("Campaigned with {0} armies and {1} tribes"), choice.battleGroup.armies, choice.battleGroup.tribes);
	if (choice?.capture) return fill(t("Captured {0}’s spy on {1}"), playerName(choice.capture.player), card);
	if (choice?.release) return fill(t("Released {0}’s prisoner onto {1}"), playerName(choice.release.owner), card);
	if (choice?.activate != null) return fill(t("Activated {0}"), card);
	if (choice?.capability != null || choice?.wazir) return fill(t("Used {0}"), card);
	if (choice?.purchase) return fill(t("Bought {0}"), card);
	if (choice === "play" || choice?.play) return !card ? t("Chose a card to play") : played ? fill(t("Played {0}"), card) : fill(t("Chose to play {0}"), card);
	if (choice === "discard" || choice?.discard) return card ? fill(t("Discarded {0}"), card) : t("Discarded a card");
	if (kind === "turn") {
		if (choice == null) return t("Asked to buy a hand card");
		if (choice === "done") return t("Ended turn");
		if (choice.ability) return fill(t("Used {0} with {1}"), t(readable(choice.ability.ability)), card);
	}

	const amount = choice?.amount;
	const done = choice === "done";
	const target = choice?.player != null ? playerName(choice.player) : card;
	const line = {
		playRoads: () => choice.connection != null && fill(t("Placed a road on {0}"), road(choice.connection)),
		bonusRupee: () => card && fill(t("Took a bonus rupee from {0}"), card),
		cleanupDiscard: () => card && fill(t("Discarded {0} in cleanup"), card),
		purgeCard: () => card && fill(t("Returned {0} to hand"), card),
		cullDiscard: () => done && t("Kept the rest of the hand"),
		travelStart: () => card && fill(t("Picked up a spy on {0}"), card),
		travelStep: () => card && fill(t("Moved the spy to {0}"), card),
		travelBand: () => choice.band === "patriot" ? t("Put the spy on the patriot band") : choice.band === "prize" ? t("Put the spy on the prize band") : t("Kept the spy in the center"),
		counterTarget: () => card && fill(t("Searched {0} for spies"), card),
		bribeTarget: () => card && fill(t("Bribed {0}"), card),
		bribeSide: () => choice.side === "left" ? t("Placed the bribed card on the left") : t("Placed the bribed card on the right"),
		assassinTarget: () => card && fill(t("Assassinated {0}"), card),
		assassinSpy: () => t("Gave up a spy for the assassination"),
		takePrize: () => choice === "yes" ? t("Took the card as a loyalty prize") : t("Declined the loyalty prize"),
		commerceTake: () => card && fill(t("Took a rupee from {0}"), card),
		giftSlot: () => choice.slot != null ? fill(t("Bought a gift ({0} ₹)"), view?.giftCosts?.[choice.slot] ?? "") : target && fill(t("Chose to give rupees to {0}"), target),
		giftAmount: () => amount != null && fill(t("Gave {0} ₹"), amount),
		paymentRow: () => card && fill(t("Paid onto {0}"), card),
		taxTake: () => target && fill(t("Taxed {0}"), target),
		taxAmount: () => amount != null && fill(t("Collected {0} ₹"), amount),
		campaignLocation: () => choice.location != null && fill(t("Campaigned in {0}"), place(choice.location)),
		campaignMove: () => choice.location != null && fill(t("Moved the battle group to {0}"), place(choice.location)),
		campaignCount: () => amount != null && fill(t("Units moved: {0}"), amount),
		campaignDefender: () => choice.empire && fill(t("Attacked {0}"), empireName(choice.empire)),
		overthrow: () => card && fill(t("Overthrew {0}"), card),
		badalSpend: () => amount != null && fill(t("Badal tokens spent: {0}"), amount),
		badalTake: () => choice === "yes" ? t("Took a Badal token") : t("Declined a Badal token"),
		badalSource: () => target && fill(t("Took a Badal token from {0}"), target),
		honeymoonCard: () => card && fill(t("Kept {0} for the Honeymoon"), card),
		campaignConsent: () => target && fill(t("Asked {0} for Intel consent"), target),
		consentResponse: () => choice === "yes" ? t("Granted Intel consent") : t("Refused Intel consent"),
		wazirHost: () => card && fill(t("Hosted the Wazir on {0}"), card),
		expansionPurchase: () => choice === "yes" ? t("Played it as a Capability") : t("Used it as an augment"),
		augmentTarget: () => card && fill(t("Augmented {0}"), card),
		headline: () => choice === "yes" ? t("Resolved the Headline") : choice === "no" && t("Sabotaged the Headline"),
		consolidate: () => amount != null ? fill(t("Units to place: {0}"), amount) : choice === "yes" && t("Placed the unit"),
	}[kind];
	const text = choice != null && line?.();
	if (text) return text;
	if (done) return t("Finished");
	const detail = target ?? amount ?? (choice?.location != null ? place(choice.location) : choice?.connection != null ? road(choice.connection)
		: choice === "yes" ? t("Yes") : choice === "no" ? t("No") : null);
	const title = decisionTitle(kind, { kind: row.contextKind });
	return detail == null ? title : `${title} · ${detail}`;
}
