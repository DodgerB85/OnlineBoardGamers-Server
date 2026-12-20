/**
 * Map geometry + board-target logic for ROW.
 *
 * Geometry is ported from the boardgamefiesta GWT trail.component SVG
 * (GPL-3.0, Copyright (C) 2021 Tom Wetjens). Coordinates are absolute in the
 * board SVG space: the 1920x1920 board image is drawn at (0,0) sized 800x800
 * inside viewBox "0 -20 800 820" (or 1015 tall with Rails to the North, where
 * everything below shifts down by 195).
 *
 * Legal-target predicates are ported from the canSelect* predicates of the same
 * component.
 */
import { ActionType } from "./ROWreference"
import { CattleType, DiscColor, UNLOCKABLE_INFO, Unlockable, handFee, isCattleCard, isObjectiveCard } from "./ROWcore"
import { JOB_MARKET_COST, CATTLE_COSTS, neutralBuildingAction, playerBuildingAction, playerBuildingInfo } from "./ROWdata"

/** Trail location rectangles, keyed by engine location name. */
export const TRAIL_SPOTS = {
	KANSAS_CITY: { x: 120, y: 122, w: 62, h: 45 },
	START: { x: 756, y: 742, w: 44, h: 30 },

	"FLOOD-4": { x: 488.79, y: 700.61, w: 36.8, h: 41.66 },
	"FLOOD-3": { x: 538.93, y: 707.02, w: 36.8, h: 41.66 },
	"FLOOD-2": { x: 590.38, y: 706.65, w: 36.8, h: 41.66 },
	"FLOOD-1": { x: 641.45, y: 711.15, w: 36.8, h: 41.66 },
	"DROUGHT-1": { x: 190.08, y: 618.4, w: 36.8, h: 41.66 },
	"DROUGHT-2": { x: 184.82, y: 560.2, w: 36.8, h: 41.66 },
	"DROUGHT-3": { x: 193.46, y: 504.25, w: 36.8, h: 41.66 },
	"DROUGHT-4": { x: 197.59, y: 448.67, w: 36.8, h: 41.66 },
	"ROCKFALL-1": { x: 666.35, y: 284.95, w: 36.8, h: 41.66 },
	"ROCKFALL-2": { x: 670.36, y: 232.75, w: 36.8, h: 41.66 },
	"ROCKFALL-3": { x: 669.23, y: 180.55, w: 36.8, h: 41.66 },
	"ROCKFALL-4": { x: 635.4, y: 132.94, w: 36.8, h: 41.66 },

	"TEEPEE-1": { x: 365.68, y: 532.64, w: 36.8, h: 41.66 },
	"TEEPEE-2": { x: 407.5, y: 538.42, w: 36.8, h: 41.66 },
	"TEEPEE-4": { x: 451.44, y: 547.81, w: 36.8, h: 41.66 },
	"TEEPEE-6": { x: 494.19, y: 550.78, w: 36.8, h: 41.66 },
	"TEEPEE-8": { x: 535.46, y: 553.75, w: 36.8, h: 41.66 },
	"TEEPEE-10": { x: 578.21, y: 550.78, w: 36.8, h: 41.66 },
	"TEEPEE--1": { x: 482.24, y: 488.1, w: 36.8, h: 41.66 },
	"TEEPEE--2": { x: 525.82, y: 483.95, w: 36.8, h: 41.66 },
	"TEEPEE--3": { x: 568.57, y: 480.98, w: 36.8, h: 41.66 },

	"FLOOD-RISK-2": { x: 318.74, y: 676.03, w: 66.49, h: 68.08 },
	"FLOOD-RISK-1": { x: 401.05, y: 678.68, w: 66.49, h: 68.08 },
	"A-1": { x: 536.47, y: 614.42, w: 66.49, h: 68.08 },
	"A-2": { x: 447.25, y: 604.33, w: 66.49, h: 68.08 },
	"A-3": { x: 356.97, y: 594.24, w: 66.49, h: 68.08 },
	A: { x: 628.19, y: 622.45, w: 66.49, h: 68.08 },
	B: { x: 226.13, y: 675.49, w: 66.49, h: 68.08 },
	"B-1": { x: 249.17, y: 573, w: 66.49, h: 68.08 },
	"B-2": { x: 265.1, y: 489.62, w: 66.49, h: 68.08 },
	"B-3": { x: 313.96, y: 415.28, w: 66.49, h: 68.08 },
	"DROUGHT-RISK-1": { x: 199.25, y: 367.48, w: 66.49, h: 68.08 },
	"INDIAN-TRADE-RISK-1": { x: 629.94, y: 508.74, w: 66.49, h: 68.08 },
	"INDIAN-TRADE-RISK-2": { x: 629.94, y: 431.74, w: 66.49, h: 68.08 },
	C: { x: 354.84, y: 334.64, w: 66.49, h: 68.08 },
	"C-1-1": { x: 444.6, y: 311.72, w: 66.49, h: 68.08 },
	"C-1-2": { x: 532.22, y: 304.82, w: 66.49, h: 68.08 },
	"C-2": { x: 443, y: 400.41, w: 66.49, h: 68.08, edition: "FIRST" },
	"D-1": { x: 530.62, y: 387.1, w: 66.49, h: 68.08, edition: "SECOND" },
	D: { x: 530.62, y: 387.1, x2: 443, y2: 400.41, w: 66.49, h: 68.08 },
	E: { x: 626.22, y: 341.98, w: 66.49, h: 68.08 },
	"E-1": { x: 558.77, y: 227.81, w: 66.49, h: 68.08 },
	"E-2": { x: 460.53, y: 226.75, w: 66.49, h: 68.08 },
	F: { x: 372.9, y: 163, w: 66.49, h: 68.08 },
	"F-1": { x: 287.94, y: 149.75, w: 66.49, h: 68.08 },
	"F-2": { x: 346.35, y: 247.46, w: 66.49, h: 68.08 },
	"ROCKFALL-RISK-1": { x: 547.62, y: 138.6, w: 66.49, h: 68.08 },
	"ROCKFALL-RISK-2": { x: 458.94, y: 136.47, w: 66.49, h: 68.08 },
	G: { x: 249.69, y: 244.8, w: 66.49, h: 68.08 },
	"G-1": { x: 158.89, y: 213.48, w: 66.49, h: 68.08 },
	"G-2": { x: 190.22, y: 135.41, w: 66.49, h: 68.08 },
}

