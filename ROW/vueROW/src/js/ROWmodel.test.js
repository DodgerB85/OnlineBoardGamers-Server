import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useModelStore } from "../stores/ROWstore"
import { alignToCurrentPlayers, initFromGameData, mergeHiddenHistory, restoreHistoryFrom } from "./ROWmodel"
import { Game, JavaRandom, defaultOptions, serializeGame } from "./ROWindex"
import * as rf from "./ROWreference"

vi.mock("./ROWcontroller", () => ({}))
vi.mock("../backend/ROWwebsocket", () => ({ startWebSocket: vi.fn(), setOnMessage: vi.fn(), setOnOpen: vi.fn() }))

beforeEach(() => setActivePinia(createPinia()))

describe("opening save", () => {
	it("reports a fresh game so the caller can persist the opening", () => {
		const players = [
			{ name: "Alice", color: "RED", type: "HUMAN" },
			{ name: "Bob", color: "BLUE", type: "HUMAN" },
		]
		const options = defaultOptions("FIRST", { buildings: "BEGINNER", difficulty: "EASY" })
		expect(initFromGameData({}, players, options)).toBe(true)
		const saved = JSON.parse(JSON.stringify(serializeGame(useModelStore().game, new JavaRandom(1))))
		expect(initFromGameData(saved, players, options)).toBe(false)
	})
})

describe("history restore", () => {
	it("normalizes legacy hidden history params on restore", () => {
		const store = useModelStore()
		const oldParams = [[-1, { type: "DISCARD_CARD", card: { type: "JERSEY", points: 0, value: 1 } }]]
		restoreHistoryFrom({
			history: [[rf.actionCode("DISCARD_CARD"), 0, 1]],
			hiddenHistory: { One: [[0, oldParams]] },
		})
		expect(store.hiddenHistory.One[0][1][0][0]).toBe(rf.ACTION_PARAM_BIT.card)
		expect(JSON.stringify(store.hiddenHistory.One)).not.toContain("JERSEY")
	})

	it("normalizes hidden params when merging into history at game end", () => {
		const store = useModelStore()
		store.history.splice(0, store.history.length, [rf.actionCode("DISCARD_CARD"), 0, 1])
		store.hiddenHistory.One = [[0, [[-1, { type: "DISCARD_CARD", card: { type: "JERSEY", points: 0, value: 1 } }]]]]
		mergeHiddenHistory()
		expect(store.history[0][3][0][0]).toBe(rf.ACTION_PARAM_BIT.card)
		expect(JSON.stringify(store.history)).not.toContain("JERSEY")
	})
})

describe("finished game roster", () => {
	it("keeps both players and scores when the server reports only the last active seat", () => {
		const rng = new JavaRandom(11)
		const game = Game.start([
			{ name: "Alice", color: "RED", type: "COMPUTER" },
			{ name: "Bob", color: "BLUE", type: "COMPUTER" },
		], defaultOptions("FIRST", { buildings: "BEGINNER", difficulty: "EASY" }), rng)
		let steps = 0
		while (!game.isEnded() && steps++ < 5000) game.executeAutoma(game.currentPlayer, rng)
		expect(game.isEnded()).toBe(true)
		const ranking = game.ranking()
		const scores = ranking.map(name => game.getScore(name))
		const store = useModelStore()
		store.game = game
		expect(alignToCurrentPlayers(["Alice"])).toBe(false)
		expect(store.game.state.players).toHaveLength(2)
		expect(store.game.ranking()).toEqual(ranking)
		expect(ranking.map(name => store.game.getScore(name))).toEqual(scores)
	})
})
