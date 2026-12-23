/**
 * Replay positions are reconstructed in memory from compact history actions.
 */

import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import * as model from "./DDLmodel.js"
import * as IO from "../backend/DDL_IO.js"
import * as controller from "./DDLcontroller.js"
import { markRaw } from "vue"

// The live position captured when replay started. Every replay close path
// restores it before play continues.
let liveSnapshot = null

export function buildReplayData() {
	const store = useModelStore()
	store.replayData.splice(0)
	for (let index = 0; index < store.history.length; index++) {
		store.replayData.push(markRaw(model.getHistoryState(index)))
	}
	liveSnapshot = model.snapshotState()
	store.replayData.push(markRaw(liveSnapshot))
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
	let index = Math.min(store.replayStep - 1, store.history.length - 1)
	const current = model.getHistoryState(Math.min(store.replayStep, store.history.length - 1))
	const sameTurn = (snapshot, other) => snapshot.gameflow.turn === other.gameflow.turn && snapshot.gameflow.turnOrder[0] === other.gameflow.turnOrder[0]
	// Leave the currently displayed turn before looking for a previous own turn.
	while (index >= 0 && current?.gameflow.turnOrder[0] === personal.pov && sameTurn(model.getHistoryState(index), current)) index--
	for (; index >= 0; index--) {
		const snapshot = model.getHistoryState(index)
		if (snapshot.gameflow.turnOrder[0] !== personal.pov) continue
		while (index > 0 && sameTurn(model.getHistoryState(index - 1), snapshot)) index--
		return index
	}
	return null
}


export function diffHighlights(before, after) {
	const out = { planets: [], ships: [], highways: [], turns: [], pathways: [], cards: [] }
	if (!after) return out
	const beforePlayers = before?.players || []
	for (let i = 0; i < (after.players || []).length; i++) {
		const ship = after.players[i]?.ship
		const previousShip = beforePlayers[i]?.ship
		if (ship && JSON.stringify(ship) !== JSON.stringify(previousShip)) out.ships.push(i)
	}

	const previousPlanets = new Map((before?.board?.planets || []).map((planet) => [planet.id, planet]))
	for (const planet of after.board?.planets || []) {
		const previous = previousPlanets.get(planet.id)
		if (previous && JSON.stringify(previous) === JSON.stringify(planet)) continue
		out.planets.push(planet.id)
		for (const pathway of planet.pathways || []) out.pathways.push(`${planet.id}:${pathway.dir}:${pathway.owner}`)
	}

	const previousHighways = before?.board?.highways || {}
	const nextHighways = after.board?.highways || {}
	for (const node of new Set([...Object.keys(previousHighways), ...Object.keys(nextHighways)])) {
		if (previousHighways[node] !== nextHighways[node] && nextHighways[node] !== undefined) out.highways.push(node)
	}

	const previousColumns = before?.board?.consumerSlots || []
	const nextColumns = after.board?.consumerSlots || []
	for (let col = 0; col < nextColumns.length; col++) {
		const previousColumn = previousColumns[col] || []
		const nextColumn = nextColumns[col] || []
		for (let row = 0; row < Math.max(previousColumn.length, nextColumn.length); row++) {
			if (previousColumn[row] !== nextColumn[row]) out.cards.push(`${col}-${row}`)
		}
	}

	const previousCubes = before?.board?.turnCubes || []
	const nextCubes = after.board?.turnCubes || []
	if (JSON.stringify(previousCubes) !== JSON.stringify(nextCubes)) {
		for (const cube of nextCubes) {
			if (!previousCubes.some((previous) => previous.turn === cube.turn && previous.player === cube.player)) out.turns.push(cube.turn)
		}
	}
	return out
}

export function highlightFromSnapshots(before, after, playerIndex = -1) {
	const store = useModelStore()
	store.clearHistoryHelpers()
	const diff = diffHighlights(before, after)
	store.historyHelpers.planets.push(...diff.planets)
	store.historyHelpers.ships.push(...diff.ships)
	store.historyHelpers.highways.push(...diff.highways)
	store.historyHelpers.turns.push(...diff.turns)
	store.historyHelpers.pathways.push(...diff.pathways)
	store.historyHelpers.cards.push(...diff.cards)
	const boardChanged = diff.planets.length + diff.ships.length + diff.highways.length + diff.turns.length + diff.cards.length > 0
	if (!boardChanged && playerIndex >= 0) store.historyHelpers.player = playerIndex
}

export function highlightHistoryEntry(historyIndex) {
	const store = useModelStore()
	const entry = store.history[historyIndex]
	if (!entry) {
		store.clearHistoryHelpers()
		return
	}
	highlightFromSnapshots(model.getHistoryState(historyIndex - 1), model.getHistoryState(historyIndex), entry[1] ?? -1)
}

export function applyStep(step) {
	const store = useModelStore()
	if (store.replayData.length === 0) buildReplayData()
	if (step < 0) step = 0
	if (step >= store.replayData.length) step = store.replayData.length - 1
	store.replayStep = step
	model.applySnapshot(store.replayData[step])
	const entry = store.history[step]
	highlightFromSnapshots(step > 0 ? store.replayData[step - 1] : null, store.replayData[step], entry ? entry[1] : -1)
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
	store.clearHistoryHelpers()
	store.replayData.splice(0)
	store.replayStep = 0
	if (liveSnapshot) model.applySnapshot(liveSnapshot)
	liveSnapshot = null
	// Catch up on anything that arrived while the replay was open.
	controller.startPlayerTurn()
	IO.checkForLatestData()
}
