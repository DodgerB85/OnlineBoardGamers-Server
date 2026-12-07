import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { ActionStack, Game, ActionType, JavaRandom, PossibleAction, defaultOptions, deserializeGame, serializeGame } from "./ROWindex"
import { compactHistoryActionParams, exportROWmodel, exportROWmodelFromState, importROWmodel } from "./ROWfuncs"
import * as rf from "./ROWreference"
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
		store.history = [[rf.actionCode(ActionType.MOVE), 0, 3, [compactHistoryActionParams({ type: ActionType.MOVE, steps: ["A"] })]], [rf.HIST_END_TURN, 0, 4]]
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

	it("round-trips a live action stack with nested possible actions", () => {
		const rng = new JavaRandom(5)
		const game = Game.start(PLAYERS, defaultOptions("FIRST", { buildings: "BEGINNER" }), rng)
		game.state.actionStack = new ActionStack(
			[PossibleAction.mandatory(ActionType.MOVE)],
			[
				PossibleAction.repeat(0, 2, ActionType.GAIN_1_DOLLAR),
				PossibleAction.whenThen(0, 2, ActionType.DRAW_UP_TO_CARD, ActionType.DISCARD_CARD),
			],
		)
		const raw = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const restored = importROWmodel(exportROWmodel(game, rng))
		const restoredRng = new JavaRandom(0)
		restoredRng.setState(restored.rngState)
		expect(serializeGame(deserializeGame(restored), restoredRng)).toEqual(raw)
	})

	it("reconstructs the opening from the setup seed", () => {
		const seed = 11
		const rng = new JavaRandom(seed)
		const game = Game.start(PLAYERS, defaultOptions("FIRST", { buildings: "BEGINNER", difficulty: "EASY" }), rng)
		const opening = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const store = useModelStore()
		store.setupSeed = seed
		store.setupPlayers = PLAYERS.map((player) => ({ ...player }))
		store.replayInitial = opening

		const restored = importROWmodel(exportROWmodel(game, rng))
		expect(restored.setupSeed).toBe(seed)
		const restoredRng = new JavaRandom(0)
		restoredRng.setState(restored.replayInitial.rngState)
		expect(serializeGame(deserializeGame(restored.replayInitial), restoredRng)).toEqual(opening)
	})

	it("exports a copied snapshot without a setup seed", () => {
		const { game, rng } = richGame()
		const raw = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const restored = importROWmodel(exportROWmodelFromState(raw, 4))
		expect(restored.setupSeed).toBeNull()
		expect(restored.history).toEqual([])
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

	it("rejects a plain JSON payload", () => {
		expect(importROWmodel(JSON.stringify({ v: 1, status: "ENDED" }))).toEqual({ corrupt: true })
	})
})
