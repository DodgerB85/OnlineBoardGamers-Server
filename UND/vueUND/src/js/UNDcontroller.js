import i18n from "../i18n"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import * as model from "./UNDmodel.js"
import * as serializeMod from "./UNDserialize.js"
import { appendHistory } from "./UNDhistory.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import {
	loadChat,
	loadFinalReveal,
	loadRewind,
	passKickout as passKickoutRequest,
	reloadGameData,
	resign,
	saveGame,
	saveZoom,
	updateDataFromLoadRewind,
	kickout,
} from "../backend/UND_IO.js"
import { broadcastGameUpdate, setOnMessage, setOnOpen, startWebSocket } from "../backend/UNDwebsocket.js"

function nowSeconds() {
	return Math.floor(Date.now() / 1000)
}

function errorText(error) {
	const code = error?.code || error?.message
	const key = `und.errors.${code}`
	if (i18n.global.te(key)) return i18n.global.t(key)
	return error?.message || i18n.global.t("error.invalidAction")
}

function phaseNumber(phase) {
	return phase === rf.PHASE.GAME_OVER ? 2 : 1
}

let finalRevealLoaded = false
let autoRevealGuard = false
let pendingReload = false
let reloadInFlight = false

export function canAct() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const state = store.game
	if (!state || store.saving || store.viewSettings.showReplay || store.viewSettings.performingRewind) return false
	if (state.phase === rf.PHASE.GAME_OVER || personal.finishedGame) return false
	if (state.current === null || state.current === undefined) return false
	return personal.controlsSeat(state.current)
}

export function canLocalPlay() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const state = store.game
	if (!state || !canAct()) return false
	if (state.pending) return personal.controlsSeat(state.pending.seat) && state.current === state.pending.seat
	return (state.phase === rf.PHASE.PLAY || state.phase === rf.PHASE.PRETURN) && state.current === state.active
}

function historyEntryFor(action, outcome, before, after, store, actingSeat) {
	const baseParams = {}
	if (action.type === "playCard") {
		Object.assign(baseParams, action)
		delete baseParams.type
		if (action.action === "ATTACK" || action.action === "SUPPRESS") {
			baseParams.hit = !!outcome.hit
			baseParams.totalDefence = outcome.totalDefence
		}
		if (action.action === "BLAST") {
			baseParams.blastResults = (outcome.results ?? []).map((row) => ({ unitId: row.unitId, defence: row.defence, dice: row.dice, hit: row.hit }))
		}
		if (action.action === "COMMAND") baseParams.drawnCount = outcome.drawn ?? 0
		if (action.action === "CONCEAL") baseParams.concealed = !!outcome.concealed
		if (action.action === "RECON") baseParams.drawnCount = outcome.drawn ?? 0
		if (action.action === "HUNKER" && outcome.escape) baseParams.escaped = true
	}
	if (action.type === "commitInitiative") {
		if (!action.reveal) {
			return { event: rf.HIST_INIT_COMMIT, params: null, hiddenHistory: { index: null, cardId: action.cardId, nonce: action.nonce } }
		}
		return { event: rf.HIST_INIT_COMMIT_REVEAL, params: { cardId: action.cardId, nonce: action.nonce } }
	}
	if (action.type === "revealInitiative") {
		return { event: rf.HIST_INIT_REVEAL, params: { cardId: action.cardId, nonce: action.nonce } }
	}
	if (action.type === "resolveCasualty") {
		return { event: rf.HIST_RESOLVE_CASUALTY, params: { units: before.pending?.units ? [...before.pending.units] : [] } }
	}
	if (action.type === "endTurn") return { event: rf.HIST_END_TURN, params: null }
	if (action.type === "endPreturn") return { event: rf.HIST_END_PRETURN, params: null }
	if (action.type === "playCard") return { event: rf.HIST_PLAY, params: baseParams }
	return null
}

function recordAction(action, outcome, before, after, actingSeat, store, personal) {
	const entry = historyEntryFor(action, outcome, before, after, store, actingSeat)
	if (!entry) return null
	const row = entry.params == null ? [entry.event, actingSeat, 0] : [entry.event, actingSeat, 0, entry.params]
	const time = appendHistory(store.history, entry.event, actingSeat, personal.gameCreationTimestamp, entry.params, nowSeconds())
	void time
	const index = store.history.length - 1
	if (entry.hiddenHistory) {
		const secret = after.seats[actingSeat]?.secret
		if (secret) secret.hiddenHistory.push({ index, cardId: entry.hiddenHistory.cardId, nonce: entry.hiddenHistory.nonce })
	}
	return row
}

