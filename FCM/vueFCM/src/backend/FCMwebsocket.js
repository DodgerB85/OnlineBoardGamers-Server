import { useModelStore } from "../stores/FCMstore.js"
import { usePersonalStore } from "../stores/FCMpersonal.js"

import * as IO from "./FCM_IO"
import * as rf from "../js/FCMreference.js"
import { retryDelay, createFallbackPoller, bindResyncOnFocus } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"

export var FCMwebSocket = null
let FCMconnectionPromise = null // Track the in-progress connection
let FCMretryCount = 0
let FCMretryTimer = null
let FCMfocusBound = false
const FCM_CONNECT_TIMEOUT = 4000

const fallbackPoller = createFallbackPoller(() => IO.checkForLatestData())

function clearRetry() {
	if (FCMretryTimer) {
		clearTimeout(FCMretryTimer)
		FCMretryTimer = null
	}
}

function scheduleRetry() {
	if (FCMretryTimer) return
	const delay = retryDelay(FCMretryCount)
	FCMretryCount += 1
	FCMretryTimer = setTimeout(() => {
		FCMretryTimer = null
		StartWebSocket()
	}, delay)
}

export async function StartWebSocket() {
	const personal = usePersonalStore()
	// 1. If already open, return immediately
	if (FCMwebSocket && FCMwebSocket.readyState === 1) {
		fallbackPoller.stop()
		return FCMwebSocket
	}

	// 2. If currently connecting, return the existing promise
	if (FCMconnectionPromise) {
		return FCMconnectionPromise
	}

	if (!FCMfocusBound) {
		FCMfocusBound = true
		bindResyncOnFocus(() => IO.checkForLatestData())
	}
	clearRetry()

	// 3. Create a new connection promise
	let resolvePromise
	const promise = new Promise((resolve) => {
		resolvePromise = resolve
	})
	FCMconnectionPromise = promise

	let settled = false
	let failed = false
	let connectionTimeout = null

	const finish = (socket) => {
		if (settled) return
		settled = true
		if (connectionTimeout) clearTimeout(connectionTimeout)
		connectionTimeout = null
		if (FCMconnectionPromise === promise) FCMconnectionPromise = null
		resolvePromise(socket)
	}

	const handleFailure = () => {
		if (failed) return
		failed = true
		const personal = usePersonalStore()
		personal.WSstatus = "WSdisconnected"
		fallbackPoller.start()
		scheduleRetry()
	}

	connectionTimeout = setTimeout(() => {
		const stale = FCMwebSocket
		finish(null)
		handleFailure()
		if (stale && stale.readyState < 3) stale.close()
	}, FCM_CONNECT_TIMEOUT)

	try {
		const previous = FCMwebSocket
		if (previous && previous.readyState < 3) previous.close()
		const ws = new WebSocket("wss://wss.s3.sitereview.io/ws/HomeFCMchannel" + String(personal.gameID) + "/")
		FCMwebSocket = ws

		ws.onopen = function () {
			if (FCMwebSocket !== ws) return
			if (settled) {
				ws.close()
				return
			}
			clearRetry()
			FCMretryCount = 0
			fallbackPoller.stop()
			FCMwebSocketOnOpen()
			finish(ws)
		}

		ws.onclose = function () {
			if (FCMwebSocket !== ws) return
			finish(null)
			handleFailure()
		}

		ws.onerror = function () {
			if (FCMwebSocket !== ws) return
			finish(null)
			handleFailure()
			if (ws.readyState < 3) ws.close()
		}

		ws.onmessage = function (evt) {
			if (FCMwebSocket === ws) FCMwebSocketOnInfo(evt)
		}
	} catch (err) {
		finish(null)
		handleFailure()
	}

	return promise
}

function FCMwebSocketOnOpen() {
	const personal = usePersonalStore()
	personal.WSstatus = "WSconnected"
	personal.liveWS = true
	IO.checkForLatestData()
	// A save made while the socket was down was never announced; equal versions are ignored.
	broadcastGameUpdate()
}

async function FCMwebSocketOnInfo(IncomingInfo) {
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

	// UNCOMMENT ONCE RESIGN IS FIXED
	if (personal.pov >= 0 && store.players[personal.pov].displayName == rf.BOT_NAME && !personal.name.includes(rf.TOURNAMENT_ADMIN_NAME) && store.gameflow.phase != rf.PHASE_GAME_OVER) {
		// TODO clear actions
		return
	}
	if (IncomingInfo.data.slice(0, 9) === "NEWDATATS") {
		if (IncomingInfo.data.slice(9, -13) == personal.gameID) {
			let newTS = parseInt(IncomingInfo.data.slice(-13))
			let latestUpdate = Number(personal.latestUpdate)
			if (newTS > latestUpdate) {
				await IO.checkForLatestData()
			} else if (newTS < latestUpdate && FCMwebSocket && FCMwebSocket.readyState === 1) {
				FCMwebSocket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
			}
		}
	}
}

export async function broadcastGameUpdate() {
	const personal = usePersonalStore()
	// Only attempt if we want live updates
	if (!personal.liveWS) return

	try {
		// This will either return the open socket instantly
		// or wait for the connection to finish.
		const socket = await StartWebSocket()

		if (socket && socket.readyState === 1) {
			socket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
		}
	} catch (err) {
		console.warn("FCM Broadcast failed:", err)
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
