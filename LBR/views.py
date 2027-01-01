import base64
import gzip
import hashlib
import json
import time
from typing import TYPE_CHECKING, cast

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext
from django.views.decorators.cache import never_cache
from django.views.decorators.gzip import gzip_page

from LBR import gameplay, rules_engine
from LBR import history as lbr_history
from LBR import LBRconstants as rfLBR
from LBR.LBRconstants import PHASE_GAME_OVER, PHASE_TURN

import Lobby.sharedFunctions.constants as rf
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

if TYPE_CHECKING:
    from Lobby.presenters import LBRpresenter


def ai_difficulty(game):
    """The browser policy's search budget and handicaps for this game's AI seats."""
    options = json.loads(game.startingOptions) if game.startingOptions else []
    level = next((o[3:] for o in options if isinstance(o, str) and o.startswith("ai:")), "hard")
    return {
        "aiSims": rfLBR.AI_LEVEL_SIMS.get(level) or settings.LBR_AI_SIMS,
        "aiWeaker": rfLBR.AI_WEAKER in options,
        "aiForget": rfLBR.AI_FORGET in options,
    }


def kickout_flexi_data(game):
    return [
        [gp.player.username, gp.flexiSecondsUsed]
        for gp in game.players.select_related("player")
        if gp.player and not gp.is_kicked and gp.flexiSecondsUsed
    ]


def kickout_state_data(game, presenter):
    return {
        "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        "kickoutRequired": presenter.kickoutRequired(),
        "KickoutFlexiDataArray": kickout_flexi_data(game),
        "kickoutVotesData": presenter.getKickoutVotesData(),
        "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
    }


def engine_error_response(error):
    return JsonResponse({"error": str(error), "reload": True}, status=409)


def index(request):
    return HttpResponse("Hello, world. You're at Land Between Rivers", headers={"X-Robots-Tag": "noindex"})


def LBRhelp(request):
    return render(request, "LBR/LBRhelp.html")


@login_required
def createLBRgame(request):
    from LBR.common import create_lbr_game

    return create_lbr_game(request)


@never_cache  # responses carry the viewer's private hand
@gzip_page
def showLBRgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "LBR",
        default_zoom=100,
        settings_debug_key="LBR_USE_SOURCE_CODE",
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("LBRpresenter", currentGame.presenter())
    user_gp = result["user_gp"]
    selected_seat, seat_error = requested_seat(request, currentGame, request.GET.get("seat"))
    if seat_error is not None:
        return seat_error

    try:
        gameplay.ensure_state(currentGame)
    except rules_engine.EngineError as error:
        return HttpResponse(str(error), status=409, content_type="text/plain")

    returnData = {**result["base_data"]}
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    if request.user.is_authenticated and request.user.username == "admin":
        # Admin-only debug payload: the compact stored tuple and its history slot.
        packed = rules_engine.inspect_stored(currentGame.gameData)
        returnData["debugDBGameData"] = json.dumps(packed, separators=(",", ":"))
        returnData["debugDBHistory"] = json.dumps(packed[rules_engine.HISTORY_SLOT], separators=(",", ":"))
    returnData["trainingGame"] = gameplay.can_view_practice_hands(currentGame, request.user)
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "pov": -99,
            "isAdmin": is_game_admin(request.user) or is_super_user(request.user),
            "preferredLBRoptions": [-1],
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(True, False)),
            **browser_ai_data(request, currentGame),
            **ai_difficulty(currentGame),
            "aiAlpha": settings.LBR_AI_ALPHA,
            "rulesVersion": rules_engine.RULES_VERSION,
        }
    )

    if not result["is_authenticated"]:
        returnData["gameData"] = gameplay.projection(currentGame, -99, request.user)
        return render(request, "LBR/showLBRgame.html", returnData)

    returnData.update(result["auth_data"])
    profile = result["user_profile"]
    try:
        preferred = json.loads(profile.preferredLBRoptions or "[-1]")
    except (TypeError, ValueError):
        preferred = [-1]
    returnData["preferredLBRoptions"] = preferred if isinstance(preferred, list) else [-1]
    returnData["pov"] = pov_for_user(currentGame, request.user, selected_seat)

    if not result["is_involved"]:
        returnData["gameData"] = gameplay.projection(currentGame, returnData["pov"], request.user)
        return render(request, "LBR/showLBRgame.html", returnData)

    returnData.update(result["involved_data"])
    returnData["pov"] = pov_for_user(currentGame, request.user, selected_seat)
    returnData["gameData"] = gameplay.projection(currentGame, returnData["pov"], request.user)
    if user_gp is not None and user_gp.player_id == currentGame.creator_id:
        user_gp.refresh_from_db()
        returnData["notes"] = user_gp.notes

    return render(request, "LBR/showLBRgame.html", returnData)