export function spotFor(name, edition) {
	const s = TRAIL_SPOTS[name]
	if (!s) return null
	if (s.edition && s.edition !== edition) return null
	return s
}

const TURNOUTS = [4, 7, 10, 13, 16, 21, 25, 29, 33]
export const SPACE_RECTS = [
	...Array.from({ length: 19 }, (_, i) => ({ space: `${i}`, x: 164 + i * 31.7, y: 54, w: 31.7, h: 19 })),
	...TURNOUTS.slice(0, 5).map((t, i) => ({ space: `${t}.5`, x: 303 + i * 95, y: 73, w: 36, h: 18 })),
	{ space: "19", x: 776, y: 52, w: 30.9, h: 20, transform: "rotate(45 0 0)" },
	...Array.from({ length: 19 }, (_, i) => ({ space: `${20 + i}`, x: 777, y: 112.9 + i * 30.9, w: 30.9, h: 20, transform: "rotate(-90 0 0)" })),
	...TURNOUTS.slice(5).map((t, i) => ({ space: `${t}.5`, x: 759, y: 162 + i * 124, w: 36, h: 18, transform: "rotate(-90 0 0)" })),
	{ space: "39", x: 733, y: 678, w: 46, h: 20 },
]

export const STATION_POSITIONS = Array.from({ length: 10 }, (_, i) => ({
	x: i < 5 ? 305 + i * 95 : i < 9 ? 722 : 745,
	y: i < 5 ? 95 : i < 9 ? 127 + (i - 5) * 124 : 700,
	w: 33,
	h: 33,
}))

export const STATION_DISCS = [
	{ cx: 322, cy: 110 },
	{ cx: 416, cy: 110 },
	{ cx: 510, cy: 110 },
	{ cx: 606, cy: 110 },
	{ cx: 701, cy: 110 },
	{ cx: 739, cy: 144 },
	{ cx: 739, cy: 266 },
	{ cx: 739, cy: 390 },
	{ cx: 739, cy: 514 },
	{ cx: 762, cy: 715 },
]

/** Station-master tile slots, only drawn for the first five stations (as in the original). */
export const STATION_MASTERS = [
	{ x: 271, y: 86 },
	{ x: 365.5, y: 86 },
	{ x: 460, y: 86 },
	{ x: 555, y: 86 },
	{ x: 650, y: 86 },
	null,
	null,
	null,
	null,
	null,
]

/** City strip: rect + disc stack per ORIGINAL_CITY_STRIP entry (top of board). */
export const CITY_POSITIONS = [
	{ rect: { x: 121, y: 0, w: 52, h: 50 }, disc: { cx: 147, cy: 17 } },
	{ rect: { x: 184, y: 0, w: 52, h: 50 }, disc: { cx: 210, cy: 17 } },
	{ rect: { x: 279, y: 0, w: 52, h: 50 }, disc: { cx: 305, cy: 17 } },
	{ rect: { x: 343, y: 0, w: 52, h: 50 }, disc: { cx: 368, cy: 17 } },
	{ rect: { x: 406, y: 0, w: 52, h: 50 }, disc: { cx: 431, cy: 17 } },
	{ rect: { x: 469, y: 0, w: 52, h: 50 }, disc: { cx: 495, cy: 17 } },
	{ rect: { x: 532, y: 0, w: 52, h: 50 }, disc: { cx: 558, cy: 17 } },
	{ rect: { x: 595, y: 0, w: 52, h: 50 }, disc: { cx: 621, cy: 17 } },
	{ rect: { x: 659, y: 0, w: 52, h: 50 }, disc: { cx: 684, cy: 17 } },
	{ rect: { x: 722, y: 0, w: 52, h: 50 }, disc: { cx: 748, cy: 17 } },
]

/**
 * Rails to the North strip geometry, in the strip's own absolute space (the strip image sits at
 * 0,0). Subtract RTTN_SHIFT to get board space, which is where the shifted board group draws.
 */
