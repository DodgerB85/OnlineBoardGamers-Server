import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { ActionStack, Game, ActionType, JavaRandom, PossibleAction, defaultOptions, deserializeGame, expandSetupRecipe, serializeGame } from "./ROWindex"
import { compactHistoryActionParams, exportROWmodel, importROWmodel } from "./ROWfuncs"
import { buildReplayFrames } from "./ROWreplay"
import * as rf from "./ROWreference"
import { useModelStore } from "../stores/ROWstore"
import { applyFinalReveal } from "./ROWmodel"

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
	it("keeps a finished game's opening compact until replay opens", () => {
		const { game, rng } = richGame()
		const store = useModelStore()
		store.game = game
		store.turn = 4
		store.history = [[rf.HIST_END_TURN, 0, 3]]
		store.replayInitial = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const exported = exportROWmodel(game, rng, true, { allPlayers: true })
		expect(exported.hiddenData.common).toBeUndefined()
		expect(exported.hiddenData.player).toBeUndefined()
		expect(exported.hiddenData.players).toBeUndefined()
		expect(typeof exported.hiddenData.opening).toBe("string")
		const restored = importROWmodel(exported.gameData, exported.hiddenData, { finished: true })
		expect(restored.finished).toBe(true)
		expect(restored.replayInitial).toBeNull()
		expect(Array.isArray(restored.replayOpening)).toBe(true)
		expect(restored.history).toEqual(store.history)
	})

	it("keeps every seat's cards in the game-over export for public reload", () => {
		const { game, rng } = richGame()
		useModelStore().game = game
		const exported = exportROWmodel(game, rng, true)
		expect(exported.hiddenData.common).toBeUndefined()
		expect(exported.hiddenData.player).toBeUndefined()
		expect(exported.hiddenData.players).toBeUndefined()
		const restored = importROWmodel(exported.gameData, null, { finished: true })
		for (const ps of Object.values(restored.playerStates)) {
			expect(ps.hand.some((card) => card !== null)).toBe(true)
		}
		const ended = deserializeGame(restored)
		expect(ended.ranking().map((name) => ended.getScore(name))).toEqual(game.ranking().map((name) => game.getScore(name)))
	})

	it("still loads a legacy finished export that carries hidden blobs", () => {
		const { game, rng } = richGame()
		useModelStore().game = game
		const exported = exportROWmodel(game, rng, true)
		const legacyHidden = exportROWmodel(game, rng, false, { allPlayers: true }).hiddenData
		expect(typeof legacyHidden.common).toBe("string")
		expect(Object.keys(legacyHidden.players).length).toBeGreaterThan(0)
		const restored = importROWmodel(exported.gameData, legacyHidden, { finished: true })
		const ended = deserializeGame(restored)
		expect(ended.ranking().map((name) => ended.getScore(name))).toEqual(game.ranking().map((name) => game.getScore(name)))
		for (const ps of Object.values(restored.playerStates)) {
			expect(ps.hand.some((card) => card !== null)).toBe(true)
		}
	})

	it("rebuilds replay from a finished game's opening without hidden blobs", () => {
		const seed = 9
		const rng = new JavaRandom(seed)
		const game = Game.start(PLAYERS.map((player) => ({ ...player })), defaultOptions(), rng)
		const opening = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const player = game.currentPlayer
		const move = { type: ActionType.MOVE, steps: game.possibleMoves(player)[0].steps }
		const history = [[rf.actionCode(move.type), opening.playerOrder.indexOf(player), 0, [compactHistoryActionParams(move)]]]
		game.perform(player, move, rng)
		const final = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		game.end()
		const store = useModelStore()
		store.game = game
		store.turn = 1
		store.history = history
		store.replayInitial = opening
		store.setupSeed = seed
		store.setupPlayers = PLAYERS.map((player) => ({ ...player }))
		const exported = exportROWmodel(game, rng, true, { allPlayers: true })
		expect(exported.hiddenData.common).toBeUndefined()
		expect(exported.hiddenData.player).toBeUndefined()
		expect(exported.hiddenData.players).toBeUndefined()
		expect(typeof exported.hiddenData.opening).toBe("string")
		const restored = importROWmodel(exported.gameData, exported.hiddenData, { finished: true })
		expect(restored.finished).toBe(true)
		expect(restored.history).toEqual(history)
		expect(Array.isArray(restored.replayOpening)).toBe(true)
		expect(restored.replayOpening[0]).toBe(rf.SETUP_RECIPE)
		const replayInitial = expandSetupRecipe(restored.replayOpening, restored)
		const frames = buildReplayFrames(replayInitial, restored.history)
		expect(frames).toHaveLength(2)
		expect(frames[1].trail).toEqual(final.trail)
		const ended = deserializeGame(restored)
		expect(ended.getScore(game.currentPlayer)).toBe(game.getScore(game.currentPlayer))
	})

	it("round-trips a full in-progress model through gzip+base64", () => {
		const { game, rng } = richGame()
		const opening = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const store = useModelStore()
		store.game = game
		store.turn = 9
		store.history = [[rf.actionCode(ActionType.MOVE), 0, 3, [compactHistoryActionParams({ type: ActionType.MOVE, steps: ["A"] })]], [rf.HIST_END_TURN, 0, 4]]
		store.replayInitial = opening
		store.displayNames = { SHADOW: "Alice" }

		const exported = exportROWmodel(game, rng, false, { allPlayers: true })
		expect(exported.gameData.startsWith("{")).toBe(false)
		const raw = serializeGame(game, rng)
		expect(exported.gameData.length).toBeLessThan(JSON.stringify(raw).length / 2)

		const restored = importROWmodel(exported.gameData, exported.hiddenData)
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

	it("hides other seats' hands while keeping their counts", () => {
		const { game, rng } = richGame()
		const exported = exportROWmodel(game, rng)
		const restored = importROWmodel(exported.gameData, exported.hiddenData)
		const current = restored.currentPlayer
		const other = restored.players.map((p) => p.name).find((name) => name !== current)
		expect(restored.playerStates[current].hand.some((card) => card && card.value !== undefined)).toBe(true)
		expect(restored.playerStates[other].hand.length).toBe(game.playerState(other).hand.length)
		expect(restored.playerStates[other].hand.every((card) => card === null)).toBe(true)
		expect(restored.cattleMarket.drawStack.length).toBe(game.state.cattleMarket.drawStack.length)
	})

	it("does not save hidden nulls over a payload the viewer was not given", () => {
		const { game, rng } = richGame()
		const exported = exportROWmodel(game, rng)
		// A viewer without common/seat hidden data only sees the public placeholders.
		const publicOnly = importROWmodel(exported.gameData, null)
		const publicGame = deserializeGame(publicOnly)
		useModelStore().game = publicGame
		const saved = exportROWmodel(publicGame, rng)
		expect(saved.hiddenData.common).toBeNull()
		expect(saved.hiddenData.player).toBeNull()
		const own = importROWmodel(exported.gameData, exported.hiddenData)
		const savedAgain = exportROWmodel(deserializeGame(own), rng)
		expect(typeof savedAgain.hiddenData.common).toBe("string")
		expect(typeof savedAgain.hiddenData.player).toBe("string")
	})

	it("carries hidden history in the actor's hidden payload", () => {
		const { game, rng } = richGame()
		const store = useModelStore()
		const params = [[rf.ACTION_PARAM_BIT.card, rf.CARD_STRING]]
		store.hiddenHistory = { [game.currentPlayer]: [[0, params]] }
		const exported = exportROWmodel(game, rng)
		const restored = importROWmodel(exported.gameData, exported.hiddenData)
		expect(restored.hiddenHistory[game.currentPlayer]).toEqual([[0, params]])
	})

	it("merges every seat at the final reveal and restores final scores", () => {
		const { game, rng } = richGame()
		const exported = exportROWmodel(game, rng, false, { allPlayers: true })
		const ownBlob = exported.hiddenData.players[game.currentPlayer]
		const publicView = importROWmodel(exported.gameData, { playerName: game.currentPlayer, player: ownBlob })
		useModelStore().setGame(deserializeGame(publicView))
		applyFinalReveal(exported.hiddenData)
		const revealed = useModelStore().getGame()
		expect(revealed.ranking().map((name) => revealed.getScore(name))).toEqual(game.ranking().map((name) => game.getScore(name)))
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
		const exported = exportROWmodel(game, rng, false, { allPlayers: true })
		const restored = importROWmodel(exported.gameData, exported.hiddenData)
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

		const exported = exportROWmodel(game, rng, false, { allPlayers: true })
		const restored = importROWmodel(exported.gameData, exported.hiddenData)
		expect(restored.setupSeed).toBe(seed)
		const restoredRng = new JavaRandom(0)
		restoredRng.setState(restored.replayInitial.rngState)
		expect(serializeGame(deserializeGame(restored.replayInitial), restoredRng)).toEqual(opening)
	})

	it("drops turn-only data when the game is over", () => {
		const { game, rng } = richGame()
		expect(game.isEnded()).toBe(true)
		useModelStore().game = game
		const exported = exportROWmodel(game, rng, true, { allPlayers: true })
		const restored = importROWmodel(exported.gameData, exported.hiddenData)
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
