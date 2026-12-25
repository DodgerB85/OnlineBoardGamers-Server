import json
from random import randint
from typing import TYPE_CHECKING, cast

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import HttpResponseRedirect, JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils.translation import gettext

import Lobby.sharedFunctions.constants as rf
from Lobby.models import Game, GamePlayer, User
from Lobby.sharedFunctions.sharedFunctions import SF_getGameCreationJsonReturn
from Lobby.sharedFunctions.sharedRefs import SR_getTimeNow

from . import FCMconstants as rfFCM
from .cap3 import cap3_available, cap3_options_supported, net_available

if TYPE_CHECKING:
    from Lobby.presenters import FCMpresenter

# Options that make a game non-standard enough to exclude from stats
# (Chinese expansion + the custom mods). Checked at create time for both
# normal games and tournaments; random-pool Chinese modules are decided
# later in FCMpresenter.startGame after the roll.
STATS_EXCLUDED_OPTIONS = [
    rfFCM.SO_JAZZ_MUSICIANS,
    rfFCM.SO_DUMPLINGS,
    rfFCM.SO_DELIVERY_DRIVERS,
    rfFCM.SO_HAWKERS,
    rfFCM.SO_FRIED_CHICKEN,
    rfFCM.SO_STADIUM,
    rfFCM.SO_LABOR_MARKET,
    rfFCM.SO_SECOND_BAILOUT,
    rfFCM.SO_MEDIA_LINE,
    rfFCM.SO_NEW_MAP,
    rfFCM.SO_NEW_MAP_ALL,
    rfFCM.SO_SENIOR_BUSINESS_DEVELOPER,
    rfFCM.SO_MILESTONE_NIGHT_BALANCE,
]


def validateFCMOptionDependencies(options):
    """Validate the resolved flags, reusable after random/draft resolution."""
    if rfFCM.SO_MILESTONE_NIGHT_BALANCE in options and (
        rfFCM.SO_NEW_MS not in options
        or rfFCM.SO_SHORT_GAME in options
        or rfFCM.SO_NO_MILESTONES in options
    ):
        raise ValueError("Requires New Milestones. Player Balance Module is unavailable in short games or without milestones.")


