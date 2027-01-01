import json
import uuid
from datetime import timedelta
from typing import TYPE_CHECKING

from decouple import config
from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.core.exceptions import ValidationError
from django.core.validators import MaxLengthValidator
from django.db import models
from django.db.models.signals import post_save

# from django.db.models.manager import RelatedManager
from django.dispatch import receiver
from django.utils import timezone
from django.utils.translation import gettext_lazy

from Lobby.sharedFunctions.sharedRefs import (
    DISCORD,
    SR_GAME_STATUS_CHOICES,
    SR_GAMES_CODES_AND_NAMES_CHOICES,
    SR_TOURNAMENT_STATUS_CHOICES,
    SR_TOURNAMENT_TYPE_CHOICES,
    SR_getTimeNow,
    SR_getTournamentWinnerHTML,
    SR_valid_webhook_url,
)

from .presenters import (
    AQYpresenter,
    BUSpresenter,
    CNSpresenter,
    DDLpresenter,
    FCMpresenter,
    GamePresenter,
    HEXpresenter,
    BSLpresenter,
    ESTpresenter,
    HLCpresenter,
    INDpresenter,
    KFWpresenter,
    LBRpresenter,
    PPFpresenter,
    JCSpresenter,
    NTRpresenter,
    RNBpresenter,
    ROWpresenter,
    TGZpresenter,
    TGTpresenter,
    UNDpresenter,
    URRpresenter,
    WEBpresenter,
)
from .sharedFunctions.sharedRefs import (
    SR_GAMES_CODES_AND_NAMES_CHOICES,
    SR_getAQYstartingOptionsHTML,
    SR_getBUSstartingOptionsHTML,
    SR_getCNSstartingOptionsHTML,
    SR_getFCMstartingOptionsHTML,
    SR_getHEXstartingOptionsHTML,
    SR_getBSLstartingOptionsHTML,
    SR_getESTstartingOptionsHTML,
    SR_getHLCstartingOptionsHTML,
    SR_getINDstartingOptionsHTML,
    SR_getKFWstartingOptionsHTML,
    SR_getLBRstartingOptionsHTML,
    SR_getNTRstartingOptionsHTML,
    SR_getRNBstartingOptionsHTML,
    SR_getROWstartingOptionsHTML,
    SR_getTGZstartingOptionsHTML,
    SR_getUNDstartingOptionsHTML,
    SR_getWEBstartingOptionsHTML,
)

if TYPE_CHECKING:
    from django.db.models.manager import RelatedManager

    from .models import GamePlayer  # Import your GamePlayer model


class User(AbstractUser):
    # Fields that you are not obliged to implement
    # username = models.CharField(max_length=100)
    # first_name = models.CharField(max_length=100)
    # last_name = models.CharField(max_length=100)
    def __str__(self):
        # field_names = [field.name for field in self._meta.fields]
        # return f"{self.username} : {field_names}"
        activeString = "" if self.is_active else " :A NOT AN ACTIVE USER"
        return f"{self.username} {activeString}"


def default_availability_counts():
    return [0] * 24