export const RTTN_CITY_SPOTS = {
	KANSAS_CITY: { rect: { x: 121, y: 191, w: 52, h: 50 }, disc: { cx: 147, cy: 210 } },
	COLUMBIA: { rect: { x: 183, y: 191, w: 52, h: 50 }, disc: { cx: 210, cy: 210 } },
	ST_LOUIS: { rect: { x: 279, y: 191, w: 52, h: 50 }, disc: { cx: 305.5, cy: 209.5 } },
	CHICAGO: { rect: { x: 343, y: 191, w: 52, h: 50 }, disc: { cx: 368.5, cy: 210 } },
	DETROIT: { rect: { x: 470, y: 191, w: 52, h: 50 }, disc: { cx: 495, cy: 209 } },
	CLEVELAND: { rect: { x: 533, y: 191, w: 52, h: 50 }, disc: { cx: 558.25, cy: 209 } },
	PITTSBURGH: { rect: { x: 629, y: 191, w: 52, h: 50 }, disc: { cx: 655, cy: 209 } },
	NEW_YORK_CITY: { rect: { x: 722, y: 191, w: 52, h: 50 }, disc: { cx: 747.5, cy: 209 } },
	MEMPHIS: { rect: { x: 115, y: 127, w: 52, h: 50 }, disc: { cx: 140, cy: 144 } },
	SAN_FRANCISCO: { rect: { x: 163, y: 35, w: 52, h: 50 }, disc: { cx: 188.5, cy: 53 } },
	DENVER: { rect: { x: 310, y: 35, w: 52, h: 50 }, disc: { cx: 336, cy: 53 } },
	MILWAUKEE: { rect: { x: 388, y: 36, w: 52, h: 50 }, disc: { cx: 414, cy: 54 } },
	GREEN_BAY: { rect: { x: 517, y: 36, w: 52, h: 50 }, disc: { cx: 543, cy: 53 } },
	MINNEAPOLIS: { rect: { x: 670, y: 36, w: 52, h: 50 }, disc: { cx: 695.5, cy: 54 } },
	MONTREAL: { rect: { x: 744, y: 82, w: 52, h: 50 }, disc: { cx: 769.5, cy: 100 } },
	TORONTO: { rect: { x: 596, y: 132, w: 52, h: 50 }, disc: { cx: 621, cy: 150 } },
}
/** Town hit squares on the strip (36x36), keyed by RTTN_TRACK town name. */
export const RTTN_TOWN_SPOTS = {
	40: { x: 58, y: 33.5 },
	41: { x: 454.5, y: 62 },
	42: { x: 51, y: 144 },
	43: { x: 1.5, y: 144.5 },
	44: { x: 9, y: 1.5 },
	45: { x: 299, y: 142 },
	46: { x: 240, y: 141 },
	47: { x: 304.5, y: 93 },
	MEM: { x: 121.5, y: 95 },
	SFO: { x: 171, y: 2 },
	DEN: { x: 317.5, y: 1.5 },
	MIL: { x: 396, y: 3 },
	48: { x: 237.5, y: 64.5 },
	49: { x: 234.5, y: 3 },
	50: { x: 450, y: 3 },
	GBY: { x: 525, y: 3 },
	51: { x: 579, y: 49 },
	52: { x: 520, y: 91 },
	53: { x: 616, y: 3 },
	MIN: { x: 678, y: 3 },
	TOR: { x: 603.5, y: 99 },
	54: { x: 647, y: 99 },
	55: { x: 727.5, y: 3 },
	56: { x: 477, y: 142 },
	57: { x: 420.5, y: 142 },
	MON: { x: 751.5, y: 49 },
	58: { x: 676, y: 147.5 },
	59: { x: 726.5, y: 147.5 },
}
/** The tile resting on each medium town. */
export const RTTN_MEDIUM_TOWN_SPOTS = {
	43: { x: 3, y: 114 },
	46: { x: 240, y: 107 },
	52: { x: 521, y: 126 },
	55: { x: 763.5, y: 3 },
	57: { x: 387.5, y: 142 },
	59: { x: 762, y: 149 },
}
/** The two extra station towns, keyed by station index (10 = green, 11 = red). */
export const RTTN_STATION_SPOTS = {
	10: { rect: { x: 59, y: 73, w: 33, h: 33 }, disc: { cx: 75, cy: 89 }, master: { x: 24.5, y: 65 } },
	11: { rect: { x: 456, y: 104, w: 33, h: 33 }, disc: { cx: 473, cy: 120 }, master: { x: 422, y: 95 } },
}

/** Foresight slots: engine [column][row] mapped onto the top-left slots. */
export const FORESIGHT_SLOTS = [
	{ col: 0, row: 0, x: 89.5, y: 195 },
	{ col: 0, row: 1, x: 89.5, y: 235 },
	{ col: 1, row: 0, x: 55.5, y: 195 },
	{ col: 1, row: 1, x: 55.5, y: 235 },
	{ col: 2, row: 0, x: 21.5, y: 195 },
	{ col: 2, row: 1, x: 21.5, y: 235 },
]

/** Job market: worker tiles right-aligned in a 4-wide frame; token marks current row. */
export const JOB_MARKET = {
	x: 9,
	y0: 316,
	rowStep: 39,
	workerW: 33,
	workerH: 39,
	tokenX: 110,
	tokenY0: 319,
}

// ---------------------------------------------------------------------------
// Legal board targets
// ---------------------------------------------------------------------------
export const MOVE_FAMILY = [
	ActionType.MOVE,
	ActionType.MOVE_1_FORWARD,
	ActionType.MOVE_2_FORWARD,
	ActionType.MOVE_3_FORWARD,
	ActionType.MOVE_3_FORWARD_WITHOUT_FEES,
	ActionType.MOVE_4_FORWARD,
	ActionType.MOVE_5_FORWARD,
]

export const BUILD_ACTIONS = [ActionType.PLACE_BUILDING, ActionType.PLACE_CHEAP_BUILDING, ActionType.PLACE_BUILDING_FOR_FREE]

/** Offered by a market UI element rather than a board hotspot. */
export const MARKET_DRAW_ACTIONS = new Set([ActionType.DRAW_2_CATTLE_CARDS])

export const HAZARD_ACTIONS = [
	ActionType.REMOVE_HAZARD,
	ActionType.REMOVE_HAZARD_FOR_FREE,
	ActionType.REMOVE_HAZARD_FOR_2_DOLLARS,
	ActionType.REMOVE_HAZARD_FOR_5_DOLLARS,
]

export const WORKER_ACTIONS = [
	ActionType.HIRE_WORKER,
	ActionType.HIRE_WORKER_PLUS_2,
	ActionType.HIRE_WORKER_MINUS_1,
	ActionType.HIRE_WORKER_MINUS_2,
]

/** Engine-move ranges; MOVE_ENGINE_FORWARD/UP_TO_* get special ranges via engineMoveRange(). */
export const ENGINE_FORWARD = {
	[ActionType.MOVE_ENGINE_1_FORWARD]: [1, 1],
	[ActionType.MOVE_ENGINE_2_FORWARD]: [1, 2],
	[ActionType.PAY_1_DOLLAR_TO_MOVE_ENGINE_1_FORWARD]: [1, 1],
	[ActionType.PAY_2_DOLLARS_TO_MOVE_ENGINE_2_FORWARD]: [1, 2],
	[ActionType.MOVE_ENGINE_AT_MOST_2_FORWARD]: [0, 2],
	[ActionType.MOVE_ENGINE_AT_MOST_3_FORWARD]: [0, 3],
	[ActionType.MOVE_ENGINE_AT_MOST_4_FORWARD]: [0, 4],
	[ActionType.MOVE_ENGINE_2_OR_3_FORWARD]: [2, 3],
}

