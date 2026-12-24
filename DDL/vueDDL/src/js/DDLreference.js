/**
 * Static reference data for Duck Dealer.
 *
 * Board coordinates are in the 1800 x 1200 space of the redesigned board;
 * the board image is drawn with the same viewBox, so everything lines up.
 *
 * Goods ids are stable and must not be reordered: they are saved in gameData.
 */

import i18n from "../i18n.js"
import { ROAD_CELLS, JUNCTION_CELLS } from "./DDLroadCells.js"

const t = i18n.global.t

// Accounts allowed to act for any seat. Server rights come from Profile.is_game_admin.
export { SUPER_USERS } from "../../../../Lobby/static/Lobby/common/superUsers.js"
export const DEBUG_USERS = []
export const BOT_NAME = "DdlBot"

// Player colours (index -> colour)
export const BLACK = 0
export const BLUE = 1
export const GREEN = 2
export const GREY = 3
export const RED = 4
export const YELLOW = 5

export const ALL_COLOURS = [BLACK, BLUE, GREEN, GREY, RED, YELLOW]

export const COLOUR_HEX = ["#333333", "#334CCC", "#4C9726", "#7F7F7F", "#CC3333", "#CCBF33"]

// Phases (mirror DDLconstants.py)
export const PHASE_SETUP = 0
export const PHASE_MAIN = 1
export const PHASE_GAME_OVER = 2
export const MAIN_PHASES = [PHASE_SETUP, PHASE_MAIN]
export const ALL_PHASES = [PHASE_SETUP, PHASE_MAIN, PHASE_GAME_OVER]

// Starting options (mirror DDLconstants.py)
export const SO_AUCTION = 1
export const SO_TRAINING_GAME = 102

// Starting piece counts (mirror DDLrules.createInitialState)
export const STARTING_CUBES = 30
export const STARTING_PRIVILEGES = 10

// Turn states, local only (not saved in gameflow.phase)
export const TURN_SETUP_AUCTION = "AUCTION"
export const TURN_SETUP_TIEBREAK = "TIEBREAK"
export const TURN_SETUP_POSITION = "SETUP_POSITION"
export const TURN_SETUP_GEAR = "SETUP_GEAR"
export const TURN_SETUP_PLANET = "SETUP_PLANET"
export const TURN_CHOOSE = "CHOOSE"
export const TURN_ACTION = "ACTION"
export const TURN_GAME_OVER = "GAME_OVER"

// Action sub-states
export const ACT_NONE = 0
export const ACT_PLACE_HIGHWAYS = 1
export const ACT_MOVE = 2
export const ACT_BUILD = 3
export const ACT_TRADE = 4
export const ACT_PATHWAY = 5
export const ACT_EXPLORE = 6
export const ACT_TRADE_OFFER = 7

// History system events (0-15). Actions use actionCode(ActionType) from HIST_ACTION_BASE.
export const HIST_NEW_GAME = 0
export const HIST_END_TURN = 1
export const HIST_SKIP_TURN = 2
export const HIST_GAME_END = 3
export const HIST_AUCTION = 4
export const HIST_MISSING = 5
export const HIST_REWIND = 6

