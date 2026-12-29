import { useModelStore } from "../stores/AQYstore.js"
import { usePersonalStore } from "../stores/AQYpersonal.js"

import * as IO from "./AQY_IO"
import * as rf from "../js/AQYreference"
import i18n from "../i18n"
import { retryDelay, createFallbackPoller, bindResyncOnFocus } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"

export var AQYwebSocket
let AQYconnectionPromise = null // Track the in-progress connection
let retryCount = 0
let retryTimer = null
let focusBound = false

function isSocketOpen() {
	return Boolean(AQYwebSocket && AQYwebSocket.readyState === 1)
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
	console.warn(`AQY WS disconnected: ${reason}`)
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
	AQYwebSocket.send("NEWDATATS" + String(personal.gameID) + String(personal.latestUpdate))
}

export function StartWebSocket() {
	const personal = usePersonalStore()
	if (!focusBound) {
		focusBound = true
		bindResyncOnFocus(catchUp)
	}

	if (isSocketOpen()) return Promise.resolve(AQYwebSocket)
	if (AQYconnectionPromise) return AQYconnectionPromise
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
		if (AQYconnectionPromise === promise) AQYconnectionPromise = null
		resolveConnection(result)
	}

	const failAttempt = (reason) => {
		if (settled) return
		console.warn(`AQY WS Attempt ${retryCount + 1} failed: ${reason}`)
		detachSocket(AQYwebSocket)
		handleDisconnect(reason)
		finish(null)
	}

	connectionTimeout = setTimeout(() => failAttempt("Connection Timeout"), 4000)

	try {
		// Logic to prevent multiple native connections
		if (!(AQYwebSocket && AQYwebSocket.readyState === 0)) {
			detachSocket(AQYwebSocket)
			let wsUri = "wss://wss.s3.sitereview.io/ws/HomeAQYchannel" + String(personal.gameID) + "/"
			AQYwebSocket = new WebSocket(wsUri)
		}
		const socket = AQYwebSocket

		socket.onopen = (evt) => {
			if (settled || socket !== AQYwebSocket) return
			opened = true
			retryCount = 0
			clearRetryTimer()
			AQYwebSocketOnOpen(evt)
			finish(socket)
		}

		socket.onclose = () => {
			if (!settled) failAttempt("Socket Closed")
			else if (opened && socket === AQYwebSocket) {
				detachSocket(socket)
				handleDisconnect("Socket Closed")
			}
		}

		socket.onerror = () => {
			if (!settled) failAttempt("Socket Error (Blocked)")
			else if (opened && socket === AQYwebSocket) {
				detachSocket(socket)
				handleDisconnect("Socket Error (Blocked)")
			}
		}

		socket.onmessage = (evt) => AQYwebSocketOnInfo(evt)
	} catch (err) {
		failAttempt(err.message)
	}

	if (!settled) AQYconnectionPromise = promise
	return promise
}

async function AQYwebSocketOnOpen() {
	const personal = usePersonalStore()
	personal.WSstatus = "WSconnected"
	personal.liveWS = true
	poller.stop()
	catchUp()
	// A save made while the socket was down was never announced; equal versions are ignored.
	broadcastGameUpdate()
}

