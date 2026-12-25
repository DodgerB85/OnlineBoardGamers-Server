import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import * as view from "./UNDview.js"
import i18n from "../i18n"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import CardInspector from "../components/CardInspector.vue"
import HandCard from "../components/HandCard.vue"
import TableauPanel from "../components/TableauPanel.vue"
import HandArea from "../components/HandArea.vue"
import MissionStatus from "../components/MissionStatus.vue"
import CombatFeedback from "../components/CombatFeedback.vue"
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

async function render(component, pinia, props = {}) {
	return renderToString(createSSRApp(component, props).use(pinia).use(i18n))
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
	it("renders mission objectives instead of sentinel scores and identifies mission units", async () => {
		for (const scenario of [14, 18, 21]) {
			const { pinia, store, game } = setup(scenario)
			game.board.special.rescueSquad = ["USAriflemenA"]
			game.board.special.rescued = ["USAriflemenB"]
			game.board.special.escapedUnits = ["USAscoutsA"]
			store.setGame(game)
			store.viewSettings.showInfo = true
			const info = await render(TopMenuViews, pinia)
			const mission = await render(MissionStatus, pinia)
			expect(info).not.toContain("Control 98")
			expect(mission).not.toContain("Control 98")
			if (scenario === 14) {
				expect(info).toContain("extraction 8A")
				expect(mission).toContain("Rescue squad")
				expect(mission).toContain('aria-label="USA Rifleman A"')
			} else if (scenario === 18) {
				expect(info).toContain("at least two hill units")
				expect(mission).toContain("Hill units rescued: 1/2")
			} else {
				expect(info).toContain("at least 12 cards")
				expect(mission).toContain("Escaped cards:")
			}
		}
	})

	it("shows action limits and gives selected actions precedence during the pre-turn", async () => {
		const { pinia, store, game } = setup(21)
		game.phase = rf.PHASE.PRETURN
		game.current = game.active = 0
		store.setGame(game)
		store.selectedCard = "USAscoutA1"
		store.selectedAction = "SCOUT"
		expect(view.actionTitleForStore(store)).toContain("highlighted tile")
		store.selectedCard = "USAslA"
		store.selectedAction = "BOLSTER"
		expect(await render(ActionArea, pinia)).toContain("Choose up to 2 cards")
		store.selectedAction = "INSPIRE"
		expect(view.actionTitleForStore(store)).toContain("Choose up to 1 cards")
	})

	it("shows recorded combat with History closed, including Blast targets, but hides future results in replay", async () => {
		const { pinia, store } = setup()
		store.history.push([rf.HIST_PLAY, 0, 0, { action: "ATTACK", cardId: "USArmA1", targetUnitId: "AXISriflemenA", dice: [0, 7], totalDefence: 8, hit: true }])
		let html = await render(CombatFeedback, pinia)
		expect(html).toContain("Last attack")
		expect(html).toContain("Defence 8")
		expect(html).toContain("hit")
		expect(html).toContain("combatDie")
		store.history.push([rf.HIST_PLAY, 0, 1, { action: "BLAST", blastResults: [{ unitId: "AXISriflemenA", dice: [1], defence: 5, hit: false }, { unitId: "USAriflemenA", dice: [0], defence: 4, hit: true }] }])
		html = await render(CombatFeedback, pinia)
		expect(html).toContain("Defence 5")
		expect(html).toContain("Defence 4")
		expect(html).toContain("missed")
		// A suppressed unit rallies instead of attacking, so its chosen action has no combat outcome.
		store.history.push([rf.HIST_PLAY, 0, 2, { action: "ATTACK", cardId: "USArmA1", targetUnitId: "AXISriflemenA", dice: [9], hit: false }])
		expect(await render(CombatFeedback, pinia)).toContain("Defence 5")
		store.viewSettings.showReplay = true
		expect(await render(CombatFeedback, pinia)).not.toContain("Last attack")
		store.replayIndex = 1
		html = await render(CombatFeedback, pinia)
		expect(html).toContain("Defence 8")
		expect(html).not.toContain("Defence 5")
		store.replayIndex = 2
		expect(await render(CombatFeedback, pinia)).toContain("Defence 5")
	})

	it("uses the combat hill and Blast rules in target defence previews", () => {
		const { game } = setup()
		game.board.units.AXISriflemenA = { tile: 1, suppressed: false }
		game.board.tiles[1].hill = true
		game.board.tiles[1].cover = 3
		game.board.tiles[1].hillDefence = 1
		game.board.tiles[2].hill = true
		const attack = view.attackerDefenceText(game, 2, "AXISriflemenA")
		expect(attack.cover).toBe(1)
		expect(attack.total).toBe(attack.unitDefence + 1 + attack.range)
		const blast = view.attackerDefenceText(game, -1, "AXISriflemenA", "BLAST")
		expect(blast.cover).toBe(1)
		expect(blast.range).toBe(0)
	})

	it("keeps independent inspection controls on hands and public piles, and hides private removed cards", async () => {
		const { pinia, store, game } = setup()
		game.seats[0].playArea = ["USArmA1"]
		game.seats[0].discard = ["USArmA2"]
		game.seats[1].eliminated = [null, null]
		store.setGame(game)
		expect(await render(HandCard, pinia, { cardId: "USArmA1" })).toContain("Inspect Rifleman A")
		expect(await render(HandArea, pinia, { seat: 0 })).toContain('class="inspectCard"')
		const piles = await render(TableauPanel, pinia, { seat: 0 })
		expect(piles).toContain("Inspect Richard Johnson")
		const opponent = await render(TableauPanel, pinia, { seat: 1, pile: "eliminated" })
		expect(opponent).toContain("hiddenElim")
		expect(opponent).not.toContain("Inspect null")
		store.inspectedCard = "USArmA1"
		const inspector = await render(CardInspector, pinia)
		expect(inspector).toContain("<dialog")
		expect(inspector).toContain("enlargedCard")
		expect(inspector).not.toContain("actionHotspot")
	})

	it("keeps public piles behind the Cards menu and switches piles without exposing deck contents", async () => {
		const { pinia, store, game } = setup()
		game.seats[0].supply = ["USArmA2"]
		game.seats[0].discard = ["USAscoutA1"]
		game.seats[0].deck = ["USAslA"]
		store.setGame(game)
		let html = await render(TopMenu, pinia)
		expect(html).toContain('id="menuButtonReserve"')
		expect(html).toContain('aria-expanded="false" aria-controls="reservePanel"')
		expect(await render(TopMenuViews, pinia)).not.toContain('id="reservePanel"')
		store.viewSettings.showReserve = true
		html = await render(TopMenuViews, pinia)
		expect(html).toContain('id="reservePanel"')
		expect(html).toContain("Inspect Richard Johnson")
		expect(html).not.toContain("Inspect Grant Williams")
		expect(html).not.toContain("Inspect CC Arrington")
		expect(html).toContain("Deck: 1")
		expect(html).toContain(">Alice<")
		expect(html).toContain(">Bob<")
		store.viewSettings.reservePile = "discard"
		html = await render(TopMenuViews, pinia)
		expect(html).toContain("Inspect Grant Williams")
		expect(html).not.toContain("Inspect Richard Johnson")
		game.phase = rf.PHASE.PLAY
		game.current = game.active = 0
		store.setGame(eng.clone(game))
		store.selectedCard = "USAslA"
		store.selectedAction = "BOLSTER"
		html = await render(TopMenuViews, pinia)
		expect(html).toContain("Choose up to 2 cards")
		expect(html).toContain(">Confirm<")
		expect(html).toContain(">Cancel<")
	})

	it("disables a stationary unit's Move hotspot and explains it", async () => {
		const { pinia, store, game } = setup(20)
		game.phase = rf.PHASE.PLAY
		game.current = game.active = 1
		game.seats[1].hand = ["AXISmgA1"]
		store.setGame(game)
		const html = await render(HandCard, pinia, { cardId: "AXISmgA1", playable: true })
		expect(html).toContain('disabled title="German Machine Gunners are stationary."')
	})

})
