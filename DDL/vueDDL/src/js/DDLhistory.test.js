import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import * as rf from "./DDLreference.js"
import * as rules from "./DDLrules.js"
import * as map from "./DDLmap.js"
import * as model from "./DDLmodel.js"
import * as controller from "./DDLcontroller.js"
import * as replay from "./DDLreplay.js"
import * as view from "./DDLview.js"
import i18n from "../i18n.js"
import * as IO from "../backend/DDL_IO.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

vi.mock("../backend/DDL_IO.js", () => ({
	saveGame: vi.fn(),
	checkForLatestData: vi.fn(),
	getBids: vi.fn(),
	openAuctionTiebreak: vi.fn().mockResolvedValue({ ok: true }),
}))

beforeEach(() => {
	setActivePinia(createPinia())
	const personal = usePersonalStore()
	personal.pov = 0
	personal.trainingGame = true
	personal.gameCreationTimestamp = 1700000000
})

function mainGame() {
	const state = rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 42 })
	state.gameflow.phase = rf.PHASE_MAIN
	state.gameflow.setup.stage = "DONE"
	state.players.forEach((player, index) => {
		player.ship.node = "P" + index
		player.gear = ["navigator", "builder", "cargo", null, null, null, null, null]
	})
	state.players[0].energy = [4, 3, 2]
	state.players[0].goods = [0, 1, 2]
	model.applyState(state)
	model.addHistory(rf.HIST_NEW_GAME, -1)
	return useModelStore()
}

function expectReconstructedPosition() {
	const store = useModelStore()
	expect(model.getHistoryState(store.history.length - 1)).toEqual(model.snapshotState())
}

