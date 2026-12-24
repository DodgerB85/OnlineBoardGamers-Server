import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import * as rf from "./DDLreference.js"
import * as rules from "./DDLrules.js"
import * as model from "./DDLmodel.js"
import * as view from "./DDLview.js"
import * as map from "./DDLmap.js"
import * as controller from "./DDLcontroller.js"
import * as IO from "../backend/DDL_IO.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

vi.mock("../backend/DDL_IO.js", () => ({
	saveGame: vi.fn().mockResolvedValue(undefined),
	checkForLatestData: vi.fn().mockResolvedValue(undefined),
	getBids: vi.fn(),
	saveBid: vi.fn().mockResolvedValue({ ok: true }),
	openAuctionTiebreak: vi.fn().mockResolvedValue({ ok: true }),
}))

beforeEach(() => {
	setActivePinia(createPinia())
	vi.clearAllMocks()
	model.applyState(rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 42 }))
	const store = useModelStore()
	store.gameflow.phase = rf.PHASE_MAIN
	store.players.forEach((player, i) => { player.ship.node = "P" + (8 + i) })
	const personal = usePersonalStore()
	personal.pov = 0
	personal.trainingGame = true
})

describe("turn controls", () => {
	it("keeps turn control while blocking actions during a save", () => {
		const personal = usePersonalStore()
		personal.haltPlay = true
		expect(personal.hasTurnControl()).toBe(true)
		expect(personal.canPlay()).toBe(false)
		personal.haltPlay = false
		expect(personal.canPlay()).toBe(true)
	})

	it("saves stopped movement and does not reopen it after save or reload", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.movement.remaining = 4
		store.context.action = rf.ACT_MOVE
		await controller.stopMovement()
		expect(store.gameflow.movement.remaining).toBe(0)
		expect(IO.saveGame).toHaveBeenCalledWith(true)
		controller.startPlayerTurn()
		expect(store.context.action).toBe(rf.ACT_NONE)
	})

	it("does not stop live movement while replaying", async () => {
		const store = useModelStore()
		store.gameflow.movement.remaining = 4
		store.viewSettings.showReplay = true
		await controller.stopMovement()
		expect(store.gameflow.movement.remaining).toBe(4)
		expect(IO.saveGame).not.toHaveBeenCalled()
	})

	it("retains the paid highway mode across saves", () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.context.action = rf.ACT_PLACE_HIGHWAYS
		store.context.highwayCostsEnergy = true
		controller.startPlayerTurn()
		expect(store.context.highwayCostsEnergy).toBe(true)
	})

	it("attributes practice energy collection to the player who collected it", async () => {
		await controller.collectEnergy(rf.RED_ENERGY)
		const store = useModelStore()
		expect(store.gameflow.turnOrder[0]).toBe(1)
		expect(store.history.at(-1)[1]).toBe(0)
	})

	it("attributes practice end turn to the player who ended it", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		await controller.endActionTurn()
		expect(store.gameflow.turnOrder[0]).toBe(1)
		expect(store.history.at(-1)[1]).toBe(0)
	})
	it("shows exploration ahead of unused highways in the status banner", () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 1
		store.gameflow.pendingExplore = { player: 0, planetId: 0 }
		expect(view.actionTitle(store)).toBe("Explore the planet")
	})

})


