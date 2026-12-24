import i18n from "../i18n"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import * as serialize from "./UNDserialize.js"
import { decompressJSON } from "./UNDcompress.js"
import { normalizeChat } from "./UNDchat.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

function parseMaybeJSON(value, fallback) {
	if (typeof value !== "string") return value ?? fallback
	try {
		return JSON.parse(value)
	} catch {
		return fallback
	}
}

export function startingOptions() {
	const init = window.initData ?? {}
	return parseMaybeJSON(init.startingOptions, []) || []
}

export function scenarioIdFromOptions(options = startingOptions()) {
	const found = (Array.isArray(options) ? options : []).find((option) => typeof option === "number" && option >= rf.SO_SCENARIO_BASE && option < rf.SO_SCENARIO_BASE + 100)
	return found ? found - rf.SO_SCENARIO_BASE : 1
}

export function seatNames() {
	const init = window.initData ?? {}
	const names = parseMaybeJSON(init.playerNames, [])
	return Array.isArray(names) ? names : []
}

export function seatIndexForName(name) {
	return seatNames().indexOf(name)
}

export function mySeat() {
	const personal = usePersonalStore()
	if (personal.pov >= 0) return personal.pov
	return seatIndexForName(personal.name)
}

export function snapshotTurn() {
	const store = useModelStore()
	if (!store.game) return
	store.wholeTurnResetData = { state: eng.clone(store.game), historyLength: store.history.length }
	store.undoSnapshot = null
}

export function restoreSnapshot(snapshot) {
	const store = useModelStore()
	if (!snapshot) return false
	store.history.splice(snapshot.historyLength)
	store.setGame(eng.clone(snapshot.state))
	store.clearSelection()
	store.undoSnapshot = null
	return true
}

export function ensureSeatHidden(seat) {
	const store = useModelStore()
	const state = store.game
	if (!state || seat === null || seat === undefined || seat < 0) return false
	const player = state.seats[seat]
	if (player?.secret && !player.hand.some((id) => id === null) && !player.deck.some((id) => id === null) && !player.eliminated.some((id) => id === null)) return false
	const next = eng.clone(state)
	eng.initSeatHidden(next, seat, eng.randomSeed())
	store.setGame(next)
	return true
}

export function ensureAllSeatsHidden() {
	let changed = false
	for (const seat of [0, 1]) changed = ensureSeatHidden(seat) || changed
	return changed
}

/** Draw the current seat's round hand locally before they choose an initiative card. */
export function prepareCurrentSeat() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const state = store.game
	if (!state || state.phase === rf.PHASE.GAME_OVER) return false
	if (state.current === null || state.current === undefined) return false
	const seat = state.current
	if (!personal.controlsSeat(seat)) return false
	let changed = ensureSeatHidden(seat)
	const current = store.game
	if (current.phase === rf.PHASE.COMMIT && current.current === seat) {
		const prepared = eng.prepareCommitHand(current)
		if (prepared?.drawn > 0) {
			store.setGame(prepared.state)
			changed = true
		}
	}
	return changed
}

export function restoreFromData(data, options = {}) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const names = seatNames()
	const finished = Boolean(data.finishedGame || personal.finishedGame)
	const imported = serialize.importModel(data.gameData, data.hiddenData, { finished, seatNames: names })
	if (!imported || imported.state.phase === undefined) return false
	let history = imported.history
	if (finished) {
		serialize.applyServerFinish(imported.state, history)
		history = serialize.prepareFinishedHistory(history, imported.state)
	}
	store.clearSelection()
	store.clearMessages()
	store.history.splice(0, store.history.length, ...history)
	store.setGame(imported.state)
	store.turn = Number(imported.state.round ?? imported.turn ?? data.turn ?? 1)
	store.displayNames = imported.displayNames && Object.keys(imported.displayNames).length ? imported.displayNames : store.displayNames
	if (finished) {
		personal.finishedGame = true
		const opening = imported.opening ?? serialize.buildOpening(imported.state)
		store.replayOpening = opening
		store.replayInitial = null
		store.replayFrames = []
		store.replayIndex = -1
	}
	if (Array.isArray(data.missingPlayers)) store.missingPlayers = data.missingPlayers
	return true
}

export function exportPayload(forGameOver = false, options = {}) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const state = store.game
	if (!state) return null
	const names = seatNames()
	const optionsOut = {
		forGameOver: forGameOver || state.phase === rf.PHASE.GAME_OVER,
		turn: store.turn,
		displayNames: store.displayNames,
		viewerName: options.viewerName ?? null,
		viewerSeat: options.viewerSeat,
		allPlayers: options.allPlayers ?? false,
		includeOpening: options.includeOpening ?? false,
		opening: options.opening ?? null,
	}
	if (optionsOut.forGameOver) {
		const history = serialize.prepareFinishedHistory(store.history, state)
		const opening = options.opening ?? serialize.buildOpening(state)
		return {
			...serialize.exportModel(state, history, { ...optionsOut, opening }),
			opening,
			history,
		}
	}
	if (optionsOut.allPlayers) {
		const players = {}
		for (const seat of [0, 1]) {
			const name = names[seat]
			if (name) players[name] = seat
		}
		optionsOut.players = players
	}
	return serialize.exportModel(state, store.history, optionsOut)
}

