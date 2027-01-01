/**
 * CITY build rules:
 * - A moat BRIDGE can be built on its own (1 stone), from the city itself or from
 *   a neighbouring hex facing the crossing.
 * - A ROAD to/from a city requires the moat bridge on that side to be built first
 *   (offer layer + STACK_BUILD_ROAD verify return 4).
 * - A POWER LINE to/from a city likewise requires the bridge (verify return 4).
 * - The combined bridge+road (2 stone) still exists as one action.
 * - A bridge on its own (no road) is enough for a donkey to cross the moat;
 *   wagons and trucks still need the road.
 * - Walls on a city edge require a moat BRIDGE on that side; the road is optional.
 * - Between two cities both moat bridges must be built together (Double Bridge);
 *   there are no single half bridges. A city on the shore cannot build a wall
 *   towards the sea, but a sea transporter can for +2 stone.
 *
 * Run with:
 *     node --test tests/city-build.test.js
 */
import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { readFileSync } from "node:fs"
import { compileScript, parse } from "@vue/compiler-sfc"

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

// Minimal browser surface the RNB code expects (same as ghost-turn.test.js).
globalThis.window = globalThis.window || {}
globalThis.window.atob = globalThis.window.atob || globalThis.atob
globalThis.window.btoa = globalThis.window.btoa || globalThis.btoa
globalThis.window.initData = {
	pov: 0,
	playerNames: [],
	gameID: 1,
	gameName: "city-build-test",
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
globalThis.msgpack = globalThis.msgpack || {
	encode: (value) => new TextEncoder().encode(JSON.stringify(value)),
	decode: (buffer) => JSON.parse(new TextDecoder().decode(buffer)),
}

let rf, hd, map, build, model, graph, stack, produce, loc, electricity, useModelStore, usePersonalStore, createPinia, setActivePinia, setupError
try {
	await import("../src/pakoLib.js")
	;({ createPinia, setActivePinia } = await import("pinia"))
	rf = await import("../src/js/RNBreference.js")
	hd = await import("../src/js/RNBhex.js")
	map = await import("../src/js/RNBmap.js")
	build = await import("../src/js/RNBbuild.js")
	model = await import("../src/js/RNBmodel.js")
	graph = await import("../src/js/RNBgraph.js")
	stack = await import("../src/js/RNBstack.js")
	produce = await import("../src/js/RNBproduce.js")
	loc = await import("../src/js/RNBlocation.js")
	electricity = await import("../src/js/RNBelectricity.js")
	;({ useModelStore } = await import("../src/stores/RNBstore.js"))
	;({ usePersonalStore } = await import("../src/stores/RNBpersonal.js"))
} catch (error) {
	setupError = error
}
const skip = setupError ? `Run 'npm install' in RNB/vueRNB first (${setupError.message})` : false

// A 3-hex map: hex 0 is a CITY at [0,0,0]; hex 1 (pasture) is across the city's
// side 2 at [0,1,-1] (city bridge [3,9]); hex 2 (pasture) is across the city's
// side 1 at [1,0,-1] (city bridge [2,8]). A donkey sits on the city centre with
// stone to build with.
function setupCityMap() {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.soloGame = true
	personal.pov = 0

	store.players.splice(0)
	store.players.push({ name: "A", displayName: "", colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	store.gameflow.turn = 1
	store.gameflow.phase = rf.PHASE_BUILDING_TO
	store.gameflow.turnOrder = [0]
	store.gameflow.fullTurnOrder = [0]

	store.mapData.hexData.splice(0)
	store.mapData.edgeData.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_BUILDINGS.splice(0)
	store.ALL_TRANSPORTERS.splice(0)

	const city = hd.createActualHex([0, 0, 0], 0, rf.CITY)
	city.hexID = 0
	store.mapData.hexData.push(city)
	const pasture1 = hd.createActualHex([0, 1, -1], 0, rf.PASTURE_1)
	pasture1.hexID = 1
	store.mapData.hexData.push(pasture1)
	const pasture2 = hd.createActualHex([1, 0, -1], 0, rf.PASTURE_1)
	pasture2.hexID = 2
	store.mapData.hexData.push(pasture2)

	// City side 2 -> pasture1, city side 1 -> pasture2
	map.addNewEdge([0, 1])
	map.addNewEdge([0, 2])

	store.ALL_TRANSPORTERS.push({
		id: 0,
		type: rf.DONKEY,
		uniqueID: "00031000000",
		location: [rf.LOCATION_LAND_VERTEX, 0, 0],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	for (let i = 0; i < 3; i++) model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 0, 0], 0)

	store.context.selectedTransporterIDforTM = 0
	return { store }
}

test("CHEAT bridge records a custom scenario history entry without a transporter", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.context.action = rf.ACT_BUILD_BRIDGE
	store.context.selectedTransporterIDforTM = -1
	const city = store.mapData.hexData[0]
	const bridgeArr = city.bridges[0]
	map.clickedBridgeOption([0, [...bridgeArr]])

	assert.ok(
		city.builtBridges.some((b) => b[0] === bridgeArr[0] && b[1] === bridgeArr[1]),
		"the bridge was built"
	)
	const entry = store.history[store.history.length - 1]
	assert.equal(entry[0], rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS)
	assert.equal(entry[3][0][0], rf.CUSTOM_ADD_BRIDGE)
	assert.equal(entry[3][0][1], 0)
	assert.deepEqual(entry[3][0][2], bridgeArr)
})

test("a city can hold the same building twice", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.ALL_BUILDINGS.push({ id: 0, type: rf.BLDG_SAWMILL, location: [rf.LOCATION_BUCKET, 0, 0], uniqueID: "saw" })
	for (let i = 0; i < 2; i++) model.addResourceToGame_core(rf.RES_BOARDS, [rf.LOCATION_BUCKET, 0, 0], 0)
	const options = build.getEligibleMainBuildingsToBuildWithTransporterID(0)[0]
	assert.ok(options.includes(rf.BLDG_SAWMILL), "the second sawmill is still offered in the other city slot")
})

test("a city uses shared unattended goods in the printed production order", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.ALL_TRANSPORTERS.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_BUILDINGS.splice(0)
	const papermill = rf.BUILDING_STATS.find((b) => b.building === rf.BLDG_PAPERMILL)
	const coalBurner = rf.BUILDING_STATS.find((b) => b.building === rf.BLDG_COAL_BURNER)
	store.ALL_BUILDINGS.push(
		{ id: 0, type: rf.BLDG_COAL_BURNER, location: [rf.LOCATION_BUCKET, 0, 0], remainingConversions: coalBurner.maxConversions },
		{ id: 1, type: rf.BLDG_PAPERMILL, location: [rf.LOCATION_BUCKET, 0, 0], remainingConversions: papermill.maxConversions }
	)
	model.addResourceToGame_core(rf.RES_TRUNKS, [rf.LOCATION_BUCKET, 0, 0], 9)
	model.addResourceToGame_core(rf.RES_BOARDS, [rf.LOCATION_BUCKET, 0, 0], 9)
	produce.doAutoSecondaryProduction(false, true)
	assert.equal(store.ALL_RESOURCES.filter((r) => r.type === rf.RES_PAPER).length, 1, "the paper mill gets the shared trunk + board first")
	assert.equal(store.ALL_RESOURCES.filter((r) => r.type === rf.RES_FUEL).length, 0, "the coal burner gets nothing after the paper mill")
})