describe("auction handoff", () => {
	function auction() {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_SETUP
		store.gameflow.setup.auction = true
		store.gameflow.setup.auctionResolved = false
		store.gameflow.setup.stage = rf.TURN_SETUP_AUCTION
		usePersonalStore().trainingGame = false
		return store
	}

	it("commits the result from one seat while other seats fetch the saved result", async () => {
		const store = auction()
		IO.getBids.mockResolvedValue({ ready: true, bids: { A: 1, B: 3, C: 2 } })
		usePersonalStore().pov = 1
		await controller.pollAuction()
		expect(IO.checkForLatestData).toHaveBeenCalled()
		expect(IO.saveGame).not.toHaveBeenCalled()
		expect(store.gameflow.setup.auctionResolved).toBe(false)
		usePersonalStore().pov = 0
		await controller.pollAuction()
		expect(IO.saveGame).toHaveBeenCalledTimes(1)
		expect(store.gameflow.turnOrder[0]).toBe(1)
	})

	it("allows tied players to bid again and an untied committing seat to resolve", async () => {
		const store = auction()
		IO.getBids.mockResolvedValueOnce({ ready: true, bids: { A: 3, B: 1, C: 1 } })
		await controller.pollAuction()
		expect(store.gameflow.setup.stage).toBe(rf.TURN_SETUP_TIEBREAK)
		expect(IO.openAuctionTiebreak).toHaveBeenCalledWith(["B", "C"])
		const personal = usePersonalStore()
		personal.pov = 1
		expect(personal.canBid()).toBe(true)
		await controller.submitAuctionBid(2)
		expect(IO.saveBid).toHaveBeenCalledWith(2, 2, ["B", "C"])
		personal.pov = 0
		expect(personal.canBid()).toBe(false)
		IO.getBids.mockResolvedValueOnce({ ready: true, bids: { B: 0, C: 2 } })
		await controller.pollAuction()
		expect(store.gameflow.setup.auctionResolved).toBe(true)
		expect(store.gameflow.turnOrder).toEqual([0, 2, 1])
		expect(IO.saveGame).toHaveBeenCalledTimes(2)
	})

	it("commits from the first remaining seat once seat 0 has left", async () => {
		const store = auction()
		store.gameflow.fullTurnOrder = [1, 2]
		IO.getBids.mockResolvedValue({ ready: true, bids: { B: 1, C: 2 } })
		usePersonalStore().pov = 1
		await controller.pollAuction()
		expect(store.gameflow.setup.auctionResolved).toBe(true)
		expect(store.gameflow.turnOrder).toEqual([2, 1])
	})
})

describe("undo inside the action turn", () => {
	function actionGame() {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.players[0].energy = [3, 3, 3]
		store.players[0].goods = [3, 0, 3, 0]
		store.players[0].ship.node = "P0"
		model.addHistory(rf.actionCode(rf.ActionType.ACTION_START), 0, 0, model.actionHistoryParams({ type: rf.ActionType.ACTION_START, turn: store.gameflow.turn, reuseHighwayNode: null }))
		return store
	}

	it("takes back one action and puts it back with redo", async () => {
		const store = actionGame()
		await controller.buildFactory(0)
		const scoreAfterBuild = store.players[0].score
		expect(scoreAfterBuild).toBe(10)
		expect(controller.canUndoAction()).toBe(true)
		expect(await controller.undoActionStep()).toBe(true)
		expect(store.players[0].score).toBe(0)
		expect(store.players[0].energy[rf.YELLOW_ENERGY]).toBe(3)
		expect(controller.canRedoAction()).toBe(true)
		expect(await controller.redoActionStep()).toBe(true)
		expect(store.players[0].score).toBe(scoreAfterBuild)
		expect(controller.canRedoAction()).toBe(false)
	})

	it("never reaches back past the start of the turn", async () => {
		actionGame()
		expect(controller.canUndoAction()).toBe(false)
		await controller.buildFactory(0)
		await controller.undoActionStep()
		expect(controller.canUndoAction()).toBe(false)
		expect(await controller.undoActionStep()).toBe(false)
	})

	it("restarts the turn from its first snapshot", async () => {
		const store = actionGame()
		await controller.buildFactory(0)
		await controller.tradeMine()
		expect(store.players[0].score).toBe(10)
		expect(store.players[0].goods).toHaveLength(3)
		expect(await controller.resetActionTurn()).toBe(true)
		expect(store.players[0].score).toBe(0)
		expect(store.players[0].energy[rf.YELLOW_ENERGY]).toBe(3)
		expect(store.players[0].energy[rf.BLUE_ENERGY]).toBe(3)
		expect(store.players[0].goods).toHaveLength(4)
		expect(controller.canUndoAction()).toBe(false)
		expect(store.gameflow.turnType).toBe(rf.TURN_ACTION)
	})

	it("saves without adding a rewind point", async () => {
		actionGame()
		await controller.buildFactory(0)
		await controller.undoActionStep()
		expect(IO.saveGame).toHaveBeenLastCalledWith(false)
	})

	it("drops the redo stack once a new action is taken", async () => {
		actionGame()
		await controller.buildFactory(0)
		await controller.undoActionStep()
		await controller.buildFactory(0)
		expect(controller.canRedoAction()).toBe(false)
	})

	it("is unavailable while the game is replayed", async () => {
		actionGame()
		await controller.buildFactory(0)
		useModelStore().viewSettings.showReplay = true
		expect(controller.canUndoAction()).toBe(false)
		expect(await controller.undoActionStep()).toBe(false)
	})
})

