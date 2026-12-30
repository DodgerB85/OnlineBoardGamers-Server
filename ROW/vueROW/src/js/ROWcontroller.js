/**
 * ROW controller: turn/action orchestration and server persistence.
 * Mirrors the role of FCMcontroller / RNBcontroller.
 */
import * as model from "./ROWmodel"
import * as view from "./ROWview"
import { certificateGainBlocked } from "./ROWmap"
import i18n from "../i18n"
import { deserializeGame, finalPositionsFor, importROWmodel, serializeGame } from "./ROWfuncs"
import { normalizeChat } from "./ROWchat"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { decompress, loadChat, loadFinalReveal, loadRewind, reloadGameData, resign, saveGame, saveZoom, updateDataFromLoadRewind, kickout, passKickout as passKickoutRequest } from "../backend/ROW_IO"
import { broadcastGameUpdate } from "../backend/ROWwebsocket"
import { retryDelay } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"
import { ActionType, PHASE_MAIN, PHASE_GAME_OVER } from "./ROWreference"
import * as rf from "./ROWreference"
import { HIDDEN_INFO_ACTIONS } from "./ROWcore"
import { AI_NAME, playAutomaTurns } from "./automa/index"
import { applyAdminChanges, compactAdminChanges } from "./ROWadmin"

export function isHiddenInfoAction(actionType) {
	return HIDDEN_INFO_ACTIONS.has(actionType)
}

// No-choice gains that would otherwise need a pointless click: money, certificates
// and exchange tokens. Auto-collected only when the stack offers exactly this one
// action, and recorded as a follow-up so undo and replay see one step.
const AUTO_COLLECT_ACTIONS = new Set([
	ActionType.GAIN_1_DOLLAR,
	ActionType.GAIN_2_DOLLARS,
	ActionType.GAIN_3_DOLLARS,
	ActionType.GAIN_4_DOLLARS,
	ActionType.GAIN_5_DOLLARS,
	ActionType.GAIN_12_DOLLARS,
	ActionType.GAIN_1_DOLLAR_PER_ENGINEER,
	ActionType.GAIN_1_DOLLAR_PER_CRAFTSMAN,
	ActionType.GAIN_2_DOLLARS_PER_BUILDING_IN_WOODS,
	ActionType.GAIN_2_DOLLARS_PER_STATION,
	ActionType.GAIN_1_CERTIFICATE,
	ActionType.GAIN_2_CERTIFICATES,
	ActionType.GAIN_2_CERTIFICATES_AND_2_DOLLARS_PER_TEEPEE_PAIR,
	ActionType.GAIN_1_CERTIFICATE_AND_1_DOLLAR_PER_BELL,
	ActionType.GAIN_EXCHANGE_TOKEN,
])

/** The next automatic gain, unless the stack leaves the player a real choice. */
function autoCollectAction(g) {
	const stack = g.getActionStack?.()
	const next = stack?.immediateActions?.[0] ?? stack?.actions?.[0]
	if (!next) return null
	const actions = [...next.getPossibleActions()]
	return actions.length === 1 && AUTO_COLLECT_ACTIONS.has(actions[0]) ? actions[0] : null
}

/** Coalesces mid-turn saves triggered by hidden-information reveals. */
let midTurnSavePromise = null
let midTurnSaveDirty = false
let endingTurn = false
/** The final all-seat reveal is fetched once, when the game ends. */
let finalRevealLoaded = false
/** Set for the one submit that follows a confirmation dialog. */
let permanentActionConfirmed = false

/** Engine errors are ROWError codes; show the translated text when there is one. */
function errorText(error) {
	const code = error?.error ?? error?.message
	const key = `row.errors.${code}`
	return i18n.global.te(key) ? i18n.global.t(key) : String(error?.message ?? error ?? "")
}

/** Only the seat whose turn it is may act (practice games excepted). */
export function canAct() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const g = store.game
	if (!g) return false
	if (g.isEnded()) return false
	if (store.saving || store.viewSettings.performingRewind || store.viewSettings.generatingReplay) return false
	if (store.viewSettings.showReplay) return false
	return personal.canPlay(g.currentPlayer)
}

