import json

# from datetime import datetime
import re
import time
from typing import TYPE_CHECKING, cast

import lzstring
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
)
from Lobby.models import Game, User
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, is_super_user, latest_update_ok, resolve_kickout_voter, validated_actor_name
from Lobby.sharedFunctions.sharedFunctions import (
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
    SN_sendFactoryAlertNotification,
)

MAX_HLC_LZ_INPUT = 1_000_000
MAX_HLC_LZ_OUTPUT = 8_000_000


def safe_lz_decompress(value):
    """Bound LZString input/output so a small payload cannot expand without limit."""
    if not value or len(value) > MAX_HLC_LZ_INPUT:
        return None
    text = lzstring.LZString().decompressFromEncodedURIComponent(value)
    if text and len(text) > MAX_HLC_LZ_OUTPUT:
        return None
    return text


if TYPE_CHECKING:
    from Lobby.presenters import HLCpresenter


def index(request):
    return HttpResponse("Hello Geeks", headers={"X-Robots-Tag": "noindex"})


@login_required
def HLCgameSummary(request, game_id):
    try:
        currentGame = Game.objects.get(id=game_id, gameCode="HLC")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    return render(
        request,
        "HLC/HLCgameSummary.html",
        {
            # "now": now,
            "gameData": currentGame.gameData,
            "gameID": currentGame.id,
        },
    )


#################### API ##################


@login_required()
def createHLCgame(request):
    from HLC.common import create_hlc_game

    return create_hlc_game(request)


def processHLCturn(request):
    return process_game_with_mutex(request, _processHLCturn, mutex_prefix="processTurn_")


