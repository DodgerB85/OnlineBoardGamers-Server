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


def display_names(game):
    """The practice-game labels stored with the position (username -> label)."""
    if not game.gameData:
        return {}
    try:
        state = rules_engine.load(game.gameData)
    except rules_engine.EngineError:
        return {}
    names = state.get("displayNames")
    if not isinstance(names, dict):
        return {}
    return {
        username: label
        for username, label in names.items()
        if isinstance(username, str) and isinstance(label, str)
    }


def ensure_state(game):
    """Return the private position, dealing it on the server the first time."""
    if game.gameData:
        state = rules_engine.load(game.gameData)
        if "displayNames" not in state:
            names = shadow_display_names(game)
            if names:
                state["displayNames"] = names
                game.gameData = json.dumps(state, separators=(",", ":"))
                game.save(update_fields=["gameData"])
        return state

    options = starting_options(game)
    state = rules_engine.new_state(game.maxPlayers, rfPPF.canonical_optional_rules(options))
    names = shadow_display_names(game)
    if names:
        state["displayNames"] = names
    game.gameData = json.dumps(state, separators=(",", ":"))
    game.turn = 1
    game.phase = rfPPF.PHASE_TURN
    game.save(update_fields=["gameData", "turn", "phase"])
    return state


def ai_seats(game):
    return {gp.seat_order for gp in game.players.all() if gp.is_ai}


def departed_seats(game):
    return {gp.seat_order for gp in game.players.all() if gp.is_missing or gp.is_kicked}


def final_standings(standings, present_seats):
    """Departed seats cannot place; retain the engine's ordering and ties."""
    present = [row for row in standings if row["seat"] in present_seats]
    rows = []
    previous_place = None
    place = 0
    for index, row in enumerate(present):
        if row["place"] != previous_place:
            place = index + 1
        previous_place = row["place"]
        rows.append({**row, "place": place, "left": False})
    rows.extend({**row, "place": len(present) + 1, "left": True}
                for row in standings if row["seat"] not in present_seats)
    return rows


def standings_winner(standings):
    leaders = [row["seat"] for row in standings if row["place"] == 1 and not row["left"]]
    return leaders[0] if len(leaders) == 1 else None


def finish_view(view, departed):
    if view["over"] and "standings" in view:
        present = {row["seat"] for row in view["standings"]} - set(departed)
        view["standings"] = final_standings(view["standings"], present)
        view["winner"] = standings_winner(view["standings"])


def play_departed(state, departed):
    """Answer every decision of a departed seat with its passive choice.

    Returns the new state and the engine result for it.
    """
    result = rules_engine.run(state, -1)
    for _ in range(MAX_PASSIVE_STEPS):
        # Several seats can be open at once (simultaneous loyalty); answer one at a time.
        move = next(([seat, choice] for seat, choice in result["actors"] if seat in departed), None)
        if result["over"] or move is None:
            return state, result
        state = {**state, "log": [*state["log"], move]}
        result = rules_engine.run(state, -1)
    raise rules_engine.EngineError("departedLoop")


def actor_seats(result):
    return [seat for seat, _ in result["actors"]]


def projection(game, seat):
    """The position as seen from ``seat`` (negative: a spectator)."""
    if not game.gameData:
        return ""
    try:
        state = rules_engine.load(game.gameData)
        view = rules_engine.run(state, seat)["view"]
        if game.gameStatus == "FINISHED" and not view["over"]:
            # Older departures recorded the winner only in GamePlayer.
            winner = game.players.filter(winner=True).values_list("seat_order", flat=True).first()
            view.update(over=True, winner=winner, options=[])
            entries = rules_engine.timeline(state)
            if entries and isinstance(entries[-1], dict):
                view["endReason"] = entries[-1]["kind"]
        finish_view(view, departed_seats(game))
    except rules_engine.EngineError:
        logger.exception("PPF projection failed for game %s", game.id)
        return ""
    return json.dumps(view, separators=(",", ":"))


def viewer_seat(game, user, selected_seat, entries):
    if selected_seat is not None:
        return selected_seat
    if is_training(game) and user.id == game.creator_id:
        return -2
    if user.is_authenticated:
        gp = game.players.filter(player=user).first()
        if gp and (
            not (gp.is_missing or gp.is_kicked)
            or any(isinstance(entry, dict) and entry["kind"] in ("resign", "kickout")
                   and entry["seat"] == gp.seat_order for entry in entries)
        ):
            return gp.seat_order
    return -1


def finish_position(game, result):
    """Patch the live view and the start row the way the page needs them."""
    if game.gameStatus == "FINISHED" and not result["view"]["over"]:
        result["view"].update(
            over=True, winner=game.players.filter(winner=True).values_list("seat_order", flat=True).first()
        )
    finish_view(result["view"], result["departed"])
    for row in result["rows"]:
        if row.get("finished"):
            row["winner"] = result["view"]["winner"]
    result["rows"][0]["time"] = int(game.created) // 1000


def history(game, user, selected_seat=None, step=None):
    state = ensure_state(game)
    entries = rules_engine.timeline(state)
    seat = viewer_seat(game, user, selected_seat, entries)
    last = len(entries)
    step = last if step is None else min(step, last)
    result = rules_engine.history(state, entries[:step], seat, selected_seat is not None)
    if step == last:
        finish_position(game, result)
    else:
        result["rows"][0]["time"] = int(game.created) // 1000
    return {**result, "step": step, "last": last}


def replay_data(game, user, selected_seat=None):
    """Every position (index = step) and the history rows, for one viewer."""
    state = ensure_state(game)
    entries = rules_engine.timeline(state)
    seat = viewer_seat(game, user, selected_seat, entries)
    result = rules_engine.replay(state, entries, seat, selected_seat is not None)
    finish_position(game, result)
    departed = set()
    for entry, view in zip(entries, result["views"][1:]):
        if isinstance(entry, dict) and entry["kind"] in ("resign", "kickout"):
            departed.add(entry["seat"])
        finish_view(view, departed)
    result["views"][-1] = result["view"]
    return {"rows": result["rows"], "views": result["views"], "departed": result["departed"], "last": len(entries)}
