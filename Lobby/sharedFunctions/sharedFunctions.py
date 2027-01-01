import json
import time
from collections import Counter

# from django.template.loader import render_to_string
# from django.contrib.sites.shortcuts import get_current_site
from django.utils.safestring import mark_safe
from django.utils.translation import gettext  # , activate, get_language

import Lobby.sharedFunctions.constants as rf

# from django.urls import reverse
# from django.http import HttpResponseRedirect
from Lobby.models import GamePlayer, Profile, Tournament, User

# from django.contrib import messages
# from django.core.mail import get_connection, EmailMessage
# import smtplib
# from email.mime.text import MIMEText
# from email.mime.multipart import MIMEMultipart
# from django.conf import settings
from Lobby.sharedFunctions.sharedNotifications import (
    SN_sendAdminErrorMessage,
)
from Lobby.sharedFunctions.availabilityMatchmaking import (
    availability_profile,
    build_matchup_counts,
    multigame_round_one_indices,
    multigame_round_two_indices,
    optimize_disjoint_groups,
    optimize_multigame_order,
)
from Lobby.sharedFunctions.sharedRefs import (
    SR_GAME_CODE_TITLES,
    SR_currentTurnString,
    SR_gamePaceString,
    SR_getAQYstartingOptionsHTML,
    SR_getBUSstartingOptionsHTML,
    SR_getCNSstartingOptionsHTML,
    SR_getDDLstartingOptionsHTML,
    SR_getFCMstartingOptionsHTML,
    SR_getHEXstartingOptionsHTML,
    SR_getBSLstartingOptionsHTML,
    SR_getESTstartingOptionsHTML,
    SR_getHLCstartingOptionsHTML,
    SR_getINDstartingOptionsHTML,
    SR_getKFWstartingOptionsHTML,
    SR_getLBRstartingOptionsHTML,
    SR_getNTRstartingOptionsHTML,
    SR_getPPFstartingOptionsHTML,
    SR_getPointsForPosition,
    SR_getRNBstartingOptionsHTML,
    SR_getRNBturnLimitOptionHTML,
    SR_getROWstartingOptionsHTML,
    SR_getTGZstartingOptionsHTML,
    SR_getUNDstartingOptionsHTML,
    SR_getWEBstartingOptionsHTML,
    getCleanedAndSortedRoundData,
)
from Lobby.sharedFunctions.tournyGenerator import (
    _compute_game_groups,
    multiGamePlayers4p,
    multiGamePlayersRound2,
)

from Lobby.sharedFunctions.hotStreaks import get_hot_streak

NAMES_NOT_TO_ADD_TO_NEXT_TOURNAMENT_ROUND = ["FCMtourneyAdmin", "TGZtourneyAdmin"]


def SF_getRequiredExp(gameCode):
    if gameCode == "FCM":
        return 2
    if gameCode == "HLC":
        return 1
    if gameCode == "BUS":
        return 1
    if gameCode == "TGZ":
        return 2
    if gameCode == "CNS":
        return 2
    if gameCode == "AQY":
        return 2
    if gameCode == "IND":
        return 2
    if gameCode == "KFW":
        return 2
    if gameCode == "RNB":
        return 2
    if gameCode == "ROW":
        return 2
    if gameCode == "UND":
        return 2
    return 2


def SF_hasRequiredExperience(request, gameCode, gameModel):
    from Lobby.models import Game

    shadowUser = User.objects.get(username="SHADOW")
    experienced = False

    # For Game model, query through GamePlayer
    model_games_involved = Game.objects.filter(gameCode=gameCode, gameStatus="FINISHED", players__player=request.user).exclude(players__player=shadowUser).distinct()

    exp = model_games_involved.count()
    if exp >= SF_getRequiredExp(gameCode):
        experienced = True
    return experienced


def SF_getExperiencedEligibleCodes(user):
    """Return the game codes where user has enough finished games to join Experienced games."""
    from Lobby.models import Game

    if not user or not user.is_authenticated:
        return set()

    # One row per finished game (the join only matches this user's GamePlayer row);
    # distinct() would collapse each game code to a single row and undercount.
    finished_codes = (
        Game.objects.filter(gameStatus="FINISHED", players__player=user)
        .exclude(players__player__username="SHADOW")
        .values_list("gameCode", flat=True)
    )
    counts = Counter(finished_codes)
    return {code for code, count in counts.items() if count >= SF_getRequiredExp(code)}


def SF_getGameCreationJsonReturn(gameCode, gameID):
    invite_link = f"https://www.onlineboardgamers.com/join/{gameCode}{gameID}/"
    return mark_safe(
        gettext("Your game has been created and is waiting for players<br/>Invite Link: ")
        + f"<a href='{invite_link}'>{invite_link}</a> <button class='copyGameLinkButton' onclick='copyToClipboard(`{invite_link}`, event)'>"
        + gettext("Copy Link")
        + "</button>"
    )


def SF_getMiniTournamentCreationJsonReturn(MT_ID):
    invite_link = f"https://www.onlineboardgamers.com/MiniTournament/{MT_ID}/"
    return mark_safe(
        gettext("Your Mini Tournament has been created and is waiting for players<br/>Invite Link: ")
        + f"<a href='{invite_link}'>{invite_link}</a> <button class='copyGameLinkButton' onclick='copyToClipboard(`{invite_link}`, event)'>"
        + gettext("Copy Link")
        + "</button>"
    )


def SF_buildGamePlayerContext(game):
    """
    Build player context from DB for a game. Returns a dict with:
      - all_game_players: list of GamePlayer objects
      - invited_users: list of User objects
    Callers with prefetched data can skip this and build the dict directly.
    """
    return {
        "all_game_players": list(game.players.all().select_related("player")),
        "invited_users": list(game.invitedPlayers.all()),
    }