function captureUndo() {
	const g = useModelStore().game
	return g ? JSON.parse(JSON.stringify(serializeGame(g, model.getRng()))) : null
}

export function submit(action, followup = null) {
	const store = useModelStore()
	const g = store.getGame()
	store.gameMessages.errorText = ""
	const confirmed = permanentActionConfirmed
	permanentActionConfirmed = false
	if (!canAct()) {
		store.gameMessages.errorText = i18n.global.t("error.notYourTurn")
		return false
	}
	if (g.possibleActions().has(action.type) && certificateGainBlocked(g, action.type)) {
		store.gameMessages.errorText = i18n.global.t("row.errors.NO_SPACE_FOR_CERTIFICATE")
		return false
	}
	if (!g.getDrawDiscardState?.()) store.permanentDrawFlowConfirmed = false
	// Warn before a hidden deck reveal: it moves the reset checkpoint past the
	// reveal, so the turn can no longer be reset to before this action. The
	// draw-up-to flow only needs the warning once.
	if (isHiddenInfoAction(action.type) && !confirmed && !(action.type === ActionType.DRAW_UP_TO_CARD && store.permanentDrawFlowConfirmed)) {
		store.pendingPermanentAction = action
		return false
	}
	const before = captureUndo()
	const own = g.playerState(g.currentPlayer)
	const wealth = [own.balance, own.tempCertificates + own.permanentCertificates()]
	const from = action.steps?.length ? g.getTrail().currentLocation(g.currentPlayer) : null
	const to = action.steps?.length ? action.steps[action.steps.length - 1] : null
	const extra = {}
	if (from) extra.fromArt = view.trailArtId(from)
	if (to) extra.toArt = view.trailArtId(to)
	else if (action.location && !action.building) extra.locationArt = view.trailArtId(action.location)
	if (action.steps?.length) {
		extra.stepArts = action.steps.map((name) => view.trailArtId(name))
		if (from && action.type !== ActionType.MOVE_3_FORWARD_WITHOUT_FEES) {
			const { cost, playerFees } = g.getTrail().buildMove(from, action.steps, g.currentPlayer, own.balance, g.state.players.length)
			if (cost) extra.bankFees = cost
			if (Object.keys(playerFees).length) extra.playerFees = playerFees
		}
	}
	if (action.type.startsWith("CHOOSE_FORESIGHT")) {
		// Record the chosen Kansas City tile: it leaves the board, so history cannot look it up later.
		const tile = g.getForesights().choices(Number(action.type.slice(-1)) - 1)[action.choice]
		if (tile && "worker" in tile) extra.worker = tile.worker
		else if (tile) extra.locationArt = view.foresightArtId(tile)
	}
	if (action.type === ActionType.DELIVER_TO_CITY && g.atKansasCity()) {
		// Kansas City sells (and discards) the whole hand, so history has to keep
		// the cards and the delivery costs before perform clears them.
		extra.cattleCards = own.hand.map((card) => ({ ...card }))
		extra.soldValue = own.handValue()
		extra.certificates = Math.max(Number(action.certificates) || 0, own.permanentCertificates())
		extra.transport = g.getRailroadTrack().transportCosts(g.currentPlayer, action.city)
	}
	// Collect simple no-choice gains without making the player click again. Keep
	// them in the same history entry as the action that triggered them, so one
	// undo undoes both.
	const followups = []
	let performed = false
	try {
		g.perform(g.currentPlayer, action, model.getRng())
		performed = true
		// A chosen follow-up (e.g. the station-upgrade disc) shares this action's
		// history entry, undo step and rollback.
		if (followup) {
			g.perform(g.currentPlayer, followup, model.getRng())
			followups.push(followup)
		}
		for (let guard = 0; guard < 20; guard++) {
			const next = autoCollectAction(g)
			if (!next) break
			const gain = { type: next }
			g.perform(g.currentPlayer, gain, model.getRng())
			followups.push(gain)
		}
	} catch (err) {
		if (performed) {
			model.restoreRng(before)
			store.setGame(deserializeGame(before))
		}
		store.gameMessages.errorText = errorText(err)
		return false
	}
	store.clearAction()
	store.clearMovePlan()
	const revealsHiddenInfo = isHiddenInfoAction(action.type)
	store.undoSnapshot = revealsHiddenInfo ? null : g.canUndo() ? before : null
	model.addHistory(
		rf.actionCode(action.type),
		model.playerIndexByName(g.currentPlayer),
		0,
		model.actionHistoryParams(action, followups, from, extra),
		rf.HIDDEN_HISTORY_ACTIONS.has(action.type),
		wealth,
	)
	if (followups.length) {
		const messages = followups
			.map((followup) => {
				const key = `row.actions.descriptions.${followup.type}`
				return i18n.global.te(key) ? i18n.global.t(key) : ""
			})
			.filter(Boolean)
		if (messages.length) store.gameMessages.successText = messages.join(" · ")
	}
	// A revealed card is already committed; move the reset point past it and persist
	// immediately so a refresh cannot hand the player a different card.
	if (revealsHiddenInfo) model.snapshotTurn()
	store.touch()
	if (revealsHiddenInfo) void scheduleMidTurnSave()
	return true
}

