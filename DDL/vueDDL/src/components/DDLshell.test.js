import { beforeEach, describe, expect, it, vi } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createI18n } from "vue-i18n"
import { createPinia, setActivePinia } from "pinia"
import TopMenu from "./TopMenu.vue"
import TopMenuViews from "./TopMenuViews.vue"
import GameOverPanel from "./GameOverPanel.vue"
import HistoryTab from "./HistoryTab.vue"
import ReplayArea from "./ReplayArea.vue"
import AuctionModal from "./AuctionModal.vue"
import TradeModal from "./TradeModal.vue"
import GearPickerModal from "./GearPickerModal.vue"
import GameMessages from "./GameMessages.vue"
import FooterBar from "./FooterBar.vue"
import ReferencePanel from "./ReferencePanel.vue"
import i18n from "../i18n.js"
import en from "../locales/en.js"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as model from "../js/DDLmodel.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

vi.mock("../backend/DDL_IO.js", () => ({
	resign: vi.fn().mockResolvedValue(false),
	saveGame: vi.fn().mockResolvedValue(true),
	checkForLatestData: vi.fn(),
	getBids: vi.fn().mockResolvedValue({ ready: false }),
	saveBid: vi.fn(),
	openAuctionTiebreak: vi.fn(),
	submitAuctionBid: vi.fn(),
	loadRewind: vi.fn().mockResolvedValue(true),
	sendChatMessage: vi.fn().mockResolvedValue(true),
	saveNotes: vi.fn().mockResolvedValue(true),
	castVote: vi.fn().mockResolvedValue(true),
	kickout: vi.fn().mockResolvedValue(true),
	copyGameToNewPracticeGame: vi.fn().mockResolvedValue(null),
}))

vi.mock("../backend/DDLwebsocket.js", () => ({ StartWebSocket: vi.fn(), broadcastGameUpdate: vi.fn(), broadcastChatUpdate: vi.fn(), refreshPendingGameUpdate: vi.fn() }))

let pinia
beforeEach(() => {
	pinia = createPinia()
	setActivePinia(pinia)
	vi.clearAllMocks()
	globalThis.window = { initData: { bgStatsEnabled: 0 }, location: { origin: "https://example.test" } }
	model.applyState(rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 42 }))
	const store = useModelStore()
	store.gameflow.phase = rf.PHASE_MAIN
	store.players.forEach((player) => { player.ship.node = "P8" })
	store.gameflow.turnOrder = [0, 1, 2]
	const personal = usePersonalStore()
	personal.pov = 0
	personal.name = "A"
	personal.trainingGame = false
	personal.trainingOwner = false
	personal.gameCreationTimestamp = 1700000000
	personal.gameID = 42
})

function actionRow(type, fields = {}, actor = 0, time = 0) {
	const params = model.actionHistoryParams({ type, ...fields })
	return params ? [rf.actionCode(type), actor, time, params] : [rf.actionCode(type), actor, time]
}

function render(component, i18nInstance = i18n) {
	return renderToString(createSSRApp(component).use(pinia).use(i18nInstance))
}

async function setup(component, beforeRender = () => {}) {
	let state
	const probe = {
		...component,
		setup(props, context) {
			state = component.setup(props, context)
			beforeRender(state)
			return state
		},
	}
	const html = await render(probe)
	return { state, html }
}

