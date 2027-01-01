import base64
import gzip
import json
import time
import uuid
from datetime import timedelta
from typing import TYPE_CHECKING, cast

from decouple import config

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.db.models import Max
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.translation import gettext
from django_q.tasks import schedule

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
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, is_site_admin, is_super_user, resolve_kickout_voter, validated_actor_name

# from django.urls import reverse
# from django.db.models import Q
# temp
from Lobby.sharedFunctions.sharedFunctions import (
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)

from Lobby.presenters import rnbPhaseOrder

from . import RNBconstants as rfRNB
from .common import MAX_RNB_MAP_BYTES, create_rnb_game, parse_rnb_map
from .models import RNBmap, RNBMapScore
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress

RNB_DB_LOCK_NAME = "lockRNBgame_"

if TYPE_CHECKING:
    from Lobby.presenters import RNBpresenter


def _validateTurnOrderTransition(old_order, new_order, moved_player_name, game_id, username, turn, phase, action_name):
    """Alert admin if new_order != old_order with moved_player_name removed. Does NOT block."""
    if old_order is None:
        old_order = []
    expected_new = [p for p in old_order if p != moved_player_name]
    if new_order != expected_new:
        pass
        # THIS SEEMED TO TRIGGER ALL THE TIME. REMOVED FOR NOW
        #SN_sendAdminErrorMessage(
        #    f"RNB turn order mismatch in {action_name} - gameID: {game_id} "
        #    f"user: {username} turn: {turn} phase: {phase} "
        #    f"old: {old_order} new: {new_order} expected: {expected_new}"
        #)


def index(request):
    return HttpResponse("Hello, world. You're at RNB", headers={"X-Robots-Tag": "noindex"})


def RNBhelp(request):
    return render(request, "RNB/RNBhelp.html")


def RNBteamHelp(request):
    return render(request, "RNB/RNBteamHelp.html")