/** Apply the hidden-info action the player just confirmed as permanent. */
export function confirmPermanentAction() {
	const store = useModelStore()
	const action = store.pendingPermanentAction
	if (!action) return false
	store.pendingPermanentAction = null
	if (action.type === ActionType.DRAW_UP_TO_CARD) store.permanentDrawFlowConfirmed = true
	permanentActionConfirmed = true
	return submit(action)
}

export function cancelPermanentAction() {
	useModelStore().pendingPermanentAction = null
}

/**
 * Persist a hidden-information reveal without ending the turn. Saves are
 * coalesced: a burst of reveals writes the latest state once, not once each.
 */
function scheduleMidTurnSave() {
	midTurnSaveDirty = true
	if (midTurnSavePromise) return midTurnSavePromise
	midTurnSavePromise = (async () => {
		try {
			while (midTurnSaveDirty) {
				midTurnSaveDirty = false
				await persistTurn(false, true)
			}
		} finally {
			midTurnSavePromise = null
		}
	})()
	return midTurnSavePromise
}

/** Wait for the in-flight mid-turn save, if any, without scheduling another. */
export function waitForMidTurnSave() {
	return midTurnSavePromise ?? Promise.resolve()
}

/**
 * Apply a batch of debug edits to the current player as one history entry.
 * All fields share one entry and one undo step, and replay applies the same
 * absolute values, so an admin edit cannot make the replay drift.
 */
export function adminEdit(changes) {
	const store = useModelStore()
	const g = store.game
	if (!g || !changes?.length || store.saving || store.viewSettings.showReplay) return false
	store.gameMessages.errorText = ""
	const player = g.currentPlayer
	const before = captureUndo()
	applyAdminChanges(g, player, changes)
	store.clearAction()
	store.focusedBuildingAction = null
	store.clearMovePlan()
	store.undoSnapshot = g.canUndo() ? before : null
	model.addHistory(rf.HIST_ADMIN_EDIT, model.playerIndexByName(player), 0, compactAdminChanges(changes))
	store.touch()
	return true
}

/** Undo the last undoable action by restoring the captured snapshot. */
export function undo() {
	const store = useModelStore()
	const g = store.game
	if (!g || !store.undoSnapshot || !g.canUndo() || !canAct()) return
	const snap = store.undoSnapshot
	store.undoSnapshot = null
	store.clearAction()
	model.restoreRng(snap)
	store.setGame(deserializeGame(snap))
	model.addHistory(rf.HIST_UNDO, model.playerIndexByName(g.currentPlayer))
	store.touch()
}

export function perform(action, followup = null) {
	return submit(action, followup)
}

/**
 * Submit the trail move the player has clicked together, clearing the plan.
 * Returns the location landed on, or null when the engine rejected it.
 */
export function commitMove(steps) {
	if (!steps.length) return null
	return perform({ type: ActionType.MOVE, steps: [...steps] }) ? steps[steps.length - 1] : null
}

