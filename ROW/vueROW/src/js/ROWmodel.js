/**
 * ROW model: builds the game, exposes the engine, and handles persistence.
 * Mirrors the role of FCMmodel / RNBmodel.
 */
import i18n from "../i18n"
import { JavaRandom, defaultOptions } from "./ROWcore"
import { Game } from "./ROWengine"
import { compactAction, compactHistoryActionParams, deserializeGame, expandHistoryAction, exportROWmodel, importROWmodel, normalizeHistoryEntry, normalizeHistoryParams, serializeGame } from "./ROWfuncs"
import { applyPlayerHidden, expandGameState, expandSetupRecipe } from "./ROWserialize"
import { normalizeChat } from "./ROWchat"
import { decompress } from "../backend/ROW_IO"
import { startWebSocket, setOnMessage, setOnOpen } from "../backend/ROWwebsocket"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { Status, COLOURS, SO_TRAINING_GAME, DEFAULT_ZOOM, Edition, Mode, BuildingsOption, PlayerOrderOption, Variant } from "./ROWreference"
import * as rf from "./ROWreference"
import { AI_NAME } from "./automa/index"
import * as controller from "./ROWcontroller"

/** The single RNG driving the engine (module-level; the store is a singleton). */
let rng = new JavaRandom(Date.now())

export function getRng() {
	return rng
}

export function setRng(r) {
	rng = r
}

export function getGame() {
	return useModelStore().getGame()
}

export function setGame(g) {
	useModelStore().setGame(g)
}

export function currentPlayerState() {
	return getGame().currentPlayerState()
}

export function playerState(name) {
	return getGame().playerState(name)
}

/**
 * Legal trail moves. `stepsLeft` and `from` let the UI preview the part of the
 * move the player has not committed yet (see the store's move plan).
 */
export function possibleMovesFor(player, stepsLeft, from) {
	const g = getGame()
	return g.getTrail().possibleMovesFrom(player, g.playerState(player).balance, stepsLeft ?? g.getStepLimit(), g.state.players.length, from)
}

export function serialize() {
	return serializeGame(getGame())
}

export function actionParams(action) {
	return Object.entries(action)
		.filter(([k]) => k !== "type" && k !== "upTo")
		.map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
}

/** Replay payload as compact action tuples, without repeating the action code. `from`, the
 * compact artwork ids and toll recipients are recorded for history so the row keeps its
 * original tiles and payments. */
export function actionHistoryParams(action, followups = [], from = null, extra = {}) {
	const recorded = { ...action }
	if (from) recorded.from = from
	for (const [key, value] of Object.entries(extra ?? {})) {
		if (value !== undefined) recorded[key] = value
	}
	const first = compactHistoryActionParams(recorded)
	const params = first == null ? [] : [first]
	if (followups.length) {
		if (params.length === 0) params.push(null)
		for (const followup of followups) params.push(compactAction(followup))
	}
	return params.length ? params : null
}

function seatNames() {
	if (typeof window !== "undefined" && Array.isArray(window.initData?.playerNames) && window.initData.playerNames.length)
		return window.initData.playerNames
	return getGame().state.playerOrder
}

export function playerIndexByName(name) {
	return seatNames().indexOf(name)
}

export function playerNameByIndex(index) {
	return seatNames()[index] ?? null
}

/**
 * Compact history row: [eventCode, playerIndex, secondsSincePreviousEntry, params, [dDollars, dCertificates]?].
 * The optional last element is the actor's non-zero change versus `before` ([balance, temp + permanent certificates]); public even for hidden actions.
 * Oldest first. `eventCode` is `rf.HIST_*` or `rf.actionCode(ActionType)`;
 * params[0] is the action's mask/value payload (or null when only follow-ups
 * exist), and later entries are full compact follow-up actions.
 */
