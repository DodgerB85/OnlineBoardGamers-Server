import { beforeAll, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import fs from "node:fs"

let rf, controller, model, map, plyr, useModelStore, usePersonalStore

beforeAll(async () => {
	if (!globalThis.pako) (0, eval)(fs.readFileSync(new URL("../../../../Lobby/static/Lobby/common/pakoLib.js", import.meta.url), "utf8"))
	globalThis.alert = () => {}
	globalThis.document = { cookie: "", addEventListener() {}, removeEventListener() {}, getElementById() { return null }, querySelector() { return null } }
	globalThis.window = { performance, initData: {}, addEventListener() {}, removeEventListener() {} }
	rf = await import("./FCMreference")
	controller = await import("./FCMcontroller")
	model = await import("./FCMmodel")
	map = await import("./FCMmap")
	plyr = await import("./FCMplayer")
	;({ useModelStore } = await import("../stores/FCMstore"))
	;({ usePersonalStore } = await import("../stores/FCMpersonal"))
})

function setupTrainingPayday() {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	const startingMap = map.generateRandomMap(2)
	const playerNames = ["P0", "P1"]
	window.initData = { gameData: "existing", startingOptions: [rf.SO_TRAINING_GAME], startingMap, playerNames }
	model.setInternalStartingOptions([rf.SO_TRAINING_GAME])
	model.setupNewGame({ playerNames, startingMap })
	store.players[0].employees = [rf.BURGER_COOK]
	store.players[1].employees = [rf.BURGER_COOK]
	store.players[0].money = 20
	store.players[1].money = 20
	store.gameflow.turn = 10
	store.gameflow.phase = rf.PHASE_PAYDAY
	store.gameflow.fullTurnOrder = [0, 1]
	store.gameflow.turnOrder = [0, 1]
	store.gameflow.newTurnOrder = [-1, -1]
	personal.pov = 0
	personal.name = "P0"
	personal.trainingGame = true
	personal.latestUpdate = "100"
	personal.haltPlay = false

	globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ latestUpdate: 101, secondsToNextKickout: 999 }) }))
	return store
}

it("training games pay salaries on a turn-ordered payday even without the strict option", async () => {
	const store = setupTrainingPayday()
	expect(store.startingOptions.strictPaydayFridge).toBe(false)

	await controller.endPlayerTurn(false, false)

	expect(store.players[0].money).toBe(15, "burger cook salary was paid")
	expect(store.history.some((entry) => entry[0] === rf.HIST_SALARY_STRICT)).toBe(true)
})

it("returns a fired employee to the supply only once", async () => {
	const store = setupTrainingPayday()
	const supplyBefore = store.availableEmployees[rf.BURGER_COOK]

	// The same steps as the fire button in ActionArea.vue
	plyr.fireEmployee(0, rf.BURGER_COOK)
	store.availableEmployees[rf.BURGER_COOK]++
	store.context.justFired.push(rf.BURGER_COOK)
	await controller.endPlayerTurn(false, false)

	expect(store.availableEmployees[rf.BURGER_COOK]).toBe(supplyBefore + 1)
	expect(store.players[0].money).toBe(20)
})

it("puts automatically fired staff back to work when they are un-fired", () => {
	const store = setupTrainingPayday()
	store.players[0].employees = [rf.RECRUITING_MANAGER]
	store.players[0].marketers = [{ marketer: rf.BRAND_DIRECTOR, campaign: 1 }]
	store.players[0].money = 0
	const supplyBefore = store.availableEmployees[rf.RECRUITING_MANAGER]

	controller.startPlayerTurn(false)
	expect(store.context.justFired).toEqual([rf.RECRUITING_MANAGER])
	expect(store.availableEmployees[rf.RECRUITING_MANAGER]).toBe(supplyBefore + 1)

	plyr.restoreFiredEmployee(0, rf.RECRUITING_MANAGER)
	expect(store.players[0].employees).toEqual([rf.RECRUITING_MANAGER])
	expect(store.players[0].beach).toEqual([])
})
