# PPF constants.

PHASE_TURN = 0
PHASE_GAME_OVER = 1

MAIN_PHASES = [PHASE_TURN]

MIN_PLAYERS = 2
MAX_PLAYERS = 5

# Optional rules the create page can switch on. Each rides in startingOptions
# and maps to the engine Config flag of the same name.
OPTIONAL_RULES = ["nationBuilding", "weakStates", "badal"]