describe("collect pre-orders", () => {
	it("does not run a pending collect after replay opens", async () => {
		vi.useFakeTimers()
		try {
			const store = useModelStore()
			store.players[0].collectQueue = [rf.BLUE_ENERGY]
			controller.maybeRunCollectQueue()
			store.viewSettings.showReplay = true
			await vi.advanceTimersByTimeAsync(1200)
			expect(store.history).toHaveLength(0)
			expect(store.players[0].energy[rf.BLUE_ENERGY]).toBe(0)
			expect(store.players[0].collectQueue).toEqual([rf.BLUE_ENERGY])
			expect(IO.saveGame).not.toHaveBeenCalled()
		} finally {
			vi.useRealTimers()
		}
	})

	it("does not collect for a different practice seat after the turn changes", async () => {
		vi.useFakeTimers()
		try {
			const store = useModelStore()
			store.players[0].collectQueue = [rf.BLUE_ENERGY]
			store.players[1].collectQueue = [rf.RED_ENERGY]
			controller.maybeRunCollectQueue()
			store.gameflow.turnOrder = [1, 2, 0]
			await vi.advanceTimersByTimeAsync(1200)
			expect(store.players[1].energy[rf.RED_ENERGY]).toBe(0)
			expect(store.players[1].collectQueue).toEqual([rf.RED_ENERGY])
			expect(IO.saveGame).not.toHaveBeenCalled()
		} finally {
			vi.useRealTimers()
		}
	})

	it("rechecks the editing hold before executing a scheduled collect", async () => {
		vi.useFakeTimers()
		try {
			const store = useModelStore()
			store.players[0].collectQueue = [rf.BLUE_ENERGY]
			controller.maybeRunCollectQueue()
			usePersonalStore().collectQueueTouched = Date.now()
			await vi.advanceTimersByTimeAsync(1200)
			expect(store.players[0].energy[rf.BLUE_ENERGY]).toBe(0)
			expect(IO.saveGame).not.toHaveBeenCalled()
			vi.setSystemTime(Date.now() + 8000)
			controller.maybeRunCollectQueue()
			await vi.advanceTimersByTimeAsync(1200)
			expect(store.players[0].energy[rf.BLUE_ENERGY]).toBe(1)
			expect(IO.saveGame).toHaveBeenCalledWith(true)
		} finally {
			vi.useRealTimers()
		}
	})

	it("queues a colour without spending anything", async () => {
		const store = useModelStore()
		await controller.queueCollect(rf.BLUE_ENERGY)
		expect(store.players[0].collectQueue).toEqual([rf.BLUE_ENERGY])
		expect(store.players[0].energy).toEqual([0, 0, 0])
		expect(store.gameflow.turnOrder[0]).toBe(0)
	})

	it("collects the head of the queue and drops it before saving", async () => {
		const store = useModelStore()
		await controller.queueCollect(rf.BLUE_ENERGY)
		await controller.queueCollect(rf.RED_ENERGY)
		await controller.collectEnergy(rf.BLUE_ENERGY, { fromQueue: true })
		expect(store.players[0].energy[rf.BLUE_ENERGY]).toBe(1)
		expect(store.players[0].collectQueue).toEqual([rf.RED_ENERGY])
		expect(store.gameflow.turnOrder[0]).toBe(1)
		expect(IO.saveGame).toHaveBeenCalled()
	})

	it("leaves the queue alone when the player collects by hand", async () => {
		const store = useModelStore()
		await controller.queueCollect(rf.BLUE_ENERGY)
		await controller.collectEnergy(rf.RED_ENERGY)
		expect(store.players[0].collectQueue).toEqual([rf.BLUE_ENERGY])
	})
})


