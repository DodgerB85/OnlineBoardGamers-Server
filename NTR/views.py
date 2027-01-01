import base64
import gzip
import json
import time
from typing import TYPE_CHECKING, cast

from django.contrib.auth.decorators import login_required
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext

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
from Lobby.sharedFunctions.permissions import is_game_admin, is_super_user, resolve_kickout_voter, validated_actor_name
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from Lobby.sharedFunctions.sharedFunctions import SF_updateFlexiTime
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage

if TYPE_CHECKING:
    from Lobby.presenters import NTRpresenter

from . import NTRconstants as rfNTR


def _winner_seats(game):
    return list(game.players.filter(winner=True).order_by("seat_order").values_list("seat_order", flat=True))


def _turn_status(game, presenter):
    """The kickout and result fields every NTR response carries."""
    return {
        "latestUpdate": game.latestUpdate,
        "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        "kickoutRequired": presenter.kickoutRequired(),
        "KickoutFlexiDataArray": [[gp.player.username, gp.flexiSecondsUsed] for gp in game.players.select_related("player") if gp.player and gp.flexiSecondsUsed],
        "finishedGame": game.gameStatus == "FINISHED",
        "winnerSeats": _winner_seats(game),
    }


def _bump_latest_update(game):
    newVer = (int(game.latestUpdate) % 1000) + 1
    game.latestUpdate = str((int(time.time()) * 1000) + newVer)


def index(request):
    return HttpResponse("Hello, world. You're at Napoleon's Triumph", headers={"X-Robots-Tag": "noindex"})


def NTRhelp(request):
    return render(request, "NTR/NTRhelp.html")


@login_required
def createNTRgame(request):
    from NTR.common import create_ntr_game
    return create_ntr_game(request)


def showNTRgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "NTR",
        default_zoom=16,
        settings_debug_key="NTR_USE_SOURCE_CODE",
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("NTRpresenter", currentGame.presenter())

    returnData = {**result["base_data"]}
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")

    # Determine current players for display
    currentPlayersArr = []
    if currentGame.phase in rfNTR.MAIN_PHASES:
        currentPlayersArr = json.dumps(presenter.getArrayOfIsCurrentPlayers())

    startingMap = currentGame.startingMap

    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "pov": -99,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(False, False)),
            "currentPlayers": currentPlayersArr,
            "startingMap": startingMap,
            "winnerSeats": _winner_seats(currentGame),
        }
    )

    if not result["is_authenticated"]:
        return render(request, "NTR/showNTRgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -9

    if not result["is_involved"]:
        return render(request, "NTR/showNTRgame.html", returnData)

    returnData.update(result["involved_data"])
    returnData.update(
        {
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
        }
    )

    return render(request, "NTR/showNTRgame.html", returnData)


def processNTRturn(request):
    return process_game_with_mutex(request, _processNTRturn, mutex_prefix="processTurn_")


@login_required()
def _processNTRturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="NTR")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("NTRpresenter", currentGame.presenter())

    # A player who resigned or was kicked out has left the game for good.
    is_active_player = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
    if not (is_active_player or is_game_admin(request.user) or is_super_user(request.user)):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    # A finished game is final: ignore late requests from stale tabs instead of
    # letting them overwrite the stored result.
    if currentGame.gameStatus == "FINISHED":
        return JsonResponse({"alreadyFinished": True, **_turn_status(currentGame, presenter)})
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)

    if jsonData["action"] == "saveGame":
        return performSaveGame(request, currentGame, jsonData, presenter)

    elif jsonData["action"] in ("resign", "kickout", "passKickout"):
        db_latest_update = currentGame.latestUpdate
        latest_update = jsonData.get("latestUpdate", 0)
        if str(latest_update) != str(db_latest_update):
            message = (
                f"SYNC ERROR IN: NTR {jsonData['action']} - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {db_latest_update}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        if jsonData["action"] == "resign":
            return resign(request, currentGame, jsonData, presenter)
        if jsonData["action"] == "kickout":
            return kickout(request, currentGame, jsonData, presenter)
        return passKickout(currentGame, presenter)

    elif jsonData["action"] == "loadRewind":
        return loadRewind(request, currentGame, jsonData, presenter)

    return HttpResponse(status=204)


def resign(request, currentGame, jsonData, presenter):
    if presenter.isTrainingGame():
        return JsonResponse({"error": gettext("Players cannot leave a seat in a practice game.")}, status=403)

    resign_name = validated_actor_name(request, jsonData.get("checkName"), currentGame)
    leaver = currentGame.players.filter(player__username=resign_name, is_missing=False, is_kicked=False).select_related("player").first()
    if leaver is None:
        return JsonResponse({"error": gettext("Only an active player can resign.")}, status=403)

    presenter.addMissingPlayer(leaver.player)
    return _finish_after_departure(request, currentGame, presenter, leaver)


def kickout(request, currentGame, jsonData, presenter):
    # Seat index is the stable identity; the name is a stale-tab fallback.
    target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
    if target_gp is None or target_gp.player is None:
        return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
    voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
    if voter_gp is None or target_gp.player == request.user or target_gp.pk == voter_gp.pk:
        return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)
    if not target_gp.is_current or target_gp.is_missing or target_gp.is_kicked or presenter.kickoutRequired() != 2:
        return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)

    kickout_vote_result = presenter.processKickoutVote(voter, target_gp)
    if kickout_vote_result["voteCast"]:
        return JsonResponse(kickout_vote_result, safe=False)

    presenter.addMissingPlayer(target_gp.player)
    presenter.addKickedPlayer(target_gp.player)
    return _finish_after_departure(request, currentGame, presenter, target_gp)


