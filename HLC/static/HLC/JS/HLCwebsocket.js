var HLCwebSocket
var HLCconnectionPromise = null // Track the in-progress connection
var HLCretryCount = 0
var HLCretryTimer = null
var HLCfocusBound = false
var HLCfallbackPollTimer = null
var HLCfallbackPollRunning = false
const HLC_CONNECT_TIMEOUT = 4000
const HLC_POLL_INTERVAL = 15000
const HLC_RETRY_MAX_DELAY = 30000

function HLCRetryDelay(attempt) {
	var n = Math.max(0, Math.min(Number(attempt) || 0, 4))
	return Math.min(HLC_RETRY_MAX_DELAY, 2000 * Math.pow(2, n))
}

function setWSstatus(statusClass, statusText) {
	var statusElement = document.getElementById("WSstatus")
	if (!statusElement) return
	statusElement.className = statusClass
	statusElement.title = statusText
	statusElement.setAttribute("aria-label", statusText)
}

function HLCClearRetry() {
	if (HLCretryTimer) {
		clearTimeout(HLCretryTimer)
		HLCretryTimer = null
	}
}

function HLCScheduleRetry() {
	if (HLCretryTimer) return
	var delay = HLCRetryDelay(HLCretryCount)
	HLCretryCount += 1
	HLCretryTimer = setTimeout(function () {
		HLCretryTimer = null
		StartWebSocket()
	}, delay)
}

function HLCfallbackPoll() {
	if ((typeof document !== "undefined" && document.hidden) || HLCfallbackPollRunning) return
	HLCfallbackPollRunning = true
	Promise.resolve()
		.then(function () {
			return IO.checkForLatestData()
		})
		.catch(function () {})
		.then(function () {
			HLCfallbackPollRunning = false
		})
}

function HLCStartFallbackPolling() {
	if (HLCfallbackPollTimer === null) HLCfallbackPollTimer = setInterval(HLCfallbackPoll, HLC_POLL_INTERVAL)
}

function HLCStopFallbackPolling() {
	if (HLCfallbackPollTimer !== null) clearInterval(HLCfallbackPollTimer)
	HLCfallbackPollTimer = null
}

function HLCResyncOnFocus(resync) {
	if (typeof document === "undefined" || typeof window === "undefined") return
	var onVisible = function () {
		if (!document.hidden && document.visibilityState !== "hidden") resync()
	}
	var onOnline = function () {
		resync()
	}
	document.addEventListener("visibilitychange", onVisible)
	window.addEventListener("focus", onVisible)
	window.addEventListener("online", onOnline)
}

function HLCResyncLatest() {
	if (global.liveWS && typeof IO !== "undefined" && IO.checkForLatestData) IO.checkForLatestData()
}

