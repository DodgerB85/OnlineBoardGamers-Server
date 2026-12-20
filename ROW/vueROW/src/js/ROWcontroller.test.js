import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { ActionStack, ActionType, Game, JavaRandom, PossibleAction, Worker, defaultOptions } from "./ROWindex"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import * as controller from "./ROWcontroller"
import * as rf from "./ROWreference"
import { loadFinalReveal, loadRewind, saveGame, updateDataFromLoadRewind } from "../backend/ROW_IO"
import { expandHistoryAction, exportROWmodel } from "./ROWfuncs"

vi.mock("../backend/ROW_IO", async (importOriginal) => {
	const actual = await importOriginal()
	return { ...actual, saveGame: vi.fn(), loadFinalReveal: vi.fn(), loadRewind: vi.fn(), updateDataFromLoadRewind: vi.fn() }
})
vi.mock("../backend/ROWwebsocket", async (importOriginal) => {
	const actual = await importOriginal()
	return { ...actual, broadcastGameUpdate: vi.fn() }
})

const PLAYERS = [
	{ name: "One", color: "RED", type: "HUMAN" },
	{ name: "Two", color: "BLUE", type: "HUMAN" },
]

let store
let personal
let game

beforeEach(() => {
	setActivePinia(createPinia())
	vi.mocked(saveGame).mockReset()
	vi.mocked(saveGame).mockResolvedValue({ latestUpdate: "2", secondsToNextKickout: 0, kickoutRequired: 0, KickoutFlexiDataArray: [] })
	store = useModelStore()
	personal = usePersonalStore()
	personal.gameID = 1
	personal.pov = 0
	personal.name = "One"
	personal.trainingGame = true
	personal.latestUpdate = 1
	game = Game.start(PLAYERS, defaultOptions("FIRST", { buildings: "BEGINNER" }), new JavaRandom(1))
	store.setGame(game)
	store.history.splice(0)
	globalThis.window = { initData: { playerNames: PLAYERS.map((p) => p.name), latestUpdate: "1" } }
})

function arm(type) {
	game.state.actionStack = ActionStack.initial([PossibleAction.mandatory(type)])
}