export const HIST_ACTION_BASE = 16
export const ActionType = Object.freeze({
	SETUP_GEAR: "SETUP_GEAR",
	SETUP_PLANET: "SETUP_PLANET",
	SETUP_POSITION: "SETUP_POSITION",
	COLLECT_ENERGY: "COLLECT_ENERGY",
	ACTION_START: "ACTION_START",
	PLACE_HIGHWAY: "PLACE_HIGHWAY",
	MOVE: "MOVE",
	EXPLORE: "EXPLORE",
	PLACE_PATHWAYS: "PLACE_PATHWAYS",
	USE_PATHWAY: "USE_PATHWAY",
	BUILD_FACTORY: "BUILD_FACTORY",
	BUILD_SITE: "BUILD_SITE",
	CLAIM_PRIVILEGE: "CLAIM_PRIVILEGE",
	TRADE_MINE: "TRADE_MINE",
	TRADE_FACTORY: "TRADE_FACTORY",
	TRADE_CONSUMER: "TRADE_CONSUMER",
	BUY_GEAR: "BUY_GEAR",
	PROPOSE_TRADE: "PROPOSE_TRADE",
	ACCEPT_TRADE: "ACCEPT_TRADE",
	DECLINE_TRADE: "DECLINE_TRADE",
	DISCARD_CARGO: "DISCARD_CARGO",
	DISCARD_ENERGY: "DISCARD_ENERGY",
	START_MOVEMENT: "START_MOVEMENT",
	STOP_MOVEMENT: "STOP_MOVEMENT",
	QUEUE_ADD: "QUEUE_ADD",
	QUEUE_REMOVE: "QUEUE_REMOVE",
	QUEUE_CLEAR: "QUEUE_CLEAR",
})
export const ACTION_VALUES = Object.values(ActionType)
export const ACTION_CODE = Object.fromEntries(ACTION_VALUES.map((action, index) => [action, HIST_ACTION_BASE + index]))
export const ACTION_BY_CODE = Object.fromEntries(ACTION_VALUES.map((action, index) => [action, HIST_ACTION_BASE + index]).map(([action, code]) => [code, action]))
export function actionCode(action) {
	return ACTION_CODE[action]
}
export function actionTypeByCode(code) {
	return ACTION_BY_CODE[code] ?? null
}

/** Fixed parameter order for compact history actions. Append only; the stored mask is a bitmask of these indexes. */
export const ACTION_PARAM_KEYS = [
	"gear",
	"planet",
	"position",
	"turn",
	"colour",
	"count",
	"shortage",
	"gains",
	"fromQueue",
	"reuseHighwayNode",
	"node",
	"free",
	"path",
	"from",
	"column",
	"tile",
	"pathways",
	"factory",
	"points",
	"randomGood",
	"gearSlot",
	"kind",
	"sourcePlanet",
	"sourceKind",
	"good",
	"to",
	"give",
	"receive",
	"tradeId",
	"index",
]
export const ACTION_PARAM_BIT = Object.fromEntries(ACTION_PARAM_KEYS.map((key, index) => [key, 1 << index]))

// Vote topics (mirror Lobby.sharedFunctions.constants)
export const DELETE_VOTE_TOPIC = "delete_game_votes"
export const STATS_EXCLUDE_VOTE_TOPIC = "stats_exclude_votes"

// Energy
export const RED_ENERGY = 0
export const YELLOW_ENERGY = 1
export const BLUE_ENERGY = 2
export const ENERGY_NAMES = ["Movement", "Build", "Trade"]
export const ENERGY_COLOURS = ["red", "gold", "blue"]
export const ENERGY_HEX = ["#d33a3a", "#e0b528", "#2f6fd0"]
export const ENERGY_STOCK_PER_COLOUR = 40

// Goods ------------------------------------------------------------------
// 0-4 primary, 5-9 intermediate, 10-12 ten-point final, 13-16 thirty-point final.
export const GOODS = [
	{ id: 0, key: "duck", name: "Yellow Duck", img: "duck.png", tier: 0 },
	{ id: 1, key: "beads", name: "Plastic Beads", img: "beads.png", tier: 0 },
	{ id: 2, key: "paint", name: "Blue Paint", img: "paint.png", tier: 0 },
	{ id: 3, key: "phone", name: "Phone Box", img: "phone.png", tier: 0 },
	{ id: 4, key: "tower", name: "Solar Panels", img: "tower.png", tier: 0 },
	{ id: 5, key: "radio", name: "Modern Radio", img: "radio.png", tier: 1 },
	{ id: 6, key: "stealthduck", name: "Stealth Duck", img: "stealthduck.png", tier: 1 },
	{ id: 7, key: "accelerator", name: "Linear Accelerator", img: "accelerator.png", tier: 1 },
	{ id: 8, key: "pills", name: "Diet Pills", img: "pills.png", tier: 1 },
	{ id: 9, key: "satellite", name: "Satellite", img: "satellite.png", tier: 1 },
	{ id: 10, key: "art", name: "Modern Art", img: "art.png", tier: 2, value: 10 },
	{ id: 11, key: "science", name: "Science", img: "science.png", tier: 2, value: 10 },
	{ id: 12, key: "coins", name: "Economics", img: "coins.png", tier: 2, value: 10 },
	{ id: 13, key: "religion", name: "Religion", img: "religion.png", tier: 3, value: 30 },
	{ id: 14, key: "politics", name: "Politics", img: "politics.png", tier: 3, value: 30 },
	{ id: 15, key: "medicine", name: "Medicine", img: "medicine.png", tier: 3, value: 30 },
	{ id: 16, key: "military", name: "Military", img: "military.png", tier: 3, value: 30 },
]

