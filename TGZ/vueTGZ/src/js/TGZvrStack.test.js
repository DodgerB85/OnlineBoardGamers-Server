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

describe("VR stack order", () => {
	it("puts a player who drops back to a shared VR on top of the starting stack", () => {
		const players = [makePlayer(0), makePlayer(1), makePlayer(2)]
		players.forEach((player, seat) => (player.maxVR = model.startingMaxVR(seat, players.length)))
		setup(...players)

		players[2].specialists.push([rf.BUILDER, 0])
		model.adjustMaxVR(players[2])
		players[2].specialists.splice(0)
		model.adjustMaxVR(players[2])

		expect(players[2].maxVR).toBeLessThan(players[0].maxVR)
		expect(players[0].maxVR).toBeLessThan(players[1].maxVR)
	})
})
