import base64
import gzip
import json
import secrets
import time
from typing import TYPE_CHECKING, cast

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext
from django.views.decorators.cache import never_cache

from Lobby.directMessages import unread_by_sender
from Lobby.gameViewHelpers import (
    build_show_game_data,
    process_game_with_mutex,
    shared_bug_entry,
    shared_cast_vote,
    shared_save_notes,
    shared_save_zoom,
)
from Lobby.models import Game
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, is_super_user, resolve_kickout_voter
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from Lobby.sharedFunctions.sharedFunctions import SF_updateFlexiTime
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage
from JCS import gameplay, rules_engine
from JCS.JCSconstants import PHASE_GAME_OVER, PHASE_TURN

if TYPE_CHECKING:
    from Lobby.presenters import JCSpresenter

# A batch covers one player's run of decisions; a full turn is well under this.
MAX_BATCH = 64
# Per player; the oldest one goes first.
MAX_SHOWN_CARDS = 12

# Engine refusals that pass by themselves: the offer stays open.
WAITING_PROBLEMS = ("finish the current decision first", "your shares are already counted in this election")


def index(request):
    return HttpResponse("Hello, world. You're at JCS", headers={"X-Robots-Tag": "noindex"})


def helpJCS(request):
    return render(request, "JCS/JCShelp.html")


@login_required
def createJCSgame(request):
    from JCS.common import create_jcs_game

    return create_jcs_game(request)


def pov_for_user(game, user):
    """The seat whose hand and options this user sees (negative: spectator)."""
    if not user.is_authenticated:
        return -99
    if gameplay.is_training(game) and user.id == game.creator_id:
        # Practice games are hotseat: the creator sees the seat that must act.
        actor = rules_engine.run(gameplay.ensure_state(game), -1)["actor"]
        return actor if actor is not None else -2
    gp = game.players.filter(player=user).first()
    if gp is None or gp.is_missing or gp.is_kicked:
        return -1 if is_game_admin(user) or is_super_user(user) else -9
    return gp.seat_order


def requested_seat(request, game, value):
    if value is None:
        return None, None
    if not (is_game_admin(request.user) or is_super_user(request.user)):
        return None, JsonResponse({"error": gettext("Only game admins can switch seats.")}, status=403)
    if str(value) not in {str(seat) for seat in range(game.maxPlayers)}:
        return None, JsonResponse({"error": gettext("Invalid seat")}, status=404)
    return int(value), None


@never_cache  # responses carry the viewer's private hand
def showJCSgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(request, game_id, "JCS", default_zoom=100, settings_debug_key="JCS_USE_SOURCE_CODE", clear_chat_notification=False)
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("JCSpresenter", currentGame.presenter())
    selected_seat, error = requested_seat(request, currentGame, request.GET.get("seat"))
    if error is not None:
        return error
    state = gameplay.ensure_state(currentGame)
    sync_current_players(currentGame, presenter, state)
    aliases = gameplay.practice_display_names(currentGame)
    display = lambda names: [aliases.get(name, name) for name in names]

    returnData = {**result["base_data"]}
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "allPlayerListBySeat": json.dumps(display(presenter.getAllPlayersOrderedySeatInArray(True, False))),
            "seatKickouts": seat_kickouts(presenter),
            "missingPlayers": display(presenter.getMissingPlayersNamesArray()),
            "rulesVersion": rules_engine.RULES_VERSION,
            "positionVersion": currentGame.latestUpdate,
            "canSwitchSeats": is_game_admin(request.user) or is_super_user(request.user),
            "selectedSeat": selected_seat,
        }
    )
    if result["is_authenticated"]:
        returnData.update(result["auth_data"])
        if result["is_involved"]:
            returnData.update(result["involved_data"])
            if gameplay.is_training(currentGame) and request.user.id == currentGame.creator_id:
                # Legacy practice games stored aliases in notes; migration clears them.
                returnData["notes"] = currentGame.players.filter(player=request.user).values_list("notes", flat=True).first() or ""
    returnData["pov"] = selected_seat if selected_seat is not None else pov_for_user(currentGame, request.user)
    if spoilerFree:
        player_names = json.loads(returnData["allPlayerListBySeat"])
        history = gameplay.history(currentGame, request.user, selected_seat, int(replayStep) - 1)
        returnData.update(
            gameData=json.dumps(history["view"], separators=(",", ":")),
            history=history["rows"],
            replayStep=history["last"] + 1,
            finishedGame=history["view"]["over"],
            missingPlayers=[player_names[seat] for seat in history["departed"]],
            turn=history["view"]["turn"],
            phase=PHASE_GAME_OVER if history["view"]["over"] else PHASE_TURN,
            KickoutFlexiDataArray=[],
            deleteVotesData="{}",
            statsExcludeVotesData="{}",
            kickoutVotesData="{}",
            kickoutRequired=0,
            secondsToNextKickout=-1,
            chatData="",
            chatNotification=False,
            nextURL="",
            positionVersion=None,
        )
    else:
        seat = returnData["pov"] if selected_seat is None else selected_seat
        returnData["gameData"] = gameplay.projection(currentGame, seat)
    returnData["deals"] = [] if spoilerFree else gameplay.deals_for(currentGame, returnData["pov"])
    returnData["privateCards"] = gameplay.private_cards(currentGame, -1 if spoilerFree else returnData["pov"])
    return render(request, "JCS/showJCSgame.html", returnData)


