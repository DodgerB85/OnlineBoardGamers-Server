import json
import random

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import HttpResponseRedirect, JsonResponse
from django.urls import reverse
from django.utils.translation import gettext

from Lobby.models import Game, GamePlayer
from Lobby.sharedFunctions.sharedFunctions import (
    SF_setupTrainingGameShadows,
    SF_validatePlayers,
)
from Lobby.sharedFunctions.sharedRefs import SR_getTimeNow

from . import gameplay


def _parse_map_data(post):
    raw = (post.get("mapData") or "").strip()
    if not raw:
        return None
    try:
        tiles = json.loads(raw)
    except ValueError:
        return False
    if not isinstance(tiles, list) or not tiles or not all(isinstance(v, int) for v in tiles):
        return False
    if len(tiles) not in (8, 12, 14, 18):
        return False
    return tiles


def _parse_advanced_options(post):
    raw = (post.get("advancedOptions") or "").strip()
    if not raw:
        return []
    try:
        options = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(options, list):
        return None
    return options


@login_required()
def create_tgt_game(request):
    """Create a TGT game directly and redirect to its page. No lobby/notifications."""
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    try:
        max_players = int(request.POST.get("playerNumber", "2"))
    except ValueError:
        max_players = 0
    if not 2 <= max_players <= 5:
        messages.error(request, gettext("This game is for 2 to 5 players"))
        return HttpResponseRedirect(reverse("TGT:createTGTpage"))

    custom_map = _parse_map_data(request.POST)
    if custom_map is False:
        messages.error(request, gettext("Invalid custom map data"))
        return HttpResponseRedirect(reverse("TGT:createTGTpage"))
    advanced_options = _parse_advanced_options(request.POST)
    if advanced_options is None:
        messages.error(request, gettext("Invalid advanced setup options JSON"))
        return HttpResponseRedirect(reverse("TGT:createTGTpage"))

    starting_options = []
    schism_mode = (request.POST.get("schismMode") or "").strip()
    if schism_mode in ("7", "8", "9"):
        starting_options.append(int(schism_mode))
    starting_options.extend(advanced_options)

    is_practice = "practice" in request.POST
    fill_with_ai = "fillWithAi" in request.POST
    created_time = SR_getTimeNow()
    stats_exclude = is_practice or bool(advanced_options) or schism_mode in ("7", "8", "9")
    shadow_name_notes = ""

    if is_practice:
        shadow_users, shadow_name_notes = SF_setupTrainingGameShadows(request, max_players)
        all_players = [request.user, *shadow_users]
        starting_options.append(gameplay.SO_TRAINING_GAME)
        game_status = "ACTIVE"
    else:
        usernames = [request.POST.get(f"player{seat}", "").strip() for seat in range(2, max_players + 1)]
        nonempty = [u for u in usernames if u]
        if not nonempty and not fill_with_ai:
            messages.error(request, gettext("All seats must be filled with player usernames (or use practice mode / fill with AI)."))
            return HttpResponseRedirect(reverse("TGT:createTGTpage"))
        if not fill_with_ai and any(not u for u in usernames):
            messages.error(request, gettext("All seats must be filled with player usernames (or use practice mode / fill with AI)."))
            return HttpResponseRedirect(reverse("TGT:createTGTpage"))
        invited_users = SF_validatePlayers(request, nonempty, max_players, allow_creator=False)
        if invited_users is None:
            return HttpResponseRedirect(reverse("TGT:createTGTpage"))
        if len(invited_users) != len(nonempty):
            messages.error(request, gettext("Duplicate players are not allowed."))
            return HttpResponseRedirect(reverse("TGT:createTGTpage"))
        by_name = {u.username: u for u in invited_users}
        all_players = [request.user]
        for username in usernames:
            if username:
                all_players.append(by_name[username])
            elif fill_with_ai:
                all_players.append(None)
            else:
                messages.error(request, gettext("All seats must be filled."))
                return HttpResponseRedirect(reverse("TGT:createTGTpage"))
        game_status = "ACTIVE"

    with transaction.atomic():
        new_game = Game(
            gameCode="TGT",
            gameName=request.POST.get("gameName", "").strip() or f"{request.user.username}'s TGT Game",
            gameDescription=request.POST.get("gameDescription", "").strip(),
            creator=request.user,
            host=request.user,
            gamePace=int(request.POST.get("pace", 30)),
            turn=0,
            phase=0,
            created=created_time,
            latestUpdate=created_time,
            maxPlayers=max_players,
            gameStatus=game_status,
            kickoutDuration=int(request.POST.get("kickoutDuration", 200)),
            zoomLevels=json.dumps([240] * max_players),
            statsExcludedGame=stats_exclude,
            startingOptions=json.dumps(starting_options),
            startingMap=json.dumps(custom_map) if custom_map else "",
            playerOrderSeed=random.randint(1000, 32767),
        )
        new_game.save()
        # Match TGZ: random seat order from the saved seed so the starting
        # player is not always the game creator.
        seat_players = list(all_players)
        random.Random(new_game.playerOrderSeed).shuffle(seat_players)
        for idx, player in enumerate(seat_players):
            GamePlayer.objects.create(
                game=new_game,
                player=player,
                is_ai=player is None,
                seat_order=idx,
                is_current=False,
                notes=shadow_name_notes if player == request.user else "",
            )
        gameplay.ensure_state(new_game)
        # Mark the current engine actor
        from TGT import rules_engine

        result = rules_engine.run(new_game.gameData, -1)
        gameplay.sync_game_from_view(new_game, result["view"])
        new_game.save()

    return HttpResponseRedirect(reverse("TGT:showTGTgame", args=[new_game.id]))
