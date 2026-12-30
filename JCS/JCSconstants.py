# JCS constants.

PHASE_TURN = 0
PHASE_GAME_OVER = 1

MAIN_PHASES = [PHASE_TURN]

# With 1 or 2 players the Crown (rulebook "Playing with One or Two") plays a seat of its own:
# seat 1 in a solo game, seat 2 in a 2-player game.
MIN_PLAYERS = 1
MAX_PLAYERS = 6
CROWN_SEAT = 2
SOLO_CROWN_SEAT = 1

# Scenarios the create page offers; the chosen one rides in startingOptions
# and is the engine Config `scenario` (the first is the default).
SCENARIOS = ["1710", "1758", "1813", "long1710"]

# Crown difficulties for solo and 2-player games, the engine Config `difficulty` (default: normal).
DIFFICULTIES = ["easy", "normal", "hard", "expert"]
DEFAULT_DIFFICULTY = "normal"
