/**
 * ROW client-side replay: rebuild every recorded action from the opening
 * position, snapshot each step, then restore the live position on exit.
 */
import * as model from "./ROWmodel"
import { deserializeGame, expandAction, expandHistoryAction, serializeGame } from "./ROWfuncs"
import { expandGameState, expandSetupRecipe } from "./ROWserialize"
import { JavaRandom, HIDDEN_INFO_ACTIONS } from "./ROWcore"
import * as rf from "./ROWreference"
import i18n from "../i18n"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { applyAdminChanges } from "./ROWadmin"
import { highlightHistoryEntry } from "./ROWhistory"

function clone(value) {
	return JSON.parse(JSON.stringify(value))
}

async function yieldForPaint() {
	if (typeof requestAnimationFrame !== "undefined") await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
	else await new Promise((resolve) => setTimeout(resolve, 0))
}

function* replayHistorySteps(initial, history) {
	const frames = []
	const historyIndices = []
	if (!initial || initial.v !== 1) return { frames, historyIndices }
	frames.push(clone(initial))
	historyIndices.push(-1)
	let turnStart = frames[0]
	const missing = []
	const seats = initial.playerOrder ?? initial.players?.map((player) => player.name) ?? []
	const playerName = (index) => seats[index] ?? null
	const entries = history ?? []
	for (let entryIndex = 0; entryIndex < entries.length; entryIndex++) {
		const entry = entries[entryIndex]
		if (!Array.isArray(entry)) { yield entryIndex; continue }
		const [event, playerIndex, , params] = entry
		const player = playerName(playerIndex)
		const actionType = rf.actionTypeByCode(event)
		if (event === rf.HIST_UNDO) {
			if (frames.length > 1) { frames.pop(); historyIndices.pop() }
			yield entryIndex
			continue
		}
		if (event === rf.HIST_RESET_WHOLE_TURN) {
			frames.push(clone(turnStart))
			historyIndices.push(entryIndex)
			yield entryIndex
			continue
		}
		const current = frames[frames.length - 1]
		if (!current) break
		const rng = new JavaRandom(0)
		if (current.rngState) rng.setState(current.rngState)
		const game = deserializeGame(current)
		try {
			if (event === rf.HIST_ADMIN_EDIT) applyAdminChanges(game, player, params ?? [])
			else if (event === rf.HIST_END_TURN) {
				game.endTurn(player, rng)
				model.skipMissingTurns(game, missing, rng)
			}
			else if (event === rf.HIST_KICKOUT || event === rf.HIST_RESIGN) {
				missing.push(player)
				model.skipMissingTurns(game, missing, rng)
			}
			else if (event === rf.HIST_REWIND) {
				frames.push(current)
				historyIndices.push(entryIndex)
				yield entryIndex
				continue
			}
			else if (event === rf.HIST_SKIP) game.skip(player)
			else if (actionType) {
				// The event is the action code; params[0] holds only its extra fields.
				game.perform(player, expandHistoryAction(event, params?.[0]), rng)
				// Automatic follow-ups (e.g. a delivery's exchange token) share their
				// triggering action's frame, so one undo still removes the whole step.
				for (const followup of params?.slice(1) ?? []) game.perform(player, expandAction(followup), rng)
			}
			else { yield entryIndex; continue }
		} catch {
			// Stop at the first action this version cannot rebuild rather than
			// showing a replay that silently diverges from the live game.
			break
		}
		const frame = clone(serializeGame(game, rng))
		if (event === rf.HIST_END_TURN || HIDDEN_INFO_ACTIONS.has(actionType) || frame.currentPlayer !== current.currentPlayer || frame.status !== current.status) turnStart = frame
		frames.push(frame)
		historyIndices.push(entryIndex)
		yield entryIndex
	}
	return { frames, historyIndices }
}

/**
 * Pure replay builder so the action history can be tested without the store.
 * `history` is oldest-first; each row is [event, playerIndex, time, params].
 */
export function buildReplayFrames(initial, history) {
	const iterator = replayHistorySteps(initial, history)
	let result = iterator.next()
	while (!result.done) result = iterator.next()
	return result.value.frames
}

async function buildReplayFramesWithProgress(initial, history, onProgress) {
	const iterator = replayHistorySteps(initial, history)
	let result = iterator.next()
	let lastYield = performance.now()
	const total = Math.max(1, (history ?? []).length)
	while (!result.done) {
		const entryIndex = result.value
		if (performance.now() - lastYield > 50) {
			onProgress(Math.round(((entryIndex + 1) / total) * 100))
			await yieldForPaint()
			lastYield = performance.now()
		}
		result = iterator.next()
	}
	onProgress(100)
	return result.value
}

/** First frame of the viewer's previous turn before `currentFrame`. */
export function previousOwnTurnIndex(frames, playerName, currentFrame) {
	if (!Array.isArray(frames) || !playerName) return null
	for (let frame = Math.min(currentFrame, frames.length) - 1; frame > 0; frame--) {
		if (frames[frame]?.currentPlayer === playerName && frames[frame - 1]?.currentPlayer !== playerName) return frame
	}
	return null
}

/** History row shown for the current frame. */
export function currentFrameHistoryIndex() {
	const store = useModelStore()
	return store.replayFrameHistory[store.replayIndex] ?? -1
}

