# import lzstring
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
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, is_super_user, latest_update_ok, resolve_kickout_voter, validated_actor_name
from Lobby.sharedFunctions.sharedFunctions import (
    SF_fastSerializeGame,
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)

from . import AQYconstants as rfAQY
from .common import create_aqy_game
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress

if TYPE_CHECKING:
    from Lobby.presenters import AQYpresenter

AQY_DB_LOCK_NAME = "lockAQYgame_"


def index(request):
    return HttpResponse("Hello, world. You're at AQY", headers={"X-Robots-Tag": "noindex"})


def AQYhelp(request):
    return render(request, "AQY/AQYhelp.html")


@login_required
def createAQYgame(request):
    return create_aqy_game(request)


def showAQYgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "AQY",
        default_zoom=16,
        settings_debug_key="AQY_USE_SOURCE_CODE",
        clear_chat_notification=False,
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("AQYpresenter", currentGame.presenter())
    user_gp = result["user_gp"]
    username = request.user.username

    returnData = {**result["base_data"]}
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(False)),
            "currentPlayers": presenter.getArrayOfIsCurrentPlayers(),
            "preferredAQYoptions": [-1, 1, 0, 0, 1, 1, 0, 0],
        }
    )

    if not result["is_authenticated"]:
        return render(request, "AQY/showAQYgame.html", returnData)

    returnData.update(result["auth_data"])

    # AQY uses presenter.removeChatNotification + currentGame.save()
    # Also check all players including kicked for chat notifications
    all_gps_including_kicked = list(currentGame.players.select_related("player").all())
    chat_notify_ids_all = {gp.player.id for gp in all_gps_including_kicked if gp.player and gp.has_chat_notification}
    if request.user.id in chat_notify_ids_all:
        returnData["chatNotification"] = True
        presenter.removeChatNotification(request.user)
        currentGame.save()

    preferredAQYoptions = json.loads(result["user_profile"].preferredAQYoptions) if result["user_profile"].preferredAQYoptions != "" else [-1, 1, 0, 0, 1, 1, 0, 0]
    if len(preferredAQYoptions) < 8:
        preferredAQYoptions.append(0)
    returnData["preferredAQYoptions"] = preferredAQYoptions

    if not result["is_involved"]:
        return render(request, "AQY/showAQYgame.html", returnData)

    returnData.update(result["involved_data"])
    returnData.update(
        {
            "move": presenter.getMoveData(username),
            "trade": currentGame.playerTradeData,
        }
    )

    ## pre move
    if currentGame.phase in [
        rfAQY.PHASE_COUNTRYSIDE_BUILDING,
        rfAQY.PHASE_STORE_GOODS,
        rfAQY.PHASE_HARVEST,
        rfAQY.PHASE_EXPLORE,
        rfAQY.PHASE_FAMINE,
        rfAQY.PHASE_POLLUTION,
    ] and presenter.getMoveDataTime(username) == "PRE_MOVE":
        returnData["preMove"] = presenter.getMoveData(username)

    ### NEW GAME
    if currentGame.gameData == "":
        displayNames = ""
        if "SHADOW" in presenter.getAllPlayersOrderedySeatInArray():
            displayNames = user_gp.notes if user_gp else ""
            if user_gp:
                user_gp.notes = ""
                user_gp.save()
            returnData["notes"] = ""
        if currentGame.startingMap != "":
            returnData["startingMap"] = json.loads(currentGame.startingMap)

        returnData["displayNames"] = displayNames

    return render(request, "AQY/showAQYgame.html", returnData)


@login_required()
def processAQYturn(request):
    return process_game_with_mutex(request, _processAQYturn, mutex_prefix="processTurn_")


