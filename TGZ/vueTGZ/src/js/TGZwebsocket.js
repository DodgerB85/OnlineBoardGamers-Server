import { useModelStore } from "../stores/TGZstore.js"
import { usePersonalStore } from "../stores/TGZpersonal.js"

import * as IO from "./TGZ_IO"
import { retryDelay, createFallbackPoller, bindResyncOnFocus } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"

export var TGZwebSocket
let TGZconnectionPromise = null // Track the in-progress connection

/*export async function StartWebSocket() {
	const personal = usePersonalStore()
	// 1. If already open, return immediately
	if (TGZwebSocket && TGZwebSocket.readyState === 1) {
		return TGZwebSocket
	}

	// 2. If currently connecting, return the existing promise
	if (TGZconnectionPromise) {
		return TGZconnectionPromise
	}

	// 3. Create a new connection promise
	TGZconnectionPromise = new Promise((resolve, reject) => {
		if (typeof TGZwebSocket !== "undefined" && TGZwebSocket.readyState === 0) {
			// Already in native connecting state, just attach listeners
		} else {
			if (TGZwebSocket) TGZwebSocket.close()
			let ChannelNumber = personal.gameID
			let wsUri = "wss://wss.s3.sitereview.io/ws/HomeTGZchannel" + String(ChannelNumber) + "/"
			TGZwebSocket = new WebSocket(wsUri)
		}

		TGZwebSocket.onopen = function (evt) {
			TGZconnectionPromise = null // Clear promise on success
			TGZwebSocketOnOpen(evt)
			resolve(TGZwebSocket)
		}

		TGZwebSocket.onclose = function (evt) {
			TGZconnectionPromise = null
			TGZwebSocketOnClose(evt)
		}

		TGZwebSocket.onerror = function (evt) {
			TGZconnectionPromise = null
			TGZwebSocketOnError(evt)
			reject(evt)
		}

		TGZwebSocket.onmessage = function (evt) {
			TGZwebSocketOnInfo(evt)
		}
	})

	return TGZconnectionPromise
}*/

let retryCount = 0
let retryTimer = null
let focusBound = false
const CONNECT_TIMEOUT = 4000

const fallbackPoller = createFallbackPoller(() => IO.checkForLatestData())

function clearRetry() {
	if (retryTimer) {
		clearTimeout(retryTimer)
		retryTimer = null
	}
}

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

	if (TGZwebSocket && TGZwebSocket.readyState === 1) {
		fallbackPoller.stop()
		return TGZwebSocket
	}
	if (TGZconnectionPromise) return TGZconnectionPromise

	if (!focusBound) {
		focusBound = true
		bindResyncOnFocus(() => IO.checkForLatestData())
	}
	clearRetry()

	let resolvePromise
	const promise = new Promise((resolve) => {
		resolvePromise = resolve
	})
	TGZconnectionPromise = promise

	let settled = false
	let failed = false
	let connectionTimeout = null

	const finish = (socket) => {
		if (settled) return
		settled = true
		if (connectionTimeout) clearTimeout(connectionTimeout)
		connectionTimeout = null
		if (TGZconnectionPromise === promise) TGZconnectionPromise = null
		resolvePromise(socket)
	}

	const handleFailure = (reason) => {
		if (failed) return
		failed = true
		console.warn(`WS Attempt failed: ${reason}`)
		personal.WSstatus = "WSdisconnected"
		fallbackPoller.start()
		scheduleRetry()
	}

	connectionTimeout = setTimeout(() => {
		const stale = TGZwebSocket
		finish(null)
		handleFailure("Connection Timeout")
		if (stale && stale.readyState < 3) stale.close()
	}, CONNECT_TIMEOUT)

	try {
		const previous = TGZwebSocket
		if (previous && previous.readyState < 3) previous.close()
		const ws = new WebSocket("wss://wss.s3.sitereview.io/ws/HomeTGZchannel" + String(personal.gameID) + "/")
		TGZwebSocket = ws

		ws.onopen = function () {
			if (TGZwebSocket !== ws) return
			if (settled) {
				ws.close()
				return
			}
			clearRetry()
			retryCount = 0
			fallbackPoller.stop()
			TGZwebSocketOnOpen()
			finish(ws)
		}

		ws.onclose = function () {
			if (TGZwebSocket !== ws) return
			finish(null)
			handleFailure("Socket Closed")
		}

		ws.onerror = function () {
			if (TGZwebSocket !== ws) return
			finish(null)
			handleFailure("Socket Error (Blocked)")
			if (ws.readyState < 3) ws.close()
		}

		ws.onmessage = function (evt) {
			if (TGZwebSocket === ws) TGZwebSocketOnInfo(evt)
		}
	} catch (err) {
		finish(null)
		handleFailure(err.message)
	}

	return promise
}

async function TGZwebSocketOnOpen() {
	const personal = usePersonalStore()
	personal.WSstatus = "WSconnected"
	personal.liveWS = true
	IO.checkForLatestData()
	// A save made while the socket was down was never announced; equal versions are ignored.
	broadcastGameUpdate()
}

async function TGZwebSocketOnInfo(IncomingInfo) {
	const store = useModelStore()
	const personal = usePersonalStore()

	if (IncomingInfo.data.slice(0, 16) === "MESSAGEFROMADIN=") {
		alert(IncomingInfo.data.slice(16))
	}

	if (IncomingInfo.data.slice(0, 9) === "NEWCHATTS") {
		if (IncomingInfo.data.slice(9) == personal.gameID) {
			IO.reloadChatData()
		}
	}

	if (IncomingInfo.data.slice(0, 9) === "NEWDATATS") {
		if (IncomingInfo.data.slice(9, -13) == personal.gameID) {
			var newTS = parseInt(IncomingInfo.data.slice(-13))
			let latestUpdate = Number(personal.latestUpdate)
			if (newTS > latestUpdate) {
				await IO.checkForLatestData()
			} else if (newTS < latestUpdate && TGZwebSocket && TGZwebSocket.readyState === 1) {
				TGZwebSocket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
			}
		}
	}
}

export async function broadcastGameUpdate(existingPromise = null) {
	const personal = usePersonalStore()
	if (!personal.liveWS) return

	try {
		// If we already started connecting in the previous function, use that.
		// Otherwise, start a new check.
		const socket = await (existingPromise || StartWebSocket())

		if (socket && socket.readyState === 1) {
			socket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
		}
	} catch (err) {
		console.warn("AQY Broadcast failed:", err)
	}
}

export async function broadcastChatUpdate() {
	const personal = usePersonalStore()
	if (!personal.liveWS) return
	try {
		const socket = await StartWebSocket()
		if (socket && socket.readyState === 1) socket.send("NEWCHATTS" + String(personal.gameID))
	} catch (err) {
		console.warn("TGZ chat broadcast failed:", err)
	}
}
