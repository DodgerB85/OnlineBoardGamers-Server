import { t } from "./protocol.js";

// Sampled from the printed family pieces (assets/pieces/family), in art.js seatColourNames order.
export const seatColours = ["#90d8e8", "#d8d8d8", "#a8d890", "#f8b0b8", "#c0b0e0", "#f8e088"];

// Action fields that hold a seat number.
const SEAT_FIELDS = new Set(["from", "to", "guarantor", "owner", "seat"]);

export function readable(word) {
	const text = String(word ?? "").replace(/([a-z])([A-Z])/g, "$1 $2");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

export const decisionTitle = (kind) => (kind ? t(readable(kind)) : "");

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
export function describeOption(option, playerName) {
	if (typeof option === "string") return t(readable(option));
	const [[key, value]] = Object.entries(option);
	return `${t(readable(key))}: ${describeValue(key, value, playerName)}`;
}

// Engine Office (serde: "chairman" | {president: n} | {governor: n}) -> Office::ix.
export function officeIndex(office) {
	if (typeof office === "string") return { chairman: 0, trade: 1, shipping: 2, military: 3, governorGeneral: 7, china: 8 }[office];
	if ("president" in office) return 4 + office.president;
	return 9 + office.governor;
}

// The board/card element a player clicks for an option, or null for a plain button.
// Keys: region:i, order:i, zone:i, army:i, office:i, london:i (London card id), law:i, seat:i.
export function optionTarget(option) {
	if (typeof option !== "object") return null;
	const [[kind, value]] = Object.entries(option);
	if (["region", "order", "zone", "army"].includes(kind)) return `${kind}:${value}`;
	if (kind === "office") return `office:${officeIndex(value)}`;
	if (kind === "place") return `order:${value.order}`;
	if (kind === "play") return `london:${value}`;
	if (kind === "select" || kind === "law") return `law:${value}`;
	if (kind === "seat") return `seat:${value}`;
	if (kind === "assign") return `army:${value.army}`;
	if (kind === "writer") return `office:${4 + value.presidency}`; // the presidency box holds its writers
	return null;
}

export function historyLabel(row, playerName = (seat) => String(seat)) {
	if (row.kind === "start") return t("Game started");
	if (row.kind === "rewind") return t("Rewound the game");
	if (row.kind === "resign") return t("Resigned");
	if (row.kind === "kickout") return t("Was kicked out");
	if (row.choice === "giveBlackmail") return t("Gave a blackmail card");
	return row.choice == null ? decisionTitle(row.kind) : describeOption(row.choice, playerName);
}

// Office index order of the engine's Office::ix.
const OFFICES = ["Chairman", "Director of Trade", "Manager of Shipping", "Military Affairs",
	"President of Bombay", "President of Madras", "President of Bengal", "Governor-General", "Superintendent of Trade in China"];
export const officeName = (index) => t(OFFICES[index] ?? "Governor") + (index >= OFFICES.length ? " " + (index - OFFICES.length + 1) : "");