@login_required
def RNBteamSetup(request, game_id):
    currentGame = get_object_or_404(Game, id=game_id, gameCode="RNB")
    presenter = cast("RNBpresenter", currentGame.presenter())

    if currentGame.host_id != request.user.id or not presenter.isRNBTeamHostSetupEligible():
        messages.error(request, gettext("Only the host can set teams before the game starts."))
        return redirect(reverse("indexListType", kwargs={"listType": "waiting"}))
    if currentGame.gameStatus not in ("WAITING", "AVAILABLE", "PRIVATE"):
        return redirect(reverse("RNB:showRNBgame", kwargs={"game_id": currentGame.id}))

    players = list(currentGame.players.filter(player__isnull=False, is_kicked=False, is_missing=False).select_related("player").order_by("seat_order"))
    if len(players) != currentGame.maxPlayers:
        messages.error(request, gettext("All players must join before teams can be set."))
        return redirect(reverse("indexListType", kwargs={"listType": "waiting"}))

    team_count = currentGame.maxPlayers // 2
    team_options = [(i, "Team " + chr(65 + i)) for i in range(team_count)]
    submitted = {gp.id: gp.teamNumber if gp.teamNumber is not None and 0 <= gp.teamNumber < team_count else idx // 2 for idx, gp in enumerate(players)}

    if request.method == "POST":
        counts = [0] * team_count
        for gp in players:
            try:
                team_number = int(request.POST.get(f"team_{gp.id}", "-1"))
            except (TypeError, ValueError):
                team_number = -1
            submitted[gp.id] = team_number
            if 0 <= team_number < team_count:
                counts[team_number] += 1
        if all(count == 2 for count in counts) and all(0 <= submitted[gp.id] < team_count for gp in players):
            with transaction.atomic():
                for gp in players:
                    if gp.teamNumber != submitted[gp.id]:
                        gp.teamNumber = submitted[gp.id]
                        gp.save(update_fields=["teamNumber"])
                presenter.startGame(request, preserve_team_order=True)
            return redirect(reverse("RNB:showRNBgame", kwargs={"game_id": currentGame.id}))
        messages.error(request, gettext("Each team must have exactly two players."))

    player_rows = [{"gp": gp, "username": gp.player.username, "teamNumber": submitted[gp.id]} for gp in players]
    return render(
        request,
        "RNB/RNBteamSetup.html",
        {
            "gameName": presenter.getGameName(),
            "player_rows": player_rows,
            "team_options": team_options,
        },
    )


def RNBnotBugs(request):
    return render(request, "RNB/RNBnotBugs.html")


def RNBmapHelp(request):
    return render(request, "RNB/RNBmapHelp.html")


def createRNBgame(request):
    # Creating a game must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    return create_rnb_game(request)


def showRNBmap(request, game_id=0):
    try:
        currentGame = Game.objects.get(id=game_id, gameCode="RNB")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    settings_debug = config("RNB_USE_SOURCE_CODE", default=False, cast=bool)

    # Get map data from the game
    startingMap = parse_rnb_map(currentGame.startingMap)

    mapName = "[No Name]"
    mapDescription = "[No description]"
    playerCount = 0
    uniqueID = startingMap[-1].get("UK", -1) if startingMap and isinstance(startingMap[-1], dict) else -1

    if uniqueID >= 0:
        try:
            currentMap = RNBmap.objects.get(uniqueID=uniqueID)
            mapName = currentMap.name
            mapDescription = currentMap.description
            playerCount = currentMap.playerCount
        except RNBmap.DoesNotExist:
            pass

    showPlayerCountWarning = playerCount != currentGame.maxPlayers

    returnData = {
        "settingsDebug": settings_debug,
        "startingMap": startingMap,  # Pass map data directly
        "gameID": game_id,
        "gameName": currentGame.gameName if currentGame.gameName else f"RNB Game {game_id}",
        "mapName": mapName,
        "mapDescription": mapDescription,
        "playerCount": playerCount,
        "showPlayerCountWarning": showPlayerCountWarning,
    }

    return render(request, "RNB/showRNBmapPage.html", returnData)


def RNBmapEditor(request, game_id=0):
    return render(
        request,
        "RNB/RNBmapEditor.html",
        {
            "gameID": game_id,
            "settingsDebug": config("RNB_USE_SOURCE_CODE", default=False, cast=bool),
            "username": request.user.username,
        },
    )


def showRNBgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "RNB",
        default_zoom=24,
        settings_debug_key="RNB_USE_SOURCE_CODE",
        clear_chat_notification=False,
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("RNBpresenter", currentGame.presenter())
    user_gp = result["user_gp"]
    username = request.user.username

    returnData = {**result["base_data"]}
    # RNB uses gameDataB64 instead of gameData
    returnData["gameDataB64"] = returnData.pop("gameData")
    currentPlayersArr = []
    if currentGame.phase in rfRNB.MAIN_PHASES:
        #currentPlayersArr = json.dumps(currentGame.serverCurrentPlayerNamesInTurnOrder if len(currentGame.serverCurrentPlayerNamesInTurnOrder) > 0 else [presenter.getAllPlayersOrderedySeatInArray(False, True)[0]])
        currentPlayersArr = json.dumps(presenter.getRemainingTurnOrderNames())


        # The below is meant to handle the case where the turn order is empty during a main phase but gameData exists
        # This can happen if the game is loaded from a saved state where the turn order was not properly saved
        # It is an attempt to fix the game eg going back to start of movement phase, but with just player A current again
        #if len(currentGame.serverCurrentPlayerNamesInTurnOrder) > 0:
        #    currentPlayersArr = json.dumps(currentGame.serverCurrentPlayerNamesInTurnOrder)
        #elif currentGame.gameData:
        #    # Turn order is empty during a main phase but gameData exists, meaning all
        #    # players already submitted their moves and the client failed to save the
        #    # phase transition (e.g. crash, network error). Auto-advance to the
        #    # conflict-decision phase that follows this main phase.
        #    next_phase = currentGame.phase + 1
        #    if next_phase == rfRNB.MAX_PHASE_REACHED:
        #        next_phase = rfRNB.PHASE_CONFLICT_PRODUCTION_DECISION
        #        currentGame.turn += 1
        #    currentGame.phase = next_phase
        #    all_non_bot_names = []
        #    for gp in currentGame.players.all():
        #        if not gp.is_missing:
        #            all_non_bot_names.append(gp.player.username)
        #    presenter.setCurrentPlayersFromArrInTurnOrder(all_non_bot_names)
        #    currentPlayersArr = json.dumps(all_non_bot_names)
        #else:
        #    currentPlayersArr = json.dumps([presenter.getAllPlayersOrderedySeatInArray(False, True)[0]])
    elif currentGame.phase in rfRNB.ALL_PHASE_CONFLICTS:
        currentPlayersArr = json.dumps(presenter.getArrayOfIsCurrentPlayers())

    startingMap = parse_rnb_map(currentGame.startingMap)

    mapName = "[No map name found]"
    mapDescription = "[No map description found]"
    uniqueID = startingMap[-1].get("UK", -1) if startingMap and isinstance(startingMap[-1], dict) else -1

    if uniqueID >= 0:
        try:
            currentMap = RNBmap.objects.get(uniqueID=uniqueID)
            mapName = currentMap.name
            mapDescription = currentMap.description
        except RNBmap.DoesNotExist:
            pass

    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "pov": -99,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(False, False)),
            "currentPlayers": currentPlayersArr,
            "startingMap": startingMap,
            "mapName": mapName,
            "mapDescription": mapDescription,
            "preferredRNBoptions": [-1, 1],
            "teamNumbers": presenter.getRNBTeamNumbers(),
        }
    )

    if not result["is_authenticated"]:
        return render(request, "RNB/showRNBgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -9

    profile_options = getattr(result["user_profile"], "preferredRNBoptions", "") or ""
    preferredRNBoptions = json.loads(profile_options) if profile_options else [-1, 1]
    if len(preferredRNBoptions) < 2:
        preferredRNBoptions.extend([-1] * (2 - len(preferredRNBoptions)))
    if len(preferredRNBoptions) < 3:
        preferredRNBoptions.extend([0] * (3 - len(preferredRNBoptions)))

    # Check the default for playerAid
    if preferredRNBoptions[1] == -1:
        preferredRNBoptions[1] = 1

    returnData["preferredRNBoptions"] = preferredRNBoptions

    # RNB uses presenter.removeChatNotification + currentGame.save()
    # Also check all players including kicked for chat notifications
    all_gps_including_kicked = list(currentGame.players.select_related("player").all())
    chat_notify_ids_all = {gp.player.id for gp in all_gps_including_kicked if gp.player and gp.has_chat_notification}
    if request.user.id in chat_notify_ids_all:
        returnData["chatNotification"] = True
        presenter.removeChatNotification(request.user)
        currentGame.save()

    if not result["is_involved"]:
        return render(request, "RNB/showRNBgame.html", returnData)

    returnData.update(result["involved_data"])
    returnData.update(
        {
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(username),
            "allStackData": getAllCurrentStackMoves(currentGame),
            "trade": currentGame.playerTradeData,
        }
    )

    ### NEW GAME
    if not currentGame.gameData or currentGame.gameData == "":
        displayNames = ""
        if "SHADOW" in presenter.getAllPlayersOrderedySeatInArray():
            displayNames = user_gp.notes if user_gp else ""
            if user_gp:
                user_gp.notes = ""
                user_gp.save()
            returnData["notes"] = ""

        returnData["displayNames"] = displayNames
        # &c Jumpstart: the player who suggested the game (the creator) adds the first good
        returnData["creatorName"] = currentGame.creator.username if currentGame.creator else ""

    return render(request, "RNB/showRNBgame.html", returnData)


def processRNBturn(request):
    return process_game_with_mutex(request, _processRNBturn, mutex_prefix="processTurn_")


@login_required()
def _processRNBturn(request):
    # processing a turn must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]
    latest_update = str(jsonData.get("latestUpdate", 0))

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="RNB")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("RNBpresenter", currentGame.presenter())

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if jsonData["action"] in ("saveStackMove", "saveConflictMove"):
        skip_target = jsonData.get("checkName")
        nameToUse = validated_actor_name(request, skip_target or jsonData.get("BKSN"), currentGame)
        if skip_target and skip_target != nameToUse:
            current_players = presenter.getArrayOfIsCurrentPlayers()
            # The keep-player button may act only for the current timed-out seat.
            if (
                latest_update != str(currentGame.latestUpdate)
                or not currentGame.players.filter(player=request.user).exists()
                or not current_players or skip_target != current_players[0]
                or presenter.kickoutRequired() != 2
            ):
                return JsonResponse({"syncError": True})
            nameToUse = skip_target

    #    if jsonData["action"] == "simpleSave":
    #        # Check if old version is older than DB version, and if so, return
    #        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
    #            turn = jsonData.get("turn", "N/A")
    #            phase = jsonData.get("phase", "N/A")
    #            message = (
    #                f"SYNC ERROR IN: RNB simpleSave - gameID: {jsonData['gameID']} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} "
    #                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
    #                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
    #            )
    #            SN_sendAdminErrorMessage(message)
    #            return JsonResponse({"syncError": True}, safe=False)
    #
    #        # currentGame.gameDataBLOB = jsonData["data"]
    #        currentGame.gameData = jsonData["data"]
    #        currentGame.turn = jsonData["turn"]
    #        currentGame.phase = jsonData["phase"]
    #
    #        # newVer = (int(currentGame.latestUpdate) % 1000) + 1
    #        # currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
    #
    #        # SAVE BEFORE NOTIFICATIONS
    #        currentGame.save()
    #
    #        response_data = {
    #            "completed": True,
    #            # "latestUpdate": currentGame.latestUpdate,
    #        }
    #
    #        return JsonResponse(response_data, safe=False)

    # el
    if jsonData["action"] == "saveGame":
        return performSaveGame(request, currentGame, jsonData)

    # END SAVE / CREATE

    elif jsonData["action"] == "saveStackMove":
        #time.sleep(7)
        # We don't mind if we are "out of sync" as moves will only get processed in server order anyway
        # But we can reject earlier moves that are prior to the game's current state
        savingTurn = jsonData["turn"]
        savingPhase = jsonData["phase"]
        if savingTurn < currentGame.turn or (savingTurn == currentGame.turn and rnbPhaseOrder(savingPhase) < rnbPhaseOrder(currentGame.phase)):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = f"RNB saveStackMove turn/phase Error: DB turn: {currentGame.turn}/{currentGame.phase} >> later than >> {savingTurn}/{savingPhase} Game: RNB id: {currentGame.id}, save -- user: {request.user.username}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Remove flex time
        SF_updateFlexiTime(
            currentGame,
            currentGame.latestUpdate,
            int(time.time()) * 1000,
            nameToUse,
            currentGame.kickoutDuration,
        )

        # First, ALWAYS add the conflict preset move
        if jsonData["conflictPresetData"] != "":
            conflictPresetMoves = PdecompressData(jsonData["conflictPresetData"])
            for conflictPresetMove in conflictPresetMoves:
                conflictPresetMove["status"] = "pending"
                PaddMoveToPlayer(currentGame, nameToUse, conflictPresetMove)

        # Next, ALWAYS add in any phase skips
        for mainPhaseSkipData in jsonData["mainPhaseSkipsData"]:
            newMoveEntry = {
                "turn": mainPhaseSkipData[0],
                "phase": mainPhaseSkipData[1],
                "actionStack": "SKIP",
                "status": "pending",
                "knownArrayLengths": jsonData["knownArrayLengths"],
                "knownFinalHistoryidx": jsonData["knownFinalHistoryidx"],
                "playerIndex": jsonData["playerIndex"],
                "expectedResPreProduction": jsonData["expectedResPreProduction"],
            }
            PaddMoveToPlayer(currentGame, nameToUse, newMoveEntry)

        # Next, we can clear out old data
        PclearPastMoveData(currentGame)

        # If the client and server both agree that this person is first, then the browser will only allow valid moves
        # So it must be a valid move. So update the game with the ALREADY PROCESSED game data, and move on
        current_players = presenter.getRemainingTurnOrderNames()
        if jsonData["isCurrent"] and (current_players and presenter.rnbCanActForQueueHead(current_players[0], nameToUse) and int(currentGame.latestUpdate) == int(jsonData["latestUpdate"])):
            # Perform most of a normal save
            db_latest_update = currentGame.latestUpdate
            latest_update = jsonData.get("latestUpdate", 0)
            game_id = currentGame.id
            presenter = cast("RNBpresenter", currentGame.presenter())

            gameDataB64 = jsonData["gameDataB64"]
            # raw_binary = base64.b64decode(gameDataStr)
            # currentGame.gameDataBLOB = raw_binary
            currentGame.gameData = gameDataB64
            currentGame.turn = jsonData["turn"]
            currentGame.phase = jsonData["phase"]

            oldVer = db_latest_update
            newVer = (int(db_latest_update) % 1000) + 1
            currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

            # NO! This sets ALL POSSIBLE player to is_current, which triggers emails.
            presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], acting_username=nameToUse, old_latest_update=oldVer, current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
            _validateTurnOrderTransition(
                presenter.getRemainingTurnOrderNames(),
                jsonData["allRemainingPlayersInTurnOrder"],
                nameToUse,
                currentGame.id,
                request.user.username,
                jsonData["turn"],
                jsonData["phase"],
                "saveStackMove",
            )
            presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))
            remaining_players = presenter.getRemainingTurnOrderNames()

            # Set transaction lock for client-side recovery
            transaction_id = uuid.uuid4().hex
            currentGame.transactionID = transaction_id

            ################ REWIND EVERY SAVE #######################
            # Don't save rewind if all players have moved - wait for client to process phase
            if jsonData["saveRewind"] and len(remaining_players) > 0:
                doSaveRewind(currentGame, jsonData)

            ################ END REWIND EVERY SAVE #######################
            # Single save: transactionID + rewindData (and any earlier game-level changes)

            presenter.clearKickoutVotes()

            currentGame.save()

            # If the client disconnects before completing stack processing,
            # notify the waiting players after a delay so the game doesn't freeze silently.
            schedule(
                "Lobby.sharedFunctions.sharedNotifications.SN_notifyStuckRNBTransaction",
                currentGame.id,
                transaction_id,
                request.user.username,
                next_run=timezone.now() + timedelta(minutes=5),
                repeats=-1,  # Neg repeats for delete
                schedule_type="O",
            )

            # time.sleep(10)
            # print(f"servNames: {currentGame.serverCurrentPlayerNamesInTurnOrder} len: {len(currentGame.serverCurrentPlayerNamesInTurnOrder)}")

            # Now get the NEXT set of moves -- and set the next player's stack to current
            if len(remaining_players) > 0:
                setPlayerStackToCurrent(currentGame, remaining_players[0])

            # Notify the next current player(s) NOW, in case the submitting client disconnects before
            # completing saveAndUpdateNotifictionsAfterStack. The notification is a 2-minute validated
            # task, so when the client DOES complete normally the second save bumps latestUpdate and
            # this earlier task self-invalidates (no double notification). When all players have moved
            # (empty list) there is no next player yet, so nothing is scheduled here.
            loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            nextCurrentPlayers = jsonData["allIsCurrentPlayers"]
            if len(nextCurrentPlayers) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions:
                playerListToNotify = [p for p in nextCurrentPlayers if p.strip() not in {request.user.username, "RnbBot"}]
                if len(playerListToNotify) > 0:
                    presenter.sendYourTurnNotification(
                        "RNB",
                        playerListToNotify,
                        currentGame.id,
                        presenter.getGameName(),
                        currentGame,
                        oldVer,
                    )

            response_data = {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "savingFromStackMove": True,
                "allStackData": getAllCurrentStackMoves(currentGame),
                # "nextPhase": len(currentGame.serverCurrentPlayerNamesInTurnOrder) == 0,
                "stackCurrentPlayers": remaining_players,
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
                "gameDataB64": currentGame.gameData,
                "transactionID": transaction_id,
            }

            return JsonResponse(response_data, safe=False)

        # Otherwise, You are not current in BOTH server and browser.
        # But if you are the current player on the SERVER, thenn proceed for immediate processing
        # If you are current player on SERVER, the client must have missed an update
        # So return the mvoe for immediate client-side verification
        if current_players and presenter.rnbCanActForQueueHead(current_players[0], nameToUse) and int(currentGame.latestUpdate) == int(jsonData["latestUpdate"]):
            # First save the move in case the return somehow fails
            newMoveEntry = {
                "turn": jsonData["turn"],
                "phase": jsonData["phase"],
                "actionStack": jsonData["actionStack"],
                "status": "current",
                "knownArrayLengths": jsonData["knownArrayLengths"],
                "knownFinalHistoryidx": jsonData["knownFinalHistoryidx"],
                "playerIndex": jsonData["playerIndex"],
                "expectedResPreProduction": jsonData["expectedResPreProduction"],
            }
            PaddMoveToPlayer(currentGame, nameToUse, newMoveEntry)

            response_data = {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "immediateProcess": True,
                "allStackData": getAllCurrentStackMoves(currentGame),
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
                # "gameDataB64": base64.b64encode(currentGame.gameDataBLOB or b"").decode("utf-8")
                "gameDataB64": currentGame.gameData,
            }

            return JsonResponse(response_data, safe=False)

        # Otherwise, you are not a current player. So just return confirmation of saved-for-later
        newMoveEntry = {
            "turn": jsonData["turn"],
            "phase": jsonData["phase"],
            "actionStack": jsonData["actionStack"],
            "status": "pending",
            "knownArrayLengths": jsonData["knownArrayLengths"],
            "knownFinalHistoryidx": jsonData["knownFinalHistoryidx"],
            "playerIndex": jsonData["playerIndex"],
            "expectedResPreProduction": jsonData["expectedResPreProduction"],
        }
        PaddMoveToPlayer(currentGame, nameToUse, newMoveEntry)

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "savedMoveForLater": True,
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
            "gameDataB64": currentGame.gameData,
        }

        return JsonResponse(response_data, safe=False)

    # End stack move

    elif jsonData["action"] == "savePrePhaseMain":
        # We don't mind if we are "out of sync" as moves will only get processed in server order anyway
        # But we can reject earlier moves that are prior to the game's current state
        savingTurn = jsonData["turn"]
        savingPhase = jsonData["phase"]
        if savingTurn < currentGame.turn or (savingTurn == currentGame.turn and rnbPhaseOrder(savingPhase) < rnbPhaseOrder(currentGame.phase)):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = f"RNB saveStackMove turn/phase Error: DB turn: {currentGame.turn}/{currentGame.phase} >> later than >> {savingTurn}/{savingPhase} Game: RNB id: {currentGame.id}, save -- user: {request.user.username}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        nameToUse = request.user.username
        if is_game_admin(request.user) or is_super_user(request.user):
            nameToUse = jsonData["BKSN"]

        # First, ALWAYS add the conflict preset move
        if jsonData["conflictPresetData"] != "":
            conflictPresetMoves = PdecompressData(jsonData["conflictPresetData"])
            for conflictPresetMove in conflictPresetMoves:
                conflictPresetMove["status"] = "pending"
                PaddMoveToPlayer(currentGame, nameToUse, conflictPresetMove)

        # Next, ALWAYS add in any phase skips
        for mainPhaseSkipData in jsonData["mainPhaseSkipsData"]:
            newMoveEntry = {
                "turn": mainPhaseSkipData[0],
                "phase": mainPhaseSkipData[1],
                "actionStack": "SKIP",
                "status": "pending",
                "knownArrayLengths": jsonData["knownArrayLengths"],
                "knownFinalHistoryidx": jsonData["knownFinalHistoryidx"],
                "playerIndex": jsonData["playerIndex"],
                "expectedResPreProduction": jsonData["expectedResPreProduction"],
            }
            PaddMoveToPlayer(currentGame, nameToUse, newMoveEntry)

        # Next, we can clear out old data
        PclearPastMoveData(currentGame)

        # Now save the preset main phase
        newMoveEntry = {
            "turn": jsonData["futureTurn"],
            "phase": jsonData["futurePhase"],
            "actionStack": jsonData["actionStack"],
            "status": "pending",
            "knownArrayLengths": jsonData["knownArrayLengths"],
            "knownFinalHistoryidx": jsonData["knownFinalHistoryidx"],
            "playerIndex": jsonData["playerIndex"],
            "expectedResPreProduction": jsonData["expectedResPreProduction"],
        }
        PaddMoveToPlayer(currentGame, nameToUse, newMoveEntry)

        # A production preset carries its production setup choices as a separate move for the setup phase
        if jsonData.get("setupActionStack", ""):
            PaddMoveToPlayer(currentGame, nameToUse, {**newMoveEntry, "phase": rfRNB.PHASE_PRODUCTION_SETUP_TO, "actionStack": jsonData["setupActionStack"]})

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "savedMoveForLater": True,
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
            "gameDataB64": currentGame.gameData,
        }

        return JsonResponse(response_data, safe=False)
    # End savePrePhaseMain

    elif jsonData["action"] == "saveConflictMove":
        # We don't mind if we are "out of sync" as moves will only get processed in server order anyway
        # But we can reject earlier moves that are prior to the game's current state
        savingTurn = jsonData["turn"]
        savingPhase = jsonData["phase"]
        if savingTurn < currentGame.turn or (savingTurn == currentGame.turn and rnbPhaseOrder(savingPhase) < rnbPhaseOrder(currentGame.phase)):
            message = f"RNB saveConflictMove turn/phase Error: DB turn: {currentGame.turn}/{currentGame.phase} >> later than >> {savingTurn}/{savingPhase} Game: RNB id: {currentGame.id}, save -- user: {request.user.username}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Remove flex time
        SF_updateFlexiTime(
            currentGame,
            currentGame.latestUpdate,
            int(time.time()) * 1000,
            nameToUse,
            currentGame.kickoutDuration,
        )

        # First, ALWAYS add the conflict preset move, UNLESS saving into a main phase
        if jsonData["conflictPresetData"] != "" and jsonData["phase"] not in rfRNB.MAIN_PHASES:
            conflictPresetMove = PdecompressData(jsonData["conflictPresetData"])
            conflictPresetMove["status"] = "pending"
            PaddMoveToPlayer(currentGame, nameToUse, conflictPresetMove)

        # Next, we can clear out old data
        PclearPastMoveData(currentGame)

        # If you are saving INTO a conflict decision phase, then you must NOT be calling conflict.
        # So save your move, and return all moves for immediate client-side verification
        print(f"SAVING PHASE: {savingPhase}")
        if savingPhase in rfRNB.PHASE_CONFLICT_DECISIONS:
            presenter.reduceCurrentPlayersUsingArray(jsonData["clientNextPlayerNames"], current_player_seats=jsonData.get("clientNextPlayerSeats"))

            response_data = {
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "checkAnyRemainingConflictDecicions": True,
                "allStackData": getAllCurrentStackMoves(currentGame),
                "isCurrentPlayersArr": presenter.getArrayOfIsCurrentPlayers(),
                # "gameDataB64": base64.b64encode(currentGame.gameDataBLOB or b"").decode("utf-8")
            }
            return JsonResponse(response_data, safe=False)

        # Else if we are saving INTO a PRAYIUNG / TO phase, it is a single player single move, single next
        if savingPhase in (rfRNB.PHASE_CONFLICT_PRAYINGS + rfRNB.PHASE_CONFLICT_TURN_ORDERS):
            # Set transaction lock for client-side recovery
            transaction_id = uuid.uuid4().hex
            currentGame.transactionID = transaction_id
            # Perform most of a normal save
            # (schedule() call added after save below)
            db_latest_update = currentGame.latestUpdate
            latest_update = jsonData.get("latestUpdate", 0)
            game_id = currentGame.id
            presenter = cast("RNBpresenter", currentGame.presenter())

            # Check if old version is older than DB version, and if so, return
            if str(latest_update) != str(db_latest_update):
                turn = jsonData.get("turn", "N/A")
                phase = jsonData.get("phase", "N/A")
                message = (
                    f"SYNC ERROR IN: RNB save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                    f"- DB_LU: {db_latest_update} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                    f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
                )
                SN_sendAdminErrorMessage(message)
                return JsonResponse({"syncError": True}, safe=False)

            gameDataB64 = jsonData["gameDataB64"]
            # raw_binary = base64.b64decode(gameDataStr)
            # currentGame.gameDataBLOB = raw_binary
            currentGame.gameData = gameDataB64
            currentGame.turn = jsonData["turn"]
            currentGame.phase = jsonData["phase"]

            oldVer = db_latest_update
            newVer = (int(db_latest_update) % 1000) + 1
            currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

            presenter.setCurrentPlayersFromArrInTurnOrder([jsonData["nextSinglePlayerUsername"]], acting_username=nameToUse, old_latest_update=oldVer, current_player_seats=(jsonData.get("allRemainingPlayerSeats") or [])[:1])
            _validateTurnOrderTransition(
                presenter.getRemainingTurnOrderNames(),
                jsonData["allRemainingPlayersInTurnOrder"],
                nameToUse,
                currentGame.id,
                request.user.username,
                jsonData["turn"],
                jsonData["phase"],
                "saveConflictMove(praying/TO)",
            )
            presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))

            # NO NOTIFICATIONS - COULD BE MORE STACK TO PROCESS

            ################ REWIND EVERY SAVE #######################
            # Don't save rewind if all players have moved - wait for client to process phase
            if jsonData["saveRewind"]:  # and len(presenter.getRemainingTurnOrderNames()) > 0:
                doSaveRewind(currentGame, jsonData)

            ################ END REWIND EVERY SAVE #######################

            presenter.clearKickoutVotes()

            _cancel_all_trades_on_turn_submit(currentGame, nameToUse)

            currentGame.save()

            schedule(
                "Lobby.sharedFunctions.sharedNotifications.SN_notifyStuckRNBTransaction",
                currentGame.id,
                transaction_id,
                request.user.username,
                next_run=timezone.now() + timedelta(minutes=5),
                repeats=-1,  # Neg repeats for delete
                schedule_type="O",
            )

            response_data = {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "savingFromStackMove": True,
                "allStackData": getAllCurrentStackMoves(currentGame),
                # "nextPhase": len(currentGame.serverCurrentPlayerNamesInTurnOrder) == 0,
                "isCurrentPlayersArr": presenter.getArrayOfIsCurrentPlayers(),
                "transactionID": transaction_id,
            }

            return JsonResponse(response_data, safe=False)

        # Set transaction lock for client-side recovery
        transaction_id = uuid.uuid4().hex
        currentGame.transactionID = transaction_id

        # Otherwise, you are saving INTO the start of a new main phase
        # Perform most of a normal save
        db_latest_update = currentGame.latestUpdate
        latest_update = jsonData.get("latestUpdate", 0)
        game_id = currentGame.id
        presenter = cast("RNBpresenter", currentGame.presenter())

        # Check if old version is older than DB version, and if so, return
        if str(latest_update) != str(db_latest_update):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: RNB save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {db_latest_update} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        gameDataB64 = jsonData["gameDataB64"]
        # raw_binary = base64.b64decode(gameDataStr)
        # currentGame.gameDataBLOB = raw_binary
        currentGame.gameData = gameDataB64
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        oldVer = db_latest_update
        newVer = (int(db_latest_update) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        presenter.setCurrentPlayersFromArrInTurnOrder([jsonData["nextSinglePlayerUsername"]], acting_username=nameToUse, old_latest_update=oldVer, current_player_seats=(jsonData.get("allRemainingPlayerSeats") or [])[:1])
        _validateTurnOrderTransition(
            presenter.getRemainingTurnOrderNames(),
            jsonData["allRemainingPlayersInTurnOrder"],
            nameToUse,
            currentGame.id,
            request.user.username,
            jsonData["turn"],
            jsonData["phase"],
            "saveConflictMove(TO)",
        )
        presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))

        # NO NOTIFICATIONS - COULD BE MORE STACK TO PROCESS

        ################ REWIND EVERY SAVE #######################
        # Don't save rewind if all players have moved - wait for client to process phase
        if jsonData["saveRewind"]:  # and len(presenter.getRemainingTurnOrderNames()) > 0:
            doSaveRewind(currentGame, jsonData)

        ################ END REWIND EVERY SAVE #######################

        presenter.clearKickoutVotes()

        currentGame.save()

        schedule(
            "Lobby.sharedFunctions.sharedNotifications.SN_notifyStuckRNBTransaction",
            currentGame.id,
            transaction_id,
            request.user.username,
            next_run=timezone.now() + timedelta(minutes=5),
            repeats=-1,  # Neg repeats for delete
            schedule_type="O",
        )

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "savingFromStackMove": True,
            "allStackData": getAllCurrentStackMoves(currentGame),
            # "nextPhase": len(currentGame.serverCurrentPlayerNamesInTurnOrder) == 0,
            "isCurrentPlayersArr": presenter.getArrayOfIsCurrentPlayers(),
            "transactionID": transaction_id,
        }

        return JsonResponse(response_data, safe=False)

    # End conflict move

    elif jsonData["action"] == "saveConflictPreset":
        # We don't mind if we are "out of sync" as moves will only get processed in server order anyway
        # But we can reject earlier moves that are prior to the game's current state
        savingTurn = jsonData["turn"]
        savingPhase = jsonData["phase"]
        if savingTurn < currentGame.turn or (savingTurn == currentGame.turn and rnbPhaseOrder(savingPhase) < rnbPhaseOrder(currentGame.phase)):
            message = f"RNB saveConflictMove turn/phase Error: DB turn: {currentGame.turn}/{currentGame.phase} >> later than >> {savingTurn}/{savingPhase} Game: RNB id: {currentGame.id}, save -- user: {request.user.username}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        nameToUse = request.user.username
        if is_game_admin(request.user) or is_super_user(request.user):
            nameToUse = jsonData["BKSN"]

        conflictPresetMove = PdecompressData(jsonData["conflictPresetData"])
        conflictPresetMove["status"] = "pending"
        PaddMoveToPlayer(currentGame, nameToUse, conflictPresetMove)

        currentGame.save()

        response_data = {
            "savedConflictPreset": True,
            "gameDataB64": currentGame.gameData,
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
        }

        return JsonResponse(response_data, safe=False)

    elif jsonData["action"] == "saveAndUpdateNotifictionsAfterStack":
        db_latest_update = currentGame.latestUpdate
        latest_update = jsonData.get("latestUpdate", 0)
        game_id = currentGame.id
        presenter = cast("RNBpresenter", currentGame.presenter())
        # Check if old version is older than DB version, and if so, return
        if str(latest_update) != str(db_latest_update):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: RNB save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {db_latest_update} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Clear transaction lock (idempotent: if already cleared, just proceed)
        client_transaction_id = jsonData.get("transactionID", "")
        if currentGame.transactionID and client_transaction_id and currentGame.transactionID == client_transaction_id:
            currentGame.transactionID = ""

        nameToUse = request.user.username
        if is_game_admin(request.user) or is_super_user(request.user):
            nameToUse = jsonData["BKSN"]

        gameDataB64 = jsonData["gameDataB64"]
        # raw_binary = base64.b64decode(gameDataStr)
        # currentGame.gameDataBLOB = raw_binary
        currentGame.gameData = gameDataB64
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        oldVer = db_latest_update
        newVer = (int(db_latest_update) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], acting_username=nameToUse, old_latest_update=oldVer, current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
        presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))

        # Next, we can clear out old data
        PclearPastMoveData(currentGame)

        # If the current player needs to fix their move, clear out their future moves
        if jsonData["currentPlayerNeedsToFixMove"]:
            PdeleteAllOtherMovesForInterferedWithPlayer(currentGame, jsonData["allRemainingPlayersInTurnOrder"][0])

        # SAVE BEFORE NOTIFICATIONS
        currentGame.save()

        if jsonData["status"] == "FINISHED":
            presenter.endGame(
                request,
                jsonData["winnerUsername"],
                jsonData["finalPositions"],
                (jsonData.get("tournamentData") if jsonData.get("tournamentData") else []),
                jsonData["gameID"],
                jsonData["winningPlayerScore"],
                winnerSeat=jsonData.get("winnerSeat"),
            )

        # Only notify if game still running
        else:
            # Send Notifications
            # Next player either needs to move OR fix a move
            loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            allIsCurrentPlayers = jsonData["allIsCurrentPlayers"]
            if len(allIsCurrentPlayers) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
                playerListToNotify = [p for p in allIsCurrentPlayers if p.strip() not in {request.user.username, "RnbBot"}]
                if len(playerListToNotify) > 0:
                    if jsonData["currentPlayerNeedsToFixMove"]:
                        start_time = timezone.now() + timedelta(minutes=2)
                        schedule(
                            "Lobby.sharedFunctions.sharedNotifications.SN_sendFixNextTurnNotificationWithValidation",
                            "RNB",
                            playerListToNotify[0],
                            currentGame.id,
                            presenter.getGameName(),
                            currentGame.latestUpdate,
                            currentGame.turn,
                            currentGame.phase,
                            next_run=start_time,
                            repeats=-1,  # Neg repeats for delete
                            schedule_type="O",
                        )
                    else:
                        presenter.sendYourTurnNotification(
                            "RNB",
                            playerListToNotify,
                            currentGame.id,
                            presenter.getGameName(),
                            currentGame,
                            oldVer,
                        )
            # Pending players CAN pre-move -- but DON'T notify if a premove is already set
            pendingPlayersArr = jsonData["pendingPlayersArr"]
            if len(pendingPlayersArr) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
                pendingPlayersArrToNotify = [pName.strip() for pName in pendingPlayersArr if pName.strip() not in {request.user.username, "RnbBot"} and not presenter.playerHasPreMove(pName.strip())]

                if len(pendingPlayersArrToNotify) > 0:
                    pending_key = f"{currentGame.turn}:{currentGame.phase}"
                    if currentGame.autoMoves != pending_key:
                        currentGame.autoMoves = pending_key
                        currentGame.save()
                        start_time = timezone.now() + timedelta(minutes=10)
                        schedule(
                            "Lobby.sharedFunctions.sharedNotifications.SN_sendPendingRNBturnNotificationWithValidation",
                            "RNB",
                            pendingPlayersArrToNotify,
                            currentGame.id,
                            presenter.getGameName(),
                            currentGame.latestUpdate,
                            currentGame.turn,
                            currentGame.phase,
                            next_run=start_time,
                            repeats=-1,  # Neg repeats for delete
                            schedule_type="O",
                        )

            ################ REWIND EVERY SAVE #######################

            doSaveRewind(currentGame, jsonData)

        ################ END REWIND EVERY SAVE #######################

        presenter.clearKickoutVotes()

        currentGame.save()

        # time.sleep(10)

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "savingFromStackMove": False,
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
        }

        return JsonResponse(response_data, safe=False)

    elif jsonData["action"] == "cancelPresetMoves":
        # We don't mind if we are "out of sync" as moves will only get processed in server order anyway
        # But we can reject earlier moves that are prior to the game's current state
        savingTurn = jsonData["turn"]
        savingPhase = jsonData["phase"]
        if savingTurn < currentGame.turn or (savingTurn == currentGame.turn and rnbPhaseOrder(savingPhase) < rnbPhaseOrder(currentGame.phase)):
            message = f"RNB saveConflictMove turn/phase Error: DB turn: {currentGame.turn}/{currentGame.phase} >> later than >> {savingTurn}/{savingPhase} Game: RNB id: {currentGame.id}, save -- user: {request.user.username}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        nameToUse = request.user.username
        if is_game_admin(request.user) or is_super_user(request.user):
            nameToUse = jsonData["BKSN"]

        presenter.cancelPreMovesForPlayer(nameToUse, jsonData["startingTurn"], jsonData["startingPhase"])

        response_data = {
            "deletedMoves": True,
            "gameDataB64": currentGame.gameData,
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
        }

        return JsonResponse(response_data, safe=False)

    elif jsonData["action"] == "resign":
        # Always do this
        _missingPlayer = User.objects.get(username=request.user.username)
        presenter.addMissingPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)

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

    elif jsonData["action"] == "loadRewind":
        if str(latest_update) != str(currentGame.latestUpdate):
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: RNB loadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        if not currentGame.rewindData or currentGame.rewindData == "[]" or len(currentGame.rewindData) == 0:
            return JsonResponse(
                {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )

        currentRewindDataArray = json.loads(currentGame.rewindData)

        if not currentRewindDataArray or len(currentRewindDataArray) == 0:
            return JsonResponse(
                {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )

        # Firstly, wipe all move Data
        PwipeAllMoveData(currentGame)

        # Rewinding undoes every trade proposal made since the saved point
        currentGame.playerTradeData = ""

        loadDatab64 = currentRewindDataArray.pop() if currentRewindDataArray else ""

        # Decode the Base64 string from the rewind list into raw bytes for the BLOB field
        # load_data_bytes = base64.b64decode(loadDatab64) if loadDatab64 != "" else b""
        # db_blob_bytes = (
        #    bytes(currentGame.gameDataBLOB) if currentGame.gameDataBLOB else b""
        # )

        while (
            len(currentRewindDataArray) > 0
            # and load_data_bytes == bytes(currentGame.gameDataBLOB)
            and loadDatab64 == currentGame.gameData
        ):
            loadDatab64 = currentRewindDataArray.pop()
            # load_data_bytes = base64.b64decode(loadDatab64)

        currentGame.gameData = loadDatab64 if loadDatab64 != "" else ""

        # currentGame.rewindTempData = json.dumps(loadDataArr)
        currentGame.rewindTempData = loadDatab64
        currentGame.rewindData = json.dumps(currentRewindDataArray)

        # currentGame.actionRewindAlterConsent()

        presenter.clearKickoutVotes()

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        # rewindHostPossible = currentGame.getRewindHostPossible()

        currentGame.save()

        return JsonResponse(
            {
                "gameDataB64": loadDatab64,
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
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
        presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))

        gameDataB64 = jsonData["gameDataB64"]
        # raw_binary = base64.b64decode(gameDataStr)
        # currentGame.gameDataBLOB = raw_binary
        currentGame.gameData = gameDataB64

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()

        # Send Notifications
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        nextPlayersArr = jsonData["allIsCurrentPlayers"]
        if len(nextPlayersArr) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = [p.strip() for p in nextPlayersArr if p.strip() not in {request.user.username, "RnbBot"}]

            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "RNB",
                    playerListToNotify,
                    currentGame.id,
                    presenter.getGameName(),
                    currentGame,
                    currentGame.latestUpdate,
                )

        pendingPlayersArr = jsonData["pendingPlayersArr"]
        if len(pendingPlayersArr) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = [p.strip() for p in pendingPlayersArr if p.strip() not in {request.user.username, "RnbBot"}]

            if len(playerListToNotify) > 0:
                pending_key = f"{currentGame.turn}:{currentGame.phase}"
                if currentGame.autoMoves != pending_key:
                    currentGame.autoMoves = pending_key
                    currentGame.save()
                    start_time = timezone.now() + timedelta(minutes=10)
                    schedule(
                        "Lobby.sharedFunctions.sharedNotifications.SN_sendPendingRNBturnNotificationWithValidation",
                        "RNB",
                        playerListToNotify,
                        currentGame.id,
                        presenter.getGameName(),
                        currentGame.latestUpdate,
                        currentGame.turn,
                        currentGame.phase,
                        next_run=start_time,
                        repeats=-1,  # Neg repeats for delete
                        schedule_type="O",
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
                f"SYNC ERROR IN: RNB kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Seat index is the stable identity; the name is a stale-tab fallback.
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

    return HttpResponse(status=204)  # No Content


# ===== PLAYER TRADE =====

RNB_HIST_CHOOSE_HOME_TILE = 2
RNB_HIST_PLAYER_TRADE = 41
RNB_LOCATION_DOCKED = 3
RNB_WATER_TRANSPORTER_TYPES = {33, 34, 35}  # raft, rowboat, steamer


def _decompress_rnb_trade_data(raw_trade_data):
    if not raw_trade_data:
        return {"playerTrades": []}
    return json.loads(safe_gzip_decompress(bytearray(base64.b64decode(raw_trade_data))).decode("utf-8"))


def _compress_rnb_trade_data(trade_data):
    return base64.b64encode(gzip.compress(json.dumps(trade_data).encode("utf-8"))).decode("utf-8")


def _decompress_rnb_gamedata(string_to_decompress):
    return json.loads(safe_gzip_decompress(bytearray(base64.b64decode(string_to_decompress))).decode("utf-8"))


def _compress_rnb_gamedata(raw_data):
    return base64.b64encode(gzip.compress(json.dumps(raw_data).encode("utf-8"))).decode("utf-8")


def _get_rnb_home_location(raw_data, player_index):
    """Home bucket location in exported compressed form, e.g. [hex] or [hex, bucket]."""
    if len(raw_data) > 4:
        for entry in reversed(raw_data[4]):
            if entry[0] == RNB_HIST_CHOOSE_HOME_TILE and int(entry[1]) == int(player_index):
                compressed = entry[3]
                if isinstance(compressed, list) and compressed and compressed[0] >= 0:
                    if len(compressed) > 2 and compressed[0] == 7:
                        return [compressed[1]] if compressed[2] == 0 else [compressed[1], compressed[2]]
                    return compressed
    # Legacy saves that stored home markers directly at index 8
    if len(raw_data) > 8 and isinstance(raw_data[8], list):
        for marker in raw_data[8]:
            if int(marker.get("ownerIndex", -1)) == int(player_index):
                location = marker["location"]
                if len(location) > 2 and location[0] == 7:
                    return [location[1]] if location[2] == 0 else [location[1], location[2]]
    return None


def _rnb_transporter_is_on_hex(transporter, hex_id):
    transporter_type = transporter[1]
    location = transporter[2]
    if not location:
        return False
    if transporter_type in RNB_WATER_TRANSPORTER_TYPES:
        # River vertices use [hex] or [hex, vertex]; sea vertices and docks use a -1/3 flag.
        if location[0] == hex_id:
            return True
        if location[0] == -1 and len(location) >= 3 and location[1] == hex_id:
            return True
        if location[0] == RNB_LOCATION_DOCKED and len(location) >= 2 and location[1] == hex_id:
            return True
        return False
    return len(location) >= 2 and location[0] == hex_id


def _rnb_player_has_transporter_on_home(raw_data, player_index, home_location):
    if not home_location or len(raw_data) <= 2:
        return False
    home_hex = home_location[0]
    return any(int(transporter[0]) == int(player_index) and _rnb_transporter_is_on_hex(transporter, home_hex) for transporter in raw_data[2])


def _rnb_resource_is_on_home(location, home_hex, transporters, player_index):
    if not location:
        return False
    # Bucket IDs beyond 0 are still on the home tile.
    if location[0] == home_hex:
        return True
    # Goods on your own transporter count as being on the tile it is on.
    if location[0] == -1 and len(location) == 2:
        transporter_id = location[1]
        return (
            isinstance(transporter_id, int)
            and 0 <= transporter_id < len(transporters)
            and int(transporters[transporter_id][0]) == int(player_index)
            and _rnb_transporter_is_on_hex(transporters[transporter_id], home_hex)
        )
    return False


def _rnb_validate_trade_resources(resources, res_ids, home_location, transporters, player_index):
    if not isinstance(res_ids, list):
        return False
    home_hex = home_location[0]
    seen = set()
    for rid in res_ids:
        if not isinstance(rid, int) or isinstance(rid, bool) or rid < 0 or rid >= len(resources):
            return False
        location = resources[rid][1]
        if rid in seen or not _rnb_resource_is_on_home(location, home_hex, transporters, player_index):
            return False
        seen.add(rid)
    return True


def _rnb_trade_option_enabled(currentGame):
    loaded_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    return rfRNB.SO_TRADE in loaded_options


def _broadcast_trade_update(game_id):
    """Trade WS broadcasts are handled client-side via WS.broadcastTradeUpdate()."""
    pass


def _get_player_idx_from_name(presenter, name):
    all_names = presenter.getAllPlayersOrderedySeatInArray(False, True)
    for i, n in enumerate(all_names):
        if n == name:
            return i
    return None


def _cancel_trades_for_player(trade_data, player_index):
    original_len = len(trade_data["playerTrades"])
    trade_data["playerTrades"] = [
        t for t in trade_data["playerTrades"]
        if t[0] != player_index and t[1] != player_index
    ]
    return len(trade_data["playerTrades"]) != original_len


def _remove_matching_trades(trade_data, proposer_idx, acceptor_idx, offered_res_ids, requested_res_ids):
    """Drop the specific offer so a stale accept does not leave a dead trade on the board."""
    trades = trade_data.get("playerTrades", [])
    trade_data["playerTrades"] = [
        t
        for t in trades
        if not (len(t) >= 5 and t[0] == proposer_idx and t[1] == acceptor_idx and t[2] == offered_res_ids and t[3] == requested_res_ids)
    ]
    return len(trade_data["playerTrades"]) != len(trades)


def _stale_trade_error(currentGame, trade_data, proposer_idx, acceptor_idx, offered_res_ids, requested_res_ids, message):
    """Remove a trade that can no longer be fulfilled and return the updated trade data."""
    _remove_matching_trades(trade_data, proposer_idx, acceptor_idx, offered_res_ids, requested_res_ids)
    currentGame.playerTradeData = _compress_rnb_trade_data(trade_data)
    currentGame.save()
    return JsonResponse({"tradeError": message, "playerTradeData": currentGame.playerTradeData}, safe=False)


@login_required()
def processRNBtrade(request):
    return process_game_with_mutex(request, _processRNBtrade, mutex_prefix="processTurn_")


def _processRNBtrade(request):
    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="RNB")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("RNBpresenter", currentGame.presenter())

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    raw_data = _decompress_rnb_gamedata(currentGame.gameData)
    trade_data = _decompress_rnb_trade_data(currentGame.playerTradeData or "")

    action = jsonData["action"]

    if action == "proposeTrade":
        return _handle_rnb_propose_trade(request, currentGame, presenter, raw_data, trade_data, jsonData)
    elif action == "acceptTrade":
        return _handle_rnb_accept_trade(request, currentGame, presenter, raw_data, trade_data, jsonData)
    elif action == "rejectTrade":
        return _handle_rnb_reject_trade(request, currentGame, presenter, raw_data, trade_data, jsonData)
    elif action == "cancelTrade":
        return _handle_rnb_cancel_trade(request, currentGame, presenter, raw_data, trade_data, jsonData)

    return HttpResponse(status=204)


def _rnb_trade_team_number(currentGame, player_index):
    """Team number for a seat in an RNB team game, else None."""
    gps = list(currentGame.players.order_by("seat_order"))
    if 0 <= player_index < len(gps):
        return gps[player_index].teamNumber
    return None


def _rnb_same_team(currentGame, player_a, player_b):
    team_a = _rnb_trade_team_number(currentGame, player_a)
    team_b = _rnb_trade_team_number(currentGame, player_b)
    return team_a is not None and team_b is not None and team_a == team_b


def _handle_rnb_propose_trade(request, currentGame, presenter, raw_data, trade_data, jsonData):
    nameToUse = request.user.username
    if is_game_admin(request.user) or is_super_user(request.user):
        nameToUse = jsonData.get("BKSN", nameToUse)

    proposer_idx = _get_player_idx_from_name(presenter, nameToUse)
    if proposer_idx is None:
        return JsonResponse({"tradeError": "Player not found"}, safe=False)

    target_idx = jsonData["targetIdx"]
    your_res_ids = jsonData["yourResIDs"]
    their_res_ids = jsonData["theirResIDs"]

    if not isinstance(target_idx, int) or isinstance(target_idx, bool) or target_idx < 0:
        return JsonResponse({"tradeError": "Invalid opponent"}, safe=False)

    if proposer_idx == target_idx:
        return JsonResponse({"tradeError": "Cannot trade with yourself"}, safe=False)

    if _rnb_same_team(currentGame, proposer_idx, target_idx):
        return JsonResponse({"tradeError": "Cannot trade with your teammate"}, safe=False)

    if currentGame.phase != rfRNB.PHASE_WONDER_TO:
        return JsonResponse({"tradeError": "Trade only allowed during wonder phase"}, safe=False)

    if not _rnb_trade_option_enabled(currentGame):
        return JsonResponse({"tradeError": "Trade option not enabled"}, safe=False)

    if not your_res_ids and not their_res_ids:
        return JsonResponse({"tradeError": "Trade must include goods"}, safe=False)

    if len(raw_data) <= 3:
        return JsonResponse({"tradeError": "Game data not available"}, safe=False)
    proposer_home = _get_rnb_home_location(raw_data, proposer_idx)
    target_home = _get_rnb_home_location(raw_data, target_idx)
    if proposer_home is None or target_home is None:
        return JsonResponse({"tradeError": "Could not find home tiles"}, safe=False)
    if not _rnb_player_has_transporter_on_home(raw_data, proposer_idx, proposer_home):
        return JsonResponse({"tradeError": "You need a transporter on your home tile"}, safe=False)
    if not _rnb_player_has_transporter_on_home(raw_data, target_idx, target_home):
        return JsonResponse({"tradeError": "Opponent has no transporter on their home tile"}, safe=False)
    if not _rnb_validate_trade_resources(raw_data[3], your_res_ids, proposer_home, raw_data[2], proposer_idx):
        return JsonResponse({"tradeError": "Offered goods are not on your home tile"}, safe=False)
    if not _rnb_validate_trade_resources(raw_data[3], their_res_ids, target_home, raw_data[2], target_idx):
        return JsonResponse({"tradeError": "Requested goods are not on their home tile"}, safe=False)

    if len(trade_data.get("playerTrades", [])) >= 5:
        return JsonResponse({"tradeError": "Maximum concurrent trades reached"}, safe=False)

    proposer_count = sum(1 for t in trade_data.get("playerTrades", []) if t[0] == proposer_idx)
    if proposer_count >= 5:
        return JsonResponse({"tradeError": "You have too many pending trades"}, safe=False)

    trade_entry = [proposer_idx, target_idx, your_res_ids, their_res_ids, "pending"]
    trade_data.setdefault("playerTrades", []).append(trade_entry)

    currentGame.playerTradeData = _compress_rnb_trade_data(trade_data)
    currentGame.save()

    _broadcast_trade_update(currentGame.id)

    return JsonResponse({"playerTradeData": currentGame.playerTradeData}, safe=False)


def _handle_rnb_accept_trade(request, currentGame, presenter, raw_data, trade_data, jsonData):
    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)
    if str(latest_update) != str(db_latest_update):
        message = (
            f"SYNC ERROR IN: RNB acceptTrade - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {db_latest_update} -- JSON_turn: {jsonData.get('turn', 'N/A')} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {jsonData.get('phase', 'N/A')} -- DB_phase: {currentGame.phase} "
            f"-- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    nameToUse = request.user.username
    if is_game_admin(request.user) or is_super_user(request.user):
        nameToUse = jsonData.get("BKSN", nameToUse)

    acceptor_idx = _get_player_idx_from_name(presenter, nameToUse)
    if acceptor_idx is None:
        return JsonResponse({"tradeError": "Player not found"}, safe=False)

    trade_entry = jsonData["tradeEntry"]
    if len(trade_entry) < 5:
        return JsonResponse({"tradeError": "Invalid trade entry"}, safe=False)

    if trade_entry[1] != acceptor_idx:
        return JsonResponse({"tradeError": "This trade is not for you"}, safe=False)

    if currentGame.phase != rfRNB.PHASE_WONDER_TO:
        return JsonResponse({"tradeError": "Trade only allowed during wonder phase"}, safe=False)

    if not _rnb_trade_option_enabled(currentGame):
        return JsonResponse({"tradeError": "Trade option not enabled"}, safe=False)

    proposer_idx = trade_entry[0]
    offered_res_ids = trade_entry[2]  # proposer offered these
    requested_res_ids = trade_entry[3]  # acceptor gives these

    if _rnb_same_team(currentGame, proposer_idx, acceptor_idx):
        _remove_matching_trades(trade_data, proposer_idx, acceptor_idx, offered_res_ids, requested_res_ids)
        currentGame.playerTradeData = _compress_rnb_trade_data(trade_data)
        currentGame.save()
        return JsonResponse({"tradeError": "Cannot trade with your teammate"}, safe=False)

    matching_trades = [
        t
        for t in trade_data.get("playerTrades", [])
        if len(t) >= 5 and t[0] == proposer_idx and t[1] == acceptor_idx and t[2] == offered_res_ids and t[3] == requested_res_ids
    ]
    if not matching_trades:
        return JsonResponse({"tradeError": "Trade not found"}, safe=False)

    if len(raw_data) <= 3:
        return JsonResponse({"tradeError": "Game data not available"}, safe=False)
    proposer_home = _get_rnb_home_location(raw_data, proposer_idx)
    target_home = _get_rnb_home_location(raw_data, acceptor_idx)
    if proposer_home is None or target_home is None:
        return JsonResponse({"tradeError": "Could not find home tiles"}, safe=False)
    if not _rnb_player_has_transporter_on_home(raw_data, proposer_idx, proposer_home) or not _rnb_player_has_transporter_on_home(
        raw_data, acceptor_idx, target_home
    ):
        return _stale_trade_error(
            currentGame,
            trade_data,
            proposer_idx,
            acceptor_idx,
            offered_res_ids,
            requested_res_ids,
            "Both players need a transporter on their home tile",
        )
    if not _rnb_validate_trade_resources(raw_data[3], offered_res_ids, proposer_home, raw_data[2], proposer_idx) or not _rnb_validate_trade_resources(
        raw_data[3], requested_res_ids, target_home, raw_data[2], acceptor_idx
    ):
        return _stale_trade_error(
            currentGame,
            trade_data,
            proposer_idx,
            acceptor_idx,
            offered_res_ids,
            requested_res_ids,
            "Trade goods are no longer on the home tiles",
        )

    # gameData resource location is compressed: [hexID] for bucket 0, [hexID, bucketID] otherwise.
    all_resources = raw_data[3]
    for rid in offered_res_ids:
        all_resources[rid][1] = list(target_home)
    for rid in requested_res_ids:
        all_resources[rid][1] = list(proposer_home)

    _remove_matching_trades(trade_data, proposer_idx, acceptor_idx, offered_res_ids, requested_res_ids)

    _cancel_trades_for_player(trade_data, proposer_idx)
    _cancel_trades_for_player(trade_data, acceptor_idx)

    currentGame.playerTradeData = _compress_rnb_trade_data(trade_data)

    # Bump latestUpdate so all clients know state changed and reload
    oldVer = currentGame.latestUpdate
    newVer = (int(oldVer) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

    with transaction.atomic():
        presets_cleared = _delete_pending_moves(currentGame)
        _append_trade_history(currentGame, raw_data, proposer_idx, acceptor_idx, offered_res_ids, requested_res_ids, presets_cleared)
        currentGame.gameData = _compress_rnb_gamedata(raw_data)
        currentGame.save()

    _broadcast_trade_update(currentGame.id)

    return JsonResponse(
        {
            "success": True,
            "latestUpdate": currentGame.latestUpdate,
            "playerTradeData": currentGame.playerTradeData,
        },
        safe=False,
    )


def _handle_rnb_reject_trade(request, currentGame, presenter, raw_data, trade_data, jsonData):
    nameToUse = request.user.username
    if is_game_admin(request.user) or is_super_user(request.user):
        nameToUse = jsonData.get("BKSN", nameToUse)

    rejector_idx = _get_player_idx_from_name(presenter, nameToUse)
    if rejector_idx is None:
        return JsonResponse({"tradeError": "Player not found"}, safe=False)

    trade_entry = jsonData["tradeEntry"]
    if len(trade_entry) < 5:
        return JsonResponse({"tradeError": "Invalid trade entry"}, safe=False)

    if trade_entry[1] != rejector_idx:
        return JsonResponse({"tradeError": "This trade is not for you"}, safe=False)

    trade_data["playerTrades"] = [
        t for t in trade_data.get("playerTrades", [])
        if not (t[0] == trade_entry[0] and t[1] == trade_entry[1] and t[2] == trade_entry[2] and t[3] == trade_entry[3])
    ]

    currentGame.playerTradeData = _compress_rnb_trade_data(trade_data)
    currentGame.save()

    _broadcast_trade_update(currentGame.id)

    return JsonResponse({"playerTradeData": currentGame.playerTradeData}, safe=False)


def _handle_rnb_cancel_trade(request, currentGame, presenter, raw_data, trade_data, jsonData):
    nameToUse = request.user.username
    if is_game_admin(request.user) or is_super_user(request.user):
        nameToUse = jsonData.get("BKSN", nameToUse)

    canceller_idx = _get_player_idx_from_name(presenter, nameToUse)
    if canceller_idx is None:
        return JsonResponse({"tradeError": "Player not found"}, safe=False)

    trade_entry = jsonData["tradeEntry"]
    if len(trade_entry) < 5:
        return JsonResponse({"tradeError": "Invalid trade entry"}, safe=False)

    if trade_entry[0] != canceller_idx:
        return JsonResponse({"tradeError": "You can only cancel your own trades"}, safe=False)

    trade_data["playerTrades"] = [
        t for t in trade_data.get("playerTrades", [])
        if not (t[0] == trade_entry[0] and t[1] == trade_entry[1] and t[2] == trade_entry[2] and t[3] == trade_entry[3])
    ]

    currentGame.playerTradeData = _compress_rnb_trade_data(trade_data)
    currentGame.save()

    _broadcast_trade_update(currentGame.id)

    return JsonResponse({"playerTradeData": currentGame.playerTradeData}, safe=False)


def _cancel_all_trades_on_turn_submit(currentGame, player_name):
    """Cancel all trades involving a player when they submit their turn."""
    trade_data = _decompress_rnb_trade_data(currentGame.playerTradeData or "")
    presenter = cast("RNBpresenter", currentGame.presenter())
    player_idx = _get_player_idx_from_name(presenter, player_name)
    if player_idx is not None:
        if _cancel_trades_for_player(trade_data, player_idx):
            currentGame.playerTradeData = _compress_rnb_trade_data(trade_data)
            currentGame.save()


def _append_trade_history(currentGame, raw_data, proposer_idx, acceptor_idx, offered_res_ids, requested_res_ids, presets_cleared):
    """Record the accepted trade in the game history, using the same per-entry delta the client stores."""
    if len(raw_data) <= 4 or not isinstance(raw_data[4], list):
        return
    elapsed = int(time.time()) - int(currentGame.created or 0) // 1000
    for entry in raw_data[4]:
        if isinstance(entry, list) and len(entry) > 2 and isinstance(entry[2], (int, float)) and not isinstance(entry[2], bool):
            elapsed -= entry[2]
    trade_details = [acceptor_idx, list(offered_res_ids), list(requested_res_ids)]
    if presets_cleared:
        trade_details.append(True)
    raw_data[4].append([RNB_HIST_PLAYER_TRADE, proposer_idx, elapsed, trade_details])


def _delete_pending_moves(currentGame):
    presets_cleared = False
    for game_player in currentGame.players.only("moveDataJSON"):
        moves = game_player.moveDataJSON or []
        kept_moves = [move for move in moves if move.get("status") != "pending"]
        if len(kept_moves) != len(moves):
            game_player.moveDataJSON = kept_moves
            game_player.save(update_fields=["moveDataJSON"])
            presets_cleared = True
    return presets_cleared


def doSaveRewind(currentGame, jsonData):
    new_b64_point = jsonData["gameDataB64"]

    # Fast path: if the last rewind entry is already this exact point, nothing to do.
    # This happens normally because saveStackMove and saveAndUpdateNotifictionsAfterStack
    # both append the same gameDataB64 during a single turn save.
    if currentGame.rewindData:
        try:
            currentRewindData = json.loads(currentGame.rewindData)
            if currentRewindData and currentRewindData[-1] == new_b64_point:
                return
        except json.JSONDecodeError:
            currentRewindData = []
    else:
        currentRewindData = []

    # 1. Handle Temp Data (ensure it's also a B64 string)
    if currentGame.rewindTempData:
        # If temp exists and is different from last save, add it
        if not currentRewindData or currentRewindData[-1] != currentGame.rewindTempData:
            currentRewindData.append(currentGame.rewindTempData)
        currentGame.rewindTempData = ""  # Reset temp storage

    # 2. Add the current save to history if it's different from the last point
    # We store it as a nested list [b64_string] to match your existing structure
    if not currentRewindData or currentRewindData[-1] != new_b64_point:
        currentRewindData.append(new_b64_point)

        # 3. Maintain the 20-point limit
        if len(currentRewindData) > 20:
            currentRewindData = currentRewindData[-20:]

    currentGame.rewindData = json.dumps(currentRewindData)


def performSaveGame(request, currentGame, jsonData):
    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)
    game_id = currentGame.id
    presenter = cast("RNBpresenter", currentGame.presenter())
    # Check if old version is older than DB version, and if so, return
    if str(latest_update) != str(db_latest_update):
        turn = jsonData.get("turn", "N/A")
        phase = jsonData.get("phase", "N/A")
        message = (
            f"SYNC ERROR IN: RNB save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {db_latest_update} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {', '.join(presenter.getArrayOfIsCurrentPlayers())}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    gameDataB64 = jsonData["gameDataB64"]
    # raw_binary = base64.b64decode(gameDataStr)
    # currentGame.gameDataBLOB = raw_binary
    currentGame.gameData = gameDataB64
    currentGame.turn = jsonData["turn"]
    currentGame.phase = jsonData["phase"]

    check_name = validated_actor_name(request, jsonData.get("checkName") or jsonData.get("BKSN"), currentGame)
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

    presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], acting_username=check_name, old_latest_update=oldVer, current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
    presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))

    # SAVE BEFORE NOTIFICATIONS
    currentGame.save()

    if jsonData["status"] == "FINISHED":
        presenter.endGame(
            request,
            jsonData["winnerUsername"],
            jsonData["finalPositions"],
            (jsonData.get("tournamentData") if jsonData.get("tournamentData") else []),
            jsonData["gameID"],
            jsonData["winningPlayerScore"],
            winnerSeat=jsonData.get("winnerSeat"),
        )

    # Only notify if game still running
    else:
        # Send Notifications
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        allIsCurrentPlayers = jsonData["allIsCurrentPlayers"]
        if len(allIsCurrentPlayers) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = [p.strip() for p in allIsCurrentPlayers if p.strip() not in {request.user.username, "RnbBot"}]
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "RNB",
                    playerListToNotify,
                    currentGame.id,
                    presenter.getGameName(),
                    currentGame,
                    oldVer,
                )
        pendingPlayersArr = jsonData["pendingPlayersArr"]
        if len(pendingPlayersArr) > 0 and jsonData["status"] != "FINISHED" and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = [p.strip() for p in pendingPlayersArr if p.strip() not in {request.user.username, "RnbBot"}]

            if len(playerListToNotify) > 0:
                pending_key = f"{currentGame.turn}:{currentGame.phase}"
                if currentGame.autoMoves != pending_key:
                    currentGame.autoMoves = pending_key
                    currentGame.save()
                    start_time = timezone.now() + timedelta(minutes=10)
                    schedule(
                        "Lobby.sharedFunctions.sharedNotifications.SN_sendPendingRNBturnNotificationWithValidation",
                        "RNB",
                        playerListToNotify,
                        currentGame.id,
                        presenter.getGameName(),
                        currentGame.latestUpdate,
                        currentGame.turn,
                        currentGame.phase,
                        next_run=start_time,
                        repeats=-1,  # Neg repeats for delete
                        schedule_type="O",
                    )

    ################ REWIND EVERY SAVE #######################

    if jsonData["saveRewind"]:
        doSaveRewind(currentGame, jsonData)

    ################ END REWIND EVERY SAVE #######################

    presenter.clearKickoutVotes()

    _cancel_all_trades_on_turn_submit(currentGame, request.user.username)

    currentGame.save()

    # time.sleep(10)

    response_data = {
        "latestUpdate": currentGame.latestUpdate,
        "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        "savingFromStackMove": False,
    }

    return JsonResponse(response_data, safe=False)


