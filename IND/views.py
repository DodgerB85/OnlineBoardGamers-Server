import base64
import gzip
import json
import time
from typing import TYPE_CHECKING, cast

from django.contrib.auth.decorators import login_required
from django.core.paginator import EmptyPage, PageNotAnInteger, Paginator
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext

from Lobby.gameViewHelpers import (
    build_show_game_data,
    process_game_with_mutex,
    shared_bug_entry,
    shared_cast_vote,
    shared_save_notes,
    shared_save_zoom,
)
from Lobby.models import Game, GamePlayer, User
from Lobby.sharedFunctions.permissions import can_act_in_game, resolve_kickout_voter, validated_actor_name
from Lobby.sharedFunctions.sharedFunctions import (
    SF_fastSerializeGame,
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)

from .common import create_ind_game
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress

if TYPE_CHECKING:
    from Lobby.presenters import INDpresenter


def index(request):
    return HttpResponse("Hello, world. You're at IND", headers={"X-Robots-Tag": "noindex"})


def showINDgameOLD(request):
    return HttpResponse("Link defunct. Click logo in lobby, or use: https://www.onlineboardgamers.com/createINDpage/")


def INDhelp(request):
    return render(request, "IND/INDhelp.html")


@login_required
def createINDgame(request):
    return create_ind_game(request)


def showINDgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "IND",
        default_zoom=0,
        settings_debug_key="IND_USE_SOURCE_CODE",
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("INDpresenter", currentGame.presenter())
    user_gp = result["user_gp"]
    username = request.user.username
    userObj = request.user

    returnData = {**result["base_data"]}
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(False)),
            "currentPlayers": presenter.getArrayOfIsCurrentPlayers(),
            "finishedGame": currentGame.gameStatus == "FINISHED",
            "preferredINDoptions": [-1, 0, 0, 1, 1, 1, 0, 0],
            "pov": -99,
            "preMoves": "",
            "sideData": "",
        }
    )

    if not result["is_authenticated"]:
        return render(request, "IND/showINDgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -9

    preferredINDoptions = json.loads(result["user_profile"].preferredINDoptions) if result["user_profile"].preferredINDoptions != "" else [-1, 0, 0, 1, 1, 1, 0, 0]
    if len(preferredINDoptions) < 7:
        preferredINDoptions.extend([0] * (7 - len(preferredINDoptions)))
        preferredINDoptions[6] = 0
    if len(preferredINDoptions) < 8:
        preferredINDoptions.append(0)
    # Option 4 (goods icon) must be 1 or 2, for the edition. Check it hasn't slipped to 0.
    if preferredINDoptions[4] == 0:
            preferredINDoptions[4] = 1
    returnData["preferredINDoptions"] = preferredINDoptions

    if not result["is_involved"]:
        return render(request, "IND/showINDgame.html", returnData)

    returnData.update(result["involved_data"])

    pov = result["pov"]

    # IND: only get notes if pov >= 0
    notes = ""
    if pov >= 0 and user_gp:
        notes = user_gp.notes
    returnData["notes"] = notes

    # IND: zoom fallback to 100 when pov < 0
    if pov < 0:
        returnData["myZoomLevel"] = 100

    returnData.update(
        {
            "isHost": currentGame.host == userObj,
            "preMoves": presenter.getCompressedPreMoveArr(username),
            "sideData": presenter.getAllPreMoveDataCompressed(),
        }
    )

    ## DEBUG
    if request.user.username == "user1":
        returnData["settingsDEBUG"] = False

    ### NEW GAME
    if currentGame.gameData == "":
        displayNames = ""
        if "SHADOW" in presenter.getAllPlayersOrderedySeatInArray():
            # For shadow games, display names are stored in the first player's notes
            user_gp = currentGame.players.filter(player=userObj).first()
            if user_gp and user_gp.notes:
                displayNames = user_gp.notes
                user_gp.notes = ""
                user_gp.save()
                returnData["notes"] = ""

        returnData["displayNames"] = displayNames

    return render(request, "IND/showINDgame.html", returnData)


@login_required
def showINDhistory(request, game_id=1):
    """Show only the history tab for a game"""
    result = build_show_game_data(
        request,
        game_id,
        "IND",
        default_zoom=0,
        settings_debug_key="IND_USE_SOURCE_CODE",
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("INDpresenter", currentGame.presenter())
    user_gp = result["user_gp"]
    username = request.user.username
    userObj = request.user

    returnData = {**result["base_data"]}
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    returnData.update(
        {
            "spoilerFree": False,
            "replayStep": 1,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(False)),
            "currentPlayers": presenter.getArrayOfIsCurrentPlayers(),
            "finishedGame": currentGame.gameStatus == "FINISHED",
            "preferredINDoptions": [-1, 0, 0, 1, 1, 1, 0, 0],
            "pov": -99,
            "preMoves": "",
            "sideData": "",
            "historyOnly": True,  # Flag to indicate history-only mode
        }
    )

    if not result["is_authenticated"]:
        return render(request, "IND/showINDgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -9

    preferredINDoptions = json.loads(result["user_profile"].preferredINDoptions) if result["user_profile"].preferredINDoptions != "" else [-1, 0, 0, 1, 1, 1, 0, 0]
    if len(preferredINDoptions) < 7:
        preferredINDoptions.extend([0] * (7 - len(preferredINDoptions)))
        preferredINDoptions[6] = 0
    if len(preferredINDoptions) < 8:
        preferredINDoptions.append(0)
    if preferredINDoptions[4] == 0:
            preferredINDoptions[4] = 1
    returnData["preferredINDoptions"] = preferredINDoptions

    if not result["is_involved"]:
        return render(request, "IND/showINDgame.html", returnData)

    returnData.update(result["involved_data"])

    pov = result["pov"]

    notes = ""
    if pov >= 0 and user_gp:
        notes = user_gp.notes
    returnData["notes"] = notes

    if pov < 0:
        returnData["myZoomLevel"] = 100

    returnData.update(
        {
            "isHost": currentGame.host == userObj,
            "preMoves": presenter.getCompressedPreMoveArr(username),
            "sideData": presenter.getAllPreMoveDataCompressed(),
        }
    )

    return render(request, "IND/showINDgame.html", returnData)


@login_required()
def processINDturn(request):
    return process_game_with_mutex(request, _processINDturn, mutex_prefix="processTurn_")


@login_required()
def _processINDturn(request):
    # processing a turn must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]
    latest_update = str(jsonData.get("latestUpdate", 0))

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="IND")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("INDpresenter", currentGame.presenter())

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if jsonData["action"] == "save":
        # Check if old version is older than DB version, and if so, return
        if str(latest_update) != str(currentGame.latestUpdate):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: IND save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": "12345"}, safe=False)

        # If saving into >= operations, delete all pre-moves
        if jsonData["phase"] >= 7 or currentGame.phase >= 7 and jsonData["phase"] < 7:
            presenter.clearAllPreMoveData()

        currentGame.gameData = jsonData["data"]
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        actor_name = validated_actor_name(request, jsonData.get("checkName") or jsonData.get("BKSN"), currentGame)
        SF_updateFlexiTime(
            currentGame,
            currentGame.latestUpdate,
            int(time.time()) * 1000,
            actor_name,
            currentGame.kickoutDuration,
        )
        oldVer = currentGame.latestUpdate
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        nextPlayer = jsonData.get("nextPlayer", [])
        presenter.setCurrentPlayersFromArrInTurnOrder(nextPlayer, acting_username=actor_name, old_latest_update=oldVer, current_player_seats=jsonData.get("nextPlayerSeats"))

        # SAVE BEFORE NOTIFICATIONS
        currentGame.save()

        if jsonData["status"] == "FINISHED":
            presenter.endGame(
                request,
                jsonData["winner"],
                jsonData["finalPositions"],
                (jsonData.get("tournamentData") if jsonData.get("tournamentData") else []),
                jsonData["gameID"],
                winnerSeat=jsonData.get("winnerSeat"),
            )

        # Only notify if game still running
        else:
            # Send Notifications
            loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            if len(nextPlayer) > 0 and nextPlayer[0] != "IndBot" and jsonData["status"] != "FINISHED" and 102 not in loadedStartingOptions:
                playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
                if request.user.username in playerListToNotify:
                    playerListToNotify.remove(request.user.username)
                # Also remove the player if it is R&D phase and they have a pre move
                if len(playerListToNotify) > 0 and jsonData["phase"] == 6 and presenter.doesPlayerHavePreMove(playerListToNotify[0]):
                    playerListToNotify.remove(playerListToNotify[0])
                if len(playerListToNotify) > 0:
                    presenter.sendYourTurnNotification(
                        "IND",
                        playerListToNotify,
                        currentGame.id,
                        presenter.getGameName(),
                        currentGame,
                        oldVer,
                    )

        ################ REWIND EVERY SAVE #######################

        if jsonData["saveRewind"]:
            currentRewindData = []
            # Need this as intially it is totally empty
            if currentGame.rewindData != "":
                currentRewindData = json.loads(currentGame.rewindData)

            # If tempData isn't already onthe end, AND isn't the same as currentGameData then add it on, and wipe the temp storage
            if len(currentGame.rewindTempData) > 0:
                if len(currentRewindData) == 0 or (currentRewindData[-1] != currentGame.rewindTempData and jsonData["data"] != currentGame.rewindTempData):
                    # add to RWdata and RWdata[]
                    currentRewindData.append(currentGame.rewindTempData)
                currentGame.rewindTempData = ""

            # If no rewind data, then start it with this data
            if not currentRewindData:
                currentRewindData.append(jsonData["data"])
            else:
                # else check last one isn't same as current, and if not then add
                if currentRewindData[-1] != jsonData["data"]:
                    currentRewindData.append(jsonData["data"])
                    # Limit to 20 rewind points by removing oldest
                    while len(currentRewindData) > 20:
                        currentRewindData.pop(0)

            currentGame.rewindData = json.dumps(currentRewindData)

        ################ END REWIND EVERY SAVE #######################

        presenter.clearKickoutVotes()

        currentGame.save()

        # time.sleep(10)

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "sideData": presenter.getAllPreMoveDataCompressed(),
        }

        return JsonResponse(response_data, safe=False)

    # END SAVE / CREATE

    elif jsonData["action"] == "resign":
        # Always do this
        _missingPlayer = User.objects.get(username=request.user.username)
        _missingPlayer_gp = currentGame.players.filter(player=_missingPlayer).first()
        if _missingPlayer_gp:
            _missingPlayer_gp.is_missing = True
            _missingPlayer_gp.save()
        presenter.checkForHostChange(_missingPlayer)

        # newVer = (int(currentGame.latestUpdate) % 1000) + 1
        # currentGame.latestUpdate = str((int(time.time())*1000) + newVer)
        # currentGame.save()
        currentGame.save()
        # Response not used
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                # "secondsToNextKickout": currentGame.getSecondsToNextKickout(),
                # "nextPlayer": presenter.getArrayOfIsCurrentPlayers(),
            },
            safe=False,
        )

    elif jsonData["action"] == "loadRewind":
        if str(latest_update) != str(currentGame.latestUpdate):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: IND loadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": "12345"}, safe=False)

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

        # Just set a default value
        loadData = currentGame.gameData

        if len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()

        while loadData == currentGame.gameData and len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()
        currentGame.gameData = loadData

        currentGame.rewindTempData = loadData
        currentGame.rewindData = json.dumps(currentRewindDataArray)

        # currentGame.actionRewindAlterConsent()

        presenter.clearKickoutVotes()

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        # rewindHostPossible = currentGame.getRewindHostPossible()

        currentGame.save()

        return JsonResponse(
            {
                "gameData": loadData,
                # "rewindHostPossible": rewindHostPossible,
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
            },
            safe=False,
        )
    # ENd LOAD REWIND

    elif jsonData["action"] == "updateDataFromLoadRewind":
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        nextPlayer = jsonData.get("nextPlayer", [])
        presenter.setCurrentPlayersFromArrInTurnOrder(nextPlayer, current_player_seats=jsonData.get("nextPlayerSeats"))
        currentGame.gameData = jsonData["gameData"]

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()

        # Send Notifications
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        if len(nextPlayer) > 0 and nextPlayer[0] != "IndBot" and 102 not in loadedStartingOptions:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "IND",
                    playerListToNotify,
                    currentGame.id,
                    presenter.getGameName(),
                    currentGame,
                    currentGame.latestUpdate,
                )

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    elif jsonData["action"] == "kickout":
        if str(latest_update) != str(currentGame.latestUpdate):  # and not jsonData["ignoreSync"]:
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: IND kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": "12345"}, safe=False)

        # Resolve the target from the stable seat index; the name is only a
        # fallback for a stale tab.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if target_gp.player == request.user or (voter_gp and target_gp.pk == voter_gp.pk):
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)

        # Voting layer: 3p+ games need a majority vote to kick, unless the
        # requester's own vote for this target is more than 2 days old.
        # If the vote is only recorded, return straight away without kicking.
        kickout_vote_result = presenter.processKickoutVote(voter, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

        _missingPlayer = target_gp.player
        target_gp.is_missing = True
        target_gp.is_kicked = True
        target_gp.save()
        presenter.checkForHostChange(_missingPlayer)

        # Clears data and saves record - DONT DELETE FAC MOVES
        # currentGame.clearAllMoveData()

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                # "nextPlayer": jsonData["nextPlayer"],
            },
            safe=False,
        )

    ################### PRE TURN
    elif jsonData["action"] == "preTurn":
        # Check if old version is older than DB version, and if so, return
        if latest_update != str(currentGame.latestUpdate):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: IND preTurn - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # decompress the move data array
        # moveDataArray = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(jsonData["data"]))).decode("utf-8"))
        moveDataArray = jsonData["data"]

        # First, check for deletion
        if len(moveDataArray) == 0:
            presenter.insertPlayerPreMoveData(request.user.username, jsonData["prePhase"], moveDataArray)
        else:
            # If turns don't match, replace with no data
            if moveDataArray[0] != currentGame.turn:
                moveDataArray = []

            # add / replace the current phase move data. # recompress and save.
            presenter.insertPlayerPreMoveData(request.user.username, jsonData["prePhase"], moveDataArray)

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "data": presenter.getCompressedPreMoveArr(request.user.username),
        }

        return JsonResponse(response_data, safe=False)

    ################### END PRE TURN

    return HttpResponse(status=204)  # No Content


