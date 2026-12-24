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
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, is_super_user, resolve_kickout_voter, validated_actor_name
from Lobby.sharedFunctions.sharedFunctions import (
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)

from . import DDLconstants as rfDDL
from .common import create_ddl_game
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress

if TYPE_CHECKING:
    from Lobby.presenters import DDLpresenter


def kickout_state_data(currentGame, presenter):
    flexi_data = [
        [gp.player.username, gp.flexiSecondsUsed]
        for gp in currentGame.players.select_related("player").exclude(is_kicked=True)
        if gp.player and gp.flexiSecondsUsed
    ]
    return {
        "kickoutRequired": presenter.kickoutRequired(),
        "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        "KickoutFlexiDataArray": flexi_data,
        "kickoutVotesData": presenter.getKickoutVotesData(),
        "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
    }


def index(request):
    return HttpResponse("Hello, world. You're at DDL", headers={"X-Robots-Tag": "noindex"})


def DDLhelp(request):
    return render(request, "DDL/DDLhelp.html")


def createDDLgame(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    return create_ddl_game(request)


def showDDLgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "DDL",
        default_zoom=16,
        settings_debug_key="DDL_USE_SOURCE_CODE",
        clear_chat_notification=False,
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("DDLpresenter", currentGame.presenter())

    returnData = {**result["base_data"]}
    # gameData is a gzip+base64 string produced by the client.
    returnData["gameData"] = returnData["gameData"] if returnData["gameData"] else ""
    returnData["gameCreationTimestamp"] = int(currentGame.created) / 1000 if currentGame.created else 0
    returnData["setupSeed"] = currentGame.playerOrderSeed
    returnData["maxPlayers"] = currentGame.maxPlayers
    returnData["displayNames"] = "[]"
    loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    is_training_game = rf.SO_TRAINING_GAME in loadedStartingOptions
    returnData["trainingOwner"] = bool(
        is_training_game
        and request.user.is_authenticated
        and (
            currentGame.creator_id == request.user.id
            or is_game_admin(request.user)
            or is_super_user(request.user)
        )
    )
    if returnData["trainingOwner"]:
        creator_gp = currentGame.players.filter(player_id=currentGame.creator_id).first()
        hidden = creator_gp.hiddenData if creator_gp and isinstance(creator_gp.hiddenData, dict) else {}
        names = hidden.get("practiceDisplayNames") if isinstance(hidden, dict) else None
        if isinstance(names, list) and names:
            returnData["displayNames"] = json.dumps(names, separators=(",", ":"))

    currentPlayersArr = []
    if currentGame.phase in rfDDL.MAIN_PHASES:
        currentPlayersArr = json.dumps(presenter.getRemainingTurnOrderNames())
    elif currentGame.phase == rfDDL.PHASE_GAME_OVER:
        currentPlayersArr = json.dumps(presenter.getArrayOfIsCurrentPlayers())

    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "pov": -99,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(False, False)),
            "currentPlayers": currentPlayersArr,
        }
    )

    if not result["is_authenticated"]:
        return render(request, "DDL/showDDLgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -9

    # Chat notification clearing (mirrors the other games)
    all_gps_including_kicked = list(currentGame.players.select_related("player").all())
    chat_notify_ids_all = {gp.player.id for gp in all_gps_including_kicked if gp.player and gp.has_chat_notification}
    if request.user.id in chat_notify_ids_all:
        returnData["chatNotification"] = True
        presenter.removeChatNotification(request.user)
        currentGame.save()

    if not result["is_involved"]:
        return render(request, "DDL/showDDLgame.html", returnData)

    returnData.update(result["involved_data"])

    return render(request, "DDL/showDDLgame.html", returnData)


def processDDLturn(request):
    return process_game_with_mutex(request, _processDDLturn, mutex_prefix="processTurn_")


@login_required()
def _processDDLturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]
    latest_update = str(jsonData.get("latestUpdate", 0))

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="DDL")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("DDLpresenter", currentGame.presenter())

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if jsonData["action"] == "saveBid":
        return saveDDLBid(request, currentGame, jsonData)

    elif jsonData["action"] == "getBids":
        return getDDLBids(currentGame, jsonData)

    elif jsonData["action"] == "openTiebreak":
        return openDDLTiebreak(request, currentGame, jsonData)

    if jsonData["action"] == "saveGame":
        return performSaveDDLGame(request, currentGame, jsonData)

    elif jsonData["action"] == "saveAndUpdateNotifictionsAfterStack":
        # Generic alias: the scaffold has no server-side stack processing, so
        # this is just a normal save that also releases any transaction lock.
        if currentGame.transactionID and jsonData.get("transactionID", "") == currentGame.transactionID:
            currentGame.transactionID = ""
        return performSaveDDLGame(request, currentGame, jsonData)

    elif jsonData["action"] == "resign":
        submitted_update = jsonData.get("latestUpdate")
        if submitted_update is None or str(submitted_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: DDL resign - gameID: {game_id} - User: {request.user.username} - JSON_LU: {submitted_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        user_gp = None
        if is_super_user(request.user) and isinstance(jsonData.get("seat"), int) and not isinstance(jsonData.get("seat"), bool):
            user_gp = currentGame.players.select_related("player").filter(seat_order=jsonData["seat"], is_missing=False, is_kicked=False).first()
        else:
            user_gp = currentGame.players.select_related("player").filter(player=request.user, is_missing=False, is_kicked=False).first()
        if user_gp is None:
            return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)
        _missingPlayer = user_gp.player
        presenter.addMissingPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)
        presenter.clearKickoutVotes()

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                **kickout_state_data(currentGame, presenter),
            },
            safe=False,
        )

    elif jsonData["action"] == "kickout":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: DDL kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None or target_gp.is_missing or target_gp.is_kicked:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if (
            voter_gp is None
            or voter_gp.is_missing
            or voter_gp.is_kicked
            or target_gp.player == request.user
            or target_gp.pk == voter_gp.pk
        ):
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)
        if not target_gp.is_current or presenter.kickoutRequired() not in (1, 2):
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)

        kickout_vote_result = presenter.processKickoutVote(voter, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(
                {
                    **kickout_vote_result,
                    "latestUpdate": currentGame.latestUpdate,
                    "missingPlayers": presenter.getMissingPlayersNamesArray(),
                    **kickout_state_data(currentGame, presenter),
                },
                safe=False,
            )

        _missingPlayer = target_gp.player
        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)

        # Cannot rewind past a kickout.
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "voteCast": False,
                **kickout_state_data(currentGame, presenter),
            },
            safe=False,
        )

    elif jsonData["action"] == "loadRewind":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: DDL loadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        if not currentGame.rewindData or currentGame.rewindData == "[]":
            return JsonResponse({"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")}, safe=False)

        currentRewindDataArray = json.loads(currentGame.rewindData)
        if not currentRewindDataArray:
            return JsonResponse({"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")}, safe=False)

        PwipeAllMoveData(currentGame)
        loadData = currentRewindDataArray.pop() if currentRewindDataArray else ""
        while len(currentRewindDataArray) > 0 and loadData == currentGame.gameData:
            loadData = currentRewindDataArray.pop()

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
                **kickout_state_data(currentGame, presenter),
            },
            safe=False,
        )

    elif jsonData["action"] == "updateDataFromLoadRewind":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: DDL updateDataFromLoadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
        presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))
        currentGame.gameData = jsonData["gameData"]

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                **kickout_state_data(currentGame, presenter),
            },
            safe=False,
        )

    return HttpResponse(status=204)  # No Content


