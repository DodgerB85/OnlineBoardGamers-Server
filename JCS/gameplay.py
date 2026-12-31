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

MAX_OPEN_DEALS = 12
MAX_DEAL_NOTICES = 6
MAX_DEAL_ITEMS = 40
MAX_DEAL_NOTE = 300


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


def waiting_planners(state, result, departed):
    """Seats that still owe a sealed firm plan (``None``: no planning round is open).

    ``state["firmPlans"]`` holds the submitted ones as ``{seat: {actions, flexi}}``, outside the
    log, until the last one is in.
    """
    if result["planners"] is None:
        return None
    return [seat for seat in result["planners"] if seat not in departed and str(seat) not in state.get("firmPlans", {})]


def current_seats(game, state, result=None):
    """Active seats the engine expects: firm planners, or the deciding seat."""
    if game.gameStatus != "ACTIVE":
        return []
    result = rules_engine.run(state, -1) if result is None else result
    if result["over"]:
        return []
    waiting = None if is_training(game) else waiting_planners(state, result, departed_seats(game))
    return waiting or ([result["actor"]] if result["actor"] is not None else [])


def play_departed(state, departed, practice=False):
    """Play on without a human: departed seats choose passively, and once every firm plan is in
    they are revealed together (a practice game has one human, who goes seat by seat instead).

    Returns the new state and the engine result for it; ``result["waiting"]`` lists the planners
    and ``result["revealed"]`` says whether this uncovered hidden information.
    """
    result, revealed = rules_engine.run(state, -1), False
    for _ in range(MAX_PASSIVE_STEPS):
        waiting = None if practice or result["over"] else waiting_planners(state, result, departed)
        if waiting:
            return state, {**result, "revealed": revealed, "waiting": waiting}
        if waiting is not None:
            plans = [[int(seat), plan["actions"]] for seat, plan in state.get("firmPlans", {}).items() if int(seat) not in departed]
            state = {key: value for key, value in state.items() if key != "firmPlans"}
            entry = [rules_engine.SERVER, {"firmPlans": sorted(plans, key=lambda plan: plan[0])}]
        elif result["over"] or result["actor"] not in departed:
            return state, {**result, "revealed": revealed}
        else:
            entry = [result["actor"], result["passive"]]
        # through a batch, so that unarmed blackmail questions pass by themselves
        result = rules_engine.batch(state, [entry[1]], entry[0], False)
        revealed |= result["revealed"]
        state = {**state, "log": [*state["log"], *result["entries"]]}
    raise rules_engine.EngineError("departedLoop")


def live_view(game, state, seat):
    """The engine's view for ``seat``, or its own planning view while firm plans are being made.

    Everybody sees who is still planning, never what another player planned, nor whether it was nothing.
    """
    result = rules_engine.run(state, seat)
    waiting = None if is_training(game) or game.gameStatus != "ACTIVE" else waiting_planners(state, result, departed_seats(game))
    if waiting is None:
        return result["view"]
    view = rules_engine.plan(state, [], seat)["view"] if seat in waiting else {**result["view"], "options": []}
    return {**view, "publicOptions": [], "firmPlanning": {"waiting": waiting, "plan": state.get("firmPlans", {}).get(str(seat), {}).get("actions")}}


def drop_lost_pauses(state, result):
    """Forget the blackmail pauses of cards their seat no longer holds."""
    pauses = state.get("blackmailPauses")
    if not pauses or "hands" not in result:
        return state
    kept = {seat: {card: moments for card, moments in cards.items() if [int(seat), int(card)] in result["hands"]}
            for seat, cards in pauses.items()}
    return {**state, "blackmailPauses": kept}


def private_cards(game, seat):
    """What one seat alone knows about blackmail: its own pauses, and the cards shown to it or by it."""
    if seat < 0 or game.gameStatus != "ACTIVE":
        return {"pauses": {}, "shown": []}
    state = ensure_state(game)
    return {
        "pauses": state.get("blackmailPauses", {}).get(str(seat), {}),
        "shown": [{key: entry[key] for key in ("id", "by", "to", "card", "turn")} for entry in state.get("shownCards", [])
                  if entry["by"] == seat or (entry["to"] == seat and not entry.get("dismissed"))],
    }


def projection(game, seat):
    """The position as seen from ``seat`` (negative: a spectator)."""
    if not game.gameData:
        return ""
    try:
        state = rules_engine.load(game.gameData)
        view = live_view(game, state, seat)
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


