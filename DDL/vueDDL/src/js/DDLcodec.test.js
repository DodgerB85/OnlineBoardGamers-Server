import fs from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

if (!globalThis.pako) (0, eval)(fs.readFileSync(new URL("../../../../Lobby/static/Lobby/common/pakoLib.js", import.meta.url), "utf8"))

import * as rf from "./DDLreference.js"
import * as funcs from "./DDLfuncs.js"
import * as codec from "./DDLcodec.js"
import * as model from "./DDLmodel.js"
import * as controller from "./DDLcontroller.js"
import * as replay from "./DDLreplay.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

vi.mock("../backend/DDL_IO.js", () => ({
	saveGame: vi.fn().mockResolvedValue(undefined),
	checkForLatestData: vi.fn().mockResolvedValue(undefined),
	getBids: vi.fn(),
	saveBid: vi.fn().mockResolvedValue({ ok: true }),
	openAuctionTiebreak: vi.fn().mockResolvedValue({ ok: true }),
	castVote: vi.fn(),
}))

beforeEach(() => {
	setActivePinia(createPinia())
	vi.stubGlobal("window", {
		initData: { latestUpdate: 100, name: "user1" },
		location: { reload: vi.fn() },
		confirm: () => true,
	})
	const personal = usePersonalStore()
	personal.gameCreationTimestamp = 1700000000
	personal.pov = 0
})

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

function freshGame() {
	usePersonalStore().trainingGame = true
	model.initGameFresh({ playerNames: ["A", "B", "C"], setupSeed: 42, displayNames: "[]" }, [])
	return useModelStore()
}

describe("compact history codec", () => {
	it("keeps every history row in its compact numeric action/parameter layout", () => {
		const action = (type, fields = {}, actor = 0, time = 1) => {
			const params = model.actionHistoryParams({ type, ...fields })
			return params ? [rf.actionCode(type), actor, time, params] : [rf.actionCode(type), actor, time]
		}
		const actions = [
			{ type: rf.ActionType.SETUP_GEAR, gear: ["navigator", "builder", "cargo"] },
			{ type: rf.ActionType.SETUP_PLANET, planet: 8 },
			{ type: rf.ActionType.SETUP_POSITION, position: 1 },
			{ type: rf.ActionType.COLLECT_ENERGY, colour: rf.RED_ENERGY, count: 2, shortage: false, gains: [2, 1, 0], fromQueue: true, reuseHighwayNode: null },
			{ type: rf.ActionType.COLLECT_ENERGY, colour: rf.BLUE_ENERGY, count: 1, shortage: true, gains: [0, 0, 2], fromQueue: false, reuseHighwayNode: "S0:1" },
			{ type: rf.ActionType.ACTION_START, turn: 1, reuseHighwayNode: null },
			{ type: rf.ActionType.ACTION_START, turn: 2, reuseHighwayNode: "S0:1" },
			{ type: rf.ActionType.PLACE_HIGHWAY, node: "S0:1", free: true, reuseHighwayNode: null },
			{ type: rf.ActionType.MOVE, node: "P1", path: ["P0", "S0:1", "P1"], from: "P0" },
			{ type: rf.ActionType.EXPLORE, column: 0, planet: 5, tile: 5 },
			{ type: rf.ActionType.PLACE_PATHWAYS, pathways: [2, 3] },
			{ type: rf.ActionType.USE_PATHWAY },
			{ type: rf.ActionType.BUILD_FACTORY, factory: 3, points: 10 },
			{ type: rf.ActionType.BUILD_SITE, points: 10, randomGood: 4, gearSlot: 2 },
			{ type: rf.ActionType.CLAIM_PRIVILEGE, kind: "mine", sourcePlanet: 2, sourceKind: "mine" },
			{ type: rf.ActionType.TRADE_MINE, good: 4 },
			{ type: rf.ActionType.TRADE_FACTORY, good: 5 },
			{ type: rf.ActionType.TRADE_CONSUMER, points: 10 },
			{ type: rf.ActionType.BUY_GEAR, gear: "navigator", gearSlot: 2, randomGood: 0 },
			{ type: rf.ActionType.PROPOSE_TRADE, to: 1, give: [0, 0], receive: [1, 1], tradeId: 1 },
			{ type: rf.ActionType.ACCEPT_TRADE, tradeId: 1 },
			{ type: rf.ActionType.DECLINE_TRADE, tradeId: 2 },
			{ type: rf.ActionType.DISCARD_CARGO, good: 2 },
			{ type: rf.ActionType.DISCARD_ENERGY, colour: rf.BLUE_ENERGY },
			{ type: rf.ActionType.START_MOVEMENT },
			{ type: rf.ActionType.STOP_MOVEMENT },
			{ type: rf.ActionType.QUEUE_ADD, colour: rf.BLUE_ENERGY },
			{ type: rf.ActionType.QUEUE_REMOVE, index: 0 },
			{ type: rf.ActionType.QUEUE_CLEAR },
		]
		const actionRows = actions.map((entry, index) => action(entry.type, entry, index % 3, index + 1))
		const history = [
			[rf.HIST_NEW_GAME, -1, 0],
			[rf.HIST_AUCTION, -1, 1, [1, [3, 1, 1], [1, 2]]],
			[rf.HIST_AUCTION, -1, 1, [0, [3, 1, 1], [0, 2, 1]]],
			...actionRows,
			[rf.HIST_END_TURN, 0, 1],
			[rf.HIST_SKIP_TURN, 0, 1],
			[rf.HIST_GAME_END, -1, 1, [rf.END_REASON_VALUES.indexOf("turnLimit")]],
			[rf.HIST_MISSING, -1, 1, [[1, 2], rf.MISSING_REASON_VALUES.indexOf("kickout"), 0]],
			[rf.HIST_REWIND, 0, 1],
		]
		for (let index = 0; index < actions.length; index++) {
			const row = actionRows[index]
			expect(codec.expandHistoryAction(row[0], row[3]?.[0])).toEqual(actions[index])
		}
		const compact = codec.compactHistory(history)
		expect(compact).toEqual(history)
		expect(codec.expandHistory(compact)).toEqual(history)
		expect(JSON.stringify(compact)).not.toContain('"')
	})

})

