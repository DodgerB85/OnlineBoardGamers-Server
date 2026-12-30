import json
import time

# import requests
from typing import TYPE_CHECKING, cast

import lzstring
from django.contrib.auth.decorators import login_required
from django.core.paginator import EmptyPage, PageNotAnInteger, Paginator
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render

# from django.contrib.sites.shortcuts import get_current_site
# from django.template.loader import render_to_string
from django.utils.translation import gettext  # , get_language

from Lobby.gameViewHelpers import (
    build_show_game_data,
    process_game_with_mutex,
    shared_bug_entry,
    shared_cast_vote,
    shared_save_notes,
)

# from django.utils import translation
# fore change comment
from Lobby.models import Game, Profile, User
from Lobby.sharedFunctions.permissions import can_act_in_game, latest_update_ok, resolve_kickout_voter, validated_actor_name
from Lobby.sharedFunctions.sharedFunctions import (
    SF_fastSerializeGame,
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)

from .common import create_bus_game

if TYPE_CHECKING:
    from Lobby.presenters import BUSpresenter

BUS_DB_LOCK_NAME = "lockBUSgame_"


def _preferred_bus_options(profile):
    """Return [colour, board, highContrast] with the documented defaults."""
    options = []
    if profile is not None and getattr(profile, "preferredBUSoptions", ""):
        try:
            options = json.loads(profile.preferredBUSoptions)
        except (TypeError, ValueError):
            options = []
    if not isinstance(options, list):
        options = []
    options = options[:3]
    while len(options) < 3:
        options.append([-1, 0, 0][len(options)])
    try:
        return [int(options[0]), int(options[1]), 1 if options[2] else 0]
    except (TypeError, ValueError):
        return [-1, 0, 0]


def index(request):
    return HttpResponse("Hello Geeks", headers={"X-Robots-Tag": "noindex"})


def BUShelp(request):
    return render(request, "BUS/BUShelp.html")


def redirect_old_url(request, original_id):
    """Redirect old BUS_Game URLs to new Game Game URLs"""
    game = Game.objects.filter(gameCode="BUS", original_id=original_id).first()
    if game is None:
        # If not found by original_id, try by direct id (might already be a new game)
        game = get_object_or_404(Game, id=original_id, gameCode="BUS")
    return redirect("BUS:showBUSgame", game_id=game.id)


@login_required()
def createBUSgame(request):
    # Creating a game must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    return create_bus_game(request)