export async function endTurn() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.saving || endingTurn) return
	const g = store.getGame()
	store.gameMessages.errorText = ""
	if (!canAct()) {
		store.gameMessages.errorText = i18n.global.t("error.notYourTurn")
		return
	}
	endingTurn = true
	await waitForMidTurnSave()
	endingTurn = false
	const endingPlayer = g.currentPlayer
	store.focusedBuildingAction = null
	const before = captureUndo()
	const prevTurnSnapshot = store.wholeTurnResetData
	const prevFrameCount = store.replayFrames.length
	try {
		g.endTurn(g.currentPlayer, model.getRng())
		model.skipMissingTurns(g, store.missingPlayers, model.getRng())
		// The automa plays immediately, so one save commits the human's turn + Garth's whole turn.
		if (personal.automaGame && !g.isEnded() && g.currentPlayer === AI_NAME)
			playAutomaTurns(g, model.getRng())
	} catch (err) {
		// The engine rejected or the automa got stuck: roll the whole local advance back
		// so the client never drifts ahead of the persisted position, and report it.
		store.gameMessages.errorText = errorText(err) || i18n.global.t("error.couldNotEndTurn")
		model.restoreRng(before)
		store.setGame(deserializeGame(before))
		store.wholeTurnResetData = prevTurnSnapshot
		if (store.replayFrames.length > prevFrameCount) store.replayFrames.pop()
		store.undoSnapshot = null
		store.touch()
		return
	}
	store.clearAction()
	store.undoSnapshot = null
	store.permanentDrawFlowConfirmed = false
	model.addHistory(rf.HIST_END_TURN, model.playerIndexByName(endingPlayer))
	store.touch()
	// Snapshot after the automa has played, so "Reset Whole Turn" restores the next
	// human turn rather than Garth's (which a human cannot act on).
	model.snapshotTurn()
	store.turn++
	store.saving = true
	let ok = false
	try {
		ok = await persistTurn()
	} finally {
		store.saving = false
	}
	if (!ok) {
		// The server did not accept the end of turn: roll the local advance back
		// so the client never drifts ahead of the persisted position.
		model.restoreRng(before)
		store.setGame(deserializeGame(before))
		store.wholeTurnResetData = prevTurnSnapshot
		if (store.replayFrames.length > prevFrameCount) store.replayFrames.pop()
		if (store.history.at(-1)?.[0] === rf.HIST_END_TURN) store.history.pop()
		store.turn--
		store.undoSnapshot = null
		store.touch()
		// Rejected because the server moved on, or saved with the reply lost: adopt its position.
		await reloadFromServer()
	}
}

export function skip() {
	const store = useModelStore()
	const g = store.getGame()
	if (!canAct()) {
		store.gameMessages.errorText = i18n.global.t("error.notYourTurn")
		return
	}
	g.skip(g.currentPlayer)
	store.focusedBuildingAction = null
	store.clearAction()
	model.addHistory(rf.HIST_SKIP, model.playerIndexByName(g.currentPlayer))
	store.touch()
}

/** Restore the last checkpoint snapshot (IND's resetWholeTurn). */
export function resetWholeTurn() {
	const store = useModelStore()
	const snap = store.wholeTurnResetData
	if (!snap || !canAct()) return
	const player = store.game.currentPlayer
	store.clearAction()
	store.clearMovePlan()
	store.focusedBuildingAction = null
	store.undoSnapshot = null
	store.permanentDrawFlowConfirmed = false
	model.restoreRng(snap)
	store.setGame(deserializeGame(snap))
	model.addHistory(rf.HIST_RESET_WHOLE_TURN, model.playerIndexByName(player))
	store.touch()
}

function applyKickoutResponse(data) {
	const personal = usePersonalStore()
	if (data?.secondsToNextKickout != null) personal.secondsToNextKickout = Number(data.secondsToNextKickout)
	if (data?.kickoutRequired != null) personal.kickoutRequired = Number(data.kickoutRequired)
	if (Array.isArray(data?.KickoutFlexiDataArray)) {
		personal.kickoutFlexiData = data.KickoutFlexiDataArray
		if (typeof window !== "undefined" && window.initData) window.initData.KickoutFlexiDataArray = data.KickoutFlexiDataArray
	}
}

