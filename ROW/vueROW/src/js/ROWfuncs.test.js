import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { ActionStack, City, Game, ActionType, JavaRandom, PossibleAction, Unlockable, defaultOptions, deserializeGame, expandSetupRecipe, serializeGame } from "./ROWindex"
import { OBJECTIVE_CARD_TYPES } from "./ROWdata"
import { compactAction, compactHistoryActionParams, expandAction, expandHistoryAction, exportROWmodel, importROWmodel, normalizeHistoryEntry } from "./ROWfuncs"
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

describe("compact action history", () => {
	it("stores every supported action field without strings and expands it again", () => {
		const action = {
			type: ActionType.BUY_CATTLE,
			steps: ["A", "B"],
			to: "4.5",
			city: City.KANSAS_CITY,
			certificates: 2,
			position: 1,
			points: 3,
			row: 4,
			worker: "COWBOY",
			cattleCards: [{ type: "JERSEY", points: 0, value: 1 }],
			cowboys: 1,
			dollars: 6,
			card: { type: "DUTCH_BELT", points: 0, value: 2 },
			objectiveCard: Object.values(OBJECTIVE_CARD_TYPES)[0],
			cattleType: "JERSEY",
			unlock: Unlockable.EXTRA_CARD,
			station: 0,
			location: "START",
			building: "4a",
			town: "43",
			stationMaster: "TWELVE_DOLLARS",
			upTo: true,
			from: "A",
			fromArt: 2,
			toArt: 3,
			locationArt: 4,
			choice: 1,
		}
		const hasString = (value) => typeof value === "string" || (Array.isArray(value) && value.some(hasString))
		const compact = compactAction(action)
		expect(hasString(compact)).toBe(false)
		expect(expandAction(compact)).toEqual(action)
		const historyParams = [compactHistoryActionParams(action)]
		expect(hasString(historyParams)).toBe(false)
		expect(expandHistoryAction(rf.actionCode(action.type), historyParams[0])).toEqual(action)
	})

	it("normalizes legacy fallback entries to numeric compact form", () => {
		const hasString = (value) => typeof value === "string" || (Array.isArray(value) && value.some(hasString))
		const oldForesight = [rf.actionCode(ActionType.CHOOSE_FORESIGHT_1), 0, 1, [[-1, { type: "CHOOSE_FORESIGHT_1", choice: 1, worker: "ENGINEER" }]]]
		const oldMove = [rf.actionCode(ActionType.MOVE_ENGINE_1_FORWARD), 0, 1, [[rf.ACTION_PARAM_BIT.to, "1"]]]
		const oldDraw = [rf.actionCode(ActionType.DRAW_2_CARDS), 0, 1, [[rf.ACTION_PARAM_BIT.upTo, true]]]
		const oldAdmin = [rf.HIST_ADMIN_EDIT, 0, 1, [{ field: "balance", from: 0, to: 20 }]]
		for (const entry of [oldForesight, oldMove, oldDraw, oldAdmin]) {
			const normalized = normalizeHistoryEntry(entry)
			expect(hasString(normalized)).toBe(false)
			expect(normalizeHistoryEntry(normalized)).toEqual(normalized)
		}
		const foresight = normalizeHistoryEntry(oldForesight)
		expect(expandHistoryAction(oldForesight[0], foresight[3][0])).toEqual({ type: ActionType.CHOOSE_FORESIGHT_1, choice: 1, worker: "ENGINEER" })
		expect(expandHistoryAction(oldMove[0], normalizeHistoryEntry(oldMove)[3][0])).toEqual({ type: ActionType.MOVE_ENGINE_1_FORWARD, to: "1" })
		expect(expandHistoryAction(oldDraw[0], normalizeHistoryEntry(oldDraw)[3][0])).toEqual({ type: ActionType.DRAW_2_CARDS, upTo: true })
		expect(normalizeHistoryEntry(oldAdmin)[3]).toEqual([[0, 0, 20]])
	})
})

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

	it("merges other seats' deck blobs without exposing their hidden history", () => {
		const { game, rng } = richGame()
		const store = useModelStore()
		store.game = game
		const current = game.currentPlayer
		const other = game.state.players.map((p) => p.name).find((name) => name !== current)
		const otherBlob = exportROWmodel(game, rng, false, { alsoPlayers: [other] }).hiddenData.players[other]
		const exported = exportROWmodel(game, rng)
		const restored = importROWmodel(exported.gameData, {
			playerName: current,
			player: exported.hiddenData.player,
			decks: { [current]: exported.hiddenData.player, [other]: otherBlob },
		})
		expect(restored.playerStates[other].hand).toEqual(game.playerState(other).hand)
		expect(restored.playerStates[other].drawStack).toEqual(game.playerState(other).drawStack)
		expect(restored.playerStates[other].discardPile).toEqual(game.playerState(other).discardPile)
		expect(restored.hiddenHistory?.[other]).toBeUndefined()
	})

	it("keeps bought-card origin markers through the hidden export", () => {
		const rng = new JavaRandom(5)
		const game = Game.start(PLAYERS, defaultOptions("FIRST", { buildings: "BEGINNER" }), rng)
		const current = game.currentPlayer
		game.playerState(current).hand[0] = { ...game.playerState(current).hand[0], added: true }
		useModelStore().game = game
		const exported = exportROWmodel(game, rng)
		const restored = importROWmodel(exported.gameData, exported.hiddenData)
		const cards = [...restored.playerStates[current].hand, ...restored.playerStates[current].drawStack, ...restored.playerStates[current].discardPile]
		expect(cards.some((card) => card?.added === true)).toBe(true)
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