describe("DDL shell top menu", () => {
	it("renders real anchor links and shows a logged-in viewer name once", async () => {
		window.initData.nextURL = "/next/"
		const store = useModelStore()
		const personal = usePersonalStore()
		store.players[0].name = "user1"
		store.players[0].displayName = "user1"
		personal.name = "user1"
		personal.pov = 0
		const html = await render(TopMenu)
		expect(html).toMatch(/<a href="\/" class="topMenuItem"/)
		expect(html).toContain('href="/DDL/help/"')
		expect(html).toContain('href="/next/"')
		expect(html).toContain("user1")
		expect(html).not.toContain("user1 (user1)")
		expect(html).toContain('id="WSstatus"')
		expect(html).not.toContain(">Spectator<")

		store.players[0].name = "seatAlias"
		expect(await render(TopMenu)).toContain("user1 (seatAlias)")
	})

	it("shows a named logged-in spectator with the connection dot, while anonymous viewers see Spectator", async () => {
		const personal = usePersonalStore()
		personal.name = "user2"
		personal.pov = -9
		const spectatorHtml = await render(TopMenu)
		expect(spectatorHtml).toContain("user2")
		expect(spectatorHtml).toContain('id="WSstatus"')
		expect(spectatorHtml).not.toContain("Spectator")

		personal.name = "NAME"
		personal.pov = -99
		const anonymousHtml = await render(TopMenu)
		expect(anonymousHtml).toContain(i18n.global.t("topMenu.spectator"))
		expect(anonymousHtml).not.toContain('id="WSstatus"')
	})

	it("renders the flexi timer title and blinking state from the shared view helper", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.name = "A"
		personal.pov = 0
		personal.kickoutRequired = 1
		personal.secondsToNextKickout = 30
		personal.kickoutFlexiData = [["A", 24 * 60 * 60 - 10]]
		store.gameflow.turnOrder = [0, 1, 2]
		const html = await render(TopMenu)
		expect(html).toContain(i18n.global.t("topMenu.remainingFlexiTime"))
		expect(html).toContain("kickoutTimerBlink")
		expect(html).toContain("0:00:40")
	})

	it("shows rewind to seated, practice and superuser viewers of active games only", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.name = "A"
		personal.pov = 0
		expect(await render(TopMenu)).toContain(i18n.global.t("topMenu.rewind"))

		personal.trainingGame = true
		expect(await render(TopMenu)).toContain(i18n.global.t("topMenu.rewind"))

		personal.trainingGame = false
		personal.name = "user2"
		personal.pov = -9
		expect(await render(TopMenu)).not.toContain(i18n.global.t("topMenu.rewind"))

		personal.name = rf.SUPER_USERS[0]
		expect(await render(TopMenu)).toContain(i18n.global.t("topMenu.rewind"))

		personal.name = "A"
		personal.pov = 0
		store.gameflow.phase = rf.PHASE_GAME_OVER
		expect(await render(TopMenu)).not.toContain(i18n.global.t("topMenu.rewind"))
	})

	it("keeps menu panels mutually exclusive and marks notes/chat indicators", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		const { state, html } = await setup(TopMenu, () => {
			personal.notes = "Private note"
			personal.chatNotification = true
		})
		expect(html).toContain("hasNotes")
		expect(html).toContain("hasChat")
		store.viewSettings.showNotes = true
		state.toggleChat()
		expect(store.viewSettings.showChat).toBe(true)
		expect(store.viewSettings.showNotes).toBe(false)
		expect(personal.chatNotification).toBe(false)
		state.toggleInfo()
		expect(store.viewSettings.showInfo).toBe(true)
		expect(store.viewSettings.showChat).toBe(false)
		state.toggleHistory()
		expect(store.viewSettings.showHistory).toBe(true)
		expect(store.viewSettings.showInfo).toBe(false)
	})

	it("renders the game name as text, not raw HTML", async () => {
		const store = useModelStore()
		store.gameName = '<img src=x onerror="alert(1)">'
		const html = await render(TopMenu)
		expect(html).not.toContain("<img src=x")
		expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;")
	})
})

describe("DDL utility panels", () => {
	it("renders the localized WelcomeBot at creation time once, after the composer", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.viewSettings.showChat = true
		store.chatData = []
		const html = await render(TopMenuViews)
		const welcome = i18n.global.t("topMenuViews.chat.welcomeBot")
		expect(html.split(welcome).length - 1).toBe(1)
		expect(html.indexOf("<textarea")).toBeLessThan(html.indexOf('id="messageList"'))
		expect(html).toContain(new Date(personal.gameCreationTimestamp * 1000).toLocaleString())
		expect(html).toContain('class="panelClose"')

		store.chatData = [["WelcomeBot", personal.gameCreationTimestamp, "Persisted welcome"]]
		const persisted = await render(TopMenuViews)
		expect(persisted).not.toContain(welcome)
		expect(persisted).toContain("Persisted welcome")
	})

	it("renders the pinned rewind panel with hidden-info caution, a real button and PvP votes", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.pov = 0
		personal.trainingGame = false
		store.viewSettings.showRewindPanel = true
		const html = await render(TopMenuViews)
		expect(html).toContain('role="dialog"')
		expect(html).toContain('id="rewindPanel"')
		expect(html).toContain('<button type="button" class="topMenuItem"')
		expect(html).toContain(i18n.global.t("topMenuViews.rewind.hiddenInfo"))
		expect(html.indexOf("<hr")).toBeGreaterThan(-1)
		expect(html.indexOf("<hr")).toBeLessThan(html.indexOf(i18n.global.t("topMenuViews.rewind.statsIntro")))

		personal.trainingGame = true
		const practiceHtml = await render(TopMenuViews)
		expect(practiceHtml).not.toContain("<hr")
		expect(practiceHtml).not.toContain(i18n.global.t("topMenuViews.rewind.statsIntro"))
	})

	it("renders fixed notes and info panels with close controls", async () => {
		const store = useModelStore()
		store.viewSettings.showNotes = true
		const notesHtml = await render(TopMenuViews)
		expect(notesHtml).toContain('id="notesBox"')
		expect(notesHtml).toContain("utilityPanel")
		expect(notesHtml).toContain('class="panelClose"')

		store.viewSettings.showNotes = false
		store.viewSettings.showInfo = true
		const infoHtml = await render(TopMenuViews)
		expect(infoHtml).toContain('id="info"')
		expect(infoHtml).toContain(i18n.global.t("reference.goodsTitle"))
		expect(infoHtml).toContain('class="panelClose"')
	})
})

