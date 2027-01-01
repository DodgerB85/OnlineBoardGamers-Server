## TODO:
# Simplify seatPosition once all games converted
# combine all isMyMove/quickIMM
# Maybe unify end/start games, with flags?

import base64
import gzip
import json
import random
import time
from functools import partial

from django.db import transaction
from django.urls import reverse
from django.utils.html import escape
from django.utils.translation import gettext

import FCM.FCMconstants as rfFCM
import JCS.JCSconstants as rfJCS
import Lobby.sharedFunctions.constants as rf
import NTR.NTRconstants as rfNTR
import RNB.RNBconstants as rfRNB
from Lobby.sharedFunctions.availability import get_starting_options, record_player_availability_for_turn_change
from Lobby.sharedFunctions.hotStreaks import record_hot_streak
from Lobby.sharedFunctions.sharedRefs import (
    SR_currentTurnString,
)
from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress


class GamePresenter:
    def __init__(self, gameObj):
        self.gameObj = gameObj

    def __str__(self):
        all_players = self.gameObj.players.exclude(is_kicked=True).select_related("player")
        allPlayersString = " / ".join(gp.player.username for gp in all_players if gp.player)
        return f"{self.gameObj.id}: {self.getGameName()} : {allPlayersString} : {self.gameObj.gameStatus} : {self.currentTurnString()}"

    ####### THESE FUNCTIONS HAVE MINOR CHANGES DEPEDNGIN ON THE GAME
    # - NEED TO BE UPDATED WITH EACH NEW MIGRATION TO GENERAL GAME MODEL
    def isMyMove(self, loggedInPlayerUsername=None):
        current_players = self.gameObj.players.filter(is_current=True).select_related("player")

        if not current_players.exists():
            return False

        current_usernames = [gp.player.username for gp in current_players if gp.player]

        return loggedInPlayerUsername in current_usernames or any(username in rf.SHADOW_USERNAMES for username in current_usernames)

    def quickIsMyMove(self, loggedInPlayerUsername=None):
        from Lobby.sharedFunctions.rateLimit import is_rate_limited
        from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage

        if not loggedInPlayerUsername:
            return False

        current_players = self.gameObj.players.filter(is_current=True).select_related("player")

        if not current_players.exists():
            # shortcut: per-process cache, so once a day per worker; fine for a stuck-game heads-up
            if not is_rate_limited(f"quickIsMyMove_noCP:{self.gameObj.id}", 1, 86400):
                SN_sendAdminErrorMessage(f"* * * * * * * * quickIsMyMove: no current players - gameCode: {self.gameObj.gameCode} - GameID: {self.gameObj.id} - loggedInPlayerUsername: {loggedInPlayerUsername}")
            return False

        current_usernames = [gp.player.username for gp in current_players if gp.player]

        return loggedInPlayerUsername in current_usernames or any(username in rf.SHADOW_USERNAMES for username in current_usernames)

    ########### END OF FUNCTIONS THAT DEPEND ON THE GAME

    def getGameName(self):
        # Use fields already on the model. DO NOT call .all() or .count() here.
        name = self.gameObj.gameName or f"{getattr(self.gameObj.creator, 'username', 'Unknown')}'s Game"
        if self.gameObj.gameStatus == "PRIVATE":
            name += " [Private]"
        return name

    def getGameCode(self):
        return self.gameObj.gameCode

    def currentTurnString(self):
        return SR_currentTurnString(self.gameObj.gameCode, self.gameObj.turn, self.gameObj.phase)

    def getArrayOfIsCurrentPlayers(self):
        current_players = self.gameObj.players.filter(is_current=True).select_related("player")
        return [gp.player.username for gp in current_players if gp.player]

    def seatPosition(self, _username, withoutBots=False):
        # 1. Attempt DB lookup for real users
        gp = self.gameObj.players.filter(player__username=_username).first()
        if gp:
            return gp.seat_order

        # 2. Fallback for Bots (or missing users)
        # This uses your existing logic that converts 'missing' players to strings
        playerList = self.getAllPlayersOrderedySeatInArray(withoutBots)
        try:
            if _username == "BotKickStarter":
                return -1
            print(f"NO PLAYER FOUND-1: {_username} gameCode: {self.gameObj.gameCode} playerList: {playerList} id: {self.gameObj.id}")
            return playerList.index(_username)
        except (ValueError, TypeError):
            print(f"NO PLAYER FOUND-2: {_username} gameCode: {self.gameObj.gameCode} playerList: {playerList} id: {self.gameObj.id}")
            return -1

    def getSeatPlayerNames(self):
        """Current usernames in seat order; empty strings keep the list aligned."""
        return [gp.player.username if gp.player else "" for gp in self.gameObj.players.select_related("player").order_by("seat_order")]

    def getSeatNameMap(self):
        return {gp.seat_order: gp.player.username for gp in self.gameObj.players.select_related("player") if gp.player}

    def namesForSeats(self, seats, fallback=None):
        """Map seat indexes to current usernames, with positional fallback names."""
        if not isinstance(seats, list):
            return fallback or []
        names_by_seat = self.getSeatNameMap()
        return [names_by_seat.get(seat) or (fallback[pos] if fallback and pos < len(fallback) else "") for pos, seat in enumerate(seats)]

    def resolveGamePlayer(self, seat=None, username=None):
        """Resolve a GamePlayer by stable seat first, then legacy username."""
        if isinstance(seat, int):
            gp = self.gameObj.players.filter(seat_order=seat).select_related("player").first()
            if gp and gp.player:
                return gp
        if username:
            return self.gameObj.players.filter(player__username=username).select_related("player").first()
        return None

    def resolveKickoutUser(self, seat=None, username=None):
        gp = self.resolveGamePlayer(seat, username)
        return gp.player if gp and gp.player else None

    def winnerNamesForSeats(self, winnerSeats, fallback=None):
        """Current usernames for winning seats, or the legacy name(s) as fallback."""
        seats = winnerSeats if isinstance(winnerSeats, (list, tuple)) else []
        names_by_seat = self.getSeatNameMap()
        names = [names_by_seat[seat] for seat in seats if seat in names_by_seat]
        if names:
            return names
        if fallback is None:
            return []
        return [fallback] if isinstance(fallback, str) else list(fallback)

    def markWinnerNames(self, winnerNames):
        by_name = {gp.player.username: gp for gp in self.gameObj.players.select_related("player") if gp.player}
        for name in winnerNames:
            gp = by_name.get(name)
            if gp and not gp.winner:
                gp.winner = True
                gp.save(update_fields=["winner"])

    def buildFinalPositions(self, usernames):
        """Convert an ordered list of usernames to the notification/replay shape."""
        ordinals = ["1st - Congratulations!", "2nd", "3rd", "4th", "5th", "6th"]
        return [[username, ordinals[pos] if pos < len(ordinals) else "Last", pos] for pos, username in enumerate(usernames)]

    def getAllPlayersOrderedySeatInArray(
        self,
        keepOriginalNamesForMissingPlayers=False,
        removeBotsFromArrayToShortenIt=False,
    ):
        all_players_gp = self.gameObj.players.select_related("player").order_by("seat_order")

        if removeBotsFromArrayToShortenIt:
            return [gp.player.username for gp in all_players_gp if gp.player and not gp.is_missing]

        if keepOriginalNamesForMissingPlayers:
            return [gp.player.username for gp in all_players_gp if gp.player]

        # Map gameCode to Bot Name Prefix
        game_code_map = {
            "FCM": "Fcm",
            "HLC": "Hc",
            "BUS": "Bus",
            "TGZ": "Tgz",
            "CNS": "Cns",
            "AQY": "Aqy",
            "IND": "Ind",
            "KFW": "Kfw",
            "WEB": "Web",
            "RNB": "Rnb",
            "URR": "Urr",
            "DDL": "Ddl",
            "ROW": "Row",
            "UND": "Und",
            "LBR": "Lbr",
            "PPF": "Pax",
            "JCS": "Jcs",
            "BOB": "Bob",
            "NTR": "Ntr",
        }
        prefix = game_code_map.get(self.gameObj.gameCode, "")
        bot_name = f"{prefix}Bot"

        result = []
        for gp in all_players_gp:
            if gp.is_missing:
                result.append(bot_name)
            elif gp.player:
                result.append(gp.player.username)
        return result

    def isExperiencedGame(self):
        starting_options = json.loads(self.gameObj.startingOptions) if self.gameObj.startingOptions else []
        return rf.SO_EXPERIENCED_GAME in starting_options

    def isLearningGame(self):
        starting_options = json.loads(self.gameObj.startingOptions) if self.gameObj.startingOptions else []
        return rf.SO_LEARNING_GAME in starting_options

    def isTrainingGame(self):
        return rf.SO_TRAINING_GAME in get_starting_options(self.gameObj.startingOptions)

    def isSoloAiGame(self):
        """A filled LBR or PPF game with one human and AI seats only."""
        if self.gameObj.gameCode not in ("LBR", "PPF") or self.gameObj.invitedPlayers.exists():
            return False
        from Lobby.models import GamePlayer

        players = GamePlayer.objects.filter(game=self.gameObj)
        return (
            players.count() == self.gameObj.maxPlayers
            and players.filter(is_ai=True).exists()
            and players.filter(player__isnull=False, is_ai=False).count() == 1
        )

    def isPracticeOrAiGame(self):
        """Training/solo games and games with any AI or shadow seat never notify."""
        if self.gameObj.maxPlayers <= 1 or self.isTrainingGame():
            return True
        from Lobby.models import GamePlayer

        # Query directly: a filtered prefetch of current players hides the AI seats.
        return any(
            is_ai or (username and (username in rf.SHADOW_USERNAMES or username == "RowAI" or username.startswith("LBRAI")))
            for is_ai, username in GamePlayer.objects.filter(game=self.gameObj).values_list("is_ai", "player__username")
        )

    # KICKOUT STUFF
    def getSecondsToNextKickout(self):
        from Lobby.sharedFunctions.sharedFunctions import SF_getSecondsToNextKickout

        return SF_getSecondsToNextKickout(self.gameObj.latestUpdate, self.gameObj.kickoutDuration)

    def getMissingPlayersNamesArray(self):
        return list(
            self.gameObj.players.filter(is_missing=True, player__isnull=False).values_list(  # Ensures no None values in your list
                "player__username", flat=True
            )
        )

    def kickoutRequired(self, username=None):
        from Lobby.sharedFunctions.sharedFunctions import SF_kickoutRequired

        all_players = self.gameObj.players.exclude(is_kicked=True).select_related("player")
        all_player_usernames = [gp.player.username for gp in all_players if gp.player]

        current_players = self.getArrayOfIsCurrentPlayers()
        current_username = username or (current_players[0] if current_players else "")
        current_gp = next((gp for gp in all_players if gp.player and gp.player.username == current_username), None)
        return SF_kickoutRequired(
            self.gameObj.gameStatus,
            all_player_usernames,
            self.gameObj.latestUpdate,
            self.gameObj.kickoutDuration,
            current_gp.flexiSecondsUsed if current_gp else 0,
        )

    # END KICKOUT STUFF

    # KICKOUT VOTE STUFF
    # Votes live on GamePlayer.votesJSON as {topic: choice}. A kickout vote is
    # [target_gameplayer_id, vote_time_ms]. Storing the participant id keeps the
    # target stable across renames; the client still receives usernames from
    # getKickoutVotesData(). A kickout goes ahead when the votes for the target
    # reach a majority of the remaining players (2p stays a single-player kickout),
    # or when a voter's own vote for that target is more than 2 days old.
    def _getKickoutTargetId(self, vote):
        """Return the target GamePlayer id for a stored kickout vote."""
        if not isinstance(vote, (list, tuple)) or len(vote) < 2:
            return None
        target = vote[0]
        if isinstance(target, int):
            return target
        # Legacy votes were [target_username, timestamp].
        if isinstance(target, str):
            return self.gameObj.players.filter(player__username=target).values_list("pk", flat=True).first()
        return None

    def _getKickoutVoteRows(self):
        """Return ({gp_id: gp}, {voter_gp_id: (target_gp_id, timestamp)})."""
        players = {gp.pk: gp for gp in self.gameObj.players.select_related("player") if gp.player}
        ids_by_username = {gp.player.username: gp.pk for gp in players.values()}
        votes = {}
        for gp_id, gp in players.items():
            if not isinstance(gp.votesJSON, dict):
                continue
            vote = gp.votesJSON.get(rf.KICKOUT_VOTE_TOPIC)
            if not isinstance(vote, (list, tuple)) or len(vote) < 2:
                continue
            target = vote[0]
            if isinstance(target, int):
                target_id = target if target in players else None
            elif isinstance(target, str):
                target_id = ids_by_username.get(target)
            else:
                target_id = None
            if target_id is not None:
                votes[gp_id] = (target_id, vote[1])
        return players, votes

    def getKickoutVotesData(self):
        players, votes = self._getKickoutVoteRows()
        return {
            players[voter_id].player.username: [players[target_id].player.username, vote_time]
            for voter_id, (target_id, vote_time) in votes.items()
        }

    def hasAnyVotes(self, topic):
        return any(isinstance(gp.votesJSON, dict) and topic in gp.votesJSON for gp in self.gameObj.players.all())

    def getKickoutVoteThreshold(self):
        remaining_players = self.gameObj.players.filter(is_missing=False, is_ai=False).count()
        return (remaining_players + 1) // 2

    def getGamePlayer(self, value):
        """Resolve a participant from a GamePlayer, User, or legacy username."""
        from Lobby.models import GamePlayer

        if isinstance(value, GamePlayer):
            return value if value.game_id == self.gameObj.id else None
        if value is None:
            return None
        if isinstance(value, str):
            return self.gameObj.players.filter(player__username=value).select_related("player").first()
        return self.gameObj.players.filter(player=value).select_related("player").first()

    def castKickoutVote(self, voter_gp, target_gp):
        if not voter_gp or not target_gp or voter_gp.game_id != self.gameObj.id or target_gp.game_id != self.gameObj.id:
            return
        votes = voter_gp.votesJSON if isinstance(voter_gp.votesJSON, dict) else {}
        existing_target_id = self._getKickoutTargetId(votes.get(rf.KICKOUT_VOTE_TOPIC))
        if existing_target_id == target_gp.pk:
            # Keep the original vote time so the 2-day solo-kickout counter is not reset
            return
        votes[rf.KICKOUT_VOTE_TOPIC] = [target_gp.pk, int(time.time() * 1000)]
        voter_gp.votesJSON = votes
        voter_gp.save(update_fields=["votesJSON"])

    def clearKickoutVotes(self):
        for gp in self.gameObj.players.all():
            if not isinstance(gp.votesJSON, dict) or rf.KICKOUT_VOTE_TOPIC not in gp.votesJSON:
                continue
            votes = dict(gp.votesJSON)
            votes.pop(rf.KICKOUT_VOTE_TOPIC, None)
            gp.votesJSON = votes
            gp.save(update_fields=["votesJSON"])

    def canSoloKickout(self, voter_gp_id, target_gp_id):
        _, votes = self._getKickoutVoteRows()
        vote = votes.get(voter_gp_id)
        if not vote or vote[0] != target_gp_id:
            return False
        return (int(time.time() * 1000) - vote[1]) >= rf.KICKOUT_VOTE_SOLO_DELAY_SECONDS * 1000

    def getKickoutVoteCountForTarget(self, target_gp_id):
        valid_voters = set(
            self.gameObj.players.exclude(is_missing=True)
            .filter(player__isnull=False, is_ai=False)
            .exclude(player__username__in=rf.SHADOW_USERNAMES)
            .exclude(pk=target_gp_id)
            .values_list("pk", flat=True)
        )
        _, votes = self._getKickoutVoteRows()
        return sum(1 for voter_id, (target_id, _) in votes.items() if voter_id in valid_voters and target_id == target_gp_id)

    def processKickoutVote(self, voter, target):
        """Voting layer for kickouts.

        ``target`` is resolved from a GamePlayer (preferred), or a legacy User or
        username. Returns a dict. If ``voteCast`` is True the vote was recorded and
        the kickout must NOT proceed; otherwise the kickout may proceed immediately
        (majority reached, 2-player game, or a stale 2-day-old own vote).
        """
        threshold = self.getKickoutVoteThreshold()
        voter_gp = self.getGamePlayer(voter)
        target_gp = self.getGamePlayer(target)

        if not voter_gp or not target_gp or voter_gp.pk == target_gp.pk:
            # A stale tab can name a player who is no longer here (or itself).
            # Record nothing and stop the view from proceeding with a kick it cannot validate.
            return {
                "voteCast": True,
                "threshold": threshold,
                "votesData": json.dumps(self.getKickoutVotesData()),
            }

        if threshold <= 1 or self.canSoloKickout(voter_gp.pk, target_gp.pk):
            self.clearKickoutVotes()
            return {"voteCast": False, "threshold": threshold, "votesData": "{}"}

        self.castKickoutVote(voter_gp, target_gp)
        if self.getKickoutVoteCountForTarget(target_gp.pk) >= threshold:
            self.clearKickoutVotes()
            return {"voteCast": False, "threshold": threshold, "votesData": "{}"}

        return {
            "voteCast": True,
            "threshold": threshold,
            "votesData": json.dumps(self.getKickoutVotesData()),
        }

    # END KICKOUT VOTE STUFF

    def addMissingPlayer(self, user):
        """Mark a player as missing"""
        gp = self.gameObj.players.filter(player=user).first()
        if gp and not gp.is_missing:
            gp.is_missing = True
            gp.is_current = False
            gp.save()
        self._dropFromServerCurrentPlayers(gp)

    def addKickedPlayer(self, user):
        """Mark a player as kicked"""
        gp = self.gameObj.players.filter(player=user).first()
        if gp and not gp.is_kicked:
            gp.is_kicked = True
            gp.is_current = False
            gp.save()
        self._dropFromServerCurrentPlayers(gp)

    def _dropFromServerCurrentPlayers(self, gp):
        # is_current is cleared first, so the turn-order copy must lose this seat
        # too; otherwise the lobby lights up everyone's move and kickout charges
        # flexi time to a player nobody can name.
        if gp is None:
            return
        if gp.remainingTurnOrder is not None:
            gp.remainingTurnOrder = None
            gp.save(update_fields=["remainingTurnOrder"])
        username = gp.player.username if gp.player else ""
        current = self.gameObj.serverCurrentPlayerNamesInTurnOrder or []
        changed = False
        if username and username in current:
            self.gameObj.serverCurrentPlayerNamesInTurnOrder = [name for name in current if name != username]
            changed = True
        if self.gameObj.gameCode == "HLC":
            # Legacy queue copy, used when the GamePlayer rows have no positions.
            try:
                current = json.loads(self.gameObj.currentPlayersInTurnOrder or "[]")
            except (TypeError, ValueError):
                current = []
            if username and isinstance(current, list) and username in current:
                self.gameObj.currentPlayersInTurnOrder = json.dumps([name for name in current if name != username])
                changed = True
        if changed:
            self.gameObj.save()

    def handSeatToAi(self, user):
        """Make the AI play a seat in place; seat_order and gameData are untouched."""
        gp = self.gameObj.players.filter(player=user).first()
        if gp and not gp.is_ai:
            gp.is_ai = True
            gp.save(update_fields=["is_ai"])

    def getAiSeatNumbers(self):
        return [gp.seat_order for gp in self.gameObj.players.order_by("seat_order") if gp.is_ai]

    def getAiPlayerUsernames(self):
        return set(self.gameObj.players.filter(is_ai=True, player__isnull=False).values_list("player__username", flat=True))

    def _resolveTurnOrderGamePlayers(self, names, seats=None):
        """Match a turn-order payload to GamePlayers; seats win over legacy names."""
        players = list(self.gameObj.players.select_related("player"))
        by_seat = {gp.seat_order: gp for gp in players if gp.player}
        by_name = {gp.player.username: gp for gp in players if gp.player}
        names = names if isinstance(names, (list, tuple)) else []
        seats = seats if isinstance(seats, (list, tuple)) else []
        resolved = []
        seen = set()
        for index in range(max(len(names), len(seats))):
            seat = seats[index] if index < len(seats) else None
            if isinstance(seat, str) and seat.isdigit():
                seat = int(seat)
            gp = by_seat.get(seat) if isinstance(seat, int) else None
            if gp is None and index < len(names):
                gp = by_name.get(names[index])
            if gp and not (gp.is_kicked and not gp.is_ai) and gp.pk not in seen:
                resolved.append(gp)
                seen.add(gp.pk)
        return resolved

    def _setRemainingTurnOrderGps(self, game_players):
        """Set each player's 1-based position in the current turn order; clear the rest."""
        from Lobby.models import GamePlayer

        positions = {gp.pk: position for position, gp in enumerate(game_players or [], start=1)}
        to_update = []
        for gp in self.gameObj.players.select_related("player"):
            value = positions.get(gp.pk)
            if gp.remainingTurnOrder != value:
                gp.remainingTurnOrder = value
                to_update.append(gp)
        if to_update:
            GamePlayer.objects.bulk_update(to_update, ["remainingTurnOrder"])

    def _setRemainingTurnOrder(self, names, seats=None):
        self._setRemainingTurnOrderGps(self._resolveTurnOrderGamePlayers(names, seats))

    def getRemainingTurnOrderNames(self):
        """Turn-order queue as usernames, ordered by GamePlayer.remainingTurnOrder."""
        rows = list(self.gameObj.players.filter(remainingTurnOrder__isnull=False).select_related("player").order_by("remainingTurnOrder"))
        if rows:
            # A kicked seat cannot act; leaving it here lets a stale queue name a turn nobody owns.
            return [gp.player.username for gp in rows if gp.player and not (gp.is_kicked and not gp.is_ai)]

        # Fallback for pre-migration rows and tests that seed the legacy Game fields.
        if self.gameObj.gameCode == "HLC" and self.gameObj.currentPlayersInTurnOrder:
            try:
                legacy = json.loads(self.gameObj.currentPlayersInTurnOrder)
            except (TypeError, ValueError):
                legacy = []
            if isinstance(legacy, list):
                return legacy
        return self.gameObj.serverCurrentPlayerNamesInTurnOrder or []

    def setServerCurrentPlayerNamesInTurnOrder(self, playersInTurnOrderArray, seats=None):
        if self.gameObj.maxPlayers == 1:
            solo_gp = self.gameObj.players.first()
            if solo_gp and solo_gp.player:
                self._setRemainingTurnOrder([solo_gp.player.username])
                self.gameObj.serverCurrentPlayerNamesInTurnOrder = [solo_gp.player.username]
                self.gameObj.save()
                return
        # A stale client saves before it drops a just-kicked player from its own turn order,
        # so filter here too or the queue names a turn no is_current flag backs.
        game_players = self._resolveTurnOrderGamePlayers(playersInTurnOrderArray, seats)
        self._setRemainingTurnOrderGps(game_players)
        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players]
        self.gameObj.save()

    def setCurrentPlayersFromArrInTurnOrder(self, current_players_array, acting_username=None, old_latest_update=None, current_player_seats=None):
        """Set current players by updating is_current on GamePlayer instances"""
        record_player_availability_for_turn_change(self.gameObj, acting_username, old_latest_update)
        record_hot_streak(self.gameObj, acting_username)
        has_turn_order = bool(current_players_array) or bool(current_player_seats)
        if not has_turn_order:
            # SOLO GAME FAILSAFE: If maxPlayers==1, the only player must ALWAYS be isCurrent
            if self.gameObj.maxPlayers == 1:
                solo_gp = self.gameObj.players.first()
                if solo_gp and solo_gp.player:
                    solo_gp.is_current = True
                    solo_gp.remainingTurnOrder = 1
                    solo_gp.save(update_fields=["is_current", "remainingTurnOrder"])
                    self.gameObj.serverCurrentPlayerNamesInTurnOrder = [solo_gp.player.username]
                    if self.gameObj.gameCode == "HLC":
                        self.gameObj.currentPlayersInTurnOrder = json.dumps([solo_gp.player.username])
                    self.gameObj.save()
                    return
            # Clear all current players
            self.gameObj.players.update(is_current=False, remainingTurnOrder=None)
            self.gameObj.serverCurrentPlayerNamesInTurnOrder = []
            if self.gameObj.gameCode == "HLC":
                self.gameObj.currentPlayersInTurnOrder = json.dumps([])
            self.gameObj.save()
            return

        # Seats are the stable identity; names remain the stale-tab fallback.
        current_gps = self._resolveTurnOrderGamePlayers(current_players_array, current_player_seats)
        cleaned_players_array = [gp.player.username for gp in current_gps]
        self._setRemainingTurnOrderGps(current_gps)
        self.gameObj.serverCurrentPlayerNamesInTurnOrder = cleaned_players_array
        if self.gameObj.gameCode == "HLC":
            # Keep HLC's own queue in step with the authoritative server queue even
            # when it drains - a stale copy of the last names masks the empty state
            # on the show page, so its factory-phase kickstart never runs.
            self.gameObj.currentPlayersInTurnOrder = json.dumps(cleaned_players_array)
        self.gameObj.save()

        to_update = []
        game_players = self.gameObj.players.exclude(is_kicked=True, is_ai=False).select_related("player")
        current_ids = {gp.pk for gp in current_gps}

        for gp in game_players:
            if gp.player:
                was_current = gp.is_current
                gp.is_current = gp.pk in current_ids
                # SOLO GAME FAILSAFE: If maxPlayers==1, the only player must ALWAYS be isCurrent
                if self.gameObj.maxPlayers == 1:
                    gp.is_current = True
                if gp.is_current and not was_current:
                    gp.availabilityAnchor = int(time.time() * 1000)
                to_update.append(gp)
        if len(to_update) > 0:
            from Lobby.models import GamePlayer

            GamePlayer.objects.bulk_update(to_update, ["is_current", "availabilityAnchor"])

    ### THIS IS CURRENTLY RNB ONLY -- BUT SHOULD BE GENERALLY USEFUL
    # This takes in an array of names, and updates the current players for a STRICT SIMUL turn
    # This is useful where the server has the "master" list of current players, but if
    # for example player A makes a simul move that isn't picked up by player B, then player A
    # will rempve themselves from is_current, and then when B sunmits thinking player A needs to move,
    # it won't "reset" them as needing to move
    def reduceCurrentPlayersUsingArray(self, current_players_array, current_player_seats=None):
        from Lobby.models import GamePlayer

        # SOLO GAME FAILSAFE: Never reduce the solo player's isCurrent
        if self.gameObj.maxPlayers == 1:
            return

        current_ids = {gp.pk for gp in self._resolveTurnOrderGamePlayers(current_players_array, current_player_seats)}
        game_players_active = self.gameObj.players.exclude(is_missing=True).select_related("player")
        for gp in game_players_active:
            # Only keep players who are currently active, AND are in the current_players_array
            gp.is_current = gp.is_current and gp.pk in current_ids

        GamePlayer.objects.bulk_update(game_players_active, ["is_current"])

    def checkForHostChange(self, _missingUser):
        """Change host if current host is missing"""
        if _missingUser == self.gameObj.host:
            possibleHost = self.gameObj.players.exclude(is_kicked=True).filter(is_missing=False, is_ai=False).select_related("player").order_by("?").first()
            if possibleHost and possibleHost.player:
                self.gameObj.host = possibleHost.player

    # Take an array of usernames, and set their has_chat_notification to True
    def addChatNotifications(self, usernames):
        """Add chat notifications for list of usernames"""
        self.gameObj.players.filter(player__username__in=usernames, has_chat_notification=False).update(has_chat_notification=True)

    def removeChatNotification(self, userObj):
        """Remove chat notification for a player"""
        self.gameObj.players.filter(player=userObj, has_chat_notification=True).update(has_chat_notification=False)

    def markPlayersPendingFinish(self, request):
        # If any player is a shadow/bot user, don't mark anyone as pending finish
        if self.gameObj.players.filter(player__username__in=rf.SHADOW_USERNAMES).exists():
            return

        currentUsername = request.user.username if request and hasattr(request, "user") and request.user else ""
        self.gameObj.players.filter(player__isnull=False, is_ai=False).exclude(player__username=currentUsername).update(is_pending_finish=True)

    def clearGeneralDataOnGameEndWithoutSave(self):
        self.gameObj.gameStatus = "FINISHED"
        self.gameObj.rewindData = ""
        self.gameObj.rewindTempData = ""
        self.gameObj.kickoutFlexiData = ""
        # TGZ and RNB
        self.gameObj.autoMoves = None
        # AQY
        self.gameObj.playerTradeData = ""
        # HLC
        self.gameObj.currentPlayersInTurnOrder = None  # Check this doesn't crash game load if game ended
        # RNB
        self.gameObj.serverCurrentPlayerNamesInTurnOrder = None  # Check this doesn't crash game load if game ended
        self.gameObj.transactionID = ""

        # Per-player scratch state. Unlike the Game fields above, which the caller
        # saves, nothing else writes GamePlayer once the game is over, so this has
        # to hit the DB here. Leaving moveDataJSON behind is not harmless: the RNB
        # client's kickstart-recovery block replays allStackData on load, so stale
        # moves can be re-applied to an already-finished game.
        self.gameObj.players.update(hiddenData=None, moveDataJSON=None, currentMoveTime="", currentMoveData="", votesJSON={}, flexiSecondsUsed=0, remainingTurnOrder=None)

    def sendInviteNotifications(self, playerNames, _gameName, _maxPlayers, _gameCode):
        from django_q.tasks import async_task

        async_task("Lobby.sharedFunctions.sharedNotifications.SN_sendInviteNotifications", playerNames, _gameName, _maxPlayers, _gameCode)

    def sendYourTurnNotification(self, gameCode, playerListToNotify, gameID, gameName, gameObj, oldVer, notification_kind=None):
        # from django_q.tasks import async_task
        from datetime import timedelta

        from django.utils import timezone
        from django_q.tasks import schedule

        # Store current game state for validation
        current_turn = gameObj.turn
        current_phase = gameObj.phase
        current_latest_update = gameObj.latestUpdate
        current_players = getattr(gameObj, "currentPlayers", "")

        # Schedule task to run in 2 minutes (120 seconds)
        # Calculate the start time (2 minutes from now)
        start_time = timezone.now() + timedelta(minutes=2)

        schedule(
            "Lobby.sharedFunctions.sharedNotifications.SN_sendNextTurnNotificationWithValidation",
            gameCode,
            playerListToNotify,
            gameID,
            gameName,
            current_latest_update,
            current_turn,
            current_phase,
            current_players,
            oldVer,
            notification_kind,
            next_run=start_time,
            repeats=-1,  # Neg repeats for delete
            schedule_type="O",
        )

    def _sendStartGameNotification(self, request, playerListToNotify):
        """Send async game-start notification to other players."""
        from django_q.tasks import async_task

        if not playerListToNotify or self.isPracticeOrAiGame():
            return

        message_data = rf.BLANK_MESSAGE_TEMPLATE.copy()
        message_data["gameID"] = self.gameObj.id
        message_data["gameName"] = self.getGameName()
        message_data["gameCode"] = self.gameObj.gameCode
        message_data["username"] = request.user.username
        message_data["currentPlayersString"] = ", ".join(self.getArrayOfIsCurrentPlayers())
        message_data["maxPlayers"] = self.gameObj.maxPlayers
        message_data["relatedMainTournamentID"] = self.gameObj.relatedMainTournament.id if self.gameObj.relatedMainTournament else 0
        message_data["relatedMiniTournamentID"] = self.gameObj.relatedMiniTournament.id if self.gameObj.relatedMiniTournament else 0

        async_task(
            "Lobby.sharedFunctions.sharedNotifications.SN_M_sendGameStartNotification",
            playerListToNotify,
            message_data,
        )

    ###### VOTING METHODS #######
    def castVote(self, topic, user, choice):
        """
        Saves a specific choice for a user.
        Example: topic='rewind', choice=2
        """
        # Rewind consent and kickout votes only mean anything while the game is
        # live. Rejecting them here stops a late vote - a stale browser tab, or an
        # AI bot still looping - from re-creating votes that endGame clears.
        # Delete / stats-exclude votes are still legal once finished.
        if self.gameObj.gameStatus == "FINISHED" and topic in (rf.REWIND_CONSENT_VOTE_TOPIC, rf.KICKOUT_VOTE_TOPIC):
            return False

        gp = self.gameObj.players.filter(player=user).first()
        if not gp:
            return False
        votes = dict(gp.votesJSON) if isinstance(gp.votesJSON, dict) else {}
        votes[topic] = choice
        gp.votesJSON = votes
        gp.save(update_fields=["votesJSON"])
        return True

    def processVoteLogic(self, topic, user, choice):
        """
        Processes a vote and returns a dict ready for JsonResponse.
        """
        # 1. Cast the vote (castVote persists the GamePlayer row)
        success = self.castVote(topic, user, choice)
        if not success:
            return {"voteChanged": False}

        # 2. Check if all players have voted
        # NB this "y" seat typo is everywhere! Leave for noe
        ordered_players = self.getAllPlayersOrderedySeatInArray(True)
        missing_players = self.getMissingPlayersNamesArray()

        votes_map = self.getFullSetOfVoteResults(topic, ordered_players, False)

        all_voted = True
        for player, vote in votes_map.items():
            # If using gameObj methods, 'player' might be an object; ensure you compare names
            player_name = player.username if hasattr(player, "username") else player

            if not vote and player_name not in missing_players:
                all_voted = False
                break

        # Prepare base response data
        response_data = {"voteChanged": True, "votesData": json.dumps(votes_map)}

        # 3. Handle Terminal Actions
        if all_voted:
            if topic == rf.DELETE_VOTE_TOPIC:
                self.gameObj.delete()
                response_data["message"] = gettext("Game successfully deleted")
                response_data["redirect_url"] = reverse("index")
            elif topic == rf.STATS_EXCLUDE_VOTE_TOPIC:
                self.gameObj.statsExcludedGame = True
                self.gameObj.save()
                # response_data["message"] = gettext("Game stats excluded")

        return response_data

    def setVoteResults(self, topic, votes):
        # Do not let a post-endGame caller put rewind/kickout votes back.
        if self.gameObj.gameStatus == "FINISHED" and topic in (rf.REWIND_CONSENT_VOTE_TOPIC, rf.KICKOUT_VOTE_TOPIC):
            return
        # This replaces the topic for every player, matching the old whole-topic write.
        for gp in self.gameObj.players.all():
            if isinstance(gp.votesJSON, dict) and topic in gp.votesJSON:
                player_votes = dict(gp.votesJSON)
                player_votes.pop(topic, None)
                gp.votesJSON = player_votes
                gp.save(update_fields=["votesJSON"])
        for username, choice in votes.items():
            gp = self.gameObj.players.filter(player__username=username).first()
            if not gp:
                continue
            player_votes = dict(gp.votesJSON) if isinstance(gp.votesJSON, dict) else {}
            player_votes[topic] = choice
            gp.votesJSON = player_votes
            gp.save(update_fields=["votesJSON"])

    # The topic might not be present, but sometimes we want a full return set of username: T/F
    def getFullSetOfVoteResults(self, topic, usernames, default):
        # Initialize the return dictionary with default for every provided username
        generalReturn = {username: default for username in usernames}

        # If the game is statsExcluded, and you are checking that vote, return True
        if self.gameObj.statsExcludedGame and topic == rf.STATS_EXCLUDE_VOTE_TOPIC:
            # set all to True
            for username in usernames:
                generalReturn[username] = True
            return generalReturn

        # If it is an FCM game with enabled rewinds, return 2 always
        if self.gameObj.gameCode == "FCM" and topic == rf.REWIND_CONSENT_VOTE_TOPIC:
            startingOptionsList = json.loads(self.gameObj.startingOptions) if self.gameObj.startingOptions else []
            if rfFCM.SO_AUTO_ENABLE_REWINDS in startingOptionsList:
                for username in usernames:
                    generalReturn[username] = 2
                return generalReturn

        # If the game is finished, return the all-default set.
        if self.gameObj.gameStatus == "FINISHED":
            return generalReturn

        game_players = {gp.player.username: gp for gp in self.gameObj.players.select_related("player") if gp.player}
        for username in usernames:
            gp = game_players.get(username)
            if gp and isinstance(gp.votesJSON, dict) and topic in gp.votesJSON:
                generalReturn[username] = gp.votesJSON[topic]

        return generalReturn

    # End voting methods