export const ENGINE_BACKWARD = {
	[ActionType.MOVE_ENGINE_1_BACKWARDS_TO_GAIN_3_DOLLARS]: [1, 1],
	[ActionType.MOVE_ENGINE_AT_LEAST_1_BACKWARDS_AND_GAIN_3_DOLLARS]: [1, 39],
	[ActionType.MOVE_ENGINE_1_BACKWARDS_TO_REMOVE_1_CARD]: [1, 1],
	[ActionType.MOVE_ENGINE_1_BACKWARDS_TO_REMOVE_1_CARD_AND_GAIN_1_DOLLAR]: [1, 1],
	[ActionType.MOVE_ENGINE_2_BACKWARDS_TO_REMOVE_2_CARDS]: [2, 2],
	[ActionType.MOVE_ENGINE_2_BACKWARDS_TO_REMOVE_2_CARDS_AND_GAIN_2_DOLLARS]: [2, 2],
	[ActionType.PAY_1_DOLLAR_AND_MOVE_ENGINE_1_BACKWARDS_TO_GAIN_1_CERTIFICATE]: [1, 1],
	[ActionType.PAY_2_DOLLARS_AND_MOVE_ENGINE_2_BACKWARDS_TO_GAIN_2_CERTIFICATES]: [2, 2],
	[ActionType.EXTRAORDINARY_DELIVERY]: [1, 39],
}

export function engineMoveRange(a, g) {
	const ps = g.currentPlayerState()
	if (a === ActionType.MOVE_ENGINE_FORWARD) return { lo: 0, hi: ps.getNumberOfEngineers(), dir: 1 }
	if (a === ActionType.MOVE_ENGINE_FORWARD_UP_TO_NUMBER_OF_BUILDINGS_IN_WOODS) return { lo: 0, hi: g.getTrail().buildingsInWoods(g.currentPlayer), dir: 1 }
	if (a === ActionType.MOVE_ENGINE_FORWARD_UP_TO_NUMBER_OF_HAZARDS) return { lo: 0, hi: ps.numberOfHazards(), dir: 1 }
	if (ENGINE_FORWARD[a]) return { lo: ENGINE_FORWARD[a][0], hi: ENGINE_FORWARD[a][1], dir: 1 }
	if (ENGINE_BACKWARD[a]) return { lo: ENGINE_BACKWARD[a][0], hi: ENGINE_BACKWARD[a][1], dir: -1 }
	return null
}

export function reachableSpacesFor(a, g) {
	const r = engineMoveRange(a, g)
	if (!r) return new Set()
	const rt = g.getRailroadTrack()
	const from = rt.currentSpace(g.currentPlayer)
	return r.dir === 1 ? rt.reachableSpacesForward(from, r.lo, r.hi) : rt.reachableSpacesBackwards(from, r.lo, r.hi)
}

/**
 * The MOVE-family action a building has armed on the board, with the movement
 * range it allows. Null when nothing is armed. Plain MOVE is not one of these:
 * it is the turn's own mandatory move and is never armed.
 */
export function armedTrailMove(game, liveActions, selected) {
	if (!selected || selected === ActionType.MOVE || !MOVE_FAMILY.includes(selected)) return null
	if (!liveActions.includes(selected)) return null
	return { type: selected, limit: game.moveStepLimit(selected) ?? game.getStepLimit() }
}

/** Spots a building move can reach, used to tell a forced move from a real choice. */
export function trailMoveTargets(game, type) {
	const moves = game.getTrail().possibleMovesFrom(game.currentPlayer, game.playerState(game.currentPlayer).balance, game.moveStepLimit(type) ?? game.getStepLimit(), game.state.players.length)
	// The objective-card move explicitly may not reach Kansas City (RULES 12.3).
	return type === ActionType.MOVE_3_FORWARD_WITHOUT_FEES ? moves.filter((m) => trailMoveAllowed(type, moveDestination(m))) : moves
}

export function moveDestination(m) {
	return m.steps[m.steps.length - 1]
}

/** Dollars a move really costs, counting hand fees paid to other players as well as the bank. */
export function moveTotalCost(move) {
	return move.cost + Object.values(move.playerFees ?? {}).reduce((sum, fee) => sum + fee, 0)
}

/** The fee actually paid on each step of a route and the running total, matching Trail.buildMove. */
export function routeStepFees(game, steps) {
	let remaining = game.playerState(game.currentPlayer).balance
	let cumulative = 0
	return steps.map((name) => {
		const loc = game.getTrail().getLocation(name)
		let fee = 0
		// Own private buildings never charge a hand fee; neutral buildings have no hand.
		if (!(loc.kind === "BUILDING" && loc.building && (loc.building.player === null || loc.building.player === game.currentPlayer)))
			fee = Math.min(remaining, handFee(loc.getHand(game.edition), game.state.players.length))
		remaining -= fee
		cumulative += fee
		return { fee, cumulative }
	})
}

/** Cheapest route to each destination, preferring fewer steps when the total cost ties. */
export function cheapestMovePerDestination(moves) {
	const out = new Map()
	const totals = new Map()
	for (const move of moves) {
		const to = moveDestination(move)
		const total = moveTotalCost(move)
		const best = out.get(to)
		if (!best || total < totals.get(to) || (total === totals.get(to) && move.steps.length < best.steps.length)) {
			out.set(to, move)
			totals.set(to, total)
		}
	}
	return out
}

/** The objective-card move explicitly may not reach Kansas City (RULES 12.3). */
export function trailMoveAllowed(type, destination) {
	return !(type === ActionType.MOVE_3_FORWARD_WITHOUT_FEES && destination === "KANSAS_CITY")
}

/** Trade with the Indians must pay a negative teepee value in full. */
export function canAffordTrade(location, balance) {
	const reward = location?.def?.reward ?? 0
	return reward >= 0 || balance >= -reward
}

/** The 1st-edition remove-card auxiliaries need a real hand card to remove. */
export function auxiliaryCardsToRemove(action) {
	if (action === ActionType.MOVE_ENGINE_1_BACKWARDS_TO_REMOVE_1_CARD) return 1
	if (action === ActionType.MOVE_ENGINE_2_BACKWARDS_TO_REMOVE_2_CARDS) return 2
	return 0
}

/**
 * Price tag for a cattle-market card: cheapest single buy within the remaining
 * cowboys. No cowboy-compatible single option is shown as a red dash, so the
 * player can tell "too many cowboys" apart from "not enough dollars".
 */
export function cattlePrice(card, cowboysRemaining, balance) {
	const singles = (CATTLE_COSTS[card.value] ?? []).filter((c) => !c.pair)
	if (!singles.length) return null
	const withinCowboys = singles.filter((c) => c.cowboys <= cowboysRemaining)
	if (!withinCowboys.length) return { text: "—", affordable: false }
	const cheapest = Math.min(...withinCowboys.map((c) => c.dollars))
	return { text: `$${cheapest}`, affordable: balance >= cheapest }
}

