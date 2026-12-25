import hashlib
import json
import time

from decouple import config
from django.contrib.staticfiles import finders
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.templatetags.static import static
from django.urls import reverse
from django.utils.translation import gettext
from django.views.decorators.cache import never_cache

from Lobby.gameViewHelpers import process_game_with_mutex, shared_bug_entry
from Lobby.models import Game
from Lobby.sharedFunctions.permissions import is_super_user

from . import gameplay, rules_engine

MAX_BATCH = 512


@login_required
def createTGTpage(request):
    return render(request, "TGT/createTGT.html", {})


@login_required
def createTGTgame(request):
    from .common import create_tgt_game

    return create_tgt_game(request)


def _settings_debug():
    return config("TGT_USE_SOURCE_CODE", default=False, cast=bool)


def _ai_weights_path(players):
    per_count = f"TGT/ai/tgt_weights_{players}p.bin"
    return per_count if finders.find(per_count) else None


def _ai_weights_version(path):
    found = finders.find(path)
    if not found:
        return None
    try:
        with open(found, "rb") as handle:
            return hashlib.sha256(handle.read()).hexdigest()[:12]
    except OSError:
        return None


def _ai_weights_info(players):
    path = _ai_weights_path(players)
    if not path:
        return {}
    version = _ai_weights_version(path)
    url = static(path)
    info = {"weightsFile": path.rsplit("/", 1)[-1]}
    if version:
        info["weightsVersion"] = version
        url = f"{url}?v={version}"
    info["weights"] = url
    return info


@login_required
@never_cache
def showTGTgame(request, game_id):
    try:
        game = Game.objects.get(id=game_id, gameCode="TGT")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None
    if game.gameStatus not in ("ACTIVE", "FINISHED"):
        raise Http404(gettext("Game does not exist"))

    gameplay.ensure_state(game)
    position = gameplay.position_data(game, request.user)
    ai_error = gettext("The browser could not play the AI move. Reload the page to try again.")
    ai_policy = {
        "glue": static("TGT/ai/tgt_policy.mjs"),
        "wasm": static("TGT/ai/tgt_policy_bg.wasm"),
        "sims": gameplay.AI_SIMS,
        "timeMs": gameplay.AI_TIME_MS,
    }
    weights_info = _ai_weights_info(game.maxPlayers)
    if weights_info:
        ai_policy.update(weights_info)
        ai_policy["alpha"] = gameplay.AI_ALPHA
    init_data = {
        "gameID": game.id,
        "gameName": game.gameName or f"TGT Game {game.id}",
        "gameData": "",
        "position": position,
        "latestUpdate": position["latestUpdate"],
        "rulesVersion": rules_engine.RULES_VERSION,
        "pov": position["pov"],
        "name": request.user.username,
        "playerNames": position["playerNames"],
        "isPractice": position["isPractice"],
        "settingsDebug": _settings_debug(),
        "gameCreationTimestamp": game.created,
        "aiSeats": sorted(gameplay.ai_seats(game)),
        "canPlayAi": gameplay.can_play_ai(game, request.user),
        "aiError": ai_error,
        "aiPolicy": ai_policy,
        "urls": {
            "show": reverse("TGT:showTGTgame", args=[game.id]),
            "turn": reverse("TGT:processTGTturn"),
            "poll": reverse("TGT:TGTdata", args=[3]),
            "position": reverse("TGT:TGTdata", args=[1]),
            "aiPosition": reverse("TGT:TGTdata", args=[4]),
            "replay": reverse("TGT:TGTreplayData"),
        },
        "locale": getattr(request, "LANGUAGE_CODE", "en-gb") or "en-gb",
        "nextURL": reverse("TGT:createTGTpage"),
        "myZoomLevel": 240,
        "preferredTGZoptions": [-1, 0, 0],
        "yourTurnAudioType": 0,
        "startingOptions": gameplay.starting_options(game),
        "startingMap": None,
        "deleteVotesData": {},
        "statsExcludeVotesData": {},
        "kickoutVotesData": {},
        "kickoutVoteThreshold": 1,
        "finishedGame": position["finishedGame"],
        "secondsToNextKickout": 0,
        "kickoutRequired": 0,
        "notes": "",
        "chatData": "",
        "experiencedPlayer": True,
    }
    return render(request, "TGT/showTGTgame.html", {"init_data": init_data})


@login_required()
def bugEntry(request):
    return shared_bug_entry(request, "TGT")


@login_required
@never_cache
def processTGTturn(request):
    return process_game_with_mutex(request, _processTGTturn, mutex_prefix="processTGT_")


