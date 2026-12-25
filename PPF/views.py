import base64
import gzip
import json
import math
import time
from typing import TYPE_CHECKING, cast

from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext
from django.views.decorators.cache import never_cache

from Lobby.gameViewHelpers import (
    bg_stats_enabled,
    build_show_game_data,
    process_game_with_mutex,
    shared_bug_entry,
    shared_cast_vote,
    shared_save_notes,
    shared_save_zoom,
)
from Lobby.models import Game
from Lobby.sharedFunctions.permissions import can_act_in_game, is_game_admin, is_super_user, resolve_kickout_voter
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from Lobby.sharedFunctions.sharedFunctions import SF_updateFlexiTime
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage
from Lobby.sharedFunctions.sharedRefs import SR_getPPFstartingOptionsHTML
from PPF import gameplay, rules_engine
from PPF.PPFconstants import AI_AGGRESSIVE, PHASE_GAME_OVER, PHASE_TURN

if TYPE_CHECKING:
    from Lobby.presenters import PPFpresenter

# A batch covers one player's run of decisions; a full turn is well under this.
MAX_BATCH = 64


def index(request):
    return HttpResponse("Hello, world. You're at PPF", headers={"X-Robots-Tag": "noindex"})


def helpPPF(request):
    return render(request, "PPF/PPFhelp.html")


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
        return -1 if is_game_admin(user) or is_super_user(user) else -9
    return gp.seat_order


def requested_seat(request, game, value):
    if value is None:
        return None, None
    if not (is_game_admin(request.user) or is_super_user(request.user)):
        return None, JsonResponse({"error": gettext("Only game admins can switch seats.")}, status=403)
    if str(value) not in {str(seat) for seat in range(game.maxPlayers)}:
        return None, JsonResponse({"error": gettext("Invalid seat")}, status=404)
    return int(value), None


@never_cache  # responses carry the viewer's private hand
def showPPFgame(request, game_id=1, spoilerFree=False, replayStep=1):
    result = build_show_game_data(request, game_id, "PPF", default_zoom=100, settings_debug_key="PPF_USE_SOURCE_CODE")
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("PPFpresenter", currentGame.presenter())
    selected_seat, error = requested_seat(request, currentGame, request.GET.get("seat"))
    if error is not None:
        return error
    try:
        state = gameplay.ensure_state(currentGame)
    except rules_engine.EngineError:
        return HttpResponse(gettext("This game needs a reload."), status=409)

    display_names = gameplay.display_names(currentGame)
    all_player_names = [
        display_names.get(name, name)
        for name in presenter.getAllPlayersOrderedySeatInArray(True, False)
    ]
    current_player_names = [
        display_names.get(name, name) for name in presenter.getArrayOfIsCurrentPlayers()
    ]
    missing_player_names = [
        display_names.get(name, name) for name in presenter.getMissingPlayersNamesArray()
    ]

    returnData = {**result["base_data"]}
    options = gameplay.starting_options(currentGame)
    returnData["settingsDEBUG"] = returnData.pop("settingsDebug")
    returnData.update(
        {
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
            "allPlayerListBySeat": json.dumps(all_player_names),
            "currentPlayers": json.dumps(current_player_names),
            "missingPlayers": missing_player_names,
            "rulesVersion": rules_engine.RULES_VERSION,
            "positionVersion": currentGame.latestUpdate,
            "canSwitchSeats": is_game_admin(request.user) or is_super_user(request.user),
            "selectedSeat": selected_seat,
            "replayLast": len(rules_engine.timeline(state)),
            "aiSeats": sorted(gameplay.ai_seats(currentGame)),
            "canPlayAi": request.user.is_authenticated and can_play_ai(request.user, currentGame),
            "startingOptionsHTML": SR_getPPFstartingOptionsHTML(options),
            "aiAggressive": AI_AGGRESSIVE in options,
            "bgStatsEnabled": 0,
        }
    )
    if result["is_authenticated"]:
        returnData.update(result["auth_data"])
        if result["is_involved"]:
            returnData.update(result["involved_data"])
        profile = result["user_profile"]
        seated = currentGame.players.filter(player=request.user).exists()
        returnData["bgStatsEnabled"] = 1 if seated and bg_stats_enabled(currentGame, presenter, profile) else 0
    profile = result["user_profile"]
    try:
        preferred = json.loads((profile and profile.preferredPPFoptions) or "[0,0]")
    except (TypeError, ValueError):
        preferred = [0, 0]
    returnData["preferredPPFoptions"] = preferred if isinstance(preferred, list) else [0, 0]
    try:
        returnData["pov"] = selected_seat if selected_seat is not None else pov_for_user(currentGame, request.user)
    except rules_engine.EngineError:
        return HttpResponse(gettext("This game needs a reload."), status=409)
    if spoilerFree:
        player_names = json.loads(returnData["allPlayerListBySeat"])
        try:
            history = gameplay.history(currentGame, request.user, selected_seat, max(0, replayStep - 1))
        except rules_engine.EngineError:
            return HttpResponse(gettext("This game needs a reload."), status=409)
        returnData.update(
            gameData=json.dumps(history["view"], separators=(",", ":")),
            history=history["rows"],
            replayStep=replayStep,
            finishedGame=history["view"]["over"],
            missingPlayers=[player_names[seat] for seat in history["departed"]],
            turn=history["view"]["turn"],
            phase=PHASE_GAME_OVER if history["view"]["over"] else PHASE_TURN,
            KickoutFlexiDataArray=[],
            deleteVotesData="{}",
            statsExcludeVotesData="{}",
            kickoutVotesData="{}",
            kickoutRequired=0,
            secondsToNextKickout=-1,
            currentPlayers="[]",
            chatData="",
            chatNotification=False,
            nextURL="",
            positionVersion=None,
        )
    else:
        seat = returnData["pov"] if selected_seat is None else selected_seat
        returnData["gameData"] = gameplay.projection(currentGame, seat)
    return render(request, "PPF/showPPFgame.html", returnData)