@login_required()
def sendChatMessageRNB(request):
    return process_game_with_mutex(request, _sendChatMessageRNB, mutex_prefix="processChat_")


@login_required()
def _sendChatMessageRNB(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "sendChatMessage":
        game_id = jsonData["gameID"]
        new_entry = jsonData["newEntry"]

        try:
            currentGame = Game.objects.get(id=game_id, gameCode="RNB")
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
        currentGame.presenter().addChatNotifications(currentGame.presenter().getAllPlayersOrderedySeatInArray(False, True))
        currentGame.presenter().removeChatNotification(request.user)

        currentGame.save()

        return JsonResponse({"chatData": compressedChatData})

    return HttpResponse(status=204)  # No Content


@login_required()
def bugEntryRNB(request):
    return shared_bug_entry(request, "RNB", extra_info_fn=lambda g: "Options: " + g.startingOptions)


@login_required()
def saveNotesRNB(request):
    return shared_save_notes(request, "RNB")


@login_required()
def loadNotesRNB(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="RNB")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    user_gp = currentGame.players.filter(player=request.user).first()
    if not user_gp:
        return JsonResponse({"error": gettext("Player not found.")}, status=404)

    if user_gp.has_notes_notification:
        user_gp.has_notes_notification = False
        user_gp.save(update_fields=["has_notes_notification"])

    return JsonResponse({"notes": user_gp.notes})


@login_required
def saveZoomRNB(request):
    return shared_save_zoom(request, "RNB")


def _valid_rnb_map(map_data, player_count):
    if not isinstance(map_data, list) or not map_data or not isinstance(map_data[-1], dict):
        return False
    if not isinstance(player_count, int) or not 1 <= player_count <= 6:
        return False
    # &c Jumpstart preset piles: one list of goods per player
    piles = map_data[-1].get("JS")
    if piles is not None and (not isinstance(piles, list) or len(piles) != player_count or not all(isinstance(p, list) and all(isinstance(g, int) for g in p) for p in piles)):
        return False
    try:
        if len(json.dumps(map_data, separators=(",", ":"))) > MAX_RNB_MAP_BYTES:
            return False
    except (TypeError, ValueError):
        return False
    return True


@login_required
def saveRNBmap(request):
    """
    Save RNB map data to database
    Expects POST request with map name, description, and map data
    """
    if request.method != "POST":
        return JsonResponse({"error": "POST method required"}, status=405)

    try:
        # Get map data from request
        data = json.loads(request.body)
        map_name = data.get("mapName", "")
        map_description = data.get("mapDescription", "")
        map_data = data.get("mapData", [])
        map_playerCount = data.get("playerCount", 2)
        map_isVerified = data.get("isVerified", False) if is_site_admin(request.user) else False

        if not _valid_rnb_map(map_data, map_playerCount):
            return JsonResponse({"error": "Invalid or oversized map data"}, status=400)

        # Validate required fields
        # if not map_name:
        #    return JsonResponse({'error': 'Map name is required'}, status=400)

        result = RNBmap.objects.aggregate(Max("uniqueID"))
        max_unique_key = result["uniqueID__max"] or 0

        # Increment UK for the new map
        max_unique_key = max_unique_key + 1

        # Ensure the incoming map_data has a metadata object at the end
        if isinstance(map_data[-1], dict):
            map_data[-1]["UK"] = max_unique_key
        else:
            # If for some reason the last entry isn't an object, push a new one
            map_data.append({"UK": max_unique_key})

        # Use transaction for atomic database operations
        with transaction.atomic():
            new_map = RNBmap.objects.create(
                name=map_name,
                description=map_description,
                playerCount=map_playerCount,
                hexData=map_data,
                uniqueID=max_unique_key,
                isVerified=map_isVerified,
                creator=request.user,
            )

        return JsonResponse({"success": True, "message": f'Map "{map_name}" saved successfully', "map_id": new_map.id})

    except Exception as e:
        return JsonResponse({"error": f"Server error: {str(e)}"}, status=500)


@login_required
def replaceRNBmap(request):
    """
    Replace an existing RNB map in the database.
    Expects POST request with map id, name, description, player count, and map data.
    Only the creator can replace the map.
    """
    if request.method != "POST":
        return JsonResponse({"error": "POST method required"}, status=405)

    try:
        data = json.loads(request.body)
        map_id = data.get("mapId")
        map_name = data.get("mapName", "")
        map_description = data.get("mapDescription", "")
        map_data = data.get("mapData", [])
        map_playerCount = data.get("playerCount", 2)
        map_isVerified = data.get("isVerified", False)

        if not _valid_rnb_map(map_data, map_playerCount):
            return JsonResponse({"error": "Invalid or oversized map data"}, status=400)

        # Find the existing map
        existing_map = RNBmap.objects.get(id=map_id)

        # Double-check the request user is the creator and map is not official
        # Admin user can replace any map, including official maps
        if existing_map.creator != request.user and not is_site_admin(request.user):
            return JsonResponse({"error": "Only the map creator can replace this map"}, status=403)
        if existing_map.isVerified and not is_site_admin(request.user):
            return JsonResponse({"error": "Verified maps cannot be replaced"}, status=403)

        # Ensure the incoming map_data has the correct uniqueID metadata at the end
        if isinstance(map_data[-1], dict):
            map_data[-1]["UK"] = existing_map.uniqueID
        else:
            map_data.append({"UK": existing_map.uniqueID})

        # Update the map fields
        existing_map.name = map_name
        existing_map.description = map_description
        existing_map.playerCount = map_playerCount
        existing_map.hexData = map_data
        # Only allow isVerified to be changed by admin
        if is_site_admin(request.user):
            existing_map.isVerified = map_isVerified
        existing_map.save()

        return JsonResponse({"success": True, "message": f'Map "{map_name}" replaced successfully'})

    except RNBmap.DoesNotExist:
        return JsonResponse({"error": "Map not found"}, status=404)
    except Exception as e:
        return JsonResponse({"error": f"Server error: {str(e)}"}, status=500)


@login_required
def updateRNBmapDetails(request):
    """Update only a map's name and description (creator or admin)."""
    if request.method != "POST":
        return JsonResponse({"error": "POST method required"}, status=405)

    try:
        data = json.loads(request.body)
        map_id = data.get("mapId")
        map_name = data.get("mapName", "")
        map_description = data.get("mapDescription", "")

        if not isinstance(map_name, str) or not isinstance(map_description, str):
            return JsonResponse({"error": "Invalid map name or description"}, status=400)
        if not map_name.strip() or not map_description.strip():
            return JsonResponse({"error": "Map name and description are required"}, status=400)
        if len(map_name) > RNBmap._meta.get_field("name").max_length:
            return JsonResponse({"error": "Map name is too long"}, status=400)

        existing_map = RNBmap.objects.get(id=map_id)
        if existing_map.creator != request.user and not is_site_admin(request.user):
            return JsonResponse({"error": "Only the map creator can update this map"}, status=403)

        existing_map.name = map_name
        existing_map.description = map_description
        existing_map.save()

        return JsonResponse({"success": True, "message": f'Map "{map_name}" updated successfully'})

    except RNBmap.DoesNotExist:
        return JsonResponse({"error": "Map not found"}, status=404)
    except Exception as e:
        return JsonResponse({"error": f"Server error: {str(e)}"}, status=500)


@login_required
def deleteRNBmap(request):
    """
    Delete an RNB map from the database.
    The creator can delete their own unverified maps; only admin can delete anything else.
    """
    if request.method != "POST":
        return JsonResponse({"error": "POST method required"}, status=405)

    try:
        data = json.loads(request.body)
        map_id = data.get("mapId")

        # Find the existing map
        existing_map = RNBmap.objects.get(id=map_id)

        if not is_site_admin(request.user) and (existing_map.creator != request.user or existing_map.isVerified):
            return JsonResponse({"error": "Only the map creator can delete an unverified map"}, status=403)

        map_name = existing_map.name

        # Delete the map
        existing_map.delete()

        return JsonResponse({"success": True, "message": f'Map "{map_name}" deleted successfully'})

    except RNBmap.DoesNotExist:
        return JsonResponse({"error": "Map not found"}, status=404)
    except Exception as e:
        return JsonResponse({"error": f"Server error: {str(e)}"}, status=500)


@login_required
def getRNBmaps(request):
    """
    Get RNB maps from database with optional isVerified filter
    """
    if request.method != "GET":
        return JsonResponse({"error": "GET method required"}, status=405)

    try:
        # Get filter parameters
        is_verified = request.GET.get("isVerified", "all")

        # Query maps based on filter
        maps_queryset = RNBmap.objects.all()

        if is_verified == "true":
            maps_queryset = maps_queryset.filter(isVerified=True)
        elif is_verified == "false":
            maps_queryset = maps_queryset.filter(isVerified=False)
        # 'all' means no filtering

        # Format response
        maps_data = []
        for map_obj in maps_queryset:
            maps_data.append(
                {
                    "id": map_obj.id,
                    "uniqueID": map_obj.uniqueID,
                    "name": map_obj.name,
                    "description": map_obj.description,
                    "playerCount": map_obj.playerCount,
                    "isVerified": map_obj.isVerified,
                    "hexData": map_obj.hexData,
                    "canReplace": (map_obj.creator == request.user and not map_obj.isVerified) or is_site_admin(request.user),
                    "canDelete": (map_obj.creator == request.user and not map_obj.isVerified) or is_site_admin(request.user),
                    "canEditDetails": map_obj.creator == request.user,
                }
            )

        return JsonResponse({"success": True, "maps": maps_data})

    except Exception as e:
        return JsonResponse({"error": f"Server error: {str(e)}"}, status=500)


def RNBhighScores(request, map_unique_id=None):
    """
    Display highscores page for solo RNB maps
    Optional map_unique_id parameter to pre-select a specific map
    """
    settings_debug = config("RNB_USE_SOURCE_CODE", default=False, cast=bool)
    context = {"settingsDebug": settings_debug, "selected_map_id": map_unique_id}
    return render(request, "RNB/RNBhighScores.html", context)


@login_required
def getSoloMaps(request):
    """
    Get solo RNB maps from database
    """
    if request.method != "GET":
        return JsonResponse({"error": "GET method required"}, status=405)

    try:
        # Query solo maps only (playerCount == 1)
        maps_queryset = RNBmap.objects.filter(playerCount=1)

        # Format response
        maps_data = []
        for map_obj in maps_queryset:
            maps_data.append({"id": map_obj.id, "uniqueID": map_obj.uniqueID, "name": map_obj.name, "description": map_obj.description, "playerCount": map_obj.playerCount, "isVerified": map_obj.isVerified, "hexData": map_obj.hexData})

        return JsonResponse({"success": True, "maps": maps_data})

    except Exception as e:
        return JsonResponse({"error": f"Server error: {str(e)}"}, status=500)


@login_required
def RNBuserHighScores(request, username):
    """
    Display highscores page for a specific user
    Shows all scores for the specified username across all maps
    """
    settings_debug = config("RNB_USE_SOURCE_CODE", default=False, cast=bool)
    context = {"settingsDebug": settings_debug, "username": username}
    return render(request, "RNB/RNBuserHighScores.html", context)


@login_required
def getUserHighscores(request):
    """
    Get highscores for a specific user across all maps
    """
    if request.method != "GET":
        return JsonResponse({"error": "GET method required"}, status=405)

    try:
        username = request.GET.get("username")
        if not username:
            return JsonResponse({"error": "Username parameter required"}, status=400)

        # Get user
        from Lobby.models import User

        try:
            user_obj = request.user if request.user.username == username else None
            if not user_obj:
                user_obj = User.objects.get(username=username)
        except User.DoesNotExist:
            return JsonResponse({"error": "User not found"}, status=404)

        # Get all highscores for this user
        highscores = RNBMapScore.objects.filter(user=user_obj).select_related("map_ref").order_by("-score", "timeStamp")

        # Format highscores data
        highscores_data = []
        for score_entry in highscores:
            highscores_data.append(
                {
                    "mapName": score_entry.map_ref.name if score_entry.map_ref else "Unknown Map",
                    "date_timestamp": int(score_entry.timeStamp),
                    "game": score_entry.game_id,
                    "score": score_entry.score,
                }
            )

        return JsonResponse({"success": True, "username": username, "highscores": highscores_data})

    except Exception as e:
        return JsonResponse({"error": f"Server error: {str(e)}"}, status=500)


@login_required
def getMapHighscores(request):
    """
    Get highscores for a specific map
    """
    if request.method != "GET":
        return JsonResponse({"error": "GET method required"}, status=405)

    try:
        map_id = request.GET.get("mapId")
        if not map_id:
            return JsonResponse({"error": "mapId parameter required"}, status=400)

        # Get the map
        map_obj = RNBmap.objects.get(id=map_id)

        # Get highscores from RNBMapScore model
        highscores = RNBMapScore.objects.filter(map_ref=map_obj).select_related("user").order_by("-score", "timeStamp")

        # Format highscores with user names
        highscores_data = []
        for score_entry in highscores:
            highscores_data.append({"name": score_entry.user.username, "date_timestamp": int(score_entry.timeStamp), "game": score_entry.game_id, "score": score_entry.score})

        return JsonResponse({"success": True, "mapName": map_obj.name, "mapDescription": map_obj.description, "highscores": highscores_data})

    except RNBmap.DoesNotExist:
        return JsonResponse({"error": "Map not found"}, status=404)
    except Exception as e:
        return JsonResponse({"error": f"Server error: {str(e)}"}, status=500)


@login_required()
def RNBdata(request, dataType=1):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="RNB")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("RNBpresenter", currentGame.presenter())

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        # 1. Get the raw binary (Gzip + MsgPack)
        # raw_blob = currentGame.gameDataBLOB or b""
        # 2. Encode to Base64 so it can travel safely in HTML
        # gameDataB64 = base64.b64encode(raw_blob).decode("utf-8")
        gameDataB64 = currentGame.gameData
        returnData = {
            "gameDataB64": gameDataB64,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "KickoutFlexiDataArray": [
                [gp.player.username, gp.flexiSecondsUsed]
                for gp in currentGame.players.select_related("player")
                if gp.player and gp.flexiSecondsUsed
            ],
            "finishedGame": currentGame.gameStatus == "FINISHED",
            "latestUpdate": currentGame.latestUpdate,
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
            "transactionID": currentGame.transactionID,
            "allStackData": getAllCurrentStackMoves(currentGame),
        }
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
        user_gp = currentGame.players.filter(player=request.user).only("has_notes_notification").first()
        notesNotification = bool(user_gp and user_gp.has_notes_notification)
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
            return JsonResponse({"latest": True, "notesNotification": notesNotification, **kickoutData}, safe=False)
        # Else Send game data
        # 1. Get the raw binary (Gzip + MsgPack)
        # raw_blob = currentGame.gameDataBLOB or b""
        # 2. Encode to Base64 so it can travel safely in HTML
        # gameDataB64 = base64.b64encode(raw_blob).decode("utf-8")
        gameDataB64 = currentGame.gameData
        return JsonResponse(
            {
                "latest": False,
                "gameDataB64": gameDataB64,
                **kickoutData,
                "latestUpdate": currentGame.latestUpdate,
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
                "transactionID": currentGame.transactionID,
                "notesNotification": notesNotification,
            }
        )

    if dataType == 4:
        return JsonResponse(
            {
                "playerTradeData": currentGame.playerTradeData or "",
            }
        )

    return HttpResponse(status=204)  # No Content


