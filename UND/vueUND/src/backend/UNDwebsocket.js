/** Live update websocket: reload once on open/reconnect and announce saved versions. */
import { usePersonalStore } from "../stores/UNDpersonal.js"

export let UNDwebSocket

let connectionPromise = null
let retryCount = 0
const MAX_RETRIES = 13
const BASE_RETRY_DELAY = 2000
let onMessageHandler = null
let onOpenHandler = null

export function setOnMessage(handler) {
	onMessageHandler = handler
}

export function setOnOpen(handler) {
	onOpenHandler = handler
}

export async function startWebSocket() {
	const personal = usePersonalStore()
	if (UNDwebSocket && UNDwebSocket.readyState === 1) return UNDwebSocket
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
			if (UNDwebSocket) UNDwebSocket.close()
			else handleFailure()
		}, 4000)
		try {
			if (UNDwebSocket) UNDwebSocket.close()
			UNDwebSocket = new WebSocket("wss://wss.s3.sitereview.io/ws/HomeUNDchannel" + String(personal.gameID) + "/")
			UNDwebSocket.onmessage = (evt) => {
				if (onMessageHandler) onMessageHandler(evt)
			}
			UNDwebSocket.onopen = () => {
				if (settled) {
					UNDwebSocket.close()
					return
				}
				retryCount = 0
				personal.WSstatus = "WSconnected"
				finish(UNDwebSocket)
				if (onOpenHandler) onOpenHandler()
			}
			UNDwebSocket.onclose = () => {
				finish(null)
				handleFailure()
			}
			UNDwebSocket.onerror = () => {
				personal.WSstatus = "WSdisconnected"
				if (UNDwebSocket) UNDwebSocket.close()
			}
		} catch {
			finish(null)
			handleFailure()
		}
	})
	return connectionPromise
}

function canUseLiveUpdates(personal) {
	return personal.gameID >= 0 && !personal.trainingGame && !(typeof window !== "undefined" && window.initData?.spoilerFree)
}

export async function broadcastGameUpdate() {
	const personal = usePersonalStore()
	if (!canUseLiveUpdates(personal)) return
	try {
		const socket = await startWebSocket()
		if (socket && socket.readyState === 1) socket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
	} catch {
		/* next save/reconnect tries again */
	}
}

export async function broadcastChatUpdate() {
	const personal = usePersonalStore()
	if (!canUseLiveUpdates(personal)) return
	try {
		const socket = await startWebSocket()
		if (socket && socket.readyState === 1) socket.send("NEWCHATTS" + String(personal.gameID))
	} catch {
		/* refresh on next connect */
	}
}
