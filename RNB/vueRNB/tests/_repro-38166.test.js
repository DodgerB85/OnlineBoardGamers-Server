/**
 * Temporary reproduction: load RNB game 38166 from the bug report and generate replay data.
 * Run: node tests/_repro-38166.test.js
 */
import test from "node:test"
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
	pov: 2,
	playerNames: [],
	gameID: 38166,
	gameName: "rnb-38166",
	gameCreationTimestamp: 1794259397000,
	finishedGame: false,
	startingMap: JSON.parse(
		readFileSync("C:/Users/roger/AppData/Local/Temp/opencode/rnb38166/startingMap.json", "utf8"),
	),
	startingOptions: [],
	preferredRNBoptions: {},
	currentMoveData: {},
	allMyMoveData: [],
	allStackData: [],
	currentPlayers: ["Dycu"],
	transactionID: "",
	kickoutRequired: 0,
	secondsToNextKickout: 99999,
	notes: "",
	yourTurnAudioType: 0,
	myStatsExcludeConsent: 0,
	statsExcludedGame: false,
	spoilerFree: false,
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
		getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0, bottom: 0 }),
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
globalThis.requestAnimationFrame = (cb) => cb(0)
globalThis.msgpack = globalThis.msgpack || {
	encode: (value) => new TextEncoder().encode(JSON.stringify(value)),
	decode: (buffer) => JSON.parse(new TextDecoder().decode(buffer)),
}

const { createPinia, setActivePinia } = await import("pinia")
await import("../src/pakoLib.js")
const funcs = await import("../src/js/RNBfuncs.js")
const replay = await import("../src/components/History/RNBreplay.js")
const { useModelStore } = await import("../src/stores/RNBstore.js")
const { usePersonalStore } = await import("../src/stores/RNBpersonal.js")

const b64 = readFileSync("C:/Users/roger/AppData/Local/Temp/opencode/rnb38166/gameData.b64", "utf8").trim()
const rewind = JSON.parse(readFileSync("C:/Users/roger/AppData/Local/Temp/opencode/rnb38166/rewindData.json", "utf8"))

const errors = []
const origError = console.error
console.error = (...args) => {
	errors.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "))
	origError(...args)
}

test("repro 38166", async () => {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.gameID = 38166
	personal.name = "Dycu"
	personal.pov = 2
	personal.gameCreationTimestamp = 1794259397000
	personal.finishedGame = false
	personal.soloGame = false
	store.mapData.externalMapData = [...window.initData.startingMap]

	funcs.importRNBmodel(b64, false)
	console.error("IMPORTED history:", store.history.length, "computed:", store.computedHistory.length)
	console.error("last history entry:", JSON.stringify(store.history[store.history.length - 1]))
	console.error("gameflow:", JSON.stringify(store.gameflow))
	console.error("computed[333]:", JSON.stringify(store.computedHistory[333]))

	// Diagnostic for the failing manual production action
	const failingStack = store.computedHistory[333]
	for (const action of failingStack[3].slice(1)) {
		const bldg = store.ALL_BUILDINGS.find((b) => b.id === action[1])
		const trans = store.ALL_TRANSPORTERS.find((t) => t.id === action[2])
		const stats = bldg && (await import("../src/js/RNBreference.js")).BUILDING_STATS.find((s) => s.building === bldg.type)
		console.error("FAILING ACTION:", JSON.stringify(action))
		console.error("BUILDING:", JSON.stringify(bldg))
		console.error("BUILDING STATS:", JSON.stringify(stats && { inputRes: stats.inputRes, outputRes: stats.outputRes, building: stats.building }))
		console.error("TRANSPORTER:", JSON.stringify(trans))
		console.error(
			"RESOURCES ON TRANS:",
			JSON.stringify(
				store.ALL_RESOURCES.filter((r) => r.location[0] === 2 /* LOCATION_ON_TRANSPORTER? */ || JSON.stringify(r.location).includes(String(trans?.id))).slice(0, 20),
			),
		)
	}
	console.error("PREV computed[331]:", JSON.stringify(store.computedHistory[331]))
	console.error("PREV computed[332]:", JSON.stringify(store.computedHistory[332]))

	store.replayResetData = funcs.simpleExportWholeRNBmodel(true)
	store.viewSettings.showReplay = true
	await replay.generateReplayData(false)
	console.error("REPLAY data length:", store.replayData.length)
	const last = store.replayData[store.replayData.length - 1]
	console.error("REPLAY last hist index:", last?.computedHistoryIndex, "computed len:", store.computedHistory.length)
	console.error("STOP errors:", JSON.stringify(errors.slice(-40), null, 1))
})