export function addHistory(event, playerIndex, timeOffset = 0, params = null, hidden = false, before = null) {
	const store = useModelStore()
	const personal = usePersonalStore()
	let time = Math.round(Date.now() / 1000 - personal.gameCreationTimestamp + timeOffset)
	for (const entry of store.history) time -= entry[2]
	time = Math.max(0, time)
	const stored = params == null ? null : JSON.parse(JSON.stringify(params))
	const index = store.history.length
	const entry = hidden || stored == null ? [event, playerIndex, time] : [event, playerIndex, time, stored]
	const ps = before && playerNameByIndex(playerIndex) ? playerState(playerNameByIndex(playerIndex)) : null
	const certTotal = ps ? ps.tempCertificates + ps.permanentCertificates() : 0
	const delta = ps ? [ps.balance - before[0], certTotal - before[1]] : null
	if (delta?.some(Boolean)) {
		if (delta[1]) delta.push(certTotal)
		entry.push(...(entry.length === 3 ? [null] : []), delta)
	}
	store.history.push(entry)
	if (hidden && stored != null) {
		const name = playerNameByIndex(playerIndex)
		if (name) (store.hiddenHistory[name] ??= []).push([index, stored])
	}
	// shortcut: history is capped at HISTORY_LIMIT entries, upgrade to a replay base snapshot if games grow longer.
	while (store.history.length > rf.HISTORY_LIMIT) {
		const dropped = store.history.shift()
		store.history[0][2] += dropped[2]
		for (const list of Object.values(store.hiddenHistory)) {
			for (const entry of list) entry[0] -= 1
			const remaining = list.filter(([entryIndex]) => entryIndex >= 0)
			list.splice(0, list.length, ...remaining)
		}
	}
}

/** Restore the RNG seed captured in a serialized snapshot, if present. */
export function restoreRng(serialized) {
	const state = serialized?.rngState
	if (state && rng instanceof JavaRandom) rng.setState(state)
}

/**
 * Merge the server's final all-seat hidden payload into the live game. Used
 * once the game has ended, before final scoring; the game is over, so revealing
 * every seat is safe.
 */
export function applyFinalReveal(hiddenInput) {
	const store = useModelStore()
	let hidden = hiddenInput
	if (typeof hidden === "string") {
		try {
			hidden = hidden.trim() ? JSON.parse(hidden) : null
		} catch {
			hidden = null
		}
	}
	if (!hidden) return store.getGame()
	const state = serializeGame(store.getGame(), rng)
	const current = state.currentPlayer
	try {
		// The live state already has the acting player's current common decks and
		// own hidden data (including the ending move); only fill the other seats.
		for (const [name, blob] of Object.entries(hidden.players ?? {})) {
			if (name !== current && blob) applyPlayerHidden(state, name, decompress(blob))
		}
	} catch (error) {
		console.error("Could not apply final hidden state:", error)
		return store.getGame()
	}
	if (hidden.opening) {
		try {
			const opening = decompress(hidden.opening)
			const recipe = Array.isArray(opening) && opening[0] === rf.SETUP_RECIPE
			store.replayInitial = recipe ? expandSetupRecipe(opening, state) : expandGameState(opening)
			store.setupSeed = recipe ? Number(opening[rf.SETUP_RECIPE_SEED]) : null
			store.setupPlayers = recipe
				? (opening[rf.SETUP_RECIPE_PLAYERS] ?? []).map((index) => state.players?.[index]).filter(Boolean).map((player) => ({ ...player }))
				: null
		} catch (error) {
			console.error("Could not restore the replay opening:", error)
		}
	}
	if (state.rngState && rng instanceof JavaRandom) rng.setState(state.rngState)
	const hiddenHistory = state.hiddenHistory ?? {}
	const revealed = deserializeGame(state)
	store.setGame(revealed)
	for (const [name, rows] of Object.entries(hiddenHistory)) store.hiddenHistory[name] = rows
	store.touch()
	return revealed
}

export function savedPayload(forGameOver = false, options = {}) {
	return exportROWmodel(getGame(), rng, forGameOver, options)
}

/** Restore the replay starting position carried in a saved payload. */
export function restoreReplayInitial(payload) {
	const store = useModelStore()
	if (payload?.finished) {
		store.replayInitial = null
		store.replayOpening = payload.replayOpening ?? null
		store.setupSeed = null
		store.setupPlayers = null
		store.replayFrames = []
		store.replayIndex = -1
		return
	}
	store.replayOpening = null
	if (!payload?.replayInitial) {
		store.replayInitial = null
		store.setupSeed = null
		store.setupPlayers = null
		return
	}
	store.replayInitial = JSON.parse(JSON.stringify(payload.replayInitial))
	store.setupSeed = payload.setupSeed != null ? Number(payload.setupSeed) : null
	store.setupPlayers = Array.isArray(payload.setupPlayers) ? payload.setupPlayers.map((player) => ({ ...player })) : null
}

/** Detach a serialized copy of the current (turn-start) position + RNG. */
export function snapshotTurn() {
	const store = useModelStore()
	const g = store.game
	const snap = g ? JSON.parse(JSON.stringify(serializeGame(g, rng))) : null
	store.wholeTurnResetData = snap
	if (snap && !store.viewSettings.showReplay) {
		store.replayFrames.push(snap)
		if (store.replayFrames.length > 100) store.replayFrames.shift()
	}
}