def append_history_event(current_game, entry):
    """Append a compact display-only history row (leave/kick/rewind) to the saved state.

    These events are recorded by the server paths that perform them, so the row
    survives the next move.
    """
    try:
        game_data = rules_engine.load(current_game.gameData)
    except (TypeError, ValueError, rules_engine.EngineError):
        return
    history = game_data.get("history")
    if not isinstance(history, list):
        return
    history = lbr_history.encode_history(history)
    row = lbr_history.encode_entry(entry, 0)
    if row is None:
        return
    row[2] = lbr_history.elapsed_delta(history, current_game.created)
    history.append(row)
    game_data["history"] = history
    current_game.gameData = rules_engine.dump(game_data)


def stamp_new_history_entries(data, start_index, created):
    """Give new compact history rows their delta seconds since the previous row."""
    history = data.get("history")
    if not isinstance(history, list):
        return data
    history = lbr_history.encode_history(history)
    delta = lbr_history.elapsed_delta(history, created, start_index)
    for offset, entry in enumerate(history[start_index:]):
        if isinstance(entry, list) and len(entry) > 2:
            entry[2] = delta if offset == 0 else 0
    data["history"] = history
    return data


def can_play_ai(user, game, seats):
    if not user.is_authenticated or game.gameStatus != "ACTIVE":
        return False
    human_seats = [seat for seat in seats if seat.player_id and not (seat.is_ai or seat.is_kicked or seat.is_missing)]
    return (
        any(seat.player_id == user.id for seat in human_seats)
        or is_super_user(user)
        or (not human_seats and user.id == game.creator_id)
    )


def browser_ai_data(request, game):
    seats = list(game.players.all())
    return {
        "aiSeats": json.dumps(sorted(
            seat.seat_order
            for seat in seats
            if seat.is_ai and not (seat.is_missing or seat.is_kicked)
        )),
        "canPlayAi": can_play_ai(request.user, game, seats),
        "missingPlayers": [seat.player.username for seat in seats if seat.player_id and (seat.is_missing or seat.is_kicked)],
    }


@never_cache
@gzip_page
def processLBRturn(request):
    try:
        return process_game_with_mutex(request, _processLBRturn, mutex_prefix="processTurn_")
    except rules_engine.EngineError as error:
        return engine_error_response(error)


@login_required()
def _processLBRturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="LBR")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("LBRpresenter", currentGame.presenter())
    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)

    selected_seat, seat_error = requested_seat(request, currentGame, jsonData.get("seat"))
    if seat_error is not None:
        return seat_error

    action = jsonData.get("action")
    if action == "aiMove":
        return perform_ai_move(request, currentGame, jsonData, presenter)

    if gameplay.is_training(currentGame) and request.user.id != currentGame.creator_id:
        return JsonResponse({"error": gettext("Only the owner can act in a practice game.")}, status=403)

    active_player = currentGame.players.filter(
        player=request.user, is_missing=False, is_kicked=False,
    ).exists()
    if not (active_player or is_super_user(request.user)):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if currentGame.players.filter(player=request.user, is_ai=True).exists():
        return JsonResponse({"error": gettext("This seat is played by the AI")}, status=403)

    voter, voter_gp = request.user, None
    if action == "move":
        return perform_move(request, currentGame, jsonData, presenter, selected_seat)
    if action == "finish":
        return perform_last_player_finish(request, currentGame, jsonData, presenter, selected_seat)
    if action == "passKickout":
        return perform_pass_kickout(request, currentGame, jsonData, presenter, selected_seat)
    if action == "resign":
        if gameplay.is_training(currentGame):
            return JsonResponse({"error": gettext("Players cannot leave a seat in a practice game.")}, status=403)
        if presenter.isSoloAiGame():
            return JsonResponse({"error": gettext("You cannot resign a game against the AI. Delete it from the lobby instead.")}, status=403)
        if selected_seat is not None and is_super_user(request.user):
            target_gp = currentGame.players.filter(seat_order=selected_seat, is_missing=False, is_kicked=False).first()
        else:
            target_gp = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).first()
        if target_gp is None or currentGame.gameStatus != "ACTIVE" or not presenter.isMyMove(target_gp.player.username):
            return JsonResponse({"error": gettext("You can only resign on your turn.")}, status=403)
        if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True})
    elif action == "kickout":
        if currentGame.gameStatus != "ACTIVE":
            return JsonResponse({"error": gettext("The game is not active.")}, status=403)
        latest_update = str(jsonData.get("latestUpdate", 0))
        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        target_is_current = target_gp.is_current and not target_gp.is_missing and not target_gp.is_kicked and not target_gp.is_ai
        # A legacy row can be current while already kicked; allow that so the
        # kickout can repair the game instead of refusing forever.
        legacy_kicked_current = target_gp.is_current and target_gp.is_kicked
        if is_super_user(request.user):
            voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        else:
            voter_gp = currentGame.players.filter(
                player=request.user, is_missing=False, is_kicked=False,
            ).first()
            voter = voter_gp if voter_gp is not None else request.user
        if voter_gp is None or target_gp.player == request.user or target_gp.pk == voter_gp.pk:
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)
        if not (target_is_current or legacy_kicked_current) or presenter.kickoutRequired() != 2:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)
        if latest_update != str(currentGame.latestUpdate):
            SN_sendAdminErrorMessage(
                f"SYNC ERROR IN: LBR kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            )
            return JsonResponse({"syncError": True}, safe=False)
    elif action == "loadRewind":
        return loadRewind(request, currentGame, jsonData, presenter, selected_seat)
    else:
        return HttpResponse(status=204)

    try:
        final_position = prepare_departure_finish(currentGame, target_gp)
    except rules_engine.RulesVersionError:
        raise
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("Invalid final standings.")}, status=400)

    return apply_departure(request, currentGame, presenter, target_gp, action, final_position, voter, voter_gp, selected_seat)


