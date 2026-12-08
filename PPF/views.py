import base64
import gzip
import json
import time
from typing import TYPE_CHECKING, cast

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext
from django.views.decorators.cache import never_cache

from PPF import gameplay, rules_engine
from PPF.PPFconstants import PHASE_GAME_OVER, PHASE_TURN

from Lobby.gameViewHelpers import (
    build_show_game_data,
    process_game_with_mutex,
    shared_bug_entry,
    shared_cast_vote,
    shared_save_notes,
    shared_save_zoom,
)
from Lobby.models import Game
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from Lobby.sharedFunctions.sharedFunctions import SF_updateFlexiTime
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage

if TYPE_CHECKING:
    from Lobby.presenters import PPFpresenter

# A batch covers one player's run of decisions; a full turn is well under this.
MAX_BATCH = 64


def index(request):
    return HttpResponse("Hello, world. You're at PPF", headers={"X-Robots-Tag": "noindex"})


@login_required
def createPPFgame(request):
    from PPF.common import create_ppf_game

    return create_ppf_game(request)


def pov_for_user(game, user):
    """The seat whose hand and options this user sees (negative: spectator)."""
    if not user.is_authenticated:
        return -99
    if gameplay.is_training(game) and user.id == game.creator_id:
        # Practice games are hotseat: the creator sees the seat that must act.
        return rules_engine.run(gameplay.ensure_state(game), -1)["actor"]
    gp = game.players.filter(player=user).first()
    if gp is None or gp.is_missing or gp.is_kicked:
        return -9
    return gp.seat_order


@never_cache  # responses carry the viewer's private hand
def showPPFgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(request, game_id, "PPF", default_zoom=100, settings_debug_key="PPF_USE_SOURCE_CODE")
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("PPFpresenter", currentGame.presenter())
    gameplay.ensure_state(currentGame)

    returnData = {**result["base_data"]}
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "allPlayerListBySeat": json.dumps(presenter.getAllPlayersOrderedySeatInArray(True, False)),
            "currentPlayers": json.dumps(presenter.getArrayOfIsCurrentPlayers()),
            "missingPlayers": presenter.getMissingPlayersNamesArray(),
            "rulesVersion": rules_engine.RULES_VERSION,
        }
    )
    if result["is_authenticated"]:
        returnData.update(result["auth_data"])
        if result["is_involved"]:
            returnData.update(result["involved_data"])
    returnData["pov"] = pov_for_user(currentGame, request.user)
    returnData["gameData"] = gameplay.projection(currentGame, returnData["pov"])
    return render(request, "PPF/showPPFgame.html", returnData)


def move_response(request, game, presenter):
    return JsonResponse(
        {
            "latestUpdate": game.latestUpdate,
            "gameData": gameplay.projection(game, pov_for_user(game, request.user)),
            "finishedGame": game.gameStatus == "FINISHED",
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "missingPlayers": presenter.getMissingPlayersNamesArray(),
            "rulesVersion": rules_engine.RULES_VERSION,
        }
    )


@never_cache
def processPPFturn(request):
    return process_game_with_mutex(request, _processPPFturn, mutex_prefix="processTurn_")


@login_required()
def _processPPFturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="PPF")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("PPFpresenter", currentGame.presenter())
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)
    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    action = jsonData.get("action")
    if action == "move":
        return perform_move(request, currentGame, jsonData, presenter)
    if action == "loadRewind":
        return loadRewind(request, currentGame, jsonData, presenter)
    if action == "resign":
        target_gp = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).first()
        if target_gp is None or not presenter.isMyMove(request.user.username):
            return JsonResponse({"error": gettext("You can only resign on your turn.")}, status=403)
        if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True})
    elif action == "kickout":
        participant = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        if not participant or target_gp.player == request.user:
            return JsonResponse({"error": gettext("Only another active player can initiate kickout.")}, status=403)
        target_is_current = target_gp.is_current and not target_gp.is_missing and not target_gp.is_kicked
        if not target_is_current or presenter.kickoutRequired() != 2:
            return JsonResponse({"error": gettext("This player is not eligible for kickout.")}, status=400)
        if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
            SN_sendAdminErrorMessage(
                f"SYNC ERROR IN: PPF kickout - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {jsonData.get('latestUpdate')} - DB_LU: {currentGame.latestUpdate}"
            )
            return JsonResponse({"syncError": True}, safe=False)
    else:
        return HttpResponse(status=204)

    return apply_departure(request, currentGame, presenter, target_gp, action)


