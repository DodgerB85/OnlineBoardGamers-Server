// Run with: npm test
import { expect, test, vi } from "vitest"
import * as rf from "./RNBreference"

const store = {
	gameOptions: { useArt: true },
	gameflow: { phase: rf.PHASE_MOVEMENT_TO },
	players: [{ artShownAt: {} }, { artShownAt: {} }],
	context: { selectedTransporterIDforTM: -1 },
}
const transporters = []
const resources = []
const stackItems = []

vi.mock("../stores/RNBstore.js", () => ({ useModelStore: () => store }))
vi.mock("./RNBmodel.js", () => ({
	getTransporterByID: (id) => transporters.find((t) => t.id === id),
	homeMarkersOnHex: (hexID) => (hexID === 46 ? [{ ownerIndex: 1 }] : []),
	resourcesOnTransport: (id) => resources.filter((r) => r.location[0] === rf.LOCATION_TRANSPORTER && r.location[1] === id),
	resourcesFollowingTransporter: () => [],
}))
vi.mock("./RNBlocation.js", () => ({
	isOOBlocation: (loc) => loc[0] === rf.LOCATION_OOB,
	setOOBlocation: () => [rf.LOCATION_OOB],
	convertLocationToBucket: (loc) => loc,
}))
vi.mock("./RNBstack.js", () => ({
	getTransIDtoUse: (t) => t.id,
	addItemToStack: (item) => stackItems.push(item),
}))

const atelier = await import("./RNBatelier")

test("empty exhibition caravan unloaded on another player's home tile is a no-show and vanishes", () => {
	transporters.length = 0
	resources.length = 0
	stackItems.length = 0
	store.players[0].artShownAt = {}
	const caravan = { id: 30, ownerIndex: 0, type: rf.EXHIBITION_TRANSPORTER, location: [rf.LOCATION_LAND_VERTEX, 46, 1] }
	transporters.push(caravan)

	const outcome = atelier.checkExhibitionOnMove(caravan)

	expect(outcome.beauty).toBe(0)
	expect(outcome.reason.code).toBe(rf.ART_NO_SHOW_TOO_FEW)
	expect(caravan.location[0]).toBe(rf.LOCATION_OOB)
	expect(stackItems[0].action).toBe(rf.STACK_EXHIBITION)
	expect(store.players[0].artShownAt).toEqual({})
})