/** Load the previous saved position from the server and save it back. */
export async function rewind() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	if (store.viewSettings.showReplay || store.viewSettings.generatingReplay) {
		store.gameMessages.rewindErrorText = i18n.global.t("error.exitReplayFirst")
		return
	}
	if (store.getGame().isEnded()) {
		store.gameMessages.rewindErrorText = i18n.global.t("error.gameEnded")
		return
	}
	if (store.viewSettings.performingRewind) return
	store.viewSettings.performingRewind = true
	store.gameMessages.rewindErrorText = ""
	try {
		await waitForMidTurnSave()
		const data = await loadRewind(personal.gameID, personal.latestUpdate)
		if (data.syncError) {
			store.gameMessages.rewindErrorText = i18n.global.t("error.olderVersion")
			return
		}
		if (data.finishedGame) {
			store.gameMessages.rewindErrorText = i18n.global.t("error.gameEnded")
			return
		}
		if (data.errorMessage || !data.gameData) {
			store.gameMessages.rewindErrorText = data.errorMessage ?? i18n.global.t("error.noRewindData")
			return
		}
		let parsed = data.gameData
		if (typeof parsed === "string") parsed = importROWmodel(parsed, data.hiddenData)
		model.restoreRng(parsed)
		store.setGame(deserializeGame(parsed))
		model.restoreHistoryFrom(parsed)
		model.restoreReplayInitial(parsed)
		if (model.ensureTurnActions(store.getGame(), !!parsed.turnDataLoaded)) store.touch()
		if (Number.isFinite(Number(parsed.turn))) store.turn = Number(parsed.turn)
		personal.latestUpdate = Number(data.latestUpdate ?? personal.latestUpdate)
		window.initData.latestUpdate = data.latestUpdate
		store.missingPlayers = data.missingPlayers ?? []
		applyKickoutResponse(data)
		store.undoSnapshot = null

		// Advance any passive seats before handing the turn back to the server.
		const g = store.getGame()
		const seatNames = Array.isArray(window.initData?.playerNames) ? window.initData.playerNames : g.state.players.map((p) => p.name)
		model.skipMissingTurns(g, store.missingPlayers, model.getRng())
		const ended = g.isEnded()
		const current = g.currentPlayer
		const rotated = model.turnQueue(g.state.playerOrder, current).filter(p => !store.missingPlayers.includes(p))
		model.snapshotTurn()

		// Write the rewound position back so the server stays in sync.
		const saved = model.savedPayload(ended)
		const result = await updateDataFromLoadRewind({
			gameID: personal.gameID,
			latestUpdate: personal.latestUpdate,
			turn: store.turn,
			phase: ended ? PHASE_GAME_OVER : PHASE_MAIN,
			gameData: saved.gameData,
			hiddenData: saved.hiddenData,
			allIsCurrentPlayers: [current],
			allRemainingPlayersInTurnOrder: rotated,
			allIsCurrentPlayerSeats: [seatNames.indexOf(current)].filter((index) => index >= 0),
			allRemainingPlayerSeats: rotated.map((name) => seatNames.indexOf(name)).filter((index) => index >= 0),
		})
		if (result.syncError) {
			store.gameMessages.rewindErrorText = i18n.global.t("error.olderVersion")
			return
		}
		if (result.finishedGame) {
			store.gameMessages.rewindErrorText = i18n.global.t("error.gameEnded")
			return
		}
		personal.latestUpdate = Number(result.latestUpdate)
		window.initData.latestUpdate = result.latestUpdate
		applyKickoutResponse(result)
		broadcastGameUpdate()
		store.touch()
	} catch (error) {
		console.error("Error rewinding the game:", error)
		store.gameMessages.rewindErrorText = i18n.global.t("error.rewinding")
	} finally {
		store.viewSettings.performingRewind = false
	}
}