@login_required()
def _processAQYturn(request):
    # processing a turn must be via POST

    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]
    latest_update = str(jsonData.get("latestUpdate", 0))

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="AQY")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("AQYpresenter", currentGame.presenter())

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if jsonData["action"] == "save":
        # Check if old version is older than DB version, and if so, return
        if not latest_update_ok(request, latest_update, currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: Aqy save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        if "mapTiles" in jsonData:
            currentGame.startingMap = json.dumps(jsonData["mapTiles"])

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

        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], acting_username=actor_name, old_latest_update=oldVer, current_player_seats=jsonData.get("nextPlayerSeats"))
        currentGame.playerTradeData = ""

        if currentGame.phase == rfAQY.PHASE_ALL_RISE or currentGame.phase == rfAQY.PHASE_CITY_BUILDING:
            presenter.deleteAllPreMoves()

        if jsonData["deleteMoves"]:
            presenter.clearAllMoveData()

        # SAVE BEFORE NOTIFICATIONS
        currentGame.save()

        # CHECK FOR PRE-MOVE
        preTurnDataCompressed = ""

        moveDataTime = presenter.getMoveDataTime(jsonData["nextPlayer"][0])
        if moveDataTime == "PRE_MOVE":
            moveData = presenter.getMoveData(jsonData["nextPlayer"][0])
            # decompress the move data
            preTurnArray = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(moveData))).decode("utf-8"))
            preTurnIndex = next(
                (index for index, entry in enumerate(preTurnArray) if entry.get("phase") == jsonData["phase"] + rfAQY.PRE_PHASE_OFFSET),
                None,
            )
            if preTurnIndex is not None:
                preTurnData = preTurnArray[preTurnIndex]
                preTurnDataCompressed = base64.b64encode(gzip.compress(json.dumps(preTurnData).encode("utf-8"))).decode("utf-8")

        if jsonData["status"] == "FINISHED":
            presenter.endGame(
                request,
                jsonData["winner"],
                jsonData["finalPositions"],
                jsonData["gameID"],
            )

        # Only notify if no pre-move found
        elif preTurnDataCompressed == "":
            # Send Notifications
            loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            if len(jsonData["nextPlayer"]) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
                playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
                if request.user.username in playerListToNotify:
                    playerListToNotify.remove(request.user.username)
                if "AqyBot" in playerListToNotify:
                    playerListToNotify.remove("AqyBot")
                if len(playerListToNotify) > 0:
                    presenter.sendYourTurnNotification(
                        "AQY",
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
        }

        if preTurnDataCompressed != "":
            response_data.update({"preMove": preTurnDataCompressed})

        return JsonResponse(response_data, safe=False)

    # END SAVE / CREATE

    elif jsonData["action"] == "sendNotification":
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], current_player_seats=jsonData.get("nextPlayerSeats"))
        currentGame.playerTradeData = ""

        # Delete pre moves for current player
        presenter.updateSingleMove(jsonData["nextPlayer"][0], "", True)

        if currentGame.phase == rfAQY.PHASE_ALL_RISE or currentGame.phase == rfAQY.PHASE_CITY_BUILDING:
            presenter.deleteAllPreMoves()

        # SAVE BEFORE NOTIFICATIONS
        currentGame.save()
        # Send Notifications
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        if len(jsonData["nextPlayer"]) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if "AqyBot" in playerListToNotify:
                playerListToNotify.remove("AqyBot")
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "AQY",
                    playerListToNotify,
                    currentGame.id,
                    presenter.getGameName(),
                    currentGame,
                    currentGame.latestUpdate,
                )

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        }

        return JsonResponse(response_data, safe=False)

    ################### PRE TURN
    elif jsonData["action"] == "preTurn":
        # Check if old version is older than DB version, and if so, return
        if not latest_update_ok(request, latest_update, currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy preTurn - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # decompress the move data array
        moveDataArray = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(jsonData["data"]))).decode("utf-8"))
        # add / replace the current phase move data. # recompress and save.
        presenter.updatePreMove(request.user.username, jsonData["prePhase"], moveDataArray)

        currentGame.save()

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "data": presenter.getMoveData(request.user.username),
        }

        return JsonResponse(response_data, safe=False)

    ################### END PRE TURN

    elif jsonData["action"] == "proposeTrade":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy proposeTrade - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        opponentsPlayerIndex = jsonData["selectedOpponent"]
        yourResources = jsonData["yourResources"]
        opponentsResources = jsonData["opponentsResources"]
        yourPromise = jsonData["yourPromise"]
        opponentsPromise = jsonData["opponentsPromise"]
        BKSN = jsonData["BKSN"]
        moveData = jsonData["moveData"]

        allPlayersOrderedySeat = presenter.getAllPlayersOrderedySeatInArray(False)

        yourPlayerIndex = allPlayersOrderedySeat.index(BKSN)

        # You are at least both on the same version of city building initial start.
        # So first check the opponent has not ended their turn (or you, which is impossible)
        if presenter.hasMoveEndData(BKSN) or presenter.hasMoveEndData(presenter.getAllPlayersOrderedySeatInArray()[opponentsPlayerIndex]) or presenter.hasMoveEndData(presenter.getAllPlayersOrderedySeatInArray()[yourPlayerIndex]):
            return JsonResponse({"endMoveError": True}, safe=False)

        # Now check the trade WOULD still be valid IF your opponent has done nothing since the last fix
        # playerTradeData[0] contains a possible update to the player's data
        opponentsAvailableResources = []
        if currentGame.playerTradeData != "":
            playerTradeData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(currentGame.playerTradeData))).decode("utf-8"))
            if len(playerTradeData["playerCityLockedData"][opponentsPlayerIndex]) > 0:
                # This is already compressed. So need to also decompress it
                opponentData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(playerTradeData["playerCityLockedData"][opponentsPlayerIndex]))).decode("utf-8"))
                opponentsAvailableResources = opponentData[4]
            else:
                raw_data = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(currentGame.gameData))).decode("utf-8"))
                opponentData = raw_data[1][opponentsPlayerIndex]
                opponentsAvailableResources = opponentData[6]
        else:
            raw_data = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(currentGame.gameData))).decode("utf-8"))
            opponentData = raw_data[1][opponentsPlayerIndex]
            opponentsAvailableResources = opponentData[6]
        for res in opponentsResources:
            opponentsAvailableResources[res] -= 1
        for i in range(len(opponentsAvailableResources)):
            if opponentsAvailableResources[i] < 0:
                return JsonResponse({"resourceError": True}, safe=False)

        # Now the resource trades are valid and both people are in the game
        # So save the trade
        playerTradeData = []
        if currentGame.playerTradeData != "":
            playerTradeData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(currentGame.playerTradeData))).decode("utf-8"))
        else:
            # first_entry = [[] for _ in range(currentGame.maxPlayers)]
            # playerTradeData = [first_entry, []]
            playerTradeData = {
                "playerTrades": [],
                "playerCityVersions": [0] * currentGame.maxPlayers,
                "playerCityLockedData": [[] for _ in range(currentGame.maxPlayers)],
                "playersRequiringHardReset": [],
                "tradeHistory": [],
            }

        # [youIndece, opponentIndex, yourResources, yourPromise, opponentsResources, opponentsPromise, yourMoveData]
        tradeEntry = [
            yourPlayerIndex,
            opponentsPlayerIndex,
            yourResources,
            yourPromise,
            opponentsResources,
            opponentsPromise,
            moveData,
        ]
        # playerTradeData[1].append(tradeEntry)
        playerTradeData["playerTrades"].append(tradeEntry)
        # Now convert to gzip
        currentGame.playerTradeData = base64.b64encode(gzip.compress(json.dumps(playerTradeData).encode("utf-8"))).decode("utf-8")

        currentGame.save()
        return JsonResponse(
            {"success": True, "playerTradeData": currentGame.playerTradeData},
            safe=False,
        )

    elif jsonData["action"] == "acceptTrade":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy acceptTrade - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        BKSN = jsonData["BKSN"]
        moveData = jsonData["moveData"]
        entry = jsonData["entry"]

        allPlayersOrderedySeat = presenter.getAllPlayersOrderedySeatInArray(False)

        fromPlayerIndex = entry[0]
        toPlayerIndex = entry[1]

        # You are at least both on the same version of city building initial start.
        # So first check the opponent has not ended their turn
        if presenter.hasMoveEndData(BKSN) or presenter.hasMoveEndData(presenter.getAllPlayersOrderedySeatInArray()[fromPlayerIndex]) or presenter.hasMoveEndData(presenter.getAllPlayersOrderedySeatInArray()[toPlayerIndex]):
            # DELETE THE TRADE
            presenter.removePlayerTrade(entry)
            currentGame.save()
            return JsonResponse({"endMoveError": True}, safe=False)

        playerTradeData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(currentGame.playerTradeData))).decode("utf-8"))

        # Check trade is still valid
        if currentGame.playerTradeData == "":
            return JsonResponse({"tradeExistError": True}, safe=False)
        # Find and remove the entry from playerTradeData
        tradeFound = False
        # Find and remove the entry from playerTradeData
        for subarray in playerTradeData["playerTrades"]:
            if subarray == entry:
                tradeFound = True

        if not tradeFound:
            return JsonResponse({"tradeExistError": True}, safe=False)

        # Now check the trade IS still be valid for sender
        # playerTradeData contains a possible update to the player's data
        # The reset will occur to when they had the res. So just checked locked data
        # fromAvailableResources = []
        # if currentGame.playerTradeData != "":
        #
        #    if len(playerTradeData['playerCityLockedData'][fromPlayerIndex]) > 0:
        #        # This is already compressed. So need to also decompress it
        #        #raw_opponentData = raw_data[0][fromPlayerIndex]
        #        opponentData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(playerTradeData['playerCityLockedData'][fromPlayerIndex]))).decode('utf-8'))
        #        fromAvailableResources = opponentData[4]
        #    else:
        #        raw_data = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(currentGame.gameData))).decode('utf-8'))
        #        opponentData = raw_data[1][fromPlayerIndex]
        #        fromAvailableResources = opponentData[6]
        # else:
        #    raw_data = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(currentGame.gameData))).decode('utf-8'))
        #    opponentData = raw_data[1][opponentsPlayerIndex]
        #    fromAvailableResources = opponentData[6]
        # if len(fromAvailableResources) > 0:
        #    for res in entry[2]:
        #        fromAvailableResources[res] -= 1
        #    for i in range(len(fromAvailableResources)):
        #        if fromAvailableResources[i] < 0:
        #            return JsonResponse({"resourceError": True}, safe=False)

        # Now the resource trades are valid and both people are in the game
        # So process the trade
        # [yourIndex, opponentIndex, yourResources, yourPromise, opponentsResources, opponentsPromise, yourMoveData]
        yourIndex = entry[0]
        opponentIndex = entry[1]
        yourMoveDataCompressed = entry[6]
        opponentsMoveDataCompressed = moveData
        yourAvailableResources = []
        opponentsAvailableResources = []

        byte_array = bytearray(base64.b64decode(yourMoveDataCompressed))
        decompressed_data = safe_gzip_decompress(byte_array)
        decompressed_string = decompressed_data.decode("utf-8")
        yourMoveData = json.loads(decompressed_string)
        yourAvailableResources = yourMoveData[4]
        byte_array = bytearray(base64.b64decode(opponentsMoveDataCompressed))
        decompressed_data = safe_gzip_decompress(byte_array)
        decompressed_string = decompressed_data.decode("utf-8")
        opponentsMoveData = json.loads(decompressed_string)
        opponentsAvailableResources = opponentsMoveData[4]

        # Process the resource swap
        for yourRes in entry[2]:
            yourAvailableResources[yourRes] -= 1
            opponentsAvailableResources[yourRes] += 1
        for opponentRes in entry[4]:
            opponentsAvailableResources[opponentRes] -= 1
            yourAvailableResources[opponentRes] += 1

        yourMoveData[4] = yourAvailableResources
        opponentsMoveData[4] = opponentsAvailableResources
        if entry[3][0] != "":
            promiseEntry = [opponentIndex, yourIndex, entry[3][0], entry[3][1]]
            yourMoveData[8].append(promiseEntry)
            opponentsMoveData[8].append(promiseEntry)
        if entry[5][0] != "":
            promiseEntry = [yourIndex, opponentIndex, entry[5][0], entry[5][1]]
            yourMoveData[8].append(promiseEntry)
            opponentsMoveData[8].append(promiseEntry)

        playerTradeData["playerCityLockedData"][yourIndex] = base64.b64encode(gzip.compress(json.dumps(yourMoveData).encode("utf-8"))).decode("utf-8")
        playerTradeData["playerCityLockedData"][opponentIndex] = base64.b64encode(gzip.compress(json.dumps(opponentsMoveData).encode("utf-8"))).decode("utf-8")

        # Remove the trade from the options
        playerTradeData["playerTrades"].remove(entry)

        # Flag the players or update
        playerTradeData["playersRequiringHardReset"].append(yourIndex)
        playerTradeData["playersRequiringHardReset"].append(opponentIndex)

        # Add a history
        gameCreationTimestamp = int(currentGame.created) / 1000
        current_time_seconds = int(time.time())
        time_difference = int(current_time_seconds - gameCreationTimestamp)
        # [youIndece, opponentIndex, yourResources, yourPromise, opponentsResources, opponentsPromise, yourMoveData]
        entry3 = [
            ([entry[0], entry[2], entry[3]] if entry[3][0] != "" else [entry[0], entry[2]]),
            ([entry[1], entry[4], entry[5]] if entry[5][0] != "" else [entry[1], entry[4]]),
        ]
        histEntry = [rfAQY.HIST_CITY_PLAYER_TRADE, -1, time_difference, entry3]
        playerTradeData["tradeHistory"].append(histEntry)

        # remove all trades involving either player
        # for subarray in playerTradeData['playerTrades']:
        # playerTradeData['playerTrades'] = [subarray for subarray in playerTradeData['playerTrades'] if not (subarray[0] == yourIndex or subarray[1] == yourIndex or subarray[0] == opponentIndex or subarray[1] == opponentIndex)]    if subarray[0] == yourIndex or subarray[1] == yourIndex or subarray[0] == opponentIndex or subarray[1] == opponentIndex:
        # playerTradeData['playerTrades'] = [subarray for subarray in playerTradeData['playerTrades'] if not (subarray[0] == yourIndex or subarray[1] == yourIndex or subarray[0] == opponentIndex or subarray[1] == opponentIndex)]        playerTradeData['playerTrades'].remove(subarray)
        playerTradeData["playerTrades"] = [subarray for subarray in playerTradeData["playerTrades"] if not (subarray[0] == yourIndex or subarray[1] == yourIndex or subarray[0] == opponentIndex or subarray[1] == opponentIndex)]
        # Finally, recompress ans save
        currentGame.playerTradeData = base64.b64encode(gzip.compress(json.dumps(playerTradeData).encode("utf-8"))).decode("utf-8")

        currentGame.save()
        return JsonResponse(
            {"success": True, "playerTradeData": currentGame.playerTradeData},
            safe=False,
        )

    elif jsonData["action"] == "rejectTrade":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy rejectTrade - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        BKSN = jsonData["BKSN"]
        entry = jsonData["entry"]

        allPlayersOrderedySeat = presenter.getAllPlayersOrderedySeatInArray(False)
        # yourPlayerIndex = allPlayersOrderedySeat.index(BKSN)

        presenter.removePlayerTrade(entry)
        currentGame.save()

        return JsonResponse(
            {"success": True, "playerTradeData": currentGame.playerTradeData},
            safe=False,
        )

    elif jsonData["action"] == "markPromiseComplete":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy markPromiseComplete - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        BKSN = jsonData["BKSN"]
        # playerIndex = jsonData["idx"]
        promise = jsonData["promise"]

        # allPlayersOrderedySeat = presenter.getAllPlayersOrderedySeatInArray(False)
        # yourPlayerIndex = allPlayersOrderedySeat.index(BKSN)

        presenter.markPromiseComplete(promise)
        currentGame.save()

        return JsonResponse(
            {
                "success": True,
                # "playerTradeData": currentGame.playerTradeData
            },
            safe=False,
        )

    elif jsonData["action"] == "removePlayerFromHardTradeReset":
        playerIndex = jsonData["playerIndex"]

        playerTradeData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(currentGame.playerTradeData))).decode("utf-8"))

        if playerIndex in playerTradeData["playersRequiringHardReset"]:
            playerTradeData["playersRequiringHardReset"].remove(playerIndex)

        currentGame.playerTradeData = base64.b64encode(gzip.compress(json.dumps(playerTradeData).encode("utf-8"))).decode("utf-8")

        currentGame.save()

        return JsonResponse(
            {
                "success": True,
            },
            safe=False,
        )

    elif jsonData["action"] == "saveSimulMove":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy saveSimulMove - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        acting_username = request.user.username
        if not (is_game_admin(request.user) or is_super_user(request.user)):
            presenter.updateSingleMove(request.user.username, jsonData["moveData"])
        else:
            acting_username = jsonData["BKSN"]
            presenter.updateSingleMove(acting_username, jsonData["moveData"])

        presenter.setCurrentPlayersFromArrInTurnOrder(presenter.getCurrentPlayersArrayAQY(), acting_username=acting_username, old_latest_update=currentGame.latestUpdate)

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

        # Remove your trades
        if currentGame.playerTradeData != "":
            seat = presenter.seatPosition(jsonData["BKSN"])
            byte_array = bytearray(base64.b64decode(currentGame.playerTradeData))
            decompressed_data = safe_gzip_decompress(byte_array)
            decompressed_string = decompressed_data.decode("utf-8")
            playerTradeData = json.loads(decompressed_string)
            # Find and remove the entry from playerTradeData
            for subarray in playerTradeData["playerTrades"]:
                if subarray[0] == seat or subarray[1] == seat:
                    playerTradeData["playerTrades"].remove(subarray)

            json_string = json.dumps(playerTradeData)
            # Step 2: Compress the JSON string using zlib
            compressed_data = gzip.compress(json_string.encode("utf-8"))
            # Step 3: Convert the compressed data to a base64-encoded string
            base64_data = base64.b64encode(compressed_data).decode("utf-8")
            currentGame.playerTradeData = base64_data

        presenter.clearKickoutVotes()

        response = presenter.getJsonMoveResponse()

        currentGame.save()
        return JsonResponse(response, safe=False)

    elif jsonData["action"] == "kickstartGame":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy kickstartGame - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Remove your trades
        if currentGame.playerTradeData != "":
            seat = presenter.seatPosition(jsonData["BKSN"])
            byte_array = bytearray(base64.b64decode(currentGame.playerTradeData))
            decompressed_data = safe_gzip_decompress(byte_array)
            decompressed_string = decompressed_data.decode("utf-8")
            playerTradeData = json.loads(decompressed_string)
            # Find and remove the entry from playerTradeData
            for subarray in playerTradeData["playerTrades"]:
                if subarray[0] == seat or subarray[1] == seat:
                    playerTradeData["playerTrades"].remove(subarray)

            json_string = json.dumps(playerTradeData)
            # Step 2: Compress the JSON string using zlib
            compressed_data = gzip.compress(json_string.encode("utf-8"))
            # Step 3: Convert the compressed data to a base64-encoded string
            base64_data = base64.b64encode(compressed_data).decode("utf-8")
            currentGame.playerTradeData = base64_data

        presenter.clearKickoutVotes()

        response = presenter.getJsonMoveResponse()

        currentGame.save()
        return JsonResponse(response, safe=False)


    elif jsonData["action"] == "resign":
        # Always do this
        _missingPlayer = User.objects.get(username=request.user.username)
        presenter.addMissingPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)

        # Delete move data
        presenter.clearAllMoveData()

        # Add all players into currentPlayers OVERWRITTEN BY SAVE
        # currentGame.letAllPlayersMove()

        # newVer = (int(currentGame.latestUpdate) % 1000) + 1
        # currentGame.latestUpdate = str((int(time.time())*1000) + newVer)
        # currentGame.save()
        currentGame.save()
        # Response not used
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                # "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                # "nextPlayer": presenter.getCurrentPlayersArrayAQY(),
            },
            safe=False,
        )

    elif jsonData["action"] == "loadRewind":
        if not latest_update_ok(request, latest_update, currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy loadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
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

        loadData = currentGame.gameData
        if len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()

        while loadData == currentGame.gameData and len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()
        currentGame.gameData = loadData

        currentGame.rewindTempData = loadData
        currentGame.rewindData = json.dumps(currentRewindDataArray)

        # currentGame.actionRewindAlterConsent()

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        # rewindHostPossible = presenter.getRewindHostPossible()

        # Delete move data
        presenter.clearAllMoveData()

        presenter.clearKickoutVotes()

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
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], current_player_seats=jsonData.get("nextPlayerSeats"))
        currentGame.gameData = jsonData["gameData"]

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()

        # Send Notifications
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        if len(jsonData["nextPlayer"]) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if "AqyBot" in playerListToNotify:
                playerListToNotify.remove("AqyBot")
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "AQY",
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
        if not latest_update_ok(request, latest_update, currentGame.latestUpdate, currentGame.gameData):  # and not jsonData["ignoreSync"]:
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            message = (
                f"SYNC ERROR IN: Aqy kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersArrayAQY()}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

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
        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)

        # presenter.clearAllMoveData()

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

    return HttpResponse(status=204)  # No Content


