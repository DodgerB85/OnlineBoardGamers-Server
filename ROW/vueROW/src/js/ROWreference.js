/**
 * ROW reference file: all constants live here, matching the other games.
 *
 * The engine enums (ActionType, CattleType, City, Unlockable, ...) are defined
 * in ROWcore.js and re-exported here so components/modules have a single
 * constants import point (`import * as rf from "./ROWreference"`).
 */

import {
	ActionType,
	CattleType,
	CATTLE_DEFAULT_VALUE,
	Worker,
	HazardType,
	Hand,
	Teepee,
	City,
	DiscColor,
	Unlockable,
	UNLOCKABLE_INFO,
	ScoreCategory,
	Edition,
	Status,
	Mode,
	BuildingsOption,
	PlayerOrderOption,
	Variant,
	Task,
	ROWError,
} from "./ROWcore"
import {
	CITY_INFO,
	OBJECTIVE_CARD_TYPES,
	STATION_MASTERS_ORIGINAL,
	STATION_MASTERS_PROMOS,
	STATION_MASTERS_SECOND_EDITION,
	STATION_MASTERS_RTTN,
	MEDIUM_TOWN_TILES,
	RTTN_TRACK,
	buildTrailNodes,
} from "./ROWdata"

export {
	ActionType,
	CattleType,
	CATTLE_DEFAULT_VALUE,
	Worker,
	HazardType,
	Hand,
	Teepee,
	City,
	DiscColor,
	Unlockable,
	UNLOCKABLE_INFO,
	ScoreCategory,
	Edition,
	Status,
	Mode,
	BuildingsOption,
	PlayerOrderOption,
	Variant,
	Task,
	ROWError,
}

// ---------------------------------------------------------------------------
// Users / bots / votes (mirror the other games)
// ---------------------------------------------------------------------------
export const BOT_NAME = "RowBot"
export { SUPER_USERS } from "../../../../Lobby/static/Lobby/common/superUsers.js"
export const DEBUG_USERS = ["admin", "ChubbChubb", "BotKickStarter", "mihai_dev", "Physic13"]

export const DELETE_VOTE_TOPIC = "delete_game_votes"
export const STATS_EXCLUDE_VOTE_TOPIC = "stats_exclude_votes"
export const REWIND_CONSENT_VOTE_TOPIC = "rewind_consent_votes"
export const KICKOUT_VOTE_TOPIC = "kickout_player_votes"
export const KICKOUT_SOLO_DELAY_MS = 2 * 24 * 60 * 60 * 1000

// ---------------------------------------------------------------------------
// Seats / colours
// ---------------------------------------------------------------------------
export const COLOURS = ["RED", "BLUE", "YELLOW", "GREEN"]
export const P_COLOURS = COLOURS
export const MAX_PLAYERS = 4
export const MIN_PLAYERS = 2

// ---------------------------------------------------------------------------
// Phases (mirror ROW/ROWconstants.py)
// ---------------------------------------------------------------------------
export const PHASE_SETUP = 0
export const PHASE_MAIN = 1
export const PHASE_GAME_OVER = 2
export const MAIN_PHASES = [PHASE_MAIN]
export const ALL_PHASES = [PHASE_SETUP, PHASE_MAIN, PHASE_GAME_OVER]

// ---------------------------------------------------------------------------
// Starting options (mirror Lobby.sharedFunctions.constants + ROWconstants.py)
// ---------------------------------------------------------------------------
export const SO_BASE_GAME = -1
export const SO_SECOND_EDITION = 2
export const SO_RTTN = 3
export const SO_SIMMENTAL = 4
export const SO_MODE_STRATEGIC = 20
export const SO_BUILDINGS_BEGINNER = 21
export const SO_PLAYER_ORDER_BIDDING = 22
export const SO_VARIANT_BALANCED = 23
export const SO_STATION_MASTER_PROMOS = 24
export const SO_BUILDING_11 = 25
export const SO_BUILDING_13 = 26
export const SO_TRAINING_GAME = 102
export const SO_LEARNING_GAME = 110
export const SO_EXPERIENCED_GAME = 120

// ---------------------------------------------------------------------------
// Board geometry
// ---------------------------------------------------------------------------
export const BOARD_WIDTH = 800
export const BOARD_HEIGHT = 800
export const RTTN_SHIFT = 195

// Turn number stored/sent to OBG (ROW keeps a simple running counter).
export const DEFAULT_ZOOM = 16
export const MIN_ZOOM = 8
export const MAX_ZOOM = 28