/** Persist the whole state and hand the turn to the next player, or checkpoint mid-turn. */
export async function persistTurn(gameStart = false, midTurn = false) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return true
	let g = store.getGame()
	let ended = g.isEnded()
	if (ended && !finalRevealLoaded) {
		try {
			const reveal = await loadFinalReveal(personal.gameID, personal.latestUpdate)
			if (!reveal.hiddenData) throw new Error("The final hidden reveal was empty")
			model.applyFinalReveal(reveal.hiddenData)
			g = store.getGame()
			ended = g.isEnded()
			finalRevealLoaded = true
		} catch (error) {
			console.error("Could not reveal the final hidden state:", error)
			store.gameMessages.errorText = i18n.global.t("error.savingGame")
			return false
		}
	} else if (!ended) {
		finalRevealLoaded = false
	}
	if (ended) model.mergeHiddenHistory()
	const finalGroups = ended
		? g
				.rankingGroups()
				.map((group) => group.filter((name) => !store.missingPlayers.includes(name)))
				.filter((group) => group.length > 0)
		: []
	const departedGroups = ended
		? g.state.players.map((player) => player.name).filter((name) => store.missingPlayers.includes(name)).map((name) => [name])
		: []
	const finalPositionGroups = [...finalGroups, ...departedGroups]
	// Tournament scoring wants grouped names; later rows carry a tie-break value.
	// ROW has no separate tie-break, so use the group's score.
	const tournamentData = ended
		? finalGroups.map((group, index) => (index === 0 ? [...group] : [...group, g.getScore(group[0])]))
		: undefined
	const seatNames = Array.isArray(window.initData?.playerNames) ? window.initData.playerNames : g.state.players.map((p) => p.name)
	const finalPositionsSeats = ended ? finalPositionsFor(finalPositionGroups, seatNames) : undefined
	const order = g.state.playerOrder.length > 0 ? g.state.playerOrder : g.state.players.map((p) => p.name)
	const current = g.currentPlayer
	const rotated = model.turnQueue(order, current).filter((p) => p === current || !store.missingPlayers.includes(p))
	const lastEntry = store.history.at(-1)
	const actorName =
		lastEntry && (lastEntry[0] === rf.HIST_END_TURN || lastEntry[0] === rf.HIST_SKIP)
			? model.playerNameByIndex(lastEntry[1])
			: current
	const actingName = rf.SUPER_USERS.includes(personal.name) ? current : actorName
	const alsoPlayers = personal.automaGame && g.state.playerStates?.[AI_NAME]?.automaState ? [AI_NAME] : []
	try {
		const saved = model.savedPayload(ended, {
			allPlayers: gameStart || personal.trainingGame || personal.pov === -1,
			playerName: actorName,
			alsoPlayers,
			turn: (midTurn || gameStart) && !ended,
		})
		const result = await saveGame({
			gameID: personal.gameID,
			latestUpdate: personal.latestUpdate,
			gameData: saved.gameData,
			hiddenData: saved.hiddenData,
			turn: store.turn,
			phase: ended ? PHASE_GAME_OVER : PHASE_MAIN,
			status: ended ? "FINISHED" : "ACTIVE",
			finalReveal: ended,
			allIsCurrentPlayers: [current],
			allRemainingPlayersInTurnOrder: rotated,
			saveRewind: true,
			midTurnSave: midTurn,
			gameStart,
			actor: actingName,
			winner: ended ? finalGroups[0] : undefined,
			winnerSeat: ended && finalPositionsSeats?.[0]?.length === 1 ? finalPositionsSeats[0][0] : undefined,
			winnerSeats: ended ? finalPositionsSeats?.[0] : undefined,
			finalPositions: ended ? finalPositionGroups : undefined,
			finalPositionsSeats,
			tournamentData,
			allIsCurrentPlayerSeats: [seatNames.indexOf(current)].filter((index) => index >= 0),
			allRemainingPlayerSeats: rotated.map((name) => seatNames.indexOf(name)).filter((index) => index >= 0),
		})
		if (result.syncError) {
			if (gameStart) {
				// Another client persisted the opening first; adopt the server's copy.
				await reloadFromServer()
				return true
			}
			store.gameMessages.errorText = i18n.global.t("error.olderVersion")
			return false
		}
		if (result.finishedGame) {
			await reloadFromServer()
			return true
		}
		personal.latestUpdate = Number(result.latestUpdate)
		window.initData.latestUpdate = result.latestUpdate
		personal.secondsToNextKickout = result.secondsToNextKickout
		personal.kickoutRequired = Number(result.kickoutRequired ?? 0)
		if (Array.isArray(result.KickoutFlexiDataArray)) {
			personal.kickoutFlexiData = result.KickoutFlexiDataArray
			window.initData.KickoutFlexiDataArray = result.KickoutFlexiDataArray
		}
		broadcastGameUpdate()
		return true
	} catch (error) {
		console.error("Error saving game:", error)
		store.gameMessages.errorText = i18n.global.t("error.savingGame")
		return false
	}
}

