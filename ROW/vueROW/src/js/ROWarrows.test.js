import { describe, expect, it } from "vitest"
import { trailArrows } from "./ROWarrows"
import { buildTrailNodes } from "./ROWdata"

/** Every hand-placed arrow must still belong to a real trail edge of its edition. */
describe("trail arrows", () => {
	for (const edition of ["FIRST", "SECOND"]) {
		it(`sits on real ${edition} edges and inside the board`, () => {
			const edges = new Set()
			for (const node of buildTrailNodes(edition)) for (const next of node.next) edges.add(`${node.name}>${next}`)
			const arrows = trailArrows(edition)
			expect(arrows.length).toBeGreaterThan(0)
			for (const arrow of arrows) {
				expect(edges.has(`${arrow.from}>${arrow.to}`), `${arrow.from}>${arrow.to} (${edition})`).toBe(true)
				expect(arrow.x).toBeGreaterThan(0)
				expect(arrow.x).toBeLessThan(800)
				expect(arrow.y).toBeGreaterThan(0)
				expect(arrow.y).toBeLessThan(800)
				expect(Number.isFinite(arrow.angle)).toBe(true)
			}
		})
	}

	it("keeps the edition-only spots apart", () => {
		const first = new Set(trailArrows("FIRST").map((arrow) => `${arrow.from}>${arrow.to}`))
		const second = new Set(trailArrows("SECOND").map((arrow) => `${arrow.from}>${arrow.to}`))
		expect(first.has("C>D") || second.has("C>D")).toBe(true)
		expect(first.has("C>C-2")).toBe(true)
		expect(second.has("C>D")).toBe(true)
	})
})