class CNSpresenter(GamePresenter):
    def endGame(self, request, _winner, _finalPositions, _gameID, winnerSeat=None, finalPositionsSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        self.gameObj.rewindData = ""
        self.gameObj.rewindTempData = ""
        self.gameObj.kickoutFlexiData = ""
        self.gameObj.gameStatus = "FINISHED"

        winner_names = self.winnerNamesForSeats([winnerSeat] if winnerSeat is not None else None, _winner)
        self.markWinnerNames(winner_names)
        winner_username = winner_names[0] if winner_names else _winner

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        final_positions = self.namesForSeats(finalPositionsSeats, _finalPositions) if isinstance(finalPositionsSeats, list) else _finalPositions
        convertedFinalPositions = self.buildFinalPositions(final_positions)

        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "CNS", convertedFinalPositions, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        # Tournament processing
        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                [winner_username],
                convertedFinalPositions,
            )

        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                [winner_username],
                convertedFinalPositions,
            )

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)
        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)


class WEBpresenter(GamePresenter):
    def endGame(self, request, _winner, _finalPositions, _gameID):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        names = self.getAllPlayersOrderedySeatInArray(True)
        winnerNamesArray = self.winnerNamesForSeats(
            _winner if isinstance(_winner, (list, tuple)) else None,
            _winner if isinstance(_winner, str) else None,
        )
        self.markWinnerNames(winnerNamesArray)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        for i in range(len(_finalPositions)):
            for j in range(len(_finalPositions[i])):
                _finalPositions[i][j] = names[_finalPositions[i][j]]

        finalResults = []
        for i in range(len(_finalPositions)):
            for j in range(len(_finalPositions[i])):
                text = "Trapped in a dot matrix"
                if i == 0 and len(_finalPositions[i]) == 1:
                    text = "1st - Congratulations!"
                elif i == 0 and len(_finalPositions[i]) > 1:
                    text = "Joint 1st - Congratulations!"
                elif i == 1 and len(_finalPositions[i]) == 1:
                    text = "Runner Up"
                elif i == 1 and len(_finalPositions[i]) > 1:
                    text = "Joint Runner Up"
                finalResults.append([_finalPositions[i][j], text, i])

        new_names = [name for name in names if name not in [item for sublist in _finalPositions for item in sublist]]

        for name in new_names:
            finalResults.append([name, "Trapped in a dot matrix", 9])

        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "WEB", finalResults, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        # Tournament processing
        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                winnerNamesArray,
                finalResults,
            )

        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                winnerNamesArray,
                finalResults,
            )

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            # self.gameObj.deleteGameVotes = {}
            # all_usernames = [gp.player.username for gp in game_players if gp.player]
            # self.gameObj.deleteGameVotes.update(
            #    {username: False for username in all_usernames}
            # )
            # self.gameObj.save()

            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)


class HEXpresenter(GamePresenter):
    def startGame(self, request):
        from Lobby.models import GamePlayer

        import HEX.HEXconstants as rfHEX

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)
        game_players = list(self.gameObj.players.exclude(is_kicked=True).select_related("player"))
        options = json.loads(self.gameObj.startingOptions) if self.gameObj.startingOptions else []
        setup = rfHEX.parse_starting_options(options)
        creator_id = self.gameObj.creator_id
        red_gp = None
        if setup["red_choice"] == "creator":
            red_gp = next((gp for gp in game_players if gp.player_id == creator_id), None)
        elif setup["red_choice"] == "opponent":
            red_gp = next((gp for gp in game_players if gp.player_id != creator_id), None)
        if red_gp is None:
            random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)
        else:
            game_players = [red_gp] + [gp for gp in game_players if gp.pk != red_gp.pk]

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0
        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])
        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players if gp.player]
        self.gameObj.turn = 1
        self.gameObj.phase = rfHEX.PHASE_PLAYING
        self.gameObj.save()

        if not self.gameObj.players.filter(player__username__in=rf.SHADOW_USERNAMES).exists():
            playerListToNotify = [
                gp.player.username
                for gp in game_players
                if gp.player and gp.player.username != request.user.username
            ]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winner=None, _finalPositions=None, _gameID=None, winnerSeats=None, finalPositionsSeats=None):
        from django_q.tasks import async_task

        self.clearGeneralDataOnGameEndWithoutSave()
        winner_usernames = self.winnerNamesForSeats(
            winnerSeats,
            _winner if isinstance(_winner, (str, list, tuple)) else None,
        )
        self.markWinnerNames(winner_usernames)
        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        names_by_seat = self.getSeatNameMap()
        ordered_seats = list(finalPositionsSeats or [])
        if not ordered_seats and _finalPositions:
            ordered_seats = [seat for group in _finalPositions for seat in group]
        if not ordered_seats:
            ordered_seats = list(names_by_seat.keys())
        rows = []
        for pos, seat in enumerate(ordered_seats):
            username = names_by_seat.get(seat, "Unknown")
            if not winner_usernames:
                pos_text = "Draw"
            elif len(winner_usernames) > 1:
                pos_text = "Joint 1st - Congratulations!" if username in winner_usernames else f"{pos + 1}th"
            else:
                pos_text = "1st - Congratulations!" if username in winner_usernames else ("Runner Up" if pos == 1 else f"{pos + 1}th")
            rows.append([username, pos_text, pos])

        if not self.gameObj.players.filter(player__username__in=rf.SHADOW_USERNAMES).exists():
            async_task(
                "Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame",
                "HEX",
                rows,
                _gameID or self.gameObj.id,
                self.gameObj.gamePace,
                self.getGameName(),
                request.user.username,
            )


