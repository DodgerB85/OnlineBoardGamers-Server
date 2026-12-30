import base64
import gzip
import json
import time
import zlib
from typing import TYPE_CHECKING, cast

from django.contrib.auth.decorators import login_required
from django.db import transaction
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
from Lobby.models import Game, GamePlayer
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, is_super_user, validated_actor_name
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


def _row_kickout_flexi_data(game):
    return [[gp.player.username, gp.flexiSecondsUsed] for gp in game.players.select_related("player") if gp.player and gp.flexiSecondsUsed]


if TYPE_CHECKING:
    from Lobby.presenters import ROWpresenter


def index(request):
    return HttpResponse("Hello, world. You're at ROW", headers={"X-Robots-Tag": "noindex"})


def ROWhelp(request):
    return render(request, "ROW/ROWhelp.html")


@login_required()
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
    returnData["hiddenData"] = json.dumps(_row_hidden_for_viewer(request, currentGame))
    if spoilerFree:
        opening = _row_server_data(currentGame).get("opening", "") if currentGame.gameStatus == "FINISHED" else ""
        returnData["hiddenData"] = json.dumps({"opening": opening} if opening else {})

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
            "preferredROWoptions": [-1],
        }
    )

    if not result["is_authenticated"]:
        return _render_row_game(request, returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -1 if (is_game_admin(request.user) or is_super_user(request.user)) else -9
    try:
        preferred_row_options = json.loads(getattr(result["user_profile"], "preferredROWoptions", "") or "[-1]")
    except (TypeError, ValueError):
        preferred_row_options = [-1]
    returnData["preferredROWoptions"] = preferred_row_options if isinstance(preferred_row_options, list) and preferred_row_options else [-1]

    if not result["is_involved"]:
        return _render_row_game(request, returnData)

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

    return _render_row_game(request, returnData)


def _decode_row_game_data(game_data):
    """Decode the compact gzip+base64 model stored in gameData."""
    raw = safe_gzip_decompress(base64.b64decode(game_data)).decode("utf-8")
    return json.loads(raw)


def _encode_row_game_data(payload):
    text = json.dumps(payload, separators=(",", ":"))
    return base64.b64encode(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)).decode("ascii")


def _row_server_data(game):
    """ROW's common hidden blob lives in a small JSON envelope in Game.serverData."""
    try:
        data = json.loads(game.serverData) if game.serverData else {}
    except (TypeError, ValueError):
        data = {}
    return data if isinstance(data, dict) else {}


def _row_all_player_hidden(game):
    return {
        gp.player.username: gp.hiddenData
        for gp in game.players.select_related("player").all()
        if gp.player and isinstance(gp.hiddenData, str) and gp.hiddenData
    }


def _row_is_training(game):
    try:
        return rf.SO_TRAINING_GAME in json.loads(game.startingOptions or "[]")
    except (TypeError, ValueError):
        return False


def _row_hidden_for_viewer(request, game, *, reveal_all=False, current_name=None):
    """Project the hidden blobs for this viewer; the server never decodes them."""
    user_gp = None
    if request.user.is_authenticated:
        user_gp = game.players.select_related("player").filter(player=request.user).first()
        if user_gp and (user_gp.is_missing or user_gp.is_kicked):
            user_gp = None
    training = _row_is_training(game)
    training_viewer = training and request.user.is_authenticated and game.creator_id == request.user.id
    admin = request.user.is_authenticated and (is_game_admin(request.user) or is_super_user(request.user))
    finished = game.gameStatus == "FINISHED"
    server_data = _row_server_data(game)
    if finished:
        # Finished games are public: all hands, decks and piles are visible to
        # every viewer, including spectators.
        finished_data = server_data.get("finished")
        players = finished_data.get("players", {}) if isinstance(finished_data, dict) else {}
        if not isinstance(players, dict):
            players = {}
        if not players:
            players = _row_all_player_hidden(game)
        return {
            "common": server_data.get("common", ""),
            "opening": server_data.get("opening", ""),
            "players": players,
        }
    current_gp = game.players.select_related("player").filter(is_current=True).first()
    if current_name is None and current_gp and current_gp.player:
        current_name = current_gp.player.username
    ai_turn = bool(current_name and current_name.startswith("RowAI"))
    is_current = bool(user_gp and current_name == user_gp.player.username)
    common = server_data.get("common", "") if reveal_all or training_viewer or admin or is_current or (user_gp and ai_turn) else ""
    opening = server_data.get("opening", "") if reveal_all or training_viewer or admin else ""
    if reveal_all or training_viewer or admin:
        players = _row_all_player_hidden(game)
    elif user_gp:
        players = {user_gp.player.username: user_gp.hiddenData} if user_gp.hiddenData else {}
        # Any participant may run Garth, so its hidden deck is not kept from them.
        for gp in game.players.select_related("player").all():
            if gp.player and gp.player.username.startswith("RowAI") and gp.hiddenData:
                players[gp.player.username] = gp.hiddenData
    else:
        players = {}
    result = {"common": common, "opening": opening, "players": players}
    # Other seats' draw/hand/discard are inspectable from the board, so send
    # participants their deck blobs without exposing hidden history or turn state.
    if user_gp and not (reveal_all or training_viewer or admin or finished):
        result["decks"] = _row_all_player_hidden(game)
    return result


