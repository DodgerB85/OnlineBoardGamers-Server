/**
 * Mid-production reloads must restore manager-doubled capacities and spent
 * conversions. Game 39730: meshuggi's two-coin Mint preset failed on its
 * second action after a reload, and direct managers stopped doubling.
 *
 * Run with:
 *     node --test tests/manager-production-reload.test.js
 */
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { register } from "node:module"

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

globalThis.window = globalThis.window || {}
globalThis.window.atob = globalThis.window.atob || globalThis.atob
globalThis.window.btoa = globalThis.window.btoa || globalThis.btoa
globalThis.window.initData = {
	pov: 1,
	playerNames: [],
	gameID: 39730,
	gameName: "manager-production-reload-test",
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
	return { style: {}, classList: { add: () => {}, remove: () => {}, contains: () => false }, setAttribute: () => {}, appendChild: () => {}, removeChild: () => {}, innerHTML: "", textContent: "", content: { firstChild: null }, firstChild: null, children: [], parentNode: null }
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
globalThis.msgpack = globalThis.msgpack || {
	encode: (value) => new TextEncoder().encode(JSON.stringify(value)),
	decode: (buffer) => JSON.parse(new TextDecoder().decode(buffer)),
}

let rf, funcs, context, IO, useModelStore, usePersonalStore, createPinia, setActivePinia, setupError
try {
	await import("../src/pakoLib.js")
	;({ createPinia, setActivePinia } = await import("pinia"))
	rf = await import("../src/js/RNBreference.js")
	funcs = await import("../src/js/RNBfuncs.js")
	context = await import("../src/js/RNBcontext.js")
	IO = await import("../src/backend/RNB_IO.js")
	;({ useModelStore } = await import("../src/stores/RNBstore.js"))
	;({ usePersonalStore } = await import("../src/stores/RNBpersonal.js"))
} catch (error) {
	setupError = error
}
const skip = setupError ? `Run 'npm install' in RNB/vueRNB first (${setupError.message})` : false

const fixture = JSON.parse(readFileSync(new URL("./fixtures/manager-import-39730.json", import.meta.url), "utf8"))

function loadTurn28() {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.pov = 1
	personal.name = "meshuggi"
	personal.trainingGame = false
	personal.soloGame = false
	personal.haltPlay = false
	store.mapData.externalMapData = fixture.startingMap
	funcs.importRNBmodel(fixture.gameDataB64, false)
	store.gameflow.currentPhase = store.gameflow.phase
	store.gameflow.turnOrder = [1, 0]
	return { store, personal }
}

test("a mid-production import restores manager doubling and spent conversions", { skip }, () => {
	const { store } = loadTurn28()
	const remaining = (id) => store.ALL_BUILDINGS.find((b) => b.id === id).remainingConversions
	assert.equal(store.gameflow.turn, 28)
	assert.equal(store.gameflow.phase, rf.PHASE_PRODUCTION_TO)
	assert.equal(remaining(35), 2, "Mint hex 3 has a direct manager")
	assert.equal(remaining(12), 2, "Papermill hex 14 has a direct manager")
	assert.equal(remaining(26), 2, "Atelier hex 42 has a direct manager")
	assert.equal(remaining(37), 0, "Mint hex 12 already auto-produced once this turn")
	assert.equal(remaining(10), 0, "Papermill hex 36 already auto-produced once this turn")
})

test("meshuggi's two-coin Mint preset now applies both productions after reload", { skip }, () => {
	const { store, personal } = loadTurn28()
	personal.currentMoveData = {
		turn: 28,
		phase: 3,
		status: "pending",
		username: "meshuggi",
		actionStack: funcs.compressData64([
			{ action: 30, historyEntry: [30, 35, 18, [3]], playerIndex: 1 },
			{ action: 30, historyEntry: [30, 35, 18, [3]], playerIndex: 1 },
			{ action: 0, historyEntry: [0, 3, [543], [5]], playerIndex: 1 },
			{ action: 0, historyEntry: [0, 9, [544], [29]], playerIndex: 1 },
			{ action: 30, historyEntry: [30, 5, 4, [34]], playerIndex: 1 },
		]),
		playerIndex: 1,
		knownArrayLengths: [563, 38, 24],
		knownFinalHistoryidx: 332,
		expectedResPreProduction: 0,
	}
	IO.loadCurrentMove()
	assert.equal(store.stackControl.failedStackHistoryEntry.length, 0, "the second Mint production is valid")
	assert.equal(store.actionStack.length, 5)
	const coins = store.ALL_RESOURCES.filter((r) => r.type === rf.RES_COINS && r.location[0] === rf.LOCATION_BUCKET && r.location[1] === 3)
	assert.equal(coins.length, 2, "both coin productions applied")
	assert.equal(store.ALL_BUILDINGS.find((b) => b.id === 35).remainingConversions, 0)
})

test("resetting the whole turn clears leftover history highlights", { skip }, () => {
	const { store } = loadTurn28()
	store.wholeTurnResetData = funcs.simpleExportWholeRNBmodel()
	store.historyHelpers.histHexPiecesToHighlight.push([3, [0]])
	context.resetWholeTurn()
	assert.equal(store.historyHelpers.histHexPiecesToHighlight.length, 0)
})