// ---------------------------------------------------------------------------
// Persisted model (ROWfuncs / ROWserialize)
//
// Storage uses fixed positional arrays and indexes into these tables. Never
// store an enum name or a player name more than once; import rebuilds it.
// These constants are the client mirror of ROW/ROWconstants.py.
// ---------------------------------------------------------------------------
export const EXPORT_VERSION = 1
export const EXPORT_STATE = 1
export const EXPORT_HISTORY = 2
export const EXPORT_TURN = 3
export const EXPORT_OPENING = 4
export const EXPORT_DISPLAY_NAMES = 5
export const EXPORT_LENGTH = 6
export const SETUP_RECIPE = -1
export const SETUP_RECIPE_SEED = 1
export const SETUP_RECIPE_PLAYERS = 2

// Hidden payloads (client-owned; the server stores them opaquely).
export const HIDDEN_VERSION = 1
// Common hidden blob: [version, cattleDraw, objectiveDraw, kcPiles, rng, startingObjectives]
export const HIDDEN_COMMON_CATTLE = 1
export const HIDDEN_COMMON_OBJECTIVE = 2
export const HIDDEN_COMMON_KC = 3
export const HIDDEN_COMMON_RNG = 4
export const HIDDEN_COMMON_STARTING_OBJECTIVES = 5
// Player hidden blob: [version, draw, hand, discard, automa, turn, hiddenHistory]
export const HIDDEN_PLAYER_DRAW = 1
export const HIDDEN_PLAYER_HAND = 2
export const HIDDEN_PLAYER_DISCARD = 3
export const HIDDEN_PLAYER_AUTOMA = 4
export const HIDDEN_PLAYER_TURN = 5
export const HIDDEN_PLAYER_HISTORY = 6

// Compact state slots.
export const STATE_EDITION = 0
export const STATE_OPTIONS = 1
export const STATE_STATUS = 2
export const STATE_PLAYERS = 3
export const STATE_PLAYER_ORDER = 4
export const STATE_CURRENT_PLAYER = 5
export const STATE_PLAYER_STATES = 6
export const STATE_TRAIL = 7
export const STATE_RAILROAD = 8
export const STATE_JOB_MARKET = 9
export const STATE_CATTLE_MARKET = 10
export const STATE_KC_SUPPLY = 11
export const STATE_FORESIGHTS = 12
export const STATE_OBJECTIVE_CARDS = 13
export const STATE_STARTING_OBJECTIVES = 14
export const STATE_CAN_UNDO = 15
export const STATE_DELIVERY_VIEW = 16
export const STATE_ACTION_STACK = 17
export const STATE_RNG = 18

// Player state slots.
export const PS_DRAW = 0
export const PS_HAND = 1
export const PS_DISCARD = 2
export const PS_WORKERS = 3
export const PS_BUILDINGS = 4
export const PS_UNLOCKED = 5
export const PS_OBJECTIVES = 6
export const PS_STATION_MASTERS = 7
export const PS_TEEPEES = 8
export const PS_HAZARDS = 9
export const PS_BID = 10
export const PS_TEMP_CERTIFICATES = 11
export const PS_BALANCE = 12
export const PS_JOB_MARKET_TOKEN = 13
export const PS_COWBOYS_USED = 14
export const PS_LOCATIONS_ACTIVATED = 15
export const PS_TURNS = 16
export const PS_STOPS = 17
export const PS_LAST_ENGINE_MOVE = 18
export const PS_LAST_UPGRADED_STATION = 19
export const PS_PENDING_STATION_UPGRADE = 20
export const PS_EXCHANGE_TOKENS = 21
export const PS_BRANCHLETS = 22
export const PS_LAST_BRANCHLET = 23
export const PS_AUTOMA = 24

// Options slots and flag bits.
export const OPTION_MODE = 0
export const OPTION_BUILDINGS = 1
export const OPTION_PLAYER_ORDER = 2
export const OPTION_VARIANT = 3
export const OPTION_FLAGS = 4
export const OPTION_DIFFICULTY = 5
export const OPTION_FLAG_SIMMENTAL = 1
export const OPTION_FLAG_STATION_MASTER_PROMOS = 2
export const OPTION_FLAG_BUILDING_11 = 4
export const OPTION_FLAG_BUILDING_13 = 8
export const OPTION_FLAG_RTTN = 16