def _row_apply_saved_hidden(request, game, hidden, *, game_start=False, allow_all=False):
    """Store the client's hidden blobs after validating which seats it may write."""
    if isinstance(hidden, str):
        try:
            hidden = json.loads(hidden) if hidden.strip() else None
        except ValueError:
            hidden = None
    if not isinstance(hidden, dict):
        return
    user_gp = game.players.select_related("player").filter(player=request.user).first()
    current_gp = game.players.select_related("player").filter(is_current=True).first()
    hidden_name = hidden.get("playerName")
    target_gp = game.players.select_related("player").filter(player__username=hidden_name).first() if hidden_name else None
    training = _row_is_training(game)
    training_owner = training and game.creator_id == request.user.id
    admin = is_game_admin(request.user) or is_super_user(request.user)
    all_allowed = training_owner or admin or allow_all or (game_start and game.creator_id == request.user.id)
    seat_allowed = bool(
        target_gp
        and (
            target_gp.pk == (user_gp.pk if user_gp else None)
            or target_gp.pk == (current_gp.pk if current_gp else None)
            or target_gp.is_missing
            or target_gp.is_kicked
            or str(hidden_name).startswith("RowAI")
        )
    )
    server_data = _row_server_data(game)
    if all_allowed or seat_allowed:
        if hidden.get("common"):
            server_data["common"] = hidden["common"]
        if hidden.get("opening"):
            server_data["opening"] = hidden["opening"]
        if server_data:
            game.serverData = json.dumps(server_data, separators=(",", ":"))
    updates = []
    player_rows = hidden.get("players") if isinstance(hidden.get("players"), dict) else {}
    if player_rows:
        for name, blob in player_rows.items():
            if not isinstance(blob, str) or not blob:
                continue
            gp = game.players.select_related("player").filter(player__username=name).first()
            if not gp:
                continue
            writable = all_allowed or (
                gp.pk == (user_gp.pk if user_gp else None)
                or gp.pk == (current_gp.pk if current_gp else None)
                or gp.is_missing
                or gp.is_kicked
                or name.startswith("RowAI")
            )
            if writable:
                gp.hiddenData = blob
                updates.append(gp)
    elif isinstance(hidden.get("player"), str) and hidden["player"]:
        if target_gp and seat_allowed:
            target_gp.hiddenData = hidden["player"]
            updates.append(target_gp)
    if updates:
        GamePlayer.objects.bulk_update(updates, ["hiddenData"])


def _row_hidden_snapshot(game):
    return {"server": _row_server_data(game), "players": _row_all_player_hidden(game)}


def _row_current_name(public_data):
    try:
        payload = _decode_row_game_data(public_data)
        state = payload[rfROW.EXPORT_STATE]
        player = state[rfROW.STATE_PLAYERS][state[rfROW.STATE_CURRENT_PLAYER]]
        return player[0]
    except (TypeError, ValueError, IndexError, KeyError, OSError, zlib.error):
        return None


def _render_row_game(request, data):
    response = render(request, "ROW/showROWgame.html", data)
    response["Cache-Control"] = "private, no-store"
    return response