export const PRIMARY_GOODS = GOODS.filter((g) => g.tier === 0).map((g) => g.id)
export const INTERMEDIATE_GOODS = GOODS.filter((g) => g.tier === 1).map((g) => g.id)
export const FINAL_GOODS = GOODS.filter((g) => g.tier >= 2)
export const GOODS_BY_ID = Object.fromEntries(GOODS.map((g) => [g.id, g]))

export function goodName(id) {
	return GOODS_BY_ID[id] ? t("goods." + GOODS_BY_ID[id].key) : "?"
}

export function goodValue(id) {
	const g = GOODS_BY_ID[id]
	return g && g.value ? g.value : 0
}

// Factories ---------------------------------------------------------------
// tier 1 = intermediate factory, tier 2 = 10-point final, tier 3 = 30-point final.
export const FACTORY_TYPES = [
	{ id: 0, key: "radio", tier: 1, input: [3, 0], output: 5, points: 10, copies: 2 },
	{ id: 1, key: "stealthduck", tier: 1, input: [2, 0], output: 6, points: 10, copies: 2 },
	{ id: 2, key: "accelerator", tier: 1, input: [4, 1], output: 7, points: 10, copies: 2 },
	{ id: 3, key: "pills", tier: 1, input: [1, 2], output: 8, points: 10, copies: 2 },
	{ id: 4, key: "satellite", tier: 1, input: [3, 4], output: 9, points: 10, copies: 2 },
	{ id: 5, key: "art", tier: 2, input: [9, 5], output: 10, points: 25, copies: 2 },
	{ id: 6, key: "science", tier: 2, input: [7, 0], output: 11, points: 25, copies: 2 },
	{ id: 7, key: "coins", tier: 2, input: [1, 5], output: 12, points: 25, copies: 2 },
	{ id: 8, key: "religion", tier: 3, input: [6, 5], output: 13, points: 50, copies: 2 },
	{ id: 9, key: "politics", tier: 3, input: [9, 2], output: 14, points: 50, copies: 2 },
	{ id: 10, key: "medicine", tier: 3, input: [1, 7], output: 15, points: 50, copies: 2 },
	{ id: 11, key: "military", tier: 3, input: [7, 9], output: 16, points: 50, copies: 2 },
]

export const FACTORIES_BY_ID = Object.fromEntries(FACTORY_TYPES.map((f) => [f.id, f]))

export function factoryName(id) {
	const f = FACTORIES_BY_ID[id]
	return f ? `${goodName(f.input[0])} + ${goodName(f.input[1])} \u2192 ${goodName(f.output)}` : "?"
}

export function factoryPoints(id) {
	const f = FACTORIES_BY_ID[id]
	return f ? f.points : 0
}

// Consumers ---------------------------------------------------------------
// One consumer tile per non-primary good. Building costs the demanded good plus
// 1 build energy and scores buildPoints; selling costs the demanded good again
// plus 1 trade energy and scores points.
export const CONSUMER_TILES = GOODS.filter((g) => g.tier >= 1).map((g) => ({
	id: g.id,
	good: g.id,
	points: g.tier === 1 ? 3 : g.value,
	buildPoints: g.tier === 1 ? 10 : g.value === 10 ? 25 : 50,
}))

