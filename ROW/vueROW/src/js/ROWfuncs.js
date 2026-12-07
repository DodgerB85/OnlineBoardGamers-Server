/**
 * ROW utility functions (serialization shims, detach, small helpers).
 * Mirrors the role of FCMfuncs / RNBfuncs.
 */
import { shuffle as coreShuffle } from "./ROWcore"
import { compactGameState, compactSerializedState, compactSetupRecipe, expandGameState, expandSetupRecipe, serializeGame as serializeGameImpl, deserializeGame as deserializeGameImpl } from "./ROWserialize"
import * as rf from "./ROWreference"
import { compress, decompress } from "../backend/ROW_IO"
import { useModelStore } from "../stores/ROWstore"

export { compactAction, compactHistoryActionParams, expandAction, expandHistoryAction } from "./ROWserialize"

export function shuffle(array, rnd) {
	return coreShuffle(array, rnd)
}

/** Deep detached copy of a JSON-able value. */
export function detach(value) {
	return JSON.parse(JSON.stringify(value))
}

/** Convert player-name ranking groups to server seat indexes (the order in initData.playerNames). */
export function finalPositionsFor(groups, seatNames) {
	return groups
		.map((group) => group.map((name) => seatNames.indexOf(name)).filter((index) => index >= 0))
		.filter((group) => group.length > 0)
}

export function serializeGame(game, rng) {
	return serializeGameImpl(game, rng)
}

export function deserializeGame(obj) {
	return deserializeGameImpl(obj)
}

/**
 * Persisted model: gzip+base64 of
 * [version, compact state, history, turn, opening recipe/state, display names].
 * `forGameOver` drops turn-only data (action stack, RNG state).
 */
export function exportROWmodel(game, rng, forGameOver = false) {
	const store = useModelStore()
	const displayNames = Object.fromEntries(Object.entries(store.displayNames).filter(([name, value]) => name !== value))
	const opening = store.replayInitial
		? store.setupSeed != null && store.setupPlayers
			? compactSetupRecipe(store.replayInitial, store.setupSeed, store.setupPlayers)
			: compactSerializedState(store.replayInitial)
		: null
	const payload = [
		rf.EXPORT_VERSION,
		compactGameState(game, rng, { forGameOver }),
		store.history.slice(),
		store.turn,
		opening,
		Object.keys(displayNames).length ? displayNames : null,
	]
	while (payload.length > 0 && payload[payload.length - 1] == null) payload.pop()
	// Debug: inspect the exact JSON that gzip+base64 would hide.
	const detached = JSON.parse(JSON.stringify(payload))
	console.log("[ROW] history (oldest first)", JSON.stringify(detached[rf.EXPORT_HISTORY]))
	console.log("[ROW] pre-compressed export", JSON.stringify(detached))
	return compress(payload)
}

/** Read `exportROWmodel` output. */
export function importROWmodel(input) {
	if (!input || input.trim() === "" || input.trim() === "{}") return {}
	let parsed
	try {
		parsed = decompress(input)
	} catch {
		return { corrupt: true }
	}
	if (!Array.isArray(parsed) || parsed[0] !== rf.EXPORT_VERSION) return { corrupt: true }
	const state = expandGameState(parsed[rf.EXPORT_STATE])
	const opening = parsed[rf.EXPORT_OPENING]
	const recipe = Array.isArray(opening) && opening[0] === rf.SETUP_RECIPE
	const replayInitial = recipe ? expandSetupRecipe(opening, state) : opening ? expandGameState(opening) : null
	const history = parsed[rf.EXPORT_HISTORY]
	return {
		...state,
		history: Array.isArray(history) ? history : [],
		turn: parsed[rf.EXPORT_TURN],
		replayInitial,
		setupSeed: recipe ? Number(opening[rf.SETUP_RECIPE_SEED]) : null,
		setupPlayers: recipe
			? (opening[rf.SETUP_RECIPE_PLAYERS] ?? [])
				.map((index) => state.players?.[index])
				.filter(Boolean)
				.map((player) => ({ ...player }))
			: null,
		displayNames: parsed[rf.EXPORT_DISPLAY_NAMES] ?? undefined,
	}
}

/** Encode an arbitrary snapshot as a copy-game payload (no setup seed). */
export function exportROWmodelFromState(state, turn) {
	const compact = compactSerializedState(state)
	const payload = [rf.EXPORT_VERSION, compact, [], turn, compact, null]
	while (payload.length > 0 && payload[payload.length - 1] == null) payload.pop()
	return compress(payload)
}

export function booleanToInt(b) {
	return b ? 1 : 0
}

export function range(n) {
	return Array.from({ length: n }, (_, i) => i)
}
