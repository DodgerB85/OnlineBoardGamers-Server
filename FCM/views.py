import base64
import gzip
import json
import logging
import time
import zlib
from collections import Counter
from typing import TYPE_CHECKING, cast
from urllib.parse import urlparse

from decouple import config
from django.contrib.auth.decorators import login_required
from django.core.paginator import EmptyPage, PageNotAnInteger, Paginator
from django.db import transaction
from django.http import Http404, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext  # , get_language
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

import Lobby.sharedFunctions.constants as rf
from Lobby.gameViewHelpers import (
    build_show_game_data,
    process_game_with_mutex,
    shared_bug_entry,
    shared_cast_vote,
    shared_save_notes,
)
from Lobby.models import Game, GamePlayer, Profile, User
from Lobby.sharedFunctions.permissions import is_game_admin, is_site_admin, is_super_user, resolve_kickout_voter
from Lobby.sharedFunctions.rateLimit import is_rate_limited
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from Lobby.sharedFunctions.sharedFunctions import (
    SF_fastSerializeGame,
    SF_updateFlexiTime,
)
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)
from Lobby.sharedFunctions.sharedRefs import SR_getFCMstartingOptionsHTML

from . import FCMconstants as rfFCM
from .cap3 import cap3_options_supported, is_cap3_simultaneous, pending_cap3_username
from .common import create_fcm_game

if TYPE_CHECKING:
    from Lobby.presenters import FCMpresenter

USE_NEW_CODE = False

logger = logging.getLogger(__name__)

# This wrapper is a bit pointless.
# BUT it does handily keep the loggin in one wrapper!
# So this could easily be changed back to webhooks, or all sent to a different log, etc.
def log_expected_sync_reject(message):
    logger.warning(message)


def _syncErrorResponse(label, request, currentGame, presenter, jsonData):
    turn = jsonData.get("turn", "N/A")
    phase = jsonData.get("phase", "N/A")
    message = (
        f"SYNC ERROR IN: {label} {currentGame.id} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} "
        f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
        f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
    )
    log_expected_sync_reject(message)
    return JsonResponse({"syncError": True}, safe=False)


def _canActInGame(request, currentGame):
    # Kicked players stay included: they can still chat and resign
    return is_game_admin(request.user) or is_super_user(request.user) or currentGame.players.filter(player=request.user).exists()


def _resolvePassKickoutTarget(request, currentGame, presenter, jsonData):
    """Validate a normal player's "keep the timed-out player in the game" skip.

    The client sends passKickoutFor (a username) so the default move lands under
    the player who actually timed out instead of the player who clicked the
    button. Returns (target, reject): target == "" means no pass-kickout was
    requested; reject means the request must be refused with syncError. The
    superuser BKSN path never comes through here.
    """
    target = jsonData.get("passKickoutFor", "")
    seat = jsonData.get("passKickoutSeat")
    if isinstance(seat, int):
        target_gp = currentGame.players.filter(seat_order=seat).select_related("player").first()
        target = target_gp.player.username if target_gp and target_gp.player else ""
    if not target or target == request.user.username:
        return "", False
    is_participant = currentGame.players.filter(player__username=request.user.username).exists()
    current_players = presenter.getArrayOfIsCurrentPlayers()
    # target must be THE timed-out player: kickoutRequired() judges the timeout
    # (and the flexi lookup) against getArrayOfIsCurrentPlayers()[0]
    if not is_participant or not current_players or target != current_players[0] or presenter.kickoutRequired() != 2:
        return "", True
    return target, False


def _resolve_kickout_user(presenter, jsonData):
    """Prefer the seat index from the client; fall back to the legacy username."""
    user = presenter.resolveKickoutUser(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
    if user is None:
        raise Http404(gettext("Player not found"))
    return user


# Permanent roster cards lost by accident. Temporary workers and the union
# organiser are deliberately excluded: they move on by rule during the round.
FCM_EPHEMERAL_EMPLOYEES = {56, 58}  # TEMPORARY_WORKER, UNION_ORGANIZER
FCM_CFO = 4  # fired by rule when a player reaches $100 at dinner


def _fcm_bailout_next_player(game_data, starting_options):
    """Read the existing optional wire slot; gift turns outrank phase presets."""
    if rfFCM.SO_SECOND_BAILOUT not in starting_options or not game_data:
        return None
    try:
        data = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(game_data))).decode("utf-8"))
        if not isinstance(data, list):
            return None
        tile_slot = rfFCM.SO_LOBBYISTS in starting_options or rfFCM.SO_SENIOR_BUSINESS_DEVELOPER in starting_options
        players = data[int(tile_slot)]
        # The trailing module slots are Labor Market, Stadium, Second Bailout and
        # Media Line. Looking at the last four also survives a later slot.
        for slot in data[-4:]:
            if isinstance(slot, dict):
                if not (slot.get("pending") and "order" in slot and isinstance(slot.get("claims"), dict)):
                    continue
                order, claims = slot["order"], {int(k): v for k, v in slot["claims"].items()}
            elif (
                isinstance(slot, list)
                and len(slot) == 3
                and all(isinstance(x, list) for x in slot)
                and 0 < len(slot[0]) <= len(players)
                and all(isinstance(i, int) and 0 <= i < len(players) for i in slot[0])
                and len(set(slot[0])) == len(slot[0])
                and len(slot[1]) % 2 == 0
                and len(slot[2]) % 2 == 0
                and all(isinstance(i, int) for i in slot[1] + slot[2])
            ):
                order = slot[0]
                claims = dict(zip(slot[2][::2], slot[2][1::2]))
                pool = dict(zip(slot[1][::2], slot[1][1::2]))
                if len(claims) * 2 != len(slot[2]) or len(pool) * 2 != len(slot[1]):
                    continue
                if any(seat not in order for seat in claims) or any(value != -1 and value not in pool for value in claims.values()):
                    continue
            else:
                continue
            for seat in order:
                if seat not in claims:
                    return players[seat][0][0]
    except (ValueError, TypeError, IndexError, KeyError, zlib.error):
        return None
    return None


def _fcm_roster_cards(game_data, starting_options):
    """Name -> permanent employee cards owned (structure + beach + marketers)."""
    try:
        data = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(game_data))).decode("utf-8"))
    except (ValueError, TypeError, zlib.error):
        return None
    if not isinstance(data, list):
        return None

    # The lobbyists module adds its map tiles at slot 0; players follow it. The
    # SBD module writes the same slot for its tile-reward milestone.
    tile_slot = rfFCM.SO_LOBBYISTS in starting_options or rfFCM.SO_SENIOR_BUSINESS_DEVELOPER in starting_options
    players = data[1] if tile_slot else data[0]
    if not (isinstance(players, list) and players and isinstance(players[0], list) and players[0] and isinstance(players[0][0], list)):
        players = data[0]
    if not isinstance(players, list):
        return None

    night_shift = rfFCM.SO_NIGHT_SHIFT in starting_options
    rosters = {}
    for row in players:
        if not isinstance(row, list) or not row or not isinstance(row[0], list):
            return None
        name = row[0][0]
        employees = row[4] if len(row) > 4 else []
        beach = row[5] if len(row) > 5 else []
        marketers = row[7] if len(row) > 7 else []
        if not (isinstance(employees, list) and isinstance(beach, list) and isinstance(marketers, list)):
            return None
        cards = [employee for employee in employees + beach if employee != -1 and employee not in FCM_EPHEMERAL_EMPLOYEES]
        # Marketers are exported flat as [card, campaign] pairs, with an extra
        # night-shift flag after a Marketing Trainee.
        i = 0
        while i < len(marketers):
            if marketers[i] not in FCM_EPHEMERAL_EMPLOYEES:
                cards.append(marketers[i])
            i += 3 if night_shift and marketers[i] == 13 else 2
        rosters[name] = cards
    return rosters


def _fcm_employee_losses(currentGame, new_game_data, starting_options):
    old_rosters = _fcm_roster_cards(currentGame.gameData, starting_options)
    new_rosters = _fcm_roster_cards(new_game_data, starting_options)
    if old_rosters is None or new_rosters is None:
        return []
    # Count, not card identity: training replaces one card with another, which
    # is a legitimate working-day change even though the old card disappears.
    losses = []
    for name in old_rosters:
        if name not in new_rosters:
            continue
        old_total = len(old_rosters[name])
        new_total = len(new_rosters[name])
        if new_total < old_total:
            losses.append((name, old_total, new_total))
    # Only the Labor Market Headhunter may move a card between players. Outside
    # that module any per-player fall is a loss, even if someone else gained.
    if losses and rfFCM.SO_LABOR_MARKET in starting_options and sum(len(cards) for cards in new_rosters.values()) >= sum(len(cards) for cards in old_rosters.values()):
        return []
    return losses


def _fcm_only_cfo_fired(losses, currentGame, new_game_data, starting_options, new_phase):
    """The $100 milestone fires the CFO at the end of the working day."""
    if new_phase != rfFCM.PHASE_PIZZA_BOMB or not losses:
        return False
    old_rosters = _fcm_roster_cards(currentGame.gameData, starting_options)
    new_rosters = _fcm_roster_cards(new_game_data, starting_options)
    if old_rosters is None or new_rosters is None:
        return False
    for name, old_total, new_total in losses:
        missing = Counter(old_rosters[name]) - Counter(new_rosters[name])
        if set(missing) != {FCM_CFO} or missing[FCM_CFO] != old_total - new_total:
            return False
    return True


def _fcm_block_employee_loss(request, currentGame, presenter, new_game_data, new_phase=None, status=None, allow_loss=False):
    """Return a syncError response if this full-game save would lose staff."""
    if allow_loss or not currentGame.gameData or not new_game_data:
        return None
    starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    if (
        status == "FINISHED"
        or currentGame.phase == rfFCM.PHASE_PAYDAY
        or new_phase == rfFCM.PHASE_PAYDAY
        # Mid-working-day saves include normal training/hiring edits. The
        # dangerous transition INTO the working day (turn order -> 5) stays
        # guarded; only 5 -> 5 is exempt.
        or (currentGame.phase == rfFCM.PHASE_WORKING_DAY and new_phase == rfFCM.PHASE_WORKING_DAY)
        or rfFCM.SO_SANDBOX_MODE in starting_options
        or rf.SO_TRAINING_GAME in starting_options
    ):
        return None

    losses = _fcm_employee_losses(currentGame, new_game_data, starting_options)
    if not losses or _fcm_only_cfo_fired(losses, currentGame, new_game_data, starting_options, new_phase):
        return None

    loss_text = ", ".join(f"{name}: {old}->{new}" for name, old, new in losses)
    SN_sendAdminErrorMessage(
        f"BLOCKED SAVE - EMPLOYEE LOSS - gameID: {currentGame.id} - User: {request.user.username} "
        f"- phase: {new_phase} - DB phase: {currentGame.phase} - losses: {loss_text}"
    )
    if currentGame.phase == rfFCM.PHASE_RESTRUCTURING:
        # Let everyone redo the structure rather than leave the game stuck on
        # a move we just refused.
        presenter.clearAllMoveDataV2()
        missing_players = set(currentGame.players.filter(is_missing=True).values_list("player__username", flat=True))
        current_players = [
            gp.player.username
            for gp in currentGame.players.all().select_related("player")
            if gp.player and gp.player.username not in missing_players
        ]
        presenter.setCurrentPlayersFromArrInTurnOrder(current_players)
        currentGame.save()
    return JsonResponse({"syncError": True, "employeeLoss": True}, safe=False)


