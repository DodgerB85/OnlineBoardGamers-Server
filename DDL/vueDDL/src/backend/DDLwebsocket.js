/**
 * Live update websocket (enabled via personal.liveWS). The socket pushes one
 * catch-up fetch when it opens/reconnects; HTTP polling is only the fallback
 * when the socket is unavailable. Practice games never open it.
 */

import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import * as rf from "../js/DDLreference.js"
import * as IO from "./DDL_IO"

const WS_URL = "wss://wss.s3.sitereview.io/ws/HomeDDLchannel"
const CONNECT_TIMEOUT = 4000
const MAX_RETRIES = 13
const BASE_RETRY_DELAY = 2000

export var DDLwebSocket = null

let socketEnabled = false
let connectionPromise = null
let retryCount = 0
let retryTimer = null
let latestAnnouncedUpdate = 0

function isOpen(socket) {
	return Boolean(socket && socket.readyState === 1)
}

function clearSocket(socket) {
	if (!socket) return
	socket.onopen = null
	socket.onclose = null
	socket.onerror = null
	socket.onmessage = null
	try {
		if (socket.readyState < 2) socket.close()
	} catch {
		/* already closed */
	}
}

function scheduleReconnect(delay) {
	if (retryTimer) return
	retryTimer = setTimeout(() => {
		retryTimer = null
		StartWebSocket()
	}, delay)
	if (retryTimer && typeof retryTimer.unref === "function") retryTimer.unref()
}

function isPracticeGame(personal) {
	if (personal.trainingGame || personal.trainingOwner === true) return true
	const options = typeof window !== "undefined" ? window.initData?.startingOptions : null
	return Array.isArray(options) && options.includes(rf.SO_TRAINING_GAME)
}

export function StartWebSocket() {
	const personal = usePersonalStore()
	if (isPracticeGame(personal)) {
		personal.liveWS = false
		personal.WSstatus = "WSdisconnected"
		return Promise.resolve(null)
	}
	if (typeof window !== "undefined" && window.initData?.spoilerFree) {
		personal.liveWS = false
		personal.WSstatus = "WSdisconnected"
		return Promise.resolve(null)
	}
	if (!personal.gameID || personal.gameID < 0) return Promise.resolve(null)
	socketEnabled = true
	if (isOpen(DDLwebSocket)) {
		personal.liveWS = true
		return Promise.resolve(DDLwebSocket)
	}
	if (connectionPromise) return connectionPromise
	if (retryCount >= MAX_RETRIES) {
		personal.WSstatus = "WSdisconnected"
		personal.liveWS = false
		return Promise.resolve(null)
	}
	if (retryTimer) {
		clearTimeout(retryTimer)
		retryTimer = null
	}

	let settled = false
	let connectionAssigned = false
	const promise = new Promise((resolve) => {
		let opened = false
		let failed = false
		let timeout = null

		const finish = (result) => {
			if (settled) return
			settled = true
			if (timeout) clearTimeout(timeout)
			if (connectionAssigned && connectionPromise === promise) connectionPromise = null
			resolve(result)
		}

		const registerFailure = () => {
			personal.liveWS = false
			retryCount++
			if (retryCount < MAX_RETRIES) {
				personal.WSstatus = "WSconnecting"
				scheduleReconnect(BASE_RETRY_DELAY * Math.pow(2, retryCount - 1))
			} else {
				personal.WSstatus = "WSdisconnected"
			}
		}

		const fail = () => {
			if (failed) return
			failed = true
			registerFailure()
			finish(null)
		}

		timeout = setTimeout(() => {
			const current = DDLwebSocket
			fail()
			clearSocket(current)
		}, CONNECT_TIMEOUT)

		try {
			clearSocket(DDLwebSocket)
			DDLwebSocket = new WebSocket(WS_URL + String(personal.gameID) + "/")
			DDLwebSocket.onopen = () => {
				opened = true
				retryCount = 0
				if (retryTimer) {
					clearTimeout(retryTimer)
					retryTimer = null
				}
				personal.WSstatus = "WSconnected"
				personal.liveWS = true
				finish(DDLwebSocket)
				try {
					Promise.resolve(IO.checkForLatestData?.()).catch(() => {})
				} catch {
					/* catch-up fetch will be retried by the next notice */
				}
			}
			DDLwebSocket.onclose = () => {
				if (!opened) {
					fail()
				} else {
					personal.liveWS = false
					personal.WSstatus = "WSconnecting"
					registerFailure()
				}
			}
			DDLwebSocket.onerror = () => {
				if (!opened) {
					fail()
				} else {
					personal.liveWS = false
					personal.WSstatus = "WSdisconnected"
				}
			}
			DDLwebSocket.onmessage = (evt) => DDLwebSocketOnInfo(evt)
		} catch (err) {
			fail()
		}
	})
	if (!settled) {
		connectionPromise = promise
		connectionAssigned = true
	}
	return promise
}

async function DDLwebSocketOnInfo(IncomingInfo) {
	const data = IncomingInfo?.data
	if (typeof data !== "string") return
	const personal = usePersonalStore()
	if (data.slice(0, 16) === "MESSAGEFROMADIN=") {
		if (typeof window !== "undefined" && typeof window.alert === "function") window.alert(data.slice(16))
		return
	}
	if (data.slice(0, 9) === "NEWCHATTS") {
		if (data.slice(9) == personal.gameID && personal.name && personal.name !== "NAME") {
			try {
				Promise.resolve(IO.reloadChatData?.()).catch(() => {})
			} catch {
				/* chat reload failure is non-fatal */
			}
		}
		return
	}
	if (data.slice(0, 9) === "NEWDATATS") {
		const messageGameID = data.slice(9, -13)
		if (messageGameID != personal.gameID) return
		const newTS = parseInt(data.slice(-13), 10)
		if (!Number.isFinite(newTS)) return
		const current = Number(personal.latestUpdate) || 0
		if (newTS > current) {
			latestAnnouncedUpdate = Math.max(latestAnnouncedUpdate, newTS)
			// Import before advancing the version, and defer during replay or
			// an in-flight save rather than losing the update.
			await refreshPendingGameUpdate()
		} else if (newTS < current) {
			await broadcastGameUpdate()
		}
	}
}

export async function refreshPendingGameUpdate() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (latestAnnouncedUpdate <= (Number(personal.latestUpdate) || 0)) return
	if (personal.haltPlay || store.viewSettings.showReplay) return
	if (typeof IO.checkForLatestData !== "function") return
	await IO.checkForLatestData()
}

export async function broadcastGameUpdate(existingPromise = null) {
	const personal = usePersonalStore()
	if (isPracticeGame(personal)) return
	try {
		let socket = null
		if (existingPromise) socket = await existingPromise
		else if (isOpen(DDLwebSocket)) socket = DDLwebSocket
		else if (socketEnabled || personal.liveWS) socket = await StartWebSocket()
		if (isOpen(socket)) socket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
	} catch (err) {
		console.warn("DDL broadcast failed:", err)
	}
}

export async function broadcastChatUpdate() {
	const personal = usePersonalStore()
	if (isPracticeGame(personal)) return
	try {
		let socket = isOpen(DDLwebSocket) ? DDLwebSocket : null
		if (!socket && (socketEnabled || personal.liveWS)) socket = await StartWebSocket()
		if (isOpen(socket)) socket.send("NEWCHATTS" + String(personal.gameID))
	} catch (err) {
		console.warn("DDL chat broadcast failed:", err)
	}
}
