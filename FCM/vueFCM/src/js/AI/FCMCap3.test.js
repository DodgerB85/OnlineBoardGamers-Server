import { readFileSync } from "node:fs"
import { beforeEach, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

import { applyCap3Turn, cap3Seat } from "./FCMCap3"
import * as IO from "../../backend/FCM_IO"
import * as controller from "../FCMcontroller"
import * as funcs from "../FCMfuncs"
import * as map from "../FCMmap"
import * as model from "../FCMmodel"
import * as rf from "../FCMreference"
import { useModelStore } from "../../stores/FCMstore"
import { usePersonalStore } from "../../stores/FCMpersonal"

vi.mock("../../backend/FCM_IO", () => ({ saveGameNormal: vi.fn(async () => true), isDeepFryVsAI: () => false }))

const startingMap = [14, 2, 16, 0, 13, 1, 15, 0, 9, 2, 17, 0, 1, 3, 7, 0, 0, 3, 8, 0, 12, 2, 10, 3, 18, 1, 4, 3, 11, 1, 5, 2]
const startingOptions = [101, 102, rf.SO_CAP3_AI]

beforeEach(() => {
	setActivePinia(createPinia())
	vi.clearAllMocks()
	globalThis.window = { initData: { startingMap, startingOptions, playerNames: [rf.AI_NAME, "B", "C", "D"] } }
	globalThis.alert = vi.fn()
	if (!globalThis.pako) (0, eval)(readFileSync(new URL("../../../../../Lobby/static/Lobby/common/pakoLib.js", import.meta.url), "utf8"))
	const personal = usePersonalStore()
	personal.pov = 1
	personal.trainingGame = true
	const store = useModelStore()
	store.externalStartingOptions = startingOptions.slice()
	model.setInternalStartingOptions(startingOptions)
	model.setupNewGame()
})

it("recognizes Cap3 only for the opted-in four-seat game and applies a legal opening", async () => {
	const store = useModelStore()
	expect(cap3Seat()).toBe(0)
	window.initData.startingOptions = [101, 102]
	expect(cap3Seat()).toBe(-1)
	window.initData.startingOptions = startingOptions
	usePersonalStore().pov = -1
	await applyCap3Turn({ seat: 0, phase: 0, steps: [{ actions: [163773] }] })
	expect(store.players[0].restaurants[0]).toMatchObject({ index: 3443, rotation: 1 })
	expect(store.gameflow.turnOrder).toEqual([1, 2, 3])
	expect(IO.saveGameNormal).toHaveBeenCalledWith(false, false, false, { cap3Seat: 0 })
})

const ketchup = [...startingOptions, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]

// Every seat of a four-seat practice game follows `choose`, checked by the Vue rules
async function playGame(options, stopRound, choose) {
	window.initData.startingOptions = options
	window.initData.playerNames = [...rf.CAP3_AI_NAMES.slice(0, 3), "D"]
	model.setInternalStartingOptions(options)
	useModelStore().externalStartingOptions = options.slice()
	model.setupNewGame()
	const store = useModelStore()
	usePersonalStore().pov = -1
	const phases = new Set()
	let turns = 0
	while (store.gameflow.phase !== rf.PHASE_GAME_OVER && store.gameflow.turn < stopRound && turns++ < 600) {
		const seat = store.gameflow.turnOrder[0]
		const p = store.players[seat]
		const originalName = p.name
		p.name = rf.CAP3_AI_NAMES[seat % 3]
		controller.startPlayerTurn(false, true)
		const state = funcs.decompressData(funcs.exportFCMmodel(false, false))
		const metadata = {
			starting_map: map.getOriginalTiles(false), starting_options: options.map(String),
			turn: store.gameflow.turn, subphase: store.gameflow.subphase,
			availableEmployees: store.availableEmployees,
			availableMarketingCampaigns: store.availableMarketingCampaigns,
			availableMilestones: store.availableMilestones,
			bankruptPlayers: store.players.flatMap((p, i) => p.bankrupt ? [i] : []),
		}
		const result = choose(JSON.stringify({ state, metadata }))
		const plan = JSON.parse(result)
		phases.add(plan.phase)
		try {
			await applyCap3Turn(plan)
		} catch (error) {
			throw new Error(`Round ${metadata.turn}, seat ${seat}, phase ${plan.phase}, CEO slots ${p.ceoSlots}, milestones ${JSON.stringify(p.milestones)}: ${result}`, { cause: error })
		}
		p.name = originalName
	}
	expect(store.gameflow.phase === rf.PHASE_GAME_OVER || store.gameflow.turn >= stopRound).toBe(true)
	expect(phases.has(rf.PHASE_PAYDAY)).toBe(true)
	expect(phases.has(rf.PHASE_RESTRUCTURING)).toBe(true)
}

// The files the page loads
async function loadEngine() {
	const { default: create } = await import(/* @vite-ignore */ asset("fcm_rollout.mjs").href)
	return create({ wasmBinary: readFileSync(asset("fcm_rollout.wasm")) })
}
const asset = name => new URL(`../../../../static/FCM/ai/${name}`, import.meta.url)

it.each([
	["base game to completion", startingOptions, Infinity],
	["Ketchup, Coffee, Lobbyists and New Milestones through 15 rounds", ketchup, 16],
])(
	"plays a four-seat practice game (%s) through the browser's Deep-Fry Bot and Vue rules",
	async (_name, options, stopRound) => {
		const engine = await loadEngine()
		await playGame(options, stopRound, input => engine.chooseObgTurn(input))
	},
	120000,
)

it(
	"plays the first rounds with Ketchup modules through the browser's net and Vue rules",
	async () => {
		const engine = await loadEngine()
		expect(engine.loadNet(readFileSync(asset("net.bin")))).toBe("")
		await playGame(ketchup, 4, input => engine.chooseNetTurn(input))
	},
	120000,
)

it("labels the creator's seat FcmAI in a DeepFry VS AI game", () => {
	const store = useModelStore()
	const options = [rf.SO_STRICT_PAYDAY_FRIDGE, rf.SO_TRAINING_GAME, rf.SO_CAP3_AI, rf.SO_DEEPFRY_VS_AI]
	window.initData.startingMap = map.generateRandomMap(2)
	window.initData.startingOptions = options
	window.initData.playerNames = ["player", rf.AI_NAME]
	window.initData.name = "player"
	store.externalStartingOptions = options.slice()
	model.setInternalStartingOptions(options)
	model.setupNewGame()
	expect(store.players[0].displayName).toBe(rf.AI_NAME)
	expect(store.players[1].displayName).toBe("Deep-Fry Bot (Seat 2)")
})

it("places the last campaign of a type with the second campaign manager milestone", () => {
	const store = useModelStore()
	const seat = store.gameflow.turnOrder[0]
	const player = store.players[seat]
	usePersonalStore().pov = seat
	store.gameflow.phase = rf.PHASE_WORKING_DAY
	store.gameflow.subphase = rf.SUBPHASE_MARKETING
	player.employees = [rf.CAMPAIGN_MANAGER]
	player.milestones = [rf.FIRST_CAMPAIGN_MANAGER_USED]
	store.availableMarketingCampaigns = [11]
	store.availableMilestones.push(rf.FIRST_CAMPAIGN_MANAGER_USED)
	controller.selectMarketer(rf.CAMPAIGN_MANAGER)
	controller.chooseCampaign(11)
	controller.chooseGood(rf.PIZZA)
	controller.chooseDuration(1)
	controller.placeMarketingCampaign(store.highlights.indexesToHighlightYellow[0])
	expect(store.availableMarketingCampaigns).toEqual([])
	expect(player.marketers).toHaveLength(1)
	expect(store.context.campaign).toBe(-1)
})

it.each([false, true])("places an airplane the policy names by its stored square (rotated %s)", rotated => {
	const store = useModelStore()
	const seat = store.gameflow.turnOrder[0]
	usePersonalStore().pov = seat
	store.gameflow.phase = rf.PHASE_WORKING_DAY
	store.gameflow.subphase = rf.SUBPHASE_MARKETING
	store.players[seat].employees = [rf.BRAND_MANAGER]
	store.availableMarketingCampaigns = [4]
	controller.selectMarketer(rf.BRAND_MANAGER)
	controller.chooseCampaign(4)
	if (rotated) controller.rotateCampaign()
	for (const click of store.highlights.indexesToHighlightYellow) {
		const stored = controller.airplaneBoardIndex(click, rotated)
		expect(stored).not.toBe(click)
		expect(store.highlights.indexesToHighlightYellow).not.toContain(stored)
	}
})
