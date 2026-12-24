/**
 * Model: serialisation, initial setup and the thin layer that applies rules
 * mutations to the Pinia store and records compact history actions.
 */

import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import * as rf from "./DDLreference.js"
import * as funcs from "./DDLfuncs.js"
import * as rules from "./DDLrules.js"
import * as codec from "./DDLcodec.js"
import { applyHistoryEntry, removeMissingPlayers } from "./DDLhistory.js"
export { advanceSetupTurn } from "./DDLhistory.js"

const historyCaches = new WeakMap()
const storeMetas = new WeakMap()
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

function getMeta(store) {
	let meta = storeMetas.get(store)
	if (!meta) {
		meta = {
			recipe: null,
			// { kind: "recipe", recipe } or { kind: "state", compact | state }
			openingEncoding: null,
			openingPending: null,
			openingRef: null,
			finishedImported: false,
			baseBoardKeys: new Set(Object.keys(store.board)),
			baseFlowKeys: new Set(Object.keys(store.gameflow)),
			boardExtraKeys: new Set(),
			flowExtraKeys: new Set(),
		}
		storeMetas.set(store, meta)
	}
	return meta
}

function syncExtraKeys(target, value, meta, keySet, baseKeys) {
	for (const key of [...keySet]) {
		if (!hasOwn(value, key) && !baseKeys.has(key)) {
			delete target[key]
			keySet.delete(key)
		}
	}
	for (const key of Object.keys(value)) {
		target[key] = funcs.deepClone(value[key])
		if (baseKeys.has(key)) keySet.delete(key)
		else keySet.add(key)
	}
}

function applyBoard(meta, board) {
	const store = useModelStore()
	const source = board || {}
	store.replaceBoard(source)
	for (const key of Object.keys(source)) store.board[key] = funcs.deepClone(source[key])
	syncExtraKeys(store.board, source, meta, meta.boardExtraKeys, meta.baseBoardKeys)
}

function applyGameflow(meta, gameflow) {
	const store = useModelStore()
	const source = gameflow || {}
	store.replaceGameflow(source)
	for (const key of Object.keys(source)) store.gameflow[key] = funcs.deepClone(source[key])
	syncExtraKeys(store.gameflow, source, meta, meta.flowExtraKeys, meta.baseFlowKeys)
}

export function initGame() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const initData = window.initData || {}

	personal.gameID = initData.gameID
	personal.gameCreationTimestamp = initData.gameCreationTimestamp
	personal.pov = initData.pov !== undefined ? initData.pov : -99
	personal.latestUpdate = initData.latestUpdate
	personal.secondsToNextKickout = initData.secondsToNextKickout !== undefined ? initData.secondsToNextKickout : 99999
	personal.kickoutRequired = initData.kickoutRequired || 0
	personal.kickoutFlexiData = Array.isArray(initData.KickoutFlexiDataArray) ? initData.KickoutFlexiDataArray : []
	personal.notes = initData.notes || ""
	personal.yourTurnAudioType = initData.yourTurnAudioType || 0
	personal.chatNotification = initData.chatNotification || false
	personal.finishedGame = initData.finishedGame || false
	personal.transactionID = initData.transactionID || ""
	personal.haltPlay = false
	personal.name = initData.name || "NAME"

	if (initData.liveWS !== undefined) personal.liveWS = initData.liveWS

	store.gameName = initData.gameName || ""
	store.chatData.splice(0, store.chatData.length, ...funcs.decompressChatData(initData.chatData, personal.gameCreationTimestamp))
	store.deleteVotesData = initData.deleteVotesData || {}
	store.statsExcludeVotesData = initData.statsExcludeVotesData || {}
	store.kickoutVotesData = initData.kickoutVotesData || {}
	store.kickoutVoteThreshold = initData.kickoutVoteThreshold || 1

	const startingOptions = initData.startingOptions || []
	personal.trainingOwner = initData.trainingOwner !== undefined ? Boolean(initData.trainingOwner) : false
	personal.trainingGame = initData.trainingOwner !== undefined ? Boolean(initData.trainingOwner) : startingOptions.includes(rf.SO_TRAINING_GAME)
	// Practice/tutorial games do not use the live socket.
	if (personal.trainingGame || startingOptions.includes(rf.SO_TRAINING_GAME)) {
		personal.liveWS = false
		personal.WSstatus = "WSdisconnected"
	}

	if (initData.gameData) {
		importGameData(initData.gameData, { finished: personal.finishedGame === true })
	}
	if (store.players.length === 0 && (personal.pov >= 0 || rf.SUPER_USERS.includes(personal.name))) {
		initGameFresh(initData, startingOptions)
	}

	personal.votedToExclude = store.statsExcludeVotesData[personal.name] === true
	personal.votedToDelete = store.deleteVotesData[personal.name] === true
	personal.myTradeOffers = store.board.trades.filter((t) => t.status === "pending" && t.to === personal.pov)

	rebuildTurnOrder()
}

