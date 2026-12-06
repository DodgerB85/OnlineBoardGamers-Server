"""LBR position lifecycle: dealing, loading, and visibility projection."""

import json
import logging

import Lobby.sharedFunctions.constants as rf
from LBR import LBRconstants as rfLBR
from LBR import rules_engine

logger = logging.getLogger(__name__)


def setup_options(game):
    try:
        options = json.loads(game.startingOptions) if game.startingOptions else []
    except ValueError:
        options = []
    map_name = next(
        (option[4:] for option in options if isinstance(option, str) and option.startswith("map:")),
        "default",
    )
    return map_name, "finishRound" in options


def is_training(game):
    try:
        options = json.loads(game.startingOptions) if game.startingOptions else []
    except ValueError:
        options = []
    return rf.SO_TRAINING_GAME in options


def can_view_practice_hands(game, user):
    return user.is_authenticated and user.id == game.creator_id and is_training(game)


def round_number(seat_turn, num_seats):
    return (seat_turn - 1) // num_seats + 1


def project_history_rounds(history, num_seats):
    for entry in history:
        if "turn" in entry:
            entry["turn"] = round_number(entry["turn"], num_seats)


def shadow_display_names(game):
    """Take the practice-game labels the creator typed out of their notes."""
    if not game.players.filter(player__username__in=rf.SHADOW_PLAYER_NAMES).exists():
        return None
    creator_gp = game.players.filter(player_id=game.creator_id).first()
    if creator_gp is None or not creator_gp.notes:
        return None
    try:
        labels = json.loads(creator_gp.notes)
    except ValueError:
        return None
    if not isinstance(labels, list):
        return None
    names = {
        username: str(labels[index])[:40]
        for index, username in enumerate(rf.SHADOW_PLAYER_NAMES)
        if index < len(labels) and labels[index]
    }
    creator_gp.notes = ""
    creator_gp.save(update_fields=["notes"])
    return names or None


def ensure_state(game):
    """Return the private position, dealing it on the server the first time."""
    if game.gameData:
        return rules_engine.load(game.gameData)

    map_name, finish_round = setup_options(game)
    state = rules_engine.new_state(
        game.maxPlayers,
        map_name,
        finish_round,
        shadow_display_names(game),
    )
    game.gameData = json.dumps(state, separators=(",", ":"))
    game.turn = 1
    game.phase = rfLBR.PHASE_TURN
    game.save(update_fields=["gameData", "turn", "phase"])
    return state


def projection(game, pov, user):
    if not game.gameData:
        return ""
    state = rules_engine.load(game.gameData)
    practice = can_view_practice_hands(game, user)
    try:
        projected = rules_engine.project(
            state,
            pov,
            range(state["numSeats"]) if practice else (),
            practice,
            reveal_scores=practice,
        )
    except rules_engine.EngineError:
        logger.exception("LBR projection failed for game %s", game.id)
        return ""
    # Rust tracks seat turns for move processing. The table counts full rounds.
    projected["turnNumber"] = round_number(state["turnNumber"], state["numSeats"])
    project_history_rounds(projected["history"], state["numSeats"])
    return json.dumps(projected, separators=(",", ":"))


def replay_data(game, pov, user):
    state = ensure_state(game)
    practice = can_view_practice_hands(game, user)
    replay = rules_engine.replay(
        state,
        pov,
        range(state["numSeats"]) if practice else (),
        practice,
        reveal_scores=practice,
    )
    history = replay["history"]
    project_history_rounds(history, state["numSeats"])
    for position, entry in zip(replay["positions"], history):
        position["turnNumber"] = entry.get("turn", 1)
        position["history"] = history
    return replay