function needsImmediateSave(action, outcome, before, after, actingSeat) {
	if (after.phase === rf.PHASE.GAME_OVER) return true
	if (after.phase !== before.phase) return true
	if (after.current !== actingSeat) return true
	if (["commitInitiative", "revealInitiative", "resolveCasualty", "endTurn", "endPreturn"].includes(action.type)) return true
	if (action.type === "playCard") {
		if (["COMMAND", "RECON", "ATTACK", "SUPPRESS", "BLAST"].includes(action.action)) return true
		if (outcome.pending) return true
		if (outcome.escape) return true
	}
	return false
}

async function persistTurn(options = {}) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return true
	let state = store.game
	if (!state) return true
	let ended = state.phase === rf.PHASE.GAME_OVER
	let finalReveal = false
	if (ended && !finalRevealLoaded) {
		try {
			if (!personal.trainingGame) {
				const reveal = await loadFinalReveal(personal.gameID, personal.latestUpdate)
				if (!reveal.hiddenData) throw new Error("empty final reveal")
				// The acting seat's live state already has the ending move; only fill the other seat.
				model.applyFinalReveal(reveal.hiddenData, { keepSeat: options.actorSeat })
			} else {
				model.ensureAllSeatsHidden()
				model.applyFinalReveal(null)
			}
			state = store.game
			finalRevealLoaded = true
			finalReveal = true
		} catch (error) {
			console.error("Could not reveal final hidden state", error)
			store.gameMessages.errorText = i18n.global.t("error.savingGame")
			return false
		}
	} else if (!ended) {
		finalRevealLoaded = false
	}
	ended = state.phase === rf.PHASE.GAME_OVER
	if (personal.trainingGame) {
		model.ensureAllSeatsHidden()
		state = store.game
	}
	const names = model.seatNames()
	const current = state.current
	const currentName = current !== null && current !== undefined ? names[current] ?? null : null
	const rotated = currentName ? [currentName, ...names.filter((name) => name !== currentName)] : []
	const currentSeats = current !== null && current !== undefined ? [current] : []
	const remainSeats = current !== null && current !== undefined ? [current, 1 - current] : []
	const actorSeat = options.actorSeat ?? current
	const writerSeat = actorSeat ?? model.mySeat()
	const gameStart = Boolean(options.gameStart)
	let exported
	if (ended) {
		const opening = serializeMod.buildOpening(state) ?? store.replayOpening
		exported = model.exportPayload(true, { opening })
	} else if (personal.trainingGame || gameStart) {
		exported = model.exportPayload(false, { allPlayers: true, includeOpening: gameStart })
	} else {
		const viewerName = names[writerSeat] ?? personal.name
		exported = model.exportPayload(false, { viewerName, viewerSeat: writerSeat })
	}
	let winnerSeat = null
	let finalPositionsSeats
	let finalGroups
	let winnerName
	if (ended && state.winner !== null && state.winner !== undefined) {
		winnerSeat = state.winner
		const loser = 1 - winnerSeat
		finalPositionsSeats = [[winnerSeat], [loser]]
		winnerName = names[winnerSeat] ?? null
		finalGroups = [[winnerName], [names[loser] ?? ""]]
	}
	const actingName = rf.SUPER_USERS.includes(personal.name) ? names[writerSeat] ?? personal.name : personal.name
	const body = {
		gameID: personal.gameID,
		latestUpdate: personal.latestUpdate,
		gameData: exported.gameData,
		hiddenData: exported.hiddenData,
		turn: store.turn,
		phase: phaseNumber(state.phase),
		status: ended ? "FINISHED" : "ACTIVE",
		finalReveal: ended && finalReveal,
		allIsCurrentPlayers: currentName ? [currentName] : [],
		allRemainingPlayersInTurnOrder: rotated,
		allIsCurrentPlayerSeats: currentSeats,
		allRemainingPlayerSeats: remainSeats,
		saveRewind: true,
		midTurnSave: Boolean(options.midTurn) && !ended,
		gameStart,
		actor: actingName,
		winner: winnerName,
		winnerSeat: winnerSeat ?? undefined,
		winnerSeats: winnerSeat !== null ? [winnerSeat] : undefined,
		finalPositions: finalGroups,
		finalPositionsSeats,
	}
	store.saving = true
	let savedOk = false
	let syncFailed = false
	let finishedElsewhere = false
	try {
		const result = await saveGame(body)
		if (result.syncError) {
			syncFailed = true
		} else if (result.finishedGame) {
			finishedElsewhere = true
		} else {
			personal.latestUpdate = Number(result.latestUpdate ?? personal.latestUpdate)
			window.initData.latestUpdate = personal.latestUpdate
			personal.secondsToNextKickout = result.secondsToNextKickout ?? personal.secondsToNextKickout
			personal.kickoutRequired = Number(result.kickoutRequired ?? 0)
			if (Array.isArray(result.KickoutFlexiDataArray)) {
				personal.kickoutFlexiData = result.KickoutFlexiDataArray
				window.initData.KickoutFlexiDataArray = result.KickoutFlexiDataArray
			}
			if (ended) personal.finishedGame = true
			if (ended) {
				store.replayOpening = serializeMod.buildOpening(store.game) ?? store.replayOpening
				store.undoSnapshot = null
				store.wholeTurnResetData = null
			} else if (options.midTurn) {
				model.snapshotTurn()
			} else {
				store.undoSnapshot = null
				store.wholeTurnResetData = null
			}
			savedOk = true
		}
	} catch (error) {
		console.error("Error saving game", error)
		store.gameMessages.errorText = i18n.global.t("error.savingGame")
	} finally {
		store.saving = false
	}
	if (syncFailed) {
		if (!gameStart) store.gameMessages.errorText = i18n.global.t("error.olderVersion")
		await reloadFromServer()
		return "sync"
	}
	if (finishedElsewhere) {
		if (ended) personal.finishedGame = true
		await reloadFromServer()
		return true
	}
	if (savedOk) {
		if (!ended && !options.midTurn && !gameStart) await afterTurnChange()
		broadcastGameUpdate()
	}
	if (pendingReload) {
		pendingReload = false
		void reloadFromServer()
	}
	return savedOk
}