describe("compact DDL history", () => {
	it("reconstructs the saved auction tie-break checkpoint and its final outcome", async () => {
		model.applyState(rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 42, auction: true }))
		model.addHistory(rf.HIST_NEW_GAME, -1)
		usePersonalStore().trainingGame = false
		IO.getBids.mockResolvedValueOnce({ ready: true, bids: { A: 3, B: 1, C: 1 } })
		await controller.pollAuction()
		const store = useModelStore()
		expect(store.history.at(-1)[3]).toEqual([{ 0: 3, 1: 1, 2: 1 }, [1, 2], "tiebreak"])
		expectReconstructedPosition()
		model.importGameData(model.exportObject())
		expectReconstructedPosition()
		IO.getBids.mockResolvedValueOnce({ ready: true, bids: { B: 0, C: 2 } })
		await controller.pollAuction()
		expect(store.gameflow.setup.stage).toBe(rf.TURN_SETUP_POSITION)
		expect(store.gameflow.turnOrder).toEqual([0, 2, 1])
		expectReconstructedPosition()
		model.importGameData(model.exportObject())
		expectReconstructedPosition()
	})

	it("reconstructs actual setup, including finite crew stock", async () => {
		model.applyState(rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 42 }))
		model.addHistory(rf.HIST_NEW_GAME, -1)
		for (let index = 0; index < 3; index++) await controller.submitGear(["navigator", "builder", "cargo"])
		for (const planet of rf.PLANETS.filter((planet) => planet.start).slice(0, 3)) await controller.submitStartingPlanet(planet.id)
		expectReconstructedPosition()
		expect(useModelStore().board.energyStock).toEqual([37, 37, 40])
		const saved = model.exportObject()
		expect(saved.history.every((entry) => typeof entry[2] === "number")).toBe(true)
		expect(saved.history.some((entry) => JSON.stringify(entry).includes('"players"'))).toBe(false)
		model.importGameData(saved)
		expectReconstructedPosition()
	})

	it("reconstructs every completed turn after playing all 24 action turns and reloading", async () => {
		model.applyState(rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 42 }))
		model.addHistory(rf.HIST_NEW_GAME, -1)
		const store = useModelStore()
		for (let index = 0; index < 3; index++) expect(await controller.submitGear(["navigator", "builder", "cargo"])).toBe(true)
		for (const planet of rf.PLANETS.filter((planet) => planet.start).slice(0, 3)) expect(await controller.submitStartingPlanet(planet.id)).toBe(true)
		const completedTurns = []
		for (let round = 0; round < 8; round++) {
			for (let index = 0; index < 3; index++) expect(await controller.collectEnergy(rf.BLUE_ENERGY)).toBe(true)
			for (let index = 0; index < 3; index++) {
				const actor = store.gameflow.turnOrder[0]
				const origin = store.players[actor].ship.node
				expect(await controller.chooseAction()).toBe(true)
				while (store.gameflow.freeHighwaysLeft > 0) {
					const node = map.ROAD_NODES.find((node) => store.board.highways[node] === undefined)
					expect(await controller.placeHighway(node)).toBe(true)
				}
				expect(await controller.startMovement()).toBe(true)
				expect(await controller.moveTo(map.neighbours(origin)[0].to)).toBe(true)
				expect(await controller.moveTo(origin)).toBe(true)
				expect(await controller.tradeMine()).toBe(true)
				while (rules.cargoOverflow(store.players[actor]) > 0) expect(await controller.discardCargo(store.players[actor].goods[0])).toBe(true)
				while (rules.energyOverflow(store.players[actor]) > 0) expect(await controller.discardEnergy(rf.YELLOW_ENERGY)).toBe(true)
				expect(await controller.endActionTurn()).toBe(true)
				completedTurns.push({ index: store.history.length - 1, state: model.snapshotState() })
			}
		}
		expect(store.gameflow.phase).toBe(rf.PHASE_GAME_OVER)
		expect(store.gameflow.turn).toBe(25)
		expect(store.board.turnCubes).toHaveLength(24)
		expect(store.gameflow.finalPositions).toEqual([[0, 1, 2]])
		expect(store.gameflow.winnerNames).toEqual(["A", "B", "C"])
		const saved = model.exportObject()
		model.importGameData(saved)
		expect(model.exportObject()).toEqual(saved)
		for (const turn of completedTurns) expect(model.getHistoryState(turn.index)).toEqual(turn.state)
		expectReconstructedPosition()
	})

	it("clears the submitted auction flag when an imported game opens the tied bidding round", () => {
		model.applyState(rules.createInitialState({ playerNames: ["A", "B", "C"], auction: true }))
		model.addHistory(rf.HIST_NEW_GAME, -1)
		const personal = usePersonalStore()
		personal.trainingGame = false
		personal.pov = 1
		personal.auctionSubmitted = true
		const saved = model.exportObject()
		saved.gameflow.setup.stage = rf.TURN_SETUP_TIEBREAK
		saved.gameflow.setup.tiebreakPlayers = [1, 2]
		model.importGameData(saved)
		expect(personal.auctionSubmitted).toBe(false)
		expect(personal.canBid()).toBe(true)
		personal.auctionSubmitted = true
		model.importGameData(saved)
		expect(personal.auctionSubmitted).toBe(true)
	})

	it("undoes and redoes the energy spent before moving, including after reload", async () => {
		const store = mainGame()
		await controller.chooseAction()
		await controller.startMovement()
		expect(store.players[0].energy[0]).toBe(3)
		expect(controller.canUndoAction()).toBe(true)
		model.importGameData(model.exportObject())
		await controller.undoActionStep()
		expect(store.players[0].energy[0]).toBe(4)
		expect(store.gameflow.movement.remaining).toBe(0)
		await controller.redoActionStep()
		expect(store.players[0].energy[0]).toBe(3)
		expect(store.gameflow.movement.remaining).toBe(8)
		await controller.resetActionTurn()
		expect(store.players[0].energy[0]).toBe(4)
		expect(controller.canUndoAction()).toBe(false)
		expectReconstructedPosition()
	})

	it("records exploration, movement stop and discards as separate replay steps", async () => {
		const store = mainGame()
		await controller.chooseAction()
		await controller.startMovement()
		await controller.stopMovement()
		expectReconstructedPosition()
		await controller.startMovement()
		await controller.moveTo("P1")
		expect(store.gameflow.pendingExplore).toEqual({ player: 0, planetId: 1 })
		const arrival = store.history.length - 1
		await controller.explore(0)
		expect(store.history.at(-1)[0]).toBe(rf.HIST_EXPLORE)
		expect(model.getHistoryState(arrival).gameflow.pendingExplore).not.toBeNull()
		expect(model.getHistoryState(arrival + 1).board.planets[1].site).not.toBeNull()
		await controller.discardCargo(0)
		await controller.discardEnergy(0)
		expectReconstructedPosition()
		const saved = model.exportObject()
		model.importGameData(saved)
		expectReconstructedPosition()
	})

	it("keeps opening history beyond 400 actions without persisting replay snapshots", async () => {
		const store = mainGame()
		for (let index = 0; index < 202; index++) {
			await controller.queueCollect(0)
			await controller.unqueueCollect(0)
		}
		expect(store.history).toHaveLength(405)
		const saved = model.exportObject()
		expect(JSON.stringify(saved.history).length).toBeLessThan(16000)
		model.importGameData(saved)
		expectReconstructedPosition()
		expect(store.history[0][0]).toBe(rf.HIST_NEW_GAME)
	})

	it("retains trade identities and accepted quantities after reconstruction", async () => {
		const store = mainGame()
		store.players[0].goods = [0, 0]
		store.players[1].goods = [1, 1]
		store.players[1].ship.node = "P0"
		store.opening = model.snapshotState()
		await controller.chooseAction()
		await controller.proposeTrade(1, [0, 0], [1, 1])
		const id = store.board.trades[0].id
		await controller.respondTrade(id, true)
		expect(controller.canUndoAction()).toBe(false)
		model.importGameData(model.exportObject())
		expectReconstructedPosition()
		expect(store.players[0].goods).toEqual([1, 1])
		expect(store.players[1].goods).toEqual([0, 0])
		expect(model.getHistoryState(store.history.length - 1).board.trades[0].id).toBe(id)
	})

	it("restores live state through replay exit without saving", async () => {
		const store = mainGame()
		await controller.chooseAction()
		await controller.startMovement()
		const live = model.snapshotState()
		store.viewSettings.showReplay = true
		replay.buildReplayData()
		replay.applyStep(0)
		expect(store.players[0].energy[0]).toBe(4)
		replay.exitReplay()
		expect(model.snapshotState()).toEqual(live)
	})

	it("jumps to the first frame of the previous own turn", async () => {
		const store = mainGame()
		await controller.chooseAction()
		await controller.startMovement()
		while (rules.totalEnergy(store.players[0]) > 4) {
			await controller.discardEnergy(store.players[0].energy.findIndex((count) => count > 0))
		}
		await controller.endActionTurn()
		await controller.collectEnergy(1)
		await controller.collectEnergy(2)
		store.viewSettings.showReplay = true
		replay.buildReplayData()
		expect(replay.previousOwnReplayIndex()).toBe(0)
	})
})