@login_required
def AQYdata(request, dataType):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="AQY")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("AQYpresenter", currentGame.presenter())

    if dataType in (1, 3) and currentGame.gameStatus == "FINISHED" and request.user.is_authenticated:
        user_gp = currentGame.players.filter(player=request.user).first()
        if user_gp and user_gp.is_pending_finish:
            user_gp.is_pending_finish = False
            user_gp.save()

    if dataType == 1:
        returnData = {
            "gameData": currentGame.gameData,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "latestUpdate": currentGame.latestUpdate,
        }
        # Check for any premoves
        if currentGame.phase in [
            rfAQY.PHASE_COUNTRYSIDE_BUILDING,
            rfAQY.PHASE_STORE_GOODS,
            rfAQY.PHASE_HARVEST,
            rfAQY.PHASE_EXPLORE,
            rfAQY.PHASE_FAMINE,
            rfAQY.PHASE_POLLUTION,
        ] and presenter.getMoveDataTime(request.user.username) == "PRE_MOVE":
            returnData.update({"preMove": presenter.getMoveData(request.user.username)})
        # Send game data
        return JsonResponse(returnData)
    elif dataType == 2:
        # Remove user from notifications
        presenter.removeChatNotification(request.user)
        currentGame.save()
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
        preMove = {}
        if currentGame.phase in [
            rfAQY.PHASE_COUNTRYSIDE_BUILDING,
            rfAQY.PHASE_STORE_GOODS,
            rfAQY.PHASE_HARVEST,
            rfAQY.PHASE_EXPLORE,
            rfAQY.PHASE_FAMINE,
            rfAQY.PHASE_POLLUTION,
        ] and presenter.getMoveDataTime(request.user.username) == "PRE_MOVE":
            preMove["preMove"] = presenter.getMoveData(request.user.username)
        # Else Send game data
        return JsonResponse(
            {
                "latest": False,
                **preMove,
                "gameData": currentGame.gameData,
                **kickoutData,
                "latestUpdate": currentGame.latestUpdate,
            }
        )

    # Check for update comparison, and update or do nothing
    if dataType == 4:
        # Else Send game data
        return JsonResponse(
            {
                "playerTradeData": currentGame.playerTradeData,
            }
        )

    return HttpResponse(status=204)  # No Content


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "AQY", extra_info_fn=lambda g: g.startingMap)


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
            currentGame = Game.objects.get(id=game_id, gameCode="AQY")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None
        presenter = cast("AQYpresenter", currentGame.presenter())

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
        all_player_usernames = [gp.player.username for gp in currentGame.players.exclude(is_kicked=True).select_related("player") if gp.player and gp.player.username != request.user.username]
        presenter.addChatNotifications(all_player_usernames)
        currentGame.save()

        return JsonResponse({"chatData": compressedChatData})

    return HttpResponse(status=204)  # No Content


