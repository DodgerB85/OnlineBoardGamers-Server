// Server I/O for TGT. The Rust engine owns moves; this keeps the bridge surface the copied UI expects.
import * as TGTengine from "./TGTengine"
import { useModelStore } from "../stores/TGZstore.js"
import { usePersonalStore } from "../stores/TGZpersonal.js"

export async function doSimpleSave() {
	return reloadGameData()
}

export async function replaceExternalTournamentPlayer() {
	return false
}

export async function saveGame() {
	const ok = await TGTengine.submitTurn()
	if (ok) (await import("./TGZcontroller")).startPlayerTurn()
	return ok
}

export async function sendChatMessage() {
	return false
}

export async function reloadGameData() {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.topMenuViews.showLoader = true
	try {
		await TGTengine.refreshPosition()
		;(await import("./TGZcontroller")).startPlayerTurn()
	} catch (error) {
		console.error("Error reloading TGT data", error)
	} finally {
		store.topMenuViews.showLoader = false
	}
}

export async function reloadChatData() {
	return false
}

export async function saveNotes() {
	return false
}

export async function loadRewind() {
	const store = useModelStore()
	store.topMenuViews.rewindErrorText = "Rewind is not available in TGT."
	store.topMenuViews.performingRewind = false
}

export async function resign() {
	return false
}

export async function kickout() {
	return false
}

export async function saveZoom(zoomLevel) {
	const store = useModelStore()
	if (zoomLevel) store.refSize = zoomLevel
	return true
}

export async function submitBug() {
	return false
}

export async function copyGameToNewPracticeGame() {
	return { response: false }
}

export async function saveAutoPass() {
	return false
}

export async function checkForLatestData() {
	return false
}

export function nudgeTourneyAdmins() {}

export async function castVote() {
	return false
}