def poll_status(presenter):
    return {
        "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        "kickoutRequired": presenter.kickoutRequired(),
        "rulesVersion": rules_engine.RULES_VERSION,
        "KickoutFlexiDataArray": [
            [gp.player.username, gp.flexiSecondsUsed]
            for gp in presenter.gameObj.players.exclude(is_kicked=True).select_related("player")
            if gp.player and gp.flexiSecondsUsed
        ],
        "kickoutVotesData": presenter.getKickoutVotesData(),
        "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
    }


def position_data(request, game, presenter, selected_seat):
    seat = pov_for_user(game, request.user) if selected_seat is None else selected_seat
    names = gameplay.display_names(game)
    missing = [names.get(name, name) for name in presenter.getMissingPlayersNamesArray()]
    return {
        "latestUpdate": game.latestUpdate,
        "gameData": gameplay.projection(game, seat),
        "finishedGame": game.gameStatus == "FINISHED",
        "missingPlayers": missing,
        **poll_status(presenter),
    }


def move_response(request, game, presenter, selected_seat=None):
    return JsonResponse(position_data(request, game, presenter, selected_seat))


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
    selected_seat, error = requested_seat(request, currentGame, jsonData.get("seat"))
    if error is not None:
        return error
    if not can_act_in_game(request.user, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    action = jsonData.get("action")
    if action in ("move", "preview"):
        return perform_move(request, currentGame, jsonData, presenter, selected_seat)
    if action in ("aiPosition", "aiMove"):
        return perform_ai(request, currentGame, jsonData, presenter)
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)
    if action == "loadRewind":
        active_pov = selected_seat
        if active_pov is None:
            try:
                active_pov = pov_for_user(currentGame, request.user)
            except rules_engine.EngineError:
                return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
        if active_pov < 0 and not (is_game_admin(request.user) or is_super_user(request.user)):
            return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)
        return loadRewind(request, currentGame, jsonData, presenter, selected_seat)
    if action in ("resign", "kickout") and gameplay.is_training(currentGame):
        return JsonResponse({"error": gettext("Players cannot leave a seat in a practice game.")}, status=403)
    voter, voter_gp = request.user, None
    if action == "resign":
        if selected_seat is not None and (is_game_admin(request.user) or is_super_user(request.user)):
            target_gp = currentGame.players.filter(seat_order=selected_seat, is_missing=False, is_kicked=False).first()
        else:
            target_gp = currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).first()
        if target_gp is None or not presenter.isMyMove(target_gp.player.username):
            return JsonResponse({"error": gettext("You can only resign on your turn.")}, status=403)
        if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
            return JsonResponse({"syncError": True})
    elif action == "kickout":
        # Seat index is the stable identity; the name is a stale-tab fallback.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None or target_gp.is_ai:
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

    return apply_departure(request, currentGame, presenter, target_gp, action, selected_seat, voter, voter_gp)