def sync_current_players(game, presenter, state):
    """Repair old games whose saved current player no longer matches the engine."""
    if game.gameStatus != "ACTIVE":
        return
    expected = gameplay.current_seats(game, state)
    current = set(game.players.filter(is_current=True).values_list("seat_order", flat=True))
    if current != set(expected):
        presenter.setCurrentPlayersFromArrInTurnOrder(presenter.namesForSeats(expected), current_player_seats=expected)


def seat_kickouts(presenter):
    """The current players past their time (several plan firm investments at once): [seat, kickoutRequired].

    Never one who is still in time: a blackmail pause hides whom it asks.
    """
    late = [
        [gp.seat_order, presenter.kickoutRequired(gp.player.username)]
        for gp in presenter.gameObj.players.filter(is_current=True, is_missing=False, is_kicked=False).select_related("player")
        if gp.player
    ]
    return [entry for entry in late if entry[1] > 0]


def poll_status(presenter):
    kickout_required = presenter.kickoutRequired()
    return {
        "seatKickouts": seat_kickouts(presenter),
        "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        "kickoutRequired": kickout_required,
        # A blackmail pause hides its seat until the table may have to kick that player out.
        "pausedSeat": presenter.gameObj.players.filter(is_current=True).values_list("seat_order", flat=True).first()
        if kickout_required > 0 else None,
        "rulesVersion": rules_engine.RULES_VERSION,
        "KickoutFlexiDataArray": [
            [gp.player.username, gp.flexiSecondsUsed]
            for gp in presenter.gameObj.players.exclude(is_kicked=True).select_related("player")
            if gp.player and gp.flexiSecondsUsed
        ],
        "kickoutVotesData": presenter.getKickoutVotesData(),
        "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
    }


def position_data(request, game, presenter, selected_seat):
    seat = pov_for_user(game, request.user) if selected_seat is None else selected_seat
    aliases = gameplay.practice_display_names(game)
    return {
        "latestUpdate": game.latestUpdate,
        "gameData": gameplay.projection(game, seat),
        "deals": gameplay.deals_for(game, seat),
        "privateCards": gameplay.private_cards(game, seat),
        "finishedGame": game.gameStatus == "FINISHED",
        "missingPlayers": [aliases.get(name, name) for name in presenter.getMissingPlayersNamesArray()],
        **poll_status(presenter),
    }


def move_response(request, game, presenter, selected_seat=None):
    return JsonResponse(position_data(request, game, presenter, selected_seat))


@never_cache
def processJCSturn(request):
    return process_game_with_mutex(request, _processJCSturn, mutex_prefix="processTurn_")


@login_required()
def _processJCSturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="JCS")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("JCSpresenter", currentGame.presenter())
    selected_seat, error = requested_seat(request, currentGame, jsonData.get("seat"))
    if error is not None:
        return error
    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    action = jsonData.get("action")
    if action in ("move", "preview"):
        return perform_move(request, currentGame, jsonData, presenter, selected_seat)
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)
    if action in ("firmPlan", "redoFirmPlan"):
        return perform_firm_plan(request, currentGame, jsonData, presenter, selected_seat)
    if action == "deal":
        return perform_deal(request, currentGame, jsonData, presenter, selected_seat)
    if action == "blackmail":
        return perform_blackmail(request, currentGame, jsonData, presenter, selected_seat)
    if action == "loadRewind":
        if selected_seat is None and pov_for_user(currentGame, request.user) < 0 and not (is_game_admin(request.user) or is_super_user(request.user)):
            return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)
        return loadRewind(request, currentGame, jsonData, presenter, selected_seat)
    if action in ("resign", "kickout") and gameplay.is_training(currentGame):
        return JsonResponse({"error": gettext("Players cannot leave a seat in a practice game.")}, status=403)
    voter, voter_gp = request.user, None
    if action == "resign":
        if is_super_user(request.user) and selected_seat is not None:
            target_gp = currentGame.players.filter(seat_order=selected_seat, is_missing=False, is_kicked=False).first()
        else:
            target_gp = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).first()
        if target_gp is None or not presenter.isMyMove(target_gp.player.username):
            return JsonResponse({"error": gettext("You can only resign on your turn.")}, status=403)
        if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True})
    elif action == "kickout":
        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if voter_gp is None or target_gp.player == request.user or target_gp.pk == voter_gp.pk:
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)
        target_is_current = target_gp.is_current and not target_gp.is_missing and not target_gp.is_kicked
        # The client sends the vote target as a seat/name; keep the timeout check above.
        if not target_is_current or presenter.kickoutRequired(target_gp.player.username) != 2:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)
        if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
            SN_sendAdminErrorMessage(
                f"SYNC ERROR IN: JCS kickout - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {jsonData.get('latestUpdate')} - DB_LU: {currentGame.latestUpdate}"
            )
            return JsonResponse({"syncError": True}, safe=False)
    else:
        return HttpResponse(status=204)

    return apply_departure(request, currentGame, presenter, target_gp, action, selected_seat, voter, voter_gp)