def action_id_digest(action_id):
    """Short retry receipt: the action id is only ever compared for equality."""
    return hashlib.sha256(action_id.encode("utf-8")).hexdigest()[:16]


def state_actor(state):
    pending = state.get("pending")
    if isinstance(pending, dict) and isinstance(pending.get("seat"), int):
        return pending["seat"]
    return state.get("activeSeat", 0)


def bot_actor(state, seats):
    actor = state_actor(state)
    return next(
        (gp for gp in seats if gp.seat_order == actor and gp.player_id and (gp.is_ai or gp.is_missing or gp.is_kicked)),
        None,
    )


MOVE_ERROR_TEXT = {
    "notYourTurn": "It is not your turn.",
    "gameOver": "The game is over.",
    "badColour": "Choose a colour.",
    "badCell": "That space is not on the board.",
    "noTile": "You have no tile of that colour.",
    "occupied": "That space is not empty.",
    "blueOnLand": "Farms can only be placed on river spaces.",
    "landOnRiver": "Only farms can be placed on river spaces.",
    "threeKingdoms": "A tile may not join three kingdoms.",
    "noCatastrophes": "You have no catastrophes left.",
    "catastrophe": "That space is ruined.",
    "treasure": "You cannot place a catastrophe on a treasure.",
    "leader": "You cannot place a catastrophe on a leader.",
    "monument": "You cannot place there: monument.",
    "river": "Leaders cannot stand on a river.",
    "notAdjacentTemple": "A leader must be placed next to a red temple.",
    "joinTwoKingdoms": "A leader may not join two kingdoms.",
    "splitRejoin": "A leader may not split its kingdom and rejoin it in one move.",
    "noLeader": "That leader is not on the board.",
    "notEnoughTiles": "You do not have that many tiles.",
    "badTreasure": "Keep one of the highlighted treasures.",
    "noTrader": "That kingdom has no green trader.",
    "badMonument": "That monument cannot be built there.",
    "badSupport": "That support choice is not legal.",
    "noTiles": "Choose at least one tile to swap.",
    "bagEmpty": "The bag is empty.",
}


def move_error_text(code):
    return gettext(MOVE_ERROR_TEXT.get(code, "That move is not legal."))


def requested_seat(request, game, value):
    """A game admin may ask the server to project another seat."""
    if value is None or value == "":
        return None, None
    if not (is_game_admin(request.user) or is_super_user(request.user)):
        return None, None
    try:
        seat = int(value)
    except (TypeError, ValueError):
        return None, JsonResponse({"error": gettext("Invalid seat")}, status=400)
    if seat < 0 or seat >= game.maxPlayers:
        return None, JsonResponse({"error": gettext("Invalid seat")}, status=400)
    return seat, None


def pov_for_user(game, user, selected_seat=None):
    if not user.is_authenticated:
        return -99
    if selected_seat is not None and (is_game_admin(user) or is_super_user(user)):
        return selected_seat
    gp = game.players.filter(player=user).first()
    if gp is None or gp.is_ai or gp.is_missing or gp.is_kicked:
        return -1 if is_game_admin(user) or is_super_user(user) else -9
    return gp.seat_order


def move_response(request, game, presenter, selected_seat=None):
    pov = pov_for_user(game, request.user, selected_seat)
    return JsonResponse({
        "latestUpdate": game.latestUpdate,
        "gameData": gameplay.projection(game, pov, request.user),
        "finishedGame": game.gameStatus == "FINISHED",
        "rulesVersion": rules_engine.RULES_VERSION,
        **kickout_state_data(game, presenter),
        **browser_ai_data(request, game),
    })


