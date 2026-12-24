import base64
import binascii
import gzip
import json
import time
import zlib
from typing import TYPE_CHECKING, cast

from django.contrib.auth.decorators import login_required
from django.http import Http404, HttpResponse, JsonResponse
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
from Lobby.sharedFunctions.permissions import (
    can_act_in_game,
    is_game_admin,
    is_super_user,
    resolve_kickout_voter,
    validated_actor_name,
)
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from Lobby.sharedFunctions.sharedFunctions import SF_updateFlexiTime
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage

from . import UNDconstants as rfUND
from .common import create_und_game

if TYPE_CHECKING:
    from Lobby.presenters import UNDpresenter

_DECODE_ERRORS = (TypeError, ValueError, OSError, zlib.error, binascii.Error)


def _und_kickout_flexi_data(game):
    return [
        [gp.player.username, gp.flexiSecondsUsed]
        for gp in game.players.select_related("player")
        if gp.player and gp.flexiSecondsUsed
    ]


def index(request):
    return HttpResponse("Hello, world. You're at UND", headers={"X-Robots-Tag": "noindex"})


def UNDhelp(request):
    return render(request, "UND/UNDhelp.html")


@login_required()
def createUNDgame(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)
    return create_und_game(request)


def _decode_und_game_data(game_data):
    raw = safe_gzip_decompress(base64.b64decode(game_data)).decode("utf-8")
    return json.loads(raw)


def _encode_und_game_data(payload):
    text = json.dumps(payload, separators=(",", ":"))
    return base64.b64encode(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)).decode("ascii")


def _und_server_data(game):
    try:
        data = json.loads(game.serverData) if game.serverData else {}
    except (TypeError, ValueError):
        data = {}
    return data if isinstance(data, dict) else {}


def _und_all_player_hidden(game):
    return {
        gp.player.username: gp.hiddenData
        for gp in game.players.select_related("player").all()
        if gp.player and isinstance(gp.hiddenData, str) and gp.hiddenData
    }


def _und_is_training(game):
    try:
        return rf.SO_TRAINING_GAME in json.loads(game.startingOptions or "[]")
    except (TypeError, ValueError):
        return False


def _und_current_name(game_data, game):
    """Decode the public compact state's current seat into its username."""
    try:
        payload = _decode_und_game_data(game_data)
        if not isinstance(payload, list) or len(payload) <= rfUND.EXPORT_STATE or payload[0] != rfUND.EXPORT_VERSION:
            return None
        state = payload[rfUND.EXPORT_STATE]
        current = state.get("current") if isinstance(state, dict) else None
        if not isinstance(current, int) or isinstance(current, bool):
            return None
        gp = game.players.select_related("player").filter(seat_order=current).first()
        return gp.player.username if gp and gp.player else None
    except _DECODE_ERRORS:
        return None


def _und_hidden_for_viewer(request, game, *, reveal_all=False, current_name=None):
    """Project the hidden blobs for this viewer; the server never decodes them."""
    user_gp = None
    if request.user.is_authenticated:
        user_gp = game.players.select_related("player").filter(player=request.user).first()
        if user_gp and (user_gp.is_missing or user_gp.is_kicked):
            user_gp = None
    training = _und_is_training(game)
    training_viewer = training and request.user.is_authenticated and game.creator_id == request.user.id
    admin = request.user.is_authenticated and (is_game_admin(request.user) or is_super_user(request.user))
    finished = game.gameStatus == "FINISHED"
    server_data = _und_server_data(game)
    if finished:
        # Finished games are public: every hand, deck and pile is visible.
        finished_data = server_data.get("finished")
        players = finished_data.get("players", {}) if isinstance(finished_data, dict) else {}
        if not isinstance(players, dict):
            players = {}
        if not players:
            players = _und_all_player_hidden(game)
        return {
            "common": server_data.get("common", ""),
            "opening": server_data.get("opening", ""),
            "players": players,
        }
    current_gp = game.players.select_related("player").filter(is_current=True).first()
    if current_name is None and current_gp and current_gp.player:
        current_name = current_gp.player.username
    if current_name is not None:
        is_current = bool(user_gp and user_gp.player and user_gp.player.username == current_name)
    else:
        is_current = bool(user_gp and user_gp.is_current)
    privileged = reveal_all or training_viewer or admin
    if privileged:
        common = server_data.get("common", "")
    elif training:
        common = ""
    else:
        common = server_data.get("common", "") if is_current else ""
    opening = server_data.get("opening", "") if privileged else ""
    if privileged:
        players = _und_all_player_hidden(game)
    elif training:
        # Practice hidden state belongs only to its creator/admin.
        players = {}
    elif user_gp:
        players = {user_gp.player.username: user_gp.hiddenData} if user_gp.hiddenData else {}
    else:
        players = {}
    return {"common": common, "opening": opening, "players": players}