def SF_serializeGame(game, user, player_context):
    """
    Pure serialization — no DB queries (except HLC/RNB myMove edge cases).
    Requires a player_context dict from SF_buildGamePlayerContext or equivalent.
    """
    game_code = game.gameCode

    all_game_players = player_context["all_game_players"]
    invited_usernames = [u.username for u in player_context["invited_users"]]

    all_players = [gp.player for gp in all_game_players if gp.player]
    all_usernames = [p.username for p in all_players]
    all_ids = {p.id for p in all_players}
    missing_ids = {gp.player.id for gp in all_game_players if gp.is_missing and gp.player}
    chat_notify_ids = {gp.player.id for gp in all_game_players if gp.has_chat_notification and gp.player}
    pending_finish_ids = {gp.player.id for gp in all_game_players if gp.is_pending_finish and gp.player}

    # Get current players from is_current flag
    current_player_usernames = [gp.player.username for gp in all_game_players if gp.is_current and gp.player]
    current_players_str = ", ".join(current_player_usernames)

    # Winner from GamePlayer
    winner_gp = next((gp for gp in all_game_players if gp.winner), None)
    winner_str = winner_gp.player.username if (winner_gp and winner_gp.player) else ""

    # 3. Timing Calculation
    now = int(time.time())
    ref_time = int(game.latestUpdate) // 1000 if game.gameStatus == "ACTIVE" else int(game.created) // 1000
    elapsed = max(0, now - ref_time)

    d, rem = divmod(elapsed, 86400)
    h, rem = divmod(rem, 3600)
    m, s = divmod(rem, 60)
    elapsed_str = f"{f'{d}d ' if d else ''}{f'{h}h ' if h else ''}{f'{m}min ' if m else ''}{s}s"

    # 4. MyMove & Involved Logic
    is_my_move = False
    if user and game.gameStatus == "ACTIVE":
        current_usernames = {u.strip() for u in current_players_str.split(",") if u.strip()} if current_players_str else set()
        # An empty current list means nobody is on turn, not that it is everyone's move
        is_my_move = bool(current_players_str) and (user.username in current_usernames or any(s in current_usernames for s in rf.SHADOW_USERNAMES))

        # For HLC Build Factory, submitted players are not "my move", and they
        # see only their own name dropped - everyone else stays current so no
        # early submission is leaked
        if game_code == "HLC" and game.phase == 3 and (is_my_move or user.username in current_player_usernames) and game.presenter().hasMoveData(user.username):
            is_my_move = False
            if user.username in current_player_usernames:
                current_player_usernames = [u for u in current_player_usernames if u != user.username]
                current_players_str = ", ".join(current_player_usernames)
        if game_code == "RNB" and is_my_move and not game.presenter().quickIsMyMove(user.username):
            is_my_move = False

    is_involved = user.id in all_ids and user.id not in missing_ids if user else False

    # RNB: an offer waiting for this player; trade indices count seat-ordered, non-missing players as the trade endpoints do
    trade_notification = False
    if is_involved and game_code == "RNB" and game.gameStatus == "ACTIVE" and game.playerTradeData:
        from RNB.views import _decompress_rnb_trade_data

        seat_names = [gp.player.username for gp in all_game_players if gp.player and not gp.is_missing]
        if user.username in seat_names:
            seat = seat_names.index(user.username)
            trade_notification = any(trade[1] == seat for trade in _decompress_rnb_trade_data(game.playerTradeData)["playerTrades"])

    # 5. Shadow/Delete Logic
    is_training_game = any(name in all_usernames for name in rf.SHADOW_USERNAMES) or game.maxPlayers == 1
    is_solo_ai_game = (
        game_code in ("LBR", "PPF")
        and not invited_usernames
        and len(all_game_players) == game.maxPlayers
        and any(gp.is_ai for gp in all_game_players)
        and sum(1 for gp in all_game_players if gp.player and not gp.is_ai) == 1
    )
    if game_code == "LBR" and is_solo_ai_game and game.gameStatus == "ACTIVE" and user and is_involved:
        # The solo human runs the browser AI, so its turns are still their game to open.
        if any(gp.player_id == user.id and not gp.is_ai and not gp.is_kicked for gp in all_game_players):
            is_my_move = True
    is_deleteable = (is_training_game or is_solo_ai_game) and (user == game.creator if user else False)

    creator = game.creator.username if game.creator else "Unknown Creator"
    if creator == "Unknown Creator":
        SN_sendAdminErrorMessage(f"Unknown creator for game {game.gameCode} {game.id}")

    gameName = getattr(game, "gameName", "Unknown Game")
    if gameName == "":
        gameName = f"[{creator}'s Game]"

    # Handle both JSON array format and legacy comma-separated string format
    if game.startingOptions:
        try:
            startingOptionsArr = json.loads(game.startingOptions)
        except (json.JSONDecodeError, ValueError):
            # Legacy format: comma-separated string like "21,200,21001"
            try:
                startingOptionsArr = [int(x.strip()) for x in game.startingOptions.split(",") if x.strip()]
            except (ValueError, AttributeError):
                startingOptionsArr = []
    else:
        startingOptionsArr = []

    isLearningGame = False
    isExperiencedGame = False

    # Check for both string and integer values (FCM/HLC/BUS use strings, others use integers)
    if 110 in startingOptionsArr:
        isLearningGame = True
    if 120 in startingOptionsArr:
        isExperiencedGame = True

    experienced_eligible_codes = player_context.get("experienced_eligible_codes")
    userCanJoinExperienced = (
        game_code in experienced_eligible_codes
        if experienced_eligible_codes is not None
        else True
    )

    team_setup_pending = False
    if game_code == "RNB" and game.gameStatus in ("WAITING", "AVAILABLE", "PRIVATE") and user and getattr(user, "is_authenticated", False):
        from RNB import RNBconstants as rfRNB

        host_id = getattr(game, "host_id", None)
        creator_id = getattr(game, "creator_id", None)
        host_is_creator = bool(host_id and creator_id and host_id == creator_id)
        if host_is_creator and rfRNB.SO_TEAM_GAME in startingOptionsArr:
            active_team_players = [gp for gp in all_game_players if gp.player and not gp.is_kicked and not gp.is_missing]
            host_is_playing = any(gp.player_id == host_id for gp in active_team_players)
            team_setup_pending = host_is_playing and len(active_team_players) == game.maxPlayers
    team_setup_ready = team_setup_pending and user.id == getattr(game, "host_id", None)

    startingOptionsHTML = ""
    if game_code == "FCM":
        startingOptionsHTML = SR_getFCMstartingOptionsHTML(startingOptionsArr)
    if game_code == "HLC":
        startingOptionsHTML = SR_getHLCstartingOptionsHTML(startingOptionsArr)
    if game_code == "BUS":
        startingOptionsHTML = SR_getBUSstartingOptionsHTML(startingOptionsArr)
    if game_code == "TGZ":
        startingOptionsHTML = SR_getTGZstartingOptionsHTML(startingOptionsArr)
    if game_code == "CNS":
        startingOptionsHTML = SR_getCNSstartingOptionsHTML(startingOptionsArr)
    if game_code == "AQY":
        startingOptionsHTML = SR_getAQYstartingOptionsHTML(startingOptionsArr)
    if game_code == "IND":
        startingOptionsHTML = SR_getINDstartingOptionsHTML(startingOptionsArr)
    if game_code == "KFW":
        startingOptionsHTML = SR_getKFWstartingOptionsHTML(startingOptionsArr)
    if game_code == "WEB":
        startingOptionsHTML = SR_getWEBstartingOptionsHTML(startingOptionsArr)
    if game_code == "HEX":
        startingOptionsHTML = SR_getHEXstartingOptionsHTML(startingOptionsArr)
    if game_code == "BSL":
        startingOptionsHTML = SR_getBSLstartingOptionsHTML(startingOptionsArr)
    if game_code == "EST":
        startingOptionsHTML = SR_getESTstartingOptionsHTML(startingOptionsArr)
    if game_code == "ROW":
        startingOptionsHTML = SR_getROWstartingOptionsHTML(startingOptionsArr)
    if game_code == "UND":
        startingOptionsHTML = SR_getUNDstartingOptionsHTML(startingOptionsArr)
    if game_code == "DDL":
        startingOptionsHTML = SR_getDDLstartingOptionsHTML(startingOptionsArr)
    if game_code == "RNB":
        startingOptionsHTML = SR_getRNBstartingOptionsHTML(startingOptionsArr)
        startingOptionsHTML += SR_getRNBturnLimitOptionHTML(game.startingMap)
    if game_code == "LBR":
        startingOptionsHTML = SR_getLBRstartingOptionsHTML(startingOptionsArr)
    if game_code == "NTR":
        startingOptionsHTML = SR_getNTRstartingOptionsHTML(startingOptionsArr)
    if game_code == "PPF":
        startingOptionsHTML = SR_getPPFstartingOptionsHTML(startingOptionsArr)



    # Compute kickout inline using already-extracted data to avoid extra queries
    current_username = current_players_str.split(", ")[0] if current_players_str else ""
    if game_code == "HLC" and game.phase == 3:
        # The flexi ledger belongs to the head of the factory queue, not seat order
        hlcCurrent = game.presenter().getArrayOfIsCurrentPlayers()
        current_username = hlcCurrent[0] if hlcCurrent else current_username
    flexi_seconds_used = next(
        (gp.flexiSecondsUsed for gp in all_game_players if gp.player and gp.player.username == current_username),
        0,
    )
    kickoutRequiredNum = SF_kickoutRequired(
        game.gameStatus,
        all_usernames,
        game.latestUpdate,
        game.kickoutDuration,
        flexi_seconds_used,
    )

    return {
        "hotStreak": get_hot_streak(game) if user and user.is_authenticated and user.profile.hotStreakEnabled and game.maxPlayers > 1 and not any(name in rf.SHADOW_USERNAMES for name in all_usernames) else None,
        "gameID": game.id,
        "gameName": gameName,
        "gameTitle": str(SR_GAME_CODE_TITLES.get(game_code, game_code)),
        "gameDescription": game.gameDescription,
        "creator": creator,
        "allPlayers": all_usernames,
        "invitedPlayers": invited_usernames,
        "winner": winner_str,
        "myMove": is_my_move,
        "involvedPlayer": is_involved,
        "chatNotification": user.id in chat_notify_ids if user else False,
        "tradeNotification": trade_notification,
        "pendingFinish": user.id in pending_finish_ids if user else False,
        "latestUpdateElapsedTimeString": elapsed_str,
        "deleteableGame": is_deleteable,
        "gameStatus": game.gameStatus,
        "gameCode": game_code,
        "currentTurn": SR_currentTurnString(game_code, game.turn, game.phase),
        "kickoutDuration": game.kickoutDuration,
        "created": game.created,
        "learningGame": isLearningGame,
        "experiencedGame": isExperiencedGame,
        "userCanJoinExperienced": userCanJoinExperienced,
        "experiencedRequiredGames": SF_getRequiredExp(game_code),
        "maxPlayers": game.maxPlayers,
        "startingOptionsHTML": startingOptionsHTML,
        "teamSetupPending": team_setup_pending,
        "teamSetupReady": team_setup_ready,
        "pace": SR_gamePaceString(game.gamePace, game.kickoutDuration),
        "startingMap": game.startingMap if hasattr(game, "startingMap") else "",
        "latestUpdate": game.latestUpdate,
        "currentPlayers": current_players_str,
        "currentPlayersSplit": [u for u in current_player_usernames],
        "currentPlayersOnlyOthers": ", ".join([u for u in current_player_usernames if u != (user.username if user else None)]),
        "kickoutRequiredNum": kickoutRequiredNum,
    }


