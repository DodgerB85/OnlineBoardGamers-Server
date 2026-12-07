/**
 * RMA distance is measured starting from the highway offramp tile. The offramp
 * already sits one tile border away from the board, so a restaurant on the
 * board tile next to it is distance 1 - not 2.
 */
import { describe, it, expect, beforeAll, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"

describe("rural marketing area distance", () => {
	let rf, model, rules, plyr, useModelStore

	beforeAll(async () => {
		rf = await import("./FCMreference.js")
		model = await import("./FCMmodel.js")
		rules = await import("./FCMrules.js")
		plyr = await import("./FCMplayer.js")
		;({ useModelStore } = await import("../stores/FCMstore.js"))
	})

	it("counts the offramp-to-board step once", () => {
		setActivePinia(createPinia())
		const store = useModelStore()
		store.mapData.coords = new Array(rf.ssW * rf.ssH).fill(rf.OFF_BOARD)
		// Offramp square 4 touches road 5 across a tile border; restaurant door 6
		// is on the same tile as the road, so the distance is 1.
		store.mapData.coords[4] = rf.FREEWAY
		store.mapData.coords[5] = rf.ROAD
		store.freeways.push({ index: 4, sides: false, rotated: false })
		store.players.push({
			colour: rf.FRIED_GEESE_DONKEY,
			employees: [],
			restaurants: [{ index: 5, rotation: 0, open: true }],
			coffeeShops: [],
		})

		const distances = model.giveRestaurantRangesForHouse(rf.ruralAreaNum(store.startingOptions))
		expect(distances[0]).toBe(1)
	})

	it("does not shift the coffee range for the rural area", () => {
		setActivePinia(createPinia())
		const store = useModelStore()
		store.players.push({ colour: rf.FRIED_GEESE_DONKEY, employees: [], restaurants: [], coffeeShops: [], milestones: [] })
		const getCoffeeRoute = vi.spyOn(model, "getCoffeeRoute").mockReturnValue([[0], [], []])

		rules.processCoffee(rf.ruralAreaNum(store.startingOptions), { playerIndex: 0, distance: 3 }, new Set(), [0], [], false)

		expect(getCoffeeRoute).toHaveBeenCalledWith(rf.ruralAreaNum(store.startingOptions), 0, 3)
		getCoffeeRoute.mockRestore()
	})
})