function displayNameFor(initData, name, index) {
	let displayNames = initData.displayNames
	if (typeof displayNames === "string" && displayNames.length > 0) {
		try {
			displayNames = JSON.parse(displayNames)
		} catch {
			displayNames = []
		}
	}
	if (!Array.isArray(displayNames)) return name
	if (name === "SHADOW") return displayNames[0] || name
	const match = /^SHADOW_(\d+)$/.exec(name)
	if (match) return displayNames[Number(match[1]) - 1] || name
	return name
}

export function initGameFresh(initData, startingOptions) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const names = initData.playerNames || []
	const auction = startingOptions.includes(rf.SO_AUCTION) && !personal.trainingGame
	const seed = Number(initData.setupSeed || initData.playerOrderSeed || 1)

	const state = rules.createInitialState({
		playerNames: names,
		colours: names.map((_, i) => i % rf.ALL_COLOURS.length),
		seed,
		auction,
	})

	state.players.forEach((player, index) => {
		player.displayName = displayNameFor(initData, player.name, index)
	})

	applyState(state)
	const meta = getMeta(store)
	const recipe = {
		seed,
		playerNames: [...names],
		auction,
		displayNames: state.players.map((player) => player.displayName),
	}
	meta.recipe = recipe
	meta.openingEncoding = { kind: "recipe", recipe }
	meta.openingRef = store.opening
	meta.openingPending = null
	meta.finishedImported = false
	if (store.history.length === 0) addHistory(rf.HIST_NEW_GAME, -1, 0)
}

export function applyState(state) {
	const store = useModelStore()
	const meta = getMeta(store)
	store.players.splice(0, store.players.length, ...funcs.deepClone(state.players || []))
	applyBoard(meta, state.board)
	applyGameflow(meta, state.gameflow)
	store.history.splice(0, store.history.length, ...funcs.deepClone(state.history || []))
	store.opening = funcs.deepClone(state.opening || stateFromStore())
	meta.recipe = null
	meta.openingEncoding = null
	meta.openingPending = null
	meta.openingRef = store.opening
	meta.finishedImported = false
	historyCaches.delete(store)
	store.resetContext()
}

export function applySnapshot(snapshot) {
	const store = useModelStore()
	const meta = getMeta(store)
	if (!snapshot) return
	store.players.splice(0, store.players.length, ...funcs.deepClone(snapshot.players || []))
	applyBoard(meta, snapshot.board || {})
	applyGameflow(meta, snapshot.gameflow || {})
	meta.finishedImported = false
	store.resetContext()
}

export function stateFromStore() {
	const store = useModelStore()
	return { players: store.players, board: store.board, gameflow: store.gameflow }
}

function buildOpeningFromRecipe(recipe) {
	const playerNames = Array.isArray(recipe.playerNames) ? recipe.playerNames : []
	const seed = Number(recipe.seed ?? 1)
	const state = rules.createInitialState({
		playerNames,
		colours: playerNames.map((_, index) => index % rf.ALL_COLOURS.length),
		seed,
		auction: Boolean(recipe.auction),
	})
	if (Array.isArray(recipe.displayNames)) {
		state.players.forEach((player, index) => {
			const alias = recipe.displayNames[index]
			if (alias !== undefined && alias !== null) player.displayName = alias
		})
	}
	// Mirror the store's gameflow defaults for fields the initial state omits.
	if (state.gameflow.actionStage === undefined) state.gameflow.actionStage = rf.ACT_NONE
	if (state.gameflow.endReason === undefined) state.gameflow.endReason = null
	return { players: state.players, board: state.board, gameflow: state.gameflow }
}

