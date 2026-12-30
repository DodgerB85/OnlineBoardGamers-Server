"""JCS position lifecycle: dealing, departed seats and per-viewer projection."""

import json
import logging

import Lobby.sharedFunctions.constants as rf
from JCS import JCSconstants as rfJCS
from JCS import rules_engine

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


def practice_display_names(game):
    """Practice aliases by username (creator hiddenData; migrates legacy notes)."""
    if not is_training(game):
        return {}
    creator_gp = game.players.filter(player_id=game.creator_id).first()
    if creator_gp is None:
        return {}
    hidden = creator_gp.hiddenData if isinstance(creator_gp.hiddenData, dict) else {}
    names = hidden.get("practiceDisplayNames")
    if not isinstance(names, dict) or not names:
        labels = None
        if creator_gp.notes:
            try:
                labels = json.loads(creator_gp.notes)
            except ValueError:
                labels = None
        if isinstance(labels, list):
            names = {
                username: str(labels[index])[:40]
                for index, username in enumerate(rf.SHADOW_PLAYER_NAMES)
                if index < len(labels) and labels[index]
            }
            creator_gp.hiddenData = {**hidden, "practiceDisplayNames": names}
            creator_gp.notes = ""
            creator_gp.save(update_fields=["hiddenData", "notes"])
    if not isinstance(names, dict):
        return {}
    return {str(username): str(label)[:40] for username, label in names.items()
            if isinstance(username, str) and isinstance(label, str) and label}


def ensure_state(game):
    """Return the private position, dealing it on the server the first time."""
    if game.gameData:
        return rules_engine.load(game.gameData)

    options = starting_options(game)
    scenario = next((s for s in rfJCS.SCENARIOS if s in options), rfJCS.SCENARIOS[0])
    difficulty = next((d for d in rfJCS.DIFFICULTIES if d in options), rfJCS.DEFAULT_DIFFICULTY)
    setup_draft = "setupDraft" in options
    state = rules_engine.new_state(game.maxPlayers, scenario, difficulty, setup_draft)
    game.gameData = json.dumps(state, separators=(",", ":"))
    game.turn = 1
    game.phase = rfJCS.PHASE_TURN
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
        state = rules_engine.load(game.gameData)
        view = rules_engine.run(state, seat)["view"]
        if game.gameStatus == "FINISHED" and not view["over"]:
            entries = rules_engine.timeline(state)
            event = entries[-1] if entries and isinstance(entries[-1], dict) else {}
            # Older departures recorded the winner only in GamePlayer.
            winner = (event["winner"] if "winner" in event else
                      game.players.filter(winner=True).values_list("seat_order", flat=True).first())
            view.update(over=True, winner=winner, options=[])
            if event:
                view["endReason"] = event["kind"]
    except rules_engine.EngineError:
        logger.exception("JCS projection failed for game %s", game.id)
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


def replay_data(game, user, selected_seat=None, max_step=None):
    """Every position (index = step) and the history rows, for one viewer."""
    state = ensure_state(game)
    entries = rules_engine.timeline(state)
    full = max_step is None or int(max_step) >= len(entries)
    if max_step is not None:
        entries = entries[:max(0, min(int(max_step), len(entries)))]
    seat = viewer_seat(game, user, selected_seat, entries)
    result = rules_engine.replay(state, entries, seat, selected_seat is not None)
    if full:
        finish_position(game, result)
    result["views"][-1] = result["view"]
    return {"rows": result["rows"], "views": result["views"], "departed": result["departed"], "last": len(entries)}


def transfer_requests(game, seat):
    """Negotiation is private to its two players and does not change turn clocks."""
    if seat < 0 or game.gameStatus != "ACTIVE":
        return []
    state = ensure_state(game)
    departed = departed_seats(game)
    visible = []
    for entry in state.get("transferRequests", []):
        giver = next(iter(entry["option"].values()))["from"]
        parties = (entry["by"], giver)
        if seat in parties and not departed.intersection(parties):
            visible.append(entry)
    return visible


def is_requestable(option, options):
    if not isinstance(option, dict) or len(option) != 1:
        return False
    kind, values = next(iter(option.items()))
    if not isinstance(values, dict) or any(type(values.get(key)) is not int for key in ("from", "to")):
        return False
    if kind not in ("giveCash", "giveCubes"):
        return option in options
    amount = values.get("amount")
    if type(amount) is not int or amount < 1:
        return False
    return any(kind in candidate and values == {**candidate[kind], "amount": amount}
               and amount <= candidate[kind]["amount"] for candidate in options)
