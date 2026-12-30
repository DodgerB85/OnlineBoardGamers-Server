import { londonCardName } from "./labels.js";
import { t } from "./protocol.js";

// When the table can be stopped for a held blackmail card (engine State::pause_moments).
const MOMENTS = {
	turnStart: "At the start of the turn", vote: "Before the Deregulation vote", londonAttrition: "London Season: before attrition",
	retire: "London Season: before retirements", prestige: "London Season: before prestige cards", family: "At the start of Family",
	newShares: "Before new Company shares", firms: "At the start of Firms", firmStrategy: "Before firm strategies", hiring: "At the start of Hiring",
	operation: "At the start of Company Operation", bonuses: "At the start of Bonuses", revenue: "At the start of Revenue",
	events: "Before Events in India", parliament: "At the start of Parliament", upkeep: "At the start of Upkeep",
	cancel: "When another player plays blackmail",
};
const SCANDALS = [3, 4], MERCANTILE = 7; // engine London card indices
export function momentLabel(card, moment) {
	if (moment === "success") return card === MERCANTILE ? t("After a successful Trade roll") : t("After a successful Deploy roll");
	if (moment === "failure") return card === MERCANTILE ? t("After a failed Trade roll") : t("After a failed Deploy roll");
	if (SCANDALS.includes(card) && moment === "revenue") return t("At the end of Revenue");
	if (SCANDALS.includes(card) && moment === "vote") return t("Before the vote in Parliament");
	return t(MOMENTS[moment]);
}

// The viewer's facedown blackmail: `moments` is the engine's list and default per card, `pauses` the saved ticks.
export function heldBlackmail(moments = {}, pauses = {}) {
	return Object.entries(moments).map(([id, { moments: list, default: usual }]) => {
		const armed = pauses[id] ?? list.filter((moment) => moment === usual);
		return { id: Number(id), name: londonCardName(id), moments: list, armed, unset: list.length > 0 && !armed.length };
	});
}
