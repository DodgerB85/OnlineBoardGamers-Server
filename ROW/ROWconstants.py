# Generic placeholder constants for the ROW scaffold.
#
# These are intentionally minimal - replace / extend them with the real
# Ranchers of the Old West phases and starting options as you build the game. They are kept
# in their own module so the shared code (presenters / sharedRefs) can import
# them the same way the other games do.

# --- Phases ---
PHASE_SETUP = 0
PHASE_MAIN = 1
PHASE_GAME_OVER = 2

MAIN_PHASES = [PHASE_MAIN]
ALL_PHASES = [PHASE_SETUP, PHASE_MAIN, PHASE_GAME_OVER]

# How many phases the client may look back when loading a pre-set move.
PHASE_LOOKBACK_AMOUNT = 1

# --- Starting options (bit flags appended to Game.startingOptions) ---
# Only option values that are ROW-specific belong here. The common options
# (Practice / Learning / Experienced) come from Lobby.sharedFunctions.constants.
SO_BASE_GAME = -1
SO_PRIVATE = 1
SO_SECOND_EDITION = 2
SO_RTTN = 3  # Rails to the North expansion
SO_SIMMENTAL = 4  # second edition simmental cattle

# Extra setup options (mirror the Java GWTProvider options).
SO_MODE_STRATEGIC = 20
SO_BUILDINGS_BEGINNER = 21
SO_PLAYER_ORDER_BIDDING = 22
SO_VARIANT_BALANCED = 23
SO_STATION_MASTER_PROMOS = 24
SO_BUILDING_11 = 25
SO_BUILDING_13 = 26

# Garth automa game (the RowAI seat plays). The code also carries the difficulty.
# The seat's presence is the real "is this an automa game" flag; this marks it for stats.
SO_AUTOMA_EASY = 27
SO_AUTOMA_MEDIUM = 28
SO_AUTOMA_HARD = 29
SO_AUTOMA_VERY_HARD = 30

AUTOMA_DIFFICULTY_BY_OPTION = {
    SO_AUTOMA_EASY: "EASY",
    SO_AUTOMA_MEDIUM: "MEDIUM",
    SO_AUTOMA_HARD: "HARD",
    SO_AUTOMA_VERY_HARD: "VERY_HARD",
}
AUTOMA_OPTIONS = set(AUTOMA_DIFFICULTY_BY_OPTION)

# --- Compact persisted model (must match ROW/vueROW/src/js/ROWreference.js) ---
EXPORT_VERSION = 1
EXPORT_STATE = 1
EXPORT_HISTORY = 2
EXPORT_TURN = 3
EXPORT_OPENING = 4
EXPORT_DISPLAY_NAMES = 5
SETUP_RECIPE = -1
HIDDEN_VERSION = 1
HIDDEN_COMMON_CATTLE = 1
HIDDEN_COMMON_OBJECTIVE = 2
HIDDEN_COMMON_KC = 3
HIDDEN_COMMON_RNG = 4
HIDDEN_COMMON_STARTING_OBJECTIVES = 5
HIDDEN_PLAYER_DRAW = 1
HIDDEN_PLAYER_HAND = 2
HIDDEN_PLAYER_DISCARD = 3
HIDDEN_PLAYER_AUTOMA = 4
HIDDEN_PLAYER_TURN = 5
HIDDEN_PLAYER_HISTORY = 6
STATE_STATUS = 2
STATE_PLAYERS = 3
STATE_CURRENT_PLAYER = 5
STATE_PLAYER_STATES = 6
STATE_CATTLE_MARKET = 10
STATE_KC_SUPPLY = 11
STATE_OBJECTIVE_CARDS = 13
STATE_STARTING_OBJECTIVES = 14
STATE_CAN_UNDO = 15
STATE_DELIVERY_VIEW = 16
STATE_ACTION_STACK = 17
STATE_RNG = 18
PS_DRAW = 0
PS_HAND = 1
PS_DISCARD = 2
PS_AUTOMA = 24
STATUS_VALUES = ["STARTED", "BIDDING", "ENDED"]
STATUS_ENDED = STATUS_VALUES.index("ENDED")

# History event codes. System events use 0-15; action events start at 16.
HIST_END_TURN = 0
HIST_SKIP = 1
HIST_UNDO = 2
HIST_RESET_WHOLE_TURN = 3
HIST_ADMIN_EDIT = 4
HIST_RESIGN = 5
HIST_KICKOUT = 6
HIST_REWIND = 7
HIST_ACTION_BASE = 16
HISTORY_LIMIT = 1000
