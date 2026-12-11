import boardURL from "../../assets/board/board.webp?url";
import rulesURL from "../../Pax_Pamir_Living_Rules_(1.2).pdf?url";
import backURL from "../../assets/cards/backs/pax-pamir-logo.webp?url";

// Printed base numbers overlap expansion numbers; expansionAsset selects its own art namespace.
const frontURLs = import.meta.glob([
	"../../assets/cards/fronts/0[0-9][0-9].webp",
	"../../assets/cards/fronts/10[0-2].webp",
], {
	eager: true,
	import: "default",
	query: "?url",
});
const cardURLs = new Map(Object.entries(frontURLs).map(([path, url]) => [
	Number(path.match(/(\d+)\.webp$/)[1]),
	url,
]));
const expansionURLs = import.meta.glob("../../assets/expansion/khyber-knives/cards/fronts/*.webp", {
	eager: true, import: "default", query: "?url",
});
const expansionCardURLs = new Map(Object.entries(expansionURLs).map(([path, url]) => [
	Number(path.match(/(\d+)\.webp$/)[1]), url,
]));

// icons["suit-military"], icons["action-tax"], icons["faction-britain"], ...
const iconURLs = import.meta.glob("../../assets/icons/*.webp", { eager: true, import: "default", query: "?url" });
export const icons = Object.fromEntries(Object.entries(iconURLs).map(([path, url]) => [path.match(/([^/]+)\.webp$/)[1], url]));


// Regime cards 103-106: military, intelligence, political, economic.
const regimeURLs = Object.values(import.meta.glob("../../assets/cards/fronts/10[3-6].webp", { eager: true, import: "default", query: "?url" }));
export const regimeCard = (mode) => regimeURLs[["military", "intelligence", "political", "economic"].indexOf(mode)];

export { boardURL, rulesURL, backURL };
export const cardArt = (card) => card.expansionAsset ? expansionCardURLs.get(card.expansionAsset) : cardURLs.get(card.number);
