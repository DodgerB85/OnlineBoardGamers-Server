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
from Lobby.models import Game, GamePlayer, User
from Lobby.sharedFunctions.sharedFunctions import (
    SF_getGameCreationJsonReturn,
    SF_setupTrainingGameShadows,
    SF_validatePlayers,
)
from Lobby.sharedFunctions.sharedRefs import SR_getTimeNow

from . import PPFconstants as rfPPF

if TYPE_CHECKING:
    from Lobby.presenters import PPFpresenter


def get_ai_seat_user(seat):
    """The User that holds AI seat `seat` (1-based). Never notifies or logs in."""
    user, _ = User.objects.get_or_create(username=rfPPF.AI_USERNAMES[seat - 1], defaults={"is_active": False})
    return user


@login_required()
def create_ppf_game(request):
    """Create a PPF game from the create page. Tournaments are not wired."""
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    try:
        max_players = int(request.POST.get("playerNumber", "3"))
    except (TypeError, ValueError):
        max_players = 0
    if not rfPPF.MIN_PLAYERS <= max_players <= rfPPF.MAX_PLAYERS:
        messages.error(request, gettext("This game is for 2 to 5 players"))
        return HttpResponseRedirect(reverse("createPPFpage"))

    created_time = SR_getTimeNow()
    starting_options = rfPPF.canonical_optional_rules(request.POST)
    try:
        game_pace = int(request.POST.get("pace", 30))
    except (TypeError, ValueError):
        game_pace = 30
    try:
        kickout_duration = int(request.POST.get("kickoutDuration", 100))
    except (TypeError, ValueError):
        kickout_duration = 100
    game_name = request.POST.get("gameName", "")
    game_description = request.POST.get("gameDescription", "")
    game_status = "AVAILABLE"
    stats_exclude = False
    shadow_name_notes = ""
    usernames_to_notify = []
    invited_users = []
    is_training_game = "trainingGame" in request.POST
    # An AI game puts the AI in every seat but the creator's; it starts at once.
    ai_game = "aiGame" in request.POST and not is_training_game

    if is_training_game:
        starting_options.append(rf.SO_TRAINING_GAME)
        game_status = "ACTIVE"
        stats_exclude = True
        shadow_users, shadow_name_notes = SF_setupTrainingGameShadows(request, max_players)
        all_players = [request.user, *shadow_users]
    elif ai_game:
        game_status = "ACTIVE"
        stats_exclude = True
        if rfPPF.AI_AGGRESSIVE in request.POST:
            starting_options.append(rfPPF.AI_AGGRESSIVE)
        all_players = [request.user, *(get_ai_seat_user(seat) for seat in range(2, max_players + 1))]
    else:
        usernames = [request.POST.get(f"player{seat}", "") for seat in range(2, max_players + 1)]
        invited_users = SF_validatePlayers(
            request,
            [username for username in usernames if username],
            max_players,
            allow_creator=False,
        )
        if invited_users is None:
            return HttpResponseRedirect(reverse("createPPFpage"))
        all_players = [request.user]
        usernames_to_notify = [user.username for user in invited_users]
        if usernames_to_notify:
            game_status = "WAITING"

    if "learningGame" in request.POST:
        starting_options.append(rf.SO_LEARNING_GAME)
        stats_exclude = True
    if "experiencedGame" in request.POST:
        starting_options.append(rf.SO_EXPERIENCED_GAME)
        stats_exclude = True
    if "privateGame" in request.POST:
        game_status = "PRIVATE"

    with transaction.atomic():
        new_game = Game(
            gameCode="PPF",
            gameName=game_name,
            gameDescription=game_description,
            creator=request.user,
            host=request.user,
            gamePace=game_pace,
            turn=1,
            phase=rfPPF.PHASE_TURN,
            created=created_time,
            latestUpdate=created_time,
            maxPlayers=max_players,
            gameStatus=game_status,
            kickoutDuration=kickout_duration,
            zoomLevels=json.dumps([0] * max_players),
            statsExcludedGame=stats_exclude,
            startingOptions=json.dumps(starting_options),
            playerOrderSeed=random.randint(1000, 32767),
        )
        new_game.save()

        for player in invited_users:
            new_game.invitedPlayers.add(player)

        for idx, player in enumerate(all_players):
            GamePlayer.objects.create(
                game=new_game,
                player=player,
                seat_order=idx,
                is_ai=ai_game and idx > 0,
                notes=shadow_name_notes if player == request.user else "",
            )

        if is_training_game or ai_game:
            cast("PPFpresenter", new_game.presenter()).startGame(request)

    if usernames_to_notify:
        presenter = cast("PPFpresenter", new_game.presenter())
        presenter.sendInviteNotifications(usernames_to_notify, presenter.getGameName(), max_players, "PPF")

    if ai_game:
        messages.success(request, gettext("Your game against the AI has started"))
        return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "current"}))
    if is_training_game:
        messages.success(request, gettext("Your Practice game has started"))
        return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "current"}))

    messages.success(request, SF_getGameCreationJsonReturn("PPF", new_game.id))
    return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "waiting"}))