# 1. THE MODEL
class Lock(models.Model):
    name = models.CharField(max_length=255, primary_key=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def is_expired(self, ttl_seconds):
        return timezone.now() > self.created_at + timedelta(seconds=ttl_seconds)

    class Meta:
        # This ensures it shows up in your migrations
        verbose_name = "Database Lock"
        verbose_name_plural = "Database Locks"


class Profile(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="profile")
    darkMode = models.BooleanField(default=False)
    sendEmailNotificationOnTurn = models.BooleanField(default=True)
    hotStreakEnabled = models.BooleanField(default=True)
    hotStreakReminders = models.BooleanField(default=False)
    receiveTurnNudges = models.BooleanField(default=True)
    emailNotifications = models.CharField(
        blank=False,
        default=json.dumps([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], separators=(",", ":")),
        max_length=40,
    )
    stopEmailsUntil = models.PositiveIntegerField(null=True, blank=True)

    webhooks = models.TextField(blank=True, null=True)
    discord_id = models.CharField(max_length=100, blank=True, null=True)
    discord_login_id = models.CharField(max_length=100, blank=True, null=True)
    google_login_id = models.CharField(max_length=100, blank=True, null=True)

    preferredFCMoptions = models.CharField(max_length=30, blank=True)

    preferredHCcolour = models.SmallIntegerField(null=False, blank=False, default=-1)

    preferredBUSoptions = models.CharField(max_length=30, blank=True)

    preferredTGZoptions = models.CharField(max_length=30, blank=True)

    preferredCNScolour = models.PositiveSmallIntegerField(null=True, blank=True, default=None)

    preferredAQYoptions = models.CharField(max_length=30, blank=True)
    preferredINDoptions = models.CharField(max_length=30, blank=True)
    preferredPPFoptions = models.CharField(max_length=30, blank=True)
    preferredKFWoptions = models.CharField(max_length=30, blank=True)
    preferredWEBoptions = models.CharField(max_length=30, blank=True)
    preferredROWoptions = models.CharField(max_length=30, blank=True)
    preferredLBRoptions = models.CharField(max_length=30, blank=True)
    preferredRNBoptions = models.CharField(max_length=30, blank=True)
    preferredURRoptions = models.CharField(max_length=30, blank=True)

    FCMtournamentTrophies = models.CharField(
        max_length=100,
        blank=False,
        default=json.dumps([[0, 0, 0, 0, 0]], separators=(",", ":")),
    )

    liveNotification = models.SmallIntegerField(null=True, blank=False, default=1)
    email_confirmed = models.BooleanField(default=False)
    # Social signups may pick a real username once, before joining games.
    username_change_allowed = models.BooleanField(default=False)
    # Last successful username change; limits changes to one every 90 days.
    usernameLastChanged = models.DateTimeField(null=True, blank=True)
    # Explicit staff rights; usernames are not permission checks.
    is_site_admin = models.BooleanField(default=False)
    is_game_admin = models.BooleanField(default=False)
    showAssistance = models.BooleanField(default=True)
    # "Post to BG Stats" button on the game end screen (on by default; set on
    # profile creation so changing the default needs no migration).
    bgStatsEnabled = models.BooleanField(default=False)

    profileLanguage = models.CharField(max_length=10, choices=settings.LANGUAGES, default=settings.LANGUAGE_CODE)

    blacklistedPlayers = models.ManyToManyField(settings.AUTH_USER_MODEL, related_name="blacklistedPlayers_relName", blank=True)
    availabilityMoveCounts = models.JSONField(default=default_availability_counts, blank=True)
    availabilityTurnCounts = models.JSONField(default=default_availability_counts, blank=True)

    def __str__(self):
        return f"{self.user} : {self.email_confirmed} : {self.user.email}"


@receiver(post_save, sender=User)
def create_user_profile(sender, instance, created, **kwargs):
    if created:
        Profile.objects.create(user=instance, bgStatsEnabled=True)
        instance.profile.save()


@receiver(post_save, sender=User)
def save_user_profile(sender, instance, **kwargs):
    instance.profile.save()


class changelog(models.Model):
    update = models.CharField(max_length=120)
    timestamp = models.CharField(max_length=30, blank=False, default=SR_getTimeNow, db_index=True)

    def __str__(self):
        return f"{self.timestamp}: {self.update}"


def validate_discord_webhook(url):
    if not SR_valid_webhook_url(DISCORD, url):
        raise ValidationError(gettext_lazy("Enter a Discord webhook URL."))


class GameWebhook(models.Model):
    """Discord channel that receives a game's in-game bug reports."""

    gameCode = models.CharField(max_length=3, choices=SR_GAMES_CODES_AND_NAMES_CHOICES, unique=True)
    url = models.URLField(validators=[validate_discord_webhook])

    def __str__(self):
        return self.gameCode


class Tournament(models.Model):
    id = models.AutoField(primary_key=True)  # Explicitly define the id field

    TOURNAMENT_CATEGORY_CHOICES = [
        ("Main", gettext_lazy("Main Tournament")),
        ("Mini", gettext_lazy("Mini Tournament")),
    ]

    tournamentCategory = models.CharField(
        max_length=4,
        choices=TOURNAMENT_CATEGORY_CHOICES,
        default="Main",
    )

    gameCode = models.CharField(
        max_length=3,
        choices=SR_GAMES_CODES_AND_NAMES_CHOICES,
        default="FCM",
    )

    tournamentName = models.CharField(max_length=200)
    tournamentDescription = models.CharField(max_length=120, blank=True)

    tournamentStatus = models.CharField(
        max_length=2,
        choices=SR_TOURNAMENT_STATUS_CHOICES,
        default="OP",
    )

    tournamentType = models.CharField(
        max_length=2,
        choices=SR_TOURNAMENT_TYPE_CHOICES,
        default="RR",
    )

    creator = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="tournament_creator_relName",
    )

    startingOptions = models.CharField(max_length=1024, blank=True, default="")
    startingMap = models.TextField(blank=True, default="")
    startingPlayers = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        related_name="startingPlayersRelName_Tournament",
        blank=True,
    )
    nextRoundPlayers = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        related_name="currentRoundPlayersRelName_Tournament",
        blank=True,
    )
    invitedPlayers = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        related_name="invitedPlayersRelName_Tournament",
        blank=True,
    )

    maxTournamentPlayers = models.PositiveSmallIntegerField(blank=False)
    maxGamePlayers = models.PositiveSmallIntegerField(blank=False)
    roundsBeforeKnockout = models.PositiveSmallIntegerField(blank=False, default=4)

    winnersData = models.TextField(blank=True)

    created = models.CharField(max_length=15, blank=False, default=SR_getTimeNow)
    tournamentProgressionData = models.TextField(blank=True)
    tournamentSideData = models.TextField(blank=True)
    tournamentPointsData = models.TextField(blank=True)

    chatData = models.TextField(blank=True)

    def __str__(self):
        return f"Tournament {self.id}: {self.tournamentName} : {self.tournamentType} : {self.tournamentStatus}"

    def isSignedUp(self, loggedInUser):
        return loggedInUser in self.startingPlayers.all()

    def isInvitedPlayer(self, loggedInUser):
        return loggedInUser in self.invitedPlayers.all()

    def get_tournamentType_display(self):
        return dict(SR_TOURNAMENT_TYPE_CHOICES)[self.tournamentType]

    def serialize(self, loggedInUser=None):
        # Used for Finished Games
        winnerHTML = SR_getTournamentWinnerHTML(self.tournamentStatus, self.winnersData)

        createdTS = str(self.created)
        startingOptionsHTML = "[None]"
        if self.gameCode == "FCM":
            startingOptionsHTML = SR_getFCMstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "HLC":
            startingOptionsHTML = SR_getHLCstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "BUS":
            startingOptionsHTML = SR_getBUSstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "AQY":
            startingOptionsHTML = SR_getAQYstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "IND":
            startingOptionsHTML = SR_getINDstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "RNB":
            startingOptionsHTML = SR_getRNBstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "CNS":
            startingOptionsHTML = SR_getCNSstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "WEB":
            startingOptionsHTML = SR_getWEBstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "HEX":
            startingOptionsHTML = SR_getHEXstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "BSL":
            startingOptionsHTML = SR_getBSLstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "EST":
            startingOptionsHTML = SR_getESTstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "ROW":
            startingOptionsHTML = SR_getROWstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "UND":
            startingOptionsHTML = SR_getUNDstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "KFW":
            startingOptionsHTML = SR_getKFWstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "TGZ":
            startingOptionsHTML = SR_getTGZstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "LBR":
            startingOptionsHTML = SR_getLBRstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])
        if self.gameCode == "NTR":
            startingOptionsHTML = SR_getNTRstartingOptionsHTML(json.loads(self.startingOptions) if self.startingOptions else [])

        if startingOptionsHTML == "":
            startingOptionsHTML = "[None]"

        signupCount = self.startingPlayers.count()
        gamesFinished = 0
        totalGames = 0
        if self.tournamentStatus == "IP" and self.tournamentProgressionData:
            TPDA = json.loads(self.tournamentProgressionData)
            for roundData in TPDA:
                for row in roundData:
                    if row[0] != "BYEPLAYERS":
                        totalGames += 1
                        if len(row[2]) >= 1:
                            gamesFinished += 1

        return {
            "Tournament_id": self.id,
            "tournamentName": self.tournamentName,
            "tournamentDescription": self.tournamentDescription,
            "tournamentType": self.get_tournamentType_display(),
            "tournamentCategory": self.tournamentCategory,
            "tournamentStatus": self.tournamentStatus,
            "maxTournamentPlayers": self.maxTournamentPlayers,
            "maxGamePlayers": self.maxGamePlayers,
            "startingOptionsHTML": startingOptionsHTML,
            "winnerHTML": winnerHTML,
            "createdTS": createdTS,
            "gameCode": self.gameCode,
            "tournamentID": self.id,
            "tournamentLink": f"/MainTournament/{self.id}/",
            "signupCount": signupCount,
            "gamesFinished": gamesFinished,
            "totalGames": totalGames,
        }