def index(request):
    return HttpResponse('Hello! Psssssssssssst...... Start a Practice Game of FCM and click on "Connected" in the top right 5 times!', headers={"X-Robots-Tag": "noindex"})


def FCMhelp(request):
    return render(request, "FCM/FCMhelp.html")


def FCMrulingsHelp(request):
    return render(request, "FCM/FCMrulingsHelp.html")


def FCMchinaHelp(request):
    return render(request, "FCM/FCMchinaHelp.html")


# Interactive tutorial. Deliberately does NOT touch the DB: the game is built
# entirely in the browser by the Vue app, so nothing here is ever persisted and
# the game never appears in the lobby. Login is not required.
#   SO_STRICT_PAYDAY_FRIDGE (101) + SO_TRAINING_GAME (102) makes it hotseat and
#   resolves Payday/Clean-up client-side, the same combo real Practice games use.
TUTORIAL_STARTING_MAP = [11, 0, 18, 0, 8, 0, 1, 0, 6, 0, 0, 3, 9, 2, 4, 0, 10, 2]
TUTORIAL_STARTING_OPTIONS = [
    rfFCM.SO_STRICT_PAYDAY_FRIDGE,
    rf.SO_TRAINING_GAME,
]


def tutorial(request):
    return render(
        request,
        "FCM/showFCMgameTutorial.html",
        {
            "tutorial": True,
            "tutorName": "FcmTutor",
            "playerName": request.user.username if request.user.is_authenticated else "You",
            "startingMap": TUTORIAL_STARTING_MAP,
            "startingOptions": TUTORIAL_STARTING_OPTIONS,
            "settingsDebug": config("FCM_USE_SOURCE_CODE", default=False, cast=bool),
        },
    )


def coffeeHelp(request):
    return render(request, "FCM/coffeeHelp.html")


def fanExpansionsHelp(request):
    return render(request, "FCM/fanExpansionsHelp.html")


@login_required
def FCMstats(request):
    with open("./FCM/FCMstats/FCM_stats.json") as f:
        data = json.load(f)

    return render(
        request,
        "FCM/FCMstats.html",
        {
            "basicData": data["basicData"],
            "modulesUsed": data["modulesUsed"],
            "rg_t_m_stats": data["rg_t_m_stats"],
        },
    )


@login_required
def FCMstatGames(request):
    # Post is required
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    # Get the game ids
    gameIDs = json.loads(request.POST["game_ids"])

    gameIDs.reverse()

    # Pagination settings
    page = request.POST.get("page", 1)  # Get the current page number from the request
    items_per_page = 20  # Number of games to display per page

    # Get the total count of games BEFORE slicing gameIDs
    total_games_count = len(gameIDs)

    # Slice gameIDs for the current page
    paginator = Paginator(gameIDs, items_per_page)  # Initialize the paginator here
    try:
        gameIDs_page = paginator.page(page).object_list  # Get the gameIDs for the current page
    except PageNotAnInteger:
        # If page is not an integer, deliver first page.
        gameIDs_page = Paginator(gameIDs, items_per_page).page(1).object_list
        page = 1
    except EmptyPage:
        # If page is out of range (e.g. 9999), deliver last page of results.
        gameIDs_page = Paginator(gameIDs, items_per_page).page(Paginator(gameIDs, items_per_page).num_pages).object_list
        page = Paginator(gameIDs, items_per_page).num_pages

    # Filter the games for the current page ONLY
    # Try to find games by id first, then fall back to original_id for old game references
    finishedGames = (
        Game.objects.filter(id__in=gameIDs_page, gameCode="FCM")
        .order_by("-latestUpdate")
        .select_related("creator__profile", "creator")
        .prefetch_related(
            "players__player",
            "invitedPlayers",
        )
    )
    if not finishedGames.exists():
        finishedGames = (
            Game.objects.filter(original_id__in=gameIDs_page, gameCode="FCM")
            .order_by("-latestUpdate")
            .select_related("creator__profile", "creator")
            .prefetch_related(
                "players__player",
                "invitedPlayers",
            )
        )

    # Serialize ONLY the games for the current page
    finishedGamesListJson = [SF_fastSerializeGame(game, request.user) for game in finishedGames]

    return render(
        request,
        "FCM/FCMstatGames.html",
        {
            "finishedGamesList": finishedGamesListJson,
            "page": int(page),
            "num_pages": paginator.num_pages,
            "total_games_count": total_games_count,  # Pass the total count to the template
            "game_ids_json": request.POST["game_ids"],  # Pass the game_ids back to the
        },
    )


@login_required
@require_POST
def createFCMspinoff(request):
    jsonData = json.loads(request.body)
    if jsonData.get("action") != "copyGame":
        return JsonResponse({"error": "Wrong request."}, status=400)

    currentGame = Game.objects.filter(id=jsonData.get("gameID"), gameCode="FCM").first()
    if currentGame is None:
        raise Http404(gettext("Game does not exist"))
    if not currentGame.players.filter(player=request.user).exists():
        return JsonResponse({"error": "Not a player in this game."}, status=403)
    if not jsonData.get("data"):
        return JsonResponse({"error": "No game data."}, status=400)

    startingOptions = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
    # A practice copy replaces the other seats with hotseat players.
    startingOptions = [
        option for option in startingOptions
        if option not in {rfFCM.SO_CAP3_AI, rfFCM.SO_CAP3_FULL_ROLLOUT, rfFCM.SO_CAP3_NET}
    ]
    # Practice games resolve Payday/Clean-up in the client's turn-ordered path,
    # which is only enabled when SO_STRICT_PAYDAY_FRIDGE is also set.
    if rfFCM.SO_STRICT_PAYDAY_FRIDGE not in startingOptions:
        startingOptions = [rfFCM.SO_STRICT_PAYDAY_FRIDGE, *startingOptions]
    if rf.SO_TRAINING_GAME not in startingOptions:
        startingOptions = [rf.SO_TRAINING_GAME, *startingOptions]
    maxPlayers = currentGame.maxPlayers
    pov = int(jsonData.get("pov", 0))
    if pov < 0 or pov >= maxPlayers:
        pov = 0
    now = int(time.time()) * 1000
    shadowNames = ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4", "SHADOW_5"]

    with transaction.atomic():
        newGame = Game(
            gameCode="FCM",
            gameName="[Copy] - " + (currentGame.gameName or f"Game {currentGame.id}"),
            gameDescription=currentGame.gameDescription,
            creator=request.user,
            host=request.user,
            gamePace=currentGame.gamePace,
            turn=int(jsonData.get("turn", currentGame.turn)),
            phase=int(jsonData.get("phase", currentGame.phase)),
            created=now,
            latestUpdate=str(now),
            playerOrderSeed=currentGame.playerOrderSeed,
            startingOptions=json.dumps(startingOptions, separators=(",", ":")),
            maxPlayers=maxPlayers,
            gameStatus="ACTIVE",
            kickoutDuration=currentGame.kickoutDuration,
            zoomLevels=currentGame.zoomLevels,
            startingMap=currentGame.startingMap,
            gameData=jsonData["data"],
            statsExcludedGame=True,
            FCMnotificationSuppression="0" * maxPlayers,
        )
        newGame.save()

        shadowIndex = 0
        for seat in range(maxPlayers):
            if seat == pov:
                GamePlayer.objects.create(game=newGame, player=request.user, seat_order=seat, is_current=True)
            else:
                GamePlayer.objects.create(
                    game=newGame,
                    player=User.objects.get(username=shadowNames[shadowIndex]),
                    seat_order=seat,
                )
                shadowIndex += 1

        newGame.rewindData = json.dumps([jsonData["data"]])
        newGame.save()

    return JsonResponse({"response": "ok", "newID": newGame.id})


def createFCMgame(request):
    return create_fcm_game(request)