test("a ship on the city moat can use the city but not an adjacent tile", { skip: skip }, () => {
	const { store } = setupCityMap()
	const city = store.mapData.hexData[0]
	store.ALL_TRANSPORTERS.splice(0)
	store.ALL_RESOURCES.splice(0)
	const moatVertex = city.riverVertices.find((vertex) => vertex >= 0) ?? 0
	store.ALL_TRANSPORTERS.push({ id: 0, type: rf.RAFT, uniqueID: "00033000000", location: [rf.LOCATION_RIVER_VERTEX, 0, moatVertex], remainingMoves: 3, ownerIndex: 0, movedThisTurn: false, justPickedUpFromLocation: [], rawTransporterXY: [0, 0] })
	model.addResourceToGame_core(rf.RES_TRUNKS, [rf.LOCATION_BUCKET, 0, 0], 9)
	model.addResourceToGame_core(rf.RES_TRUNKS, [rf.LOCATION_BUCKET, 1, 0], 9)
	const accessible = loc.getAllResourcesAccessibleToTransporter(0, true)
	assert.ok(accessible.some((r) => r.location[1] === 0), "the ship reaches goods on the city tile")
	assert.ok(!accessible.some((r) => r.location[1] === 1), "it cannot reach the neighbouring tile")
})

test("a city only reproduces while it is completely empty", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.ALL_BUILDINGS.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_TRANSPORTERS.splice(0)
	for (let i = 0; i < 2; i++) {
		store.ALL_TRANSPORTERS.push({ id: i, type: rf.DONKEY, uniqueID: "00031" + i, location: [rf.LOCATION_BUCKET, 0, 0], remainingMoves: 2, ownerIndex: 0, movedThisTurn: false, justPickedUpFromLocation: [] })
	}
	assert.equal(produce.findAllDonkeyReproductionHexIDpossibilities(0).length, 1, "an empty city is pasture enough to reproduce")
	store.ALL_BUILDINGS.push({ id: 0, type: rf.BLDG_SAWMILL, location: [rf.LOCATION_BUCKET, 0, 0] })
	assert.equal(produce.findAllDonkeyReproductionHexIDpossibilities(0).length, 0, "one building uses the empty half, so no reproduction")
})

test("a city plant fires from a surplus trunk only after the sawmill's needs are met", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.ALL_BUILDINGS.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.gameOptions.useElectricity = true
	store.ALL_BUILDINGS.push(
		{ id: 0, type: rf.BLDG_SAWMILL, location: [rf.LOCATION_BUCKET, 0, 0], remainingConversions: 3 },
		{ id: 1, type: rf.BLDG_POWER_PLANT, location: [rf.LOCATION_BUCKET, 0, 0], remainingConversions: 1 }
	)
	for (let i = 0; i < 3; i++) model.addResourceToGame_core(rf.RES_TRUNKS, [rf.LOCATION_BUCKET, 0, 0], 9)

	store.context.powerPlantsFueledTurn = -1
	assert.equal(electricity.fuelPowerPlants().length, 0, "the plant leaves all three trunks to the sawmill")
	assert.equal(store.ALL_BUILDINGS[1].powerActive, false, "the plant is not fired")

	model.addResourceToGame_core(rf.RES_TRUNKS, [rf.LOCATION_BUCKET, 0, 0], 9)
	store.context.powerPlantsFueledTurn = -1
	assert.equal(electricity.fuelPowerPlants().length, 1, "a fourth, surplus trunk fires the plant")
	assert.equal(store.ALL_BUILDINGS[1].powerActive, true)
	assert.equal(store.ALL_RESOURCES.filter((r) => r.type === rf.RES_TRUNKS && r.location[0] !== rf.LOCATION_OOB).length, 3, "three trunks remain for the sawmill")
})

test("a bomb on the tile can destroy a building without being carried", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.ALL_BUILDINGS.push({ id: 0, type: rf.BLDG_SAWMILL, location: [rf.LOCATION_BUCKET, 0, 0], uniqueID: "saw" })
	model.addResourceToGame_core(rf.RES_BOMB, [rf.LOCATION_BUCKET, 0, 0], 0)
	store.context.selectedTransporterIDforTM = 0
	map.clickedBombOption(0)
	assert.equal(store.ALL_BUILDINGS[0].location[0], rf.LOCATION_OOB, "the building is destroyed")
	assert.equal(store.ALL_RESOURCES.find((r) => r.type === rf.RES_BOMB).location[0], rf.LOCATION_OOB, "the bomb is spent")
})

test("a bomb carried by another own transporter can destroy a building", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.ALL_BUILDINGS.push({ id: 0, type: rf.BLDG_SAWMILL, location: [rf.LOCATION_BUCKET, 0, 0], uniqueID: "saw" })
	store.ALL_TRANSPORTERS.push({ id: 1, type: rf.WAGON, uniqueID: "00032000000", location: [rf.LOCATION_LAND_VERTEX, 0, 1], remainingMoves: 3, ownerIndex: 0, movedThisTurn: false, justPickedUpFromLocation: [] })
	model.addResourceToGame_core(rf.RES_BOMB, [rf.LOCATION_BUCKET, 0, 0], 0)
	store.ALL_RESOURCES.find((r) => r.type === rf.RES_BOMB).location = [rf.LOCATION_TRANSPORTER, 1]
	store.context.selectedTransporterIDforTM = 0
	map.clickedBombOption(0)
	assert.equal(store.ALL_BUILDINGS[0].location[0], rf.LOCATION_OOB, "the building is destroyed")
	assert.equal(store.ALL_RESOURCES.find((r) => r.type === rf.RES_BOMB).location[0], rf.LOCATION_OOB, "the bomb from the wagon is spent")
})

test("a city bomb destroys both unstrengthened buildings; a strengthened one survives", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.ALL_BUILDINGS.push(
		{ id: 0, type: rf.BLDG_SAWMILL, location: [rf.LOCATION_BUCKET, 0, 0], uniqueID: "saw" },
		{ id: 1, type: rf.BLDG_PAPERMILL, location: [rf.LOCATION_BUCKET, 0, 0], uniqueID: "paper" }
	)
	model.removeBombedBuildings(0)
	assert.equal(store.ALL_BUILDINGS.filter((b) => b.location[0] !== rf.LOCATION_OOB).length, 0, "both city buildings are destroyed")

	store.ALL_BUILDINGS.push(
		{ id: 2, type: rf.BLDG_SAWMILL, location: [rf.LOCATION_BUCKET, 0, 0], uniqueID: "saw2" },
		{ id: 3, type: rf.BLDG_PAPERMILL, location: [rf.LOCATION_BUCKET, 0, 0], uniqueID: "paper2", strengthened: true }
	)
	model.removeBombedBuildings(2)
	const remaining = store.ALL_BUILDINGS.filter((b) => b.location[0] !== rf.LOCATION_OOB)
	assert.equal(remaining.length, 1, "only the strengthened building survives")
	assert.equal(remaining[0].type, rf.BLDG_PAPERMILL)
})

test("on a fresh city: bridge and bridge+road offered, standalone road and wall are not", { skip: skip }, () => {
	const { store } = setupCityMap()

	build.setEligibleItemsToBuild(0, 0)

	const options = store.context.eligibleBuildingsToBuild
	assert.ok(options.includes(rf.BLDG_PSEUDO_BRIDGE), "bridge (1 stone) is offered")
	assert.ok(options.includes(rf.BLDG_PSEUDO_ROAD_BRIDGE), "bridge+road (2 stone) is offered")
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD), "standalone road is NOT offered before any bridge exists")
	assert.ok(!options.includes(rf.BLDG_PSEUDO_WALL), "wall is NOT offered before a bridge exists")
})