@login_required()
def _processHLCturn(request):
    # processing a turn must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="HLC")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("HLCpresenter", currentGame.presenter())

    if jsonData.get("action") not in ("load", "refreshChat", "adminRepair") and not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    for key in ("content", "data", "other"):
        value = jsonData.get(key)
        if isinstance(value, str) and len(value) > 500_000:
            return JsonResponse({"error": gettext("Payload too large")}, status=413)

    if jsonData["action"] == "turn0move":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            return JsonResponse({"syncError": True}, safe=False)
        # save move data
        nameToUse = request.user.username
        if "kickedPlayerName" in jsonData:
            target_gp = currentGame.players.filter(player__username=jsonData["kickedPlayerName"]).first()
            if target_gp and (target_gp.is_missing or target_gp.is_kicked):
                nameToUse = jsonData["kickedPlayerName"]

        presenter.updateSingleMove(nameToUse, jsonData["content"])
        moveResponse = presenter.getMoveResponse("turn0move")
        currentPlayers = presenter.getCurrentPlayersHLC()
        presenter.setCurrentPlayersFromArrInTurnOrder(currentPlayers)

        currentGame.save()

        if not moveResponse:
            return JsonResponse(
                {"ready": False, "currentPlayers": presenter.getCurrentPlayersHLC()},
                safe=False,
            )
        else:
            # open up the game data.
            x = lzstring.LZString()
            raw_game_data = safe_lz_decompress(currentGame.gameData or "{}")
            if raw_game_data and len(raw_game_data) > 8_000_000:
                return JsonResponse({"error": gettext("Payload too large")}, status=413)
            # Fallback to "{}" if decompression returns None
            gameDataString = raw_game_data if raw_game_data is not None else "{}"
            rawModel = json.loads(gameDataString)

            # Overwrite players factories
            all_gps = list(currentGame.players.order_by("seat_order"))
            for i in range(currentGame.maxPlayers):
                move_data_raw = all_gps[i].currentMoveData if i < len(all_gps) else ""

                decompressed_move = safe_lz_decompress(move_data_raw or "")
                if decompressed_move and len(decompressed_move) > 8_000_000:
                    return JsonResponse({"error": gettext("Payload too large")}, status=413)
                # Fallback to "{}" if decompression fails
                rawModel[3][i][0] = json.loads(decompressed_move if decompressed_move is not None else "{}")

            # subtract components
            # 0 = availComponents # 5 = dept_res 6 = dept_plan
            rawModel[0][5] -= currentGame.maxPlayers
            rawModel[0][6] -= currentGame.maxPlayers

            # Record each seat's setup placements in the log so replay can rebuild
            # the starting factory and component supply exactly.
            _record_hlc_setup_logs(rawModel, currentGame.maxPlayers)

            # save game data.
            currentGame.gameData = x.compressToEncodedURIComponent(json.dumps(rawModel))

            presenter.clearAllMoveData()

            currentGame.save()
            # return
            return JsonResponse(
                {
                    "ready": True,
                    "gameData": currentGame.gameData,
                },
                safe=False,
            )

    elif jsonData["action"] == "resign":
        # Always do this
        _missingPlayer = User.objects.get(username=request.user.username)
        if is_super_user(request.user) and isinstance(jsonData.get("seat"), int):
            _resign_gp = presenter.resolveGamePlayer(seat=jsonData["seat"])
            if _resign_gp and _resign_gp.player:
                _missingPlayer = _resign_gp.player
        presenter.addMissingPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)
        # The queue changed even though the game data did not, so bump the
        # version and let the other clients reload the new current player.
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
            },
            safe=False,
        )
    elif jsonData["action"] == "saveFactoryWithoutEndingTurn":
        presenter.saveFactoryWithoutEndingTurn(validated_actor_name(request, jsonData.get("name"), currentGame), jsonData["data"])
        return JsonResponse({"savedFac": True}, safe=False)

    elif jsonData["action"] == "saveFactoryMove":
        # Only the build phase accepts a factory submission. A stale tab can
        # otherwise overwrite the factory after the game has moved on, which
        # rewrites mainline stock and adds expansion tiles after the fact.
        if currentGame.phase != 3:
            return JsonResponse({"syncError": True}, safe=False)

        # If there is a kickout, we need to check the first player in the loop
        useTheFirst = False
        if jsonData["useTheFirst"]:
            useTheFirst = True

        # There is incoming data. The server has the CORRECT player order.
        LZS = lzstring.LZString()
        name = jsonData["name"]
        if is_super_user(request.user):
            name = jsonData.get("BKSN") or jsonData["name"]
        if name != request.user.username and not (is_game_admin(request.user) or is_super_user(request.user)):
            target_gp = currentGame.players.filter(player__username=name).first()
            if not target_gp or not (target_gp.is_missing or target_gp.is_kicked):
                name = request.user.username

        # Use a fallback string if decompression returns None
        incoming_data = safe_lz_decompress(jsonData["data"]) or "{}"
        db_data = safe_lz_decompress(currentGame.gameData) or "[]"
        other_data = safe_lz_decompress(jsonData["other"]) or "[]"
        if max(len(incoming_data), len(db_data), len(other_data)) > 8_000_000:
            return JsonResponse({"error": gettext("Payload too large")}, status=413)
        incomingFactoryDataRaw = json.loads(incoming_data)
        DBgameDataRaw = json.loads(db_data)
        DBavailableComponents = DBgameDataRaw[0].copy() if DBgameDataRaw else []
        other = json.loads(other_data)

        FDBE = other[0]
        FCIATT = other[1]
        FCNATT = other[2]
        ThisAC = other[3]
        # Compressed replay detail [placements, expansion]. Absent on older clients
        FACTORY_DETAIL = other[4] if len(other) > 4 else None

        # CHECK IF WE CAN ACCEPT THE AVAILABLE COMPONENTS FROM THE PLAYER
        # if the player's name is at idx 0 of currnet players in game AND in DB
        currentPlayers = presenter.getCurrentPlayersInOrderArrHLC()
        currentPlayersList = currentPlayers
        while len(currentPlayersList) > 0 and currentPlayersList[0] == "HcBot":
            currentPlayersList.pop(0)

        # IF YOU IN FIRST PLACE SERVER AND CLIENT, YOUR AC IS VALID, SO DON'T NEED TO CHECK
        # if jsonData["idx"] == 0 and currentPlayersList[0] == request.user.username:
        if jsonData["idx"] == 0 and currentPlayersList and currentPlayersList[0] == name:
            # ("Accepting ThisAC")
            DBgameDataRaw[0] = ThisAC.copy()
            DBavailableComponents = DBgameDataRaw[0].copy()
        else:
            # ("checking AC")
            for i in range(len(FCNATT)):
                DBavailableComponents[FCNATT[i]] -= 1
            enoughComponents = True
            for i in range(len(DBavailableComponents)):
                if DBavailableComponents[i] < 0:
                    enoughComponents = False

            # if not enough then return
            if not enoughComponents:
                # ("Not Enough Initial")
                # (FCNATT)
                # (DBavailableComponents)
                # Get FacDataBeforeExp back out into that players name
                # along with FCIATT
                retRaw = LZS.compressToEncodedURIComponent(json.dumps([FDBE, FCIATT, DBavailableComponents]))
                return JsonResponse(
                    {
                        "invalid": True,
                        "name": name,
                        "backInfo": retRaw,
                    },
                    safe=False,
                )  # return the avail components
                # otherwise it is valid

        # Now it is valid for this time, so store the data
        dataToInsert = [FDBE, FCIATT, FCNATT, incomingFactoryDataRaw, FACTORY_DETAIL]
        presenter.updateSingleMove(name, LZS.compressToEncodedURIComponent(json.dumps(dataToInsert)))

        currentGame.save()

        # Now process as many factories as possible
        currentPlayers = presenter.getCurrentPlayersInOrderArrHLC()
        currentPlayersList = currentPlayers
        while len(currentPlayersList) > 0 and currentPlayersList[0] == "HcBot":
            currentPlayersList.pop(0)

        # A player who resigns is already out of the queue before this save
        # arrives; their final factory still needs processing to end the phase.
        if not currentPlayersList:
            saving_gp = currentGame.players.filter(player__username=name).select_related("player").first()
            if not saving_gp or not (saving_gp.is_missing or saving_gp.is_kicked):
                return JsonResponse({"stored": True}, safe=False)
            currentPlayersList = [name]

        # There can never be data in front of you.
        # Either you are first in TO, so it will process.
        # Or second subs, as soon as first goes, everyone in a row goes.
        if not presenter.hasMoveData(currentPlayersList[0]):
            # ("Returning as not first player")
            return JsonResponse(
                {
                    "stored": True,
                },
                safe=False,
            )

        # So now we are able to process
        DBgameDataRaw[0] = DBavailableComponents.copy()

        for i in range(10):
            if i == 9:
                message = f"************ Max 'i' hit in HLC - gameID: {game_id} - User: {request.user.username}  - DB_LU: {currentGame.latestUpdate}  -- DB_turn: {currentGame.turn} --- DB_phase: {currentGame.phase} -- currentP: {presenter.getCurrentPlayersInOrderArrHLC()}"
                SN_sendAdminErrorMessage(message)
            if len(currentPlayersList) == 0:
                break
            # THIS WILL ALWAYS BE TRUE ONCE, AS NOW CURRENT PLAYER IS FIRST
            if presenter.hasMoveData(currentPlayersList[0]):
                moveData = json.loads(safe_lz_decompress(presenter.getSingleMoveForName(currentPlayersList[0]) or "") or "[]")
                FDBE = moveData[0]
                FCIATT = moveData[1]
                FCNATT = moveData[2]
                FAC_DATA_RAW = moveData[3]
                # Compressed replay detail. Absent on older clients
                FACTORY_DETAIL = moveData[4] if len(moveData) > 4 else None
                # Reset the component amounts
                DBavailableComponents = DBgameDataRaw[0].copy()

                # check enough components (first will always be true -- unless processing a kickout!)
                if i != 0 or useTheFirst:
                    for j in range(len(FCNATT)):
                        try:
                            DBavailableComponents[FCNATT[j]] -= 1
                        except (KeyError, IndexError, TypeError) as e:
                            SN_sendAdminErrorMessage(f"Exception: {e} -- gameID: {game_id} -- FCIATT: {FCIATT} -- FCNATT: {FCNATT} -- DBavailableComponents: {DBavailableComponents} j: {j} FCNATT[j]:")
                            break
                    enoughComponents = True
                    for j in range(len(DBavailableComponents)):
                        if DBavailableComponents[j] < 0:
                            enoughComponents = False
                    # (DBavailableComponents)

                    # If not enough, return with what's left. We know there must be at least one update
                    if not enoughComponents:
                        # ("Not enough")
                        DBgameDataRaw[0] = DBavailableComponents
                        break

                seatPosition = presenter.seatPosition(currentPlayersList[0])
                # This is the current player. The factory is valid.
                # So insert factory
                DBgameDataRaw[3][seatPosition][0] = FAC_DATA_RAW
                # insert new availcomponents
                DBgameDataRaw[0] = DBavailableComponents

                # INSERT HISTORY
                # New style stores the compressed placement detail so the game can be replayed.
                # Old style only stores the component counts, which is enough to display the entry.
                if FACTORY_DETAIL is not None:
                    DBgameDataRaw[15].append(
                        [
                            presenter.seatPosition(currentPlayersList[0]),
                            13,
                            FACTORY_DETAIL,
                        ]
                    )
                else:
                    DBgameDataRaw[15].append(
                        [
                            presenter.seatPosition(currentPlayersList[0]),
                            13,
                            [
                                len(FCNATT),
                                len(DBgameDataRaw[3][presenter.seatPosition(currentPlayersList[0])][0][4]),
                            ],
                        ]
                    )
                # DBgameDataRaw[16].append((int(time.time())*1000 - (2*len(currentPlayersList)) )- DBgameDataRaw[15][0])
                DBgameDataRaw[16].append(DBgameDataRaw[16][len(DBgameDataRaw[16]) - 1] + (15 - len(currentPlayersList)))

                # end the first players turn
                currentPlayersList.pop(0)
                while len(currentPlayersList) > 0 and currentPlayersList[0] == "HcBot":
                    currentPlayersList.pop(0)

            else:
                # If not currentGame.hasMoveData(currentPlayersList[0]):
                break
            # End if move data
        # End loop of 6

        # repack game and save
        currentGame.gameData = LZS.compressToEncodedURIComponent(json.dumps(DBgameDataRaw))
        # remove name from current players
        oldVer = currentGame.latestUpdate
        presenter.setCurrentPlayersFromArrInTurnOrder(currentPlayersList, acting_username=name, old_latest_update=oldVer)

        # It is ok for currentPlayersList to be 0 length here - then the JS should go to next phase
        # if len(currentPlayersList) == 0:
        #    message = (
        #        f"************ No players left in HLC after processing factory - gameID: {game_id} - User: {request.user.username}  "
        #        f"- DB_LU: {currentGame.latestUpdate}  -- DB_turn: {currentGame.turn} "
        #        f"--- DB_phase: {currentGame.phase} -- currentP: {presenter.getArr()}"
        #    )
        #    SN_sendAdminErrorMessage(message)

        SF_updateFlexiTime(
            currentGame,
            currentGame.latestUpdate,
            int(time.time()) * 1000,
            request.user.username,
            currentGame.kickoutDuration,
        )
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()
        if len(currentPlayersList) > 0:
            # Send an alert, and set a "yout turn" indicator in the lobby
            newNameCurrent = currentPlayersList[0]
            seat = presenter.seatPosition(newNameCurrent)
            gp = currentGame.players.filter(seat_order=seat).first()

            if gp and gp.currentMoveTime != "NODATASFWET":
                gp.currentMoveTime = "ILLEGALMOVE"  # "NODATASFWET"
                gp.save()
            SN_sendFactoryAlertNotification(request, newNameCurrent, jsonData["gameID"], currentGame)

        return JsonResponse(
            {
                "VFFFP": True,
                "latestUpdate": currentGame.latestUpdate,
                # "currentPlayers": presenter.getCurrentPlayersInOrderArrHLC(),
                # !!!!!!!!!!!!!!!!!! Need to allow a return of 0 names to process phase !!!!!!!!!!!!!!!!!!!
                "currentPlayers": currentPlayersList,
                "gameData": currentGame.gameData,
            },
            safe=False,
        )
        # currentPlayers is in CORRECT order, as it was updated from the Set Focus stage

    ######################################
    # if (currentPlayersList[0] == name and enoughComponents):
    #   seatPosition = currentGame.seatPosition(name)
    #    # This is the current player. The factory is valid.
    # 3#    # So insert factory
    #  DBgameDataRaw[3][seatPosition][0] = incomingFactoryDataRaw
    #  # insert new availcomponents
    #   DBgameDataRaw[0] = DBavailableComponents
    #   #repack game and save
    #   currentGame.gameData = LZS.compressToEncodedURIComponent(
    # 3       json.dumps(DBgameDataRaw))
    # remove name from current players
    #   currentPlayersList.pop(0)
    #   currentGame.currentPlayers = ','.join(currentPlayersList)
    #   currentGame.save()
    # Now check the next player to see if there is any data
    ##################################################

    elif jsonData["action"] == "adminRepair":
        # Super-user-only queue repair: the client reconciles its bot seats
        # and sends the repaired model/queue; the server drops the live seats
        # that the game data already treats as bots.
        if request.user.username not in ("BotKickStarter", "mihai_dev"):
            return JsonResponse({"error": gettext("Not allowed")}, status=403)
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            return JsonResponse({"syncError": True}, safe=False)

        bot_seats = jsonData.get("botSeats") or []
        if isinstance(bot_seats, list):
            for seat in bot_seats:
                try:
                    seat = int(seat)
                except (TypeError, ValueError):
                    continue
                gp = presenter.resolveGamePlayer(seat=seat)
                if gp and gp.player and not gp.is_missing:
                    presenter.addMissingPlayer(gp.player)
                    presenter.checkForHostChange(gp.player)

        currentGame.gameData = jsonData["data"]
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        presenter.clearAllMoveData()
        presenter.clearKickoutVotes()

        oldVer = currentGame.latestUpdate
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        presenter.setCurrentPlayersFromArrInTurnOrder(
            jsonData.get("nextPlayer") or [],
            acting_username=request.user.username,
            old_latest_update=oldVer,
            current_player_seats=jsonData.get("nextPlayerSeats"),
        )
        currentGame.save()

        if currentGame.phase == 3:
            currentPlayers = presenter.getCurrentPlayersInOrderArrHLC()
        else:
            currentPlayers = presenter.getArrayOfIsCurrentPlayers()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "currentPlayers": currentPlayers,
                "gameData": currentGame.gameData,
            },
            safe=False,
        )

    elif jsonData["action"] == "save":
        # Check if old version is older than DB version, and if so, return
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            return JsonResponse({"syncError": True}, safe=False)

        currentGame.gameData = jsonData["data"]
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        # reset notifs
        # if jsonData["phase"] == 5:
        #     currentGame.notificationSuppression = "000000"

        # or (jsonData["deleteMoves"] == "true" and jsonData["deleteMoveDataDueKickout"]):
        # if (jsonData["deleteMoves"] == "true" and currentGame.phase != 5 and currentGame.phase != 7):
        presenter.clearAllMoveData()

        # Use for rewind save check
        # elapsedTotalSeconds = int(time.time()) - int(currentGame.latestUpdate)//1000
        actor_name = validated_actor_name(request, jsonData.get("BKSN"), currentGame)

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

        currentGame.save()

        if jsonData["status"] == "FINISHED":
            currentGame.presenter().endGame(
                request,
                jsonData["winner"],
                jsonData["finalPositions"],
                jsonData["gameID"],
                winnerSeat=jsonData.get("winnerSeat"),
                finalPositionsSeats=jsonData.get("finalPositionsSeats"),
            )
        else:
            loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            # Send Notifications
            if len(jsonData["nextPlayer"]) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
                playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
                if request.user.username in playerListToNotify:
                    playerListToNotify.remove(request.user.username)
                if "HcBot" in playerListToNotify:
                    playerListToNotify.remove("HcBot")
                if "HlcBot" in playerListToNotify:
                    playerListToNotify.remove("HlcBot")

                if len(playerListToNotify) > 0:
                    presenter.sendYourTurnNotification(
                        "HLC",
                        playerListToNotify,
                        jsonData["gameID"],
                        presenter.getGameName(),
                        currentGame,
                        oldVer,
                        notification_kind="factory_phase" if jsonData["phase"] == 3 else None,
                    )

        ################ REWIND EVERY SAVE #######################

        if jsonData.get("saveRewind", True):
            currentRewindData = currentGame.rewindData
            currentRewindDataArray = currentRewindData.split("'SPLIT'")

            # If tempData isn't already onthe end, AND isn't the same as currentGameData then add it on, and wipe the temp storage
            if len(currentGame.rewindTempData) > 0:
                if currentRewindDataArray[-1] != currentGame.rewindTempData and jsonData["data"] != currentGame.rewindTempData:
                    # add to RWdata and RWdata[]
                    currentRewindData = currentRewindData + "'SPLIT'" + currentGame.rewindTempData
                    # currentRewindDataArray = currentRewindData.split("'SPLIT'")
                    currentRewindDataArray.append(currentGame.rewindTempData)

                currentGame.rewindTempData = ""

            # If no rewind data, then start it with this data
            if len(currentRewindData) == 0:
                currentRewindData = jsonData["data"]
            else:
                # else check last one isn't same as cufrent, and if not then add
                if currentRewindDataArray[-1] != jsonData["data"]:
                    currentRewindDataArray.append(jsonData["data"])
                    # Limit to 20 rewind points by removing oldest
                    while len(currentRewindDataArray) > 20:
                        currentRewindDataArray.pop(0)
                # MAYBE ADD AN INDENT TO THIS LINE????
                currentRewindData = "'SPLIT'".join(currentRewindDataArray)
            currentGame.rewindData = currentRewindData

        ################ END REWIND EVERY SAVE #######################

        presenter.clearKickoutVotes()

        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )
    # END SAVE / CREATE

    elif jsonData["action"] == "load":
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        # specialData = False
        # Use to stop actions showing when there's already move Data
        # if currentGame.hasMoveData(request.user.username):
        #    specialData = True
        return JsonResponse(
            {
                "loadData": currentGame.gameData,
                # Not used at the moment, in // comment
                "currentPlayers": presenter.getCurrentPlayersHLC(),
                # Keeps a BKS repair's server-missing view in step with the model.
                "allPlayerListBySeat": presenter.getAllPlayersOrderedySeatInArray(),
                # "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                # "specialData": specialData,
                "latestUpdate": currentGame.latestUpdate,
            },
            safe=False,
        )

    elif jsonData["action"] == "loadRewind":
        currentRewindData = currentGame.rewindData
        if len(currentRewindData) == 0:
            return JsonResponse(
                {"message": gettext("<b>No rewind data. Rewind limit reached. Please play on to generate more rewind data </b>")},
                safe=False,
            )
        if not presenter.getRewindHostPossible() and not is_game_admin(request.user):
            return JsonResponse(
                {"message": gettext("<b>Permissions missing. Please reload the page and check again</b>")},
                safe=False,
            )

        currentRewindDataArray = currentRewindData.split("'SPLIT'")

        # If there is any move data, simply clear it out and go back to the game
        if 1 == 2:  # currentGame.anyMoveData():
            presenter.clearAllMoveData()
            rewindHostPossible = presenter.getRewindHostPossible()
            # add all players back into currentPlayers
            # presenter.letAllPlayersMove()

            # Don't remove rewind permission if there's move data
            # if currentGame.rewindConsent != '':
            #    # This saves it anyway
            #    presenter.actionRewindAlterConsent()

            loadData = currentGame.rewindTempData if currentGame.rewindTempData != "" else currentRewindDataArray[-1]

            newVer = (int(currentGame.latestUpdate) % 1000) + 1
            currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
            currentGame.save()

            return JsonResponse(
                {
                    "loadData": loadData,
                    "rewindHostPossible": rewindHostPossible,
                    "latestUpdate": currentGame.latestUpdate,
                    "missingPlayers": presenter.getMissingPlayersNamesArray(),
                },
                safe=False,
            )

        # ELSE if there is not any current move data
        loadData = currentRewindDataArray.pop() if len(currentRewindDataArray) > 0 else ""

        while loadData == currentGame.gameData and len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()
        currentGame.gameData = loadData

        # currentGame.rewindTempData = currentRewindDataArray.pop()
        currentGame.rewindTempData = loadData
        currentGame.rewindData = "'SPLIT'".join(currentRewindDataArray)
        # if len(currentGame.rewindData) == 0:
        #    currentGame.rewindData = loadData
        if presenter.hasAnyVotes(rf.REWIND_CONSENT_VOTE_TOPIC):
            presenter.actionRewindAlterConsent()
        presenter.clearAllMoveData()
        presenter.clearKickoutVotes()

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()
        rewindHostPossible = presenter.getRewindHostPossible()

        return JsonResponse(
            {
                "loadData": loadData,
                "rewindHostPossible": rewindHostPossible,
                # "latestUpdate": str(int(time.time())*1000),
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
        currentGame.gameData = jsonData["data"]

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()

        # Send Notifications
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        # Send Notifications
        if len(jsonData["nextPlayer"]) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if "HcBot" in playerListToNotify:
                playerListToNotify.remove("HcBot")
            if "HlcBot" in playerListToNotify:
                playerListToNotify.remove("HlcBot")
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "HLC",
                    playerListToNotify,
                    jsonData["gameID"],
                    presenter.getGameName(),
                    currentGame,
                    currentGame.latestUpdate,
                    notification_kind="factory_phase" if jsonData["phase"] == 3 else None,
                )

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                # "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    elif jsonData["action"] == "kickout":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData) and not jsonData["ignoreSync"]:
            print(f"* * * * * HLC: Sync Error Kickout Vote {jsonData['gameID']}")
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

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    elif jsonData["action"] == "saveAfterKickout":
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData) and not jsonData["ignoreSync"]:
            print(f"* * * * * HLC: Sync Error Kickout Save {jsonData['gameID']}")
            return JsonResponse({"syncError": True}, safe=False)

        currentGame.gameData = jsonData["data"]
        # Phase first otherwise MOVE payday skip overwrites with phase 7
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if target_gp.player == request.user or (voter_gp and target_gp.pk == voter_gp.pk):
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        _missingPlayer = target_gp.player
        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)

        # Clears data and saves record - DONT DELETE FAC MOVES
        # presenter.clearAllMoveData()

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        ## WHY WAS THIS COMMENTED OUT????
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], current_player_seats=jsonData.get("nextPlayerSeats"))
        currentGame.save()

        if jsonData["status"] == "FINISHED":
            currentGame.presenter().endGame(
                request,
                jsonData["winner"],
                jsonData["finalPositions"],
                jsonData["gameID"],
                winnerSeat=jsonData.get("winnerSeat"),
                finalPositionsSeats=jsonData.get("finalPositionsSeats"),
            )
        else:
            # Send Notifications
            loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            # Send Notifications
            if len(jsonData["nextPlayer"]) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
                playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
                if request.user.username in playerListToNotify:
                    playerListToNotify.remove(request.user.username)
                if "HcBot" in playerListToNotify:
                    playerListToNotify.remove("HcBot")
                if "HlcBot" in playerListToNotify:
                    playerListToNotify.remove("HlcBot")

                if len(playerListToNotify) > 0:
                    presenter.sendYourTurnNotification(
                        "HLC",
                        playerListToNotify,
                        jsonData["gameID"],
                        presenter.getGameName(),
                        currentGame,
                        currentGame.latestUpdate,
                        notification_kind="factory_phase" if jsonData["phase"] == 3 else None,
                    )

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "nextPlayer": jsonData["nextPlayer"],
            },
            safe=False,
        )

    return HttpResponse(status=204)  # No Content


