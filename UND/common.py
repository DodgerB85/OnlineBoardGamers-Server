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
    SF_hasRequiredExperience,
    SF_setupTrainingGameShadows,
    SF_validatePlayers,
)
from Lobby.sharedFunctions.sharedRefs import SR_getTimeNow

from . import UNDconstants as rfUND

if TYPE_CHECKING:
    from Lobby.presenters import UNDpresenter


@login_required()
def create_und_game(request, tournamentObj=None):
    """Create a 2-player UND game (practice or PvP). Tournaments are unsupported."""
    if tournamentObj is not None:
        raise ValueError("Tournament games are not supported for UND")
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    try:
        max_players = int(request.POST.get("playerNumber", 2))
    except (TypeError, ValueError):
        return JsonResponse({"error": gettext("Invalid player count.")}, status=400)
    if max_players != 2:
        return JsonResponse({"error": gettext("Invalid player count.")}, status=400)

    raw_scenario = (request.POST.get("scenario") or "").strip() or "1"
    try:
        scenario = int(raw_scenario)
    except (TypeError, ValueError):
        return JsonResponse({"error": gettext("Invalid scenario.")}, status=400)
    if not rfUND.SCENARIO_MIN <= scenario <= rfUND.SCENARIO_MAX:
        return JsonResponse({"error": gettext("Invalid scenario.")}, status=400)

    game_name = request.POST.get("gameName", "")
    game_description = request.POST.get("gameDescription", "")
    creator = request.user
    host = request.user
    game_pace = request.POST.get("pace", 30)
    kickout_duration = request.POST.get("kickoutDuration", 100)
    created_time = SR_getTimeNow()
    game_status = "AVAILABLE"
    stats_exclude = False
    player_order_seed = random.randint(1000, 32767)
    starting_options = []
    all_players = []
    invited_usernames = []
    usernames_to_notify = []

    is_training_game = "trainingGame" in request.POST
    learning = "learningGame" in request.POST
    experienced = "experiencedGame" in request.POST
    private = "privateGame" in request.POST

    if sum((is_training_game, learning, experienced)) > 1 or (private and is_training_game):
        return JsonResponse({"error": gettext("These game options cannot be combined.")}, status=400)
    if experienced and not SF_hasRequiredExperience(request, "UND", Game):
        return JsonResponse({"error": gettext("You do not have enough experience.")}, status=400)
    if private:
        starting_options.append(rfUND.SO_PRIVATE)

    invited_usernames_objs = []
    if not is_training_game:
        player2 = request.POST.get("player2", "")
        invited_usernames = [player2] if player2 else []
        invited_usernames_objs = SF_validatePlayers(request, invited_usernames, 2, allow_creator=False)
        if invited_usernames_objs is None:
            return HttpResponseRedirect(reverse("createUNDpage"))
        if invited_usernames_objs:
            game_status = "WAITING"
            usernames_to_notify = [user.username for user in invited_usernames_objs]

    if is_training_game:
        starting_options.append(rf.SO_TRAINING_GAME)
        game_status = "ACTIVE"
        stats_exclude = True
        shadow_users, shadow_name_notes = SF_setupTrainingGameShadows(request, 2)
        all_players.extend(shadow_users)
    elif learning:
        starting_options.append(rf.SO_LEARNING_GAME)
        stats_exclude = True
    elif experienced:
        starting_options.append(rf.SO_EXPERIENCED_GAME)

    starting_options.append(rfUND.SO_SCENARIO_BASE + scenario)
    all_players.insert(0, creator)

    with transaction.atomic():
        new_game = Game(
            gameCode="UND",
            gameName=game_name,
            gameDescription=game_description,
            creator=creator,
            host=host,
            gamePace=game_pace,
            turn=1,
            phase=rfUND.PHASE_MAIN,
            created=created_time,
            latestUpdate=created_time,
            maxPlayers=2,
            gameStatus=game_status,
            kickoutDuration=kickout_duration,
            zoomLevels=json.dumps([16, 16]),
            statsExcludedGame=stats_exclude,
            startingOptions=json.dumps(starting_options),
            playerOrderSeed=player_order_seed,
        )
        if private:
            new_game.gameStatus = "PRIVATE"
        new_game.save()

        for player in invited_usernames_objs:
            new_game.invitedPlayers.add(player)

        for idx, player in enumerate(all_players):
            GamePlayer.objects.create(
                game=new_game,
                player=player,
                seat_order=idx,
                notes=shadow_name_notes if is_training_game and player == creator else "",
            )

        if is_training_game:
            presenter = cast("UNDpresenter", new_game.presenter())
            presenter.startGame(request)

    if usernames_to_notify:
        presenter = cast("UNDpresenter", new_game.presenter())
        presenter.sendInviteNotifications(
            usernames_to_notify,
            presenter.getGameName(),
            max_players,
            "UND",
        )

    if is_training_game:
        messages.success(request, gettext("Your Practice game has started"))
        return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "current"}))

    messages.success(request, SF_getGameCreationJsonReturn("UND", new_game.id))
    return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "waiting"}))
