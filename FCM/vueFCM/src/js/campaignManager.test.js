/**
 * Regression tests for the First Campaign Manager Used milestone:
 * - the second tile keeps the first tile's good, duration and campaign type
 * - replay attaches both tiles to the same marketer
 */
import fs from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"

let controller, funcs, map, model, replay, rf, rules, useModelStore, store
const STARTING_MAP = [17, 0, 4, 0, 19, 3, 18, 0, 12, 2, 24, 2, 9, 0, 0, 2, 13, 2]

beforeAll(async () => {
	if (!globalThis.pako) (0, eval)(fs.readFileSync(new URL("../../../../Lobby/static/Lobby/common/pakoLib.js", import.meta.url), "utf8"))
	globalThis.window = { performance }
	globalThis.document = { addEventListener() {}, querySelector: () => null }
	globalThis.alert = () => {}
	rf = await import("./FCMreference.js")
	model = await import("./FCMmodel.js")
	map = await import("./FCMmap.js")
	rules = await import("./FCMrules.js")
	controller = await import("./FCMcontroller.js")
	funcs = await import("./FCMfuncs.js")
	replay = await import("./FCMreplay.js")
	;({ useModelStore } = await import("../stores/FCMstore.js"))
})

function fresh() {
	setActivePinia(createPinia())
	store = useModelStore()
	store.externalStartingOptions = [rf.SO_NEW_MS]
	window.initData = { startingOptions: store.externalStartingOptions, playerNames: ["P0", "P1"], startingMap: STARTING_MAP }
	model.setInternalStartingOptions(store.externalStartingOptions)
	model.setupNewGame(window.initData)
	for (let p = 0; p < 2; p++) {
		const index = rules.givePossiblePositionsForNewRestaurant(0, false)[0]
		model.addRestaurant_core(p, index, 0, true)
		model.addHistory(rf.HIST_CHOOSE_RESTAURANT_STARTING_POSITION, [funcs.exportIndex(index), 0], p, 0)
		const employee = p === 0 ? rf.CAMPAIGN_MANAGER : rf.MARKETING_TRAINEE
		store.players[p].employees = [employee]
		store.availableEmployees[employee]--
		model.addHistory(rf.HIST_HIRE, [employee], p, 0)
	}
	store.gameflow.turn = 1
	model.addHistory(rf.HIST_NEW_TURN, [1, store.bank, [0, 0]], -1, 0)
	for (let p = 0; p < 2; p++) {
		const employee = p === 0 ? rf.CAMPAIGN_MANAGER : rf.MARKETING_TRAINEE
		model.addHistory(rf.HIST_CHOOSE_STRUCTURE, [[employee], []], p, 0)
	}
	store.gameflow.phase = rf.PHASE_WORKING_DAY
	store.gameflow.subphase = rf.SUBPHASE_MARKETING
	store.gameflow.fullTurnOrder = [0, 1]
	store.gameflow.turnOrder = [0, 1]
	return store
}

function placeFirstMailCampaign(good = rf.PIZZA, duration = 1) {
	controller.selectMarketer(rf.CAMPAIGN_MANAGER, false)
	expect(store.context.campaigns.length).toBeGreaterThan(0)
	for (const campaign of store.context.campaigns) {
		if (rf.MARKETING_CAMPAIGNS[campaign].type !== rf.MAIL) continue
		controller.chooseCampaign(campaign)
		controller.chooseGood(good)
		controller.chooseDuration(duration)
		const index = store.highlights.indexesToHighlightYellow[0]
		if (index === undefined) continue
		controller.placeMarketingCampaign(index)
		return
	}
	throw new Error("No mail campaign position available")
}

describe("First Campaign Manager Used milestone", () => {
	it("locks the second campaign's good, duration and campaign type", () => {
		fresh()
		store.mediaLine.rulesVersion = 0
		placeFirstMailCampaign(rf.PIZZA, 1)
		expect(store.context.secondCampaignManager).toBe(true)

		const lockedGood = store.context.good
		const lockedDuration = store.context.duration
		const firstCampaign = store.campaigns[0]
		const firstType = rf.MARKETING_CAMPAIGNS[firstCampaign.number].type
		expect(store.context.campaigns.every((campaign) => rf.MARKETING_CAMPAIGNS[campaign].type === firstType)).toBe(true)

		controller.chooseGood(rf.LEMONADE)
		controller.chooseDuration(2)
		const otherType = [11, 13, 14].find((campaign) => !store.context.campaigns.includes(campaign))
		if (otherType !== undefined) controller.chooseCampaign(otherType)

		expect(store.context.good).toBe(lockedGood)
		expect(store.context.duration).toBe(lockedDuration)
		expect(store.context.campaigns).toContain(store.context.campaign)

		const index = store.highlights.indexesToHighlightYellow[0]
		expect(index).toBeDefined()
		controller.placeMarketingCampaign(index)

		expect(store.campaigns).toHaveLength(2)
		expect(store.campaigns[1]).toMatchObject({ good: lockedGood, duration: lockedDuration })
		expect(rf.MARKETING_CAMPAIGNS[store.campaigns[1].number].type).toBe(firstType)
		expect(store.players[0].marketers.map((marketer) => marketer.marketer)).toEqual([rf.CAMPAIGN_MANAGER, rf.CAMPAIGN_MANAGER])
		expect(store.players[0].marketers.map((marketer) => marketer.campaign)).toEqual([firstCampaign.number, store.campaigns[1].number])
		expect(store.players[0].additionalCampaignArrayIndex).toBe(1)
		expect(store.context.secondCampaignManager).toBe(false)
	})

	it("replays both tiles as attached to the same marketer", async () => {
		fresh()
		placeFirstMailCampaign(rf.PIZZA, 2)
		expect(store.context.secondCampaignManager).toBe(true)
		expect(store.players[0].milestones).toContain(rf.FIRST_CAMPAIGN_MANAGER_USED)
		const index = store.highlights.indexesToHighlightYellow[0]
		expect(index).toBeDefined()
		controller.placeMarketingCampaign(index)
		expect(store.campaigns).toHaveLength(2)
		expect(store.players[0].additionalCampaignArrayIndex).toBe(1)

		const expected = {
			campaigns: store.campaigns.map((campaign) => ({ number: campaign.number, good: campaign.good, duration: campaign.duration })),
			marketers: store.players[0].marketers.map((marketer) => ({ campaign: marketer.campaign, marketer: marketer.marketer })),
			additionalCampaignArrayIndex: store.players[0].additionalCampaignArrayIndex,
		}
		const secondCampaign = expected.campaigns[1].number

		await replay.generateReplayData()
		expect(store.campaigns.map((campaign) => ({ number: campaign.number, good: campaign.good, duration: campaign.duration }))).toEqual(expected.campaigns)
		expect(store.players[0].marketers.map((marketer) => ({ campaign: marketer.campaign, marketer: marketer.marketer }))).toEqual(expected.marketers)
		expect(store.players[0].additionalCampaignArrayIndex).toBe(expected.additionalCampaignArrayIndex)
		expect(model.findPlayerForCampaign(secondCampaign)).toBe(0)
	})
})