def perform_move(request, currentGame, jsonData, presenter, selected_seat=None):
    actions = jsonData.get("actions")
    action_id = jsonData.get("actionID")
    if (
        not isinstance(actions, list)
        or not 1 <= len(actions) <= 8
        or not all(isinstance(action, dict) for action in actions)
        or not isinstance(action_id, str)
        or not 1 <= len(action_id) <= 64
    ):
        return JsonResponse({"error": gettext("Invalid move.")}, status=400)

    state = gameplay.ensure_state(currentGame)
    is_training = gameplay.is_training(currentGame)
    if is_training:
        if request.user.id != currentGame.creator_id:
            return JsonResponse({"error": gettext("Only the owner can act in a practice game.")}, status=403)
        # Practice games are hotseat: the creator acts for the current seat.
        seat = state_actor(state)
    elif selected_seat is not None and is_super_user(request.user):
        seat = selected_seat
    else:
        seat = currentGame.players.filter(
            player=request.user, is_missing=False, is_kicked=False,
        ).values_list("seat_order", flat=True).first()
    if seat is None:
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    # A retry of a committed batch returns the committed position.
    if state.get("lastActionID") == action_id_digest(action_id):
        return move_response(request, currentGame, presenter, selected_seat)

    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)
    if str(latest_update) != str(db_latest_update):
        SN_sendAdminErrorMessage(
            f"SYNC ERROR IN: LBR move - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {db_latest_update}"
        )
        return JsonResponse({"syncError": True}, safe=False)

    if jsonData.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)

    if state_actor(state) != seat:
        return JsonResponse({"error": gettext("It is not your turn."), "reload": True}, status=409)

    if any(action.get("type") == "swap" for action in actions[:-1]):
        return JsonResponse({"error": gettext("Submit the swap before choosing another action.")}, status=400)

    try:
        new_state = rules_engine.apply_actions(state, seat, actions)
    except rules_engine.EngineError as error:
        return JsonResponse({"error": move_error_text(str(error)), "reload": True}, status=400)

    acting_username = request.user.username
    if not is_training and selected_seat is not None and is_super_user(request.user):
        seat_gp = currentGame.players.filter(seat_order=seat).select_related("player").first()
        if seat_gp and seat_gp.player:
            acting_username = seat_gp.player.username
    return commit_state(request, currentGame, presenter, state, new_state, action_id, acting_username, selected_seat=selected_seat)


def perform_ai_move(request, currentGame, jsonData, presenter):
    if gameplay.is_training(currentGame) and request.user.id != currentGame.creator_id:
        return JsonResponse({"error": gettext("Only the owner can act in a practice game.")}, status=403)
    seats = list(currentGame.players.select_related("player").order_by("seat_order"))
    if not can_play_ai(request.user, currentGame, seats):
        return JsonResponse({"error": gettext("You cannot run the AI in this game.")}, status=403)

    selected_seat, seat_error = requested_seat(request, currentGame, jsonData.get("seat"))
    if seat_error is not None:
        return seat_error

    state = gameplay.ensure_state(currentGame)
    action_id = jsonData.get("actionID")
    if isinstance(action_id, str) and state.get("lastActionID") == action_id_digest(action_id):
        return move_response(request, currentGame, presenter, selected_seat)

    if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
        return JsonResponse({"syncError": True})

    if jsonData.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)

    actor = bot_actor(state, seats)
    if actor is None:
        return JsonResponse({"error": gettext("This seat is played by a human.")}, status=403)

    move = jsonData.get("move")
    if not isinstance(move, dict):
        return JsonResponse({"error": gettext("An AI move is required.")}, status=400)

    if actor.is_missing or actor.is_kicked:
        if move != gameplay.passive_action(state):
            return JsonResponse({"error": gettext("This seat only passes.")}, status=400)

    try:
        new_state = rules_engine.apply_actions(state, actor.seat_order, [move])
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("The AI proposed an illegal move.")}, status=400)

    if not isinstance(action_id, str) or not action_id:
        action_id = f"ai-{currentGame.id}-{time.time_ns()}"
    return commit_state(
        request,
        currentGame,
        presenter,
        state,
        new_state,
        action_id,
        actor.player.username,
        track_availability=False,
        selected_seat=selected_seat,
    )


def perform_pass_kickout(request, currentGame, jsonData, presenter, selected_seat=None):
    if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
        return JsonResponse({"syncError": True})
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("The game is not active.")}, status=400)
    if presenter.kickoutRequired() != 2:
        return JsonResponse({"error": gettext("This player has not timed out.")}, status=400)
    state = gameplay.ensure_state(currentGame)
    seat = state_actor(state)
    actor_gp = currentGame.players.filter(
        seat_order=seat, is_ai=False, is_missing=False, is_kicked=False,
    ).select_related("player").first()
    if actor_gp is None or actor_gp.player is None:
        return JsonResponse({"error": gettext("This player has not timed out.")}, status=400)
    participant = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
    if not participant and not (is_game_admin(request.user) or is_super_user(request.user)):
        return JsonResponse({"error": gettext("Only an active player can keep a timed-out player.")}, status=403)
    if actor_gp.player_id == request.user.id and not is_super_user(request.user):
        return JsonResponse({"error": gettext("Only another player can keep this turn.")}, status=403)
    new_state = state
    try:
        for _ in range(16):
            if new_state.get("gameOver") or state_actor(new_state) != seat:
                break
            new_state = rules_engine.apply_actions(new_state, seat, [gameplay.passive_action(new_state)])
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("Could not pass this turn.")}, status=400)
    action_id = jsonData.get("actionID")
    if not isinstance(action_id, str) or not action_id:
        action_id = f"pass-kickout-{currentGame.id}-{time.time_ns()}"
    return commit_state(
        request, currentGame, presenter, state, new_state, action_id, actor_gp.player.username,
        selected_seat=selected_seat,
    )