/** Persist the freshly generated opening so rewind has a start point. */
export async function saveGameStart() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0 || (personal.pov < 0 && personal.pov !== -1)) return
	store.saving = true
	let ok = false
	try {
		ok = await persistTurn(true)
	} finally {
		store.saving = false
	}
	if (ok) void runAutomaIfNeeded()
}

let reloadRetry = null
let reloadFailures = 0

/** Re-fetch the persisted position (websocket message or polling fallback). */
export async function reloadFromServer() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0 || (typeof window !== "undefined" && window.initData?.spoilerFree)) return
	// Never clobber the replay view (or the pre-replay live position) while the
	// user is reviewing history; reloading would also advance latestUpdate past
	// the state that exitReplay restores.
	if (store.viewSettings.showReplay) return
	if (store.saving || store.viewSettings.performingRewind || store.viewSettings.generatingReplay) {
		clearTimeout(reloadRetry)
		reloadRetry = setTimeout(reloadFromServer, 1000)
		return
	}
	clearTimeout(reloadRetry)
	const requestedUpdate = personal.latestUpdate
	try {
		const data = await reloadGameData(personal.gameID, personal.latestUpdate)
		reloadFailures = 0
		if (store.viewSettings.showReplay) return
		if (store.saving || store.viewSettings.performingRewind || store.viewSettings.generatingReplay || String(personal.latestUpdate) !== String(requestedUpdate)) {
			clearTimeout(reloadRetry)
			reloadRetry = setTimeout(reloadFromServer, 1000)
			return
		}
		if (data.gameDoesNotExist) return
		if (Array.isArray(data.missingPlayers)) store.missingPlayers = data.missingPlayers
		if (data.kickoutVotesData) store.kickoutVotesData = data.kickoutVotesData
		if (data.kickoutVoteThreshold != null) store.kickoutVoteThreshold = Number(data.kickoutVoteThreshold)
		if (data.kickoutRequired != null) personal.kickoutRequired = Number(data.kickoutRequired)
		if (data.secondsToNextKickout != null) personal.secondsToNextKickout = Number(data.secondsToNextKickout)
		if (Array.isArray(data.KickoutFlexiDataArray)) {
			personal.kickoutFlexiData = data.KickoutFlexiDataArray
			window.initData.KickoutFlexiDataArray = data.KickoutFlexiDataArray
		}
		if (data.latest) return
		if (String(data.latestUpdate) === String(personal.latestUpdate)) return
		let gd = data.gameData
		if (typeof gd === "string") gd = importROWmodel(gd, data.hiddenData, { finished: Boolean(data.finishedGame || personal.finishedGame) })
		if (data.finishedGame) personal.finishedGame = true
		if (gd && typeof gd === "object" && gd.v === 1) {
			store.clearAction()
			store.undoSnapshot = null
			model.restoreRng(gd)
			store.setGame(deserializeGame(gd))
			model.restoreHistoryFrom(gd)
			model.restoreReplayInitial(gd)
			if (!gd.finished && model.ensureTurnActions(store.getGame(), !!gd.turnDataLoaded)) store.touch()
			if (Number.isFinite(Number(data.turn))) store.turn = Number(data.turn)
			else if (Number.isFinite(Number(gd.turn))) store.turn = Number(gd.turn)
			// ROW keeps missing seats in the engine while the server queues live players.
			const serverOrder = (Array.isArray(data.currentPlayerNames) ? data.currentPlayerNames : []).filter((n) => !store.missingPlayers.includes(n))
			if (!gd.finished && !model.alignToCurrentPlayers(serverOrder)) model.snapshotTurn()
		}
		personal.latestUpdate = Number(data.latestUpdate)
		store.touch()
		void runAutomaIfNeeded()
	} catch (error) {
		console.error("Error reloading game data:", error)
		clearTimeout(reloadRetry)
		reloadRetry = setTimeout(reloadFromServer, retryDelay(reloadFailures++))
	}
}