@transaction.atomic
def perform_deal(request, game, data, presenter, selected_seat):
    """Propose, counter, accept, reject or cancel a deal, or dismiss the notice of its outcome."""
    if str(data.get("latestUpdate")) != str(game.latestUpdate):
        return JsonResponse({"syncError": True})
    seat = selected_seat if selected_seat is not None else pov_for_user(game, request.user)
    departed = gameplay.departed_seats(game)
    if seat < 0 or seat in departed:
        return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)
    if data.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
    state = gameplay.ensure_state(game)
    deals = gameplay.stored_deals(state)
    operation = data.get("operation")
    # An offer may be settled or gone by the time a click arrives: the answer then shows what happened to it.
    deal = next((deal for deal in deals if deal["id"] == data.get("dealID")), None)
    is_open = deal is not None and not deal.get("outcome")
    if operation == "propose":
        if data.get("dealID") is not None and (not is_open or deal["to"] != seat):
            return JsonResponse({"error": gettext("That offer is no longer open.")}, status=400)
        offer, error = read_offer(data, game, state, seat, departed, deal)
        if error is not None:
            return JsonResponse({"error": error}, status=400)
        if deal is not None:
            deals = [other for other in deals if other["id"] != deal["id"]]
        terms = ("from", "to", "give", "take", "note")
        mine = [other for other in deals if other["from"] == seat and not other.get("outcome")]
        if not any(all(other[key] == offer[key] for key in terms) for other in mine):
            if len(mine) >= gameplay.MAX_OPEN_DEALS:
                return JsonResponse({"error": gettext("Cancel one of your offers before sending another.")}, status=400)
            deals = [*deals, offer]
    elif operation in ("accept", "reject", "cancel", "dismiss"):
        if deal is None or (is_open if operation == "dismiss" else not is_open):
            return move_response(request, game, presenter, selected_seat)
        allowed = gameplay.deal_audience(deal) if operation == "dismiss" else (deal["from" if operation == "cancel" else "to"],)
        if seat not in allowed:
            return JsonResponse({"error": gettext("This offer belongs to another player.")}, status=403)
        if operation == "accept":
            if deal["from"] in departed:
                return JsonResponse({"error": gettext("That player has left the game.")}, status=400)
            problem = deal_problem(state, deal)
            if problem in WAITING_PROBLEMS:
                return JsonResponse({"error": gettext("This offer has to wait until the current decision is finished.")}, status=400)
            if problem is not None:
                return stale_deal_error(request, game, state, deals, deal, problem, presenter, selected_seat)
            return perform_move(request, game, {**data, "action": "move", "actions": [gameplay.deal_action(deal)],
                                               "actionID": deal["id"]}, presenter, selected_seat, deal["id"])
        if operation == "dismiss":
            deals = [other for other in deals if other["id"] != deal["id"]]
        else:
            deals = gameplay.close_deal(deals, deal["id"], "rejected" if operation == "reject" else "cancelled")
    else:
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    # Negotiation leaves the position version and the current player's clock alone.
    game.gameData = rules_engine.dump({**state, "transferRequests": deals})
    game.save(update_fields=["gameData"])
    return move_response(request, game, presenter, selected_seat)