def SF_fastSerializeGame(game, user, experienced_eligible_codes=None):
    """Convenience wrapper: builds player context from DB, then serializes."""
    player_context = SF_buildGamePlayerContext(game)
    if experienced_eligible_codes is not None:
        player_context["experienced_eligible_codes"] = experienced_eligible_codes
    return SF_serializeGame(game, user, player_context)
    # "currentPlayers": self.currentPlayers,
    # "kickoutRequiredNum": kickoutRequiredNum,
    # "remainingPlayers": remainingPlayers,


def SF_updateFlexiTime(game, latestUpdate, now, currentUsername, kickoutDuration):
    secondsSinceUpdate = int((now - int(latestUpdate)) / 1000)
    ##### DEBUG #######
    # secondsSinceUpdate += 24*60*60

    # If there is no flexi time used, just return
    # Check Kickout in Mins
    flexUsed = 0
    if kickoutDuration < 50:
        return
    # Now check 12 hrs
    elif kickoutDuration == 50:
        flexUsed = secondsSinceUpdate - (12 * 60 * 60)
    # Now check kickout in days
    elif kickoutDuration >= 100:
        flexUsed = secondsSinceUpdate - (int(kickoutDuration / 100) * 60 * 60 * 24)

    if flexUsed <= 0:
        return

    gp = game.players.filter(player__username=currentUsername).first()
    if not gp:
        return
    gp.flexiSecondsUsed += int(flexUsed)
    gp.save(update_fields=["flexiSecondsUsed"])


def SF_getRemainingFlexiSeconds(flexiSecondsUsed):
    """Remaining Flexi-Time bank for one player in this game."""
    return max(0, (24 * 60 * 60) - int(flexiSecondsUsed or 0))


def SF_formatSecondsHHMM(seconds):
    seconds = max(0, int(seconds))
    return f"{seconds // 3600:02d}:{(seconds % 3600) // 60:02d}"


def SF_kickoutRequired(
    gameStatus,
    allPlayers,
    latestUpdate,
    kickoutDuration,
    flexiSecondsUsed,
):
    FLEXI_SECONDS = 60 * 60 * 24

    if gameStatus != "ACTIVE":
        return 0
    if any(username in allPlayers for username in rf.SHADOW_USERNAMES):
        return 0
    secondsSinceUpdate = (int(time.time()) * 1000 - int(latestUpdate)) / 1000

    ##### DEBUG #######
    # secondsSinceUpdate += 24*60*60
    ##### DEBUG #######

    individualCheckRequired = False
    # Check Kickout in Mins
    if kickoutDuration < 50:
        # For blitz minutes, subtract 10 seconds in comparison
        if secondsSinceUpdate - 10 > ((kickoutDuration) * 60):
            return 2

    # Now check 12 hrs
    elif kickoutDuration == 50:
        if secondsSinceUpdate > (12 * 60 * 60):
            individualCheckRequired = True

    # NOW CHECK FOR KICKOUT IN DAYS
    elif kickoutDuration >= 100:
        kickoutInDays = int(kickoutDuration / 100)
        # TODO: allow extra kickout time for mini/main T's
        # if relatedTournament != None and turn == 0 and phase == 0:
        #    kickoutInDays = 3
        # if secondsSinceUpdate > 10:
        # if secondsSinceUpdate > kickoutDuration:
        if secondsSinceUpdate > (kickoutInDays * 60 * 60 * 24):
            individualCheckRequired = True
    if individualCheckRequired:
        # Any extra 24hrs must be a kickout
        if kickoutDuration == 50 and secondsSinceUpdate > (12 * 60 * 60) + FLEXI_SECONDS or kickoutDuration >= 100 and secondsSinceUpdate > (int(kickoutDuration / 100) * 60 * 60 * 24) + FLEXI_SECONDS:
            return 2
        # Otherwise, need to interrogate the player's flexi bank
        usedSeconds = int(flexiSecondsUsed or 0)
        # So need to check whether used seconds + difference
        total_elasped_time = secondsSinceUpdate + usedSeconds
        if kickoutDuration == 50 and total_elasped_time > (12 * 60 * 60) + FLEXI_SECONDS or kickoutDuration >= 100 and total_elasped_time > (int(kickoutDuration / 100) * 60 * 60 * 24) + FLEXI_SECONDS:
            return 2
        return 1

    # ("no check")
    return 0


def SF_getSecondsToNextKickout(latestUpdate, kickoutDuration):
    startPeriodinSeconds = int(latestUpdate) / 1000
    durationPeriodInSeconds = 9999999
    if kickoutDuration < 50:
        durationPeriodInSeconds = kickoutDuration * 60
    elif kickoutDuration == 50:
        durationPeriodInSeconds = 12 * 60 * 60
    elif kickoutDuration >= 100:
        durationPeriodInSeconds = int(kickoutDuration / 100) * 60 * 60 * 24
    endPeriod = startPeriodinSeconds + (durationPeriodInSeconds)
    secondsToNextKickout = (int(endPeriod)) - (int(time.time()))
    return secondsToNextKickout


def SF_TGZadvancedOptions(request):
    _startingOptions = []
    gods = [90]
    customVR = [91]
    specVR = [92, 6, 1, 1, 3, 2]
    specVR_ORIGINAL = [92, 6, 1, 1, 3, 2]
    useCustomVr = False
    useSpecVR = False

    gods_mapping = {
        "shadipinyi": (4, "VRgod0"),
        "elegua": (4, "VRgod1"),
        "dziva": (2, "VRgod2"),
        "eshu": (4, "VRgod3"),
        "gu": (4, "VRgod4"),
        "obatala": (7, "VRgod5"),
        "atete": (5, "VRgod6"),
        "tsuiGoab": (3, "VRgod7"),
        "anansi": (5, "VRgod8"),
        "qamata": (2, "VRgod9"),
        "engai": (5, "VRgod10"),
        "xango": (-2, "VRgod11"),
        # Schism
        "agwu_nsi": (5, "VRgod12"),
        "aja": (3, "VRgod13"),
        "aje_shaluga": (4, "VRgod14"),
        "alajire": (2, "VRgod15"),
        "anyanwu": (6, "VRgod16"),
        "ekwensu": (0, "VRgod17"),
        "ogun": (3, "VRgod18"),
        "ovia": (4, "VRgod19"),
        "oya": (6, "VRgod20"),
        "simbi": (2, "VRgod21"),
        "tiurakh": (7, "VRgod22"),
        "yemoja": (4, "VRgod23"),
    }

    specVR_mapping = {
        "VRherd": 1,
        "VRnomads": 2,
        "VRrain": 3,
        "VRshaman": 4,
        "VRbuilder": 5,
    }

    for god_key, (value, vr_key) in gods_mapping.items():
        if god_key in request.POST:
            gods.append(int(request.POST[god_key]))
            customVR.append(int(request.POST[vr_key]))
            if int(request.POST[vr_key]) != value:
                useCustomVr = True

    for spec_key, _value in specVR_mapping.items():
        if spec_key in request.POST:
            specVR[specVR_mapping[spec_key]] = int(request.POST[spec_key])
            if int(request.POST[spec_key]) != specVR_ORIGINAL[specVR_mapping[spec_key]]:
                useSpecVR = True

    _startingOptions.append(gods)
    if useCustomVr:
        _startingOptions.append(customVR)
    if useSpecVR:
        _startingOptions.append(specVR)

    return _startingOptions


