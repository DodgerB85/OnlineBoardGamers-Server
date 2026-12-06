import base64
import gzip
import json
import time
from types import SimpleNamespace
from typing import TYPE_CHECKING, cast

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext

from LBR.LBRconstants import PHASE_GAME_OVER
from LBR.ai_submission import run_step, setup_options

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
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, validated_actor_name
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from Lobby.sharedFunctions.sharedFunctions import SF_updateFlexiTime
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage

if TYPE_CHECKING:
    from Lobby.presenters import LBRpresenter


def index(request):
    return HttpResponse("Hello, world. You're at Land Between Rivers", headers={"X-Robots-Tag": "noindex"})


def LBRhelp(request):
    return render(request, "LBR/LBRhelp.html")


@login_required
def createLBRgame(request):
    from LBR.common import create_lbr_game

    return create_lbr_game(request)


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
    all_players = result["all_players"]
    user_gp = result["user_gp"]

    returnData = {**result["base_data"]}
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "pov": -99,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(True, False)),
            "currentPlayers": json.dumps(presenter.getArrayOfIsCurrentPlayers()),
            **browser_ai_data(request, currentGame),
            "aiSims": settings.LBR_AI_SIMS,
            "aiAlpha": settings.LBR_AI_ALPHA,
        }
    )

    if not result["is_authenticated"]:
        return render(request, "LBR/showLBRgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -9

    if not result["is_involved"]:
        return render(request, "LBR/showLBRgame.html", returnData)

    returnData.update(result["involved_data"])

    if currentGame.gameData == "":
        displayNames = ""
        if "SHADOW" in presenter.getAllPlayersOrderedySeatInArray():
            creator_gp = next(
                (gp for gp in all_players if gp.player and gp.player.id == currentGame.creator_id),
                None,
            )
            if creator_gp:
                displayNames = creator_gp.notes
                creator_gp.notes = ""
                creator_gp.save()
                if user_gp and user_gp.player_id == currentGame.creator_id:
                    returnData["notes"] = ""
            currentGame.save()
        returnData["displayNames"] = displayNames

    return render(request, "LBR/showLBRgame.html", returnData)


def append_history_event(current_game, entry):
    """Append a display-only history row (leave/kick/rewind) to the saved state.

    The client owns gameplay, but these events are recorded by the server paths
    that perform them, so the row survives the next save.
    """
    try:
        game_data = json.loads(current_game.gameData)
    except (TypeError, ValueError):
        return
    history = game_data.get("history")
    if not isinstance(history, list):
        return
    if "ts" not in entry:
        try:
            entry["ts"] = max(0, int(time.time()) - int(int(current_game.created) / 1000))
        except (TypeError, ValueError):
            pass
    entry.setdefault("turn", current_game.turn)
    history.append(entry)
    current_game.gameData = json.dumps(game_data, separators=(",", ":"))


def stamp_new_history_entries(game_data, start_index, created, old_turn=1, new_turn=1):
    """Give server-generated history rows the elapsed-time and turn stamps the UI reads."""
    try:
        data = json.loads(game_data)
        history = data.get("history")
        if not isinstance(history, list):
            return game_data
        elapsed = max(0, int(time.time()) - int(int(created) / 1000))
        for entry in history[start_index:]:
            entry.setdefault("ts", 0 if entry.get("a") == "start" else elapsed)
            entry.setdefault("turn", new_turn if entry.get("a") == "refresh" else old_turn)
        return json.dumps(data, separators=(",", ":"))
    except (TypeError, ValueError):
        return game_data


def can_play_ai(user, game, seats):
    if not user.is_authenticated or game.gameStatus != "ACTIVE":
        return False
    human_seats = [seat for seat in seats if seat.player_id and not (seat.is_ai or seat.is_kicked or seat.is_missing)]
    return (
        any(seat.player_id == user.id for seat in human_seats)
        or is_game_admin(user)
        or (not human_seats and user.id == game.creator_id)
    )


def browser_ai_data(request, game):
    seats = list(game.players.all())
    return {
        "aiSeats": json.dumps(sorted(seat.seat_order for seat in seats if seat.is_ai or seat.is_missing or seat.is_kicked)),
        "canPlayAi": can_play_ai(request.user, game, seats),
        "missingPlayers": [seat.player.username for seat in seats if seat.player_id and (seat.is_missing or seat.is_kicked)],
    }


def processLBRturn(request):
    return process_game_with_mutex(request, _processLBRturn, mutex_prefix="processTurn_")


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

    action = jsonData.get("action")
    if action == "aiMove":
        return perform_ai_move(request, currentGame, jsonData, presenter)

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if currentGame.players.filter(player=request.user, is_ai=True).exists():
        return JsonResponse({"error": gettext("This seat is played by the AI")}, status=403)

    if action == "saveGame":
        return performSaveGame(request, currentGame, jsonData, presenter)
    if action == "resign":
        target_gp = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).first()
        if target_gp is None or currentGame.gameStatus != "ACTIVE" or not presenter.isMyMove(request.user.username):
            return JsonResponse({"error": gettext("You can only resign on your turn.")}, status=403)
        # Older tabs sent no version or standings when resigning.
        if ("latestUpdate" in jsonData or jsonData.get("finalRows") is not None) and str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True})
    elif action == "kickout":
        latest_update = str(jsonData.get("latestUpdate", 0))
        participant = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        target_is_current = target_gp.is_current and not target_gp.is_missing and not target_gp.is_kicked and not target_gp.is_ai
        # A legacy row can be current while already kicked; allow that so the
        # kickout can repair the game instead of refusing forever.
        legacy_kicked_current = target_gp.is_current and target_gp.is_kicked
        if not participant or target_gp.player == request.user:
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)
        if not (target_is_current or legacy_kicked_current) or presenter.kickoutRequired() != 2:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)
        if latest_update != str(currentGame.latestUpdate):
            SN_sendAdminErrorMessage(
                f"SYNC ERROR IN: LBR kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            )
            return JsonResponse({"syncError": True}, safe=False)
    elif action == "loadRewind":
        return loadRewind(request, currentGame, jsonData, presenter)
    else:
        return HttpResponse(status=204)

    try:
        final_position = prepare_departure_finish(currentGame, target_gp, jsonData.get("finalRows"))
    except ValueError:
        return JsonResponse({"error": gettext("Invalid final standings.")}, status=400)

    return apply_departure(request, currentGame, presenter, target_gp, action, final_position)


@transaction.atomic
def apply_departure(request, currentGame, presenter, target_gp, action, final_position):
    if action == "kickout":
        kickout_vote_result = presenter.processKickoutVote(request.user, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

    missing_player = target_gp.player
    presenter.addMissingPlayer(missing_player)
    if action == "kickout":
        presenter.addKickedPlayer(missing_player)
    presenter.handSeatToAi(missing_player)
    presenter.checkForHostChange(missing_player)
    event = {"s": target_gp.seat_order, "a": "leave"}
    if action == "kickout":
        # addMissingPlayer/addKickedPlayer no-op when the flags are already set,
        # so a legacy row can still claim the turn; clear it explicitly.
        target_gp.is_current = False
        target_gp.save(update_fields=["is_current"])
        event.update(a="kick", b=presenter.seatPosition(request.user.username))

    if final_position is None:
        append_history_event(currentGame, event)
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()
    else:
        elapsed = max(0, int(time.time()) - int(int(currentGame.created) / 1000))
        event.setdefault("ts", elapsed)
        event.setdefault("turn", currentGame.turn)
        final_position["history"].extend(
            [event, {"s": -1, "a": "over", "r": "lastPlayer", "ts": elapsed, "turn": currentGame.turn}]
        )
        winner_seats = final_position["standings"]["winners"]
        save_lbr_state(
            currentGame,
            presenter,
            game_data=json.dumps(final_position, separators=(",", ":")),
            turn=currentGame.turn,
            phase=PHASE_GAME_OVER,
            next_player_usernames=[],
            acting_username=request.user.username,
            check_name=request.user.username,
            status="FINISHED",
            winner=[],
            winner_seats=winner_seats,
            final_positions=winner_seats,
            save_rewind=False,
            request=request,
        )

    return turn_position_response(request, currentGame, presenter)


def prepare_departure_finish(game, departing_player, rows):
    if rows is None:
        return None

    # The client scores the game. Validate the submitted seats against the roster.
    remaining = list(game.players.filter(
        player__isnull=False, is_ai=False, is_missing=False, is_kicked=False,
    ).exclude(id=departing_player.id).values_list("seat_order", flat=True))
    if game.gameStatus != "ACTIVE" or len(remaining) > 1 or not isinstance(rows, list) or len(rows) != len(remaining):
        raise ValueError("Invalid remaining players")
    for row in rows:
        if (
            not isinstance(row, dict) or set(row) != {"seat", "score", "total", "treasures", "scores"}
            or type(row["seat"]) is not int or row["seat"] != remaining[0]
            or any(type(row.get(field)) is not int for field in ("score", "total", "treasures"))
            or not isinstance(row.get("scores"), dict) or set(row["scores"]) != set("RBGK")
            or any(type(score) is not int for score in row["scores"].values())
        ):
            raise ValueError("Invalid score row")
    position = json.loads(game.gameData)
    if not isinstance(position, dict) or not isinstance(position.get("history"), list):
        raise ValueError("Invalid saved position")
    position.update(
        gameOver=True, pending=None, followUp=None, war=None, revolt=None,
        standings={"rows": rows, "winners": remaining},
    )
    return position


def turn_position_response(request, game, presenter):
    return JsonResponse({
        "latestUpdate": game.latestUpdate,
        "gameData": game.gameData,
        "finishedGame": game.gameStatus == "FINISHED",
        "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        "kickoutRequired": presenter.kickoutRequired(),
        **browser_ai_data(request, game),
    })


def perform_ai_move(request, game, payload, presenter):
    if str(payload.get("latestUpdate")) != str(game.latestUpdate):
        return JsonResponse({"syncError": True})

    seats = list(game.players.select_related("player").order_by("seat_order"))
    if not can_play_ai(request.user, game, seats):
        return JsonResponse({"error": gettext("You cannot run the AI in this game.")}, status=403)

    names = [seat.player.username if seat.player else "" for seat in seats]
    move = payload.get("move")
    old_history_len = 0
    old_turn = 1
    if game.gameData:
        state = json.loads(game.gameData)
        old_history_len = len(state.get("history", []))
        old_turn = state.get("turnNumber", 1)
        seat_number = state["pending"]["seat"] if state.get("pending") else state["activeSeat"]
        if not isinstance(move, dict):
            return JsonResponse({"error": gettext("An AI move is required.")}, status=400)
        step = {"state": state, "seat": seat_number, "action": move}
    else:
        if move is not None:
            return JsonResponse({"error": gettext("The game has not been dealt yet.")}, status=400)
        seat_number = 0
        map_name, finish_round = setup_options(game)
        step = {"mode": "init", "numSeats": len(seats), "map": map_name, "finishRound": finish_round}

    actor = next((seat for seat in seats if seat.seat_order == seat_number), None)
    if not actor or not actor.player or not (actor.is_ai or actor.is_kicked or actor.is_missing):
        return JsonResponse({"error": gettext("This seat is played by a human.")}, status=403)

    applied = run_step({**step, "playerNames": names})
    if applied.get("error"):
        return JsonResponse({"error": gettext("The AI proposed an illegal move.")}, status=400)

    if not actor.is_ai:
        actor.is_ai = True
        actor.save(update_fields=["is_ai"])
    save_lbr_state(
        game,
        presenter,
        game_data=stamp_new_history_entries(applied["stateJson"], old_history_len, game.created, old_turn, applied["turn"]),
        turn=applied["turn"],
        phase=applied["phase"],
        next_player_usernames=applied["nextPlayer"],
        next_player_seats=applied["nextPlayerSeats"],
        acting_username=actor.player.username,
        check_name=actor.player.username,
        status=applied["status"],
        winner=applied["winner"],
        winner_seats=applied["winnerSeats"],
        final_positions=applied["finalPositions"],
        save_rewind=applied["status"] != "FINISHED"
        and (not game.gameData or applied["turn"] != old_turn),
        request=SimpleNamespace(user=actor.player),
        track_availability=False,
    )
    return turn_position_response(request, game, presenter)


def performSaveGame(request, currentGame, jsonData, presenter):
    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)

    if str(latest_update) != str(db_latest_update):
        turn = jsonData.get("turn", "N/A")
        phase = jsonData.get("phase", "N/A")
        message = (
            f"SYNC ERROR IN: LBR save - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {db_latest_update} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    save_lbr_state(
        currentGame,
        presenter,
        game_data=jsonData["gameData"],
        turn=jsonData["turn"],
        phase=jsonData["phase"],
        next_player_usernames=jsonData.get("nextPlayer", []),
        next_player_seats=jsonData.get("nextPlayerSeats", []),
        acting_username=request.user.username,
        check_name=validated_actor_name(request, jsonData.get("checkName"), currentGame),
        status=jsonData.get("status"),
        winner=jsonData.get("winner", []),
        final_positions=jsonData.get("finalPositions", []),
        winner_seats=jsonData.get("winnerSeats", []),
        save_rewind=jsonData.get("saveRewind"),
        request=request,
    )

    return JsonResponse(
        {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        },
        safe=False,
    )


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
        if current_players and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            ai_usernames = presenter.getAiPlayerUsernames()
            playerListToNotify = [name for name in current_players if name not in ai_usernames and name != acting_username]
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
        currentRewindData = []
        if current_game.rewindData != "":
            currentRewindData = json.loads(current_game.rewindData)
        if current_game.rewindTempData:
            if not currentRewindData or (
                currentRewindData[-1] != current_game.rewindTempData
                and game_data != current_game.rewindTempData
            ):
                currentRewindData.append(json.loads(current_game.rewindTempData))
            current_game.rewindTempData = ""
        if not currentRewindData:
            currentRewindData.append([game_data])
        elif currentRewindData[-1][0] != game_data:
            currentRewindData.append([game_data])
            while len(currentRewindData) > 20:
                currentRewindData.pop(0)
        current_game.rewindData = json.dumps(currentRewindData)

    presenter.clearKickoutVotes()
    current_game.save()

def loadRewind(request, currentGame, jsonData, presenter):
    if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
        SN_sendAdminErrorMessage(
            f"SYNC ERROR IN: LBR loadRewind - gameID: {currentGame.id} - User: {request.user.username}"
        )
        return JsonResponse({"syncError": True}, safe=False)

    if not currentGame.rewindData:
        return JsonResponse(
            {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
            safe=False,
        )

    currentRewindDataArray = json.loads(currentGame.rewindData)
    if not currentRewindDataArray:
        return JsonResponse(
            {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
            safe=False,
        )

    loadDataArr = currentRewindDataArray.pop()
    while loadDataArr[0] == currentGame.gameData and currentRewindDataArray:
        loadDataArr = currentRewindDataArray.pop()

    currentGame.gameData = loadDataArr[0]
    currentGame.rewindTempData = json.dumps(loadDataArr)
    currentGame.rewindData = json.dumps(currentRewindDataArray)
    presenter.clearKickoutVotes()
    append_history_event(
        currentGame,
        {"s": -1, "a": "rewind", "b": presenter.seatPosition(request.user.username)},
    )

    newVer = (int(currentGame.latestUpdate) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
    currentGame.save()

    return JsonResponse(
        {
            "gameData": currentGame.gameData,
            "latestUpdate": currentGame.latestUpdate,
            "missingPlayers": presenter.getMissingPlayersNamesArray(),
        },
        safe=False,
    )


def LBRdata(request, dataType=1):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Not authenticated"}, status=401)

    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="LBR")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("LBRpresenter", currentGame.presenter())

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        return JsonResponse(
            {
                "gameData": currentGame.gameData,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "kickoutRequired": presenter.kickoutRequired(),
                **browser_ai_data(request, currentGame),
            }
        )

    if dataType == 2:
        presenter.removeChatNotification(request.user)
        currentGame.save()
        return JsonResponse({"chatData": currentGame.chatData})

    if dataType == 3:
        kickout_data = {
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "chatData": currentGame.chatData,
            **browser_ai_data(request, currentGame),
        }
        if int(jsonData["latestUpdate"]) == int(currentGame.latestUpdate):
            return JsonResponse({"latest": True, **kickout_data}, safe=False)
        return JsonResponse(
            {
                "latest": False,
                "gameData": currentGame.gameData,
                "latestUpdate": currentGame.latestUpdate,
                "finishedGame": currentGame.gameStatus == "FINISHED",
                **kickout_data,
            }
        )

    return HttpResponse(status=204)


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
        currentGame.save()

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