describe("click-first movement and discard continuation", () => {
	it("moves directly by starting movement and moving in one save with both history rows", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.context.action = rf.ACT_NONE
		store.players[0].energy[rf.RED_ENERGY] = 1
		model.addHistory(rf.HIST_NEW_GAME, -1)
		const from = store.players[0].ship.node
		const target = map.neighbours(from)[0].to
		expect(await controller.moveToTarget(target)).toBe(true)
		expect(store.players[0].energy[rf.RED_ENERGY]).toBe(0)
		expect(store.players[0].ship.node).toBe(target)
		expect(store.gameflow.movement.remaining).toBeGreaterThan(0)
		expect(store.history.at(-2)[0]).toBe(rf.actionCode(rf.ActionType.START_MOVEMENT))
		expect(store.history.at(-1)[0]).toBe(rf.actionCode(rf.ActionType.MOVE))
		expect(IO.saveGame).toHaveBeenCalledTimes(1)
		expect(IO.saveGame).toHaveBeenCalledWith(true)
		const replayed = model.getHistoryState(store.history.length - 1)
		expect(replayed.players[0].ship.node).toBe(target)
		expect(replayed.players[0].energy[rf.RED_ENERGY]).toBe(0)
		expect(replayed.gameflow.movement.remaining).toBe(store.gameflow.movement.remaining)
	})

	it("moves within remaining steps without paying again", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.gameflow.movement = { remaining: 5, active: true }
		store.context.action = rf.ACT_MOVE
		const from = store.players[0].ship.node
		const target = map.neighbours(from)[0].to
		expect(await controller.moveToTarget(target)).toBe(true)
		expect(store.history.at(-1)[0]).toBe(rf.actionCode(rf.ActionType.MOVE))
		expect(store.history.some((entry) => entry[0] === rf.actionCode(rf.ActionType.START_MOVEMENT))).toBe(false)
		expect(store.gameflow.movement.remaining).toBe(4)
		expect(IO.saveGame).toHaveBeenCalledTimes(1)
	})

	it("opens a discard for cargo overflow on a direct move and resumes after discarding", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.context.action = rf.ACT_NONE
		store.players[0].energy[rf.RED_ENERGY] = 1
		store.players[0].goods = [0, 1]
		const from = store.players[0].ship.node
		const target = map.neighbours(from)[0].to
		expect(await controller.moveToTarget(target)).toBe(false)
		expect(store.viewSettings.showDiscardCargo).toBe(true)
		expect(personal.pendingAction).toEqual({ type: "moveToTarget", args: [target] })
		expect(store.players[0].ship.node).toBe(from)
		expect(store.players[0].energy[rf.RED_ENERGY]).toBe(1)
		expect(IO.saveGame).not.toHaveBeenCalled()

		expect(await controller.discardCargo(0)).toBe(true)
		expect(store.players[0].goods).toEqual([1])
		store.viewSettings.showDiscardCargo = false
		expect(await controller.resumePendingAction()).toBe(true)
		expect(store.players[0].ship.node).toBe(target)
		expect(store.players[0].energy[rf.RED_ENERGY]).toBe(0)
		expect(personal.pendingAction).toBe(null)
		expect(store.history.at(-2)[0]).toBe(rf.actionCode(rf.ActionType.START_MOVEMENT))
		expect(store.history.at(-1)[0]).toBe(rf.actionCode(rf.ActionType.MOVE))
	})

	it("resumes end turn after discarding energy and cargo, keeping the modal requirement until legal", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.players[0].energy = [4, 1, 0]
		store.players[0].goods = [0, 1]
		expect(await controller.endActionTurn()).toBe(false)
		expect(store.viewSettings.showDiscardEnergy).toBe(true)
		expect(personal.pendingAction).toEqual({ type: "endActionTurn" })
		expect(store.gameflow.turn).toBe(1)

		expect(await controller.discardEnergy(rf.YELLOW_ENERGY)).toBe(true)
		store.viewSettings.showDiscardEnergy = false
		expect(await controller.resumePendingAction()).toBe(false)
		expect(store.viewSettings.showDiscardCargo).toBe(true)
		expect(personal.pendingAction).toEqual({ type: "endActionTurn" })
		expect(store.gameflow.turn).toBe(1)

		expect(await controller.discardCargo(1)).toBe(true)
		store.viewSettings.showDiscardCargo = false
		expect(await controller.resumePendingAction()).toBe(true)
		expect(store.gameflow.turn).toBe(2)
		expect(store.gameflow.turnOrder).toEqual([1, 2, 0])
		expect(personal.pendingAction).toBe(null)
		expect(store.viewSettings.showDiscardCargo).toBe(false)
		expect(store.viewSettings.showDiscardEnergy).toBe(false)
	})

	it("resumes start movement after a cargo discard", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.players[0].energy[rf.RED_ENERGY] = 1
		store.players[0].goods = [0, 1]
		expect(await controller.startMovement()).toBe(false)
		expect(store.viewSettings.showDiscardCargo).toBe(true)
		expect(personal.pendingAction).toEqual({ type: "startMovement" })
		store.players[0].goods = [0]
		store.viewSettings.showDiscardCargo = false
		expect(await controller.resumePendingAction()).toBe(true)
		expect(store.gameflow.movement.remaining).toBeGreaterThan(0)
		expect(store.gameflow.movement.active).toBe(true)
		expect(store.players[0].energy[rf.RED_ENERGY]).toBe(0)
		expect(store.context.action).toBe(rf.ACT_MOVE)
	})

	it("opens player trade for another ship on the same planet", () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.players[0].ship.node = "P8"
		store.players[1].ship.node = "P8"
		store.players[2].ship.node = "P9"
		expect(controller.openTradeWith(1)).toBe(true)
		expect(store.context.selectedTradePlayer).toBe(1)
		expect(store.viewSettings.showTrade).toBe(true)
		store.viewSettings.showTrade = false
		expect(controller.openTradeWith(2)).toBe(false)
		expect(controller.openTradeWith(0)).toBe(false)
	})

	it("clears the paid-highway mode when the last build energy is spent", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.players[0].energy[rf.YELLOW_ENERGY] = 1
		store.context.action = rf.ACT_PLACE_HIGHWAYS
		store.context.highwayCostsEnergy = true
		const node = map.ROAD_NODES.find((id) => store.board.highways[id] === undefined && map.shipsOnNode(store, id).length === 0)
		expect(await controller.placeHighway(node, false)).toBe(true)
		expect(store.context.action).toBe(rf.ACT_NONE)
		expect(store.context.highwayCostsEnergy).toBe(false)
	})
})