def read_offer(data, game, state, seat, departed, countered):
    """The offer in a request, checked against the current position: (offer, None) or (None, error)."""
    to, give, take, note = (data.get(key) for key in ("to", "give", "take", "note"))
    if (
        type(to) is not int or not 0 <= to < game.maxPlayers or to == seat
        or (countered is not None and to != countered["from"])
        or not isinstance(give, list) or not isinstance(take, list)
        or not 1 <= len(give) + len(take) <= gameplay.MAX_DEAL_ITEMS
        or not isinstance(note, str) or len(note) > gameplay.MAX_DEAL_NOTE
    ):
        return None, gettext("Invalid offer.")
    if to in departed:
        return None, gettext("That player has left the game.")
    try:
        take = [gameplay.named_blackmail(item, countered) for item in take]
    except ValueError:
        # the same answer whether or not the other player holds that card
        return None, gettext("You cannot ask for a facedown blackmail card. Its owner can add it in a counteroffer.")
    offer = {"id": secrets.token_hex(12), "from": seat, "to": to, "give": give, "take": take, "note": note.strip()}
    if countered is not None:
        offer["counter"] = True
    if deal_problem(state, offer) is not None:
        return None, gettext("This deal is not possible right now.")
    return offer, None


def deal_problem(state, deal):
    """Why the engine refuses the deal now, or None. Not for players: it may name a hidden card's trouble."""
    try:
        rules_engine.batch(state, [gameplay.deal_action(deal)], deal["to"], True)
    except rules_engine.EngineError as error:
        return str(error)
    return None


def stale_deal_error(request, game, state, deals, deal, problem, presenter, selected_seat):
    """Remove an offer that can no longer be fulfilled, tell its sender, and say why."""
    message = gettext("There is not enough cash left for this deal, so the offer was removed.") if problem == "not enough cash" else gettext(
        "Something in this deal is no longer available, so the offer was removed.")
    game.gameData = rules_engine.dump({**state, "transferRequests": gameplay.close_deal(deals, deal["id"], "failed")})
    game.save(update_fields=["gameData"])
    return JsonResponse({"dealError": message, **position_data(request, game, presenter, selected_seat)})


@transaction.atomic
def perform_blackmail(request, game, data, presenter, selected_seat):
    """Arm a held card's pauses, show the card to one player, or dismiss a card one was shown."""
    if str(data.get("latestUpdate")) != str(game.latestUpdate):
        return JsonResponse({"syncError": True})
    seat = selected_seat if selected_seat is not None else pov_for_user(game, request.user)
    if seat < 0 or seat in gameplay.departed_seats(game):
        return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)
    if data.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
    state = gameplay.ensure_state(game)
    operation, card = data.get("operation"), data.get("card")
    shown = state.get("shownCards", [])
    if operation == "dismiss":
        shown = [{**entry, "dismissed": True} if entry["to"] == seat and entry["id"] == data.get("shownID") else entry
                 for entry in shown]
    elif operation in ("pause", "show"):
        result = rules_engine.run(state, seat)
        if type(card) is not int or [seat, card] not in result["hands"]:
            return JsonResponse({"error": gettext("You do not hold that blackmail card.")}, status=400)
        if operation == "pause":
            moments, legal = data.get("moments"), result["view"]["pauseMoments"][str(card)]["moments"]
            if not isinstance(moments, list) or any(moment not in legal for moment in moments):
                return JsonResponse({"error": gettext("Invalid request.")}, status=400)
            pauses = state.get("blackmailPauses", {})
            own = {**pauses.get(str(seat), {}), str(card): [moment for moment in legal if moment in moments]}
            state = {**state, "blackmailPauses": {**pauses, str(seat): own}}
        else:
            to = data.get("to")
            if type(to) is not int or not 0 <= to < game.maxPlayers or to == seat or to in gameplay.departed_seats(game):
                return JsonResponse({"error": gettext("Choose another player in this game.")}, status=400)
            entry = {"by": seat, "to": to, "card": card, "turn": result["view"]["turn"]}
            # Showing it again in the same turn replaces the earlier entry.
            shown = [item for item in shown if any(item[key] != entry[key] for key in entry)]
            shown.append({"id": secrets.token_hex(12), **entry})
            mine = [item for item in shown if item["by"] == seat]
            if len(mine) > MAX_SHOWN_CARDS:
                shown.remove(mine[0])
    else:
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    # Like transfer requests, this leaves the position version and the clock alone.
    game.gameData = rules_engine.dump({**state, "shownCards": shown})
    game.save(update_fields=["gameData"])
    return move_response(request, game, presenter, selected_seat)