function materializeOpening(descriptor) {
	if (!descriptor) return null
	if (descriptor.kind === "recipe") return buildOpeningFromRecipe(descriptor.recipe || {})
	if (descriptor.kind === "state") {
		if (descriptor.state) return funcs.deepClone(descriptor.state)
		if (descriptor.compact) {
			const decoded = codec.expandState(descriptor.compact)
			if (!decoded) return null
			return { players: decoded.players, board: decoded.board, gameflow: decoded.gameflow }
		}
	}
	return null
}

function ensureOpening(store = useModelStore()) {
	const meta = getMeta(store)
	if (store.opening) return store.opening
	const descriptor = meta.openingPending || meta.openingEncoding
	if (!descriptor) return null
	store.opening = materializeOpening(descriptor)
	meta.openingRef = store.opening
	meta.openingPending = null
	if (!meta.openingEncoding) meta.openingEncoding = descriptor
	if (descriptor.kind === "recipe") meta.recipe = descriptor.recipe
	return store.opening
}

function decodeOpening(value, displayNames) {
	if (value === null || value === undefined) return null
	if (Array.isArray(value) && value[0] === rf.SETUP_RECIPE) {
		const recipe = {
			seed: Number(value[rf.SETUP_RECIPE_SEED] ?? 1),
			playerNames: Array.isArray(value[rf.SETUP_RECIPE_PLAYERS]) ? [...value[rf.SETUP_RECIPE_PLAYERS]] : [],
			auction: Boolean(value[rf.SETUP_RECIPE_AUCTION]),
			displayNames: Array.isArray(displayNames) ? [...displayNames] : null,
		}
		return { kind: "recipe", recipe }
	}
	if (Array.isArray(value) && value[0] === rf.OPENING_COMPACT && Array.isArray(value[1])) {
		return { kind: "state", compact: value[1] }
	}
	return false
}

function encodeOpeningPayload(encoding, store) {
	if (encoding && encoding.kind === "recipe") {
		const recipe = encoding.recipe || {}
		const playerNames = Array.isArray(recipe.playerNames) ? [...recipe.playerNames] : []
		const opening = [rf.SETUP_RECIPE, Number(recipe.seed ?? 1), playerNames]
		if (recipe.auction) opening.push(true)
		const displayNames = Array.isArray(recipe.displayNames) && recipe.displayNames.some((name, index) => name !== playerNames[index]) ? [...recipe.displayNames] : null
		return { opening, displayNames }
	}
	if (encoding && encoding.kind === "state") {
		if (encoding.compact) return { opening: [rf.OPENING_COMPACT, encoding.compact], displayNames: null }
		if (encoding.state) return { opening: [rf.OPENING_COMPACT, codec.compactState(encoding.state, { forGameOver: false })], displayNames: null }
	}
	if (store.opening) {
		return { opening: [rf.OPENING_COMPACT, codec.compactState(store.opening, { forGameOver: false })], displayNames: null }
	}
	return { opening: null, displayNames: null }
}

function encodeOpening(meta, store) {
	if (!store.opening && (meta.openingEncoding || meta.openingPending)) {
		return encodeOpeningPayload(meta.openingEncoding || meta.openingPending, store)
	}
	if (meta.openingEncoding && meta.openingRef === store.opening) return encodeOpeningPayload(meta.openingEncoding, store)
	if (store.opening) return encodeOpeningPayload({ kind: "state", state: store.opening }, store)
	if (meta.openingEncoding) return encodeOpeningPayload(meta.openingEncoding, store)
	return { opening: null, displayNames: null }
}

