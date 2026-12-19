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
from Lobby.models import Game, User
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, resolve_kickout_voter, validated_actor_name
from Lobby.sharedFunctions.sharedFunctions import (
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)

from . import URRconstants as rfURR
from .common import create_urr_game
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress

URR_DB_LOCK_NAME = "lockURRgame_"

if TYPE_CHECKING:
    from Lobby.presenters import URRpresenter


def index(request):
    return HttpResponse("Hello, world. You're at URR", headers={"X-Robots-Tag": "noindex"})


def URRhelp(request):
    return render(request, "URR/URRhelp.html")


def createURRgame(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    return create_urr_game(request)


def showURRgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "URR",
        default_zoom=16,
        settings_debug_key="URR_USE_SOURCE_CODE",
        clear_chat_notification=False,
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("URRpresenter", currentGame.presenter())

    returnData = {**result["base_data"]}
    # The client decompresses its own gzip+base64 model from gameData.
    returnData["gameData"] = returnData["gameData"] if returnData["gameData"] else "{}"

    returnData["missingPlayers"] = json.dumps(presenter.getMissingPlayersNamesArray())

    currentPlayersArr = []
    if currentGame.phase in rfURR.MAIN_PHASES:
        currentPlayersArr = json.dumps(presenter.getRemainingTurnOrderNames())
    elif currentGame.phase == rfURR.PHASE_GAME_OVER:
        currentPlayersArr = json.dumps(presenter.getArrayOfIsCurrentPlayers())

    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "pov": -99,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(True, False)),
            "currentPlayers": currentPlayersArr,
            "preferredURRoptions": [-1],
        }
    )

    if not result["is_authenticated"]:
        return render(request, "URR/showURRgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -9

    profile_options = getattr(result["user_profile"], "preferredURRoptions", "") or ""
    preferredURRoptions = json.loads(profile_options) if profile_options else [-1]
    if not isinstance(preferredURRoptions, list) or not preferredURRoptions:
        preferredURRoptions = [-1]
    returnData["preferredURRoptions"] = preferredURRoptions

    # Chat notification clearing (mirrors the other games)
    all_gps_including_kicked = list(currentGame.players.select_related("player").all())
    chat_notify_ids_all = {gp.player.id for gp in all_gps_including_kicked if gp.player and gp.has_chat_notification}
    if request.user.id in chat_notify_ids_all:
        returnData["chatNotification"] = True
        presenter.removeChatNotification(request.user)
        currentGame.save()

    if not result["is_involved"]:
        return render(request, "URR/showURRgame.html", returnData)

    returnData.update(result["involved_data"])
    returnData["autoPassData"] = json.dumps(getAutoPassData(currentGame))

    ## NEW GAME: the shadow display names are stashed in the creator's notes on creation.
    # Hand them over once, then clear them so they never show up as personal notes.
    displayNames = ""
    if currentGame.gameData == "" and "SHADOW" in presenter.getAllPlayersOrderedySeatInArray(False, False):
        creator_gp = next((gp for gp in result["all_players"] if gp.player and gp.player.id == currentGame.creator_id), None)
        if creator_gp:
            displayNames = creator_gp.notes
            creator_gp.notes = ""
            creator_gp.save()
            if result["user_gp"] and result["user_gp"].player_id == currentGame.creator_id:
                returnData["notes"] = ""
    returnData["displayNames"] = displayNames

    return render(request, "URR/showURRgame.html", returnData)


def processURRturn(request):
    return process_game_with_mutex(request, _processURRturn, mutex_prefix="processTurn_")


@login_required()
def _processURRturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    if "gameDataCompressed" in jsonData:
        # The client's gzip+base64 model is stored as-is.
        jsonData["gameData"] = jsonData["gameDataCompressed"]
    game_id = jsonData["gameID"]
    latest_update = str(jsonData.get("latestUpdate", 0))

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="URR")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("URRpresenter", currentGame.presenter())

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if jsonData["action"] == "saveGame":
        return performSaveURRGame(request, currentGame, jsonData)

    elif jsonData["action"] == "resign":
        # Settlement only, on your own turn: nobody can resign once the final rainy season is decided.
        is_current = currentGame.players.filter(player=request.user, is_current=True, is_missing=False, is_kicked=False).exists()
        if currentGame.phase != rfURR.PHASE_SETTLEMENT or not is_current:
            return JsonResponse({"error": gettext("You can only resign on your own turn in the settlement phase.")}, status=400)
        _missingPlayer = User.objects.get(username=request.user.username)
        presenter.addMissingPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)
        currentGame.save()
        return JsonResponse({"latestUpdate": currentGame.latestUpdate, "missingPlayers": presenter.getMissingPlayersNamesArray()}, safe=False)

    elif jsonData["action"] == "kickout":
        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        target_is_current = target_gp.is_current and not target_gp.is_missing and not target_gp.is_kicked
        # A legacy row can be current while already kicked; allow that so the
        # kickout can repair the game instead of refusing forever.
        legacy_kicked_current = target_gp.is_current and target_gp.is_kicked
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if voter_gp is None or target_gp.player == request.user or target_gp.pk == voter_gp.pk:
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)
        if not (target_is_current or legacy_kicked_current) or presenter.kickoutRequired() != 2:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: URR kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        kickout_vote_result = presenter.processKickoutVote(voter, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

        _missingPlayer = target_gp.player
        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)
        # addMissingPlayer/addKickedPlayer no-op when the flags are already set,
        # so a legacy row can still claim the turn; clear it explicitly.
        target_gp.is_current = False
        target_gp.save(update_fields=["is_current"])

        # Cannot rewind past a kickout
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    elif jsonData["action"] == "setAutoPass":
        return setAutoPass(request, currentGame, jsonData)

    elif jsonData["action"] == "getAutoPassData":
        return JsonResponse({"autoPassData": getAutoPassData(currentGame)}, safe=False)

    elif jsonData["action"] == "loadRewind":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: URR loadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        if not currentGame.rewindData or currentGame.rewindData == "[]":
            return JsonResponse({"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")}, safe=False)

        currentRewindDataArray = json.loads(currentGame.rewindData)
        if not currentRewindDataArray:
            return JsonResponse({"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")}, safe=False)

        loadData = decompressRewindPoint(currentRewindDataArray.pop()) if currentRewindDataArray else ""
        while len(currentRewindDataArray) > 0 and loadData == currentGame.gameData:
            loadData = decompressRewindPoint(currentRewindDataArray.pop())

        currentGame.gameData = loadData if loadData != "" else ""
        currentGame.rewindTempData = loadData
        currentGame.rewindData = json.dumps(currentRewindDataArray)

        presenter.clearKickoutVotes()
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()

        return JsonResponse(
            {
                "gameData": loadData,
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
            },
            safe=False,
        )

    elif jsonData["action"] == "updateDataFromLoadRewind":
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
        presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))
        currentGame.gameData = jsonData["gameData"]
        # Keep the redo anchor in the same representation as the loaded model.
        if currentGame.rewindTempData:
            currentGame.rewindTempData = currentGame.gameData

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    return HttpResponse(status=204)  # No Content