describe("compact state export/import", () => {
	it("round-trips a full game state, recipe opening and extras through gzip level 9", () => {
		const store = freshGame()
		const openingBefore = funcs.deepClone(store.opening)
		const initialHistory = funcs.deepClone(store.history)

		store.players[0].energy = [4, 3, 2]
		store.players[0].virtual = [1, 0, 2]
		store.players[0].goods = [0, 5, 10]
		store.players[0].gear = ["navigator", "builder", "cargo", null, null, null, null, null]
		store.players[0].ship.node = "P8"
		store.players[0].cubes = 29
		store.players[0].privileges = 9
		store.players[0].pathways = { placed: true, in: 8, out: 9 }
		store.players[0].freeTradeTiles = ["8:mine", "10:site"]
		store.players[0].collectQueue = [0, 2]
		store.players[0].score = 25
		store.players[0].auctionBid = 3
		store.players[1].missing = false
		store.players[2].missing = true
		store.board.highways["S0:1"] = 0
		store.board.highways["S0:2"] = 1
		store.board.energyStock = [38, 39, 40]
		store.board.turnCubes.push({ player: 0, turn: 1 })
		store.board.trades.push({ id: 1, from: 0, to: 1, give: [0, 1], receive: [2], planetId: 8, status: "pending", createdTurn: 2 })
		store.board.factoryStock[0].count = 1
		store.board.planets[8].site = { kind: "consumer", tileId: 5, built: true }
		store.board.planets[8].factory = { typeId: 3 }
		store.board.planets[8].privileges.mine = 0
		store.board.planets[8].pathways.push({ owner: 0, dir: "in" })
		store.board.planets[9].site = { kind: "spaceyard", tileId: 2, built: false }
		store.board.consumerSlots[0][0] = null
		store.gameflow.turn = 2
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.actionStage = rf.ACT_MOVE
		store.gameflow.freeActionTurn = true
		store.gameflow.freeHighwaysLeft = 1
		store.gameflow.movement = { remaining: 3, active: true }
		store.gameflow.pendingExplore = { player: 0, planetId: 5 }
		store.gameflow.setup.stage = "DONE"
		store.gameflow.setup.auctionOrder = [0, 1, 2]
		store.gameflow.setup.auctionBids = { 0: 1, 1: 2, 2: 3 }
		store.gameflow.setup.auctionPositions = [0, 1, 2]
		store.gameflow.setup.gearDone = [0, 1, 2]
		store.gameflow.setup.planetDone = [0, 1, 2]
		store.gameflow.setup.subtitle = "Practice setup"
		store.gameflow.finalPositions = [[0], [1, 2]]
		store.gameflow.winnerNames = ["A", "C"]
		store.gameflow.endReason = "resign"

		const saved = model.snapshotState()
		const savedHistory = funcs.deepClone(store.history)
		expect(savedHistory).toEqual(initialHistory)
		const encoded = model.exportDDLmodel()
		expect(typeof encoded).toBe("string")
		const payload = funcs.decompressGameData(encoded)
		expect(payload.length).toBeLessThanOrEqual(rf.EXPORT_LENGTH)
		expect(payload[0]).toBe(rf.EXPORT_VERSION)
		expect(payload[rf.EXPORT_OPENING][0]).toBe(rf.SETUP_RECIPE)
		expect(payload[rf.EXPORT_OPENING][rf.SETUP_RECIPE_SEED]).toBe(42)
		expect(payload[rf.EXPORT_OPENING][rf.SETUP_RECIPE_PLAYERS]).toEqual(["A", "B", "C"])
		expect(JSON.stringify(payload[rf.EXPORT_STATE])).not.toContain('"auctionBid"')
		expect(JSON.stringify(payload[rf.EXPORT_STATE])).not.toContain('"consumerSlots"')

		setActivePinia(createPinia())
		usePersonalStore().gameCreationTimestamp = 1700000000
		expect(model.importGameData(encoded)).toBe(true)
		const imported = useModelStore()
		expect(model.snapshotState()).toEqual(saved)
		expect(imported.history).toEqual(savedHistory)
		expect(imported.opening).toEqual(openingBefore)
		expect(imported.players[1].missing).toBe(false)
		expect(imported.players[2].missing).toBe(true)
		expect(imported.gameflow.endReason).toBe("resign")
		expect(imported.gameflow.setup.subtitle).toBe("Practice setup")
		expect(imported.gameflow.setup.auctionBids).toEqual({ 0: 1, 1: 2, 2: 3 })
	})

	it("rejects legacy compressed objects and keeps custom openings compact", () => {
		const store = freshGame()
		store.players[0].score = 7
		store.opening = model.snapshotState()
		const customOpening = funcs.deepClone(store.opening)
		const encoded = model.exportDDLmodel()
		const payload = funcs.decompressGameData(encoded)
		expect(payload[rf.EXPORT_OPENING][0]).toBe(rf.OPENING_COMPACT)

		setActivePinia(createPinia())
		expect(model.importGameData(encoded)).toBe(true)
		expect(useModelStore().opening).toEqual(customOpening)

		const legacy = funcs.compressGameData({ players: [], board: {}, gameflow: {}, history: [], opening: null })
		setActivePinia(createPinia())
		expect(model.importGameData(legacy)).toBe(false)
		expect(useModelStore().players).toEqual([])
	})

	it("keeps display aliases in the opening recipe", () => {
		usePersonalStore().trainingGame = true
		model.initGameFresh({ playerNames: ["SHADOW", "SHADOW_2", "SHADOW_3"], setupSeed: 7, displayNames: JSON.stringify(["Alice", "Bob", "Cara"]) }, [])
		const store = useModelStore()
		expect(store.players.map((p) => p.displayName)).toEqual(["Alice", "Bob", "Cara"])
		const opening = funcs.deepClone(store.opening)
		const encoded = model.exportDDLmodel()
		const payload = funcs.decompressGameData(encoded)
		expect(payload[rf.EXPORT_OPENING][0]).toBe(rf.SETUP_RECIPE)
		expect(payload[rf.EXPORT_DISPLAY_NAMES]).toEqual(["Alice", "Bob", "Cara"])

		setActivePinia(createPinia())
		expect(model.importGameData(encoded)).toBe(true)
		expect(useModelStore().opening.players.map((p) => p.displayName)).toEqual(["Alice", "Bob", "Cara"])
		expect(useModelStore().opening).toEqual(opening)
	})
})