#########################################################
#
#   SIMUL MOVE FUNCTIONS - MOVE TO PRESENTER LATER
#
#########################################################


def PaddMoveToPlayer(currentGame, nameToUse, newMoveEntry):
    # If the entry is blank, ignore it
    if newMoveEntry == "":
        return

    newMoveEntry["username"] = nameToUse
    gp_player = currentGame.players.only("moveDataJSON").get(player__username=nameToUse)

    moves = gp_player.moveDataJSON or []
    turn, phase = newMoveEntry["turn"], newMoveEntry["phase"]

    # Check for an indentical move, and replace it with the new data
    for i, entry in enumerate(moves):
        if entry.get("turn") == turn and entry.get("phase") == phase:
            moves[i] = newMoveEntry
            break
    else:
        # 'else' on a loop only runs if no 'break' occurred
        moves.append(newMoveEntry)

    gp_player.moveDataJSON = moves
    gp_player.save(update_fields=["moveDataJSON"])  # ONLY save this field


def PdeleteAllOtherMovesForInterferedWithPlayer(currentGame, nameToUse):
    turn = currentGame.turn
    phase = currentGame.phase

    gp_player = currentGame.players.only("moveDataJSON").get(player__username=nameToUse)
    moves = gp_player.moveDataJSON or []
    gp_player.moveDataJSON = [m for m in moves if m.get("turn", 0) == turn and m.get("phase", 0) == phase]

    gp_player.save(update_fields=["moveDataJSON"])