# Subclass of all game models, including the new, Game game model
class BaseGame(models.Model):
    """
    General base model for all game types.
    All game-specific models should inherit from this.
    """

    id = models.AutoField(primary_key=True)

    gameName = models.CharField(max_length=200, blank=True)
    gameDescription = models.CharField(max_length=120, blank=True)
    gameStatus = models.CharField(
        max_length=9,
        choices=SR_GAME_STATUS_CHOICES,
        default="AVAILABLE",
        db_index=True,
    )

    playerOrderSeed = models.PositiveSmallIntegerField(blank=False, default=0)

    # Set default as 2. Games with min 3 players explicity set the defult to 3 before creation
    maxPlayers = models.PositiveSmallIntegerField(blank=False, default=2, db_index=True)

    # I removed this these the models - I checked each record creation for each model,
    # and set it to 1 if a game starts at 1 instead of 0.
    # In any case, it is updated by the client on first save anyway, which happens as soon as you enter the game)
    # Set these explicity when creating a game, default to 0
    turn = models.PositiveSmallIntegerField(null=False, blank=False, default=0)
    phase = models.PositiveSmallIntegerField(null=False, blank=False, default=0)

    kickoutDuration = models.PositiveSmallIntegerField(null=False, blank=False, default=200)
    gamePace = models.PositiveSmallIntegerField(null=False, blank=False, default=30)

    chatData = models.TextField(blank=True)

    gameData = models.TextField(blank=True)
    # gameDataBLOB = models.BinaryField(null=True, blank=True)
    rewindData = models.TextField(blank=True)
    rewindTempData = models.TextField(blank=True)

    kickoutFlexiData = models.TextField(blank=True)

    # TGZ only PLUS holds RNB key to stop able to move pending sent multiple times
    autoMoves = models.CharField(max_length=30, blank=True, null=True, default=None)

    statsExcludedGame = models.BooleanField(blank=False, default=False)

    zoomLevels = models.CharField(max_length=30, blank=False, default=json.dumps([16, 16, 16, 16]))

    def __str__(self):
        return f"{self.id} {self.gameCode} {self.gameName or f'{self.gameCode} Game'}"

    # This has a few different lengths, but 15 should be plenty. It is just a unix timestamp
    # THESE MIGHT BE BETTER CONVERTED TO A DATE_TIME FIELD?!
    latestUpdate = models.CharField(max_length=15, blank=False, default=SR_getTimeNow, db_index=True)
    created = models.CharField(max_length=15, blank=False, default=SR_getTimeNow)

    # Change to JSON field?
    startingMap = models.TextField(blank=True, default="")

    # 1024 leaves room for all 27 random-module include/exclude codes plus the other options.
    # IN ANY CASE THIS SHOULD BE REMODELED INTO A JSONFIELD AS IT SHOULD ONLY CONTAIN A JSON DUMPED
    # ARRAY OF INTS / SUBARRS. (Except legacy FCM games perhaps).
    startingOptions = models.CharField(max_length=1024, blank=True)

    class Meta:
        abstract = True