test("combined bridge+road from the city: walls gated to that side only", { skip: skip }, () => {
	const { store } = setupCityMap()

	map.addRoadBridgeToMap(0, [3, 9])

	const cityHex = store.mapData.hexData[0]
	assert.ok(arrEq(cityHex.builtBridges, [3, 9]), "the moat bridge was built on the city")
	const edgeToPasture1 = edgeBetween(store, 0, 1)
	assert.equal(edgeToPasture1.hasRoad[0], true, "the road was built on the edge")
	assert.equal(store.ALL_RESOURCES.filter((r) => r.type === rf.RES_STONE && r.location[0] !== rf.LOCATION_OOB).length, 1, "2 stone were deducted")

	const edgeToPasture2 = edgeBetween(store, 0, 2)
	assert.equal(map.cityEdgeHasBridge(0, edgeToPasture1), true, "bridged side is wall-eligible")
	assert.equal(map.cityEdgeHasBridge(0, edgeToPasture2), false, "side without a bridge is NOT wall-eligible")

	build.setEligibleItemsToBuild(0, 0)
	const options = store.context.eligibleBuildingsToBuild
	assert.ok(options.includes(rf.BLDG_PSEUDO_WALL), "wall option is offered once the bridge exists")
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD_BRIDGE), "no further bridge+road offered (only 1 stone left)")
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD), "standalone road still NOT offered (no bridge on the other side)")
	assert.ok(options.includes(rf.BLDG_PSEUDO_BRIDGE), "bridge still offered for the remaining sides")
})

test("road to/from a city is rejected by verify without a bridge, allowed after a standalone bridge", { skip: skip }, () => {
	const { store } = setupCityMap()

	// A road from the city to pasture2 (city side 1) with NO bridge must fail verify
	const roadActionNoBridge = {
		action: rf.STACK_BUILD_ROAD,
		historyEntry: [rf.STACK_BUILD_ROAD, 0, [0], [2]],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(roadActionNoBridge), 4, "road verify returns 4 (no city bridge)")

	// The road is not even offered before the bridge
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(!store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD), "standalone road not offered without a bridge")

	// Build a standalone bridge on the city's side 1 (1 stone)
	map.addBridgeToMap(0, [2, 8], true)
	assert.equal(store.ALL_RESOURCES.filter((r) => r.type === rf.RES_STONE && r.location[0] !== rf.LOCATION_OOB).length, 2, "1 stone deducted for the bridge")

	// Now the standalone road is offered towards pasture2
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD), "standalone road offered once the bridge exists")

	// ...and verify now accepts the road
	assert.equal(stack.verifySingleStackAction(roadActionNoBridge), 0, "road verify passes after the bridge")

	// A bridge alone is already a usable crossing, so the wall unlocks without a road
	const edgeToPasture2 = edgeBetween(store, 0, 2)
	assert.equal(map.cityEdgeHasBridge(0, edgeToPasture2), true, "bridge-only side is wall-eligible")
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_WALL), "wall offered after a bridge alone (road optional)")

	// The road still lands on the same edge and keeps the side wall-eligible
	map.addRoadToMap([0, 0], [2, 0], true)
	assert.equal(edgeToPasture2.hasRoad[0], true, "road built to pasture2")
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_WALL), "wall still offered after the road")
})

test("city side joined to a river: a bank bridge alone makes the edge wall-eligible", { skip: skip }, () => {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.soloGame = true
	personal.pov = 0

	store.players.splice(0)
	store.players.push({ name: "A", displayName: "", colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	store.gameflow.turn = 1
	store.gameflow.phase = rf.PHASE_BUILDING_TO
	store.gameflow.turnOrder = [0]
	store.gameflow.fullTurnOrder = [0]

	store.mapData.hexData.splice(0)
	store.mapData.edgeData.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_BUILDINGS.splice(0)
	store.ALL_TRANSPORTERS.splice(0)

	// The river is hex 0 and the city is hex 1, so the edge is stored as [0, 1] with the
	// city second - the order game 37327 has (edge 26<->56, city 56).
	const river = hd.createActualHex([0, 1, -1], 0, rf.PASTURE_RIVER_STRAIGHT)
	river.hexID = 0
	store.mapData.hexData.push(river)
	const city = hd.createActualHex([0, 0, 0], 0, rf.CITY)
	city.hexID = 1
	store.mapData.hexData.push(city)
	map.addNewEdge([0, 1])

	store.ALL_TRANSPORTERS.push({
		id: 0,
		type: rf.DONKEY,
		uniqueID: "00031000000",
		location: [rf.LOCATION_LAND_VERTEX, 1, 0],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	for (let i = 0; i < 4; i++) model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)
	store.context.selectedTransporterIDforTM = 0

	// Build ONE bank's moat bridge and no road at all - the case the old gate rejected:
	// with fewer than two road slots filled it fell through to a branch demanding a
	// CENTRE bridge, which getCityBridgeOptions never offers on a river side. So the wall
	// was never offered from the city (game 37327), only from the far bank.
	const bankBridge = map.getCityBridgeOptions(1).find((o) => o.side === 2)
	map.addBridgeToMap(1, bankBridge.bridgeArr, true)

	const edge = edgeBetween(store, 0, 1)
	assert.equal(edge.edgeHexIDs[1], 1, "the city is edgeHexIDs[1]")
	assert.equal(edge.hasRoad.filter(Boolean).length, 0, "no road crosses the moat yet")
	assert.equal(map.cityEdgeHasBridge(1, edge), true, "the wall is offered from the city")

	// Adding the road keeps the side wall-eligible
	map.addRoadToMap([1, 0], [0, 0], true)
	assert.equal(edge.hasRoad.filter(Boolean).length, 1, "one bank now has its road")
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_WALL), "wall still offered after the road")
})

test("a power line highlights the joining river bank without needing a bridge", { skip: skip }, () => {
	setActivePinia(createPinia())
	const store = useModelStore()
	store.players.splice(0)
	store.players.push({ name: "A", displayName: "", colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	store.gameflow.turn = 1
	store.gameflow.phase = rf.PHASE_BUILDING_TO
	store.gameflow.turnOrder = [0]
	store.gameflow.fullTurnOrder = [0]
	store.mapData.hexData.splice(0)
	store.mapData.edgeData.splice(0)

	const river = hd.createActualHex([0, 0, 0], 0, rf.PASTURE_RIVER_STRAIGHT)
	river.hexID = 0
	store.mapData.hexData.push(river)
	let land = null
	let side = -1
	for (const [dx, dy, dz] of [
		[1, -1, 0],
		[1, 0, -1],
		[0, 1, -1],
		[-1, 1, 0],
		[-1, 0, 1],
		[0, -1, 1],
	]) {
		const candidateSide = hd.getJoiningSide(river.coord, [dx, dy, dz])
		if (river.sideRiverVertexIds[candidateSide] < 0) continue
		land = hd.createActualHex([dx, dy, dz], 0, rf.PASTURE_RIVER_STRAIGHT)
		land.hexID = 1
		store.mapData.hexData.push(land)
		map.addNewEdge([0, 1])
		side = candidateSide
		break
	}
	assert.ok(land, "found a river-side neighbour")
	const edge = store.mapData.edgeData[0]
	assert.equal(edge.hasRiver, true, "the shared edge is crossed by the river")
	assert.deepEqual(edge.hasPowerLine, [false, false], "one lane per bank")
	const cornerSide = edge.edgeHexIDs[0] === 0 ? [0, 1] : [1, 0]
	const cornerNode = river.cornerNodeIds[side][cornerSide[0]]
	assert.ok(cornerNode >= 0, "the bank corner node exists")
	const riverBucket = river.bucketIdsInitial[river.nodeBucketIds[cornerNode]]
	const options = map.allVertexBucketsWithoutPowerLinesAdjacentTo(0, [riverBucket])
	assert.ok(options.some(([hexID]) => hexID === 1), "the joining bank of the neighbouring tile is highlighted")
})

test("power line to/from a city requires the moat bridge", { skip: skip }, () => {
	const { store } = setupCityMap()
	store.gameOptions.useElectricity = true
	model.addResourceToGame_core(rf.RES_IRON, [rf.LOCATION_BUCKET, 0, 0], 0)
	model.addResourceToGame_core(rf.RES_IRON, [rf.LOCATION_BUCKET, 0, 0], 0)

	build.setEligibleItemsToBuild(0, 0)
	assert.ok(!store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_POWER_LINE), "power line NOT offered without a city bridge")

	const plActionNoBridge = {
		action: rf.STACK_BUILD_POWER_LINE,
		historyEntry: [rf.STACK_BUILD_POWER_LINE, 0, [0], [2]],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(plActionNoBridge), 4, "power line verify returns 4 (no city bridge)")

	map.addBridgeToMap(0, [2, 8], true)

	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_POWER_LINE), "power line offered once the bridge exists")
	assert.equal(stack.verifySingleStackAction(plActionNoBridge), 0, "power line verify passes after the bridge")
})