def saveDDLBid(request, currentGame, jsonData):
    """Store one player's sealed starting-auction bid outside gameData."""
    try:
        starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    except json.JSONDecodeError:
        starting_options = []
    if rfDDL.SO_AUCTION not in starting_options:
        return JsonResponse({"ok": False, "error": gettext("This game has no starting auction.")}, safe=False)
    if currentGame.phase != rfDDL.PHASE_SETUP:
        return JsonResponse({"ok": False, "error": gettext("The setup phase is over.")}, safe=False)

    gp = currentGame.players.select_related("player").filter(player=request.user, is_kicked=False, is_missing=False).first()
    if gp is None:
        return JsonResponse({"ok": False, "error": gettext("You are not an active player in this game.")}, safe=False)

    round_number = 2 if int(jsonData.get("round", 1)) == 2 else 1
    if round_number == 2:
        tied_players = getDDLTiebreakPlayers(currentGame)
        if request.user.username not in tied_players:
            return JsonResponse({"ok": False, "error": gettext("You are not in this tie-break.")}, safe=False)

    bid = max(0, min(999, int(jsonData.get("bid", 0))))
    existing = gp.moveDataJSON if isinstance(gp.moveDataJSON, dict) else {}
    bids = existing.get("ddlBids") if isinstance(existing.get("ddlBids"), dict) else {}
    if "ddlBid" in existing and existing.get("round") is not None:
        bids[str(existing["round"])] = int(existing["ddlBid"])
    if str(round_number) in bids and bids[str(round_number)] != bid:
        return JsonResponse({"ok": False, "error": gettext("Your bid has already been submitted.")}, safe=False)
    bids[str(round_number)] = bid
    gp.moveDataJSON = {**existing, "ddlBids": bids}
    gp.save(update_fields=["moveDataJSON"])
    return JsonResponse({"ok": True}, safe=False)