@login_required()
def saveNotes(request):
    return shared_save_notes(request, "AQY")


@login_required
def saveZoom(request):
    return shared_save_zoom(request, "AQY")


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")


@login_required
def AQYstats(request):
    # Load regular stats
    with open("./AQY/AQYstats/AQY_stats.json") as f:
        data = json.load(f)

    timeString = data["time_string"]

    all_data = {}
    for playerCount in ["2", "3", "4", "combined_2_3_4"]:
        player_data = data["player_counts"].get(str(playerCount))
        playerCountLabel = playerCount
        if player_data:
            all_data[playerCountLabel] = {
                "finishedGamesCount": player_data["finishedGamesCount"],
                "avg_turns_overall": player_data["avg_turns_overall"],
                "saint_stats": player_data["saint_stats"],
                "first_saint_stats": player_data.get("first_saint_stats", {}),
            }

    total_games = all_data["combined_2_3_4"]["finishedGamesCount"]

    return render(
        request,
        "AQY/AQYstats.html",
        {
            "timeString": timeString,
            "all_data": all_data,
            "total_games": total_games,
        },
    )


@login_required
def AQYstatGames(request):
    # Post is required
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    # Get the game ids
    gameIDs = json.loads(request.POST["game_ids"])

    total_games_count = len(gameIDs)
    unique_gameIDs = list(set(gameIDs))

    # gameIDs.reverse()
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
        num_pages = paginator.num_pages

    # Filter the games for the current page ONLY
    finishedGames = (
        Game.objects.filter(id__in=gameIDs_page, gameCode="AQY")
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
        "AQY/AQYstatGames.html",
        {
            "finishedGamesList": finishedGamesListJson,
            "page": int(page),
            "num_pages": num_pages,
            "total_games_count_unique": total_games_count_unique,  # Pass the total count to the template
            "total_games_count": total_games_count,
            "game_ids_json": request.POST["game_ids"],  # Pass the game_ids back to the
        },
    )