// Embedded tuple slots.
export const PLAYER_NAME = 0
export const PLAYER_COLOUR = 1
export const PLAYER_COMPUTER = 2
export const BUILDING_NAME = 0
export const BUILDING_PLAYER = 1
export const HAZARD_TYPE = 0
export const HAZARD_HAND = 1
export const HAZARD_POINTS = 2
export const TILE_KIND = 0
export const TILE_VALUE = 1
export const TILE_HAND = 2
export const TILE_POINTS = 3
export const TRAIL_PLAYER_LOCATIONS = 0
export const TRAIL_LOCATIONS = 1
export const RAILROAD_PLAYERS = 0
export const RAILROAD_CITIES = 1
export const RAILROAD_STATIONS = 2
export const RAILROAD_BRANCHLETS = 3
export const RAILROAD_MEDIUM_TOWNS = 4
export const RAILROAD_BONUS_STATION_MASTERS = 5
export const RAILROAD_STATION_OWNERS = 0
export const RAILROAD_STATION_WORKER = 1
export const RAILROAD_STATION_MASTER = 2
export const JOB_MARKET_ROWS = 0
export const JOB_MARKET_ROW_INDEX = 1
export const JOB_ROW_WORKERS = 0
export const JOB_ROW_TAKEN = 1
export const CATTLE_MARKET_DRAW = 0
export const CATTLE_MARKET_AVAILABLE = 1
export const CATTLE_MARKET_SIMMENTAL = 2

// Card / tile / action-stack tags.
export const CARD_CATTLE = 0
export const CARD_OBJECTIVE = 1
export const CARD_RAW = 2
export const CARD_STRING = 3
export const TILE_TEEPEE = 0
export const TILE_HAZARD = 1
export const TILE_WORKER = 2
export const STACK_MANDATORY = 0
export const STACK_ANY = 1
export const STACK_CHOICE = 2
export const STACK_REPEAT = 3
export const STACK_WHEN_THEN = 4

// History event codes. System events use 0-15; action events start at 16.
export const HIST_END_TURN = 0
export const HIST_SKIP = 1
export const HIST_UNDO = 2
export const HIST_RESET_WHOLE_TURN = 3
export const HIST_ADMIN_EDIT = 4
export const HIST_RESIGN = 5
export const HIST_KICKOUT = 6
export const HIST_REWIND = 7
export const HIST_ACTION_BASE = 16
export const HISTORY_LIMIT = 5000
export const HISTORY_SYSTEM_NAMES = {
	[HIST_END_TURN]: "END_TURN",
	[HIST_SKIP]: "SKIP",
	[HIST_UNDO]: "UNDO",
	[HIST_RESET_WHOLE_TURN]: "RESET_WHOLE_TURN",
	[HIST_ADMIN_EDIT]: "ADMIN_EDIT",
	[HIST_RESIGN]: "RESIGN",
	[HIST_KICKOUT]: "KICKOUT",
	[HIST_REWIND]: "REWIND",
}
export const ACTION_VALUES = Object.values(ActionType)
// Actions whose history params identify a card held in hand (or removed from
// the game). Public history rows omit these params; the actor's hidden history
// carries them until the final reveal.
export const HIDDEN_HISTORY_ACTIONS = new Set([
	ActionType.DISCARD_CARD,
	ActionType.DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET,
	ActionType.REMOVE_CARD,
	ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND,
	ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES,
	ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS,
	ActionType.DISCARD_PAIR_TO_GAIN_4_DOLLARS,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_3_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_6_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND,
	ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS,
	ActionType.MOVE_ENGINE_1_BACKWARDS_TO_REMOVE_1_CARD,
	ActionType.MOVE_ENGINE_1_BACKWARDS_TO_REMOVE_1_CARD_AND_GAIN_1_DOLLAR,
	ActionType.MOVE_ENGINE_2_BACKWARDS_TO_REMOVE_2_CARDS,
	ActionType.MOVE_ENGINE_2_BACKWARDS_TO_REMOVE_2_CARDS_AND_GAIN_2_DOLLARS,
	ActionType.UPGRADE_SIMMENTAL,
])
// shortcut: codes follow ActionType order. Inserting an action in the middle
// changes existing codes, so bump EXPORT_VERSION before any save must survive.
export const ACTION_CODE = Object.fromEntries(ACTION_VALUES.map((action, index) => [action, HIST_ACTION_BASE + index]))
export const ACTION_BY_CODE = Object.fromEntries(ACTION_VALUES.map((action, index) => [HIST_ACTION_BASE + index, action]))
export const HISTORY_ENTRIES_TO_IGNORE = [HIST_REWIND, HIST_KICKOUT, HIST_RESIGN]
export function actionCode(action) {
	return ACTION_CODE[action]
}
export function actionTypeByCode(code) {
	return ACTION_BY_CODE[code] ?? null
}
export function historyEventName(code) {
	return HISTORY_SYSTEM_NAMES[code] ?? actionTypeByCode(code)
}