# def SF_TGZadvancedOptions(request):
#    _startingOptions = []
#    gods = [90]
#    customVR = [91]
#    specVR = [92, 6, 1, 1, 3, 2]
#    useCustomVr = False
#    useSpecVR = False

#    if "shadipinyi" in request.POST:
#        gods.append(int(request.POST["shadipinyi"]))
#        customVR.append(int(request.POST["VRgod0"]))
#        if int(request.POST["VRgod0"]) != 4:
#            useCustomVr = True
#    if "elegua" in request.POST:
#        gods.append(int(request.POST["elegua"]))
#        customVR.append(int(request.POST["VRgod1"]))
#        if int(request.POST["VRgod1"]) != 4:
#            useCustomVr = True
#    if "dziva" in request.POST:
#        gods.append(int(request.POST["dziva"]))
#        customVR.append(int(request.POST["VRgod2"]))
#        if int(request.POST["VRgod2"]) != 2:
#            useCustomVr = True
#    if "eshu" in request.POST:
#        gods.append(int(request.POST["eshu"]))
#        customVR.append(int(request.POST["VRgod3"]))
#        if int(request.POST["VRgod3"]) != 4:
#            useCustomVr = True
#    if "gu" in request.POST:
#        gods.append(int(request.POST["gu"]))
#        customVR.append(int(request.POST["VRgod4"]))
#        if int(request.POST["VRgod4"]) != 4:
#            useCustomVr = True
#    if "obatala" in request.POST:
#        gods.append(int(request.POST["obatala"]))
#        customVR.append(int(request.POST["VRgod5"]))
#        if int(request.POST["VRgod5"]) != 7:
#            useCustomVr = True
#    if "atete" in request.POST:
#        gods.append(int(request.POST["atete"]))
#        customVR.append(int(request.POST["VRgod6"]))
#        if int(request.POST["VRgod6"]) != 5:
#            useCustomVr = True
#    if "tsuiGoab" in request.POST:
#        gods.append(int(request.POST["tsuiGoab"]))
#        customVR.append(int(request.POST["VRgod7"]))
#        if int(request.POST["VRgod7"]) != 3:
#            useCustomVr = True
#    if "anansi" in request.POST:
#        gods.append(int(request.POST["anansi"]))
#        customVR.append(int(request.POST["VRgod8"]))
#        if int(request.POST["VRgod8"]) != 5:
#            useCustomVr = True
#    if "qamata" in request.POST:
#        gods.append(int(request.POST["qamata"]))
#        customVR.append(int(request.POST["VRgod9"]))
#        if int(request.POST["VRgod9"]) != 2:
#            useCustomVr = True
#    if "engai" in request.POST:
#        gods.append(int(request.POST["engai"]))
#        customVR.append(int(request.POST["VRgod10"]))
#        if int(request.POST["VRgod10"]) != 5:
#            useCustomVr = True
#    if "xango" in request.POST:
#        gods.append(int(request.POST["xango"]))
#        customVR.append(int(request.POST["VRgod11"]))
#        if int(request.POST["VRgod11"]) != -2:
#            useCustomVr = True

#    if "VRherd" in request.POST:
#        specVR[1] = int(request.POST["VRherd"])
#        if int(request.POST["VRherd"]) != 6:
#            useSpecVR = True
#    if "VRnomads" in request.POST:
#        specVR[2] = int(request.POST["VRnomads"])
#        if int(request.POST["VRnomads"]) != 1:
#            useSpecVR = True
#    if "VRrain" in request.POST:
#        specVR[3] = int(request.POST["VRrain"])
#        if int(request.POST["VRrain"]) != 1:
#            useSpecVR = True
#    if "VRshaman" in request.POST:
#        specVR[4] = int(request.POST["VRshaman"])
#        if int(request.POST["VRshaman"]) != 3:
#            useSpecVR = True
#    if "VRbuilder" in request.POST:
#        specVR[5] = int(request.POST["VRbuilder"])
#        if int(request.POST["VRbuilder"]) != 2:
#            useSpecVR = True

#    _startingOptions.append(gods)
#    if useCustomVr:
#        _startingOptions.append(customVR)
#    if useSpecVR:
#        _startingOptions.append(specVR)

#    return _startingOptions


######################################
#
#   MAIN/MINI TOURNAMENTS COMMON FUNCTIONS
#
######################################


def SF_renameTournamentPlayer(old_username, new_username):
    """Replace a renamed player in in-progress tournament JSON.

    Finished tournaments keep the names used at the time. This runs inside the
    username-change transaction, so a failure rolls the username change back.
    """
    for tournament in Tournament.objects.filter(tournamentStatus="IP").iterator():
        update_fields = []

        if tournament.tournamentPointsData:
            points = json.loads(tournament.tournamentPointsData)
            points_changed = False
            if tournament.tournamentType == "MG":
                for round_data in points:
                    for row in round_data:
                        if row and row[0] == old_username:
                            row[0] = new_username
                            points_changed = True
            else:
                for row in points:
                    if row and row[0] == old_username:
                        row[0] = new_username
                        points_changed = True
            if points_changed:
                tournament.tournamentPointsData = json.dumps(points)
                update_fields.append("tournamentPointsData")

        if tournament.tournamentSideData:
            side_data = json.loads(tournament.tournamentSideData)
            side_changed = False
            for row in side_data:
                if row and row[0] == old_username:
                    row[0] = new_username
                    side_changed = True
            if side_changed:
                tournament.tournamentSideData = json.dumps(side_data)
                update_fields.append("tournamentSideData")

        if tournament.tournamentProgressionData:
            progression = json.loads(tournament.tournamentProgressionData)
            progression_changed = False
            for round_data in progression:
                for row in round_data:
                    if not row:
                        continue
                    if row[0] == "BYEPLAYERS":
                        for index in range(1, len(row)):
                            if row[index] == old_username:
                                row[index] = new_username
                                progression_changed = True
                        continue
                    if isinstance(row[0], list):
                        for index, player in enumerate(row[0]):
                            if player == old_username:
                                row[0][index] = new_username
                                progression_changed = True
                    if len(row) > 2 and isinstance(row[2], list):
                        for index, winner in enumerate(row[2]):
                            if winner == old_username:
                                row[2][index] = new_username
                                progression_changed = True
            if progression_changed:
                tournament.tournamentProgressionData = json.dumps(progression)
                update_fields.append("tournamentProgressionData")

        if tournament.winnersData:
            winners = json.loads(tournament.winnersData)
            winners_changed = False
            for group in winners:
                if isinstance(group, list):
                    for index, player in enumerate(group):
                        if player == old_username:
                            group[index] = new_username
                            winners_changed = True
            if winners_changed:
                tournament.winnersData = json.dumps(winners)
                update_fields.append("winnersData")

        if update_fields:
            tournament.save(update_fields=update_fields)


def SF_startAnyTournament(request, tournamentObj):
    if tournamentObj.tournamentCategory == "Mini":
        tournamentObj.invitedPlayers.clear()

    ######### COMMON TO ALL TOURNYS ##########
    tournamentObj.tournamentStatus = "IP"
    allPlayersList = list(tournamentObj.startingPlayers.all().order_by("?").values_list("username", flat=True))

    # Add everyone to nextRoundPlayers
    for player in allPlayersList:
        tournamentObj.nextRoundPlayers.add(User.objects.get(username=player))

    tournamentObj.tournamentProgressionData = json.dumps([])
    tournamentObj.tournamentPointsData = json.dumps([])

    if tournamentObj.tournamentType == "TL":
        allPlayersList = list(tournamentObj.startingPlayers.all().order_by("?").values_list("username", flat=True))
        livesList = []
        for playerName in allPlayersList:
            livesList.append([playerName, 2])
        tournamentObj.tournamentSideData = json.dumps(livesList)

    if tournamentObj.tournamentType == "RR" or tournamentObj.tournamentType == "TL" or tournamentObj.tournamentType == "PT" or tournamentObj.tournamentType == "MG":
        allPlayersList = list(tournamentObj.startingPlayers.all().order_by("?").values_list("username", flat=True))
        pointsList = []
        for playerName in allPlayersList:
            if tournamentObj.tournamentType == "MG":
                # Name, played, wins (then TieBreaker to come)
                pointsList.append([playerName, 0, 0])
            else:
                pointsList.append([playerName, 0])

        if tournamentObj.tournamentType == "MG":
            # dump inside a round 1 array
            tournamentObj.tournamentPointsData = json.dumps([pointsList])
        else:
            tournamentObj.tournamentPointsData = json.dumps(pointsList)

    start_next_any_tournament_round(request, tournamentObj, None, [], [])

    tournamentObj.save()
    return


