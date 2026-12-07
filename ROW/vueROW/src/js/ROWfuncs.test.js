import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { Game, JavaRandom, defaultOptions, deserializeGame, serializeGame } from "./ROWindex"
import { exportROWmodel, importROWmodel } from "./ROWfuncs"
import { useModelStore } from "../stores/ROWstore"

const PLAYERS = [
	{ name: "Alice", color: "RED", type: "COMPUTER" },
	{ name: "Bob", color: "BLUE", type: "COMPUTER" },
]

function richGame(seed = 11) {
	const rng = new JavaRandom(seed)
	const game = Game.start(PLAYERS, defaultOptions("FIRST", { buildings: "BEGINNER", difficulty: "EASY" }), rng)
	let turns = 0
	while (!game.isEnded() && turns++ < 400) game.executeAutoma(game.currentPlayer, rng)
	return { game, rng, turns }
}

beforeEach(() => setActivePinia(createPinia()))

describe("compact export", () => {
	it("round-trips a full in-progress model through gzip+base64", () => {
		const { game, rng } = richGame()
		const opening = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const store = useModelStore()
		store.game = game
		store.turn = 9
		store.history = [["MOVE", 0, 3, [{ steps: ["A"] }]], ["END_TURN", 0, 4]]
		store.replayInitial = opening
		store.displayNames = { SHADOW: "Alice" }

		const encoded = exportROWmodel(game, rng)
		expect(encoded.startsWith("{")).toBe(false)
		const raw = serializeGame(game, rng)
		expect(encoded.length).toBeLessThan(JSON.stringify(raw).length / 2)

		const restored = importROWmodel(encoded)
		expect(restored.history).toEqual(store.history)
		expect(restored.turn).toBe(9)
		expect(restored.displayNames).toEqual({ SHADOW: "Alice" })

		const openingRng = new JavaRandom(0)
		openingRng.setState(opening.rngState)
		const restoredOpeningRng = new JavaRandom(0)
		restoredOpeningRng.setState(restored.replayInitial.rngState)
		expect(serializeGame(deserializeGame(restored.replayInitial), restoredOpeningRng)).toEqual(
			serializeGame(deserializeGame(opening), openingRng),
		)

		const restoredRng = new JavaRandom(0)
		restoredRng.setState(restored.rngState)
		expect(serializeGame(deserializeGame(restored), restoredRng)).toEqual(raw)
	})

	it("drops turn-only data when the game is over", () => {
		const { game, rng } = richGame()
		expect(game.isEnded()).toBe(true)
		useModelStore().game = game
		const encoded = exportROWmodel(game, rng, true)
		const restored = importROWmodel(encoded)
		expect(restored.rngState).toBeUndefined()
		expect(restored.canUndo).toBe(false)
		expect(restored.deliveryDisplayOnly).toBe(false)
		expect(Object.values(restored.playerStates).some((ps) => ps.automaState)).toBe(true)
		const ended = deserializeGame(restored)
		expect(ended.isEnded()).toBe(true)
		expect(ended.ranking()).toEqual(game.ranking())
		expect(ended.ranking().map((name) => ended.getScore(name))).toEqual(game.ranking().map((name) => game.getScore(name)))
	})

	it("accepts an uncompressed JSON payload", () => {
		const raw = { v: 1, status: "ENDED", history: [["END_TURN", 0, 1]] }
		expect(importROWmodel(JSON.stringify(raw))).toEqual(raw)
	})
})