// The two columns on the board, top to bottom. The value is fixed by the board;
// the specific tiles are dealt into the matching slots at setup.
export const CONSUMER_COLUMNS = [
	[3, 3, 3, 10, 30, 30],
	[3, 3, 10, 10, 30, 30],
]

// Which factories make or use a good, and which consumer tile buys it. The
// reference panel reads these so the conversion tree cannot drift from the
// factory and consumer tables above.
export function factoriesMaking(goodId) {
	return FACTORY_TYPES.filter((factory) => factory.output === goodId)
}

export function factoriesUsing(goodId) {
	return FACTORY_TYPES.filter((factory) => factory.input.includes(goodId))
}

export function consumerFor(goodId) {
	return CONSUMER_TILES.find((tile) => tile.good === goodId) || null
}

export const CONSUMER_SLOT_POSITIONS = [
	[
		[1555, 58],
		[1555, 123],
		[1555, 188],
		[1555, 253],
		[1555, 318],
		[1555, 383],
	],
	[
		[1665, 58],
		[1665, 123],
		[1665, 188],
		[1665, 253],
		[1665, 318],
		[1665, 383],
	],
]

// Spaceyards --------------------------------------------------------------
// costs are [printedGood, "R"]; R = any other different good.
export const SPACEYARD_TYPES = [
	{ id: 0, key: "navigator", gear: "navigator", cost: [0, "R"], points: 10 },
	{ id: 1, key: "builder", gear: "builder", cost: [2, "R"], points: 10 },
	{ id: 2, key: "merchant", gear: "merchant", cost: [1, "R"], points: 10 },
	{ id: 3, key: "cargo-phone", gear: "cargo", cost: [3, "R"], points: 10 },
	{ id: 4, key: "cargo-paint", gear: "cargo", cost: [2, "R"], points: 10 },
]

export const GEAR_TYPES = [
	{ key: "cargo", name: "Cargo Hold", colour: "black" },
	{ key: "navigator", name: "Navigator", colour: "red" },
	{ key: "builder", name: "Builder", colour: "gold" },
	{ key: "merchant", name: "Merchant", colour: "blue" },
]

export const GEAR_BY_KEY = Object.fromEntries(GEAR_TYPES.map((g) => [g.key, g]))

export function gearName(key) {
	return GEAR_BY_KEY[key] ? t("gear." + key) : "?"
}

export function gearEnergyColour(key) {
	if (key === "navigator") return RED_ENERGY
	if (key === "builder") return YELLOW_ENERGY
	if (key === "merchant") return BLUE_ENERGY
	return -1
}

// Ship slots: 8 buildable slots, in build order 8,8,8,5,5,5,2,2.
// The built-in small hold is separate and holds one good.
export const SHIP_SLOTS = [
	{ number: 8 },
	{ number: 8 },
	{ number: 8 },
	{ number: 5 },
	{ number: 5 },
	{ number: 5 },
	{ number: 2 },
	{ number: 2 },
]
export const BUILT_IN_CARGO = 1
export const STARTING_GEAR = 3
export const MAX_GEAR = 8

export function shipSpeed(gear) {
	const filled = gear.filter(Boolean).length
	if (filled <= 3) return 8
	if (filled <= 6) return 5
	return 2
}

export function cargoCapacity(gear) {
	let holds = 0
	for (const g of gear) if (g === "cargo") holds++
	return BUILT_IN_CARGO + holds * 2
}

// Board -------------------------------------------------------------------
export const BOARD_WIDTH = 1800
export const BOARD_HEIGHT = 1200