# Because the next round players for MG tournaments cannot always be determined
# until all TB's and results are in, we cannot add players as we go.
# Therefore, next round players need to be added here JUST BEFORE starting the next round
def setNextRoundMultiGamePlayers(tournamentObj):
    allPlayersList = list(tournamentObj.nextRoundPlayers.all().order_by("?").values_list("username", flat=True))
    # First round has ALREADY added everyone. Just return
    if len(allPlayersList) > 0:
        return
    # So now next round is empty. So for Second round add top 14. 3rd round add top 2 from each group
    TPDA = json.loads(tournamentObj.tournamentProgressionData)
    # If we have had 3 rounds, then the tournament is over
    if len(TPDA) == 3:
        return
    pointsList = json.loads(tournamentObj.tournamentPointsData)
    if len(TPDA) == 1:
        # Get 14 players for round 2
        playersData = []
        previousRound = pointsList[-1]
        for row in previousRound:
            name, played, wins = row[0], row[1], row[2]
            tb = sorted(row[3:], reverse=True)  # sort existing TBs descending
            tb += [[-float("inf"), -1]] * (4 - len(tb))  # pad if needed (optional)
            normalized_row = [name, played, wins] + tb[:4]  # keep only top 4
            playersData.append(normalized_row)
        playersData.sort(key=lambda r: (-r[2], -r[3][0], -r[4][0], -r[5][0], -r[6][0], r[0]))

        playersData = playersData[:14]
        for i in range(14):
            tournamentObj.nextRoundPlayers.add(User.objects.get(username=playersData[i][0]))

        # Set up the points data for Round 2
        tournamentPointsData = json.loads(tournamentObj.tournamentPointsData)

        A = playersData[0::2]  # 0,2,4,6,8,10,12
        B = playersData[1::2]  # 1,3,5,7,9,11,13

        pointsList = []
        for row in A:
            # Name, played, wins (then TB to come)
            pointsList.append([row[0], 0, 0])
        for row in B:
            # Name, played, wins (then TB to come)
            pointsList.append([row[0], 0, 0])

        # dump inside a round 12array
        tournamentPointsData.append(pointsList)
        tournamentObj.tournamentPointsData = json.dumps(tournamentPointsData)

        tournamentObj.save()

    elif len(TPDA) == 2:
        # Get the 4 finalists
        previousRound = pointsList[-1]
        groupA = previousRound[:7]
        groupB = previousRound[7:]
        groupAclean = getCleanedAndSortedRoundData(groupA)
        groupBclean = getCleanedAndSortedRoundData(groupB)
        finalists = [
            groupAclean[0][0],
            groupBclean[0][0],
            groupAclean[1][0],
            groupBclean[1][0],
        ]
        for player in finalists:
            tournamentObj.nextRoundPlayers.add(User.objects.get(username=player))

        # Set up the points data for Round 3
        tournamentPointsData = json.loads(tournamentObj.tournamentPointsData)

        pointsList = []
        for player in finalists:
            # Name, played, wins (then TB to come)
            pointsList.append([player, 0, 0])

        # dump inside a round 12array
        tournamentPointsData.append(pointsList)
        tournamentObj.tournamentPointsData = json.dumps(tournamentPointsData)

        tournamentObj.save()


def start_next_any_tournament_round(
    request,
    tournamentObj,
    _currentGame,
    _winnerArray,
    _finalPositionNamesAndScore,
):
    from AQY.common import create_aqy_game
    from BUS.common import create_bus_game
    from CNS.common import create_cns_game
    from FCM.common import create_fcm_game
    from HLC.common import create_hlc_game
    from IND.common import create_ind_game
    from KFW.common import create_kfw_game
    from LBR.common import create_lbr_game
    from NTR.common import create_ntr_game
    from RNB.common import create_rnb_game
    from TGZ.common import create_tgz_game
    from ROW.common import create_row_game
    from URR.common import create_urr_game
    from WEB.common import create_web_game
    from BSL.common import create_bsl_game
    from EST.common import create_est_game
    from HEX.common import create_hex_game

    # MG tournaments don't add next round players dynamically
    # End T check checks for not enough next round players
    # So need to add players here first to prevent tournament stopping early
    if tournamentObj.tournamentType == "MG":
        setNextRoundMultiGamePlayers(tournamentObj)

    if SF_checkForAnyTournamentEnd(tournamentObj) is True:
        SF_endAnyTournament(
            request,
            tournamentObj,
            _currentGame,
            _winnerArray,
            _finalPositionNamesAndScore,
        )
        tournamentObj.save()
        return

    ret = SF_createNextRoundGamesSetup(tournamentObj)

    # Clear nextRoundPlayers for the end of the next round
    # -- gamePlayers have now been returned in ret
    tournamentObj.nextRoundPlayers.clear()

    # Scaffold the round data. Add bye players, then add each game entry
    roundData = []

    # First, handle byes
    byePlayers = ret["byePlayers"]
    if len(byePlayers) > 0:
        roundData.append(["BYEPLAYERS"] + byePlayers)
        byePoints = 1
        if tournamentObj.tournamentType == "PT":
            byePoints = SR_getPointsForPosition(99, tournamentObj.maxGamePlayers)
        pointsList = json.loads(tournamentObj.tournamentPointsData)
        for byePlayer in byePlayers:
            # Add bye players to next round
            tournamentObj.nextRoundPlayers.add(User.objects.get(username=byePlayer))
            # Update points for byes
            if tournamentObj.tournamentType in ["RR", "TL", "PT"]:
                for playerData in pointsList:
                    if playerData[0] == byePlayer:
                        playerData[1] += byePoints
                        break
        tournamentObj.tournamentPointsData = json.dumps(pointsList)

    # Start the games
    gamesPlayers = ret["gamesPlayers"]
    ### MOVE TO RET ????
    roundNumberString = ret["roundNumberString"]
    # Remove existing tournament name prefix to prevent duplication
    # TODO: remove this hack. Check what
    if roundNumberString.startswith(f"[{tournamentObj.tournamentName}] "):
        roundNumberString = roundNumberString[len(f"[{tournamentObj.tournamentName}] ") :]
    tournamentGameName = f"[{tournamentObj.tournamentName}] {roundNumberString}"
    for i, currentPlayers in enumerate(gamesPlayers):
        if tournamentObj.tournamentType == "MG":
            # NB the roundNumberString is whateber comes after [tourneyName] (and a space)
            # So eg - R2-A1/B1/R1-1
            if len(gamesPlayers) == 1:
                tournamentGameName = f"[{tournamentObj.tournamentName}] Final"
            elif len(gamesPlayers) == 14:
                gameNames = [
                    "A1",
                    "A2",
                    "A3",
                    "A4",
                    "A5",
                    "A6",
                    "A7",
                    "B1",
                    "B2",
                    "B3",
                    "B4",
                    "B5",
                    "B6",
                    "B7",
                ]
                tournamentGameName = f"[{tournamentObj.tournamentName}] R2 - {gameNames[i]}"
            else:
                tournamentGameName = f"[{tournamentObj.tournamentName}] R1 - {i + 1}"
        ## END MOVE TO RET???

        if tournamentObj.gameCode == "FCM":
            newGameID = create_fcm_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "HLC":
            newGameID = create_hlc_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "BUS":
            newGameID = create_bus_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "TGZ":
            newGameID = create_tgz_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "AQY":
            newGameID = create_aqy_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "IND":
            newGameID = create_ind_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "RNB":
            newGameID = create_rnb_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "CNS":
            newGameID = create_cns_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "WEB":
            newGameID = create_web_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "KFW":
            newGameID = create_kfw_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "LBR":
            newGameID = create_lbr_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "NTR":
            newGameID = create_ntr_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "ROW":
            newGameID = create_row_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "URR":
            newGameID = create_urr_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "HEX":
            newGameID = create_hex_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "BSL":
            newGameID = create_bsl_game(request, tournamentObj, tournamentGameName, currentPlayers)
        elif tournamentObj.gameCode == "EST":
            newGameID = create_est_game(request, tournamentObj, tournamentGameName, currentPlayers)
        else:
            # LEGACY CODE FOR SEPERARTE TOURNAMENT MODELS
            # THIS WILL FAIL! THIS FUNCTION NO LONGER EXISTS
            # But leave it here to force a fail and alert me with a 500 error
            newGameID = tournamentObj.createTournamentGame(request, roundNumberString, currentPlayers)
        roundData.append([currentPlayers, newGameID, [], tournamentGameName])

    # Save round data
    if roundData:
        tournamentProgressionDataArray = json.loads(tournamentObj.tournamentProgressionData)
        tournamentProgressionDataArray.append(roundData)
        tournamentObj.tournamentProgressionData = json.dumps(tournamentProgressionDataArray)

    tournamentObj.save()