test("combined bridge+road from a river bank into a city highlights the city bridge", { skip: skip }, async () => {
	const { store } = setupCityRiverMap()

	store.ALL_TRANSPORTERS.push({
		id: 1,
		type: rf.DONKEY,
		uniqueID: "00031000001",
		location: [rf.LOCATION_LAND_VERTEX, 1, 0],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	for (let i = 0; i < 2; i++) model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)
	store.context.selectedTransporterIDforTM = 1

	let script = compileScript(
		parse(readFileSync(new URL("../src/components/Utils/BuildingInfo.vue", import.meta.url), "utf8")).descriptor,
		{ id: "building-info-test" }
	).content
	script = script
		.replace(/from "(\.[^"]+)"/g, (_, spec) => {
			const url = new URL(spec.endsWith(".js") ? spec : spec + ".js", new URL("../src/components/Utils/", import.meta.url))
			return `from ${JSON.stringify(url.href)}`
		})
		.replace('from "vue"', `from ${JSON.stringify(import.meta.resolve("vue"))}`)
	const BuildingInfo = (await import("data:text/javascript;base64," + Buffer.from(script).toString("base64"))).default
	const { reactive } = await import("vue")
	const state = BuildingInfo.setup(reactive({ bldgNum: rf.BLDG_PSEUDO_ROAD_BRIDGE, highlightWholeBuilding: true }), { expose() {}, emit() {} })

	const alerts = []
	const originalAlert = globalThis.alert
	globalThis.alert = (message) => alerts.push(message)
	try {
		state.clickedNewBuilding(rf.BLDG_PSEUDO_ROAD_BRIDGE)
	} finally {
		globalThis.alert = originalAlert
	}
	assert.deepEqual(alerts, [], "no 'No city moat bridge available' alert")
	assert.equal(store.context.action, rf.ACT_BUILD_ROAD_BRIDGE_SELECT, "bridge+road selection starts")
	assert.equal(store.context.eligibleBridgesToBuild.length, 1, "the aligned river-bank moat bridge is highlighted")
})

test("bridge-only to a city can be built from a neighbouring hex", { skip: skip }, () => {
	const { store } = setupCityMap()

	// Donkey on pasture1 facing the city, with 1 stone
	store.ALL_TRANSPORTERS.push({
		id: 1,
		type: rf.DONKEY,
		uniqueID: "00031000001",
		location: [rf.LOCATION_LAND_VERTEX, 1, 3],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)

	build.setEligibleItemsToBuild(0, 1)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_BRIDGE), "bridge offered from the neighbour")

	// Build the city's moat bridge from the neighbour side (1 stone)
	map.addBridgeToMap(0, [3, 9], true)
	const cityHex = store.mapData.hexData[0]
	assert.ok(arrEq(cityHex.builtBridges, [3, 9]), "the moat bridge was built on the city from the neighbour")

	// ...and replay verification accepts a bridge built from the neighbouring hex
	const bridgeAction = {
		action: rf.STACK_BUILD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_BRIDGE, 1, 0, 2],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(bridgeAction), 3, "rebuilding the same bridge is rejected")
})

test("combined bridge+road from a neighbouring hex still works (regression)", { skip: skip }, () => {
	const { store } = setupCityMap()

	store.ALL_TRANSPORTERS.push({
		id: 1,
		type: rf.DONKEY,
		uniqueID: "00031000001",
		location: [rf.LOCATION_LAND_VERTEX, 1, 3],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)
	model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)

	build.setEligibleItemsToBuild(0, 1)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD_BRIDGE), "bridge+road offered from the neighbour")

	store.context.selectedTransporterIDforTM = 1
	map.addRoadBridgeToMap(0, [3, 9])
	const cityHex = store.mapData.hexData[0]
	assert.ok(arrEq(cityHex.builtBridges, [3, 9]), "bridge built from the neighbour side too")
})

test("after a standalone bridge to a city, only the plain road is offered, not bridge+road again", { skip: skip }, () => {
	const { store } = setupCityMap()

	store.ALL_TRANSPORTERS.push({
		id: 1,
		type: rf.DONKEY,
		uniqueID: "00031000001",
		location: [rf.LOCATION_LAND_VERTEX, 1, 3],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	for (let i = 0; i < 3; i++) model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)
	store.context.selectedTransporterIDforTM = 1

	map.addBridgeToMap(0, [3, 9], true)
	assert.ok(arrEq(store.mapData.hexData[0].builtBridges, [3, 9]), "standalone moat bridge built")

	build.setEligibleItemsToBuild(0, 1)
	const options = store.context.eligibleBuildingsToBuild
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD_BRIDGE), "bridge+road not offered over an existing bridge")
	assert.ok(options.includes(rf.BLDG_PSEUDO_ROAD), "plain road still offered")
	assert.deepEqual(map.getEligibleCityNeighbourBridges(1), [], "no bridge+road target left")

	// A stale click must not double-charge or add the bridge twice
	const stonesAfterBridge = store.ALL_RESOURCES.filter((r) => r.type === rf.RES_STONE && r.location[0] !== rf.LOCATION_OOB).length
	map.addRoadBridgeToMap(0, [3, 9])
	assert.equal(store.mapData.hexData[0].builtBridges.length, 1, "bridge not duplicated")
	assert.equal(edgeBetween(store, 0, 1).hasRoad[0], false, "stale click builds no road")
	assert.equal(store.ALL_RESOURCES.filter((r) => r.type === rf.RES_STONE && r.location[0] !== rf.LOCATION_OOB).length, stonesAfterBridge, "no extra stone spent")
})

test("on a city: after the bridge+road a land transporter can move out onto the neighbour", { skip: skip }, () => {
	const { store } = setupCityMap()

	map.addRoadBridgeToMap(0, [3, 9])

	const g = graph.createCompleteGraph(store.mapData.hexData, store.mapData.edgeData, 0)
	const donkey = rf.getTransporterStats(rf.DONKEY)
	const result = graph.pathfind(g, [rf.LOCATION_LAND_VERTEX, 0, 0], donkey.validMove, 2)
	const reachedPasture1 = result.locations.some((l) => l[0] === rf.LOCATION_LAND_VERTEX && l[1] === 1)
	assert.ok(reachedPasture1, "the neighbour hex is reachable from the city centre after the bridge+road")
})

