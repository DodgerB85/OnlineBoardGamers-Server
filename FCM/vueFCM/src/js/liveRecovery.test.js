import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import { computed, effectScope, nextTick, reactive, watch } from "vue"
import { createResyncQueue } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"

const root = new URL("../../../../", import.meta.url)
const read = (file) => readFileSync(new URL(file, root), "utf8")
const games = ["AQY", "BUS", "CNS", "FCM", "IND", "KFW", "RNB", "TGZ", "WEB"]

function client(game) {
	const folder = ["CNS", "TGZ"].includes(game) ? "js" : "backend"
	const source = read(`${game}/vue${game}/src/${folder}/${game}_IO.js`)
	const start = source.indexOf("function resyncKickoutCountdown") >= 0 ? source.indexOf("function resyncKickoutCountdown") : source.indexOf("function isLiveRefreshBlocked")
	const end = source.indexOf("\n})", source.indexOf("export const checkForLatestData")) + 3
	const store = { topMenuViews: {}, viewSettings: {}, gameflow: { phase: 1 }, players: [], clearMessages: vi.fn() }
	const personal = { gameID: 1, latestUpdate: 100, pov: 0, canPlay: () => false }
	const funcs = new Proxy({ getCookie: () => "" }, { get: (target, key) => target[key] ??= vi.fn() })
	const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ latest: true, secondsToNextKickout: 90 }) }))
	const context = vm.createContext({
		createResyncQueue, restartKickoutTimers: vi.fn(), useModelStore: () => store, usePersonalStore: () => personal,
		funcs, fetch, window: { initData: {} }, console, setTimeout, clearTimeout, setInterval, clearInterval,
		view: { kickoutTimerTicker: vi.fn(), kickoutFlexiTimerTicker: vi.fn() },
		controller: { currentPlayerObj: () => ({ name: "Alice" }), startPlayerTurn: vi.fn() },
		model: { doturnStartHighlights: vi.fn() },
		WS: { broadcastGameUpdate: vi.fn() },
		applyGameData: vi.fn((data) => { personal.latestUpdate = data.latestUpdate }),
		restoreLoadedGame: vi.fn((data) => { personal.latestUpdate = data.latestUpdate; personal.haltPlay = false }),
		rf: { PHASE_VILLAGE_EXPANDING: 2, PHASE_FINAL_SCORING: 3, PRE_PHASE_VILLAGE_EXPANDING: 4 },
	})
	vm.runInContext(source.slice(start, end).replace("export const", "var"), context)
	return { store, personal, funcs, fetch, context, check: context.checkForLatestData }
}

afterEach(() => vi.useRealTimers())

it("retries failed refreshes with backoff and stops after recovery", async () => {
	vi.useFakeTimers()
	const log = vi.spyOn(console, "error").mockImplementation(() => {})
	const refresh = vi.fn().mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined)
	try {
		const check = createResyncQueue(refresh)
		await check()
		await vi.advanceTimersByTimeAsync(1999)
		expect(refresh).toHaveBeenCalledOnce()
		await vi.advanceTimersByTimeAsync(1)
		expect(refresh).toHaveBeenCalledTimes(2)
		await vi.advanceTimersByTimeAsync(4000)
		expect(refresh).toHaveBeenCalledTimes(3)
		expect(vi.getTimerCount()).toBe(0)
	} finally {
		log.mockRestore()
	}
})