def _get_rounds_tournament_leaders(tournamentObj):
    tournamentField = "game__relatedMainTournament" if tournamentObj.tournamentCategory == "Main" else "game__relatedMiniTournament"
    kickedPlayers = set(GamePlayer.objects.filter(is_kicked=True, **{tournamentField: tournamentObj}).values_list("player__username", flat=True))
    # Old scores stay in the standings, but a kicked player cannot enter another game.
    pointsList = [row for row in json.loads(tournamentObj.tournamentPointsData) if row[0] not in kickedPlayers]
    if not pointsList:
        return []
    maxPoints = max(row[1] for row in pointsList)
    return [row[0] for row in pointsList if row[1] == maxPoints]


# Pass in a tournament. Returns an object of { gamesPlayers: [[p1, p2...], [p5,p6...]], byePlayers: [p3, p4] }
def SF_createNextRoundGamesSetup(tournamentObj):
    ret = {}
    byePlayers = []
    gamesPlayers = []

    tournamentType = tournamentObj.tournamentType

    # Load tournament data
    TPDA = json.loads(tournamentObj.tournamentProgressionData)
    # Deliberately NOT translated: round names are stored in the game name and should stay English
    roundNumberString = "Round" + f" {len(TPDA) + 1}"

    # Get players sorted by points (weakest first) for RR, PT, or TL
    # This first call ist just for KO - it gets overwritten later for RR / TL / PT
    allPlayersList = list(tournamentObj.nextRoundPlayers.all().order_by("?").values_list("username", flat=True))
    playerPoints = dict.fromkeys(allPlayersList, 0)

    if tournamentType in ["RR", "PT", "TL"] and len(TPDA) < tournamentObj.roundsBeforeKnockout:
        pointsList = json.loads(tournamentObj.tournamentPointsData)
        playerPoints.update((row[0], row[1]) for row in pointsList)
        # Being lowest points to front, in case a bye is needed
        pointsList.sort(key=lambda x: x[1])
        allPlayersList = [row[0] for row in pointsList if row[0] in allPlayersList]
        # Remove players with 0 lives in TwoLives (TL) tournaments
        if tournamentType == "TL":
            livesList = json.loads(tournamentObj.tournamentSideData)
            # Being lowest points to front, in case a bye is needed
            livesList.sort(key=lambda x: x[1])
            allPlayersList = [p for p in allPlayersList if any(p == row[0] and row[1] > 0 for row in livesList)]

    # Switch to knockout mode for RR after roundsBeforeKnockout
    if tournamentType == "RR" and len(TPDA) >= tournamentObj.roundsBeforeKnockout:
        allPlayersList = _get_rounds_tournament_leaders(tournamentObj)
        playerPoints = dict.fromkeys(allPlayersList, 0)
        # if len(allPlayersList) < tournament.maxGamePlayers:
        #    ret["endTournament"] = True
        #    return ret
        roundNumberString += " (KO)"

    # Set final round label if exactly maxGamePlayers remain
    if len(allPlayersList) == tournamentObj.maxGamePlayers:
        # Deliberately NOT translated: round names are stored in the game name and should stay English
        roundNumberString = "Final Round" + (" (KO)" if tournamentType == "RR" and len(TPDA) >= tournamentObj.roundsBeforeKnockout else "")

    # 1. CALCULATE HOW MANY BYES ARE REQUIRED
    num_players = len(allPlayersList)
    max_p = tournamentObj.maxGamePlayers
    byesRequired = 0

    if tournamentType == "MG":
        # MG's fixed multi-round schedule determines participation without tournament byes.
        byesRequired = 0
    elif tournamentObj.tournamentCategory == "Main":
        # Main: Everyone who doesn't fit into a full group gets a bye
        byesRequired = num_players % max_p

    else:  # MiniT logic
        remainder = num_players % max_p
        if tournamentObj.gameCode in ["HLC", "BUS", "URR"]:
            # If 3+ remain, they form a game. If 1 or 2 remain, they get byes.
            if remainder > 0 and remainder < 3:
                byesRequired = remainder
        else:
            # Other games: If 2+ remain, they form a game. If 1 remains, they get a bye.
            if remainder == 1:
                byesRequired = 1

    # 2. SELECT THE PLAYERS FOR BYES
    # We loop for exactly the number of byes needed
    for _ in range(byesRequired):
        # if not allPlayersList:
        #    break

        # Count historical byes for players currently in the pool
        byeCountDict = {}
        # Flattened list of everyone who has ever had a bye in previous rounds
        historicalByedPlayers = [player for round in TPDA for row in round if row[0] == "BYEPLAYERS" for player in row[1:]]

        for player in allPlayersList:
            byeCountDict[player] = historicalByedPlayers.count(player)

        # Find the minimum bye count among available players
        minByes = min(byeCountDict.values())

        # Pick the first player in the list who has that minimum count
        selectedByePlayer = next(p for p in allPlayersList if byeCountDict[p] == minByes)

        byePlayers.append(selectedByePlayer)
        allPlayersList.remove(selectedByePlayer)

    matchupCounts = build_matchup_counts(TPDA)
    roundSeed = f"{tournamentObj.id}:{len(TPDA) + 1}"

    # MG use MG creation
    if tournamentType == "MG":
        # First round MUST have more than 14 people
        if len(allPlayersList) >= 15:
            profiles = _get_tournament_availability_profiles(allPlayersList)
            allPlayersList = optimize_multigame_order(
                allPlayersList,
                multigame_round_one_indices(len(allPlayersList)),
                profiles,
                matchupCounts,
                roundSeed,
            )
            gamesPlayers = multiGamePlayers4p(allPlayersList)
        # Second round is 2 groups of 7 players, total 14
        elif len(allPlayersList) == 14:
            allPlayersList = []
            # In this case, pull out the round 2 points data, and get players in order, group A then group B
            tournamentPointsData = json.loads(tournamentObj.tournamentPointsData)
            round2playersData = tournamentPointsData[-1]
            allPlayersList = [row[0] for row in round2playersData]

            profiles = _get_tournament_availability_profiles(allPlayersList)
            groupA = optimize_multigame_order(
                allPlayersList[:7],
                multigame_round_two_indices()[:7],
                profiles,
                matchupCounts,
                f"{roundSeed}:A",
            )
            groupB = optimize_multigame_order(
                allPlayersList[7:],
                [[index - 7 for index in game] for game in multigame_round_two_indices()[7:]],
                profiles,
                matchupCounts,
                f"{roundSeed}:B",
            )
            allPlayersList = groupA + groupB
            gamesPlayers = multiGamePlayersRound2(allPlayersList)
        # Final is the top 2 from each group
        elif len(allPlayersList) == 4:
            gamesPlayers = [allPlayersList]

    # OTHERWISE -- NOT MG -- USE STANDARD MATCHMAKING
    else:
        # Reverse allPlayersList to get best players to front, then create games starting from front
        allPlayersList.reverse()

        gamesPlayers = _compute_game_groups(allPlayersList, TPDA, tournamentObj.maxGamePlayers)

        # Handle remaining players (>2 for MiniT -- Byes have been removed first)
        # MT just make games if possible
        if tournamentObj.tournamentCategory == "Mini" and len(allPlayersList) >= 2:
            gamesPlayers.append(allPlayersList[:])
            allPlayersList.clear()

        profiles = _get_tournament_availability_profiles(
            [player for game in gamesPlayers for player in game]
        )
        gamesPlayers = optimize_disjoint_groups(
            gamesPlayers,
            profiles,
            matchupCounts,
            roundSeed,
            playerPoints,
        )

    ret["roundNumberString"] = roundNumberString
    ret["byePlayers"] = byePlayers
    ret["gamesPlayers"] = gamesPlayers

    return ret


