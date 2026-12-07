/**
 * ROW model: builds the game, exposes the engine, and handles persistence.
 * Mirrors the role of FCMmodel / RNBmodel.
 */
import i18n from "../i18n"
import { JavaRandom, defaultOptions } from "./ROWcore"
import { Game } from "./ROWengine"
import { compactAction, compactHistoryActionParams, deserializeGame, expandHistoryAction, exportROWmodel, importROWmodel, serializeGame } from "./ROWfuncs"
import { normalizeChat } from "./ROWchat"
import { decompress } from "../backend/ROW_IO"
import { startWebSocket, setOnMessage } from "../backend/ROWwebsocket"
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

/** Replay payload as compact action tuples, without repeating the action code. */
export function actionHistoryParams(action, followups = []) {
	const first = compactHistoryActionParams(action)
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
 * Compact history row: [eventCode, playerIndex, secondsSincePreviousEntry, params].
 * Oldest first. `eventCode` is `rf.HIST_*` or `rf.actionCode(ActionType)`;
 * params[0] is the action's mask/value payload (or null when only follow-ups
 * exist), and later entries are full compact follow-up actions.
 */
export function addHistory(event, playerIndex, timeOffset = 0, params = null) {
	const store = useModelStore()
	const personal = usePersonalStore()
	let time = Math.round(Date.now() / 1000 - personal.gameCreationTimestamp + timeOffset)
	for (const entry of store.history) time -= entry[2]
	time = Math.max(0, time)
	const stored = params == null ? null : JSON.parse(JSON.stringify(params))
	store.history.push(stored == null ? [event, playerIndex, time] : [event, playerIndex, time, stored])
	// shortcut: history is capped at 1000 entries, upgrade to a replay base snapshot if games grow longer.
	if (store.history.length > rf.HISTORY_LIMIT) {
		const dropped = store.history.shift()
		store.history[0][2] += dropped[2]
	}
}

/** Restore the RNG seed captured in a serialized snapshot, if present. */
export function restoreRng(serialized) {
	const state = serialized?.rngState
	if (state && rng instanceof JavaRandom) rng.setState(state)
}

export function savedPayload(forGameOver = false) {
	return exportROWmodel(getGame(), rng, forGameOver)
}

/** Restore the replay starting position carried in a saved payload. */
export function restoreReplayInitial(payload) {
	const store = useModelStore()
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
	const valid = order.filter((n) => g.state.playerStates[n])
	if (valid.length === 0) return false
	const liveOrder = turnQueue(g.state.playerOrder, g.currentPlayer)
	const same = valid.length === liveOrder.length && valid.every((name, index) => name === liveOrder[index])
	if (same) return false
	g.state.playerOrder = valid
	g.state.currentPlayer = valid[0]
	g.beginTurn(false)
	store.touch()
	snapshotTurn()
	return true
}

/** A rewind point saved before the opening can be history-only. Rebuild it from
 *  the opening snapshot so the client never tries to deserialize `{history}`. */
export function withHistoryOnlyFallback(payload, replayInitial) {
	if (!payload || typeof payload !== "object" || payload.v === 1) return payload
	const keys = Object.keys(payload)
	if (keys.some((key) => key !== "history" && key !== "displayNames")) return payload
	if (!replayInitial || replayInitial.v !== 1) return payload
	const opening = JSON.parse(JSON.stringify(replayInitial))
	opening.history = payload.history
	opening.displayNames = payload.displayNames
	return opening
}

/** Legacy string events (dev saves) become the numeric history codes. */
function historyCode(event) {
	if (typeof event !== "string") return event
	return rf.HISTORY_CODE_BY_NAME[event] ?? rf.actionCode(event) ?? event
}

function migrateHistoryEntry(entry) {
	if (!Array.isArray(entry) || typeof entry[0] !== "string") return entry
	const [event, player, delta, params] = entry
	const code = historyCode(event)
	if (code === event || code === rf.HIST_ADMIN_EDIT || code < rf.HIST_ACTION_BASE || !Array.isArray(params)) {
		return [code, player, delta, ...(params === undefined ? [] : [params])]
	}
	const [action, ...followups] = params
	const migrated = []
	if (action != null) migrated.push(compactHistoryActionParams(action))
	if (followups.length) {
		if (migrated.length === 0) migrated.push(null)
		for (const followup of followups) migrated.push(compactAction(followup))
	}
	return migrated.length ? [code, player, delta, migrated] : [code, player, delta]
}

/** Restore the history log carried inside a serialized payload, if present. */
export function restoreHistoryFrom(payload) {
	const store = useModelStore()
	if (payload?.displayNames) store.displayNames = payload.displayNames
	if (!payload || !Array.isArray(payload.history)) return
	store.history.splice(0, store.history.length, ...payload.history.map(migrateHistoryEntry))
}

export function initFromGameData(gameData, players, options) {
	const store = useModelStore()
	store.clearAction()
	if (gameData && typeof gameData === "object" && gameData.v === 1) {
		restoreRng(gameData)
		store.setGame(deserializeGame(gameData))
		restoreHistoryFrom(gameData)
		restoreReplayInitial(gameData)
		if (Number.isFinite(Number(gameData.turn))) store.turn = Number(gameData.turn)
		snapshotTurn()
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
	store.kickoutVotesData = initData.kickoutVotesData ?? {}
	store.kickoutVoteThreshold = Number(initData.kickoutVoteThreshold ?? 0)
	store.missingPlayers = Array.isArray(initData.missingPlayers) ? initData.missingPlayers : []
	store.deleteVotesData = initData.deleteVotesData ?? {}
	store.statsExcludeVotesData = initData.statsExcludeVotesData ?? {}
	personal.votedToDelete = Boolean(store.deleteVotesData[personal.name])
	personal.votedToExclude = Boolean(store.statsExcludeVotesData[personal.name])
	personal.trainingGame = Array.isArray(initData.startingOptions) && initData.startingOptions.includes(SO_TRAINING_GAME)
	personal.transactionID = String(initData.transactionID ?? "")
	personal.chatNotification = Boolean(initData.chatNotification)
	personal.zoom = Number(initData.myZoomLevel ?? DEFAULT_ZOOM)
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
	if (typeof gameData === "string") gameData = importROWmodel(gameData)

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
	if (freshGame && personal.pov >= 0 && personal.gameID > 0) void controller.saveGameStart()
	else if (personal.pov !== -99) void controller.runAutomaIfNeeded()
}

/**
 * Live updates: start the websocket and, as a fallback, poll for newer data.
 * Both paths funnel into controller.reloadFromServer(), which no-ops when the
 * server version matches the local one.
 */
function setupLiveUpdates() {
	const personal = usePersonalStore()
	// Anonymous viewers get the rendered position but cannot call the login-only
	// data endpoint, so do not start the websocket/poll loop for them.
	if (personal.gameID < 0 || personal.pov === -99) return
	// Register the handler once; ROWwebsocket re-attaches it to every new socket,
	// so live push survives reconnects.
	setOnMessage(() => {
		void controller.reloadFromServer()
		void controller.reloadChat()
	})
	void startWebSocket()
	setInterval(() => {
		void controller.reloadFromServer()
		void controller.reloadChat()
	}, 20000)
}