describe("DDL game over overview", () => {
	it("shows the winner, congratulations, breakdown and rematch link", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.pov = 0
		personal.gameID = 77
		store.gameflow.phase = rf.PHASE_GAME_OVER
		store.gameflow.finalPositions = [[0], [1, 2]]
		store.players[0].score = 35
		store.players[0].auctionBid = 2
		store.players[1].score = 10
		store.players[2].score = 5
		store.history = [actionRow(rf.ActionType.BUILD_FACTORY, { factory: 0, points: 25 }, 0, 1), actionRow(rf.ActionType.TRADE_CONSUMER, { points: 10 }, 0, 1)]
		const html = await render(GameOverPanel)
		expect(html).toContain(i18n.global.t("action.reasonDefault"))
		expect(html).toContain("Winner: A")
		expect(html).toContain(i18n.global.t("action.congratulations"))
		expect(html).toMatch(/Construction<\/dt><dd[^>]*>25<\/dd>/)
		expect(html).toMatch(/Deliveries<\/dt><dd[^>]*>10<\/dd>/)
		expect(html).toContain("−2")
		expect(html).toMatch(/<b[^>]*class="totalValue"[^>]*>33<\/b>/)
		expect(html).toContain('href="/createDDLpage/77/"')
		expect(html).toContain(i18n.global.t("action.rematch"))
	})

	it("localizes end reasons and excludes missing seats from winners while marking them (L)", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.pov = 0
		store.gameflow.phase = rf.PHASE_GAME_OVER
		store.players[1].missing = true
		store.players[1].displayName = rf.BOT_NAME
		store.players.splice(0, store.players.length,
			{ ...store.players[0], name: "A", displayName: "A", score: 10 },
			{ ...store.players[1], name: "B", displayName: rf.BOT_NAME, missing: true, score: 20 },
			{ ...store.players[2], name: "C", displayName: "C", score: 5 },
		)
		store.gameflow.finalPositions = [[0], [1], [2]]
		store.gameflow.endReason = "admin"
		const adminHtml = await render(GameOverPanel)
		expect(adminHtml).toContain(i18n.global.t("action.reasonAdmin"))
		expect(adminHtml).toContain("Winner: A")
		expect(adminHtml).toContain("B (L)")

		store.gameflow.endReason = "notEnoughPlayers"
		expect(await render(GameOverPanel)).toContain(i18n.global.t("action.reasonNotEnoughPlayers"))

		store.gameflow.endReason = "resign"
		store.gameflow.endReasonName = "B"
		expect(await render(GameOverPanel)).toContain("B resigned.")
	})

	it("shows BG Stats controls only for eligible finished-game participants", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.name = "A"
		personal.pov = 0
		store.gameflow.phase = rf.PHASE_GAME_OVER
		window.initData = { bgStatsEnabled: 1, playerNames: ["A", "B", "C"], name: "A" }
		window.OBGBgStats = { buildUrl: vi.fn().mockReturnValue("https://example.test/bg") }
		const html = await render(GameOverPanel)
		expect(html).toContain("https://example.test/bg")
		expect(html).toContain(i18n.global.t("action.bgStatsCopy"))
		expect(html).toContain(i18n.global.t("action.bgStatsQr"))

		personal.name = "outsider"
		const outsiderHtml = await render(GameOverPanel)
		expect(outsiderHtml).not.toContain("https://example.test/bg")
	})
})

describe("DDL history and replay", () => {
	it("shows queue events, admin rows and the final scores card in history", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.viewSettings.showHistory = true
		personal.pov = 1
		store.players[0].name = "A"
		store.players[0].displayName = "A"
		store.players[0].score = 12
		store.players[1].name = "B"
		store.players[1].displayName = "B"
		store.players[1].score = 20
		store.players[2].name = "C"
		store.players[2].displayName = rf.BOT_NAME
		store.players[2].missing = true
		store.players[2].score = 3
		store.gameflow.phase = rf.PHASE_GAME_OVER
		store.gameflow.finalPositions = [[1], [0], [2]]
		store.history = [
			[rf.HIST_NEW_GAME, -1, 0],
			actionRow(rf.ActionType.QUEUE_CLEAR, {}, 0, 10),
			[rf.HIST_MISSING, -1, 10, [[2], rf.MISSING_REASON_VALUES.indexOf("kickout"), 0]],
		]
		const html = await render(HistoryTab)
		expect(html).toContain(i18n.global.t("history.queue"))
		expect(html).toContain(i18n.global.t("history.kickout"))
		expect(html).toContain(i18n.global.t("history.admin"))
		expect(html).toContain("C (L)")
		expect(html).toContain(i18n.global.t("history.finalScores"))
		expect(html).toContain("finalScoresCard")
	})

	it("shows the live position label and last action at the final replay frame", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.viewSettings.showReplay = true
		store.history = [
			[rf.HIST_NEW_GAME, -1, 0],
			actionRow(rf.ActionType.TRADE_MINE, { good: 0 }, 0, 60),
		]
		store.replayData = [{}, {}, {}]
		store.replayStep = 2
		personal.pov = -1
		personal.gameID = 42
		const html = await render(ReplayArea)
		expect(html).toContain(i18n.global.t("replay.livePosition"))
		expect(html).toContain('alt="Yellow Duck"')
		expect(html).toContain(i18n.global.t("replay.exit"))
		expect(html).toContain(i18n.global.t("replay.copyUrl"))
	})
})

