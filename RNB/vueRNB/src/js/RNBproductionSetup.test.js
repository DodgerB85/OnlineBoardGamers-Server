// Run with: npm test
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "vitest"
import { runInNewContext } from "node:vm"

function fixture() {
	const root = import.meta.dirname
	const produceSource = readFileSync(join(root, "RNBproduce.js"), "utf8")
	const setupSource = readFileSync(join(root, "RNBproductionSetup.js"), "utf8")
	const extract = (source, name) => source.match(new RegExp("(function " + name + "\\([\\s\\S]*?\\n\\})"))[1]
	const rf = {
		BLDG_MINE: 58, RES_GOLD: 8, RES_IRON: 7, RES_PSEUDO_MINE: 28, RES_UPPER_LIMIT: 29,
		PRE_PHASE_OFFSET: 100, STACK_PRODUCTION_SETUP: 36, HIST_NEW_TURN: 0,
		PHASE_PRODUCTION_SETUP_TO: 17, HIST_STACK_ACTIONS: 3, HIST_PRE_PRODUCTION_MINES: 32,
	}
	const mine = { id: 0, type: rf.BLDG_MINE, location: [7, 15, 0] }
	const plant = { id: 1, location: [7, 13, 0] }
	const store = { gameOptions: { useElectricity: true }, gameflow: { turn: 2 }, context: {}, history: [[rf.HIST_NEW_TURN, -1, 0, [1]], [rf.HIST_NEW_TURN, -1, 0, [2]]] }
	const outputs = []
	const rolls = []
	const model = {
		getBuildingByID: (id) => id === mine.id ? mine : plant,
		getBuildingStatsFromBuildingID: () => ({ outputRes: [rf.RES_IRON] }),
		isPrimaryProducer: (building) => building === mine,
		getAllInGameBuildings: () => [mine, plant],
		getTransporterByID: () => ({ id: 3 }),
		addResourceToGame_core: (type) => outputs.push(type),
		addHistory: (...entry) => store.history.push(entry),
	}
	const { draw, applySetup, playSetup, finishSetup, pendingGoods } = runInNewContext([
		extract(produceSource, "addBuildingOutputResourcesToGame_core"),
		...["getDecisionsForPlayer", "addExtraMineOutput", "pendingSetupMineDraws", "getPendingSetupMineGoods", "resolveSetupMineOutputs", "applyProductionSetup", "performSetupStackAction"].map((name) => extract(setupSource, name)),
		"({draw: addBuildingOutputResourcesToGame_core, applySetup: applyProductionSetup, playSetup: performSetupStackAction, finishSetup: resolveSetupMineOutputs, pendingGoods: getPendingSetupMineGoods})",
	].join("\n"), {
		rf, model, useModelStore: () => store, usePersonalStore: () => ({}),
		Math: { random: () => { rolls.push(0.1); return 0.1 } },
		electricity: {
			getLocationPowerNodeKey: (location) => `${location[1]}:${location[2] ?? 0}`,
			isLocationPowered: (location) => store.context.poweredHexIDs.includes(location[1]),
			firePowerPlantFromTransporter: () => { store.context.poweredHexIDs = [15]; return [1, [13], 4] },
		},
		stack: { getBldgIDtoUse: (b) => b.id, getTransIDtoUse: (t) => t.id, compressLocation: (location) => [location[1]], decompressLocation: ([hexID]) => [7, hexID, 0] },
		produce: { addBuildingOutputResourcesToGame_core: (...args) => draw(...args) },
	})
	const reset = (bag, { preview = false, powered = false } = {}) => {
		mine.remainingMineContent = [...bag]
		store.gameflow.phase = preview ? 103 : 17
		store.context.poweredBucketKeys = powered ? ["15:0"] : []
		store.context.poweredHexIDs = powered ? [15] : []
		store.history.splice(2)
		outputs.length = 0
		rolls.length = 0
	}
	return {
		rf, mine, outputs, rolls, reset, draw, playSetup, pendingGoods, store,
		finishSetup: () => finishSetup(),
		recordChoice: (action) => model.addHistory(rf.HIST_STACK_ACTIONS, 0, 0, [rf.PHASE_PRODUCTION_SETUP_TO, action]),
		choosePower: () => applySetup(0, [], [{ bldgID: plant.id, transporterID: 3 }]),
		finish: (action) => {
			model.addHistory(rf.HIST_STACK_ACTIONS, 0, 0, [rf.PHASE_PRODUCTION_SETUP_TO, action])
			finishSetup()
			return store.history.at(-1)[3]
		},
	}
}

