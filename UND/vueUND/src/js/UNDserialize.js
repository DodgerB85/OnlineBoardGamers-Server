import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import { compressJSON, decompressJSON } from "./UNDcompress.js"

export const EXPORT_VERSION = 1
export const EXPORT_FINISHED = 1
export const EXPORT_STATE = 2
export const EXPORT_HISTORY = 3
export const EXPORT_TURN = 4
export const EXPORT_DISPLAY_NAMES = 5

/** Clone the engine state for public transport, hiding hand/deck/eliminated card ids. */
export function publicState(state) {
	const copy = eng.clone(state)
	for (const seat of copy.seats) {
		delete seat.secret
		seat.hand = seat.hand.map(() => null)
		seat.deck = seat.deck.map(() => null)
		seat.eliminated = seat.eliminated.map(() => null)
	}
	return copy
}

export function hiddenSeatForSave(state, seat) {
	const player = state.seats[seat]
	if (!player.secret || player.hand.some((id) => id === null)) return null
	return {
		hand: [...player.hand],
		deck: [...player.deck],
		eliminated: [...player.eliminated],
		canControl: !!player.canControl,
		secret: {
			setupSeed: player.secret.setupSeed,
			rngState: player.secret.rngState,
			initChoice: player.secret.initChoice ? { ...player.secret.initChoice } : null,
			hiddenHistory: eng.clone(player.secret.hiddenHistory ?? []),
		},
	}
}

export function buildOpening(state) {
	const seeds = [0, 1].map((seat) => state.seats[seat]?.secret?.setupSeed)
	if (seeds.some((seed) => seed === undefined || seed === null)) return null
	return { scenario: state.scenario, seeds: seeds.map((seed) => Number(seed) >>> 0) }
}

/** Derive the game-over state for games ended on the server (resign/kickout). */
export function applyServerFinish(state, history) {
	if (!state || state.phase === rf.PHASE.GAME_OVER) return state
	let reason = null
	let loser = null
	for (let index = history.length - 1; index >= 0; index--) {
		const row = history[index]
		const event = row?.[0]
		if (event !== rf.HIST_RESIGN && event !== rf.HIST_KICKOUT) continue
		reason = event === rf.HIST_RESIGN ? "RESIGN" : "KICKOUT"
		loser = row[1]
		break
	}
	if (!reason) return state
	state.phase = rf.PHASE.GAME_OVER
	state.pending = null
	state.active = null
	state.current = null
	state.winner = loser === 0 || loser === 1 ? 1 - loser : null
	state.winReason = reason
	state.winInfo = null
	return state
}

/** Merge hidden initiative details into copied history rows for finished-game replay. */
export function prepareFinishedHistory(history, state) {
	const copy = history.map((row) => (row ? [...row] : row))
	for (const seat of [0, 1]) {
		for (const detail of state.seats[seat]?.secret?.hiddenHistory ?? []) {
			const row = copy[detail.index]
			if (!row) continue
			row[3] = { ...(row[3] ?? {}), cardId: detail.cardId, nonce: detail.nonce }
		}
	}
	return copy
}

/**
 * Export the persisted payload and hidden envelope.
 * `gameData` is [version, finished, state, history, turn, displayNames?].
 * `hiddenData` contains compressed per-seat blobs (active games) or `opening` (finished games).
 */
export function exportModel(state, history, options = {}) {
	const { forGameOver = false, turn = 1, displayNames = {}, viewerName = null, allPlayers = false, includeOpening = false, opening = null } = options
	const isFinished = forGameOver || state.phase === rf.PHASE.GAME_OVER || !!options.finished
	let payloadState
	if (isFinished) {
		payloadState = eng.clone(state)
		for (const seat of payloadState.seats) delete seat.secret
	} else {
		payloadState = publicState(state)
	}
	const payload = [EXPORT_VERSION, isFinished, payloadState, eng.clone(history), turn]
	const names = Object.fromEntries(Object.entries(displayNames ?? {}).filter(([key, value]) => key !== value))
	if (Object.keys(names).length) payload.push(names)
	const hiddenData = {}
	if (isFinished) {
		const openingRecipe = opening ?? buildOpening(state)
		if (openingRecipe) hiddenData.opening = compressJSON(openingRecipe)
		hiddenData.finalReveal = true
	} else {
		const playerName = viewerName
		if (playerName) hiddenData.playerName = playerName
		if (allPlayers || options.players) {
			hiddenData.players = {}
			for (const [name, seat] of Object.entries(options.players ?? {})) {
				const blob = hiddenSeatForSave(state, seat)
				if (blob) hiddenData.players[name] = compressJSON(blob)
			}
		} else if (playerName) {
			const seat = options.viewerSeat ?? 0
			const blob = hiddenSeatForSave(state, seat)
			if (blob) hiddenData.player = compressJSON(blob)
		}
		if (includeOpening) {
			const openingRecipe = opening ?? buildOpening(state)
			if (openingRecipe) hiddenData.opening = compressJSON(openingRecipe)
		}
	}
	return { gameData: compressJSON(payload), hiddenData }
}

export function decodeGameData(gameData) {
	if (!gameData || gameData.trim() === "" || gameData.trim() === "{}") return null
	const payload = decompressJSON(gameData)
	if (!Array.isArray(payload) || payload[0] !== EXPORT_VERSION) throw new Error("Unsupported save version")
	return payload
}

/** Import a saved payload into an engine state, hydrating the hidden envelope for the viewer's seat(s). */
export function importModel(gameData, hiddenInput = null, options = {}) {
	const payload = typeof gameData === "string" ? decodeGameData(gameData) : gameData
	if (!payload) return null
	const finished = !!payload[EXPORT_FINISHED] || !!options.finished
	const state = eng.clone(payload[EXPORT_STATE])
	let hidden = hiddenInput
	if (typeof hidden === "string") {
		try {
			hidden = hidden.trim() ? JSON.parse(hidden) : null
		} catch {
			hidden = null
		}
	}
	const seatNames = options.seatNames ?? []
	const seatOfName = (name) => {
		const index = seatNames.indexOf(name)
		return index >= 0 ? index : null
	}
	const applyBlob = (name, blob) => {
		if (!blob) return
		const seat = seatOfName(name)
		if (seat === null) return
		try {
			const plain = decompressJSON(blob)
			if (plain) eng.mergeHidden(state, seat, plain)
		} catch {
			/* malformed blob: keep public placeholders */
		}
	}
	if (hidden && typeof hidden === "object") {
		if (hidden.playerName && hidden.player) applyBlob(hidden.playerName, hidden.player)
		for (const [name, blob] of Object.entries(hidden.players ?? {})) applyBlob(name, blob)
	}
	let opening = null
	if (hidden?.opening) {
		try {
			opening = decompressJSON(hidden.opening)
		} catch {
			opening = null
		}
	}
	if (!opening && finished && state.seats) {
		const derived = buildOpening(state)
		if (derived) opening = derived
	}
	return {
		state,
		history: Array.isArray(payload[EXPORT_HISTORY]) ? payload[EXPORT_HISTORY] : [],
		turn: payload[EXPORT_TURN] ?? 1,
		displayNames: payload[EXPORT_DISPLAY_NAMES] ?? {},
		finished,
		opening,
		hiddenPlayers: hidden?.players ?? {},
	}
}

export function createOpeningState(opening) {
	if (!opening) return null
	return eng.createFullState(Number(opening.scenario), opening.seeds)
}