@login_required
def INDdata(request, dataType):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="IND")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("INDpresenter", currentGame.presenter())

    if dataType in (1, 3) and currentGame.gameStatus == "FINISHED" and request.user.is_authenticated:
        user_gp = currentGame.players.filter(player=request.user).first()
        if user_gp and user_gp.is_pending_finish:
            user_gp.is_pending_finish = False
            user_gp.save()

    if dataType == 1:
        returnData = {
            "gameData": currentGame.gameData,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "finishedGame": currentGame.gameStatus == "FINISHED",
            "latestUpdate": currentGame.latestUpdate,
            "preMoves": presenter.getCompressedPreMoveArr(request.user.username),
        }
        # Send game data
        return JsonResponse(returnData)
    elif dataType == 2:
        # Remove user from notifications
        user_gp = currentGame.players.filter(player=request.user).first()
        if user_gp:
            user_gp.has_chat_notification = False
            user_gp.save()
        return JsonResponse(
            {
                "chatData": currentGame.chatData
                # }, safe=False)
            },
            safe=True,
        )
    # Check for update comparison, and update or do nothing
    if dataType == 3:
        kickoutData = {
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "KickoutFlexiDataArray": [
                [gp.player.username, gp.flexiSecondsUsed]
                for gp in currentGame.players.select_related("player")
                if gp.player and gp.flexiSecondsUsed
            ],
        }
        gameUpdate = int(jsonData["latestUpdate"])
        latestUpdate = int(currentGame.latestUpdate)
        if gameUpdate == latestUpdate:
            return JsonResponse({"latest": True, **kickoutData}, safe=False)
        # Else Send game data
        return JsonResponse(
            {
                "latest": False,
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "gameData": currentGame.gameData,
                **kickoutData,
                "latestUpdate": currentGame.latestUpdate,
                "preMoves": presenter.getCompressedPreMoveArr(request.user.username),
            }
        )

    return HttpResponse(status=204)  # No Content


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "IND")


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
            currentGame = Game.objects.get(id=game_id, gameCode="IND")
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
        currentGame.save()

        # Now add notifications to everyone except request.user
        currentGame.players.exclude(player=request.user).update(has_chat_notification=True)

        return JsonResponse({"chatData": compressedChatData})

    return HttpResponse(status=204)  # No Content