describe("missing seats and history art", () => {
	it("replays old missing-index params and new reason-shaped params", () => {
		const store = mainGame()
		model.addHistory(rf.HIST_MISSING, -1, [2])
		let state = model.getHistoryState(store.history.length - 1)
		expect(state.players[2].missing).toBe(true)
		expect(state.players[2].displayName).toBe(rf.BOT_NAME)
		expect(state.gameflow.turnOrder).toEqual([0, 1])
		expect(state.gameflow.fullTurnOrder).toEqual([0, 1, 2])
		expect(state.gameflow.phase).toBe(rf.PHASE_MAIN)

		model.addHistory(rf.HIST_MISSING, -1, [[0], "kickout", 0])
		state = model.getHistoryState(store.history.length - 1)
		expect(state.gameflow.phase).toBe(rf.PHASE_GAME_OVER)
		expect(state.gameflow.endReason).toBe("notEnoughPlayers")
		expect(state.gameflow.turnOrder).toEqual([1])
		expect(state.gameflow.fullTurnOrder).toEqual([0, 1, 2])
		expect(state.gameflow.finalPositions).toEqual([[1], [0], [2]])
		expect(state.gameflow.winnerNames).toEqual(["B"])
	})

	it("names the departed seat in the visible row and keeps the kicker as metadata", () => {
		const store = mainGame()
		model.dropMissingPlayers([2], "kickout", 0)
		const entry = store.history.at(-1)
		expect(entry[0]).toBe(rf.HIST_MISSING)
		expect(entry[1]).toBe(2)
		expect(entry[3]).toEqual([[2], "kickout", 0])
	})

	it("labels and illustrates queue, privilege, pathway, visit, missing and game-end rows with component art", () => {
		const store = mainGame()
		store.players[1].goods = [0]
		const t = i18n.global.t
		expect(view.historyActionLabel([rf.HIST_QUEUE, 0, 0, ["add", rf.BLUE_ENERGY]])).toBe(t("history.preorder"))
		expect(view.historyActionTokens([rf.HIST_QUEUE, 0, 0, ["add", rf.BLUE_ENERGY]])[0].image).toBe("/static/DDL/images/energy-trade.webp")
		expect(view.historyActionLabel([rf.HIST_QUEUE, 0, 0, ["remove", 0]])).toBe(t("history.queue"))
		const siteTokens = view.historyActionTokens([rf.HIST_BUILD, 0, 0, ["site", 25]])
		expect(siteTokens[0].image).toBe("/static/DDL/images/points.webp")
		const privilegeTokens = view.historyActionTokens([rf.HIST_BUILD, 0, 0, ["privilege", "mine", null]])
		expect(privilegeTokens[0].image).toBe("/static/DDL/images/privilege.webp")
		const gearTokens = view.historyActionTokens([rf.HIST_TRADE, 0, 0, ["gear", "navigator", 0, 0]])
		expect(gearTokens[0].image).toBe("/static/DDL/images/gear-navigator.webp")
		const pathwayTokens = view.historyActionTokens([rf.HIST_PATHWAY, 0, 0, [0, 1]])
		expect(pathwayTokens[0].image).toBe("/static/DDL/images/pathway-in.webp")
		expect(pathwayTokens[2].image).toBe("/static/DDL/images/pathway-out.webp")
		const moveTokens = view.historyActionTokens([rf.HIST_MOVE, 0, 0, ["P1", ["P0", "P1"], "P0"]])
		expect(moveTokens[0].text).toBe("Osiris")
		expect(moveTokens[2].text).toBe("Bellerophon")
		expect(view.historyActionLabel([rf.HIST_MISSING, -1, 0, [[1], "kickout", 0]])).toBe(t("history.kickout"))
		expect(view.historyActionLabel([rf.HIST_MISSING, -1, 0, [[1], "resign", 0]])).toBe(t("history.resign"))
		const missingTokens = view.historyActionTokens([rf.HIST_MISSING, -1, 0, [[1], "resign", 0]])
		expect(missingTokens[0].text).toBe("B")
		expect(view.historyActionLabel([rf.HIST_GAME_END, -1, 0, [[[0]], "admin"]])).toContain(t("history.admin"))
		expect(view.historyActionTokens([rf.HIST_GAME_END, -1, 0, [[[0]], "admin"]])[0].text).toBe(t("history.finalScores"))
	})
})