test("on a city: a bridge with no road still lets a donkey cross the moat", { skip: skip }, () => {
	const { store } = setupCityMap()

	// Pasture1 faces the city over its side 5, whose side node is vertex 6
	const start = [rf.LOCATION_LAND_VERTEX, 1, 6]
	function reachCity(transporterType, maxMoves) {
		const stats = rf.getTransporterStats(transporterType)
		const g = graph.createCompleteGraph(store.mapData.hexData, store.mapData.edgeData, 0)
		return graph.pathfind(g, start, stats.validMove, maxMoves).locations.some((l) => l[0] === rf.LOCATION_LAND_VERTEX && l[1] === 0)
	}

	assert.equal(reachCity(rf.DONKEY, 2), false, "no bridge yet: the donkey cannot cross the moat")

	// Standalone bridge on city side 2 (1 stone) - still no road across it
	map.addBridgeToMap(0, [3, 9], true)
	assert.equal(edgeBetween(store, 0, 1).hasRoad[0], false, "the bridge was built with no road")

	assert.equal(reachCity(rf.DONKEY, 2), true, "bridge alone: the donkey can move onto the city")
	assert.equal(reachCity(rf.WAGON, 3), false, "a wagon still needs a road to enter the city")
})

// City + pasture (side 2) + sea (side 5): no bridge or road may exit into the sea
function setupCitySeaMap() {
	const { store } = setupCityMap()
	const sea = hd.createActualHex([0, -1, 1], 0, rf.SEA_1)
	sea.hexID = 3
	store.mapData.hexData.push(sea)
	map.addNewEdge([0, 3])
	hd.setNeighbours()
	return { store }
}

test("city cannot bridge or road into a sea hex", { skip: skip }, () => {
	const { store } = setupCitySeaMap()

	const options = map.getEligibleCityExitBridges(0)
	assert.equal(options.length, 2, "only the two land sides offer a bridge+road")
	assert.ok(options.every((o) => o.citySide !== 5), "the sea side offers nothing")

	// Sea side: also no standalone road (terrain gate) and no city bridge gate bypass
	const roadTargets = map.allLandVertexBucketsWithoutRoadsAdjacentTo(0, [0])
	assert.ok(roadTargets.every((t) => t[0] !== 3), "no road target on the sea hex")

	// And a transporter at sea cannot build a city bridge either
	store.ALL_TRANSPORTERS.push({
		id: 1,
		type: rf.ROWBOAT,
		uniqueID: "00034000001",
		location: [rf.LOCATION_SEA_VERTEX, 3, 7],
		remainingMoves: 4,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 3, 0], 0)
	assert.deepEqual(map.getCityBridgesBuildableFrom(3, [0]), [], "a boat at sea cannot build a city moat bridge")
	assert.deepEqual(map.getEligibleCityNeighbourBridges(3), [], "a boat at sea cannot start a bridge+road into the city")
})

test("city on the shore cannot build a wall to sea; a sea transporter can pay +2 stone", { skip: skip }, () => {
	const { store } = setupCitySeaMap()
	const edge = edgeBetween(store, 0, 3)

	build.setEligibleItemsToBuild(0, 0)
	assert.ok(!store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_WALL), "city shore cannot offer a wall")

	const cityWallAction = {
		action: rf.STACK_BUILD_WALL,
		historyEntry: [rf.STACK_BUILD_WALL, 0, 0, 3, 1],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(cityWallAction), 7, "verify rejects a wall from the city towards sea")

	// A sea transporter on the sea can build the same wall for wall level + 2 stone.
	store.ALL_TRANSPORTERS.push({
		id: 1,
		type: rf.ROWBOAT,
		uniqueID: "00034000001",
		location: [rf.LOCATION_SEA_VERTEX, 3, 7],
		remainingMoves: 4,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	for (let i = 0; i < 3; i++) model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 3, 0], 0)
	store.context.selectedTransporterIDforTM = 1

	build.setEligibleItemsToBuild(0, 1)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_WALL), "sea transporter can build the wall")

	const seaWallAction = {
		action: rf.STACK_BUILD_WALL,
		historyEntry: [rf.STACK_BUILD_WALL, 1, 3, 0, 1],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(seaWallAction), 0, "sea transporter wall verify passes")

	map.addWallToMap(3, 0, 0, true)
	assert.equal(edge.wall[0], 1, "wall built from the sea")
	assert.equal(
		store.ALL_RESOURCES.filter((r) => r.type === rf.RES_STONE && r.location[0] !== rf.LOCATION_OOB).length,
		3,
		"3 stone deducted (1 wall + 2 for building from sea); city stone untouched"
	)
})

// City + city: one shared land edge. Each city needs its own centre moat bridge
// (city 1 bridge "out", city 2 bridge "in"); both must be built together with
// Double Bridge (or Double Bridge & Road) - there are no half bridges.
function setupTwoCityMap(stones = 3) {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.soloGame = true
	personal.pov = 0

	store.players.splice(0)
	store.players.push({ name: "A", displayName: "", colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	store.gameflow.turn = 1
	store.gameflow.phase = rf.PHASE_BUILDING_TO
	store.gameflow.turnOrder = [0]
	store.gameflow.fullTurnOrder = [0]

	store.mapData.hexData.splice(0)
	store.mapData.edgeData.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_BUILDINGS.splice(0)
	store.ALL_TRANSPORTERS.splice(0)

	const cityA = hd.createActualHex([0, 0, 0], 0, rf.CITY)
	cityA.hexID = 0
	store.mapData.hexData.push(cityA)
	const cityB = hd.createActualHex([0, 1, -1], 0, rf.CITY)
	cityB.hexID = 1
	store.mapData.hexData.push(cityB)
	map.addNewEdge([0, 1])

	store.ALL_TRANSPORTERS.push({
		id: 0,
		type: rf.DONKEY,
		uniqueID: "00031000000",
		location: [rf.LOCATION_LAND_VERTEX, 0, 0],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	for (let i = 0; i < stones; i++) model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 0, 0], 0)
	store.context.selectedTransporterIDforTM = 0
	return { store }
}

test("city-city edge is a single land side bridged only by Double Bridge", { skip: skip }, () => {
	const { store } = setupTwoCityMap()

	const edge = edgeBetween(store, 0, 1)
	assert.equal(edge.hasRoad.length, 1, "one road slot, not two river banks")
	assert.equal(edge.hasRiver, false, "city-city is not a river edge")
	assert.deepEqual(map.getCityBridgeOptions(0), [], "no single half bridge offered to city A")
	assert.deepEqual(map.getCityBridgeOptions(1), [], "no single half bridge offered to city B")
	assert.equal(map.getEligibleCityDoubleBridges(0).length, 1, "Double Bridge is offered")
	assert.equal(map.getEligibleCityDoubleBridges(1).length, 1, "Double Bridge is offered from city B too")

	assert.deepEqual(map.getEligibleCityExitBridges(0), [], "no Road & Bridge between cities")
	assert.deepEqual(map.getEligibleCityExitBridges(1), [], "no Road & Bridge from city B either")
})

test("city-city offers no single half bridges", { skip: skip }, () => {
	const { store } = setupTwoCityMap(3)

	build.setEligibleItemsToBuild(0, 0)
	const options = store.context.eligibleBuildingsToBuild
	assert.ok(!options.includes(rf.BLDG_PSEUDO_BRIDGE), "single Bridge not offered")
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD_BRIDGE), "Road & Bridge not offered")
	assert.ok(options.includes(rf.BLDG_PSEUDO_DOUBLE_BRIDGE), "Double Bridge offered")
	assert.deepEqual(map.getCityBridgesBuildableFrom(0, [0]), [], "no single bridge buildable from city A")
	assert.deepEqual(map.getCityBridgesBuildableFrom(1, [0]), [], "no single bridge buildable from city B")
	assert.deepEqual(map.getEligibleCityNeighbourBridges(0), [], "no Road & Bridge from city A")
	assert.deepEqual(map.getEligibleCityNeighbourBridges(1), [], "no Road & Bridge from city B")

	map.addBridgeToMap(0, [3, 9], true)
	assert.equal(store.mapData.hexData[0].builtBridges.length, 0, "direct single bridge refused")
	assert.equal(store.ALL_RESOURCES.filter((r) => r.type === rf.RES_STONE && r.location[0] !== rf.LOCATION_OOB).length, 3, "no stone spent on the refused half bridge")

	const bridgeIdxA = store.mapData.hexData[0].bridges.findIndex((b) => arrEq([b], [3, 9]))
	const singleBridgeAction = {
		action: rf.STACK_BUILD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_BRIDGE, 0, 0, bridgeIdxA],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(singleBridgeAction), 6, "verify rejects a lone city-city half bridge")
})

