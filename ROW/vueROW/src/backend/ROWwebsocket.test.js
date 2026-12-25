import { beforeEach, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

import { usePersonalStore } from "../stores/ROWpersonal"
import { broadcastGameUpdate, setOnOpen, startWebSocket } from "./ROWwebsocket"

let sockets = []

class FakeWebSocket {
	static OPEN = 1
	constructor(url) {
		this.url = url
		this.readyState = 0
		this.send = vi.fn()
		sockets.push(this)
	}
	close() {
		this.readyState = 3
	}
}

beforeEach(() => {
	setActivePinia(createPinia())
	sockets = []
	globalThis.WebSocket = FakeWebSocket
	globalThis.window = { initData: {} }
	const personal = usePersonalStore()
	personal.gameID = 42
	personal.latestUpdate = 10
})

it("fetches on open and connects before broadcasting a save", async () => {
	const personal = usePersonalStore()
	const onOpen = vi.fn()
	setOnOpen(onOpen)

	const connection = startWebSocket()
	sockets[0].readyState = 1
	sockets[0].onopen()
	await connection
	expect(onOpen).toHaveBeenCalledOnce()
	expect(personal.WSstatus).toBe("WSconnected")

	// The saving client's socket dropped: the broadcast must reconnect and send.
	sockets[0].readyState = 3
	const broadcast = broadcastGameUpdate()
	await Promise.resolve()
	expect(sockets).toHaveLength(2)
	sockets[1].readyState = 1
	sockets[1].onopen()
	await broadcast
	expect(sockets[1].send).toHaveBeenCalledWith("NEWDATATS4210")
})

it("does not open a socket for training games", async () => {
	usePersonalStore().trainingGame = true
	await broadcastGameUpdate()
	expect(sockets).toHaveLength(0)
})