def showFCMgame(request, game_id, spoilerFree=False, replayStep=1):
    result = build_show_game_data(
        request,
        game_id,
        "FCM",
        default_zoom=200,
        settings_debug_key="FCM_USE_SOURCE_CODE",
        clear_chat_notification=False,
    )
    if isinstance(result, HttpResponseRedirect):
        return result

    currentGame = result["game"]
    presenter = cast("FCMpresenter", currentGame.presenter())
    all_players = result["all_players"]
    username = request.user.username

    finishedGame = currentGame.gameStatus == "FINISHED"
    USE_NEW_CODE = int(currentGame.created) > rfFCM.TS_USE_NEW_CODE

    startingOptionsHTML = SR_getFCMstartingOptionsHTML(json.loads(currentGame.startingOptions) if currentGame.startingOptions else [])

    OOBpreference = 0

    if not result["is_authenticated"]:
        returnData = {**result["base_data"]}
        returnData.update(
            {
                "gameID": game_id,
                "showAssistance": "true",
                "latestUpdateLiteral": currentGame.latestUpdate,
                "involvedPlayer": False,
                "myMove": False,
                "startingOptionsHTML": startingOptionsHTML,
                "USE_NEW_CODE": USE_NEW_CODE,
                "finishedGame": finishedGame,
                "startingOptionsLiteral": currentGame.startingOptions if currentGame.startingOptions else [],
                "startingMap": currentGame.startingMap if currentGame.startingMap else [],
                "pov": -99,
                "preferredColour": -1,
                "OOBpreference": OOBpreference,
                "moveData": "",
                "spoilerFree": spoilerFree,
                "replayStep": replayStep,
            }
        )
        return render(request, "FCM/showFCMgame.html", returnData)

    # Logged in - same logic as original showGame but for Vue template
    user_profile = result["user_profile"]
    user_id = request.user.id

    preferredFCMoptions = []
    if user_profile.preferredFCMoptions:
        try:
            preferredFCMoptions = json.loads(user_profile.preferredFCMoptions)
        except (TypeError, ValueError):
            preferredFCMoptions = []
    if not isinstance(preferredFCMoptions, list):
        preferredFCMoptions = []
    preferredFCMoptions = preferredFCMoptions[:3]
    while len(preferredFCMoptions) < 3:
        preferredFCMoptions.append([-1, 0, 0][len(preferredFCMoptions)])
    preferredRestaurantColour = preferredFCMoptions[0]
    highContrastBoardItems = bool(preferredFCMoptions[1])
    prefersReducedMotion = bool(preferredFCMoptions[2])
    showAssistance = "true" if user_profile.showAssistance else "false"
    now = int(time.time()) * 1000

    chatData = currentGame.chatData
    if not USE_NEW_CODE:
        c = bytes(chatData, "utf-8")
        chatData = c.decode("unicode-escape")

    moveData = ""
    currentNotes = ""
    pov = -9
    allPlayerListBySeat = presenter.getAllPlayersOrderedySeatInArray()
    kickoutRequired = 0
    chatNotification = False
    myMove = False
    myZoomLevel = 200
    liveNotification = 1
    rewindPanelType = 0
    rewindHostHTML = ""
    rewindHostPossible = False
    currentRewindConsent = 0  # NB needed in template for rewind panel
    currentPlayers = presenter.getArrayOfIsCurrentPlayers()
    statsExcludedGame = currentGame.statsExcludedGame
    displayNames = ""
    tournamentGame = False

    # Chat notification separately (could be kicked out)
    all_gps_including_kicked = list(currentGame.players.select_related("player").all())
    all_player_ids_including_kicked = {gp.player.id for gp in all_gps_including_kicked if gp.player}
    chat_notify_ids_all = {gp.player.id for gp in all_gps_including_kicked if gp.player and gp.has_chat_notification}
    if user_id in all_player_ids_including_kicked and user_id in chat_notify_ids_all:
        chatNotification = True
        presenter.removeChatNotification(request.user)

    nextURL = f"/nextGame?current_id={game_id}&current_code=FCM"

    involvedPlayer = result["is_involved"]
    # Re-check involvement if FCMtourneyAdmin was added after helper ran
    if not involvedPlayer and (is_game_admin(request.user) or is_super_user(request.user)):
        involvedPlayer = True

    if involvedPlayer:
        if currentGame.relatedMainTournament:
            tournamentGame = True
        rewindPanelType = 1
        if currentGame.host == request.user:
            rewindPanelType = 2
            rewindHostPossible = presenter.getRewindHostPossible()
            rewindHostHTML = presenter.getRewindHostHTML()

        if is_game_admin(request.user):
            rewindPanelType = 2
            rewindHostPossible = True
            rewindHostHTML = presenter.getRewindHostHTML()

        pov = presenter.seatPosition(username)
        currentRewindConsent = presenter.getCurrentRewindConsent(username)

        liveNotification = user_profile.liveNotification

        moveData = ""
        if presenter.hasValidActualMoveData(username) or presenter.hasValidActualCleanupPreset(username):
            moveData = presenter.getCompressedMoveArr(username, True)

        player_gp = next((gp for gp in all_players if gp.player and gp.player.id == user_id), None)
        currentNotes = player_gp.notes if player_gp else ""

        kickoutRequired = presenter.kickoutRequired()

        # Get OOBpreference
        OOBpreference = presenter.getOOBpreference(request.user.username)
        allPlayerListBySeat = presenter.getAllPlayersOrderedySeatInArray(False, False)
        myMove = presenter.isMyMove(request.user.username)

        if pov >= 0:
            myZoomLevel = currentGame.zoomLevels[pov * 3 : pov * 3 + 3] or myZoomLevel
        if currentGame.gameData == "" and "SHADOW" in presenter.getAllPlayersOrderedySeatInArray(False, False):
            displayNames = player_gp.notes if player_gp else ""
            if player_gp:
                player_gp.notes = ""
                player_gp.save()
            currentNotes = ""

    return render(
        request,
        "FCM/showFCMgame.html",
        {
            "turn": currentGame.turn,
            "gameCreationTimestamp": currentGame.created,
            "now": now,
            "gameData": currentGame.gameData,
            "pov": pov,
            "preferredColour": preferredRestaurantColour,
            "name": username,
            "chatData": chatData,
            "showAssistance": showAssistance,
            "chatNotification": chatNotification,
            "moveData": moveData,
            "allPlayerListBySeat": allPlayerListBySeat,
            "seatPlayerNames": json.dumps(presenter.getSeatPlayerNames()),
            "currentNotes": currentNotes,
            "kickoutRequired": kickoutRequired,
            "involvedPlayer": involvedPlayer,
            "gameName": presenter.getGameName(),
            "phase": currentGame.phase,
            "gameID": currentGame.id,
            "currentPlayers": currentPlayers,
            "latestUpdateLiteral": currentGame.latestUpdate,
            "myMove": myMove,
            "myZoomLevel": myZoomLevel,
            "liveNotification": liveNotification,
            "finishedGame": finishedGame,
            "rewindPanelType": rewindPanelType,
            "rewindHostHTML": rewindHostHTML,
            "rewindHostPossible": rewindHostPossible,
            "currentRewindConsent": currentRewindConsent,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
            "kickoutVotesData": json.dumps(presenter.getKickoutVotesData()),
            "tournamentGame": tournamentGame,
            "highContrastBoardItems": highContrastBoardItems,
            "prefersReducedMotion": prefersReducedMotion,
            "startingOptionsHTML": startingOptionsHTML,
            "statsExcludedGame": statsExcludedGame,
            "displayNames": displayNames,
            "nextURL": nextURL,
            "bgStatsEnabled": result["auth_data"].get("bgStatsEnabled", 0),
            "KickoutFlexiDataArray": result["base_data"]["KickoutFlexiDataArray"],
            "USE_NEW_CODE": USE_NEW_CODE,
            "startingOptionsLiteral": currentGame.startingOptions if currentGame.startingOptions else [],
            "startingMap": currentGame.startingMap if currentGame.startingMap else [],
            "OOBpreference": OOBpreference,
            "statsExcludeVotesData": result["base_data"]["statsExcludeVotesData"],
            "deleteVotesData": result["base_data"]["deleteVotesData"],
            "settingsDebug": result["base_data"]["settingsDebug"],
            "spoilerFree": spoilerFree,
            "replayStep": replayStep,
        },
    )


# This is used for HTMX update
def checkNewData(request, game_id):
    if request.method == "GET":
        try:
            currentGame = Game.objects.get(id=game_id, gameCode="FCM")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None
        return HttpResponse(currentGame.latestUpdate)

    return HttpResponse(status=204)  # No Content


def processTurn(request):
    return process_game_with_mutex(request, _processTurn, mutex_prefix="processTurn_")