function applyDecodedGame(state, history, options = {}) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const meta = getMeta(store)
	const previousStage = store.gameflow.setup?.stage
	const nextStage = state.gameflow?.setup?.stage
	if (previousStage !== nextStage) personal.auctionSubmitted = false
	store.players.splice(0, store.players.length, ...funcs.deepClone(state.players || []))
	applyBoard(meta, state.board)
	applyGameflow(meta, state.gameflow)
	store.history.splice(0, store.history.length, ...funcs.deepClone(history || []))
	meta.recipe = null
	meta.finishedImported = false
	meta.boardExtraKeys.clear()
	meta.flowExtraKeys.clear()
	for (const key of Object.keys(state.board || {})) if (!meta.baseBoardKeys.has(key)) meta.boardExtraKeys.add(key)
	for (const key of Object.keys(state.gameflow || {})) if (!meta.baseFlowKeys.has(key)) meta.flowExtraKeys.add(key)

	let descriptor
	if (options.objectImport) {
		const opening = options.opening ? funcs.deepClone(options.opening) : stateFromStore()
		descriptor = { kind: "state", state: opening }
		store.opening = funcs.deepClone(opening)
		meta.openingRef = store.opening
		meta.openingEncoding = descriptor
		meta.openingPending = null
		meta.finishedImported = false
	} else {
		descriptor = options.opening || null
		const lazilyLoadOpening = options.finished === true
		meta.recipe = descriptor && descriptor.kind === "recipe" ? descriptor.recipe : null
		meta.openingEncoding = descriptor
		if (descriptor && descriptor.kind === "state") meta.openingEncoding = { kind: "state", compact: descriptor.compact }
		if (lazilyLoadOpening) {
			store.opening = null
			meta.openingRef = null
			meta.openingPending = descriptor
			meta.finishedImported = true
		} else {
			store.opening = descriptor ? materializeOpening(descriptor) : null
			meta.openingRef = store.opening
			meta.openingPending = null
			meta.finishedImported = false
		}
	}
	// Remove stale fields from the previous shared-state shapes.
	historyCaches.delete(store)
	personal.redoStack.splice(0)
	if (state.gameflow?.phase === rf.PHASE_GAME_OVER && options.finished === true) personal.finishedGame = true
	store.resetContext()
}

export function importGameData(input, options = {}) {
	if (!input) return false
	// Direct expanded snapshot from exportObject(), used by in-memory tests and
	// debugging. Persisted gameData is always the compressed versioned tuple.
	if (typeof input === "object" && !Array.isArray(input)) {
		const state = {
			players: input.players || [],
			board: input.board || {},
			gameflow: input.gameflow || {},
		}
		applyDecodedGame(state, input.history || [], { ...options, objectImport: true, opening: input.opening })
		return true
	}
	if (typeof input !== "string" || input.trim() === "" || input.trim() === "{}") return false
	let payload
	try {
		payload = funcs.decompressGameData(input)
	} catch {
		return false
	}
	if (!Array.isArray(payload) || payload[0] !== rf.EXPORT_VERSION) return false
	const decoded = codec.expandState(payload[rf.EXPORT_STATE])
	if (!decoded) return false
	const history = codec.expandHistory(payload[rf.EXPORT_HISTORY] || [])
	const turn = payload[rf.EXPORT_TURN]
	if (turn !== null && turn !== undefined) decoded.gameflow.turn = turn
	const openingValue = payload[rf.EXPORT_OPENING]
	const opening = decodeOpening(openingValue, payload[rf.EXPORT_DISPLAY_NAMES])
	if (opening === false) return false
	const finished = options.finished === true || decoded.forGameOver === true
	applyDecodedGame(decoded, history, { ...options, opening, finished })
	return true
}

export function exportObject() {
	const store = useModelStore()
	const meta = getMeta(store)
	let state = { players: store.players, board: store.board, gameflow: store.gameflow }
	if (meta.finishedImported && store.history.length > 0) state = getHistoryState(store.history.length - 1)
	const opening = store.opening || (meta.openingEncoding ? materializeOpening(meta.openingEncoding) : null)
	return funcs.deepClone({
		players: state.players,
		board: state.board,
		gameflow: state.gameflow,
		history: store.history,
		opening,
	})
}

function exportPayload(forGameOver = false) {
	const store = useModelStore()
	const meta = getMeta(store)
	let state
	if (meta.finishedImported && !forGameOver && store.history.length > 0) {
		state = getHistoryState(store.history.length - 1)
	} else {
		state = { players: store.players, board: store.board, gameflow: store.gameflow }
	}
	const { opening, displayNames } = encodeOpening(meta, store)
	const payload = [
		rf.EXPORT_VERSION,
		codec.compactState(state, { forGameOver }),
		codec.compactHistory(store.history),
		state.gameflow?.turn ?? store.gameflow?.turn ?? 0,
		opening,
		displayNames,
	]
	while (payload.length > 0 && payload[payload.length - 1] === null) payload.pop()
	return payload
}

export function exportDDLmodel(forGameOver = false) {
	return funcs.compressGameData(exportPayload(forGameOver))
}

export function exportGameData(forGameOver = false) {
	return exportDDLmodel(forGameOver)
}

export function snapshotState() {
	const store = useModelStore()
	const meta = getMeta(store)
	if (meta.finishedImported && store.history.length > 0) {
		return funcs.deepClone(getHistoryState(store.history.length - 1))
	}
	return funcs.deepClone({
		players: store.players,
		board: store.board,
		gameflow: store.gameflow,
	})
}