@login_required
def showHLCgame(request, game_id, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "HLC",
        default_zoom=200,
        clear_chat_notification=False,
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("HLCpresenter", currentGame.presenter())
    all_players = result["all_players"]
    username = request.user.username
    user_id = request.user.id

    now = int(time.time()) * 1000
    # The template embeds this JSON fragment as-is (JS parses the \u escapes),
    # so only stop </script> breakouts. Decoding it here mangles non-BMP characters
    # into lone surrogates, which the response cannot encode.
    chatData = currentGame.chatData.replace("<", "\\u003C")

    currentMove = ""
    currentNotes = ""
    temporaryMove = ""
    pov = None
    preferredHLCcolour = -1
    allPlayerListBySeat = presenter.getAllPlayersOrderedySeatInArray()
    kickoutRequired = 0
    chatNotification = False
    myMove = False
    liveNotification = 1
    finishedGame = currentGame.gameStatus == "FINISHED"
    rewindPanelType = 0
    rewindHostHTML = ""
    rewindHostPossible = False
    currentRewindConsent = 0  # NB needed in template for rewind panel
    currentPlayers = presenter.getCurrentPlayersInOrderArrHLC()
    # The HLC queue can outlive the turn it described: the last factory submit
    # clears is_current on the server, then the submitter's next-phase save may
    # never arrive. A stale queue here hides the empty state and stops main.js
    # from kicking the phase on. Trust is_current over the stale queue.
    if currentGame.gameStatus != "FINISHED" and not currentGame.players.filter(is_current=True).exists():
        currentPlayers = []
    # This is an emergency check - also to serve end games where server turn order is null
    # In game, it SHOULD be switching the CP to the winner.
    # But if the game is NOT finished, need to be able to supply 0 players to kickstart factory hang ups
    if len(currentPlayers) == 0 and currentGame.gameStatus == "FINISHED":
        currentPlayers = [presenter.getAllPlayersOrderedySeatInArray()[0]]
    # Build Factory submissions are secret, so everyone stays current for everyone
    # else - but a submitter may see their own name dropped from the queue
    if currentGame.phase == 3 and presenter.hasMoveData(username):
        currentPlayers = [n for n in currentPlayers if n != username]
    statsExcludedGame = currentGame.statsExcludedGame
    displayNames = ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4"]

    # Also check all players including kicked
    all_gps_including_kicked = list(currentGame.players.select_related("player").all())
    chat_notify_ids_all = {gp.player.id for gp in all_gps_including_kicked if gp.player and gp.has_chat_notification}
    if user_id in chat_notify_ids_all:
        chatNotification = True
        presenter.removeChatNotification(request.user)
        currentGame.save()

    nextURL = f"/nextGame?current_id={game_id}&current_code={presenter.getGameCode()}"

    involvedPlayer = result["is_involved"]

    # A replay link is a spectator view: never load the seat's pending move or
    # its vote/rewind controls.
    if spoilerFree:
        involvedPlayer = False

    if involvedPlayer:
        rewindPanelType = 1
        if currentGame.host == request.user or is_game_admin(request.user):
            rewindPanelType = 2
            rewindHostPossible = presenter.getRewindHostPossible()
            if is_game_admin(request.user):
                rewindHostPossible = True
            rewindHostHTML = presenter.getRewindHostHTML()

        pov = presenter.seatPosition(username)
        currentRewindConsent = presenter.getCurrentRewindConsent(username)  # NB needed in template for rewind panel

        preferredHLCcolour = result["user_profile"].preferredHCcolour
        liveNotification = result["user_profile"].liveNotification
        # We need to include illegal moves here, to allow it to be fetched in the correct format
        # should the move have been already submitted but become illegal
        if presenter.hasMoveData(username, True):
            currentMove = '{"phase": ' + str(currentGame.phase) + ',"turn": ' + str(currentGame.turn) + ',"content": "' + presenter.getMoveData(username) + '"}'

        if presenter.hasTemporaryMoveData(username):
            temporaryMove = '{"type": "' + presenter.hasTemporaryMoveData(username)[0] + '","content": "' + presenter.hasTemporaryMoveData(username)[1] + '"}'

        # Get the Notes for the user
        user_gp = next(
            (gp for gp in all_players if gp.player and gp.player.id == user_id),
            None,
        )
        if user_gp:
            currentNotes = user_gp.notes

        kickoutRequired = presenter.kickoutRequired()
        myMove = presenter.isMyMove(username)

        ### NEW GAME
        if currentGame.gameData == "":
            displayNames = ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4"]
            if "SHADOW" in presenter.getAllPlayersOrderedySeatInArray():
                displayNames = user_gp.notes if user_gp else ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4"]
                if user_gp:
                    user_gp.notes = ""
                    user_gp.save()
                currentNotes = ""
                if displayNames == "":
                    displayNames = ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4"]

    return render(
        request,
        "HLC/HLCtemplate.html",
        {
            "gameCreationTimestamp": currentGame.created,
            "now": now,
            "gameData": currentGame.gameData,
            "pov": pov,
            "preferredHLCcolour": preferredHLCcolour,
            "name": username,
            "chatData": chatData,
            "chatNotification": chatNotification,
            "moveData": currentMove,
            "temporaryMoveData": temporaryMove,
            "allPlayerListBySeat": allPlayerListBySeat,
            "currentNotes": currentNotes,
            "kickoutRequired": kickoutRequired,
            "kickoutVotesData": json.dumps(presenter.getKickoutVotesData()),
            "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
            "involvedPlayer": involvedPlayer,
            "gameName": presenter.getGameName(),
            "startingOptionsLiteral": (json.loads(currentGame.startingOptions) if currentGame.startingOptions else []),
            "gameID": currentGame.id,
            "openReplay": spoilerFree,
            "replayStep": replayStep,
            "spoilerFree": spoilerFree,
            "currentPlayers": currentPlayers,
            "latestUpdateLiteral": currentGame.latestUpdate,
            "myMove": myMove,
            "liveNotification": liveNotification,
            "finishedGame": finishedGame,
            "rewindPanelType": rewindPanelType,
            "rewindHostHTML": rewindHostHTML,
            "rewindHostPossible": rewindHostPossible,
            "currentRewindConsent": int(currentRewindConsent),
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutDuration": currentGame.kickoutDuration,
            "statsExcludedGame": statsExcludedGame,
            "displayNames": displayNames,
            "nextURL": nextURL,
            "bgStatsEnabled": result["auth_data"].get("bgStatsEnabled", 0),
            "KickoutFlexiDataArray": result["base_data"]["KickoutFlexiDataArray"],
            "statsExcludeVotesData": result["base_data"]["statsExcludeVotesData"],
            "deleteVotesData": result["base_data"]["deleteVotesData"],
        },
    )


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "HLC")