// Node ids: P0..P15 for planets, J0/J1 for mid-space junctions.
// Coordinates are the printed disc centres measured on board.jpg at 1800x1200.
export const PLANETS = [
	{ id: 0, name: "Osiris", x: 268, y: 157, start: false },
	{ id: 1, name: "Bellerophon", x: 196, y: 296, start: false },
	{ id: 2, name: "Zarmina", x: 563, y: 351, start: false },
	{ id: 3, name: "Corot-9b", x: 843, y: 56, start: false },
	{ id: 4, name: "55 Cancri f", x: 1191, y: 152, start: false },
	{ id: 5, name: "Tau Bo\u00f6tis b", x: 728, y: 555, start: false },
	{ id: 6, name: "Metuselah", x: 865, y: 369, start: false },
	{ id: 7, name: "Kepler-42c", x: 1154, y: 358, start: false },
	{ id: 8, name: "Tsukuyomi", x: 275, y: 686, start: true },
	{ id: 9, name: "Susanoo", x: 441, y: 805, start: true },
	{ id: 10, name: "Izanagi", x: 310, y: 853, start: true },
	{ id: 11, name: "Amaterasu", x: 483, y: 963, start: true },
	{ id: 12, name: "Inari", x: 649, y: 981, start: true },
	{ id: 13, name: "Epsilon Reticuli b", x: 974, y: 884, start: false },
	{ id: 14, name: "Mu Arae b", x: 1151, y: 581, start: false },
	{ id: 15, name: "Iota Draconis b", x: 1335, y: 754, start: false },
]

// Top centre of each printed tile panel, indexed by planet ID.
export const PLANET_PANELS = [
	[162, 69.75], [261, 381.75], [666, 161.25], [804.75, 102.75],
	[1299.75, 60], [624.75, 434.25], [886.5, 452.25], [1269.75, 336.75],
	[155.25, 678.75], [496.5, 635.25], [187.5, 865.5], [573, 796.5],
	[765.75, 841.5], [961.5, 659.25], [1206, 648.75], [1396.5, 819],
]

function cellCentre(points) {
	return points.reduce((sum, point) => [sum[0] + point[0] / points.length, sum[1] + point[1] / points.length], [0, 0])
}

export const JUNCTIONS = Object.entries(JUNCTION_CELLS).map(([id, polygon]) => {
	const [x, y] = cellCentre(polygon)
	return { id, name: "", x, y }
})

export const NODE_COORDS = {}
for (const p of PLANETS) NODE_COORDS["P" + p.id] = [p.x, p.y]
for (const j of JUNCTIONS) NODE_COORDS[j.id] = [j.x, j.y]

// Length includes entering the destination; a junction is itself one road cell.
export const ROUTES = [
	{ id: 0, a: "P0", b: "P1", length: ROAD_CELLS[0].length + 1 },
	{ id: 1, a: "P0", b: "J0", length: ROAD_CELLS[1].length + 1 },
	{ id: 2, a: "J0", b: "P2", length: ROAD_CELLS[2].length + 1 },
	{ id: 3, a: "J0", b: "P3", length: ROAD_CELLS[3].length + 1 },
	{ id: 4, a: "P3", b: "J1", length: ROAD_CELLS[4].length + 1 },
	{ id: 5, a: "J1", b: "P4", length: ROAD_CELLS[5].length + 1 },
	{ id: 6, a: "J1", b: "P6", length: ROAD_CELLS[6].length + 1 },
	{ id: 7, a: "P4", b: "P7", length: ROAD_CELLS[7].length + 1 },
	{ id: 8, a: "P6", b: "P7", length: ROAD_CELLS[8].length + 1 },
	{ id: 9, a: "P2", b: "P8", length: ROAD_CELLS[9].length + 1 },
	{ id: 10, a: "P2", b: "P6", length: ROAD_CELLS[10].length + 1 },
	{ id: 11, a: "P2", b: "P1", length: ROAD_CELLS[11].length + 1 },
	{ id: 12, a: "P5", b: "P6", length: ROAD_CELLS[12].length + 1 },
	{ id: 13, a: "P5", b: "P12", length: ROAD_CELLS[13].length + 1 },
	{ id: 14, a: "P5", b: "P13", length: ROAD_CELLS[14].length + 1 },
	{ id: 15, a: "P1", b: "P8", length: ROAD_CELLS[15].length + 1 },
	{ id: 16, a: "P8", b: "P9", length: ROAD_CELLS[16].length + 1 },
	{ id: 17, a: "P8", b: "P10", length: ROAD_CELLS[17].length + 1 },
	{ id: 18, a: "P10", b: "P9", length: ROAD_CELLS[18].length + 1 },
	{ id: 19, a: "P10", b: "P11", length: ROAD_CELLS[19].length + 1 },
	{ id: 20, a: "P9", b: "P11", length: ROAD_CELLS[20].length + 1 },
	{ id: 21, a: "P11", b: "P12", length: ROAD_CELLS[21].length + 1 },
	{ id: 22, a: "P6", b: "P14", length: ROAD_CELLS[22].length + 1 },
	{ id: 23, a: "P14", b: "P7", length: ROAD_CELLS[23].length + 1 },
	{ id: 24, a: "P14", b: "P15", length: ROAD_CELLS[24].length + 1 },
	{ id: 25, a: "P14", b: "P13", length: ROAD_CELLS[25].length + 1 },
	{ id: 26, a: "P13", b: "P12", length: ROAD_CELLS[26].length + 1 },
	{ id: 27, a: "P13", b: "P15", length: ROAD_CELLS[27].length + 1 },
]