class BSLpresenter(GamePresenter):
    def startGame(self, request):
        from Lobby.models import GamePlayer

        import BSL.BSLconstants as rfBSL
        import BSL.codec as bsl_codec

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)
        game_players = list(self.gameObj.players.exclude(is_kicked=True).select_related("player"))
        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0
        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])
        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players if gp.player]
        self.gameObj.turn = 1
        self.gameObj.phase = rfBSL.PHASE_PLAYING
        options = json.loads(self.gameObj.startingOptions) if self.gameObj.startingOptions else []
        standard_deployment = rfBSL.uses_standard_deployment(options)
        initial = bsl_codec.initial_data(
            len(game_players),
            standard_deployment,
            random.Random(self.gameObj.playerOrderSeed),
        )
        self.gameObj.gameData = bsl_codec.encode(initial)
        self.gameObj.save()

        if not self.gameObj.players.filter(player__username__in=rf.SHADOW_USERNAMES).exists():
            playerListToNotify = [
                gp.player.username
                for gp in game_players
                if gp.player and gp.player.username != request.user.username
            ]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winner=None, _finalPositions=None, _gameID=None, winnerSeats=None, finalPositionsSeats=None):
        from django_q.tasks import async_task

        self.clearGeneralDataOnGameEndWithoutSave()
        winner_usernames = self.winnerNamesForSeats(
            winnerSeats,
            _winner if isinstance(_winner, (str, list, tuple)) else None,
        )
        self.markWinnerNames(winner_usernames)
        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        names_by_seat = self.getSeatNameMap()
        ordered_seats = list(finalPositionsSeats or [])
        if not ordered_seats and _finalPositions:
            ordered_seats = [seat for group in _finalPositions for seat in group]
        if not ordered_seats:
            ordered_seats = list(names_by_seat.keys())
        rows = []
        for pos, seat in enumerate(ordered_seats):
            username = names_by_seat.get(seat, "Unknown")
            if not winner_usernames:
                pos_text = "Draw"
            elif len(winner_usernames) > 1:
                pos_text = "Joint 1st - Congratulations!" if username in winner_usernames else f"{pos + 1}th"
            else:
                pos_text = "1st - Congratulations!" if username in winner_usernames else ("Runner Up" if pos == 1 else f"{pos + 1}th")
            rows.append([username, pos_text, pos])

        if not self.gameObj.players.filter(player__username__in=rf.SHADOW_USERNAMES).exists():
            async_task(
                "Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame",
                "BSL",
                rows,
                _gameID or self.gameObj.id,
                self.gameObj.gamePace,
                self.getGameName(),
                request.user.username,
            )


class ESTpresenter(GamePresenter):
    def startGame(self, request):
        from Lobby.models import GamePlayer

        import EST.ESTconstants as rfEST
        import EST.codec as est_codec
        import EST.setup as est_setup

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)
        game_players = list(self.gameObj.players.exclude(is_kicked=True).select_related("player"))
        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0
        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])
        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players if gp.player]
        self.gameObj.turn = 1
        self.gameObj.phase = rfEST.PHASE_PLAYING
        state, bag = est_setup.initial_state(len(game_players), random.Random(self.gameObj.playerOrderSeed))
        initial = [rfEST.EXPORT_VERSION, state, [], 1, json.loads(json.dumps(state))]
        self.gameObj.gameData = est_codec.encode(initial)
        self.gameObj.serverData = json.dumps(bag, separators=(",", ":"))
        self.gameObj.save()

        if not self.gameObj.players.filter(player__username__in=rf.SHADOW_USERNAMES).exists():
            playerListToNotify = [
                gp.player.username
                for gp in game_players
                if gp.player and gp.player.username != request.user.username
            ]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winner=None, _finalPositions=None, _gameID=None, winnerSeats=None, finalPositionsSeats=None):
        from django_q.tasks import async_task

        self.clearGeneralDataOnGameEndWithoutSave()
        winner_usernames = self.winnerNamesForSeats(
            winnerSeats,
            _winner if isinstance(_winner, (str, list, tuple)) else None,
        )
        self.markWinnerNames(winner_usernames)
        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        names_by_seat = self.getSeatNameMap()
        ordered_seats = list(finalPositionsSeats or [])
        if not ordered_seats and _finalPositions:
            ordered_seats = [seat for group in _finalPositions for seat in group]
        if not ordered_seats:
            ordered_seats = list(names_by_seat.keys())
        rows = []
        for pos, seat in enumerate(ordered_seats):
            username = names_by_seat.get(seat, "Unknown")
            if not winner_usernames:
                pos_text = "Draw"
            elif len(winner_usernames) > 1:
                pos_text = "Joint 1st - Congratulations!" if username in winner_usernames else f"{pos + 1}th"
            else:
                pos_text = "1st - Congratulations!" if username in winner_usernames else ("Runner Up" if pos == 1 else f"{pos + 1}th")
            rows.append([username, pos_text, pos])

        if not self.gameObj.players.filter(player__username__in=rf.SHADOW_USERNAMES).exists():
            async_task(
                "Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame",
                "EST",
                rows,
                _gameID or self.gameObj.id,
                self.gameObj.gamePace,
                self.getGameName(),
                request.user.username,
            )


class AQYpresenter(GamePresenter):
    def endGame(self, request, _winner, _finalPositions, _gameID):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        names = self.getAllPlayersOrderedySeatInArray(True)
        winnerNamesArray = self.winnerNamesForSeats(
            _winner if isinstance(_winner, (list, tuple)) else None,
            _winner if isinstance(_winner, str) else None,
        )
        self.markWinnerNames(winnerNamesArray)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        for i in range(len(_finalPositions)):
            for j in range(len(_finalPositions[i])):
                _finalPositions[i][j] = names[_finalPositions[i][j]]

        finalResults = []
        for i in range(len(_finalPositions)):
            for j in range(len(_finalPositions[i])):
                text = "Lost in Antiquity (POS ERROR)"
                if i == 0 and len(_finalPositions[i]) == 1:
                    text = "1st - Congratulations!"
                elif i == 0 and len(_finalPositions[i]) > 1:
                    text = "Joint 1st - Congratulations!"
                elif i == 1 and len(_finalPositions[i]) == 1:
                    text = "Runner Up"
                elif i == 1 and len(_finalPositions[i]) > 1:
                    text = "Joint Runner Up"
                finalResults.append([_finalPositions[i][j], text, i])

        new_names = [name for name in names if name not in [item for sublist in _finalPositions for item in sublist]]

        for name in new_names:
            finalResults.append([name, "Lost in Antiquity", 9])

        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "AQY", finalResults, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                winnerNamesArray,
                finalResults,
            )

        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                winnerNamesArray,
                finalResults,
            )

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)

    def getCurrentPlayersArrayAQY(self):
        all_players = self.gameObj.players.exclude(is_kicked=True).select_related("player")

        _currentPlayers = []
        for gp in all_players:
            if gp.player:
                if self.hasMoveEndData(gp.player.username):
                    pass
                elif gp.player.username != "AqyBot":
                    _currentPlayers.append(gp.player.username)

        return _currentPlayers

    def hasMoveEndData(self, name):
        seat = self.seatPosition(name)
        gp = self.gameObj.players.filter(seat_order=seat).first()
        if not gp:
            return False
        return bool(gp.currentMoveData != "" and gp.currentMoveTime != "MID_PHASE" and gp.currentMoveTime != "PRE_MOVE")

    def updateSingleMove(self, name, data, deleteMove=False):
        import time

        currentTime = str(int(time.time()) * 1000)
        seat = self.seatPosition(name)

        if deleteMove:
            currentTime = ""
            data = ""

        gp = self.gameObj.players.filter(seat_order=seat).first()
        if gp:
            gp.currentMoveTime = currentTime
            gp.currentMoveData = data
            gp.save()

    def updatePreMove(self, name, phase, data):
        import base64
        import gzip
        import json

        seat = self.seatPosition(name)
        newJsonEntry = {"playerIndex": seat, "phase": phase, "data": data}

        gp = self.gameObj.players.filter(seat_order=seat).first()
        if not gp:
            return

        if (gp.currentMoveData == "" or gp.currentMoveData is None) and data[0] != -999:
            dataArray = []
            dataArray.append(newJsonEntry)
            gp.currentMoveTime = "PRE_MOVE"
            gp.currentMoveData = base64.b64encode(gzip.compress(json.dumps(dataArray).encode("utf-8"))).decode("utf-8")
            gp.save()
            return

        current_data = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(gp.currentMoveData))).decode("utf-8"))
        index_to_remove = next(
            (index for index, entry in enumerate(current_data) if entry.get("phase") == phase),
            None,
        )
        if index_to_remove is not None:
            del current_data[index_to_remove]
        if data[0] != -999:
            current_data.append(newJsonEntry)
        gp.currentMoveData = base64.b64encode(gzip.compress(json.dumps(current_data).encode("utf-8"))).decode("utf-8")
        gp.save()

    def deleteAllPreMoves(self):
        for gp in self.gameObj.players.all():
            if gp.currentMoveTime == "PRE_MOVE":
                gp.currentMoveTime = ""
                gp.currentMoveData = ""
                gp.save()

    def getMoveData(self, name):
        seat = self.seatPosition(name)
        gp = self.gameObj.players.filter(seat_order=seat).first()
        return gp.currentMoveData if gp else ""

    def getMoveDataTime(self, name):
        seat = self.seatPosition(name)
        gp = self.gameObj.players.filter(seat_order=seat).first()
        return gp.currentMoveTime if gp else ""

    def clearAllMoveData(self):
        for gp in self.gameObj.players.all():
            gp.currentMoveTime = ""
            gp.currentMoveData = ""
            gp.save()

    def getJsonMoveResponse(self):
        import time

        readyPlayers = []
        jsonResponse = []

        for i in range(self.gameObj.maxPlayers):
            gp = self.gameObj.players.filter(seat_order=i).first()
            player_data = gp.currentMoveData if gp else ""
            player_time = gp.currentMoveTime if gp else ""

            if player_data == "":
                readyPlayers.append(False)
                if not player_time:
                    player_time = int(time.time() * 1000)
                jsonResponse.append({"timestamp": int(player_time), "content": player_data})
            else:
                readyPlayers.append(True)
                jsonResponse.append({"timestamp": int(player_time), "content": player_data})

        readyWithBots = False
        readyCount = sum(readyPlayers)
        nbBots = self.gameObj.players.filter(is_missing=True).count()
        if readyCount + nbBots == self.gameObj.maxPlayers:
            readyWithBots = True

        if all(readyPlayers) or readyWithBots:
            jsonResponse.append({"allReady": True})
        else:
            jsonResponse = [{"ready": readyPlayers}]
            jsonResponse.append({"allReady": False})  # ignore this linting error for now

        return jsonResponse

    def removePlayerTrade(self, entry):
        import base64
        import gzip
        import json

        if self.gameObj.playerTradeData == "":
            return

        playerTradeData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(self.gameObj.playerTradeData))).decode("utf-8"))

        for subarray in playerTradeData["playerTrades"]:
            if subarray == entry:
                playerTradeData["playerTrades"].remove(subarray)

        self.gameObj.playerTradeData = base64.b64encode(gzip.compress(json.dumps(playerTradeData).encode("utf-8"))).decode("utf-8")

    def markPromiseComplete(self, promise):
        import base64
        import gzip
        import json

        if self.gameObj.playerTradeData != "":
            playerTradeData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(self.gameObj.playerTradeData))).decode("utf-8"))

            for i, player in enumerate(playerTradeData["playerCityLockedData"]):
                if len(player) > 0:
                    playerData = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(player))).decode("utf-8"))
                    for playerPromise in playerData[8]:
                        if playerPromise == promise:
                            playerData[8].remove(promise)
                    playerTradeData["playerCityLockedData"][i] = base64.b64encode(gzip.compress(json.dumps(playerData).encode("utf-8"))).decode("utf-8")

            self.gameObj.playerTradeData = base64.b64encode(gzip.compress(json.dumps(playerTradeData).encode("utf-8"))).decode("utf-8")

        raw_data = json.loads(safe_gzip_decompress(bytearray(base64.b64decode(self.gameObj.gameData))).decode("utf-8"))
        for playerData in raw_data[1]:
            for playerPromise in playerData[9]:
                if playerPromise == promise:
                    playerData[9].remove(promise)

        self.gameObj.gameData = base64.b64encode(gzip.compress(json.dumps(raw_data).encode("utf-8"))).decode("utf-8")


class TGZpresenter(GamePresenter):
    def endGame(self, request, _winnerUsername, _finalPositions, _tournamentData, _gameID, winnerSeat=None, finalPositionsSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import (
            SF_M_ProcessAnyTournamentEndGame,
        )

        self.clearGeneralDataOnGameEndWithoutSave()

        self.gameObj.rewindData = ""
        self.gameObj.rewindTempData = ""
        self.gameObj.kickoutFlexiData = ""
        self.gameObj.gameStatus = "FINISHED"

        winner_names = self.winnerNamesForSeats([winnerSeat] if winnerSeat is not None else None, _winnerUsername)
        self.markWinnerNames(winner_names)
        winner_username = winner_names[0] if winner_names else _winnerUsername

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        final_positions = self.namesForSeats(finalPositionsSeats, _finalPositions) if finalPositionsSeats else _finalPositions

        # Convert final_positions from simple list to list of lists format
        convertedFinalPositions = []
        for pos, username in enumerate(final_positions):
            if pos == 0:
                posText = "1st - Congratulations!"
            elif pos == 1:
                posText = "2nd"
            elif pos == 2:
                posText = "3rd"
            elif pos == 3:
                posText = "4th"
            elif pos == 4:
                posText = "5th"
            elif pos == 5:
                posText = "6th"
            else:
                posText = "Last"

            convertedFinalPositions.append([username, posText, pos])

        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "TGZ", convertedFinalPositions, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                [winner_username],
                _tournamentData,
            )
        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                [winner_username],
                _tournamentData,
            )

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True, player__username="TGZtourneyAdmin"))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        allPlayersL = self.getAllPlayersOrderedySeatInArray()

        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)
            if request.user.username != allPlayersL[0]:
                self.sendYourTurnNotification(
                    "TGZ",
                    [allPlayersL[0]],
                    self.gameObj.id,
                    self.gameObj.gameName,
                    self.gameObj,
                    self.gameObj.latestUpdate,
                )

    def isExternalTournamentGame(self):
        """
        External tournament games are TGZ games created outside the normal tournament system.
        This is stored as a field on the game model.
        TODO: change this to check game names. There will be no more extTgames
        """
        return self.gameObj.externalTournamentGame


class INDpresenter(GamePresenter):
    def endGame(self, request, _winnerUseranme, _finalPositions, _tournamentData, _gameID, winnerSeat=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import (
            # TODO: get this working
            SF_M_ProcessAnyTournamentEndGame,
        )

        self.clearGeneralDataOnGameEndWithoutSave()
        self.clearAllPreMoveData()

        winner_names = self.winnerNamesForSeats([winnerSeat] if winnerSeat is not None else None, _winnerUseranme)
        self.markWinnerNames(winner_names)
        winner_username = winner_names[0] if winner_names else _winnerUseranme

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        # _finalPositions is just an array of playerIndexes
        # finalPositionsArr is an array of [pos, username]
        finalPositionsArr = []
        for seatPos in _finalPositions:
            finalPositionsArr.append(self.getAllPlayersOrderedySeatInArray()[seatPos])

        # Convert finalPositionsArr from simple list to list of lists format
        convertedFinalPositions = []
        for pos, username in enumerate(finalPositionsArr):
            if pos == 0:
                posText = "1st - Congratulations!"
            elif pos == 1:
                posText = "2nd"
            elif pos == 2:
                posText = "3rd"
            elif pos == 3:
                posText = "4th"
            elif pos == 4:
                posText = "5th"
            elif pos == 5:
                posText = "6th"
            else:
                posText = "Last"

            convertedFinalPositions.append([username, posText, pos])

        # Now send winning notification
        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "IND", convertedFinalPositions, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                [winner_username],
                _tournamentData,
            )

        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                [winner_username],
                _tournamentData,
            )

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        # Only do this if no gameData ie not a form -- WHAT DOES THIS MEAN??
        if self.gameObj.gameData == "" or self.gameObj.gameData is None:
            self.gameObj.playerOrderSeed = random.randint(1000, 32767)
            game_players = list(self.gameObj.players.all())
            random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

            for idx, gp in enumerate(game_players):
                gp.seat_order = idx
                gp.remainingTurnOrder = idx + 1
                gp.is_current = gp.player and idx == 0
            GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

            self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            all_players = list(self.gameObj.players.select_related("player"))
            player_usernames = [gp.player.username for gp in all_players if gp.player]
            self.gameObj.save()

            playerListToNotify = [username for username in player_usernames if username != request.user.username]
            # The tournament sends out game start notifications
            self._sendStartGameNotification(request, playerListToNotify)
            allPlayersL = self.getAllPlayersOrderedySeatInArray()
            if request.user.username != allPlayersL[0]:
                self.sendYourTurnNotification(
                    "IND",
                    [allPlayersL[0]],
                    self.gameObj.id,
                    self.gameObj.gameName,
                    self.gameObj,
                    self.gameObj.latestUpdate,
                )

    #########################################################
    #
    #   PRE MOVE FUNCTIONS (IND-specific simultaneous moves)
    #
    #########################################################

    def _get_game_player(self, name):
        return self.gameObj.players.select_related("player").filter(player__username=name).first()

    def getOrScaffoldAllPreMoveData(self):
        """Rows are [name, phases, timestamp, moveData]; storage is per GamePlayer."""
        game_players = list(self.gameObj.players.select_related("player").order_by("seat_order"))

        rows = []
        for gp in game_players:
            display_name = gp.player.username if gp.player else f"Seat {gp.seat_order}"
            state = gp.moveDataJSON if isinstance(gp.moveDataJSON, dict) else None
            if state and "phases" in state and "data" in state:
                phases = state["phases"]
                time_value = gp.currentMoveTime
                move_data = state.get("data", [])
            else:
                phases = [-1]
                time_value = ""
                move_data = []
            rows.append([display_name, phases, time_value, move_data])
        return rows

    def insertPlayerPreMoveData(self, name, phasesArr, moveArr):
        gp = self._get_game_player(name)
        if not gp:
            return
        gp.currentMoveTime = str(int(time.time()) * 1000)
        gp.moveDataJSON = {"phases": phasesArr, "data": moveArr}
        gp.save(update_fields=["currentMoveTime", "moveDataJSON"])

    def getAllPreMoveDataCompressed(self):
        import base64
        import gzip

        allData = self.getOrScaffoldAllPreMoveData()
        for entry in allData:
            if len(entry[3]) > 0 and entry[3][0] != self.gameObj.turn:
                entry[1] = [-1]
                entry[2] = ""
                entry[3] = []
        return base64.b64encode(gzip.compress(json.dumps(allData, separators=(",", ":")).encode("utf-8"))).decode("utf-8")

    def getCompressedPreMoveArr(self, name):
        import base64
        import gzip

        playerMoveDataArr = next((row for row in self.getOrScaffoldAllPreMoveData() if row[0] == name), None)
        # Check for invalid moves, and return ""
        if playerMoveDataArr is None or len(playerMoveDataArr) != 4:
            return ""
        if len(playerMoveDataArr[3]) == 0:
            return ""
        if playerMoveDataArr[3][0] != self.gameObj.turn:
            playerMoveDataArr[1] = [-1]
            playerMoveDataArr[2] = ""
            playerMoveDataArr[3] = []
            return ""
        return base64.b64encode(gzip.compress(json.dumps(playerMoveDataArr, separators=(",", ":")).encode("utf-8"))).decode("utf-8")

    def clearAllPreMoveData(self):
        self.gameObj.players.update(moveDataJSON=None, currentMoveTime="")

    def doesPlayerHavePreMove(self, name):
        playerMoveDataArr = next((row for row in self.getOrScaffoldAllPreMoveData() if row[0] == name), None)
        return bool(playerMoveDataArr and len(playerMoveDataArr[3]) > 0)


class BUSpresenter(GamePresenter):
    def endGame(self, request, _winnerUsername, _finalPositions, _tournamentData, _gameID, winnerSeat=None, finalPositionsSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import (
            SF_M_ProcessAnyTournamentEndGame,
        )

        self.clearGeneralDataOnGameEndWithoutSave()

        self.gameObj.rewindData = ""
        self.gameObj.rewindTempData = ""
        self.gameObj.kickoutFlexiData = ""
        self.gameObj.gameStatus = "FINISHED"

        winner_gp = self.resolveGamePlayer(winnerSeat, _winnerUsername)
        if winner_gp:
            winner_gp.winner = True
            winner_gp.save()
        winner_username = winner_gp.player.username if winner_gp and winner_gp.player else _winnerUsername

        # Need to save here, so it is FN for tournament
        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        final_positions = self.namesForSeats(finalPositionsSeats, _finalPositions) if isinstance(finalPositionsSeats, list) else _finalPositions
        convertedFinalPositions = self.buildFinalPositions(final_positions)

        # Now send winning notification
        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "BUS", convertedFinalPositions, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                [winner_username],
                _tournamentData,
            )
        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                [winner_username],
                _tournamentData,
            )

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        if self.gameObj.playerOrderSeed == 0:
            self.gameObj.playerOrderSeed = random.randint(0, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True))
        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        if self.isTrainingGame():
            # Set the first player by seat as current
            for gp in game_players:
                if gp.seat_order == 0:
                    gp.is_current = True
                else:
                    gp.is_current = False
            GamePlayer.objects.bulk_update(game_players, ["is_current"])

        # Initialize rewind consent on each GamePlayer.
        rewind_votes = {}
        host_username = self.gameObj.host.username if self.gameObj.host else None
        for gp in game_players:
            if gp.player:
                username = gp.player.username
                if username == host_username:
                    rewind_votes[username] = 2
                else:
                    rewind_votes[username] = 0

        if self.gameObj.players.filter(player__username="SHADOW").exists():
            # For training games, all players get full rewind consent
            for username in rewind_votes:
                rewind_votes[username] = 2

        self.setVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, rewind_votes)

        # required to send correct start player notification
        self.gameObj.save()

        # The tournament sends out game start notifications ## TODO compare this to other starts
        if self.gameObj.relatedMainTournament is None and self.gameObj.relatedMiniTournament is None and not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]

            self._sendStartGameNotification(request, playerListToNotify)