def _und_apply_saved_hidden(request, game, hidden, *, game_start=False, allow_all=False):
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
    target_gp = (
        game.players.select_related("player").filter(player__username=hidden_name).first()
        if isinstance(hidden_name, str) and hidden_name
        else None
    )
    training_owner = _und_is_training(game) and game.creator_id == request.user.id
    admin = is_game_admin(request.user) or is_super_user(request.user)
    all_allowed = training_owner or admin or allow_all or (game_start and game.creator_id == request.user.id)

    def writable(gp):
        return bool(
            gp
            and (
                all_allowed
                or gp.pk == (user_gp.pk if user_gp else None)
                or gp.pk == (current_gp.pk if current_gp else None)
                or gp.is_missing
                or gp.is_kicked
            )
        )

    seat_allowed = writable(target_gp)
    server_allowed = all_allowed or seat_allowed or bool(user_gp and current_gp and user_gp.pk == current_gp.pk)
    server_data = _und_server_data(game)
    if server_allowed:
        if isinstance(hidden.get("common"), str) and hidden["common"]:
            server_data["common"] = hidden["common"]
        if isinstance(hidden.get("opening"), str) and hidden["opening"]:
            server_data["opening"] = hidden["opening"]
        if server_data:
            game.serverData = json.dumps(server_data, separators=(",", ":"))
    updates = []
    player_rows = hidden.get("players") if isinstance(hidden.get("players"), dict) else {}
    if player_rows:
        for name, blob in player_rows.items():
            if not isinstance(name, str) or not isinstance(blob, str) or not blob:
                continue
            gp = game.players.select_related("player").filter(player__username=name).first()
            if not gp or not writable(gp):
                continue
            gp.hiddenData = blob
            updates.append(gp)
    elif isinstance(hidden.get("player"), str) and hidden["player"] and target_gp and seat_allowed:
        target_gp.hiddenData = hidden["player"]
        updates.append(target_gp)
    if updates:
        GamePlayer.objects.bulk_update(updates, ["hiddenData"])


def _und_hidden_snapshot(game):
    return {"server": _und_server_data(game), "players": _und_all_player_hidden(game)}


def _render_und_game(request, data):
    response = render(request, "UND/showUNDgame.html", data)
    response["Cache-Control"] = "private, no-store"
    return response


def append_und_history(game_data, event_type, player_index, created, params=None):
    try:
        payload = _decode_und_game_data(game_data)
    except _DECODE_ERRORS:
        return game_data
    if not isinstance(payload, list) or len(payload) <= rfUND.EXPORT_HISTORY or payload[0] != rfUND.EXPORT_VERSION:
        return game_data
    history = payload[rfUND.EXPORT_HISTORY]
    if not isinstance(history, list):
        history = payload[rfUND.EXPORT_HISTORY] = []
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
    return _encode_und_game_data(payload)