def perform_move(request, currentGame, jsonData, presenter):
    actions = jsonData.get("actions")
    action_id = jsonData.get("actionID")
    if (
        not isinstance(actions, list)
        or not 1 <= len(actions) <= MAX_BATCH
        or not isinstance(action_id, str)
        or not 1 <= len(action_id) <= 64
    ):
        return JsonResponse({"error": gettext("Invalid move.")}, status=400)

    state = gameplay.ensure_state(currentGame)
    # A retry of a committed batch returns the committed position.
    if state.get("lastActionID") == action_id:
        return move_response(request, currentGame, presenter)

    if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
        SN_sendAdminErrorMessage(
            f"SYNC ERROR IN: PPF move - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {jsonData.get('latestUpdate')} - DB_LU: {currentGame.latestUpdate}"
        )
        return JsonResponse({"syncError": True}, safe=False)

    if jsonData.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)

    hotseat = gameplay.is_training(currentGame) and (request.user.id == currentGame.creator_id or is_game_admin(request.user))
    seat = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).values_list("seat_order", flat=True).first()
    if seat is None and not hotseat:
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    # The engine rejects an entry whose seat is not the one that must decide,
    # so a batch cannot run into a decision that belongs to another player.
    log = list(state["log"])
    try:
        for action in actions:
            actor = rules_engine.run({**state, "log": log}, -1)["actor"] if hotseat else seat
            log.append([actor, action])
        new_state, result = gameplay.play_departed({**state, "log": log}, gameplay.departed_seats(currentGame))
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("That move is not legal."), "reload": True}, status=400)

    return commit_state(request, currentGame, presenter, state, new_state, result, action_id)


def finish_order(winner, present_seats):
    """Winner first, then the other present seats in seat order."""
    others = [seat for seat in sorted(present_seats) if seat != winner]
    return ([winner] if winner in present_seats else []) + others


@transaction.atomic
def commit_state(request, currentGame, presenter, old_state, new_state, result, action_id):
    new_state = {**new_state, "lastActionID": action_id}
    finished = result["over"]
    # A deck draw reveals a card that restoring a position cannot hide again.
    drew = rules_engine.run(old_state, -1)["deck"] != result["deck"]
    if drew:
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""
    present = [gp.seat_order for gp in currentGame.players.all() if not (gp.is_missing or gp.is_kicked)]
    save_ppf_state(
        currentGame,
        presenter,
        game_data=json.dumps(new_state, separators=(",", ":")),
        phase=PHASE_GAME_OVER if finished else PHASE_TURN,
        next_seats=[] if finished else [result["actor"]],
        acting_username=request.user.username,
        finished=finished,
        winner_seats=[result["winner"]] if finished and result["winner"] is not None else [],
        final_positions=finish_order(result["winner"], present) if finished else [],
        rewind_point=None if finished or drew else json.dumps(old_state, separators=(",", ":")),
        request=request,
    )
    return move_response(request, currentGame, presenter)


