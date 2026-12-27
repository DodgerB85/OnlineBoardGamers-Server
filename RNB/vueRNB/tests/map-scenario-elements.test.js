/**
 * Map setup data keys for pre-placed scenario elements (RX / BX / TX / BR / RD / PL).
 *
 * Run with:
 *     node --test tests/map-scenario-elements.test.js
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
	gameName: "map-scenario-elements-test",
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

let rf, hd, map, funcs, ME, useModelStore, usePersonalStore, createPinia, setActivePinia, setupError
try {
	await import("../src/pakoLib.js") // attaches the pako browser global used by RNBfuncs.js
	;({ createPinia, setActivePinia } = await import("pinia"))
	rf = await import("../src/js/RNBreference.js")
	hd = await import("../src/js/RNBhex.js")
	map = await import("../src/js/RNBmap.js")
	funcs = await import("../src/js/RNBfuncs.js")
	ME = await import("../src/components/MapEditor/RNBmapEditor.js")
	;({ useModelStore } = await import("../src/stores/RNBstore.js"))
	;({ usePersonalStore } = await import("../src/stores/RNBpersonal.js"))
} catch (error) {
	setupError = error
}
const skip = setupError ? `Run 'npm install' in RNB/vueRNB first (${setupError.message})` : false

function setupMap() {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.pov = 0
	store.players.splice(0)
	store.players.push({ name: "A", displayName: "A", colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	store.gameflow.turn = 1

	store.mapData.hexData.splice(0)
	store.mapData.edgeData.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_BUILDINGS.splice(0)
	store.ALL_TRANSPORTERS.splice(0)
	store.history.splice(0)

	const river = hd.createActualHex([0, 0, 0], 0, rf.PASTURE_RIVER_STRAIGHT)
	river.hexID = 0
	store.mapData.hexData.push(river)
	const pasture = hd.createActualHex([0, 1, -1], 0, rf.PASTURE_1)
	pasture.hexID = 1
	store.mapData.hexData.push(pasture)
	map.addNewEdge([0, 1])

	return { store, river }
}

test("scenario elements are rebuilt from the compact map setup keys", skip, () => {
	const { store, river } = setupMap()
	const [bridgeA, bridgeB] = river.bridges[0]
	store.mapData.setupData = {
		RX: [[rf.RES_TRUNKS, [0]]],
		BX: [[rf.BLDG_SAWMILL, [1]]],
		TX: [[0, rf.DONKEY, [0]]],
		BR: [[0, bridgeA, bridgeB]],
		RD: [[[0], [1]]],
		PL: [[[0], [1]]],
	}

	funcs.applyMapScenarioElements()

	assert.equal(store.ALL_RESOURCES.length, 1, "one pre-placed good")
	assert.equal(store.ALL_RESOURCES[0].type, rf.RES_TRUNKS)
	assert.equal(store.ALL_BUILDINGS.length, 1, "one pre-placed building")
	assert.equal(store.ALL_BUILDINGS[0].type, rf.BLDG_SAWMILL)
	assert.equal(store.ALL_TRANSPORTERS.length, 1, "one pre-placed transporter")
	assert.equal(store.ALL_TRANSPORTERS[0].ownerIndex, 0)
	assert.equal(store.ALL_TRANSPORTERS[0].type, rf.DONKEY)
	assert.equal(store.mapData.hexData[0].builtBridges.length, 1, "one pre-built bridge")

	const edge = store.mapData.edgeData[0]
	assert.ok(edge.hasRoad.includes(true), "pre-built road")
	assert.ok(edge.hasPowerLine.includes(true), "pre-built power line")
	assert.ok(
		store.history.filter((entry) => entry[0] === rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS).length >= 5,
		"custom elements are recorded for replay"
	)
})

test("the map editor tools write the compact setup keys", skip, () => {
	const { store, river } = setupMap()
	store.mapData.setupData = {}

	ME.setupAddScenarioResource()
	ME.clickedHighlight([0, [0]])
	ME.setupAddScenarioBuilding()
	ME.clickedHighlight([1, [0]])
	ME.setupAddScenarioTransporter()
	ME.clickedHighlight([0, [0]])
	ME.setupAddScenarioRoad()
	ME.clickedHighlight([0, [0]])
	ME.clickedHighlight([1, [0]])
	ME.setupAddScenarioBridge()
	ME.clickedScenarioBridge([0, river.bridges[0]])
	ME.setupAddScenarioPowerLine()
	ME.clickedHighlight([0, [0]])
	ME.clickedHighlight([1, [0]])

	assert.deepEqual(store.mapData.setupData.RX, [[rf.RES_TRUNKS, [0]]])
	assert.deepEqual(store.mapData.setupData.BX, [[rf.BLDG_SAWMILL, [1]]])
	assert.deepEqual(store.mapData.setupData.TX, [[0, rf.DONKEY, [0]]])
	assert.deepEqual(store.mapData.setupData.RD, [[[0], [1]]])
	assert.deepEqual(store.mapData.setupData.BR, [[0, river.bridges[0][0], river.bridges[0][1]]])
	assert.equal(store.mapData.setupData.PL?.length, 1, "the power line tool records PL")

	assert.equal(store.ALL_RESOURCES.length, 1)
	assert.equal(store.ALL_BUILDINGS.length, 1)
	assert.equal(store.ALL_TRANSPORTERS.length, 1)
	assert.ok(store.mapData.edgeData[0].hasRoad.includes(true))
	assert.ok(store.mapData.edgeData[0].hasPowerLine.includes(true), "the power line tool adds a power line")
	assert.ok(!store.mapData.edgeData[0].hasTrainTrack.some(Boolean), "the power line tool must not add train tracks")
	assert.equal(store.mapData.hexData[0].builtBridges.length, 1)
})

test("map editor erase tools remove scenario elements from the model and setup data", skip, () => {
	const { store, river } = setupMap()
	store.mapData.setupData = {}
	const edge = store.mapData.edgeData[0]

	ME.setupAddScenarioResource()
	ME.clickedHighlight([0, [0]])
	ME.setupAddScenarioBuilding()
	ME.clickedHighlight([1, [0]])
	ME.setupAddScenarioTransporter()
	ME.clickedHighlight([0, [0]])
	ME.setupAddScenarioRoad()
	ME.clickedHighlight([0, [0]])
	ME.clickedHighlight([1, [0]])
	ME.setupAddScenarioPowerLine()
	ME.clickedHighlight([0, [0]])
	ME.clickedHighlight([1, [0]])
	ME.setupAddScenarioBridge()
	ME.clickedScenarioBridge([0, river.bridges[0]])
	const pasture2 = hd.createActualHex([0, 2, -2], 0, rf.PASTURE_1)
	pasture2.hexID = store.mapData.hexData.length
	store.mapData.hexData.push(pasture2)
	map.addNewEdge([1, 2])
	assert.equal(map.addTrainTrackToMap_core([1, 0], [2, 0]), true, "track added")
	const trackEdge = store.mapData.edgeData.find((e) => e.hasTrainTrack?.some(Boolean))
	assert.ok(trackEdge, "tracked edge found")

	store.context.mapEditorEraseType = "goods"
	ME.setupEraseScenarioElement()
	assert.ok(store.context.resourceIDsToHighlight.includes(store.ALL_RESOURCES[0].id), "erase mode highlights goods")
	ME.eraseResource(store.ALL_RESOURCES[0].id)
	assert.equal(store.ALL_RESOURCES[0].location[0], rf.LOCATION_OOB, "good erased from the map")
	assert.equal(store.mapData.setupData.RX, undefined, "good erased from setup data")

	store.context.mapEditorEraseType = "buildings"
	ME.refreshEraseHighlights()
	ME.eraseBuilding(store.ALL_BUILDINGS[0].id)
	assert.equal(store.ALL_BUILDINGS[0].location[0], rf.LOCATION_OOB, "building erased from the map")
	assert.equal(store.mapData.setupData.BX, undefined, "building erased from setup data")

	store.context.mapEditorEraseType = "transporters"
	ME.refreshEraseHighlights()
	ME.eraseTransporter(store.ALL_TRANSPORTERS[0].id)
	assert.equal(store.ALL_TRANSPORTERS[0].location[0], rf.LOCATION_OOB, "transporter erased from the map")
	assert.equal(store.mapData.setupData.TX, undefined, "transporter erased from setup data")

	store.context.mapEditorEraseType = "bridges"
	ME.eraseBridge(0, river.bridges[0])
	assert.equal(river.builtBridges.length, 0, "bridge erased from the hex")
	assert.equal(store.mapData.setupData.BR, undefined, "bridge erased from setup data")

	store.context.mapEditorEraseType = "roads"
	const roadLane = edge.hasRoad.indexOf(true)
	ME.eraseEdgeLane(edge.edgeID, roadLane)
	assert.ok(!edge.hasRoad.some(Boolean), "road lane erased")
	assert.equal(store.mapData.setupData.RD, undefined, "road erased from setup data")

	store.context.mapEditorEraseType = "powerLines"
	const powerLane = edge.hasPowerLine.indexOf(true)
	ME.eraseEdgeLane(edge.edgeID, powerLane)
	assert.ok(!edge.hasPowerLine.some(Boolean), "power line lane erased")
	assert.equal(store.mapData.setupData.PL, undefined, "power line erased from setup data")

	store.context.mapEditorEraseType = "trainTracks"
	const trackLane = trackEdge.hasTrainTrack.indexOf(true)
	ME.eraseEdgeLane(trackEdge.edgeID, trackLane)
	assert.ok(!trackEdge.hasTrainTrack.some(Boolean), "train track lane erased")
	assert.equal(store.gameOptions.useTrains, false, "the map flag clears when the last track is erased")
	assert.ok(!store.mapData.hexData.some((hex) => hex.edgeHasTrainTrack.some(Boolean)), "internal track geometry is rebuilt")
})
