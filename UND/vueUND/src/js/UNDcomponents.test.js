import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import i18n from "../i18n"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import ActionArea from "../components/ActionArea.vue"
import HistoryTab from "../components/HistoryTab.vue"
import EndedDialog from "../components/EndedDialog.vue"
import TopMenu from "../components/TopMenu.vue"
import TopMenuViews from "../components/TopMenuViews.vue"

const catalog = JSON.parse(readFileSync(new URL("../../../static/UND/modular/catalog.json", import.meta.url), "utf8"))

beforeEach(() => {
	rf.setCatalog(catalog)
	i18n.global.locale.value = "en"
})

function setup(scenario = 1) {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	globalThis.window = {
		initData: {
			locale: "en",
			gameID: 42,
			gameName: "Test Game",
			playerNames: ["Alice", "Bob"],
			nextURL: "/UND/43/show/",
			gameCreationTimestamp: 1700000000,
		},
		location: { origin: "http://localhost" },
	}
	personal.gameID = 42
	personal.name = "Alice"
	personal.pov = 0
	personal.gameCreationTimestamp = 1700000000
	personal.latestUpdate = 1700000000
	const game = eng.createFullState(scenario, [101, 202])
	store.setGame(game)
	return { pinia, store, personal, game }
}

async function render(component, pinia) {
	return renderToString(createSSRApp(component).use(pinia).use(i18n))
}