test("Road & Bridge on city-city is not offered, and fails verify, while neither bridge is built", { skip: skip }, () => {
	const { store } = setupTwoCityMap(3)

	build.setEligibleItemsToBuild(0, 0)
	const options = store.context.eligibleBuildingsToBuild
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD_BRIDGE), "Road & Bridge not offered")
	assert.ok(options.includes(rf.BLDG_PSEUDO_DOUBLE_BRIDGE), "Double Bridge offered")
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD), "standalone road not offered before bridges")

	// A road over only one of the two bridges is rejected
	const roadBridgeAction = {
		action: rf.STACK_BUILD_ROAD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_ROAD_BRIDGE, 0, 0, [3, 9], [...stack.compressLocation([rf.LOCATION_BUCKET, 0, 0])], [...stack.compressLocation([rf.LOCATION_BUCKET, 1, 0])]],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(roadBridgeAction), 4, "verify rejects Road & Bridge between cities")

	// A bank bridge is not a city-city bridge; verify rejects it rather than letting it slip past getOtherCityBridge
	const bankBridgeAction = {
		action: rf.STACK_BUILD_ROAD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_ROAD_BRIDGE, 0, 0, [3, map.cityBankNodesForSide(store.mapData.hexData[0], 2)[0]], [...stack.compressLocation([rf.LOCATION_BUCKET, 0, 0])], [...stack.compressLocation([rf.LOCATION_BUCKET, 1, 0])]],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(bankBridgeAction), 4, "verify rejects a bank bridge on a city-city edge")
})

test("Double Bridge builds both city-city centre bridges together for 2 stone, without road", { skip: skip }, () => {
	const { store } = setupTwoCityMap(3)

	const doubleOptions = map.getEligibleCityDoubleBridges(0)
	assert.equal(doubleOptions.length, 1, "one city-city edge available")
	assert.deepEqual(doubleOptions[0].bridgeArr, [3, 9], "city A centre bridge")
	assert.equal(doubleOptions[0].otherCityHexID, 1, "paired with city B")
	assert.deepEqual(doubleOptions[0].otherBridgeArr, [6, 12], "city B centre bridge")

	map.addDoubleBridgeToMap(0, [3, 9])
	const cityA = store.mapData.hexData[0]
	const cityB = store.mapData.hexData[1]
	const edge = edgeBetween(store, 0, 1)
	assert.ok(arrEq(cityA.builtBridges, [3, 9]), "city A centre bridge built")
	assert.ok(arrEq(cityB.builtBridges, [6, 12]), "city B centre bridge built")
	assert.equal(edge.hasRoad[0], false, "Double Bridge does not build the road")
	assert.equal(store.ALL_RESOURCES.filter((r) => r.type === rf.RES_STONE && r.location[0] !== rf.LOCATION_OOB).length, 1, "2 stone deducted")
	assert.equal(store.actionStack.filter((e) => e.action === rf.STACK_BUILD_BRIDGE).length, 2, "both bridge actions recorded")

	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD), "road offered after both bridges exist")
})

test("Double Bridge & Road builds both city-city bridges and the road for 3 stone, and replays", { skip: skip }, () => {
	const { store } = setupTwoCityMap(2)
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(!store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_DOUBLE_BRIDGE_ROAD), "not offered with only 2 stone")

	const { store: store3 } = setupTwoCityMap(3)
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store3.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_DOUBLE_BRIDGE_ROAD), "offered with 3 stone")

	// Clicked from the neighbouring city's bridge: the road still starts on the transporter's city
	map.addDoubleBridgeRoadToMap(1, [6, 12])
	assert.ok(arrEq(store3.mapData.hexData[0].builtBridges, [3, 9]), "city A bridge built")
	assert.ok(arrEq(store3.mapData.hexData[1].builtBridges, [6, 12]), "city B bridge built")
	assert.equal(edgeBetween(store3, 0, 1).hasRoad[0], true, "road built")
	assert.equal(store3.ALL_RESOURCES.filter((r) => r.type === rf.RES_STONE && r.location[0] !== rf.LOCATION_OOB).length, 0, "3 stone deducted")
	assert.deepEqual(store3.actionStack.map((e) => e.action), [rf.STACK_BUILD_BRIDGE, rf.STACK_BUILD_BRIDGE, rf.STACK_BUILD_ROAD], "recorded as two bridges and a road")

	// The saved stack replays from the start of the turn
	const saved = JSON.parse(JSON.stringify(store3.actionStack))
	setupTwoCityMap(3)
	assert.equal(stack.verifyAndPerformStack(saved, true).verified, true, "stack verifies")
	assert.equal(edgeBetween(useModelStore(), 0, 1).hasRoad[0], true, "road rebuilt on replay")
})

test("Double Bridge also works when clicked from the neighbouring city's bridge", { skip: skip }, () => {
	const { store } = setupTwoCityMap(2)
	map.addDoubleBridgeToMap(1, [6, 12])
	const cityA = store.mapData.hexData[0]
	const cityB = store.mapData.hexData[1]
	assert.ok(arrEq(cityA.builtBridges, [3, 9]), "city A bridge built")
	assert.ok(arrEq(cityB.builtBridges, [6, 12]), "city B bridge built")
})

test("Double Bridge unlocks city-city walls; no half bridge can be built", { skip: skip }, () => {
	const { store } = setupTwoCityMap(4)
	const edge = edgeBetween(store, 0, 1)

	build.setEligibleItemsToBuild(0, 0)
	assert.ok(!store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_WALL), "wall not offered before both bridges exist")
	assert.equal(map.cityEdgeHasBridge(0, edge), false, "city A side has no bridge yet")

	map.addDoubleBridgeToMap(0, [3, 9])
	assert.equal(map.cityEdgeHasBridge(0, edge), true, "city A side is wall-eligible")
	assert.equal(map.cityEdgeHasBridge(1, edge), true, "city B side is wall-eligible")
	assert.equal(edge.hasRoad[0], false, "Double Bridge does not build the road")

	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_WALL), "wall offered from the bridged city")
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD), "road offered once both bridges exist")
	assert.deepEqual(map.allLandVertexBucketsWithoutRoadsAdjacentTo(0, [0]), [[1, [0]]], "single road target: the other city")

	map.addRoadToMap([0, 0], [1, 0], true)
	assert.equal(edge.hasRoad[0], true, "road built on the single city-city edge")
})