def _processTGTturn(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)
    try:
        jsonData = json.loads(request.body)
    except ValueError:
        return JsonResponse({"error": gettext("Invalid request.")}, status=400)
    action = jsonData.get("action")
    if action not in ("preview", "move", "aiMove"):
        return JsonResponse({"error": gettext("Invalid action.")}, status=400)
    try:
        game = Game.objects.get(id=jsonData.get("gameID"), gameCode="TGT")
    except (Game.DoesNotExist, ValueError, TypeError):
        raise Http404(gettext("Game does not exist")) from None
    if game.gameStatus not in ("ACTIVE", "FINISHED"):
        raise Http404(gettext("Game does not exist"))

    gameplay.ensure_state(game)
    ai_move = action == "aiMove"
    move = jsonData.get("move")
    actions = [move] if ai_move else jsonData.get("actions")
    action_id = jsonData.get("actionID")
    if (
        not isinstance(actions, list)
        or not 1 <= len(actions) <= MAX_BATCH
        or not all(isinstance(a, dict) for a in actions)
        or (ai_move and len(actions) != 1)
        or not isinstance(action_id, str)
        or not 1 <= len(action_id) <= 64
    ):
        return JsonResponse({"error": gettext("Invalid move.")}, status=400)

    preview = action == "preview"
    try:
        saved = json.loads(game.gameData)
    except ValueError:
        return JsonResponse({"error": gettext("The saved position is damaged.")}, status=500)

    if ai_move:
        if not gameplay.can_play_ai(game, request.user):
            return JsonResponse({"error": gettext("You cannot run the AI in this game.")}, status=403)
        try:
            actor = rules_engine.run(game.gameData, -1).get("actor")
        except rules_engine.EngineError:
            return JsonResponse({"error": gettext("The saved position is damaged.")}, status=500)
        if actor is None or actor not in gameplay.ai_seats(game):
            return JsonResponse(
                {"error": gettext("This seat is played by a human.")}, status=403
            )
        seat = actor
    else:
        selected_seat = jsonData.get("seat")
        # super users act as the seat they are viewing
        if is_super_user(request.user) and isinstance(selected_seat, int) and not isinstance(selected_seat, bool):
            gp = game.players.filter(seat_order=selected_seat, is_missing=False, is_kicked=False).first()
            seat = gp.seat_order if gp else None
        else:
            seat = gameplay.acting_seat(game, request.user)
        if seat is None:
            return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    version = str(jsonData.get("latestUpdate"))
    receipt = [request.user.id, seat, action_id, version, actions]
    if not preview and saved.get("receipt") == receipt:
        return JsonResponse(gameplay.position_data(game, request.user, jsonData.get("seat")))

    if version != str(game.latestUpdate):
        return JsonResponse({"syncError": True})
    if game.gameStatus != "ACTIVE":
        return JsonResponse({"error": gettext("The game is not active.")}, status=403)
    if jsonData.get("rulesVersion") != rules_engine.RULES_VERSION:
        return JsonResponse(
            {"error": gettext("This game needs a reload."), "reload": True}, status=409
        )

    try:
        result = rules_engine.batch(game.gameData, actions, seat, preview)
    except rules_engine.EngineError as error:
        message = str(error)
        if message == "notYourTurn":
            return JsonResponse({"error": gettext("It is not your turn.")}, status=403)
        if message == "batchBoundary":
            return JsonResponse({"error": gettext("Invalid move.")}, status=400)
        return JsonResponse({"error": gettext("That move is not legal."), "reload": True}, status=400)

    if preview:
        return JsonResponse(
            {
                "preview": True,
                "view": result["view"],
                "actor": result.get("actor"),
                "over": result.get("over", False),
                "winner": result.get("winner"),
                "handoff": result.get("handoff", False),
                "latestUpdate": game.latestUpdate,
            }
        )

    new_saved = dict(saved)
    new_saved["log"] = [*saved.get("log", []), *actions]
    new_saved["receipt"] = receipt
    view = result["view"]
    new_saved_json = json.dumps(new_saved, separators=(",", ":"))

    with transaction.atomic():
        game.gameData = new_saved_json
        gameplay.sync_game_from_view(game, view)
        old_ver = game.latestUpdate
        new_ver = (int(old_ver) % 1000) + 1
        game.latestUpdate = str((int(time.time()) * 1000) + new_ver)
        game.save()
    return JsonResponse(gameplay.position_data(game, request.user, jsonData.get("seat")))


@login_required
@never_cache
def TGTdata(request, dataType=1):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)
    try:
        jsonData = json.loads(request.body)
        game = Game.objects.get(id=jsonData.get("gameID"), gameCode="TGT")
    except (ValueError, Game.DoesNotExist):
        raise Http404(gettext("Game does not exist")) from None
    if game.gameStatus not in ("ACTIVE", "FINISHED"):
        raise Http404(gettext("Game does not exist"))
    gameplay.ensure_state(game)

    if dataType == 3:
        latest = str(jsonData.get("latestUpdate")) == str(game.latestUpdate)
        if latest:
            return JsonResponse(
                {
                    "latest": True,
                    "latestUpdate": game.latestUpdate,
                    "rulesVersion": rules_engine.RULES_VERSION,
                }
            )
        return JsonResponse({"latest": False, **gameplay.position_data(game, request.user, jsonData.get("seat"))})
    if dataType == 1:
        return JsonResponse(gameplay.position_data(game, request.user, jsonData.get("seat")))
    if dataType == 4:
        if not gameplay.can_play_ai(game, request.user):
            return JsonResponse({"error": gettext("You cannot run the AI in this game.")}, status=403)
        if str(jsonData.get("latestUpdate")) != str(game.latestUpdate):
            return JsonResponse({"syncError": True})
        actor = rules_engine.run(game.gameData, -1).get("actor")
        # Sent as raw JSON text so 64-bit seeds survive JavaScript's number parsing.
        return JsonResponse(
            {
                "latestUpdate": game.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                "actor": actor,
                "state": game.gameData,
            }
        )
    return JsonResponse({"error": "Unknown data type"}, status=400)


@login_required
@never_cache
def TGTreplayData(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)
    try:
        jsonData = json.loads(request.body)
        game = Game.objects.get(id=jsonData.get("gameID"), gameCode="TGT")
    except (ValueError, Game.DoesNotExist):
        raise Http404(gettext("Game does not exist")) from None
    if game.gameStatus not in ("ACTIVE", "FINISHED"):
        raise Http404(gettext("Game does not exist"))
    gameplay.ensure_state(game)
    try:
        data = rules_engine.replay(game.gameData, -1)
    except rules_engine.EngineError:
        return JsonResponse(
            {"error": gettext("Replay is not available for this game.")}, status=400
        )
    data["rulesVersion"] = rules_engine.RULES_VERSION
    return JsonResponse(data)


def index(request):
    return HttpResponseRedirect(reverse("TGT:createTGTpage"))