def openDDLTiebreak(request, currentGame, jsonData):
    if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
        return JsonResponse({"ok": False, "syncError": True}, safe=False)
    starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    if currentGame.phase != rfDDL.PHASE_SETUP or rfDDL.SO_AUCTION not in starting_options:
        return JsonResponse({"ok": False, "error": gettext("The setup phase is over.")}, status=400)

    active_players = list(currentGame.players.select_related("player").filter(is_kicked=False, is_missing=False).order_by("seat_order"))
    coordinator = active_players[0]
    if coordinator.player != request.user or not coordinator.is_current:
        return JsonResponse({"ok": False, "error": gettext("Only the current player can open the tie-break.")}, status=403)
    tied_players = jsonData.get("tiedPlayers")
    active_names = {gp.player.username for gp in active_players if gp.player}
    if (
        not isinstance(tied_players, list)
        or len(tied_players) < 2
        or any(not isinstance(name, str) or name not in active_names for name in tied_players)
        or len(set(tied_players)) != len(tied_players)
    ):
        return JsonResponse({"ok": False, "error": gettext("Invalid tie-break players.")}, status=400)
    if any(not isinstance(gp.moveDataJSON, dict) or "1" not in gp.moveDataJSON.get("ddlBids", {}) for gp in active_players):
        return JsonResponse({"ok": False, "error": gettext("Waiting for the other players to bid.")}, status=400)

    # Keep one immutable participant roster so a reader cannot narrow a sealed round.
    roster_owner = currentGame.players.order_by("seat_order").first()
    move_data = roster_owner.moveDataJSON or {}
    existing_players = move_data.get("ddlTiebreakPlayers")
    if existing_players and set(existing_players) != set(tied_players):
        return JsonResponse({"ok": False, "error": gettext("The tie-break players are already set.")}, status=400)
    roster_owner.moveDataJSON = {**move_data, "ddlTiebreakPlayers": tied_players}
    roster_owner.save(update_fields=["moveDataJSON"])
    return JsonResponse({"ok": True}, safe=False)


def getDDLTiebreakPlayers(currentGame):
    roster_owner = currentGame.players.order_by("seat_order").first()
    move_data = roster_owner.moveDataJSON or {}
    return move_data.get("ddlTiebreakPlayers", [])


def getDDLBids(currentGame, jsonData):
    """Reveal bids only when every required player has submitted one."""
    round_number = 2 if int(jsonData.get("round", 1)) == 2 else 1
    active_gps = list(currentGame.players.select_related("player").filter(is_kicked=False, is_missing=False))
    tied_players = getDDLTiebreakPlayers(currentGame) if round_number == 2 else []
    if round_number == 2:
        if not tied_players:
            return JsonResponse({"ready": False, "bids": {}, "missing": []}, safe=False)
        required = [gp for gp in active_gps if gp.player and gp.player.username in tied_players]
    else:
        required = [gp for gp in active_gps if gp.player]

    missing = []
    bids = {}
    for gp in required:
        data = gp.moveDataJSON if isinstance(gp.moveDataJSON, dict) else {}
        bids_by_round = data.get("ddlBids") if isinstance(data.get("ddlBids"), dict) else {}
        value = bids_by_round.get(str(round_number))
        if value is None and data.get("round") == round_number and "ddlBid" in data:
            value = data["ddlBid"]
        if value is not None:
            bids[gp.player.username] = int(value)
        else:
            missing.append(gp.player.username)
    return JsonResponse({"ready": len(missing) == 0, "bids": bids if not missing else {}, "missing": missing}, safe=False)