describe("finished-game export and lazy replay", () => {
	it("trims turn-only state, preserves final results and rebuilds replay only when asked", async () => {
		const store = freshGame()
		for (let i = 0; i < 3; i++) expect(await controller.submitGear(["navigator", "builder", "cargo"])).toBe(true)
		for (const planet of rf.PLANETS.filter((p) => p.start).slice(0, 3)) expect(await controller.submitStartingPlanet(planet.id)).toBe(true)
		expect(await controller.collectEnergy(rf.RED_ENERGY)).toBe(true)
		expect(await controller.collectEnergy(rf.BLUE_ENERGY)).toBe(true)
		expect(await controller.gameOverNow()).toBe(true)
		expect(store.gameflow.phase).toBe(rf.PHASE_GAME_OVER)
		store.gameflow.endReason = "turnLimit"

		const finalSnapshot = model.snapshotState()
		const savedHistory = funcs.deepClone(store.history)
		const full = model.exportGameData()
		const trimmed = model.exportGameData(true)
		expect(trimmed.length).toBeLessThan(full.length)
		const payload = funcs.decompressGameData(trimmed)
		expect(payload[rf.EXPORT_STATE][rf.STATE_FOR_GAME_OVER]).toBe(1)
		expect(payload[rf.EXPORT_STATE][rf.STATE_BOARD]).not.toBeNull()
		expect(payload[rf.EXPORT_OPENING][0]).toBe(rf.SETUP_RECIPE)
		const playerTuple = payload[rf.EXPORT_STATE][rf.STATE_PLAYERS][0]
		expect(playerTuple[rf.PS_SHIP]).not.toBeNull()

		setActivePinia(createPinia())
		usePersonalStore().gameCreationTimestamp = 1700000000
		expect(model.importGameData(trimmed, { finished: true })).toBe(true)
		const imported = useModelStore()
		const personal = usePersonalStore()
		expect(personal.finishedGame).toBe(true)
		expect(imported.opening).toBeNull()
		expect(imported.replayData).toHaveLength(0)
		expect(imported.gameflow.phase).toBe(rf.PHASE_GAME_OVER)
		expect(imported.gameflow.finalPositions).toEqual(finalSnapshot.gameflow.finalPositions)
		expect(imported.gameflow.winnerNames).toEqual(finalSnapshot.gameflow.winnerNames)
		expect(imported.gameflow.endReason).toBe("turnLimit")
		expect(imported.history).toEqual(savedHistory)
		expect(imported.players.map((p) => [p.name, p.score, p.auctionBid])).toEqual(finalSnapshot.players.map((p) => [p.name, p.score, p.auctionBid]))
		expect(imported.players[0].energy).toEqual(finalSnapshot.players[0].energy)
		expect(imported.players[0].gear).toEqual(finalSnapshot.players[0].gear)
		expect(imported.players[0].ship).toEqual(finalSnapshot.players[0].ship)
		expect(imported.players[0].goods).toEqual(finalSnapshot.players[0].goods)
		expect(imported.board).toEqual(finalSnapshot.board)

		imported.viewSettings.showReplay = true
		replay.buildReplayData()
		expect(imported.replayData.length).toBe(savedHistory.length + 1)
		const expectedFinal = funcs.deepClone(finalSnapshot)
		expectedFinal.gameflow.endReason = "admin"
		expect(imported.replayData.at(-1)).toEqual(expectedFinal)
		expect(imported.opening).not.toBeNull()
		replay.exitReplay()
		expect(model.snapshotState()).toEqual(expectedFinal)
	})

	it("keeps compressed size bounded with hundreds of actions", () => {
		freshGame()
		const store = useModelStore()
		for (let index = 0; index < 400; index++) {
			model.addHistory(rf.actionCode(index % 2 ? rf.ActionType.QUEUE_ADD : rf.ActionType.QUEUE_REMOVE), index % 3, 0, model.actionHistoryParams({ type: index % 2 ? rf.ActionType.QUEUE_ADD : rf.ActionType.QUEUE_REMOVE, ...(index % 2 ? { colour: index % 3 } : { index: index % 3 }) }))
		}
		const encoded = model.exportDDLmodel()
		const payload = funcs.decompressGameData(encoded)
		expect(payload[rf.EXPORT_HISTORY]).toHaveLength(401)
		expect(JSON.stringify(payload[rf.EXPORT_HISTORY]).length).toBeLessThan(10000)
		expect(encoded.length).toBeLessThan(4000)
	})
})

describe("model init live-state fields", () => {
	it("gates trainingGame by trainingOwner and loads kickout flexi data", () => {
		window.initData = {
			gameID: 5,
			name: "A",
			pov: 0,
			startingOptions: [102],
			trainingOwner: false,
			KickoutFlexiDataArray: [["A", 12], ["B", 3]],
			playerNames: ["A", "B", "C"],
			setupSeed: 9,
			gameName: "game",
			latestUpdate: 10,
		}
		model.initGame()
		const personal = usePersonalStore()
		expect(personal.trainingGame).toBe(false)
		expect(personal.kickoutFlexiData).toEqual([["A", 12], ["B", 3]])

		setActivePinia(createPinia())
		usePersonalStore().gameCreationTimestamp = 1700000000
		window.initData = {
			gameID: 6,
			name: "A",
			pov: 0,
			startingOptions: [102],
			playerNames: ["A", "B", "C"],
			setupSeed: 9,
			gameName: "game",
			latestUpdate: 10,
		}
		model.initGame()
		expect(usePersonalStore().trainingGame).toBe(true)
		expect(usePersonalStore().liveWS).toBe(false)
		expect(usePersonalStore().kickoutFlexiData).toEqual([])
	})
})
