# LBR (Land Between Rivers) constants.

PHASE_TURN = 0
PHASE_GAME_OVER = 1

MAIN_PHASES = [PHASE_TURN]

# Compact history event codes: system events 0-15, actions/outcomes from 16.
# Keep in step with LBR/vueLBR/src/js/LBRreference.js and LBR/history.py.
HIST_START = 0
HIST_REFRESH = 1
HIST_KICK = 2
HIST_LEAVE = 3
HIST_REWIND = 4
HIST_OVER_BAG = 5
HIST_OVER_TREASURES = 6
HIST_OVER_LAST_PLAYER = 7
HIST_OVER = HIST_OVER_BAG
HIST_OVER_CODES = {
    "bag": HIST_OVER_BAG,
    "treasures": HIST_OVER_TREASURES,
    "lastPlayer": HIST_OVER_LAST_PLAYER,
}
HIST_OVER_REASONS = {code: reason for reason, code in HIST_OVER_CODES.items()}
HIST_ACTION_BASE = 16
HISTORY_ACTION_NAMES = [
    "tile",
    "leader",
    "withdraw",
    "cat",
    "swap",
    "pass",
    "endTurn",
    "treasure",
    "warOrder",
    "support",
    "monument",
    "declineMonument",
    "war",
    "revolt",
    "evict",
]
HISTORY_ACTION_CODES = {
    name: HIST_ACTION_BASE + index for index, name in enumerate(HISTORY_ACTION_NAMES)
}
HISTORY_SYSTEM_CODES = {
    "start": HIST_START,
    "refresh": HIST_REFRESH,
    "kick": HIST_KICK,
    "leave": HIST_LEAVE,
    "rewind": HIST_REWIND,
    "over": HIST_OVER,
}
HISTORY_EVENT_NAMES = {
    **{code: name for name, code in HISTORY_SYSTEM_CODES.items()},
    **{code: "over" for code in HIST_OVER_REASONS},
    **{code: name for name, code in HISTORY_ACTION_CODES.items()},
}

MIN_PLAYERS = 2
MAX_PLAYERS = 4

# Board keys shared by the create page, the client rules and the AI policy.
# "default" is the rulebook board; the rest are the generated boards that passed
# the donor's balance tests. The client registry is LBR/vueLBR/src/js/LBRreference.js
# and the policy registry is `LBR/engine/src/maps.rs`.
MAP_NAMES = ["default", "twin-bends", "long-bend", "the-fork"]

# One User per possible AI seat. Distinct usernames are required because a
# GamePlayer row is unique per (game, player). The client renders these seats as
# "LBR AI"; the seat itself is identified by GamePlayer.is_ai, never by name.
# is_ai is set only at game creation; kicked/resigned seats are pass-only bots.
AI_USERNAMES = ["LBRAI", "LBRAI2", "LBRAI3", "LBRAI4"]

# AI difficulty, chosen on the create page and kept in startingOptions as
# "ai:<level>". Search budget per move; games without the option play "hard",
# which is the LBR_AI_SIMS setting.
AI_LEVEL_SIMS = {"easy": 500, "hard": None}
# Optional AI handicaps, each a startingOptions flag the browser policy reads.
AI_WEAKER = "aiWeaker"  # sometimes plays the search's second choices
AI_FORGET = "aiForget"  # searches as if no tiles had left the bag
