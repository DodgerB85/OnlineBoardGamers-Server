import { optionTarget } from "./labels.js";

// Read-only board/card targets for viewers who are not answering the decision.
// publicOptions is the deciding seat's legal actions, redacted for other viewers.
export function previewTargetKeys(view, { myTurn = false, gameOver = false, replay = false, endTurnReady = false } = {}) {
	if (myTurn || gameOver || replay || endTurnReady) return [];
	const options = Array.isArray(view?.publicOptions) ? view.publicOptions : [];
	const keys = [];
	for (const option of options) {
		try {
			const key = optionTarget(option, view);
			if (typeof key === "string" && key && !key.includes(":null") && !keys.includes(key)) keys.push(key);
		} catch {
			// A missing positional detail only means this option has no board target.
		}
	}
	return keys;
}