/**
 * The turn queue the server stores: the player order rotated so the current
 * player leads. It must stay a rotation of `playerOrder` (players take turns
 * clockwise for the whole game) or `alignToCurrentPlayers` adopts a scrambled
 * cycle and the players still waiting for their turn get skipped.
 */
export function turnQueue(playerOrder, current) {
	const idx = playerOrder.indexOf(current)
	return idx <= 0 ? [...playerOrder] : [...playerOrder.slice(idx), ...playerOrder.slice(0, idx)]
}

/**
 * OBG is authoritative for turn order; realign the engine when the persisted
 * state disagrees (e.g. a fresh game whose order was randomized client-side).
 */
export function skipMissingTurns(game, missing, random) {
	if (game.isEnded() || (!game.state.jobMarket.isClosed() && !game.state.playerOrder.some(name => !missing.includes(name)))) return false
	let skipped = false
	while (!game.isEnded() && missing.includes(game.currentPlayer)) {
		if (game.state.status === Status.BIDDING) {
			game.forceEndTurn(game.currentPlayer, random)
		} else {
			game.state.actionStack.clear()
			game.endTurn(game.currentPlayer, random)
		}
		skipped = true
	}
	return skipped
}

export function alignToCurrentPlayers(order) {
	const store = useModelStore()
	const g = store.game
	if (!g || g.isEnded()) return false
	if (store.missingPlayers.length) {
		const skipped = skipMissingTurns(g, store.missingPlayers, rng)
		if (skipped) {
			store.touch()
			snapshotTurn()
		}
		return skipped
	}
	if (!order?.length) return false
	const closed = g.state.jobMarket.isClosed()
	// Keep every known seat in the cycle. A server read during a save can
	// briefly list only the current player; dropping the rest ends the game
	// for them (and their turns loop back to the current player). Once the job
	// market closes, missing seats have taken their last turn and must stay out.
	const cycle = [...(g.state.playerOrder ?? [])]
	if (!closed) {
		for (const player of g.state.players) {
			if (!cycle.includes(player.name) && g.state.playerStates[player.name]) cycle.push(player.name)
		}
	}
	const valid = order.filter((n) => g.state.playerStates[n] && (!closed || cycle.includes(n)))
	if (valid.length === 0) return false
	const aligned = [...valid, ...cycle.filter((name) => !valid.includes(name))]
	const liveOrder = turnQueue(cycle, g.currentPlayer)
	const same =
		g.currentPlayer === aligned[0] &&
		aligned.length === liveOrder.length &&
		aligned.every((name, index) => name === liveOrder[index]) &&
		aligned.length === (g.state.playerOrder ?? []).length
	if (same) return false
	g.state.playerOrder = aligned
	g.state.currentPlayer = aligned[0]
	g.beginTurn(false)
	store.touch()
	snapshotTurn()
	return true
}

/**
 * Turn-start action stacks are generated by the player whose turn it is, not by
 * the previous client: only that client has the seat's hidden hand. Regenerate
 * one when the saved stack is empty.
 */
export function ensureTurnActions(game, hasTurnData = false) {
	const g = game ?? useModelStore().game
	if (!g || g.isEnded() || hasTurnData) return false
	const stack = g.state.actionStack
	if ((stack?.actions?.length ?? 0) > 0 || (stack?.immediateActions?.length ?? 0) > 0) return false
	const personal = usePersonalStore()
	const current = g.currentPlayer
	const canDrive =
		personal.trainingGame ||
		(personal.pov >= 0 && (personal.name === current || current === AI_NAME || String(current).startsWith("RowAI")))
	if (!canDrive) return false
	g.beginTurn(false)
	return true
}

/** Restore the history log carried inside a serialized payload, if present. */
export function restoreHistoryFrom(payload) {
	const store = useModelStore()
	if (payload?.displayNames) store.displayNames = payload.displayNames
	for (const key of Object.keys(store.hiddenHistory)) delete store.hiddenHistory[key]
	if (payload?.hiddenHistory && typeof payload.hiddenHistory === "object") {
		for (const [name, rows] of Object.entries(payload.hiddenHistory)) if (Array.isArray(rows)) store.hiddenHistory[name] = rows.map((row) => [Number(row[0]), row[1]])
	}
	if (!payload || !Array.isArray(payload.history)) return
	store.history.splice(0, store.history.length, ...payload.history.map(normalizeHistoryEntry))
	for (const rows of Object.values(store.hiddenHistory)) {
		for (const row of rows) {
			const event = store.history[row[0]]?.[0]
			if (event !== undefined && row[1] != null) row[1] = normalizeHistoryParams(event, row[1])
		}
	}
}