/** Fixed parameter order for compact history/action-stack actions. Append only; the stored mask is a bitmask of these indexes (`1 << index`). */
export const ACTION_PARAM_KEYS = [
	"steps",
	"to",
	"city",
	"certificates",
	"position",
	"points",
	"row",
	"worker",
	"cattleCards",
	"cowboys",
	"dollars",
	"card",
	"objectiveCard",
	"cattleType",
	"unlock",
	"station",
	"location",
	"building",
	"town",
	"stationMaster",
	"upTo",
	"from",
	"fromArt",
	"toArt",
	"locationArt",
	"choice",
	"playerFees",
	"stepArts",
	"bankFees",
	"soldValue",
	"transport",
]
export const ACTION_PARAM_BIT = Object.fromEntries(ACTION_PARAM_KEYS.map((key, index) => [key, 1 << index]))

// ---------------------------------------------------------------------------
// Compact value tables (indexes persisted instead of names)
// ---------------------------------------------------------------------------
export const EDITION_VALUES = [Edition.FIRST, Edition.SECOND]
export const STATUS_VALUES = [Status.STARTED, Status.BIDDING, Status.ENDED]
export const MODE_VALUES = [Mode.ORIGINAL, Mode.STRATEGIC]
export const BUILDINGS_VALUES = [BuildingsOption.RANDOMIZED, BuildingsOption.BEGINNER]
export const PLAYER_ORDER_FIXED = "FIXED"
export const PLAYER_ORDER_VALUES = [PlayerOrderOption.RANDOMIZED, PlayerOrderOption.BIDDING, PLAYER_ORDER_FIXED]
export const VARIANT_VALUES = [Variant.ORIGINAL, Variant.BALANCED]
export const DIFFICULTY_VALUES = ["EASY", "MEDIUM", "HARD", "VERY_HARD"]
export const CATTLE_TYPE_VALUES = Object.values(CattleType)
export const CATTLE_CARD_VALUE = { ...CATTLE_DEFAULT_VALUE, [CattleType.SIMMENTAL]: 2 }
export const WORKER_VALUES = Object.values(Worker)
export const HAZARD_TYPE_VALUES = Object.values(HazardType)
export const HAND_VALUES = Object.values(Hand)
export const TEEPEE_VALUES = Object.values(Teepee)
export const UNLOCKABLE_VALUES = Object.values(Unlockable)
export const CITY_VALUES = Object.keys(CITY_INFO)
export const TOWN_VALUES = Object.keys(RTTN_TRACK)
export const TRAIL_LOCATION_VALUES = [
	...new Set([...buildTrailNodes(Edition.FIRST), ...buildTrailNodes(Edition.SECOND)].map((node) => node.name)),
]
export const OBJECTIVE_ID_VALUES = Object.keys(OBJECTIVE_CARD_TYPES)
export const BUILDING_VALUES = [
	"A",
	"B",
	"C",
	"D",
	"E",
	"F",
	"G",
	...Array.from({ length: 13 }, (_, index) => [`${index + 1}a`, `${index + 1}b`]).flat(),
]
export const MEDIUM_TOWN_TILE_VALUES = MEDIUM_TOWN_TILES
export const TRAIL_ART_NEUTRAL_VALUES = ["A", "B", "C", "D", "E", "F", "G"]
export const TRAIL_ART_HAZARD_VALUES = Object.values(HazardType).flatMap((type) => [Hand.GREEN, Hand.BLACK].map((hand) => [type, hand]))
export const TRAIL_ART_TEEPEE_VALUES = [Teepee.BLUE, Teepee.GREEN]
export const TRAIL_ART_BUILDING_VALUES = BUILDING_VALUES.slice(7)
export const TRAIL_ART_COLOUR_VALUES = ["RED", "BLUE", "YELLOW", "GREEN", "WHITE"]
export const TRAIL_ART_NEUTRAL_BASE = 1
export const TRAIL_ART_HAZARD_BASE = TRAIL_ART_NEUTRAL_BASE + TRAIL_ART_NEUTRAL_VALUES.length
export const TRAIL_ART_TEEPEE_BASE = TRAIL_ART_HAZARD_BASE + TRAIL_ART_HAZARD_VALUES.length
export const TRAIL_ART_BUILDING_BASE = TRAIL_ART_TEEPEE_BASE + TRAIL_ART_TEEPEE_VALUES.length
export const STATION_MASTER_VALUES = [
	...new Set([
		...STATION_MASTERS_ORIGINAL,
		...STATION_MASTERS_SECOND_EDITION,
		...STATION_MASTERS_PROMOS,
		...STATION_MASTERS_RTTN,
	]),
]
export const GARTH_CARD_VALUES = Array.from({ length: 15 }, (_, index) => `GARTH_${index + 1}`)