def performSaveURRGame(request, currentGame, jsonData):
    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)
    game_id = currentGame.id
    presenter = cast("URRpresenter", currentGame.presenter())

    # A finished game is final: ignore late saves from stale tabs.
    if currentGame.gameStatus == "FINISHED":
        return JsonResponse({"latestUpdate": currentGame.latestUpdate, "secondsToNextKickout": 0, "finishedGame": True}, safe=False)

    if str(latest_update) != str(db_latest_update):
        message = (
            f"SYNC ERROR IN: URR save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {db_latest_update} -- JSON_turn: {jsonData.get('turn', 'N/A')} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {jsonData.get('phase', 'N/A')} -- DB_phase: {currentGame.phase}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    nameToUse = validated_actor_name(request, jsonData.get("checkName") or jsonData.get("BKSN"), currentGame)

    previous_game_data = currentGame.gameData
    currentGame.gameData = jsonData["gameData"]
    currentGame.turn = jsonData["turn"]
    currentGame.phase = jsonData["phase"]

    SF_updateFlexiTime(
        currentGame,
        db_latest_update,
        int(time.time()) * 1000,
        nameToUse,
        currentGame.kickoutDuration,
    )

    oldVer = db_latest_update
    newVer = (int(db_latest_update) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

    presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], acting_username=nameToUse, old_latest_update=oldVer, current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
    presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))

    # SAVE BEFORE NOTIFICATIONS
    currentGame.save()

    if jsonData.get("status") == "FINISHED":
        presenter.endGame(
            request,
            jsonData["winnerUsername"],
            jsonData["finalPositions"],
            (jsonData.get("tournamentData") if jsonData.get("tournamentData") else []),
            jsonData["gameID"],
        )
        # endGame cleared the rewind stack; a late rewind save must not refill it.
        jsonData["saveRewind"] = False
    else:
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        allIsCurrentPlayers = jsonData["allIsCurrentPlayers"]
        if len(allIsCurrentPlayers) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = [p.strip() for p in presenter.getArrayOfIsCurrentPlayers() if p.strip() not in {request.user.username, "UrBot"}]
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification("URR", playerListToNotify, currentGame.id, presenter.getGameName(), currentGame, oldVer)

    if jsonData.get("saveRewind", True):
        doSaveRewind(currentGame, jsonData, previous_game_data)

    presenter.clearKickoutVotes()
    currentGame.save()

    return JsonResponse(
        {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        },
        safe=False,
    )