def _und_finish_if_one_player_left(request, currentGame, presenter):
    """End the game as soon as a resignation/kick leaves one active seat."""
    active = list(
        currentGame.players.filter(is_missing=False, is_kicked=False, is_ai=False)
        .select_related("player")
        .order_by("seat_order")
    )
    if len(active) != 1 or active[0].player is None:
        return False
    winner = active[0]

    positions = [[winner.seat_order]]
    for gp in currentGame.players.select_related("player").order_by("seat_order"):
        if gp.pk == winner.pk or gp.player is None:
            continue
        positions.append([gp.seat_order])

    currentGame.phase = rfUND.PHASE_GAME_OVER
    newVer = (int(currentGame.latestUpdate) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
    presenter.endGame(
        request,
        [winner.player.username],
        positions,
        [],
        currentGame.id,
        winnerSeats=[winner.seat_order],
        finalPositionsSeats=positions,
    )
    return True


def _und_promote_next_current_player(currentGame, presenter):
    missing = set(presenter.getMissingPlayersNamesArray())
    names = [name for name in presenter.getRemainingTurnOrderNames() if name not in missing]
    if not names:
        currentGame.players.update(is_current=False, remainingTurnOrder=None)
        currentGame.serverCurrentPlayerNamesInTurnOrder = []
        currentGame.save()
        return
    presenter.setCurrentPlayersFromArrInTurnOrder([names[0]])
    presenter.setServerCurrentPlayerNamesInTurnOrder(names)


def showUNDgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "UND",
        default_zoom=16,
        settings_debug_key="UND_USE_SOURCE_CODE",
    )
    if hasattr(result, "status_code") and hasattr(result, "url"):
        return result

    currentGame = result["game"]
    presenter = cast("UNDpresenter", currentGame.presenter())

    returnData = {**result["base_data"]}
    returnData["gameData"] = returnData["gameData"] if returnData["gameData"] else "{}"
    returnData["hiddenData"] = json.dumps(
        _und_hidden_for_viewer(
            request,
            currentGame,
            current_name=_und_current_name(currentGame.gameData, currentGame),
        )
    )
    if spoilerFree:
        opening = _und_server_data(currentGame).get("opening", "") if currentGame.gameStatus == "FINISHED" else ""
        returnData["hiddenData"] = json.dumps({"opening": opening} if opening else {})

    currentPlayersArr = []
    if currentGame.phase in rfUND.MAIN_PHASES:
        currentPlayersArr = json.dumps(presenter.getRemainingTurnOrderNames())
    elif currentGame.phase == rfUND.PHASE_GAME_OVER:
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
        return _render_und_game(request, returnData)

    returnData.update(result["auth_data"])
    returnData["pov"] = -1 if (is_game_admin(request.user) or is_super_user(request.user)) else -9

    if not result["is_involved"]:
        return _render_und_game(request, returnData)

    returnData.update(result["involved_data"])

    # A new practice game's aliases wait in the creator's notes; hand them over once.
    user_gp = result["user_gp"]
    if (
        currentGame.gameData == ""
        and user_gp
        and user_gp.player_id == currentGame.creator_id
        and user_gp.notes
        and rf.SO_TRAINING_GAME in json.loads(currentGame.startingOptions or "[]")
    ):
        try:
            returnData["displayNames"] = dict(zip(rf.SHADOW_PLAYER_NAMES, json.loads(user_gp.notes)))
        except ValueError:
            pass
        else:
            user_gp.notes = ""
            user_gp.save(update_fields=["notes"])
            returnData["notes"] = ""

    return _render_und_game(request, returnData)


def processUNDturn(request):
    if request.method == "POST":
        try:
            jsonData = json.loads(request.body)
            if not isinstance(jsonData, dict) or "gameID" not in jsonData:
                return JsonResponse({"error": gettext("Invalid request.")}, status=400)
        except (TypeError, ValueError):
            return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    return process_game_with_mutex(request, _processUNDturn, mutex_prefix="processTurn_")