def passKickout(currentGame, presenter):
    """Keep a timed-out player: their clock starts again."""
    if presenter.kickoutRequired() == 0:
        return JsonResponse({"error": gettext("This player has not timed out.")}, status=400)
    presenter.clearKickoutVotes()
    _bump_latest_update(currentGame)
    currentGame.save()
    return JsonResponse(_turn_status(currentGame, presenter))


def _finish_after_departure(request, currentGame, presenter, leaver):
    """The other side wins at once. endGame also drops the rewind points, so nobody can rewind past a kickout."""
    presenter.checkForHostChange(leaver.player)
    remaining = list(currentGame.players.exclude(pk=leaver.pk).select_related("player").order_by("seat_order"))
    if len(remaining) > 1:
        # Team play: the whole opposing team wins when a player leaves.
        team_size = max(1, currentGame.maxPlayers // 2)
        leaver_is_allied = leaver.seat_order < team_size
        winners = [gp for gp in remaining if (gp.seat_order < team_size) != leaver_is_allied]
    else:
        winners = remaining
    currentGame.players.update(is_current=False)
    currentGame.phase = rfNTR.PHASE_GAME_OVER
    _bump_latest_update(currentGame)
    winner_seats = [gp.seat_order for gp in winners]
    loser_seats = [gp.seat_order for gp in currentGame.players.exclude(pk__in=[gp.pk for gp in winners]).order_by("seat_order")]
    presenter.endGame(
        request,
        [gp.player.username for gp in winners],
        winner_seats + loser_seats,
        currentGame.id,
        winnerSeats=winner_seats,
    )
    return JsonResponse(_turn_status(currentGame, presenter))


def performSaveGame(request, currentGame, jsonData, presenter):
    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)

    if str(latest_update) != str(db_latest_update):
        turn = jsonData.get("turn", "N/A")
        phase = jsonData.get("phase", "N/A")
        message = (
            f"SYNC ERROR IN: NTR save - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {db_latest_update} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    # Control passes back and forth inside a turn (attacks), and every hand-over is a
    # save that names the next player, so is_current is always the seat that decides now.
    may_save = (
        currentGame.players.filter(player=request.user, is_current=True).exists()
        or is_game_admin(request.user)
        or is_super_user(request.user)
        or (presenter.isTrainingGame() and currentGame.creator_id == request.user.id)
    )
    if not may_save:
        return JsonResponse({"error": gettext("It is not your turn.")}, status=403)

    # A rewind point is the position being left, with what the server needs to hand the turn back.
    rewind_point = [
        currentGame.gameData,
        currentGame.turn,
        currentGame.phase,
        list(currentGame.players.filter(is_current=True).values_list("seat_order", flat=True)),
    ]

    currentGame.gameData = jsonData["gameData"]
    currentGame.turn = jsonData["turn"]
    currentGame.phase = jsonData["phase"]

    check_name = validated_actor_name(request, jsonData.get("checkName"), currentGame)
    SF_updateFlexiTime(
        currentGame,
        db_latest_update,
        int(time.time()) * 1000,
        check_name,
        currentGame.kickoutDuration,
    )

    oldVer = db_latest_update
    newVer = (int(db_latest_update) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

    presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], acting_username=check_name, old_latest_update=oldVer, current_player_seats=jsonData.get("nextPlayerSeats"))

    # SAVE BEFORE NOTIFICATIONS
    currentGame.save()

    if jsonData["status"] == "FINISHED":
        presenter.endGame(
            request,
            jsonData.get("winner", []),
            jsonData.get("finalPositions", []),
            jsonData["gameID"],
            winnerSeats=jsonData.get("winnerSeats"),
        )

    else:
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        current_players = presenter.getArrayOfIsCurrentPlayers()
        if len(current_players) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = [player.strip() for player in current_players]
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            # Filter out bots
            playerListToNotify = [p for p in playerListToNotify if not p.startswith("NtrBot")]
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "NTR",
                    playerListToNotify,
                    currentGame.id,
                    presenter.getGameName(),
                    currentGame,
                    oldVer,
                )

    # REWIND
    if jsonData["saveRewind"]:
        currentRewindData = json.loads(currentGame.rewindData) if currentGame.rewindData else []
        currentRewindData.append(rewind_point)
        currentGame.rewindData = json.dumps(currentRewindData[-20:])

    presenter.clearKickoutVotes()
    currentGame.save()

    return JsonResponse(_turn_status(currentGame, presenter))


