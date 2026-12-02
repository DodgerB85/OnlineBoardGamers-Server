/**
 * Temporary diagnostic: track trunks at hex 65 across replay frames.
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
const { useModelStore } = await import("../src/stores/RNBstore.js")
const { usePersonalStore } = await import("../src/stores/RNBpersonal.js")

const b64 = readFileSync("C:/Users/roger/AppData/Local/Temp/opencode/rnb38166/gameData.b64", "utf8").trim()

test("track trunks at hex 65", async () => {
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
	store.history.splice(289)
	store.gameflow.phase = 3
	store.gameflow.turn = 15
	store.replayResetData = funcs.simpleExportWholeRNBmodel(true)
	store.viewSettings.showReplay = true
	const origError = console.error
	console.error = (...args) => origError(...args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))))
	await replay.generateReplayData(false)

	let prev = null
	for (let i = 0; i < store.replayData.length; i++) {
		const frame = store.replayData[i]
		const resources = frame.importData[6]
		const trunks = resources.filter((r) => r.type === 0)
		const on65 = trunks.filter((r) => r.location[0] === 7 && r.location[1] === 65)
		const onTrans3 = trunks.filter((r) => r.location[0] === 5 && r.location[1] === 3)
		const sig = JSON.stringify({ on65: on65.map((r) => r.id), onTrans3: onTrans3.map((r) => r.id) })
		if (sig !== prev) {
			const histEntry = store.computedHistory[frame.computedHistoryIndex]
			console.error(`frame ${i} histIdx ${frame.computedHistoryIndex} stack ${frame.stackNum} phase ${histEntry[0]} player ${histEntry[1]} sig ${sig}`)
			console.error("   entry:", JSON.stringify(histEntry).slice(0, 400))
			console.error("   all trunks:", JSON.stringify(trunks.map((r) => [r.id, r.location])))
			prev = sig
		}
	}
})
