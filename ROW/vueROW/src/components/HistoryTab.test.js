import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import HistoryTab from "./HistoryTab.vue"
import i18n from "../i18n"
import { ActionType, Game, JavaRandom, defaultOptions } from "../js/ROWindex"
import { compactHistoryActionParams } from "../js/ROWfuncs"
import * as rf from "../js/ROWreference"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"

it("shows visual history rows with player, time, action and symbols", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.gameCreationTimestamp = 1700000000
	globalThis.window = { initData: { playerNames: ["One", "Two"] } }
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	store.setGame(game)
	store.viewSettings.showHistory = true
	store.history.splice(0, store.history.length,
		[rf.actionCode(ActionType.MOVE), 1, 0, [compactHistoryActionParams({ type: ActionType.MOVE, steps: ["F"], from: "E" })]],
		[rf.actionCode(ActionType.GAIN_2_DOLLARS), 0, 5],
		[rf.HIST_END_TURN, 0, 10],
	)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(HistoryTab).use(pinia).use(i18n))

	expect(html).toContain("Oldest first")
	expect(html).toContain("Welcome to Ranchers of the Old West")
	expect(html).toContain("historyWelcomePlayer")
	expect(html).toContain(">One<")
	expect(html).toContain(">Two<")
	expect(store.history).toHaveLength(3)
	// A turn is one row; END_TURN is no longer its own bar.
	expect(html).not.toContain("End turn")
	expect(html).toContain("Move your cattleman")
	expect(html.match(/historySegment/g)).toHaveLength(2)
	// Movement shows the departure building, the player's disc, an arrow and the destination.
	const fromBuilding = game.getTrail().getLocation("E").building.name.toLowerCase()
	const toBuilding = game.getTrail().getLocation("F").building.name.toLowerCase()
	expect(html).toContain(`/static/ROW/images/row/${fromBuilding}.jpg`)
	expect(html).toContain(`/static/ROW/images/row/${toBuilding}.jpg`)
	expect(html.match(/historyLocationImg/g)).toHaveLength(2)
	expect(html).toContain("historyDisc")
	expect(html).toContain("→")
	// Money is an icon plus a small count.
	expect(html).toContain("/static/ROW/images/row/icons/dollar.jpg")
	expect(html).not.toContain("steps")
	expect(html).toMatch(/\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}/)
	// Newest first by default.
	expect(html.indexOf("historySegment")).toBeLessThan(html.indexOf("Welcome to Ranchers of the Old West"))
	// The synthetic welcome bar is the oldest item and is not stored in history.
	expect(html.indexOf("Move your cattleman")).toBeLessThan(html.indexOf("Welcome to Ranchers of the Old West"))
	expect(html).not.toContain("entry3Div")
})

it("shows raw history entries under each entry for debug users", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "admin"
	personal.gameCreationTimestamp = 1700000000
	globalThis.window = { initData: { playerNames: ["One", "Two"] } }
	store.setGame(Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0)))
	store.viewSettings.showHistory = true
	const action = [rf.actionCode(ActionType.GAIN_2_DOLLARS), 0, 5, null, [2, 0]]
	const endTurn = [rf.HIST_END_TURN, 0, 2]
	store.history.splice(0, store.history.length, action, endTurn)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(HistoryTab).use(pinia).use(i18n))

	expect(html).toContain('class="entry3Div"')
	expect(html).toContain(JSON.stringify(action))
	expect(html).toContain(JSON.stringify(endTurn))
	expect(html).not.toContain("0: ")

	personal.name = "mihai_dev"
	const otherDebugUserHtml = await renderToString(createSSRApp(HistoryTab).use(pinia).use(i18n))
	expect(otherDebugUserHtml).not.toContain('class="entry3Div"')
})

it("shows certificate gains as the amount added and the new total", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().gameCreationTimestamp = 1700000000
	globalThis.window = { initData: { playerNames: ["One", "Two"] } }
	store.setGame(Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0)))
	store.viewSettings.showHistory = true
	store.history.splice(0, store.history.length, [rf.actionCode(ActionType.GAIN_1_CERTIFICATE), 0, 1, null, [0, 1, 2]])
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(HistoryTab).use(pinia).use(i18n))

	expect(html).toContain("certificate.jpg")
	expect(html).toContain("+1 (2)")
	expect(html).not.toContain('class="historyActionLabel">Gain 1 certificate')
})