export function actionHistoryParams(action) {
	const payload = codec.compactHistoryActionParams(action)
	return payload === null ? null : [payload]
}

export function addHistory(event, playerIndex, timeOffset = 0, params = null) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.history.length === 0) {
		const previousOpening = store.opening
		store.opening = snapshotState()
		const meta = getMeta(store)
		if (meta.openingRef === previousOpening) meta.openingRef = store.opening
	}
	let time = Math.round(Date.now() / 1000 - personal.gameCreationTimestamp + timeOffset)
	for (const entry of store.history) time -= entry[2]
	time = Math.max(0, time)
	const entry = [event, playerIndex, time]
	if (params !== null && params !== undefined) entry.push(funcs.deepClone(params))
	store.history.push(entry)
	// A new action makes any undone step unreachable.
	personal.redoStack.splice(0)
}

export function historyTimestamp(index) {
	const store = useModelStore()
	let timestamp = Number(usePersonalStore().gameCreationTimestamp) || 0
	for (let i = 0; i <= index; i++) timestamp += store.history[i][2]
	return timestamp
}

// Reconstructed states stay in memory; saves contain one opening and actions.
export function getHistoryState(index) {
	const store = useModelStore()
	const opening = ensureOpening(store)
	if (!opening) return null
	if (index < 0) return opening
	let cache = historyCaches.get(store)
	if (!cache || cache.opening !== store.opening) {
		cache = { opening: store.opening, entries: [], states: [] }
		historyCaches.set(store, cache)
	}
	for (let i = 0; i <= index; i++) {
		if (cache.entries[i] === store.history[i]) continue
		cache.entries.splice(i)
		cache.states.splice(i)
		const state = funcs.deepClone(i === 0 ? store.opening : cache.states[i - 1])
		if (i > 0) applyHistoryEntry(state, store.history[i])
		cache.entries.push(store.history[i])
		cache.states.push(state)
	}
	return cache.states[index]
}

export function dropMissingPlayers(missingIndices, reason = "missing", actorSeat = -1) {
	const state = stateFromStore()
	const result = removeMissingPlayers(state, missingIndices, reason, actorSeat)
	const indices = Array.isArray(missingIndices) ? missingIndices : []
	// The row names the departed seat; the actor stays private metadata.
	const reasonIndex = Math.max(0, rf.MISSING_REASON_VALUES.indexOf(reason))
	addHistory(rf.HIST_MISSING, indices.length > 0 ? indices[0] : -1, 0, [indices, reasonIndex, actorSeat])
	if (result?.gameOver && result.endReason !== "actionTrack") {
		const reason = result.endReason || "notEnoughPlayers"
		addHistory(rf.HIST_GAME_END, -1, 0, [Math.max(0, rf.END_REASON_VALUES.indexOf(reason))])
	}
	return result
}

export function rebuildTurnOrder() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (getMeta(store).finishedImported) return
	const initData = window.initData || {}
	const names = initData.currentPlayers || []
	if (names.length === 0) return
	const order = names.map((name) => store.players.findIndex((p) => p.name === name)).filter((idx) => idx !== -1)
	if (order.length > 0 && store.gameflow.turnOrder.length === 0 && store.gameflow.phase !== rf.PHASE_GAME_OVER) {
		store.gameflow.turnOrder = order
	}
	if (store.gameflow.fullTurnOrder.length === 0) store.gameflow.fullTurnOrder = store.players.map((_, i) => i)
}

// Setup wrappers -----------------------------------------------------------

export function submitGear(playerIndex, gearKeys) {
	return rules.submitGear(stateFromStore(), playerIndex, gearKeys)
}

export function submitStartingPlanet(playerIndex, planetId) {
	return rules.submitStartingPlanet(stateFromStore(), playerIndex, planetId)
}

export function resolveAuction(bids, order) {
	const store = useModelStore()
	const result = rules.resolveAuction(stateFromStore(), bids, order)
	if (result.ok) {
		const bidsArray = store.players.map((_, index) => Number(bids[index] ?? 0))
		addHistory(rf.HIST_AUCTION, -1, 0, [0, bidsArray, [...order]])
	}
	return result
}

export function getPlayerIndexByName(name) {
	const store = useModelStore()
	return store.players.findIndex((p) => p.name === name)
}

export function getPlayerByIndex(index) {
	const store = useModelStore()
	return store.players[index]
}
