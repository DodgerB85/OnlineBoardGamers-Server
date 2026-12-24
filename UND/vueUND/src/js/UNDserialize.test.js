import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import { appendHistory } from "./UNDhistory.js"
import { buildOpening, exportModel, importModel, prepareFinishedHistory } from "./UNDserialize.js"
import { buildReplayFrames } from "./UNDreplayBuild.js"

const catalog = JSON.parse(readFileSync(new URL("../../../static/UND/modular/catalog.json", import.meta.url), "utf8"))

beforeEach(() => rf.setCatalog(catalog))

function commitRound(state, history, seat, cardIndex, nonce) {
	const details = eng.prepareCommitHand(state)
	state = details.state
	const seatName = rf.SEATS[seat]
	// The client draws on prepare; replay reproduces that draw inside commitInitiative.
	const cardId = state.seats[seat].hand[cardIndex]
	const rowParams = seat === 0 ? { commitment: "pending" } : { cardId, nonce }
	const result = eng.applyAction(state, { type: "commitInitiative", cardId, nonce, reveal: seat === 1 })
	state = result.state
	if (seat === 0) {
		const index = appendHistory(history, rf.HIST_INIT_COMMIT, seat, 0, { commitment: "x" }, 1)
		state.seats[0].secret.hiddenHistory.push({ index, cardId, nonce })
	} else {
		appendHistory(history, rf.HIST_INIT_COMMIT_REVEAL, seat, 0, { cardId, nonce }, 2)
	}
	return state
}

describe("serialization", () => {
	it("round-trips a public save with hidden seat blobs and preserves counts", () => {
		let state = eng.createFullState(1, [101, 202])
		state = eng.prepareCommitHand(state).state
		const cardId = state.seats[0].hand[0]
		let result = eng.applyAction(state, { type: "commitInitiative", cardId, nonce: "n" })
		state = result.state
		const exported = exportModel(state, [], { viewerName: "alice", viewerSeat: 0, turn: 1 })
		expect(exported.gameData).toBeTruthy()
		expect(exported.hiddenData.playerName).toBe("alice")
		expect(exported.hiddenData.player).toBeTruthy()
		const imported = importModel(exported.gameData, exported.hiddenData, { seatNames: ["alice", "bob"] })
		expect(imported.state.seats[0].hand.length).toBe(3)
		expect(imported.state.seats[0].hand.some((id) => id === cardId)).toBe(false)
		expect(imported.state.seats[0].secret.initChoice.cardId).toBe(cardId)
		// Opponent hidden arrays stay as null placeholders.
		expect(imported.state.seats[1].deck.every((id) => id === null)).toBe(true)
		expect(imported.state.seats[1].deck.length).toBe(9)
	})

	it("exports a finished game fully revealed with only the opening in hidden data", () => {
		let state = eng.createFullState(1, [101, 202])
		const opening = buildOpening(state)
		state = eng.prepareCommitHand(state).state
		// force finished state manually via export flag
		const exported = exportModel(state, [], { forGameOver: true, viewerName: "alice", viewerSeat: 0, turn: 2 })
		expect(exported.hiddenData.opening).toBeTruthy()
		expect(exported.hiddenData.player).toBeUndefined()
		const imported = importModel(exported.gameData, exported.hiddenData, { seatNames: ["alice", "bob"] })
		expect(imported.finished).toBe(true)
		expect(imported.state.seats[0].hand).not.toContain(null)
		expect(imported.opening).toEqual(opening)
	})

	it("replays a full round from opening + compact history", () => {
		let state = eng.createFullState(1, [777, 888])
		const opening = buildOpening(state)
		const history = []
		state = commitRound(state, history, 0, 0, "n1")
		state = commitRound(state, history, 1, 0, "n2")
		const choice = state.seats[0].secret.initChoice
		const reveal = eng.applyAction(state, { type: "revealInitiative", cardId: choice.cardId, nonce: choice.nonce })
		state = reveal.state
		appendHistory(history, rf.HIST_INIT_REVEAL, 0, 0, { cardId: choice.cardId, nonce: choice.nonce }, 3)
		// End both turns without actions.
		const active = state.active
		state = eng.applyAction(state, { type: "endTurn" }).state
		appendHistory(history, rf.HIST_END_TURN, active, 0, null, 4)
		const second = 1 - active
		state = eng.applyAction(state, { type: "endTurn" }).state
		appendHistory(history, rf.HIST_END_TURN, second, 0, null, 5)
		const finalHistory = prepareFinishedHistory(history, state)
		const { frames } = buildReplayFrames(opening, finalHistory)
		expect(frames.length).toBe(history.length + 1)
		expect(frames[frames.length - 1].round).toBe(2)
		expect(frames[frames.length - 1].phase).toBe(rf.PHASE.COMMIT)
		expect(frames[frames.length - 1].seats[0].deck).toEqual(state.seats[0].deck)
	})
})
