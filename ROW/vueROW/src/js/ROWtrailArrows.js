import { buildTrailNodes } from "./ROWdata"
import { TRAIL_SPOTS } from "./ROWmap"

// Edges whose printed path curves away from the straight line: a point on the dashes.
const ON_PATH = { "C-2>TEEPEE-1": [356, 515], "D>TEEPEE-1": [356, 515] }

function spotFor(name, edition) {
	const s = TRAIL_SPOTS[name]
	if (!s || (s.edition && s.edition !== edition)) return null
	return edition === "SECOND" && s.x2 !== undefined ? { ...s, x: s.x2, y: s.y2 } : s
}

// Distance from a rect's centre to its edge along unit direction (ux, uy).
function edge(s, ux, uy) {
	return Math.min(ux ? s.w / 2 / Math.abs(ux) : Infinity, uy ? s.h / 2 / Math.abs(uy) : Infinity)
}

/** One arrow per trail edge, just before the destination spot, pointing along the move.
 * Angles use SVG convention: right = 0, down = 90. */
export function trailArrows(edition) {
	const nodes = buildTrailNodes(edition)
	const out = []
	for (const node of nodes) {
		for (const next of node.next) {
			const from = spotFor(node.name, edition)
			const to = spotFor(next, edition)
			if (!from || !to) continue
			const fx = from.x + from.w / 2, fy = from.y + from.h / 2
			const tx = to.x + to.w / 2, ty = to.y + to.h / 2
			const length = Math.hypot(tx - fx, ty - fy)
			const ux = (fx - tx) / length, uy = (fy - ty) / length
			const toEdge = edge(to, ux, uy)
			const gap = length - toEdge - edge(from, -ux, -uy)
			const fixed = ON_PATH[node.name + ">" + next]
			if (fixed) {
				out.push({ x: fixed[0], y: fixed[1], angle: Math.atan2(ty - fixed[1], tx - fixed[0]) * 180 / Math.PI })
				continue
			}
			if (gap < 10) continue // no room for an arrow between touching spots
			const offset = toEdge + Math.min(12, gap / 2)
			out.push({ x: tx + ux * offset, y: ty + uy * offset, angle: Math.atan2(-uy, -ux) * 180 / Math.PI })
		}
	}
	return out
}
