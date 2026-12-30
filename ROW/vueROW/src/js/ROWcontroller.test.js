import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { ActionStack, ActionType, Game, JavaRandom, PossibleAction, Unlockable, Worker, defaultOptions } from "./ROWindex"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import * as controller from "./ROWcontroller"
import * as replay from "./ROWreplay"
import * as rf from "./ROWreference"
import { loadFinalReveal, loadRewind, reloadGameData, saveGame, updateDataFromLoadRewind } from "../backend/ROW_IO"
import { compactHistoryActionParams, expandAction, expandHistoryAction, exportROWmodel } from "./ROWfuncs"
import i18n from "../i18n"

vi.mock("../backend/ROW_IO", async (importOriginal) => {
	const actual = await importOriginal()
	return { ...actual, saveGame: vi.fn(), reloadGameData: vi.fn(), loadFinalReveal: vi.fn(), loadRewind: vi.fn(), updateDataFromLoadRewind: vi.fn() }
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
	vi.mocked(reloadGameData).mockReset()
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

	it("records the hand sold at Kansas City and the delivery's transport cost", () => {
		const player = game.currentPlayer
		const ps = game.currentPlayerState()
		const cards = [
			{ type: "TEXAS_LONGHORN", value: 5, points: 5 },
			{ type: "HOLSTEIN", value: 3, points: 3 },
			{ type: "GUERNSEY", value: 2, points: 0 },
		]
		ps.balance = 0
		ps.hand = cards.map((card) => ({ ...card }))
		game.getTrail().movePlayer(player, "KANSAS_CITY")
		arm(ActionType.DELIVER_TO_CITY)
		expect(controller.perform({ type: ActionType.DELIVER_TO_CITY, city: "ALBUQUERQUE", certificates: 0 })).toBe(true)
		const restored = expandHistoryAction(rf.actionCode(ActionType.DELIVER_TO_CITY), store.history.at(-1)[3][0])
		expect(restored.cattleCards).toEqual(cards)
		expect(restored.soldValue).toBe(10)
		expect(restored.transport).toBe(5)
		expect(restored.certificates).toBe(0)
		// 10 sold - 5 transport = 5 income.
		expect(ps.balance).toBe(5)
	})

	it("records the chosen Kansas City tile, which leaves the board", () => {
		const choices = game.getForesights().choices(0)
		const choice = choices.findIndex((tile) => tile && game.foresightTileSelectable(tile))
		const tile = choices[choice]
		arm(ActionType.CHOOSE_FORESIGHT_1)
		expect(controller.submit({ type: ActionType.CHOOSE_FORESIGHT_1, choice })).toBe(true)
		const payload = store.history.at(-1)[3][0]
		expect(payload[0] & rf.ACTION_PARAM_BIT.choice).toBeTruthy()
		expect(JSON.stringify(store.history.at(-1))).not.toContain("CHOOSE_FORESIGHT")
		const restored = expandHistoryAction(rf.actionCode(ActionType.CHOOSE_FORESIGHT_1), payload)
		expect(restored.choice).toBe(choice)
		if ("worker" in tile) expect(restored.worker).toBe(tile.worker)
		else expect(restored.locationArt).toBeGreaterThan(0)
	})

	it("compacts engine destinations, draw up-to flags and foresight choices", () => {
		const move = { type: ActionType.MOVE_ENGINE_1_FORWARD, to: "4.5" }
		const moveParams = compactHistoryActionParams(move)
		expect(moveParams).toEqual([rf.ACTION_PARAM_BIT.to, 4.5])
		expect(expandHistoryAction(rf.actionCode(move.type), moveParams)).toEqual(move)
		const draw = { type: ActionType.DRAW_2_CARDS, upTo: true }
		const drawParams = compactHistoryActionParams(draw)
		expect(drawParams).toEqual([rf.ACTION_PARAM_BIT.upTo, 1])
		expect(expandHistoryAction(rf.actionCode(draw.type), drawParams)).toEqual(draw)
		const foresight = { type: ActionType.CHOOSE_FORESIGHT_2, choice: 1, worker: "COWBOY" }
		const foresightParams = compactHistoryActionParams(foresight)
		expect(foresightParams).toEqual([rf.ACTION_PARAM_BIT.choice | rf.ACTION_PARAM_BIT.worker, rf.WORKER_VALUES.indexOf("COWBOY"), 1])
		expect(expandHistoryAction(rf.actionCode(foresight.type), foresightParams)).toEqual(foresight)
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

	it("records the whole path and tolls paid to another player on a trail move", () => {
		const trail = game.getTrail()
		trail.movePlayer(game.currentPlayer, "A")
		trail.getLocation("A-1").building = { name: "4b", player: "Two" }
		const own = game.currentPlayerState().balance
		const other = game.playerState("Two").balance
		arm(ActionType.MOVE)
		expect(controller.submit({ type: ActionType.MOVE, steps: ["A-1"] })).toBe(true)
		const restored = expandHistoryAction(rf.actionCode(ActionType.MOVE), store.history.at(-1)[3][0])
		expect(restored.steps).toEqual(["A-1"])
		expect(restored.stepArts).toHaveLength(1)
		expect(restored.playerFees).toEqual({ Two: 2 })
		expect(game.currentPlayerState().balance).toBe(own - 2)
		expect(game.playerState("Two").balance).toBe(other + 2)
	})

	it("records bank tolls paid on hazards", () => {
		const trail = game.getTrail()
		trail.movePlayer(game.currentPlayer, "A")
		for (const name of ["FLOOD-1", "FLOOD-2", "FLOOD-3"]) trail.getLocation(name).hazard = { type: "FLOOD", hand: "GREEN", points: 1 }
		game.currentPlayerState().balance = 30
		arm(ActionType.MOVE)
		expect(controller.submit({ type: ActionType.MOVE, steps: ["FLOOD-1", "FLOOD-2", "FLOOD-3"] })).toBe(true)
		const restored = expandHistoryAction(rf.actionCode(ActionType.MOVE), store.history.at(-1)[3][0])
		expect(restored.bankFees).toBe(6)
		expect(restored.playerFees).toBeUndefined()
		expect(game.currentPlayerState().balance).toBe(24)
	})

	it("records bank tolls paid on teepees", () => {
		const trail = game.getTrail()
		trail.movePlayer(game.currentPlayer, "TEEPEE-1")
		trail.getLocation("TEEPEE-2").teepee = "GREEN"
		game.currentPlayerState().balance = 30
		arm(ActionType.MOVE)
		expect(controller.submit({ type: ActionType.MOVE, steps: ["TEEPEE-2"] })).toBe(true)
		const restored = expandHistoryAction(rf.actionCode(ActionType.MOVE), store.history.at(-1)[3][0])
		expect(restored.bankFees).toBe(2)
		expect(game.currentPlayerState().balance).toBe(28)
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
		expect(payload.finalReveal).toBe(true)
		expect(payload.hiddenData.common).toBeUndefined()
		expect(payload.hiddenData.player).toBeUndefined()
		expect(payload.hiddenData.players).toBeUndefined()
		expect(payload.finalPositionsSeats.flat().sort()).toEqual([0, 1])
		expect(payload.finalPositions.flat().sort()).toEqual(["One", "Two"])
		expect(payload.winnerSeats).toEqual(payload.finalPositionsSeats[0])
	})

	it("performs a station upgrade and its chosen player-board disc as one step", () => {
		const player = game.currentPlayer
		const ps = game.currentPlayerState()
		ps.balance = 10
		game.getRailroadTrack().players[player] = "4.5"
		game.state.actionStack = new ActionStack([], [PossibleAction.optionalAction(ActionType.UPGRADE_STATION)])
		const station = game.getRailroadTrack().stations[0]

		expect(controller.perform({ type: ActionType.UPGRADE_STATION }, { type: ActionType.UNLOCK_WHITE, unlock: Unlockable.CERT_LIMIT_4 })).toBe(true)

		expect(station.upgradedBy).toContain(player)
		expect(ps.unlocked[Unlockable.CERT_LIMIT_4]).toBe(1)
		expect(ps.balance).toBe(10 - station.cost)
		expect(store.history).toHaveLength(1)
		const [, , , params] = store.history[0]
		expect(params[0]).toBe(null)
		expect(expandAction(params[1])).toEqual({ type: ActionType.UNLOCK_WHITE, unlock: Unlockable.CERT_LIMIT_4 })
	})

	it("rolls the station upgrade back when the chosen disc is rejected", () => {
		const player = game.currentPlayer
		game.currentPlayerState().balance = 10
		game.getRailroadTrack().players[player] = "4.5"
		game.state.actionStack = new ActionStack([], [PossibleAction.optionalAction(ActionType.UPGRADE_STATION)])

		// CERT_LIMIT_6 is a black disc; UNLOCK_WHITE refuses it after the station was paid.
		expect(controller.perform({ type: ActionType.UPGRADE_STATION }, { type: ActionType.UNLOCK_WHITE, unlock: Unlockable.CERT_LIMIT_6 })).toBe(false)

		expect(store.game.getRailroadTrack().stations[0].upgradedBy).not.toContain(player)
		expect(store.game.currentPlayerState().balance).toBe(10)
		expect(store.game.getRailroadTrack().players[player]).toBe("4.5")
		expect(store.actions).toContain(ActionType.UPGRADE_STATION)
		expect(store.history).toHaveLength(0)
	})

	it("refuses a certificate gain when the next certificate space is blocked", () => {
		i18n.global.locale.value = "en"
		const ps = game.currentPlayerState()
		ps.tempCertificates = ps.getTempCertificateLimit()
		game.state.actionStack = ActionStack.initial([PossibleAction.optionalAction(ActionType.GAIN_1_CERTIFICATE)])

		expect(controller.perform({ type: ActionType.GAIN_1_CERTIFICATE })).toBe(false)
		expect(store.gameMessages.errorText).toBe("No Space For Certificate")
		expect(ps.tempCertificates).toBe(ps.getTempCertificateLimit())
		expect(store.actions).toContain(ActionType.GAIN_1_CERTIFICATE)
		expect(store.history).toHaveLength(0)

		ps.tempCertificates = 2
		expect(controller.perform({ type: ActionType.GAIN_1_CERTIFICATE })).toBe(true)
		expect(ps.tempCertificates).toBe(3)
	})
})

it("retries a failed catch-up with backoff", async () => {
	vi.useFakeTimers()
	const log = vi.spyOn(console, "error").mockImplementation(() => {})
	try {
		vi.mocked(reloadGameData).mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ latest: true, secondsToNextKickout: 90 })
		await controller.reloadFromServer()
		expect(reloadGameData).toHaveBeenCalledOnce()
		await vi.advanceTimersByTimeAsync(2000)
		expect(reloadGameData).toHaveBeenCalledTimes(2)
		expect(personal.secondsToNextKickout).toBe(90)
		expect(vi.getTimerCount()).toBe(0)
	} finally {
		log.mockRestore()
		vi.useRealTimers()
	}
})