async function StartWebSocket() {
	if (HLCwebSocket && HLCwebSocket.readyState === 1) {
		HLCStopFallbackPolling()
		return HLCwebSocket
	}
	if (HLCconnectionPromise) return HLCconnectionPromise

	if (!HLCfocusBound) {
		HLCfocusBound = true
		HLCResyncOnFocus(HLCResyncLatest)
	}
	HLCClearRetry()

	var resolvePromise
	var promise = new Promise(function (resolve) {
		resolvePromise = resolve
	})
	HLCconnectionPromise = promise

	var settled = false
	var failed = false
	var connectionTimeout = null

	function finish(socket) {
		if (settled) return
		settled = true
		if (connectionTimeout) clearTimeout(connectionTimeout)
		connectionTimeout = null
		if (HLCconnectionPromise === promise) HLCconnectionPromise = null
		resolvePromise(socket)
	}

	function handleFailure(reason) {
		if (failed) return
		failed = true
		console.warn("HLC WS connection failed: " + reason)
		setWSstatus("WSdisconnected", gettext("Disconnected"))
		HLCStartFallbackPolling()
		HLCScheduleRetry()
	}

	connectionTimeout = setTimeout(function () {
		var stale = HLCwebSocket
		finish(null)
		handleFailure("Connection Timeout")
		if (stale && stale.readyState < 3) stale.close()
	}, HLC_CONNECT_TIMEOUT)

	try {
		var previous = HLCwebSocket
		if (previous && previous.readyState < 3) previous.close()
		var ws = new WebSocket("wss://wss.s3.sitereview.io/ws/HomeHLCchannel" + String(global.gameID) + "/")
		HLCwebSocket = ws

		ws.onopen = function () {
			if (HLCwebSocket !== ws) return
			if (settled) {
				ws.close()
				return
			}
			HLCClearRetry()
			HLCretryCount = 0
			HLCStopFallbackPolling()
			HLCwebSocketOnOpen()
			finish(ws)
		}

		ws.onclose = function () {
			if (HLCwebSocket !== ws) return
			finish(null)
			handleFailure("Socket Closed")
		}

		ws.onerror = function () {
			if (HLCwebSocket !== ws) return
			finish(null)
			handleFailure("Socket Error (Blocked)")
			if (ws.readyState < 3) ws.close()
		}

		ws.onmessage = function (evt) {
			if (HLCwebSocket === ws) HLCwebSocketOnInfo(evt)
		}
	} catch (err) {
		finish(null)
		handleFailure(err.message)
	}

	return promise
}

function HLCwebSocketOnOpen() {
	setWSstatus("WSconnected", gettext("Connected"))
	IO.checkForLatestData()
	// A save made while the socket was down was never announced; equal versions are ignored.
	broadcastGameUpdate()
}

function HLCwebSocketClose() {
	if (HLCwebSocket) HLCwebSocket.close()
	setWSstatus("WSdisconnected", gettext("Disconnected"))
}

async function HLCwebSocketOnInfo(IncomingInfo) {
	if (IncomingInfo.data.slice(0, 16) === "MESSAGEFROMADIN=") {
		alert(IncomingInfo.data.slice(16))
	}

	if (IncomingInfo.data.slice(0, 9) === "NEWCHATTS") {
		if (IncomingInfo.data.slice(9) == global.gameID) {
			IO.refreshChat()
		}
	}

	// UNCOMMENT ONCE RESIGN IS FIXED
	if (global.pov != undefined && M.players[global.pov].name == "HcBot" && !SUPER_USERS.includes(global.name) && M.gameFlow.phase != PHASE_GAME_END_CHECK) {
		$("#actions").html("")
		return
	}
	if (IncomingInfo.data.slice(0, 9) === "NEWDATATS") {
		if (IncomingInfo.data.slice(9, -13) == global.gameID) {
			var newTS = parseInt(IncomingInfo.data.slice(-13))
			var latestUpdate = Number(global.latestUpdate)
			if (newTS > latestUpdate) {
				await IO.checkForLatestData()
			} else if (newTS < latestUpdate && HLCwebSocket && HLCwebSocket.readyState === 1) {
				HLCwebSocket.send("NEWDATATS" + String(global.gameID) + String(global.latestUpdate))
			}
		}
	}
}

async function broadcastGameUpdate(existingPromise = null) {
	try {
		// If we already started connecting in the previous function, use that.
		// Otherwise, start a new check.
		const socket = await (existingPromise || StartWebSocket())

		if (socket && socket.readyState === 1) {
			socket.send("NEWDATATS" + String(global.gameID) + String(global.latestUpdate))
		}
	} catch (err) {
		console.warn("HLC Broadcast failed:", err)
	}
}

/* exported broadcastChatUpdate */
async function broadcastChatUpdate() {
	if (!global.liveWS) return
	try {
		const socket = await StartWebSocket()
		if (socket && socket.readyState === 1) socket.send("NEWCHATTS" + String(global.gameID))
	} catch (err) {
		console.warn("HLC chat broadcast failed:", err)
	}
}
