// Crops retain the original printed artwork and its dividers.
export const BUILDING_ACTION_CROP = { x: 30, y: 176, w: 316, h: 170 }

export function compactBuildingRect(rect) {
	const scale = rect.w / BUILDING_ACTION_CROP.w
	const w = BUILDING_ACTION_CROP.w * scale
	const h = BUILDING_ACTION_CROP.h * scale
	return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h }
}

/** Remap existing full-tile action polygons into the displayed action crop. */
export function remapBuildingActionRegions(regions, originalRect, targetRect) {
	return regions.map((region) => ({
		...region,
		points: region.points.trim().split(/\s+/).map((point) => {
			const [x, y] = point.split(",").map(Number)
			const sourceX = (x - originalRect.x) * 376 / originalRect.w
			const sourceY = (y - originalRect.y) * 376 / originalRect.h
			return `${targetRect.x + (sourceX - BUILDING_ACTION_CROP.x) * targetRect.w / BUILDING_ACTION_CROP.w},${targetRect.y + (sourceY - BUILDING_ACTION_CROP.y) * targetRect.h / BUILDING_ACTION_CROP.h}`
		}).join(" "),
	}))
}

function boundedCrop(x, y, right, bottom, imageHeight) {
	x = Math.max(0, x)
	y = Math.max(0, y)
	return { x, y, w: Math.min(800, right) - x, h: Math.min(imageHeight, bottom) - y }
}

/** Board coordinates are 800 units wide, including the expansion strip. */
export function cityArtworkCrop(rect, imageHeight = 800) {
	return boundedCrop(rect.x - 40, rect.y - 4, rect.x + rect.w + 40, rect.y + rect.h + 4, imageHeight)
}

/** Top stations have a master on the left; side stations print rewards below. */
export function stationArtworkCrop(rect, master = null, imageHeight = 800) {
	return boundedCrop(master ? master.x - 3 : rect.x - 20, master ? master.y - 3 : rect.y - 3,
		rect.x + rect.w + 20, rect.y + rect.h + 23, imageHeight)
}