class Game(BaseGame):
    # Add this line to help the linter (type checking only)
    # if typing.TYPE_CHECKING:
    #    players: RelatedManager["GamePlayer"]

    gameCode = models.CharField(
        max_length=3,
        choices=SR_GAMES_CODES_AND_NAMES_CHOICES,
        default="FCM",
        db_column="gameCode",
        db_index=True,
    )

    streakDays = models.PositiveIntegerField(default=0)
    streakBestDays = models.PositiveIntegerField(default=0)
    streakLastMoveDate = models.DateField(null=True, blank=True)

    original_id = models.PositiveIntegerField(null=True, blank=True)

    models.constraints.UniqueConstraint(fields=["gameCode", "original_id"], name="unique_game_code_and_original_id")

    creator = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="created_games",
        default=config("ADMIN_DB_KEY", default=1, cast=int),
    )
    host = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="hosted_games",
        default=config("ADMIN_DB_KEY", default=1, cast=int),
    )

    invitedPlayers = models.ManyToManyField(settings.AUTH_USER_MODEL, related_name="invited_games", blank=True)

    relatedMainTournament = models.ForeignKey(
        "Tournament",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="maintournamentGEN_relName",
    )

    relatedMiniTournament = models.ForeignKey(
        "Tournament",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="minitournamentGEN_relName",
    )

    currentPlayersInTurnOrder = models.CharField(max_length=150, blank=True, null=True, default=None)

    # CURRENTLY RnB ONLY
    serverCurrentPlayerNamesInTurnOrder = models.JSONField(default=list, blank=True, null=True)

    # RnB transaction recovery: set when server processes a stack move, cleared on final save
    transactionID = models.CharField(max_length=64, blank=True, default="")

    # TODO, only used in AQY. Remove from the Game model at some point.
    playerTradeData = models.TextField(blank=True)

    # FCM-specific fields
    FCMnotificationSuppression = models.CharField(max_length=30, blank=False, default="000000")

    # Per-game hidden/server state (KFW bag contents, future games' hidden decks).
    serverData = models.TextField(blank=True, default="")

    tournamentGame = models.BooleanField(blank=False, default=False)
    externalTournamentGame = models.BooleanField(blank=False, default=False)

    if TYPE_CHECKING:
        players: RelatedManager[GamePlayer]

    PRESENTER_MAP = {
        "CNS": CNSpresenter,
        "WEB": WEBpresenter,
        "HEX": HEXpresenter,
        "BSL": BSLpresenter,
        "EST": ESTpresenter,
        "AQY": AQYpresenter,
        "TGZ": TGZpresenter,
        "IND": INDpresenter,
        "BUS": BUSpresenter,
        "FCM": FCMpresenter,
        "RNB": RNBpresenter,
        "URR": URRpresenter,
        "DDL": DDLpresenter,
        "ROW": ROWpresenter,
        "UND": UNDpresenter,
        "HLC": HLCpresenter,
        "KFW": KFWpresenter,
        "LBR": LBRpresenter,
        "PPF": PPFpresenter,
        "JCS": JCSpresenter,
        "TGT": TGTpresenter,
        "NTR": NTRpresenter,
    }

    def presenter(self) -> GamePresenter:
        cls = self.PRESENTER_MAP.get(self.gameCode)
        if not cls:
            print("Unknown game code: " + self.gameCode)
            return CNSpresenter(self)
        return cls(self)

    # This was causing a break not having this?
    def getGameCode(self):
        return self.gameCode

    ############### THESE NEED TO BE HERE FORE NOW TO STOP THINGS BREAKING
    # def currentTurnString(self):
    #    return SR_currentTurnString(self.gameCode, self.turn, self.phase)


