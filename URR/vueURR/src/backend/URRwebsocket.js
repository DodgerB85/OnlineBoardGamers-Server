/**
 * Live update websocket (enabled via personal.liveWS). While the socket is down
 * the shared fallback poller keeps asking IO.checkForLatestData().
 */

import { usePersonalStore } from "../stores/URRpersonal.js"
import * as IO from "./URR_IO"
import { retryDelay, createFallbackPoller, bindResyncOnFocus } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"

export var URRwebSocket

let connectionPromise = null
let latestAnnouncedUpdate = 0
let retryCount = 0
let retryTimer = null
let focusBound = false

const poller = createFallbackPoller(() => IO.checkForLatestData(), { intervalMs: 10000 })

function scheduleRetry() {
	if (retryTimer) return
	const delay = retryDelay(retryCount)
	retryCount += 1
	retryTimer = setTimeout(() => {
		retryTimer = null
		StartWebSocket()
	}, delay)
}

export async function StartWebSocket() {
	const personal = usePersonalStore()

	if (URRwebSocket && URRwebSocket.readyState === 1) {
		poller.stop()
		return URRwebSocket
	}
	if (connectionPromise) return connectionPromise
	if (!focusBound) {
		focusBound = true
		bindResyncOnFocus(() => IO.checkForLatestData())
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
			personal.liveWS = false
			personal.WSstatus = "WSdisconnected"
			poller.start()
			scheduleRetry()
		}

		connectionTimeout = setTimeout(() => {
			finish(null)
			const stale = URRwebSocket
			if (stale && stale.readyState < 3) stale.close()
			handleFailure("Connection Timeout")
		}, 4000)

		try {
			const previous = URRwebSocket
			URRwebSocket = null
			if (previous && previous.readyState < 3) previous.close()
			const ws = new WebSocket("wss://wss.s3.sitereview.io/ws/HomeURRchannel" + String(personal.gameID) + "/")
			URRwebSocket = ws

			ws.onopen = () => {
				if (URRwebSocket !== ws) return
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
				personal.liveWS = true
				finish(ws)
				IO.checkForLatestData()
				// A save made while the socket was down was never announced; equal versions are ignored.
				broadcastGameUpdate()
			}
			ws.onclose = () => {
				if (URRwebSocket !== ws) return
				finish(null)
				handleFailure("Socket Closed")
			}
			ws.onerror = () => {
				if (URRwebSocket !== ws) return
				finish(null)
				if (ws.readyState < 3) ws.close()
				handleFailure("Socket Error")
			}
			ws.onmessage = (evt) => {
				if (URRwebSocket === ws) URRwebSocketOnInfo(evt)
			}
		} catch (err) {
			finish(null)
			handleFailure(err.message)
		}
	})

	return connectionPromise
}

async function URRwebSocketOnInfo(IncomingInfo) {
	const personal = usePersonalStore()
	if (IncomingInfo.data.slice(0, 16) === "MESSAGEFROMADIN=") alert(IncomingInfo.data.slice(16))
	if (IncomingInfo.data.slice(0, 9) === "NEWCHATTS") {
		if (IncomingInfo.data.slice(9) == personal.gameID) IO.reloadChatData()
	}
	if (IncomingInfo.data.slice(0, 9) === "NEWDATATS") {
		if (IncomingInfo.data.slice(9, -13) == personal.gameID) {
			let newTS = parseInt(IncomingInfo.data.slice(-13))
			if (newTS > personal.latestUpdate) {
				latestAnnouncedUpdate = Math.max(latestAnnouncedUpdate, newTS)
				// Advance the version only when the matching live position is imported.
				// Replay and pending saves defer this refresh without losing the update.
				await IO.checkForLatestData()
			} else if (newTS < personal.latestUpdate) URRwebSocket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
		}
	}
}

export async function refreshPendingGameUpdate() {
	const personal = usePersonalStore()
	if (latestAnnouncedUpdate > personal.latestUpdate) await IO.checkForLatestData()
}

export async function broadcastGameUpdate(existingPromise = null) {
	const personal = usePersonalStore()
	if (!personal.liveWS) return
	try {
		const socket = await (existingPromise || StartWebSocket())
		if (socket && socket.readyState === 1) socket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
	} catch (err) {
		console.warn("URR broadcast failed:", err)
	}
}

export async function broadcastChatUpdate() {
	const personal = usePersonalStore()
	if (!personal.liveWS) return
	try {
		const socket = await StartWebSocket()
		if (socket && socket.readyState === WebSocket.OPEN) socket.send("NEWCHATTS" + String(personal.gameID))
	} catch (err) {
		console.warn("URR chat broadcast failed:", err)
	}
}