@transaction.atomic
@login_required()
def _processTurn(request):
    # processing a turn must be via POST
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="FCM")
    except Game.DoesNotExist:
        raise Http404(gettext("Game does not exist")) from None

    presenter = cast("FCMpresenter", currentGame.presenter())

    # Spectators may poll loadNew; every other action mutates the game
    if jsonData["action"] != "loadNew" and not _canActInGame(request, currentGame):
        return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

    cap3_seat = jsonData.get("cap3Seat")
    cap3_username = pending_cap3_username(currentGame, cap3_seat) if cap3_seat is not None else None
    if cap3_seat is not None and (
        jsonData["action"] not in ("saveNormal", "saveSimulMove", "saveModuleSelection")
        or cap3_username is None
        or (jsonData["action"] == "saveSimulMove") != is_cap3_simultaneous(currentGame)
        or jsonData.get("continueFromStalledGame")
        or not currentGame.players.filter(player=request.user, is_missing=False, is_kicked=False).exists()
    ):
        return JsonResponse({"syncError": True}, safe=False)

    if jsonData["action"] in ("preTurn", "saveSimulMove"):
        starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        if _fcm_bailout_next_player(currentGame.gameData, starting_options):
            return JsonResponse({"syncError": True}, safe=False)

    # loads the latest game and updates latest-Update
    if jsonData["action"] == "loadNew":
        # NB finished game should trigger a location.reload, but this is here as a reminder
        if currentGame.gameStatus == "FINISHED":
            user_gp = currentGame.players.filter(player=request.user).first()
            if user_gp and user_gp.is_pending_finish:
                user_gp.is_pending_finish = False
                user_gp.save()
        currentMove = ""
        # Use to stop actions showing when there's already move Data
        if presenter.hasValidActualMoveData(request.user.username):
            currentMove = presenter.getCompressedMoveArr(request.user.username)

        OOBpreference = presenter.getOOBpreference(request.user.username)
        return JsonResponse(
            {
                "loadData": currentGame.gameData,
                # Not used at the moment, in // comment
                "currentPlayers": presenter.getArrayOfIsCurrentPlayers(),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "kickoutRequired": presenter.kickoutRequired(),
                "kickoutVotesData": json.dumps(presenter.getKickoutVotesData()),
                "kickoutVoteThreshold": presenter.getKickoutVoteThreshold(),
                "specialData": currentMove,
                "latestUpdate": currentGame.latestUpdate,
                "startingMap": currentGame.startingMap if currentGame.startingMap else [],
                "startingOptions": currentGame.startingOptions or "[]",
                "OOBpreference": OOBpreference,
                "seatPlayerNames": presenter.getSeatPlayerNames(),
                "myName": request.user.username,
            },
            safe=False,
        )

    # Reset move data to blank
    elif jsonData["action"] in ("unlockRestructure", "unlockPayday", "unlockCleanup"):
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM unlockRestructure - gameID:", request, currentGame, presenter, jsonData)

        # Wipe the move data
        # Optional playerName lets the payday guard reset an insolvent player's
        # move from another client; default stays the requesting user
        targetName = jsonData.get("playerName", "") or request.user.username
        game_player_names = [gp.player.username for gp in currentGame.players.all().select_related("player") if gp.player]
        if targetName not in game_player_names:
            targetName = request.user.username
        presenter.deleteSinglePlayersMove(targetName)

        # Update current players
        currentPlayersArr = presenter.getArrayOfIsCurrentPlayers()
        if targetName not in currentPlayersArr:
            currentPlayersArr.append(targetName)  # This updates the list directly
            presenter.setCurrentPlayersFromArrInTurnOrder(currentPlayersArr)
        currentGame.save()
        return JsonResponse({"unlockStatus": True, "latestUpdate": currentGame.latestUpdate}, safe=False)

    # save OOB preference
    elif jsonData["action"] == "saveOOBpreference":
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM saveOOBpreference - gameID:", request, currentGame, presenter, jsonData)

        # Wipe the move data
        setCorrectly = presenter.setOOBpreference(request.user.username, jsonData.get("OOBpreference", {}))

        currentGame.save()
        return JsonResponse({"OOBsaved": setCorrectly}, safe=False)

    elif jsonData["action"] == "deleteMoveData":
        # older clients may omit latestUpdate entirely
        if "latestUpdate" in jsonData and str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: FCM deleteMoveData - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} - DB_LU: {currentGame.latestUpdate}"
            log_expected_sync_reject(message)
            return JsonResponse({"syncError": True}, safe=False)
        phase = jsonData["phase"]
        # This is the "new phase" you are just moving into
        # If moving into TO, don't clear the moves (save pre-selectiongs), EXCEPT on turn 1 when there's no pre-selection
        # If moving into cleanup, don't clear the moves
        if phase == rfFCM.PHASE_CLEAN_UP or (phase == rfFCM.PHASE_TURN_ORDER and currentGame.turn != 1):
            return JsonResponse(
                {
                    "result": 2,
                },
                safe=False,
            )
        presenter.clearAllMoveDataV2()
        currentGame.save()
        return JsonResponse(
            {
                "result": 2,
            },
            safe=False,
        )

    elif jsonData["action"] == "saveInProgressMap":
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM saveInProgressMap - gameID:", request, currentGame, presenter, jsonData)

        blocked = _fcm_block_employee_loss(request, currentGame, presenter, jsonData.get("data"), currentGame.phase)
        if blocked:
            return blocked

        currentGame.gameData = jsonData["data"]

        SF_updateFlexiTime(
            currentGame,
            currentGame.latestUpdate,
            int(time.time()) * 1000,
            request.user.username,
            currentGame.kickoutDuration,
        )

        oldVer = currentGame.latestUpdate
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], current_player_seats=jsonData.get("nextPlayerSeats"))

        # Update module selections
        currentGame.startingMap = jsonData["tiles"]

        # If staying in module selection, don't save a rewind
        if currentGame.phase == rfFCM.PHASE_URBAN_PLANNING:
            currentGame.rewindData = ""
        else:
            # You are moving into the game proper
            currentGame.rewindData = json.dumps([currentGame.gameData])

        currentGame.save()

        # Send Notifications - MODULE SELECTION
        if len(jsonData["nextPlayer"]) > 0:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if "FcmBot" in playerListToNotify:
                playerListToNotify.remove("FcmBot")
            playerListToNotify = [name for name in playerListToNotify if name not in rf.FCM_CAP3_USERNAMES]
            for player in list(playerListToNotify):
                ppov = presenter.seatPosition(player)
                playerNotificationSuppression = currentGame.FCMnotificationSuppression[ppov : ppov + 1]
                if playerNotificationSuppression == "1":
                    playerListToNotify.remove(player)
                    currentGame.FCMnotificationSuppression = currentGame.FCMnotificationSuppression[:ppov] + "0" + currentGame.FCMnotificationSuppression[ppov + 1 :]

            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "FCM",
                    playerListToNotify,
                    jsonData["gameID"],
                    presenter.getGameName(),
                    currentGame,
                    oldVer,
                )

        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "SO": (currentGame.startingOptions if currentGame.startingOptions else "[]"),
                "startingOptionsHTML": SR_getFCMstartingOptionsHTML(
                    (json.loads(currentGame.startingOptions) if currentGame.startingOptions else []),
                ),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    elif jsonData["action"] == "saveModuleSelection":
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM saveModuleSelection - gameID:", request, currentGame, presenter, jsonData)
        if currentGame.phase != rfFCM.PHASE_SETUP_MODULES:
            return _syncErrorResponse("FCM saveModuleSelection - gameID:", request, currentGame, presenter, jsonData)
        if cap3_username is not None and not cap3_options_supported([int(jsonData["SM"])]):
            return JsonResponse({"syncError": True}, safe=False)

        currentGame.gameData = jsonData["data"]
        currentGame.phase = jsonData["phase"]

        SF_updateFlexiTime(
            currentGame,
            currentGame.latestUpdate,
            int(time.time()) * 1000,
            cap3_username or request.user.username,
            currentGame.kickoutDuration,
        )

        oldVer = currentGame.latestUpdate
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], current_player_seats=jsonData.get("nextPlayerSeats"))

        # Update module selections
        starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        starting_options.append(int(jsonData["SM"]))

        # If staying in module selection, don't save a rewind
        if currentGame.phase == rfFCM.PHASE_SETUP_MODULES:
            currentGame.rewindData = ""
        else:
            # You are moving into the game proper
            currentGame.rewindData = json.dumps([currentGame.gameData])
            # Move '300' to the end
            if rfFCM.SO_DRAFT_MODULE_BREAKER in starting_options:
                starting_options.remove(rfFCM.SO_DRAFT_MODULE_BREAKER)
                starting_options.append(rfFCM.SO_DRAFT_MODULE_BREAKER)

        currentGame.startingOptions = json.dumps(starting_options, separators=(",", ":"))

        currentGame.save()

        # Send Notifications - MODULE SELECTION
        if len(jsonData["nextPlayer"]) > 0:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if "FcmBot" in playerListToNotify:
                playerListToNotify.remove("FcmBot")
            playerListToNotify = [name for name in playerListToNotify if name not in rf.FCM_CAP3_USERNAMES]
            for player in list(playerListToNotify):
                ppov = presenter.seatPosition(player)
                playerNotificationSuppression = currentGame.FCMnotificationSuppression[ppov : ppov + 1]
                if playerNotificationSuppression == "1":
                    playerListToNotify.remove(player)
                    currentGame.FCMnotificationSuppression = currentGame.FCMnotificationSuppression[:ppov] + "0" + currentGame.FCMnotificationSuppression[ppov + 1 :]

            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "FCM",
                    playerListToNotify,
                    jsonData["gameID"],
                    presenter.getGameName(),
                    currentGame,
                    oldVer,
                )

        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "SO": (currentGame.startingOptions if currentGame.startingOptions else "[]"),
                "startingOptionsHTML": SR_getFCMstartingOptionsHTML(
                    (json.loads(currentGame.startingOptions) if currentGame.startingOptions else []),
                ),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    # NEW
    elif jsonData["action"] == "saveNormal":
        save_start_time = time.time()
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM saveNormal - gameID:", request, currentGame, presenter, jsonData)

        if currentGame.gameStatus == "FINISHED":
            return JsonResponse({"syncError": True}, safe=False)

        # Developer "Reset AI" rebuilds the game on a brand new board. The map
        # sync check below exists to catch a client whose map has silently drifted
        # from the server's, so it rightly rejects a different map - but a
        # deliberate reset has to be able to replace startingMap, so it carries its
        # own flag and is restricted to admin accounts.
        isGameReset = bool(jsonData.get("resetGame")) and is_game_admin(request.user)

        if "mapTiles" in jsonData and jsonData["mapTiles"] and currentGame.startingMap != "" and not isGameReset:
            incomingTiles = jsonData["mapTiles"]
            currentTiles = json.loads(currentGame.startingMap)
            if len(incomingTiles) != len(currentTiles):
                turn = jsonData.get("turn", "N/A")
                phase = jsonData.get("phase", "N/A")
                message = (
                    f"MAP TILES LENGTH OUT OF SYNC - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} "
                    f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                    f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
                )
                SN_sendAdminErrorMessage(message)
                return JsonResponse({"syncError": True}, safe=False)
            for i in range(len(incomingTiles)):
                if incomingTiles[i] != currentTiles[i]:
                    turn = jsonData.get("turn", "N/A")
                    phase = jsonData.get("phase", "N/A")
                    message = (
                        f"MAP TILES CONTENT OUT OF SYNC - gameID: {currentGame.id} - User: {request.user.username} - DB Tiles: {currentTiles} - IN Tiles: {incomingTiles} - JSON_LU: {jsonData['latestUpdate']} "
                        f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                        f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
                    )
                    SN_sendAdminErrorMessage(message)
                    return JsonResponse(
                        {"syncError": True},
                        safe=False,
                    )

        if "mapTiles" in jsonData and jsonData["mapTiles"] and (currentGame.startingMap == "" or isGameReset):
            currentGame.startingMap = json.dumps(jsonData["mapTiles"], separators=(",", ":"))

        # A full-game save trusts the client. Refuse one that silently drops a
        # player's permanent staff (game 37571 lost a whole structure this way:
        # an empty restructuring move was accepted, then saved as the new state).
        blocked = _fcm_block_employee_loss(
            request,
            currentGame,
            presenter,
            jsonData.get("gameData"),
            jsonData.get("phase"),
            status=jsonData.get("status"),
            allow_loss=isGameReset,
        )
        if blocked:
            return blocked

        nameToUse = request.user.username
        if cap3_username is not None:
            nameToUse = cap3_username
        elif is_game_admin(request.user) or is_super_user(request.user):
            nameToUse = jsonData.get("BKSN") or request.user.username
            if nameToUse.startswith("FCMtourneyAdmin/"):
                name_parts = nameToUse.split("/", 1)
                nameToUse = name_parts[1] if len(name_parts) > 1 else nameToUse
        elif jsonData.get("passKickoutFor"):
            passKickoutTarget, passKickoutReject = _resolvePassKickoutTarget(request, currentGame, presenter, jsonData)
            if passKickoutReject:
                return JsonResponse({"syncError": True}, safe=False)
            if passKickoutTarget:
                nameToUse = passKickoutTarget

        # Before updating the gameData, we need to make sure the latest is
        # saved into the rewind stack. saveRewind=False means this save must not
        # create a rewind point AT ALL - this append used to be unconditional, so
        # every save pushed a rewind point and the flag below only ever added a
        # second one. That defeated the flag for FcmAI turns, where the state
        # saved is the start of the AI's own turn: nothing a human can act on, and
        # it burns one of the 20 slots. Callers passing False are the kickout /
        # resign / reset paths, which already clear or ignore the stack.
        currentRewindDataArray = load_rewind_data(currentGame)
        if isGameReset:
            # Rewind points belong to the game being thrown away - leaving them
            # would let a rewind restore it.
            currentRewindDataArray = []
            currentGame.rewindTempData = ""
        if jsonData["saveRewind"] and currentGame.gameData:
            # Never record an empty state as a rewind point. A brand-new game has
            # gameData == "" and its first save used to push "" onto the stack. The
            # client cannot import "" (its gzip decode fails), so rewinding to that
            # entry left the board unchanged while draining the stack - a phantom
            # rewind that stranded the player mid-turn.
            oldData = currentGame.gameData
            if len(currentRewindDataArray) == 0 or currentRewindDataArray[-1] != oldData:
                currentRewindDataArray.append(oldData)
        # NB: rewindData is serialized later (before the single final save)

        bailout_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        had_bailout = _fcm_bailout_next_player(currentGame.gameData, bailout_options) is not None
        bailout_next = _fcm_bailout_next_player(jsonData["gameData"], bailout_options)
        currentGame.gameData = jsonData["gameData"]

        returnOOBpreferences = False
        returnPaydayPreturns = False
        returnFridgePreturns = False

        oldPhase = currentGame.phase

        ###########

        if "phase" not in jsonData:
            message = f"******** PHASE NOT FOUND IN JSONDATA ********* - jsonData: {jsonData} - User: {request.user.username} - - DB_LU: {currentGame.latestUpdate}  -- DB_turn: {currentGame.turn}  -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
            SN_sendAdminErrorMessage(message)

        starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []

        if oldPhase == rfFCM.PHASE_PAYDAY and jsonData["phase"] == rfFCM.PHASE_PAYDAY and rfFCM.SO_STRICT_PAYDAY_FRIDGE not in starting_options and rf.SO_TRAINING_GAME not in starting_options:
            if not presenter.getMissingPlayersNamesArray():
                turn = jsonData.get("turn", "N/A")
                phase = jsonData.get("phase", "N/A")
                message = (
                    f"******** DOUBLE PHASE SAVE PAYDAY (ok with kickout) ********* - gameID: {jsonData['gameID']} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} "
                    f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                    f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
                )
                SN_sendAdminErrorMessage(message)

        if oldPhase == rfFCM.PHASE_CLEAN_UP and jsonData["phase"] == rfFCM.PHASE_CLEAN_UP and rfFCM.SO_STRICT_PAYDAY_FRIDGE not in starting_options and rf.SO_TRAINING_GAME not in starting_options:
            if not presenter.getMissingPlayersNamesArray():
                turn = jsonData.get("turn", "N/A")
                phase = jsonData.get("phase", "N/A")
                message = (
                    f"******** DOUBLE PHASE SAVE CLEANUP ********* - gameID: {jsonData['gameID']} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} "
                    f"- DB_LU: {currentGame.latestUpdate} -- JSON_turn: {turn} -- DB_turn: {currentGame.turn} "
                    f"-- JSON_phase: {phase} -- DB_phase: {currentGame.phase} -- currentP: {presenter.getArrayOfIsCurrentPlayers()}"
                )
                SN_sendAdminErrorMessage(message)
        ###########

        starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        trainingGame = False
        if rf.SO_TRAINING_GAME in starting_options:
            trainingGame = True

        if jsonData["checksum"] or trainingGame:
            presenter.clearAllMoveDataV2()

        # If you are saving into turn order, return all players OOB preferences
        if jsonData["phase"] == rfFCM.PHASE_TURN_ORDER and rf.SO_TRAINING_GAME not in starting_options:
            returnOOBpreferences = True

        # If the stored game is not payday, and the new data IS payday, then we need to return payday preturns
        if (oldPhase != rfFCM.PHASE_PAYDAY or had_bailout) and not bailout_next and jsonData["phase"] == rfFCM.PHASE_PAYDAY and rfFCM.SO_STRICT_PAYDAY_FRIDGE not in starting_options and rf.SO_TRAINING_GAME not in starting_options:
            returnPaydayPreturns = True
        # Same for cleanup
        if (oldPhase != rfFCM.PHASE_CLEAN_UP or had_bailout) and not bailout_next and jsonData["phase"] == rfFCM.PHASE_CLEAN_UP and rfFCM.SO_STRICT_PAYDAY_FRIDGE not in starting_options and rf.SO_TRAINING_GAME not in starting_options:
            returnFridgePreturns = True

        # Remove move data at start of reatruc
        if currentGame.phase != rfFCM.PHASE_RESTRUCTURING and jsonData["phase"] == rfFCM.PHASE_RESTRUCTURING:
            presenter.clearAllMoveDataV2()
            # Emergency check; make sure all players except bots are in currentPlayers
            missing_players = set(currentGame.players.filter(is_missing=True).values_list("player__username", flat=True))
            current_players = [gp.player.username for gp in currentGame.players.all().select_related("player") if gp.player and gp.player.username not in missing_players]
            presenter.setCurrentPlayersFromArrInTurnOrder(current_players)
            currentGame.save()

        # Remove move data at start of working day
        if currentGame.phase != rfFCM.PHASE_WORKING_DAY and jsonData["phase"] == rfFCM.PHASE_WORKING_DAY:
            presenter.clearAllMoveDataV2()

        # Phase first otherwise MOVE payday skip overwrites with phase 7
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        # NB: currentGame.save() is deferred to the single final save below

        # reset notifs - SAVE NORMAL
        if jsonData["phase"] == rfFCM.PHASE_WORKING_DAY or oldPhase == rfFCM.PHASE_WORKING_DAY:
            currentGame.FCMnotificationSuppression = "0" * currentGame.maxPlayers

        # If it WAS a working day save the side data (pre moves) - UNLESS it is now working day again
        # So also check you're not coming from Turn Order
        if not trainingGame and nameToUse != "" and oldPhase != rfFCM.PHASE_TURN_ORDER and jsonData["phase"] != rfFCM.PHASE_RESTRUCTURING and (jsonData["phase"] == rfFCM.PHASE_WORKING_DAY or oldPhase == rfFCM.PHASE_WORKING_DAY) and jsonData["sideData"] and jsonData["sideData"] != "":
            preMoveArray = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(jsonData["sideData"]))).decode("utf-8"))
            # currentGame.updateWholeMoveData(nameToUse, json.dumps(preMoveArray, separators=(",", ":")))
            phases = [
                rfFCM.PHASE_WORKING_DAY,
                rfFCM.PHASE_DINNERTIME,
                rfFCM.PHASE_PAYDAY,
                rfFCM.PHASE_MARKETING_CAMPAIGNS,
                rfFCM.PHASE_CLEAN_UP,
                rfFCM.PHASE_PIZZA_BOMB,
                rfFCM.PHASE_COFFE_SHOP_MS,
                rfFCM.PHASE_CHOOSE_CEO_BONUS,
            ]
            presenter.insertPlayerMoveData(nameToUse, phases, preMoveArray)

        # Use for rewind save check
        if nameToUse != "":
            SF_updateFlexiTime(
                currentGame,
                currentGame.latestUpdate,
                int(time.time()) * 1000,
                nameToUse,
                currentGame.kickoutDuration,
            )

        oldVer = currentGame.latestUpdate
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        # First, save the currentPlayers from the jsonData
        presenter.setCurrentPlayersFromArrInTurnOrder(
            [bailout_next] if bailout_next else jsonData["nextPlayer"],
            acting_username=nameToUse,
            old_latest_update=oldVer,
            current_player_seats=None if bailout_next else jsonData.get("nextPlayerSeats"),
        )

        # Before sending notifications, update the currentPlayers
        # If saving into phase 2/7/9, then update for simul players
        if not bailout_next and jsonData["phase"] in (rfFCM.PHASE_SETUP_RESERVE, rfFCM.PHASE_PAYDAY, rfFCM.PHASE_CLEAN_UP):
            presenter.setCurrentPlayersFromArrInTurnOrder(presenter.getCurrentSimulPlayersFCM())

        # Send Notifications - payday/fridge with moves are already removd
        currentPlayersArr = presenter.getArrayOfIsCurrentPlayers()
        if len(currentPlayersArr) > 0 and jsonData["status"] != "FINISHED":
            playerListToNotify = currentPlayersArr
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if "FcmBot" in playerListToNotify:
                playerListToNotify.remove("FcmBot")
            playerListToNotify = [name for name in playerListToNotify if name not in rf.FCM_CAP3_USERNAMES]

            # If you are saving into phase 4, and the next player has OOB, remove them from notifications
            if jsonData["phase"] == rfFCM.PHASE_TURN_ORDER and jsonData["nextPlayer"][0] in playerListToNotify and presenter.hasValidActualMoveData(jsonData["nextPlayer"][0]):
                playerListToNotify.remove(jsonData["nextPlayer"][0])

            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "FCM",
                    playerListToNotify,
                    jsonData["gameID"],
                    presenter.getGameName(),
                    currentGame,
                    oldVer,
                )

        ################ REWIND EVERY SAVE #######################
        # Don't save during cleanup as it messes up some training games
        # [[[Don't save if less than 5 seconds elapsed, to allow to rewind past skipped phases]]]

        # You always want to save a rewind, even at the END of a pointless move
        # But if it is pointless, you want to delete the PREVIOUS rewind point
        # So first check if the move was pointless, and then remove the PREVIOUS rewind point
        # Reuse the in-memory rewind array to avoid re-parsing the (potentially
        # very large) rewindData JSON multiple times in one request.
        if jsonData["IPM"]:
            if len(currentRewindDataArray) > 0:
                currentRewindDataArray.pop()

            while len(currentRewindDataArray) > 0 and currentRewindDataArray[-1] == currentGame.gameData:
                currentRewindDataArray.pop()

            currentGame.rewindTempData = ""

        if jsonData["saveRewind"]:  # and not jsonData["IPM"]:  # and jsonData["phase"] != 9:
            # The PRE-save state was already pushed above, under this same flag.
            # This block used to push again - but currentGame.gameData was
            # reassigned to jsonData["gameData"] above, so what it appended was
            # the POST-save state, i.e. the start of the NEXT player's turn. That
            # second point is what a rewind lands on: place a restaurant, rewind,
            # and you arrive on FcmAI's turn. One save, one rewind point - the
            # state the mover started their turn from. Trim to the cap here, since
            # this was the only place it was applied.
            while len(currentRewindDataArray) > 20:
                currentRewindDataArray.pop(0)

        currentGame.rewindData = json.dumps(currentRewindDataArray, separators=(",", ":"))

        ################ END REWIND EVERY SAVE #######################

        if jsonData["status"] == "FINISHED":
            currentGame.presenter().endGame(
                request,
                jsonData["winner"],
                jsonData["finalScores"],
                jsonData["tournamentData"],
                jsonData["gameID"],
                winnerSeat=jsonData.get("winnerSeat"),
                finalScoresSeats=jsonData.get("finalScoresSeats"),
            )
        else:
            # A rewind downgrades any single-permission grants. This must NOT run
            # after endGame: it re-creates the rewind votes that endGame just
            # cleared, leaving a finished game with live-looking vote data.
            presenter.removeSingleRewindPermission()

        currentGame.save()

        returnResponse = {
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        }

        if returnPaydayPreturns or returnFridgePreturns or returnOOBpreferences:
            playersMoveDataArr = presenter.getOrScaffoldAllMoveData()
            compressedData = (base64.b64encode(gzip.compress(json.dumps(playersMoveDataArr, separators=(",", ":")).encode("utf-8"))).decode("utf-8"),)
            returnResponse.update({"sideData": compressedData})

        save_duration = time.time() - save_start_time
        logger.info(
            "FCM saveNormal timing: gameID=%s user=%s duration=%.3fs rewindData_len=%s gameData_len=%s",
            currentGame.id,
            request.user.username,
            save_duration,
            len(currentGame.rewindData) if currentGame.rewindData else 0,
            len(currentGame.gameData) if currentGame.gameData else 0,
        )

        return JsonResponse(
            returnResponse,
            safe=False,
        )
    # END SAVE-NORM

    # NEW
    elif jsonData["action"] == "saveSimulMove":
        notRequiedPlayerNames = jsonData.get("notRequiedPlayerNames", [])
        continueFromStalledGame = jsonData.get("continueFromStalledGame", False)

        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate) or jsonData["phase"] != currentGame.phase or jsonData["turn"] != currentGame.turn:
            return _syncErrorResponse("FCM saveSimulMove - gameID:", request, currentGame, presenter, jsonData)

        if not continueFromStalledGame:
            passKickoutTarget = ""
            if not (is_game_admin(request.user) or is_super_user(request.user)) and jsonData.get("passKickoutFor"):
                passKickoutTarget, passKickoutReject = _resolvePassKickoutTarget(request, currentGame, presenter, jsonData)
                if passKickoutReject:
                    return JsonResponse({"syncError": True}, safe=False)

            currentGame.turn = jsonData["turn"]
            currentGame.phase = jsonData["phase"]

            nameToUpdate = request.user.username
            if cap3_username is not None:
                nameToUpdate = cap3_username
            elif is_game_admin(request.user) or is_super_user(request.user):
                nameToUpdate = jsonData["BKSN"]
                if nameToUpdate.startswith("FCMtourneyAdmin/"):
                    name_parts = nameToUpdate.split("/", 1)
                    nameToUse = name_parts[1] if len(name_parts) > 1 else nameToUpdate
            elif passKickoutTarget:
                nameToUpdate = passKickoutTarget
            phaseArr = [-1]
            if currentGame.phase == rfFCM.PHASE_SETUP_RESTAURANT1 or currentGame.phase == rfFCM.PHASE_SETUP_RESTAURANT2 or currentGame.phase == rfFCM.PHASE_SETUP_RESERVE:
                phaseArr = [
                    rfFCM.PHASE_SETUP_RESTAURANT1,
                    rfFCM.PHASE_SETUP_RESTAURANT2,
                    rfFCM.PHASE_SETUP_RESERVE,
                ]
            elif currentGame.phase == rfFCM.PHASE_RESTRUCTURING:
                phaseArr = [rfFCM.PHASE_RESTRUCTURING, rfFCM.PHASE_TURN_ORDER]
            elif currentGame.phase in [
                rfFCM.PHASE_WORKING_DAY,
                rfFCM.PHASE_DINNERTIME,
                rfFCM.PHASE_PAYDAY,
                rfFCM.PHASE_MARKETING_CAMPAIGNS,
                rfFCM.PHASE_CLEAN_UP,
                rfFCM.PHASE_PIZZA_BOMB,
                rfFCM.PHASE_COFFE_SHOP_MS,
                rfFCM.PHASE_CHOOSE_CEO_BONUS,
            ]:
                phaseArr = [
                    rfFCM.PHASE_WORKING_DAY,
                    rfFCM.PHASE_DINNERTIME,
                    rfFCM.PHASE_PAYDAY,
                    rfFCM.PHASE_MARKETING_CAMPAIGNS,
                    rfFCM.PHASE_CLEAN_UP,
                    rfFCM.PHASE_PIZZA_BOMB,
                    rfFCM.PHASE_COFFE_SHOP_MS,
                    rfFCM.PHASE_CHOOSE_CEO_BONUS,
                ]
            # Decompress the incoming data
            decompressedData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(jsonData["moveData"]))).decode("utf-8"))

            presenter.insertPlayerMoveData(nameToUpdate, phaseArr, decompressedData)

            oldVer = currentGame.latestUpdate
            if currentGame.phase != rfFCM.PHASE_SETUP_RESTAURANT1 and currentGame.phase != rfFCM.PHASE_SETUP_RESTAURANT2:
                presenter.setCurrentPlayersFromArrInTurnOrder(presenter.getCurrentSimulPlayersFCM(), acting_username=nameToUpdate, old_latest_update=oldVer)

            if cap3_seat is None and (is_game_admin(request.user) or is_super_user(request.user)):
                flexName = jsonData["BKSN"]
                if flexName.startswith("FCMtourneyAdmin/"):
                    name_parts = flexName.split("/", 1)
                    flexName = name_parts[1] if len(name_parts) > 1 else flexName
                SF_updateFlexiTime(
                    currentGame,
                    currentGame.latestUpdate,
                    int(time.time()) * 1000,
                    flexName,
                    currentGame.kickoutDuration,
                )
            else:
                SF_updateFlexiTime(
                    currentGame,
                    currentGame.latestUpdate,
                    int(time.time()) * 1000,
                    nameToUpdate,
                    currentGame.kickoutDuration,
                )

        # The skip list is built from the submitting client's board. A stale
        # client must not be able to say another player has no employees: in
        # restructuring, a player with real cards always has to submit a move.
        if currentGame.phase == rfFCM.PHASE_RESTRUCTURING and currentGame.gameData:
            starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            rosters = _fcm_roster_cards(currentGame.gameData, starting_options)
            if rosters:
                missing_players = set(presenter.getMissingPlayersNamesArray())
                notRequiedPlayerNames = [
                    name for name in notRequiedPlayerNames if name in missing_players or len(rosters.get(name, [])) == 0
                ]

        response = presenter.getJsonMoveResponseV2(notRequiedPlayerNames)

        # A stalled simul phase is recovered by a client re-sending an empty move.
        # If moves are still missing, persist the recovered turn order: otherwise
        # the browser gets its turn order back but is_current, the lobby, the
        # kickout timer and turn notifications all stay empty.
        playersToMove = []
        if continueFromStalledGame and response.get("allPlayersMoved") is False:
            playersToMove = response.get("playersToMove", [])
            presenter.setCurrentPlayersFromArrInTurnOrder(playersToMove)

        currentGame.save()

        playerListToNotify = [name for name in playersToMove if name not in (request.user.username, "FcmBot", *rf.FCM_CAP3_USERNAMES)]
        if playerListToNotify:
            presenter.sendYourTurnNotification(
                "FCM",
                playerListToNotify,
                jsonData["gameID"],
                presenter.getGameName(),
                currentGame,
                jsonData["latestUpdate"],
            )

        return JsonResponse(response, safe=False)

    ################### PRE TURN
    elif jsonData["action"] == "preTurn":
        # Check if old version is older than DB version, and if so, return
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM kickout - preTurn:", request, currentGame, presenter, jsonData)

        # decompress the move data array
        preMoveArray = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(jsonData["data"]))).decode("utf-8"))

        # FIX THIS TO ALLOW NAME CHECK (or just don't do pre turns with FCMtA)
        phaseArr = [
            rfFCM.PHASE_WORKING_DAY,
            rfFCM.PHASE_DINNERTIME,
            rfFCM.PHASE_PAYDAY,
            rfFCM.PHASE_MARKETING_CAMPAIGNS,
            rfFCM.PHASE_CLEAN_UP,
            rfFCM.PHASE_PIZZA_BOMB,
            rfFCM.PHASE_COFFE_SHOP_MS,
            rfFCM.PHASE_CHOOSE_CEO_BONUS,
        ]
        presenter.insertPlayerMoveData(request.user.username, phaseArr, preMoveArray)

        currentGame.save()

        response_data = {
            "latestUpdate": currentGame.latestUpdate,
        }

        return JsonResponse(response_data, safe=False)

    ################### END PRE TURN

    elif jsonData["action"] == "resign":
        # Always do this
        resign_name = jsonData.get("user") if is_super_user(request.user) and jsonData.get("user") else request.user.username
        _missingPlayer = User.objects.get(username=resign_name)
        presenter.addMissingPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)
        currentGame.save()
        # Otherwise, resigned from restruc, so delete move data, allow everyone to move, generate latest update, send notifications

        # Delete move data
        presenter.clearAllMoveDataV2()

        # Add all players into currentPlayers
        presenter.addAllPlayersToCurrentPlayers()

        # Response not used
        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                # "secondsToNextKickout": currentGame.getSecondsToNextKickout(),
                # "nextPlayer": currentGame.currentPlayers,
            },
            safe=False,
        )

        # use this return only to wipe data if resigining during work day and there is payday skip data
        # not used for anything else yet.

    elif jsonData["action"] == "saveAfterKickout":
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM saveAfterKickout - gameID:", request, currentGame, presenter, jsonData)

        blocked = _fcm_block_employee_loss(request, currentGame, presenter, jsonData.get("data"), jsonData.get("phase"))
        if blocked:
            return blocked

        currentGame.gameData = jsonData["data"]
        # Phase first otherwise MOVE payday skip overwrites with phase 7
        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]

        _missingPlayer = _resolve_kickout_user(presenter, jsonData)
        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)

        # Clears data and saves record
        presenter.clearAllMoveDataV2()

        oldVer = currentGame.latestUpdate
        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        # WHY WAS THIS COMMENTED OUT????
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], current_player_seats=jsonData.get("nextPlayerSeats"))
        currentGame.save()

        # Send notification s
        if not jsonData["noNotification"] and len(jsonData["nextPlayer"]) > 0 and jsonData["phase"] != rfFCM.PHASE_GAME_OVER:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if "FcmBot" in playerListToNotify:
                playerListToNotify.remove("FcmBot")
            playerListToNotify = [name for name in playerListToNotify if name not in rf.FCM_CAP3_USERNAMES]
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "FCM",
                    playerListToNotify,
                    jsonData["gameID"],
                    presenter.getGameName(),
                    currentGame,
                    oldVer,
                )

        # End Game
        if jsonData["phase"] == rfFCM.PHASE_GAME_OVER:
            currentGame.presenter().endGame(
                request,
                jsonData["winner"],
                jsonData["finalScores"],
                jsonData["tournamentData"],
                jsonData["gameID"],
                winnerSeat=jsonData.get("winnerSeat"),
                finalScoresSeats=jsonData.get("finalScoresSeats"),
            )

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "nextPlayer": jsonData["nextPlayer"],
            },
            safe=False,
        )

    elif jsonData["action"] == "kickout":
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM kickout - gameID:", request, currentGame, presenter, jsonData)

        # Voting layer: 3p+ games need a majority vote to kick, unless the
        # requester's own vote for this target is more than 2 days old.
        # If the vote is only recorded, return straight away without kicking.
        # Only apply when the client signals it understands voteCast responses.
        target_gp = presenter.resolveGamePlayer(seat=jsonData.get("kickedSeat"), username=jsonData.get("kickedName"))
        if target_gp is None or target_gp.player is None:
            raise Http404(gettext("Player not found"))
        voter, voter_gp = resolve_kickout_voter(request, presenter, jsonData)
        if target_gp.player == request.user or (voter_gp and target_gp.pk == voter_gp.pk):
            return JsonResponse({"error": gettext("Invalid kickout target")}, status=400)
        _missingPlayer = target_gp.player
        if jsonData.get("supportsVoting"):
            kickout_vote_result = presenter.processKickoutVote(voter, target_gp)
            if kickout_vote_result["voteCast"]:
                currentGame.save()
                return JsonResponse(kickout_vote_result, safe=False)

        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)
        presenter.checkForHostChange(_missingPlayer)

        presenter.clearAllMoveDataV2()

        # Cannot rewind past a kickout
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
            },
            safe=False,
        )

    elif jsonData["action"] == "loadRewind":
        currentRewindDataArray = load_rewind_data(currentGame)
        if len(currentRewindDataArray) == 0:
            return JsonResponse(
                {"message": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )

        allowAnyRewind = False
        if "latency" in jsonData and jsonData["latency"] == 20:
            allowAnyRewind = True

        if not allowAnyRewind and not presenter.getRewindHostPossible() and not is_game_admin(request.user):
            return JsonResponse(
                {"message": "<b>" + gettext("Permissions missing. Please reload the page and check again") + "</b>"},
                safe=False,
            )

        # If working day, clear move data now, to get rid of pre-prepared SALARY phase
        if jsonData["phase"] == rfFCM.PHASE_WORKING_DAY:
            presenter.clearAllMoveDataV2()

        # If there is any move data, simply clear it out and go back to the game
        if presenter.hasAnyPlayerMovedThisPhase(currentGame.phase):
            # This saves it anyway
            presenter.clearAllMoveDataV2()
            rewindHostPossible = presenter.getRewindHostPossible()
            # add all players back into currentPlayers
            presenter.addAllPlayersToCurrentPlayers()

            loadData = currentRewindDataArray.pop() if currentRewindDataArray else ""

            ####################################
            # But this load data needs to be moved to temp
            currentGame.rewindTempData = loadData
            currentGame.rewindData = json.dumps(currentRewindDataArray, separators=(",", ":"))
            ####################################

            newVer = (int(currentGame.latestUpdate) % 1000) + 1
            currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)
            currentGame.save()

            return JsonResponse(
                {
                    "loadData": loadData,
                    "rewindHostPossible": rewindHostPossible,
                    "latestUpdate": currentGame.latestUpdate,
                    "missingPlayers": presenter.getMissingPlayersNamesArray(),
                },
                safe=False,
            )

        # ELSE if there is not any current move data
        loadData = ""
        if len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()

        # Skip targets that cannot be restored. The legacy empty-string seed (see the
        # push guard in saveNormal) and duplicates of the current state are no-ops the
        # client cannot import, so restoring one used to drain the stack and fabricate
        # a HIST_REWIND while leaving the board unchanged.
        while (loadData == "" or loadData == currentGame.gameData) and len(currentRewindDataArray) > 0:
            loadData = currentRewindDataArray.pop()

        if loadData == "" or loadData == currentGame.gameData:
            return JsonResponse(
                {"message": gettext("No rewind data. Rewind limit reached. Please play on to generate more rewind data")},
                safe=False,
            )

        currentGame.gameData = loadData
        currentGame.rewindTempData = loadData

        currentGame.rewindData = json.dumps(currentRewindDataArray, separators=(",", ":"))

        # NB .get(), not ["RSRP"]: this is an optional flag, and a client that omits it
        # (stale cached bundle, or a hand-rolled POST) used to 500 the whole endpoint.
        # Absent means "not set", same as False - do not touch the consent votes.
        if jsonData.get("RSRP"):
            presenter.removeSingleRewindPermission()

        presenter.clearAllMoveDataV2()

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()
        rewindHostPossible = presenter.getRewindHostPossible()

        return JsonResponse(
            {
                "loadData": loadData,
                "rewindHostPossible": rewindHostPossible,
                "latestUpdate": currentGame.latestUpdate,
                "missingPlayers": presenter.getMissingPlayersNamesArray(),
            },
            safe=False,
        )
    # ENd LOAD REWIND

    elif jsonData["action"] == "updateDataFromLoadRewind":
        # A rewind may deliberately restore an older roster, but it must be the
        # roster of the snapshot the server just served - not arbitrary data.
        expected_data = currentGame.rewindTempData or currentGame.gameData
        if expected_data and jsonData.get("data"):
            starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
            expected_rosters = _fcm_roster_cards(expected_data, starting_options)
            new_rosters = _fcm_roster_cards(jsonData["data"], starting_options)
            if expected_rosters is not None and new_rosters is not None and expected_rosters != new_rosters:
                SN_sendAdminErrorMessage(
                    f"BLOCKED REWIND SAVE - EMPLOYEE LOSS - gameID: {currentGame.id} - User: {request.user.username}"
                )
                return JsonResponse({"syncError": True, "employeeLoss": True}, safe=False)

        currentGame.turn = jsonData["turn"]
        currentGame.phase = jsonData["phase"]
        presenter.setCurrentPlayersFromArrInTurnOrder(jsonData["nextPlayer"], current_player_seats=jsonData.get("nextPlayerSeats"))
        currentGame.gameData = jsonData["data"]
        currentGame.rewindTempData = ""

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        currentGame.save()

        # Send Notifications
        if len(jsonData["nextPlayer"]) > 0:
            playerListToNotify = presenter.getArrayOfIsCurrentPlayers()
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)
            if "FcmBot" in playerListToNotify:
                playerListToNotify.remove("FcmBot")
            playerListToNotify = [name for name in playerListToNotify if name not in rf.FCM_CAP3_USERNAMES]
            if len(playerListToNotify) > 0:
                presenter.sendYourTurnNotification(
                    "FCM",
                    playerListToNotify,
                    jsonData["gameID"],
                    presenter.getGameName(),
                    currentGame,
                    currentGame.latestUpdate,
                )

        return JsonResponse(
            {
                "latestUpdate": currentGame.latestUpdate,
            },
            safe=False,
        )

    elif jsonData["action"] == "adminKickout":
        if not is_game_admin(request.user):
            return JsonResponse({"error": gettext("Permissions missing")}, status=403)
        # Check if old version is older than DB version, and if so, return
        if str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            return _syncErrorResponse("FCM adminKickout - gameID:", request, currentGame, presenter, jsonData)

        _missingPlayer = _resolve_kickout_user(presenter, jsonData)
        presenter.addMissingPlayer(_missingPlayer)
        presenter.addKickedPlayer(_missingPlayer)

        # Add FCM tourney admin player
        fcm_tourney_admin = User.objects.get(username="FCMtourneyAdmin")
        GamePlayer.objects.get_or_create(
            game=currentGame,
            player=fcm_tourney_admin,
            defaults={"seat_order": currentGame.maxPlayers},
        )

        # Change host to FCM tourney admin
        currentGame.host = fcm_tourney_admin

        # Delete Rewind Data
        currentGame.rewindData = ""
        currentGame.rewindTempData = ""

        currentGame.gameData = jsonData["data"]

        newVer = (int(currentGame.latestUpdate) % 1000) + 1
        currentGame.latestUpdate = str((int(time.time()) * 1000) + newVer)

        presenter.clearAllMoveDataV2()

        currentGame.save()
        response_data = {
            "result": 2,
            "latestUpdate": currentGame.latestUpdate,
            "secondsToNextKickout": presenter.getSecondsToNextKickout(),
        }

        return JsonResponse(response_data, safe=False)

    elif jsonData["action"] == "simpleSave":
        blocked = _fcm_block_employee_loss(request, currentGame, presenter, jsonData.get("data"), currentGame.phase)
        if blocked:
            return blocked
        currentGame.gameData = jsonData["data"]
        currentGame.save()
        return JsonResponse(
            {
                "result": 2,
            },
            safe=False,
        )

    elif jsonData["action"] == "saveAndUpdateNotifictions":
        # older clients may omit latestUpdate entirely
        if "latestUpdate" in jsonData and str(jsonData["latestUpdate"]) != str(currentGame.latestUpdate):
            message = f"SYNC ERROR IN: FCM saveAndUpdateNotifictions - gameID: {currentGame.id} - User: {request.user.username} - JSON_LU: {jsonData['latestUpdate']} - DB_LU: {currentGame.latestUpdate}"
            log_expected_sync_reject(message)
            return JsonResponse({"syncError": True}, safe=False)
        blocked = _fcm_block_employee_loss(request, currentGame, presenter, jsonData.get("data"), currentGame.phase)
        if blocked:
            return blocked
        currentGame.gameData = jsonData["data"]

        starting_options = json.loads(currentGame.startingOptions) if currentGame.startingOptions else []
        trainingGame = False
        if rf.SO_TRAINING_GAME in starting_options:
            trainingGame = True

        # Send Notifications - and remove pre-data for players with illegal moves
        playerIndexesToNotify = jsonData["playerIndexesToNotify"]
        playerNames = presenter.getAllPlayersOrderedySeatInArray(False, False)
        playerListToNotify = []
        for playerIndex in playerIndexesToNotify:
            playerListToNotify.append(playerNames[playerIndex])
        for playerName in playerListToNotify:
            if not trainingGame:
                presenter.clearMoveDataForNotification(playerName, jsonData.get("referringPhase"))

        # Add players to currentPlayers
        currentPlayersArr = presenter.getArrayOfIsCurrentPlayers()
        for player in playerListToNotify:
            if player not in currentPlayersArr:
                currentPlayersArr.append(player)

        presenter.setCurrentPlayersFromArrInTurnOrder(currentPlayersArr)

        if request.user.username in playerListToNotify:
            playerListToNotify.remove(request.user.username)

        # SAVE UPDATE NOTIFICATION
        for player in list(playerListToNotify):
            ppov = presenter.seatPosition(player)
            playerNotificationSuppression = currentGame.FCMnotificationSuppression[ppov : ppov + 1]
            if playerNotificationSuppression == "1":
                playerListToNotify.remove(player)
                currentGame.FCMnotificationSuppression = currentGame.FCMnotificationSuppression[:ppov] + "0" + currentGame.FCMnotificationSuppression[ppov + 1 :]
        currentGame.save()  # persists the suppression reset; before notifying

        if len(playerListToNotify) > 0:
            presenter.sendYourTurnNotification(
                "FCM",
                playerListToNotify,
                jsonData["gameID"],
                presenter.getGameName(),
                currentGame,
                currentGame.latestUpdate,
            )

        return JsonResponse(
            {
                "result": 2,
            },
            safe=False,
        )

    logger.warning(f"* * * ERROR: {jsonData['action']} -- Game: {currentGame.gameName} -- ID: {currentGame.id}")
    return HttpResponse(status=204)  # No Content


