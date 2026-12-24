import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import ActionPanel from "./ActionPanel.vue"
import AuctionModal from "./AuctionModal.vue"
import HistoryTab from "./HistoryTab.vue"
import TradeModal from "./TradeModal.vue"
import DiscardModal from "./DiscardModal.vue"
import PlayerTable from "./PlayerTable.vue"
import ShipPanel from "./ShipPanel.vue"
import * as view from "../js/DDLview.js"
import i18n from "../i18n.js"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as model from "../js/DDLmodel.js"
import * as controller from "../js/DDLcontroller.js"
import * as IO from "../backend/DDL_IO.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

vi.mock("../backend/DDL_IO.js", () => ({
	resign: vi.fn().mockResolvedValue(false),
	saveGame: vi.fn().mockResolvedValue(true),
	checkForLatestData: vi.fn(),
	getBids: vi.fn(),
	saveBid: vi.fn(),
	kickout: vi.fn().mockResolvedValue({}),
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

function actionRow(type, fields = {}, actor = 0, time = 0) {
	const params = model.actionHistoryParams({ type, ...fields })
	return params ? [rf.actionCode(type), actor, time, params] : [rf.actionCode(type), actor, time]
}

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

	it("offers occupied gear slots and the next empty slot in the spaceyard panel", async () => {
		const store = useModelStore()
		store.players[0].gear = ["cargo", "builder", "navigator", null, null, null, null, null]
		store.gameflow.turnType = rf.TURN_ACTION
		store.context.action = rf.ACT_TRADE
		store.context.panel = { type: "buyGear", planetId: 8 }
		const planet = rules.planetState(store, 8)
		planet.site = { kind: "spaceyard", tileId: 0, built: true }
		const html = await render(ActionPanel)
		expect(html).toContain(view.actionInstruction(store))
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

	it("leaves the game-over overview to the shared panel and keeps the action panel minimal", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_GAME_OVER
		store.gameflow.endReason = "actionTrack"
		store.gameflow.finalPositions = [[0], [1, 2]]
		store.players[0].score = 35
		store.players[0].auctionBid = 2
		store.history = [actionRow(rf.ActionType.BUILD_FACTORY, { factory: 0, points: 25 }, 0, 1), actionRow(rf.ActionType.TRADE_CONSUMER, { points: 10 }, 0, 1)]
		const html = await render(ActionPanel)
		expect(html).not.toContain("Construction")
		expect(html).not.toContain("Deliveries")
		expect(html).not.toContain(i18n.global.t("action.takeAction"))
		expect(view.actionInstruction(store)).toBe(i18n.global.t("action.reasonActionTrack"))
	})

	it("shows one instruction and removes the old Move/Build/Trade mode buttons", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.players[0].energy = [1, 1, 1]
		store.players[0].ship.node = "P8"
		const html = await render(ActionPanel)
		expect(html).toContain(view.actionInstruction(store))
		expect(html).not.toMatch(/<button[^>]*>\s*Move\s*<\/button>/)
		expect(html).not.toMatch(/<button[^>]*>\s*Build\s*<\/button>/)
		expect(html).not.toMatch(/<button[^>]*>\s*Trade\s*<\/button>/)
		expect(html).not.toContain("placeFreeHighway")
	})

	it("asks the build question in the clicked panel and names the no-factory-slot rule for starting planets", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.players[0].ship.node = "P8"
		store.context.action = rf.ACT_BUILD
		store.context.panel = { type: "buildFactory", planetId: 8 }
		const html = await render(ActionPanel)
		expect(html).toContain(i18n.global.t("errors.noFactorySlot"))
		expect(html).not.toContain(i18n.global.t("action.noFactories"))
		expect(view.actionInstruction(store)).toBe(i18n.global.t("action.instructionBuild", { planet: "Tsukuyomi" }))
	})

	it("draws choose-turn energy choices with marker art and full gain names", async () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_CHOOSE
		store.players[0].gear[0] = "navigator"
		const html = await render(ActionPanel)
		expect(html).toContain("/static/DDL/images/energy-movement.webp")
		expect(html).toContain("/static/DDL/images/energy-build.webp")
		expect(html).toContain("/static/DDL/images/energy-trade.webp")
		expect(html).toContain(i18n.global.t("energy.collect", { colour: i18n.global.t("energy.movement") }))
		expect(html).toMatch(/2<!--[^>]*--> or 2? ?Movement|2 Movement/)
		expect(html).toContain(i18n.global.t("action.takeAction"))
	})

	it("gates kickout confirmation on the vote threshold and solo vote age", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.trainingGame = false
		personal.pov = 0
		personal.kickoutRequired = 2
		store.gameflow.turnOrder = [1, 0, 2]
		store.gameflow.phase = rf.PHASE_MAIN
		store.kickoutVoteThreshold = 1
		let html = await render(ActionPanel)
		expect(html).toContain(i18n.global.t("action.confirmKickout"))
		expect(html).toContain(i18n.global.t("action.keepInGame", { name: "B" }))
		expect(html).toContain(i18n.global.t("action.notNow"))
		expect(html).not.toContain(i18n.global.t("action.skipTimedOut"))

		store.kickoutVoteThreshold = 5
		store.kickoutVotesData = {}
		html = await render(ActionPanel)
		expect(html).toContain(i18n.global.t("action.voteKickout", { player: "B" }))
		expect(html).not.toContain(`>${i18n.global.t("action.confirmKickout")}<`)
		expect(html).toContain("0 of 5")

		store.kickoutVotesData = { A: ["B", Date.now()] }
		html = await render(ActionPanel)
		expect(html).toContain(i18n.global.t("messages.kickoutVote"))
		expect(html).not.toContain(i18n.global.t("action.voteKickout", { player: "B" }))

		store.kickoutVotesData = { A: ["B", Date.now() - 3 * 24 * 60 * 60 * 1000] }
		html = await render(ActionPanel)
		expect(html).toContain(i18n.global.t("action.confirmKickout"))
	})

	it("shows the flexi-time timer during the flexi kickout window", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.trainingGame = false
		personal.pov = 0
		personal.kickoutRequired = 1
		personal.kickoutFlexiData = [["B", 3600]]
		personal.secondsToNextKickout = 120
		store.gameflow.turnOrder = [1, 0, 2]
		store.gameflow.phase = rf.PHASE_MAIN
		const html = await render(ActionPanel)
		expect(html).toContain(i18n.global.t("action.remainingFlexiTime"))
		expect(html).toContain("23:02:00")
		expect(html).not.toContain(i18n.global.t("action.confirmKickout"))
	})

	it("shows replay mode instead of waiting for a player", async () => {
		const store = useModelStore()
		store.viewSettings.showReplay = true
		const html = await render(ActionPanel)
		expect(html).toContain(i18n.global.t("history.replayMode"))
		expect(html).not.toContain(i18n.global.t("action.waitingFor", { player: "A" }))
	})

	it("renders a discard dialog with modal semantics and disabled Done until legal", async () => {
		const store = useModelStore()
		store.players[0].gear = [null, null, null, null, null, null, null, null]
		store.players[0].goods = [0, 1]
		store.viewSettings.showDiscardCargo = true
		const { html } = await setup(DiscardModal)
		expect(html).toContain('role="dialog"')
		expect(html).toContain('aria-modal="true"')
		expect(html).toContain(i18n.global.t("discard.cargoTitle"))
		expect(html).toContain('title="Discard Yellow Duck"')
		expect(html).toMatch(/<button[^>]*disabled[^>]*>Done<\/button>/)
	})

	it("keeps the discard dialog open until both limits are legal and then resumes the action", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 0
		store.players[0].gear = [null, null, null, null, null, null, null, null]
		store.players[0].energy = [4, 1, 0]
		store.players[0].goods = [0, 1]
		expect(await controller.endActionTurn()).toBe(false)
		expect(store.viewSettings.showDiscardEnergy).toBe(true)
		expect(personal.pendingAction).toEqual({ type: "endActionTurn" })
		const { state, html } = await setup(DiscardModal)
		expect(html).toContain(i18n.global.t("discard.energyTitle"))
		await state.done()
		expect(store.viewSettings.showDiscardEnergy).toBe(true)
		expect(store.gameflow.turn).toBe(1)

		await controller.discardEnergy(rf.YELLOW_ENERGY)
		await state.done()
		expect(store.viewSettings.showDiscardEnergy).toBe(false)
		expect(store.viewSettings.showDiscardCargo).toBe(true)
		expect(store.gameflow.turn).toBe(1)

		await controller.discardCargo(1)
		await state.done()
		expect(store.viewSettings.showDiscardCargo).toBe(false)
		expect(store.gameflow.turn).toBe(2)
		expect(store.gameflow.turnOrder).toEqual([1, 2, 0])
		expect(personal.pendingAction).toBe(null)
	})

	it("shows off-turn trade offers with goods icons", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.trainingGame = false
		personal.pov = 0
		store.gameflow.turnOrder = [1, 0, 2]
		store.board.trades = [{ id: 1, from: 1, to: 0, give: [0], receive: [1], status: "pending" }]
		store.players[1].ship.node = "P8"
		store.players[0].ship.node = "P8"
		const html = await render(ActionPanel)
		expect(html).toContain(i18n.global.t("action.tradeOffersForYou"))
		expect(html).toContain("/static/DDL/images/duck.png")
		expect(html).toContain("/static/DDL/images/beads.png")
	})

	it("renders compact history with art, timestamps, order switch and one synthetic welcome", async () => {
		const store = useModelStore()
		store.viewSettings.showHistory = true
		store.history = [[rf.HIST_NEW_GAME, -1, 0], actionRow(rf.ActionType.TRADE_MINE, { good: 0 }, 0, 60)]
		const html = await render(HistoryTab)
		expect(html).toContain('role="switch"')
		expect(html).toContain('alt="Yellow Duck"')
		expect(html).toContain('<time class="timestamp"')
		expect(html.match(/class="welcomeCard"/g)).toHaveLength(1)
		expect(store.history).toHaveLength(2)
	})
})