def decompressRewindPoint(point):
    if point.startswith("gzip:"):
        return safe_gzip_decompress(base64.b64decode(point[5:])).decode("utf-8")
    return point


def doSaveRewind(currentGame, jsonData, previousGameData):
    # Points are the positions from *before* each move: the position after the
    # latest move is already currentGame.gameData.
    currentRewindData = []
    if currentGame.rewindData:
        try:
            currentRewindData = json.loads(currentGame.rewindData)
        except json.JSONDecodeError:
            currentRewindData = []

    if currentGame.rewindTempData:
        # Put back the position we rewound to, so playing on from it does not
        # lose the ability to rewind there again.
        if not currentRewindData or decompressRewindPoint(currentRewindData[-1]) != decompressRewindPoint(currentGame.rewindTempData):
            currentRewindData.append(currentGame.rewindTempData)
        currentGame.rewindTempData = ""

    if not previousGameData:
        # The client sends the opening marker as plain JSON beside its msgpack
        # save, so the server never decodes the save itself.
        previousGameData = jsonData.get("openingMarker", "")
    if previousGameData and (not currentRewindData or decompressRewindPoint(currentRewindData[-1]) != decompressRewindPoint(previousGameData)):
        currentRewindData.append(previousGameData)

    if len(currentRewindData) > 20:
        currentRewindData = currentRewindData[-20:]

    currentGame.rewindData = json.dumps(currentRewindData)


@login_required()
def sendChatMessageURR(request):
    return process_game_with_mutex(request, _sendChatMessageURR, mutex_prefix="processChat_")