def perform_last_player_finish(request, currentGame, jsonData, presenter, selected_seat=None):
    if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
        return JsonResponse({"syncError": True})
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("This game is not active.")}, status=400)
    live_humans = currentGame.players.filter(
        player__isnull=False, is_ai=False, is_missing=False, is_kicked=False,
    )
    if selected_seat is not None and is_super_user(request.user):
        survivor_gp = live_humans.filter(seat_order=selected_seat).first()
    else:
        survivor_gp = live_humans.filter(player=request.user).first()
    if survivor_gp is None or live_humans.exclude(pk=survivor_gp.pk).exists():
        return JsonResponse({"error": gettext("Only the last player can end the game.")}, status=403)

    state = gameplay.ensure_state(currentGame)
    if state.get("gameOver"):
        return move_response(request, currentGame, presenter, selected_seat)
    survivor = survivor_gp.seat_order
    new_state = rules_engine.finish(state, "lastPlayer")
    action_id = jsonData.get("actionID")
    if not isinstance(action_id, str) or not action_id:
        action_id = f"finish-{currentGame.id}-{time.time_ns()}"
    return commit_state(
        request,
        currentGame,
        presenter,
        state,
        new_state,
        action_id,
        survivor_gp.player.username if survivor_gp.player else request.user.username,
        winner_seats=[survivor],
        selected_seat=selected_seat,
    )


@transaction.atomic
def commit_state(
    request,
    currentGame,
    presenter,
    old_state,
    new_state,
    action_id,
    acting_username,
    track_availability=True,
    selected_seat=None,
    winner_seats=None,
):
    new_state = dict(new_state)
    new_state["lastActionID"] = action_id_digest(action_id)
    finished = bool(new_state.get("gameOver"))
    if finished:
        standings = gameplay.final_standings(new_state, currentGame, winner_seats=winner_seats)
    else:
        standings = {"rows": [], "winners": []}
    next_seats = [] if finished else [state_actor(new_state)]
    next_players = presenter.namesForSeats(next_seats)
    winner_seats = standings.get("winners", []) if finished else []
    winner_names = presenter.namesForSeats(winner_seats)
    final_positions = [row["seat"] for row in standings.get("rows", [])] if finished else []

    old_history_len = len(old_state.get("history", []))
    old_rewind_state = {**old_state, "history": lbr_history.encode_history(old_state.get("history", []))}
    old_data = rules_engine.dump(old_rewind_state)
    new_state = stamp_new_history_entries(new_state, old_history_len, currentGame.created)
    game_data = rules_engine.dump(new_state)
    drew_tiles = old_state["bag"] != new_state["bag"]
    is_training = gameplay.is_training(currentGame)
    if drew_tiles and not is_training:
        # A draw reveals information that restoring a position cannot undo.
        # Practice games are fully open, so they may still rewind past it.
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""

    save_lbr_state(
        currentGame,
        presenter,
        game_data=game_data,
        turn=gameplay.round_number(new_state["turnNumber"], new_state["numSeats"]),
        phase=PHASE_GAME_OVER if finished else PHASE_TURN,
        next_player_usernames=next_players,
        next_player_seats=next_seats,
        acting_username=acting_username,
        check_name=acting_username,
        status="FINISHED" if finished else "ACTIVE",
        winner=winner_names,
        winner_seats=winner_seats,
        final_positions=final_positions,
        save_rewind=not finished and (not drew_tiles or is_training),
        rewind_point=old_data,
        request=request,
        track_availability=track_availability,
    )
    return move_response(request, currentGame, presenter, selected_seat)