/** True when ending the move here leaves only one single auxiliary action in phase B. */
export function singleAuxiliaryOnly(location, player) {
	if (!location) return false
	if (location.hazard || location.teepee) return true
	return location.kind === "BUILDING" && !!location.building && location.building.player !== null && location.building.player !== player
}

/** The spots walked between two adjacent spots of a route, filled in with the empty ones. */
function trailGap(trail, from, to) {
	if (from === to) return [from]
	const walk = (cur, acc) => {
		for (const n of trail.getLocation(cur).next) {
			if (n === to) return [...acc, n]
			if (trail.getLocation(n).isEmpty()) {
				const tail = walk(n, [...acc, n])
				if (tail) return tail
			}
		}
		return null
	}
	return walk(from, [from])
}

/**
 * Every spot walked for a move: its steps plus the empty spots the engine passes
 * through for free between them. Null when the steps do not join up.
 */
export function trailRoute(trail, from, steps) {
	const route = [from]
	let cur = from
	for (const step of steps) {
		const gap = trailGap(trail, cur, step)
		if (!gap) return null
		route.push(...gap.slice(1))
		cur = step
	}
	return route
}

/** View-side preview of Game.placeBuilding: are the craftsmen and dollars there? */
export function canPlaceBuilding(g, player, loc, building, action) {
	if (loc.building && loc.building.player !== player) return false
	const info = playerBuildingInfo(building, g.edition)
	if (!info) return false
	const ps = g.playerState(player)
	if (!ps.buildings.includes(building)) return false
	let needed = info.craftsmen
	if (loc.building) {
		const existing = playerBuildingInfo(loc.building.name, g.edition)
		if (!existing || existing.craftsmen >= info.craftsmen) return false
		needed = info.craftsmen - existing.craftsmen
	}
	const perCraftsman = action === ActionType.PLACE_BUILDING_FOR_FREE ? 0 : action === ActionType.PLACE_CHEAP_BUILDING ? 1 : 2
	return needed <= ps.getNumberOfCraftsmen() && needed * perCraftsman <= ps.balance
}

/** Dollars an action charges the player, from the cases in Game.execute. */
const ACTION_DOLLARS = {
	PAY_1_DOLLAR_TO_MOVE_ENGINE_1_FORWARD: 1,
	PAY_2_DOLLARS_TO_MOVE_ENGINE_2_FORWARD: 2,
	PAY_1_DOLLAR_AND_MOVE_ENGINE_1_BACKWARDS_TO_GAIN_1_CERTIFICATE: 1,
	PAY_2_DOLLARS_AND_MOVE_ENGINE_2_BACKWARDS_TO_GAIN_2_CERTIFICATES: 2,
	REMOVE_HAZARD: 7,
	REMOVE_HAZARD_FOR_2_DOLLARS: 2,
	REMOVE_HAZARD_FOR_5_DOLLARS: 5,
}
const BROWN_CATTLE = [CattleType.AYRSHIRE, CattleType.BROWN_SWISS, CattleType.HOLSTEIN]

/**
 * View-side preview of what Game.execute rejects: no dollars left, or the card
 * the action discards is not in hand. Unaffordable building action areas are
 * drawn orange instead of failing on the click.
 */
export function canAffordAction(g, action) {
	const ps = g.currentPlayerState()
	if ((ACTION_DOLLARS[action] ?? 0) > ps.balance) return false
	const cattle = ps.hand.filter(isCattleCard)
	const has = (type) => cattle.some((c) => c.type === type)
	switch (action) {
		case ActionType.DISCARD_1_GUERNSEY:
		case ActionType.DISCARD_1_GUERNSEY_TO_GAIN_4_DOLLARS:
			return has(CattleType.GUERNSEY)
		case ActionType.DISCARD_1_DUTCH_BELT_TO_GAIN_2_DOLLARS:
		case ActionType.DISCARD_1_DUTCH_BELT_TO_GAIN_3_DOLLARS:
		case ActionType.DISCARD_1_DUTCH_BELT_TO_MOVE_ENGINE_2_FORWARD:
			return has(CattleType.DUTCH_BELT)
		case ActionType.DISCARD_1_BLACK_ANGUS_TO_GAIN_2_DOLLARS:
		case ActionType.DISCARD_1_BLACK_ANGUS_TO_GAIN_2_CERTIFICATES:
			return has(CattleType.BLACK_ANGUS)
		case ActionType.DISCARD_1_JERSEY_TO_GAIN_2_DOLLARS:
		case ActionType.DISCARD_1_JERSEY_TO_GAIN_4_DOLLARS:
		case ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE:
		case ActionType.DISCARD_1_JERSEY_TO_GAIN_2_CERTIFICATES:
		case ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE_AND_2_DOLLARS:
		case ActionType.DISCARD_1_JERSEY_TO_MOVE_ENGINE_1_FORWARD:
		case ActionType.DISCARD_1_JERSEY_FOR_SINGLE_AUXILIARY_ACTION:
			return has(CattleType.JERSEY)
		case ActionType.DISCARD_1_HOLSTEIN_TO_GAIN_10_DOLLARS:
			return has(CattleType.HOLSTEIN)
		case ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS:
			return cattle.some((c) => BROWN_CATTLE.includes(c.type))
		case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE:
		case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_3_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND:
		case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_6_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND:
			return cattle.length > 0
		case ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS:
		case ActionType.DISCARD_PAIR_TO_GAIN_4_DOLLARS: {
			const counts = {}
			for (const c of cattle) counts[c.type] = (counts[c.type] ?? 0) + 1
			return Object.values(counts).some((n) => n >= 2)
		}
		case ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES:
			return ps.hand.some(isObjectiveCard)
		case ActionType.HIRE_WORKER:
		case ActionType.HIRE_WORKER_PLUS_2:
		case ActionType.HIRE_WORKER_MINUS_1:
		case ActionType.HIRE_WORKER_MINUS_2:
			return cheapestHire(g, action) <= ps.balance
		case ActionType.PLACE_BUILDING:
		case ActionType.PLACE_CHEAP_BUILDING:
		case ActionType.PLACE_BUILDING_FOR_FREE:
			return [...g.getTrail().locations.values()].some(
				(loc) =>
					loc.kind === "BUILDING" &&
					(!loc.building || loc.building.player === ps.player) &&
					ps.buildings.some((b) => canPlaceBuilding(g, ps.player, loc, b, action)),
			)
	}
	return true
}

