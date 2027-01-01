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

from . import NTRconstants as rfNTR

if TYPE_CHECKING:
    from Lobby.presenters import NTRpresenter


@login_required()
def create_ntr_game(
    request,
    tournamentObj=None,
    tournamentGameName=None,
    current_players_usernames=None,
):
    """Create an NTR game, either for a tournament or regular play."""
    is_main_tournament = tournamentObj and tournamentObj.tournamentCategory == "Main"
    is_mini_tournament = tournamentObj and tournamentObj.tournamentCategory == "Mini"

    if not is_main_tournament and not is_mini_tournament and request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    # Initialize game parameters
    game_name = ""
    game_description = ""
    creator = None
    host = None
    game_pace = 30
    created_time = SR_getTimeNow()
    starting_options = []
    max_players = 2
    game_status = "AVAILABLE"
    kickout_duration = 100
    display_names = {}
    usernames_to_notify = []
    invited_usernames_objs = []
    stats_exclude = False
    is_training_game = False
    allied_handicap = 0
    french_handicap = 0
    team_play = False
    team_size = 1
    team_rules = "shared"
    player_order_seed = random.randint(1000, 32767)
    all_players = []

    # Setup Tournament Options
    if is_main_tournament or is_mini_tournament:
        if not tournamentObj or not tournamentGameName:
            raise ValueError("Tournament and tournamentGameName required for tournament games")
        game_name = tournamentGameName
        creator = User.objects.get(username="admin")
        host = creator
        game_pace = 30
        kickout_duration = 50
        starting_options = json.loads(tournamentObj.startingOptions) if tournamentObj.startingOptions != "" else []
        # Seating decides the armies in a tournament, never a side choice or auction.
        starting_options = [option for option in starting_options if option not in rfNTR.SIDE_CHOICE_OPTIONS]

        game_status = "ACTIVE"

        # Mini tournament games can have fewer players than maxGamePlayers
        max_players = len(current_players_usernames) if is_mini_tournament and current_players_usernames else tournamentObj.maxGamePlayers

        all_players = [User.objects.get(username=username) for username in (current_players_usernames or []) if username]

    # Else setup normal Options
    else:
        game_description = request.POST["gameDescription"]
        creator = request.user
        host = request.user
        game_name = request.POST["gameName"]
        game_pace = request.POST["pace"]
        kickout_duration = request.POST["kickoutDuration"]

        is_training_game = "trainingGame" in request.POST
        max_players = 2
        if not is_training_game:
            try:
                requested_players = int(request.POST.get("playerNumber", 2) or 2)
            except (TypeError, ValueError):
                requested_players = 2
            if requested_players in (4, 6, 8):
                team_play = True
                team_size = requested_players // 2
                max_players = requested_players
                starting_options.append(rfNTR.SO_TEAM_PLAY)
                if request.POST.get("teamRules") == "full":
                    team_rules = "full"
                    starting_options.append(rfNTR.SO_TEAM_FULL)

        scenario = int(request.POST.get("scenario", rfNTR.DEFAULT_SCENARIO))
        starting_options.append(scenario if scenario in rfNTR.SCENARIO_SLUGS else rfNTR.DEFAULT_SCENARIO)

        sides = request.POST.get("sides", "")
        if not team_play and sides in [str(option) for option in rfNTR.CREATOR_SIDE_OPTIONS + rfNTR.SIDE_CHOICE_OPTIONS]:
            starting_options.append(int(sides))

        if "santonRule" in request.POST:
            starting_options.append(rfNTR.SO_SANTON_FORT)

        def handicap_value(field, maximum):
            try:
                return max(0, min(maximum, int(request.POST.get(field, 0) or 0)))
            except (TypeError, ValueError):
                return 0

        allied_handicap = handicap_value("alliedHandicap", rfNTR.MAX_ALLIED_HANDICAP)
        french_handicap = handicap_value("frenchHandicap", rfNTR.MAX_FRENCH_HANDICAP)
        if allied_handicap or french_handicap:
            starting_options.append(rfNTR.SO_MORALE_HANDICAP)

        if is_training_game:
            team_play = False
            team_size = 1
            team_rules = "shared"
            starting_options.append(rf.SO_TRAINING_GAME)
            game_status = "ACTIVE"
            stats_exclude = True
            max_players = 2
            shadow_users, shadow_names = SF_setupTrainingGameShadows(request, max_players)
            display_names = dict(zip(rf.SHADOW_PLAYER_NAMES, json.loads(shadow_names)))
            all_players.append(request.user)
            all_players.extend(shadow_users)
        else:
            usernames = [request.POST.get(f"player{i}", "") for i in range(2, 9)]
            invited_usernames_objs = SF_validatePlayers(request, [username for username in usernames if username], max_players, allow_creator=False)
            if invited_usernames_objs is None:
                return HttpResponseRedirect(reverse("createNTRpage"))
            all_players.append(request.user)
            usernames_to_notify = [user.username for user in invited_usernames_objs]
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

    # The client builds the opening position from this, and reads the option set
    # from startingOptions afterwards.
    scenario_option = next((option for option in starting_options if option in rfNTR.SCENARIO_SLUGS), rfNTR.DEFAULT_SCENARIO)
    side_selection = "random"
    if not (is_main_tournament or is_mini_tournament) and not team_play:
        if rfNTR.SO_SIDE_MORALE_AUCTION in starting_options:
            side_selection = "auction"
        elif rfNTR.SO_SIDE_FIRST_CHOOSES in starting_options:
            side_selection = "choose"
    starting_map = json.dumps(
        {
            "scenario": rfNTR.SCENARIO_SLUGS[scenario_option],
            "version": 1,
            "santon": rfNTR.SO_SANTON_FORT in starting_options,
            "sideSelection": side_selection,
            "teamSize": team_size,
            "teamRules": team_rules if team_play else "shared",
            "handicap": {"allied": allied_handicap, "french": french_handicap},
            # Practice aliases: {SHADOW username: chosen name}
            "displayNames": display_names,
        }
    )

    with transaction.atomic():
        new_game = Game(
            gameCode="NTR",
            gameName=game_name,
            gameDescription=game_description,
            creator=creator,
            host=host,
            gamePace=game_pace,
            turn=1,
            phase=rfNTR.PHASE_ALLIED_TURN,
            created=created_time,
            latestUpdate=created_time,
            maxPlayers=max_players,
            gameStatus=game_status,
            kickoutDuration=kickout_duration,
            zoomLevels=json.dumps([16] * max_players),
            statsExcludedGame=stats_exclude,
            startingMap=starting_map,
            startingOptions=json.dumps(starting_options),
            playerOrderSeed=player_order_seed,
        )

        if is_main_tournament:
            new_game.relatedMainTournament = tournamentObj
        if is_mini_tournament:
            new_game.relatedMiniTournament = tournamentObj

        new_game.save()

        # Add invited players M2M
        for player in invited_usernames_objs:
            new_game.invitedPlayers.add(player)

        # Create GamePlayer instances for all players
        for idx, player in enumerate(all_players):
            GamePlayer.objects.create(
                game=new_game,
                player=player,
                seat_order=idx,
            )

        # Start pre-populated games
        if is_main_tournament or is_mini_tournament or is_training_game:
            presenter = cast("NTRpresenter", new_game.presenter())
            presenter.startGame(request)

    # Tournament games return the game id
    if is_main_tournament or is_mini_tournament:
        return new_game.id

    # Normal Game Notifications
    if usernames_to_notify:
        presenter = cast("NTRpresenter", new_game.presenter())
        presenter.sendInviteNotifications(
            usernames_to_notify,
            new_game.presenter().getGameName(),
            max_players,
            "NTR",
        )

    if is_training_game:
        messages.success(request, gettext("Your Practice game has started"))
        return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "current"}))

    messages.success(request, SF_getGameCreationJsonReturn("NTR", new_game.id))
    return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "waiting"}))
