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
	expect(html).toContain("Start of game")
	expect(html).toContain("End turn")
	expect(html).toContain("Move your cattleman")
	expect(html).toContain("historyTurn")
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
	expect(html.indexOf("End turn")).toBeLessThan(html.indexOf("Move your cattleman"))
	// The synthetic start bar is the oldest item.
	expect(html.indexOf("Move your cattleman")).toBeLessThan(html.indexOf("Start of game"))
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

	expect(html).toContain("Start of game")
	expect(html).toContain("Final scores")
	expect(html).toContain("historyBoundary")
})