/** Nearest frame at or before a history row, for jumping from the history panel. */
export function frameIndexForHistory(historyIndex) {
	const store = useModelStore()
	let best = 0
	for (let index = 0; index < store.replayFrameHistory.length; index++) {
		if (store.replayFrameHistory[index] <= historyIndex) best = index
	}
	return best
}

export function goToHistoryStep(historyIndex) {
	const store = useModelStore()
	if (!store.viewSettings.showReplay) return
	goToReplayStep(frameIndexForHistory(historyIndex))
}

export function canReplay() {
	const store = useModelStore()
	return store.viewSettings.showReplay || store.replayFrames.length > 1 || store.history.length > 0
}

/** Enter read-only replay: view the most recent recorded position. */
let onReplayExitHandler = null

export function setOnReplayExit(handler) {
	onReplayExitHandler = handler
}

export async function enterReplay() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay || store.viewSettings.generatingReplay) return
	if (personal.haltPlay || store.saving || store.viewSettings.performingRewind) return
	const g = store.game
	if (!g) return
	store.viewSettings.generatingReplay = true
	store.viewSettings.replayProgress = 0
	try {
		await yieldForPaint()
		store.liveBeforeReplay = clone(serializeGame(g, model.getRng()))

		if (!store.replayInitial && store.replayOpening) {
			const opening = store.replayOpening
			const recipe = Array.isArray(opening) && opening[0] === rf.SETUP_RECIPE
			store.replayInitial = recipe ? expandSetupRecipe(opening, store.state) : expandGameState(opening)
			store.setupSeed = recipe ? Number(opening[rf.SETUP_RECIPE_SEED]) : null
			store.setupPlayers = recipe
				? (opening[rf.SETUP_RECIPE_PLAYERS] ?? []).map((index) => store.state?.players?.[index]).filter(Boolean).map((player) => ({ ...player }))
				: null
		}
		store.replayHistoryOnly = !store.replayInitial && !store.replayOpening && store.history.length > 0
		let builtNew = false
		if (store.replayInitial && !personal.automaGame) {
			const built = await buildReplayFramesWithProgress(store.replayInitial, store.history, (progress) => {
				store.viewSettings.replayProgress = progress
			})
			if (built.frames.length > 1) {
				store.replayFrames = built.frames
				store.replayFrameHistory = built.historyIndices
				builtNew = true
			}
		}
		if (store.replayHistoryOnly) {
			// Active viewers do not receive the hidden opening needed to rebuild positions.
			store.replayFrames = store.history.map(() => null)
			store.replayFrameHistory = store.history.map((_, index) => index)
		} else if (!builtNew) store.replayFrameHistory = store.replayFrames.map((_, index) => index)
		if (store.replayFrames.length === 0 || (!store.replayHistoryOnly && store.replayFrames.length <= 1)) {
			store.gameMessages.errorText = i18n.global.t("error.noReplayData")
			store.liveBeforeReplay = null
			return
		}
		store.viewSettings.showReplay = true
		const requested = window.initData?.spoilerFree ? Math.floor(Number(window.initData.replayStep)) : NaN
		store.replayIndex = Number.isFinite(requested) && requested > 0 ? Math.min(requested - 1, store.replayFrames.length - 1) : store.replayFrames.length - 1
		viewFrame()
	} catch (error) {
		console.error("ROW replay failed", error)
		store.gameMessages.errorText = i18n.global.t("error.noReplayData")
		store.liveBeforeReplay = null
	} finally {
		store.viewSettings.generatingReplay = false
		store.viewSettings.replayProgress = 0
	}
}

/** Jump to a frame (used by the replay slider). */
export function goToReplayStep(step) {
	const store = useModelStore()
	if (!store.viewSettings.showReplay) return
	const next = Math.max(0, Math.min(Number(step), store.replayFrames.length - 1))
	store.replayIndex = next
	viewFrame()
}

/** Step through replay frames (delta -1 = older, +1 = newer). */
export function performStep(delta) {
	const store = useModelStore()
	if (!store.viewSettings.showReplay) return
	const next = store.replayIndex + delta
	if (next < 0 || next >= store.replayFrames.length) return
	store.replayIndex = next
	viewFrame()
}

function viewFrame() {
	const store = useModelStore()
	const frame = store.replayFrames[store.replayIndex]
	if (frame) {
		model.restoreRng(frame)
		store.setGame(deserializeGame(frame))
	}
	store.touch()
	const historyIndex = store.replayFrameHistory[store.replayIndex] ?? -1
	if (historyIndex >= 0) highlightHistoryEntry(historyIndex)
	else store.clearHistoryHighlights()
}

/** Leave replay and restore the live position. */
export function exitReplay() {
	const store = useModelStore()
	if (!store.viewSettings.showReplay) return
	store.viewSettings.showReplay = false
	store.viewSettings.generatingReplay = false
	store.viewSettings.replayProgress = 0
	store.replayIndex = -1
	store.replayHistoryOnly = false
	store.clearHistoryHighlights()
	if (store.liveBeforeReplay) {
		const snap = store.liveBeforeReplay
		store.liveBeforeReplay = null
		model.restoreRng(snap)
		store.setGame(deserializeGame(snap))
	}
	store.touch()
	if (onReplayExitHandler) onReplayExitHandler()
}