@login_required()
def _processUNDturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    try:
        jsonData = json.loads(request.body)
    except (TypeError, ValueError):
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    if not isinstance(jsonData, dict):
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    action = jsonData.get("action")
    if not isinstance(action, str):
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    game_id = jsonData.get("gameID")
    latest_update = str(jsonData.get("latestUpdate", 0))

    try:
        currentGame = Game.objects.get(id=game_id, gameCode="UND")
    except (Game.DoesNotExist, TypeError, ValueError):
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("UNDpresenter", currentGame.presenter())

    if not (can_act_in_game(request.user, currentGame) or is_super_user(request.user)):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    if currentGame.gameStatus == "FINISHED":
        return JsonResponse(
            {
                "finishedGame": True,
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": 0,
            },
            safe=False,
        )

    if action == "saveGame":
        required = ("gameData", "turn", "phase", "status", "allIsCurrentPlayers", "allRemainingPlayersInTurnOrder")
        if any(field not in jsonData for field in required):
            return JsonResponse({"error": gettext("Invalid request.")}, status=400)
        return performSaveUNDGame(request, currentGame, jsonData)

    if action == "resign":
        if str(latest_update) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True}, safe=False)
        if presenter.isTrainingGame():
            return JsonResponse({"error": gettext("Players cannot resign in a practice game.")}, status=403)

        player = None
        if is_super_user(request.user) and isinstance(jsonData.get("seat"), int):
            player = (
                currentGame.players.filter(seat_order=jsonData["seat"], is_missing=False, is_kicked=False)
                .select_related("player")
                .first()
            )
        else:
            player = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).first()
        if player is None:
            return JsonResponse({"error": gettext("Only an active player can resign.")}, status=403)
        if currentGame.players.filter(is_missing=False, is_kicked=False).count() <= 1:
            return JsonResponse({"error": gettext("The last active player cannot resign.")}, status=403)

        history_data = append_und_history(currentGame.gameData, rfUND.HIST_RESIGN, player.seat_order, currentGame.created)
        was_current = player.is_current
        presenter.addMissingPlayer(player.player)
        presenter.checkForHostChange(player.player)
        currentGame.gameData = history_data
        if _und_finish_if_one_player_left(request, currentGame, presenter):
            return JsonResponse(
                {
                    "latestUpdate": currentGame.latestUpdate,
                    "missingPlayers": presenter.getMissingPlayersNamesArray(),
                    "secondsToNextKickout": 0,
                    "kickoutRequired": 0,
                    "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
                    "finishedGame": True,
                },
                safe=False,
            )
        if was_current:
            _und_promote_next_current_player(currentGame, presenter)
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
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
            },
            safe=False,
        )

    if action == "passKickout":
        if str(latest_update) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True}, safe=False)
        participant = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
        if not participant and not (is_game_admin(request.user) or is_super_user(request.user)):
            return JsonResponse({"error": gettext("Only an active player can keep a timed-out player.")}, status=403)
        if presenter.kickoutRequired() == 0:
            return JsonResponse({"error": gettext("This player has not timed out.")}, status=400)
        presenter.clearKickoutVotes()
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
            },
            safe=False,
        )

    if action == "kickout":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: UND kickout - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        participant = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
        if not participant and not (is_game_admin(request.user) or is_super_user(request.user)):
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)

        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None or target_gp.is_missing or target_gp.is_kicked:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if target_gp.player == request.user or (voter_gp and target_gp.pk == voter_gp.pk):
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)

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

        kicker_gp = voter_gp or currentGame.players.filter(player=request.user).first()
        kicker_seat = kicker_gp.seat_order if kicker_gp and kicker_gp.seat_order is not None else -1
        history_data = append_und_history(
            currentGame.gameData,
            rfUND.HIST_KICKOUT,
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
        if _und_finish_if_one_player_left(request, currentGame, presenter):
            return JsonResponse(
                {
                    "latestUpdate": currentGame.latestUpdate,
                    "missingPlayers": presenter.getMissingPlayersNamesArray(),
                    "secondsToNextKickout": 0,
                    "kickoutRequired": 0,
                    "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
                    "finishedGame": True,
                },
                safe=False,
            )
        if was_current or not live_current_ids:
            _und_promote_next_current_player(currentGame, presenter)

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
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
            },
            safe=False,
        )

    if action == "loadRewind":
        if str(latest_update) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: UND loadRewind - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} - DB_LU: {currentGame.latestUpdate}"
            SN_sendAdminErrorMessage(message)
            return JsonResponse({"syncError": True}, safe=False)

        if not currentGame.rewindData or currentGame.rewindData == "[]":
            return JsonResponse(
                {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )
        try:
            currentRewindDataArray = json.loads(currentGame.rewindData)
        except (TypeError, ValueError):
            currentRewindDataArray = []
        if not isinstance(currentRewindDataArray, list) or not currentRewindDataArray:
            return JsonResponse(
                {"errorMessage": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )

        loadData = currentRewindDataArray.pop()

        def public_of(point):
            return point if isinstance(point, str) else (point[0] if isinstance(point, (list, tuple)) and point else "")

        while len(currentRewindDataArray) > 0 and public_of(loadData) == currentGame.gameData:
            loadData = currentRewindDataArray.pop()

        if isinstance(loadData, str):
            public_data, server_data, player_data = loadData, {}, {}
            legacy_rewind = True
        elif isinstance(loadData, (list, tuple)):
            public_data = loadData[0] if len(loadData) > 0 else ""
            server_data = loadData[1] if len(loadData) > 1 and isinstance(loadData[1], dict) else {}
            player_data = loadData[2] if len(loadData) > 2 and isinstance(loadData[2], dict) else {}
            legacy_rewind = False
        else:
            public_data, server_data, player_data = "", {}, {}
            legacy_rewind = True

        actor = -1
        actor_gp = currentGame.players.filter(player=request.user).first()
        if actor_gp and actor_gp.seat_order is not None:
            actor = actor_gp.seat_order
        currentGame.gameData = append_und_history(public_data, rfUND.HIST_REWIND, actor, currentGame.created)
        if not legacy_rewind:
            currentGame.serverData = json.dumps(server_data, separators=(",", ":")) if server_data else ""
            for gp in currentGame.players.select_related("player").all():
                if gp.player and gp.player.username in player_data:
                    gp.hiddenData = player_data[gp.player.username]
                    gp.save(update_fields=["hiddenData"])
        PwipeAllMoveData(currentGame)
        currentGame.rewindTempData = json.dumps([currentGame.gameData, _und_server_data(currentGame), _und_all_player_hidden(currentGame)])
        currentGame.rewindData = json.dumps(currentRewindDataArray)

        presenter.clearKickoutVotes()
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()

        return JsonResponse(
            {
                "gameData": currentGame.gameData,
                "hiddenData": json.dumps(
                    _und_hidden_for_viewer(
                        request,
                        currentGame,
                        current_name=_und_current_name(currentGame.gameData, currentGame),
                    )
                ),
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
            },
            safe=False,
        )

    if action == "updateDataFromLoadRewind":
        if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True}, safe=False)
        required = ("turn", "phase", "gameData", "allIsCurrentPlayers", "allRemainingPlayersInTurnOrder")
        if any(field not in jsonData for field in required):
            return JsonResponse({"error": gettext("Invalid request.")}, status=400)
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        presenter.setCurrentPlayersFromArrInTurnOrder(
            jsonData["allIsCurrentPlayers"],
            current_player_seats=jsonData.get("allIsCurrentPlayerSeats"),
        )
        presenter.setServerCurrentPlayerNamesInTurnOrder(
            jsonData["allRemainingPlayersInTurnOrder"],
            seats=jsonData.get("allRemainingPlayerSeats"),
        )
        currentGame.gameData = jsonData["gameData"]
        if currentGame.rewindTempData:
            currentGame.rewindTempData = json.dumps(
                [currentGame.gameData, _und_server_data(currentGame), _und_all_player_hidden(currentGame)]
            )

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
            },
            safe=False,
        )

    return HttpResponse(status=204)  # No Content


