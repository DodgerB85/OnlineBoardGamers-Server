import base64
import gzip
import json
import time
import zlib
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
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, validated_actor_name
from Lobby.sharedFunctions.sharedFunctions import (
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)

from . import ROWconstants as rfROW
from .common import create_row_game
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress

ROW_DB_LOCK_NAME = "lockROWgame_"

if TYPE_CHECKING:
    from Lobby.presenters import ROWpresenter


def index(request):
    return HttpResponse("Hello, world. You're at ROW", headers={"X-Robots-Tag": "noindex"})


def ROWhelp(request):
    return render(request, "ROW/ROWhelp.html")


def createROWgame(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    return create_row_game(request)


def showROWgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "ROW",
        default_zoom=16,
        settings_debug_key="ROW_USE_SOURCE_CODE",
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("ROWpresenter", currentGame.presenter())

    returnData = {**result["base_data"]}
    # The ROW client decodes the compact gzip+base64 model from gameData.
    returnData["gameData"] = returnData["gameData"] if returnData["gameData"] else "{}"

    # Edition is carried as a starting option.
    loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    returnData["edition"] = "SECOND" if rfROW.SO_SECOND_EDITION in loadedStartingOptions else "FIRST"
    returnData["railsToTheNorth"] = rfROW.SO_RTTN in loadedStartingOptions
    returnData["simmental"] = rfROW.SO_SIMMENTAL in loadedStartingOptions
    returnData["mode"] = "STRATEGIC" if rfROW.SO_MODE_STRATEGIC in loadedStartingOptions else "ORIGINAL"
    returnData["buildings"] = "BEGINNER" if rfROW.SO_BUILDINGS_BEGINNER in loadedStartingOptions else "RANDOMIZED"
    returnData["playerOrder"] = "BIDDING" if rfROW.SO_PLAYER_ORDER_BIDDING in loadedStartingOptions else "RANDOMIZED"
    returnData["variant"] = "BALANCED" if rfROW.SO_VARIANT_BALANCED in loadedStartingOptions else "ORIGINAL"
    returnData["stationMasterPromos"] = rfROW.SO_STATION_MASTER_PROMOS in loadedStartingOptions
    returnData["building11"] = rfROW.SO_BUILDING_11 in loadedStartingOptions
    returnData["building13"] = rfROW.SO_BUILDING_13 in loadedStartingOptions
    automa_option = next((c for c in loadedStartingOptions if c in rfROW.AUTOMA_OPTIONS), None)
    returnData["automaGame"] = automa_option is not None
    returnData["difficulty"] = rfROW.AUTOMA_DIFFICULTY_BY_OPTION.get(automa_option, "EASY")

    currentPlayersArr = []
    if currentGame.phase in rfROW.MAIN_PHASES:
        currentPlayersArr = json.dumps(presenter.getRemainingTurnOrderNames())
    elif currentGame.phase == rfROW.PHASE_GAME_OVER:
        currentPlayersArr = json.dumps(presenter.getArrayOfIsCurrentPlayers())

    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "pov": -99,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(True)),
            "currentPlayers": currentPlayersArr,
            "missingPlayers": json.dumps(presenter.getMissingPlayersNamesArray()),
            "displayNames": {},
        }
    )

    if not result["is_authenticated"]:
        return render(request, "ROW/showROWgame.html", returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -1 if is_game_admin(request.user) else -9
    returnData["preferredROWoptions"] = json.loads(getattr(result["user_profile"], "preferredROWoptions", "") or "[-1]")

    if not result["is_involved"]:
        return render(request, "ROW/showROWgame.html", returnData)

    returnData.update(result["involved_data"])

    # A new practice game's aliases wait in the creator's notes; hand them over once and the client saves them.
    user_gp = result["user_gp"]
    if currentGame.gameData == "" and user_gp and user_gp.player_id == currentGame.creator_id and user_gp.notes and rf.SO_TRAINING_GAME in json.loads(currentGame.startingOptions or "[]"):
        try:
            returnData["displayNames"] = dict(zip(rf.SHADOW_PLAYER_NAMES, json.loads(user_gp.notes)))
        except ValueError:
            pass
        else:
            user_gp.notes = ""
            user_gp.save(update_fields=["notes"])
            returnData["notes"] = ""

    returnData.update(
        {
            "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
            "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
        }
    )

    return render(request, "ROW/showROWgame.html", returnData)


def _decode_row_game_data(game_data):
    """Return (payload, was_compressed). Production payloads are gzip+base64;
    plain JSON stays readable for older/debug saves and the test fixtures."""
    if not game_data:
        return {}, False
    try:
        raw = safe_gzip_decompress(base64.b64decode(game_data)).decode("utf-8")
        return json.loads(raw), True
    except (TypeError, ValueError, OSError, zlib.error):
        pass
    try:
        return json.loads(game_data), False
    except (TypeError, ValueError):
        return {}, False


def _encode_row_game_data(payload, compressed):
    text = json.dumps(payload, separators=(",", ":"))
    if not compressed:
        return text
    return base64.b64encode(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)).decode("ascii")


