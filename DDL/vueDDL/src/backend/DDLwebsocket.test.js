import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

const io = vi.hoisted(() => ({
	checkForLatestData: vi.fn(),
	reloadChatData: vi.fn(),
}))
vi.mock("./DDL_IO.js", () => io)

import * as WS from "./DDLwebsocket.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const baseUpdate = 1790000000000

class FakeWebSocket {
	constructor(url) {
		this.url = url
		this.readyState = 0
		this.sent = []
		FakeWebSocket.instances.push(this)
	}
	send(message) {
		this.sent.push(message)
	}
	close() {
		this.readyState = 3
	}
}
FakeWebSocket.instances = []

beforeEach(() => {
	setActivePinia(createPinia())
	vi.clearAllMocks()
	vi.useFakeTimers()
	vi.stubGlobal("WebSocket", FakeWebSocket)
	vi.stubGlobal("window", { initData: { name: "alice", startingOptions: [], latestUpdate: baseUpdate } })
	vi.spyOn(console, "warn").mockImplementation(() => {})
	FakeWebSocket.instances = []
})

afterEach(() => {
	vi.clearAllTimers()
	vi.useRealTimers()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

describe("DDL websocket live updates", () => {
	it("skips spoiler-free replay links and games without an id", async () => {
		const personal = usePersonalStore()
		personal.gameID = 42
		personal.liveWS = true
		window.initData.spoilerFree = true
		await expect(WS.StartWebSocket()).resolves.toBeNull()
		expect(FakeWebSocket.instances).toHaveLength(0)
		expect(personal.liveWS).toBe(false)
		expect(personal.WSstatus).toBe("WSdisconnected")

		delete window.initData.spoilerFree
		personal.gameID = -1
		personal.liveWS = true
		await expect(WS.StartWebSocket()).resolves.toBeNull()
		expect(FakeWebSocket.instances).toHaveLength(0)
	})

	it("skips practice games", async () => {
		const personal = usePersonalStore()
		personal.trainingGame = true
		personal.liveWS = true
		await expect(WS.StartWebSocket()).resolves.toBeNull()
		expect(FakeWebSocket.instances).toHaveLength(0)
		expect(personal.liveWS).toBe(false)

		setActivePinia(createPinia())
		const nonOwner = usePersonalStore()
		nonOwner.trainingGame = false
		nonOwner.trainingOwner = false
		nonOwner.liveWS = true
		window.initData.startingOptions = [102]
		await expect(WS.StartWebSocket()).resolves.toBeNull()
		expect(FakeWebSocket.instances).toHaveLength(0)
		expect(nonOwner.liveWS).toBe(false)
	})

	it("connects, catches up on open, broadcasts, defers updates during saves/replay and corrects stale versions", async () => {
		const personal = usePersonalStore()
		const store = useModelStore()
		personal.gameID = 42
		personal.name = "alice"
		personal.latestUpdate = baseUpdate
		personal.trainingGame = false
		personal.liveWS = true
		store.viewSettings.showReplay = false

		const connecting = WS.StartWebSocket()
		expect(FakeWebSocket.instances).toHaveLength(1)
		const socket = FakeWebSocket.instances[0]
		expect(socket.url).toBe("wss://wss.s3.sitereview.io/ws/HomeDDLchannel42/")
		expect(WS.DDLwebSocket).toBe(socket)
		socket.readyState = 1
		socket.onopen()
		await connecting
		expect(personal.WSstatus).toBe("WSconnected")
		expect(personal.liveWS).toBe(true)
		expect(io.checkForLatestData).toHaveBeenCalledTimes(1)

		// A broadcast waits for an in-flight connection promise before sending.
		let resolveConnection
		const pending = new Promise((resolve) => {
			resolveConnection = resolve
		})
		const sending = WS.broadcastGameUpdate(pending)
		await Promise.resolve()
		expect(socket.sent).toEqual([])
		resolveConnection(socket)
		await sending
		expect(socket.sent).toEqual([`NEWDATATS42${baseUpdate}`])

		// Older versions are corrected; equal versions settle silently.
		await socket.onmessage({ data: `NEWDATATS42${baseUpdate - 1}` })
		expect(socket.sent).toEqual([`NEWDATATS42${baseUpdate}`, `NEWDATATS42${baseUpdate}`])
		io.checkForLatestData.mockClear()
		await socket.onmessage({ data: `NEWDATATS42${baseUpdate}` })
		expect(io.checkForLatestData).not.toHaveBeenCalled()

		// A newer version triggers one catch-up fetch.
		await socket.onmessage({ data: `NEWDATATS42${baseUpdate + 1}` })
		expect(io.checkForLatestData).toHaveBeenCalledTimes(1)
		personal.latestUpdate = baseUpdate + 1

		// Updates for another game are ignored.
		io.checkForLatestData.mockClear()
		await socket.onmessage({ data: `NEWDATATS99${baseUpdate + 5}` })
		expect(io.checkForLatestData).not.toHaveBeenCalled()

		// Updates arriving during a save are deferred, then fetched after it.
		personal.haltPlay = true
		await socket.onmessage({ data: `NEWDATATS42${baseUpdate + 2}` })
		expect(io.checkForLatestData).not.toHaveBeenCalled()
		personal.haltPlay = false
		await WS.refreshPendingGameUpdate()
		expect(io.checkForLatestData).toHaveBeenCalledTimes(1)
		personal.latestUpdate = baseUpdate + 2

		// Updates arriving during replay are deferred until replay closes.
		io.checkForLatestData.mockClear()
		store.viewSettings.showReplay = true
		await socket.onmessage({ data: `NEWDATATS42${baseUpdate + 3}` })
		expect(io.checkForLatestData).not.toHaveBeenCalled()
		store.viewSettings.showReplay = false
		await WS.refreshPendingGameUpdate()
		expect(io.checkForLatestData).toHaveBeenCalledTimes(1)
		personal.latestUpdate = baseUpdate + 3

		// Chat notices reload chat for authenticated viewers only.
		io.reloadChatData.mockClear()
		await socket.onmessage({ data: "NEWCHATTS42" })
		expect(io.reloadChatData).toHaveBeenCalledTimes(1)
		personal.name = ""
		await socket.onmessage({ data: "NEWCHATTS42" })
		expect(io.reloadChatData).toHaveBeenCalledTimes(1)
		await socket.onmessage({ data: "NEWCHATTS99" })
		expect(io.reloadChatData).toHaveBeenCalledTimes(1)
		personal.name = "alice"

		// A dropped socket marks itself offline for saves and polls.
		socket.readyState = 3
		socket.onclose()
		expect(personal.liveWS).toBe(false)
		expect(["WSconnecting", "WSdisconnected"]).toContain(personal.WSstatus)
	})

	it("sets liveWS false when an opening socket fails", async () => {
		const personal = usePersonalStore()
		personal.gameID = 42
		personal.trainingGame = false
		personal.liveWS = true
		const connecting = WS.StartWebSocket()
		const socket = FakeWebSocket.instances.at(-1)
		socket.readyState = 3
		socket.onerror()
		await expect(connecting).resolves.toBeNull()
		expect(personal.liveWS).toBe(false)
		expect(personal.WSstatus).toBe("WSconnecting")
	})
})
