import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import * as interaction from "./UNDinteraction.js"
import * as controller from "./UNDcontroller.js"
import * as model from "./UNDmodel.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

const catalog = JSON.parse(readFileSync(new URL("../../../static/UND/modular/catalog.json", import.meta.url), "utf8"))

beforeEach(() => {
	rf.setCatalog(catalog)
})

function setup(scenario = 1) {
	const pinia = createPinia()
	setActivePinia(pinia)
	globalThis.window = { initData: { playerNames: ["Alice", "Bob"], gameName: "Test", gameID: 7, gameCreationTimestamp: 1700000000 } }
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "Alice"
	personal.pov = 0
	personal.gameCreationTimestamp = 1700000000
	personal.latestUpdate = 1700000000
	personal.gameID = 7
	const game = eng.createFullState(scenario, [111, 222])
	game.phase = rf.PHASE.PLAY
	game.active = 0
	game.current = 0
	game.pending = null
	store.setGame(game)
	return { store, personal, game }
}

describe("client interaction flow", () => {
	it("moves a unit through local draft state, records history, and supports Undo and Reset Turn", async () => {
		const { store, game } = setup()
		game.board.units.USAriflemenA = { tile: 1, suppressed: false }
		game.seats[0].hand = ["USArmA1", "USAfow", "USAslA"]
		store.setGame(game)
		model.snapshotTurn()
		const legal = eng.neighborsOf(game, 1).find((index) => {
			const tile = game.board.tiles[index]
			return tile && eng.canStep(game, 0, "USAriflemenA", 1, index, "MOVE")
		})
		expect(legal).toBeDefined()
		interaction.chooseCardAction("USArmA1", "MOVE")
		expect(store.selectedAction).toBe("MOVE")
		expect(store.selectedCard).toBe("USArmA1")
		interaction.clickTile(legal)
		await Promise.resolve()
		expect(store.game.board.units.USAriflemenA.tile).toBe(legal)
		expect(store.history.length).toBe(1)
		expect(store.history[0][0]).toBe(rf.HIST_PLAY)
		expect(store.history[0][3]).toMatchObject({ cardId: "USArmA1", action: "MOVE", path: [legal] })
		expect(store.undoSnapshot).toBeTruthy()
		expect(store.wholeTurnResetData).toBeTruthy()
		expect(controller.undo()).toBe(true)
		expect(store.game.board.units.USAriflemenA.tile).toBe(1)
		expect(store.history.length).toBe(0)
		expect(store.game.seats[0].hand).toEqual(["USArmA1", "USAfow", "USAslA"])
		// Move again then reset the whole turn.
		interaction.chooseCardAction("USArmA1", "MOVE")
		interaction.clickTile(legal)
		await Promise.resolve()
		expect(store.game.board.units.USAriflemenA.tile).toBe(legal)
		expect(controller.resetTurn()).toBe(true)
		expect(store.game.board.units.USAriflemenA.tile).toBe(1)
		expect(store.history.length).toBe(0)
		expect(store.game.seats[0].hand).toEqual(["USArmA1", "USAfow", "USAslA"])
	})

	it("builds a two-step Scout path and confirms before the second step is used", async () => {
		const { store, game } = setup()
		game.board.units.USAscoutsA = { tile: 1, suppressed: false }
		game.seats[0].hand = ["USAscoutA1", "USAfow", "USAslA"]
		store.setGame(game)
		const first = eng.neighborsOf(game, 1).find((index) => {
			const tile = game.board.tiles[index]
			return tile && !tile.scouted[0] && !tile.controlled[0]
		})
		expect(first).toBeDefined()
		interaction.chooseCardAction("USAscoutA1", "SCOUT")
		interaction.clickTile(first)
		await Promise.resolve()
		// One of two steps: card still in hand, draft path holds the step.
		expect(store.draftPath).toEqual([first])
		expect(store.game.seats[0].hand).toContain("USAscoutA1")
		expect(store.game.seats[0].playArea).not.toContain("USAscoutA1")
		interaction.confirmAction()
		await Promise.resolve()
		expect(store.game.seats[0].playArea).toContain("USAscoutA1")
		expect(store.game.board.units.USAscoutsA.tile).toBe(first)
		expect(store.game.board.tiles[first].scouted[0]).toBe(true)
		expect(store.history.at(-1)[3].path).toEqual([first])
	})

	it("allows selecting Bolster supply cards up to X, including duplicate Fog cards", () => {
		const { store, game } = setup()
		game.seats[0].hand = ["USApg", "USAfow", "USAslA"]
		game.seats[0].supply = ["USAfow", "USAfow", "USArmA2"]
		game.seats[0].discard = []
		store.setGame(game)
		interaction.chooseCardAction("USApg", "BOLSTER")
		interaction.toggleSupplyCard("USArmA2")
		expect(store.draftCards).toEqual(["USArmA2"])
		// Bolster 1 already has one card, so another click does not add.
		interaction.toggleSupplyCard("USAfow")
		expect(store.draftCards).toEqual(["USArmA2"])
		interaction.confirmAction()
		return Promise.resolve().then(() => {
			expect(store.game.seats[0].discard).toEqual(["USArmA2"])
			expect(store.game.seats[0].supply).toEqual(["USAfow", "USAfow"])
		})
	})

	it("opens Supply for Bolster and closes the reserve after cancellation or confirmation", async () => {
		const { store, game } = setup()
		game.seats[0].hand = ["USApg", "USAslA"]
		game.seats[0].supply = ["USArmA2"]
		store.setGame(game)
		store.viewSettings.reservePile = "discard"
		interaction.chooseCardAction("USApg", "BOLSTER")
		expect(store.viewSettings.showReserve).toBe(true)
		expect(store.viewSettings.reservePile).toBe("supply")
		interaction.cancelAction()
		expect(store.viewSettings.showReserve).toBe(false)
		interaction.chooseCardAction("USApg", "BOLSTER")
		interaction.toggleSupplyCard("USArmA2")
		interaction.confirmAction()
		await Promise.resolve()
		expect(store.game.seats[0].discard).toContain("USArmA2")
		expect(store.viewSettings.showReserve).toBe(false)
	})

	it("selects an initiative card in secret and commits the choice", async () => {
		const { store, game, personal } = setup()
		game.phase = rf.PHASE.COMMIT
		game.current = 0
		game.seats[0].hand = ["USAfow", "USArmA1", "USAslA", "USAps"]
		game.seats[0].secret.initChoice = null
		store.setGame(game)
		personal.gameID = -1 // avoid network save in this unit test
		store.setGame({ ...game, secret: game.seats[0].secret })
		const ok = await controller.submitCommitInitiative("USAfow")
		expect(ok).toBe(true)
		expect(store.history.length).toBe(1)
		expect(store.history[0][0]).toBe(rf.HIST_INIT_COMMIT)
		expect(store.game.current).toBe(1)
		expect(store.game.seats[0].secret.initChoice.cardId).toBe("USAfow")
		expect(store.game.seats[0].hand).not.toContain("USAfow")
	})
	it("deselects Bolster and Inspire cards, including a full duplicate selection", () => {
		const { store, game } = setup()
		game.seats[0].hand = ["USAslA", "USAps"]
		game.seats[0].supply = ["USArmA2", "USAfow", "USAfow"]
		game.seats[0].playArea = ["USArmA1"]
		store.setGame(game)
		interaction.chooseCardAction("USAslA", "BOLSTER")
		interaction.toggleSupplyCard("USArmA2")
		interaction.toggleSupplyCard("USArmA2")
		expect(store.draftCards).toEqual([])
		interaction.chooseCardAction("USAps", "BOLSTER")
		interaction.toggleSupplyCard("USAfow")
		interaction.toggleSupplyCard("USAfow")
		expect(store.draftCards).toEqual(["USAfow", "USAfow"])
		interaction.toggleSupplyCard("USAfow")
		expect(store.draftCards).toEqual(["USAfow"])
		interaction.chooseCardAction("USAslA", "INSPIRE")
		interaction.togglePlayAreaCard("USArmA1")
		expect(store.draftCards).toEqual(["USArmA1"])
		interaction.togglePlayAreaCard("USArmA1")
		expect(store.draftCards).toEqual([])
	})

	it("explains stationary movement without entering a dead draft", () => {
		const { store, personal, game } = setup(20)
		game.current = game.active = 1
		game.seats[1].hand = ["AXISmgA1"]
		personal.name = "Bob"
		personal.pov = 1
		store.setGame(game)
		const before = eng.clone(game)
		expect(eng.playableCardActions(game, "AXISmgA1")).not.toContain("MOVE")
		interaction.chooseCardAction("AXISmgA1", "MOVE")
		expect(store.selectedAction).toBeNull()
		expect(store.gameMessages.errorText).toBe("German Machine Gunners are stationary.")
		expect(store.game).toEqual(before)
		game.board.units.AXISmgA.suppressed = true
		expect(eng.cardActionError(game, "AXISmgA1", "MOVE")).toBeNull()
	})

	it("probes actions without changing cards, RNG or the live board in every scenario", () => {
		for (let scenario = 1; scenario <= 21; scenario++) {
			const { store, game } = setup(scenario)
			const before = eng.clone(game)
			for (const cardId of game.seats[0].hand) {
				for (const action of rf.cardOf(cardId).actions) eng.cardActionError(game, cardId, action.type)
			}
			expect(store.game).toEqual(before)
		}
	})

	it("suppresses map highlights while inspecting without discarding the draft", () => {
		const { store, game } = setup()
		game.seats[0].hand = ["USAscoutA1"]
		store.setGame(game)
		interaction.chooseCardAction("USAscoutA1", "SCOUT")
		expect(interaction.computeHighlights(game, store).tiles.size).toBeGreaterThan(0)
		store.inspectedCard = "USAscoutA1"
		expect(interaction.computeHighlights(game, store).tiles.size).toBe(0)
		expect(store.selectedAction).toBe("SCOUT")
		store.inspectedCard = null
		expect(interaction.computeHighlights(game, store).tiles.size).toBeGreaterThan(0)
	})

})