def append_row_history(game_data, event_type, player_index, created):
    payload, compressed = _decode_row_game_data(game_data)
    if isinstance(payload, list):
        if len(payload) <= rfROW.EXPORT_HISTORY or payload[0] != rfROW.EXPORT_VERSION:
            return game_data
        history = payload[rfROW.EXPORT_HISTORY]
        if not isinstance(history, list):
            history = payload[2] = []
    elif isinstance(payload, dict):
        history = payload.setdefault("history", [])
    else:
        payload = {}
        history = payload["history"] = []
    try:
        base = int(created) // 1000
    except (TypeError, ValueError):
        base = int(time.time())
    used = sum(
        int(entry[2])
        for entry in history
        if isinstance(entry, list) and len(entry) > 2 and isinstance(entry[2], (int, float))
    )
    delta = max(0, int(time.time()) - base - used)
    while len(history) >= rfROW.HISTORY_LIMIT:
        dropped = history.pop(0)
        if history:
            history[0][2] += dropped[2]
    history.append([event_type, player_index if player_index is not None else -1, delta])
    return _encode_row_game_data(payload, compressed)


def _finishIfOnePlayerLeft(request, currentGame, presenter):
    """End the game as soon as a resignation/kick leaves one active seat.

    A client cannot compute standings after it has left, so the server finishes
    the game from the last saved position. The winner is the last active seat and
    every departed seat is ranked last.
    """
    active = list(
        currentGame.players.filter(is_missing=False, is_kicked=False).select_related("player").order_by("seat_order")
    )
    if len(active) != 1 or active[0].player is None:
        return False
    winner = active[0]

    positions = [[winner.seat_order]]
    tournament_data = [[winner.player.username]]
    for gp in currentGame.players.select_related("player").order_by("seat_order"):
        if gp.pk == winner.pk or gp.player is None:
            continue
        positions.append([gp.seat_order])
        tournament_data.append([gp.player.username, 0])

    payload, compressed = _decode_row_game_data(currentGame.gameData)
    if isinstance(payload, list) and len(payload) > 1 and payload[0] == rfROW.EXPORT_VERSION:
        state = payload[rfROW.EXPORT_STATE]
        if isinstance(state, list) and len(state) > rfROW.STATE_STATUS:
            state[rfROW.STATE_STATUS] = rfROW.STATUS_ENDED
            currentGame.gameData = _encode_row_game_data(payload, compressed)
    elif isinstance(payload, dict) and payload.get("v") == 1:
        payload["status"] = "ENDED"
        currentGame.gameData = _encode_row_game_data(payload, compressed)

    currentGame.phase = rfROW.PHASE_GAME_OVER
    newVer = (int(currentGame.latestUpdate) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
    presenter.endGame(
        request,
        [winner.player.username],
        positions,
        tournament_data,
        currentGame.id,
        winnerSeats=[winner.seat_order],
    )
    return True


def _promoteNextCurrentPlayer(currentGame, presenter):
    """Move the turn to the next active player after the current seat leaves.

    ``addMissingPlayer``/``addKickedPlayer`` only remove the seat from the
    server turn order. Without this, a resignation on your own turn leaves the
    game with no current player and every client refuses to act.
    """
    missing = set(presenter.getMissingPlayersNamesArray())
    names = [name for name in presenter.getRemainingTurnOrderNames() if name not in missing]
    if not names:
        currentGame.players.update(is_current=False, remainingTurnOrder=None)
        currentGame.serverCurrentPlayerNamesInTurnOrder = []
        currentGame.save()
        return
    presenter.setCurrentPlayersFromArrInTurnOrder([names[0]])
    presenter.setServerCurrentPlayerNamesInTurnOrder(names)


def processROWturn(request):
    return process_game_with_mutex(request, _processROWturn, mutex_prefix="processTurn_")


@login_required()
def _processROWturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    game_id = jsonData["gameID"]
    latest_update = str(jsonData.get("latestUpdate", 0))

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="ROW")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("ROWpresenter", currentGame.presenter())

    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    # A finished game is final: ignore late saves, votes and resignations from
    # stale tabs instead of letting them overwrite the stored result.
    if currentGame.gameStatus == "FINISHED":
        return JsonResponse(
            {
                "finishedGame": True,
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": 0,
            },
            safe=False,
        )

    if jsonData["action"] == "saveGame":
        return performSaveROWGame(request, currentGame, jsonData)

    elif jsonData["action"] == "saveAndUpdateNotifictionsAfterStack":
        # Generic alias: the scaffold has no server-side stack processing, so
        # this is just a normal save that also releases any transaction lock.
        if currentGame.transactionID and jsonData.get("transactionID", "") == currentGame.transactionID:
            currentGame.transactionID = ""
        return performSaveROWGame(request, currentGame, jsonData)

    elif jsonData["action"] == "resign":
        if str(latest_update) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True}, safe=False)

        player = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).first()
        if player is None:
            return JsonResponse({"error": gettext("Only an active player can resign.")}, status=403)
        if currentGame.players.filter(is_missing=False, is_kicked=False).count() <= 1:
            return JsonResponse({"error": gettext("The last active player cannot resign.")}, status=403)

        history_data = append_row_history(currentGame.gameData, rfROW.HIST_RESIGN, player.seat_order, currentGame.created)
        was_current = player.is_current
        presenter.addMissingPlayer(request.user)
        presenter.checkForHostChange(request.user)
        currentGame.gameData = history_data
        if _finishIfOnePlayerLeft(request, currentGame, presenter):
            return JsonResponse(
                {
                    "latestUpdate": currentGame.latestUpdate,
                    "missingPlayers": presenter.getMissingPlayersNamesArray(),
                    "secondsToNextKickout": 0,
                    "finishedGame": True,
                },
                safe=False,
            )
        if was_current:
            _promoteNextCurrentPlayer(currentGame, presenter)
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

    elif jsonData["action"] == "kickout":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: ROW kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        participant = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
        if not participant and not is_game_admin(request.user):
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)

        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None or target_gp.player == request.user or target_gp.is_missing or target_gp.is_kicked:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)

        # Mirror URR/BUS: only the player actually on turn can be kicked, and
        # only when the server itself says the timer expired. A dialog left open
        # on a client can outlive the move that reset the clock.
        live_current_ids = set(
            currentGame.players.filter(is_current=True, is_missing=False, is_kicked=False).values_list("pk", flat=True)
        )
        target_on_turn = not live_current_ids or target_gp.pk in live_current_ids
        if not target_on_turn or presenter.kickoutRequired() != 2:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)

        kickout_vote_result = presenter.processKickoutVote(request.user, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

        history_data = append_row_history(currentGame.gameData, rfROW.HIST_KICKOUT, target_gp.seat_order, currentGame.created)
        was_current = target_gp.pk in live_current_ids
        _missingPlayer = target_gp.player
        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)
        currentGame.gameData = history_data
        if _finishIfOnePlayerLeft(request, currentGame, presenter):
            return JsonResponse(
                {
                    "latestUpdate": currentGame.latestUpdate,
                    "missingPlayers": presenter.getMissingPlayersNamesArray(),
                    "secondsToNextKickout": 0,
                    "finishedGame": True,
                },
                safe=False,
            )
        if was_current or not live_current_ids:
            _promoteNextCurrentPlayer(currentGame, presenter)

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
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    elif jsonData["action"] == "loadRewind":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: ROW loadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        if not currentGame.rewindData or currentGame.rewindData == "[]":
            return JsonResponse({"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")}, safe=False)

        currentRewindDataArray = json.loads(currentGame.rewindData)
        if not currentRewindDataArray:
            return JsonResponse({"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")}, safe=False)

        loadData = currentRewindDataArray.pop() if currentRewindDataArray else ""
        while len(currentRewindDataArray) > 0 and loadData == currentGame.gameData:
            loadData = currentRewindDataArray.pop()

        actor = -1
        if not is_game_admin(request.user):
            actor_gp = currentGame.players.filter(player=request.user).first()
            if actor_gp and actor_gp.seat_order is not None:
                actor = actor_gp.seat_order
        currentGame.gameData = append_row_history(loadData, rfROW.HIST_REWIND, actor, currentGame.created)
        PwipeAllMoveData(currentGame)
        currentGame.rewindTempData = currentGame.gameData
        currentGame.rewindData = json.dumps(currentRewindDataArray)

        presenter.clearKickoutVotes()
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

    elif jsonData["action"] == "updateDataFromLoadRewind":
        # Second half of a rewind: reject if another write landed between the load and this update.
        if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True}, safe=False)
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