def buildFCMstartingOptions(post_data):
    """Builds the starting options string for FCM games from POST data.

    Args:
        post_data (dict): Dictionary containing form data (e.g., request.POST).

    Returns:
        str: Comma-separated string of game options.
    """
    optionsArr = []
    if "trainingGame" in post_data:
        optionsArr.extend(
            [rfFCM.SO_STRICT_PAYDAY_FRIDGE, int(post_data["trainingGame"])]
        )
    if "fcmAI" in post_data:
        optionsArr.extend([rfFCM.SO_STRICT_PAYDAY_FRIDGE, rf.SO_TRAINING_GAME])

    if "enableAdvancedOptions" in post_data:
        if "randomModules" in post_data:
            if post_data.get("random_MS") == "202":
                optionsArr.append(rfFCM.SO_NEW_MS)
            optionsArr.append(rfFCM.SO_RANDOM_MODULES)
            min_modules = (post_data.get("minModules") or "1").zfill(2)  # Pad to two digits
            max_modules = (post_data.get("maxModules") or "15").zfill(2)
            minStr = f"{rfFCM.SO_MIN_RANDOM_MODULES}{min_modules}"
            maxStr = f"{rfFCM.SO_MAX_RANDOM_MODULES}{max_modules}"
            optionsArr.extend([int(minStr), int(maxStr)])
            if "includeChineseExpansion" in post_data:
                # Marker only — actual Chinese modules are rolled in startGame
                optionsArr.append(rfFCM.SO_RANDOM_MODULES_CHINESE)
            if "includeFanExpansion" in post_data:
                # Marker only — actual fan mods are rolled in startGame
                optionsArr.append(rfFCM.SO_RANDOM_MODULES_FAN)
            # The union has 27 IDs, but each eligible pool still has at most 26.
            # Exact names bound setup payloads without truncating exclude_54.
            random_module_ids = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 23,
                                 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 53, 54]
            optionsArr.extend(
                rfFCM.SO_EXCLUDED_MODULE_BASE + mod
                for mod in random_module_ids if f"exclude_{mod}" in post_data
            )
            optionsArr.extend(
                rfFCM.SO_INCLUDED_MODULE_BASE + mod
                for mod in random_module_ids if f"include_{mod}" in post_data
            )
        if "draftModules" in post_data:
            if post_data.get("draft_MS") == "302":
                optionsArr.append(rfFCM.SO_NEW_MS)
            if "newDistrictsDraft" in post_data:
                optionsArr.append(rfFCM.SO_NEW_DISTRICTS)
            if "newDistrictsAppDraft" in post_data:
                optionsArr.append(rfFCM.SO_NEW_DISTRICTS_APP)
            if "newDistrictsParkDraft" in post_data:
                optionsArr.append(rfFCM.SO_NEW_DISTRICTS_PARK)
            optionsArr.append(rfFCM.SO_DRAFT_MODULE_BREAKER)

    option_names = [
        "short",
        "noMilestones",
        "noCeoMilestone",
        "noRadioMilestone",
        "hardChoices",
        "fryChefs",
        "kimchi",
        "sushi",
        "noodles",
        "gourmet",
        "movieStars",
        "massMarketers",
        "nightShift",
        "ruralMarketers",
        "newDistricts",
        "newDistrictsApp",
        "newDistrictsPark",
        "newDistrictsAll",
        "coffee",
        "ketchupMilestone",
        "newMilestones",
        "lobbyists",
        "reservePrice",
        "strictPaydayFridge",
        "sandboxMode",
        "learningGame",
        "experiencedGame",
        "urbanPlanning",
        "urbanPlanningPlus",
        "jazzMusicians",
        "dumplings",
        "deliveryDrivers",
        "hawkers",
        "friedChicken",
        "stadium",
        "laborMarket",
        "secondBailout",
        "mediaLine",
        "newMap",
        "newMapAll",
        "seniorBusinessDeveloper",
        "milestoneNightBalance",
        "allowRewind",
    ]
    # In random games that can involve Balance, only random_MS may select
    # New Milestones. Preserve unrelated legacy requests with no Balance pool.
    balance_random = (rfFCM.SO_RANDOM_MODULES in optionsArr and (
        rfFCM.SO_RANDOM_MODULES_FAN in optionsArr or "include_54" in post_data
        or "milestoneNightBalance" in post_data))
    optionsArr.extend(int(post_data[opt]) for opt in option_names if opt in post_data
                      and not (balance_random and opt == "newMilestones"))
    # New Map priority mode is a sub-option: always store the base flag too.
    if rfFCM.SO_NEW_MAP_ALL in optionsArr and rfFCM.SO_NEW_MAP not in optionsArr:
        optionsArr.append(rfFCM.SO_NEW_MAP)
    dependency_options = optionsArr
    if ("enableAdvancedOptions" in post_data and "randomModules" in post_data
            and "draftModules" in post_data
            and ("include_54" in post_data or "includeFanExpansion" in post_data)
            and (post_data.get("random_MS") != "202" or post_data.get("draft_MS") != "302")):
        # Crafted simultaneous modes must satisfy every active selector.
        validateFCMOptionDependencies([rfFCM.SO_MILESTONE_NIGHT_BALANCE])
    if rfFCM.SO_MILESTONE_NIGHT_BALANCE in optionsArr and "enableAdvancedOptions" in post_data:
        # Hidden manual controls are not the milestone source in expert modes.
        selectors = [("randomModules", "random_MS", "202"), ("draftModules", "draft_MS", "302")]
        active_selectors = [(field, new) for mode, field, new in selectors if mode in post_data]
        if not active_selectors or any(post_data.get(field) != new for field, new in active_selectors):
            dependency_options = [opt for opt in optionsArr if opt != rfFCM.SO_NEW_MS]
    validateFCMOptionDependencies(dependency_options)
    if rfFCM.SO_RANDOM_MODULES in optionsArr:
        # Only pool selection / include_54 can select Balance in random mode.
        optionsArr = [opt for opt in optionsArr if opt != rfFCM.SO_MILESTONE_NIGHT_BALANCE]
    return optionsArr


