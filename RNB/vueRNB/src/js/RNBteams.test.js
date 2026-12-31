import { beforeEach, describe, expect, test } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useModelStore } from "../stores/RNBstore.js"
import * as rf from "./RNBreference.js"
import * as teams from "./RNBteams.js"
import * as controller from "./RNBcontroller.js"
import { usePersonalStore } from "../stores/RNBpersonal.js"

function addPlayers(store, count = 4) {
	store.players.splice(0)
	for (let i = 0; i < count; i++) {
		store.players.push({ name: `p${i}`, displayName: `Player ${i}`, colour: i, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	}
}

describe("RNB team helpers", () => {
	beforeEach(() => {
		setActivePinia(createPinia())
		const store = useModelStore()
		addPlayers(store, 4)
		store.gameOptions.useTeams = true
		store.teamNumbers.splice(0, store.teamNumbers.length, 0, 0, 1, 1)
		store.history.splice(0)
		store.gameflow.phase = rf.PHASE_MOVEMENT_TO
		store.gameflow.turnOrder = [0, 1, 2, 3]
	})

	test("normal games keep the existing single-player behaviour", () => {
		const store = useModelStore()
		store.gameOptions.useTeams = false
		store.teamNumbers.splice(0)
		expect(teams.isTeamGame()).toBe(false)
		expect(teams.isSameTeam(0, 1)).toBe(false)
		expect(teams.expandTeamOrder([1, 0])).toEqual([1, 0])
		expect(teams.wallBlocksPlayer(1, 0)).toBe(true)
		expect(teams.wallBlocksPlayer(0, 0)).toBe(false)
		expect(teams.canPovPlayActive(1, 0, rf.PHASE_MOVEMENT_TO)).toBe(false)
		expect(teams.canPovPlayActive(0, 0, rf.PHASE_MOVEMENT_TO)).toBe(true)
		store.players[1].RnD[3] = 0
		teams.grantResearch(0, 3)
		expect(store.players[0].RnD[3]).toBe(1)
		expect(store.players[1].RnD[3]).toBe(0)
	})

	test("team membership, order expansion and walls are team-aware", () => {
		expect(teams.isTeamGame()).toBe(true)
		expect(teams.allUnitSeats()).toEqual([0, 2])
		expect(teams.teammateOf(1)).toBe(0)
		expect(teams.expandTeamOrder([2, 0])).toEqual([2, 3, 0, 1])
		expect(teams.isSameTeam(0, 1)).toBe(true)
		expect(teams.isSameTeam(0, 2)).toBe(false)
		expect(teams.wallAllowsPlayer(0, 1)).toBe(true)
		expect(teams.wallBlocksPlayer(0, 1)).toBe(false)
		expect(teams.wallBlocksPlayer(0, 2)).toBe(true)
		expect(teams.wallIsOwnOrTeam(0, 1)).toBe(true)
		expect(teams.wallAllowsPlayer(-1, 2)).toBe(true)
	})

	test("either teammate can act in team-level phases, only the active seat in main phases", () => {
		expect(teams.canPovPlayActive(1, 0, rf.PHASE_CONFLICT_MOVEMENT_DECISION)).toBe(true)
		expect(teams.canPovPlayActive(1, 0, rf.PHASE_MOVEMENT_TO)).toBe(false)
		expect(teams.canPovPlayActive(0, 0, rf.PHASE_MOVEMENT_TO)).toBe(true)
		const store = useModelStore()
		store.players[0].displayName = rf.BOT_NAME
		expect(teams.canPovPlayActive(1, 0, rf.PHASE_MOVEMENT_TO)).toBe(true)
		expect(teams.actingSeatForPov(1, rf.PHASE_MOVEMENT_TO)).toBe(0)
	})

	test("moved markers stay locked between the two members of a team turn", () => {
		const store = useModelStore()
		expect(teams.shouldResetMovedMarkers(0, rf.PHASE_MOVEMENT_TO)).toBe(true)
		store.history.push([rf.HIST_NEW_TURN, -1, 0, [2]])
		store.history.push([rf.HIST_STACK_ACTIONS, 0, 0, [rf.PHASE_MOVEMENT_TO, [999]]])
		expect(teams.shouldResetMovedMarkers(1, rf.PHASE_MOVEMENT_TO)).toBe(false)
		expect(teams.shouldResetMovedMarkers(2, rf.PHASE_MOVEMENT_TO)).toBe(true)
		expect(teams.shouldResetMovedMarkers(0, rf.PHASE_BUILDING_TO)).toBe(true)
	})

	test("shared research is granted to both teammates", () => {
		const store = useModelStore()
		teams.grantResearch(0, 4)
		expect(store.players[0].RnD[4]).toBe(1)
		expect(store.players[1].RnD[4]).toBe(1)
		expect(store.players[2].RnD[4]).toBe(0)
		store.history.push([rf.HIST_NEW_TURN, -1, 0, [2]])
		store.history.push([rf.HIST_STACK_ACTIONS, 0, 0, [rf.PHASE_MOVEMENT_TO, [1]]])
		expect(teams.teamMemberNames(0)).toEqual(["Player 0", "Player 1"])
		expect(teams.teamLabel(0)).toBe("Team A")
		expect(teams.teamLabel(1)).toBe("Team B")
		expect(teams.playerLabel(0)).toBe("Player 0 (A)")
		expect(teams.playerLabel(2)).toBe("Player 2 (B)")
	})

	test("every undecided team can answer a conflict decision, for itself", () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.gameflow.phase = rf.PHASE_CONFLICT_PRODUCTION_DECISION
		// Team 0 has answered but, after a page load, its second seat still heads the order
		store.gameflow.turnOrder = [1, 2, 3]
		personal.pov = 3
		expect(personal.canPlay()).toBe(true)
		expect(controller.currentPlayerIndex()).toBe(2)
		personal.trainingGame = true
		expect(controller.currentPlayerIndex()).toBe(1)
		personal.trainingGame = false
		store.gameflow.turnOrder = [0]
		expect(personal.canPlay()).toBe(false)
		// Praying stays in strict order
		store.gameflow.phase = rf.PHASE_CONFLICT_PRODUCTION_PRAYING
		store.gameflow.turnOrder = [0, 2]
		expect(personal.canPlay()).toBe(false)
	})

	test("compact export tail carries roster and moved locks, and restores them", () => {
		const store = useModelStore()
		store.ALL_RESOURCES.splice(0, store.ALL_RESOURCES.length, { id: 0, movedTransporterID: 5 }, { id: 1, movedTransporterID: -1 })
		store.ALL_TRANSPORTERS.splice(0, store.ALL_TRANSPORTERS.length, { id: 0, movedThisTurn: true }, { id: 1, movedThisTurn: false })
		store.gameflow.fullTurnOrder = [0, 1, 2, 3]
		const tail = teams.buildTeamExportTail(false)
		expect(tail).toEqual([[0, 0, 1, 1], [0, 5], [0]])
		store.gameflow.phase = rf.PHASE_GAME_OVER
		expect(teams.buildTeamExportTail(true)).toEqual([[0, 0, 1, 1], [0, 1, 2, 3]])

		store.teamNumbers.splice(0)
		store.ALL_RESOURCES.forEach((res) => (res.movedTransporterID = -1))
		store.ALL_TRANSPORTERS.forEach((transporter) => (transporter.movedThisTurn = false))
		teams.importTeamRoster({ 8: tail })
		teams.restoreTeamMovedLocks({ 8: tail })
		expect([...store.teamNumbers]).toEqual([0, 0, 1, 1])
		expect(store.ALL_RESOURCES[0].movedTransporterID).toBe(5)
		expect(store.ALL_RESOURCES[1].movedTransporterID).toBe(-1)
		expect(store.ALL_TRANSPORTERS[0].movedThisTurn).toBe(true)
		expect(store.ALL_TRANSPORTERS[1].movedThisTurn).toBe(false)
	})

	test("normal games add no team export tail", () => {
		const store = useModelStore()
		store.gameOptions.useTeams = false
		store.teamNumbers.splice(0)
		expect(teams.buildTeamExportTail(false)).toBeUndefined()
		expect(teams.buildTeamExportTail(true)).toBeUndefined()
	})
})
