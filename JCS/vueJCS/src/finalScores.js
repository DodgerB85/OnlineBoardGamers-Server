// Shared final standings for the game-over panel and the history final card.
// score_log lists [seat, kind, vp]; VP beyond the log is retirement VP.
export function finalScores(view, { playerName = (seat) => String(seat), missing = [], departed = [] } = {}) {
	const players = view?.players ?? [];
	const log = view?.score_log ?? [];
	const winner = view?.winner ?? null;
	const departedNames = new Set(missing ?? []);
	const departedSeats = departed instanceof Set ? departed : new Set(departed ?? []);
	const scored = players.map((p, seat) => {
		const lines = {};
		for (const [s, kind, vp] of log) if (s === seat) lines[kind] = (lines[kind] ?? 0) + vp;
		const rest = p.vp - Object.values(lines).reduce((a, b) => a + b, 0);
		if (rest) lines.retirement = rest;
		const name = playerName(seat);
		return {
			seat,
			name,
			total: p.vp,
			left: departedNames.has(name) || departedSeats.has(seat),
			lines: Object.entries(lines).map(([kind, vp]) => ({ kind, vp })),
		};
	});
	// The engine settles ties (window icons, then Prime Minister order); equal totals share a place.
	// A departed seat ranks last under the real name with (L).
	scored.sort((a, b) => (Number(b.seat === winner) - Number(a.seat === winner)) || (Number(a.left) - Number(b.left)) || b.total - a.total);
	scored.forEach((r) => { r.place = r.seat === winner ? 1 : 2 + scored.filter((o) => o.seat !== winner && (o.left === r.left ? o.total > r.total : r.left)).length; });
	return scored;
}