@login_required()
def _sendChatMessageURR(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "sendChatMessage":
        game_id = jsonData["gameID"]
        new_entry = jsonData["newEntry"]

        try:
            currentGame = Game.objects.get(id=game_id, gameCode="URR")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None

        currentChatData = _decompressGenericChat(currentGame.chatData)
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
        currentGame.chatData = _compressGenericChat(currentChatData)

        currentGame.presenter().addChatNotifications(currentGame.presenter().getAllPlayersOrderedySeatInArray(False, True))
        currentGame.presenter().removeChatNotification(request.user)
        currentGame.save()

        return JsonResponse({"chatData": currentGame.chatData})

    return HttpResponse(status=204)  # No Content


def _decompressGenericChat(base64_data):
    currentChatData = []
    if base64_data and len(base64_data) > 0:
        compressed_data = base64.b64decode(base64_data)
        unzipped = safe_gzip_decompress(compressed_data).decode("utf-8")
        currentChatData = json.loads(unzipped)
    return currentChatData


def _compressGenericChat(chat_array):
    json_string = json.dumps(chat_array)
    compressed_data = gzip.compress(json_string.encode("utf-8"))
    return base64.b64encode(compressed_data).decode("utf-8")


@login_required()
def bugEntryURR(request):
    return shared_bug_entry(request, "URR", extra_info_fn=lambda g: "Options: " + g.startingOptions)


@login_required()
def saveNotesURR(request):
    return shared_save_notes(request, "URR")


@login_required
def saveZoomURR(request):
    return shared_save_zoom(request, "URR")


AUTO_PASS_KEY = "urrAutoPass"
AUTO_PASS_MODES = ("phase", "price")


def getAutoPassData(currentGame):
    flags = {}
    for gp in currentGame.players.select_related("player").filter(is_kicked=False, player__isnull=False):
        state = gp.moveDataJSON if isinstance(gp.moveDataJSON, dict) else {}
        flag = state.get(AUTO_PASS_KEY)
        if isinstance(flag, dict):
            flags[gp.player.username] = flag
    return flags


def setAutoPass(request, currentGame, jsonData):
    if currentGame.gameStatus == "FINISHED":
        return JsonResponse({"ok": True, "autoPassData": getAutoPassData(currentGame)}, safe=False)

    try:
        starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    except json.JSONDecodeError:
        starting_options = []
    active_players = currentGame.players.select_related("player").filter(is_kicked=False, is_missing=False)
    target = jsonData.get("target")
    if target is not None and not isinstance(target, str):
        return JsonResponse({"ok": False, "error": gettext("Invalid auto-pass target.")}, status=400, safe=False)
    if rf.SO_TRAINING_GAME not in starting_options and target and target != request.user.username:
        return JsonResponse({"ok": False, "error": gettext("You can only set your own auto-pass.")}, status=403, safe=False)
    # A practice game has one human who controls every shadow seat.
    gp = active_players.filter(player__username=target).first() if rf.SO_TRAINING_GAME in starting_options and target else active_players.filter(player=request.user).first()
    if gp is None:
        return JsonResponse({"ok": False, "error": gettext("You are not an active player in this game.")}, status=403, safe=False)

    mode = jsonData.get("mode")
    if mode is not None and mode not in AUTO_PASS_MODES:
        return JsonResponse({"ok": False, "error": gettext("Invalid auto-pass mode.")}, status=400, safe=False)
    if mode is not None and currentGame.phase != rfURR.PHASE_SETTLEMENT:
        return JsonResponse({"ok": False, "error": gettext("Auto-pass can only be set during settlement.")}, status=400, safe=False)

    prices = []
    if mode == "price":
        prices = jsonData.get("prices")
        if not (isinstance(prices, list) and len(prices) == len(rfURR.ALL_LAND_TYPES) and all(isinstance(price, int) and 0 <= price <= 999 for price in prices)):
            return JsonResponse({"ok": False, "error": gettext("Invalid land prices.")}, status=400, safe=False)

    state = gp.moveDataJSON if isinstance(gp.moveDataJSON, dict) else {}
    if mode is None:
        state.pop(AUTO_PASS_KEY, None)
    else:
        state[AUTO_PASS_KEY] = {"mode": mode, "turn": currentGame.turn, "prices": prices}
    gp.moveDataJSON = state or None
    gp.save(update_fields=["moveDataJSON"])
    return JsonResponse({"ok": True, "autoPassData": getAutoPassData(currentGame)}, safe=False)


def getKickoutData(presenter):
    return {
        "autoPassData": getAutoPassData(presenter.gameObj),
        "kickoutRequired": presenter.kickoutRequired(),
        "kickoutVotesData": presenter.getKickoutVotesData(),
        "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
        "KickoutFlexiDataArray": [
            [gp.player.username, gp.flexiSecondsUsed]
            for gp in presenter.gameObj.players.select_related("player")
            if gp.player and gp.flexiSecondsUsed
        ],
        "missingPlayers": presenter.getMissingPlayersNamesArray(),
        "secondsToNextKickout": presenter.getSecondsToNextKickout(),
    }


@login_required()
def URRdata(request, dataType=1):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="URR")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("URRpresenter", currentGame.presenter())

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        return JsonResponse(
            {
                **getKickoutData(presenter),
                "gameData": currentGame.gameData if currentGame.gameData else "{}",
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
            }
        )
    elif dataType == 2:
        presenter.removeChatNotification(request.user)
        currentGame.save()
        return JsonResponse({"chatData": currentGame.chatData}, safe=True)

    if dataType == 3:
        gameUpdate = int(jsonData["latestUpdate"])
        latestUpdate = int(currentGame.latestUpdate)
        if gameUpdate == latestUpdate:
            return JsonResponse({"latest": True, **getKickoutData(presenter)}, safe=False)
        return JsonResponse(
            {
                "latest": False,
                **getKickoutData(presenter),
                "gameData": currentGame.gameData if currentGame.gameData else "{}",
                "latestUpdate": currentGame.latestUpdate,
            }
        )

    return HttpResponse(status=204)  # No Content


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")