/** Put every hidden history row into the public log; only at game end. */
export function mergeHiddenHistory() {
	const store = useModelStore()
	for (const entries of Object.values(store.hiddenHistory)) {
		for (const [index, params] of entries) {
			const entry = store.history[index]
			if (entry) entry[3] = normalizeHistoryParams(entry[0], params)
		}
	}
	for (const key of Object.keys(store.hiddenHistory)) delete store.hiddenHistory[key]
}

export function initFromGameData(gameData, players, options) {
	const store = useModelStore()
	store.clearAction()
	if (gameData && typeof gameData === "object" && gameData.v === 1) {
		restoreRng(gameData)
		store.setGame(deserializeGame(gameData))
		restoreHistoryFrom(gameData)
		restoreReplayInitial(gameData)
		if (!gameData.finished) {
			if (ensureTurnActions(store.game, !!gameData.turnDataLoaded)) store.touch()
			if (Number.isFinite(Number(gameData.turn))) store.turn = Number(gameData.turn)
			snapshotTurn()
		} else if (Number.isFinite(Number(gameData.turn))) {
			store.turn = Number(gameData.turn)
		}
		return false
	}
	// An empty payload ({}) means a brand-new game; anything else is a
	// corrupted/unrecognised state and must not silently start a fresh game.
	const hasData = gameData && typeof gameData === "object" && Object.keys(gameData).some(key => key !== "history")
	if (hasData) {
		store.gameMessages.errorText = i18n.global.t("error.loadGame")
		return false
	}
	const game = Game.start(players, { ...defaultOptions(options.edition, options) }, rng)
	store.setGame(game)
	restoreHistoryFrom(gameData)
	store.replayInitial = JSON.parse(JSON.stringify(serializeGame(game, rng)))
	store.replayOpening = null
	snapshotTurn()
	return true
}

