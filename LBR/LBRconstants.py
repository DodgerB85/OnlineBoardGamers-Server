# LBR (Land Between Rivers) constants.

PHASE_TURN = 0
PHASE_GAME_OVER = 1

MAIN_PHASES = [PHASE_TURN]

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
