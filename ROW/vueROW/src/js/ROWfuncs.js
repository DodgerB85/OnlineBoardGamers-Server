/**
 * ROW utility functions (serialization shims, detach, small helpers).
 * Mirrors the role of FCMfuncs / RNBfuncs.
 */
import { shuffle as coreShuffle } from "./ROWcore"
import { compactGameState, compactSerializedState, expandGameState, ROW_EXPORT_VERSION, serializeGame as serializeGameImpl, deserializeGame as deserializeGameImpl } from "./ROWserialize"
import { compress, decompress } from "../backend/ROW_IO"
import { useModelStore } from "../stores/ROWstore"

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
 * [version, compact state, history, turn, compact opening, display names].
 * `forGameOver` drops turn-only data (action stack, RNG state).
 */
export function exportROWmodel(game, rng, forGameOver = false) {
	const store = useModelStore()
	const payload = [
		ROW_EXPORT_VERSION,
		compactGameState(game, rng, { forGameOver }),
		store.history.slice(),
		store.turn,
		store.replayInitial ? compactSerializedState(store.replayInitial) : null,
		Object.keys(store.displayNames).length ? store.displayNames : null,
	]
	// Debug: inspect the exact JSON that gzip+base64 would hide.
	const detached = JSON.parse(JSON.stringify(payload))
	console.log("[ROW] history (oldest first)", detached[2])
	console.log("[ROW] pre-compressed export", detached)
	return compress(payload)
}

/** Read `exportROWmodel` output (plain JSON is accepted for old/debug payloads). */
export function importROWmodel(input) {
	if (typeof input !== "string") return input
	if (!input.trim()) return {}
	let parsed
	try {
		parsed = decompress(input)
	} catch {
		try {
			parsed = JSON.parse(input)
		} catch {
			return { corrupt: true }
		}
	}
	if (!Array.isArray(parsed)) return parsed
	if (parsed[0] !== ROW_EXPORT_VERSION) return { corrupt: true }
	const [, state, history, turn, replayInitial, displayNames] = parsed
	return {
		...expandGameState(state),
		history: Array.isArray(history) ? history : [],
		turn,
		replayInitial: replayInitial ? expandGameState(replayInitial) : null,
		displayNames: displayNames ?? undefined,
	}
}

export function booleanToInt(b) {
	return b ? 1 : 0
}

export function range(n) {
	return Array.from({ length: n }, (_, i) => i)
}