/** Initialise the store from the Django-rendered `window.initData` payload. */
export function initGame() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const initData = window.initData ?? {}

	personal.gameID = Number(initData.gameID ?? -1)
	personal.name = String(initData.name ?? "")
	personal.pov = Number(initData.pov ?? -99)
	personal.latestUpdate = Number(initData.latestUpdate ?? 0)
	personal.gameCreationTimestamp = Number(initData.gameCreationTimestamp ?? 0) / 1000
	personal.notes = String(initData.notes ?? "")
	personal.finishedGame = Boolean(initData.finishedGame)
	personal.secondsToNextKickout = Number(initData.secondsToNextKickout ?? 99999)
	personal.kickoutRequired = Number(initData.kickoutRequired ?? 0)
	personal.kickoutFlexiData = Array.isArray(initData.KickoutFlexiDataArray) ? initData.KickoutFlexiDataArray : []
	store.kickoutVotesData = initData.kickoutVotesData ?? {}
	store.kickoutVoteThreshold = Number(initData.kickoutVoteThreshold ?? 0)
	store.missingPlayers = Array.isArray(initData.missingPlayers) ? initData.missingPlayers : []
	store.deleteVotesData = initData.deleteVotesData ?? {}
	store.statsExcludeVotesData = initData.statsExcludeVotesData ?? {}
	personal.votedToDelete = Boolean(store.deleteVotesData[personal.name])
	personal.votedToExclude = Boolean(store.statsExcludeVotesData[personal.name])
	personal.trainingGame =
		Array.isArray(initData.startingOptions) &&
		initData.startingOptions.includes(SO_TRAINING_GAME) &&
		Number(initData.pov) >= 0
	personal.transactionID = String(initData.transactionID ?? "")
	personal.chatNotification = Boolean(initData.chatNotification)
	personal.zoom = Number(initData.myZoomLevel ?? DEFAULT_ZOOM)
	const rawPreferredColour = Number(initData.preferredROWoptions?.[0] ?? -1)
	personal.preferredColour = Number.isInteger(rawPreferredColour) && rawPreferredColour >= 0 && rawPreferredColour < COLOURS.length ? rawPreferredColour : -1
	store.viewSettings.showTrailArrows = Number(initData.preferredROWoptions?.[1]) === 1
	store.turn = Number(initData.turn ?? 1)

	const edition = initData.edition ?? Edition.FIRST
	// Game options carried as starting options by the Django views.
	const options = {
		edition,
		mode: initData.mode ?? Mode.ORIGINAL,
		buildings: initData.buildings ?? BuildingsOption.RANDOMIZED,
		// The server (playerOrderSeed) already shuffled the seats and sent them in
		// `playerNames`, so the engine must keep that order. Only bidding still
		// reorders the seats in-game.
		playerOrder: (initData.playerOrder ?? PlayerOrderOption.RANDOMIZED) === PlayerOrderOption.BIDDING ? PlayerOrderOption.BIDDING : rf.PLAYER_ORDER_FIXED,
		variant: initData.variant ?? Variant.ORIGINAL,
		railsToTheNorth: Boolean(initData.railsToTheNorth),
		simmental: Boolean(initData.simmental),
		stationMasterPromos: Boolean(initData.stationMasterPromos),
		building11: Boolean(initData.building11),
		building13: Boolean(initData.building13),
		difficulty: initData.difficulty ?? "EASY",
	}
	const names = initData.playerNames ?? []
	personal.automaGame = names.includes(AI_NAME)
	const players = names.map((name, i) => ({ name, color: COLOURS[i % COLOURS.length], type: name === AI_NAME ? "COMPUTER" : "HUMAN" }))
	store.setupPlayers = players.map((player) => ({ ...player }))

	let gameData = initData.gameData
	if (personal.name === "admin" && typeof gameData === "string" && gameData.trim() && gameData.trim() !== "{}") {
		try {
			const complete = decompress(gameData)
			if (Array.isArray(complete) && Array.isArray(complete[rf.EXPORT_HISTORY])) {
				complete[rf.EXPORT_HISTORY] = complete[rf.EXPORT_HISTORY].map(normalizeHistoryEntry)
			}
			console.log("HIST:", JSON.stringify(complete?.[rf.EXPORT_HISTORY] ?? []))
			console.log("COMPLETE:", JSON.stringify(complete))
		} catch {
			/* corrupt payloads are reported by importROWmodel */
		}
	}
	if (typeof gameData === "string") gameData = importROWmodel(gameData, initData.hiddenData, { finished: Boolean(initData.finishedGame) })

	setRng(new JavaRandom(Number(initData.gameID ?? Date.now())))
	store.setupSeed = Number(initData.gameID ?? Date.now())
	const freshGame = initFromGameData(gameData, players, options)
	if (freshGame && initData.displayNames && Object.keys(initData.displayNames).length) store.displayNames = initData.displayNames

	// OBG is authoritative for whose turn it is; align the engine to it, excluding
	// seats the server reports as missing (resigned / kicked).
	const serverCurrentPlayers = (Array.isArray(initData.currentPlayers) ? initData.currentPlayers : []).filter((n) => !store.missingPlayers.includes(n))
	alignToCurrentPlayers(serverCurrentPlayers)

	const chat = initData.chatData
	try {
		// The server stores chat as gzip+base64, not plain base64 JSON.
		const parsed = typeof chat === "string" && chat.length > 0 ? decompress(chat) : []
		store.chatData.splice(0, store.chatData.length, ...normalizeChat(parsed))
	} catch {
		/* ignore malformed chat */
		store.chatData.splice(0, store.chatData.length, ...normalizeChat([]))
	}

	setupLiveUpdates()
	// Game admins can create a game without owning a seat; they still need to persist
	// the opening (all starting hands) so the first players don't load empty hands.
	if (freshGame && personal.gameID > 0 && (personal.pov >= 0 || personal.pov === -1)) void controller.saveGameStart()
	else if (personal.pov !== -99) void controller.runAutomaIfNeeded()
}

/**
 * Live updates: one socket, one catch-up fetch on open/reconnect. There is no
 * periodic HTTP poll; saves broadcast their version through the socket.
 */
function setupLiveUpdates() {
	const personal = usePersonalStore()
	if (personal.gameID < 0 || personal.trainingGame || window.initData?.spoilerFree) {
		personal.WSstatus = "WSdisconnected"
		return
	}
	// Register once; ROWwebsocket re-attaches both callbacks to every new socket.
	setOnOpen(() => {
		void controller.reloadFromServer()
		if (personal.name) void controller.reloadChat()
	})
	setOnMessage(() => {
		void controller.reloadFromServer()
		if (personal.name) void controller.reloadChat()
	})
	void startWebSocket()
}
