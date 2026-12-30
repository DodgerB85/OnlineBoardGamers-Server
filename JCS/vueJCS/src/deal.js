// Two-sided deals: the pieces one player can put in, and the terms picked from them. Items are engine transfer actions.
const parts = (item) => Object.entries(item)[0];
const AMOUNTS = ["giveCash", "giveCubes"];
export const itemKey = (item) => (AMOUNTS.includes(parts(item)[0]) ? parts(item)[0] : JSON.stringify(item));

const times = (list, seat) => (list ?? []).filter((s) => s === seat).length;
// The engine lists one of each kind of share; the position says how many there are.
function owned(item, view) {
	const [kind, v] = parts(item);
	if (kind === "giveShare") return times(view.court, v.from) - (view.immature?.[v.from] ?? 0);
	if (kind === "giveImmatureShare") return view.immature?.[v.from] ?? 1;
	if (kind === "giveFirmShare") return times(view.firms?.[v.manager]?.shares, v.from);
	return 1;
}

// What `from` could hand to `to`: one row per cash, cubes, card or kind of share, with the most that can move.
export function dealRows(options, from, to, view) {
	const rows = new Map();
	for (const item of options) {
		const [kind, v] = parts(item);
		if (v.from !== from || v.to !== to) continue;
		const key = itemKey(item);
		const amount = AMOUNTS.includes(kind);
		const max = amount ? Math.max(v.amount, rows.get(key)?.max ?? 0) : Math.max(1, owned(item, view));
		rows.set(key, { key, item, amount, max });
	}
	return [...rows.values()];
}

// { row key: how many } -> the items to send.
export const dealItems = (rows, picked) => rows.flatMap(({ key, item, amount, max }) => {
	const n = Math.min(max, Math.max(0, Math.floor(Number(picked[key]) || 0)));
	if (!n) return [];
	const [kind, v] = parts(item);
	return amount ? [{ [kind]: { ...v, amount: n } }] : Array(n).fill(item);
});

// The other way round, to open the form with an offer's terms.
export function pickedFrom(items) {
	const picked = {};
	for (const item of items) picked[itemKey(item)] = (picked[itemKey(item)] ?? 0) + (parts(item)[1].amount ?? 1);
	return picked;
}

// Equal items as one entry with a count.
export function groupItems(items) {
	const groups = new Map();
	for (const item of items) {
		const key = JSON.stringify(item);
		groups.set(key, { key, item, n: (groups.get(key)?.n ?? 0) + 1 });
	}
	return [...groups.values()];
}