/** Pure certificate-gain actions that do nothing while the next space is covered by a disc. */
const CERTIFICATE_GAIN_ACTIONS = new Set([
	ActionType.GAIN_1_CERTIFICATE,
	ActionType.GAIN_2_CERTIFICATES,
	ActionType.MAX_CERTIFICATES,
	ActionType.GAIN_1_CERTIFICATE_PER_BELL,
	ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE,
	ActionType.DISCARD_1_JERSEY_TO_GAIN_2_CERTIFICATES,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE,
	ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES,
	ActionType.DISCARD_1_BLACK_ANGUS_TO_GAIN_2_CERTIFICATES,
])

/** True when a certificate-only action cannot advance the marker past the current certificate limit. */
export function certificateGainBlocked(g, action) {
	if (!CERTIFICATE_GAIN_ACTIONS.has(action)) return false
	const ps = g.currentPlayerState()
	return ps.tempCertificates >= ps.getTempCertificateLimit()
}

/** Cheapest worker left on the job market for a hire action, including its cost modifier. */
function cheapestHire(g, action) {
	const jm = g.getJobMarket()
	const mod = action === ActionType.HIRE_WORKER_PLUS_2 ? 2 : action === ActionType.HIRE_WORKER_MINUS_1 ? -1 : action === ActionType.HIRE_WORKER_MINUS_2 ? -2 : 0
	let cheapest = Infinity
	jm.rows.forEach((row, i) => {
		if (i < jm.currentRowIndex && row.workers.length) cheapest = Math.min(cheapest, JOB_MARKET_COST[i] + mod)
	})
	return cheapest
}

const REMOVE_CARD_CATTLE = new Set([CattleType.AYRSHIRE, CattleType.BROWN_SWISS, CattleType.HOLSTEIN])
const BRANCHLET_CATTLE = new Set([CattleType.GUERNSEY, CattleType.BLACK_ANGUS, CattleType.DUTCH_BELT])

/**
 * Live actions a click on `card` can perform. Returned in the engine's
 * possible-action order so the caller can open a chooser when there is more
 * than one.
 */
export function cardActionsFor(card, hand, liveActions) {
	if (!card) return []
	const cattle = isCattleCard(card)
	const objective = isObjectiveCard(card)
	const cards = hand ?? []
	const out = []
	for (const a of liveActions) {
		switch (a) {
			case ActionType.DISCARD_CARD:
			case ActionType.REMOVE_CARD:
				out.push(a)
				break
			case ActionType.UPGRADE_SIMMENTAL:
				if (cattle && card.type === CattleType.SIMMENTAL) out.push(a)
				break
			case ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES:
			case ActionType.PLAY_OBJECTIVE_CARD:
				if (objective) out.push(a)
				break
			case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE:
			case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_3_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND:
			case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_6_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND:
				if (cattle) out.push(a)
				break
			case ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS:
				if (cattle && REMOVE_CARD_CATTLE.has(card.type)) out.push(a)
				break
			case ActionType.DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET:
				if (cattle && BRANCHLET_CATTLE.has(card.type)) out.push(a)
				break
			case ActionType.DISCARD_1_JERSEY_TO_GAIN_2_DOLLARS:
			case ActionType.DISCARD_1_JERSEY_TO_GAIN_4_DOLLARS:
			case ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE:
			case ActionType.DISCARD_1_JERSEY_TO_GAIN_2_CERTIFICATES:
			case ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE_AND_2_DOLLARS:
			case ActionType.DISCARD_1_JERSEY_FOR_SINGLE_AUXILIARY_ACTION:
			case ActionType.DISCARD_1_JERSEY_TO_MOVE_ENGINE_1_FORWARD:
				if (cattle && card.type === CattleType.JERSEY) out.push(a)
				break
			case ActionType.DISCARD_1_GUERNSEY:
			case ActionType.DISCARD_1_GUERNSEY_TO_GAIN_4_DOLLARS:
				if (cattle && card.type === CattleType.GUERNSEY) out.push(a)
				break
			case ActionType.DISCARD_1_BLACK_ANGUS_TO_GAIN_2_DOLLARS:
			case ActionType.DISCARD_1_BLACK_ANGUS_TO_GAIN_2_CERTIFICATES:
				if (cattle && card.type === CattleType.BLACK_ANGUS) out.push(a)
				break
			case ActionType.DISCARD_1_DUTCH_BELT_TO_GAIN_2_DOLLARS:
			case ActionType.DISCARD_1_DUTCH_BELT_TO_GAIN_3_DOLLARS:
			case ActionType.DISCARD_1_DUTCH_BELT_TO_MOVE_ENGINE_2_FORWARD:
				if (cattle && card.type === CattleType.DUTCH_BELT) out.push(a)
				break
			case ActionType.DISCARD_1_HOLSTEIN_TO_GAIN_10_DOLLARS:
				if (cattle && card.type === CattleType.HOLSTEIN) out.push(a)
				break
			case ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS:
			case ActionType.DISCARD_PAIR_TO_GAIN_4_DOLLARS:
				if (cattle && cards.filter((c) => c.type === card.type && isCattleCard(c)).length > 1) out.push(a)
				break
		}
	}
	return out
}

// ---------------------------------------------------------------------------
// Building activation (board-integrated actions)
// ---------------------------------------------------------------------------

