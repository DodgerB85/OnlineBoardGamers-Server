import boardURL from "../../assets/board/board.webp?url";
import rulesURL from "../../Pax_Pamir_Rules_5.1.2015.pdf?url";
import backURL from "../../assets/cards/backs/pax-pamir-logo.webp?url";

// Engine cards: 1-93 draw deck, 99-102 topples. 94-98 and 103-120 are loyalty, regime, aid, favor and region cards the view never shows.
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

// icons["suit-military"], icons["action-tax"], icons["faction-britain"], ...
const iconURLs = import.meta.glob("../../assets/icons/*.webp", { eager: true, import: "default", query: "?url" });
export const icons = Object.fromEntries(Object.entries(iconURLs).map(([path, url]) => [path.match(/([^/]+)\.webp$/)[1], url]));

// Favor cards 112-114, in empire order (Britain, Russia, Afghan).
export const favorCards = Object.values(import.meta.glob("../../assets/cards/fronts/11[2-4].webp", { eager: true, import: "default", query: "?url" }));

// Regime cards 103-106: military, intelligence, political, economic.
const regimeURLs = Object.values(import.meta.glob("../../assets/cards/fronts/10[3-6].webp", { eager: true, import: "default", query: "?url" }));
export const regimeCard = (mode) => regimeURLs[["military", "intelligence", "political", "economic"].indexOf(mode)];

export { boardURL, rulesURL, backURL };
export const cardArt = (card) => cardURLs.get(card.number);
