import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"

import * as rf from "./TGZreference"
import * as model from "./TGZmodel"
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

describe("Tiurakh", () => {
	it("still needs a craftsman to raise a level 1 monument", () => {
		const player = makePlayer()
		player.god = [[rf.TIURAKH, 0]]
		player.monuments.push([0, 1])
		const { store } = setup(player)
		store.mapTiles.splice(0, store.mapTiles.length, ...new Array(18).fill(0))
		store.coords.splice(0, store.coords.length, ...new Array(18 * 18).fill(rf.EMPTY_SQ))
		store.coords[0] = 51

		expect(model.canSelectRaiseMonument(player.monuments[0])).toBe(false)
	})
})

describe("Raise check", () => {
	function setupTwoPottersAroundMonument(god) {
		const player = makePlayer()
		player.god = [[god, 0]]
		player.monuments.push([0, 2])
		player.craftsmen.push([2, rf.POTTER_TILE, 0], [36, rf.POTTER_TILE, 0])
		player.craftsmenPrices = [1, 1, 1, 1, 1, 1, 1, 1]
		const { store } = setup(player)
		store.mapTiles.splice(0, store.mapTiles.length, ...new Array(18).fill(0))
		store.coords.splice(0, store.coords.length, ...new Array(18 * 18).fill(rf.EMPTY_SQ))
		store.coords[0] = 52
		store.coords[2] = store.coords[3] = rf.POTTER_SQ
		store.coords[36] = store.coords[37] = rf.POTTER_SQ
		store.coords[20] = store.coords[21] = rf.CLAY_SQ
		return player
	}

	it("needs two different ritual good types, not two craftsmen, for a level 2 monument", () => {
		const player = setupTwoPottersAroundMonument(rf.NO_god)
		expect(model.canSelectRaiseMonument(player.monuments[0])).toBe(false)
	})

	it("lets Tsui-Goab use the same type twice", () => {
		const player = setupTwoPottersAroundMonument(rf.TSUI_GOAB)
		expect(model.canSelectRaiseMonument(player.monuments[0])).toBe(true)
	})
})

describe("Raise check after Yemoja", () => {
	it("still checks craftsmen when another player just raised the monument", () => {
		const owner = makePlayer(0)
		owner.monuments.push([0, 3])
		const yemoja = makePlayer(1)
		yemoja.god = [[rf.YEMOJA, 0]]
		const { store } = setup(owner, yemoja)
		store.mapTiles.splice(0, store.mapTiles.length, ...new Array(18).fill(0))
		store.coords.splice(0, store.coords.length, ...new Array(18 * 18).fill(rf.EMPTY_SQ))
		store.coords[0] = 53
		store.history.push([rf.HIST_RAISE_MON, 1, 0, [[0, 3]]])

		expect(model.canSelectRaiseMonument(owner.monuments[0])).toBe(false)
	})
})