def performSaveDDLGame(request, currentGame, jsonData):
    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)
    game_id = currentGame.id
    presenter = cast("DDLpresenter", currentGame.presenter())

    if str(latest_update) != str(db_latest_update):
        message = (
            f"SYNC ERROR IN: DDL save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {db_latest_update} -- JSON_turn: {jsonData.get('turn', 'N/A')} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {jsonData.get('phase', 'N/A')} -- DB_phase: {currentGame.phase}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    submitted_actor = jsonData.get("checkName") or jsonData.get("BKSN")
    nameToUse = validated_actor_name(request, submitted_actor, currentGame)
    if submitted_actor and submitted_actor != nameToUse:
        current_players = presenter.getArrayOfIsCurrentPlayers()
        # The keep-in-game/skip action may act only for the current timed-out seat.
        if (
            not currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
            or not current_players
            or submitted_actor != current_players[0]
            or presenter.kickoutRequired() not in (1, 2)
        ):
            return JsonResponse({"syncError": True}, safe=False)
        nameToUse = submitted_actor

    # Rewind points are the position before the save, so a rewind restores the
    # state before the last decision.
    previous_game_data = currentGame.gameData
    currentGame.gameData = jsonData["gameData"]
    previous_phase = currentGame.phase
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
    presenter.setServerCurrentPlayerNamesInTurnOrder(
        jsonData.get("allRemainingPlayersInTurnOrder") or jsonData.get("allIsCurrentPlayers") or [],
        seats=jsonData.get("allRemainingPlayerSeats") or jsonData.get("allIsCurrentPlayerSeats"),
    )

    # SAVE BEFORE NOTIFICATIONS
    currentGame.save()

    if previous_phase == rfDDL.PHASE_SETUP and currentGame.phase == rfDDL.PHASE_MAIN:
        PwipeAllMoveData(currentGame)

    if jsonData.get("status") == "FINISHED":
        presenter.endGame(
            request,
            jsonData["winnerUsername"],
            jsonData["finalPositions"],
            (jsonData.get("tournamentData") if jsonData.get("tournamentData") else []),
            jsonData["gameID"],
            winnerSeats=jsonData.get("winnerSeats"),
            finalPositionsSeats=jsonData.get("finalPositionsSeats"),
        )
    else:
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        allIsCurrentPlayers = jsonData["allIsCurrentPlayers"]
        if len(allIsCurrentPlayers) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions and not jsonData.get("noNotify"):
            playerListToNotify = [p.strip() for p in presenter.getArrayOfIsCurrentPlayers() if p.strip() not in {request.user.username, "DdlBot"}]
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification("DDL", playerListToNotify, currentGame.id, presenter.getGameName(), currentGame, oldVer)

    if jsonData.get("saveRewind", True):
        doSaveRewind(currentGame, previous_game_data)

    presenter.clearKickoutVotes()
    currentGame.save()

    return JsonResponse(
        {
            "latestUpdate": currentGame.latestUpdate,
            **kickout_state_data(currentGame, presenter),
        },
        safe=False,
    )


def doSaveRewind(currentGame, previous_game_data):
    new_point = previous_game_data

    if currentGame.rewindData:
        try:
            currentRewindData = json.loads(currentGame.rewindData)
            if currentRewindData and currentRewindData[-1] == new_point:
                return
        except json.JSONDecodeError:
            currentRewindData = []
    else:
        currentRewindData = []

    if currentGame.rewindTempData:
        if not currentRewindData or currentRewindData[-1] != currentGame.rewindTempData:
            currentRewindData.append(currentGame.rewindTempData)
        currentGame.rewindTempData = ""

    # The first save has no stored position yet; an empty entry must never
    # become a rewind point.
    if new_point and (not currentRewindData or currentRewindData[-1] != new_point):
        currentRewindData.append(new_point)
        if len(currentRewindData) > 20:
            currentRewindData = currentRewindData[-20:]

    currentGame.rewindData = json.dumps(currentRewindData)


@login_required()
def sendChatMessageDDL(request):
    return process_game_with_mutex(request, _sendChatMessageDDL, mutex_prefix="processChat_")


@login_required()
def _sendChatMessageDDL(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "sendChatMessage":
        game_id = jsonData["gameID"]
        new_entry = jsonData["newEntry"]

        try:
            currentGame = Game.objects.get(id=game_id, gameCode="DDL")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None

        if (
            not isinstance(new_entry, list)
            or len(new_entry) < 3
            or not isinstance(new_entry[2], str)
            or len(new_entry[2]) > 2000
        ):
            return JsonResponse({"error": gettext("Invalid chat entry")}, status=400)
        new_entry[0] = request.user.username

        currentChatData = _decompressGenericChat(currentGame.chatData)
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
def bugEntryDDL(request):
    return shared_bug_entry(request, "DDL", extra_info_fn=lambda g: "Options: " + g.startingOptions)


@login_required()
def saveNotesDDL(request):
    return shared_save_notes(request, "DDL")


@login_required
def saveZoomDDL(request):
    return shared_save_zoom(request, "DDL")


@login_required()
def DDLdata(request, dataType=1):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="DDL")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("DDLpresenter", currentGame.presenter())

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        return JsonResponse(
            {
                "gameData": currentGame.gameData if currentGame.gameData else "",
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "transactionID": currentGame.transactionID,
                **kickout_state_data(currentGame, presenter),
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
            return JsonResponse({"latest": True, **kickout_state_data(currentGame, presenter)}, safe=False)
        return JsonResponse(
            {
                "latest": False,
                "gameData": currentGame.gameData if currentGame.gameData else "",
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "transactionID": currentGame.transactionID,
                **kickout_state_data(currentGame, presenter),
            }
        )

    return HttpResponse(status=204)  # No Content


#########################################################
#
#   MOVE DATA HELPERS
#
#########################################################


def PwipeAllMoveData(currentGame):
    for gp in currentGame.players.all():
        gp.moveDataJSON = None
        gp.save(update_fields=["moveDataJSON"])


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")