def rnbPhaseOrder(phase):
    # Production setup is numbered 17 but runs between the production turn-order conflict (2) and production (3)
    return rfRNB.PHASE_CONFLICT_PRODUCTION_TURN_ORDER + 0.5 if phase == rfRNB.PHASE_PRODUCTION_SETUP_TO else phase


class RNBpresenter(GamePresenter):
    def _takeQueueHeadAsCurrentIfNone(self):
        # A conflict-end save can send a queue that starts with a real player but name
        # the just-kicked bot as its single current player, and a production-phase
        # resignation removes the head without naming the next player; either way
        # nobody is current, so the homepage goes blank and no turn notification fires.
        # The queue itself is correct, so take its head.
        if self.gameObj.gameStatus != "ACTIVE" or self.gameObj.phase not in rfRNB.MAIN_PHASES:
            return
        queue = self.getRemainingTurnOrderNames()
        if queue and not self.gameObj.players.filter(is_current=True).exists():
            self._setRemainingTurnOrder(queue)
            head = self.gameObj.players.filter(player__username=queue[0]).first()
            if head:
                head.is_current = True
                head.availabilityAnchor = int(time.time() * 1000)
                head.save(update_fields=["is_current", "availabilityAnchor"])

    def setServerCurrentPlayerNamesInTurnOrder(self, playersInTurnOrderArray, seats=None):
        super().setServerCurrentPlayerNamesInTurnOrder(playersInTurnOrderArray, seats)
        self._takeQueueHeadAsCurrentIfNone()

    def addMissingPlayer(self, user):
        super().addMissingPlayer(user)
        self._takeQueueHeadAsCurrentIfNone()

    def quickIsMyMove(self, loggedInPlayerUsername=None):
        # Return False if no username is provided
        if loggedInPlayerUsername is None:
            return False

        currentPlayersList = self.getRemainingTurnOrderNames()

        if not currentPlayersList:
            return True
        # If you are front of the queue, it is your turn
        if currentPlayersList[0] == loggedInPlayerUsername:
            return True
        # If you are IN the list, BUT have a preset move, return false
        if loggedInPlayerUsername in currentPlayersList:
            gp = self.gameObj.players.filter(player__username=loggedInPlayerUsername).first()
            presetMoves = gp.moveDataJSON if gp and gp.moveDataJSON else []
            for entry in presetMoves:
                if entry["turn"] == self.gameObj.turn and entry["phase"] == self.gameObj.phase:
                    # conflictPreset is a 3-element array: [conflictDecision, prayingDecision, turnOrderDecision]
                    # conflictDecision: 0 = Wait & See, 1 = No conflict, 2 = Call conflict
                    # Wait & See means the player hasn't made a firm decision yet — keep lobby green.
                    conflict_preset = entry.get("conflictPreset", [])
                    if len(conflict_preset) and conflict_preset[0] == 0:
                        continue
                    return False

        return not currentPlayersList or loggedInPlayerUsername in currentPlayersList or currentPlayersList[0] in rf.SHADOW_USERNAMES

    def endGame(self, request, _winnerUseranme, _finalPositions, _tournamentData, _gameID, _winningPlayerScore, winnerSeat=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import (
            # TODO: get this working
            SF_M_ProcessAnyTournamentEndGame,
        )

        self.clearGeneralDataOnGameEndWithoutSave()

        is_team_game = self.isRNBTeamGame()
        team_numbers = self.getRNBTeamNumbers() if is_team_game else []
        seat_names = self.getAllPlayersOrderedySeatInArray(True) if is_team_game else self.getAllPlayersOrderedySeatInArray()

        if is_team_game:
            winner_team = team_numbers[winnerSeat] if winnerSeat is not None and winnerSeat < len(team_numbers) else next((tn for seat, tn in enumerate(team_numbers) if seat < len(seat_names) and seat_names[seat] == _winnerUseranme), -1)
            winner_seats = [seat for seat, tn in enumerate(team_numbers) if tn == winner_team]
            winner_names = [seat_names[seat] for seat in winner_seats if seat < len(seat_names)]
        else:
            winner_names = self.winnerNamesForSeats([winnerSeat] if winnerSeat is not None else None, _winnerUseranme)
        self.markWinnerNames(winner_names)
        winner_username = winner_names[0] if winner_names else _winnerUseranme

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        # Convert final positions to [username, posText, pos]
        convertedFinalPositions = []
        if is_team_game:
            seen_teams = []
            for seatPos in _finalPositions:
                if seatPos >= len(team_numbers):
                    continue
                team = team_numbers[seatPos]
                if team in seen_teams:
                    continue
                seen_teams.append(team)
                pos = len(seen_teams) - 1
                posText = "1st - Congratulations!" if pos == 0 else ("2nd" if pos == 1 else ("3rd" if pos == 2 else "Last"))
                for member_seat in _finalPositions:
                    if member_seat < len(team_numbers) and team_numbers[member_seat] == team:
                        convertedFinalPositions.append([seat_names[member_seat], posText, pos])
        else:
            # _finalPositions is just an array of playerIndexes
            finalPositionsArr = []
            for seatPos in _finalPositions:
                finalPositionsArr.append(seat_names[seatPos])

            for pos, username in enumerate(finalPositionsArr):
                if pos == 0:
                    posText = "1st - Congratulations!"
                elif pos == 1:
                    posText = "2nd"
                elif pos == 2:
                    posText = "3rd"
                elif pos == 3:
                    posText = "4th"
                elif pos == 4:
                    posText = "5th"
                elif pos == 5:
                    posText = "6th"
                else:
                    posText = "Last"

                convertedFinalPositions.append([username, posText, pos])

        # if solo, store the score
        if self.gameObj.maxPlayers == 1:
            startingMap = json.loads(self.gameObj.startingMap)
            uniqueID = startingMap[-1].get("UK", -1)
            if uniqueID >= 0:
                from RNB.models import RNBmap, RNBMapScore
                # 1. Get the actual map object using the uniqueID
                map_obj = RNBmap.objects.get(uniqueID=uniqueID)

                # 2. Pass the object to the manager
                _entry, _is_new_record = RNBMapScore.objects.add_highscore(
                    user=request.user,
                    game=self.gameObj,
                    map_ref=map_obj,  # Pass the OBJECT
                    score=_winningPlayerScore,
                )

        # Now send winning notification - if not solo
        elif not self.gameObj.players.filter(player__username="SHADOW").exists() and self.gameObj.maxPlayers > 1:
            async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "RNB", convertedFinalPositions, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

            if self.gameObj.relatedMainTournament and not is_team_game:
                SF_M_ProcessAnyTournamentEndGame(
                    request,
                    self.gameObj.relatedMainTournament,
                    self.gameObj,
                    [winner_username],
                    _tournamentData,
                )

            if self.gameObj.relatedMiniTournament and not is_team_game:
                SF_M_ProcessAnyTournamentEndGame(
                    request,
                    self.gameObj.relatedMiniTournament,
                    self.gameObj,
                    [winner_username],
                    _tournamentData,
                )

    def isRNBTeamGame(self):
        starting_options = json.loads(self.gameObj.startingOptions) if self.gameObj.startingOptions else []
        return rfRNB.SO_TEAM_GAME in starting_options

    def getRNBTeamNumbers(self):
        """Team number per seat (player index), or -1 when the game is not a team game."""
        if not self.isRNBTeamGame():
            return [-1] * self.gameObj.players.count()
        return [gp.teamNumber if gp.teamNumber is not None else i // 2 for i, gp in enumerate(self.gameObj.players.order_by("seat_order"))]

    def isRNBTeamHostSetupEligible(self):
        """Only the creator-host who is actually playing may use the pre-start team setup."""
        if not self.isRNBTeamGame():
            return False
        if not self.gameObj.host_id or not self.gameObj.creator_id or self.gameObj.host_id != self.gameObj.creator_id:
            return False
        return self.gameObj.players.filter(player_id=self.gameObj.host_id, is_kicked=False, is_missing=False).exists()

    def isRNBTeamSetupPending(self):
        if not self.isRNBTeamHostSetupEligible():
            return False
        if self.gameObj.gameStatus not in ("WAITING", "AVAILABLE", "PRIVATE"):
            return False
        player_count = self.gameObj.players.filter(player__isnull=False, is_kicked=False, is_missing=False).count()
        return player_count == self.gameObj.maxPlayers

    def _teamHasActiveTeammate(self, gp):
        if not gp or not self.isRNBTeamGame() or gp.teamNumber is None:
            return False
        return self.gameObj.players.filter(teamNumber=gp.teamNumber).exclude(pk=gp.pk).exclude(player__isnull=True).filter(is_missing=False, is_kicked=False).exists()

    def addMissingPlayer(self, user):
        if self.isRNBTeamGame():
            gp = self.gameObj.players.filter(player=user).first()
            if gp and self._teamHasActiveTeammate(gp):
                if not gp.is_missing:
                    gp.is_missing = True
                    gp.is_current = False
                    gp.save()
                return
        super().addMissingPlayer(user)
        self._takeQueueHeadAsCurrentIfNone()

    def addKickedPlayer(self, user):
        if self.isRNBTeamGame():
            gp = self.gameObj.players.filter(player=user).first()
            if gp and self._teamHasActiveTeammate(gp):
                if not gp.is_kicked:
                    gp.is_kicked = True
                    gp.is_current = False
                    gp.save()
                return
        super().addKickedPlayer(user)
        if self.isRNBTeamGame():
            self._takeQueueHeadAsCurrentIfNone()

    def _resolveTurnOrderGamePlayers(self, names, seats=None):
        if not self.isRNBTeamGame():
            return super()._resolveTurnOrderGamePlayers(names, seats)
        # Team mode keeps a kicked/missing seat while its teammate still plays both seats.
        players = list(self.gameObj.players.select_related("player"))
        by_seat = {gp.seat_order: gp for gp in players if gp.player}
        by_name = {gp.player.username: gp for gp in players if gp.player}
        names = names if isinstance(names, (list, tuple)) else []
        seats = seats if isinstance(seats, (list, tuple)) else []
        resolved = []
        seen = set()
        for index in range(max(len(names), len(seats))):
            seat = seats[index] if index < len(seats) else None
            if isinstance(seat, str) and seat.isdigit():
                seat = int(seat)
            gp = by_seat.get(seat) if isinstance(seat, int) else None
            if gp is None and index < len(names):
                gp = by_name.get(names[index])
            if gp and gp.pk not in seen:
                resolved.append(gp)
                seen.add(gp.pk)
        return resolved

    def getRemainingTurnOrderNames(self):
        if not self.isRNBTeamGame():
            return super().getRemainingTurnOrderNames()
        rows = list(self.gameObj.players.filter(remainingTurnOrder__isnull=False).select_related("player").order_by("remainingTurnOrder"))
        if rows:
            return [gp.player.username for gp in rows if gp.player]
        return self.gameObj.serverCurrentPlayerNamesInTurnOrder or []

    def rnbCanActForQueueHead(self, head_name, username):
        if head_name == username:
            return True
        if not self.isRNBTeamGame():
            return False
        head_gp = self.gameObj.players.select_related("player").filter(player__username=head_name).first()
        user_gp = self.gameObj.players.select_related("player").filter(player__username=username).first()
        if not head_gp or not user_gp or head_gp.teamNumber is None or head_gp.teamNumber != user_gp.teamNumber:
            return False
        return bool(head_gp.is_missing or head_gp.is_kicked)

    def startGame(self, request, preserve_team_order=False):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        # self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        if self.isRNBTeamGame():
            # Teams are shuffled as blocks; teammates stay in their pair.
            by_team = {}
            for gp in game_players:
                by_team.setdefault(gp.teamNumber if gp.teamNumber is not None else 99, []).append(gp)
            valid_roster = len(by_team) == self.gameObj.maxPlayers // 2 and all(len(members) == 2 for members in by_team.values())
            if not valid_roster:
                ordered = sorted(game_players, key=lambda gp: (gp.seat_order is None, gp.seat_order or 0, gp.id))
                by_team = {i // 2: ordered[i : i + 2] for i in range(0, len(ordered) - 1, 2)}
            team_keys = list(by_team.keys())
            if preserve_team_order:
                team_keys.sort()
            else:
                random.Random(self.gameObj.playerOrderSeed).shuffle(team_keys)
            ordered_players = []
            for new_team, key in enumerate(team_keys):
                members = sorted(by_team[key], key=lambda gp: (gp.seat_order is None, gp.seat_order or 0, gp.id))
                for gp in members:
                    gp.teamNumber = new_team
                    ordered_players.append(gp)
            game_players = ordered_players
        else:
            random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players]

        update_fields = ["seat_order", "is_current", "remainingTurnOrder"]
        if self.isRNBTeamGame():
            update_fields.append("teamNumber")
        GamePlayer.objects.bulk_update(game_players, update_fields)

        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)

    # def getCurrentPlayers(self):
    #    all_players = self.gameObj.players.exclude(is_kicked=True).select_related("player")
    #
    #    _currentPlayers = []
    #    for gp in all_players:
    #        if gp.player:
    #            if self.hasMoveEndData(gp.player.username):
    #                pass
    #            elif gp.player.username != "RnbBot":
    #                _currentPlayers.append(gp.player.username)
    #
    #    return ", ".join(_currentPlayers)
    #

    def playerHasPreMove(self, name):
        # This calls getCurrentMoveDataForPlayer
        currentMove = self.getCurrentMoveDataForPlayer(name)

        # In Python, {} is falsy.
        # This returns True if data exists, False if it is {}
        return bool(currentMove)

    def getCurrentMoveDataForPlayer(self, name):
        seat = self.seatPosition(name)
        if seat == -1:
            return {}
        gp = self.gameObj.players.filter(seat_order=seat).first()
        gp_move_data = gp.moveDataJSON if gp and gp.moveDataJSON else []
        # Exact phase first: setup (17) follows wonder (15), so the old first-match
        # fallback could return a stale phase-15 entry instead of the setup move.
        for entry in gp_move_data:
            if entry["turn"] == self.gameObj.turn and entry["phase"] == self.gameObj.phase:
                return entry
        for entry in gp_move_data:
            if entry["turn"] == self.gameObj.turn and entry["phase"] in (self.gameObj.phase - 1, self.gameObj.phase - rfRNB.PHASE_LOOKBACK_AMOUNT):
                return entry
        return {}

    def getAllMyMoveDataForPlayer(self, name):
        seat = self.seatPosition(name)
        if seat == -1:
            return []
        allMoves = []
        gp = self.gameObj.players.filter(seat_order=seat).first()
        gp_move_data = gp.moveDataJSON if gp and gp.moveDataJSON else []
        for entry in gp_move_data:
            if entry["turn"] >= self.gameObj.turn:
                allMoves.append(entry)
        return allMoves

    def cancelPreMovesForPlayer(self, name, turn, phase):
        seat = self.seatPosition(name)
        if seat == -1:
            return

        # Fetch the GamePlayer object
        gp = self.gameObj.players.filter(seat_order=seat).first()
        if not gp:
            return

        # Ensure we have a list to work with
        gp_move_data = gp.moveDataJSON if gp.moveDataJSON else []

        # Filter the list: Keep entries that are BEFORE the specified turn/phase
        # This effectively "deletes" any entry that is >= the target turn/phase
        # Cancelling production also cancels its production setup choices
        if phase == rfRNB.PHASE_PRODUCTION_TO:
            phase = rfRNB.PHASE_PRODUCTION_SETUP_TO
        updated_move_data = [entry for entry in gp_move_data if entry["turn"] < turn or (entry["turn"] == turn and rnbPhaseOrder(entry["phase"]) < rnbPhaseOrder(phase))]

        # Only save to the database if changes were actually made
        if len(updated_move_data) != len(gp_move_data):
            gp.moveDataJSON = updated_move_data
            gp.save(update_fields=["moveDataJSON"])


class URRpresenter(GamePresenter):
    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players if gp.player]

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])
        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winnerUsername, _finalPositions, _tournamentData, _gameID):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        seat_names = self.getAllPlayersOrderedySeatInArray()
        groups = _finalPositions
        if groups and not isinstance(groups[0], (list, tuple)):
            groups = [[seat] for seat in groups]
        group_names = []
        for group in groups:
            names = [seat_names[seat] for seat in group if isinstance(seat, int) and 0 <= seat < len(seat_names)]
            if names:
                group_names.append(names)
        winner_usernames = group_names[0] if group_names else ([_winnerUsername] if isinstance(_winnerUsername, str) else list(_winnerUsername or []))
        self.markWinnerNames(winner_usernames)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        # _finalPositions is an array of finishing groups; each group holds seat indexes.
        finalResults = []
        rank = 1
        for pos, names in enumerate(group_names):
            for username in names:
                if rank == 1:
                    posText = "1st - Congratulations!" if len(names) == 1 else "Joint 1st - Congratulations!"
                elif rank == 2:
                    posText = "2nd" if len(names) == 1 else "Joint 2nd"
                elif rank == 3:
                    posText = "3rd" if len(names) == 1 else "Joint 3rd"
                elif rank == 4:
                    posText = "4th" if len(names) == 1 else "Joint 4th"
                elif rank == 5:
                    posText = "5th" if len(names) == 1 else "Joint 5th"
                elif rank == 6:
                    posText = "6th" if len(names) == 1 else "Joint 6th"
                else:
                    posText = "Last"
                finalResults.append([username, posText, pos])
            rank += len(names)

        if not self.gameObj.players.filter(player__username="SHADOW").exists() and self.gameObj.maxPlayers > 1:
            async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "URR", finalResults, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

            if self.gameObj.relatedMainTournament:
                SF_M_ProcessAnyTournamentEndGame(request, self.gameObj.relatedMainTournament, self.gameObj, winner_usernames, _tournamentData)
            if self.gameObj.relatedMiniTournament:
                SF_M_ProcessAnyTournamentEndGame(request, self.gameObj.relatedMiniTournament, self.gameObj, winner_usernames, _tournamentData)


class DDLpresenter(GamePresenter):
    # DDL is client-owned: the whole state lives in Game.gameData, so there is
    # no server-side move data.
    def getCurrentMoveDataForPlayer(self, name):
        return {}

    def getAllMyMoveDataForPlayer(self, name):
        return []

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players if gp.player]

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])
        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winnerUsername, _finalPositions, _tournamentData, _gameID, winnerSeats=None, finalPositionsSeats=None):
        from django_q.tasks import async_task

        self.clearGeneralDataOnGameEndWithoutSave()

        player_rows = list(self.gameObj.players.select_related("player").order_by("seat_order"))
        departed_names = {
            gp.player.username
            for gp in player_rows
            if gp.player and (gp.is_missing or gp.is_kicked)
        }
        departed_seats = {
            gp.seat_order
            for gp in player_rows
            if gp.player and (gp.is_missing or gp.is_kicked)
        }
        winner_usernames = [
            name
            for name in self.winnerNamesForSeats(winnerSeats, _winnerUsername)
            if name not in departed_names
        ]
        self.markWinnerNames(winner_usernames)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        names = self.getAllPlayersOrderedySeatInArray(True)
        final_positions = finalPositionsSeats if finalPositionsSeats is not None else _finalPositions
        if final_positions and isinstance(final_positions[0], (list, tuple)):
            groups = final_positions
        else:
            groups = [[seat] for seat in final_positions]

        finalResults = []
        placed_seats = set()
        for pos, group in enumerate(groups):
            group_entries = []
            for seat in group:
                if isinstance(seat, int) and not isinstance(seat, bool) and 0 <= seat < len(names):
                    seatPos, username = seat, names[seat]
                elif isinstance(seat, str) and seat in names:
                    seatPos = names.index(seat)
                    username = seat
                else:
                    continue
                if seatPos in departed_seats or username in departed_names:
                    continue
                group_entries.append((seatPos, username))
            for seatPos, username in group_entries:
                placed_seats.add(seatPos)
                if pos == 0:
                    posText = "1st - Congratulations!" if len(group_entries) == 1 else "Joint 1st - Congratulations!"
                elif pos == 1:
                    posText = "Runner Up" if len(group_entries) == 1 else "Joint Runner Up"
                elif pos == 2:
                    posText = "3rd"
                elif pos == 3:
                    posText = "4th"
                elif pos == 4:
                    posText = "5th"
                elif pos == 5:
                    posText = "6th"
                else:
                    posText = "Last"
                finalResults.append([username, posText, pos])

        for seatPos, username in enumerate(names):
            if (seatPos in departed_seats or username in departed_names) and seatPos not in placed_seats:
                placed_seats.add(seatPos)
                finalResults.append([username, gettext("Last"), len(groups)])

        if not self.gameObj.players.filter(player__username="SHADOW").exists() and self.gameObj.maxPlayers > 1:
            async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "DDL", finalResults, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)