def can_play_ai(user, game):
    """A human in the game, or an admin, runs its AI seats from the browser."""
    if game.gameStatus != "ACTIVE":
        return False
    seated = game.players.filter(player=user, is_ai=False, is_missing=False, is_kicked=False).exists()
    return seated or is_game_admin(user) or is_super_user(user)


def ai_actor(game, state):
    """The AI seat that must choose now, if any."""
    ai = gameplay.ai_seats(game)
    return next((seat for seat in gameplay.actor_seats(rules_engine.run(state, -1)) if seat in ai), None)


def perform_ai(request, currentGame, jsonData, presenter):
    """aiPosition: the saved game for the browser search; aiMove: apply its choice."""
    if not can_play_ai(request.user, currentGame):
        return JsonResponse({"error": gettext("You cannot run the AI in this game.")}, status=403)
    if str(jsonData.get("latestUpdate")) != str(currentGame.latestUpdate):
        return JsonResponse({"syncError": True})
    try:
        state = gameplay.ensure_state(currentGame)
        seat = ai_actor(currentGame, state)
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
    if seat is None:
        return JsonResponse({"syncError": True})
    if jsonData["action"] == "aiPosition":
        # shortcut: the browser gets the full record (deck order included); the
        # search re-deals what the AI seat cannot see, but a curious player could
        # read it. Send a per-seat projection when the engine can rebuild from one.
        return JsonResponse(
            # The seed exceeds 2**53, so the config stays a string JavaScript never parses.
            {"config": json.dumps(state["config"]), "log": state["log"], "seat": seat}, headers={"Cache-Control": "no-store"}
        )
    move = jsonData.get("move")
    if move is None:
        return JsonResponse({"error": gettext("An AI move is required.")}, status=400)
    return perform_move(request, currentGame, {**jsonData, "action": "move", "actions": [move]}, presenter, None, ai_seat=seat)


def perform_move(request, currentGame, jsonData, presenter, selected_seat, ai_seat=None):
    actions = jsonData.get("actions")
    action_id = jsonData.get("actionID")
    version = str(jsonData.get("latestUpdate"))
    preview = jsonData["action"] == "preview"
    if (
        not isinstance(actions, list)
        or not 1 <= len(actions) <= MAX_BATCH
        or not isinstance(action_id, str)
        or not 1 <= len(action_id) <= 64
    ):
        return JsonResponse({"error": gettext("Invalid move.")}, status=400)

    if currentGame.gameStatus not in ("ACTIVE", "FINISHED"):
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)
    try:
        state = gameplay.ensure_state(currentGame)
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
    receipt = [request.user.id, selected_seat, action_id, version, actions]
    if not preview and state.get("receipt") == receipt:
        return move_response(request, currentGame, presenter, selected_seat)

    if version != str(currentGame.latestUpdate):
        return JsonResponse({"syncError": True})
    if currentGame.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)
    if jsonData.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)

    seat = selected_seat if ai_seat is None else ai_seat
    if seat is None:
        if gameplay.is_training(currentGame) and request.user.id == currentGame.creator_id:
            seat = -2
        else:
            seat = pov_for_user(currentGame, request.user)
            if seat < 0:
                return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)

    try:
        batch = rules_engine.batch(state, actions, seat, preview)
        if preview:
            if batch.get("commitRequired"):
                held = {"gameData": json.dumps(batch["view"], separators=(",", ":"))} if "view" in batch else {}
                return JsonResponse({"commitRequired": True, **held})
            return JsonResponse({"gameData": json.dumps(batch["view"], separators=(",", ":"))})

        log = [*state["log"], *batch["entries"]]
        departed = gameplay.departed_seats(currentGame)
        if not batch["over"] and departed & set(gameplay.actor_seats(batch)):
            new_state, result = gameplay.play_departed({**state, "log": log}, departed)
        else:
            new_state, result = {**state, "log": log}, batch
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("That move is not legal."), "reload": True}, status=400)

    # Rewinding hotseat across a handoff would expose both seats' hands.
    revealed = (
        batch["revealed"]
        or len(new_state["log"]) != len(log)
        or (gameplay.is_training(currentGame) and batch["actor"] != batch["entries"][0][0])
    )
    new_state["receipt"] = receipt
    return commit_state(request, currentGame, presenter, state, new_state, result, selected_seat, revealed, acting_seat=ai_seat)


