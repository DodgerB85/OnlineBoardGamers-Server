"""PPF position lifecycle: dealing, departed seats and per-viewer projection."""

import json
import logging

import Lobby.sharedFunctions.constants as rf
from PPF import PPFconstants as rfPPF
from PPF import rules_engine

logger = logging.getLogger(__name__)

# A departed seat answers at most this many decisions in a row before the
# server gives up; a real turn needs far fewer.
MAX_PASSIVE_STEPS = 200


def starting_options(game):
    try:
        return json.loads(game.startingOptions) if game.startingOptions else []
    except ValueError:
        return []


def is_training(game):
    return rf.SO_TRAINING_GAME in starting_options(game)


def ensure_state(game):
    """Return the private position, dealing it on the server the first time."""
    if game.gameData:
        return rules_engine.load(game.gameData)

    options = starting_options(game)
    state = rules_engine.new_state(game.maxPlayers, [rule for rule in rfPPF.OPTIONAL_RULES if rule in options])
    game.gameData = json.dumps(state, separators=(",", ":"))
    game.turn = 1
    game.phase = rfPPF.PHASE_TURN
    game.save(update_fields=["gameData", "turn", "phase"])
    return state


def departed_seats(game):
    return {gp.seat_order for gp in game.players.all() if gp.is_missing or gp.is_kicked}


def play_departed(state, departed):
    """Answer every decision of a departed seat with its passive choice.

    Returns the new state and the engine result for it.
    """
    result = rules_engine.run(state, -1)
    for _ in range(MAX_PASSIVE_STEPS):
        if result["over"] or result["actor"] not in departed:
            return state, result
        state = {**state, "log": [*state["log"], [result["actor"], result["passive"]]]}
        result = rules_engine.run(state, -1)
    raise rules_engine.EngineError("departedLoop")


def projection(game, seat):
    """The position as seen from ``seat`` (negative: a spectator)."""
    if not game.gameData:
        return ""
    try:
        view = rules_engine.run(rules_engine.load(game.gameData), seat)["view"]
    except rules_engine.EngineError:
        logger.exception("PPF projection failed for game %s", game.id)
        return ""
    return json.dumps(view, separators=(",", ":"))
