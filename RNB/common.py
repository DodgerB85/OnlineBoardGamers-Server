import json
import random
from typing import TYPE_CHECKING, cast

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.db.models import F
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
from Lobby.sharedFunctions.sharedRefs import (
    SR_getTimeNow,
)  # Replace 'somewhere' with actual module

if TYPE_CHECKING:
    from Lobby.presenters import RNBpresenter

from . import RNBconstants as rfRNB
from .models import RNBmap


MAX_RNB_MAP_BYTES = 2_000_000


def parse_rnb_map(raw):
    """Return a stored RNB map as a list, or [] if it is absent/invalid."""
    if not raw:
        return []
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return []
    return data if isinstance(data, list) else []


def normalize_rnb_map(raw):
    """Validate and normalise a client-supplied RNB map for storage.

    Returns "" for an empty map, or None when the data is malformed/too large.
    """
    if not raw:
        return ""
    if not isinstance(raw, str) or len(raw) > MAX_RNB_MAP_BYTES:
        return None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if not isinstance(data, list):
        return None
    return json.dumps(data, separators=(",", ":"))


def jumpstart_map_error(starting_map, starting_options, max_players):
    """&c Jumpstart needs preset piles (JS key) for exactly this player count, or 3+ players to build piles."""
    if rfRNB.SO_JUMP_START not in starting_options:
        return None
    setup = json.loads(starting_map)[-1] if starting_map else None
    piles = setup.get("JS") if isinstance(setup, dict) else None
    if piles:
        if len(piles) != max_players:
            return gettext("Jumpstart on this map needs exactly %(count)s players.") % {"count": len(piles)}
        return None
    if max_players < 3:
        return gettext("Jumpstart needs at least 3 players on maps without preset piles.")
    return None