export function applyFinalReveal(hiddenInput, options = {}) {
	const store = useModelStore()
	const names = seatNames()
	const state = eng.clone(store.game)
	const keepSeat = Number.isInteger(options.keepSeat) ? options.keepSeat : null
	let envelope = hiddenInput
	if (typeof envelope === "string") envelope = parseMaybeJSON(envelope, null)
	if (envelope && typeof envelope === "object") {
		const apply = (name, blob) => {
			const seat = seatIndexForName(name)
			if (seat < 0 || !blob || seat === keepSeat) return
			try {
				const plain = decompressJSON(blob)
				if (plain) eng.mergeHidden(state, seat, plain)
			} catch {
				/* ignore malformed blob */
			}
		}
		if (envelope.playerName && envelope.player) apply(envelope.playerName, envelope.player)
		for (const [name, blob] of Object.entries(envelope.players ?? {})) apply(name, blob)
		if (envelope.opening) {
			try {
				store.replayOpening = decompressJSON(envelope.opening)
			} catch {
				/* keep derived opening */
			}
		}
	}
	const patched = serialize.prepareFinishedHistory(store.history, state)
	store.history.splice(0, store.history.length, ...patched)
	store.setGame(state)
	if (!store.replayOpening) store.replayOpening = serialize.buildOpening(state)
	return state
}

export function updateChatFromRaw(raw) {
	const store = useModelStore()
	try {
		const parsed = typeof raw === "string" && raw.length > 0 ? decompressJSON(raw) : []
		const normalized = normalizeChat(Array.isArray(parsed) ? parsed : [])
		store.chatData.splice(0, store.chatData.length, ...normalized)
	} catch {
		store.chatData.splice(0, store.chatData.length, ...normalizeChat([]))
	}
}

export function initGame() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const init = window.initData ?? {}
	personal.gameID = Number(init.gameID ?? -1)
	personal.name = String(init.name ?? "")
	personal.pov = Number(init.pov ?? -99)
	personal.latestUpdate = Number(init.latestUpdate ?? 0)
	personal.gameCreationTimestamp = Number(init.gameCreationTimestamp ?? 0) / 1000
	personal.notes = String(init.notes ?? "")
	personal.finishedGame = Boolean(init.finishedGame)
	personal.secondsToNextKickout = Number(init.secondsToNextKickout ?? 99999)
	personal.kickoutRequired = Number(init.kickoutRequired ?? 0)
	personal.kickoutFlexiData = Array.isArray(init.KickoutFlexiDataArray) ? init.KickoutFlexiDataArray : []
	store.kickoutVotesData = init.kickoutVotesData ?? {}
	store.kickoutVoteThreshold = Number(init.kickoutVoteThreshold ?? 0)
	store.missingPlayers = Array.isArray(init.missingPlayers) ? init.missingPlayers : parseMaybeJSON(init.missingPlayers, []) ?? []
	store.deleteVotesData = init.deleteVotesData ?? {}
	store.statsExcludeVotesData = init.statsExcludeVotesData ?? {}
	personal.votedToDelete = Boolean(store.deleteVotesData[personal.name])
	personal.votedToExclude = Boolean(store.statsExcludeVotesData[personal.name])
	const options = startingOptions()
	personal.trainingGame = options.includes(rf.SO_TRAINING_GAME) && Number(personal.pov) >= 0
	personal.chatNotification = Boolean(init.chatNotification)
	personal.zoom = Number(init.myZoomLevel ?? rf.DEFAULT_ZOOM) || rf.DEFAULT_ZOOM
	store.turn = Number(init.turn ?? 1)
	store.displayNames = parseMaybeJSON(init.displayNames, {}) || {}

	const names = seatNames()
	const finished = Boolean(init.finishedGame)
	let imported = null
	let fresh = false
	if (typeof init.gameData === "string" && init.gameData.trim() && init.gameData.trim() !== "{}") {
		try {
			imported = serialize.importModel(init.gameData, init.hiddenData, { finished, seatNames: names })
		} catch {
			store.gameMessages.errorText = i18n.global.t("error.loadGame")
			imported = null
		}
	}
	if (imported && imported.state) {
		let history = imported.history
		if (finished) {
			serialize.applyServerFinish(imported.state, history)
			history = serialize.prepareFinishedHistory(history, imported.state)
		}
		store.history.splice(0, store.history.length, ...history)
		store.setGame(imported.state)
		store.turn = Number(imported.state.round ?? imported.turn ?? store.turn)
		if (imported.displayNames && Object.keys(imported.displayNames).length) store.displayNames = imported.displayNames
		if (finished) {
			store.replayOpening = imported.opening ?? serialize.buildOpening(imported.state)
			store.replayInitial = null
		} else {
			store.replayOpening = null
		}
	} else if (!store.gameMessages.errorText) {
		fresh = true
		const scenario = scenarioIdFromOptions(options)
		const state = eng.createPublicState(scenario)
		store.setGame(state)
		store.history.splice(0)
		store.turn = 1
	}
	updateChatFromRaw(init.chatData)
	prepareCurrentSeat()
	snapshotTurn()
	return fresh
}
