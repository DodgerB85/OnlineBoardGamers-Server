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

function clone(value) {
	return JSON.parse(JSON.stringify(value))
}

/**
 * Pure replay builder so the action history can be tested without the store.
 * `history` is oldest-first; each row is [event, playerIndex, time, params].
 */
export function buildReplayFrames(initial, history) {
	if (!initial || initial.v !== 1) return []
	const frames = [clone(initial)]
	let turnStart = frames[0]
	const missing = []
	const seats = initial.playerOrder ?? initial.players?.map((player) => player.name) ?? []
	const playerName = (index) => seats[index] ?? null
	for (const entry of history ?? []) {
		if (!Array.isArray(entry)) continue
		const [event, playerIndex, , params] = entry
		const player = playerName(playerIndex)
		const actionType = rf.actionTypeByCode(event)
		if (event === rf.HIST_UNDO) {
			if (frames.length > 1) frames.pop()
			continue
		}
		if (event === rf.HIST_RESET_WHOLE_TURN) {
			frames.push(clone(turnStart))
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
			else continue
		} catch {
			// Stop at the first action this version cannot rebuild rather than
			// showing a replay that silently diverges from the live game.
			break
		}
		const frame = clone(serializeGame(game, rng))
		if (event === rf.HIST_END_TURN || HIDDEN_INFO_ACTIONS.has(actionType) || frame.currentPlayer !== current.currentPlayer || frame.status !== current.status) turnStart = frame
		frames.push(frame)
	}
	return frames
}

/** First frame of the viewer's previous turn before `currentFrame`. */
export function previousOwnTurnIndex(frames, playerName, currentFrame) {
	if (!Array.isArray(frames) || !playerName) return null
	for (let frame = Math.min(currentFrame, frames.length) - 1; frame > 0; frame--) {
		if (frames[frame]?.currentPlayer === playerName && frames[frame - 1]?.currentPlayer !== playerName) return frame
	}
	return null
}

/** Enter read-only replay: view the most recent recorded position. */
export function enterReplay() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay) return
	const g = store.game
	if (!g || !g.isEnded()) return
	store.liveBeforeReplay = g ? clone(serializeGame(g, model.getRng())) : null

	if (!store.replayInitial && store.replayOpening) {
		const opening = store.replayOpening
		const recipe = Array.isArray(opening) && opening[0] === rf.SETUP_RECIPE
		store.replayInitial = recipe ? expandSetupRecipe(opening, store.state) : expandGameState(opening)
		store.setupSeed = recipe ? Number(opening[rf.SETUP_RECIPE_SEED]) : null
		store.setupPlayers = recipe
			? (opening[rf.SETUP_RECIPE_PLAYERS] ?? []).map((index) => store.state?.players?.[index]).filter(Boolean).map((player) => ({ ...player }))
			: null
	}
	if (store.replayInitial && !personal.automaGame) {
		const rebuilt = buildReplayFrames(store.replayInitial, store.history)
		if (rebuilt.length > 1) store.replayFrames = rebuilt
	}
	if (store.replayFrames.length <= 1) {
		store.gameMessages.errorText = i18n.global.t("error.noReplayData")
		return
	}
	store.viewSettings.showReplay = true
	const requested = window.initData?.spoilerFree ? Number(window.initData.replayStep) : NaN
	store.replayIndex = Number.isInteger(requested) && requested >= 0 ? Math.min(requested, store.replayFrames.length - 1) : store.replayFrames.length - 1
	viewFrame()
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
}

/** Leave replay and restore the live position. */
export function exitReplay() {
	const store = useModelStore()
	if (!store.viewSettings.showReplay) return
	store.viewSettings.showReplay = false
	store.replayIndex = -1
	if (store.liveBeforeReplay) {
		const snap = store.liveBeforeReplay
		store.liveBeforeReplay = null
		model.restoreRng(snap)
		store.setGame(deserializeGame(snap))
	}
	store.touch()
}