describe.each(games)("%s live catch-up", (game) => {
	it("defers replay/save/rewind refreshes and retries after the local operation finishes", async () => {
		vi.useFakeTimers()
		const c = client(game)
		for (const flag of ["showReplay", "generatingReplay", "performingRewind"]) {
			c.store.topMenuViews[flag] = c.store.viewSettings[flag] = c.store[flag] = true
			await c.check()
			expect(c.fetch).not.toHaveBeenCalled()
			c.store.topMenuViews[flag] = c.store.viewSettings[flag] = c.store[flag] = false
		}
		c.personal.haltPlay = true
		await c.check()
		expect(c.fetch).not.toHaveBeenCalled()
		c.personal.haltPlay = false
		await vi.advanceTimersByTimeAsync(1000)
		expect(c.fetch).toHaveBeenCalledTimes(1)
	})

	it("rejects an in-flight response when the local version advances", async () => {
		vi.useFakeTimers()
		const c = client(game)
		let resolve
		c.fetch.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
		const pending = c.check()
		c.personal.latestUpdate = 200
		resolve({ ok: true, json: async () => ({ latest: false, latestUpdate: 150 }) })
		await pending
		expect(c.personal.latestUpdate).toBe(200)
		await vi.advanceTimersByTimeAsync(1000)
		expect(c.fetch).toHaveBeenCalledTimes(2)
	})

	it("discards a response if replay opens while the request is in flight", async () => {
		vi.useFakeTimers()
		const c = client(game)
		let resolve
		c.fetch.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
		const pending = c.check()
		c.store.topMenuViews.showReplay = c.store.viewSettings.showReplay = true
		resolve({ ok: true, json: async () => ({ latest: false, latestUpdate: 200 }) })
		await pending
		expect(c.personal.latestUpdate).toBe(100)
		c.store.topMenuViews.showReplay = c.store.viewSettings.showReplay = false
		await vi.advanceTimersByTimeAsync(1000)
		expect(c.fetch).toHaveBeenCalledTimes(2)
	})

	it("fetches again when a newer socket notice arrives during catch-up", async () => {
		vi.useFakeTimers()
		const c = client(game)
		let resolve
		c.fetch.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
		const pending = c.check()
		await c.check()
		resolve({ ok: true, json: async () => ({ latest: true }) })
		await pending
		expect(c.fetch).toHaveBeenCalledTimes(2)
	})
})

it.each(games)("%s restarts countdowns and refreshes the flex bank on an unchanged version", async (game) => {
	vi.useFakeTimers()
	const c = client(game)
	const flexiProp = game === "FCM" ? "flexiKickoutCountdownIntervalTimer" : "kickoutFlexiCountdownIntervalTimer"
	c.personal[flexiProp] = setInterval(() => {}, 1000)
	c.fetch.mockResolvedValue({ ok: true, json: async () => ({ latest: true, secondsToNextKickout: -100, kickoutRequired: 1, KickoutFlexiDataArray: [["Alice", 500]] }) })
	await c.check()
	expect(c.personal.secondsToNextKickout).toBe(-100)
	expect(c.personal.flexiSecondsToNextKickout).toBe(85800)
	expect(c.personal[flexiProp]).toBeTruthy()
	expect(vi.getTimerCount()).toBe(2)
})

it.each(games.filter((game) => game !== "RNB"))("%s keeps a failed save blocked until the server has a newer version", async (game) => {
	vi.useFakeTimers()
	const c = client(game)
	c.personal.pov = -1
	c.personal.haltPlay = true
	c.store.gameMessages = { errorText: "save failed" }
	Object.assign(c.store.topMenuViews, { showLoader: true })
	Object.assign(c.store.viewSettings, { showLoader: true, showGameLoader: true })
	c.context.recoverFailedSave()
	await vi.advanceTimersByTimeAsync(0)
	expect(c.fetch).toHaveBeenCalledOnce()
	expect(c.personal.haltPlay).toBe(true)
	expect(c.context.WS.broadcastGameUpdate).not.toHaveBeenCalled()
	await vi.advanceTimersByTimeAsync(1000)
	expect(c.fetch).toHaveBeenCalledTimes(2)
	expect(c.personal.haltPlay).toBe(true)

	c.fetch.mockResolvedValue({ ok: true, json: async () => ({ latest: false, latestUpdate: 200, move: "" }) })
	await vi.advanceTimersByTimeAsync(1000)
	expect(c.personal.latestUpdate).toBe(200)
	expect(c.personal.haltPlay).toBe(false)
	expect(c.context.WS.broadcastGameUpdate).toHaveBeenCalledOnce()
	expect(c.store.gameMessages.errorText).toBe("save failed")
	const loaders = { FCM: "showGameLoader", KFW: "showLoader", WEB: "showLoader" }
	expect(loaders[game] ? c.store.viewSettings[loaders[game]] : c.store.topMenuViews.showLoader).toBe(false)
	await vi.advanceTimersByTimeAsync(2000)
	expect(c.fetch).toHaveBeenCalledTimes(3)
})

