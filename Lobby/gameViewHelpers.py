import json
import uuid

from decouple import config
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.urls import reverse
from django.utils.translation import gettext

import Lobby.sharedFunctions.constants as rf
from Lobby.bugReports import create_report
from Lobby.models import Game, Profile
from Lobby.sharedFunctions.db_mutex import db_mutex
from Lobby.sharedFunctions.permissions import is_game_admin, is_super_user
from Lobby.sharedFunctions.rateLimit import is_rate_limited


def _bg_stats_human_seat(gp):
    if not gp.player or gp.is_ai:
        return False
    username = gp.player.username
    if username in rf.SHADOW_USERNAMES or username.startswith(("LBRAI", "PPFAI", "RowAI")):
        return False
    if username.endswith("Bot") or username == "TGT Bot":
        return False
    return True


def bg_stats_enabled(game, presenter, profile):
    if not profile or not profile.bgStatsEnabled:
        return False
    if presenter.isTrainingGame():
        return False
    humans = sum(1 for gp in game.players.all() if _bg_stats_human_seat(gp))
    return humans > 1


def build_show_game_data(
    request,
    game_id,
    game_code,
    *,
    default_zoom=0,
    extra_select_related=None,
    settings_debug_key=None,
    clear_chat_notification=True,
):
    """
    Common logic for all showXXXgame views.

    Returns HttpResponseRedirect if the game is not active/finished,
    or a dict with keys: game, presenter, all_players, user_gp, user_profile,
    is_authenticated, is_involved, pov, base_data, auth_data, involved_data.
    """
    select_related = ["host", "creator"]
    if extra_select_related:
        select_related.extend(extra_select_related)

    try:
        currentGame = Game.objects.select_related(*select_related).prefetch_related("players__player", "invitedPlayers").get(id=game_id, gameCode=game_code)
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = currentGame.presenter()

    if currentGame.gameStatus not in ["ACTIVE", "FINISHED"]:
        messages.error(request, gettext("The game is not Active"))
        return HttpResponseRedirect(reverse("index"))

    # Filter in Python to use the prefetch cache (exclude/filter would bypass it)
    all_players = [gp for gp in currentGame.players.all() if not gp.is_kicked]
    all_player_ids = {gp.player.id for gp in all_players if gp.player}

    userObj = request.user
    username = userObj.username

    gameID = currentGame.id
    gameName = presenter.getGameName()
    gameCreationTimestamp = currentGame.created
    KickoutFlexiDataArray = [[gp.player.username, gp.flexiSecondsUsed] for gp in all_players if gp.player and gp.flexiSecondsUsed]
    startingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    settings_debug = config(settings_debug_key, default=False, cast=bool) if settings_debug_key else False

    base_data = {
        "gameID": gameID,
        "turn": currentGame.turn,
        "phase": currentGame.phase,
        "finishedGame": currentGame.gameStatus == "FINISHED",
        "gameName": gameName,
        "gameData": currentGame.gameData,
        "gameCreationTimestamp": gameCreationTimestamp,
        "myZoomLevel": default_zoom,
        "KickoutFlexiDataArray": KickoutFlexiDataArray,
        "startingOptions": startingOptions,
        "settingsDebug": settings_debug,
        "statsExcludeVotesData": json.dumps(
            presenter.getFullSetOfVoteResults(
                rf.STATS_EXCLUDE_VOTE_TOPIC,
                presenter.getAllPlayersOrderedySeatInArray(True),
                False,
            )
        ),
        "deleteVotesData": json.dumps(
            presenter.getFullSetOfVoteResults(
                rf.DELETE_VOTE_TOPIC,
                presenter.getAllPlayersOrderedySeatInArray(True),
                False,
            )
        ),
        "transactionID": currentGame.transactionID,
    }

    if not request.user.is_authenticated:
        return {
            "game": currentGame,
            "presenter": presenter,
            "all_players": all_players,
            "all_player_ids": all_player_ids,
            "user_gp": None,
            "user_profile": None,
            "is_authenticated": False,
            "is_involved": False,
            "pov": -99,
            "base_data": base_data,
            "auth_data": {},
            "involved_data": {},
        }

    # --- Authenticated user ---
    user_id = userObj.id
    user_profile = Profile.objects.get(user=userObj)

    user_gp = next((gp for gp in all_players if gp.player and gp.player.id == user_id), None)

    is_in_all = user_id in all_player_ids
    is_missing = user_gp.is_missing if user_gp else False
    involvedPlayer = is_in_all and not is_missing
    if is_game_admin(request.user) or is_super_user(request.user):
        involvedPlayer = True

    chatData = currentGame.chatData
    latestUpdate = currentGame.latestUpdate

    # Chat notification
    chatNotification = False
    gp_updated = False
    # Check all players including kicked for chat notification
    user_gp_all = next((gp for gp in currentGame.players.all() if gp.player and gp.player.id == user_id), None)
    if user_gp_all and user_gp_all.has_chat_notification:
        chatNotification = True
        if clear_chat_notification:
            user_gp_all.has_chat_notification = False
            if user_gp and user_gp_all.id == user_gp.id:
                gp_updated = True
            else:
                user_gp_all.save()

    if user_gp_all and currentGame.gameStatus == "FINISHED" and user_gp_all.is_pending_finish:
        user_gp_all.is_pending_finish = False
        if user_gp and user_gp_all.id == user_gp.id:
            gp_updated = True
        else:
            user_gp_all.save()

    if gp_updated:
        user_gp.save()

    nextURL = f"/nextGame?current_id={gameID}&current_code={presenter.getGameCode()}"

    auth_data = {
        "name": username,
        "chatData": chatData,
        "latestUpdateLiteral": latestUpdate,
        "nextURL": nextURL,
        "chatNotification": chatNotification,
        # 1/0 rather than a bool: the templates drop this straight into JS.
        "bgStatsEnabled": 1 if bg_stats_enabled(currentGame, presenter, user_profile) else 0,
    }

    if not involvedPlayer:
        return {
            "game": currentGame,
            "presenter": presenter,
            "all_players": all_players,
            "all_player_ids": all_player_ids,
            "user_gp": user_gp,
            "user_profile": user_profile,
            "is_authenticated": True,
            "is_involved": False,
            "pov": -9,
            "base_data": base_data,
            "auth_data": auth_data,
            "involved_data": {},
        }

    # --- Involved player ---
    pov = presenter.seatPosition(username)
    # A game admin/super user observing (no seat, or a missing one) views as -1;
    # a seated one keeps their own seat so they can still play.
    if (is_game_admin(request.user) or is_super_user(request.user)) and (pov < 0 or is_missing):
        pov = -1

    secondsToNextKickout = presenter.getSecondsToNextKickout()
    kickoutRequired = presenter.kickoutRequired()
    myMove = presenter.isMyMove(username)
    notes = user_gp.notes if user_gp else ""
    liveNotification = user_profile.liveNotification

    myZoomLevel = default_zoom
    try:
        zoomLevels = json.loads(currentGame.zoomLevels)
        if 0 <= pov < len(zoomLevels):
            myZoomLevel = zoomLevels[pov]
            # Ind uses 0 to allow the game to set a default zoom according to
            if myZoomLevel <= 0 and game_code != "IND":
                myZoomLevel = default_zoom
    except (json.JSONDecodeError, IndexError, TypeError):
        pass


    involved_data = {
        "involvedPlayer": True,
        "pov": pov,
        "secondsToNextKickout": secondsToNextKickout,
        "kickoutRequired": kickoutRequired,
        "myMove": myMove,
        "myZoomLevel": myZoomLevel,
        "notes": notes,
        "notesNotification": user_gp.has_notes_notification if user_gp else False,
        "chatNotification": chatNotification,
        "yourTurnAudioType": liveNotification,
        "statsExcludedGame": currentGame.statsExcludedGame,
        "kickoutVotesData": json.dumps(presenter.getKickoutVotesData()),
        "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
    }

    return {
        "game": currentGame,
        "presenter": presenter,
        "all_players": all_players,
        "all_player_ids": all_player_ids,
        "user_gp": user_gp,
        "user_profile": user_profile,
        "is_authenticated": True,
        "is_involved": True,
        "pov": pov,
        "base_data": base_data,
        "auth_data": auth_data,
        "involved_data": involved_data,
    }