def finish_order(result, present_seats):
    """Keep the engine's scores and tied placings when completing a game."""
    standings = result.get("view", {}).get("standings")
    if standings is not None:
        return gameplay.final_standings(standings, present_seats)
    # A departure can end the game before a rules-based scoring check.
    winner = result["winner"]
    seats = ([winner] if winner in present_seats else []) + [
        seat for seat in sorted(present_seats) if seat != winner
    ]
    return [{"seat": seat, "place": index + 1 if winner is not None else 1, "points": 0, "left": False}
            for index, seat in enumerate(seats)]


@transaction.atomic
def commit_state(request, currentGame, presenter, old_state, new_state, result, selected_seat, revealed=False, event=None, acting_seat=None):
    now = int(time.time())
    entries = [*rules_engine.timeline(old_state)]
    if event:
        entries.append(event)
    entries.extend([seat, choice, now] for seat, choice in new_state["log"][len(old_state["log"]):])
    new_state["timeline"] = entries
    finished = result["over"]
    practice = gameplay.is_training(currentGame)
    if revealed and not practice:
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""
    present = [gp.seat_order for gp in currentGame.players.all() if not (gp.is_missing or gp.is_kicked)]
    standings = finish_order(result, present) if finished else []
    winner = gameplay.standings_winner(standings) if finished else None
    acting_username = request.user.username
    if selected_seat is not None and not gameplay.is_training(currentGame) and (not event or is_super_user(request.user)):
        acting_username = presenter.getSeatNameMap().get(selected_seat, acting_username)
    if acting_seat is not None:
        acting_username = presenter.getSeatNameMap().get(acting_seat, acting_username)
    save_ppf_state(
        currentGame,
        presenter,
        game_data=rules_engine.dump(new_state),
        phase=PHASE_GAME_OVER if finished else PHASE_TURN,
        next_seats=[] if finished else gameplay.actor_seats(result),
        acting_username=acting_username,
        finished=finished,
        winner_seats=[winner] if winner is not None else [],
        final_positions=standings,
        rewind_point=None if finished or (revealed and not practice) else json.dumps({"to": len(old_state["log"])}),
        request=request,
    )
    return move_response(request, currentGame, presenter, selected_seat)