def performSaveROWGame(request, currentGame, jsonData):
    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)
    game_id = currentGame.id
    presenter = cast("ROWpresenter", currentGame.presenter())
    mid_turn_save = bool(jsonData.get("midTurnSave"))

    # A finished game is final: ignore late saves from stale tabs.
    if currentGame.gameStatus == "FINISHED":
        return JsonResponse(
            {
                "finishedGame": True,
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": 0,
            },
            safe=False,
        )

    if str(latest_update) != str(db_latest_update):
        message = (
            f"SYNC ERROR IN: ROW save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {db_latest_update} -- JSON_turn: {jsonData.get('turn', 'N/A')} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {jsonData.get('phase', 'N/A')} -- DB_phase: {currentGame.phase}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    nameToUse = validated_actor_name(request, jsonData.get("checkName") or jsonData.get("BKSN"), currentGame)

    # Rewind points are the position before the save, so a rewind restores the
    # state before the last saved turn.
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

    if not mid_turn_save:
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
            winnerSeats=jsonData.get("winnerSeats"),
        )
    elif not mid_turn_save:
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        allIsCurrentPlayers = jsonData["allIsCurrentPlayers"]
        if len(allIsCurrentPlayers) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = [p.strip() for p in presenter.getArrayOfIsCurrentPlayers() if p.strip() not in {request.user.username, "RowBot", "RowAI"}]
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification("ROW", playerListToNotify, currentGame.id, presenter.getGameName(), currentGame, oldVer)

    if jsonData.get("gameStart") and not mid_turn_save:
        # The opening save is itself the first rewind point. Storing the exact
        # payload lets the first end-turn save dedupe instead of adding a copy.
        currentGame.rewindData = json.dumps([currentGame.gameData])
        currentGame.rewindTempData = ""
    elif not mid_turn_save and jsonData.get("saveRewind", True) and jsonData.get("status") != "FINISHED":
        doSaveRewind(currentGame, jsonData, previous_game_data)

    if not mid_turn_save:
        presenter.clearKickoutVotes()
    currentGame.save()

    return JsonResponse(
        {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        },
        safe=False,
    )


