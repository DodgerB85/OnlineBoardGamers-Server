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


def visible_ai_seats(game):
    return sorted(
        gp.seat_order
        for gp in game.players.select_related("player")
        if gp.player_id and gp.seat_order is not None and (gp.is_ai or gp.is_missing or gp.is_kicked)
    )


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
        state = rules_engine.load(game.gameData)
        if state.get("seed") is None or not isinstance(state.get("bagOrder"), list):
            state = rules_engine.prepare(state)
            game.gameData = json.dumps(state, separators=(",", ":"))
            game.save(update_fields=["gameData"])
        return state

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


def projection(game, pov, can_play_ai):
    if not game.gameData:
        return ""
    state = rules_engine.load(game.gameData)
    training = is_training(game)
    try:
        projected = rules_engine.project(
            state,
            pov,
            list(range(state.get("numSeats", 0))) if training else visible_ai_seats(game),
            can_play_ai,
            reveal_scores=training,
        )
    except rules_engine.EngineError:
        logger.exception("LBR projection failed for game %s", game.id)
        return ""
    return json.dumps(projected, separators=(",", ":"))


def replay_data(game, pov, can_play_ai):
    state = ensure_state(game)
    training = is_training(game)
    return rules_engine.replay(
        state,
        pov,
        list(range(state.get("numSeats", 0))) if training else visible_ai_seats(game),
        can_play_ai,
        reveal_scores=training,
    )