@transaction.atomic
def apply_departure(request, currentGame, presenter, target_gp, action):
    if action == "kickout":
        kickout_vote_result = presenter.processKickoutVote(request.user, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

    missing_player = target_gp.player
    presenter.addMissingPlayer(missing_player)
    if action == "kickout":
        presenter.addKickedPlayer(missing_player)
        target_gp.is_current = False
        target_gp.save(update_fields=["is_current"])
    presenter.checkForHostChange(missing_player)

    state = gameplay.ensure_state(currentGame)
    remaining = list(
        currentGame.players.filter(player__isnull=False, is_missing=False, is_kicked=False).values_list("seat_order", flat=True)
    )
    if len(remaining) <= 1:
        # The engine has no early finish: the last player standing wins.
        save_ppf_state(
            currentGame,
            presenter,
            game_data=currentGame.gameData,
            phase=PHASE_GAME_OVER,
            next_seats=[],
            acting_username=request.user.username,
            finished=True,
            winner_seats=remaining,
            final_positions=remaining,
            rewind_point=None,
            request=request,
        )
        return move_response(request, currentGame, presenter)

    try:
        new_state, result = gameplay.play_departed(state, gameplay.departed_seats(currentGame))
    except rules_engine.EngineError:
        SN_sendAdminErrorMessage(f"PPF departed seat could not finish its decisions - gameID: {currentGame.id}")
        return JsonResponse({"error": gettext("The departed seat could not finish its turn.")}, status=400)
    return commit_state(request, currentGame, presenter, state, new_state, result, f"{action}-{time.time_ns()}")


def save_ppf_state(
    current_game,
    presenter,
    *,
    game_data,
    phase,
    next_seats,
    acting_username,
    finished,
    winner_seats,
    final_positions,
    rewind_point,
    request,
):
    """Save one accepted position, then notify; shared by moves and departures."""
    old_ver = current_game.latestUpdate
    current_game.gameData = game_data
    current_game.phase = phase
    SF_updateFlexiTime(current_game, old_ver, int(time.time()) * 1000, acting_username, current_game.kickoutDuration)

    new_ver = (int(old_ver) % 1000) + 1
    current_game.latestUpdate = str((int(time.time()) * 1000) + new_ver)
    current_game.autoMoves = None

    presenter.setCurrentPlayersFromArrInTurnOrder(
        presenter.namesForSeats(next_seats),
        acting_username=acting_username,
        old_latest_update=old_ver,
        current_player_seats=next_seats,
    )

    # SAVE BEFORE NOTIFICATIONS
    current_game.save()

    if finished:
        presenter.endGame(request, [], final_positions, current_game.id, winnerSeats=winner_seats)
    elif not gameplay.is_training(current_game):
        playerListToNotify = [name for name in presenter.getArrayOfIsCurrentPlayers() if name != acting_username]
        if playerListToNotify:
            presenter.sendYourTurnNotification(
                "PPF", playerListToNotify, current_game.id, presenter.getGameName(), current_game, old_ver
            )

    if rewind_point is not None:
        currentRewindData = json.loads(current_game.rewindData) if current_game.rewindData else []
        if current_game.rewindTempData:
            temp_point = json.loads(current_game.rewindTempData)
            if not currentRewindData or (currentRewindData[-1] != temp_point and [rewind_point] != temp_point):
                currentRewindData.append(temp_point)
            current_game.rewindTempData = ""
        if not currentRewindData or currentRewindData[-1][0] != rewind_point:
            currentRewindData.append([rewind_point])
            while len(currentRewindData) > 20:
                currentRewindData.pop(0)
        current_game.rewindData = json.dumps(currentRewindData)

    presenter.clearKickoutVotes()
    current_game.save()


@transaction.atomic
def loadRewind(request, currentGame, jsonData, presenter):
    if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
        SN_sendAdminErrorMessage(f"SYNC ERROR IN: PPF loadRewind - gameID: {currentGame.id} - User: {request.user.username}")
        return JsonResponse({"syncError": True}, safe=False)

    no_data = gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")
    currentRewindDataArray = json.loads(currentGame.rewindData) if currentGame.rewindData else []
    if not currentRewindDataArray:
        return JsonResponse({"errorMessage": no_data}, safe=False)

    loadDataArr = currentRewindDataArray.pop()
    while loadDataArr[0] == currentGame.gameData and currentRewindDataArray:
        loadDataArr = currentRewindDataArray.pop()

    rewound = rules_engine.load(loadDataArr[0])
    result = rules_engine.run(rewound, -1)
    if result["deck"] != rules_engine.run(rules_engine.load(currentGame.gameData), -1)["deck"]:
        return JsonResponse({"errorMessage": gettext("You cannot rewind past a draw.")})
    rewound.pop("lastActionID", None)
    currentGame.gameData = json.dumps(rewound, separators=(",", ":"))
    currentGame.rewindTempData = json.dumps(loadDataArr)
    currentGame.rewindData = json.dumps(currentRewindDataArray)
    currentGame.phase = PHASE_TURN
    presenter.clearKickoutVotes()
    presenter.setCurrentPlayersFromArrInTurnOrder(presenter.namesForSeats([result["actor"]]), current_player_seats=[result["actor"]])

    newVer = (int(currentGame.latestUpdate) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
    currentGame.save()
    return move_response(request, currentGame, presenter)


@never_cache
def PPFdata(request, dataType=1):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "Not authenticated"}, status=401)
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="PPF")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(gettext("Game does not exist")) from None
    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        raise Http404(gettext("Game does not exist"))

    presenter = cast("PPFpresenter", currentGame.presenter())
    gameplay.ensure_state(currentGame)

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        return move_response(request, currentGame, presenter)

    if dataType == 2:
        presenter.removeChatNotification(request.user)
        currentGame.save()
        return JsonResponse({"chatData": currentGame.chatData})

    if dataType == 3:
        kickout_data = {
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutRequired": presenter.kickoutRequired(),
            "chatData": currentGame.chatData,
            "rulesVersion": rules_engine.RULES_VERSION,
        }
        if str(jsonData.get("latestUpdate")) == str(currentGame.latestUpdate):
            return JsonResponse({"latest": True, **kickout_data}, safe=False)
        return JsonResponse(
            {
                "latest": False,
                "gameData": gameplay.projection(currentGame, pov_for_user(currentGame, request.user)),
                "latestUpdate": currentGame.latestUpdate,
                "finishedGame": currentGame.gameStatus == "FINISHED",
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
                **kickout_data,
            }
        )

    return HttpResponse(status=204)


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "PPF", extra_info_fn=lambda g: f"Options: {g.startingOptions}")