def doSaveRewind(currentGame, jsonData, previous_game_data):
    new_point = previous_game_data

    if not new_point or new_point.strip() in ("", "{}"):
        # The first save has no stored position. The client's save already carries
        # the opening position it generated, so rewind can still reach that board.
        game_data = jsonData["gameData"]
        payload = _decode_row_game_data(game_data)[0] if isinstance(game_data, str) else game_data
        new_point = ""
        if isinstance(payload, list) and len(payload) > rfROW.EXPORT_OPENING and payload[0] == rfROW.EXPORT_VERSION:
            opening = payload[rfROW.EXPORT_OPENING]
            # A setup recipe cannot be expanded server-side. The game-start save
            # already stored the full opening payload, so this fallback is skipped.
            if isinstance(opening, list) and opening and opening[0] != rfROW.SETUP_RECIPE:
                display_names = payload[rfROW.EXPORT_DISPLAY_NAMES] if len(payload) > rfROW.EXPORT_DISPLAY_NAMES else None
                new_point = _encode_row_game_data([payload[0], opening, [], 1, None, display_names], True)
        elif isinstance(payload, dict):
            opening = payload.get("replayInitial")
            if isinstance(opening, dict):
                new_point = json.dumps(opening)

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

    # An empty entry must never become a rewind point.
    if new_point and (not currentRewindData or currentRewindData[-1] != new_point):
        currentRewindData.append(new_point)
        if len(currentRewindData) > 20:
            currentRewindData = currentRewindData[-20:]

    currentGame.rewindData = json.dumps(currentRewindData)