/** Actions that need a target/choice before the engine can perform them. */
export const NEEDS_PARAMS = new Set([
	ActionType.MOVE,
	ActionType.MOVE_1_FORWARD,
	ActionType.MOVE_2_FORWARD,
	ActionType.MOVE_3_FORWARD,
	ActionType.MOVE_3_FORWARD_WITHOUT_FEES,
	ActionType.MOVE_4_FORWARD,
	ActionType.MOVE_5_FORWARD,
	ActionType.DELIVER_TO_CITY,
	ActionType.HIRE_WORKER,
	ActionType.HIRE_WORKER_PLUS_2,
	ActionType.HIRE_WORKER_MINUS_1,
	ActionType.HIRE_WORKER_MINUS_2,
	ActionType.BUY_CATTLE,
	ActionType.PLACE_BUILDING,
	ActionType.PLACE_CHEAP_BUILDING,
	ActionType.PLACE_BUILDING_FOR_FREE,
	ActionType.USE_ADJACENT_BUILDING,
	ActionType.REMOVE_HAZARD,
	ActionType.REMOVE_HAZARD_FOR_FREE,
	ActionType.REMOVE_HAZARD_FOR_2_DOLLARS,
	ActionType.REMOVE_HAZARD_FOR_5_DOLLARS,
	ActionType.TRADE_WITH_TRIBES,
	ActionType.APPOINT_STATION_MASTER,
	ActionType.DOWNGRADE_STATION,
	ActionType.UPGRADE_ANY_STATION_BEHIND_ENGINE,
	ActionType.TAKE_BREEDING_VALUE_3_CATTLE_CARD,
	ActionType.DISCARD_CARD,
	ActionType.REMOVE_CARD,
	ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES,
	ActionType.PLAY_OBJECTIVE_CARD,
	// The objective card is chosen from the display on the objectives market.
	ActionType.TAKE_OBJECTIVE_CARD,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_3_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_6_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND,
	ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS,
	ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS,
	ActionType.DISCARD_PAIR_TO_GAIN_4_DOLLARS,
	ActionType.PLACE_BRANCHLET,
])

/** The local action tree a placed building offers the current player. */
function buildingLocalAction(loc, game) {
	const b = loc.building
	if (!b) return null
	const ps = game.currentPlayerState()
	return b.player === null ? neutralBuildingAction(b.name, ps.getNumberOfCowboys()) : playerBuildingAction(b.name, game.edition, ps.getNumberOfCowboys())
}

/**
 * What building interaction, if any, is available for a location right now:
 *   { mode: "activate", options:[ActionType...] }  -> the player is on/at it
 *   { mode: "adjacent", options:[USE_ADJACENT_BUILDING] } -> it can be used from an adjacent spot
 * Returns null when the building cannot be interacted with.
 */
export function buildingInteraction(locName, game, liveActions) {
	const loc = game.getTrail().getLocation(locName)
	if (!loc || loc.kind !== "BUILDING" || !loc.building) return null
	const ps = game.currentPlayerState()
	const current = game.getTrail().currentLocation(game.currentPlayer)
	const last = ps.getLastActivatedLocation()
	const here = locName === current || locName === last

	if (here) {
		const local = buildingLocalAction(loc, game)
		const offered = new Set(local ? local.getPossibleActions() : [])
		const layoutActions = [...offered]
		// The location bonus has its own printed area, outside the building's panels.
		if (loc.riskAction) offered.add(loc.riskAction)
		const options = [...offered].filter((a) => liveActions.includes(a))
		if (options.length) return { mode: "activate", location: locName, options, layoutActions }
	}
	// 8b/6b copy from the building that was actually activated last, not the cattleman's spot.
	const adjacentFrom = last ?? current
	if (liveActions.includes(ActionType.USE_ADJACENT_BUILDING) && game.getTrail().getAdjacentLocations(adjacentFrom).includes(locName)) {
		const local = buildingLocalAction(loc, game)
		if (local?.canPerform(ActionType.USE_ADJACENT_BUILDING) && ps.locationsActivatedInTurn.includes(locName)) return null
		return { mode: "adjacent", location: locName, options: [ActionType.USE_ADJACENT_BUILDING], layoutActions: [ActionType.USE_ADJACENT_BUILDING] }
	}
	return null
}

/** Live location bonuses attached to this building, excluding adjacent-copy targets. */
export function buildingBonusActions(locName, game, liveActions) {
	const inter = buildingInteraction(locName, game, liveActions)
	const bonus = game.getTrail().getLocation(locName)?.riskAction
	return inter?.mode === "activate" && bonus && inter.options.includes(bonus) ? [bonus] : []
}

/** Every building action currently reachable through a board interaction. */
export function activeBuildingActions(game, liveActions) {
	const set = new Set()
	for (const [name, loc] of game.getTrail().locations) {
		if (loc.kind !== "BUILDING" || !loc.building) continue
		const inter = buildingInteraction(name, game, liveActions)
		if (inter) for (const a of inter.options) if (!MARKET_DRAW_ACTIONS.has(a)) set.add(a)
	}
	return set
}

/**
 * Building local actions whose targets stay dark until the player clicks their
 * printed region. `focus` is { location, action } from the clicked region.
 */
export function unfocusedBuildingActions(game, liveActions, focus) {
	const ps = game.currentPlayerState()
	const current = game.getTrail().currentLocation(game.currentPlayer)
	const last = ps.getLastActivatedLocation()
	for (const locName of [current, last]) {
		if (!locName) continue
		const inter = buildingInteraction(locName, game, liveActions)
		if (!inter || inter.mode !== "activate") continue
		const focusedAction = focus && focus.location === inter.location ? focus.action : null
		// Cattle market actions run from the market below the board, not a map region.
		return inter.options.filter((a) => a !== focusedAction && a !== ActionType.BUY_CATTLE && a !== ActionType.DRAW_2_CATTLE_CARDS)
	}
	return []
}

/** Live actions whose targets/choices may light up right now. */
export function focusedActions(game, liveActions, focus) {
	const waiting = new Set(unfocusedBuildingActions(game, liveActions, focus))
	return liveActions.filter((a) => !waiting.has(a))
}

/**
 * A station upgrade whose station is already known (the current turnout or the
 * station town just branched onto). Returns the direct-disc offer so the UI can
 * skip the pointless station click: clicking the player-board disc pays and
 * places it in one step. Unaffordable or downgrade-only upgrades return null
 * and keep the map station click as the fallback.
 */