@login_required()
def bugEntry(request):
    return shared_bug_entry(
        request,
        "FCM",
        extra_info_fn=lambda g: f"{g.startingMap} Options: {g.startingOptions if g.startingOptions else ''}",
    )


@login_required()
def sendChatMessage(request):
    return process_game_with_mutex(request, _sendChatMessage, mutex_prefix="processChat_")


@login_required()
def _sendChatMessage(request):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "sendChatMessage":
        game_id = jsonData["gameID"]
        new_entry = jsonData["newEntry"]

        try:
            currentGame = Game.objects.get(id=game_id, gameCode="FCM")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None
        presenter = cast("FCMpresenter", currentGame.presenter())

        currentChatData = []
        if currentGame.chatData:
            compressed_data = base64.b64decode(currentGame.chatData)
            unzipped = safe_gzip_decompress(compressed_data).decode("utf-8")
            currentChatData = json.loads(unzipped)
        new_entry = jsonData["newEntry"]
        if (
            not isinstance(new_entry, list)
            or len(new_entry) < 3
            or not isinstance(new_entry[2], str)
            or len(new_entry[2]) > 2000
        ):
            return JsonResponse({"error": gettext("Invalid chat entry")}, status=400)
        new_entry[0] = request.user.username
        currentChatData.insert(0, new_entry)
        currentChatData = currentChatData[:500]

        json_string = json.dumps(currentChatData, separators=(",", ":"))
        compressed_data = gzip.compress(json_string.encode("utf-8"))
        compressedChatData = base64.b64encode(compressed_data).decode("utf-8")

        currentGame.chatData = compressedChatData

        # Now add notifications to everyone except request.user
        all_usernames = [gp.player.username for gp in currentGame.players.all().select_related("player") if gp.player and gp.player.username != request.user.username]
        presenter.addChatNotifications(all_usernames)

        currentGame.save()

        return JsonResponse({"chatData": compressedChatData})

    return HttpResponse(status=204)  # No Content


