// A loaded replay: one projected view per step, stepped locally. `live` is
// whatever the caller held aside and wants back from stop().
export function createReplay(data, live, step = data.views.length - 1) {
	const last = data.views.length - 1;
	const replay = {
		last,
		rows: data.rows,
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