@transaction.atomic
def perform_firm_plan(request, game, data, presenter, selected_seat):
    """Store one seat's sealed firm plan, or take it back; the last plan in reveals them all.

    Like a transfer request, a stored plan leaves the position version alone: the other
    planners' drafts and submissions stay valid.
    """
    seat = selected_seat if selected_seat is not None else pov_for_user(game, request.user)
    departed = gameplay.departed_seats(game)
    if seat < 0 or seat in departed or gameplay.is_training(game):
        return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)
    state = gameplay.ensure_state(game)
    actions, version = data.get("actions"), str(data.get("latestUpdate"))
    redo = data["action"] == "redoFirmPlan"
    receipt = [request.user.id, selected_seat, data.get("actionID"), version, actions]
    if not redo and state.get("receipts", {}).get(str(request.user.id)) == receipt:
        return move_response(request, game, presenter, selected_seat)
    if version != str(game.latestUpdate):
        return JsonResponse({"syncError": True})
    if data.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
    if not redo and (not isinstance(actions, list) or len(actions) > MAX_BATCH):
        return JsonResponse({"error": gettext("Invalid move.")}, status=400)

    plans = dict(state.get("firmPlans", {}))
    stored = plans.pop(str(seat), None)
    name = presenter.getSeatNameMap().get(seat, request.user.username)
    if redo:
        if stored is None:
            return move_response(request, game, presenter, selected_seat)
        # their time runs on as if they had not submitted
        game.players.filter(seat_order=seat).update(flexiSecondsUsed=stored["flexi"])
        new_state = {**state, "firmPlans": plans}
        waiting = gameplay.waiting_planners(new_state, rules_engine.run(new_state, -1), departed)
    else:
        if stored is not None and stored["actions"] == actions:
            return move_response(request, game, presenter, selected_seat)
        try:
            if stored is not None or rules_engine.plan(state, actions, seat)["view"]["decision"]["kind"] != "firmsAct":
                raise rules_engine.EngineError("unfinishedPlan")
            flexi = game.players.get(seat_order=seat).flexiSecondsUsed
            new_state = {**state, "firmPlans": {**plans, str(seat): {"actions": actions, "flexi": flexi}}}
            new_state, result = gameplay.play_departed(new_state, departed)
        except rules_engine.EngineError:
            return JsonResponse({"error": gettext("That move is not legal."), "reload": True}, status=400)
        waiting = result.get("waiting") if len(new_state["log"]) == len(state["log"]) else None
        if waiting is None:
            new_state["receipts"] = {**state.get("receipts", {}), str(request.user.id): receipt}
            return commit_state(request, game, presenter, state, new_state, result, selected_seat, result["revealed"])
        SF_updateFlexiTime(game, game.latestUpdate, int(time.time()) * 1000, name, game.kickoutDuration)

    game.gameData = rules_engine.dump(new_state)
    presenter.setCurrentPlayersFromArrInTurnOrder(
        presenter.namesForSeats(waiting), acting_username=name, old_latest_update=game.latestUpdate, current_player_seats=waiting
    )
    game.save()
    response = position_data(request, game, presenter, selected_seat)
    if redo:
        response["firmPlan"] = stored["actions"]
    return JsonResponse(response)


def perform_move(request, currentGame, jsonData, presenter, selected_seat, accepted_deal=None):
    actions = jsonData.get("actions")
    action_id = jsonData.get("actionID")
    version = str(jsonData.get("latestUpdate"))
    preview = jsonData["action"] == "preview"
    if (
        not isinstance(actions, list)
        or not 1 <= len(actions) <= MAX_BATCH
        or not isinstance(action_id, str)
        or not 1 <= len(action_id) <= 64
    ):
        return JsonResponse({"error": gettext("Invalid move.")}, status=400)
    # Only accepting a stored offer may commit a deal: its other player consented to those exact terms.
    # Only the last sealed firm plan reveals them all.
    if any(isinstance(action, dict) and ("firmPlans" in action or (accepted_deal is None and "deal" in action)) for action in actions):
        return JsonResponse({"error": gettext("That move is not legal.")}, status=400)

    if currentGame.gameStatus not in ("ACTIVE", "FINISHED"):
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)
    state = gameplay.ensure_state(currentGame)
    receipt = [request.user.id, selected_seat, action_id, version, actions]
    if not preview and state.get("receipts", {}).get(str(request.user.id)) == receipt:
        return move_response(request, currentGame, presenter, selected_seat)

    if version != str(currentGame.latestUpdate):
        return JsonResponse({"syncError": True})
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)
    if jsonData.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)

    seat = selected_seat
    if seat is None:
        if gameplay.is_training(currentGame) and request.user.id == currentGame.creator_id:
            seat = -2
        else:
            seat = pov_for_user(currentGame, request.user)
            if seat < 0:
                return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)

    try:
        if preview and seat >= 0 and not gameplay.is_training(currentGame) and rules_engine.run(state, -1)["planners"] is not None:
            planned = rules_engine.plan(state, actions, seat)
            return JsonResponse({"gameData": json.dumps(planned["view"], separators=(",", ":")), "handoff": False})
        batch = rules_engine.batch(state, actions, seat, preview)
        if preview:
            if batch.get("commitRequired") and not batch.get("handoff"):
                return JsonResponse({"commitRequired": True})
            # handoff: the batch passes the decision on (or ends the game) and reveals nothing hidden.
            return JsonResponse({"gameData": json.dumps(batch["view"], separators=(",", ":")), "handoff": bool(batch.get("handoff"))})

        log = [*state["log"], *batch["entries"]]
        departed = gameplay.departed_seats(currentGame)
        practice = gameplay.is_training(currentGame)
        if not batch["over"] and (batch["actor"] in departed or batch["planners"] is not None):
            new_state, result = gameplay.play_departed({**state, "log": log}, departed, practice)
        else:
            new_state, result = {**state, "log": log}, batch
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("That move is not legal."), "reload": True}, status=400)

    # A reveal (dice, draws, bot moves) ends rewinding in a real game. A practice game has one
    # human who sees every seat anyway, so they may rewind past anything.
    revealed = not gameplay.is_training(currentGame) and (batch["revealed"] or len(new_state["log"]) != len(log))
    if accepted_deal is not None:
        new_state["transferRequests"] = gameplay.close_deal(gameplay.stored_deals(state), accepted_deal, "accepted")
    # one per player: another player's move must not make a retry look new
    new_state["receipts"] = {**state.get("receipts", {}), str(request.user.id): receipt}
    return commit_state(request, currentGame, presenter, state, new_state, result, selected_seat, revealed)