def _get_tournament_availability_profiles(usernames):
    usernames = set(usernames)
    profiles = {username: availability_profile([], []) for username in usernames}
    for profile in Profile.objects.filter(user__username__in=usernames).select_related("user"):
        profiles[profile.user.username] = availability_profile(
            profile.availabilityMoveCounts,
            profile.availabilityTurnCounts,
        )
    return profiles


def SF_checkForAnyTournamentEnd(tournamentObj):
    # For a rounds tournament, if it's in KO, then ALL WINNERS get addded to the next round.
    # So we need to filter them here to remove people on less than max points
    # Switch to knockout mode for RR after roundsBeforeKnockout
    if tournamentObj.tournamentType == "RR":
        TPDA = json.loads(tournamentObj.tournamentProgressionData)
        if len(TPDA) >= tournamentObj.roundsBeforeKnockout:
            return len(_get_rounds_tournament_leaders(tournamentObj)) < tournamentObj.maxGamePlayers
        # For any tournament, check if there's a winner or not enough players for a FULL game
    return tournamentObj.nextRoundPlayers.count() < tournamentObj.maxGamePlayers


# _winnerArray is an array of [winner_username, winner_username, ...]
# _finalPositionNamesAndScore is an array [ [username], [username, username,... TB_VALUE], [username, username,..., TB_VALUE], [...etc] ]
# NB THE FIRST ENTRY IS AN ARRAY OF (MULTIPLE) WINNER(S)
# Main-tournament trophies: index 0 is the cumulative total row; each game gets
# three medal columns. Keep this map the single source for reading and awarding.
TOURNAMENT_TROPHY_GAME_INDEX = {
    "FCM": 1,
    "HLC": 2,
    "BUS": 3,
    "TGZ": 4,
    "AQY": 5,
    "IND": 6,
    "KFW": 7,
    "WEB": 8,
    "ROW": 9,
    "NTR": 10,
    "LBR": 11,
}
TOURNAMENT_TROPHY_MAX_INDEX = max(TOURNAMENT_TROPHY_GAME_INDEX.values())
TOURNAMENT_TROPHY_ROW = [0, 0, 0]


def SF_getTournamentTrophies(profile):
    """Return a full trophy table padded in memory; never save the padding."""
    try:
        rows = json.loads(profile.FCMtournamentTrophies or "[]")
    except (TypeError, ValueError):
        rows = []
    if not isinstance(rows, list):
        rows = []
    while len(rows) <= TOURNAMENT_TROPHY_MAX_INDEX:
        rows.append(list(TOURNAMENT_TROPHY_ROW))
    del rows[TOURNAMENT_TROPHY_MAX_INDEX + 1 :]
    for index, row in enumerate(rows):
        medals = row if isinstance(row, list) else []
        rows[index] = (medals + list(TOURNAMENT_TROPHY_ROW))[: len(TOURNAMENT_TROPHY_ROW)]
    return rows


def SF_addTournamentTrophy(profile, gameCode, place):
    """Extend and save the trophy table only when a trophy is actually awarded."""
    game_index = TOURNAMENT_TROPHY_GAME_INDEX.get(gameCode)
    if game_index is None or place not in (0, 1, 2):
        return
    rows = SF_getTournamentTrophies(profile)
    rows[game_index][place] += 1
    profile.FCMtournamentTrophies = json.dumps(rows, separators=(",", ":"))
    profile.save(update_fields=["FCMtournamentTrophies"])


def SF_M_ProcessAnyTournamentEndGame(
    request,
    tournamanetObj,
    _currentGame,
    _winnerArray,
    _finalPositionNamesAndScore,
):

    ### Add winner(s) into results
    tournamentProgressionDataArray = json.loads(tournamanetObj.tournamentProgressionData)
    # A retried finish save must not score the same game twice; the winner list is the marker.
    if any(
        isinstance(row, list) and len(row) > 2 and row[1] == _currentGame.id and row[2]
        for roundData in tournamentProgressionDataArray
        for row in roundData
    ):
        return
    # Find correct index in latest round using game id
    match = next(
        (row for row in tournamentProgressionDataArray[-1] if row[1] == _currentGame.id),
        None,
    )
    if match is not None:
        match[2].extend(_winnerArray)  # this modifies the original data!
    else:
        print("gameID not found ending tournament EndGame")
    tournamanetObj.tournamentProgressionData = json.dumps(tournamentProgressionDataArray)

    # This is an array, with all tied player usernames at each subarray
    finalPositionNames = []
    for i, finalPositionNameAndScore in enumerate(_finalPositionNamesAndScore):
        finalPositionNames.append([])
        if i == 0:
            # Add every name in the winners sub-array
            for name in finalPositionNameAndScore:
                finalPositionNames[i].append(name)
        else:
            # Add every entry except the TB in other sub-arrays
            for name in finalPositionNameAndScore[:-1]:
                finalPositionNames[i].append(name)

    localAllPlayers = [p.player for p in _currentGame.players.all() if p.player]

    localKickedPlayers = [p.player for p in _currentGame.players.all() if p.player and p.is_kicked]

    ############################## Add players to next round players
    # KO JUST ADD THE WINNER
    if tournamanetObj.tournamentType == "KO":
        for playerUsername in _winnerArray:
            tournamanetObj.nextRoundPlayers.add(User.objects.get(username=playerUsername))
    # RR/PT Add all players not kickied
    elif tournamanetObj.tournamentType == "RR" or tournamanetObj.tournamentType == "PT":
        # Just add winner for KO part
        if len(tournamentProgressionDataArray) >= tournamanetObj.roundsBeforeKnockout:
            for playerUsername in _winnerArray:
                if playerUsername not in NAMES_NOT_TO_ADD_TO_NEXT_TOURNAMENT_ROUND:
                    tournamanetObj.nextRoundPlayers.add(User.objects.get(username=playerUsername))
        # Else add everyone
        else:
            for playerObj in localAllPlayers:
                if playerObj not in localKickedPlayers and playerObj.username not in NAMES_NOT_TO_ADD_TO_NEXT_TOURNAMENT_ROUND:
                    tournamanetObj.nextRoundPlayers.add(playerObj)
    # TL Process lives, remove kicks, add players with lives
    elif tournamanetObj.tournamentType == "TL":
        # Process the lives list - DEDUCT lives from the losers
        livesList = json.loads(tournamanetObj.tournamentSideData)

        for playerObj in localAllPlayers:
            isWinner = playerObj.username in _winnerArray
            if not isWinner and playerObj.username not in NAMES_NOT_TO_ADD_TO_NEXT_TOURNAMENT_ROUND:
                # Step BACKWARDS through entire lives list
                for i in range(len(livesList) - 1, -1, -1):
                    player, lives = livesList[i]
                    if player == playerObj.username:
                        lives -= 1
                        if lives <= 0:
                            livesList.pop(i)
                        else:
                            livesList[i][1] = lives
        # Go BACKWARDS through livesList and delete all kicked players
        for playerObj in localKickedPlayers:
            for i in range(len(livesList) - 1, -1, -1):
                player = livesList[i][0]
                if player == playerObj.username:
                    livesList.pop(i)

        # Now add players to next round with 1/2 lives and not kicked
        for playerObj in localAllPlayers:
            if any(playerObj.username == subarr[0] and subarr[1] > 0 for subarr in livesList):
                tournamanetObj.nextRoundPlayers.add(playerObj)

        tournamanetObj.tournamentSideData = json.dumps(livesList)

    ########################## Update the points
    # Update the winners count for TL and RR
    if tournamanetObj.tournamentType == "TL" or tournamanetObj.tournamentType == "RR":
        pointsList = json.loads(tournamanetObj.tournamentPointsData)
        for i in range(len(pointsList)):
            if pointsList[i][0] in _winnerArray:
                pointsList[i][1] += 1
        tournamanetObj.tournamentPointsData = json.dumps(pointsList)
    # Update the points for PT
    elif tournamanetObj.tournamentType == "PT":
        pointsList = json.loads(tournamanetObj.tournamentPointsData)

        for i, subArr in enumerate(finalPositionNames):
            for player_name in subArr:
                # Find the index of the player in pointsList
                points_list_idx = next((idx for idx, x in enumerate(pointsList) if x[0] == player_name), -1)
                if points_list_idx != -1:  # Ensure player was found
                    pointsList[points_list_idx][1] += SR_getPointsForPosition(i, tournamanetObj.maxGamePlayers)
        tournamanetObj.tournamentPointsData = json.dumps(pointsList)

    # Update the tiebreakers for TGZ MG
    if tournamanetObj.tournamentType == "MG":
        pointsList = json.loads(tournamanetObj.tournamentPointsData)
        currentGameID = _currentGame.id

        for i, row in enumerate(_finalPositionNamesAndScore):
            tie_breaker_value = 0
            # Determine which entries in this row are player names
            if i == 0:
                # First row: Everyone is a winner, no tie-breaker at the end
                players_in_row = row
            else:
                # Subsequent rows: All entries except the last one are names
                players_in_row = row[:-1]
                tie_breaker_value = row[-1] if len(row) > 1 else 0

            for player_name in players_in_row:
                # Find the player's index in pointsList
                points_list_idx = next(
                    (idx for idx, x in enumerate(pointsList[-1]) if x[0] == player_name),
                    -1,
                )

                if points_list_idx != -1:
                    # 1. Increment games played for everyone
                    pointsList[-1][points_list_idx][1] += 1

                    if i == 0:
                        # 2. Increment wins for first-row players
                        pointsList[-1][points_list_idx][2] += 1
                    else:
                        # 3. Add tie-breaker and Game ID for everyone else
                        pointsList[-1][points_list_idx].append([tie_breaker_value, currentGameID])

        # Save once after all loops are finished
        tournamanetObj.tournamentPointsData = json.dumps(pointsList)

    tournamanetObj.save()

    # Check all games from previous round are finished
    tournamentRoundFinished = False

    # Check all games from previous round are finished
    finishedRows = 0
    for row in tournamentProgressionDataArray[-1]:
        if row[0] == "BYEPLAYERS":
            finishedRows += 1
        else:
            # Otherwise, check the row has a winner
            if len(row[2]) >= 1:
                finishedRows += 1
    if finishedRows == len(tournamentProgressionDataArray[-1]):
        tournamentRoundFinished = True

    # All games done; either end tourny or start new round
    if tournamentRoundFinished:
        start_next_any_tournament_round(
            request,
            tournamanetObj,
            _currentGame,
            _winnerArray,
            _finalPositionNamesAndScore,
        )

    tournamanetObj.save()


