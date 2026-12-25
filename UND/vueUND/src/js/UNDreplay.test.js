import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import { buildOpening, prepareFinishedHistory } from "./UNDserialize.js"
import { appendHistory } from "./UNDhistory.js"
import * as replay from "./UNDreplay.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

const catalog = JSON.parse(readFileSync(new URL("../../../static/UND/modular/catalog.json", import.meta.url), "utf8"))

beforeEach(() => rf.setCatalog(catalog))

function setup() {
	const pinia = createPinia()
	setActivePinia(pinia)
	globalThis.window = { initData: { playerNames: ["Alice", "Bob"], locale: "en" } }
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "Alice"
	personal.pov = 0
	personal.gameCreationTimestamp = 1000
	return { store, personal }
}

function act(state, action) {
	return eng.applyAction(state, action).state
}

describe("client replay", () => {
	it("enters replay with the latest frame, steps without saving, and restores the live state on exit", () => {
		const { store, personal } = setup()
		let state = eng.createFullState(1, [42, 43])
		const opening = buildOpening(state)
		const history = []
		// Round 1 -> round 2 using end turns only.
		state = act(state, { type: "commitInitiative", cardId: (eng.prepareCommitHand(state).state.seats[0].hand[0]), nonce: "u" })
		// The history row for the first commit is patched below with hidden history.
		const firstIndex = appendHistory(history, rf.HIST_INIT_COMMIT, 0, 1000, null, 1001)
		state.seats[0].secret.hiddenHistory.push({ index: firstIndex, cardId: state.seats[0].secret.initChoice.cardId, nonce: "u" })
		state = eng.prepareCommitHand(state).state
		const axisCard = state.seats[1].hand[0]
		state = act(state, { type: "commitInitiative", cardId: axisCard, nonce: "a", reveal: true })
		appendHistory(history, rf.HIST_INIT_COMMIT_REVEAL, 1, 1000, { cardId: axisCard, nonce: "a" }, 1002)
		const choice = state.seats[0].secret.initChoice
		state = act(state, { type: "revealInitiative", cardId: choice.cardId, nonce: choice.nonce })
		appendHistory(history, rf.HIST_INIT_REVEAL, 0, 1000, { cardId: choice.cardId, nonce: choice.nonce }, 1003)
		const first = state.active
		state = act(state, { type: "endTurn" })
		appendHistory(history, rf.HIST_END_TURN, first, 1000, null, 1004)
		state = act(state, { type: "endTurn" })
		appendHistory(history, rf.HIST_END_TURN, 1 - first, 1000, null, 1005)
		state = act(state, { type: "commitInitiative", cardId: (eng.prepareCommitHand(state).state.seats[0].hand[0]), nonce: "u2" })
		// Fix hidden history for the second commit as well.
		const secondCommitIndex = history.push([rf.HIST_INIT_COMMIT, 0, 0]) - 1
		state.seats[0].secret.hiddenHistory.push({ index: secondCommitIndex, cardId: state.seats[0].secret.initChoice.cardId, nonce: "u2" })
		const patched = prepareFinishedHistory(history, state)
		store.history.splice(0, store.history.length, ...patched)
		store.setGame(state)
		store.replayOpening = opening
		expect(replay.canReplay(store, personal)).toBe(false) // game not over
		personal.finishedGame = true
		store.game = { ...state, phase: rf.PHASE.GAME_OVER, winner: 0, winReason: "OBJECTIVES" }
		expect(replay.canReplay(store, personal)).toBe(true)
		const liveSnapshot = eng.clone(store.game)
		replay.enterReplay()
		expect(store.viewSettings.showReplay).toBe(true)
		expect(store.replayIndex).toBe(store.replayFrames.length - 1)
		replay.goToReplayStep(0)
		expect(store.replayIndex).toBe(0)
		expect(store.game.round).toBe(1)
		expect(store.game.seats[0].hand.length).toBe(0)
		replay.goToReplayStep(store.replayFrames.length - 1)
		replay.exitReplay()
		expect(store.viewSettings.showReplay).toBe(false)
		expect(store.game).toEqual(liveSnapshot)
	})

	it("finds the viewer's last turn start in replay frames", () => {
		const { store, personal } = setup()
		personal.pov = 0
		const mk = (phase, active, current, round) => ({ phase, active, current, round })
		store.replayFrames = [
			mk(rf.PHASE.COMMIT, null, 0, 1),
			mk(rf.PHASE.PLAY, 0, 0, 1),
			mk(rf.PHASE.PLAY, 0, 0, 1),
			mk(rf.PHASE.PLAY, 1, 1, 1),
			mk(rf.PHASE.PLAY, 1, 1, 1),
			mk(rf.PHASE.COMMIT, null, 0, 2),
			mk(rf.PHASE.PLAY, 1, 1, 2),
			mk(rf.PHASE.PLAY, 1, 1, 2),
			mk(rf.PHASE.PLAY, 0, 0, 2),
			mk(rf.PHASE.PLAY, 0, 0, 2),
		]
		store.replayIndex = 9
		expect(replay.previousOwnTurnIndex()).toBe(8)
		store.replayIndex = 8
		expect(replay.previousOwnTurnIndex()).toBe(1)
		store.replayIndex = 4
		expect(replay.previousOwnTurnIndex()).toBe(1)
		store.replayIndex = 1
		expect(replay.previousOwnTurnIndex()).toBeNull()
		personal.pov = 1
		store.replayIndex = 9
		expect(replay.previousOwnTurnIndex()).toBe(6)
	})
})
