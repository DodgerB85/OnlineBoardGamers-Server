import { beforeAll, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import fs from "node:fs"

let rf, controller, model, map, useModelStore, usePersonalStore

beforeAll(async () => {
	if (!globalThis.pako) (0, eval)(fs.readFileSync(new URL("../../../../Lobby/static/Lobby/common/pakoLib.js", import.meta.url), "utf8"))
	globalThis.alert = () => {}
	globalThis.document = { cookie: "", addEventListener() {}, removeEventListener() {}, getElementById() { return null }, querySelector() { return null } }
	globalThis.window = { performance, initData: {}, addEventListener() {}, removeEventListener() {} }
	rf = await import("./FCMreference")
	controller = await import("./FCMcontroller")
	model = await import("./FCMmodel")
	map = await import("./FCMmap")
	;({ useModelStore } = await import("../stores/FCMstore"))
	;({ usePersonalStore } = await import("../stores/FCMpersonal"))
})

it("training games pay salaries on a turn-ordered payday even without the strict option", async () => {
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
	expect(store.startingOptions.strictPaydayFridge).toBe(false)

	globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ latestUpdate: 101, secondsToNextKickout: 999 }) }))
	await controller.endPlayerTurn(false, false)

	expect(store.players[0].money).toBe(15, "burger cook salary was paid")
	expect(store.history.some((entry) => entry[0] === rf.HIST_SALARY_STRICT)).toBe(true)
})
