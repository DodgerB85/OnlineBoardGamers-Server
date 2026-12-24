import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import { buildReplayFrames } from "./UNDreplayBuild.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

export function canReplay(store = useModelStore(), personal = usePersonalStore()) {
	if (!store.game) return false
	if (store.game.phase !== rf.PHASE.GAME_OVER && !personal.finishedGame) return false
	return !!(store.replayOpening || store.replayFrames.length > 1)
}

export function ensureFrames() {
	const store = useModelStore()
	if (store.replayFrames.length > 1) return store.replayFrames
	if (!store.replayOpening) return []
	try {
		const built = buildReplayFrames(store.replayOpening, store.history)
		store.replayFrames = built.frames
		return store.replayFrames
	} catch (error) {
		console.error("Could not build replay", error)
		return []
	}
}

export function enterReplay() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.viewSettings.showReplay) return
	const frames = ensureFrames()
	if (!frames.length) return
	store.liveBeforeReplay = eng.clone(store.game)
	store.replayIndex = Math.max(0, frames.length - 1)
	store.viewSettings.showReplay = true
	store.clearSelection()
	store.setGame(eng.clone(frames[store.replayIndex]))
	if (window.initData?.spoilerFree) {
		const step = Number(window.initData.replayStep ?? 0)
		if (Number.isFinite(step)) goToReplayStep(step)
	}
}

export function goToReplayStep(index) {
	const store = useModelStore()
	const frames = ensureFrames()
	if (!frames.length) return
	const safe = Math.min(Math.max(0, Number(index) || 0), frames.length - 1)
	store.replayIndex = safe
	store.setGame(eng.clone(frames[safe]))
	store.touch()
}

export function exitReplay() {
	const store = useModelStore()
	if (!store.viewSettings.showReplay) return
	store.viewSettings.showReplay = false
	if (store.liveBeforeReplay) {
		store.setGame(store.liveBeforeReplay)
		store.liveBeforeReplay = null
	}
	store.replayIndex = -1
	store.clearSelection()
	store.touch()
}

export function frameIndexForHistory(historyIndex) {
	return Number(historyIndex) + 1
}

export function currentFrameHistoryIndex() {
	const store = useModelStore()
	return store.viewSettings.showReplay ? store.replayIndex - 1 : -1
}

export function previousOwnTurnIndex() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const seat = personal.pov >= 0 ? personal.pov : -1
	if (seat < 0) return null
	const frames = store.replayFrames
	if (!frames.length) return null
	const inOwnTurn = (frame) =>
		!!frame &&
		(frame.phase === rf.PHASE.PLAY || frame.phase === rf.PHASE.PRETURN) &&
		frame.active === seat &&
		frame.current === seat
	for (let frame = Math.min(store.replayIndex, frames.length - 1) - 1; frame > 0; frame--) {
		if (inOwnTurn(frames[frame]) && !inOwnTurn(frames[frame - 1])) return frame
	}
	return null
}