def performSaveUNDGame(request, currentGame, jsonData):
    db_latest_update = currentGame.latestUpdate
    latest_update = jsonData.get("latestUpdate", 0)
    game_id = currentGame.id
    presenter = cast("UNDpresenter", currentGame.presenter())
    mid_turn_save = bool(jsonData.get("midTurnSave"))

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
            f"SYNC ERROR IN: UND save - gameID: {game_id} - User: {request.user.username} - JSON_LU: {latest_update} "
            f"- DB_LU: {db_latest_update} -- JSON_turn: {jsonData.get('turn', 'N/A')} -- DB_turn: {currentGame.turn} "
            f"-- JSON_phase: {jsonData.get('phase', 'N/A')} -- DB_phase: {currentGame.phase}"
        )
        SN_sendAdminErrorMessage(message)
        return JsonResponse({"syncError": True}, safe=False)

    nameToUse = validated_actor_name(
        request,
        jsonData.get("checkName") or jsonData.get("BKSN") or jsonData.get("actor"),
        currentGame,
    )

    # Rewind points are the position before the save.
    previous_game_data = currentGame.gameData
    previous_hidden = _und_hidden_snapshot(currentGame)
    currentGame.gameData = jsonData["gameData"]
    _und_apply_saved_hidden(
        request,
        currentGame,
        jsonData.get("hiddenData"),
        game_start=bool(jsonData.get("gameStart")),
        allow_all=bool(
            jsonData.get("gameStart")
            and (not previous_game_data or previous_game_data.strip() in ("", "{}"))
        ),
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
        presenter.setCurrentPlayersFromArrInTurnOrder(
            jsonData["allIsCurrentPlayers"],
            acting_username=nameToUse,
            old_latest_update=oldVer,
            current_player_seats=jsonData.get("allIsCurrentPlayerSeats"),
        )
        presenter.setServerCurrentPlayerNamesInTurnOrder(
            jsonData["allRemainingPlayersInTurnOrder"],
            seats=jsonData.get("allRemainingPlayerSeats"),
        )

    # SAVE BEFORE NOTIFICATIONS
    currentGame.save()

    if jsonData.get("status") == "FINISHED":
        winner_seats = jsonData.get("winnerSeats")
        if winner_seats is None and jsonData.get("winnerSeat") is not None:
            winner_seats = [jsonData["winnerSeat"]]
        presenter.endGame(
            request,
            jsonData.get("winnerUsername"),
            jsonData.get("finalPositions"),
            [],
            jsonData.get("gameID", currentGame.id),
            winnerSeats=winner_seats,
            finalPositionsSeats=jsonData.get("finalPositionsSeats"),
            finalReveal=bool(jsonData.get("finalReveal")),
        )
    elif not mid_turn_save:
        loadedStartingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        allIsCurrentPlayers = jsonData["allIsCurrentPlayers"]
        if len(allIsCurrentPlayers) > 0 and rf.SO_TRAINING_GAME not in loadedStartingOptions:
            playerListToNotify = [
                p.strip()
                for p in presenter.getArrayOfIsCurrentPlayers()
                if p.strip() not in {request.user.username, "UndBot"}
            ]
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "UND",
                    playerListToNotify,
                    currentGame.id,
                    presenter.getGameName(),
                    currentGame,
                    oldVer,
                )

    if jsonData.get("gameStart") and not mid_turn_save:
        currentGame.rewindData = json.dumps(
            [[currentGame.gameData, _und_server_data(currentGame), _und_all_player_hidden(currentGame)]]
        )
        currentGame.rewindTempData = ""
    elif jsonData.get("saveRewind", True) and jsonData.get("status") != "FINISHED":
        doSaveUNDRewind(currentGame, jsonData, previous_game_data, previous_hidden)

    if not mid_turn_save:
        presenter.clearKickoutVotes()
    currentGame.save()

    return JsonResponse(
        {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
        },
        safe=False,
    )


