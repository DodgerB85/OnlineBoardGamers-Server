# NTR (Napoleon's Triumph) Constants
# Phases
PHASE_ALLIED_TURN = 0
PHASE_FRENCH_TURN = 1
PHASE_GAME_OVER = 2

MAIN_PHASES = [PHASE_ALLIED_TURN, PHASE_FRENCH_TURN]

# Starting Options (102/110/120 are the shared practice/learning/experienced ids)
SO_SCENARIO_DEC_01 = 1
SO_SCENARIO_DEC_02 = 2
SO_FRENCH_REINFORCEMENTS = 10
SO_SANTON_FORT = 11
SO_TEAM_PLAY = 12
SO_MORALE_HANDICAP = 13
SO_TEAM_FULL = 14
# Rule 17 agreed starting morale limits (higher numbers would start an army at 0).
MAX_ALLIED_HANDICAP = 26
MAX_FRENCH_HANDICAP = 22
# Rule 6.2: who plays which side; neither option means a random draw
SO_CREATOR_ALLIES = 20
SO_CREATOR_FRENCH = 21
SO_SIDE_FIRST_CHOOSES = 22
SO_SIDE_MORALE_AUCTION = 23
CREATOR_SIDE_OPTIONS = [SO_CREATOR_ALLIES, SO_CREATOR_FRENCH]
SIDE_CHOICE_OPTIONS = [SO_SIDE_FIRST_CHOOSES, SO_SIDE_MORALE_AUCTION]
# Rule 17/18 optional rules are friendly-game options; at a tournament table the seat decides the army.

# Scenario starting options -> the slug the client uses in NTRmap.js
SCENARIO_SLUGS = {SO_SCENARIO_DEC_01: "dec_01", SO_SCENARIO_DEC_02: "dec_02"}
DEFAULT_SCENARIO = SO_SCENARIO_DEC_01

SCENARIO_NAMES = {
    SO_SCENARIO_DEC_01: "1 December 1805 (Morning)",
    SO_SCENARIO_DEC_02: "2 December 1805 (Morning)",
}