describe("hidden-information checkpoints", () => {
	it("flags the personal, cattle-market and objective deck reveals", () => {
		expect(controller.isHiddenInfoAction(ActionType.DRAW_UP_TO_CARD)).toBe(true)
		expect(controller.isHiddenInfoAction(ActionType.DRAW_2_CATTLE_CARDS)).toBe(true)
		expect(controller.isHiddenInfoAction(ActionType.TAKE_OBJECTIVE_CARD)).toBe(true)
		expect(controller.isHiddenInfoAction(ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND)).toBe(true)
		expect(controller.isHiddenInfoAction(ActionType.GAIN_1_DOLLAR)).toBe(false)
	})

	it("warns, then saves and moves the reset point past a cattle-market deck draw", async () => {
		arm(ActionType.DRAW_2_CATTLE_CARDS)
		const before = game.getCattleMarket().drawStack.length

		expect(controller.submit({ type: ActionType.DRAW_2_CATTLE_CARDS })).toBe(false)
		expect(store.pendingPermanentAction).toEqual({ type: ActionType.DRAW_2_CATTLE_CARDS })
		expect(controller.confirmPermanentAction()).toBe(true)
		await controller.waitForMidTurnSave()

		expect(saveGame).toHaveBeenCalledTimes(1)
		const payload = vi.mocked(saveGame).mock.calls[0][0]
		expect(payload.midTurnSave).toBe(true)
		expect(payload.saveRewind).toBe(true)
		expect(store.undoSnapshot).toBe(null)
		expect(store.wholeTurnResetData).not.toBe(null)
		expect(store.wholeTurnResetData.cattleMarket.drawStack).toHaveLength(before - 2)
		expect(store.wholeTurnResetData.cattleMarket.drawStack).toHaveLength(game.getCattleMarket().drawStack.length)
	})

	it("can cancel the permanent-action warning without performing the action", () => {
		arm(ActionType.TAKE_OBJECTIVE_CARD)
		const before = game.getObjectiveCards().drawStack.length
		expect(controller.submit({ type: ActionType.TAKE_OBJECTIVE_CARD })).toBe(false)
		controller.cancelPermanentAction()
		expect(store.pendingPermanentAction).toBe(null)
		expect(game.getObjectiveCards().drawStack).toHaveLength(before)
	})

	it("saves immediately after drawing an objective card", async () => {
		arm(ActionType.TAKE_OBJECTIVE_CARD)
		expect(controller.submit({ type: ActionType.TAKE_OBJECTIVE_CARD })).toBe(false)
		expect(controller.confirmPermanentAction()).toBe(true)
		await controller.waitForMidTurnSave()

		expect(saveGame).toHaveBeenCalledTimes(1)
		expect(vi.mocked(saveGame).mock.calls[0][0].midTurnSave).toBe(true)
		expect(store.wholeTurnResetData).not.toBe(null)
	})

	it("warns once per personal deck draw flow and checkpoints every draw", async () => {
		game.currentPlayerState().workers[Worker.COWBOY] = 2
		arm(ActionType.DRAW_UP_TO_COWBOYS)
		expect(controller.submit({ type: ActionType.DRAW_UP_TO_COWBOYS })).toBe(true)
		expect(store.pendingPermanentAction).toBe(null)

		expect(controller.submit({ type: ActionType.DRAW_UP_TO_CARD })).toBe(false)
		expect(store.pendingPermanentAction).toEqual({ type: ActionType.DRAW_UP_TO_CARD })
		expect(controller.confirmPermanentAction()).toBe(true)
		await controller.waitForMidTurnSave()
		expect(saveGame).toHaveBeenCalledTimes(1)

		// The player has already accepted the permanent warning for this flow.
		expect(controller.submit({ type: ActionType.DRAW_UP_TO_CARD })).toBe(true)
		expect(store.pendingPermanentAction).toBe(null)
		await controller.waitForMidTurnSave()
		expect(saveGame).toHaveBeenCalledTimes(2)
	})

	it("does not checkpoint an ordinary action", async () => {
		arm(ActionType.GAIN_1_DOLLAR)
		expect(controller.submit({ type: ActionType.GAIN_1_DOLLAR })).toBe(true)
		await controller.waitForMidTurnSave()
		expect(saveGame).not.toHaveBeenCalled()
		expect(store.history.at(-1).slice(0, 2)).toEqual([rf.actionCode(ActionType.GAIN_1_DOLLAR), 0])
	})

	it("collects a simple station master gain without another click", () => {
		const ps = game.currentPlayerState()
		const station = game.getRailroadTrack().stations[0]
		station.stationMaster = "TWELVE_DOLLARS"
		ps.lastUpgradedStation = 0
		ps.workers[Worker.COWBOY] = 2
		const before = ps.balance

		arm(ActionType.APPOINT_STATION_MASTER)
		expect(controller.submit({ type: ActionType.APPOINT_STATION_MASTER, worker: "COWBOY" })).toBe(true)

		expect(ps.balance).toBe(before + 12)
		expect(game.getActionStack().hasImmediate()).toBe(false)
	})

	it("records the chosen Kansas City tile, which leaves the board", () => {
		const choices = game.getForesights().choices(0)
		const choice = choices.findIndex((tile) => tile && game.foresightTileSelectable(tile))
		const tile = choices[choice]
		arm(ActionType.CHOOSE_FORESIGHT_1)
		expect(controller.submit({ type: ActionType.CHOOSE_FORESIGHT_1, choice })).toBe(true)
		const restored = expandHistoryAction(rf.actionCode(ActionType.CHOOSE_FORESIGHT_1), store.history.at(-1)[3][0])
		if ("worker" in tile) expect(restored.worker).toBe(tile.worker)
		else expect(restored.locationArt).toBeGreaterThan(0)
	})

	it("records the departure location and artwork ids of a trail move", () => {
		game.getTrail().movePlayer(game.currentPlayer, "E")
		const move = game.possibleMoves(game.currentPlayer)[0]
		arm(ActionType.MOVE)
		expect(controller.submit({ type: ActionType.MOVE, steps: move.steps })).toBe(true)
		const payload = store.history.at(-1)[3][0]
		expect(payload[0] & rf.ACTION_PARAM_BIT.from).toBeTruthy()
		expect(payload[0] & rf.ACTION_PARAM_BIT.fromArt).toBeTruthy()
		expect(payload[0] & rf.ACTION_PARAM_BIT.toArt).toBeTruthy()
		const restored = expandHistoryAction(rf.actionCode(ActionType.MOVE), payload)
		expect(restored.from).toBe("E")
		expect(restored.fromArt).toBeGreaterThan(0)
		expect(restored.toArt).toBeGreaterThan(0)
	})

	it("resets the kickout state and flexi bank from the save response", async () => {
		personal.kickoutRequired = 1
		personal.secondsToNextKickout = -60
		personal.kickoutFlexiData = [["One", 1200]]
		vi.mocked(saveGame).mockResolvedValue({
			latestUpdate: "2",
			secondsToNextKickout: 3600,
			kickoutRequired: 0,
			KickoutFlexiDataArray: [["One", 3600]],
		})
		expect(await controller.persistTurn()).toBe(true)
		expect(personal.kickoutRequired).toBe(0)
		expect(personal.secondsToNextKickout).toBe(3600)
		expect(personal.kickoutFlexiData).toEqual([["One", 3600]])
	})

	it("applies kickout state from both rewind responses", async () => {
		const saved = exportROWmodel(game, new JavaRandom(1))
		vi.mocked(loadRewind).mockResolvedValue({
			gameData: saved.gameData,
			hiddenData: JSON.stringify(saved.hiddenData),
			latestUpdate: "2",
			missingPlayers: [],
			secondsToNextKickout: 3600,
			kickoutRequired: 1,
			KickoutFlexiDataArray: [["One", 100]],
		})
		vi.mocked(updateDataFromLoadRewind).mockResolvedValue({
			latestUpdate: "3",
			secondsToNextKickout: 7200,
			kickoutRequired: 0,
			KickoutFlexiDataArray: [["One", 200]],
		})
		await controller.rewind()
		expect(personal.latestUpdate).toBe(3)
		expect(personal.kickoutRequired).toBe(0)
		expect(personal.secondsToNextKickout).toBe(7200)
		expect(personal.kickoutFlexiData).toEqual([["One", 200]])
	})

	it("sends seat arrays and legacy name groups on the finished save", async () => {
		game.end()
		vi.mocked(loadFinalReveal).mockResolvedValue({ hiddenData: "{}" })
		expect(await controller.persistTurn()).toBe(true)
		const payload = vi.mocked(saveGame).mock.calls.at(-1)[0]
		expect(payload.finalPositionsSeats.flat().sort()).toEqual([0, 1])
		expect(payload.finalPositions.flat().sort()).toEqual(["One", "Two"])
		expect(payload.winnerSeats).toEqual(payload.finalPositionsSeats[0])
	})
})
