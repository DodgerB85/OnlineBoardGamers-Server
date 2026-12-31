/**
 * A wall on the coast must block docking by other players, including moves
 * loaded from a saved preset created before the wall was built.
 *
 * Run with:
 *     node --test tests/wall-dock.test.js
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

await import("../src/pakoLib.js")
const { createPinia, setActivePinia } = await import("pinia")
const rf = await import("../src/js/RNBreference.js")
const hd = await import("../src/js/RNBhex.js")
const map = await import("../src/js/RNBmap.js")
const graph = await import("../src/js/RNBgraph.js")
const stack = await import("../src/js/RNBstack.js")
const { useModelStore } = await import("../src/stores/RNBstore.js")

function setupCoast(wallOwner) {
	setActivePinia(createPinia())
	const store = useModelStore()
	store.gameOptions.useTeams = false
	store.mapData.hexData.splice(0)
	store.mapData.edgeData.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_TRANSPORTERS.splice(0)
	store.ALL_BUILDINGS.splice(0)

	const land = hd.createActualHex([0, 0, 0], 0, 6)
	land.hexID = 0
	const sea = hd.createActualHex([1, -1, 0], 0, rf.SEA_1)
	sea.hexID = 1
	store.mapData.hexData.push(land, sea)
	map.addNewEdge([0, 1])
	map.addWallToMap_core(-1, 0, 1, wallOwner, false)

	const raft = {
		id: 0,
		ownerIndex: 2,
		type: rf.RAFT,
		location: [rf.LOCATION_SEA_VERTEX, 1, 0],
		remainingMoves: 3,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	}
	store.ALL_TRANSPORTERS.push(raft)
	return { store, raft }
}

test("another player's coastal wall blocks docking and rejects a stale move stack", () => {
	const { raft } = setupCoast(0)
	const dock = [rf.LOCATION_DOCKED, 0, 0, rf.BANK_NONE, rf.DOCKED_OFFSET_NONE]

	assert.equal(graph.findValidWaterDestination(dock, raft, 2), null, "wall owner's rival cannot dock there")

	const move = { action: rf.STACK_MOVE_WATER, historyEntry: [rf.STACK_MOVE_WATER, 0, [1], [-3, 0], []], playerIndex: 2 }
	assert.notEqual(stack.verifySingleStackAction(move), 0, "stale preset move through the wall is rejected")
})

test("the wall owner can still dock on their own coast", () => {
	const { raft } = setupCoast(2)
	raft.ownerIndex = 2
	const dock = [rf.LOCATION_DOCKED, 0, 0, rf.BANK_NONE, rf.DOCKED_OFFSET_NONE]

	const result = graph.findValidWaterDestination(dock, raft, 2)
	assert.ok(result, "owner can dock")
	assert.ok(result.cost > 0, "docking costs a movement point")
})

test("a preset boat launch is rejected once another player's wall blocks the dock", () => {
	const { store } = setupCoast(0)
	const factoryLocation = [rf.LOCATION_LAND_VERTEX, 0, 0]
	store.ALL_BUILDINGS.push({ id: 0, type: rf.BLDG_RAFT_FACTORY, location: factoryLocation, remainingConversions: 1 })
	const launch = (transporterID, playerIndex) =>
		stack.verifySingleStackAction({ action: rf.STACK_MANUAL_PRODUCTION, historyEntry: [rf.STACK_MANUAL_PRODUCTION, 0, transporterID, [0], [-3, 0]], playerIndex })
	for (const ownerIndex of [0, 2]) {
		store.ALL_TRANSPORTERS.push({ id: store.ALL_TRANSPORTERS.length, ownerIndex, type: rf.DONKEY, location: factoryLocation, remainingMoves: 3 })
	}

	assert.equal(launch(2, 2), 4, "a rival cannot launch through the wall")
	assert.notEqual(launch(1, 0), 4, "the wall owner still can")
})
