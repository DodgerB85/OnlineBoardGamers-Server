// The question a draft answers. Another player's move or gift must not turn a "yes" into a yes to something else.
export function question(view) {
	const { cand, office, target } = view?.ctx ?? {};
	return JSON.stringify([view?.turn, view?.decision?.kind, view?.firm_prop, cand, office, target]);
}

// Make the held choices again on the new position: the longest run from the start that is still legal.
// `steps` says how many actions each choice (or form) added; one form is kept or dropped as a whole.
// `preview(actions)` resolves to the server's answer; an `error` in it means those choices are not legal.
export async function replayDraft(actions, steps, preview) {
	for (let n = steps.length; n > 0; n--) {
		const kept = steps.slice(0, n);
		const data = await preview(actions.slice(0, kept.reduce((sum, count) => sum + count, 0)));
		if (!data.error) return { kept, data };
	}
	return { kept: [], data: null };
}