def append_row_history(game_data, event_type, player_index, created, params=None):
    try:
        payload = _decode_row_game_data(game_data)
    except (TypeError, ValueError, OSError, zlib.error):
        return game_data
    if not isinstance(payload, list) or len(payload) <= rfROW.EXPORT_HISTORY or payload[0] != rfROW.EXPORT_VERSION:
        return game_data
    history = payload[rfROW.EXPORT_HISTORY]
    if not isinstance(history, list):
        history = payload[rfROW.EXPORT_HISTORY] = []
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
    entry = [event_type, player_index if player_index is not None else -1, delta]
    if params is not None:
        entry.append(params)
    history.append(entry)
    return _encode_row_game_data(payload)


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

    try:
        payload = _decode_row_game_data(currentGame.gameData)
    except (TypeError, ValueError, OSError, zlib.error):
        payload = None
    if isinstance(payload, list) and len(payload) > 1 and payload[0] == rfROW.EXPORT_VERSION:
        state = payload[rfROW.EXPORT_STATE]
        if isinstance(state, list) and len(state) > rfROW.STATE_STATUS:
            state[rfROW.STATE_STATUS] = rfROW.STATUS_ENDED
            currentGame.gameData = _encode_row_game_data(payload)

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
    # Both save the Game row; commit together so a concurrent ROWdata read never
    # sees a queue with only the current seat or a mismatched gameData/queue pair.
    with transaction.atomic():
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

    if not (can_act_in_game(request.user, currentGame) or is_super_user(request.user)):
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
        # ROW has no server-side stack processing: treat this as a normal save
        # that also releases any transaction lock.
        if currentGame.transactionID and jsonData.get("transactionID", "") == currentGame.transactionID:
            currentGame.transactionID = ""
        return performSaveROWGame(request, currentGame, jsonData)

    elif jsonData["action"] == "resign":
        if str(latest_update) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True}, safe=False)

        player = None
        if is_super_user(request.user) and isinstance(jsonData.get("seat"), int):
            player = currentGame.players.filter(
                seat_order=jsonData["seat"], is_missing=False, is_kicked=False
            ).select_related("player").first()
        else:
            player = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).first()
        if player is None:
            return JsonResponse({"error": gettext("Only an active player can resign.")}, status=403)
        if currentGame.players.filter(is_missing=False, is_kicked=False).count() <= 1:
            return JsonResponse({"error": gettext("The last active player cannot resign.")}, status=403)

        history_data = append_row_history(currentGame.gameData, rfROW.HIST_RESIGN, player.seat_order, currentGame.created)
        was_current = player.is_current
        presenter.addMissingPlayer(player.player)
        presenter.checkForHostChange(player.player)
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

    elif jsonData["action"] == "passKickout":
        if str(latest_update) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True}, safe=False)
        participant = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
        if not participant and not (is_game_admin(request.user) or is_super_user(request.user)):
            return JsonResponse({"error": gettext("Only an active player can keep a timed-out player.")}, status=403)
        if presenter.kickoutRequired() == 0:
            return JsonResponse({"error": gettext("This player has not timed out.")}, status=400)
        # shortcut: keeping a timed-out player resets the clock; skipping their
        # turn needs their hidden hand/deck, which another seat does not have.
        presenter.clearKickoutVotes()
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _row_kickout_flexi_data(currentGame),
            },
            safe=False,
        )

    elif jsonData["action"] == "kickout":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: ROW kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        participant = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
        if not participant and not (is_game_admin(request.user) or is_super_user(request.user)):
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)

        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None or target_gp.is_missing or target_gp.is_kicked:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        voter = request.user
        voter_gp = None
        if is_super_user(request.user) and isinstance(jsonData.get("seat"), int):
            voter_gp = currentGame.players.filter(
                seat_order=jsonData["seat"], is_missing=False, is_kicked=False
            ).select_related("player").first()
            if voter_gp:
                voter = voter_gp
        if target_gp.player == request.user or (voter_gp and target_gp.pk == voter_gp.pk):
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

        kickout_vote_result = presenter.processKickoutVote(voter, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

        kicker_gp = voter_gp
        if kicker_gp is None:
            kicker_gp = currentGame.players.filter(player=request.user).first()
        kicker_seat = kicker_gp.seat_order if kicker_gp and kicker_gp.seat_order is not None else -1
        history_data = append_row_history(
            currentGame.gameData,
            rfROW.HIST_KICKOUT,
            target_gp.seat_order,
            currentGame.created,
            [kicker_seat],
        )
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
        while len(currentRewindDataArray) > 0 and (loadData if isinstance(loadData, str) else (loadData[0] if loadData else "")) == currentGame.gameData:
            loadData = currentRewindDataArray.pop()

        if isinstance(loadData, str):
            public_data, server_data, player_data = loadData, {}, {}
            legacy_rewind = True
        else:
            public_data = loadData[0] if len(loadData) > 0 else ""
            server_data = loadData[1] if len(loadData) > 1 and isinstance(loadData[1], dict) else {}
            player_data = loadData[2] if len(loadData) > 2 and isinstance(loadData[2], dict) else {}
            legacy_rewind = False

        # The row names the account that clicked Rewind, not the player whose
        # turn happened to be in progress.
        actor = -1
        actor_gp = currentGame.players.filter(player=request.user).first()
        if actor_gp and actor_gp.seat_order is not None:
            actor = actor_gp.seat_order
        currentGame.gameData = append_row_history(public_data, rfROW.HIST_REWIND, actor, currentGame.created)
        if not legacy_rewind:
            currentGame.serverData = json.dumps(server_data, separators=(",", ":")) if server_data else ""
            # A rewind snapshot can lack a seat's hidden blob (e.g. the opening save was
            # skipped). Keep that seat's current blob instead of clearing their cards.
            for gp in currentGame.players.select_related("player").all():
                if gp.player and gp.player.username in player_data:
                    gp.hiddenData = player_data[gp.player.username]
                    gp.save(update_fields=["hiddenData"])
        PwipeAllMoveData(currentGame)
        currentGame.rewindTempData = json.dumps([currentGame.gameData, _row_server_data(currentGame), _row_all_player_hidden(currentGame)])
        currentGame.rewindData = json.dumps(currentRewindDataArray)

        presenter.clearKickoutVotes()
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()

        return JsonResponse(
            {
                "gameData": currentGame.gameData,
                "hiddenData": json.dumps(
                    _row_hidden_for_viewer(request, currentGame, current_name=_row_current_name(currentGame.gameData))
                ),
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _row_kickout_flexi_data(currentGame),
            },
            safe=False,
        )

    elif jsonData["action"] == "updateDataFromLoadRewind":
        # Second half of a rewind: reject if another write landed between the load and this update.
        if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True}, safe=False)
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        currentGame.gameData = jsonData["gameData"]
        with transaction.atomic():
            presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
            presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))
        # Keep the redo anchor in the same representation as the loaded model.
        if currentGame.rewindTempData:
            currentGame.rewindTempData = json.dumps([currentGame.gameData, _row_server_data(currentGame), _row_all_player_hidden(currentGame)])

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _row_kickout_flexi_data(currentGame),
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
    previous_hidden = _row_hidden_snapshot(currentGame)
    currentGame.gameData = jsonData["gameData"]
    _row_apply_saved_hidden(
        request,
        currentGame,
        jsonData.get("hiddenData"),
        game_start=bool(jsonData.get("gameStart")),
        allow_all=bool(jsonData.get("gameStart") and (not previous_game_data or previous_game_data.strip() in ("", "{}"))),
    )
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
        # Both save the Game row; commit together so a concurrent ROWdata read never
        # sees a queue with only the current seat or a mismatched gameData/queue pair.
        with transaction.atomic():
            presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["allIsCurrentPlayers"], acting_username=nameToUse, old_latest_update=oldVer, current_player_seats=jsonData.get("allIsCurrentPlayerSeats"))
            presenter.setServerCurrentPlayerNamesInTurnOrder(jsonData["allRemainingPlayersInTurnOrder"], seats=jsonData.get("allRemainingPlayerSeats"))

    # SAVE BEFORE NOTIFICATIONS
    currentGame.save()

    if jsonData.get("status") == "FINISHED":
        winner_seats = jsonData.get("winnerSeats")
        if winner_seats is None and jsonData.get("winnerSeat") is not None:
            winner_seats = [jsonData["winnerSeat"]]
        presenter.endGame(
            request,
            jsonData["winnerUsername"],
            jsonData["finalPositions"],
            (jsonData.get("tournamentData") if jsonData.get("tournamentData") else []),
            jsonData["gameID"],
            winnerSeats=winner_seats,
            finalPositionsSeats=jsonData.get("finalPositionsSeats"),
            finalReveal=bool(jsonData.get("finalReveal")),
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
        # payload plus hidden state lets the first end-turn save dedupe it.
        currentGame.rewindData = json.dumps([[currentGame.gameData, _row_server_data(currentGame), _row_all_player_hidden(currentGame)]])
        currentGame.rewindTempData = ""
    elif jsonData.get("saveRewind", True) and jsonData.get("status") != "FINISHED":
        # Mid-turn hidden-information saves are checkpoints too: the point being
        # left is the turn start or the previous draw, so a rewind returns there.
        doSaveRewind(currentGame, jsonData, previous_game_data, previous_hidden)

    if not mid_turn_save:
        presenter.clearKickoutVotes()
    currentGame.save()

    return JsonResponse(
        {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "KickoutFlexiDataArray": _row_kickout_flexi_data(currentGame),
        },
        safe=False,
    )


def doSaveRewind(currentGame, jsonData, previous_game_data, previous_hidden):
    if not previous_game_data or previous_game_data.strip() in ("", "{}"):
        # First save without the gameStart flag: the new position is the point.
        new_point = [currentGame.gameData, _row_server_data(currentGame), _row_all_player_hidden(currentGame)]
    else:
        new_point = [previous_game_data, previous_hidden.get("server", {}), previous_hidden.get("players", {})]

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
        try:
            temp_point = json.loads(currentGame.rewindTempData)
        except (TypeError, ValueError):
            temp_point = currentGame.rewindTempData
        if not currentRewindData or currentRewindData[-1] != temp_point:
            currentRewindData.append(temp_point)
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

    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        raise Http404(gettext("Game does not exist"))
    presenter = cast("ROWpresenter", currentGame.presenter())
    if dataType in (2, 4) and not request.user.is_authenticated:
        return JsonResponse({"error": "Not authenticated"}, status=401)
    viewer_username = request.user.username if request.user.is_authenticated else ""

    if dataType == 4:
        user_gp = currentGame.players.select_related("player").filter(player=request.user).first()
        current_gp = currentGame.players.select_related("player").filter(is_current=True).first()
        ai_turn = bool(current_gp and current_gp.player and current_gp.player.username.startswith("RowAI"))
        training_owner = _row_is_training(currentGame) and currentGame.creator_id == request.user.id
        if not (is_game_admin(request.user) or is_super_user(request.user)) and not training_owner and not (user_gp and (user_gp.is_current or ai_turn)):
            return JsonResponse({"error": gettext("Only the current player can reveal hidden data.")}, status=403)
        response = JsonResponse({"hiddenData": json.dumps(_row_hidden_for_viewer(request, currentGame, reveal_all=True))})
        response["Cache-Control"] = "private, no-store"
        return response

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED" and request.user.is_authenticated:
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        response = JsonResponse(
            {
                "gameData": currentGame.gameData if currentGame.gameData else "{}",
                "hiddenData": json.dumps(_row_hidden_for_viewer(request, currentGame)),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "turn": currentGame.turn,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "currentPlayerNames": presenter.getRemainingTurnOrderNames(),
                "kickoutVotesData": presenter.getKickoutVotesData(),
                "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _row_kickout_flexi_data(currentGame),
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(viewer_username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(viewer_username),
                "transactionID": currentGame.transactionID,
            }
        )
        response["Cache-Control"] = "private, no-store"
        return response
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
                    "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                    "KickoutFlexiDataArray": _row_kickout_flexi_data(currentGame),
                },
                safe=False,
            )
        response = JsonResponse(
            {
                "latest": False,
                "gameData": currentGame.gameData if currentGame.gameData else "{}",
                "hiddenData": json.dumps(_row_hidden_for_viewer(request, currentGame)),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "turn": currentGame.turn,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "currentPlayerNames": presenter.getRemainingTurnOrderNames(),
                "kickoutVotesData": presenter.getKickoutVotesData(),
                "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _row_kickout_flexi_data(currentGame),
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(viewer_username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(viewer_username),
                "transactionID": currentGame.transactionID,
            }
        )
        response["Cache-Control"] = "private, no-store"
        return response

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
