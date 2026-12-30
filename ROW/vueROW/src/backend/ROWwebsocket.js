/**
 * Live update websocket. The socket is the live path; ROW reloads once when it
 * opens/reconnects and broadcasts the saved version after each write, matching
 * FCM/RNB.
 */

import { usePersonalStore } from "../stores/ROWpersonal"
import { retryDelay, createFallbackPoller, bindResyncOnFocus } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"

export let ROWwebSocket

let connectionPromise = null
let retryCount = 0
let retryTimer = null
let focusBound = false

let onMessageHandler = null
let onOpenHandler = null

const poller = createFallbackPoller(() => {
	if (onOpenHandler) onOpenHandler()
})

export function setOnMessage(handler) {
	onMessageHandler = handler
}

/** Called after every successful (re)connect so the client can catch up. */
export function setOnOpen(handler) {
	onOpenHandler = handler
}

function scheduleRetry() {
	if (retryTimer) return
	const delay = retryDelay(retryCount)
	retryCount += 1
	retryTimer = setTimeout(() => {
		retryTimer = null
		void startWebSocket()
	}, delay)
}

export async function startWebSocket() {
	const personal = usePersonalStore()
	if (ROWwebSocket && ROWwebSocket.readyState === 1) {
		poller.stop()
		return ROWwebSocket
	}
	if (connectionPromise) return connectionPromise
	if (!focusBound) {
		focusBound = true
		bindResyncOnFocus(() => {
			if (onOpenHandler) onOpenHandler()
		})
	}
	if (retryTimer) {
		clearTimeout(retryTimer)
		retryTimer = null
	}
	poller.start()

	connectionPromise = new Promise((resolve) => {
		let settled = false
		let failed = false
		let connectionTimeout = null

		const cleanup = () => {
			if (connectionTimeout) clearTimeout(connectionTimeout)
			connectionTimeout = null
			connectionPromise = null
		}

		const finish = (socket) => {
			if (settled) return
			settled = true
			cleanup()
			resolve(socket)
		}

		const handleFailure = () => {
			if (failed) return
			failed = true
			personal.WSstatus = "WSdisconnected"
			poller.start()
			scheduleRetry()
		}

		connectionTimeout = setTimeout(() => {
			finish(null)
			const stale = ROWwebSocket
			if (stale && stale.readyState < 3) stale.close()
			handleFailure()
		}, 4000)

		try {
			const previous = ROWwebSocket
			ROWwebSocket = null
			if (previous && previous.readyState < 3) previous.close()
			const ws = new WebSocket("wss://wss.s3.sitereview.io/ws/HomeROWchannel" + String(personal.gameID) + "/")
			ROWwebSocket = ws
			ws.onmessage = (evt) => {
				if (ROWwebSocket === ws && onMessageHandler) onMessageHandler(evt)
			}
			ws.onopen = () => {
				if (ROWwebSocket !== ws) return
				if (settled) {
					ws.close()
					return
				}
				if (retryTimer) {
					clearTimeout(retryTimer)
					retryTimer = null
				}
				retryCount = 0
				poller.stop()
				personal.WSstatus = "WSconnected"
				finish(ws)
				if (onOpenHandler) onOpenHandler()
				// A save made while the socket was down was never announced; equal versions are ignored.
				broadcastGameUpdate()
			}
			ws.onclose = () => {
				if (ROWwebSocket !== ws) return
				finish(null)
				handleFailure()
			}
			ws.onerror = () => {
				if (ROWwebSocket !== ws) return
				personal.WSstatus = "WSdisconnected"
				finish(null)
				if (ws.readyState < 3) ws.close()
				handleFailure()
			}
		} catch {
			finish(null)
			handleFailure()
		}
	})

	return connectionPromise
}

function canUseLiveUpdates(personal) {
	return (
		personal.gameID >= 0 &&
		!personal.trainingGame &&
		!(typeof window !== "undefined" && window.initData?.spoilerFree)
	)
}

/** Send a version notice. Await the connection so a save still notifies when our socket was down. */
export async function broadcastGameUpdate() {
	const personal = usePersonalStore()
	if (!canUseLiveUpdates(personal)) return
	try {
		const socket = await startWebSocket()
		if (socket && socket.readyState === 1) socket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
	} catch {
		/* the next save or reconnect will try again */
	}
}

export async function broadcastChatUpdate() {
	const personal = usePersonalStore()
	if (!canUseLiveUpdates(personal)) return
	try {
		const socket = await startWebSocket()
		if (socket && socket.readyState === 1) socket.send("NEWCHATTS" + String(personal.gameID))
	} catch {
		/* chat will refresh on the next connect */
	}
}
