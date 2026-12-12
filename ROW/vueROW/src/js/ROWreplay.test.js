import { describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { ActionStack, ActionType, Game, JavaRandom, PossibleAction, Status, defaultOptions, serializeGame } from "./ROWindex"
import { compactAction, compactHistoryActionParams, finalPositionsFor } from "./ROWfuncs"
import * as rf from "./ROWreference"
import { skipMissingTurns } from "./ROWmodel"
import { buildReplayFrames, enterReplay, previousOwnTurnIndex } from "./ROWreplay"
import { useModelStore } from "../stores/ROWstore"
import { adminChangesFor, applyAdminChanges } from "./ROWadmin"

const players = [
	{ name: "Alice", color: "RED", type: "HUMAN" },
	{ name: "Bob", color: "BLUE", type: "HUMAN" },
]

describe("ROW replay rebuilding", () => {
	it("rebuilds a recorded end-turn from the opening position", () => {
		const rng = new JavaRandom(9)
		const game = Game.start(players, defaultOptions(), rng)
		const initial = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const player = game.currentPlayer
		const move = { type: ActionType.MOVE, steps: game.possibleMoves(player)[0].steps }
		game.perform(player, move, rng)

		const frames = buildReplayFrames(initial, [[rf.actionCode(move.type), initial.playerOrder.indexOf(player), 0, [compactHistoryActionParams(move)]]])
		expect(frames).toHaveLength(2)
		expect(frames[1]).toEqual(JSON.parse(JSON.stringify(serializeGame(game, rng))))
	})

	it("does not enter replay until the game has ended", () => {
		setActivePinia(createPinia())
		const store = useModelStore()
		const rng = new JavaRandom(9)
		const game = Game.start(players, defaultOptions(), rng)
		store.setGame(game)
		const frame = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		store.replayFrames = [frame, frame]
		const previousWindow = globalThis.window
		globalThis.window = { initData: {} }

		try {
			enterReplay()
			expect(store.viewSettings.showReplay).toBe(false)

			game.state.status = Status.ENDED
			enterReplay()
			expect(store.viewSettings.showReplay).toBe(true)
		} finally {
			globalThis.window = previousWindow
		}
	})

	it("applies automatic follow-ups in the same frame as their action", () => {
		const rng = new JavaRandom(9)
		const game = Game.start(players, defaultOptions(), rng)
		const player = game.currentPlayer
		game.state.actionStack = ActionStack.initial([PossibleAction.anyActions([ActionType.GAIN_1_DOLLAR, ActionType.GAIN_2_DOLLARS])])
		const initial = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const action = { type: ActionType.GAIN_1_DOLLAR }
		const followup = { type: ActionType.GAIN_2_DOLLARS }
		game.perform(player, action, rng)
		game.perform(player, followup, rng)

		const frames = buildReplayFrames(initial, [[rf.actionCode(action.type), initial.playerOrder.indexOf(player), 0, [null, compactAction(followup)]]])
		expect(frames).toHaveLength(2)
		expect(frames[1]).toEqual(JSON.parse(JSON.stringify(serializeGame(game, rng))))
	})

	it("rebuilds one batched admin edit from history", () => {
		const rng = new JavaRandom(9)
		const game = Game.start(players, defaultOptions(), rng)
		const initial = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const player = game.currentPlayer
		const ps = game.playerState(player)
		const before = { balance: ps.balance, cowboys: ps.workers.COWBOY }
		const changes = adminChangesFor(ps, {
			balance: before.balance + 5,
			cowboys: before.cowboys + 1,
			exchangeTokens: ps.exchangeTokens + 2,
			tempCertificates: ps.tempCertificates + 1,
			branchlets: ps.branchlets - 3,
		})
		applyAdminChanges(game, player, changes)

		const after = game.playerState(player)
		expect(changes).toHaveLength(5)
		expect(after.balance).toBe(before.balance + 5)
		expect(after.workers.COWBOY).toBe(before.cowboys + 1)
		expect(changes.find((c) => c.field === "balance")).toMatchObject({ from: initial.playerStates[player].balance, to: initial.playerStates[player].balance + 5 })
		expect(changes.find((c) => c.field === "cowboys")).toMatchObject({ from: initial.playerStates[player].workers.COWBOY, to: initial.playerStates[player].workers.COWBOY + 1 })

		const frames = buildReplayFrames(initial, [[rf.HIST_ADMIN_EDIT, initial.playerOrder.indexOf(player), 0, changes]])
		expect(frames).toHaveLength(2)
		expect(frames[1]).toEqual(JSON.parse(JSON.stringify(serializeGame(game, rng))))
	})

	it("restores the latest turn start from a compact reset record", () => {
		const rng = new JavaRandom(9)
		const game = Game.start(players, defaultOptions(), rng)
		const openingPlayer = game.currentPlayer
		game.state.actionStack.clear()
		const initial = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		game.endTurn(openingPlayer, rng)
		const expected = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const player = game.currentPlayer
		const action = { type: ActionType.MOVE, steps: game.possibleMoves(player)[0].steps }

		const frames = buildReplayFrames(initial, [
			[rf.HIST_END_TURN, initial.playerOrder.indexOf(openingPlayer), 0],
			[rf.actionCode(action.type), initial.playerOrder.indexOf(player), 0, [compactHistoryActionParams(action)]],
			[rf.HIST_RESET_WHOLE_TURN, initial.playerOrder.indexOf(player), 0],
		])
		expect(frames).toHaveLength(4)
		expect(frames.at(-1)).toEqual(expected)
	})

	it("resets to the post-reveal checkpoint, not the turn start", () => {
		const rng = new JavaRandom(9)
		const game = Game.start(players, defaultOptions(), rng)
		const player = game.currentPlayer
		game.state.actionStack = ActionStack.initial([
			PossibleAction.mandatory(ActionType.DRAW_2_CATTLE_CARDS),
			PossibleAction.mandatory(ActionType.GAIN_1_DOLLAR),
		])
		const initial = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const draw = { type: ActionType.DRAW_2_CATTLE_CARDS }
		const gain = { type: ActionType.GAIN_1_DOLLAR }
		game.perform(player, draw, rng)
		const checkpoint = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		game.perform(player, gain, rng)

		const idx = initial.playerOrder.indexOf(player)
		const frames = buildReplayFrames(initial, [
			[rf.actionCode(draw.type), idx, 0],
			[rf.actionCode(gain.type), idx, 0],
			[rf.HIST_RESET_WHOLE_TURN, idx, 0],
		])
		expect(frames).toHaveLength(4)
		expect(frames.at(-1)).toEqual(checkpoint)
	})

	it("skips a missing seat without removing it and replays the same position", () => {
		const rng = new JavaRandom(9)
		const game = Game.start(players, defaultOptions(), rng)
		const initial = JSON.parse(JSON.stringify(serializeGame(game, rng)))
		const missing = game.currentPlayer
		expect(skipMissingTurns(game, [missing], rng)).toBe(true)
		expect(game.currentPlayer).not.toBe(missing)
		expect(game.state.players.map(p => p.name)).toContain(missing)
		const frames = buildReplayFrames(initial, [
			[rf.HIST_KICKOUT, initial.playerOrder.indexOf(missing), 0],
		])
		expect(frames.at(-1)).toEqual(JSON.parse(JSON.stringify(serializeGame(game, rng))))
	})

	it("finds the start of my previous turn in the replay frames", () => {
		const frames = [
			{ currentPlayer: "Two" },
			{ currentPlayer: "One" },
			{ currentPlayer: "One" },
			{ currentPlayer: "Two" },
			{ currentPlayer: "One" },
		]
		expect(previousOwnTurnIndex(frames, "One", 4)).toBe(1)
		expect(previousOwnTurnIndex(frames, "Two", 4)).toBe(3)
		expect(previousOwnTurnIndex(frames, "Nobody", 4)).toBeNull()
	})

	it("maps ranking names to server seat indexes, not the live rotation", () => {
		expect(finalPositionsFor([["Bob", "Alice"]], ["Alice", "Bob"])).toEqual([[1, 0]])
		expect(finalPositionsFor([["Nobody"]], ["Alice", "Bob"])).toEqual([])
	})
})
