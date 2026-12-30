// Dice odds of a success check: the lowest die decides, 1-2 success, 3-4 failure, 5-6 catastrophe (engine roll_check).
export function odds(dice) {
	if (!(dice > 0)) return null; // the engine never offers a roll without dice
	const noSuccess = (4 / 6) ** dice, catastrophe = (2 / 6) ** dice;
	return { success: 1 - noSuccess, failure: noSuccess - catastrophe, catastrophe };
}

// Whole percents, without rounding a possible result to never (or a likely one to certain).
export function percent(chance) {
	if (chance > 0 && chance < 0.01) return "<1%";
	if (chance > 0.99 && chance < 1) return ">99%";
	return `${Math.round(chance * 100)}%`;
}

// Every ship in China rolls a die.
export const chinaDice = (view) => (view.company_ships[3] ?? 0) + (view.extra_ships[3] ?? 0) + view.ships.filter((s) => s.loc.zone === 3).length;

// The rolls the deciding player can choose between: { pay?: £, dice, now?: ready to roll }.
export function diceChoices(view) {
	const kind = view?.decision?.kind, options = view?.options ?? [];
	const spends = (cost) => options.filter((o) => o?.amount > cost).map((o) => ({ pay: o.amount, dice: o.amount - cost }));
	switch (kind) {
		case "envoy":
		case "governSpend":
			return spends(0);
		case "tradeSpend":
			return spends(view.ctx.list.length);
		case "tradeDeclare": { // the most dice this declaration leaves
			const pay = view.treasury[view.ctx.i]; // engine ctx.i 4..6: the acting Presidency's office
			return options.includes("yes") ? [{ pay, dice: pay - view.ctx.list.length }] : [];
		}
		case "firmStrategy":
			return [...new Set(options.filter((o) => o?.strategy?.zone != null).map((o) => o.strategy.cash))].sort((a, b) => a - b).map((cash) => ({ pay: cash, dice: cash }));
		case "administer":
			return options.includes("administer") ? [{ dice: view.ctx.pool }] : [];
		case "chinaTrade":
			return [{ dice: chinaDice(view) }];
		case "deployExhaust": { // force above the region's strength rolls; each ready piece can add to it
			if (view.deploy?.ready == null) return [];
			const now = view.deploy.force - view.deploy.strength, most = now + view.deploy.ready;
			return Array.from({ length: Math.max(0, most - Math.max(1, now) + 1) }, (_, i) => Math.max(1, now) + i).map((dice) => ({ dice, now: dice === now }));
		}
		default:
			return [];
	}
}