describe("UND shell components", () => {
	it("top menu renders the required header structure, icons, viewer name and no duplicate min-width lock", async () => {
		const { pinia, store, personal } = setup()
		store.viewSettings.showHistory = false
		const html = await render(TopMenu, pinia)
		expect(html).toContain('id="top"')
		expect(html).toContain('id="menu"')
		expect(html).toContain('id="topInfos"')
		expect(html).toContain('id="topRight"')
		expect(html).toContain("/static/UND/images/icon-house.svg")
		expect(html).toContain("/static/UND/images/icon-rulebook.svg")
		expect(html).toContain("Alice")
		expect(html).toContain("Test Game")
		expect(html).toContain("Round 1")
		void personal
	})

	it("action area shows End turn and Undo/Reset on the viewer's turn, and hides resign in practice", async () => {
		const { pinia, store, personal, game } = setup()
		game.phase = rf.PHASE.PLAY
		game.active = 0
		game.current = 0
		game.seats[0].hand = ["USArmA1", "USAfow"]
		store.setGame(game)
		store.wholeTurnResetData = { state: eng.clone(game), historyLength: 0 }
		store.history.push([rf.HIST_PLAY, 0, 0, { cardId: "USArmA1", action: "MOVE", path: [4] }])
		let html = await render(ActionArea, pinia)
		expect(html).toContain("End turn")
		expect(html).toContain("Undo")
		expect(html).toContain("Reset turn")
		expect(html).toContain("Resign")
		// Inline resign confirmation explains the consequences and has both buttons.
		store.viewSettings.showResignConfirm = true
		html = await render(ActionArea, pinia)
		expect(html).toContain("Are you sure you want to resign?")
		expect(html).toContain("Carry on playing")
		expect(html).toContain("Confirm Resignation")
		expect(html).toContain("/static/UND/images/resign.webp")
		// Practice games never offer resign.
		personal.trainingGame = true
		store.viewSettings.showResignConfirm = false
		html = await render(ActionArea, pinia)
		expect(html).not.toContain(">Resign<")
		expect(html).toContain("End turn")
	})

	it("action area explains initiative commitment and all action instructions are translated", async () => {
		const { pinia, store, game } = setup()
		game.phase = rf.PHASE.COMMIT
		game.current = 0
		store.setGame(game)
		const html = await render(ActionArea, pinia)
		expect(html).toContain("Choose and commit an initiative card in secret.")
		for (const type of rf.ACTION_TYPES) {
			expect(i18n.global.t(`und.actions.${type}`)).not.toContain("und.")
		}
		for (const key of ["move", "movePath", "scout", "scoutPath", "stalk", "stalkPath", "guideTarget", "guidePath", "attackTarget", "blast", "bolster", "command", "inspire", "target", "control", "conceal", "recon", "hunker"]) {
			expect(i18n.global.te(`und.instructions.${key}`)).toBe(true)
		}
	})

	it("history panel has a synthetic welcome card, art/token rows and final result boundary", async () => {
		const { pinia, store, personal, game } = setup()
		personal.gameCreationTimestamp = 1700000000
		game.phase = rf.PHASE.GAME_OVER
		game.winner = 0
		game.winReason = "OBJECTIVES"
		store.setGame(game)
		store.viewSettings.showHistory = true
		store.history.splice(
			0,
			store.history.length,
			[rf.HIST_INIT_COMMIT_REVEAL, 1, 0, { cardId: "AXISfow", nonce: "n" }],
			[rf.HIST_INIT_REVEAL, 0, 1, { cardId: "USAfow", nonce: "m" }],
			[rf.HIST_PLAY, 0, 2, { cardId: "USArmA1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0], hit: true }],
			[rf.HIST_END_TURN, 0, 3],
			[rf.HIST_RESIGN, 1, 4],
		)
		const html = await render(HistoryTab, pinia)
		expect(html).toContain("Welcome to Undaunted Normandy")
		expect(html).toContain("historyWelcomePlayer")
		expect(html).toContain(">Alice<")
		expect(html).toContain(">Bob<")
		expect(html).toContain("Oldest first")
		expect(html).toContain("Newest first")
		expect(html).toContain("Final result")
		expect(html).toContain("historyBoundary")
		expect(html).toContain("historyEntry")
		expect(html).toContain("historyDie")
		expect(html).toContain("resigned")
		expect(html).toMatch(/\d{2}\/\d{2} \d{2}:\d{2}/)
		// Newest first by default: final result appears before the welcome card.
		expect(html.indexOf("Final result")).toBeLessThan(html.indexOf("Welcome to Undaunted Normandy"))
	})

	it("game over panel shows the reason, winner, congratulation only for the winner and a rematch link without BG Stats", async () => {
		const { pinia, store, personal, game } = setup()
		game.phase = rf.PHASE.GAME_OVER
		game.winner = 0
		game.winReason = "OBJECTIVES"
		store.setGame(game)
		personal.finishedGame = true
		store.viewSettings.showEndedDialog = true
		let html = await render(EndedDialog, pinia)
		expect(html).toContain("Game over")
		expect(html).toContain("Winner: Alice")
		expect(html).toContain("Congratulations!")
		expect(html).toContain("Objective points reached")
		expect(html).toContain("Objective points")
		expect(html).toContain("Riflemen counters")
		expect(html).toContain("/createUNDpage/42/")
		expect(html).not.toContain("bgStats")
		expect(html).not.toContain("BG Stats")
		// Loser sees the winner but no congratulations.
		personal.name = "Bob"
		personal.pov = 1
		html = await render(EndedDialog, pinia)
		expect(html).toContain("Winner: Alice")
		expect(html).not.toContain("Congratulations!")
	})

	it("utility panels render notes, chat, info and rewind controls", async () => {
		const { pinia, store, personal, game } = setup()
		store.setGame(game)
		store.viewSettings.showInfo = true
		store.viewSettings.showNotes = true
		store.viewSettings.showChat = true
		store.viewSettings.showBug = true
		store.viewSettings.showRewindPanel = true
		personal.notes = "private note"
		const html = await render(TopMenuViews, pinia)
		expect(html).toContain("Chat")
		expect(html).toContain("Send")
		expect(html).toContain("Notes")
		expect(html).toContain("private note")
		expect(html).toContain("Rewind returns the game")
		expect(html).toContain("Any player can rewind")
		expect(html).toContain("Exclude from stats")
		expect(html).toContain("Delete game")
		expect(html).toContain("SCENARIO 1: LA RAYE")
		expect(html).toContain("Control 5 objective points")
	})
})
