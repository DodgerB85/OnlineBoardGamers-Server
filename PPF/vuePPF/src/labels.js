import { t } from "./protocol.js";

export const empires = ["britain", "russia", "afghan"];
export const empireNames = () => [t("Britain"), t("Russia"), t("Afghan")];
export const empireName = (empire) => empireNames()[empires.indexOf(empire)] ?? t("Undecided");
export const empireColours = ["#c62f2c", "#1b6ea8", "#1f7f45"]; // printed faction colours: Britain red, Russia blue, Afghan green
export const seatColours = ["#f4f1ea", "#262626", "#e07b1a", "#f2c626", "#7b3f9e"]; // rulebook player cubes: white, black, orange, yellow, purple

export function readable(word) {
	const text = String(word ?? "").replace(/([a-z])([A-Z])/g, "$1 $2");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

export function decisionTitle(kind) {
	return ({
		setupLoyalty: t("Choose your starting loyalty"),
		turn: t("Choose an action"),
		playRoads: t("Choose a road to place"),
		bonusRupee: t("Take a bonus rupee"),
		cleanupDiscard: t("Discard for cleanup"),
		purgeCard: t("Choose a card for the purge"),
		purgeDisposition: t("Keep this card in hand?"),
		travelStart: t("Choose a spy to move"),
		travelStep: t("Move your spy"),
		travelBand: t("Choose a band for your spy"),
		counterTarget: t("Choose a card for counter-espionage"),
		counterSpy: t("Choose a spy to remove"),
		bribeTarget: t("Choose a card to bribe"),
		bribeSide: t("Place the bribed card"),
		bribeLoyalty: t("Change loyalty?"),
		assassinTarget: t("Choose a card to assassinate"),
		assassinSpy: t("Choose a spy for the assassination"),
		takePrize: t("Take this loyalty prize?"),
		commerceTake: t("Take a rupee from the market"),
		giftSlot: t("Choose a gift"),
		taxTake: t("Choose a player to tax"),
		taxAmount: t("Choose how much to tax"),
		campaignLocation: t("Choose where to campaign"),
		campaignMove: t("Choose where to move your armies"),
		campaignCount: t("Choose how many armies to move"),
		campaignDefender: t("Choose an empire to attack"),
		campaignAttack: t("Choose a unit to attack"),
		overthrow: t("Choose a card to overthrow"),
		badalSpend: t("Spend Badal tokens"),
		badalTake: t("Take a Badal token?"),
		badalSource: t("Choose a player to take Badal from"),
		leveragedChoice: t("Resolve the Leveraged shortfall"),
		recycle: t("Choose a piece to return"),
		honeymoonCard: t("Choose a card for the Honeymoon"),
		honeymoonDisposition: t("Keep this card in hand?"),
		campaignConsent: t("Ask for Intel consent"),
		consentResponse: t("Grant Intel consent?"),
		offerRupees: t("Choose how many rupees to offer"),
		offerCard: t("Choose a card to offer"),
		offerResponse: t("Accept this offer?"),
		playPay: t("Pay for the play or ask for a discount"),
		discountAmount: t("Choose the payment to offer"),
		discountResponse: t("Accept the proposed payment?"),
	})[kind] ?? readable(kind);
}

export function cardIndex(view) {
	const cards = view.players.flatMap((player) => [
		...player.tableau, ...player.prizes, ...(Array.isArray(player.hand) ? player.hand : []),
	]);
	for (const row of view.market) {
		for (const slot of row) if (slot) cards.push(slot.card);
	}
	return new Map(cards.map((card) => [card.id, card]));
}

export function optionCard(option, view) {
	const market = option.purchase ?? option.market;
	return market ? view.market[market.row]?.[market.col]?.card.id : (
		option.play?.card ?? option.discard?.card ?? option.ability?.card ??
		option.spy?.card ?? option.recycle?.spy?.card ?? option.card
	);
}

// The on-screen thing a player clicks for an option; null keeps it a button (done, yes/no, amounts, spy steps).
export function optionTarget(option, view) {
	if (typeof option !== "object") return null;
	const card = optionCard(option, view);
	if (card != null) return `card:${card}`;
	const [[kind, value]] = Object.entries(option);
	if (kind === "location") return `location:${value}`;
	if (kind === "connection") return `connection:${value}`;
	if (kind === "player" || kind === "offer") return `player:${value}`;

	if (kind === "loyalty" || kind === "empire") return `empire:${value}`;
	if (kind === "gift" || kind === "slot") return `gift:${value}`;
	if (kind === "attack") return value === "army" ? "attack:army" : "tribe" in value ? `attack:tribe:${value.tribe}` : `connection:${value.road}`;
	if (kind === "recycle") {
		const [[source, id]] = Object.entries(value);
		if (source === "army" || source === "tribe") return `location:${id}`;
		if (source === "road") return `connection:${id}`;
	}
	return null;
}

// onCard: the label sits by the clicked card, so it leaves out the card name.
// Cards the travelling spy can reach with its remaining moves: {card, dir, k} for k single steps in dir.
// The spy track runs through every court in turn order and wraps, like the engine's track_cards.
export function travelDestinations(view) {
	const track = view.turnOrder.flatMap((seat) => view.players[seat].tableau.filter((c) => !c.topple).map((c) => c.id));
	const at = track.indexOf(view.context?.card);
	if (at < 0 || track.length < 2) return [];
	const out = [];
	for (const dir of [-1, 1]) {
		for (let k = 1; k <= view.context.steps; k++) out.push({ card: track[(((at + dir * k) % track.length) + track.length) % track.length], dir, k });
	}
	return out;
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
				return onCard ? fill(t("Take ({0} ₹)"), slot.rupees) : fill(t("Take from {0} ({1} ₹)"), slot.card.name, slot.rupees);
			}
			case "play":
				return value.side === "left" ? fill(t("Play {0} on the left"), card(value.card)) : fill(t("Play {0} on the right"), card(value.card));
			case "discard": return onCard ? t("Discard") : fill(t("Discard {0}"), card(value.card));
			case "ability": return onCard ? readable(value.ability) : fill(t("{0} on {1}"), readable(value.ability), card(value.card));
			case "card": return card(value);
			case "loyalty":
			case "empire": {
				const order = view.decision?.kind === "setupLoyalty" ? view.context?.seatNumbers?.[value] : null;
				return order ? `${empireName(value)} · ${t("Turn order")} ${order}` : empireName(value);
			}
			case "location": return location(value);
			case "connection": return connection(value);
			case "player": return playerName(value);
			case "offer": return fill(t("Make an offer to {0}"), playerName(value));
			case "amount": return String(value);
			case "slot":
			case "gift": return fill(t("Gift ({0} ₹)"), view.giftCosts[value]);
			case "spy": return onCard ? fill(t("Spy ({0})"), readable(value.zone)) : fill(t("Spy on {0} ({1})"), card(value.card), readable(value.zone));
			case "removeSpy": return fill(t("{0}’s spy ({1})"), playerName(value.player), readable(value.zone));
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
			default: return readable(value);
		}
	};
	if (typeof option === "string") {
		if (option === "done") return view.decision.kind === "turn" ? t("End turn") : t("Done");
		if (option === "no" && view.decision.kind === "offerCard") return t("No card");
		return option === "yes" ? t("Yes") : option === "no" ? t("No") : readable(option);
	}
	const [[kind, value]] = Object.entries(option);
	return describe(kind, value);
}

export function historyLabel(row) {
	if (row.kind === "start") return t("Game started");
	if (row.kind === "rewind") return t("Rewound the game");
	if (row.kind === "resign") return t("Resigned");
	if (row.kind === "kickout") return t("Was kicked out");
	if (row.kind === "setupLoyalty") return t("Chose a starting loyalty");
	if (row.kind !== "turn") return decisionTitle(row.kind);
	if (row.choice == null) return t("Started an offer");
	if (row.choice === "done") return t("Ended turn");
	if (typeof row.choice === "string") return t(readable(row.choice));
	if (row.choice.ability) return t(readable(row.choice.ability.ability));
	return t(readable(Object.keys(row.choice)[0]));
}
