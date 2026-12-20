/** Highlight board targets for one history entry (replay or history click). */
import * as rf from "./ROWreference"
import { expandAction, expandHistoryAction } from "./ROWserialize"
import * as model from "./ROWmodel"
import { useModelStore } from "../stores/ROWstore"

function add(list, value) {
	if (value === undefined || value === null || value === "") return
	if (!list.includes(value)) list.push(value)
}

function collectAction(action, out) {
	if (!action) return
	if (Array.isArray(action.steps)) {
		if (action.from) add(out.locations, action.from)
		for (const step of action.steps) add(out.locations, step)
	}
	if (action.city) add(out.cities, action.city)
	if (action.town) add(out.towns, action.town)
	if (action.location) add(out.locations, action.location)
	if (action.from) add(out.locations, action.from)
	if (typeof action.station === "number") add(out.stations, action.station)
	if (typeof action.to === "string") add(out.tos, action.to)
	if (typeof action.position === "string") add(out.spaces, action.position)
}

export function actionTargets(entry, paramsOverride) {
	const out = { locations: [], cities: [], towns: [], stations: [], spaces: [], tos: [] }
	if (!Array.isArray(entry)) return out
	const event = entry[0]
	if (!rf.actionTypeByCode(event)) return out
	const params = paramsOverride ?? entry[3] ?? []
	const actions = [expandHistoryAction(event, params[0]), ...params.slice(1).map((payload) => payload && expandAction(payload))]
	for (const action of actions) collectAction(action, out)
	return out
}

export function highlightHistoryEntry(historyIndex) {
	const store = useModelStore()
	store.clearHistoryHighlights()
	const entry = store.history[historyIndex]
	if (!entry) return
	const playerName = entry[1] === -1 ? null : model.playerNameByIndex(entry[1])
	const hidden = playerName ? store.hiddenHistory?.[playerName]?.find(([index]) => index === historyIndex) : null
	const targets = actionTargets(entry, hidden ? hidden[1] : entry[3])
	store.historyHighlights.locations.push(...targets.locations)
	store.historyHighlights.cities.push(...targets.cities)
	store.historyHighlights.towns.push(...targets.towns)
	store.historyHighlights.stations.push(...targets.stations)
	store.historyHighlights.spaces.push(...targets.spaces)
	store.historyHighlights.tos.push(...targets.tos)
	const hasTarget = targets.locations.length + targets.cities.length + targets.towns.length + targets.stations.length + targets.spaces.length + targets.tos.length > 0
	if (!hasTarget && playerName) store.historyHighlights.playerName = playerName
}

/**
 * Group history indexes into turns: one player's actions up to and including their END_TURN (SKIP is a mid-turn step).
 * System events (undo, resign, ...) are their own `{ system: true }` groups and close an open turn.
 */
export function groupTurns(history, hide = new Set()) {
	const groups = []
	let open = null
	history.forEach((entry, index) => {
		if (hide.has(index)) return
		const [event, player] = entry
		if (!rf.actionTypeByCode(event) && event !== rf.HIST_END_TURN && event !== rf.HIST_SKIP) {
			open = null
			groups.push({ system: true, player, indexes: [index] })
			return
		}
		if (!open || open.player !== player) groups.push((open = { player, indexes: [] }))
		open.indexes.push(index)
		if (event === rf.HIST_END_TURN) open = null
	})
	return groups
}

/** Indexes an UNDO cancelled, plus the UNDO rows themselves: mirrors the replay's frame stack. */
export function undoneIndexes(history) {
	const steps = []
	const gone = new Set()
	history.forEach(([event], index) => {
		if (event !== rf.HIST_UNDO) return void steps.push(index)
		gone.add(index)
		if (steps.length) gone.add(steps.pop())
	})
	return gone
}