# This could be tidied up by removing _finalPositionNamesAndScore input and getting it from tournamentObj directly
def SF_endAnyTournament(
    request,
    tournamentObj,
    _currentGame,
    _winnerArray,
    _finalPositionNamesAndScore,
):
    from django_q.tasks import async_task

    tournamentObj.nextRoundPlayers.clear()
    gameCode = tournamentObj.gameCode
    winnersData = []

    # End the tournament
    tournamentObj.tournamentStatus = "FN"
    # RR / TL / PT
    if tournamentObj.tournamentType == "RR" or tournamentObj.tournamentType == "TL" or tournamentObj.tournamentType == "PT":
        # get winners based on points
        pointsList = json.loads(tournamentObj.tournamentPointsData)
        pointsList = sorted(pointsList, key=lambda x: -x[1])
        # Now points list has strongest players at the top
        currentTopPoints = 0
        firsts = []
        seconds = []
        thirds = []
        ranking = 1
        for entry in pointsList:
            if currentTopPoints > entry[1]:
                if ranking == 3:
                    ranking = 4
                if ranking == 2:
                    ranking = 3
                if ranking == 1:
                    ranking = 2
            currentTopPoints = entry[1]
            if ranking == 1:
                firsts.append(entry[0])
            if ranking == 2:
                seconds.append(entry[0])
            if ranking == 3:
                thirds.append(entry[0])

        winnersData.append(firsts)
        winnersData.append(seconds)
        winnersData.append(thirds)
        tournamentObj.winnersData = json.dumps(winnersData)
        tournamentObj.save()
    # MG
    elif tournamentObj.tournamentType == "MG":
        # This has a single final game. So use _finalPositionNamesAndScore
        # firsts gets the whole sub-array
        firsts = _finalPositionNamesAndScore[0]
        # seconds and thirds get the sub-array except for the last entry (the TB score)
        seconds = _finalPositionNamesAndScore[1][:-1]
        thirds = _finalPositionNamesAndScore[2][:-1]

        winnersData.append(firsts)
        winnersData.append(seconds)
        winnersData.append(thirds)
        tournamentObj.winnersData = json.dumps(winnersData)
        tournamentObj.save()

    # If not RR / TL / PT / MG
    elif tournamentObj.tournamentType == "KO":
        # First place is winner, 2nd place everyone else in game
        firsts = []
        seconds = []

        finalPlayersList = _currentGame.presenter().getAllPlayersOrderedySeatInArray(True)
        # add BYES from next round first
        nextRoundPlayersList = list(tournamentObj.nextRoundPlayers.all().order_by("?").values_list("username", flat=True))

        for player in nextRoundPlayersList:
            firsts.append(player)

        for player in finalPlayersList:
            if player in _winnerArray and player not in firsts:
                firsts.append(player)
            elif player not in firsts:
                seconds.append(player)

        winnersData.append(firsts)
        winnersData.append(seconds)
        tournamentObj.winnersData = json.dumps(winnersData)
        tournamentObj.save()

    # now update the players profiles with th new wins
    for i in range(len(winnersData)):
        for player in winnersData[i]:
            # Award trophies only for main tournaments
            if tournamentObj.tournamentCategory == "Main":
                playerObject = User.objects.get(username=player)
                relatedProfile = Profile.objects.get(user=playerObject)
                SF_addTournamentTrophy(relatedProfile, gameCode, i)
            # In all cases, notify the winner(s)
            if i == 0:
                # Send Tournament win notification
                # def SN_M_T_sendTournamentWinNotification(tournamentCategory, tournamentName, _playerName, _game):
                async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_T_sendTournamentWinNotification", tournamentObj.tournamentCategory, tournamentObj.tournamentName, player, gameCode)


# End common main/mini functions


# ---------------------------------------------------------------------------
# Shared game-creation helpers
# ---------------------------------------------------------------------------


def SF_validatePlayers(request, usernames, max_players, allow_creator=True):
    """Validate player usernames and return a list of User objects.

    Returns an empty list when *usernames* is empty, ``None`` on any
    validation error (after adding a Django message), or a list of ``User``
    objects on success.
    """
    from django.contrib import messages
    from django.shortcuts import get_object_or_404

    if not usernames:
        return []
    # De-duplicate first so a username typed into two invite boxes is not counted
    # twice towards the cap or invited twice.
    usernames = list(dict.fromkeys(usernames))
    existing_users = User.objects.filter(username__in=usernames)
    existing_usernames = set(user.username for user in existing_users)
    valid_players = []
    for username in usernames:
        if username not in existing_usernames:
            messages.error(request, gettext("Error:Player '%s' does not exist") % username)
            return None
        if not allow_creator and username == request.user.username:
            messages.error(request, gettext("Error: You cannot add yourself"))
            return None
        valid_players.append(get_object_or_404(User, username=username))
    if len(valid_players) > max_players - 1:
        messages.error(request, gettext("Error: Too many players for max %s") % max_players)
        return None
    return valid_players


def SF_setupTrainingGameShadows(request, max_players, shadow_names=None):
    """Set up SHADOW players for a training/practice game.

    Returns ``(shadow_user_list, shadow_name_notes)`` where
    *shadow_user_list* is a list of ``User`` objects and
    *shadow_name_notes* is a JSON string of display names to store in
    the creator's notes.
    """
    if shadow_names is None:
        shadow_names = rf.SHADOW_PLAYER_NAMES
    shadow_users = []
    shadow_display = []
    for i in range(1, max_players):
        shadow_users.append(User.objects.get(username=shadow_names[i - 1]))
        display_name = request.POST.get(f"player{i + 1}", shadow_names[i - 1])
        shadow_display.append(display_name)
    shadow_name_notes = json.dumps(shadow_display, separators=(",", ":"))
    return shadow_users, shadow_name_notes

