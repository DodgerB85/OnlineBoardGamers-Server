import json
import random
from typing import TYPE_CHECKING, cast

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import HttpResponseRedirect, JsonResponse
from django.urls import reverse
from django.utils.translation import gettext

import Lobby.sharedFunctions.constants as rf
from Lobby.models import Game, GamePlayer
from Lobby.sharedFunctions.sharedFunctions import (
    SF_getGameCreationJsonReturn,
    SF_setupTrainingGameShadows,
    SF_validatePlayers,
)
from Lobby.sharedFunctions.sharedRefs import SR_getTimeNow

from . import JCSconstants as rfJCS

if TYPE_CHECKING:
    from Lobby.presenters import JCSpresenter


@login_required()
def create_jcs_game(request):
    """Create a JCS game from the create page. Tournaments are not wired."""
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    max_players = int(request.POST.get("playerNumber", "3"))
    if not rfJCS.MIN_PLAYERS <= max_players <= rfJCS.MAX_PLAYERS:
        messages.error(request, gettext("This game is for 1 to 6 players"))
        return HttpResponseRedirect(reverse("createJCSpage"))

    created_time = SR_getTimeNow()
    scenario = request.POST.get("scenario", rfJCS.SCENARIOS[0])
    if scenario not in rfJCS.SCENARIOS:
        return JsonResponse({"error": gettext("Unknown scenario")}, status=400)
    starting_options = [scenario]
    if max_players <= 2:
        difficulty = request.POST.get("difficulty", rfJCS.DEFAULT_DIFFICULTY)
        if difficulty not in rfJCS.DIFFICULTIES:
            return JsonResponse({"error": gettext("Unknown difficulty")}, status=400)
        starting_options.append(difficulty)
    setup_draft = str(request.POST.get("setupDraft", "")).strip().lower() in (
        "on", "true", "1", "yes",
    )
    if setup_draft:
        starting_options.append("setupDraft")
    if "privateChat" in request.POST:
        starting_options.append("privateChat")
    is_solo_game = max_players == 1
    game_status = "AVAILABLE"
    stats_exclude = False
    shadow_display_names = {}
    usernames_to_notify = []
    invited_users = []
    is_training_game = "trainingGame" in request.POST
    start_immediately = is_training_game or is_solo_game

    if is_training_game:
        starting_options.append(rf.SO_TRAINING_GAME)
        game_status = "ACTIVE"
        stats_exclude = True
        shadow_users, shadow_name_notes = SF_setupTrainingGameShadows(request, max_players)
        shadow_display_names = {
            user.username: str(name)[:40] or user.username
            for user, name in zip(shadow_users, json.loads(shadow_name_notes or "[]"))
        }
        all_players = [request.user, *shadow_users]
    else:
        usernames = [request.POST.get(f"player{seat}", "") for seat in range(2, max_players + 1)]
        invited_users = SF_validatePlayers(
            request,
            [username for username in usernames if username],
            max_players,
            allow_creator=False,
        )
        if invited_users is None:
            return HttpResponseRedirect(reverse("createJCSpage"))
        all_players = [request.user]
        usernames_to_notify = [user.username for user in invited_users]
        if usernames_to_notify:
            game_status = "WAITING"
        elif is_solo_game:
            game_status = "ACTIVE"

    if "learningGame" in request.POST:
        starting_options.append(rf.SO_LEARNING_GAME)
        stats_exclude = True
    if "experiencedGame" in request.POST:
        starting_options.append(rf.SO_EXPERIENCED_GAME)
        stats_exclude = True
    if "privateGame" in request.POST and not start_immediately:
        game_status = "PRIVATE"

    with transaction.atomic():
        new_game = Game(
            gameCode="JCS",
            gameName=request.POST["gameName"],
            gameDescription=request.POST["gameDescription"],
            creator=request.user,
            host=request.user,
            gamePace=request.POST["pace"],
            turn=1,
            phase=rfJCS.PHASE_TURN,
            created=created_time,
            latestUpdate=created_time,
            maxPlayers=max_players,
            gameStatus=game_status,
            kickoutDuration=request.POST["kickoutDuration"],
            zoomLevels=json.dumps([0] * max_players),
            statsExcludedGame=stats_exclude,
            startingOptions=json.dumps(starting_options),
            playerOrderSeed=random.randint(1000, 32767),
        )
        new_game.save()

        for player in invited_users:
            new_game.invitedPlayers.add(player)

        for idx, player in enumerate(all_players):
            hidden = None
            if is_training_game and player == request.user and shadow_display_names:
                hidden = {"practiceDisplayNames": shadow_display_names}
            GamePlayer.objects.create(
                game=new_game,
                player=player,
                seat_order=idx,
                notes="",
                hiddenData=hidden,
            )

        if start_immediately:
            cast("JCSpresenter", new_game.presenter()).startGame(request)

    if usernames_to_notify:
        presenter = cast("JCSpresenter", new_game.presenter())
        presenter.sendInviteNotifications(usernames_to_notify, presenter.getGameName(), max_players, "JCS")

    if is_training_game:
        messages.success(request, gettext("Your Practice game has started"))
        return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "current"}))
    if is_solo_game:
        return HttpResponseRedirect(reverse("JCS:showJCSgame", kwargs={"game_id": new_game.id}))

    messages.success(request, SF_getGameCreationJsonReturn("JCS", new_game.id))
    return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "waiting"}))
