"""LBR position lifecycle: dealing, loading, and visibility projection."""

import json
import logging

import Lobby.sharedFunctions.constants as rf
from LBR import LBRconstants as rfLBR
from LBR import history as lbr_history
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


def passive_action(state):
    """The one action a departed seat's pass-only bot may take."""
    pending = state.get("pending")
    if not isinstance(pending, dict):
        return {"type": "pass"}
    kind = pending.get("kind")
    if kind == "treasure":
        return {"type": "treasure", "keep": pending["keepOptions"][0]}
    if kind == "warOrder":
        return {"type": "warOrder", "colour": state["war"]["conflicts"][0]["colour"]}
    if kind in ("warSupport", "revoltSupport"):
        return {"type": "support", "count": 0}
    if kind == "monument":
        return {"type": "monument", "build": None}
    return {"type": "pass"}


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


def decode_rewind(raw):
    """Read flat compressed rewind points, plus the legacy [[json]] wrapper."""
    if not raw:
        return []
    try:
        entries = json.loads(raw)
    except (TypeError, ValueError):
        return []
    points = []
    for entry in entries if isinstance(entries, list) else []:
        if isinstance(entry, list):
            entry = entry[0] if entry else ""
        if isinstance(entry, str) and entry:
            points.append(entry)
    return points


def decode_rewind_point(raw):
    """Read rewindTempData, which may be one point or a legacy [point] array."""
    if not raw:
        return None
    try:
        entry = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if isinstance(entry, list):
        entry = entry[0] if entry else None
    return entry if isinstance(entry, str) and entry else None


def encode_rewind(points):
    return json.dumps(points, separators=(",", ":")) if points else ""


def ensure_state(game):
    """Return the private position, dealing it on the server the first time."""
    if game.gameData:
        state = rules_engine.load(game.gameData)
        rules_engine.require_version(state)
        return state

    map_name, finish_round = setup_options(game)
    state = rules_engine.new_state(
        game.maxPlayers,
        map_name,
        finish_round,
        shadow_display_names(game),
    )
    game.gameData = rules_engine.dump(state)
    game.turn = 1
    game.phase = rfLBR.PHASE_TURN
    game.save(update_fields=["gameData", "turn", "phase"])
    return state


def final_standings(state, game, extra_departed=(), winner_seats=None):
    """The finished table in engine tiebreak order, with departed seats last.

    The engine sorts by the four colour scores after treasures from lowest to
    highest. The top live row wins, and every live row matching it on all four
    shares the victory. A departure finish passes a surviving human seat
    instead: the last human wins. With no human left, the best live (AI) seat(s)
    win by score; if every seat departed, the top-departed seat(s) keep a winner.
    """
    standings = rules_engine.standings(state)
    departed = set(extra_departed)
    departed.update(game.players.filter(is_missing=True).values_list("seat_order", flat=True))
    departed.update(game.players.filter(is_kicked=True).values_list("seat_order", flat=True))
    rows = standings["rows"]
    if winner_seats is not None:
        # The surviving human wins regardless of score, so show them first.
        winners = list(winner_seats)
        rows = [row for row in rows if row["seat"] in winners] + [
            row for row in rows if row["seat"] not in winners
        ]
    else:
        live = [row for row in rows if row["seat"] not in departed]
        if live:
            best = sorted(live[0]["scores"].values())
            winners = [row["seat"] for row in live if sorted(row["scores"].values()) == best]
        elif rows:
            best = sorted(rows[0]["scores"].values())
            winners = [row["seat"] for row in rows if sorted(row["scores"].values()) == best]
        else:
            winners = []
    live_rows = [row for row in rows if row["seat"] not in departed]
    departed_rows = [row for row in rows if row["seat"] in departed]
    return {**standings, "rows": live_rows + departed_rows, "winners": winners}


def projection(game, pov, user):
    if not game.gameData:
        return ""
    state = rules_engine.load(game.gameData)
    rules_engine.require_version(state)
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
    if projected.get("gameOver"):
        # The stored standings are derived data from the build that finished
        # the game; recompute so old saves show the current tiebreak winner.
        over = next(
            (entry for entry in reversed(state.get("history", [])) if lbr_history.event_name(entry) == "over"),
            None,
        )
        if over and lbr_history.over_reason(over) == "lastPlayer":
            # A surviving human wins regardless of score; with no human left,
            # rank the remaining AI seats by score.
            humans = list(
                game.players.filter(
                    player__isnull=False, is_ai=False, is_missing=False, is_kicked=False,
                ).values_list("seat_order", flat=True)
            )
            if len(humans) <= 1:
                projected["standings"] = final_standings(state, game, winner_seats=humans or None)
        else:
            projected["standings"] = final_standings(state, game)
    # Rust tracks seat turns for move processing. The table counts full rounds.
    projected["turnNumber"] = round_number(state["turnNumber"], state["numSeats"])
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
    for position, turn in zip(replay["positions"], lbr_history.derive_turns(history, state["numSeats"])):
        position["turnNumber"] = turn
    return replay