class ROWpresenter(GamePresenter):
    # ROW is a client-owned-rules game: the whole state (including any move data)
    # is persisted in Game.gameData, so these server-side move-data hooks are
    # intentionally empty. They exist so the shared show/data endpoints work.
    def getCurrentMoveDataForPlayer(self, name):
        return None

    def getAllMyMoveDataForPlayer(self, name):
        return []

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players if gp.player]

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])
        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username not in (request.user.username, "RowAI")]
            self._sendStartGameNotification(request, playerListToNotify)

    def _rowSeatPositionGroups(self, positions, names):
        if not isinstance(positions, (list, tuple)) or not positions:
            return []
        groups = positions if isinstance(positions[0], (list, tuple)) else [positions]
        out = []
        for group in groups:
            if not isinstance(group, (list, tuple)):
                group = [group]
            converted = []
            for item in group:
                if isinstance(item, int) and not isinstance(item, bool):
                    if 0 <= item < len(names):
                        converted.append(item)
                elif isinstance(item, str) and item in names:
                    converted.append(names.index(item))
            if converted:
                out.append(converted)
        return out

    def endGame(self, request, _winnerUsername, _finalPositions, _tournamentData, _gameID, winnerSeats=None, finalPositionsSeats=None, finalReveal=False):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        # Snapshot hidden seat blobs before the standard cleanup clears them: a
        # server-ended game (resign/kickout) still needs the final cards visible.
        try:
            server_data = json.loads(self.gameObj.serverData) if self.gameObj.serverData else {}
        except (TypeError, ValueError):
            server_data = {}
        if not isinstance(server_data, dict):
            server_data = {}
        if finalReveal:
            # The finished client export already contains every revealed card,
            # so common and per-seat blobs would only duplicate gameData.
            server_data.pop("common", None)
            server_data.pop("finished", None)
            self.gameObj.serverData = json.dumps(server_data, separators=(",", ":")) if server_data else ""
        else:
            finished_players = {
                gp.player.username: gp.hiddenData
                for gp in self.gameObj.players.select_related("player").all()
                if gp.player and isinstance(gp.hiddenData, str) and gp.hiddenData
            }
            if finished_players:
                server_data["finished"] = {"players": finished_players}
                self.gameObj.serverData = json.dumps(server_data, separators=(",", ":"))

        self.clearGeneralDataOnGameEndWithoutSave()

        # Keep the real names for missing seats: final positions must never be
        # credited to the RowBot placeholder, and missing players rank last.
        names = self.getAllPlayersOrderedySeatInArray(True)
        missing = set(self.getMissingPlayersNamesArray())
        positions = self._rowSeatPositionGroups(
            finalPositionsSeats if finalPositionsSeats is not None else _finalPositions,
            names,
        )

        raw_winners = winnerSeats if winnerSeats is not None else (positions[0] if positions else None)
        if isinstance(raw_winners, int) and not isinstance(raw_winners, bool):
            raw_winners = [raw_winners]
        seat_winners = raw_winners if isinstance(raw_winners, (list, tuple)) and raw_winners else (positions[0] if positions else None)
        winnerNamesArray = self.winnerNamesForSeats(seat_winners, _winnerUsername)
        winnerNamesArray = [username for username in winnerNamesArray if username and username not in missing]
        self.markWinnerNames(winnerNamesArray)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        finalResults = []
        placed_seats = set()
        for group_index, group in enumerate(positions):
            group_entries = [
                (seatPos, names[seatPos])
                for seatPos in group
                if isinstance(seatPos, int) and 0 <= seatPos < len(names) and names[seatPos] not in missing
            ]
            for seatPos, username in group_entries:
                placed_seats.add(seatPos)
                if group_index == 0:
                    text = gettext("Joint 1st - Congratulations!") if len(group_entries) > 1 else gettext("1st - Congratulations!")
                elif group_index == 1:
                    text = gettext("Joint 2nd") if len(group_entries) > 1 else gettext("2nd")
                elif group_index == 2:
                    text = gettext("Joint 3rd") if len(group_entries) > 1 else gettext("3rd")
                elif group_index == 3:
                    text = gettext("Joint 4th") if len(group_entries) > 1 else gettext("4th")
                elif group_index == 4:
                    text = gettext("Joint 5th") if len(group_entries) > 1 else gettext("5th")
                elif group_index == 5:
                    text = gettext("Joint 6th") if len(group_entries) > 1 else gettext("6th")
                else:
                    text = gettext("Last")
                finalResults.append([username, text, group_index])

        for seatPos, username in enumerate(names):
            if seatPos not in placed_seats:
                finalResults.append([username, gettext("Last"), len(positions)])

        if not self.gameObj.players.filter(player__username="SHADOW").exists() and self.gameObj.maxPlayers > 1:
            async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "ROW", finalResults, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

            if self.gameObj.relatedMainTournament:
                SF_M_ProcessAnyTournamentEndGame(request, self.gameObj.relatedMainTournament, self.gameObj, winnerNamesArray, _tournamentData)
            if self.gameObj.relatedMiniTournament:
                SF_M_ProcessAnyTournamentEndGame(request, self.gameObj.relatedMiniTournament, self.gameObj, winnerNamesArray, _tournamentData)


class UNDpresenter(GamePresenter):
    # UND is a client-owned-rules game: the whole state (including hidden blobs)
    # is persisted by the client, so these server-side move-data hooks are empty.
    def getCurrentMoveDataForPlayer(self, name):
        return None

    def getAllMyMoveDataForPlayer(self, name):
        return []

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players if gp.player]

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])
        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [
                gp.player.username
                for gp in game_players
                if gp.player and gp.player.username not in (request.user.username, "UndBot")
            ]
            self._sendStartGameNotification(request, playerListToNotify)

    def _undSeatPositionGroups(self, positions, names):
        if not isinstance(positions, (list, tuple)) or not positions:
            return []
        groups = positions if isinstance(positions[0], (list, tuple)) else [positions]
        out = []
        for group in groups:
            if not isinstance(group, (list, tuple)):
                group = [group]
            converted = []
            for item in group:
                if isinstance(item, int) and not isinstance(item, bool):
                    if 0 <= item < len(names):
                        converted.append(item)
                elif isinstance(item, str) and item in names:
                    converted.append(names.index(item))
            if converted:
                out.append(converted)
        return out

    def endGame(self, request, _winnerUsername, _finalPositions, _tournamentData, _gameID, winnerSeats=None, finalPositionsSeats=None, finalReveal=False):
        from django_q.tasks import async_task

        # Snapshot hidden seat blobs before the standard cleanup clears them: a
        # server-ended game (resign/kickout) still needs the final cards visible.
        try:
            server_data = json.loads(self.gameObj.serverData) if self.gameObj.serverData else {}
        except (TypeError, ValueError):
            server_data = {}
        if not isinstance(server_data, dict):
            server_data = {}
        if finalReveal:
            # The finished client export already contains every revealed card,
            # so common and per-seat blobs would only duplicate gameData.
            server_data.pop("common", None)
            server_data.pop("finished", None)
            self.gameObj.serverData = json.dumps(server_data, separators=(",", ":")) if server_data else ""
        else:
            finished_players = {
                gp.player.username: gp.hiddenData
                for gp in self.gameObj.players.select_related("player").all()
                if gp.player and isinstance(gp.hiddenData, str) and gp.hiddenData
            }
            if finished_players:
                server_data["finished"] = {"players": finished_players}
                self.gameObj.serverData = json.dumps(server_data, separators=(",", ":"))

        self.clearGeneralDataOnGameEndWithoutSave()

        # Keep the real names for missing seats: final positions must never be
        # credited to the UndBot placeholder, and missing players rank last.
        names = self.getAllPlayersOrderedySeatInArray(True)
        missing = set(self.getMissingPlayersNamesArray())
        positions = self._undSeatPositionGroups(
            finalPositionsSeats if finalPositionsSeats is not None else _finalPositions,
            names,
        )

        raw_winners = winnerSeats if winnerSeats is not None else (positions[0] if positions else None)
        if isinstance(raw_winners, int) and not isinstance(raw_winners, bool):
            raw_winners = [raw_winners]
        seat_winners = raw_winners if isinstance(raw_winners, (list, tuple)) and raw_winners else (positions[0] if positions else None)
        winnerNamesArray = self.winnerNamesForSeats(seat_winners, _winnerUsername)
        winnerNamesArray = [username for username in winnerNamesArray if username and username not in missing]
        self.markWinnerNames(winnerNamesArray)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        finalResults = []
        placed_seats = set()
        for group_index, group in enumerate(positions):
            group_entries = [
                (seatPos, names[seatPos])
                for seatPos in group
                if isinstance(seatPos, int) and 0 <= seatPos < len(names) and names[seatPos] not in missing
            ]
            for seatPos, username in group_entries:
                placed_seats.add(seatPos)
                if group_index == 0:
                    text = gettext("Joint 1st - Congratulations!") if len(group_entries) > 1 else gettext("1st - Congratulations!")
                elif group_index == 1:
                    text = gettext("Joint 2nd") if len(group_entries) > 1 else gettext("2nd")
                elif group_index == 2:
                    text = gettext("Joint 3rd") if len(group_entries) > 1 else gettext("3rd")
                elif group_index == 3:
                    text = gettext("Joint 4th") if len(group_entries) > 1 else gettext("4th")
                elif group_index == 4:
                    text = gettext("Joint 5th") if len(group_entries) > 1 else gettext("5th")
                elif group_index == 5:
                    text = gettext("Joint 6th") if len(group_entries) > 1 else gettext("6th")
                else:
                    text = gettext("Last")
                finalResults.append([username, text, group_index])

        for seatPos, username in enumerate(names):
            if seatPos not in placed_seats:
                finalResults.append([username, gettext("Last"), len(positions)])

        if not self.gameObj.players.filter(player__username="SHADOW").exists() and self.gameObj.maxPlayers > 1:
            async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "UND", finalResults, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)


