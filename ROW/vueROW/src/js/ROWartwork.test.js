import { describe, expect, it } from "vitest"
import { buildingSpotArtworkCrop, cattlePriceTrackCrop, cityArtworkCrop, stationArtworkCrop } from "./ROWartwork"
import { CITY_POSITIONS, STATION_POSITIONS, STATION_MASTERS } from "./ROWmap"

describe("original artwork crops", () => {
	it("includes the entire cattle price track, with the extra cells in second edition", () => {
		expect(cattlePriceTrackCrop("FIRST")).toEqual({ x: 327, y: 765, w: 429, h: 35 })
		expect(cattlePriceTrackCrop("SECOND")).toEqual({ x: 214, y: 765, w: 542, h: 35 })
	})

	it("shows a building site together with the bonus band beside it", () => {
		const site = { x: 458.94, y: 136.47, w: 66.49, h: 68.08 }
		const crop = buildingSpotArtworkCrop(site)
		// ROCKFALL-RISK-2 prints its band at 468..518, 200..220.
		expect(crop.x).toBeLessThanOrEqual(468)
		expect(crop.x + crop.w).toBeGreaterThanOrEqual(518)
		expect(crop.y + crop.h).toBeGreaterThanOrEqual(220)
		const edge = buildingSpotArtworkCrop({ x: 760, y: 760, w: 66.49, h: 68.08 })
		expect(edge.x + edge.w).toBe(800)
		expect(edge.y + edge.h).toBe(800)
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
