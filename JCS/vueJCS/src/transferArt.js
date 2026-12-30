import coinIcon from "../../assets/icons/coin.webp?url";
import shareIcon from "../../assets/icons/company-share.webp?url";
import { back, familyPiece, londonCard, luxuryCard, promiseCard, shipyardCard, workshopCard } from "./cardArt.js";
import { t } from "./protocol.js";

// Mini cards (promises, enterprises) are landscape and wide; London cards are tall and narrower; a share or coin is an icon.
function entArt(item) {
	const [[kind, n]] = Object.entries(item);
	return kind === "shipyard" ? { src: shipyardCard(n), size: "wide" } : kind === "workshop" ? { src: workshopCard(), size: "wide" }
		: kind === "luxury" ? { src: luxuryCard(), size: "wide" } : { src: londonCard(n), size: "tall" };
}

// The picture of one transfer action; promise cubes and the Player Button have none.
export function transferArt(option, playerName) {
	const [[key, v]] = Object.entries(option);
	if (key === "giveCash") return { src: coinIcon, size: "icon" };
	if (key === "giveCubes" || key === "giveButton") return null;
	if (key === "giveBlackmail") return { src: v.card == null ? back("blackmail") : londonCard(v.card), size: "tall" };
	if (key === "giveFirmShare") return { src: familyPiece(v.manager, 0), size: "share", caption: `${playerName(v.manager)} · ${t("Firm share")}` };
	if (["giveShare", "giveImmatureShare"].includes(key)) return { src: shareIcon, size: "share", caption: t("Company share"), note: key === "giveImmatureShare" ? t("New this turn") : null };
	if (key === "givePromise" || key === "callPromise") return { src: promiseCard(v.guarantor, v.kind), size: "wide" };
	if (key !== "crownTrade") return entArt(v.item);
	if (v.trade === "cash" || v.trade === "pound") return { src: coinIcon, size: "icon" };
	if (["giveShare", "takeShare", "giveImmatureShare", "takeImmatureShare"].includes(v.trade)) return { src: shareIcon, size: "share", caption: t("Company share"), note: v.trade.includes("Immature") ? t("New this turn") : null };
	const [[kind, x]] = Object.entries(v.trade);
	return kind === "removePromise" ? { src: promiseCard(x.guarantor, x.kind), size: "wide" } : entArt(x);
}
