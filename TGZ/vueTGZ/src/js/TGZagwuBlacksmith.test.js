import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"

import * as rf from "./TGZreference"
import * as model from "./TGZmodel"
import * as map from "./TGZmap"
import { useModelStore } from "../stores/TGZstore.js"
import { usePersonalStore } from "../stores/TGZpersonal.js"

function makePlayer(index = 0) {
	return {
		name: `p${index}`,
		displayName: `P${index}`,
		colour: index,
		cows: 10,
		monuments: [],
		craftsmen: [],
		craftsmenPrices: [0, 0, 0, 0, 0, 0, 0, 0],
		god: [[rf.NO_god, 0]],
		specialists: [],
		techs: [],
		maxVR: 20,
	}
}

function setup(...players) {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.gameCreationTimestamp = 0
	personal.name = "p0"
	store.players.splice(0, store.players.length, ...players)
	store.gameflow.turn = 1
	store.gameflow.phase = rf.PHASE_BUILD
	store.gameflow.turnOrder.splice(0, store.gameflow.turnOrder.length, 0)
	store.gameflow.fullTurnOrder.splice(0, store.gameflow.fullTurnOrder.length, ...players.map((_, i) => i))
	return { store, personal }
}

beforeEach(() => {
	setActivePinia(createPinia())
})

describe("Agwu Nsi with a Blacksmith", () => {
	it("never takes diamonds and still needs two different resources", () => {
		const player = makePlayer()
		player.god = [[rf.AGWU_NSI, 0]]
		const { store } = setup(player)
		store.mapTiles.splice(0, store.mapTiles.length, ...new Array(18).fill(0))
		store.coords.splice(0, store.coords.length, ...new Array(18 * 18).fill(rf.EMPTY_SQ))
		const blacksmith = [0, rf.BLACKSMITH_TILE, 0]
		store.coords[2] = rf.WOOD_SQ
		store.coords[3] = rf.WOOD_SQ
		store.coords[4] = rf.DIAMOND_SQ
		store.coords[38] = rf.CLAY_SQ

		expect(map.getAllUndepletedResourceSquaresToHighlight(blacksmith, 3, []).sort((a, b) => a - b)).toEqual([2, 3, 38])
		expect(map.getAllUndepletedResourceSquaresToHighlight(blacksmith, 3, [rf.WOOD_SQ])).toEqual([38])
		expect(map.getAllUndepletedResourceSquaresToHighlightWithoutWater(blacksmith, 3, []).sort((a, b) => a - b)).toEqual([2, 3, 38])
	})
})