def showBUSgame(request, game_id, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "BUS",
        default_zoom=120,
        settings_debug_key="BUS_USE_SOURCE_CODE",
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = result["presenter"]
    user_gp = result["user_gp"]

    returnData = {**result["base_data"]}
    returnData["seatPlayerNames"] = json.dumps(presenter.getSeatPlayerNames())
    # Bus uses settingsDEBUG (uppercase) as template key
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
        }
    )

    if not result["is_authenticated"]:
        return render(request, "BUS/showBUSgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["preferredBUSoptions"] = _preferred_bus_options(result["user_profile"])

    if not result["is_involved"]:
        return render(request, "BUS/showBUSgame.html", returnData)

    returnData.update(result["involved_data"])

    ## NEW GAME
    if currentGame.gameData == "":
        displayNames = ""
        if "SHADOW" in presenter.getAllPlayersOrderedySeatInArray():
            # Get display names from player0's notes
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp:
                displayNames = user_gp.notes
                user_gp.notes = ""
                user_gp.save()
            returnData["notes"] = ""
        allPlayerListBySeat = json.dumps(presenter.getAllPlayersOrderedySeatInArray())

        returnData.update(
            {
                "displayNames": displayNames,
                "allPlayerListBySeat": allPlayerListBySeat,
            }
        )

    return render(request, "BUS/showBUSgame.html", returnData)


@login_required()
def saveNotes(request, game_id=None):
    return shared_save_notes(request, "BUS")


@login_required
def busData(request, dataType):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="BUS")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("BUSpresenter", currentGame.presenter())

    if dataType == 2:
        kickoutData = {
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "KickoutFlexiDataArray": [
                [gp.player.username, gp.flexiSecondsUsed]
                for gp in currentGame.players.select_related("player")
                if gp.player and gp.flexiSecondsUsed
            ],
        }
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        if "latestUpdate" in jsonData and str(jsonData["latestUpdate"]) == str(currentGame.latestUpdate):
            return JsonResponse({"latest": True, **kickoutData})
        # Send game data
        return JsonResponse(
            {
                "gameData": currentGame.gameData,
                "finishedGame": currentGame.gameStatus == "FINISHED",
                **kickoutData,
                "latestUpdate": currentGame.latestUpdate,
                "seatPlayerNames": presenter.getSeatPlayerNames(),
                "myName": request.user.username if request.user.is_authenticated else "",
            }
        )
    if dataType == 3:
        # Remove user from notifications
        presenter.removeChatNotification(request.user)
        return JsonResponse(
            {
                "chatData": currentGame.chatData
                # }, safe=False)
            },
            safe=True,
        )

    return HttpResponse(status=204)  # No Content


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
            currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="BUS")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None
        presenter = cast("BUSpresenter", currentGame.presenter())

        # Remove chat notification for current user
        presenter.removeChatNotification(request.user)

        LZS = lzstring.LZString()
        chat_data = currentGame.chatData or ""  # Ensure chat_data is at least an empty string
        decompressed_data = LZS.decompressFromEncodedURIComponent(chat_data)
        currentChatData = json.loads(decompressed_data) if decompressed_data else []

        # if currentGame.chatData != "":
        #    currentChatData = json.loads(LZS.decompressFromEncodedURIComponent(currentGame.chatData)) if currentGame.chatData else []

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

        # save chat data.
        compressedChatData = LZS.compressToEncodedURIComponent(json.dumps(currentChatData))

        currentGame.chatData = compressedChatData

        # Now add notifications to everyone except request.user
        all_usernames = [gp.player.username for gp in currentGame.players.exclude(is_kicked=True).select_related("player") if gp.player]
        usernames_to_notify = [u for u in all_usernames if u != request.user.username]
        presenter.addChatNotifications(usernames_to_notify)

        currentGame.save()

        return JsonResponse({"chatData": compressedChatData})

    return HttpResponse(status=204)  # No Content


@login_required()
def processBUSturn(request):
    return process_game_with_mutex(request, _processBUSturn, mutex_prefix="processTurn_")