@login_required()
def create_fcm_game(
    request,
    tournamentObj=None,
    round_number_string=None,
    current_players_usernames=None,
):
    is_tournament = tournamentObj is not None
    is_main_tournament = tournamentObj and tournamentObj.tournamentCategory == "Main"
    is_mini_tournament = tournamentObj and tournamentObj.tournamentCategory == "Mini"
    """
    Creates a new FCM game for normal play or tournaments.

    Args:
        request: The HTTP request object.
        tournamentObj: Tournament object (required if is_tournament=True).
        round_number_string (str): Round identifier for tournament games.
        current_players_usernames (list): List of usernames for tournament players.

    Returns:
        HttpResponseRedirect for normal games, or game ID for tournament games.
    """
    if (
        not is_tournament
        and request.method != "POST"
    ):
        return JsonResponse({"error": "POST request required."}, status=400)

    # Initialize game parameters
    game_name = ""
    game_description = ""
    creator = None
    host = None
    game_pace = rf.PACE_STANDARD
    created = SR_getTimeNow()
    player_Order_Seed = 0
    cap3_seats = set()
    starting_options = []
    deep_fry_vs_ai = False
    max_players = 2
    game_status = "AVAILABLE"
    kickout_duration = rf.KICKOUT_1_DAY
    starting_map = ""
    stats_excluded_game = False
    shadowNameNotes = ""
    usernames_to_notify = []
    all_players = []
    invited_players = []
    notificationSuppression = "0"

    if is_tournament or is_main_tournament or is_mini_tournament:
        if not tournamentObj or not round_number_string:
            raise ValueError(
                "Tournament and round_number_string required for tournament games"
            )
        validateFCMOptionDependencies(
            json.loads(tournamentObj.startingOptions) if tournamentObj.startingOptions else []
        )
        max_players = tournamentObj.maxGamePlayers
        game_name = f"[{tournamentObj.tournamentName}] {round_number_string}"
        game_description = ""
        creator = User.objects.get(username="admin")
        host = creator
        game_pace = rf.PACE_STANDARD
        kickout_duration = rf.KICKOUT_12_HOURS
        player_Order_Seed = randint(1000, 32767)
        starting_options = (
            json.loads(tournamentObj.startingOptions)
            if tournamentObj.startingOptions
            else []
        )
        notificationSuppression = "0" * max_players
        # If it's a mini tournemnt, check for auto enable rewinds
        # MiniT games could also have max_players LESS than tournamentObj.maxGamePlayers
        if is_mini_tournament:
            max_players = (
                len(current_players_usernames)
                if current_players_usernames
                else tournamentObj.maxGamePlayers
            )
            notificationSuppression = "0" * max_players

        game_status = "ACTIVE"

        # Random setup may contain a stale direct Balance flag. Only its
        # resolved selection excludes stats; preserve all other option reasons.
        if any(x in starting_options and not (
            x == rfFCM.SO_MILESTONE_NIGHT_BALANCE
            and rfFCM.SO_RANDOM_MODULES in starting_options
        ) for x in STATS_EXCLUDED_OPTIONS):
            stats_excluded_game = True

        all_players = [
            User.objects.get(username=username)
            for username in (current_players_usernames or [])
            if username
        ]
        usernames_to_notify = [
            username for username in (current_players_usernames or []) if username
        ]
    # Otherwise, create a normal game
    else:
        deep_fry_vs_ai = "deepFryVsAI" in request.POST
        if deep_fry_vs_ai:
            # Fixed 2-seat practice preset: the creator's browser runs the old
            # FcmAI seat and the server runs the Deep-Fry Bot in seat 2.
            post = request.POST.copy()
            post["trainingGame"] = "102"
            post["playerNumber"] = "2"
            post["fcmCap3"] = "2"
            post["mapData"] = ""
            for field in ("fcmAI", "privateGame", "learningGame", "experiencedGame",
                          "allowRewind", "enableAdvancedOptions", "scenario"):
                post.pop(field, None)
            for i in range(2, 7):
                post.pop(f"player{i}", None)
            request.POST = post

        if any(name in request.POST for name in ["milestoneNightBalance", "include_54", "includeFanExpansion"]):
            try:
                buildFCMstartingOptions(request.POST)
            except ValueError as error:
                messages.error(request, gettext(str(error)))
                return HttpResponseRedirect(reverse("createFCMpage"))
        # Validate advanced options
        if (
            "enableAdvancedOptions" in request.POST
            and "randomModules" not in request.POST
            and "draftModules" not in request.POST
            and "fcmAI" not in request.POST
            and not request.POST.get("fcmCap3")
        ):
            messages.error(request, gettext("Please Select an Expert Option"))
            return HttpResponseRedirect(reverse("createFCMpage"))

        # Validate player usernames
        usernames = [u for u in (request.POST.get(f"player{i}") for i in range(2, 7)) if u]
        if "trainingGame" not in request.POST:
            existing_users = set(
                User.objects.filter(username__in=usernames).values_list(
                    "username", flat=True
                )
            )
            for username in usernames:
                if username not in existing_users:
                    messages.error(
                        request, gettext(f"Error: {username} does not exist")
                    )
                    return HttpResponseRedirect(reverse("createFCMpage"))
                if username == request.user.username:
                    messages.error(request, gettext("Error: You cannot add yourself"))
                    return HttpResponseRedirect(reverse("createFCMpage"))

        # Set game name and description
        game_name = (
            f"[{request.POST['scenario']}] {request.POST['gameName']}"
            if "scenario" in request.POST
            else request.POST["gameName"]
        )
        game_description = request.POST["gameDescription"]

        # Determine max players
        if "playerNumber" in request.POST:
            max_players = int(request.POST["playerNumber"])
        else:
            tiles = request.POST["mapData"].split(",")
            max_players = {18: 2, 24: 3, 32: 4, 40: 5, 48: 6}.get(len(tiles), 2)

        cap3_choices = [choice for choice in request.POST.getlist("fcmCap3") if choice]
        if cap3_choices:
            if not cap3_available():
                messages.error(request, gettext("Deep-Fry Bot is currently unavailable."))
                return HttpResponseRedirect(reverse("createFCMpage"))
            max_bots = min(len(rf.FCM_CAP3_USERNAMES), max_players - 1)
            valid_seats = {str(s) for s in range(1, max_players + 1)}
            if (
                max_players not in range(2, 7) or not 1 <= len(cap3_choices) <= max_bots
                or len(set(cap3_choices)) != len(cap3_choices)
                or set(cap3_choices) - valid_seats
                or "fcmAI" in request.POST
                or not set(rf.FCM_CAP3_USERNAMES).isdisjoint(usernames)
                or any(request.POST.get(f"player{i}") for i in range(max_players + 1 - len(cap3_choices), 7))
            ):
                messages.error(request, gettext("Choose Deep-Fry Bot seats leaving room for at least one human player."))
                return HttpResponseRedirect(reverse("createFCMpage"))
            cap3_seats = {int(choice) - 1 for choice in cap3_choices}

        player_Order_Seed = randint(0, max_players - 1)
        starting_options = (
            [rfFCM.SO_STRICT_PAYDAY_FRIDGE, rf.SO_TRAINING_GAME]
            if deep_fry_vs_ai
            else buildFCMstartingOptions(request.POST)
        )
        if cap3_seats:
            starting_options = list(dict.fromkeys([*starting_options, rfFCM.SO_STRICT_PAYDAY_FRIDGE, rfFCM.SO_CAP3_AI]))
            if not cap3_options_supported(starting_options):
                messages.error(request, gettext("Deep-Fry Bot is unavailable with China Expansion or fan-made modules."))
                return HttpResponseRedirect(reverse("createFCMpage"))
            policy = request.POST.get("fcmCap3Policy", "obg")
            # The net was trained on 2-5 players only.
            if policy == "net" and net_available() and max_players <= 5:
                starting_options.append(rfFCM.SO_CAP3_NET)
            elif policy != "obg":
                messages.error(request, gettext("Choose a valid FCM AI policy."))
                return HttpResponseRedirect(reverse("createFCMpage"))
            if deep_fry_vs_ai:
                starting_options.append(rfFCM.SO_DEEPFRY_VS_AI)
            stats_excluded_game = True
        # Exclude stats if Chinese expansion / custom modules are always
        # enabled (picked individually, not via the random pool). Random-pool
        # Chinese modules are decided in FCMpresenter.startGame after the roll.
        if any(x in starting_options for x in STATS_EXCLUDED_OPTIONS):
            stats_excluded_game = True
        game_pace = request.POST["pace"]
        creator = request.user
        host = request.user
        kickout_duration = request.POST.get("kickoutDuration", rf.KICKOUT_1_DAY)
        notificationSuppression = "0" * max_players

        # Handle map data
        if request.POST["mapData"]:
            try:
                tiles_list = json.loads(request.POST["mapData"])
            except json.JSONDecodeError:
                tiles_list = [int(tile) for tile in request.POST["mapData"].split(",")]
            starting_map = json.dumps(tiles_list, separators=(",", ":"))

        # Set game status and consents
        game_status = "PRIVATE" if "privateGame" in request.POST else "AVAILABLE"
        all_players.append(request.user)

        if "fcmAI" in request.POST:
            game_status = "ACTIVE"
            all_players.append(User.objects.get(username="FcmAI"))
            stats_excluded_game = True
        elif "trainingGame" in request.POST:
            game_status = "ACTIVE"
            shadow_names = ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4", "SHADOW_5"]
            shadow_display = []
            for i in range(1, max_players - len(cap3_seats)):
                all_players.append(User.objects.get(username=shadow_names[i - 1]))
                display_name = request.POST.get(f"player{i + 1}", shadow_names[i - 1])
                shadow_display.append(display_name)
            shadowNameNotes = json.dumps(shadow_display, separators=(",", ":"))
            if deep_fry_vs_ai:
                shadowNameNotes = ""
            stats_excluded_game = True
        elif "learningGame" in request.POST:
            stats_excluded_game = True
        else:
            invited_players = [
                get_object_or_404(User, username=username) for username in usernames
            ]
            if invited_players:
                usernames_to_notify = usernames
                if "privateGame" not in request.POST:
                    game_status = "WAITING"
        if cap3_seats and len(cap3_seats) + len(all_players) == max_players:
            game_status = "ACTIVE"

    # Database operations
    with transaction.atomic():
        new_game = Game(
            gameCode="FCM",
            gameName=game_name,
            gameDescription=game_description,
            creator=creator,
            host=host,
            gamePace=game_pace,
            turn=0,
            phase=0,
            created=created,
            latestUpdate=created,
            playerOrderSeed=player_Order_Seed,
            startingOptions=json.dumps(starting_options, separators=(",", ":")),
            maxPlayers=max_players,
            gameStatus=game_status,
            kickoutDuration=kickout_duration,
            zoomLevels="200" * max_players,
            startingMap=starting_map,
            statsExcludedGame=stats_excluded_game,
            FCMnotificationSuppression=notificationSuppression,
        )
        new_game.save()

        if is_main_tournament:
            new_game.relatedMainTournament = tournamentObj
        elif is_mini_tournament:
            new_game.relatedMiniTournament = tournamentObj

        # Add players as GamePlayer instances
        open_seats = [seat for seat in range(max_players) if seat not in cap3_seats]
        for idx, player in enumerate(all_players):
            GamePlayer.objects.create(
                game=new_game,
                player=player,
                seat_order=open_seats[idx] if cap3_seats else idx,
                notes=shadowNameNotes if player == request.user else "",
            )
        for seat, username in zip(sorted(cap3_seats), rf.FCM_CAP3_USERNAMES):
            player, _ = User.objects.get_or_create(username=username, defaults={"is_active": False})
            GamePlayer.objects.create(game=new_game, player=player, seat_order=seat, is_ai=True)

        for player in invited_players:
            new_game.invitedPlayers.add(player)

        if game_status == "ACTIVE":
            new_game.save()
            presenter = cast("FCMpresenter", new_game.presenter())
            presenter.startGame(request)

        new_game.save()

            # Notifications and redirects
    if is_tournament or is_main_tournament or is_mini_tournament:
        return new_game.id

    # Now handle normal games
    if usernames_to_notify:
        presenter = cast("FCMpresenter", new_game.presenter())
        presenter.sendInviteNotifications(
            usernames_to_notify,
            new_game.presenter().getGameName(),
            max_players,
            "FCM",
        )



    if deep_fry_vs_ai:
        messages.success(request, gettext("Your Deep-Fry vs AI game has been started"))
        return HttpResponseRedirect(
            reverse("indexListType", kwargs={"listType": "current"})
        )
    if "trainingGame" in request.POST:
        messages.success(request, gettext("Your Practice game has been started"))
        return HttpResponseRedirect(
            reverse("indexListType", kwargs={"listType": "current"})
        )
    elif "fcmAI" in request.POST or (cap3_seats and game_status == "ACTIVE"):
        messages.success(request, gettext("Your AI game has been started"))
        return HttpResponseRedirect(
            reverse("indexListType", kwargs={"listType": "current"})
        )
    else:
        messages.success(
            request, SF_getGameCreationJsonReturn("FCM", new_game.id)
        )
        return HttpResponseRedirect(
            reverse("indexListType", kwargs={"listType": "waiting"})
        )