/** Persist the freshly generated opening (both decks + the first hand) so replay has a start point. */
export async function saveGameStart() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return false
	model.ensureAllSeatsHidden()
	model.prepareCurrentSeat()
	store.touch()
	return persistTurn({ gameStart: true })
}

async function maybeAutoReveal() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (autoRevealGuard || store.saving || personal.finishedGame || store.viewSettings.showReplay) return
	const state = store.game
	if (!state || state.phase !== rf.PHASE.REVEAL || state.current !== 0 || !personal.controlsSeat(0)) return
	const choice = state.seats[0].secret?.initChoice
	if (!choice) return
	autoRevealGuard = true
	try {
		await submitAction({ type: "revealInitiative", cardId: choice.cardId, nonce: choice.nonce })
	} finally {
		autoRevealGuard = false
	}
}

export async function afterTurnChange() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const state = store.game
	if (!state || personal.finishedGame || state.phase === rf.PHASE.GAME_OVER) return
	if (state.current === null || state.current === undefined) return
	const changed = model.prepareCurrentSeat()
	if (changed) store.touch()
	const ready = store.game
	if (ready.phase === rf.PHASE.REVEAL && ready.current === 0 && personal.controlsSeat(0)) {
		await maybeAutoReveal()
		return
	}
	if (personal.controlsSeat(ready.current)) {
		if (ready.phase === rf.PHASE.PLAY || ready.phase === rf.PHASE.PRETURN || ready.phase === rf.PHASE.COMMIT) {
			model.snapshotTurn()
		}
	}
}

