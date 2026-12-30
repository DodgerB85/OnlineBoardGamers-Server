import base64
import contextlib
import gzip
import json
import time
from typing import TYPE_CHECKING, cast

from django.contrib.auth.decorators import login_required
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils.translation import gettext

from Lobby.gameViewHelpers import (
    build_show_game_data,
    process_game_with_mutex,
    shared_bug_entry,
    shared_save_notes,
    shared_save_zoom,
)
from Lobby.models import Game, User
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, is_super_user, latest_update_ok, resolve_kickout_voter, validated_actor_name
from Lobby.sharedFunctions.sharedFunctions import (
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress

if TYPE_CHECKING:
    from Lobby.presenters import KFWpresenter


def index(request):
    return HttpResponse("Hello, world. You're at KFW", headers={"X-Robots-Tag": "noindex"})


def KFWhelp(request):
    return render(request, "KFW/KFWhelp.html")


@login_required
def createKFWgame(request):
    # Creating a game must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    from KFW.common import create_kfw_game

    return create_kfw_game(request)


def showKFWgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "KFW",
        default_zoom=0,
        settings_debug_key="KFW_USE_SOURCE_CODE",
        clear_chat_notification=False,
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("KFWpresenter", currentGame.presenter())
    all_players = result["all_players"]
    username = request.user.username

    gameData1 = presenter.getGameData1Compressed(username) if request.user.is_authenticated else presenter.getGameData1Compressed("")

    returnData = {**result["base_data"]}
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "gameData1": gameData1,
            "gameData3": presenter.getGameData3compressed(),
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(False)),
            "currentPlayers": presenter.getCurrentPlayers(),
            "finishedGame": currentGame.gameStatus == "FINISHED",
            "preferredKFWoptions": [-1],
            "pov": -99,
            "move": "",
            "turn": currentGame.turn,
        }
    )

    if not result["is_authenticated"]:
        return render(request, "KFW/showKFWgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -9

    # Spoiler-free replay links are spectators: never load the viewer's move,
    # hidden hand or server secret data.
    if spoilerFree:
        returnData["pov"] = -99
        returnData["move"] = ""
        returnData["gameData1"] = ""
        returnData["gameData3"] = ""
        return render(request, "KFW/showKFWgame.html", returnData)

    # KFW uses presenter.removeChatNotification instead of direct save
    # Re-check for kicked players (KFW excludes kicked from involvement)
    user_id = request.user.id
    kicked_player_ids = {gp.player.id for gp in result["all_players"] if gp.player and gp.is_kicked}
    # Override: also check all players (including kicked) for chat notify
    all_gps_including_kicked = list(currentGame.players.select_related("player").all())
    chat_notify_ids = {gp.player.id for gp in all_gps_including_kicked if gp.player and gp.has_chat_notification}
    if user_id in chat_notify_ids:
        returnData["chatNotification"] = True
        presenter.removeChatNotification(request.user)

    is_kicked = user_id in kicked_player_ids
    is_involved = result["is_involved"] and not is_kicked

    if not is_involved:
        return render(request, "KFW/showKFWgame.html", returnData)

    returnData.update(result["involved_data"])

    # Game admins get pov=0 instead of -1
    pov = result["pov"]
    if is_game_admin(request.user):
        pov = 0
        returnData["pov"] = pov
        with contextlib.suppress(json.JSONDecodeError, IndexError, TypeError):
            returnData["myZoomLevel"] = json.loads(currentGame.zoomLevels)[pov]

    returnData["move"] = presenter.getMoveData(username)

    preferredKFWoptions = json.loads(result["user_profile"].preferredKFWoptions) if result["user_profile"].preferredKFWoptions != "" else [-1]
    returnData["preferredKFWoptions"] = preferredKFWoptions

    ### NEW GAME
    if currentGame.gameData == "":
        displayNames = ""
        if "SHADOW" in presenter.getAllPlayersOrderedySeatInArray():
            creator_gp = next(
                (gp for gp in all_players if gp.player and gp.player.id == currentGame.creator_id),
                None,
            )
            displayNames = creator_gp.notes if creator_gp else ""
            if creator_gp:
                creator_gp.notes = ""
                creator_gp.save()
            returnData["notes"] = ""

        returnData.update({"displayNames": displayNames})

    return render(request, "KFW/showKFWgame.html", returnData)


@login_required()
def processKFWturn(request):
    return process_game_with_mutex(request, _processKFWturn, mutex_prefix="processTurn_")


@login_required()
def _processKFWturn(request):
    # processing a turn must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]
    latest_update = str(jsonData.get("latestUpdate", 0))

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="KFW")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("KFWpresenter", currentGame.presenter())

    if jsonData.get("action") != "getBoatMeeplesAndSkills" and not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if jsonData["action"] == "getBoatMeeplesAndSkills":
        incomingData = presenter.decompressData(jsonData["gameData"])
        meeplesRequired = incomingData[0]
        skillsRequired = incomingData[1]
        serverDataArr = presenter.serverDataArray()
        meeple_bag = serverDataArr[0]
        skills_bag = serverDataArr[1]
        [meeplesPulled, meeple_bag] = presenter.pull_items_from_bag(meeplesRequired, meeple_bag)
        [skillsPulled, skills_bag] = presenter.pull_items_from_bag(skillsRequired, skills_bag, True)
        currentGame.serverData = json.dumps([meeple_bag, skills_bag])
        currentGame.save()
        returnData = presenter.compressData([meeplesPulled, skillsPulled])
        return JsonResponse(
            {
                "data": returnData,
                "data3": presenter.getGameData3compressed(),
            },
            safe=False,
        )

    elif jsonData["action"] == "simpleSave":
        # Check if old version is older than DB version, and if so, return
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: KFW simpleSave - gameID: {jsonData['gameID']} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        currentGame.gameData = jsonData["data"]
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        # SAVE BEFORE NOTIFICATIONS
        currentGame.save()

        response_data = {
            "completed": True,
        }

        return JsonResponse(response_data, safe=False)

    elif jsonData["action"] == "saveGame":
        # Check if old version is older than DB version, and if so, return
        if not latest_update_ok(request, latest_update, currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: KFW save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": "12345"}, safe=False)

        # Process any end of turn actions
        newInformation = presenter.processEndOfTurnActions(jsonData["data2"])

        # If moving INTO winter tiles choosing, make sure data is clear
        if jsonData["phase"] == 3 and currentGame.phase != 3:
            presenter.clearAllMoveData()

        currentGame.gameData = jsonData["data"]
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        check_name = validated_actor_name(request, jsonData.get("checkName") or jsonData.get("BKSN"), currentGame)
        SF_updateFlexiTime(
            currentGame,
            currentGame.latestUpdate,
            int(time.time()) * 1000,
            check_name,
            currentGame.kickoutDuration,
        )
        oldVer = currentGame.latestUpdate
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], acting_username=check_name, old_latest_update=oldVer, current_player_seats=jsonData.get("nextPlayerSeats"))

        # If it is boat collection phase, and there is a submitted village, then that player has no pending tiles
        if currentGame.phase == 1 or currentGame.phase == 2 and not presenter.isTrainingGame():
            if jsonData["IPM"] != "":
                if not (is_game_admin(request.user) or is_super_user(request.user)):
                    presenter.updateSingleMove(request.user.username, jsonData["IPM"])
                else:
                    presenter.updateSingleMove(jsonData["BKSN"], jsonData["IPM"])
            # If you are saving INTO village expansion, check if the phase is complete
            if jsonData["phase"] == 2:
                presenter.setCurrentPlayersFromArrInTurnOrder(presenter.getCurrentSimulPlayers())
            # If there are no players, return the simul moves to move the game on
            if len(presenter.getArrayOfIsCurrentPlayers()) == 0:
                currentGame.save()
                response_data = {
                    "latestUpdate": currentGame.latestUpdate,
                    "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                    "phaseEnded": True,
                    "gameData1": presenter.getGameData1Compressed(request.user.username),
                    "gameData3": presenter.getGameData3compressed(),
                    "newInformation": presenter.compressData(newInformation),
                }

                return JsonResponse(response_data, safe=False)

        # SAVE BEFORE NOTIFICATIONS
        currentGame.save()

        if jsonData["status"] == "FINISHED":
            presenter.endGame(
                request,
                jsonData["winner"],
                jsonData["finalPositions"],
                jsonData["gameID"],
            )

        # Only notify if game still running
        else:
            # Send Notifications
            loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            currentPlayersArr = presenter.getArrayOfIsCurrentPlayers()
            if len(currentPlayersArr) > 0 and jsonData["status"] != "FINISHED" and 102 not in loadedStartingOptions:
                playerListToNotify = [player.strip() for player in currentPlayersArr]
                if request.user.username in playerListToNotify:
                    playerListToNotify.remove(request.user.username)
                if "KfwBot" in playerListToNotify:
                    playerListToNotify.remove("KfwBot")
                if len(playerListToNotify) > 0:
                    presenter.sendYourTurnNotification(
                        "KFW",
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

            # If tempData isn't already on the end, AND isn't the same as currentGameData then add it on, and wipe the temp storage
            if len(currentGame.rewindTempData) > 0:
                if len(currentRewindData) == 0 or (currentRewindData[-1] != currentGame.rewindTempData and jsonData["data"] != currentGame.rewindTempData):
                    # add to RWdata and RWdata[]
                    currentRewindData.append(json.loads(currentGame.rewindTempData))
                currentGame.rewindTempData = ""

            # If no rewind data, then start it with this data
            if not currentRewindData:
                currentRewindData.append(
                    [
                        jsonData["data"],
                        presenter.serverDataArray(),
                        presenter.getAllHiddenDataRows(),
                    ]
                )
            else:
                # else check last one isn't same as current, and if not then add
                if currentRewindData[-1][0] != jsonData["data"]:
                    currentRewindData.append(
                        [
                            jsonData["data"],
                            presenter.serverDataArray(),
                            presenter.getAllHiddenDataRows(),
                        ]
                    )
                    # Limit to 20 rewind points by removing oldest
                    while len(currentRewindData) > 20:
                        currentRewindData.pop(0)

            currentGame.rewindData = json.dumps(currentRewindData)

        ################ END REWIND EVERY SAVE #######################

        presenter.clearKickoutVotes()

        currentGame.save()

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "gameData1": presenter.getGameData1Compressed(request.user.username),
            "gameData3": presenter.getGameData3compressed(),
            "newInformation": presenter.compressData(newInformation),
        }

        return JsonResponse(response_data, safe=False)

    # END SAVE / CREATE

    elif jsonData["action"] == "saveSimulMove":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: KFW saveSimulMove - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Don't update these in case saving during the pre-village phase
        # currentGame.turn = jsonData["turn"]
        # currentGame.phase = jsonData["phase"]

        acting_username = request.user.username
        if not (is_game_admin(request.user) or is_super_user(request.user)):
            presenter.updateSingleMove(request.user.username, jsonData["moveData"])
        else:
            acting_username = jsonData["BKSN"]
            presenter.updateSingleMove(acting_username, jsonData["moveData"])

        presenter.setCurrentPlayersFromArrInTurnOrder(presenter.getCurrentPlayers(), acting_username=acting_username, old_latest_update=currentGame.latestUpdate, )

        if is_game_admin(request.user) or is_super_user(request.user):
            SF_updateFlexiTime(
                currentGame,
                currentGame.latestUpdate,
                int(time.time()) * 1000,
                jsonData["BKSN"],
                currentGame.kickoutDuration,
            )
        else:
            SF_updateFlexiTime(
                currentGame,
                currentGame.latestUpdate,
                int(time.time()) * 1000,
                request.user.username,
                currentGame.kickoutDuration,
            )

        response = presenter.getJsonMoveResponse()
        response.append({"GameDataBoo": False})
        # If saving from a pre-phase, return the game data as well
        if jsonData["phase"] == 12:
            response[-1]["GameDataBoo"] = True  # Corrected line
            response.append({"GameData": currentGame.gameData})

        presenter.clearKickoutVotes()

        currentGame.save()
        return JsonResponse(response, safe=False)

    elif jsonData["action"] == "saveFinalScoringMove":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: KFW saveFinalScoringMove - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Process any end of turn actions
        newInformation = presenter.processEndOfTurnActions(jsonData["data2"])
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        # If you're not a super user, and it's not a practice game, then save according to your login
        acting_username = request.user.username
        if not (is_game_admin(request.user) or is_super_user(request.user)) and 102 not in json.loads(currentGame.startingOptions):
            presenter.updateSingleMove(request.user.username, jsonData["moveData"])
        else:
            # Otherwise, save according to the name sent by the game
            acting_username = jsonData["BKSN"]
            presenter.updateSingleMove(acting_username, jsonData["moveData"])

        presenter.setCurrentPlayersFromArrInTurnOrder(presenter.getCurrentPlayers(), acting_username=acting_username, old_latest_update=currentGame.latestUpdate, )

        if is_game_admin(request.user) or is_super_user(request.user):
            SF_updateFlexiTime(
                currentGame,
                currentGame.latestUpdate,
                int(time.time()) * 1000,
                jsonData["BKSN"],
                currentGame.kickoutDuration,
            )
        else:
            SF_updateFlexiTime(
                currentGame,
                currentGame.latestUpdate,
                int(time.time()) * 1000,
                request.user.username,
                currentGame.kickoutDuration,
            )

        response = presenter.getJsonMoveResponseFinalScoring()

        currentGame.save()
        return JsonResponse(response, safe=False)

    elif jsonData["action"] == "saveEndGame":
        # Check if old version is older than DB version, and if so, return
        if not latest_update_ok(request, latest_update, currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: KFW save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": "12345"}, safe=False)

        currentGame.gameData = jsonData["data"]
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        oldVer = currentGame.latestUpdate
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        # SAVE BEFORE NOTIFICATIONS
        currentGame.save()

        presenter.endGame(
            request,
            jsonData["winner"],
            jsonData["finalPositions"],
            jsonData["gameID"],
        )

        currentGame.save()

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        }

        return JsonResponse(response_data, safe=False)

    # END SAVE / CREATE

    elif jsonData["action"] == "resign":
        # Always do this
        _missingPlayer = User.objects.get(username=request.user.username)
        presenter.addMissingPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)

        currentGame.save()
        # Response not used
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
            },
            safe=False,
        )

    elif jsonData["action"] == "loadRewind":
        if not latest_update_ok(request, latest_update, currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: KFW loadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": "12345"}, safe=False)

        presenter.clearKickoutVotes()

        if len(currentGame.rewindData) == 0:
            return JsonResponse(
                {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )

        currentRewindDataArray = json.loads(currentGame.rewindData)

        if presenter.anyMoveData():
            # This saves it anyway
            presenter.clearAllMoveData()
            # add all players back into currentPlayers
            presenter.setCurrentPlayersFromArrInTurnOrder(presenter.getCurrentSimulPlayers())

            loadDataArr = json.loads(currentGame.rewindTempData) if currentGame.rewindTempData != "" else currentRewindDataArray.pop()

            ####################################
            currentGame.gameData = loadDataArr[0]
            currentGame.serverData = json.dumps(loadDataArr[1])
            presenter.restoreHiddenDataRows(loadDataArr[2])
            ####################################

            newVer = (int(currentGame.latestUpdate) % 1000) + 1
            currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
            currentGame.save()

            gameData1 = presenter.getGameData1Compressed(request.user.username)
            gameData3 = presenter.getGameData3compressed()

            return JsonResponse(
                {
                    "gameData": loadDataArr[0],
                    "gameData1": gameData1,
                    "gameData3": gameData3,
                    "latestUpdate": currentGame.latestUpdate,
                    "missingPlayers": presenter.getMissingPlayersNamesArray(),
                },
                safe=False,
            )

        if len(currentRewindDataArray) == 0:
            return JsonResponse(
                {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )

        loadDataArr = []
        if len(currentRewindDataArray) > 0:
            loadDataArr = currentRewindDataArray.pop()

        while len(loadDataArr) > 0 and loadDataArr[0] == currentGame.gameData and len(currentRewindDataArray) > 0:
            loadDataArr = currentRewindDataArray.pop()

        currentGame.gameData = loadDataArr[0]

        currentGame.serverData = json.dumps(loadDataArr[1])
        presenter.restoreHiddenDataRows(loadDataArr[2])

        currentGame.rewindTempData = json.dumps(loadDataArr)
        currentGame.rewindData = json.dumps(currentRewindDataArray)

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        # Delete move data
        presenter.clearAllMoveData()

        currentGame.save()

        gameData1 = presenter.getGameData1Compressed(request.user.username)
        gameData3 = presenter.getGameData3compressed()

        return JsonResponse(
            {
                "gameData": loadDataArr[0],
                "gameData1": gameData1,
                "gameData3": gameData3,
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
            },
            safe=False,
        )
    # End LOAD REWIND

    elif jsonData["action"] == "updateDataFromLoadRewind":
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], current_player_seats=jsonData.get("nextPlayerSeats"))
        currentGame.gameData = jsonData["gameData"]

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()

        # Send Notifications
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        if jsonData["nextPlayer"] != "" and 102 not in loadedStartingOptions:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if "KfwBot" in playerListToNotify:
                playerListToNotify.remove("KfwBot")
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "KFW",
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
        if not latest_update_ok(request, latest_update, currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: KFW kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": "12345"}, safe=False)

        # Only the player who is actually on turn can be kicked, and only once
        # the server says the flexi time is used up. A kickout panel left open
        # on a client outlives the move that reset the clock. The seat index is
        # the stable identity; the name is only a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        target_on_turn = target_gp.is_current and not target_gp.is_missing and not target_gp.is_kicked
        # A legacy row can be current while already kicked; allow that so the
        # kickout can repair the game instead of refusing forever.
        legacy_kicked_current = target_gp.is_current and target_gp.is_kicked
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if target_gp.player == request.user or (voter_gp and target_gp.pk == voter_gp.pk) or not (target_on_turn or legacy_kicked_current) or presenter.kickoutRequired() != 2:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)

        # Voting layer: 3p+ games need a majority vote to kick, unless the
        # requester's own vote for this target is more than 2 days old.
        # If the vote is only recorded, return straight away without kicking.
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
        presenter.clearAllMoveData()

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

    elif jsonData["action"] == "adminDataInspection":
        if not is_game_admin(request.user):
            return JsonResponse({"error": gettext("Permissions missing")}, status=403)
        # data1
        returnData1 = [] if currentGame.gameStatus == "FINISHED" else [row[1:] for row in presenter.getAllHiddenDataRows()]
        gameData1 = presenter.compressData(returnData1)
        # data3
        serverDataArr = presenter.serverDataArray()
        meepleArr = serverDataArr[0]
        skillsArr = serverDataArr[1]
        gameData3 = presenter.compressData([meepleArr, skillsArr])
        return JsonResponse(
            {
                "gameData1": gameData1,
                "gameData3": gameData3,
            },
            safe=False,
        )

    return HttpResponse(status=204)  # No Content


def KFWdata(request, dataType=1):
    if not request.user.is_authenticated:
        # User is not logged in, redirect to login page
        return redirect(reverse("myLogin"))

    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="KFW")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("KFWpresenter", currentGame.presenter())

    if dataType in (1, 3) and currentGame.gameStatus == "FINISHED" and request.user.is_authenticated:
        user_gp = currentGame.players.filter(player=request.user).first()
        if user_gp and user_gp.is_pending_finish:
            user_gp.is_pending_finish = False
            user_gp.save()

    if dataType == 1:
        gameData1 = presenter.getGameData1Compressed(request.user.username) if request.user.is_authenticated else presenter.getGameData1Compressed("")
        gameData3 = presenter.getGameData3compressed()
        returnData = {
            "gameData": currentGame.gameData,
            "gameData1": gameData1,
            "gameData3": gameData3,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "finishedGame": currentGame.gameStatus == "FINISHED",
            "latestUpdate": currentGame.latestUpdate,
            "move": presenter.getMoveData(request.user.username),
        }
        # Send game data
        return JsonResponse(returnData)
    elif dataType == 2:
        # Remove user from notifications
        presenter.removeChatNotification(request.user)
        currentGame.save()
        return JsonResponse(
            {"chatData": currentGame.chatData},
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
        gameData1 = presenter.getGameData1Compressed(request.user.username) if request.user.is_authenticated else presenter.getGameData1Compressed("")
        gameData3 = presenter.getGameData3compressed()
        return JsonResponse(
            {
                "latest": False,
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "gameData": currentGame.gameData,
                "gameData1": gameData1,
                "gameData3": gameData3,
                **kickoutData,
                "latestUpdate": currentGame.latestUpdate,
                "move": presenter.getMoveData(request.user.username),
            }
        )

    return HttpResponse(status=204)  # No Content


@login_required()
def bugEntry(request):
    return shared_bug_entry(
        request,
        "KFW",
        extra_info_fn=lambda g: "Options: " + g.startingOptions + " ServerData: " + g.serverData + " Players: " + str([(gp.seat_order, gp.is_current, bool(gp.currentMoveData), gp.moveDataJSON is not None) for gp in g.players.all()]),
    )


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
            currentGame = Game.objects.get(id=game_id, gameCode="KFW")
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

        # Now add notifications to everyone except request.user
        currentGame.players.exclude(player__username=request.user.username).exclude(is_kicked=True).update(has_chat_notification=True)
        currentGame.save()

        return JsonResponse({"chatData": compressedChatData})

    return HttpResponse(status=204)  # No Content


@login_required()
def saveNotes(request):
    return shared_save_notes(request, "KFW")


@login_required
def saveZoom(request):
    return shared_save_zoom(request, "KFW")
