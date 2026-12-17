import { beforeEach, describe, expect, test } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useModelStore } from "../stores/RNBstore.js"
import * as rf from "./RNBreference.js"
import * as wonder from "./RNBwonder.js"

function setup(teamMode) {
	setActivePinia(createPinia())
	const store = useModelStore()
	store.players.splice(0)
	for (let i = 0; i < 4; i++) store.players.push({ name: `p${i}`, displayName: `Player ${i}`, colour: i, RnD: [0, 0, 0, 0, 0, 0, 0, 0], artShownAt: {} })
	store.gameOptions.useTeams = teamMode
	store.teamNumbers.splice(0, store.teamNumbers.length, ...(teamMode ? [0, 0, 1, 1] : []))
	store.history.splice(0)
	store.history.push([rf.HIST_NEW_TURN, -1, 0, [2]])
	store.wonderBricks.splice(0, store.wonderBricks.length, -1, -1, -1, -1, -1)
	return store
}

function addTeamBrickHistory(store, seat, bricks = 1) {
	const entry = [rf.STACK_ADD_WONDER_BRICKS, ...Array.from({ length: bricks }, () => [1])]
	store.history.push([rf.HIST_STACK_ACTIONS, seat, 0, [rf.PHASE_WONDER_TO, entry]])
}

describe("team wonder brick costs", () => {
	beforeEach(() => {
		setActivePinia(createPinia())
	})

	test("the second brick from either teammate costs one more", () => {
		const store = setup(true)
		expect(wonder.requiredResourcesForWonderBrick(1)).toBe(1)
		addTeamBrickHistory(store, 0, 1)
		expect(wonder.requiredResourcesForWonderBrick(1)).toBe(2)
		expect(wonder.requiredResourcesForWonderBrick(0)).toBe(2)
		expect(wonder.requiredResourcesForWonderBrick(2)).toBe(1)
	})

	test("costs accumulate across both members and within a multi-brick stack", () => {
		const store = setup(true)
		addTeamBrickHistory(store, 0, 1)
		addTeamBrickHistory(store, 1, 1)
		expect(wonder.requiredResourcesForWonderBrick(0)).toBe(3)
		expect(wonder.requiredResourcesForWonderBrick(0, 1)).toBe(4)
	})

	test("normal games keep the existing per-player cost", () => {
		const store = setup(false)
		addTeamBrickHistory(store, 0, 2)
		expect(wonder.requiredResourcesForWonderBrick(0)).toBe(3)
		expect(wonder.requiredResourcesForWonderBrick(1)).toBe(1)
	})

	test("game over ranks teams by combined score and keeps teammates together", () => {
		const store = setup(true)
		store.gameflow.wonderPrayingOrder = [0, 2]
		store.gameflow.fullTurnOrder = [0, 1, 2, 3]
		store.ALL_TRANSPORTERS.splice(
			0,
			store.ALL_TRANSPORTERS.length,
			{ id: 0, ownerIndex: 0, location: [0, 0, 0] },
			{ id: 1, ownerIndex: 1, location: [0, 0, 0] },
			{ id: 2, ownerIndex: 2, location: [0, 0, 0] },
			{ id: 3, ownerIndex: 3, location: [0, 0, 0] }
		)
		store.ALL_RESOURCES.splice(
			0,
			store.ALL_RESOURCES.length,
			{ id: 0, type: rf.RES_GOLD, location: [rf.LOCATION_TRANSPORTER, 0] },
			{ id: 1, type: rf.RES_GOLD, location: [rf.LOCATION_TRANSPORTER, 2] },
			{ id: 2, type: rf.RES_GOLD, location: [rf.LOCATION_TRANSPORTER, 3] }
		)
		expect(wonder.getTeamTotalScore(0)).toBe(10)
		expect(wonder.getTeamTotalScore(1)).toBe(20)
		wonder.setFullTurnOrderForGameover()
		expect(store.gameflow.fullTurnOrder).toEqual([2, 3, 0, 1])
	})
})