describe("view helpers and component art", () => {
	it("keeps actionTitle in sync with the active panel and gives one instruction per decision", () => {
		const store = useModelStore()
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.movement = { remaining: 4, active: true }
		store.context.action = rf.ACT_BUILD
		expect(view.actionTitle(store)).toBe(i18n.global.t("action.build"))
		expect(view.actionInstruction(store)).toBe(i18n.global.t("action.instructionBuild", { planet: "Tsukuyomi" }))
		store.context.action = rf.ACT_PLACE_HIGHWAYS
		store.context.highwayCostsEnergy = true
		expect(view.actionTitle(store)).toBe(i18n.global.t("action.buildHighway"))
		expect(view.actionInstruction(store)).toBe(i18n.global.t("action.instructionPlaceHighwayPaid"))
		store.context.highwayCostsEnergy = false
		store.gameflow.freeHighwaysLeft = 2
		expect(view.actionInstruction(store)).toBe(i18n.global.t("action.instructionPlaceHighways", { count: 2 }))
		store.context.action = rf.ACT_NONE
		store.gameflow.freeHighwaysLeft = 0
		store.gameflow.pendingExplore = { player: 0, planetId: 8 }
		expect(view.actionInstruction(store)).toBe(i18n.global.t("action.instructionExplore", { planet: "Tsukuyomi" }))
		store.gameflow.pendingExplore = null
		store.gameflow.movement = { remaining: 3, active: true }
		expect(view.actionInstruction(store)).toBe(i18n.global.t("action.instructionMove", { steps: 3 }))
		store.viewSettings.showReplay = true
		expect(view.actionInstruction(store)).toBe(i18n.global.t("history.replayMode"))
	})

	it("returns extracted art helpers, box art and flexi-time text", () => {
		expect(view.gearImage("navigator")).toBe("/static/DDL/images/gear-navigator.webp")
		expect(view.energyImage(rf.BLUE_ENERGY)).toBe("/static/DDL/images/energy-trade.webp")
		expect(view.pointsImage()).toBe("/static/DDL/images/points.webp")
		expect(view.privilegeImage()).toBe("/static/DDL/images/privilege.webp")
		expect(view.pathwayImage("in")).toBe("/static/DDL/images/pathway-in.webp")
		expect(view.pathwayImage("out")).toBe("/static/DDL/images/pathway-out.webp")
		expect(view.getImage("box")).toBe("/static/DDL/images/ddl_box.jpg")
		const personal = usePersonalStore()
		personal.kickoutFlexiData = [["A", 3600]]
		personal.secondsToNextKickout = 120
		expect(view.getFlexiSecondsToNextKickout()).toBe(24 * 3600 - 3600 + 120)
		expect(view.getFlexiKickoutTimerText()).toBe("23:02:00")
		personal.secondsToNextKickout = -999999
		expect(view.getFlexiSecondsToNextKickout()).toBe(0)
		expect(view.getFlexiKickoutTimerText()).toBe("0:00:00")
	})

	it("renders player state with marker, cargo, privilege and gear icons instead of emoji stats", async () => {
		const store = useModelStore()
		store.players[0].energy = [2, 1, 0]
		store.players[0].goods = [0, 0]
		store.players[0].gear = ["navigator", "builder", "cargo", null, null, null, null, null]
		store.players[0].collectQueue = [rf.RED_ENERGY]
		const html = await render(PlayerTable)
		expect(html).not.toContain("⚡")
		expect(html).not.toContain("📦")
		expect(html).not.toContain("🕒")
		expect(html).not.toContain("🔵")
		expect(html).toContain("/static/DDL/images/energy-movement.webp")
		expect(html).toContain("/static/DDL/images/privilege.webp")
		expect(html).toContain("/static/DDL/images/gear-navigator.webp")
		expect(html).toContain("/static/DDL/images/duck.png")
	})

	it("renders the ship panel with gear/energy art and readable fallback names", async () => {
		const store = useModelStore()
		store.players[0].gear = ["navigator", "builder", "cargo", null, null, null, null, null]
		store.players[0].energy = [2, 1, 0]
		store.players[0].goods = [0]
		const html = await render(ShipPanel)
		expect(html).toContain("/static/DDL/images/gear-navigator.webp")
		expect(html).toContain("Navigator")
		expect(html).toContain("/static/DDL/images/privilege.webp")
		expect(html).toContain("/static/DDL/images/energy-movement.webp")
		expect(html).toContain("Yellow Duck")
	})
})