@login_required()
def notes(request):
    return shared_save_notes(request, "FCM", json_key="note")


@login_required
def changeAssistance(request):
    if request.method != "PUT":
        return JsonResponse({"error": "Wrong request."}, status=400)

    jsonData = json.loads(request.body)

    if jsonData["action"] == "assistance":
        try:
            profile = Profile.objects.get(user=request.user)
            profile.showAssistance = jsonData["changeAssistance"]
            profile.save()
        except Profile.DoesNotExist:
            logger.warning(f"* * * CHANGE ASSISTANCE ERROR: Profile not found for {request.user.username}")
        except (KeyError, ValueError) as e:
            logger.warning(f"* * * CHANGE ASSISTANCE ERROR: {e} {request.user.username}")
        return JsonResponse(
            {
                "response": "ok",
            }
        )

    elif jsonData["action"] == "zoom":
        try:
            currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="FCM")
        except Game.DoesNotExist:
            raise Http404(gettext("Game does not exist")) from None
        if not _canActInGame(request, currentGame):
            return JsonResponse({"error": gettext("You are not a player in this game")}, status=403)

        playerNumber = int(jsonData["playerNumber"])
        requiredLength = 3 * currentGame.maxPlayers

        # Ensure zoomLevels string is long enough
        if len(currentGame.zoomLevels) < requiredLength:
            currentGame.zoomLevels = "200" * currentGame.maxPlayers

        # Ensure we have enough space for the player's zoom level
        while len(currentGame.zoomLevels) < (playerNumber + 1) * 3:
            currentGame.zoomLevels += "200"

        currentGame.zoomLevels = currentGame.zoomLevels[: playerNumber * 3] + jsonData["zoomLevel"] + currentGame.zoomLevels[playerNumber * 3 + 3 :]
        if jsonData["allPlayers"]:
            currentGame.zoomLevels = jsonData["zoomLevel"] * (len(currentGame.zoomLevels) // 3)
        currentGame.save()
        return JsonResponse(
            {
                "response": "ok",
            }
        )

    return HttpResponse(status=204)  # No Content


@login_required()
def gameAdmin(request):
    if not is_site_admin(request.user):
        return JsonResponse({"error": "Wrong request."}, status=400)
    return render(
        request,
        "FCM/gameAdmin.html",
        {
            "gameID": 21,
            "settingsDEBUG": config("FCM_USE_SOURCE_CODE", default=False, cast=bool),
        },
    )


@login_required()
def gameAdminGetMoveData(request):
    if not is_site_admin(request.user):
        return JsonResponse({"error": "Wrong request."}, status=400)
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)
    jsonData = json.loads(request.body)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="FCM")
    except Game.DoesNotExist:
        return render(request, "FCM/gameAdmin.html", {"gameID": 21})

    # presenter = cast("FCMpresenter", currentGame.presenter())

    # names = presenter.getAllPlayersOrderedySeatInArray(True)

    playersMoveDataArr = currentGame.presenter().getOrScaffoldAllMoveData()

    allMoveData = []
    for row in playersMoveDataArr:
        if 3 in row[1]:
            allMoveData.append([row[3], row[0]])

    return JsonResponse({"allMoveData": allMoveData})