@login_required()
def saveNotes(request):
    return shared_save_notes(request, "IND")


@login_required
def saveZoom(request):
    return shared_save_zoom(request, "IND")


@login_required
def forkINDgame(request):
    if request.method != "POST":
        return JsonResponse({"error": "Wrong request."}, status=400)

    jsonData = json.loads(request.body)

    try:
        source_game = Game.objects.get(id=jsonData["gameID"], gameCode="IND")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    if source_game.gameStatus == "FINISHED":
        return JsonResponse({"error": "Cannot fork a finished game."}, status=400)

    # Clone the currentGame object
    # newGame = copy.deepcopy(currentGame)
    # newGame.pk = None  # Set id to None to create a new object
    # newGame.original_id = None  # Clear original_id for the fork
    # Modify the fields you want to change
    # newGame.gameName = currentGame.gameName + " (fork)"
    # newGame.save()

    old_presenter = cast("INDpresenter", source_game.presenter())

    original_players = list(source_game.players.all())

    newGame = source_game
    newGame.pk = None
    # newGame.id = None
    newGame.gameName = f"{old_presenter.getGameName()} (fork)"
    newGame.gameStatus = "ACTIVE"
    # New game, so restart the kickout timer rather than inheriting the source game's LU
    newGame.latestUpdate = str(int(time.time()) * 1000)
    newGame.save()  # This creates the new record and assigns a new ID

    # Copy GamePlayer relationships
    # all_game_players = currentGame.players.all()
    for gp in original_players:
        GamePlayer.objects.create(
            game=newGame,
            player=gp.player,
            seat_order=gp.seat_order,
            is_missing=gp.is_missing,
            is_kicked=gp.is_kicked,
            is_current=gp.is_current,
            has_chat_notification=gp.has_chat_notification,
            winner=gp.winner,
            notes=gp.notes,
        )

    # Add all current players to invited players
    # for gp in all_game_players:
    #    if gp.player and gp.player.username != request.user.username:
    #        newGame.invitedPlayers.add(gp.player)

    # Remove all but current player from GamePlayer
    # newGame.players.exclude(player=request.user).delete()

    # Save the newGame object
    newGame.save()

    return JsonResponse({"response": "ok", "newID": newGame.id})