test("live setup leaves the extra ore in the bag until the fuel choice is committed", () => {
	const { rf, mine, outputs, rolls, reset, choosePower, playSetup, finish, pendingGoods, recordChoice } = fixture()
	reset([1, 1])
	const action = choosePower()
	recordChoice(action)
	assert.equal(action[4][0][3], -1)
	assert.equal(pendingGoods().length, 1)
	assert.equal(pendingGoods()[0].type, rf.RES_PSEUDO_MINE)
	assert.deepEqual(pendingGoods()[0].location, mine.location)
	assert.deepEqual(outputs, [])
	assert.deepEqual(mine.remainingMineContent, [1, 1])
	assert.equal(rolls.length, 0)

	reset([1, 1])
	assert.equal(pendingGoods().length, 0)
	playSetup(action, 0, {}, true)
	assert.deepEqual(outputs, [])
	assert.equal(rolls.length, 0)

	reset([1, 1])
	playSetup(action, 0, {})
	assert.deepEqual(outputs, [])
	const draws = finish(action)
	assert.deepEqual(outputs, [rf.RES_GOLD])
	assert.equal(rolls.length, 1)
	assert.equal(draws[0][2], rf.RES_GOLD)

	reset([1, 1])
	playSetup(action, 0)
	assert.deepEqual(outputs, [])
	assert.equal(rolls.length, 0)
})

test("setup mine draw still resolves when mine entries from before setup exist", () => {
	const { rf, mine, outputs, reset, choosePower, playSetup, finish, finishSetup, store } = fixture()
	reset([1, 1])
	store.history.splice(
		0,
		store.history.length,
		[rf.HIST_NEW_TURN, -1, 0, [1]],
		[rf.HIST_PRE_PRODUCTION_MINES, -1, 0, [[0, [15]]]],
		[rf.HIST_NEW_TURN, -1, 0, [2]],
		[rf.HIST_PRE_PRODUCTION_MINES, -1, 0, [[0, [15]]]]
	)
	const action = choosePower()
	playSetup(action, 0)
	assert.deepEqual(outputs, [])

	const draws = finish(action)
	assert.deepEqual(outputs, [rf.RES_GOLD])
	assert.deepEqual(mine.remainingMineContent, [0, 1])
	assert.equal(draws[0][2], rf.RES_GOLD)

	finishSetup()
	assert.deepEqual(outputs, [rf.RES_GOLD])
})

test("preset production defers the extra mine draw and saves the live result for replay", () => {
	const { rf, mine, outputs, rolls, reset, draw, choosePower, playSetup, finish } = fixture()
	reset([1, 1], { preview: true })
	draw(0, -1, 9, true)
	const action = choosePower()
	assert.deepEqual(outputs, [rf.RES_PSEUDO_MINE, rf.RES_PSEUDO_MINE])
	assert.equal(rolls.length, 0)
	assert.equal(action[4][0][3], -1)
	reset([1, 1], { preview: true })
	draw(0, -1, 9, true)
	playSetup(action, 0, { knownFinalHistoryidx: 0 })
	assert.equal(action[4][0][3], -1)
	assert.equal(rolls.length, 0)

	reset([1, 1])
	draw(0)
	playSetup(action, 0, {})
	const draws = finish(action)
	assert.deepEqual(outputs, [rf.RES_GOLD, rf.RES_IRON])
	assert.deepEqual(mine.remainingMineContent, [0, 0])
	assert.equal(rolls.length, 2)
	assert.equal(draws[0][2], rf.RES_IRON)

	reset([0, 1])
	draw(draws[0][0], draws[0][2], 9, false, true)
	assert.deepEqual(outputs, [rf.RES_IRON])
	assert.equal(rolls.length, 0)
})