@login_required
def FCMdata(request, dataType):
    if request.method != "POST":
        return JsonResponse({"error": "POST request required."}, status=400)

    try:
        jsonData = json.loads(request.body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"error": "Invalid JSON"}, status=400)
    if not isinstance(jsonData, dict):
        return JsonResponse({"error": "Invalid JSON"}, status=400)

    try:
        currentGame = Game.objects.get(id=jsonData["gameID"], gameCode="FCM")
    except Game.DoesNotExist:
        if dataType == 3:
            return JsonResponse({"gameDoesNotExist": True})
        raise Http404(f"Game {jsonData.get('gameID')} does not exist (Code: FCM)") from None

    presenter = cast("FCMpresenter", currentGame.presenter())

    # if dataType == 1:
    # Send game data
    #    return JsonResponse({"gameData": currentGame.gameData,
    #                        "secondsToNextKickout": presenter.getSecondsToNextKickout()} )
    if dataType == 2:
        # Remove user from notifications
        presenter.removeChatNotification(request.user)
        currentGame.save()
        return JsonResponse(
            {
                "chatData": currentGame.chatData
                # }, safe=False)
            },
            safe=True,
        )

    # Check for update comparison, and update or do nothing
    if dataType == 3:
        try:
            gameUpdate = int(jsonData["latestUpdate"])
            latestUpdate = int(currentGame.latestUpdate)
        except (ValueError, TypeError, KeyError) as e:
            SN_sendAdminErrorMessage(f"ERROR IN FCMdata: gameID: {jsonData['gameID']} Error: {e}")
            # NB this might need to be changed if the above msg is getting triggered
            specialData = False

            # Use to stop actions showing when there's already move Data
            if presenter.hasValidActualMoveData(request.user.username):
                specialData = True
            return JsonResponse(
                {
                    "latest": False,
                    "loadData": currentGame.gameData,
                    # Not used at the moment, in // comment
                    "currentPlayers": presenter.getArrayOfIsCurrentPlayers(),
                    "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                    "specialData": specialData,
                    "latestUpdate": currentGame.latestUpdate,
                    "seatPlayerNames": presenter.getSeatPlayerNames(),
                    "myName": request.user.username if request.user.is_authenticated else "",
                },
                safe=False,
            )
        if gameUpdate == latestUpdate:
            return JsonResponse({"latest": True}, safe=False)
        # Else Send game data
        specialData = False

        # Use to stop actions showing when there's already move Data
        if presenter.hasValidActualMoveData(request.user.username):
            specialData = True
        return JsonResponse(
            {
                "latest": False,
                "loadData": currentGame.gameData,
                # Not used at the moment, in // comment
                "currentPlayers": presenter.getArrayOfIsCurrentPlayers(),
                "secondsToNextKickout": presenter.getSecondsToNextKickout(),
                "specialData": specialData,
                "latestUpdate": currentGame.latestUpdate,
                "startingMap": currentGame.startingMap if currentGame.startingMap else [],
                "seatPlayerNames": presenter.getSeatPlayerNames(),
                "myName": request.user.username if request.user.is_authenticated else "",
            },
            safe=False,
        )

    return HttpResponse(status=204)  # No Content