it.each(games)("%s announces its version when the socket opens", async (game) => {
	const folder = ["CNS", "TGZ"].includes(game) ? "js" : "backend"
	const source = read(`${game}/vue${game}/src/${folder}/${game}websocket.js`)
	const sockets = []
	const personal = { gameID: 42, latestUpdate: "1792732000000", liveWS: true }
	const poller = { start: vi.fn(), stop: vi.fn() }
	const context = vm.createContext({
		usePersonalStore: () => personal, useModelStore: () => ({}), console, setTimeout, clearTimeout,
		IO: { checkForLatestData: vi.fn(async () => {}) }, retryDelay: () => 2000, bindResyncOnFocus: vi.fn(), createFallbackPoller: () => poller,
		WebSocket: class { static OPEN = 1; constructor() { this.readyState = 0; this.send = vi.fn(); sockets.push(this) } close() {} },
	})
	vm.runInContext(source.replace(/^import .*$/gm, "").replace(/^export /gm, ""), context)
	const connecting = context.StartWebSocket()
	sockets[0].readyState = 1
	sockets[0].onopen()
	await connecting
	await vi.waitFor(() => expect(sockets[0].send).toHaveBeenCalledWith("NEWDATATS421792732000000"))
	await context.broadcastChatUpdate()
	expect(sockets[0].send).toHaveBeenCalledWith("NEWCHATTS42")
})

it.each([["", ""], ["payday-move", "payday-move"]])("FCM refresh replaces the old submitted move with %j", (specialData, expected) => {
	const source = read("FCM/vueFCM/src/backend/FCM_IO.js")
	const start = source.indexOf("function restoreLoadedGame")
	const store = { players: [{ name: "Alice" }], gameflow: { phase: 5 }, context: { justFired: [] }, clearMessages: vi.fn() }
	const personal = { pov: 0, moveDataRaw: "stale-move", haltPlay: true }
	const context = vm.createContext({
		useModelStore: () => store, usePersonalStore: () => personal, window: { initData: {} }, restartKickoutTimers: vi.fn(),
		funcs: { importFCMmodel: vi.fn(), decompressData: () => ["Alice", [5], 0, [[1], [2, 3], 2]] },
		context: { clearAllHighlights: vi.fn() }, controller: { startPlayerTurn: vi.fn() },
		rf: { PHASE_WORKING_DAY: 8, PHASE_CLEAN_UP: 12, PHASE_RESTRUCTURING: 5, PHASE_SETUP_MODULES: 13 },
	})
	vm.runInContext(source.slice(start, source.indexOf("\n}", start) + 2), context)
	context.restoreLoadedGame({ loadData: "x", latestUpdate: 200, specialData, OOBpreference: 0, startingMap: "[]" })
	expect(personal.moveDataRaw).toBe(expected)
	expect(store.players[0].employees).toEqual(specialData ? [2, 3] : undefined)
	expect(personal.haltPlay).toBe(false)
	expect(context.controller.startPlayerTurn).toHaveBeenCalledWith(false)
})

it("KFW restores the submitted village before starting the player's turn", async () => {
	vi.useFakeTimers()
	const c = client("KFW")
	c.store.gameflow.phase = 2
	c.fetch.mockResolvedValue({ ok: true, json: async () => ({ latest: false, latestUpdate: 200, move: "saved-village" }) })
	await c.check()
	expect(c.funcs.importPlayerVIllageMoveData).toHaveBeenCalledWith(0, "saved-village")
	expect(c.funcs.importCompressedGameData13.mock.invocationCallOrder[0]).toBeLessThan(c.funcs.importPlayerVIllageMoveData.mock.invocationCallOrder[0])
	expect(c.context.controller.startPlayerTurn).toHaveBeenCalledOnce()
})

