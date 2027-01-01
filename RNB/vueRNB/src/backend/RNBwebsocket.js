import { useModelStore } from "../stores/RNBstore.js"
import { usePersonalStore } from "../stores/RNBpersonal.js"

import * as IO from "./RNB_IO"
//import * as funcs from "../js/RNBfuncs"
//import * as rf from "../js/RNBreference.js"
//import * as model from "../js/RNBmodel"
import { retryDelay, createFallbackPoller, bindResyncOnFocus } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"

export var RNBwebSocket

// Add a variable to track the "connecting" promise
let RNBconnectionPromise = null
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

	if (RNBwebSocket && RNBwebSocket.readyState === 1) {
		fallbackPoller.stop()
		return RNBwebSocket
	}
	if (RNBconnectionPromise) return RNBconnectionPromise

	if (!focusBound) {
		focusBound = true
		bindResyncOnFocus(() => IO.checkForLatestData())
	}
	clearRetry()

	let resolvePromise
	const promise = new Promise((resolve) => {
		resolvePromise = resolve
	})
	RNBconnectionPromise = promise

	let settled = false
	let failed = false
	let connectionTimeout = null

	const finish = (socket) => {
		if (settled) return
		settled = true
		if (connectionTimeout) clearTimeout(connectionTimeout)
		connectionTimeout = null
		if (RNBconnectionPromise === promise) RNBconnectionPromise = null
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
		const stale = RNBwebSocket
		finish(null)
		handleFailure("Connection Timeout")
		if (stale && stale.readyState < 3) stale.close()
	}, CONNECT_TIMEOUT)

	try {
		const previous = RNBwebSocket
		if (previous && previous.readyState < 3) previous.close()
		const ws = new WebSocket("wss://wss.s3.sitereview.io/ws/HomeRNBchannel" + String(personal.gameID) + "/")
		RNBwebSocket = ws

		ws.onopen = function () {
			if (RNBwebSocket !== ws) return
			if (settled) {
				ws.close()
				return
			}
			clearRetry()
			retryCount = 0
			fallbackPoller.stop()
			RNBwebSocketOnOpen()
			finish(ws)
		}

		ws.onclose = function () {
			if (RNBwebSocket !== ws) return
			finish(null)
			handleFailure("Socket Closed")
		}

		ws.onerror = function () {
			if (RNBwebSocket !== ws) return
			finish(null)
			handleFailure("Socket Error (Blocked)")
			if (ws.readyState < 3) ws.close()
		}

		ws.onmessage = function (evt) {
			if (RNBwebSocket === ws) RNBwebSocketOnInfo(evt)
		}
	} catch (err) {
		finish(null)
		handleFailure(err.message)
	}

	return promise
}

function RNBwebSocketOnOpen() {
	const personal = usePersonalStore()
	personal.WSstatus = "WSconnected"
	personal.liveWS = true
	IO.checkForLatestData()
	// A save made while the socket was down was never announced; equal versions are ignored.
	broadcastGameUpdate()
}

async function RNBwebSocketOnInfo(IncomingInfo) {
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
			let newTS = parseInt(IncomingInfo.data.slice(-13))
			let latestUpdate = Number(personal.latestUpdate)
			if (newTS > latestUpdate) {
				await IO.checkForLatestData()
			} else if (newTS < latestUpdate && RNBwebSocket && RNBwebSocket.readyState === 1) {
				RNBwebSocket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
			}
		}
	}

	if (IncomingInfo.data.slice(0, 9) === "NEWDATATT") {
		if (IncomingInfo.data.slice(9) == personal.gameID) {
			// A trade changed resources, so clear the cached wonder goods list
			// so the reload recomputes it from the fresh game data.
			store.context.resIDsOnHomeTile.splice(0)
			store.context.resIDsInWonderBrick.splice(0)
			await IO.reloadTradeData()
			await IO.checkForLatestData()
		}
	}

	if (IncomingInfo.data.slice(0, 9) === "NEWNOTETS") {
		if (IncomingInfo.data.slice(9) == personal.gameID) {
			await IO.checkForLatestData()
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
		// StartWebSocket() returns the socket immediately if open,
		// or waits for the connection if it's currently opening.
		const socket = await StartWebSocket()

		if (socket && socket.readyState === WebSocket.OPEN) {
			socket.send("NEWCHATTS" + String(personal.gameID))
		}
	} catch (err) {
		console.warn("Chat broadcast failed:", err)
	}
}

export async function broadcastTradeUpdate() {
	const personal = usePersonalStore()
	if (!personal.liveWS) return
	try {
		const socket = await StartWebSocket()
		if (socket && socket.readyState === WebSocket.OPEN) {
			socket.send("NEWDATATT" + String(personal.gameID))
		}
	} catch (err) {
		console.warn("Trade broadcast failed:", err)
	}
}

export async function broadcastNotesUpdate() {
	const personal = usePersonalStore()
	if (!personal.liveWS) return
	try {
		const socket = await StartWebSocket()
		if (socket && socket.readyState === WebSocket.OPEN) {
			socket.send("NEWNOTETS" + String(personal.gameID))
		}
	} catch (err) {
		console.warn("Notes broadcast failed:", err)
	}
}