@transaction.atomic
def apply_departure(request, currentGame, presenter, target_gp, action, selected_seat, voter=None, voter_gp=None):
    if action == "kickout":
        kickout_vote_result = presenter.processKickoutVote(voter or request.user, target_gp)
        if kickout_vote_result["voteCast"]:
            currentGame.save()
            return JsonResponse(kickout_vote_result, safe=False)

    try:
        state = gameplay.ensure_state(currentGame)
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
    departed = gameplay.departed_seats(currentGame) | {target_gp.seat_order}
    remaining = list(
        currentGame.players.filter(player__isnull=False, is_ai=False)
        .exclude(seat_order__in=departed).values_list("seat_order", flat=True)
    )
    event = {"kind": action, "seat": target_gp.seat_order, "time": int(time.time())}
    new_state = dict(state)
    new_state.pop("receipt", None)
    if len(remaining) <= 1:
        try:
            probe = rules_engine.run(new_state, -1)
        except rules_engine.EngineError:
            return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
        if remaining:
            winner = remaining[0]
        else:
            present = [gp.seat_order for gp in currentGame.players.all() if gp.seat_order not in departed]
            winner = gameplay.standings_winner(gameplay.final_standings(probe["view"]["standings"], present))
        result = {**probe, "over": True, "winner": winner}
        event.update(finished=True, winner=winner)
    else:
        try:
            new_state, result = gameplay.play_departed(new_state, departed)
        except rules_engine.EngineError:
            SN_sendAdminErrorMessage(f"PPF departed seat could not finish its decisions - gameID: {currentGame.id}")
            return JsonResponse({"error": gettext("The departed seat could not finish its turn.")}, status=400)

    missing_player = target_gp.player
    presenter.addMissingPlayer(missing_player)
    if action == "kickout":
        presenter.addKickedPlayer(missing_player)
        target_gp.is_current = False
        target_gp.save(update_fields=["is_current"])
    presenter.checkForHostChange(missing_player)
    return commit_state(request, currentGame, presenter, state, new_state, result, selected_seat, True, event)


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
def loadRewind(request, currentGame, jsonData, presenter, selected_seat):
    if str(jsonData.get("latestUpdate", 0)) != str(currentGame.latestUpdate):
        SN_sendAdminErrorMessage(f"SYNC ERROR IN: PPF loadRewind - gameID: {currentGame.id} - User: {request.user.username}")
        return JsonResponse({"syncError": True}, safe=False)

    no_data = gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")
    try:
        currentRewindDataArray = json.loads(currentGame.rewindData) if currentGame.rewindData else []
    except (TypeError, ValueError):
        currentRewindDataArray = []
    if not isinstance(currentRewindDataArray, list) or not currentRewindDataArray:
        return JsonResponse({"errorMessage": no_data}, safe=False)

    try:
        loadDataArr = currentRewindDataArray.pop()
        if not isinstance(loadDataArr, list) or not loadDataArr:
            raise ValueError
        while loadDataArr[0] == currentGame.gameData and currentRewindDataArray:
            loadDataArr = currentRewindDataArray.pop()
            if not isinstance(loadDataArr, list) or not loadDataArr:
                raise ValueError
        saved_point = json.loads(loadDataArr[0])
        if not isinstance(saved_point, dict):
            raise ValueError
        # Existing rewind stacks contain a full snapshot instead of a log index.
        length = saved_point["to"] if "to" in saved_point else len(rules_engine.load(saved_point)["log"])
        if not isinstance(length, int) or isinstance(length, bool) or length < 0:
            raise ValueError
    except (KeyError, IndexError, TypeError, ValueError, rules_engine.EngineError):
        return JsonResponse({"errorMessage": no_data}, safe=False)

    try:
        state = rules_engine.load(currentGame.gameData)
        result = rules_engine.run(state, -1)
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
    if not gameplay.is_training(currentGame) and length < result["lastReveal"]:
        return JsonResponse({"errorMessage": gettext("You cannot rewind past a private reveal.")})
    if length >= len(state["log"]):
        return JsonResponse({"errorMessage": no_data})

    seat = 255
    if request.user.is_authenticated:
        gp = currentGame.players.filter(
            player=request.user, is_ai=False, is_missing=False, is_kicked=False
        ).first()
        if gp is not None:
            seat = gp.seat_order
    rewound = {
        **state,
        "log": state["log"][:length],
        "timeline": [
            *rules_engine.timeline(state),
            {"kind": "rewind", "seat": seat, "time": int(time.time()), "to": length},
        ],
    }
    rewound.pop("receipt", None)
    try:
        result = rules_engine.run(rewound, -1)
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
    currentGame.gameData = rules_engine.dump(rewound)
    currentGame.rewindTempData = json.dumps(loadDataArr)
    currentGame.rewindData = json.dumps(currentRewindDataArray)
    currentGame.phase = PHASE_TURN
    presenter.clearKickoutVotes()
    seats = gameplay.actor_seats(result)
    presenter.setCurrentPlayersFromArrInTurnOrder(presenter.namesForSeats(seats), current_player_seats=seats)

    newVer = (int(currentGame.latestUpdate) % 1000) + 1
    currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
    currentGame.save()
    return move_response(request, currentGame, presenter, selected_seat)


