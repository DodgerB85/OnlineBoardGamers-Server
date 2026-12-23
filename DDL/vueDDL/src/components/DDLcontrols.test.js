import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import ActionPanel from "./ActionPanel.vue"
import AuctionModal from "./AuctionModal.vue"
import HistoryTab from "./HistoryTab.vue"
import TradeModal from "./TradeModal.vue"
import i18n from "../i18n.js"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as model from "../js/DDLmodel.js"
import * as IO from "../backend/DDL_IO.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

vi.mock("../backend/DDL_IO.js", () => ({
	resign: vi.fn().mockResolvedValue(false),
	saveGame: vi.fn().mockResolvedValue(true),
	checkForLatestData: vi.fn(),
	getBids: vi.fn(),
	saveBid: vi.fn(),
}))

let pinia
beforeEach(() => {
	pinia = createPinia()
	setActivePinia(pinia)
	vi.clearAllMocks()
	globalThis.window = { initData: { bgStatsEnabled: 0 } }
	model.applyState(rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 42 }))
	const store = useModelStore()
	store.gameflow.phase = rf.PHASE_MAIN
	store.players.forEach((player) => { player.ship.node = "P8" })
	const personal = usePersonalStore()
	personal.pov = 0
	personal.trainingGame = false
	personal.gameCreationTimestamp = 1700000000
})

function render(component) {
	return renderToString(createSSRApp(component).use(pinia).use(i18n))
}

async function setup(component, beforeRender = () => {}) {
	let state
	const probe = { ...component, setup(props, context) {
		state = component.setup(props, context)
		beforeRender(state)
		return state
	} }
	const html = await render(probe)
	return { state, html }
}

describe("DDL action interfaces", () => {
	it("offers and requests several copies of the same good", async () => {
		const store = useModelStore()
		store.players[0].goods = [0, 0, 0]
		store.players[1].goods = [1, 1]
		store.context.selectedTradePlayer = 1
		store.viewSettings.showTrade = true
		const { state, html } = await setup(TradeModal)
		expect(html).toContain('type="number" min="0" max="3"')
		state.setQuantity(store.context.selectedGive, 0, "2", 3)
		state.setQuantity(store.context.selectedReceive, 1, "2", 2)
		expect(store.context.selectedGive).toEqual([0, 0])
		expect(store.context.selectedReceive).toEqual([1, 1])
		state.setQuantity(store.context.selectedGive, 0, "99", 3)
		expect(store.context.selectedGive).toEqual([0, 0, 0])
	})

	it("keeps inline resignation confirmation open after a failed request", async () => {
		const { state, html } = await setup(ActionPanel, (state) => { state.resignPending.value = true })
		expect(html).toContain(i18n.global.t("resign.unbalance"))
		expect(html).not.toContain(i18n.global.t("action.takeAction"))
		await state.confirmResignation()
		expect(IO.resign).toHaveBeenCalledOnce()
		expect(state.resignPending.value).toBe(true)
		IO.resign.mockResolvedValueOnce(true)
		await state.confirmResignation()
		expect(state.resignPending.value).toBe(false)
	})

	it("offers occupied gear slots and only the next empty slot", async () => {
		const store = useModelStore()
		store.players[0].gear = ["cargo", "builder", "navigator", null, null, null, null, null]
		store.gameflow.turnType = rf.TURN_ACTION
		store.context.action = rf.ACT_TRADE
		const planet = rules.planetState(store, 8)
		planet.site = { kind: "spaceyard", tileId: 0, built: true }
		const html = await render(ActionPanel)
		for (const slot of [1, 2, 3, 4]) expect(html).toContain(`${slot} — `)
		for (const slot of [5, 6, 7, 8]) expect(html).not.toContain(`${slot} — `)
	})

	it("lets the winning bidder choose any open playing position", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_SETUP
		rules.resolveAuction(store, { 0: 3, 1: 2, 2: 1 }, [0, 1, 2])
		const html = await render(AuctionModal)
		expect(html.match(/class="actionsLineButton"/g)).toHaveLength(3)
		expect(html).toContain(i18n.global.t("auction.position", { position: 3 }))
		usePersonalStore().pov = 1
		expect(await render(AuctionModal)).not.toContain('class="actionsLineButton"')
	})

	it("shows construction, delivery, auction and total score separately", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_GAME_OVER
		store.gameflow.finalPositions = [[0], [1, 2]]
		store.players[0].score = 35
		store.players[0].auctionBid = 2
		store.history = [[rf.HIST_BUILD, 0, 1, ["factory", 0, 25]], [rf.HIST_TRADE, 0, 1, ["consumer", 10]]]
		const html = await render(ActionPanel)
		expect(html).toMatch(/Construction<\/dt><dd[^>]*>25<\/dd>/)
		expect(html).toMatch(/Deliveries<\/dt><dd[^>]*>10<\/dd>/)
		expect(html).toContain("−2")
		expect(html).toMatch(/<b[^>]*>33<\/b>/)
	})

	it("renders compact history with art, timestamps, order switch and one synthetic welcome", async () => {
		const store = useModelStore()
		store.viewSettings.showHistory = true
		store.history = [[rf.HIST_NEW_GAME, -1, 0], [rf.HIST_TRADE, 0, 60, ["mine", 0]]]
		const html = await render(HistoryTab)
		expect(html).toContain('role="switch"')
		expect(html).toContain('alt="Yellow Duck"')
		expect(html).toContain('<time class="timestamp"')
		expect(html.match(/class="welcomeCard"/g)).toHaveLength(1)
		expect(store.history).toHaveLength(2)
	})
})