export const ROUTES_BY_ID = Object.fromEntries(ROUTES.map((r) => [r.id, r]))
export const ROUTE_DOTS = Object.fromEntries(Object.entries(ROAD_CELLS).map(([id, cells]) => [id, cells.map(cellCentre)]))
export { ROAD_CELLS, JUNCTION_CELLS }

// Compact export contract ---------------------------------------------------
// Alpha: saves use only the current compact format; there is no legacy reader.
// Envelope: [EXPORT_VERSION, compactState, compactHistory, turn, opening, displayNames]
export const EXPORT_VERSION = 2
export const EXPORT_STATE = 1
export const EXPORT_HISTORY = 2
export const EXPORT_TURN = 3
export const EXPORT_OPENING = 4
export const EXPORT_DISPLAY_NAMES = 5
export const EXPORT_LENGTH = 6

// Opening forms: a setup recipe keyed by seed, or a compact state snapshot for
// copied/custom positions whose opening a seed alone cannot reproduce.
export const SETUP_RECIPE = -1
export const SETUP_RECIPE_SEED = 1
export const SETUP_RECIPE_PLAYERS = 2
export const SETUP_RECIPE_AUCTION = 3
export const OPENING_COMPACT = 0

// Compact state root slots.
export const STATE_PLAYERS = 0
export const STATE_BOARD = 1
export const STATE_GAMEFLOW = 2
export const STATE_FOR_GAME_OVER = 3

// Player tuple slots. Essential final-score fields come first so a finished-game
// export can trim everything after them.
export const PS_NAME = 0
export const PS_DISPLAY_NAME = 1
export const PS_COLOUR = 2
export const PS_SCORE = 3
export const PS_AUCTION_BID = 4
export const PS_MISSING = 5
export const PS_ENERGY = 6
export const PS_VIRTUAL = 7
export const PS_GOODS = 8
export const PS_GEAR = 9
export const PS_SHIP = 10
export const PS_CUBES = 11
export const PS_PRIVILEGES = 12
export const PS_PATHWAYS = 13
export const PS_FREE_TRADE_TILES = 14
export const PS_COLLECT_QUEUE = 15
export const PS_EXTRA = 16

// Board tuple slots.
export const BOARD_PLANETS = 0
export const BOARD_CONSUMER_SLOTS = 1
export const BOARD_FACTORY_STOCK = 2
export const BOARD_TRADES = 3
export const BOARD_TURN_CUBES = 4
export const BOARD_HIGHWAYS = 5
export const BOARD_ENERGY_STOCK = 6
export const BOARD_EXTRA = 7

// Planet tuple slots.
export const PLANET_ID = 0
export const PLANET_START = 1
export const PLANET_MINE = 2
export const PLANET_SITE = 3
export const PLANET_FACTORY = 4
export const PLANET_PRIVILEGES = 5
export const PLANET_PATHWAYS = 6
export const PLANET_EXTRA = 7

export const SITE_KIND = 0
export const SITE_TILE_ID = 1
export const SITE_BUILT = 2
export const SITE_EXTRA = 3