// Games from before Dec 2026 treated the neighbouring moat as a river and saved bank
// bridges on city-city sides; loading replays them through addBridgeToMap_core
function setupLegacyTwoCityMap() {
	const { store } = setupTwoCityMap(1)
	const [cityA, cityB] = store.mapData.hexData
	map.addBridgeToMap_core(0, -1, [3, map.cityBankNodesForSide(cityA, 2)[0]], false)
	for (const bankNode of map.cityBankNodesForSide(cityB, 5)) map.addBridgeToMap_core(1, -1, [6, bankNode], false)
	return { store }
}

test("pre-Dec-2026 games: bank bridges on a city-city edge load as the centre bridges", { skip: skip }, () => {
	const { store } = setupLegacyTwoCityMap()
	assert.deepEqual(store.mapData.hexData[0].builtBridges, [[3, 9]], "city A bank bridge loads as its centre bridge")
	assert.deepEqual(store.mapData.hexData[1].builtBridges, [[6, 12]], "city B's two bank bridges load as one centre bridge")

	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD), "road offered")

	map.addRoadToMap([0, 0], [1, 0], true)
	const g = graph.createCompleteGraph(store.mapData.hexData, store.mapData.edgeData, 0)
	const wagon = rf.getTransporterStats(rf.WAGON)
	const reached = graph.pathfind(g, [rf.LOCATION_LAND_VERTEX, 0, 0], wagon.validMove, 3).locations.some((l) => l[0] === rf.LOCATION_LAND_VERTEX && l[1] === 1)
	assert.ok(reached, "a wagon can drive from city A to city B on the road")

	const saved = JSON.parse(JSON.stringify(store.actionStack))
	setupLegacyTwoCityMap()
	assert.equal(stack.verifyAndPerformStack(saved, true).verified, true, "the road verifies on replay")
})

// City + straight river (side 2; the river's side-5 exit faces the city):
// that side must offer two bridge+road options, one per bank
function setupCityRiverMap() {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.soloGame = true
	personal.pov = 0

	store.players.splice(0)
	store.players.push({ name: "A", displayName: "", colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	store.gameflow.turn = 1
	store.gameflow.phase = rf.PHASE_BUILDING_TO
	store.gameflow.turnOrder = [0]
	store.gameflow.fullTurnOrder = [0]

	store.mapData.hexData.splice(0)
	store.mapData.edgeData.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_BUILDINGS.splice(0)
	store.ALL_TRANSPORTERS.splice(0)

	const city = hd.createActualHex([0, 0, 0], 0, rf.CITY)
	city.hexID = 0
	store.mapData.hexData.push(city)
	const river = hd.createActualHex([0, 1, -1], 0, rf.PASTURE_RIVER_STRAIGHT)
	river.hexID = 1
	store.mapData.hexData.push(river)

	map.addNewEdge([0, 1])

	store.ALL_TRANSPORTERS.push({
		id: 0,
		type: rf.DONKEY,
		uniqueID: "00031000000",
		location: [rf.LOCATION_LAND_VERTEX, 0, 0],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	for (let i = 0; i < 4; i++) model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 0, 0], 0)

	store.context.selectedTransporterIDforTM = 0
	return { store }
}

test("city side joined to a river side offers two bank bridges, not the centre bridge", { skip: skip }, () => {
	setupCityRiverMap()

	// City side 2: bank bridges [3,17] (25%) and [3,18] (75%); centre bridge [3,9]
	const bridgeOptions = map.getCityBridgeOptions(0)
	assert.deepEqual(bridgeOptions.map((o) => o.bridgeArr), [
		[3, 17],
		[3, 18],
	], "two bank bridges offered on the river side, no centre bridge")
	assert.equal(bridgeOptions.some((o) => util_arraysEqualSame(o.bridgeArr, [3, 9])), false, "centre bridge NOT offered on the river side")

	const options = map.getEligibleCityExitBridges(0)
	assert.equal(options.length, 2, "two bridge+road options, one per river bank")
	assert.deepEqual(options.map((o) => o.bankIdx).sort(), [0, 1], "one option per bank")
	assert.deepEqual(options.map((o) => o.toBucketId).sort(), [0, 1], "targets are the two river banks")
})

test("bridge+road to a river bank: road lands on the chosen bank only", { skip: skip }, () => {
	const { store } = setupCityRiverMap()

	const options = map.getEligibleCityExitBridges(0)
	const optionA = options.find((o) => o.toBucketId === 0)
	map.addRoadBridgeToMap(0, optionA.bridgeArr)

	const cityHex = store.mapData.hexData[0]
	assert.ok(arrEq(cityHex.builtBridges, [3, 17]), "the bank-A moat bridge was built")
	const edge = edgeBetween(store, 0, 1)
	assert.equal(edge.hasRoad.length, 2, "the city-river edge has two road slots")
	assert.equal(edge.hasRoad[optionA.bankIdx], true, "the chosen bank has its road")
	assert.equal(edge.hasRoad[1 - optionA.bankIdx], false, "the other bank does not")

	// Movement: the donkey reaches the chosen bank (bucket 0), not the other (bucket 1)
	const g = graph.createCompleteGraph(store.mapData.hexData, store.mapData.edgeData, 0)
	const donkey = rf.getTransporterStats(rf.DONKEY)
	const result = graph.pathfind(g, [rf.LOCATION_LAND_VERTEX, 0, 0], donkey.validMove, 4)
	const riverHex = store.mapData.hexData[1]
	const reachedRiverBuckets = result.locations
		.filter((l, i) => l[0] === rf.LOCATION_LAND_VERTEX && l[1] === 1 && result.cost[i] > 0)
		.map((l) => riverHex.nodeBucketIds[l[2]])
	assert.deepEqual([...new Set(reachedRiverBuckets)].sort(), [0], "only the chosen bank is reachable")
})

test("after one bank's bridge, the other bank still needs its own bridge before a plain road", { skip: skip }, () => {
	const { store } = setupCityRiverMap()

	const options = map.getEligibleCityExitBridges(0)
	const optionA = options.find((o) => o.toBucketId === 0)
	map.addRoadBridgeToMap(0, optionA.bridgeArr)

	// The other bank's bridge+road is still offered (its own bridge)
	const remaining = map.getEligibleCityExitBridges(0).filter((o) => o.citySide === 2)
	assert.equal(remaining.length, 1, "the other bank's bridge+road is still offered")
	assert.deepEqual(remaining[0].toBucketId, 1, "targeting the other bank")

	// ...but a plain road to that bank is not offered until its bridge exists
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(!store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD), "plain road NOT offered without the other bank's bridge")
	const roadTargetsBefore = map.allLandVertexBucketsWithoutRoadsAdjacentTo(0, [0])
	assert.equal(roadTargetsBefore.length, 0, "no road targets before the second bridge")

	// Build the second bank's bridge (1 stone)
	map.addBridgeToMap(0, [3, 18], true)

	// Now the plain road targets the remaining bank
	build.setEligibleItemsToBuild(0, 0)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD), "plain road offered once the second bridge exists")
	const roadTargets = map.allLandVertexBucketsWithoutRoadsAdjacentTo(0, [0])
	assert.equal(roadTargets.length, 1, "one road target remains")
	assert.equal(roadTargets[0][0], 1, "the target is on the river hex")
	assert.equal(roadTargets[0][1][0], 1, "the target bucket is bank B (bucket 1)")

	map.addRoadToMap([0, 0], [1, 1], true)
	const edge = edgeBetween(store, 0, 1)
	assert.equal(edge.hasRoad.every(Boolean), true, "both banks now have roads")

	const g = graph.createCompleteGraph(store.mapData.hexData, store.mapData.edgeData, 0)
	const donkey = rf.getTransporterStats(rf.DONKEY)
	const result = graph.pathfind(g, [rf.LOCATION_LAND_VERTEX, 0, 0], donkey.validMove, 4)
	const riverHex2 = store.mapData.hexData[1]
	const reachedRiverBuckets = result.locations
		.filter((l, i) => l[0] === rf.LOCATION_LAND_VERTEX && l[1] === 1 && result.cost[i] > 0)
		.map((l) => riverHex2.nodeBucketIds[l[2]])
	assert.deepEqual([...new Set(reachedRiverBuckets)].sort(), [0, 1], "both banks are reachable after both roads")
})