def doSaveUNDRewind(currentGame, jsonData, previous_game_data, previous_hidden):
    if not previous_game_data or previous_game_data.strip() in ("", "{}"):
        new_point = [currentGame.gameData, _und_server_data(currentGame), _und_all_player_hidden(currentGame)]
    else:
        new_point = [previous_game_data, previous_hidden.get("server", {}), previous_hidden.get("players", {})]

    if currentGame.rewindData:
        try:
            currentRewindData = json.loads(currentGame.rewindData)
            if not isinstance(currentRewindData, list):
                currentRewindData = []
            if currentRewindData and currentRewindData[-1] == new_point:
                return
        except (TypeError, ValueError):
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

    if new_point and (not currentRewindData or currentRewindData[-1] != new_point):
        currentRewindData.append(new_point)
        if len(currentRewindData) > 20:
            currentRewindData = currentRewindData[-20:]

    currentGame.rewindData = json.dumps(currentRewindData)


@login_required()
def sendChatMessageUND(request):
    if request.method == "POST":
        try:
            jsonData = json.loads(request.body)
            if not isinstance(jsonData, dict) or "gameID" not in jsonData:
                return JsonResponse({"error": gettext("Invalid request.")}, status=400)
        except (TypeError, ValueError):
            return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    return process_game_with_mutex(request, _sendChatMessageUND, mutex_prefix="processChat_")


@login_required()
def _sendChatMessageUND(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    try:
        jsonData = json.loads(request.body)
    except (TypeError, ValueError):
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    if not isinstance(jsonData, dict):
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)

    if jsonData.get("action") == "sendChatMessage":
        game_id = jsonData.get("gameID")
        try:
            currentGame = Game.objects.get(id=game_id, gameCode="UND")
        except (Game.DoesNotExist, TypeError, ValueError):
            raise Http404(gettext("Game does not exist")) from None

        currentChatData = _decompressGenericChat(currentGame.chatData)
        new_entry = jsonData.get("newEntry")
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

        presenter = currentGame.presenter()
        presenter.addChatNotifications(presenter.getAllPlayersOrderedySeatInArray(False, True))
        presenter.removeChatNotification(request.user)
        currentGame.save()

        response = JsonResponse({"chatData": currentGame.chatData})
        response["Cache-Control"] = "private, no-store"
        return response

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
def bugEntryUND(request):
    return shared_bug_entry(request, "UND", extra_info_fn=lambda g: "Options: " + g.startingOptions)


@login_required()
def saveNotesUND(request):
    return shared_save_notes(request, "UND")