/** Submit any engine action (used by UI and replay-free live play). */
export async function submitAction(action, options = {}) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!canAct() && action.type !== "endPreturn") {
		store.gameMessages.errorText = i18n.global.t("error.notYourTurn")
		return false
	}
	store.clearMessages()
	const before = eng.clone(store.game)
	const actingSeat = before.current
	const beforeHistoryLength = store.history.length
	let result
	try {
		result = eng.applyAction(before, action)
	} catch (error) {
		store.gameMessages.errorText = errorText(error)
		return false
	}
	const after = result.state
	const outcome = result.outcome ?? {}
	// Undo snapshot for local deterministic actions (cleared after any immediate save).
	const immediate = needsImmediateSave(action, outcome, before, after, actingSeat)
	recordAction(action, outcome, before, after, actingSeat, store, personal)
	if (!immediate) {
		store.undoSnapshot = { state: before, historyLength: beforeHistoryLength }
	} else {
		store.undoSnapshot = null
	}
	store.setGame(after)
	store.turn = Number(after.round ?? store.turn)
	store.clearSelection()
	store.touch()
	if (action.type === "resolveCasualty" && outcome.resolved) {
		const removed = outcome.resolved.filter((row) => row.cardId || row.counterRemoved).length
		if (removed > 0) store.gameMessages.successText = i18n.global.t("und.messages.casualtyResolved")
	}
	if (immediate) {
		const midTurn = after.phase !== rf.PHASE.GAME_OVER && after.current === actingSeat && after.phase === before.phase
		const ok = await persistTurn({ actorSeat: actingSeat, midTurn })
		if (ok === false) {
			store.history.splice(beforeHistoryLength)
			store.setGame(before)
			store.undoSnapshot = null
			return false
		}
		if (ok === true) await maybeAutoReveal()
		return ok === true || ok === "sync"
	}
	if (!store.wholeTurnResetData) model.snapshotTurn()
	return true
}

export async function submitCommitInitiative(cardId) {
	const store = useModelStore()
	const state = store.game
	if (!state || state.phase !== rf.PHASE.COMMIT) return false
	const seat = state.current
	const isLast = seat === 1
	return submitAction({
		type: "commitInitiative",
		cardId,
		nonce: eng.randomNonce(),
		reveal: isLast,
	})
}

export async function submitReveal() {
	const store = useModelStore()
	const state = store.game
	const choice = state?.seats?.[0]?.secret?.initChoice
	if (!choice) {
		store.gameMessages.errorText = i18n.global.t("und.errors.NO_COMMITMENT")
		return false
	}
	return submitAction({ type: "revealInitiative", cardId: choice.cardId, nonce: choice.nonce })
}

export async function submitEndTurn() {
	return submitAction({ type: "endTurn" })
}

export async function submitEndPreturn() {
	return submitAction({ type: "endPreturn" })
}

export async function submitResolveCasualty() {
	return submitAction({ type: "resolveCasualty" })
}

export async function playCardAction(cardId, actionType, params = {}) {
	const store = useModelStore()
	const state = store.game
	if (!state) return false
	const seat = state.current
	const card = rf.cardOf(cardId)
	const def = rf.cardAction(card, actionType)
	const value = rf.actionValue(def) ?? 1
	const action = { type: "playCard", cardId, action: actionType, ...params }
	if (actionType === "ATTACK" || actionType === "SUPPRESS") {
		action.dice = eng.rollDice(value)
	} else if (actionType === "BLAST") {
		const targetTile = state.board.tiles.findIndex((tile) => tile?.mortarTarget[seat])
		const dice = {}
		if (targetTile >= 0) {
			for (const unitId of eng.unitsOnTile(state, targetTile)) dice[unitId] = eng.rollDice(value)
		}
		action.dice = dice
	}
	return submitAction(action)
}

export function undo() {
	const store = useModelStore()
	if (!store.undoSnapshot || store.saving || store.viewSettings.showReplay) return false
	const snapshot = store.undoSnapshot
	store.undoSnapshot = null
	return model.restoreSnapshot(snapshot)
}

export function resetTurn() {
	const store = useModelStore()
	if (!store.wholeTurnResetData || store.saving || store.viewSettings.showReplay) return false
	const snapshot = store.wholeTurnResetData
	const restored = model.restoreSnapshot(snapshot)
	store.wholeTurnResetData = snapshot
	return restored
}

export function serialize() {
	return model.exportPayload(false)
}