class FCMpresenter(GamePresenter):
    def startGame(self, request):
        from Lobby.models import GamePlayer

        # 8-hardChoices (original MS only)
        # 20-ketchupMilestone
        # 23-reservePrice
        # 18-newDistricts
        #      181-newDistrictsApp
        #      183-newDistrictsPark
        # 22-lobbyists
        # 19-coffee
        # 10-kimchi
        # 11-sushi
        # 12-noodles
        # 9-frychefs
        # 15-massMarketers
        # 13-gourmet
        # 17-ruralMarketers
        # 14-movieStars
        # 16-nightShift

        # Resolve and validate before changing persistent or player state.
        starting_options = json.loads(self.gameObj.startingOptions) if self.gameObj.startingOptions else []
        statsExcludedGame = self.gameObj.statsExcludedGame

        # Setup-only include markers are never gameplay options, even in crafted saves.
        includedCodes = {
            x for x in starting_options
            if isinstance(x, int) and rfFCM.SO_INCLUDED_MODULE_BASE <= x < rfFCM.SO_INCLUDED_MODULE_BASE + 100
        }
        if includedCodes:
            starting_options = [x for x in starting_options if x not in includedCodes]

        # need to add in possible new dist options
        if rfFCM.SO_RANDOM_MODULES in starting_options:
            # Manual leftovers cannot make Balance mandatory or enable its pool.
            starting_options = [x for x in starting_options if x != rfFCM.SO_MILESTONE_NIGHT_BALANCE]
            # Per-module exclusions arrive as SO_EXCLUDED_MODULE_BASE + mod id
            # (mod ids are at most two digits). NB the range check matters: the
            # 5-digit min/max codes (210xx/211xx) are larger than the base and
            # must NOT be stripped.
            excludedCodes = {
                x for x in starting_options
                if isinstance(x, int) and rfFCM.SO_EXCLUDED_MODULE_BASE <= x < rfFCM.SO_EXCLUDED_MODULE_BASE + 100
            }
            excludedModules = {x - rfFCM.SO_EXCLUDED_MODULE_BASE for x in excludedCodes}
            includedModules = {x - rfFCM.SO_INCLUDED_MODULE_BASE for x in includedCodes}
            starting_options = [x for x in starting_options if x not in excludedCodes]
            availableModules = [
                rfFCM.SO_KETCHUP_MS,
                rfFCM.SO_RESERVE_PRICE,
                rfFCM.SO_NEW_DISTRICTS,
                rfFCM.SO_LOBBYISTS,
                rfFCM.SO_COFFEE,
                rfFCM.SO_KIMCHI,
                rfFCM.SO_SUSHI,
                rfFCM.SO_NOODLES,
                rfFCM.SO_FRY_CHEFS,
                rfFCM.SO_MASS_MARKETERS,
                rfFCM.SO_GOURMET,
                rfFCM.SO_RURAL_MARKETERS,
                rfFCM.SO_MOVIE_STARS,
                rfFCM.SO_NIGHT_SHIFT,
            ]
            # Expansion pools: create-time only writes the pool marker (203 Chinese, 204 fan).
            # Legacy games may already have the module flags pre-written —
            # strip those too and treat them as pool candidates either way.
            balanceEligible = (rfFCM.SO_RANDOM_MODULES_FAN in starting_options
                               and rfFCM.SO_NEW_MS in starting_options
                               and rfFCM.SO_SHORT_GAME not in starting_options
                               and rfFCM.SO_NO_MILESTONES not in starting_options)
            expansionPools = []
            for marker, flags in [
                (
                    rfFCM.SO_RANDOM_MODULES_CHINESE,
                    [rfFCM.SO_JAZZ_MUSICIANS, rfFCM.SO_DUMPLINGS, rfFCM.SO_DELIVERY_DRIVERS, rfFCM.SO_HAWKERS],
                ),
                (
                    rfFCM.SO_RANDOM_MODULES_FAN,
                    [rfFCM.SO_FRIED_CHICKEN, rfFCM.SO_STADIUM, rfFCM.SO_LABOR_MARKET, rfFCM.SO_SECOND_BAILOUT,
                     rfFCM.SO_MEDIA_LINE, rfFCM.SO_NEW_MAP, rfFCM.SO_SENIOR_BUSINESS_DEVELOPER],
                ),
            ]:
                inPool = marker in starting_options or any(x in starting_options for x in flags)
                starting_options = [x for x in starting_options if x != marker and x not in flags]
                if inPool:
                    availableModules.extend(flags)
                expansionPools.append((inPool, flags))
            if balanceEligible:
                availableModules.append(rfFCM.SO_MILESTONE_NIGHT_BALANCE)
                expansionPools[-1][1].append(rfFCM.SO_MILESTONE_NIGHT_BALANCE)
            # Add hard choices only with original MS
            if rfFCM.SO_NEW_MS not in starting_options:
                availableModules.append(rfFCM.SO_HARD_CHOICES)
            # Direct leftovers are not mandatory picks and cannot bypass the total.
            starting_options = [x for x in starting_options if x not in availableModules and x != rfFCM.SO_HARD_CHOICES]
            # Drop excluded modules from the pool (exclusions win conflicts).
            if excludedModules:
                starting_options = [m for m in starting_options if m not in excludedModules]
                availableModules = [m for m in availableModules if m not in excludedModules]
            selectedModules = [m for m in availableModules if m in includedModules]
            # Defaults matching the create-game form, used when the min/max options are missing
            minModules = 1
            maxModules = 15
            for i in range(len(starting_options)):
                optionStr = str(starting_options[i])
                if len(optionStr) == 5:
                    if int(optionStr[:3]) == rfFCM.SO_MIN_RANDOM_MODULES:
                        minModules = int(optionStr[-2:])
                    elif int(optionStr[:3]) == rfFCM.SO_MAX_RANDOM_MODULES:
                        maxModules = int(optionStr[-2:])
            if maxModules < minModules:
                maxModules = minModules
            # Heavy exclusion can shrink the pool below the form's min/max —
            # clamp both so the roll never asks for more than what is left
            poolSize = len(availableModules)
            if minModules > poolSize:
                minModules = poolSize
            if maxModules > poolSize:
                maxModules = poolSize
            if maxModules < minModules:
                maxModules = minModules
            # Mandatory modules are part of the total, not extra picks.
            minModules = max(minModules, len(selectedModules))
            maxModules = max(maxModules, len(selectedModules))
            numberOfModulesToPick = random.randrange(minModules, maxModules + 1, 1)
            availableModules = [m for m in availableModules if m not in selectedModules]
            for _i in range(numberOfModulesToPick - len(selectedModules)):
                currentIndex = random.randrange(0, len(availableModules), 1)
                selectedModules.append(availableModules.pop(currentIndex))
            if rfFCM.SO_NEW_DISTRICTS in selectedModules:
                currentIndex = random.randrange(0, 3, 1)
                distOptions = [
                    0,
                    rfFCM.SO_NEW_DISTRICTS_APP,
                    rfFCM.SO_NEW_DISTRICTS_PARK,
                ]
                chosenDistOption = distOptions[currentIndex]
                if chosenDistOption > 0:
                    selectedModules.append(chosenDistOption)
            # Only exclude stats if an expansion module actually made the roll
            for inPool, flags in expansionPools:
                if inPool and any(x in selectedModules for x in flags):
                    statsExcludedGame = True
            starting_options.extend(selectedModules)

        # Setup markers have no meaning after resolution, including non-random saves.
        starting_options = [x for x in starting_options if not (
            isinstance(x, int) and rfFCM.SO_EXCLUDED_MODULE_BASE <= x < rfFCM.SO_INCLUDED_MODULE_BASE + 100
        )]
        from FCM.common import validateFCMOptionDependencies
        validateFCMOptionDependencies(starting_options)
        self.gameObj.startingOptions = json.dumps(starting_options, separators=(",", ":"))
        self.gameObj.statsExcludedGame = statsExcludedGame or rfFCM.SO_MILESTONE_NIGHT_BALANCE in starting_options
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)
        self.gameObj.gameStatus = "ACTIVE"

        # Shuffle GamePlayers to determine seat order
        # Exclude FCMtourneyAdmin from ordering (add at end), matching original FCM.Game behavior
        all_gps = list(self.gameObj.players.exclude(is_kicked=True).select_related("player"))
        game_players = [gp for gp in all_gps if gp.player and gp.player.username != "FCMtourneyAdmin"]
        fcm_tourney_admin_gps = [gp for gp in all_gps if gp.player and gp.player.username == "FCMtourneyAdmin"]

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)
        game_players.extend(fcm_tourney_admin_gps)

        _currentPlayers = ""
        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            if idx == 0:
                gp.is_current = True
                _currentPlayers = gp.player.username
            else:
                gp.is_current = False

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]

        self._sendStartGameNotification(request, playerListToNotify)

        self.gameObj.save()

    # takes in a USERNAME
    def seatPosition(self, name, withoutBots=False):
        if name != "FCMtourneyAdmin":
            playerList = self.getAllPlayersOrderedySeatInArray(withoutBots)
            try:
                return playerList.index(name)
            except ValueError:
                return -1
        return -1

    #########################################################
    #
    #   NEW SIMUL MOVE FUNCTIONS
    #
    #########################################################

    def _get_game_player(self, name):
        return self.gameObj.players.select_related("player").filter(player__username=name).first()

    # This always ensures you get a valid array return.
    # The row shape is kept for the client: [name, phases, timestamp, moveData].
    def getOrScaffoldAllMoveData(self):
        game_players = list(self.gameObj.players.select_related("player").order_by("seat_order"))

        rows = []
        for gp in game_players:
            display_name = gp.player.username if gp.player else f"Seat {gp.seat_order}"
            state = gp.moveDataJSON if isinstance(gp.moveDataJSON, dict) else None
            if state and "phases" in state and "data" in state:
                phases = state["phases"]
                time_value = gp.currentMoveTime
                move_data = state.get("data", [])
            else:
                phases = [-99] if gp.is_missing else [-1]
                time_value = ""
                move_data = []
            rows.append([display_name, phases, time_value, move_data])
        return rows

    def hasAnyPlayerMovedThisPhase(self, phase):
        playersMoveDataArr = self.getOrScaffoldAllMoveData()
        return any(self.isThisValidActualMoveArrForPhase(self.gameObj.phase, playerMoveArr) for playerMoveArr in playersMoveDataArr)

    def hasValidActualMoveData(self, name):
        playerMoveArr = next((row for row in self.getOrScaffoldAllMoveData() if row[0] == name), None)
        if playerMoveArr is None:
            return False  # Player's move data not found

        # If no phase is set, then there's no move Data
        if playerMoveArr[1] == [-1]:
            return False

        # Finally, check it is valid
        return self.isThisValidActualMoveArrForPhase(self.gameObj.phase, playerMoveArr)

    def hasValidActualCleanupPreset(self, name):
        playerMoveArr = next((row for row in self.getOrScaffoldAllMoveData() if row[0] == name), None)
        if playerMoveArr is None:
            return False  # Player's move data not found
        # If no phase/wrong phase / empty data is set, then there's no move Data
        if playerMoveArr[1] == [-1] or 9 not in playerMoveArr[1] or playerMoveArr[3] == []:
            return False
        return len(playerMoveArr) >= 4 and len(playerMoveArr[3]) >= 2 and isinstance(playerMoveArr[3][1], list) and len(playerMoveArr[3][1]) > 0


    def isThisValidActualMoveArrForPhase(self, phase, moveArr):
        from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage

        # If the phase is < 0 then it is not an actual move
        if moveArr[1][0] < 0:
            return False
        # Check the game phase is in the move phase array
        if phase not in moveArr[1]:
            message = f"BAD MOVE DATA - PHASE ERROR - isThisValidActualMoveArrForPhase1 - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - input phase: {phase} -- moveArr: {moveArr}"
            SN_sendAdminErrorMessage(message)
            return False

        # Now we have move data that should match the phase. So just check it is valid
        if moveArr[3] == []:
            return False

        # Res card is a single array of length one containing 1/2/3, or 9 (RES_CARD_NONE = no card).
        # A bare -1 / [-1] is the client's "not chosen yet" placeholder: not a completed move,
        # but not corrupt data either, so it must not raise an admin error.
        if phase <= rfFCM.PHASE_SETUP_RESERVE:
            data = moveArr[3]
            if data in (-1, [-1]):
                return False
            if data in (9, [9]):
                return True
            if not isinstance(data, list) or len(data) != 1 or data[0] not in [1, 2, 3]:
                message = f"BAD MOVE DATA - PHASE ERROR - isThisValidActualMoveArrForPhase2 - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - input phase: {phase} -- moveArr: {moveArr}"
                SN_sendAdminErrorMessage(message)
                return False
            return True

        # Restruc is an arrayy, like [arr,arr,int]
        if phase == rfFCM.PHASE_RESTRUCTURING:
            moveData = moveArr[3]
            # Make sure it's an array, Make sure it has a length of 3, Make sure the first element is an array, second element is an array, and third element is a single int of 0,1,2
            validData = True
            if not isinstance(moveData, list) or len(moveData) != 3:
                validData = False
            if not isinstance(moveData[0], list) or not isinstance(moveData[1], list):
                validData = False
            if not isinstance(moveData[2], int) or moveData[2] not in [0, 1, 2]:
                validData = False

            # If the daya is not valid, delete it and return false
            if not validData:
                message = f"BAD MOVE DATA - PHASE ERROR - isThisValidActualMoveArrForPhase3 - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - input phase: {phase} -- moveArr: {moveArr}"
                SN_sendAdminErrorMessage(message)
                return False

            return True

        if phase == rfFCM.PHASE_TURN_ORDER:
            moveData = moveArr[3]
            # Make sure it's an array, Make sure it has a length of 3, Make sure the first element is an array, second element is an array, and third element is a single int of 0,1,2
            validData = True
            if not isinstance(moveData, list) or len(moveData) != 3:
                validData = False
            if not isinstance(moveData[0], list) or not isinstance(moveData[1], list):
                validData = False
            if not isinstance(moveData[2], int) or moveData[2] not in [0, 1, 2]:
                validData = False

            if not validData:
                message = f"BAD MOVE DATA - PHASE ERROR - isThisValidActualMoveArrForPhase3.4 - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - input phase: {phase} -- moveArr: {moveArr}"
                SN_sendAdminErrorMessage(message)
                return False

            return bool(moveData[2] == 1 or moveData[2] == 2)

        # Now phase is 7 or 9, AND there is move data
        phases_arr = [
            rfFCM.PHASE_WORKING_DAY,
            rfFCM.PHASE_DINNERTIME,
            rfFCM.PHASE_PAYDAY,
            rfFCM.PHASE_MARKETING_CAMPAIGNS,
            rfFCM.PHASE_CLEAN_UP,
            rfFCM.PHASE_PIZZA_BOMB,
            rfFCM.PHASE_COFFE_SHOP_MS,
            rfFCM.PHASE_CHOOSE_CEO_BONUS,
        ]

        if phase in phases_arr:
            moveData = moveArr[3]
            # check the move array is a list with 2 items (one for each phase)
            if not isinstance(moveData, list) or len(moveData) != 2:
                message = f"BAD MOVE DATA - PHASE ERROR - isThisValidActualMoveArrForPhase4 - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - input phase: {phase} -- moveArr: {moveArr}"
                SN_sendAdminErrorMessage(message)
                return False
            # check there are 2 arrays, one for each phase
            if not isinstance(moveData[0], list) or not isinstance(moveData[1], list):
                message = f"BAD MOVE DATA - PHASE ERROR - isThisValidActualMoveArrForPhase5 - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - input phase: {phase} -- moveArr: {moveArr}"
                SN_sendAdminErrorMessage(message)
                return False
            # First arr must be two arrays: [[fired/pay flags], [paid food]]
            if len(moveData[0]) < 2 or not isinstance(moveData[0][0], list) or not isinstance(moveData[0][1], list):
                message = f"BAD MOVE DATA - PHASE ERROR - isThisValidActualMoveArrForPhase6 - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - input phase: {phase} -- moveArr: {moveArr}"
                SN_sendAdminErrorMessage(message)
                return False
            # Second arr must just contain at least one int
            if len(moveData[1]) < 1 or not isinstance(moveData[1][0], int):
                message = f"BAD MOVE DATA - PHASE ERROR - isThisValidActualMoveArrForPhase7 - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - input phase: {phase} -- moveArr: {moveArr}"
                SN_sendAdminErrorMessage(message)
                return False

            # Now there is valid data, so check it is an ACTUAL move.
            # Empty fired list is treated the same as -9 (no payday move yet).
            if phase == rfFCM.PHASE_PAYDAY and (len(moveData[0][0]) < 1 or moveData[0][0][0] == -9):
                return False
            return not (phase == rfFCM.PHASE_CLEAN_UP and moveData[1][0] == -9)

    def insertPlayerMoveData(self, name, phasesArr, moveArr):
        gp = self._get_game_player(name)
        if not gp:
            return
        gp.currentMoveTime = str(int(time.time()) * 1000)
        gp.moveDataJSON = {"phases": phasesArr, "data": moveArr}
        gp.save(update_fields=["currentMoveTime", "moveDataJSON"])

    def getCompressedMoveArr(self, name, forceReturnForPresetCleanup=False):
        playerMoveArr = next((row for row in self.getOrScaffoldAllMoveData() if row[0] == name), None)
        if playerMoveArr is None:
            return None
        # Only return the move if it is valid for current phase OR has a preset-cleanup
        if self.isThisValidActualMoveArrForPhase(self.gameObj.phase, playerMoveArr) or forceReturnForPresetCleanup:
            return base64.b64encode(gzip.compress(json.dumps(playerMoveArr, separators=(",", ":")).encode("utf-8"))).decode("utf-8")

    def deleteSinglePlayersMove(self, name):
        gp = self._get_game_player(name)
        if not gp:
            return
        gp.moveDataJSON = {"phases": [-1], "data": []}
        gp.currentMoveTime = ""
        gp.save(update_fields=["currentMoveTime", "moveDataJSON"])

    def clearMoveDataForNotification(self, name, referring_phase):
        """Clear the invalid phase move, but keep a cleanup preset when a payday
        notification fires: that preset is still valid for CLEAN_UP and is the
        only server-side record of the player's fridge choice."""
        cleanup = None
        if referring_phase == rfFCM.PHASE_PAYDAY:
            gp = self._get_game_player(name)
            if gp and isinstance(gp.moveDataJSON, dict):
                data = gp.moveDataJSON.get("data")
                phases = gp.moveDataJSON.get("phases") or []
                if (
                    rfFCM.PHASE_CLEAN_UP in phases
                    and isinstance(data, list)
                    and len(data) == 2
                    and isinstance(data[1], list)
                    and data[1]
                    and data[1][0] != -9
                ):
                    cleanup = data[1]
        if cleanup is None:
            self.insertPlayerMoveData(name, [-1], [])
            return
        self.insertPlayerMoveData(
            name,
            [
                rfFCM.PHASE_WORKING_DAY,
                rfFCM.PHASE_DINNERTIME,
                rfFCM.PHASE_PAYDAY,
                rfFCM.PHASE_MARKETING_CAMPAIGNS,
                rfFCM.PHASE_CLEAN_UP,
                rfFCM.PHASE_PIZZA_BOMB,
                rfFCM.PHASE_COFFE_SHOP_MS,
                rfFCM.PHASE_CHOOSE_CEO_BONUS,
            ],
            [[[-9], []], cleanup],
        )

    def clearAllMoveDataV2(self):
        self.gameObj.players.update(moveDataJSON=None, currentMoveTime="")

    def getJsonMoveResponseV2(self, notRequiedPlayerNames):
        playersMoveDataArr = self.getOrScaffoldAllMoveData()
        playersToMove = []
        missingPlayers = set(self.gameObj.players.filter(is_missing=True).values_list("player__username", flat=True))
        for subArr in playersMoveDataArr:
            if subArr[0] not in notRequiedPlayerNames and subArr[0] not in missingPlayers and not self.isThisValidActualMoveArrForPhase(self.gameObj.phase, subArr):
                playersToMove.append(subArr[0])
        # If players left to move, then return them
        if len(playersToMove) > 0:
            jsonResponse = {"allPlayersMoved": False, "playersToMove": playersToMove}
            return jsonResponse

        # All players have moved, so return move data
        jsonResponse = {
            "allPlayersMoved": True,
            "moveData": base64.b64encode(gzip.compress(json.dumps(playersMoveDataArr, separators=(",", ":")).encode("utf-8"))).decode("utf-8"),
        }
        # Don't clear moves at end of payday to preserve fridge data
        # Actually, clearing moves can cause no turn order if the players browser doesn't respond
        if self.gameObj.phase != rfFCM.PHASE_PAYDAY and self.gameObj.phase != rfFCM.PHASE_RESTRUCTURING:
            pass

        # Add latest update to stop flex time being double deducted
        newVer = (int(self.gameObj.latestUpdate) % 1000) + 1
        self.gameObj.latestUpdate = str((int(time.time()) * 1000) + newVer)
        jsonResponse["latestUpdate"] = self.gameObj.latestUpdate

        return jsonResponse

    #########################################################
    #
    #   END OF NEW SIMUL MOVE FUNCTIONS
    #
    #########################################################

    # This should be superfluouts, as data is updated after rewind anyway
    def addAllPlayersToCurrentPlayers(self):
        # NB: missing players are NOT set as current
        for gp in self.gameObj.players.exclude(is_kicked=True):
            should_be_current = not gp.is_missing
            if gp.is_current != should_be_current:
                gp.is_current = should_be_current
                gp.save()
        self.gameObj.save()

    def getCurrentSimulPlayersFCM(self):
        # ASSUME THAT self.currentPlayers IS THE LATEST JSON INCOMING
        # ASSUME THAT phase is the start of simul phase

        currentPlayers = self.getArrayOfIsCurrentPlayers()

        # If there ar no current players, add everyone
        if len(currentPlayers) == 0:
            _currentPlayers = []
            for gp in self.gameObj.players.all().select_related("player"):
                if gp.player and gp.player.username != "FCMtourneyAdmin":
                    _currentPlayers.append(gp.player.username)
            return _currentPlayers

        # Remove missing players
        missing_players = set(self.gameObj.players.filter(is_missing=True).values_list("player__username", flat=True))
        currentPlayers = [username for username in currentPlayers if username not in missing_players]

        # If any play has a move, then remove them
        playersToRemove = []
        for username in currentPlayers:
            if self.hasValidActualMoveData(username):
                playersToRemove.append(username)

        for username in playersToRemove:
            currentPlayers.remove(username)

        return currentPlayers

    # NEEDS TO HANDLE OLD CODE TO DISPLAY FINISHED GAMES
    def getRewindHostHTML(self):
        rewindConsentVotes = self.getFullSetOfVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, self.getAllPlayersOrderedySeatInArray(True), 0)

        rewindHTML = ""

        for player, vote_value in rewindConsentVotes.items():
            if player != self.gameObj.host.username:
                if vote_value == 0:
                    rewindHTML += "<span style='background-color:red'>" + escape(player) + ": " + gettext("No Permission") + "</span><BR/>"
                elif vote_value == 1:
                    rewindHTML += "<span style='background-color:green'>" + escape(player) + ": " + gettext("Single Permission") + "</span><BR/>"
                elif vote_value == 2:
                    rewindHTML += "<span style='background-color:green'>" + escape(player) + ": " + gettext("Permanent Permission") + "</span><BR/>"
        return rewindHTML

    def getRewindHostPossible(self):
        # TODO - move this to new vote system
        if self.isTrainingGame():
            return True
        rewindConsentVotes = self.getFullSetOfVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, self.getAllPlayersOrderedySeatInArray(True), 0)
        missingPlayerNames = self.getMissingPlayersNamesArray()
        hostUsername = self.gameObj.host.username
        possible = True
        for player in rewindConsentVotes:
            # If the player is not missing, and has a 0 vote, then it is not possible
            if player not in missingPlayerNames and rewindConsentVotes[player] == 0 and player != hostUsername:
                possible = False
        return possible

    def removeSingleRewindPermission(self):
        rewindConsentVotes = self.getFullSetOfVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, self.getAllPlayersOrderedySeatInArray(True), 0)
        for player in rewindConsentVotes:
            if rewindConsentVotes[player] == 1:
                rewindConsentVotes[player] = 0

        self.setVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, rewindConsentVotes)

    def getCurrentRewindConsent(self, _username):
        # return 0,1, or 2
        rewindConsentVotes = self.getFullSetOfVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, self.getAllPlayersOrderedySeatInArray(True), 0)
        if _username in rewindConsentVotes:
            return rewindConsentVotes[_username]
        else:
            return 0

    # Takes in self, request, and then 3 JSON[""] pieces of string data
    def endGame(self, request, _winnerUsername, _finalScores, _tournamentData, _gameID, winnerSeat=None, finalScoresSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import (
            SF_M_ProcessAnyTournamentEndGame,
        )

        self.clearGeneralDataOnGameEndWithoutSave()

        self.gameObj.rewindData = ""
        self.gameObj.rewindTempData = ""
        self.gameObj.kickoutFlexiData = ""
        self.gameObj.gameStatus = "FINISHED"

        winner_gp = self.resolveGamePlayer(winnerSeat, _winnerUsername)
        if winner_gp:
            winner_gp.winner = True
            winner_gp.save()
        winner_username = winner_gp.player.username if winner_gp and winner_gp.player else _winnerUsername

        self.clearAllMoveDataV2()
        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        final_scores = _finalScores
        if isinstance(finalScoresSeats, list) and len(finalScoresSeats) == len(_finalScores):
            position_names = self.namesForSeats(
                [seat for seat, _ in finalScoresSeats],
                [name for name, _ in _finalScores],
            )
            final_scores = [[position_names[pos], score] for pos, (_, score) in enumerate(finalScoresSeats)]

        # Winner first; each entry becomes [username, posText, pos] for the notification
        convertedFinalPositions = self.buildFinalPositions([score[0] for score in final_scores])

        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "FCM", convertedFinalPositions, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                [winner_username],
                _tournamentData,
            )
        elif self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                [winner_username],
                _tournamentData,
            )

    def getOOBpreference(self, name):
        playerMoveArr = next((row for row in self.getOrScaffoldAllMoveData() if row[0] == name), None)
        if playerMoveArr is None:
            return 0  # Player's move data not found

        # An OOB preference can be stored before the structure move: keep it
        # readable without pretending the row is a completed restructuring.
        if playerMoveArr[1] == [-1]:
            return playerMoveArr[3][2] if len(playerMoveArr[3]) >= 3 and isinstance(playerMoveArr[3][2], int) else 0

        # Finally, check it is valid
        if self.gameObj.phase in (rfFCM.PHASE_TURN_ORDER, rfFCM.PHASE_RESTRUCTURING) and self.isThisValidActualMoveArrForPhase(self.gameObj.phase, playerMoveArr):
            return playerMoveArr[3][2]

        return 0

    def setOOBpreference(self, name, OOBpreference):
        gp = self._get_game_player(name)
        if not gp:
            return False
        state = gp.moveDataJSON if isinstance(gp.moveDataJSON, dict) else {}
        phases = state.get("phases", [-1])
        move_data = state.get("data", [])

        # During restructuring the preference is not a structure move. Store it
        # in the scaffold content but leave the row as a non-move, otherwise
        # selecting auto-early/auto-late by itself completes restructuring with
        # an empty beach and empty structure (which then wiped the roster).
        if phases == [-1]:
            if self.gameObj.phase == rfFCM.PHASE_RESTRUCTURING:
                while len(move_data) < 3:
                    move_data.append([] if len(move_data) < 2 else 0)
                move_data[2] = OOBpreference
                gp.moveDataJSON = {"phases": phases, "data": move_data}
                gp.save(update_fields=["moveDataJSON"])
                return True
            phases = [3, 4]

        # Finally, check it is valid
        if self.gameObj.phase in (rfFCM.PHASE_TURN_ORDER, rfFCM.PHASE_RESTRUCTURING):
            while len(move_data) < 2:
                move_data.append([])
            if len(move_data) < 3:
                move_data.append(0)
            move_data[2] = OOBpreference
            gp.moveDataJSON = {"phases": phases, "data": move_data}
            gp.save(update_fields=["moveDataJSON"])
            return True

        return False