export const FACTORY_TYPE_ID = 0
export const FACTORY_EXTRA = 1

export const PATHWAY_OWNER = 0
export const PATHWAY_DIR = 1
export const PATHWAY_EXTRA = 2

// Trade tuple slots.
export const TRADE_ID = 0
export const TRADE_FROM = 1
export const TRADE_TO = 2
export const TRADE_GIVE = 3
export const TRADE_RECEIVE = 4
export const TRADE_PLANET_ID = 5
export const TRADE_STATUS = 6
export const TRADE_CREATED_TURN = 7
export const TRADE_EXTRA = 8

// Gameflow tuple slots.
export const FLOW_TURN = 0
export const FLOW_PHASE = 1
export const FLOW_TURN_ORDER = 2
export const FLOW_FULL_TURN_ORDER = 3
export const FLOW_SETUP = 4
export const FLOW_ACTION_TURN = 5
export const FLOW_TURN_TYPE = 6
export const FLOW_ACTION_STAGE = 7
export const FLOW_FREE_ACTION_TURN = 8
export const FLOW_FREE_HIGHWAYS_LEFT = 9
export const FLOW_MOVEMENT = 10
export const FLOW_PENDING_EXPLORE = 11
export const FLOW_FINAL_POSITIONS = 12
export const FLOW_WINNER_NAMES = 13
export const FLOW_END_REASON = 14
export const FLOW_EXTRA = 15

// gameflow.setup tuple slots.
export const SETUP_AUCTION = 0
export const SETUP_STAGE = 1
export const SETUP_GEAR_DONE = 2
export const SETUP_PLANET_DONE = 3
export const SETUP_AUCTION_BIDS = 4
export const SETUP_AUCTION_ORDER = 5
export const SETUP_AUCTION_POSITIONS = 6
export const SETUP_TIEBREAK_PLAYERS = 7
export const SETUP_AUCTION_RESOLVED = 8
export const SETUP_EXTRA = 9

// Enum tables: compact state stores indexes into these, not strings.
export const TURN_TYPE_VALUES = [TURN_CHOOSE, TURN_ACTION, TURN_GAME_OVER]
export const SETUP_STAGE_VALUES = [TURN_SETUP_AUCTION, TURN_SETUP_TIEBREAK, TURN_SETUP_POSITION, TURN_SETUP_GEAR, TURN_SETUP_PLANET, "DONE"]
export const TRADE_STATUS_VALUES = ["pending", "accepted", "declined", "expired"]
export const SITE_KIND_VALUES = ["consumer", "spaceyard"]
export const PATHWAY_DIR_VALUES = ["in", "out"]
export const PRIVILEGE_KIND_VALUES = ["mine", "site", "factory"]
export const MISSING_REASON_VALUES = ["missing", "resign", "kickout", "timeout"]
export const GEAR_VALUES = GEAR_TYPES.map((gear) => gear.key)
export const END_REASON_VALUES = ["actionTrack", "notEnoughPlayers", "admin", "resign", "kickout", "missing", "timeout", "turnLimit", "lastPlayer"]

// Static board node table: P0..P15, J0/J1, then every printed road-dot node.
export const NODE_VALUES = [
	...PLANETS.map((planet) => "P" + planet.id),
	...JUNCTIONS.map((junction) => junction.id),
	...ROUTES.flatMap((route) => Array.from({ length: route.length - 1 }, (_, index) => `S${route.id}:${index + 1}`)),
]
export const NODE_INDEX = Object.fromEntries(NODE_VALUES.map((node, index) => [node, index]))

export function nodeCoord(nodeId) {
	return NODE_COORDS[nodeId] || [0, 0]
}

export function planetByNode(nodeId) {
	if (typeof nodeId !== "string" || !nodeId.startsWith("P")) return null
	return PLANETS[Number(nodeId.slice(1))]
}

export function isPlanetNode(nodeId) {
	return typeof nodeId === "string" && nodeId.startsWith("P")
}

export function doAdminAlrt(msg) {
	window.alert(msg)
}

export function doAdminConsolLg(msg) {
	console.log(msg)
}
