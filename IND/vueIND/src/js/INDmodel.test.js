/**
 * Unit tests for the auto-ship plan as the IND model runs it.
 */

import { describe, it, expect, vi, beforeEach } from "vitest"

// Keep the model, map and solver real; stub the store and everything that needs a browser.
const mocks = vi.hoisted(() => ({ store: null }))
vi.mock("../stores/INDstore.js", () => ({ useModelStore: () => mocks.store }))
vi.mock("../stores/INDpersonal.js", () => ({ usePersonalStore: () => ({}) }))
vi.mock("../i18n", () => ({ default: { global: { t: (key) => key } } }))
vi.mock("./INDcontroller.js", () => ({
	currentPlayerIndex: () => 0,
	currentPlayerObj: () => mocks.store.players[0],
}))
vi.mock("./INDfuncs.js", () => ({ shuffle: (array) => array }))
vi.mock("./INDview.js", () => ({}))
vi.mock("./INDreplay.js", () => ({}))
vi.mock("../backend/IND_IO.js", () => ({}))
vi.mock("../backend/INDwebsocket.js", () => ({}))

import * as rf from "./INDreference.js"
import { autoShip, updateMaxPossData } from "./INDmodel.js"

const GOOD_TERR = 0
const CITY_TERR = 1
const SEA_TERR = 2
const RICE_ID = 1
const OWN_FLEET_ID = 100
const OPPONENT_FLEET_ID = 101

// One good, one city and one sea area between them, sailed by both players' fleets
function makeStore() {
	const makePlayer = (slots) => ({ slots, RnD: [1, 1, 1, 1, 1, 1, 1], moneyCash: 0, moneyRoundIncome: 0 })
	const makeFleet = (id, ownerIndex) => ({ id, ownerIndex, type: rf.COMPANY_SHIPPING, hullCapacity: 1, territories: [[SEA_TERR, 1]], incomeThisTurn: 0 })
	return {
		players: [makePlayer([[RICE_ID], [OWN_FLEET_ID]]), makePlayer([[OPPONENT_FLEET_ID]])],
		activeCompanies: [
			{ id: RICE_ID, ownerIndex: 0, type: rf.COMPANY_RICE, good: rf.GOOD_RICE, territories: [[GOOD_TERR, false]], incomeThisTurn: 0 },
			makeFleet(OWN_FLEET_ID, 0),
			makeFleet(OPPONENT_FLEET_ID, 1),
		],
		cities: [{ territory: CITY_TERR, size: 1, receivedGoods: [] }],
		mapData: {
			allNeighbours: [[SEA_TERR], [SEA_TERR], [GOOD_TERR, CITY_TERR]],
			landNeighbours: [[], [], [GOOD_TERR, CITY_TERR]],
			seaNeighbours: [[SEA_TERR], [SEA_TERR], []],
		},
		useShippingSubsidy: false,
		context: {
			selectedSlotToOperate: 0,
			historyObj: [[RICE_ID]],
			currentGoodJourney: [[RICE_ID]],
			unfavouredPlayerIndexes: [true, true],
			maxPossData: [],
			territoriesToHighlightBlue: [],
			prodMarkerTerritoriesToHighlight: [],
		},
		removeAllActiveHighlights() {},
	}
}

describe("auto shipping", () => {
	beforeEach(() => {
		mocks.store = makeStore()
	})

	it("uses your own free ships however high your shipping subsidy is", () => {
		mocks.store.useShippingSubsidy = true
		mocks.store.players[0].RnD[rf.RnD_SHIPPING_SUBSIDY_IDX] = 5

		updateMaxPossData()

		expect(mocks.store.context.maxPossData).toEqual([[GOOD_TERR, 0, OWN_FLEET_ID, SEA_TERR, CITY_TERR]])
	})

	it("gives back a ship clicked for an unfinished journey", () => {
		updateMaxPossData()
		// The player clicks the good, then the ship, which uses up its hull
		mocks.store.context.currentGoodJourney.push(GOOD_TERR, 0, OWN_FLEET_ID, SEA_TERR)
		mocks.store.activeCompanies[1].territories[0][1] = 0

		autoShip(0, 0, mocks.store.context.maxPossData)

		expect(mocks.store.activeCompanies[1].territories).toEqual([[SEA_TERR, 0]])
		expect(mocks.store.cities[0].receivedGoods).toEqual([rf.GOOD_RICE])
		expect(mocks.store.players[0].moneyCash).toBe(rf.GOOD_INCOME[rf.GOOD_RICE])
		expect(mocks.store.context.action).toBe(rf.ACT_CONFIRM_ALL_DELIVERIES)
	})
})