export async function reloadFromServer() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0 || store.viewSettings.showReplay) return false
	if (store.saving) {
		pendingReload = true
		return false
	}
	if (reloadInFlight) return false
	reloadInFlight = true
	try {
		const data = await reloadGameData(personal.gameID, personal.latestUpdate)
		if (data.gameDoesNotExist) return false
		if (Array.isArray(data.missingPlayers)) store.missingPlayers = data.missingPlayers
		if (data.kickoutVotesData) store.kickoutVotesData = data.kickoutVotesData
		if (data.kickoutVoteThreshold != null) store.kickoutVoteThreshold = Number(data.kickoutVoteThreshold)
		if (data.kickoutRequired != null) personal.kickoutRequired = Number(data.kickoutRequired)
		if (data.secondsToNextKickout != null) personal.secondsToNextKickout = Number(data.secondsToNextKickout)
		if (Array.isArray(data.KickoutFlexiDataArray)) {
			personal.kickoutFlexiData = data.KickoutFlexiDataArray
			window.initData.KickoutFlexiDataArray = data.KickoutFlexiDataArray
		}
		if (data.latest) return false
		if (String(data.latestUpdate) === String(personal.latestUpdate)) return false
		const applied = model.restoreFromData(data, { finished: Boolean(data.finishedGame || personal.finishedGame) })
		if (!applied) return false
		personal.latestUpdate = Number(data.latestUpdate)
		window.initData.latestUpdate = data.latestUpdate
		if (data.finishedGame) personal.finishedGame = true
		store.touch()
		if (!personal.finishedGame) await afterTurnChange()
		return true
	} catch (error) {
		console.error("Error reloading game data", error)
		return false
	} finally {
		reloadInFlight = false
	}
}

export async function reloadChat() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	try {
		const raw = await loadChat(personal.gameID)
		model.updateChatFromRaw(raw)
	} catch (error) {
		console.error("Error reloading chat", error)
	}
}

let zoomSaveTimer
export function persistZoom(level) {
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	if (zoomSaveTimer) clearTimeout(zoomSaveTimer)
	zoomSaveTimer = setTimeout(() => {
		void saveZoom(personal.gameID, level).catch(() => undefined)
	}, 800)
}

export async function resignGame() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0 || personal.trainingGame) return
	try {
		const seat = rf.SUPER_USERS.includes(personal.name) && personal.pov >= 0 ? personal.pov : null
		const result = await resign(personal.gameID, personal.latestUpdate, seat)
		if (result.syncError) {
			store.gameMessages.errorText = i18n.global.t("error.olderVersion")
			await reloadFromServer()
			return
		}
		if (result.finishedGame) personal.finishedGame = true
		store.viewSettings.showResignConfirm = false
		await reloadFromServer()
		broadcastGameUpdate()
	} catch (error) {
		store.gameMessages.errorText = error?.message || i18n.global.t("error.resigning")
	}
}

export async function passKickout() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	try {
		const result = await passKickoutRequest(personal.gameID, personal.latestUpdate)
		if (result.syncError) {
			store.gameMessages.errorText = i18n.global.t("error.olderVersion")
			await reloadFromServer()
			return
		}
		if (result.finishedGame) personal.finishedGame = true
		personal.latestUpdate = Number(result.latestUpdate ?? personal.latestUpdate)
		window.initData.latestUpdate = result.latestUpdate
		applyKickoutResponse(result)
		personal.kickoutRequired = 0
		store.kickoutVotesData = {}
		broadcastGameUpdate()
	} catch (error) {
		store.gameMessages.errorText = error?.message || i18n.global.t("error.kickingOut")
	}
}

export async function kickoutPlayer(kickedName) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0 || !kickedName) return
	try {
		const names = model.seatNames()
		const voterSeat = personal.pov >= 0 ? personal.pov : null
		const result = await kickout(personal.gameID, kickedName, personal.latestUpdate, names.indexOf(kickedName), voterSeat)
		if (result.syncError) {
			store.gameMessages.errorText = i18n.global.t("error.olderVersion")
			await reloadFromServer()
			return
		}
		if (result.voteCast) {
			if (result.votesData) store.kickoutVotesData = JSON.parse(result.votesData)
			if (result.threshold != null) store.kickoutVoteThreshold = Number(result.threshold)
			broadcastGameUpdate()
			return
		}
		if (result.finishedGame) personal.finishedGame = true
		personal.kickoutRequired = 0
		store.kickoutVotesData = {}
		await reloadFromServer()
		broadcastGameUpdate()
	} catch (error) {
		store.gameMessages.errorText = error?.message || i18n.global.t("error.kickingOut")
	}
}

function applyKickoutResponse(data) {
	if (data.secondsToNextKickout != null) personalSecondsUpdate(data.secondsToNextKickout)
	if (data.kickoutRequired != null) personalKickoutUpdate(data.kickoutRequired)
	if (Array.isArray(data.KickoutFlexiDataArray)) {
		const personal = usePersonalStore()
		personal.kickoutFlexiData = data.KickoutFlexiDataArray
		window.initData.KickoutFlexiDataArray = data.KickoutFlexiDataArray
	}
}