def finish_order(result, present_seats):
    """Winner first, then the other present seats by victory points."""
    players = result["view"]["players"]
    return sorted(present_seats, key=lambda seat: (seat != result["winner"], -players[seat]["vp"], seat))


@transaction.atomic
def commit_state(request, currentGame, presenter, old_state, new_state, result, selected_seat, revealed=False, event=None):
    now = int(time.time())
    new_state = gameplay.drop_lost_pauses(new_state, result)
    entries = [*rules_engine.timeline(old_state)]
    if event:
        entries.append(event)
    entries.extend([seat, choice, now] for seat, choice in new_state["log"][len(old_state["log"]):])
    new_state["timeline"] = entries
    finished = result["over"]
    if revealed:
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""
    present = [gp.seat_order for gp in currentGame.players.all() if not (gp.is_missing or gp.is_kicked)]
    acting_username = request.user.username
    if selected_seat is not None and not gameplay.is_training(currentGame) and (not event or is_super_user(request.user)):
        acting_username = presenter.getSeatNameMap().get(selected_seat, acting_username)
    save_jcs_state(
        currentGame,
        presenter,
        game_data=rules_engine.dump(new_state),
        phase=PHASE_GAME_OVER if finished else PHASE_TURN,
        next_seats=[] if finished else result.get("waiting") or [result["actor"]],
        acting_username=acting_username,
        finished=finished,
        winner_seats=[result["winner"]] if finished and result["winner"] is not None else [],
        final_positions=finish_order(result, present) if finished else [],
        rewind_point=None if finished or revealed else json.dumps({"to": len(old_state["log"])}),
        request=request,
    )
    return move_response(request, currentGame, presenter, selected_seat)