export function stationUpgradeByDisc(game, liveActions) {
	const ps = game.currentPlayerState()
	const rt = game.getRailroadTrack()
	let action = null
	let stationIndex = -1
	if (liveActions.includes(ActionType.UPGRADE_STATION)) {
		action = ActionType.UPGRADE_STATION
		stationIndex = rt.stations.findIndex((s) => s.space === rt.currentSpace(game.currentPlayer))
	} else if (liveActions.includes(ActionType.UPGRADE_STATION_TOWN)) {
		action = ActionType.UPGRADE_STATION_TOWN
		const index = rt.stationForTown(ps.lastPlacedBranchlet)
		stationIndex = typeof index === "number" ? index : -1
	}
	if (stationIndex < 0) return null
	const station = rt.stations[stationIndex]
	if (!station || station.upgradedBy.includes(game.currentPlayer) || ps.balance < station.cost) return null
	const balance = ps.balance - station.cost
	const rttn = game.isRailsToTheNorth()
	const canUnlock = (u) => {
		const info = UNLOCKABLE_INFO[u]
		return !!info && (ps.unlocked[u] ?? 0) < info.count && balance >= info.cost && (u !== Unlockable.AUX_DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET || rttn)
	}
	const canRemove = (colors) => Object.values(Unlockable).some((u) => colors.includes(UNLOCKABLE_INFO[u].discColor) && canUnlock(u))
	let unlock = null
	if (canRemove(station.discColors)) unlock = station.discColors.includes(DiscColor.BLACK) ? ActionType.UNLOCK_BLACK_OR_WHITE : ActionType.UNLOCK_WHITE
	else if (canRemove([DiscColor.BLACK])) unlock = ActionType.UNLOCK_BLACK_OR_WHITE
	if (!unlock) return null
	return { action, station, unlock }
}

/** The one-click upgrade/unlock pair for a player-board disc, or null when that disc is not eligible. */
export function stationUpgradeDiscAction(game, offer, disc) {
	if (!offer || !disc) return null
	const ps = game.currentPlayerState()
	const info = UNLOCKABLE_INFO[disc.u]
	if (!info || (ps.unlocked[disc.u] ?? 0) !== disc.nth - 1) return null
	if (ps.balance - offer.station.cost < info.cost) return null
	if (offer.unlock === ActionType.UNLOCK_WHITE && info.discColor !== DiscColor.WHITE) return null
	if (disc.u === Unlockable.AUX_DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET && !game.isRailsToTheNorth()) return null
	return { type: offer.action, unlock: offer.unlock }
}

/** Printed action regions used by both the trail and its enlarged building preview. */
export function buildingActionRegions(name, rect, inter, game) {
	if (!inter) return []
	const actions = inter.options
	const allActions = inter.layoutActions
	// Coordinates follow the dividers on the 376px tile artwork, shared by every colour.
	const second = game.edition === "SECOND"
	const dividers = {
		A: 132, B: 155, C: 184, D: 214, E: 199, F: 199, G: 191,
		"1b": 185, "2a": 185, "2b": second ? 190 : 193,
		"3a": 185, "3b": 182, "4a": 182, "4b": 182,
		"5a": second ? 183 : 205, "5b": 185, "6a": second ? 183 : 185,
		"8a": 192, "9a": 192, "10a": 192, "10b": 192,
		"11a": 188, "12a": second ? 190 : 185, "12b": 189, "13a": second ? 190 : 189, "13b": second ? 190 : 189,
	}
	const x = (value) => rect.x + rect.w * value / 376
	const y = (value) => rect.y + rect.h * value / 376
	const left = 32, right = 344, top = 176, bottom = 344
	const middle = dividers[name]
	const polygon = (points) => points.map(([px, py]) => `${x(px)},${y(py)}`).join(" ")
	const panel = (x1, x2) => polygon([[x1, top], [x2, top], [x2, bottom], [x1, bottom]])
	let groups
	let shapes

	if (inter.mode === "activate" && second && name === "13a") {
		groups = [[0], [1], [2]]
		shapes = [panel(left, 136), panel(136, 240), panel(240, right)]
	} else if (inter.mode === "activate" && name === "11a" && second) {
		groups = [[0], [0]]
		shapes = [panel(left, middle), panel(middle, right)]
	} else if (inter.mode === "adjacent" || allActions.length <= 1) {
		groups = [[0]]
		shapes = [panel(left, right)]
	} else if (name === "A") {
		groups = [[0], [1], [2]]
		shapes = [panel(left, middle), panel(middle, 242), panel(242, right)]
	} else if (name === "C") {
		groups = [[0], [1], [2]]
		shapes = [
			polygon([[left, top], [179, top], [left, 340]]),
			polygon([[179, top], [middle, top], [middle, bottom], [left, bottom], [left, 340]]),
			panel(middle, right),
		]
	} else if (["D", "8a"].includes(name)) {
		groups = [[0], [1], [2]]
		// Extend each printed slash to the edges of its action panel.
		const [leftY, rightY] = name === "D" ? [303, 222] : [316, 221]
		shapes = [
			polygon([[left, top], [middle, top], [middle, rightY], [left, leftY]]),
			polygon([[left, leftY], [middle, rightY], [middle, bottom], [left, bottom]]),
			panel(middle, right),
		]
	} else if (name === "10b") {
		groups = [[0], [1], [2]]
		const horizontal = 256
		shapes = [
			polygon([[left, top], [middle, top], [middle, horizontal], [left, horizontal]]),
			polygon([[left, horizontal], [middle, horizontal], [middle, bottom], [left, bottom]]),
			panel(middle, right),
		]
	} else if (["2a", "E"].includes(name)) {
		groups = [[0], allActions.map((_, index) => index).slice(1)]
		shapes = [panel(left, middle), panel(middle, right)]
	} else if (name === "4b") {
		const moveIndex = allActions.findIndex((action) => action === ActionType.MOVE_3_FORWARD)
		groups = [allActions.map((_, index) => index).filter((index) => index !== moveIndex), [moveIndex]]
		shapes = [panel(left, middle), panel(middle, right)]
	} else {
		groups = name === "2b" && second ? [[1], [0]] : [[0], [1]]
		shapes = [panel(left, middle), panel(middle, right)]
	}

	return groups
		.map((slots, index) => ({
			points: shapes[index],
			actions: slots.map((slot) => allActions[slot]).filter((action) => actions.includes(action)),
		}))
		.filter((region) => region.actions.length)
		.map((region) => ({
			...region,
			affordable: region.actions.some((a) => canAffordAction(game, a)),
			blocked: region.actions.every((a) => certificateGainBlocked(game, a)),
		}))
}
