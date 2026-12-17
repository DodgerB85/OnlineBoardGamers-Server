/**
 * Replay: the history stores a full snapshot after every action, so stepping
 * through a replay is just applying the snapshot for that entry.
 */

import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import * as model from "./DDLmodel.js"
import * as IO from "../backend/DDL_IO.js"
import * as controller from "./DDLcontroller.js"

// The live position captured when replay started. Every replay close path
// restores it before play continues.
let liveSnapshot = null

export function buildReplayData() {
	const store = useModelStore()
	store.replayData.splice(0)
	let lastSnapshot = null
	for (const entry of store.history) {
		if (entry?.[2]) lastSnapshot = entry[2]
		store.replayData.push(lastSnapshot)
	}
	liveSnapshot = model.snapshotState()
	store.replayData.push(liveSnapshot)
	store.replayStep = store.replayData.length - 1
}

export function goToHistoryStep(historyIndex) {
	const store = useModelStore()
	if (!store.viewSettings.showReplay || historyIndex < 0 || historyIndex >= store.history.length) return
	applyStep(historyIndex)
}

export function previousOwnReplayIndex() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.pov < 0) return null
	for (let index = store.replayStep - 1; index >= 0; index--) {
		if (store.history[index]?.[1] === personal.pov) return index
	}
	return null
}

export function applyStep(step) {
	const store = useModelStore()
	if (store.replayData.length === 0) buildReplayData()
	if (step < 0) step = 0
	if (step >= store.replayData.length) step = store.replayData.length - 1
	store.replayStep = step
	model.applySnapshot(store.replayData[step])
}

export function performStep(amount) {
	const store = useModelStore()
	if (store.replayData.length === 0) buildReplayData()
	let target = store.replayStep
	if (amount === -99) target = 0
	else if (amount === -9) target -= 5
	else if (amount === -1) target--
	else if (amount === 1) target++
	else if (amount === 9) target += 5
	else if (amount === 99) target = store.replayData.length - 1
	applyStep(target)
}

export function exitReplay() {
	const store = useModelStore()
	store.viewSettings.showReplay = false
	store.replayData.splice(0)
	store.replayStep = 0
	if (liveSnapshot) model.applySnapshot(liveSnapshot)
	liveSnapshot = null
	// Catch up on anything that arrived while the replay was open.
	controller.startPlayerTurn()
	IO.checkForLatestData()
}