@login_required()
def create_rnb_game(
    request,
    tournamentObj=None,
    tournamentGameName=None,
    current_players_usernames=None,
):
    is_main_tournament = tournamentObj and tournamentObj.tournamentCategory == "Main"
    is_mini_tournament = tournamentObj and tournamentObj.tournamentCategory == "Mini"
    """
    Create a RnB game, either for a tournament or regular play (training/non-training).
    Args:
        request: Django request object.
        is_main_tournament: Boolean indicating if this is a maintournament game.
        is_mini_tournament: Boolean indicating if this is a mini-tournament game.
        tournament: Tournament object (if applicable).
        tournamentGameName: String indicating the round number (if applicable).
        current_players_usernames: List of usernames for pre-assigned players (if applicable).
    Returns:
        JsonResponse or HttpResponseRedirect based on the request type and outcome.
    """
    if not is_main_tournament and not is_mini_tournament and request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    def get_max_players(post_data):
        """Determine max players based on playerNumber or tournament."""
        if "playerNumber" in post_data:
            return int(post_data.get("playerNumber", 2))
        if tournamentObj is not None and (is_main_tournament or is_mini_tournament):
            return tournamentObj.maxGamePlayers
        return 2

    #############################################
    #
    # Regular game creation
    #
    ###############################################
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
    starting_map = ""
    shadowNameNotes = ""
    usernames_to_notify = []
    invited_usernames = []
    stats_exclude = False
    player_order_seed = random.randint(1000, 32767)
    all_players = []
    invited_usernames_objs = []
    use_team_game = False
    team_for_username = {}

    max_players = get_max_players(request.POST)

    # Setup Tournament Options
    if is_main_tournament or is_mini_tournament:
        if not tournamentObj or not tournamentGameName:
            raise ValueError("Tournament and tournamentGameName required for tournament games")
        game_name = tournamentGameName
        game_description = ""
        creator = User.objects.get(username="admin")
        host = creator
        game_pace = 30
        kickout_duration = 50
        starting_options = json.loads(tournamentObj.startingOptions) if tournamentObj.startingOptions != "" else []
        # Tournaments store the chosen board on the tournament so every game uses it
        starting_map = tournamentObj.startingMap or ""

        game_status = "ACTIVE"

        # Mini tournament games can have fewer players than maxGamePlayers
        # (eg when the last game is short), so size the game to the actual players
        if is_mini_tournament and current_players_usernames:
            max_players = len(current_players_usernames)

        all_players = [User.objects.get(username=username) for username in (current_players_usernames or []) if username]
        # NB tournament games return before using this
        usernames_to_notify = [username for username in (current_players_usernames or []) if username]

    # Else setup normal Options
    else:
        game_name = request.POST.get("gameName", "")
        game_description = request.POST.get("gameDescription", "")
        creator = request.user
        host = request.user
        starting_map = request.POST.get("mapData", "")
        game_pace = request.POST.get("pace", 40)
        kickout_duration = request.POST.get("kickoutDuration", 100)
        invited_usernames = [request.POST.get(f"player{i}") for i in range(2, 7) if request.POST.get(f"player{i}")]

        isTrainingGame = False
        if "trainingGame" in request.POST:
            isTrainingGame = True
        if max_players == 1:
            isTrainingGame = True

        if "useTeams" in request.POST:
            if max_players not in (4, 6) or isTrainingGame or "learningGame" in request.POST:
                messages.error(request, gettext("Team games need 4 or 6 players and cannot be training or learning games."))
                return HttpResponseRedirect(reverse("createRNBpage"))
            if "useJumpStart" in request.POST:
                messages.error(request, gettext("Jump Start cannot be combined with a team game."))
                return HttpResponseRedirect(reverse("createRNBpage"))
            use_team_game = True
            stats_exclude = True
            starting_options.append(rfRNB.SO_TEAM_GAME)

        if not isTrainingGame:
            invited_usernames_objs = SF_validatePlayers(request, invited_usernames, max_players, allow_creator=False)
            # If no invited playerrs, get []. If error, get None
            if invited_usernames_objs is None:
                return HttpResponseRedirect(reverse("createRNBpage"))

            # invited_players = [get_object_or_404(User, username=username) for username in invited_usernames]
            if len(invited_usernames_objs) > 0:
                game_status = "WAITING"
                usernames_to_notify = [user.username for user in invited_usernames_objs]

        if isTrainingGame:
            starting_options.append(rf.SO_TRAINING_GAME)
            game_status = "ACTIVE"
            stats_exclude = True
            # Only add shadow users for multi-player training games
            if max_players > 1:
                shadow_users, shadowNameNotes = SF_setupTrainingGameShadows(request, max_players)
                all_players.extend(shadow_users)
        elif "learningGame" in request.POST:
            starting_options.append(int(request.POST.get("learningGame")))
            stats_exclude = True
        elif "experiencedGame" in request.POST:
            starting_options.append(int(request.POST.get("experiencedGame")))

        if "useSoloMineRules" in request.POST:
            starting_options.append(int(request.POST.get("useSoloMineRules")))

        for checkbox_name, option_value in (
            ("useElectricity", rfRNB.SO_ELECTRICITY),
            ("useManagement", rfRNB.SO_MANAGEMENT),
            ("useArt", rfRNB.SO_ART),
            ("useTrade", rfRNB.SO_TRADE),
            ("useFundamentalResearch", rfRNB.SO_FUNDAMENTAL_RESEARCH),
            ("usePlanes", rfRNB.SO_PLANES),
            ("useBombs", rfRNB.SO_BOMBS),
            ("useJumpStart", rfRNB.SO_JUMP_START),
        ):
            if checkbox_name in request.POST:
                starting_options.append(option_value)

        all_players.append(request.user)

        if use_team_game:
            team_for_username[request.user.username] = 0
            for slot in range(2, max_players + 1):
                slot_username = request.POST.get(f"player{slot}", "")
                if slot_username:
                    team_for_username[slot_username] = (slot - 1) // 2
            # Invited players only get a GamePlayer when they accept, so remember their team slot on the game.
            for username, team_number in team_for_username.items():
                if username != request.user.username:
                    starting_options.append(f"rnbteam:{team_number}:{username}")
            base_name = game_name.strip() or f"{request.user.username}'s Game"
            if not base_name.startswith("[Team]"):
                base_name = "[Team] " + base_name
            game_name = base_name[:200]

    starting_map = normalize_rnb_map(starting_map)
    if starting_map is None:
        messages.error(request, gettext("That map data is invalid or too large."))
        return HttpResponseRedirect(reverse("createRNBpage"))
    jumpstart_error = jumpstart_map_error(starting_map, starting_options, max_players)
    if jumpstart_error:
        messages.error(request, jumpstart_error)
        return HttpResponseRedirect(reverse("createRNBpage"))

    with transaction.atomic():
        new_game = Game(
            gameCode="RNB",
            gameName=game_name,
            gameDescription=game_description,
            creator=creator,
            host=host,
            gamePace=game_pace,
            turn=1,
            phase=rfRNB.PHASE_CHOOSE_HOME_TILE,
            created=created_time,
            latestUpdate=created_time,
            maxPlayers=max_players,
            gameStatus=game_status,
            kickoutDuration=kickout_duration,
            zoomLevels=json.dumps([24] * max_players),
            statsExcludedGame=stats_exclude,
            startingMap=starting_map,
            startingOptions=json.dumps(starting_options),
            playerOrderSeed=player_order_seed,
        )
        if "privateGame" in request.POST:
            new_game.gameStatus = "PRIVATE"

        if is_main_tournament:
            new_game.relatedMainTournament = tournamentObj
        if is_mini_tournament:
            new_game.relatedMiniTournament = tournamentObj

        new_game.save()

        # Increment map playCount
        if starting_map:
            try:
                map_data = json.loads(starting_map)
                unique_id = map_data[-1].get("UK")
                if unique_id is not None:
                    RNBmap.objects.filter(uniqueID=unique_id).update(playCount=F("playCount") + 1)
            except (json.JSONDecodeError, IndexError, KeyError):
                pass

        # Add invited players M2M
        for player in invited_usernames_objs:
            new_game.invitedPlayers.add(player)

        # Create GamePlayer instances for all players
        for idx, player in enumerate(all_players):
            GamePlayer.objects.create(
                game=new_game,
                player=player,
                teamNumber=team_for_username.get(player.username, idx // 2) if use_team_game else None,
                seat_order=idx,
                notes=shadowNameNotes if player == request.user else "",
            )

        # Fix zoomLevels array size to match actual number of players
        actual_player_count = len(all_players)
        current_zoom_levels = json.loads(new_game.zoomLevels)
        if len(current_zoom_levels) != actual_player_count:
            # Resize zoomLevels to match actual player count
            new_game.zoomLevels = json.dumps([24] * actual_player_count)
            new_game.save()

        # Start pre-populated games
        if is_main_tournament or is_mini_tournament or isTrainingGame:
            presenter = cast("RNBpresenter", new_game.presenter())
            presenter.startGame(request)

    # Tournament Notifications and redirects and return
    if is_main_tournament or is_mini_tournament:
        # Use the game start notifications rather than a generic tournament one
        return new_game.id

    # THE BELOW IS JUST FOR NORMAL GAMES - TOURNAMENT GAMES RETURN ABOVE
    # Normal Game Notifications
    if usernames_to_notify:
        presenter = cast("RNBpresenter", new_game.presenter())
        presenter.sendInviteNotifications(
            usernames_to_notify,
            new_game.presenter().getGameName(),
            max_players,
            "RNB",
        )

    # Solo challenge return
    if max_players == 1:
        messages.success(request, gettext("Your Solo Challenge has started"))
        return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "current"}))

    # Training Game return
    elif isTrainingGame:
        messages.success(request, gettext("Your Practice game has started"))
        return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "current"}))

    # Otherwise, return normal game creation
    messages.success(request, SF_getGameCreationJsonReturn("RNB", new_game.id))
    return HttpResponseRedirect(reverse("indexListType", kwargs={"listType": "waiting"}))
