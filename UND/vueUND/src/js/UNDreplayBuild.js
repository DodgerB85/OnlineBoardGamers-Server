import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"

export function historyActionFromRow(row) {
	const event = row[0]
	const params = row[3] ?? {}
	switch (event) {
		case rf.HIST_END_TURN:
			return { type: "endTurn" }
		case rf.HIST_END_PRETURN:
		case rf.HIST_PRETURN_END:
			return { type: "endPreturn" }
		case rf.HIST_INIT_COMMIT:
			return { type: "commitInitiative", cardId: params.cardId, nonce: params.nonce, reveal: false }
		case rf.HIST_INIT_COMMIT_REVEAL:
			return { type: "commitInitiative", cardId: params.cardId, nonce: params.nonce, reveal: true }
		case rf.HIST_INIT_REVEAL:
			return { type: "revealInitiative", cardId: params.cardId, nonce: params.nonce }
		case rf.HIST_PLAY:
			return { type: "playCard", ...params }
		case rf.HIST_RESOLVE_CASUALTY:
			return { type: "resolveCasualty" }
		case rf.HIST_RESIGN:
		case rf.HIST_KICKOUT:
		case rf.HIST_REWIND:
		case rf.HIST_ADMIN_EDIT:
			return null
		default:
			return null
	}
}

export function buildReplayFrames(opening, history) {
	if (!opening) throw new Error("Missing opening")
	let state = eng.createFullState(Number(opening.scenario), opening.seeds)
	const frames = [eng.clone(state)]
	for (const row of history) {
		const action = historyActionFromRow(row)
		if (action) {
			const result = eng.applyAction(state, action)
			state = result.state
		}
		frames.push(eng.clone(state))
	}
	return { frames }
}
