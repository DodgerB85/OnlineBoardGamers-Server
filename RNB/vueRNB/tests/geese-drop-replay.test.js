/**
 * Geese dropped from a boat during STACK_MOVE_WATER replay.
 * Regression: the bucket location used the whole location as the hex ID, which
 * corrupted the goose location and broke production highlights on load.
 *
 * Run with:
 *     node --test tests/geese-drop-replay.test.js
 */
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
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

// Minimal browser surface the RNB code expects.
globalThis.window = globalThis.window || {}
globalThis.window.atob = globalThis.window.atob || globalThis.atob
globalThis.window.btoa = globalThis.window.btoa || globalThis.btoa
function makeElementStub() {
	return { style: {}, classList: { add: () => {}, remove: () => {}, contains: () => false }, setAttribute: () => {}, appendChild: () => {}, removeChild: () => {}, innerHTML: "", textContent: "", content: { firstChild: null }, firstChild: null, children: [], parentNode: null }
}
globalThis.document = globalThis.document || { cookie: "", getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], documentElement: { clientWidth: 800, clientHeight: 600 }, createElement: () => makeElementStub(), createElementNS: () => makeElementStub(), createTextNode: () => ({}), createComment: () => ({}), body: makeElementStub(), head: makeElementStub() }
globalThis.window.document = globalThis.window.document || globalThis.document
globalThis.alert = globalThis.alert || (() => {})
globalThis.msgpack = globalThis.msgpack || { encode: (value) => new TextEncoder().encode(JSON.stringify(value)), decode: (buffer) => JSON.parse(new TextDecoder().decode(buffer)) }

const { createPinia, setActivePinia } = await import("pinia")
await import("../src/pakoLib.js")
const rf = await import("../src/js/RNBreference.js")
const funcs = await import("../src/js/RNBfuncs.js")
const stack = await import("../src/js/RNBstack.js")
const { useModelStore } = await import("../src/stores/RNBstore.js")
const { usePersonalStore } = await import("../src/stores/RNBpersonal.js")

test("boat-dropped geese replay to a real bucket location", () => {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	const fixture = JSON.parse(readFileSync(new URL("./fixtures/conflict-wall-37137.json", import.meta.url), "utf8"))
	personal.pov = 0
	personal.gameID = 37137
	personal.latestUpdate = "1"
	personal.gameCreationTimestamp = 1
	personal.name = "Dycu"
	personal.soloGame = false
	personal.trainingGame = false
	store.mapData.externalMapData = fixture.startingMap
	funcs.importRNBmodel(fixture.gameDataB64, false)

	const raft = store.ALL_TRANSPORTERS.find((t) => t.type === rf.RAFT)
	const goose = store.ALL_RESOURCES.find((r) => r.type === rf.RES_GOOSE)
	raft.location = [rf.LOCATION_SEA_VERTEX, 11, 7]
	raft.remainingMoves = 4
	goose.location = [rf.LOCATION_FOLLOWER, raft.id]
	stack.performSingleStackAction(
		{ action: rf.STACK_MOVE_WATER, historyEntry: [rf.STACK_MOVE_WATER, raft.id, [11], [12], [], [1, 1]], playerIndex: 0 },
		false
	)
	assert.equal(raft.location[1], 12)
	assert.deepEqual(goose.location, [rf.LOCATION_BUCKET, 12, 0])
})

test("legacy saves with a whole location in the bucket hex slot are repaired", () => {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	const fixture = JSON.parse(readFileSync(new URL("./fixtures/conflict-wall-37137.json", import.meta.url), "utf8"))
	personal.pov = 0
	personal.gameID = 37137
	personal.latestUpdate = "1"
	personal.gameCreationTimestamp = 1
	personal.name = "Dycu"
	personal.soloGame = false
	personal.trainingGame = false
	store.mapData.externalMapData = fixture.startingMap
	funcs.importRNBmodel(fixture.gameDataB64, false)
	assert.deepEqual(funcs.importResLocation([[rf.LOCATION_SEA_VERTEX, 11, 7]]), [rf.LOCATION_BUCKET, 11, 0])
})
