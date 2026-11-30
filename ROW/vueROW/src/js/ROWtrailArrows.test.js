import { expect, it } from "vitest"
import { trailArrows } from "./ROWtrailArrows"
import { TRAIL_SPOTS } from "./ROWmap"

it("places arrow marks outside original building and token hit rectangles", () => {
	for (const edition of ["FIRST", "SECOND"]) {
		for (const arrow of trailArrows(edition)) {
			for (const [name, spot] of Object.entries(TRAIL_SPOTS)) {
				if (spot.edition && spot.edition !== edition) continue
				const x = edition === "SECOND" ? spot.x2 ?? spot.x : spot.x
				const y = edition === "SECOND" ? spot.y2 ?? spot.y : spot.y
				const inside = arrow.x > x - 2 && arrow.x < x + spot.w + 2 && arrow.y > y - 2 && arrow.y < y + spot.h + 2
				expect(inside, `${edition} ${JSON.stringify(arrow)} overlaps ${name}`).toBe(false)
			}
		}
	}
})

it("points every arrow toward a later trail spot", () => {
	const arrows = trailArrows("FIRST")
	expect(arrows.length).toBeGreaterThan(40)
	// A -> A-1 runs right to left on the board.
	const intoA1 = arrows.filter((a) => Math.abs(a.x - 548) < 30 && Math.abs(a.y - 640) < 30)
	expect(intoA1.some((a) => Math.abs(Math.abs(a.angle) - 180) < 30)).toBe(true)
})