test("bridge-only from a river hex bank builds the aligned bank bridge", { skip: skip }, () => {
	const { store } = setupCityRiverMap()

	// Donkey on the river hex's bank A (vertex 0, bucket 0), with stone
	store.ALL_TRANSPORTERS.push({
		id: 1,
		type: rf.DONKEY,
		uniqueID: "00031000001",
		location: [rf.LOCATION_LAND_VERTEX, 1, 0],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)
	model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)

	// Only the bank-A bridge is offered (aligned with the transporter's bank)
	assert.deepEqual(map.getCityBridgesBuildableFrom(1, [0]), [[0, [3, 17]]], "only the bank-A bridge offered from bank A")

	store.context.selectedTransporterIDforTM = 1
	map.addBridgeToMap(0, [3, 17], true)
	const cityHex = store.mapData.hexData[0]
	assert.ok(arrEq(cityHex.builtBridges, [3, 17]), "the bank-A moat bridge was built from the river bank")

	// And the plain road from that bank into the city is now offered and valid
	build.setEligibleItemsToBuild(0, 1)
	assert.ok(store.context.eligibleBuildingsToBuild.includes(rf.BLDG_PSEUDO_ROAD), "plain road offered from the bank")
	const roadTargets = map.allLandVertexBucketsWithoutRoadsAdjacentTo(1, [0])
	assert.equal(roadTargets.length, 1, "one road target (the city)")
	assert.equal(roadTargets[0][0], 0, "target is the city hex")

	const roadAction = {
		action: rf.STACK_BUILD_ROAD,
		historyEntry: [rf.STACK_BUILD_ROAD, 1, [1, 0], [0]],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(roadAction), 0, "road verify passes with the bank bridge built")
})

test("verify rejects a bank bridge built from the wrong bank, and the centre bridge on a river side", { skip: skip }, () => {
	const { store } = setupCityRiverMap()

	// Donkey on bank A (vertex 0, bucket 0)
	store.ALL_TRANSPORTERS.push({
		id: 1,
		type: rf.DONKEY,
		uniqueID: "00031000001",
		location: [rf.LOCATION_LAND_VERTEX, 1, 0],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 1, 0], 0)

	// Bank-B bridge from bank A: wrong bank
	const wrongBankAction = {
		action: rf.STACK_BUILD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_BRIDGE, 1, 0, 11],
		playerIndex: 0,
	}
	// bridges index 11 = [3,18] (side 2 bank B)
	assert.equal(store.mapData.hexData[0].bridges[11][1], 18, "sanity: index 11 is the side-2 bank-B bridge")
	assert.equal(stack.verifySingleStackAction(wrongBankAction), 1, "bank-B bridge from bank A rejected")

	// Centre bridge on the river side: never allowed
	const centreAction = {
		action: rf.STACK_BUILD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_BRIDGE, 1, 0, 2],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(centreAction), 5, "centre bridge on a river side rejected")

	// Bank-A bridge from bank A: allowed
	const rightBankAction = {
		action: rf.STACK_BUILD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_BRIDGE, 1, 0, 10],
		playerIndex: 0,
	}
	assert.equal(store.mapData.hexData[0].bridges[10][1], 17, "sanity: index 10 is the side-2 bank-A bridge")
	assert.equal(stack.verifySingleStackAction(rightBankAction), 0, "bank-A bridge from bank A allowed")
})

test("city cannot build a standalone bridge on the sea side", { skip: skip }, () => {
	setupCitySeaMap()

	// City side 5 faces the sea (bridge index 5 = [6,12]); side 2 faces pasture1
	const bridgeActionSea = {
		action: rf.STACK_BUILD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_BRIDGE, 0, 0, 5],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(bridgeActionSea), 5, "sea-side moat bridge rejected by verify")

	const bridgeActionLand = {
		action: rf.STACK_BUILD_BRIDGE,
		historyEntry: [rf.STACK_BUILD_BRIDGE, 0, 0, 2],
		playerIndex: 0,
	}
	assert.equal(stack.verifySingleStackAction(bridgeActionLand), 0, "land-side moat bridge still allowed")
})

test("city with only sea neighbours offers no bridge options at all", { skip: skip }, () => {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.soloGame = true
	personal.pov = 0
	store.players.splice(0)
	store.players.push({ name: "A", displayName: "", colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	store.gameflow.turn = 1
	store.gameflow.phase = rf.PHASE_BUILDING_TO
	store.gameflow.turnOrder = [0]
	store.gameflow.fullTurnOrder = [0]
	store.mapData.hexData.splice(0)
	store.mapData.edgeData.splice(0)
	store.ALL_RESOURCES.splice(0)
	store.ALL_BUILDINGS.splice(0)
	store.ALL_TRANSPORTERS.splice(0)
	const city = hd.createActualHex([0, 0, 0], 0, rf.CITY)
	city.hexID = 0
	store.mapData.hexData.push(city)
	const sea = hd.createActualHex([0, 1, -1], 0, rf.SEA_1)
	sea.hexID = 1
	store.mapData.hexData.push(sea)
	map.addNewEdge([0, 1])
	store.ALL_TRANSPORTERS.push({
		id: 0,
		type: rf.DONKEY,
		uniqueID: "00031000000",
		location: [rf.LOCATION_LAND_VERTEX, 0, 0],
		remainingMoves: 2,
		ownerIndex: 0,
		movedThisTurn: false,
		justPickedUpFromLocation: [],
	})
	model.addResourceToGame_core(rf.RES_STONE, [rf.LOCATION_BUCKET, 0, 0], 0)
	store.context.selectedTransporterIDforTM = 0

	build.setEligibleItemsToBuild(0, 0)
	const options = store.context.eligibleBuildingsToBuild
	assert.ok(!options.includes(rf.BLDG_PSEUDO_BRIDGE), "no bridge offered (only sea neighbour)")
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD_BRIDGE), "no bridge+road offered (only sea neighbour)")
	assert.ok(!options.includes(rf.BLDG_PSEUDO_ROAD), "no road offered (only sea neighbour)")
})

function arrEq(haystackEntry, needle) {
	return haystackEntry.some((item) => JSON.stringify(item) === JSON.stringify(needle))
}
function util_arraysEqualSame(a, b) {
	return JSON.stringify(a) === JSON.stringify(b)
}
function edgeBetween(store, hexA, hexB) {
	return store.mapData.edgeData.find((e) => e.edgeHexIDs.length === 2 && e.edgeHexIDs.includes(hexA) && e.edgeHexIDs.includes(hexB))
}
