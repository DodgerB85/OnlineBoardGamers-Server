/**
 * Temporary diagnostic: replay game 38166 up to just before the failing production of building 3 by player 1.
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
	startingMap: JSON.parse(readFileSync("C:/Users/roger/AppData/Local/Temp/opencode/rnb38166/startingMap.json", "utf8")),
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
const model = await import("../src/js/RNBmodel.js")
const loc = await import("../src/js/RNBlocation.js")
const ref = await import("../src/js/RNBreference.js")
const { useModelStore } = await import("../src/stores/RNBstore.js")
const { usePersonalStore } = await import("../src/stores/RNBpersonal.js")

const b64 = readFileSync("C:/Users/roger/AppData/Local/Temp/opencode/rnb38166/gameData.b64", "utf8").trim()

test("state before failing production", async () => {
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
	// Keep only up to the entry before history 289 (player 1's failing production stack)
	store.history.splice(289)
	store.gameflow.phase = 3
	store.gameflow.turn = 15
	store.replayResetData = funcs.simpleExportWholeRNBmodel(true)
	store.viewSettings.showReplay = true
	const origError = console.error
	console.error = (...args) => origError(...args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))))
	await replay.generateReplayData(false)

	console.error("history len", store.history.length, "computed len", store.computedHistory.length, "replay len", store.replayData.length)
	for (let i = store.computedHistory.length - 4; i < store.computedHistory.length; i++) console.error("computed", i, JSON.stringify(store.computedHistory[i]))
	console.error("--- building 3")
	const bldg = model.getBuildingByID(3)
	console.error(JSON.stringify(bldg))
	const stats = ref.BUILDING_STATS.find((s) => s.building === bldg.type)
	console.error("stats", JSON.stringify(stats && { building: stats.building, inputRes: stats.inputRes, outputRes: stats.outputRes }))
	console.error("--- transporter 3")
	const trans = model.getTransporterByID(3)
	console.error(JSON.stringify(trans))
	console.error("accessibility check for each needed input:")
	for (const resSet of stats.inputRes) {
		for (const resType of resSet) {
			if (resType >= ref.RES_UPPER_LIMIT) continue
			const found = loc.getAllResourcesAccessibleToTransporter(3, true).filter((r) => r.type === resType)
			console.error("resType", resType, "accessible", JSON.stringify(found.map((r) => [r.id, r.location, r.movedTransporterID])))
		}
	}
	console.error("all accessible", JSON.stringify(loc.getAllResourcesAccessibleToTransporter(3, true).map((r) => [r.id, r.type, r.location])))
	console.error("--- all player 1 buildings")
	for (const b of store.ALL_BUILDINGS.filter((b) => b.location[0] !== ref.LOCATION_OOB)) {
		const s = ref.BUILDING_STATS.find((x) => x.building === b.type)
		if (s) console.error("bldg", b.id, "type", b.type, "loc", JSON.stringify(b.location), "input", JSON.stringify(s.inputRes), "output", JSON.stringify(s.outputRes))
	}
	console.error("--- woodcutters / sawmills")
	for (const b of store.ALL_BUILDINGS.filter((b) => b.type === ref.BLDG_WOODCUTTER || b.type === ref.BLDG_SAWMILL)) {
		console.error("bldg", b.id, "type", b.type, "loc", JSON.stringify(b.location))
	}
	console.error("--- resources on hex 65")
	console.error(JSON.stringify(store.ALL_RESOURCES.filter((r) => r.location[1] === 65)))
})
