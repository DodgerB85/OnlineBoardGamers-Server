/**
 * Solo scenario custom turn limit (map setup data key TL).
 *
 * Run with:
 *     node --test tests/custom-turn-limit.test.js
 */
import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

// The source uses vite-style extensionless imports, so teach node how to resolve them.
const loaderSource = `
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import path from "node:path"
export async function resolve(specifier, context, nextResolve) {
	if ((specifier.startsWith(".") || specifier.startsWith("/")) && !path.extname(specifier)) {
		const parent = context.parentURL ? fileURLToPath(context.parentURL) : process.cwd()
		const base = specifier.startsWith("/") ? specifier : path.resolve(path.dirname(parent), specifier)
		if (existsSync(base + ".js")) return { url: pathToFileURL(base + ".js").href, shortCircuit: true }
	}
	return nextResolve(specifier, context)
}
`
register("data:text/javascript," + encodeURIComponent(loaderSource), import.meta.url)

// Minimal browser surface the RNB code expects (same as art-rules.test.js).
globalThis.window = globalThis.window || {}
globalThis.window.atob = globalThis.window.atob || globalThis.atob
globalThis.window.btoa = globalThis.window.btoa || globalThis.btoa
globalThis.window.initData = {
	pov: 0,
	playerNames: [],
	gameID: 1,
	gameName: "custom-turn-limit-test",
	gameCreationTimestamp: 0,
	finishedGame: false,
	startingMap: [],
	startingOptions: [],
	preferredRNBoptions: {},
	currentMoveData: {},
	allMyMoveData: [],
	allStackData: [],
	currentPlayers: [],
	transactionID: "",
	kickoutRequired: 0,
	secondsToNextKickout: 99999,
	notes: "",
	yourTurnAudioType: 0,
	myStatsExcludeConsent: 0,
	statsExcludedGame: false,
}
function makeElementStub() {
	return {
		style: {},
		classList: { add: () => {}, remove: () => {}, contains: () => false },
		setAttribute: () => {},
		appendChild: () => {},
		removeChild: () => {},
		innerHTML: "",
		textContent: "",
		content: { firstChild: null },
		firstChild: null,
		children: [],
		parentNode: null,
	}
}
globalThis.document = globalThis.document || {
	cookie: "",
	getElementById: () => null,
	querySelector: () => null,
	querySelectorAll: () => [],
	documentElement: { clientWidth: 800, clientHeight: 600 },
	createElement: () => makeElementStub(),
	createElementNS: () => makeElementStub(),
	createTextNode: () => ({}),
	createComment: () => ({}),
	body: makeElementStub(),
	head: makeElementStub(),
}
globalThis.window.document = globalThis.window.document || globalThis.document
globalThis.alert = globalThis.alert || (() => {})

let rf, wonder, useModelStore, usePersonalStore, createPinia, setActivePinia, setupError
try {
	await import("../src/pakoLib.js") // attaches the pako browser global used by RNBfuncs.js
	;({ createPinia, setActivePinia } = await import("pinia"))
	rf = await import("../src/js/RNBreference.js")
	wonder = await import("../src/js/RNBwonder.js")
	;({ useModelStore } = await import("../src/stores/RNBstore.js"))
	;({ usePersonalStore } = await import("../src/stores/RNBpersonal.js"))
} catch (error) {
	setupError = error
}
const skip = setupError ? `Run 'npm install' in RNB/vueRNB first (${setupError.message})` : false

function setupSoloGame(turnLimit) {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.pov = 0
	personal.soloGame = true
	personal.trainingGame = false
	store.players.splice(0)
	store.players.push({ name: "A", displayName: "A", colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0], artShownAt: {} })
	store.gameflow.turn = 1
	store.gameflow.phase = rf.PHASE_WONDER_TO
	store.gameflow.fullTurnOrder = [0]
	store.gameflow.turnOrder = [0]
	store.gameflow.wonderPrayingOrder = [0]
	store.history.splice(0)
	store.wonderBricks.splice(0)
	store.mapData.setupData = turnLimit ? { TL: turnLimit } : {}
	return { store }
}

test("a longer custom solo turn limit suppresses the normal early end", skip, () => {
	const { store } = setupSoloGame(25)
	// 37 neutral bricks would normally end a solo game at turn 20
	for (let i = 0; i < 37; i++) store.wonderBricks.push(8)
	store.gameflow.turn = 20
	wonder.checkAndPerformEndGame(true, true)
	assert.equal(store.gameflow.phase, rf.PHASE_WONDER_TO, "no early end")

	// Mid-turn checks never end a custom-limit game
	store.gameflow.turn = 25
	wonder.checkAndPerformEndGame(false)
	assert.equal(store.gameflow.phase, rf.PHASE_WONDER_TO, "no mid-turn end")

	// The end of turn 25 does
	wonder.checkAndPerformEndGame(true, true)
	assert.equal(store.gameflow.phase, rf.PHASE_GAME_OVER)
})

test("a shorter custom solo turn limit ends the game on that turn", skip, () => {
	const { store } = setupSoloGame(10)
	store.gameflow.turn = 10
	wonder.checkAndPerformEndGame(true, true)
	assert.equal(store.gameflow.phase, rf.PHASE_GAME_OVER)
})

test("maps without a custom turn limit keep the normal end triggers", skip, () => {
	const { store } = setupSoloGame(0)
	for (let i = 0; i < 37; i++) store.wonderBricks.push(8)
	store.gameflow.turn = 20
	wonder.checkAndPerformEndGame(true, true)
	assert.equal(store.gameflow.phase, rf.PHASE_GAME_OVER)
})