def entries_until(state, entries, step):
    """The entries behind the first ``step`` visible steps (history skips blackmail passes)."""
    ends = rules_engine.history(state, entries, -1, False)["ends"]
    return entries[:ends[max(0, min(step, len(ends) - 1))]]


def history(game, user, selected_seat=None, step=None):
    state = ensure_state(game)
    entries = rules_engine.timeline(state)
    seat = viewer_seat(game, user, selected_seat, entries)
    shown = entries if step is None else entries_until(state, entries, step)
    result = rules_engine.history(state, shown, seat, selected_seat is not None)
    if len(shown) == len(entries):
        finish_position(game, result)
    else:
        result["rows"][0]["time"] = int(game.created) // 1000
    return {"rows": result["rows"], "view": result["view"], "departed": result["departed"], "last": len(result["rows"]) - 1}


def replay_data(game, user, selected_seat=None, max_step=None):
    """Every position (index = step) and the history rows, for one viewer."""
    state = ensure_state(game)
    entries = rules_engine.timeline(state)
    total = len(entries)
    if max_step is not None:
        entries = entries_until(state, entries, int(max_step))
    full = len(entries) == total
    seat = viewer_seat(game, user, selected_seat, entries)
    result = rules_engine.replay(state, entries, seat, selected_seat is not None)
    if full:
        finish_position(game, result)
    result["views"][-1] = result["view"]
    return {"rows": result["rows"], "views": result["views"], "departed": result["departed"], "last": len(result["rows"]) - 1}


def stored_deals(state):
    """Every offer and outcome saved with the game, outside the replayed log.

    A one-item request saved before two-sided deals ({id, by, option}) reads as an offer that gives nothing.
    """
    deals = []
    for entry in state.get("transferRequests", []):
        if "option" in entry:
            giver = next(iter(entry["option"].values()))["from"]
            entry = {"id": entry["id"], "from": entry["by"], "to": giver, "give": [], "take": [entry["option"]], "note": ""}
        deals.append(entry)
    return deals


def deal_action(deal):
    return {"deal": {key: deal[key] for key in ("from", "to", "give", "take")}}


def deal_audience(deal):
    """The seats that see a deal: both while it is open, then the one who did not settle it."""
    outcome = deal.get("outcome")
    if not outcome:
        return (deal["from"], deal["to"])
    return (deal["to"] if outcome == "cancelled" else deal["from"],)


def close_deal(deals, deal_id, outcome):
    """Turn an open offer into the notice its other player gets, and keep only each player's latest notices."""
    closed = next(deal for deal in deals if deal["id"] == deal_id)
    notice = {**closed, "outcome": outcome}
    kept = [deal for deal in deals if deal["id"] != deal_id]
    old = [deal for deal in kept if deal.get("outcome") and deal_audience(deal) == deal_audience(notice)]
    dropped = {deal["id"] for deal in old[:max(0, len(old) - MAX_DEAL_NOTICES + 1)]}
    return [*(deal for deal in kept if deal["id"] not in dropped), notice]


def deals_for(game, seat):
    """Negotiation is private to its two players and does not change turn clocks."""
    if seat < 0 or game.gameStatus != "ACTIVE":
        return []
    departed = departed_seats(game)
    visible = []
    for deal in stored_deals(ensure_state(game)):
        if seat not in deal_audience(deal) or departed.intersection((deal["from"], deal["to"])):
            continue
        if deal.get("outcome") != "accepted":
            deal = {**deal, "give": _hide_blackmail(deal["give"], seat), "take": _hide_blackmail(deal["take"], seat)}
        visible.append(deal)
    return visible


def _hide_blackmail(items, seat):
    """Name an offered blackmail card to its owner only; the other player gets its place in the list."""
    shown = []
    for index, item in enumerate(items):
        card = item.get("giveBlackmail")
        if card and card["from"] != seat:
            item = {"giveBlackmail": {"from": card["from"], "to": card["to"], "hidden": index}}
        shown.append(item)
    return shown


def named_blackmail(item, countered):
    """The card behind an item asked for: only one the countered offer already put forward, never by name."""
    if not isinstance(item, dict) or "giveBlackmail" not in item:
        return item
    value = item["giveBlackmail"]
    slot = value.get("hidden") if isinstance(value, dict) else None
    offered = countered["give"] if countered else []
    if type(slot) is not int or not 0 <= slot < len(offered) or "giveBlackmail" not in offered[slot]:
        raise ValueError("blackmail asked for by name")
    return offered[slot]