def PclearPastMoveData(currentGame):
    turn = currentGame.turn
    phase = currentGame.phase
    # .all() is needed after .only() to iterate
    all_gp = currentGame.players.only("moveDataJSON")
    current_players = currentGame.presenter().getRemainingTurnOrderNames()

    print(phase)

    for gp in all_gp:
        moves = gp.moveDataJSON or []

        # Rebuild the list with ONLY the moves that are NOT in the past
        gp.moveDataJSON = [
            m
            for m in moves
            if m.get("turn", 0) > turn or (m.get("turn") == turn and rnbPhaseOrder(m.get("phase", 0)) >= rnbPhaseOrder(phase) - rfRNB.PHASE_LOOKBACK_AMOUNT) or (m.get("turn") == turn and rnbPhaseOrder(m.get("phase", 0)) >= rnbPhaseOrder(phase) - rfRNB.PHASE_LOOKBACK_AMOUNT and m.get("username") in current_players)
        ]

        gp.save(update_fields=["moveDataJSON"])


def PwipeAllMoveData(currentGame):
    for gp in currentGame.players.all():
        gp.moveDataJSON = None
        gp.save(update_fields=["moveDataJSON"])


def PdecompressData(string_to_decompress):
    # return json.loads(safe_gzip_decompress(base64.b64decode(string_to_decompress)).decode("utf-8"))
    return json.loads(safe_gzip_decompress(bytearray(base64.b64decode(string_to_decompress))).decode("utf-8"))


def setPlayerStackToCurrent(currentGame, playerName):
    gp = currentGame.players.filter(player__username=playerName).first()
    gp_moveData = gp.moveDataJSON if gp.moveDataJSON else []
    # Find an entry matching the turn and phase
    for entry in gp_moveData:
        if entry["turn"] == currentGame.turn and entry["phase"] == currentGame.phase:
            entry["status"] = "current"
            gp.moveDataJSON = gp_moveData
            gp.save()
            break


def getAllCurrentStackMoves(currentGame):
    currentStackMoves = []
    for gp in currentGame.players.all():
        gp_moveDataJSON = gp.moveDataJSON if gp.moveDataJSON else []
        for entry in gp_moveDataJSON:
            entry["username"] = gp.player.username
            currentStackMoves.append(entry)

    return currentStackMoves

@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")