describe("game-end reasons in saved history", () => {
	it("records the admin reason when ending the game now", async () => {
		const store = useModelStore()
		const previousWindow = globalThis.window
		globalThis.window = { confirm: () => true }
		try {
			expect(await controller.gameOverNow()).toBe(true)
		} finally {
			globalThis.window = previousWindow
		}
		expect(store.gameflow.phase).toBe(rf.PHASE_GAME_OVER)
		expect(store.gameflow.endReason).toBe("admin")
		expect(store.history.at(-1)[0]).toBe(rf.HIST_GAME_END)
		expect(store.history.at(-1)[3]).toEqual([rf.END_REASON_VALUES.indexOf("admin")])
	})

	it("records the action-track reason at turn 24 and replays the finished game", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.turn = 24
		store.gameflow.freeHighwaysLeft = 0
		store.players[0].ship.node = "P8"
		store.players[0].gear = ["cargo", "cargo", "cargo", null, null, null, null, null]
		model.addHistory(rf.HIST_NEW_GAME, -1)
		expect(await controller.endActionTurn()).toBe(true)
		expect(store.gameflow.endReason).toBe("actionTrack")
		expect(store.history.at(-1)[0]).toBe(rf.HIST_GAME_END)
		expect(store.history.at(-1)[3]).toEqual([rf.END_REASON_VALUES.indexOf("actionTrack")])
		const replayed = model.getHistoryState(store.history.length - 1)
		expect(replayed.gameflow.phase).toBe(rf.PHASE_GAME_OVER)
		expect(replayed.gameflow.endReason).toBe("actionTrack")
		expect(replayed.gameflow.winnerNames).toEqual(store.gameflow.winnerNames)
	})
})
