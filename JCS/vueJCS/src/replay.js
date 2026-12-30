// Each history row with the position its choice was made in (step k is chosen in views[k - 1]), so labels can name the office, card or hirer.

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
			this.step = Math.max(0, Math.min(this.last, Math.trunc(Number(to)) || 0));
			return data.views[this.step];
		},
	};
	replay.goTo(step);
	return replay;
}
