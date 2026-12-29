import { describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import { computed, effectScope, nextTick, reactive, watch } from "vue"
import { sinceLastTurn } from "../../../../Lobby/static/Lobby/common/replaySince.js"

const root = new URL("../../../../", import.meta.url)
const read = (file) => readFileSync(new URL(file, root), "utf8")
const games = [
	["AQY", "topMenuViews", "showLoader"], ["BUS", "topMenuViews", "showLoader"],
	["CNS", "topMenuViews", "showLoader"], ["FCM", "viewSettings", "showGameLoader"],
	["IND", "topMenuViews", "showLoader"], ["KFW", "viewSettings", "showLoader"],
	["RNB", "viewSettings", "showLoader"], ["TGZ", "topMenuViews", "showLoader"],
	["WEB", "viewSettings", "showLoader"], ["URR", "viewSettings", "isSaving"],
]

describe.each(games)("%s replay entry", (game, settings, loader) => {
	it.each(["strip", "menu"])("blocks the %s during saves and rewinds before capturing or replacing the live model", async (entry) => {
		const file = entry === "strip" ? "App.vue" : "components/TopMenu.vue"
		const source = read(`${game}/vue${game}/src/${file}`)
		const name = entry === "menu" ? "toggleReplay" : ["RNB", "URR"].includes(game) ? "openSinceReplay" : "openReplaySince"
		const match = source.match(new RegExp(`(?:async )?function ${name}\\(`))
		const handler = source.slice(match.index, source.indexOf("\n}", match.index) + 2)
		for (const operation of ["haltPlay", "save", "rewind"]) {
			const store = { topMenuViews: {}, viewSettings: {}, gameMessages: {}, statsModeData: {}, players: [], replayData: [0, 1], history: [0, 1], replayStep: {}, position: "live" }
			const personal = { haltPlay: false }
			const snapshot = vi.fn(() => "live snapshot")
			const generate = vi.fn(async () => { store.position = "replay" })
			const context = vm.createContext({
				store, personal, nextTick,
				funcs: new Proxy({}, { get: () => snapshot }),
				replay: { generateReplayData: generate, goToReplayStep: vi.fn(), goToHistoryStep: vi.fn() },
				history: { goToReplayStep: vi.fn() }, atelier: { flushPendingExhibition: vi.fn() },
			})
			vm.runInContext(handler, context)
			const lock = operation === "haltPlay" ? personal : operation === "rewind" && game === "BUS" ? store : store[settings]
			const key = operation === "save" ? loader : operation === "rewind" ? "performingRewind" : "haltPlay"
			lock[key] = true
			await context[name]({ lastOwnIndex: 0 })
			expect(snapshot, operation).not.toHaveBeenCalled()
			expect(generate, operation).not.toHaveBeenCalled()
			expect(store[settings].showReplay, operation).not.toBe(true)
			expect(store.position, operation).toBe("live")

			lock[key] = false
			await context[name]({ lastOwnIndex: 0 })
			if (game === "URR") expect(store.viewSettings.showReplay).toBe(true)
			else {
				expect(snapshot).toHaveBeenCalledOnce()
				expect(generate).toHaveBeenCalledOnce()
			}
		}
	})
})

it("keeps the replay strip inert while busy or unavailable", () => {
	const source = read("Lobby/static/Lobby/common/ReplaySinceBanner.vue").split("<script setup>")[1].split("</script>")[0]
	const props = reactive({ history: [[0, 0], [1, 1]], pov: 0, playerNames: ["Alice", "Bob"], isBusy: true })
	const emit = vi.fn()
	const context = vm.createContext({ computed, sinceLastTurn, defineProps: () => props, defineEmits: () => emit })
	vm.runInContext(source.replace(/^import .*$/gm, ""), context)
	context.openReplay()
	expect(emit).not.toHaveBeenCalled()
	props.isBusy = false
	context.openReplay()
	expect(emit).toHaveBeenCalledWith("open", expect.objectContaining({ lastOwnIndex: 0 }))
	props.disabled = true
	context.openReplay()
	expect(emit).toHaveBeenCalledOnce()
})

it.each(["save", "loader"])("HLC blocks replay entry during a %s", async (operation) => {
	const context = vm.createContext({ global: { haltPlay: operation === "save" }, $: () => ({ is: () => operation === "loader" }) })
	vm.runInContext(read("HLC/static/HLC/JS/HLCreplay.js"), context)
	const generate = vi.fn()
	Object.assign(context.replay, { showingReplay: false, generatingData: false, generateReplayData: generate })
	await context.replay.toggleReplayMode(0)
	expect(generate).not.toHaveBeenCalled()
	expect(context.replay.showingReplay).toBe(false)
})

it.each(["AQY", "KFW"])("%s pre-moves do not trigger turn alerts or tab markers", async (game) => {
	const source = read(`${game}/vue${game}/src/App.vue`)
	const start = source.indexOf("const statusBanner = computed(")
	const status = source.slice(start, source.indexOf("\n})", start) + 3)
	const store = reactive({ allowPlay: false, gameflow: { phase: "waiting", turnOrder: [0] }, players: [{ displayName: "Alice" }], topMenuViews: {}, viewSettings: {} })
	const props = reactive({ isBusy: false })
	const audio = vi.fn()
	const notification = vi.fn()
	const document = { title: "Game", hidden: true, documentElement: { lang: "en" }, querySelector: () => null }
	const context = vm.createContext({
		store, props, document, window: { initData: { yourTurnAudioType: 1 } }, computed, watch,
		personal: { canPlay: () => store.allowPlay, getCorrectedColourHex: () => "" },
		rf: { PHASE_GAME_OVER: "over", PRE_PHASE_STORE_GOODS: "pre", PRE_PHASE_VILLAGE_EXPANDING: "pre" },
		controller: { isSimulPhase: () => false, currentPlayerObj: () => null }, view: { phaseStr: () => "" },
		getStatusBannerLabels: () => ({ turnAlert: "Your turn" }), t: () => "", currentNames: { value: "" }, phaseName: { value: "" }, phaseNumber: { value: 1 },
		Audio: class { constructor() { audio() } play() { return Promise.resolve() } },
		Notification: class { static permission = "granted"; constructor() { notification() } },
	})
	const scope = effectScope()
	scope.run(() => {
		vm.runInContext(status, context)
		watch(vm.runInContext("statusBanner", context), (value) => Object.assign(props, value), { immediate: true })
		vm.runInContext(read("Lobby/static/Lobby/common/turnSignals.js").replace(/^import .*$/gm, "").replace(/export /g, ""), context)
		const banner = read("Lobby/static/Lobby/common/GameStatusBanner.vue").split("</script>")[0]
		vm.runInContext(banner.slice(banner.indexOf("const effectiveTurn")), context)
	})
	try {
		store.allowPlay = true
		store.gameflow.phase = "pre"
		await nextTick()
		expect(props.isPreMove).toBe(true)
		expect(audio).not.toHaveBeenCalled()
		expect(notification).not.toHaveBeenCalled()
		expect(document.title).toBe("Game")
		store.gameflow.phase = "real turn"
		await nextTick()
		expect(audio).toHaveBeenCalledOnce()
		expect(notification).toHaveBeenCalledOnce()
		expect(document.title).toBe("(1) Game")
	} finally {
		scope.stop()
	}
})