@transaction.atomic
def apply_departure(request, currentGame, presenter, target_gp, action, selected_seat, voter=None, voter_gp=None):
    if action == "kickout":
        kickout_vote_result = presenter.processKickoutVote(voter or request.user, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

    state = gameplay.ensure_state(currentGame)
    departed = gameplay.departed_seats(currentGame) | {target_gp.seat_order}
    remaining = list(
        currentGame.players.filter(player__isnull=False, is_ai=False)
        .exclude(seat_order__in=departed).values_list("seat_order", flat=True)
    )
    event = {"kind": action, "seat": target_gp.seat_order, "time": int(time.time())}
    new_state = dict(state)
    new_state.pop("receipts", None)
    if len(remaining) <= 1:
        result = rules_engine.run(state, -1)
        winner = remaining[0] if remaining else result["view"]["crown"]
        result.update(over=True, winner=winner)
        event.update(finished=True, winner=winner)
    else:
        try:
            new_state, result = gameplay.play_departed(new_state, departed)
        except rules_engine.EngineError:
            SN_sendAdminErrorMessage(f"JCS departed seat could not finish its decisions - gameID: {currentGame.id}")
            return JsonResponse({"error": gettext("The departed seat could not finish its turn.")}, status=400)

    missing_player = target_gp.player
    presenter.addMissingPlayer(missing_player)
    if action == "kickout":
        presenter.addKickedPlayer(missing_player)
        target_gp.is_current = False
        target_gp.save(update_fields=["is_current"])
    presenter.checkForHostChange(missing_player)
    return commit_state(request, currentGame, presenter, state, new_state, result, selected_seat, True, event)


def save_jcs_state(
    current_game,
    presenter,
    *,
    game_data,
    phase,
    next_seats,
    acting_username,
    finished,
    winner_seats,
    final_positions,
    rewind_point,
    request,
):
    """Save one accepted position, then notify; shared by moves and departures."""
    old_ver = current_game.latestUpdate
    current_game.gameData = game_data
    current_game.phase = phase
    SF_updateFlexiTime(current_game, old_ver, int(time.time()) * 1000, acting_username, current_game.kickoutDuration)

    new_ver = (int(old_ver) % 1000) + 1
    current_game.latestUpdate = str((int(time.time()) * 1000) + new_ver)
    current_game.autoMoves = None

    presenter.setCurrentPlayersFromArrInTurnOrder(
        presenter.namesForSeats(next_seats),
        acting_username=acting_username,
        old_latest_update=old_ver,
        current_player_seats=next_seats,
    )
    if finished and current_game.maxPlayers == 1:
        # The shared solo turn fallback also runs when the turn queue is empty.
        current_game.players.update(is_current=False, remainingTurnOrder=None)
        current_game.serverCurrentPlayerNamesInTurnOrder = []

    # SAVE BEFORE NOTIFICATIONS
    current_game.save()

    if finished:
        presenter.endGame(request, [], final_positions, current_game.id, winnerSeats=winner_seats)
    elif not gameplay.is_training(current_game):
        playerListToNotify = [name for name in presenter.getArrayOfIsCurrentPlayers() if name != acting_username]
        if playerListToNotify:
            presenter.sendYourTurnNotification(
                "JCS", playerListToNotify, current_game.id, presenter.getGameName(), current_game, old_ver
            )

    if rewind_point is not None:
        currentRewindData = json.loads(current_game.rewindData) if current_game.rewindData else []
        if current_game.rewindTempData:
            temp_point = json.loads(current_game.rewindTempData)
            if not currentRewindData or (currentRewindData[-1] != temp_point and [rewind_point] != temp_point):
                currentRewindData.append(temp_point)
            current_game.rewindTempData = ""
        if not currentRewindData or currentRewindData[-1][0] != rewind_point:
            currentRewindData.append([rewind_point])
            while len(currentRewindData) > 20:
                currentRewindData.pop(0)
        current_game.rewindData = json.dumps(currentRewindData)

    presenter.clearKickoutVotes()
    current_game.save()


@transaction.atomic
def loadRewind(request, currentGame, jsonData, presenter, selected_seat):
    if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
        SN_sendAdminErrorMessage(f"SYNC ERROR IN: JCS loadRewind - gameID: {currentGame.id} - User: {request.user.username}")
        return JsonResponse({"syncError": True}, safe=False)

    no_data = gettext("Nothing to rewind: you cannot go back past dice, drawn cards or a reveal.")
    currentRewindDataArray = json.loads(currentGame.rewindData) if currentGame.rewindData else []
    if not currentRewindDataArray:
        return JsonResponse({"errorMessage": no_data}, safe=False)

    loadDataArr = currentRewindDataArray.pop()
    while loadDataArr[0] == currentGame.gameData and currentRewindDataArray:
        loadDataArr = currentRewindDataArray.pop()

    state = rules_engine.load(currentGame.gameData)
    saved_point = json.loads(loadDataArr[0])
    length = saved_point["to"]
    result = rules_engine.run(state, -1)
    if not gameplay.is_training(currentGame) and length < result["lastReveal"]:
        return JsonResponse({"errorMessage": gettext("You cannot rewind past a private reveal.")})
    if length >= len(state["log"]):
        return JsonResponse({"errorMessage": no_data})

    seat = selected_seat if selected_seat is not None else pov_for_user(currentGame, request.user)
    if seat < 0:
        seat = 255
    rewound = {
        "config": state["config"],
        "transferRequests": state.get("transferRequests", []),
        "blackmailPauses": state.get("blackmailPauses", {}),
        "shownCards": state.get("shownCards", []),
        "log": state["log"][:length],
        "timeline": [
            *rules_engine.timeline(state),
            {"kind": "rewind", "seat": seat, "time": int(time.time()), "to": length},
        ],
    }
    rewound = rules_engine.load(rewound)
    result = rules_engine.run(rewound, -1)
    rewound = gameplay.drop_lost_pauses(rewound, result)
    currentGame.gameData = rules_engine.dump(rewound)
    currentGame.rewindTempData = json.dumps(loadDataArr)
    currentGame.rewindData = json.dumps(currentRewindDataArray)
    currentGame.phase = PHASE_TURN
    presenter.clearKickoutVotes()
    planners = None if gameplay.is_training(currentGame) else gameplay.waiting_planners(rewound, result, gameplay.departed_seats(currentGame))
    seats = planners or [result["actor"]]
    presenter.setCurrentPlayersFromArrInTurnOrder(presenter.namesForSeats(seats), current_player_seats=seats)

    newVer = (int(currentGame.latestUpdate) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
    currentGame.save()
    return move_response(request, currentGame, presenter, selected_seat)


@never_cache
def JCSreplayData(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)
    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="JCS")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None
    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        raise Http404(gettext("Game does not exist"))
    selected_seat, error = requested_seat(request, currentGame, jsonData.get("seat"))
    if error is not None:
        return error
    try:
        data = gameplay.replay_data(currentGame, request.user, selected_seat, max_step=jsonData.get("maxStep"))
    except (TypeError, ValueError):
        return JsonResponse({"error": gettext("Invalid replay step.")}, status=400)
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("Replay is not available for this game.")}, status=400)
    data["rulesVersion"] = rules_engine.RULES_VERSION
    return JsonResponse(data)