describe("DDL modals, messages, footer and reference", () => {
	it("gives auction and gear dialogs labelled modal semantics", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		personal.trainingGame = true
		store.gameflow.phase = rf.PHASE_SETUP
		rules.resolveAuction(store, { 0: 3, 1: 2, 2: 1 }, [0, 1, 2])
		store.viewSettings.showGearPicker = true
		store.gameflow.setup.stage = rf.TURN_SETUP_GEAR
		const gearHtml = await render(GearPickerModal)
		expect(gearHtml).toContain('role="dialog"')
		expect(gearHtml).toContain('aria-modal="true"')
		expect(gearHtml).toContain('aria-labelledby="gearPickerTitle"')
		expect(gearHtml).toContain("/static/DDL/images/gear-cargo.webp")
		expect(gearHtml).toContain(rf.gearName("cargo"))
		expect(gearHtml).toContain(i18n.global.t("gearPicker.slotsAria"))
		expect(gearHtml).toContain("gearSlot")

		store.gameflow.setup.stage = rf.TURN_SETUP_POSITION
		const auctionHtml = await render(AuctionModal)
		expect(auctionHtml).toContain('role="dialog"')
		expect(auctionHtml).toContain('aria-modal="true"')
		expect(auctionHtml).toContain('aria-labelledby="auctionTitle"')
		expect(auctionHtml).toContain(i18n.global.t("auction.positionOrderHint"))
	})

	it("shows the trade target without a duplicate target select and keeps quantity inputs", async () => {
		const store = useModelStore()
		store.players[0].goods = [0, 0, 0]
		store.players[1].goods = [1, 1]
		store.context.selectedTradePlayer = 1
		store.viewSettings.showTrade = true
		const html = await render(TradeModal)
		expect(html).toContain('role="dialog"')
		expect(html).toContain('aria-modal="true"')
		expect(html).not.toContain("<select")
		expect(html).toContain(i18n.global.t("trade.tradingWith", { player: "B" }))
		expect(html).toContain('type="number" min="0" max="3"')
		expect(html).toContain(i18n.global.t("trade.sendOffer"))
		expect(html).toContain(i18n.global.t("common.cancel"))
	})

	it("moves messages below the banner, escapes HTML and localizes the close button", async () => {
		const store = useModelStore()
		store.gameMessages.successText = '<b>x</b>'
		const html = await render(GameMessages)
		expect(html).toContain("&lt;b&gt;x&lt;/b&gt;")
		expect(html).not.toContain("<b>x</b>")
		expect(html).toContain('aria-label="' + i18n.global.t("common.close") + '"')
		expect(html).toContain("top:96px")
	})

	it("renders the footer box art and linked credits", async () => {
		const html = await render(FooterBar)
		expect(html).toContain('class="cover"')
		expect(html).toContain("/static/DDL/images/ddl_box.jpg")
		expect(html).toContain('href="https://www.splottershop.com/"')
		expect(html).toContain('href="http://game-icons.net"')
		expect(html).not.toContain("{publisher}")
		expect(html).not.toContain("{icons}")
	})

	it("uses locale keys for reference placeholders", async () => {
		const custom = createI18n({
			legacy: false,
			locale: "en",
			fallbackLocale: "en",
			messages: {
				en: {
					...en,
					reference: {
						...en.reference,
						mineSource: "MINE_TEST",
						pointsShort: "{points} VP_TEST",
						none: "NONE_TEST",
					},
				},
			},
		})
		// goods names reference uses module i18n; copy goods keys so goodName resolves
		custom.global.setLocaleMessage("en", { ...en, ...custom.global.getLocaleMessage("en") })
		const html = await render(ReferencePanel, custom)
		expect(html).toContain("MINE_TEST")
		expect(html).toContain("VP_TEST")
	})
})