@login_required()
def _processBUSturn(request):
    # processing a turn must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="BUS")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("BUSpresenter", currentGame.presenter())

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if jsonData["action"] == "save":
        # Check if old version is older than DB version, and if so, return
        currentPlayersArr = presenter.getArrayOfIsCurrentPlayers()
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):
            turn = jsonData.get("turn", "N/A")  # Get the value for 'turn' or 'N/A' if not present
            phase = jsonData.get("phase", "N/A")  # Get the value for 'phase' or 'N/A' if not present
            gameID = jsonData["gameID"]
            latestUpdate = jsonData["latestUpdate"]
            message = (
                f"SYNC ERROR IN: Bus save - gameID: {gameID} - User: {request.user.username} - JSON_LU: {latestUpdate} - DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} -- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {currentPlayersArr}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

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

        # Set current players via presenter
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], acting_username=actor_name, old_latest_update=oldVer, current_player_seats=jsonData.get("nextPlayerSeats"))

        # SAVE BEFORE NOTIFICATIONS
        currentGame.save()

        if jsonData["status"] == "FINISHED":
            # _winnerArray is an array of [winner_username, winner_username, ...]
            # _tournamentData is an array [ [username], [username, username,... TB_VALUE], [username, username,..., TB_VALUE], [...etc] ]
            # NB THE FIRST ENTRY IS AN ARRAY OF (MULTIPLE) WINNER(S)
            presenter.endGame(
                request,
                jsonData["winner"],
                jsonData["finalPositions"],
                (jsonData.get("tournamentData") if jsonData.get("tournamentData") else []),  # NB THIS DOES NOT EXIST
                jsonData["gameID"],
                winnerSeat=jsonData.get("winnerSeat"),
                finalPositionsSeats=jsonData.get("finalPositionsSeats"),
            )
            # presenter.endGame(
            #    request,
            #    jsonData["winner"],
            #    jsonData["finalPositions"],
            #    jsonData["gameID"],
            # )

        else:
            # Send Notifications
            starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            if len(jsonData["nextPlayer"]) > 0 and jsonData["status"] != "FINISHED" and 102 not in starting_options:
                playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
                if "BusBot" in playerListToNotify:
                    playerListToNotify.remove("BusBot")
                if request.user.username in playerListToNotify:
                    playerListToNotify.remove(request.user.username)
                if len(playerListToNotify) > 0:
                    presenter.sendYourTurnNotification(
                        "BUS",
                        playerListToNotify,
                        jsonData["gameID"],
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
            if len(currentRewindData) == 0:
                currentRewindData.append(jsonData["data"])
            else:
                # else check last one isn't same as cufrent, and if not then add
                if len(currentRewindData) == 0 or currentRewindData[-1] != jsonData["data"]:
                    currentRewindData.append(jsonData["data"])
                    # Limit to 20 rewind points by removing oldest
                    while len(currentRewindData) > 20:
                        currentRewindData.pop(0)
                # MAYBE ADD AN INDENT TO THIS LINE????

            currentGame.rewindData = json.dumps(currentRewindData)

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
        currentRewindDataArray = json.loads(currentGame.rewindData) if currentGame.rewindData else []
        if len(currentRewindDataArray) == 0:
            return JsonResponse(
                {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )

        loadData = currentGame.gameData

        # ELSE if there is not any current move data
        if len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()

        while loadData == currentGame.gameData and len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()
        currentGame.gameData = loadData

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
        starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        if len(jsonData["nextPlayer"]) > 0 and 102 not in starting_options:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if "BusBot" in playerListToNotify:
                playerListToNotify.remove("BusBot")
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "BUS",
                    playerListToNotify,
                    jsonData["gameID"],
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

    elif jsonData["action"] == "saveGameDataAfterKickout":
        currentPlayersArr = presenter.getArrayOfIsCurrentPlayers()
        if not latest_update_ok(request, jsonData["latestUpdate"], currentGame.latestUpdate, currentGame.gameData):  # and not jsonData["ignoreSync"]:
            turn = jsonData.get("turn", "N/A")
            phase = jsonData.get("phase", "N/A")
            message = (
                f"SYNC ERROR IN: Bus saveGameDataAfterKickout - gameID: {jsonData['gameID']} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} "
                f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {currentPlayersArr}"
            )
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Mirror URR: only the player who is actually on turn may be kicked, and only
        # when the server itself says the timer expired - a kickout dialog left open on
        # a client outlives the move (the rewind) that reset the clock.
        # Nobody on turn means the game is already stuck, so there is nothing left to
        # protect: letting the kickout through is what lets the client drop the player
        # from its turn order and save the game back to a playable state.
        # A legacy row can also be current while already missing/kicked; treat that
        # as nobody on turn so the kickout can repair the game instead of refusing.
        live_current_usernames = set(
            currentGame.players.filter(is_current=True, is_missing=False, is_kicked=False).values_list("player__username", flat=True)
        )
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if target_gp.player == request.user or (voter_gp and target_gp.pk == voter_gp.pk):
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)
        target_user = target_gp.player
        target_username = target_user.username
        target_on_turn = not live_current_usernames or target_username in live_current_usernames
        if not target_on_turn or presenter.kickoutRequired() != 2:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)

        # Voting layer: 3p+ games need a majority vote to kick, unless the
        # requester's own vote for this target is more than 2 days old.
        # If the vote is only recorded, return straight away without kicking.
        kickout_vote_result = presenter.processKickoutVote(voter, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

        _missingPlayer = target_user
        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)
        # addMissingPlayer/addKickedPlayer no-op when the flags are already set, so a
        # legacy row can still claim the turn; clear it explicitly.
        currentGame.players.filter(player=_missingPlayer).update(is_current=False)

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        ## WHY WAS THIS COMMENTED OUT????
        # currentGame.currentPlayers = jsonData["nextPlayer"]
        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    return HttpResponse(status=204)  # No Content


