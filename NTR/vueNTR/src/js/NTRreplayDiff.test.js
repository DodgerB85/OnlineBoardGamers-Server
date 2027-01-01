import { describe, expect, it } from "vitest"
import { ActionType, applyAction } from "./engine/index.js"
import { TestGame } from "./engine/harness.js"
import { AUSTERLITZ } from "./engine/austerlitz.js"
import { approachLine, approachSpec } from "./NTRmap.js"
import { diffPositions } from "./NTRsave.js"

describe("NTR replay highlight diff", () => {
	it("finds moved/revealed/eliminated units and moved commanders", () => {
		const before = {
			units: [
				{ id: "u1", playerId: "0", face: { type: "infantry", strength: 2 }, position: { locale: 10 } },
				{ id: "u2", playerId: "0", face: { type: "infantry", strength: 2 }, position: { locale: 11 } },
				{ id: "u3", playerId: "1", face: { type: "cavalry", strength: 2 }, position: { locale: 12, approach: "a1" } },
			],
			commanders: [{ id: "c1", playerId: "0", position: { locale: 10 } }],
		}
		const after = {
			units: [
				{ id: "u1", playerId: "0", face: { type: "infantry", strength: 2 }, position: { locale: 13, approach: "a2" } },
				{ id: "u2", playerId: "0", face: { type: "infantry", strength: 2 }, position: { locale: 11 }, shown: { type: "infantry", strength: 2 } },
			],
			commanders: [{ id: "c1", playerId: "0", position: { locale: 13, approach: "a2" } }],
		}
		const diff = diffPositions(before, after)
		expect(diff.unitIds).toEqual(["u1", "u2"])
		expect(diff.commanderIds).toEqual(["c1"])
		expect(diff.locales).toEqual(expect.arrayContaining(["10", "13", "12"]))
		expect(diff.approaches).toEqual(expect.arrayContaining(["a1", "a2"]))
		expect(diff.moves).toEqual([{ from: { locale: 10 }, to: { locale: 13, approach: "a2" }, playerId: "0" }])
	})

	it("names approaches the map can draw", () => {
		const approach = AUSTERLITZ.approachBetween(106, 94).id
		const at = (position) => ({ units: [{ id: "u1", playerId: "0", position }] })
		const diff = diffPositions(at({ locale: 106 }), at({ locale: 106, approach }))
		expect(diff.approaches).toEqual([approach])
		expect(approachSpec(diff.approaches[0]).line).toEqual(approachLine(approach))
	})

	it("shows nothing of the end-of-turn shuffle", () => {
		const game = new TestGame()
		game.deployBoth()
		const before = game.state
		const after = applyAction(before, { type: ActionType.EndTurn, playerId: "p0" })
		expect(after.units.some((unit, i) => JSON.stringify(unit.face) !== JSON.stringify(before.units[i].face))).toBe(true)
		expect(diffPositions(before, after).unitIds).toEqual([])
		expect(diffPositions(before, after).moves).toEqual([])
	})
})