/**
 * If the persisted position is on the RowAI seat (e.g. a previous automa turn was interrupted),
 * play Garth's turn and save. Otherwise a no-op. Never runs during replay or while saving.
 */
export async function runAutomaIfNeeded() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.pov < 0 || !personal.automaGame || store.saving || store.viewSettings.showReplay) return
	const g = store.game
	if (!g || g.isEnded() || g.currentPlayer !== AI_NAME) return
	store.saving = true
	try {
		if (model.ensureTurnActions(g)) store.touch()
		playAutomaTurns(g, model.getRng())
		store.touch()
		await persistTurn()
	} catch (error) {
		console.error("Error running the automa:", error)
		store.gameMessages.errorText = i18n.global.t("error.runningAutoma")
	} finally {
		store.saving = false
	}
}

/** Re-fetch incoming chat (websocket message or polling fallback). */
export async function reloadChat() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	try {
		const raw = await loadChat(personal.gameID)
		const parsed = decompress(raw)
		store.chatData.splice(0, store.chatData.length, ...normalizeChat(parsed))
	} catch (error) {
		console.error("Error reloading chat:", error)
	}
}

/** Persist the saved zoom level (debounced). */
let zoomSaveTimer
export function persistZoom(level) {
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	if (zoomSaveTimer) clearTimeout(zoomSaveTimer)
	zoomSaveTimer = setTimeout(() => {
		void saveZoom(personal.gameID, level).catch(() => undefined)
	}, 800)
}

/** Resign from the game (server marks the player missing). */
export async function resignGame() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0) return
	try {
		const seat = rf.SUPER_USERS.includes(personal.name) && personal.pov >= 0 ? personal.pov : null
		const result = await resign(personal.gameID, personal.latestUpdate, seat)
		if (result.syncError) {
			store.gameMessages.errorText = i18n.global.t("error.olderVersion")
			await reloadFromServer()
			return
		}
		if (result.finishedGame) personal.finishedGame = true
		await reloadFromServer()
		broadcastGameUpdate()
	} catch (error) {
		console.error("Error resigning:", error)
		store.gameMessages.errorText = i18n.global.t("error.resigning")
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
		personal.latestUpdate = Number(result.latestUpdate)
		if (window.initData) window.initData.latestUpdate = result.latestUpdate
		applyKickoutResponse(result)
		personal.kickoutRequired = 0
		store.kickoutVotesData = {}
		broadcastGameUpdate()
	} catch (error) {
		store.gameMessages.errorText = error?.message || i18n.global.t("error.kickingOut")
	}
}

/**
 * Vote to kick out (or, on the decisive vote, actually kick out) the timed-out
 * player. A recorded vote updates the local votes; a completed kickout refreshes
 * the game from the server.
 */
export async function kickoutPlayer(kickedName) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (personal.gameID < 0 || !kickedName) return
	try {
		const seatNames = Array.isArray(window.initData?.playerNames) ? window.initData.playerNames : []
		const voterSeat = personal.pov >= 0 ? personal.pov : null
		const result = await kickout(personal.gameID, kickedName, personal.latestUpdate, seatNames.indexOf(kickedName), voterSeat)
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
		console.error("Error kicking out player:", error)
		store.gameMessages.errorText = error?.message || i18n.global.t("error.kickingOut")
	}
}