test("setup mode is active in the production pre-phase when setup choices are pending", () => {
	const source = readFileSync(join(import.meta.dirname, "RNBproductionSetup.js"), "utf8")
	const first = source.indexOf("export function isSetupMode")
	const last = source.indexOf("export function updateSetupHighlights", first)
	const rf = { PRE_PHASE_PRODUCTION: 103, PHASE_PRODUCTION_SETUP_TO: 17 }
	const store = { gameflow: { phase: rf.PRE_PHASE_PRODUCTION, turnOrder: [] }, context: { productionSetupPending: true } }
	const personal = { canPlay: () => true, pov: 0, trainingGame: false, soloGame: false }
	const isSetupMode = runInNewContext(source.slice(first, last).replaceAll("export function", "function") + "isSetupMode", {
		rf,
		useModelStore: () => store,
		usePersonalStore: () => personal,
	})

	assert.equal(isSetupMode(), true, "the pre-phase asks for manager and plant fuel choices")

	store.gameflow.phase = rf.PHASE_PRODUCTION_SETUP_TO
	store.gameflow.turnOrder = [0]
	personal.pov = 1
	assert.equal(isSetupMode(), false, "a player outside the live setup turn order cannot act")
})

test("setup hint and summary only mention the modules that have a choice", () => {
	const source = readFileSync(join(import.meta.dirname, "RNBproductionSetup.js"), "utf8")
	const first = source.indexOf("export function setupSummary")
	const last = source.indexOf("export function clickedSetupTransporter", first)
	let managers = []
	let plants = []
	const store = { gameOptions: { useManagement: true, useElectricity: false } }
	const api = runInNewContext(source.slice(first, last).replaceAll("export function", "function") + "({setupSummary, setupHintKey})", {
		useModelStore: () => store,
		controller: { currentPlayerIndex: () => 0 },
		getManagerChoices: () => managers,
		getPlantChoices: () => plants,
		getDecisionsForPlayer: () => ({ plants: {} }),
		model: { getManagerActivation: () => true },
	})

	managers = [{ hexID: 1 }]
	assert.equal(api.setupHintKey(), "productionSetup.hintManagers")
	assert.deepEqual({ ...api.setupSummary() }, { showPlants: false, showManagers: true, plants: 0, fired: 0, managersOn: 1, managersOff: 0 })

	store.gameOptions.useManagement = false
	store.gameOptions.useElectricity = true
	managers = []
	plants = [{ bldgID: 1 }]
	assert.equal(api.setupHintKey(), "productionSetup.hintElectricity")
	assert.deepEqual({ ...api.setupSummary() }, { showPlants: true, showManagers: false, plants: 1, fired: 0, managersOn: 0, managersOff: 0 })

	// Both modules on: only the player's actual choices are mentioned.
	store.gameOptions.useManagement = true
	managers = []
	assert.equal(api.setupHintKey(), "productionSetup.hintElectricity")
	managers = [{ hexID: 1 }]
	plants = []
	assert.equal(api.setupHintKey(), "productionSetup.hintManagers")
	plants = [{ bldgID: 1 }]
	assert.equal(api.setupHintKey(), "productionSetup.hint")
})

test("old presets redraw in live play and skip mines already powered or empty", () => {
	const { rf, mine, outputs, rolls, reset, playSetup } = fixture()
	const oldPreset = () => [rf.STACK_PRODUCTION_SETUP, [], [[1, 3]], [], [[1, 0, [15], rf.RES_GOLD]]]
	const savedBeforeTurn = { knownFinalHistoryidx: 0 }
	reset([1, 1])
	const preview = oldPreset()
	playSetup(preview, 0, savedBeforeTurn, true)
	assert.deepEqual(outputs, [])
	assert.equal(preview[4][0][3], -1)

	reset([1, 1])
	playSetup(oldPreset(), 0, savedBeforeTurn)
	assert.equal(rolls.length, 1)
	reset([0, 1])
	playSetup(oldPreset(), 0, savedBeforeTurn)
	assert.deepEqual(outputs, [rf.RES_IRON])
	assert.deepEqual(mine.remainingMineContent, [0, 0])

	for (const [bag, options] of [[[1, 1], { powered: true }], [[0, 0], {}]]) {
		reset(bag, options)
		const action = oldPreset()
		playSetup(action, 0, savedBeforeTurn)
		assert.equal(action[4].length, 0)
		assert.deepEqual(outputs, [])
		assert.deepEqual(mine.remainingMineContent, bag)
	}
})