it.each(["saving", "performingRewind", "generatingReplay"])("defers catch-up during %s, including a response already in flight", async (operation) => {
	vi.useFakeTimers()
	try {
		const liveGame = store.game
		let finishFetch
		vi.mocked(reloadGameData).mockImplementationOnce(() => new Promise((resolve) => { finishFetch = resolve }))
		const fetching = controller.reloadFromServer()
		const lock = operation === "saving" ? store : store.viewSettings
		lock[operation] = true
		const saved = exportROWmodel(game, new JavaRandom(1))
		const response = { latestUpdate: "2", gameData: saved.gameData, hiddenData: JSON.stringify(saved.hiddenData) }
		finishFetch(response)
		await fetching
		expect(store.game).toBe(liveGame)
		expect(personal.latestUpdate).toBe(1)
		expect(controller.canAct()).toBe(false)

		await vi.advanceTimersByTimeAsync(1000)
		expect(reloadGameData).toHaveBeenCalledOnce()
		lock[operation] = false
		vi.mocked(reloadGameData).mockResolvedValue(response)
		await vi.advanceTimersByTimeAsync(1000)
		expect(reloadGameData).toHaveBeenCalledTimes(2)
		expect(personal.latestUpdate).toBe(2)
		expect(store.game).not.toBe(liveGame)
		expect(store.game.currentPlayer).toBe(game.currentPlayer)
		expect(vi.getTimerCount()).toBe(0)
	} finally {
		vi.useRealTimers()
	}
})

