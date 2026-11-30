import { describe, expect, it } from "vitest"
import { BUILDING_ACTION_CROP, compactBuildingRect, remapBuildingActionRegions, cityArtworkCrop, stationArtworkCrop } from "./ROWartwork"
import { CITY_POSITIONS, STATION_POSITIONS, STATION_MASTERS, buildingActionRegions } from "./ROWmap"
import { neutralBuildingAction } from "./ROWdata"
import { Game, JavaRandom, defaultOptions } from "./ROWindex"

describe("original artwork crops", () => {
	it("keeps compact buildings centered and their printed actions in proportion", () => {
		const original = { x: 249.69, y: 244.8, w: 66.49, h: 68.08 }
		const compact = compactBuildingRect(original)
		expect(compact.x + compact.w / 2).toBeCloseTo(original.x + original.w / 2)
		expect(compact.y + compact.h / 2).toBeCloseTo(original.y + original.h / 2)
		expect(compact.w).toBeCloseTo(original.w)
		expect(compact.h).toBeLessThan(original.h)
		expect(compact.w / compact.h).toBeCloseTo(BUILDING_ACTION_CROP.w / BUILDING_ACTION_CROP.h)
	})

	it("maps the original neutral building polygons onto their cropped printed panels", () => {
		const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
		const original = { x: 100, y: 200, w: 66.49, h: 68.08 }
		const target = compactBuildingRect(original)
		for (const name of ["A", "B", "C", "D", "E", "F", "G"]) {
			const actions = [...neutralBuildingAction(name, 3).getPossibleActions()]
			const regions = buildingActionRegions(name, original, { mode: "activate", options: actions, layoutActions: actions }, game)
			const remapped = remapBuildingActionRegions(regions, original, target)
			expect(remapped.map((region) => region.actions)).toEqual(regions.map((region) => region.actions))
			for (const region of remapped) for (const point of region.points.split(" ")) {
				const [x, y] = point.split(",").map(Number)
				expect(x).toBeGreaterThanOrEqual(target.x)
				expect(x).toBeLessThanOrEqual(target.x + target.w)
				expect(y).toBeGreaterThanOrEqual(target.y - 0.000001)
				expect(y).toBeLessThanOrEqual(target.y + target.h)
			}
		}
	})

	it("includes both city connection rewards and clamps the last city to the artwork", () => {
		const city = CITY_POSITIONS[4].rect
		expect(cityArtworkCrop(city)).toEqual({ x: city.x - 40, y: 0, w: city.w + 80, h: 54 })
		const last = cityArtworkCrop(CITY_POSITIONS[9].rect)
		expect(last.x + last.w).toBe(800)
	})

	it("includes the master's tile and the printed station costs and rewards", () => {
		const top = stationArtworkCrop(STATION_POSITIONS[0], STATION_MASTERS[0])
		expect(top.x).toBeLessThan(STATION_MASTERS[0].x)
		expect(top.x + top.w).toBeGreaterThan(STATION_POSITIONS[0].x + 48)
		const side = stationArtworkCrop(STATION_POSITIONS[5])
		expect(side.y + side.h).toBeGreaterThan(STATION_POSITIONS[5].y + 50)
		const bottom = stationArtworkCrop(STATION_POSITIONS[9])
		expect(bottom.x).toBeLessThanOrEqual(729)
	})
})
