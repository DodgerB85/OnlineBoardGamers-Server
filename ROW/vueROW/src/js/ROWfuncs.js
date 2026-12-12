/**
 * ROW utility functions (serialization shims, detach, small helpers).
 * Mirrors the role of FCMfuncs / RNBfuncs.
 */
import { shuffle as coreShuffle } from "./ROWcore"
import { applyCommonHidden, applyPlayerHidden, commonHiddenLoaded, compactCommonHidden, compactPlayerHidden, compactSerializedState, compactSetupRecipe, expandGameState, expandSetupRecipe, playerHiddenLoaded, serializeGame as serializeGameImpl, deserializeGame as deserializeGameImpl } from "./ROWserialize"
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
 * Persisted model split into public and hidden parts:
 * - `gameData`: gzip+base64 of
 *   [version, public compact state, history, turn, null, display names].
 *   Hidden arrays are null placeholders, so lengths/counts survive.
 * - `hiddenData`: { common, playerName, player, opening?, players? }. The server
 *   stores these opaquely; only the acting seat (or training/admin) sees them.
 * `forGameOver` drops turn-only data (action stack, RNG state).
 */
export function exportROWmodel(game, rng, forGameOver = false, { allPlayers = false, includeOpening = true, playerName = null, alsoPlayers = [], turn = true } = {}) {
	const store = useModelStore()
	const displayNames = Object.fromEntries(Object.entries(store.displayNames).filter(([name, value]) => name !== value))
	const serialized = serializeGame(game, rng)
	const actingPlayer = playerName ?? serialized.currentPlayer
	const opening =
		includeOpening && store.replayInitial
			? store.setupSeed != null && store.setupPlayers
				? compactSetupRecipe(store.replayInitial, store.setupSeed, store.setupPlayers)
				: compactSerializedState(store.replayInitial)
			: null
	const payload = [rf.EXPORT_VERSION, compactSerializedState(serialized, { forGameOver, hidden: true }), store.history.slice(), store.turn, null, Object.keys(displayNames).length ? displayNames : null]
	while (payload.length > 0 && payload[payload.length - 1] == null) payload.pop()
	const hiddenData = {
		// A viewer without the hidden payload sees public null placeholders. Omit those
		// blobs instead of overwriting the server's real hidden state with nulls.
		common: commonHiddenLoaded(serialized) ? compress(compactCommonHidden(serialized, { forGameOver })) : null,
		playerName: actingPlayer,
		player: playerHiddenLoaded(serialized, actingPlayer)
			? compress(
					compactPlayerHidden(serialized, actingPlayer, {
						turn: turn && !forGameOver,
						hiddenHistory: store.hiddenHistory[actingPlayer],
					}),
				)
			: null,
	}
	if (opening) hiddenData.opening = compress(opening)
	if (allPlayers) {
		hiddenData.players = Object.fromEntries(
			serialized.players
				.map((player) => [
					player.name,
					playerHiddenLoaded(serialized, player.name)
						? compactPlayerHidden(serialized, player.name, {
								turn: turn && player.name === serialized.currentPlayer && !forGameOver,
								hiddenHistory: store.hiddenHistory[player.name],
							})
						: null,
				])
				.filter(([, blob]) => blob != null)
				.map(([name, blob]) => [name, compress(blob)]),
		)
	} else if (alsoPlayers.length) {
		const names = new Set([actingPlayer, ...alsoPlayers])
		hiddenData.players = Object.fromEntries(
			[...names]
				.map((name) => [
					name,
					playerHiddenLoaded(serialized, name)
						? compactPlayerHidden(serialized, name, {
								turn: turn && name === serialized.currentPlayer && !forGameOver,
								hiddenHistory: store.hiddenHistory[name],
							})
						: null,
				])
				.filter(([, blob]) => blob != null)
				.map(([name, blob]) => [name, compress(blob)]),
		)
	}
	return { gameData: compress(payload), hiddenData }
}

/** Read `exportROWmodel` output and merge the viewer's hidden payload.
 *
 * A finished game only needs its final scoring/visual state and history on
 * load. Keep the compact opening untouched and expand it lazily if the viewer
 * opens replay, instead of rebuilding the full replay state on every page load.
 */
export function importROWmodel(input, hiddenInput = null, { finished = false } = {}) {
	if (!input || input.trim() === "" || input.trim() === "{}") return {}
	let parsed
	try {
		parsed = decompress(input)
	} catch {
		return { corrupt: true }
	}
	if (!Array.isArray(parsed) || parsed[0] !== rf.EXPORT_VERSION) return { corrupt: true }
	const state = expandGameState(parsed[rf.EXPORT_STATE])
	let hidden = hiddenInput
	if (typeof hidden === "string") {
		try {
			hidden = hidden.trim() ? JSON.parse(hidden) : null
		} catch {
			hidden = null
		}
	}
	if (hidden && typeof hidden === "object") {
		try {
			if (hidden.common) applyCommonHidden(state, decompress(hidden.common))
			if (hidden.playerName && hidden.player) applyPlayerHidden(state, hidden.playerName, decompress(hidden.player))
			for (const [name, blob] of Object.entries(hidden.players ?? {})) {
				if (blob) applyPlayerHidden(state, name, decompress(blob))
			}
		} catch {
			/* malformed hidden payload: keep the public state */
		}
	}
	const opening = hidden?.opening ? decompress(hidden.opening) : parsed[rf.EXPORT_OPENING]
	const history = parsed[rf.EXPORT_HISTORY]
	if (finished) {
		return {
			...state,
			history: Array.isArray(history) ? history : [],
			turn: parsed[rf.EXPORT_TURN],
			replayInitial: null,
			replayOpening: opening ?? null,
			setupSeed: null,
			setupPlayers: null,
			displayNames: parsed[rf.EXPORT_DISPLAY_NAMES] ?? undefined,
			finished: true,
		}
	}
	const recipe = Array.isArray(opening) && opening[0] === rf.SETUP_RECIPE
	const replayInitial = recipe ? expandSetupRecipe(opening, state) : opening ? expandGameState(opening) : null
	return {
		...state,
		history: Array.isArray(history) ? history : [],
		turn: parsed[rf.EXPORT_TURN],
		replayInitial,
		replayOpening: null,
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
	const compact = compactSerializedState(state, { hidden: true })
	const payload = [rf.EXPORT_VERSION, compact, [], turn, null, null]
	while (payload.length > 0 && payload[payload.length - 1] == null) payload.pop()
	return compress(payload)
}

export function booleanToInt(b) {
	return b ? 1 : 0
}

export function range(n) {
	return Array.from({ length: n }, (_, i) => i)
}