it("keeps the replay snapshot at its version when catch-up completes during replay generation", async () => {
	vi.useFakeTimers()
	try {
		store.history.push([rf.HIST_END_TURN, 0, 0])
		const live = JSON.stringify(store.state)
		const newer = Game.start(PLAYERS, defaultOptions("FIRST", { buildings: "BEGINNER" }), new JavaRandom(1))
		newer.currentPlayerState().balance += 9
		const saved = exportROWmodel(newer, new JavaRandom(1))
		const response = { latestUpdate: "2", gameData: saved.gameData, hiddenData: JSON.stringify(saved.hiddenData) }
		let finishFetch
		vi.mocked(reloadGameData).mockImplementationOnce(() => new Promise((resolve) => { finishFetch = resolve })).mockResolvedValue(response)
		const fetching = controller.reloadFromServer()
		const opening = replay.enterReplay()
		expect(store.viewSettings.generatingReplay).toBe(true)
		finishFetch(response)
		await fetching
		expect(personal.latestUpdate).toBe(1)
		await vi.advanceTimersByTimeAsync(0)
		await opening
		expect(store.viewSettings.showReplay).toBe(true)
		expect(JSON.stringify(store.state)).toBe(live)
		replay.setOnReplayExit(() => { void controller.reloadFromServer() })
		replay.exitReplay()
		await vi.waitFor(() => expect(personal.latestUpdate).toBe(2))
		expect(store.game.currentPlayerState().balance).toBe(newer.currentPlayerState().balance)
	} finally {
		replay.setOnReplayExit(null)
		vi.useRealTimers()
	}
})