@login_required
def shared_save_zoom(request, game_code):
    if request.method != "PUT":
        return JsonResponse({"error": "Wrong request."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "zoom":
        try:
            currentGame = Game.objects.get(id=jsonData["gameID"], gameCode=game_code)
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None

        # If you are not an invovled player, don't save the zoom
        user_id = request.user.id
        all_players = [gp for gp in currentGame.players.all() if not gp.is_kicked]
        all_player_ids = {gp.player.id for gp in all_players if gp.player}
        user_gp = next((gp for gp in all_players if gp.player and gp.player.id == user_id), None)
        is_in_all = user_id in all_player_ids
        is_missing = user_gp.is_missing if user_gp else False
        if is_missing or not is_in_all:
            return JsonResponse({"response": "ok"})

        zoomLevels = json.loads(currentGame.zoomLevels)

        if jsonData.get("allPlayers"):
            for i in range(len(zoomLevels)):
                if game_code == "RNB":
                    zoomLevels[i] = round(float(jsonData["zoomLevel"]), 1)
                else:
                    zoomLevels[i] = int(jsonData["zoomLevel"])
        else:
            playerNumber = int(jsonData["playerNumber"])
            # Ensure zoomLevels array is long enough
            while len(zoomLevels) <= playerNumber:
                zoomLevels.append(0)  # Add default zoom level for new players

            if game_code == "RNB":
                zoomLevels[playerNumber] = round(float(jsonData["zoomLevel"]), 1)
            else:
                zoomLevels[playerNumber] = int(jsonData["zoomLevel"])

        currentGame.zoomLevels = json.dumps(zoomLevels)
        currentGame.save(update_fields=["zoomLevels"])
        return JsonResponse({"response": "ok"})

    return HttpResponse(status=204)


def shared_save_notes(request, game_code, json_key="notes"):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode=game_code)
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    notes_content = jsonData.get(json_key, "")
    if len(notes_content) > 5000:
        return JsonResponse({"error": "Notes exceed 5000 character limit."}, status=400)

    word_count = len(notes_content.split())
    if word_count > 500:
        return JsonResponse({"error": "Notes exceed 500 word limit."}, status=400)

    user_gp = currentGame.players.filter(player=request.user).first()
    changed = False
    if user_gp:
        changed = user_gp.notes != notes_content
        user_gp.notes = notes_content
        user_gp.has_notes_notification = False
        user_gp.save(update_fields=["notes", "has_notes_notification"])
        # RNB team games: mirror the text to the teammate and flag it unseen there.
        if changed and user_gp.teamNumber is not None:
            currentGame.players.filter(teamNumber=user_gp.teamNumber).exclude(pk=user_gp.pk).exclude(
                player__isnull=True
            ).update(notes=notes_content, has_notes_notification=True)

    return JsonResponse({"notePosted": True, "changed": changed})


def shared_bug_entry(request, game_code, extra_info_fn=None):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    if is_rate_limited(f"bugEntry:{request.user.id}", 5, 600):
        return JsonResponse({"error": gettext("Too many bug reports. Please try again later.")}, status=429)

    is_form = request.content_type == "multipart/form-data"
    try:
        jsonData = request.POST if is_form else json.loads(request.body)
        if not isinstance(jsonData, dict):
            raise ValueError("Report must be an object")
        gameID = int(jsonData["gameID"])
    except (ValueError, KeyError, TypeError):
        return JsonResponse({"error": gettext("Invalid bug report.")}, status=400)

    description = jsonData.get("description", "")
    if not isinstance(description, str) or len(description) > 5000:
        return JsonResponse({"error": gettext("Bug description is too long.")}, status=400)

    try:
        currentGame = Game.objects.get(id=gameID, gameCode=game_code)
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    extra_info = extra_info_fn(currentGame) if extra_info_fn else ""

    if is_form:
        return create_report(request, currentGame, extra_info)

    return create_report(
        request, currentGame, extra_info,
        data={
            "description": description,
            "privateDetails": "",
            "kind": "bug",
            "gameData": jsonData.get("gameData", ""),
            "postToDiscord": "false",
        },
        uploads=[],
        submission_id=uuid.uuid4(),
    )


def shared_cast_vote(request):
    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"])
    except Game.DoesNotExist:
        # The final delete vote removes the game, so a vote still in flight from
        # another player's open page must land back in the lobby, not a 404.
        if jsonData.get("topic") == rf.DELETE_VOTE_TOPIC:
            return JsonResponse(
                {
                    "voteChanged": True,
                    "votesData": "{}",
                    "message": gettext("Game successfully deleted"),
                    "redirect_url": reverse("index"),
                }
            )
        raise Http404(gettext("Game does not exist")) from None

    result = currentGame.presenter().processVoteLogic(
        topic=jsonData["topic"],
        user=request.user,
        choice=jsonData.get("choice", True),
    )

    msg = result.get("message")
    if isinstance(msg, str):
        messages.success(request, msg)

    return JsonResponse(result)


def process_game_with_mutex(request, inner_handler, mutex_prefix=""):
    """Shared wrapper for all game-mutating views.

    Checks for POST, parses the JSON body to extract ``gameID``, acquires
    a ``db_mutex``, and delegates to *inner_handler*.  Returns a 503 if
    the mutex cannot be acquired.
    """
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)
    gameID = jsonData["gameID"]

    lock_name = mutex_prefix + str(gameID)
    with db_mutex(lock_name, timeout=5, ttl=60) as acquired:
        if acquired:
            return inner_handler(request)
        else:
            return JsonResponse({"error": "System busy, please try again"}, status=503)
