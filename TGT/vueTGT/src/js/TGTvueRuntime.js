// Runtime glue for the copied vueTGZ UI: initial position, polling and Rust Wasm AI moves.
import { watch, nextTick } from "vue"
import { useModelStore } from "../stores/TGZstore.js"
import { usePersonalStore } from "../stores/TGZpersonal.js"
import * as rf from "./TGZreference"
import * as TGTengine from "./TGTengine"
import * as controller from "./TGZcontroller"
import { createAiPolicy } from "../ai"

let syncTimer = null
let aiPolicy = null
let aiRunning = false
let aiClosed = false
let failedAiVersion = null
let watcherStarted = false

async function postJson(url, body) {
	const response = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", "X-CSRFToken": TGTengine.csrfToken() },
		body: JSON.stringify(body),
	})
	let data = {}
	try {
		data = await response.json()
	} catch {
		data = {}
	}
	if (!response.ok) {
		const error = new Error(data.error || `Request failed (${response.status})`)
		error.data = data
		throw error
	}
	return data
}

function currentActor() {
	const store = useModelStore()
	return store.gameflow.turnOrder?.[0]
}

function isAiTurn() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!window.initData?.canPlayAi) return false
	if (store.topMenuViews.showReplay || store.topMenuViews.generatingReplay) return false
	if (store.gameflow.phase === rf.PHASE_GAME_OVER || personal.finishedGame) return false
	const actor = currentActor()
	return actor != null && TGTengine.getAiSeats().includes(actor)
}

export async function runAiIfNeeded() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (aiClosed || aiRunning || !isAiTurn() || document.hidden || TGTengine.isSubmitting()) return
	const latest = personal.latestUpdate
	if (latest === failedAiVersion) return
	const actor = currentActor()
	aiRunning = true
	try {
		const data = await postJson("/TGT/data/4/", { gameID: personal.gameID, latestUpdate: latest })
		if (data.syncError) {
			await TGTengine.refreshPosition()
			scheduleAi()
			return
		}
		if (!data.state) return
		if (document.hidden || latest !== personal.latestUpdate) return
		// Use the actor from the fetched server state; the local store can lag
		// behind after a chained or concurrent move.
		const stateActor = data.actor ?? actor
		if (stateActor == null || !TGTengine.getAiSeats().includes(stateActor)) {
			await TGTengine.refreshPosition()
			return
		}
		aiPolicy ||= createAiPolicy(window.initData.aiPolicy)
		const move = await aiPolicy.decide(data.state, stateActor)
		if (aiClosed || document.hidden || latest !== personal.latestUpdate) return
		const result = await TGTengine.commitActions([move], "aiMove")
		if (result.ok) {
			controller.startPlayerTurn()
		}
	} catch (error) {
		if (String(error?.message || error) === "notYourTurn") {
			// State/actor changed under us; resync from the server and retry.
			failedAiVersion = null
			try {
				await TGTengine.refreshPosition()
				scheduleAi()
			} catch {
				// The periodic poll will retry.
			}
			return
		}
		if (!aiClosed && latest === personal.latestUpdate) {
			failedAiVersion = latest
			store.gameMessages.errorText = window.initData?.aiError || "The AI move failed."
			console.error("TGT AI move failed", error)
		}
	} finally {
		aiRunning = false
		if (!aiClosed && latest !== personal.latestUpdate) scheduleAi()
	}
}

export function scheduleAi() {
	setTimeout(() => {
		runAiIfNeeded()
	}, 40)
}

async function poll() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (document.hidden || TGTengine.isSubmitting()) return
	if (store.topMenuViews.showReplay || store.topMenuViews.generatingReplay) return
	if (TGTengine.currentDraft().length > 0) return
	try {
		const data = await postJson("/TGT/data/3/", { gameID: personal.gameID, seat: personal.pov, latestUpdate: personal.latestUpdate })
		if (data.latest === false && data.view) {
			TGTengine.applyPosition(data)
			controller.startPlayerTurn()
		}
	} catch {
		// Temporary network error; the next poll retries.
	}
	// Also resumes an AI turn that became active while the tab was hidden or submitting.
	scheduleAi()
}

export function startRuntime() {
	const store = useModelStore()
	if (syncTimer != null) clearInterval(syncTimer)
	syncTimer = setInterval(poll, 2200)
	if (!watcherStarted) {
		watcherStarted = true
		watch(
			[
				() => store.gameflow.phase,
				() => store.gameflow.turnOrder?.[0],
				() => store.history.length,
				() => store.topMenuViews.showReplay,
				() => store.topMenuViews.generatingReplay,
				() => store.topMenuViews.showLoader,
			],
			() => {
				scheduleAi()
			},
		)
	}
	scheduleAi()
}

export async function initTgtGame() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const init = window.initData || {}
	personal.haltPlay = true
	personal.gameID = init.gameID
	store.gameName = init.gameName || `TGT ${init.gameID}`
	personal.gameCreationTimestamp = Number(init.gameCreationTimestamp || Date.now()) / 1000
	store.refSize = Number(init.myZoomLevel) || 240
	personal.liveWS = false
	personal.latestUpdate = init.latestUpdate
	const ai = init.aiPolicy || {}
	const aiWeights = ai.weights ? new URL(ai.weights, document.baseURI) : null
	const aiWeightLabel = aiWeights ? `${aiWeights.pathname}${aiWeights.search}` : "heuristic-only"
	console.info(
		`[TGT AI] players=${init.position?.view?.players?.length ?? "?"} weights=${aiWeightLabel} ` +
		`version=${ai.weightsVersion ?? "none"} alpha=${ai.alpha ?? 0} sims=${ai.sims ?? "?"} ` +
		`aiSeats=${JSON.stringify(init.aiSeats ?? [])}`,
	)
	personal.name = init.name ?? ""
	personal.pov = init.pov ?? -1
	personal.trainingGame = Boolean(init.isPractice)
	personal.finishedGame = Boolean(init.finishedGame)
	personal.aidText = true
	personal.prefersReducedMotion = false
	personal.preferredColour = -1
	personal.yourTurnAudioType = 0
	personal.notes = ""
	personal.secondsToNextKickout = 999999
	personal.externalTournamentGame = false
	personal.kickoutRequired = 0
	personal.statsExcludedGame = true
	personal.myStatsExcludeConsent = 1
	store.deleteVotesData = {}
	store.statsExcludeVotesData = {}
	store.kickoutVotesData = {}
	store.kickoutVoteThreshold = 1
	store.chatData = []
	store.topMenuViews.showIntroInfo = false
	store.topMenuViews.showReplay = false
	store.topMenuViews.generatingReplay = false
	store.topMenuViews.performingRewind = false
	store.topMenuViews.showLoader = false
	TGTengine.resetGameBridge()
	if (init.position) {
		TGTengine.applyPosition(init.position)
	} else {
		await TGTengine.refreshPosition()
		personal.latestUpdate = init.latestUpdate
	}
	personal.haltPlay = false
	await nextTick()
	store.gameReady = true
	controller.startPlayerTurn()
	startRuntime()
}

export function closeRuntime() {
	aiClosed = true
	if (syncTimer != null) clearInterval(syncTimer)
	syncTimer = null
	aiPolicy?.close()
	aiPolicy = null
}
