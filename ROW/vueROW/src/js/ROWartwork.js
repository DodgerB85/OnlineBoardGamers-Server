// Crops retain the original printed artwork around the item.
function boundedCrop(x, y, right, bottom, imageHeight) {
	x = Math.max(0, x)
	y = Math.max(0, y)
	return { x, y, w: Math.min(800, right) - x, h: Math.min(imageHeight, bottom) - y }
}

/** The second edition prints three extra prices to the left of the original track. */
export function cattlePriceTrackCrop(edition) {
	const x = edition === "SECOND" ? 214 : 327
	return { x, y: 765, w: 756 - x, h: 35 }
}

/** A trail building site plus the bonus band printed beside it. */
export function buildingSpotArtworkCrop(rect, imageHeight = 800) {
	return boundedCrop(rect.x - 6, rect.y - 6, rect.x + rect.w + 26, rect.y + rect.h + 26, imageHeight)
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
