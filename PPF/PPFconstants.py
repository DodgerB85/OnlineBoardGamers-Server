# PPF constants.

PHASE_TURN = 0
PHASE_GAME_OVER = 1

MAIN_PHASES = [PHASE_TURN]

# One User per possible AI seat (a GamePlayer row is unique per game and
# player). The seat itself is identified by GamePlayer.is_ai, never by name.
AI_USERNAMES = ["PPFAI", "PPFAI2", "PPFAI3", "PPFAI4", "PPFAI5"]

MIN_PLAYERS = 2
MAX_PLAYERS = 5

# Optional rules the create page can switch on. Each rides in startingOptions
# and maps to the engine Config flag of the same name.
OPTIONAL_RULES = ["nationBuilding", "badal", "wazirs", "khyberKnives", "openHands"]


# startingOptions key of an AI game whose AI also plays to pull the leader back.
AI_AGGRESSIVE = "aiAggressive"


def canonical_optional_rules(options):
    """The complete expansion includes Wazirs and requires Nation Building."""
    rules = set(rule for rule in OPTIONAL_RULES if rule in options)
    if "khyberKnives" in rules:
        rules.add("nationBuilding")
        rules.discard("wazirs")
    return [rule for rule in OPTIONAL_RULES if rule in rules]