async function AQYwebSocketOnInfo(IncomingInfo) {
	const store = useModelStore()
	const personal = usePersonalStore()

	if (IncomingInfo.data.slice(0, 16) === "MESSAGEFROMADIN=") {
		rf.doAdminAlrt(IncomingInfo.data.slice(16))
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

	// Trade update
	if (IncomingInfo.data.slice(0, 9) === "NEWDATATT") {
		if (IncomingInfo.data.slice(9) == personal.gameID) {
			let relevantIncomingTradesCopy = JSON.parse(JSON.stringify(store.context.relevantIncomingTrades))
			let relevantOutgoingTradesCopy = JSON.parse(JSON.stringify(store.context.relevantOutgoingTrades))
			let irrelevantTradesCopy = JSON.parse(JSON.stringify(store.context.irrelevantTrades))
			let oldHistoryLength = store.history.length
			await IO.reloadTradeData()
			let differencesIncoming = compareArraysOfArrays(relevantIncomingTradesCopy, store.context.relevantIncomingTrades)
			let differencesOutgoing = compareArraysOfArrays(relevantOutgoingTradesCopy, store.context.relevantOutgoingTrades)
			let differencesIrrelevant = compareArraysOfArrays(irrelevantTradesCopy, store.context.irrelevantTrades)
			let newHistoryLength = store.history.length
			store.clearMessages()

			if (differencesIncoming.length === 0 && differencesOutgoing.length === 0 && differencesIrrelevant.length !== 0) {
				//store.gameMessages.errorText = "Other players have made a trade action. If a trade was accepted, it will show in your history"
				// Irrelevant trade added - show who proposes to who
				if (differencesIrrelevant[0].type === "added") {
					store.gameMessages.errorText = i18n.global.t("alerts.tradeProposedToOther", {
						proposer: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesIrrelevant[0].data[0]].colour) + `">${store.players[differencesIrrelevant[0].data[0]].displayName}</span></div>`,
						recipient: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesIrrelevant[0].data[1]].colour) + `">${store.players[differencesIrrelevant[0].data[1]].displayName}</span></div>`,
					})
					store.topMenuViews.WStradeToDisplay.push(...differencesIrrelevant[0].data)
				}
				// Irrelevant trade deleted - show if it was accepted or rejected
				else if (differencesIrrelevant[0].type === "deleted") {
					if (oldHistoryLength === newHistoryLength) {
						store.gameMessages.errorText = i18n.global.t("alerts.tradeRejectedFromOther", {
							recipient: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesIrrelevant[0].data[1]].colour) + `">${store.players[differencesIrrelevant[0].data[1]].displayName}</span></div>`,
							proposer: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesIrrelevant[0].data[0]].colour) + `">${store.players[differencesIrrelevant[0].data[0]].displayName}</span></div>`,
						})
						store.topMenuViews.WStradeToDisplay.push(...differencesIrrelevant[0].data)
					} else {
						store.gameMessages.successText = i18n.global.t("alerts.tradeAcceptedFromOther", {
							recipient: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesIrrelevant[0].data[1]].colour) + `">${store.players[differencesIrrelevant[0].data[1]].displayName}</span></div>`,
							proposer: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesIrrelevant[0].data[0]].colour) + `">${store.players[differencesIrrelevant[0].data[0]].displayName}</span></div>`,
						})
						store.topMenuViews.WStradeToDisplay.push(...differencesIrrelevant[0].data)
					}
				}
			} else if (differencesIncoming.length > 0) {
				// Change in incoming info
				if (differencesIncoming[0].type === "added") {
					store.gameMessages.successText = i18n.global.t("alerts.tradeSentToYou", {
						name: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesIncoming[0].data[0]].colour) + `">${store.players[differencesIncoming[0].data[0]].displayName}</span></div>`,
					})
					store.topMenuViews.WStradeToDisplay.push(...differencesIncoming[0].data)
				} else if (differencesIncoming[0].type === "deleted") {
					// THIS CAN HAPPEN IF SOMEONE ELSE ACCEPTED A TRADE TO THE ORIGINATOR
					store.gameMessages.errorText = i18n.global.t("alerts.tradeCancelledByOther", {
						name: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesIncoming[0].data[0]].colour) + `">${store.players[differencesIncoming[0].data[0]].displayName}</span></div>`,
					})
				}
			} else if (differencesOutgoing.length > 0) {
				// Change in incoming info
				if (differencesOutgoing[0].type === "added") {
					rf.doAdminAlrt("diff out add")
				} else if (differencesOutgoing[0].type === "deleted") {
					if (oldHistoryLength === newHistoryLength) store.gameMessages.errorText = i18n.global.t("alerts.tradeRejectedYours", { name: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesOutgoing[0].data[1]].colour) + `">${store.players[differencesOutgoing[0].data[1]].displayName}</span></div>` })
					else store.gameMessages.successText = i18n.global.t("alerts.tradeAcceptedYours", { name: `<div class="globalPlayerNameDiv"><span class="mainEntryPlayer` + personal.getCorrectedColour(store.players[differencesOutgoing[0].data[1]].colour) + `">${store.players[differencesOutgoing[0].data[1]].displayName}</span></div>` })
					store.topMenuViews.WStradeToDisplay.push(...differencesOutgoing[0].data)
				}
			}
		}
	}
}

function compareArraysOfArrays(arr1, arr2) {
	const differences = []

	// Find elements in arr1 that are not in arr2 (deleted elements)
	for (let subArr of arr1) {
		if (!arr2.some((subArr2) => JSON.stringify(subArr) === JSON.stringify(subArr2))) {
			differences.push({ type: "deleted", data: subArr })
		}
	}

	// Find elements in arr2 that are not in arr1 (added elements)
	for (let subArr of arr2) {
		if (!arr1.some((subArr1) => JSON.stringify(subArr) === JSON.stringify(subArr1))) {
			differences.push({ type: "added", data: subArr })
		}
	}

	return differences
}

/*function findObjectDifferences(obj1, obj2) {
	const differences = {}

	// Check properties in obj1
	for (let key in obj1) {
		if (obj1[key] !== obj2[key]) {
			differences[key] = [obj1[key], obj2[key]]
		}
	}

	// Check properties in obj2
	for (let key in obj2) {
		if (obj1[key] !== obj2[key] && !differences[key]) {
			differences[key] = [obj1[key], obj2[key]]
		}
	}

	return differences
}

function deepObjectDifference(obj1, obj2) {
	const diff = {}

	// Loop over all keys in obj1
	for (let key in obj1) {
		if (typeof obj1[key] === "object" && obj1[key] !== null) {
			// If the value is an object, recursively compare
			const nestedDiff = deepObjectDifference(obj1[key], obj2[key])
			if (Object.keys(nestedDiff).length > 0) {
				diff[key] = nestedDiff
			}
		} else if (obj1[key] !== obj2[key]) {
			// Values are different
			diff[key] = [obj1[key], obj2[key]]
		}
	}

	// Check for keys in obj2 not present in obj1
	for (let key in obj2) {
		if (!(key in obj1)) {
			diff[key] = [undefined, obj2[key]]
		}
	}

	return diff
}**/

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
		console.warn("AQY chat broadcast failed:", err)
	}
}