def loadRewind(request, currentGame, jsonData, presenter):
    latest_update = jsonData.get("latestUpdate", 0)
    if str(latest_update) != str(currentGame.latestUpdate):
        turn = jsonData.get("turn", "N/A")
        phase = jsonData.get("phase", "N/A")
        message = (
            f"SYNC ERROR IN: NTR loadRewind - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    if len(currentGame.rewindData) == 0:
        return JsonResponse(
            {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
            safe=False,
        )

    currentRewindDataArray = json.loads(currentGame.rewindData)
    if len(currentRewindDataArray) == 0:
        return JsonResponse(
            {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
            safe=False,
        )

    currentGame.gameData, currentGame.turn, currentGame.phase, seats = currentRewindDataArray.pop()
    currentGame.rewindData = json.dumps(currentRewindDataArray)
    presenter.setCurrentPlayersFromArrInTurnOrder(presenter.namesForSeats(seats), current_player_seats=seats)

    presenter.clearKickoutVotes()
    _bump_latest_update(currentGame)
    currentGame.save()

    return JsonResponse({"gameData": currentGame.gameData, **_turn_status(currentGame, presenter)})


def NTRdata(request, dataType=1):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Not authenticated"}, status=401)

    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="NTR")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("NTRpresenter", currentGame.presenter())

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        returnData = {
            "gameData": currentGame.gameData,
            **_turn_status(currentGame, presenter),
            "playerNames": presenter.getAllPlayersOrderedySeatInArray(False, False),
        }
        return JsonResponse(returnData)

    elif dataType == 2:
        # Only the player's flag: saving the game here could undo a move made meanwhile.
        presenter.removeChatNotification(request.user)
        return JsonResponse({"chatData": currentGame.chatData})

    elif dataType == 3:
        gameUpdate = int(jsonData["latestUpdate"])
        latestUpdate = int(currentGame.latestUpdate)
        if gameUpdate == latestUpdate:
            return JsonResponse({"latest": True, **_turn_status(currentGame, presenter)}, safe=False)
        return JsonResponse(
            {
                "latest": False,
                "gameData": currentGame.gameData,
                **_turn_status(currentGame, presenter),
                "playerNames": presenter.getAllPlayersOrderedySeatInArray(False, False),
            }
        )

    return HttpResponse(status=204)


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "NTR", extra_info_fn=lambda g: f"Options: {g.startingOptions}")


@login_required()
def sendChatMessage(request):
    return process_game_with_mutex(request, _sendChatMessage, mutex_prefix="processChat_")


@login_required()
def _sendChatMessage(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "sendChatMessage":
        game_id = jsonData["gameID"]
        new_entry = jsonData["newEntry"]

        try:
            currentGame = Game.objects.get(id=game_id, gameCode="NTR")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None

        currentChatData = []
        base64_data = currentGame.chatData if currentGame.chatData else ""
        if len(base64_data) > 0:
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

        json_string = json.dumps(currentChatData)
        compressed_data = gzip.compress(json_string.encode("utf-8"))
        compressedChatData = base64.b64encode(compressed_data).decode("utf-8")

        currentGame.chatData = compressedChatData
        currentGame.presenter().addChatNotifications(currentGame.presenter().getAllPlayersOrderedySeatInArray(False, True))
        currentGame.presenter().removeChatNotification(request.user)
        # Chat has its own mutex, so it must not write the rest of a game that may be moving.
        currentGame.save(update_fields=["chatData"])

        return JsonResponse({"chatData": compressedChatData})

    return HttpResponse(status=204)


@login_required()
def saveNotesNTR(request):
    return shared_save_notes(request, "NTR")


@login_required
def saveZoomNTR(request):
    return shared_save_zoom(request, "NTR")


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")
