// The ballot's choices as the engine's vote actions, in the order they are legal:
// a guarantor's promised enterprises before any other vote, a coalition last (it waits for the partner), else Done.
export function ballotActions({ dir, cash, partner, items, seat }) {
	const useVoter = (item) => ({ useVoter: [dir, { ent: item.ent }] });
	const promised = items.filter((item) => item.owner !== seat), own = items.filter((item) => item.owner === seat);
	const actions = [...promised, ...own].map(useVoter);
	if (cash && partner == null) actions.push({ cast: { dir, cash } });
	actions.push(cash && partner != null ? { coalition: { to: partner, cash } } : "done");
	return actions;
}

// One Amount per office in the engine's order. The Chairman stops when the Balance is spent, and the last office takes the rest unasked.
export function allocationActions(amounts) {
	let left = amounts.reduce((sum, n) => sum + n, 0);
	const actions = [];
	for (const amount of amounts.slice(0, -1)) {
		if (left <= 0) break;
		actions.push({ amount });
		left -= amount;
	}
	return actions;
}