it("shows sold cards and the transport-to-income breakdown for a Kansas City delivery", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().gameCreationTimestamp = 1700000000
	globalThis.window = { initData: { playerNames: ["One", "Two"] } }
	store.setGame(Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0)))
	store.viewSettings.showHistory = true
	const action = {
		type: ActionType.DELIVER_TO_CITY,
		city: "ALBUQUERQUE",
		certificates: 0,
		cattleCards: [{ type: "TEXAS_LONGHORN", value: 5, points: 9 }],
		soldValue: 5,
		transport: 2,
	}
	store.history.splice(0, store.history.length, [rf.actionCode(ActionType.DELIVER_TO_CITY), 0, 1, [compactHistoryActionParams(action)], [3, 0]])
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(HistoryTab).use(pinia).use(i18n))

	expect(html).toContain("saleCardWrap")
	expect(html).toContain("/static/ROW/images/row/cards/texas_longhorn.jpg")
	expect(html).toContain(">Sold<")
	expect(html).toContain("= 5$")
	expect(html).toContain("Transport −2$")
	expect(html).toContain("Income +3$")
	// The labelled Income replaces the raw dollar delta, never both.
	expect(html).not.toContain("+3$</span><span class=\"historyText historyGain\"")
})

it("adds a final-scores separator card to a finished game's history", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.gameCreationTimestamp = 1700000000
	globalThis.window = { initData: { playerNames: ["One", "Two"] } }
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	game.end()
	store.setGame(game)
	store.viewSettings.showHistory = true
	store.history.splice(0, store.history.length, [rf.HIST_END_TURN, 0, 4])
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(HistoryTab).use(pinia).use(i18n))

	expect(html).toContain("Welcome to Ranchers of the Old West")
	expect(html).toContain("Final scores")
	expect(html).toContain("historyBoundary")
	expect(html.match(/historyChip/g)).toHaveLength(2)
	expect(html.match(/class="historyWelcomePlayer"/g)).toHaveLength(2)
})

it("groups a player's turn into one row and keeps system events separate", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().gameCreationTimestamp = 1700000000
	globalThis.window = { initData: { playerNames: ["One", "Two"] } }
	store.setGame(Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0)))
	store.viewSettings.showHistory = true
	store.history.splice(0, store.history.length,
		[rf.actionCode(ActionType.GAIN_2_DOLLARS), 0, 1, null, [2, 0]],
		[rf.actionCode(ActionType.GAIN_2_DOLLARS), 0, 1],
		[rf.HIST_END_TURN, 0, 1],
		[rf.HIST_RESET_WHOLE_TURN, 1, 1],
	)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(HistoryTab).use(pinia).use(i18n))

	expect(html.match(/historySegment/g)).toHaveLength(2)
	expect(html).toContain("Reset whole turn")
	expect(html).toContain("+2$")
})

it("hides undone actions and shows who kicked whom", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().gameCreationTimestamp = 1700000000
	globalThis.window = { initData: { playerNames: ["One", "Two"] } }
	store.setGame(Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0)))
	store.viewSettings.showHistory = true
	store.history.splice(0, store.history.length,
		[rf.actionCode(ActionType.GAIN_2_DOLLARS), 0, 1],
		[rf.actionCode(ActionType.GAIN_1_DOLLAR), 0, 1],
		[rf.HIST_UNDO, 0, 1],
		[rf.HIST_END_TURN, 0, 1],
		[rf.HIST_KICKOUT, 1, 1, [0]],
	)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(HistoryTab).use(pinia).use(i18n))

	expect(html.match(/historySegment/g)).toHaveLength(1)
	expect(html).not.toContain("Undo")
	expect(html).toMatch(/historyPlayer[^>]*>One<.*historyChip[^>]*>Two</s)
})