@login_required()
def createINDspinoff(request):
    if request.method != "POST":
        return JsonResponse({"error": "Wrong request."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "copyGame":
        try:
            currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="IND")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None

        NgameName = "[Copy] - " + currentGame.gameName
        NgameStatus = "ACTIVE"
        NstartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions != "" else []
        if len(NstartingOptions) == 0 or NstartingOptions[0] != 102:
            NstartingOptions = [102, *NstartingOptions]
        NstartingOptions = json.dumps(NstartingOptions)
        NplayerOrderSeed = currentGame.playerOrderSeed
        NmaxPlayers = currentGame.maxPlayers
        Nturn = jsonData["turn"]
        Nphase = jsonData["phase"]
        NkickoutDuration = currentGame.kickoutDuration
        NgamePace = currentGame.gamePace
        Ncreator = request.user
        Nhost = request.user
        NgameData = jsonData["data"]
        NstatsExcludedGame = True
        # For some reason jsonData["latestUpdate"] didn't come through one time. Use this as a fallback so it doesn't fail
        Ncreated = jsonData["latestUpdate"] if jsonData["latestUpdate"] else int(time.time() * 1000)
        NlatestUpdate = jsonData["latestUpdate"] if jsonData["latestUpdate"] else int(time.time() * 1000)
        NstartingMap = currentGame.startingMap
        NzoomLevels = currentGame.zoomLevels

        newGame = Game(
            gameCode="IND",
            gameName=NgameName,
            gameStatus=NgameStatus,
            startingOptions=NstartingOptions,
            startingMap=NstartingMap,
            playerOrderSeed=NplayerOrderSeed,
            maxPlayers=NmaxPlayers,
            turn=Nturn,
            phase=Nphase,
            kickoutDuration=NkickoutDuration,
            gamePace=NgamePace,
            creator=Ncreator,
            host=Nhost,
            gameData=NgameData,
            statsExcludedGame=NstatsExcludedGame,
            created=Ncreated,
            latestUpdate=NlatestUpdate,
            zoomLevels=NzoomLevels,
        )

        newGame.save()

        from Lobby.models import GamePlayer

        GamePlayer.objects.create(game=newGame, player=request.user, seat_order=0, is_current=True)
        GamePlayer.objects.create(game=newGame, player=User.objects.get(username="SHADOW"), seat_order=1)
        if NmaxPlayers >= 3:
            GamePlayer.objects.create(game=newGame, player=User.objects.get(username="SHADOW_2"), seat_order=2)
        if NmaxPlayers >= 4:
            GamePlayer.objects.create(game=newGame, player=User.objects.get(username="SHADOW_3"), seat_order=3)
        if NmaxPlayers >= 5:
            GamePlayer.objects.create(game=newGame, player=User.objects.get(username="SHADOW_4"), seat_order=4)

        newGame.latestUpdate = str(int(time.time()) * 1000)

        rewindDataArray = []
        rewindDataArray.append(NgameData)
        newGame.rewindData = json.dumps(rewindDataArray)

        newGame.save()

        return JsonResponse({"response": "ok", "newID": newGame.id})

    return JsonResponse({"error": "Wrong request."}, status=400)


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")


@login_required
def INDstats(request):
    with open("./IND/INDstats/IND_stats.json") as f:
        data = json.load(f)

    return render(
        request,
        "IND/INDstats.html",
        {
            "timeString": data["time_string"],
            "all_data": data["player_counts"],
        },
    )


@login_required
def INDstatGames(request):
    # Post is required
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    # Get the game ids
    gameIDs = json.loads(request.POST["game_ids"])

    total_games_count = len(gameIDs)
    unique_gameIDs = list(set(gameIDs))

    unique_gameIDs.reverse()

    # Pagination settings
    page = request.POST.get("page", 1)  # Get the current page number from the request
    items_per_page = 20  # Number of games to display per page

    # Get the total count of games BEFORE slicing gameIDs
    total_games_count_unique = len(unique_gameIDs)

    # Initialize paginator and related variables outside the try block
    paginator = Paginator(unique_gameIDs, items_per_page)
    gameIDs_page = []
    num_pages = 1  # Default to 1 page if there are no games

    # Slice gameIDs for the current page
    try:
        gameIDs_page = paginator.page(page).object_list  # Get the gameIDs for the current page
        num_pages = paginator.num_pages
    except PageNotAnInteger:
        # If page is not an integer, deliver first page.
        gameIDs_page = paginator.page(1).object_list
        page = 1
        num_pages = paginator.num_pages
    except EmptyPage:
        # If page is out of range (e.g. 9999), deliver last page of results.
        gameIDs_page = paginator.page(paginator.num_pages).object_list
        page = paginator.num_pages

    # Filter the games for the current page ONLY
    finishedGames = (
        Game.objects.filter(id__in=gameIDs_page, gameCode="IND")
        .order_by("-latestUpdate")
        .select_related("creator__profile", "creator")
        .prefetch_related(
            "players__player",
            "invitedPlayers",
        )
    )

    # Serialize ONLY the games for the current page
    finishedGamesListJson = [SF_fastSerializeGame(game, request.user) for game in finishedGames]

    return render(
        request,
        "IND/INDstatGames.html",
        {
            "finishedGamesList": finishedGamesListJson,
            "page": int(page),
            "num_pages": num_pages,
            "total_games_count_unique": total_games_count_unique,  # Pass the total count to the template
            "total_games_count": total_games_count,
            "game_ids_json": request.POST["game_ids"],  # Pass the game_ids back to the template
        },
    )