def HLChelp(request):
    return render(request, "HLC/HLChelp.html")


@login_required()
def chat(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    if jsonData["action"] == "refreshChat":
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="HLC")
        presenter = cast("HLCpresenter", currentGame.presenter())
        presenter.removeChatNotification(request.user)
        currentGame.save()

        newChatData = currentGame.chatData or ""  # Ensure it's a string

        newMessage = re.search("{(.+?)}", newChatData)

        # FIX: Check if the regex found a match
        if newMessage:
            msgToAdd = "{" + newMessage.group(1) + "}"

            # Decode unicode escapes safely
            try:
                c = bytes(msgToAdd, "utf-8")
                msgToAdd = c.decode("unicode-escape")
                convertedDict = json.loads(msgToAdd)
            except (UnicodeDecodeError, json.JSONDecodeError):
                return JsonResponse({"error": "Invalid chat format"}, status=500)

            return JsonResponse(convertedDict, safe=False)

        # Fallback if no JSON-like structure is found in chatData
        return JsonResponse({"error": "No messages found"}, status=404)

    if jsonData["action"] == "addMessage":
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="HLC")
        presenter = cast("HLCpresenter", currentGame.presenter())
        # Add chat notifications for all players except current user
        all_player_usernames = [gp.player.username for gp in currentGame.players.all().select_related("player") if gp.player]
        other_players = [u for u in all_player_usernames if u != request.user.username]
        presenter.addChatNotifications(other_players)
        currentGame.save()
        currentChatData = currentGame.chatData

        newMessage = jsonData["message"]
        if not isinstance(newMessage, str) or len(newMessage) > 2000:
            return JsonResponse({"error": gettext("Invalid chat entry")}, status=400)
        newMessage = newMessage.replace("\n", " ").replace("\r", "")

        playerName = request.user.username

        now = str(int(time.time()) * 1000)
        newChatString = (
            json.dumps(
                {"name": playerName, "timestamp": int(now), "message": newMessage},
                separators=(",", ":"),
            )
            + ","
        )
        currentChatData = newChatString + currentChatData
        currentGame.chatData = currentChatData
        currentGame.save()

        return JsonResponse({"chatEntry": True})

    return HttpResponse(status=204)  # No Content