it("HLC defers replay/save refreshes and updates unchanged-version countdowns", async () => {
	vi.useFakeTimers()
	const global = { gameID: 1, latestUpdate: "100", haltPlay: true }
	const replay = { showingReplay: true }
	const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ latest: true, secondsToNextKickout: 90, kickoutRequired: 1, KickoutFlexiDataArray: [["Alice", 500]], currentPlayers: ["Alice"] }) }))
	const context = vm.createContext({ global, replay, fetch, console, setTimeout, clearTimeout, getCookie: () => "", clearInterval, Rules: { canPlay: () => false }, buildKickoutActions: vi.fn(), $: () => ({ is: () => false }), V: { renderKickoutCountdown: vi.fn() } })
	vm.runInContext(read("HLC/static/HLC/JS/HLCio.js"), context)
	await context.IO.checkForLatestData()
	expect(fetch).not.toHaveBeenCalled()
	replay.showingReplay = false
	await vi.advanceTimersByTimeAsync(1000)
	expect(fetch).not.toHaveBeenCalled()
	global.haltPlay = false
	await vi.advanceTimersByTimeAsync(1000)
	expect(fetch).toHaveBeenCalledOnce()
	expect(global.secondsToNextKickout).toBe(90)
	expect(global.KickoutFlexiDataArray).toEqual([["Alice", 500]])
	expect(context.V.renderKickoutCountdown).toHaveBeenCalledOnce()
})

it("HLC unblocks and reloads when a failed save left the server version unchanged", async () => {
	const reload = vi.fn()
	const alert = vi.fn()
	const global = { gameID: 1, latestUpdate: "100", kickoutRequired: 0, haltPlay: true }
	const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ latest: true, secondsToNextKickout: 90, kickoutRequired: 0, KickoutFlexiDataArray: [] }) }))
	const context = vm.createContext({
		global, replay: {}, fetch, console, setTimeout, clearTimeout, clearInterval, getCookie: () => "", HLCRetryDelay: (attempt) => 2000 * 2 ** Math.min(attempt, 4),
		Rules: { canPlay: () => false }, buildKickoutActions: vi.fn(), $: () => ({ is: () => false, empty: vi.fn() }), V: { renderKickoutCountdown: vi.fn() },
		M: { gameFlow: { phase: 1, turnOrder: [0, 1] } }, PHASE_SET_FOCUS: 9, C: { reloadModel: vi.fn() }, hideLoader: vi.fn(), broadcastGameUpdate: vi.fn(),
		window: { location: { reload } }, alert, gettext: (text) => text,
	})
	vm.runInContext(read("HLC/static/HLC/JS/HLCio.js"), context)
	context.HLCrecoverFailedSave()
	await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
	expect(fetch).toHaveBeenCalledTimes(1)
	expect(context.HLCsaveFailed).toBe(false)
	expect(global.haltPlay).toBe(false)
	expect(context.hideLoader).toHaveBeenCalled()
	expect(alert).toHaveBeenCalledOnce()
})

it("busy status changes do not become turn transitions", async () => {
	const script = read("Lobby/static/Lobby/common/GameStatusBanner.vue").split("<script setup>")[1].split("</script>")[0]
	const props = reactive({ isMyTurn: true, isBusy: false, isReplay: false })
	const notify = vi.fn()
	const context = vm.createContext({ props, computed, watch, setTabTurnSignal: vi.fn(), shouldNotifyTurnChange: notify, turnSoundPreference: () => 1, document: { querySelector: () => null }, window: { initData: {} } })
	const scope = effectScope()
	scope.run(() => vm.runInContext(script.slice(script.indexOf("const effectiveTurn")), context))
	try {
		props.isBusy = true
		props.isMyTurn = false
		await nextTick()
		props.isMyTurn = true
		props.isBusy = false
		await nextTick()
		expect(notify.mock.calls.map(([turn]) => turn)).toEqual([true, true])
		props.isMyTurn = false
		await nextTick()
		props.isMyTurn = true
		await nextTick()
		expect(notify.mock.calls.map(([turn]) => turn)).toEqual([true, true, false, true])
	} finally {
		scope.stop()
	}
})

it.each(["turnSignals", "legacyTurnSignals"])("%s ignores a late favicon image after the turn ends", (name) => {
	const images = []
	const icon = { href: "/icon.png" }
	const document = { title: "Game", querySelector: () => icon, createElement: vi.fn() }
	const window = { initData: { myMove: true } }
	const context = vm.createContext({ document, window, Image: class { constructor() { images.push(this) } } })
	vm.runInContext(read(`Lobby/static/Lobby/common/${name}.js`).replace(/^import .*$/gm, "").replace(/export /g, ""), context)
	const update = name === "turnSignals" ? context.setTabTurnSignal : window.OBGLegacyTurnSignals.update
	update(true)
	update(false)
	for (const image of images) image.onload()
	expect(icon.href).toBe("/icon.png")
	expect(document.title).toBe("Game")
	expect(document.createElement).not.toHaveBeenCalled()
})

