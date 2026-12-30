import { usePersonalStore } from "../stores/BUSpersonal.js"
import * as IO from "./BUS_IO.js"
import { retryDelay, createFallbackPoller, bindResyncOnFocus } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"

export var BUSwebSocket
let BUSconnectionPromise = null // Track the in-progress connection
let retryCount = 0
let retryTimer = null
let focusBound = false

function isSocketOpen() {
	return Boolean(BUSwebSocket && BUSwebSocket.readyState === 1)
}

function clearRetryTimer() {
	if (retryTimer !== null) clearTimeout(retryTimer)
	retryTimer = null
}

function scheduleRetry() {
	if (retryTimer !== null) return
	const delay = retryDelay(retryCount)
	retryCount++
	retryTimer = setTimeout(() => {
		retryTimer = null
		StartWebSocket()
	}, delay)
}

function detachSocket(socket) {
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

function handleDisconnect(reason) {
	const personal = usePersonalStore()
	console.warn(`BUS WS disconnected: ${reason}`)
	personal.WSstatus = "WSdisconnected"
	poller.start()
	scheduleRetry()
}

function syncPoller() {
	if (isSocketOpen()) poller.stop()
	else poller.start()
}

async function catchUp() {
	syncPoller()
	await IO.checkForLatestData()
}

const poller = createFallbackPoller(catchUp)

function sendLatestUpdate() {
	if (!isSocketOpen()) return
	const personal = usePersonalStore()
	BUSwebSocket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
}

export function StartWebSocket() {
	const personal = usePersonalStore()
	if (!focusBound) {
		focusBound = true
		bindResyncOnFocus(catchUp)
	}

	if (isSocketOpen()) return Promise.resolve(BUSwebSocket)
	if (BUSconnectionPromise) return BUSconnectionPromise
	clearRetryTimer()

	let settled = false
	let opened = false
	let connectionTimeout = null
	let resolveConnection
	const promise = new Promise((resolve) => {
		resolveConnection = resolve
	})

	const finish = (result) => {
		if (settled) return
		settled = true
		clearTimeout(connectionTimeout)
		if (BUSconnectionPromise === promise) BUSconnectionPromise = null
		resolveConnection(result)
	}

	const failAttempt = (reason) => {
		if (settled) return
		console.warn(`BUS WS Attempt ${retryCount + 1} failed: ${reason}`)
		detachSocket(BUSwebSocket)
		handleDisconnect(reason)
		finish(null)
	}

	connectionTimeout = setTimeout(() => failAttempt("Connection Timeout"), 4000)

	try {
		// Logic to prevent multiple native connections
		if (!(BUSwebSocket && BUSwebSocket.readyState === 0)) {
			detachSocket(BUSwebSocket)
			let wsUri = "wss://wss.s3.sitereview.io/ws/HomeBUSchannel" + String(personal.gameID) + "/"
			BUSwebSocket = new WebSocket(wsUri)
		}
		const socket = BUSwebSocket

		socket.onopen = (evt) => {
			if (settled || socket !== BUSwebSocket) return
			opened = true
			retryCount = 0
			clearRetryTimer()
			BUSwebSocketOnOpen(evt)
			finish(socket)
		}

		socket.onclose = () => {
			if (!settled) failAttempt("Socket Closed")
			else if (opened && socket === BUSwebSocket) {
				detachSocket(socket)
				handleDisconnect("Socket Closed")
			}
		}

		socket.onerror = () => {
			if (!settled) failAttempt("Socket Error (Blocked)")
			else if (opened && socket === BUSwebSocket) {
				detachSocket(socket)
				handleDisconnect("Socket Error (Blocked)")
			}
		}

		socket.onmessage = (evt) => BUSwebSocketOnInfo(evt)
	} catch (err) {
		failAttempt(err.message)
	}

	if (!settled) BUSconnectionPromise = promise
	return promise
}

function BUSwebSocketOnOpen() {
	const personal = usePersonalStore()
	personal.WSstatus = "WSconnected"
	personal.liveWS = true
	poller.stop()
	catchUp()
	// A save made while the socket was down was never announced; equal versions are ignored.
	broadcastGameUpdate()
}

async function BUSwebSocketOnInfo(IncomingInfo) {
	const personal = usePersonalStore()

	//alert(JSON.stringify(IncomingInfo.data, null, 4));
	//alert(IncomingInfo.data.slice(0, 16))
	//alert(IncomingInfo.data.slice(16))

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
			const newTS = parseInt(IncomingInfo.data.slice(-13), 10)
			if (!Number.isFinite(newTS)) return
			const currentUpdate = Number(personal.latestUpdate) || 0
			if (newTS > currentUpdate) {
				await IO.checkForLatestData()
			} else if (newTS < currentUpdate) {
				sendLatestUpdate()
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
		console.warn("BUS Broadcast failed:", err)
	}
}

export async function broadcastChatUpdate() {
	const personal = usePersonalStore()
	if (!personal.liveWS) return
	try {
		const socket = await StartWebSocket()
		if (socket && socket.readyState === 1) socket.send("NEWCHATTS" + String(personal.gameID))
	} catch (err) {
		console.warn("BUS chat broadcast failed:", err)
	}
}