class GamePlayer(models.Model):
    game = models.ForeignKey(Game, related_name="players", on_delete=models.deletion.CASCADE)
    player = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.deletion.SET_NULL,
        null=True,
        related_name="games",
    )

    notes = models.TextField(blank=True, validators=[MaxLengthValidator(5000)])
    has_notes_notification = models.BooleanField(default=False)
    winner = models.BooleanField(default=False)

    is_missing = models.BooleanField(default=False)
    is_kicked = models.BooleanField(default=False)
    # Seat is played by the AI worker instead of its player (LBR). The player
    # keeps the seat for display and history and becomes a spectator.
    is_ai = models.BooleanField(default=False)

    is_current = models.BooleanField(default=False)
    has_chat_notification = models.BooleanField(default=False)
    is_pending_finish = models.BooleanField(default=False)

    # Team number for RNB team games (two players per team). Null in every other game.
    # Plain SmallIntegerField: a positive-only field adds a MySQL CHECK constraint that can collide with existing ones.
    teamNumber = models.SmallIntegerField(null=True, blank=True, default=None)

    seat_order = models.PositiveSmallIntegerField(null=True, blank=True)

    # Position in the current turn-order queue (1..N), or null when the player is
    # not in that queue. Kept on GamePlayer so renames do not touch turn order.
    remainingTurnOrder = models.PositiveSmallIntegerField(null=True, blank=True, default=None)

    moveDataJSON = models.JSONField(default=list, null=True, blank=True)

    # Per-seat hidden information. Opaque to the server: the game's client owns
    # the format, and only this seat (or a training/admin viewer) receives it.
    hiddenData = models.JSONField(default=None, null=True, blank=True)

    # Per-player votes: {topic: choice}. A kickout choice is
    # [target GamePlayer id, vote_time_ms]. Cleared when the game ends.
    votesJSON = models.JSONField(default=dict, null=True, blank=True)

    # Seconds of the 24h Flexi-Time bank this player has used. Replaces the
    # username-keyed Game.kickoutFlexiData ledger for live games.
    flexiSecondsUsed = models.PositiveIntegerField(default=0)

    # Simple per-player current-move scratch. AQY and HLC use these directly;
    # structured per-game state belongs in moveDataJSON instead.
    currentMoveTime = models.CharField(max_length=15, blank=True)
    currentMoveData = models.TextField(blank=True)

    availabilityAnchor = models.BigIntegerField(null=True, blank=True, default=None)
    lastNudgedAt = models.DateTimeField(null=True, blank=True)
    lastNudgedBy = models.CharField(max_length=150, blank=True, default="")

    class Meta:
        ordering = ["seat_order"]
        constraints = [models.UniqueConstraint(fields=["game", "player"], name="unique_game_player")]