@login_required()
def sendChatMessage(request):
    return process_game_with_mutex(request, _sendChatMessage, mutex_prefix="processChat_")


@login_required()
def _sendChatMessage(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    if jsonData["action"] != "sendChatMessage":
        return HttpResponse(status=204)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="PPF")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    currentChatData = []
    if currentGame.chatData:
        currentChatData = json.loads(safe_gzip_decompress(base64.b64decode(currentGame.chatData)).decode("utf-8"))

    new_entry = jsonData["newEntry"]
    if not isinstance(new_entry, list) or len(new_entry) < 3 or not isinstance(new_entry[2], str) or len(new_entry[2]) > 2000:
        return JsonResponse({"error": gettext("Invalid chat entry")}, status=400)

    new_entry[0] = request.user.username
    currentChatData.insert(0, new_entry)
    currentChatData = currentChatData[:500]

    currentGame.chatData = base64.b64encode(gzip.compress(json.dumps(currentChatData).encode("utf-8"))).decode("utf-8")
    presenter = currentGame.presenter()
    presenter.addChatNotifications(presenter.getAllPlayersOrderedySeatInArray(False, True))
    presenter.removeChatNotification(request.user)
    currentGame.save()
    return JsonResponse({"chatData": currentGame.chatData})


@login_required()
def saveNotesPPF(request):
    return shared_save_notes(request, "PPF")


@login_required
def saveZoomPPF(request):
    return shared_save_zoom(request, "PPF")


@login_required()
def castVote(request):
    return process_game_with_mutex(request, _castVote, mutex_prefix="processTurn_")


@login_required()
def _castVote(request):
    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="PPF")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None
    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)
    return shared_cast_vote(request)