@login_required
def saveZoomUND(request):
    return shared_save_zoom(request, "UND")


def UNDdata(request, dataType=1):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    try:
        jsonData = json.loads(request.body)
    except (TypeError, ValueError):
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    if not isinstance(jsonData, dict):
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)

    try:
        currentGame = Game.objects.get(id=jsonData.get("gameID"), gameCode="UND")
    except (Game.DoesNotExist, TypeError, ValueError):
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None

    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        raise Http404(gettext("Game does not exist"))
    presenter = cast("UNDpresenter", currentGame.presenter())
    if dataType in (2, 4) and not request.user.is_authenticated:
        return JsonResponse({"error": "Not authenticated"}, status=401)
    viewer_username = request.user.username if request.user.is_authenticated else ""

    if dataType == 4:
        user_gp = currentGame.players.select_related("player").filter(player=request.user).first()
        current_name = _und_current_name(currentGame.gameData, currentGame)
        training_owner = _und_is_training(currentGame) and currentGame.creator_id == request.user.id
        if current_name is not None:
            is_current = bool(user_gp and user_gp.player and user_gp.player.username == current_name)
        else:
            is_current = bool(user_gp and user_gp.is_current)
        if (
            not (is_game_admin(request.user) or is_super_user(request.user))
            and not training_owner
            and not is_current
        ):
            return JsonResponse({"error": gettext("Only the current player can reveal hidden data.")}, status=403)
        response = JsonResponse(
            {"hiddenData": json.dumps(_und_hidden_for_viewer(request, currentGame, reveal_all=True))}
        )
        response["Cache-Control"] = "private, no-store"
        return response

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED" and request.user.is_authenticated:
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save(update_fields=["is_pending_finish"])
        current_name = _und_current_name(currentGame.gameData, currentGame)
        response = JsonResponse(
            {
                "gameData": currentGame.gameData if currentGame.gameData else "{}",
                "hiddenData": json.dumps(
                    _und_hidden_for_viewer(request, currentGame, current_name=current_name)
                ),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "turn": currentGame.turn,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "currentPlayerNames": presenter.getRemainingTurnOrderNames(),
                "kickoutVotesData": presenter.getKickoutVotesData(),
                "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(viewer_username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(viewer_username),
            }
        )
        response["Cache-Control"] = "private, no-store"
        return response
    elif dataType == 2:
        presenter.removeChatNotification(request.user)
        currentGame.save()
        response = JsonResponse({"chatData": currentGame.chatData}, safe=True)
        response["Cache-Control"] = "private, no-store"
        return response

    if dataType == 3:
        try:
            gameUpdate = int(jsonData.get("latestUpdate", 0) or 0)
            latestUpdate = int(currentGame.latestUpdate)
        except (TypeError, ValueError):
            return JsonResponse({"error": gettext("Invalid request.")}, status=400)
        if gameUpdate == latestUpdate:
            response = JsonResponse(
                {
                    "latest": True,
                    "kickoutVotesData": presenter.getKickoutVotesData(),
                    "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                    "kickoutRequired": presenter.kickoutRequired(),
                    "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                    "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
                },
                safe=False,
            )
            response["Cache-Control"] = "private, no-store"
            return response
        current_name = _und_current_name(currentGame.gameData, currentGame)
        response = JsonResponse(
            {
                "latest": False,
                "gameData": currentGame.gameData if currentGame.gameData else "{}",
                "hiddenData": json.dumps(
                    _und_hidden_for_viewer(request, currentGame, current_name=current_name)
                ),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "latestUpdate": currentGame.latestUpdate,
                "turn": currentGame.turn,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                "currentPlayerNames": presenter.getRemainingTurnOrderNames(),
                "kickoutVotesData": presenter.getKickoutVotesData(),
                "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                "kickoutRequired": presenter.kickoutRequired(),
                "KickoutFlexiDataArray": _und_kickout_flexi_data(currentGame),
                "currentMoveData": presenter.getCurrentMoveDataForPlayer(viewer_username),
                "allMyMoveData": presenter.getAllMyMoveDataForPlayer(viewer_username),
            }
        )
        response["Cache-Control"] = "private, no-store"
        return response

    return HttpResponse(status=204)  # No Content


def PwipeAllMoveData(currentGame):
    for gp in currentGame.players.all():
        gp.moveDataJSON = None
        gp.save(update_fields=["moveDataJSON"])


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")