class BugReport(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    game_code = models.CharField(max_length=3)
    game_id = models.PositiveBigIntegerField()
    stage = models.CharField(max_length=10)
    kind = models.CharField(max_length=10)
    title = models.CharField(max_length=150)
    description = models.TextField()
    post_to_game_discord = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    github_url = models.URLField(blank=True)
    email_sent = models.BooleanField(default=False)
    discord_sent = models.BooleanField(default=False)
    game_discord_sent = models.BooleanField(default=False)
    # Game facts (and beta game data) published in the GitHub issue.
    public_details = models.TextField(blank=True, default="")
    # Full private diagnostics, for site admins only.
    snapshot = models.TextField(blank=True, default="")

    def __str__(self):
        return self.title


class BugReportCounter(models.Model):
    """Last issue number used per game; kept apart so deleting a report never frees its number."""

    game_code = models.CharField(max_length=3, primary_key=True)
    last_number = models.PositiveIntegerField(default=0)


class BugReportImage(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    report = models.ForeignKey(BugReport, on_delete=models.CASCADE, related_name="images")
    data = models.BinaryField()


class DirectMessage(models.Model):
    """Private message between two players; the site sweeper deletes old ones."""

    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="sent_messages")
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="received_messages")
    body = models.TextField(max_length=2000)
    sent_at = models.DateTimeField(auto_now_add=True)
    is_read = models.BooleanField(default=False)

    class Meta:
        # The lobby counts unread messages on every load and poll.
        indexes = [models.Index(fields=["recipient", "is_read"], name="dm_unread_idx")]