@login_required()
def notes(request):
    return shared_save_notes(request, "HLC", json_key="note")


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")


def _record_hlc_setup_logs(rawModel, max_players):
    """Append each seat's turn-0 factory setup to the model log for replay."""
    if not (len(rawModel) > 16 and isinstance(rawModel[15], list) and isinstance(rawModel[16], list)):
        return
    for i in range(max_players):
        player_arr = rawModel[3][i] if i < len(rawModel[3]) else None
        factory_arr = player_arr[0] if isinstance(player_arr, list) and player_arr else None
        if not isinstance(factory_arr, list) or len(factory_arr) < 8 or not isinstance(factory_arr[4], list):
            continue
        placements = []
        for comp in factory_arr[4]:
            if isinstance(comp, list) and len(comp) >= 3:
                placement = [comp[0], comp[1], comp[2]]
                if len(comp) > 3 and comp[3] == 1:
                    placement.append(1)
                placements.append(placement)
        setup_param = [factory_arr[6], placements]
        if factory_arr[7] == 1:
            setup_param.append(1)
        rawModel[15].append([i, 1, setup_param])
        rawModel[16].append(0)


@login_required
def HLCdata(request, dataType):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="HLC")
    except Game.DoesNotExist:
        # raise Http404(gettext("Game does not exist"))
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(f"Game {jsonData.get('gameID')} does not exist (Code: HLC)") from None

    presenter = cast("HLCpresenter", currentGame.presenter())

    # if dataType == 1:
    # Send game data
    #    return JsonResponse({"gameData": currentGame.gameData,
    #                        "secondsToNextKickout": presenter.getSecondsToNextKickout()} )
    if dataType == 2:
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
        # The client needs the full queue (not just whoever is blocking the
        # factory queue) to know every player who can still act this phase.
        currentPlayers = presenter.getCurrentPlayersInOrderArrHLC()
        if currentGame.gameStatus != "FINISHED" and not currentGame.players.filter(is_current=True).exists():
            currentPlayers = []
        if len(currentPlayers) == 0 and currentGame.gameStatus == "FINISHED":
            currentPlayers = [presenter.getAllPlayersOrderedySeatInArray()[0]]
        if currentGame.phase == 3 and presenter.hasMoveData(request.user.username):
            currentPlayers = [name for name in currentPlayers if name != request.user.username]
        kickoutData = {
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "KickoutFlexiDataArray": [
                [gp.player.username, gp.flexiSecondsUsed]
                for gp in currentGame.players.select_related("player")
                if gp.player and gp.flexiSecondsUsed
            ],
            "kickoutVotesData": presenter.getKickoutVotesData(),
            "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
        }
        try:
            gameUpdate = int(jsonData["latestUpdate"])
            latestUpdate = int(currentGame.latestUpdate)
        except (ValueError, TypeError, KeyError) as e:
            SN_sendAdminErrorMessage(f"ERROR IN HLCdata: gameID: {jsonData['gameID']} Error: {e}")
            # NB this might need to be changed if the above msg is getting triggered
            # specialData = False

            return JsonResponse(
                {
                    "latest": False,
                    "loadData": currentGame.gameData,
                    # Not used at the moment, in // comment
                    "currentPlayers": currentPlayers,
                    **kickoutData,
                    "latestUpdate": currentGame.latestUpdate,
                },
                safe=False,
            )
        if gameUpdate == latestUpdate:
            return JsonResponse({"latest": True, "currentPlayers": currentPlayers, **kickoutData}, safe=False)

        return JsonResponse(
            {
                "latest": False,
                "loadData": currentGame.gameData,
                # Not used at the moment, in // comment
                "currentPlayers": currentPlayers,
                **kickoutData,
                "latestUpdate": currentGame.latestUpdate,
            },
            safe=False,
        )

    return HttpResponse(status=204)  # No Content