function personalSecondsUpdate(value) {
	const personal = usePersonalStore()
	personal.secondsToNextKickout = Number(value)
}
function personalKickoutUpdate(value) {
	const personal = usePersonalStore()
	personal.kickoutRequired = Number(value)
}

export async function rewind() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	if (store.viewSettings.showReplay) {
		store.gameMessages.rewindErrorText = i18n.global.t("und.errors.exitReplayFirst")
		return
	}
	if (personal.finishedGame || store.game?.phase === rf.PHASE.GAME_OVER) {
		store.gameMessages.rewindErrorText = i18n.global.t("und.errors.gameEnded")
		return
	}
	if (store.viewSettings.performingRewind) return
	store.viewSettings.performingRewind = true
	store.gameMessages.rewindErrorText = ""
	try {
		const data = await loadRewind(personal.gameID, personal.latestUpdate)
		if (data.syncError) {
			store.gameMessages.rewindErrorText = i18n.global.t("error.olderVersion")
			return
		}
		if (data.finishedGame) {
			store.gameMessages.rewindErrorText = i18n.global.t("und.errors.gameEnded")
			return
		}
		if (data.errorMessage || !data.gameData) {
			store.gameMessages.rewindErrorText = data.errorMessage ?? i18n.global.t("und.errors.noRewindData")
			return
		}
		const applied = model.restoreFromData(data, { finished: false })
		if (!applied) {
			store.gameMessages.rewindErrorText = i18n.global.t("error.loadGame")
			return
		}
		personal.latestUpdate = Number(data.latestUpdate ?? personal.latestUpdate)
		window.initData.latestUpdate = data.latestUpdate
		if (Array.isArray(data.missingPlayers)) store.missingPlayers = data.missingPlayers
		applyKickoutResponse(data)
		store.undoSnapshot = null
		store.turn = Number(store.game.round ?? store.turn)
		const state = store.game
		const names = model.seatNames()
		const current = state.current
		const currentName = current !== null && current !== undefined ? names[current] : null
		const rotated = currentName ? [currentName, ...names.filter((n) => n !== currentName)] : []
		const writerSeat = current ?? model.mySeat()
		const exported = personal.trainingGame ? model.exportPayload(false, { allPlayers: true }) : model.exportPayload(false, { viewerName: names[writerSeat] ?? personal.name, viewerSeat: writerSeat })
		const result = await updateDataFromLoadRewind({
			gameID: personal.gameID,
			latestUpdate: personal.latestUpdate,
			turn: store.turn,
			phase: phaseNumber(state.phase),
			gameData: exported.gameData,
			hiddenData: exported.hiddenData,
			allIsCurrentPlayers: currentName ? [currentName] : [],
			allRemainingPlayersInTurnOrder: rotated,
			allIsCurrentPlayerSeats: current !== null && current !== undefined ? [current] : [],
			allRemainingPlayerSeats: current !== null && current !== undefined ? [current, 1 - current] : [],
		})
		if (result.syncError) {
			store.gameMessages.rewindErrorText = i18n.global.t("error.olderVersion")
			return
		}
		if (result.finishedGame) {
			store.gameMessages.rewindErrorText = i18n.global.t("und.errors.gameEnded")
			return
		}
		personal.latestUpdate = Number(result.latestUpdate)
		window.initData.latestUpdate = result.latestUpdate
		applyKickoutResponse(result)
		broadcastGameUpdate()
		await afterTurnChange()
	} catch (error) {
		console.error("Error rewinding the game", error)
		store.gameMessages.rewindErrorText = i18n.global.t("und.errors.rewindFailed")
	} finally {
		store.viewSettings.performingRewind = false
	}
}

function setupLiveUpdates() {
	const personal = usePersonalStore()
	if (personal.gameID < 0 || personal.trainingGame || window.initData?.spoilerFree) {
		personal.WSstatus = "WSdisconnected"
		return
	}
	setOnOpen(() => {
		void reloadFromServer()
		if (personal.name) void reloadChat()
	})
	setOnMessage(() => {
		void reloadFromServer()
		if (personal.name) void reloadChat()
	})
	void startWebSocket()
}

export async function startController() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	setupLiveUpdates()
	await afterTurnChange()
	// If a promoted/restored game is already waiting on our forced reveal, maybeAutoReveal was called above.
	if (store.game && !personal.finishedGame) store.touch()
}

export async function kickoutResponsePlaceholder() {
	/* kept for component imports */
	void kickout
}
