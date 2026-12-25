/**
 * Live update websocket. The socket is the live path; ROW reloads once when it
 * opens/reconnects and broadcasts the saved version after each write, matching
 * FCM/RNB.
 */

import { usePersonalStore } from "../stores/ROWpersonal"

export let ROWwebSocket

let connectionPromise = null
let retryCount = 0
const MAX_RETRIES = 13
const BASE_RETRY_DELAY = 2000

let onMessageHandler = null
let onOpenHandler = null

export function setOnMessage(handler) {
	onMessageHandler = handler
}

/** Called after every successful (re)connect so the client can catch up. */
export function setOnOpen(handler) {
	onOpenHandler = handler
}

export async function startWebSocket() {
	const personal = usePersonalStore()
	if (ROWwebSocket && ROWwebSocket.readyState === 1) return ROWwebSocket
	if (connectionPromise) return connectionPromise
	if (retryCount >= MAX_RETRIES) {
		personal.WSstatus = "WSdisconnected"
		return null
	}

	connectionPromise = new Promise((resolve) => {
		let settled = false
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
			retryCount++
			personal.WSstatus = retryCount < MAX_RETRIES ? "WSconnecting" : "WSdisconnected"
			if (retryCount < MAX_RETRIES) {
				setTimeout(() => void startWebSocket(), BASE_RETRY_DELAY * Math.pow(2, retryCount - 1))
			}
		}

		connectionTimeout = setTimeout(() => {
			finish(null)
			if (ROWwebSocket) ROWwebSocket.close()
			else handleFailure()
		}, 4000)

		try {
			if (ROWwebSocket) ROWwebSocket.close()
			ROWwebSocket = new WebSocket("wss://wss.s3.sitereview.io/ws/HomeROWchannel" + String(personal.gameID) + "/")
			ROWwebSocket.onmessage = (evt) => {
				if (onMessageHandler) onMessageHandler(evt)
			}
			ROWwebSocket.onopen = () => {
				if (settled) {
					ROWwebSocket.close()
					return
				}
				retryCount = 0
				personal.WSstatus = "WSconnected"
				finish(ROWwebSocket)
				if (onOpenHandler) onOpenHandler()
			}
			ROWwebSocket.onclose = () => {
				finish(null)
				handleFailure()
			}
			ROWwebSocket.onerror = () => {
				personal.WSstatus = "WSdisconnected"
				if (ROWwebSocket) ROWwebSocket.close()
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