@login_required()
def sendChatMessageROW(request):
    return process_game_with_mutex(request, _sendChatMessageROW, mutex_prefix="processChat_")


@login_required()
def _sendChatMessageROW(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "sendChatMessage":
        game_id = jsonData["gameID"]
        new_entry = jsonData["newEntry"]

        try:
            currentGame = Game.objects.get(id=game_id, gameCode="ROW")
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
def bugEntryROW(request):
    return shared_bug_entry(request, "ROW", extra_info_fn=lambda g: "Options: " + g.startingOptions)


@login_required()
def saveNotesROW(request):
    return shared_save_notes(request, "ROW")


@login_required
def saveZoomROW(request):
    return shared_save_zoom(request, "ROW")


@login_required()
def ROWdata(request, dataType=1):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="ROW")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("ROWpresenter", currentGame.presenter())

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        return JsonResponse(
            {
                "gameData": currentGame.gameData if currentGame.gameData else "{}",
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "turn": currentGame.turn,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "currentPlayerNames": presenter.getRemainingTurnOrderNames(),
                "kickoutVotesData": presenter.getKickoutVotesData(),
                "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                "kickoutRequired": presenter.kickoutRequired(),
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
                "transactionID": currentGame.transactionID,
            }
        )
    elif dataType == 2:
        presenter.removeChatNotification(request.user)
        currentGame.save()
        return JsonResponse({"chatData": currentGame.chatData}, safe=True)

    if dataType == 3:
        gameUpdate = int(jsonData.get("latestUpdate", 0) or 0)
        latestUpdate = int(currentGame.latestUpdate)
        if gameUpdate == latestUpdate:
            # Kickout votes do not bump latestUpdate (that would reset the timer),
            # so still return the small vote snapshot on an otherwise unchanged poll.
            return JsonResponse(
                {
                    "latest": True,
                    "kickoutVotesData": presenter.getKickoutVotesData(),
                    "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                    "kickoutRequired": presenter.kickoutRequired(),
                },
                safe=False,
            )
        return JsonResponse(
            {
                "latest": False,
                "gameData": currentGame.gameData if currentGame.gameData else "{}",
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "turn": currentGame.turn,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "currentPlayerNames": presenter.getRemainingTurnOrderNames(),
                "kickoutVotesData": presenter.getKickoutVotesData(),
                "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                "kickoutRequired": presenter.kickoutRequired(),
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(request.user.username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(request.user.username),
                "transactionID": currentGame.transactionID,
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