it("HLC keeps an unchanged kickout panel and recovers a rejected save", async () => {
	const global = { gameID: 1, latestUpdate: "100", kickoutRequired: 2, playerToKickName: "Alice" }
	let answer = { latest: true, kickoutRequired: 2, currentPlayers: ["Alice"] }
	let haltPlayDuringReload = null
	const context = vm.createContext({
		global, replay: {}, fetch: async () => ({ ok: true, json: async () => answer }), console, setTimeout, clearTimeout, clearInterval, getCookie: () => "",
		Rules: { canPlay: () => false }, buildKickoutActions: vi.fn(), $: () => ({ is: () => false, empty: vi.fn() }), V: { renderKickoutCountdown: vi.fn() },
		M: { gameFlow: { phase: 1, turnOrder: [0, 1] } }, PHASE_SET_FOCUS: 9, C: { reloadModel: vi.fn(async () => { haltPlayDuringReload = global.haltPlay }) }, hideLoader: vi.fn(), broadcastGameUpdate: vi.fn(),
	})
	vm.runInContext(read("HLC/static/HLC/JS/HLCio.js"), context)
	await context.IO.checkForLatestData()
	expect(context.buildKickoutActions).not.toHaveBeenCalled()
	answer = { ...answer, currentPlayers: ["Bob"] }
	await context.IO.checkForLatestData()
	expect(context.buildKickoutActions).toHaveBeenCalledOnce()

	global.haltPlay = true
	answer = { latest: false, latestUpdate: 200, loadData: "x" }
	context.HLCrecoverFailedSave()
	await vi.waitFor(() => expect(context.broadcastGameUpdate).toHaveBeenCalledOnce())
	expect(haltPlayDuringReload).toBe(false)
	expect(global.haltPlay).toBe(false)
	expect(global.latestUpdate).toBe("200")
	expect(context.hideLoader).toHaveBeenCalledOnce()
})


it("HLC resets to the recovered position after an opponent advances the game", async () => {
	const makeModel = (board) => ({
		board, gameEnded: 0, historyObj: [], players: [{ name: "Alice" }, { name: "Bob" }],
		gameFlow: { phase: 1, turnOrder: [0, 1] }, export() { return this },
	})
	const global = { gameID: 1, latestUpdate: "100" }
	const context = vm.createContext({
		global, replay: {}, window: {}, initialModel: makeModel("old"),
		fetch: async () => ({ ok: true, json: async () => ({ latestUpdate: 200, loadData: JSON.stringify(makeModel("recovered")) }) }),
		console, setTimeout, clearTimeout, clearInterval, getCookie: () => "",
		Rules: { canPlay: () => false, isSimulPhase: () => false },
		$: () => ({ is: () => false, empty: vi.fn(), remove: vi.fn() }),
		V: { renderKickoutCountdown: vi.fn(), reloadModel: vi.fn() }, Log: { refreshHistory: vi.fn() },
		Model: { import: (data) => Object.assign(data, { export() { return this } }) },
		compressObjectToDB: JSON.stringify, decompressObjectFromDB: JSON.parse,
		PHASE_SET_FOCUS: 2, PHASE_BUILD_FACTORY: 3, PHASE_SELL: 4,
	})
	vm.runInContext(read("HLC/static/HLC/JS/HLCcontroller.js"), context)
	vm.runInContext("var C = new Controller(initialModel, V); var M = C.model; C.startActions()", context)
	expect(JSON.parse(global.fullreset).board).toBe("old")
	vm.runInContext(read("HLC/static/HLC/JS/HLCio.js"), context)
	await context.IO.checkForLatestData()
	expect(context.C.model.board).toBe("recovered")
	expect(global.latestUpdate).toBe("200")
	context.C.model.board = "local edit"
	context.C.reset()
	expect(context.C.model.board).toBe("recovered")
	expect(JSON.parse(global.fullreset).board).toBe("recovered")
})