@transaction.atomic
def apply_departure(request, currentGame, presenter, target_gp, action, final_position, voter=None, voter_gp=None, selected_seat=None):
    if action == "kickout":
        kickout_vote_result = presenter.processKickoutVote(voter or request.user, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

    missing_player = target_gp.player
    presenter.addMissingPlayer(missing_player)
    if action == "kickout":
        presenter.addKickedPlayer(missing_player)
    presenter.checkForHostChange(missing_player)
    event = {"s": target_gp.seat_order, "a": "leave"}
    if action == "kickout":
        # addMissingPlayer/addKickedPlayer no-op when the flags are already set,
        # so a legacy row can still claim the turn; clear it explicitly.
        target_gp.is_current = False
        target_gp.save(update_fields=["is_current"])
        event.update(
            a="kick",
            b=voter_gp.seat_order if voter_gp else presenter.seatPosition(request.user.username),
        )

    if final_position is None:
        state = gameplay.ensure_state(currentGame)
        history = lbr_history.encode_history(state.get("history", []))
        history.append(lbr_history.encode_entry(event, 0))
        state = {**state, "history": history}
        start_index = len(history) - 1
        steps = 0
        while not state.get("gameOver") and state_actor(state) == target_gp.seat_order and steps < 16:
            try:
                state = rules_engine.apply_actions(state, target_gp.seat_order, [gameplay.passive_action(state)])
            except rules_engine.EngineError:
                break
            steps += 1
        finished = bool(state.get("gameOver"))
        if finished:
            standings = gameplay.finished_standings(state, currentGame)
            winner_seats = standings.get("winners", [])
            winner_names = presenter.namesForSeats(winner_seats)
            final_positions = [row["seat"] for row in standings.get("rows", [])]
            next_seats, next_players = [], []
        else:
            winner_seats, winner_names, final_positions = [], [], []
            next_seats = [state_actor(state)]
            next_players = presenter.namesForSeats(next_seats)
        state = stamp_new_history_entries(state, start_index, currentGame.created)
        game_data = rules_engine.dump(state)
        # A departed seat cannot be brought back by rewinding past the departure.
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""
        actor_name = missing_player.username
        save_lbr_state(
            currentGame,
            presenter,
            game_data=game_data,
            turn=gameplay.round_number(state["turnNumber"], state["numSeats"]),
            phase=PHASE_GAME_OVER if finished else PHASE_TURN,
            next_player_usernames=next_players,
            next_player_seats=next_seats,
            acting_username=actor_name,
            check_name=actor_name,
            status="FINISHED" if finished else "ACTIVE",
            winner=winner_names,
            winner_seats=winner_seats,
            final_positions=final_positions,
            save_rewind=False,
            request=request,
        )
    else:
        seat_turn = final_position["turnNumber"]
        history = lbr_history.encode_history(final_position.get("history", []))
        history.insert(-1, lbr_history.encode_entry(event, 0))
        final_position["history"] = history
        start_index = len(history) - 2
        final_position = stamp_new_history_entries(final_position, start_index, currentGame.created)
        game_data = rules_engine.dump(final_position)
        live_humans = list(
            currentGame.players.filter(
                player__isnull=False, is_ai=False, is_missing=False, is_kicked=False,
            ).values_list("seat_order", flat=True)
        )
        standings = gameplay.final_standings(final_position, currentGame, winner_seats=live_humans or None)
        winner_seats = standings["winners"]
        actor_name = (
            voter_gp.player.username if voter_gp and voter_gp.player
            else target_gp.player.username if target_gp.player
            else request.user.username
        )
        save_lbr_state(
            currentGame,
            presenter,
            game_data=game_data,
            turn=gameplay.round_number(seat_turn, final_position["numSeats"]),
            phase=PHASE_GAME_OVER,
            next_player_usernames=[],
            next_player_seats=[],
            acting_username=actor_name,
            check_name=actor_name,
            status="FINISHED",
            winner=[],
            winner_seats=winner_seats,
            final_positions=[row["seat"] for row in standings["rows"]],
            save_rewind=False,
            request=request,
        )

    return move_response(request, currentGame, presenter, selected_seat)


def prepare_departure_finish(game, departing_player):
    remaining = list(game.players.filter(
        player__isnull=False, is_ai=False, is_missing=False, is_kicked=False,
    ).exclude(id=departing_player.id).values_list("seat_order", flat=True))
    if len(remaining) > 1:
        return None

    # The server derives the end position instead of trusting client scores.
    state = gameplay.ensure_state(game)
    # Standings are recomputed after the departing seat is marked missing.
    return rules_engine.finish(state, "lastPlayer")


def save_lbr_state(
    current_game,
    presenter,
    *,
    game_data,
    turn,
    phase,
    next_player_usernames,
    next_player_seats=None,
    acting_username,
    check_name,
    status,
    winner,
    final_positions,
    save_rewind,
    request,
    winner_seats=None,
    track_availability=True,
    rewind_point=None,
):
    """Apply one accepted position through the shared save path.

    Both human and AI turns share the latestUpdate bookkeeping, notifications,
    rewind handling and endGame cleanup.
    """
    old_ver = current_game.latestUpdate
    current_game.gameData = game_data
    current_game.turn = turn
    current_game.phase = phase
    SF_updateFlexiTime(
        current_game,
        old_ver,
        int(time.time()) * 1000,
        check_name,
        current_game.kickoutDuration,
    )

    new_ver = (int(old_ver) % 1000) + 1
    current_game.latestUpdate = str((int(time.time()) * 1000) + new_ver)
    current_game.autoMoves = None

    presenter.setCurrentPlayersFromArrInTurnOrder(
        next_player_usernames,
        acting_username=acting_username if track_availability else None,
        old_latest_update=old_ver,
        current_player_seats=next_player_seats,
    )

    # SAVE BEFORE NOTIFICATIONS
    current_game.save()

    if status == "FINISHED":
        presenter.endGame(request, winner, final_positions, current_game.id, winnerSeats=winner_seats)
    else:
        loadedStartingOptions = json.loads(current_game.startingOptions) if current_game.startingOptions else []
        current_players = presenter.getArrayOfIsCurrentPlayers()
        if (
            current_players
            and rf.SO_TRAINING_GAME not in loadedStartingOptions
            and not presenter.isSoloAiGame()
        ):
            bots = presenter.getAiPlayerUsernames()
            bots.update(
                current_game.players.filter(player__isnull=False, is_missing=True).values_list(
                    "player__username", flat=True
                )
            )
            bots.update(
                current_game.players.filter(player__isnull=False, is_kicked=True).values_list(
                    "player__username", flat=True
                )
            )
            playerListToNotify = [name for name in current_players if name not in bots and name != acting_username]
            if playerListToNotify:
                presenter.sendYourTurnNotification(
                    "LBR",
                    playerListToNotify,
                    current_game.id,
                    presenter.getGameName(),
                    current_game,
                    old_ver,
                )

    if save_rewind:
        point = rewind_point if rewind_point is not None else game_data
        currentRewindData = gameplay.decode_rewind(current_game.rewindData)
        if current_game.rewindTempData:
            temp_point = gameplay.decode_rewind_point(current_game.rewindTempData)
            if temp_point and (not currentRewindData or (currentRewindData[-1] != temp_point and point != temp_point)):
                currentRewindData.append(temp_point)
            current_game.rewindTempData = ""
        if not currentRewindData:
            currentRewindData.append(point)
        elif currentRewindData[-1] != point:
            currentRewindData.append(point)
            while len(currentRewindData) > 20:
                currentRewindData.pop(0)
        current_game.rewindData = gameplay.encode_rewind(currentRewindData)

    presenter.clearKickoutVotes()
    current_game.save()

@transaction.atomic
def loadRewind(request, currentGame, jsonData, presenter, selected_seat=None):
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"errorMessage": gettext("This game is over.")}, safe=False)
    if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
        SN_sendAdminErrorMessage(
            f"SYNC ERROR IN: LBR loadRewind - gameID: {currentGame.id} - User: {request.user.username}"
        )
        return JsonResponse({"syncError": True}, safe=False)

    current_state = gameplay.ensure_state(currentGame)
    if not currentGame.rewindData:
        return JsonResponse(
            {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
            safe=False,
        )

    currentRewindDataArray = gameplay.decode_rewind(currentGame.rewindData)
    if not currentRewindDataArray:
        return JsonResponse(
            {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
            safe=False,
        )

    point = currentRewindDataArray.pop()
    while point == currentGame.gameData and currentRewindDataArray:
        point = currentRewindDataArray.pop()

    rewound = rules_engine.load(point)
    rules_engine.require_version(rewound)
    if rewound["bag"] != current_state["bag"] and not gameplay.is_training(currentGame):
        return JsonResponse({"errorMessage": gettext("You cannot rewind past a draw.")})
    rewound.pop("lastActionID", None)
    currentGame.gameData = rules_engine.dump(rewound)
    currentGame.rewindTempData = json.dumps(currentGame.gameData)
    currentGame.rewindData = gameplay.encode_rewind(currentRewindDataArray)
    currentGame.turn = gameplay.round_number(rewound["turnNumber"], rewound["numSeats"])
    currentGame.phase = PHASE_GAME_OVER if rewound.get("gameOver") else PHASE_TURN
    presenter.clearKickoutVotes()
    actor = state_actor(rewound)
    presenter.setCurrentPlayersFromArrInTurnOrder(
        presenter.namesForSeats([actor]),
        current_player_seats=[actor],
    )
    append_history_event(
        currentGame,
        {"s": presenter.seatPosition(request.user.username), "a": "rewind"},
    )

    newVer = (int(currentGame.latestUpdate) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
    currentGame.save()

    return JsonResponse(
        {
            "gameData": gameplay.projection(
                currentGame,
                pov_for_user(currentGame, request.user, selected_seat),
                request.user,
            ),
            "latestUpdate": currentGame.latestUpdate,
            "missingPlayers": presenter.getMissingPlayersNamesArray(),
            "rulesVersion": rules_engine.RULES_VERSION,
            **kickout_state_data(currentGame, presenter),
        },
        safe=False,
    )


@never_cache
@gzip_page
def LBRdata(request, dataType=1):
    try:
        return _LBRdata(request, dataType)
    except rules_engine.EngineError as error:
        return engine_error_response(error)


def _LBRdata(request, dataType=1):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="LBR")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        raise Http404(gettext("Game does not exist"))
    presenter = cast("LBRpresenter", currentGame.presenter())
    if dataType == 2 and not request.user.is_authenticated:
        return JsonResponse({"error": "Not authenticated"}, status=401)
    if dataType == 4:
        seats = list(currentGame.players.all())
        if not can_play_ai(request.user, currentGame, seats):
            return JsonResponse({"error": gettext("You cannot run the AI in this game.")}, status=403)
        if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True})
        state = gameplay.ensure_state(currentGame)
        actor = bot_actor(state, seats)
        if actor is None or not actor.is_ai or actor.is_missing or actor.is_kicked:
            return JsonResponse({"syncError": True})
        # Accepted: LBR AI games are solo, so letting the browser policy see
        # the real hands and bag (and cheating there) is fine. See docs/SECURITY.md.
        return JsonResponse({"position": state}, headers={"Cache-Control": "no-store"})

    gameplay.ensure_state(currentGame)
    selected_seat, seat_error = requested_seat(request, currentGame, jsonData.get("seat"))
    if seat_error is not None:
        return seat_error
    pov = pov_for_user(currentGame, request.user, selected_seat)

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        return JsonResponse(
            {
                "gameData": gameplay.projection(currentGame, pov, request.user),
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                **kickout_state_data(currentGame, presenter),
                **browser_ai_data(request, currentGame),
            }
        )

    if dataType == 2:
        presenter.removeChatNotification(request.user)
        return JsonResponse({"chatData": currentGame.chatData})

    if dataType == 3:
        kickout_data = {
            "chatData": currentGame.chatData if request.user.is_authenticated else "",
            "rulesVersion": rules_engine.RULES_VERSION,
            **kickout_state_data(currentGame, presenter),
            **browser_ai_data(request, currentGame),
        }
        if int(jsonData["latestUpdate"]) == int(currentGame.latestUpdate):
            return JsonResponse({"latest": True, **kickout_data}, safe=False)
        return JsonResponse(
            {
                "latest": False,
                "gameData": gameplay.projection(currentGame, pov, request.user),
                "latestUpdate": currentGame.latestUpdate,
                "finishedGame": currentGame.gameStatus == "FINISHED",
                **kickout_data,
            }
        )

    return HttpResponse(status=204)