@never_cache
def JCSdata(request, dataType=1):
    if not request.user.is_authenticated and dataType not in (3, 4):
        return JsonResponse({"error": "Not authenticated"}, status=401)
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="JCS")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None
    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        raise Http404(gettext("Game does not exist"))

    selected_seat, error = requested_seat(request, currentGame, jsonData.get("seat"))
    if error is not None:
        return error
    if dataType == 4:
        history = gameplay.history(currentGame, request.user, selected_seat)
        return JsonResponse({"history": history["rows"], "last": history["last"]})

    presenter = cast("JCSpresenter", currentGame.presenter())
    state = gameplay.ensure_state(currentGame)
    sync_current_players(currentGame, presenter, state)

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        return move_response(request, currentGame, presenter, selected_seat)

    if dataType == 2:
        presenter.removeChatNotification(request.user)
        currentGame.save()
        return JsonResponse({"chatData": currentGame.chatData})

    if dataType == 3:
        latest = str(jsonData.get("latestUpdate")) == str(currentGame.latestUpdate)
        # firm plans come in without a new version
        planning = currentGame.players.filter(is_current=True).count() > 1 or "firmPlans" in gameplay.ensure_state(currentGame)
        data = poll_status(presenter) if latest and not planning else position_data(request, currentGame, presenter, selected_seat)
        if request.user.is_authenticated:
            seat = pov_for_user(currentGame, request.user) if selected_seat is None else selected_seat
            data["deals"] = gameplay.deals_for(currentGame, seat)
            if seat >= 0 and selected_seat is None and not gameplay.is_training(currentGame) and "privateChat" in gameplay.starting_options(currentGame):
                data["unreadMessages"] = unread_by_sender(request.user, currentGame.players.values("player"))
            data["privateCards"] = gameplay.private_cards(currentGame, seat)
            data["chatData"] = currentGame.chatData
        return JsonResponse({"latest": latest, **data})

    return HttpResponse(status=204)


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "JCS", extra_info_fn=lambda g: f"Options: {g.startingOptions}")


@login_required()
def sendChatMessage(request):
    return process_game_with_mutex(request, _sendChatMessage, mutex_prefix="processChat_")


@login_required()
def _sendChatMessage(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    if jsonData["action"] != "sendChatMessage":
        return HttpResponse(status=204)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="JCS")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    currentChatData = []
    if currentGame.chatData:
        currentChatData = json.loads(safe_gzip_decompress(base64.b64decode(currentGame.chatData)).decode("utf-8"))

    new_entry = jsonData["newEntry"]
    if not isinstance(new_entry, list) or len(new_entry) < 3 or not isinstance(new_entry[2], str) or len(new_entry[2]) > 2000:
        return JsonResponse({"error": gettext("Invalid chat entry")}, status=400)

    new_entry[0] = request.user.username
    currentChatData.insert(0, new_entry)
    currentChatData = currentChatData[:500]

    currentGame.chatData = base64.b64encode(gzip.compress(json.dumps(currentChatData).encode("utf-8"))).decode("utf-8")
    presenter = currentGame.presenter()
    presenter.addChatNotifications(presenter.getAllPlayersOrderedySeatInArray(False, True))
    presenter.removeChatNotification(request.user)
    currentGame.save()
    return JsonResponse({"chatData": currentGame.chatData})


@login_required()
def saveNotesJCS(request):
    return shared_save_notes(request, "JCS")


@login_required
def saveZoomJCS(request):
    return shared_save_zoom(request, "JCS")


@login_required()
def castVote(request):
    return process_game_with_mutex(request, _castVote, mutex_prefix="processTurn_")


@login_required()
def _castVote(request):
    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="JCS")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None
    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)
    return shared_cast_vote(request)
