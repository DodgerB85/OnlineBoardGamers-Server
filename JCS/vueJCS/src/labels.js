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