class HLCpresenter(GamePresenter):
    def __str__(self):
        all_players = self.gameObj.players.exclude(is_kicked=True).select_related("player")
        allPlayersString = " / ".join(gp.player.username for gp in all_players if gp.player)
        return f"{self.gameObj.id}: {self.getGameName()} : {allPlayersString} : {self.gameObj.gameStatus} : {self.currentTurnString()}"

    def _resolveTurnOrderGamePlayers(self, names, seats=None):
        # A missing player is a bot and never takes a turn. A stale save or
        # rewind can name one; drop the seat instead of making everyone wait.
        return [gp for gp in super()._resolveTurnOrderGamePlayers(names, seats) if not gp.is_missing]

    def getCurrentPlayersInOrderArrHLC(self):
        """Get current players as an array"""
        bots = {"HcBot", "HlcBot"}
        bots.update(self.gameObj.players.filter(is_missing=True, player__isnull=False).values_list("player__username", flat=True))
        return [name for name in self.getRemainingTurnOrderNames() if name not in bots]

    def getArrayOfIsCurrentPlayers(self):
        if self.gameObj.phase == 3:
            # Build Factory is simultaneous but processed in turn order, and early
            # submissions stay secret - so only the head of the queue is actually
            # blocking, and only they should get reminders/timeout emails
            for name in self.getCurrentPlayersInOrderArrHLC():
                if name != "HcBot" and not self.hasMoveData(name):
                    return [name]
            return []
        return super().getArrayOfIsCurrentPlayers()

    def isMyMove(self, loggedInPlayerUsername=None):
        currentPlayers = self.getCurrentPlayersInOrderArrHLC()
        if len(currentPlayers) == 0:
            return True
        currentPlayerrsList = currentPlayers
        if self.gameObj.phase == 3 and self.hasMoveData(loggedInPlayerUsername) and loggedInPlayerUsername != currentPlayerrsList[0]:
            return False
        return (loggedInPlayerUsername in currentPlayers) or (currentPlayers == "SHADOW") or (currentPlayers == "SHADOW_2") or (currentPlayers == "SHADOW_3") or (currentPlayers == "SHADOW_4")

    def quickIsMyMove(self, loggedInPlayerUsername=None):
        # Return False if no username is provided
        if loggedInPlayerUsername is None:
            return False

        currentPlayersArr = self.getCurrentPlayersInOrderArrHLC()
        if self.gameObj.phase == 3 and self.hasMoveData(loggedInPlayerUsername) and loggedInPlayerUsername != currentPlayersArr[0]:
            return False

        return not currentPlayersArr or loggedInPlayerUsername in currentPlayersArr or currentPlayersArr[0] in rf.SHADOW_USERNAMES

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"

        # Use rotation algorithm for seat order
        game_players = list(self.gameObj.players.exclude(is_kicked=True).select_related("player"))

        if self.gameObj.playerOrderSeed > 0:
            offset = self.gameObj.playerOrderSeed % len(game_players) if game_players else 0
            game_players = game_players[offset:] + game_players[:offset]

        turn_order_names = [gp.player.username for gp in game_players if gp.player]
        self.gameObj.currentPlayersInTurnOrder = json.dumps(turn_order_names)
        self.gameObj.serverCurrentPlayerNamesInTurnOrder = turn_order_names

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = True  # HLC starts with all players as current

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        # Initialize rewind consent on each GamePlayer.
        rewind_votes = {}
        host_username = self.gameObj.host.username if self.gameObj.host else None
        for gp in game_players:
            if gp.player:
                username = gp.player.username
                if username == host_username:
                    rewind_votes[username] = 2
                else:
                    rewind_votes[username] = 0

        self.setVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, rewind_votes)

        self.gameObj.save()

        if "SHADOW" not in [gp.player.username for gp in game_players if gp.player]:
            player_usernames = [gp.player.username for gp in game_players if gp.player]

            playerListToNotify = list(player_usernames)
            if request.user.username in playerListToNotify:
                playerListToNotify.remove(request.user.username)

            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winner, _finalPositions, _gameID, winnerSeat=None, finalPositionsSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()
        self.clearAllMoveData()

        winner_names = self.winnerNamesForSeats([winnerSeat] if winnerSeat is not None else None, _winner)
        self.markWinnerNames(winner_names)
        winner_username = winner_names[0] if winner_names else _winner

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        final_positions = self.namesForSeats(finalPositionsSeats, _finalPositions) if finalPositionsSeats else _finalPositions

        # Convert final_positions from simple list to list of lists format
        convertedFinalPositions = []
        for pos, username in enumerate(final_positions):
            if pos == 0:
                posText = "1st - Congratulations!"
            elif pos == 1:
                posText = "2nd"
            elif pos == 2:
                posText = "3rd"
            elif pos == 3:
                posText = "4th"
            elif pos == 4:
                posText = "5th"
            elif pos == 5:
                posText = "6th"
            else:
                posText = "Last"

            convertedFinalPositions.append([username, posText, pos])

        # Now send winning notification
        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "HLC", convertedFinalPositions, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        # Tournament processing
        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                [winner_username],
                convertedFinalPositions,
            )

        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                [winner_username],
                convertedFinalPositions,
            )

    def getCurrentPlayersHLC(self):
        _currentPlayers = []
        all_players_gps = list(self.gameObj.players.select_related("player").order_by("seat_order"))
        missing_player_ids = {gp.player.id for gp in all_players_gps if gp.player and gp.is_missing}
        for gp in all_players_gps:
            if gp.player:
                if self.hasMoveData(gp.player.username):
                    pass
                else:
                    if gp.player.id in missing_player_ids:
                        _currentPlayers.append("HcBot")
                    else:
                        _currentPlayers.append(gp.player.username)

        # Return in queue order, not seat order, so [0] is always the head of the
        # factory queue - the kickout panel targets currentPlayers[0]
        queue = self.getCurrentPlayersInOrderArrHLC()
        _currentPlayers.sort(key=lambda n: queue.index(n) if n in queue else len(queue))

        return _currentPlayers

    # Move data methods using GamePlayer.currentMoveTime/currentMoveData
    def updateSingleMove(self, name, data):
        currentTime = str(int(time.time()) * 1000)
        seat = self.seatPosition(name, True)
        gp = self.gameObj.players.filter(seat_order=seat).first()
        if gp:
            gp.currentMoveTime = currentTime
            gp.currentMoveData = data
            gp.save()

    def saveFactoryWithoutEndingTurn(self, name, data):
        currentTime = "NODATASFWET"
        seat = self.seatPosition(name, True)
        gp = self.gameObj.players.filter(seat_order=seat).first()
        if gp:
            gp.currentMoveTime = currentTime
            gp.currentMoveData = data
            gp.save()

    def getMoveResponse(self, action):
        readyAllPlayers = []
        current_time_ms = int(time.time() * 1000)

        all_gps = list(self.gameObj.players.order_by("seat_order").select_related("player"))

        # 1. Determine which players are ready
        for gp in all_gps:
            data = gp.currentMoveData
            move_time_str = str(gp.currentMoveTime)
            is_ready = data != "" and move_time_str[:6] != "NODATA"
            readyAllPlayers.append(is_ready)

        readyPlayers = readyAllPlayers[: self.gameObj.maxPlayers]

        readyWithBots = False

        if all(readyPlayers) or readyWithBots:
            jsonResponse = []

            for i in range(self.gameObj.maxPlayers):
                gp = all_gps[i]
                move_time = gp.currentMoveTime

                if move_time == "":
                    move_time = current_time_ms
                    gp.currentMoveTime = str(move_time)
                    gp.currentMoveData = "::"
                    gp.save()

                jsonResponse.append(
                    {
                        "date": int(move_time),
                        "content": gp.currentMoveData,
                    }
                )

            return jsonResponse

        return False

    def getSingleMoveForName(self, name):
        seat = self.seatPosition(name)
        gp = self.gameObj.players.filter(seat_order=seat).first()
        if gp:
            return gp.currentMoveData
        return ""

    def hasMoveData(self, name, includeIllegal=False):
        seat = self.seatPosition(name)
        if 0 <= seat <= 4:
            gp = self.gameObj.players.filter(seat_order=seat).first()
            if gp:
                move_time = gp.currentMoveTime
                move_data = gp.currentMoveData
                if str(move_time) == "ILLEGALMOVE" and not includeIllegal:
                    return False
                if move_data == "":
                    return False
                if str(move_time)[:6] != "NODATA":
                    return True

            # SN_sendAdminErrorMessage(f"HLC FACTORY ISSUE!!!!!! hasMoveData ERROR - GameID: {self.gameObj.id} - self.phase: {self.gameObj.phase} - seat: {seat} -name: {name} ")
            # NB you get here if you have SAVED a move without submitting it
            # In PRESENTER, this keeps you in the "myMove" / currentPlayers lists
            return False

        return False

    def getMoveData(self, name):
        gp = self.gameObj.players.filter(player__username=name).first()
        return gp.currentMoveData

    def hasTemporaryMoveData(self, name):
        seat = self.seatPosition(name)
        if 0 <= seat <= 4:
            gp = self.gameObj.players.filter(seat_order=seat).first()
            if gp:
                move_time = gp.currentMoveTime
                move_data = gp.currentMoveData
                if str(move_time)[:6] == "NODATA":
                    return [move_time, move_data]
                # NO - an illegal move is NOT temporary - it is a FULLY submitted move that later needs to be done again
                # if str(move_time)[:6] == "ILLEGALMOVE":
                #    return [move_time, move_data]
        return ""

    def clearAllMoveData(self):
        self.gameObj.players.all().update(currentMoveTime="", currentMoveData="")

    # Rewind methods using GamePlayer.votesJSON
    def getCurrentRewindConsent(self, _username):
        gp = self.gameObj.players.filter(player__username=_username).first()
        if not gp or not isinstance(gp.votesJSON, dict):
            return 0
        return gp.votesJSON.get(rf.REWIND_CONSENT_VOTE_TOPIC, 0)

    def setupRewindConsent(self):
        if self.hasAnyVotes(rf.REWIND_CONSENT_VOTE_TOPIC):
            return
        rewind_votes = {}
        all_players = self.getAllPlayersOrderedySeatInArray(True)
        host_username = self.gameObj.host.username if self.gameObj.host else None
        for player in all_players:
            rewind_votes[player] = 2 if player == host_username else 0
        self.setVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, rewind_votes)

    def getRewindHostPossible(self):
        if self.isTrainingGame():
            return True
        if self.gameObj.players.filter(is_missing=True).exists():
            rewind_votes = {gp.player.username: 2 for gp in self.gameObj.players.select_related("player") if gp.player}
            self.setVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, rewind_votes)

        rewind_votes = self.getFullSetOfVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, self.getAllPlayersOrderedySeatInArray(True), 0)
        return all(consent != 0 for consent in rewind_votes.values())

    def getRewindHostHTML(self):
        if not self.hasAnyVotes(rf.REWIND_CONSENT_VOTE_TOPIC):
            self.setupRewindConsent()

        rewindConsentVotes = self.getFullSetOfVoteResults(rf.REWIND_CONSENT_VOTE_TOPIC, self.getAllPlayersOrderedySeatInArray(True), 0)

        rewindHTML = ""

        for player, vote_value in rewindConsentVotes.items():
            if player != self.gameObj.host.username:
                if vote_value == 0:
                    rewindHTML += "<span style='background-color:red'>" + escape(player) + ": " + gettext("No Permission") + "</span><BR/>"
                elif vote_value == 1:
                    rewindHTML += "<span style='background-color:green'>" + escape(player) + ": " + gettext("Single Permission") + "</span><BR/>"
                elif vote_value == 2:
                    rewindHTML += "<span style='background-color:green'>" + escape(player) + ": " + gettext("Permanent Permission") + "</span><BR/>"
        return rewindHTML

    def actionRewindAlterConsent(self):
        for gp in self.gameObj.players.all():
            if not isinstance(gp.votesJSON, dict) or gp.votesJSON.get(rf.REWIND_CONSENT_VOTE_TOPIC) != 1:
                continue
            votes = dict(gp.votesJSON)
            votes[rf.REWIND_CONSENT_VOTE_TOPIC] = 0
            gp.votesJSON = votes
            gp.save(update_fields=["votesJSON"])


class KFWpresenter(GamePresenter):
    def serverDataArray(self):
        """KFW's starting bags when the generic field has not been initialised."""
        if not self.gameObj.serverData:
            self.gameObj.serverData = json.dumps([[40, 40, 40, 0], [16, 16, 16]])
        return json.loads(self.gameObj.serverData)

    def endGame(self, request, _winner, _finalPositions, _gameID):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        self.gameObj.rewindData = ""
        self.gameObj.rewindTempData = ""
        self.gameObj.serverData = ""
        self.gameObj.kickoutFlexiData = ""
        self.gameObj.gameStatus = "FINISHED"

        names = self.getAllPlayersOrderedySeatInArray(True)
        winnerNamesArray = self.winnerNamesForSeats(
            _winner if isinstance(_winner, (list, tuple)) else None,
            _winner if isinstance(_winner, str) else None,
        )
        self.markWinnerNames(winnerNamesArray)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)
        for i in range(len(_finalPositions)):
            for j in range(len(_finalPositions[i])):
                _finalPositions[i][j] = names[_finalPositions[i][j]]

        # Flatten the array to [username, position]
        finalResults = []
        for i in range(len(_finalPositions)):
            for j in range(len(_finalPositions[i])):
                text = "Out to sea"
                if i == 0 and len(_finalPositions[i]) == 1:
                    text = "1st - Congratulations!"
                elif i == 0 and len(_finalPositions[i]) > 1:
                    text = "Joint 1st - Congratulations!"
                elif i == 1 and len(_finalPositions[i]) == 1:
                    text = "Runner Up"
                elif i == 1 and len(_finalPositions[i]) > 1:
                    text = "Joint Runner Up"
                finalResults.append([_finalPositions[i][j], text, i])

        # Create a new array to store names not present in _finalPositions
        new_names = [name for name in names if name not in [item for sublist in _finalPositions for item in sublist]]

        for name in new_names:
            finalResults.append([name, "Out to sea", 9])

        # Now send winning notification
        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "KFW", finalResults, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        # Tournament processing
        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                winnerNamesArray,
                finalResults,
            )

        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                winnerNamesArray,
                finalResults,
            )

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        # Get and sort all players alphabetically (matching old getAllPlayersOrderedySeatInArray logic)
        all_players_gp = list(self.gameObj.players.exclude(is_kicked=True).select_related("player"))
        all_players_gp_sorted = sorted(all_players_gp, key=lambda gp: gp.player.username if gp.player else "")

        # Shuffle with seed (same as old code)
        random.Random(self.gameObj.playerOrderSeed).shuffle(all_players_gp_sorted)

        # Set seat_order
        for idx, gp in enumerate(all_players_gp_sorted):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
        GamePlayer.objects.bulk_update(all_players_gp_sorted, ["seat_order"])

        allPlayersL = [gp.player.username for gp in all_players_gp_sorted if gp.player]

        # Set current players to first player
        self.setCurrentPlayersFromArrInTurnOrder([allPlayersL[0]])

        # New generic field is empty until the game starts; keep KFW's starting bags.
        serverDataArr = self.serverDataArray()
        meeple_bag = serverDataArr[0]
        skills_bag = serverDataArr[1]

        # Scaffold per-seat hidden data and clear move scratch.
        for gp in all_players_gp_sorted:
            if not gp.player:
                continue
            [startingMeeples, meeple_bag] = self.pull_items_from_bag(8, meeple_bag)
            gp.hiddenData = [startingMeeples, [0, 0, 0], []]
            gp.moveDataJSON = None
            gp.currentMoveTime = ""
            gp.currentMoveData = ""
        GamePlayer.objects.bulk_update(all_players_gp_sorted, ["hiddenData", "moveDataJSON", "currentMoveTime", "currentMoveData"])
        self.gameObj.serverData = json.dumps([meeple_bag, skills_bag])

        self.gameObj.save()

        # If not a training game, send out notifications
        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in all_players_gp_sorted if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)

    # TODO can this be moved to gen P?
    def getCurrentPlayers(self):
        # Final scoring is seat by seat: every seat without a move still owes one,
        # whatever is_current says. A practice game or a failed game-over save can
        # leave the flag on one seat or none, and the client rebuilds its turn
        # order from this list, so dropping an un-flagged seat strands it.
        if self.gameObj.phase == 4:
            return [
                gp.player.username
                for gp in self.gameObj.players.filter(is_missing=False).exclude(is_kicked=True).select_related("player").order_by("seat_order")
                if gp.player and gp.player.username != "KfwBot" and not self.hasMoveEndData(gp.player.username)
            ]

        _currentPlayers = []
        currentPlayersArr = self.getArrayOfIsCurrentPlayers()
        current_usernames_set = set(u.strip() for u in currentPlayersArr if u.strip())
        all_gps = self.gameObj.players.exclude(is_kicked=True).select_related("player")
        for gp in all_gps:
            if not gp.player:
                continue
            username = gp.player.username
            # If you have a move, then don't add
            if self.hasMoveEndData(username) or username not in current_usernames_set:
                pass
            elif username != "KfwBot":
                _currentPlayers.append(username)

        return _currentPlayers

    def _get_game_player(self, name):
        return self.gameObj.players.select_related("player").filter(player__username=name).first()

    def getAllHiddenDataRows(self):
        """Return [[name, [meeples], [skills], [history]], ...] in seat order."""
        game_players = list(self.gameObj.players.select_related("player").order_by("seat_order"))

        rows = []
        for gp in game_players:
            display_name = gp.player.username if gp.player else f"Seat {gp.seat_order}"
            hidden = gp.hiddenData
            if not (isinstance(hidden, list) and len(hidden) >= 3):
                hidden = [[0, 0, 0, 0], [0, 0, 0], []]
            rows.append([display_name, hidden[0], hidden[1], hidden[2]])
        return rows

    def saveAllHiddenDataRows(self, rows):
        for row, gp in zip(rows, self.gameObj.players.order_by("seat_order")):
            if not isinstance(row, list) or len(row) < 4:
                continue
            gp.hiddenData = row[1:4]
            gp.save(update_fields=["hiddenData"])

    def restoreHiddenDataRows(self, rows):
        self.saveAllHiddenDataRows(rows)

    def getAllMoveDataRows(self):
        """Return [[name, timestamp, data], ...] in seat order."""
        game_players = list(self.gameObj.players.select_related("player").order_by("seat_order"))

        rows = []
        for gp in game_players:
            display_name = gp.player.username if gp.player else f"Seat {gp.seat_order}"
            rows.append([display_name, gp.currentMoveTime, gp.currentMoveData])
        return rows

    #####################################################################
    ###################### Simul turns code
    #####################################################################

    def anyMoveData(self):
        return any(row[2] != "" for row in self.getAllMoveDataRows())

    def getMoveData(self, name):
        row = next((row for row in self.getAllMoveDataRows() if row[0] == name), None)
        return row[2] if row else ""

    def updateSingleMove(self, name, data, deleteMove=False):
        gp = self._get_game_player(name)
        if not gp:
            return
        if deleteMove:
            gp.currentMoveTime = ""
            gp.currentMoveData = ""
        else:
            gp.currentMoveTime = str(int(time.time()) * 1000)
            gp.currentMoveData = data
        gp.save(update_fields=["currentMoveTime", "currentMoveData"])

    def getJsonMoveResponse(self):
        readyPlayers = []
        jsonResponse = []

        game_players = list(self.gameObj.players.order_by("seat_order"))
        move_rows = self.getAllMoveDataRows()
        for gp, row in zip(game_players, move_rows, strict=True):
            player_time = row[1]
            player_data = row[2]
            # ALWAYS add the move data, even if blank, in case of bots
            # If you don't have a move, AND you're current, then you need to move
            if player_data == "" and gp.is_current:
                readyPlayers.append(False)
                if player_time == "":
                    player_time = int(time.time() * 1000)
                jsonResponse.append({"timestamp": int(player_time), "content": player_data})
            else:
                readyPlayers.append(True)
                if player_time == "":
                    player_time = int(time.time() * 1000)
                jsonResponse.append({"timestamp": int(player_time), "content": player_data})

        readyWithBots = False

        if all(readyPlayers) or readyWithBots:
            self.clearAllMoveData()
            jsonResponse.append({"allReady": True})
        else:
            jsonResponse.append({"ready": readyPlayers})  # Corrected line
            jsonResponse.append({"allReady": False})

        return jsonResponse

    def getJsonMoveResponseFinalScoring(self):
        readyPlayers = []
        allPlayerReturnData = []
        jsonResponse = []

        game_players = list(self.gameObj.players.order_by("seat_order"))
        move_rows = self.getAllMoveDataRows()
        for gp, row in zip(game_players, move_rows, strict=True):
            player_time = row[1]
            player_data = row[2]
            # The move rows decide who still owes a score, not is_current: a
            # practice game or a failed game-over save can leave the flag on one
            # seat or none, and the client rebuilds its turn order from this array.
            # Missing and kicked seats cannot score, so they must count as ready.
            if player_data == "" and not gp.is_missing and not gp.is_kicked:
                readyPlayers.append(False)
                if player_time == "":
                    player_time = int(time.time() * 1000)
                jsonResponse.append({"timestamp": int(player_time), "content": player_data})
            else:
                readyPlayers.append(True)
                if player_time == "":
                    player_time = int(time.time() * 1000)
                allPlayerReturnData.append({"timestamp": int(player_time), "content": player_data})

        readyWithBots = False

        if all(readyPlayers) or readyWithBots:
            jsonResponse.append({"allPlayerReturnData": allPlayerReturnData})
            # Not cleared here: if the client's saveEndGame never arrives, endGame() cannot recover the moves, so keep them for a retry

            ### GAME DATA 1
            returnData1 = [row[1:] for row in self.getAllHiddenDataRows()]
            gameData1 = self.compressData(returnData1)

            ### GAME DATA 3
            serverDataArr = self.serverDataArray()
            meepleArr = serverDataArr[0]
            skillsArr = serverDataArr[1]
            returnData3 = [meepleArr, skillsArr]
            gameData3 = self.compressData(returnData3)

            jsonResponse.append({"gameData1": gameData1})
            jsonResponse.append({"gameData3": gameData3})

            ## THIS MUST BE LAST
            jsonResponse.append({"allReady": True})
        else:
            jsonResponse.append({"ready": readyPlayers})  # Corrected line
            jsonResponse.append({"allReady": False})

        return jsonResponse

    def hasMoveEndData(self, name):
        row = next((row for row in self.getAllMoveDataRows() if row[0] == name), None)
        if not row:
            return False
        return bool(row[2] != "" and row[1] != "" and row[1] != "MID_PHASE" and row[1] != "PRE_MOVE")

    def clearAllMoveData(self):
        self.gameObj.players.update(currentMoveTime="", currentMoveData="")

    # TODO mvoe to general?
    def getCurrentSimulPlayers(self):
        # ASSUME THAT players have move data <=> they have moved
        # ASSUME THAT phase is the start of simul phase

        currentPlayersArr = self.getArrayOfIsCurrentPlayers()

        # If there are no current players, start from all active players
        if len(currentPlayersArr) == 0:
            all_gps = self.gameObj.players.filter(is_missing=False, is_kicked=False).select_related("player")
            currentPlayersArr = [gp.player.username for gp in all_gps if gp.player]

        # Get an array of possible players to move
        # Remove missing players
        missing_gps = self.gameObj.players.filter(is_missing=True).select_related("player")
        missing_usernames = {gp.player.username for gp in missing_gps if gp.player}
        currentPlayersArr = [username for username in currentPlayersArr if username not in missing_usernames]

        # If any player has a move, then remove them
        playersToRemove = []
        for username in currentPlayersArr:
            if self.hasMoveEndData(username):
                playersToRemove.append(username)

        for username in playersToRemove:
            currentPlayersArr.remove(username)

        return currentPlayersArr

    #####################################################################
    ###################### KFW specific server code
    #####################################################################

    def compressData(self, data_to_compress):
        return base64.b64encode(gzip.compress(json.dumps(data_to_compress).encode("utf-8"))).decode("utf-8")

    def decompressData(self, string_to_decompress):
        return json.loads(safe_gzip_decompress(bytearray(base64.b64decode(string_to_decompress))).decode("utf-8"))

    def getGameData3compressed(self):
        if self.gameObj.serverData == "":
            return ""
        serverDataArr = json.loads(self.gameObj.serverData)
        meepleArr = serverDataArr[0]
        skillsArr = serverDataArr[1]
        if self.isTrainingGame():
            returnData = [meepleArr, skillsArr]
            return self.compressData(returnData)
        returnData = [sum(meepleArr), sum(skillsArr)]
        return self.compressData(returnData)

    def getGameData1Compressed(self, username):
        if self.gameObj.gameStatus == "FINISHED":
            return ""
        hidden_rows = self.getAllHiddenDataRows()
        if not hidden_rows:
            return ""
        if self.isTrainingGame():
            return self.compressData([row[1:] for row in hidden_rows])

        # Find the row for the username and return the data without the name.
        for row in hidden_rows:
            if row[0] == username:
                return self.compressData(row[1:])
        return self.compressData([[], [], []])

    def pull_items_from_bag(self, num_items, items_bag, pullingSkills=False):
        pulled_meeples = [0, 0, 0, 0]
        pulled_skills = [0, 0, 0]
        for _ in range(num_items):
            bag_size = sum(items_bag)
            if bag_size == 0:
                break
            picked = _kfw_pick_random(bag_size, items_bag)
            if picked == -1:
                raise ValueError("Invalid pick from items bag")
            items_bag[picked] -= 1
            if pullingSkills:
                pulled_skills[picked] += 1
            else:
                pulled_meeples[picked] += 1

        if pullingSkills:
            return [pulled_skills, items_bag]

        return [pulled_meeples, items_bag]

    def processEndOfTurnActions(self, compressedString):
        SERV_MEEPLES_FROM_PLAYER_TO_BAG = 0  # MOVE from player to bg --  then [MR, MR, ...]
        SERV_MEEPLES_FROM_BAG_TO_PLAYER = 1
        SERV_MEEPLES_REMOVE_FROM_PLAYER = 2  # JUST remove from player --
        SERV_MEEPLES_JUST_TO_PLAYER = 3  # JUST get meeples --  then [MR, MR, ...]
        SERV_MEEPLES_JUST_TO_BAG = 4  # JUST get meeples --  then [MR, MR, ...]
        SERV_GET_RADOM_MEEPLES_FROM_BAG_TO_PLAYER = 5  # then entry[3]

        MEEPLE_RANDOM = -4

        SERV_SKILLS_FROM_PLAYER_TO_BAG = 10  # MOVE from player to bg --  then [SS, SS, ...]
        SERV_SKILLS_FROM_BAG_TO_PLAYER = 11
        SERV_SKILLS_REMOVE_FROM_PLAYER = 12  # JUST remove from player --
        SERV_SKILLS_JUST_TO_PLAYER = 13  # JUST get meeples --  then [SS, SS, ...]
        SERV_SKILLS_JUST_TO_BAG = 14  # JUST get meeples --  then [SS, SS, ...]
        SERV_GET_RADOM_SKILLS_FROM_BAG_TO_PLAYER = 15  # then entry[3]

        SKILL_ANY_RANDOM = -3

        SERV_GET_RANDOM_MEEPLE_RANDOM_SKILL = 20  # then entry[3]

        dataArr = self.decompressData(compressedString)
        newInformation = [[], [], -1]
        if len(dataArr) > 0:
            newInformation[2] = dataArr[0][0]
        allPlayersHiddenData = self.getAllHiddenDataRows()
        serverDataArr = self.serverDataArray()
        meeple_bag = serverDataArr[0]
        skills_bag = serverDataArr[1]

        for row in dataArr:
            # [playerindex, serverAction, num, histindex, [histData]]
            playerIndex = row[0]
            serverAction = row[1]

            playerHiddenData = allPlayersHiddenData[playerIndex]

            # Removing actions should be done first
            if serverAction == SERV_MEEPLES_FROM_BAG_TO_PLAYER:
                meeples = row[2]
                for num in meeples:
                    # Add to the player
                    playerHiddenData[1][num] += 1
                    # Remove from the bag
                    meeple_bag[num] -= 1

                allPlayersHiddenData[playerIndex] = playerHiddenData

            elif serverAction == SERV_SKILLS_FROM_BAG_TO_PLAYER:
                skills = row[2]
                for num in skills:
                    # Add to the player
                    playerHiddenData[2][num] += 1
                    # Remove from the bag
                    skills_bag[num] -= 1

                allPlayersHiddenData[playerIndex] = playerHiddenData

            # Now draw random
            elif serverAction == SERV_GET_RADOM_MEEPLES_FROM_BAG_TO_PLAYER:
                num = row[2]
                histIndex = row[3]
                histEntry = row[4]

                # Remove meeples from bag
                [meeplesPulledArr, meeple_bag] = self.pull_items_from_bag(num, meeple_bag)
                meeplesPulled = []
                for i in range(len(meeplesPulledArr)):
                    for _ in range(meeplesPulledArr[i]):
                        meeplesPulled.append(i)
                        newInformation[0].append(i)
                # Add meeples to player
                playerHiddenData[1] = [x + y for x, y in zip(playerHiddenData[1], meeplesPulledArr, strict=True)]
                for i, value in enumerate(histEntry):
                    if value == MEEPLE_RANDOM and meeplesPulled:
                        histEntry[i] = meeplesPulled.pop()
                histArr = [histIndex, histEntry]

                playerHiddenData[3].append(histArr)
                allPlayersHiddenData[playerIndex] = playerHiddenData

            elif serverAction == SERV_GET_RADOM_SKILLS_FROM_BAG_TO_PLAYER:
                num = row[2]
                histIndex = row[3]
                histEntry = row[4]

                # Remove skills from bag
                [skillsPulledArr, skills_bag] = self.pull_items_from_bag(num, skills_bag, True)
                skillsPulled = []
                for i in range(len(skillsPulledArr)):
                    for _ in range(skillsPulledArr[i]):
                        skillsPulled.append(i)
                        newInformation[1].append(i)
                # Add skills to player
                playerHiddenData[2] = [x + y for x, y in zip(playerHiddenData[2], skillsPulledArr, strict=True)]
                # Create the history
                for i, value in enumerate(histEntry):
                    if value == SKILL_ANY_RANDOM and skillsPulled:
                        histEntry[i] = skillsPulled.pop()
                histArr = [histIndex, histEntry]

                playerHiddenData[3].append(histArr)
                allPlayersHiddenData[playerIndex] = playerHiddenData

            elif serverAction == SERV_GET_RANDOM_MEEPLE_RANDOM_SKILL:
                num = row[2]
                histIndex = row[3]
                histEntry = row[4]

                # Remove meeples from bag
                [meeplesPulledArr, meeple_bag] = self.pull_items_from_bag(num, meeple_bag)
                meeplesPulled = []
                for i in range(len(meeplesPulledArr)):
                    for _ in range(meeplesPulledArr[i]):
                        meeplesPulled.append(i)
                        newInformation[0].append(i)
                # Add meeples to player
                playerHiddenData[1] = [x + y for x, y in zip(playerHiddenData[1], meeplesPulledArr, strict=True)]

                # Remove skills from bag
                [skillsPulledArr, skills_bag] = self.pull_items_from_bag(num, skills_bag, True)
                skillsPulled = []
                for i in range(len(skillsPulledArr)):
                    for _ in range(skillsPulledArr[i]):
                        skillsPulled.append(i)
                        newInformation[1].append(i)

                # Add skills to player
                playerHiddenData[2] = [x + y for x, y in zip(playerHiddenData[2], skillsPulledArr, strict=True)]
                histEntry[0] = meeplesPulled[0]
                histEntry[1] = skillsPulled[0]

                histArr = [histIndex, histEntry]

                playerHiddenData[3].append(histArr)
                allPlayersHiddenData[playerIndex] = playerHiddenData

            ######### ACTIONS JUST TO CATCH THE SERVER UP WITH THE GAME
            elif serverAction == SERV_MEEPLES_JUST_TO_PLAYER:
                meeples = row[2]

                for num in meeples:
                    # Add to the player
                    playerHiddenData[1][num] += 1

                allPlayersHiddenData[playerIndex] = playerHiddenData

            elif serverAction == SERV_SKILLS_JUST_TO_PLAYER:
                skills = row[2]

                for num in skills:
                    # Add to the player
                    playerHiddenData[2][num] += 1

                allPlayersHiddenData[playerIndex] = playerHiddenData

            elif serverAction == SERV_MEEPLES_REMOVE_FROM_PLAYER:
                meeples = row[2]

                for num in meeples:
                    # Remove from the player
                    playerHiddenData[1][num] -= 1

                allPlayersHiddenData[playerIndex] = playerHiddenData

            elif serverAction == SERV_SKILLS_REMOVE_FROM_PLAYER:
                skills = row[2]

                for num in skills:
                    # Remove from the player
                    playerHiddenData[2][num] -= 1

                allPlayersHiddenData[playerIndex] = playerHiddenData

            # Depositing actions should be done last
            elif serverAction == SERV_MEEPLES_FROM_PLAYER_TO_BAG:
                meeples = row[2]
                for num in meeples:
                    # Remove from the player
                    playerHiddenData[1][num] -= 1
                    # Add to the bag
                    meeple_bag[num] += 1

                allPlayersHiddenData[playerIndex] = playerHiddenData

            elif serverAction == SERV_SKILLS_FROM_PLAYER_TO_BAG:
                skills = row[2]
                for num in skills:
                    # Remove from the player
                    playerHiddenData[2][num] -= 1
                    # Add to the bag
                    skills_bag[num] += 1

                allPlayersHiddenData[playerIndex] = playerHiddenData

            elif serverAction == SERV_MEEPLES_JUST_TO_BAG:
                meeples = row[2]
                for num in meeples:
                    # Add to the bag
                    meeple_bag[num] += 1

            elif serverAction == SERV_SKILLS_JUST_TO_BAG:
                skills = row[2]
                for num in skills:
                    # Add to the bag
                    skills_bag[num] += 1

        self.saveAllHiddenDataRows(allPlayersHiddenData)
        self.gameObj.serverData = json.dumps([meeple_bag, skills_bag])

        return newInformation