@login_required()
def castVote(request):
    return process_game_with_mutex(request, shared_cast_vote, mutex_prefix="processTurn_")


######### Temp functions to handle data change
def load_rewind_data(currentGame):
    """Load rewind data: supports both JSON arrays and 'SPLIT' strings"""
    data = currentGame.rewindData
    if not data:
        return []

    # 1. Clean the string to check format
    clean_data = str(data).strip()

    # 2. Check if it's a JSON array (starts with '[')
    if clean_data.startswith("["):
        try:
            parsed = json.loads(clean_data)
            if isinstance(parsed, list):
                return parsed
        except json.JSONDecodeError:
            # If JSON fails, it might just be an old string that happens to start with '['
            pass

    # 3. Fallback: Split by your custom tag
    # Use a list comprehension to remove any accidental empty strings
    return [item for item in clean_data.split("'SPLIT'") if item]


@csrf_exempt
@login_required()
@require_POST
def nudgeTourneyAdmins(request):
    # Webhook lives in .env; callers post {content} with no CSRF header.
    if is_rate_limited(f"nudgeTourneyAdmins:{request.user.id}", 5, 600):
        return JsonResponse({"error": "Too many nudges"}, status=429)
    origin = request.headers.get("Origin") or request.headers.get("Referer", "")
    if origin:
        origin_host = (urlparse(origin).hostname or "").lower()
        if origin_host != request.get_host().split(":")[0].lower():
            return JsonResponse({"error": "Bad origin"}, status=403)

    try:
        jsonData = json.loads(request.body.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"error": "Invalid JSON"}, status=400)

    message = jsonData.get("content") if isinstance(jsonData, dict) else None
    if not isinstance(message, str) or not message.strip() or len(message) > 2000:
        return JsonResponse({"error": "Bad message"}, status=400)

    if SN_sendAdminErrorMessage(message, webhook_key="WEBHOOK_FCM_TOURNAMENT_ADMIN") is False:
        return JsonResponse({"status": "error"}, status=502)

    return JsonResponse({"status": "success"})
