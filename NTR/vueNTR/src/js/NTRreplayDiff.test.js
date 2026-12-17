import { describe, expect, it } from "vitest"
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
	})
})