##########$
# UTILS for KFW
def _kfw_pick_random(count, selection):
    random_index = random.randint(0, count - 1)
    max_val = 0
    for i in range(len(selection)):
        max_val += selection[i]
        if max_val > random_index:
            return i
    return -1


class NTRpresenter(GamePresenter):
    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        # Seat 0 commands the Allies, so the creator's chosen side is a seat.
        startingOptions = get_starting_options(self.gameObj.startingOptions)
        team_play = rfNTR.SO_TEAM_PLAY in startingOptions
        team_size = max(1, self.gameObj.maxPlayers // 2) if team_play else 1
        try:
            team_rules = json.loads(self.gameObj.startingMap or "{}").get("teamRules", "shared")
        except (ValueError, TypeError):
            team_rules = "shared"
        full_team_rules = team_play and team_rules == "full"
        if not team_play and rfNTR.SO_CREATOR_ALLIES in startingOptions:
            game_players.sort(key=lambda gp: gp.player_id != self.gameObj.creator_id)
        elif not team_play and rfNTR.SO_CREATOR_FRENCH in startingOptions:
            game_players.sort(key=lambda gp: gp.player_id == self.gameObj.creator_id)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            # Shared-command teams open with every seat; full rule 19 starts with the senior seat only.
            if full_team_rules:
                gp.is_current = idx == 0
            elif team_play:
                gp.is_current = idx < team_size
            else:
                gp.is_current = idx == 0

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        self.gameObj.save()

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [gp.player.username for gp in game_players if gp.player and gp.player.username != request.user.username]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winnerUsernames, _finalPositions, _gameID, winnerSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        # A team game has one winner per player on the winning side; a draw has none.
        winner_usernames = self.winnerNamesForSeats(winnerSeats, _winnerUsernames)
        self.markWinnerNames(winner_usernames)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        # _finalPositions is an array of seat indexes, winners first. A seat that
        # resigned or was kicked is still credited under its real name.
        seatNames = self.getAllPlayersOrderedySeatInArray(True)
        convertedFinalPositions = []
        for pos, seatPos in enumerate(_finalPositions):
            username = seatNames[seatPos]
            if not winner_usernames:
                posText = "Draw"
            elif pos == 0 and len(winner_usernames) > 1:
                posText = "Joint 1st - Congratulations!"
            elif pos == 0:
                posText = "1st - Congratulations!"
            elif pos == 1:
                posText = "2nd"
            elif pos == 2:
                posText = "3rd"
            elif pos == 3:
                posText = "4th"
            elif pos == 4:
                posText = "5th"
            elif pos == 5:
                posText = "6th"
            else:
                posText = "Last"

            convertedFinalPositions.append([username, posText, pos])

        async_task("Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame", "NTR", convertedFinalPositions, _gameID, self.gameObj.gamePace, self.getGameName(), request.user.username)

        # Tournament rows: first row is the (joint) winning group, later rows are
        # [username, tiebreak] pairs - a draw shares the first row.
        finalPositionRows = [list(winner_usernames)] if winner_usernames else [seatNames]
        for seatPos in _finalPositions:
            username = seatNames[seatPos]
            if username not in winner_usernames:
                finalPositionRows.append([username, 0])

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                winner_usernames,
                finalPositionRows,
            )
        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                winner_usernames,
                finalPositionRows,
            )

    def seatPosition(self, username, withoutBots=False):
        # For team play, seat corresponds to corps assignment
        gp = self.gameObj.players.filter(player__username=username).first()
        if gp:
            return gp.seat_order
        return -1

    def getCurrentMoveDataForPlayer(self, name):
        return {}

    def getAllMyMoveDataForPlayer(self, name):
        return []


class LBRpresenter(GamePresenter):
    def quickIsMyMove(self, loggedInPlayerUsername=None):
        if super().quickIsMyMove(loggedInPlayerUsername):
            return True
        if self.gameObj.gameStatus != "ACTIVE" or not loggedInPlayerUsername or not self.isSoloAiGame():
            return False
        return self.gameObj.players.filter(
            player__username=loggedInPlayerUsername, is_ai=False, is_missing=False, is_kicked=False
        ).exists()

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = idx == 0

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])
        self.gameObj.serverCurrentPlayerNamesInTurnOrder = [gp.player.username for gp in game_players if gp.player]
        self.gameObj.save()

        # The server owns the opening deal and the private bag order.
        from LBR.gameplay import ensure_state

        ensure_state(self.gameObj)

        if not self.gameObj.players.filter(player__username="SHADOW").exists() and not self.isSoloAiGame():
            playerListToNotify = [
                gp.player.username
                for gp in game_players
                if gp.player and gp.player.username != request.user.username and not gp.is_ai
            ]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winnerUsernames, _finalPositions, _gameID, winnerSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        winner_usernames = self.winnerNamesForSeats(winnerSeats, _winnerUsernames)
        self.markWinnerNames(winner_usernames)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        seatNames = self.getAllPlayersOrderedySeatInArray(True)
        convertedFinalPositions = []
        for pos, seatPos in enumerate(_finalPositions):
            username = seatNames[seatPos]
            if not winner_usernames:
                posText = "Draw"
            elif username in winner_usernames:
                posText = "Joint 1st - Congratulations!" if len(winner_usernames) > 1 else "1st - Congratulations!"
            elif pos == 1:
                posText = "2nd"
            elif pos == 2:
                posText = "3rd"
            elif pos == 3:
                posText = "4th"
            else:
                posText = "Last"
            convertedFinalPositions.append([username, posText, pos])

        ai_usernames = self.getAiPlayerUsernames()
        if not self.isSoloAiGame():
            transaction.on_commit(
                partial(
                    async_task,
                    "Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame",
                    "LBR",
                    [row for row in convertedFinalPositions if row[0] not in ai_usernames],
                    _gameID,
                    self.gameObj.gamePace,
                    self.getGameName(),
                    request.user.username,
                ),
            )

        finalPositionRows = [list(winner_usernames)] if winner_usernames else [seatNames]
        for seatPos in _finalPositions:
            username = seatNames[seatPos]
            if username not in winner_usernames:
                finalPositionRows.append([username, 0])

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                winner_usernames,
                finalPositionRows,
            )
        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                winner_usernames,
                finalPositionRows,
            )


class PPFpresenter(GamePresenter):
    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = True  # every seat picks its starting loyalty at once

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        self.gameObj.save()

        # The server owns the opening deal and the private deck order.
        from PPF.gameplay import ensure_state

        ensure_state(self.gameObj)

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [
                gp.player.username
                for gp in game_players
                if gp.player and gp.player.username != request.user.username
            ]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winnerUsernames, _finalPositions, _gameID, winnerSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        winner_usernames = self.winnerNamesForSeats(winnerSeats, _winnerUsernames)
        self.markWinnerNames(winner_usernames)

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        names_by_seat = self.getSeatNameMap()
        ordinals = ["1st", "2nd", "3rd", "4th", "5th"]
        convertedFinalPositions = []
        for row in _finalPositions:
            username = names_by_seat[row["seat"]]
            place = row["place"]
            tied = sum(other["place"] == place for other in _finalPositions) > 1
            if row["left"]:
                posText = "Left"
            elif place == 1 and not winner_usernames:
                posText = "Draw"
            elif username in winner_usernames:
                posText = "Joint 1st - Congratulations!" if tied else "1st - Congratulations!"
            else:
                posText = ("Joint " if tied else "") + ordinals[place - 1]
            convertedFinalPositions.append([username, posText, place - 1])

        transaction.on_commit(
            partial(
                async_task,
                "Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame",
                "PPF",
                convertedFinalPositions,
                _gameID,
                self.gameObj.gamePace,
                self.getGameName(),
                request.user.username,
            ),
        )

        first_place_names = set(winner_usernames) or {
            names_by_seat[row["seat"]] for row in _finalPositions if row["place"] == 1
        }
        finalPositionRows = [list(winner_usernames)] if winner_usernames else [
            [names_by_seat[row["seat"]] for row in _finalPositions if row["place"] == 1]
        ]
        for row in _finalPositions:
            username = names_by_seat[row["seat"]]
            if username not in first_place_names:
                finalPositionRows.append([username, row["points"]])

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                winner_usernames,
                finalPositionRows,
            )
        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                winner_usernames,
                finalPositionRows,
            )



class JCSpresenter(GamePresenter):
    def _crown_seat(self):
        if self.gameObj.maxPlayers == 1:
            return rfJCS.SOLO_CROWN_SEAT
        if self.gameObj.maxPlayers == 2:
            return rfJCS.CROWN_SEAT
        return None

    def _crown_representative_seat(self):
        """The human seat to show when the engine reports the Crown's seat as acting."""
        fallback_gp = self.gameObj.players.order_by("seat_order").first()
        fallback = fallback_gp.seat_order if fallback_gp else 0
        if self.gameObj.maxPlayers == 2 and self.gameObj.gameData:
            from JCS import gameplay, rules_engine
            try:
                state = rules_engine.load(self.gameObj.gameData)
                button = rules_engine.run(state, -1)["view"].get("button")
                if isinstance(button, int) and self.gameObj.players.filter(seat_order=button).exists():
                    return button
            except (rules_engine.EngineError, KeyError, TypeError):
                pass
        return fallback

    def namesForSeats(self, seats, fallback=None):
        crown = self._crown_seat()
        if crown is not None and isinstance(seats, list) and crown in seats:
            substitute = self._crown_representative_seat()
            seats = [substitute if seat == crown else seat for seat in seats]
        return super().namesForSeats(seats, fallback)

    def startGame(self, request):
        from Lobby.models import GamePlayer

        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.playerOrderSeed = random.randint(1000, 32767)

        game_players = list(self.gameObj.players.exclude(is_kicked=True))

        random.Random(self.gameObj.playerOrderSeed).shuffle(game_players)

        for idx, gp in enumerate(game_players):
            gp.seat_order = idx
            gp.remainingTurnOrder = idx + 1
            gp.is_current = False

        GamePlayer.objects.bulk_update(game_players, ["seat_order", "is_current", "remainingTurnOrder"])

        self.gameObj.save()

        # The server owns the opening deal and the private deck order.
        from JCS import rules_engine
        from JCS.gameplay import ensure_state

        state = ensure_state(self.gameObj)
        actor = rules_engine.run(state, -1)["actor"]
        if actor is not None:
            self.setCurrentPlayersFromArrInTurnOrder(self.namesForSeats([actor]), current_player_seats=[actor])

        if not self.gameObj.players.filter(player__username="SHADOW").exists():
            playerListToNotify = [
                gp.player.username
                for gp in game_players
                if gp.player and gp.player.username != request.user.username
            ]
            self._sendStartGameNotification(request, playerListToNotify)

    def endGame(self, request, _winnerUsernames, _finalPositions, _gameID, winnerSeats=None):
        from django_q.tasks import async_task

        from Lobby.sharedFunctions.sharedFunctions import SF_M_ProcessAnyTournamentEndGame

        self.clearGeneralDataOnGameEndWithoutSave()

        winner_usernames = self.winnerNamesForSeats(winnerSeats, _winnerUsernames)
        self.markWinnerNames(winner_usernames)
        # 1/2 players: the Crown's seat has no player; when the Crown wins, the players place from 2nd
        crown_seat = self._crown_seat()
        crown_won = crown_seat is not None and winnerSeats == [crown_seat]

        self.gameObj.save()
        self.markPlayersPendingFinish(request)

        seatNames = self.getAllPlayersOrderedySeatInArray(True)
        convertedFinalPositions = []
        for pos, seatPos in enumerate(_finalPositions):
            username = seatNames[seatPos]
            place = pos + 1 if crown_won else pos
            if not winner_usernames and not crown_won:
                posText = "Draw"
            elif username in winner_usernames:
                posText = "Joint 1st - Congratulations!" if len(winner_usernames) > 1 else "1st - Congratulations!"
            elif place == 1:
                posText = "2nd"
            elif place == 2:
                posText = "3rd"
            elif place == 3:
                posText = "4th"
            elif place == 4:
                posText = "5th"
            else:
                posText = "Last"
            convertedFinalPositions.append([username, posText, pos])

        transaction.on_commit(
            partial(
                async_task,
                "Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame",
                "JCS",
                convertedFinalPositions,
                _gameID,
                self.gameObj.gamePace,
                self.getGameName(),
                request.user.username,
            ),
        )

        finalPositionRows = [list(winner_usernames)] if winner_usernames else [seatNames]
        for seatPos in _finalPositions:
            username = seatNames[seatPos]
            if username not in winner_usernames:
                finalPositionRows.append([username, 0])

        if self.gameObj.relatedMainTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMainTournament,
                self.gameObj,
                winner_usernames,
                finalPositionRows,
            )
        if self.gameObj.relatedMiniTournament:
            SF_M_ProcessAnyTournamentEndGame(
                request,
                self.gameObj.relatedMiniTournament,
                self.gameObj,
                winner_usernames,
                finalPositionRows,
            )


class TGTpresenter(GamePresenter):
    """Minimal presenter for the unlinked TGT test app: no notifications or tournaments."""

    def startGame(self, request):
        self.gameObj.gameStatus = "ACTIVE"
        self.gameObj.save(update_fields=["gameStatus"])

    def endGame(self, request, _winnerUsernames, _finalPositions, _gameID, winnerSeats=None):
        self.clearGeneralDataOnGameEndWithoutSave()
