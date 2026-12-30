import { getStatusBannerLabels } from "./statusBannerLabels.js"

let lastMyTurn = null
let baseTitle = null
let baseFavicon = null
let faviconApplied = false
let faviconTurn = false

function locale() {
	return (typeof window !== "undefined" && (window.initData?.locale || document.documentElement.lang)) || "en"
}

function playTurnSound(audioType) {
	if (typeof Audio === "undefined" || !(audioType === 1 || audioType === 2)) return
	const src = audioType === 2 ? "/static/Lobby/common/sounds/bell.mp3" : "/static/Lobby/common/sounds/beep.mp3"
	const audio = new Audio(src)
	audio.play().catch(() => {})
}

function showTurnNotification({ gameName, icon }) {
	if (typeof Notification === "undefined" || Notification.permission !== "granted") return
	if (!document.hidden) return
	const title = getStatusBannerLabels(locale()).turnAlert
	const body = gameName ? gameName : ""
	const options = { body, tag: "OBGgame" }
	if (icon) options.icon = icon
	const notification = new Notification(title, options)
	notification.onclick = function () {
		window.focus()
		notification.close()
	}
}

function setFaviconTurnDot(on) {
	faviconTurn = on
	if (typeof document === "undefined") return
	const link = document.querySelector("link[rel~='icon']")
	if (!link) return
	if (baseFavicon === null) baseFavicon = link.href
	if (!on) {
		if (faviconApplied) link.href = baseFavicon
		faviconApplied = false
		return
	}
	if (faviconApplied) return
	const url = baseFavicon
	if (!url) return
	const image = new Image()
	image.onload = function () {
		if (!faviconTurn) return
		try {
			const canvas = document.createElement("canvas")
			canvas.width = 32
			canvas.height = 32
			const ctx = canvas.getContext("2d")
			ctx.drawImage(image, 0, 0, 32, 32)
			ctx.beginPath()
			ctx.arc(23, 9, 7, 0, Math.PI * 2)
			ctx.fillStyle = "#d92b2b"
			ctx.fill()
			ctx.lineWidth = 2
			ctx.strokeStyle = "#ffffff"
			ctx.stroke()
			link.href = canvas.toDataURL("image/png")
			faviconApplied = true
		} catch {
			// Canvas can fail for a cross-origin icon; the title marker still works.
		}
	}
	image.src = url
}

export function shouldNotifyTurnChange(isMyTurn, { audioType = 0, gameName = "", icon = "" } = {}) {
	const now = Boolean(isMyTurn)
	if (lastMyTurn === null) {
		lastMyTurn = now
		return false
	}
	const was = lastMyTurn
	lastMyTurn = now
	if (was !== false || !now) return false
	playTurnSound(audioType)
	showTurnNotification({ gameName, icon })
	return true
}

export function setTabTurnSignal(yourTurn, { gameName = "" } = {}) {
	if (typeof document === "undefined") return
	if (baseTitle === null) baseTitle = document.title
	document.title = yourTurn ? `(1) ${baseTitle}` : baseTitle
	setFaviconTurnDot(Boolean(yourTurn))
}

export function resetTurnSignals() {
	lastMyTurn = null
}

export function turnSoundPreference() {
	if (typeof window === "undefined") return 0
	const value = window.initData?.yourTurnAudioType ?? window.initData?.liveNotification ?? 0
	const audioType = Number(value)
	return audioType === 1 || audioType === 2 ? audioType : 0
}
