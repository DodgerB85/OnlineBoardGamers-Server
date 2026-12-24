# Undaunted Normandy phases, starting options and compact-export constants.
# The client owns the rules and serializes its state; keep these values in step
# with UND/vueUND/src/js/UNDreference.js and UNDserialize.js.

# --- Server phases (the detailed client phase lives inside the compact state) ---
PHASE_SETUP = 0
PHASE_MAIN = 1
PHASE_GAME_OVER = 2

MAIN_PHASES = [PHASE_MAIN]
ALL_PHASES = [PHASE_SETUP, PHASE_MAIN, PHASE_GAME_OVER]

# --- Starting options (integer codes stored as JSON in Game.startingOptions) ---
SO_PRIVATE = 1
SO_SCENARIO_BASE = 1000
SCENARIO_MIN = 1
SCENARIO_MAX = 21

# --- Compact persisted export (must match UNDserialize.js / UNDreference.js) ---
EXPORT_VERSION = 1
EXPORT_FINISHED = 1
EXPORT_STATE = 2
EXPORT_HISTORY = 3
EXPORT_TURN = 4
EXPORT_DISPLAY_NAMES = 5

HIST_END_TURN = 0
HIST_END_PRETURN = 1
HIST_INIT_COMMIT = 2
HIST_INIT_COMMIT_REVEAL = 3
HIST_INIT_REVEAL = 4
HIST_PLAY = 5
HIST_RESOLVE_CASUALTY = 6
HIST_RESIGN = 7
HIST_KICKOUT = 8
HIST_REWIND = 9
HIST_ADMIN_EDIT = 10
HIST_PRETURN_END = 11
HISTORY_LIMIT = 5000

DELETE_VOTE_TOPIC = "delete"
STATS_EXCLUDE_VOTE_TOPIC = "statsExclude"