@never_cache
@gzip_page
def LBRreplayData(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)
    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="LBR")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None
    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        raise Http404(gettext("Game does not exist"))
    selected_seat, seat_error = requested_seat(request, currentGame, jsonData.get("seat"))
    if seat_error is not None:
        return seat_error
    try:
        data = gameplay.replay_data(
            currentGame,
            pov_for_user(currentGame, request.user, selected_seat),
            request.user,
        )
    except rules_engine.EngineError as error:
        if isinstance(error, rules_engine.RulesVersionError):
            return engine_error_response(error)
        return JsonResponse({"error": gettext("Replay is not available for this game.")}, status=400)
    data["rulesVersion"] = rules_engine.RULES_VERSION
    return JsonResponse(data)


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "LBR", extra_info_fn=lambda g: f"Options: {g.startingOptions}")


@login_required()
def sendChatMessage(request):
    return process_game_with_mutex(request, _sendChatMessage, mutex_prefix="processChat_")


@login_required()
def _sendChatMessage(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "sendChatMessage":
        try:
            currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="LBR")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None

        currentChatData = []
        base64_data = currentGame.chatData if currentGame.chatData else ""
        if base64_data:
            compressed_data = base64.b64decode(base64_data)
            unzipped = safe_gzip_decompress(compressed_data).decode("utf-8")
            currentChatData = json.loads(unzipped)

        new_entry = jsonData["newEntry"]
        if (
            not isinstance(new_entry, list)
            or len(new_entry) < 3
            or not isinstance(new_entry[2], str)
            or len(new_entry[2]) > 2000
        ):
            return JsonResponse({"error": gettext("Invalid chat entry")}, status=400)

        new_entry[0] = request.user.username
        currentChatData.insert(0, new_entry)
        currentChatData = currentChatData[:500]

        compressed_data = gzip.compress(json.dumps(currentChatData).encode("utf-8"))
        currentGame.chatData = base64.b64encode(compressed_data).decode("utf-8")
        presenter = currentGame.presenter()
        presenter.addChatNotifications(presenter.getAllPlayersOrderedySeatInArray(False, True))
        presenter.removeChatNotification(request.user)
        currentGame.save(update_fields=["chatData"])

        return JsonResponse({"chatData": currentGame.chatData})

    return HttpResponse(status=204)


@login_required()
def saveNotesLBR(request):
    return shared_save_notes(request, "LBR")


@login_required
def saveZoomLBR(request):
    return shared_save_zoom(request, "LBR")


@login_required()
def castVote(request):
    return process_game_with_mutex(request, _castVote, mutex_prefix="processTurn_")


@login_required()
def _castVote(request):
    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="LBR")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None
    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)
    if currentGame.players.filter(player=request.user, is_ai=True).exists():
        return JsonResponse({"error": gettext("This seat is played by the AI")}, status=403)
    return shared_cast_vote(request)