@never_cache
def PPFreplayData(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)
    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="PPF")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None
    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        raise Http404(gettext("Game does not exist"))
    selected_seat, error = requested_seat(request, currentGame, jsonData.get("seat"))
    if error is not None:
        return error
    try:
        data = gameplay.replay_data(currentGame, request.user, selected_seat)
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("Replay is not available for this game.")}, status=400)
    data["rulesVersion"] = rules_engine.RULES_VERSION
    return JsonResponse(data)


@never_cache
def PPFdata(request, dataType=1):
    if not request.user.is_authenticated and dataType not in (3, 4):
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

    selected_seat, error = requested_seat(request, currentGame, jsonData.get("seat"))
    if error is not None:
        return error
    if dataType == 4:
        try:
            history = gameplay.history(currentGame, request.user, selected_seat)
        except rules_engine.EngineError:
            return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
        return JsonResponse({"history": history["rows"], "last": history["last"]})

    presenter = cast("PPFpresenter", currentGame.presenter())
    try:
        gameplay.ensure_state(currentGame)
    except rules_engine.EngineError:
        return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)

    if dataType == 1:
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        try:
            return move_response(request, currentGame, presenter, selected_seat)
        except rules_engine.EngineError:
            return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)

    if dataType == 2:
        presenter.removeChatNotification(request.user)
        return JsonResponse({"chatData": currentGame.chatData})

    if dataType == 3:
        latest = str(jsonData.get("latestUpdate")) == str(currentGame.latestUpdate)
        try:
            data = poll_status(presenter) if latest else position_data(request, currentGame, presenter, selected_seat)
        except rules_engine.EngineError:
            return JsonResponse({"error": gettext("This game needs a reload."), "reload": True}, status=409)
        if request.user.is_authenticated:
            data["chatData"] = currentGame.chatData
        return JsonResponse({"latest": latest, **data})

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
    if jsonData.get("action") != "sendChatMessage":
        return HttpResponse(status=204)

    try:
        currentGame = Game.objects.get(id=jsonData.get("gameID"), gameCode="PPF")
    except (Game.DoesNotExist, TypeError, ValueError):
        raise Http404(gettext("Game does not exist")) from None

    currentChatData = []
    if currentGame.chatData:
        currentChatData = json.loads(safe_gzip_decompress(base64.b64decode(currentGame.chatData)).decode("utf-8"))

    new_entry = jsonData.get("newEntry")
    if (
        not isinstance(new_entry, list)
        or len(new_entry) < 3
        or not isinstance(new_entry[2], str)
        or not new_entry[2].strip()
        or len(new_entry[2]) > 2000
        or isinstance(new_entry[1], bool)
        or not isinstance(new_entry[1], (int, float))
        or not math.isfinite(new_entry[1])
        or new_entry[1] < 0
    ):
        return JsonResponse({"error": gettext("Invalid chat entry")}, status=400)

    new_entry[0] = request.user.username
    currentChatData.insert(0, new_entry)
    currentChatData = currentChatData[:500]

    currentGame.chatData = base64.b64encode(gzip.compress(json.dumps(currentChatData).encode("utf-8"))).decode("utf-8")
    presenter = currentGame.presenter()
    presenter.addChatNotifications(presenter.getAllPlayersOrderedySeatInArray(False, True))
    presenter.removeChatNotification(request.user)
    currentGame.save(update_fields=["chatData"])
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
    if not (is_game_admin(request.user) or is_super_user(request.user)) and not currentGame.players.filter(
        player=request.user, is_ai=False, is_missing=False, is_kicked=False
    ).exists():
        return JsonResponse({"error": gettext("You are not an active player in this game")}, status=403)
    return shared_cast_vote(request)
