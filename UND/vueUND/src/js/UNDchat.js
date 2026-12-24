import i18n from "../i18n"
import { usePersonalStore } from "../stores/UNDpersonal"

const ABSOLUTE_TIMESTAMP = 1e9

/** Local dd/mm/yyyy hh:mm:ss, accepting seconds or milliseconds. */
export function formatTimestamp(value) {
	const raw = Number(value)
	if (!Number.isFinite(raw) || raw <= 0) return ""
	const d = new Date(raw < 1e12 ? raw * 1000 : raw)
	const pad = (n) => String(n).padStart(2, "0")
	return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * Convert stored chat timestamps to absolute seconds and append the local
 * welcome message. New entries store seconds since the previous message; old
 * ROW entries stored absolute seconds or milliseconds and are still accepted.
 */
export function normalizeChat(entries) {
	const personal = usePersonalStore()
	const rawBase = Number(personal.gameCreationTimestamp)
	const base = rawBase > 1e12 ? rawBase / 1000 : rawBase || Math.round(Date.now() / 1000)
	const out = (Array.isArray(entries) ? entries : [])
		.filter((entry) => Array.isArray(entry) && entry[0] !== "WelcomeBot")
		.map((entry) => [entry[0], Number(entry[1]) || 0, entry[2]])

	let current = base
	for (let i = out.length - 1; i >= 0; i--) {
		const timestamp = out[i][1]
		if (timestamp > ABSOLUTE_TIMESTAMP) current = timestamp > 1e12 ? timestamp / 1000 : timestamp
		else current += timestamp
		out[i][1] = current
	}

	out.push(["WelcomeBot", base, i18n.global.t("und.chat.welcome")])
	return out
}

/** Seconds since the newest message, which is what the server stores. */
export function nextChatDelta(chatData, now = Date.now()) {
	const personal = usePersonalStore()
	let newest = chatData?.[0]?.[1] ?? Number(personal.gameCreationTimestamp)
	if (newest > 1e12) newest /= 1000
	return Math.max(0, Math.round(now / 1000 - newest))
}