@login_required
def changeBUSviewport(request):
    if request.method != "PUT":
        return JsonResponse({"error": "Wrong request."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "saveBoardPreference":
        try:
            profile = Profile.objects.get(user=request.user)
            options = _preferred_bus_options(profile)
            options[1] = int(jsonData["boardNumber"])
            profile.preferredBUSoptions = json.dumps(options, separators=(",", ":"))
            profile.save()
        except Profile.DoesNotExist:
            print(f"* * * * * CHANGE BUS BOARD ERROR: Profile not found for {request.user.username}")
        except (KeyError, ValueError) as e:
            print(f"* * * * * CHANGE BUS BOARD ERROR:  {str(e)} {request.user.username}")
        return JsonResponse(
            {
                "response": "ok",
            }
        )

    elif jsonData["action"] == "zoom":
        try:
            currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="BUS")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None
        zoomLevels = json.loads(currentGame.zoomLevels)
        playerNumber = int(jsonData["playerNumber"])
        # Ensure zoomLevels array is long enough
        while len(zoomLevels) <= playerNumber:
            zoomLevels.append(120)  # Add default zoom level for new players

        zoomLevels[playerNumber] = int(jsonData["zoomLevel"])
        if jsonData["allPlayers"]:
            for i in range(len(zoomLevels)):
                zoomLevels[i] = int(jsonData["zoomLevel"])

        currentGame.zoomLevels = json.dumps(zoomLevels)
        currentGame.save()
        return JsonResponse(
            {
                "response": "ok",
            }
        )

    return HttpResponse(status=204)  # No Content


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "BUS")


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")


@login_required()
def updateFinishedGameDataFormat(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    # Validate required fields
    if jsonData.get("action") != "updateFinishedGameDataFormat":
        return JsonResponse({"error": "Invalid action."}, status=400)

    if not jsonData.get("gameID"):
        return JsonResponse({"error": "Game ID required."}, status=400)

    if not jsonData.get("gameData"):
        return JsonResponse({"error": "Game data required."}, status=400)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="BUS")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    # Verify game is finished
    if currentGame.gameStatus != "FINISHED":
        return JsonResponse({"error": "Game is not finished."}, status=400)

    # Update game data with new compressed format
    currentGame.gameData = jsonData["gameData"]
    currentGame.save()

    # Find the next highest ID of a finished BUS game after the requested gameID
    next_game = Game.objects.filter(gameCode="BUS", gameStatus="FINISHED", id__gt=jsonData["gameID"]).order_by("id").first()

    next_game_id = next_game.id if next_game else None

    return JsonResponse({"nextGameID": next_game_id})


@login_required
def BUSstats(request):
    with open("./BUS/BUSstats/BUS_stats.json") as f:
        data = json.load(f)

    return render(
        request,
        "BUS/BUSstats.html",
        {
            "timeString": data["time_string"],
            "all_data": data["player_counts"],
        },
    )


@login_required
def BUSstatGames(request):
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
        Game.objects.filter(id__in=gameIDs_page, gameCode="BUS")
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
        "BUS/BUSstatGames.html",
        {
            "finishedGamesList": finishedGamesListJson,
            "page": int(page),
            "num_pages": num_pages,
            "total_games_count_unique": total_games_count_unique,  # Pass the total count to the template
            "total_games_count": total_games_count,
            "game_ids_json": request.POST["game_ids"],  # Pass the game_ids back to the template
        },
    )
