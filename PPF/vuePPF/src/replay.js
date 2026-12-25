// A loaded replay: one projected view per step, stepped locally. `live` is
// whatever the caller held aside and wants back from stop().
export function createReplay(data, live, step = data.views.length - 1) {
	const last = data.views.length - 1;
	const replay = {
		last,
		rows: data.rows,
		views: data.views,
		step: 0,
		stop: () => live,
		goTo(to) {
			this.step = Math.max(0, Math.min(last, Math.trunc(Number(to)) || 0));
			return data.views[this.step]; // `this` is the Vue proxy, so the page sees the step change
		},
	};
	replay.goTo(step);
	return replay;
}

// First replay frame of the seat's previous turn before `step`, scanning
// backwards for the frame where the turn changed to that seat.
export function previousOwnTurnStep(views, seat, step) {
	if (!Array.isArray(views) || seat == null || seat < 0) return null;
	const own = (view) => view && (view.currentPlayer === seat || view.decision?.player === seat) && view.decision?.kind !== "setupLoyalty";
	for (let frame = Math.min(step, views.length) - 1; frame > 0; frame--) {
		if (!own(views[frame])) continue;
		if (!own(views[frame - 1]) || views[frame - 1].turn !== views[frame].turn) return frame;
	}
	return null;
}
