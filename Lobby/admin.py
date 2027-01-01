from django import forms
from django.conf import settings
from django.contrib import admin
from django.contrib.auth.models import Group
from django.db import models
from django.urls import reverse
from django.utils.html import format_html, format_html_join
from django.utils.safestring import mark_safe

from .modelProxies import (
    AQYgame,
    AQYMainTournament,
    AQYMiniTournament,
    BUSgame,
    BUSMainTournament,
    BUSMiniTournament,
    BSLgame,
    BSLMainTournament,
    BSLMiniTournament,
    CNSgame,
    CNSMainTournament,
    CNSMiniTournament,
    DDLgame,
    ESTgame,
    ESTMainTournament,
    ESTMiniTournament,
    FCMgame,
    FCMMainTournament,
    FCMMiniTournament,
    HEXgame,
    HEXMainTournament,
    HEXMiniTournament,
    HLCgame,
    HLCMainTournament,
    HLCMiniTournament,
    INDgame,
    INDMainTournament,
    INDMiniTournament,
    KFWgame,
    KFWMainTournament,
    KFWMiniTournament,
    LBRgame,
    LBRMiniTournament,
    PPFgame,
    JCSgame,
    NoCurrentPlayerGame,
    NTRgame,
    NTRMiniTournament,
    RNBgame,
    RNBMainTournament,
    RNBMiniTournament,
    ROWgame,
    ROWMiniTournament,
    UNDgame,
    TGZgame,
    TGZMainTournament,
    TGZMiniTournament,
    URRgame,
    URRMiniTournament,
    WEBgame,
    WEBMainTournament,
    WEBMiniTournament,
)

# Register your models here.
from .models import (
    BugReport,
    Game,
    GamePlayer,
    GameWebhook,
    Profile,
    Tournament,
    User,
    changelog,
)

admin.site.unregister(Group)


@admin.register(User)
class UserAdmin(admin.ModelAdmin):
    search_fields = ("email", "username")


@admin.register(Profile)
class ProfileAdmin(admin.ModelAdmin):
    search_fields = ["user__username", "email_confirmed"]
    list_display = ("user", "email_confirmed", "is_site_admin", "is_game_admin", "availabilityMoveCounts", "availabilityTurnCounts")
    list_filter = ("is_site_admin", "is_game_admin")
    autocomplete_fields = ("user", "blacklistedPlayers")


@admin.register(Tournament)
class TournamentAdmin(admin.ModelAdmin):
    save_on_top = True
    save_as = True
    # Autocomplete instead of filter_horizontal: the user table is large and
    # filter_horizontal renders every user as an <option> on every tournament page.
    autocomplete_fields = ("creator", "startingPlayers", "nextRoundPlayers", "invitedPlayers")
    search_fields = ["tournamentName"]
    list_filter = ("tournamentCategory", "gameCode", "tournamentStatus")

    def get_readonly_fields(self, request, obj=None):
        fields = list(super().get_readonly_fields(request, obj))
        if obj and obj.tournamentCategory == "Main":
            fields.extend(["tournamentName", "tournament_name_note"])
        return fields

    @admin.display(description="")
    def tournament_name_note(self, obj):
        return mark_safe(
            '<div style="color:#666; font-size:0.9em;">'
            "Name structure is critical: must match the auto-scheduler format "
            '(e.g., "June 26 TGZ Tournament") for pending/opening to work.'
            "</div>"
        )

    def get_fields(self, request, obj=None):
        fields = list(super().get_fields(request, obj))
        if obj and obj.tournamentCategory == "Main":
            fields = [f for f in fields if f not in ("tournamentName", "tournament_name_note")]
            return ("tournamentName", "tournament_name_note") + tuple(fields)
        # For non-Main, just move tournamentName to the top
        fields = [f for f in fields if f != "tournamentName"]
        return ("tournamentName",) + tuple(fields)

    def formfield_for_dbfield(self, db_field, request, **kwargs):
        formfield = super().formfield_for_dbfield(db_field, request, **kwargs)
        return formfield


class GamePlayerInline(admin.TabularInline):
    model = GamePlayer
    extra = 0
    can_delete = False
    # fields = ("player", "player_number", "status", "edit_link")
    # readonly_fields = ("edit_link",)
    show_change_link = True
    fields = (
        "player",
        "seat_order",
        "remainingTurnOrder",
        "winner",
        "is_current",
        "is_missing",
        "is_kicked",
        "moveDataJSON",
        "currentMoveTime",
        "currentMoveData",
        "votesJSON",
        "flexiSecondsUsed",
    )
    autocomplete_fields = ["player"]

    formfield_overrides = {
        models.JSONField: {"widget": forms.Textarea(attrs={"rows": 3, "cols": 40})},
    }

    # @admin.display(description="Edit")
    # def edit_link(self, obj):
    #    if obj.id:
    #        url = reverse("admin:Lobby_gameplayer_change", args=[obj.id])
    #        return format_html('<a href="{}">📝 Edit Player</a>', url)
    #    return "-"


@admin.register(Game)
class GameAdmin(admin.ModelAdmin):
    save_on_top = True
    save_as = True
    list_per_page = 100
    ordering = ("-id",)

    # 1. Performance: Use native autocomplete for all User relations
    autocomplete_fields = [
        "creator",
        "host",
        # "winner",
        # "allPlayers",
        # "missingPlayers",
        # "kickedPlayers",
        "invitedPlayers",
        # "playersWithChatNotification",
        "relatedMainTournament",
        "relatedMiniTournament",
    ]

    inlines = [GamePlayerInline]  # Add this line

    def save_formset(self, request, form, formset, change):
        # Force save ALL GamePlayer instances, not just changed ones
        if formset.model == GamePlayer:
            formset.save()  # Sets up new_objects/changed_objects/deleted_objects metadata
            for inline_form in formset.forms:
                if inline_form.instance.pk:
                    inline_form.instance.save()
        else:
            super().save_formset(request, form, formset, change)

    # Map your Textareas here without needing a separate Form class
    def formfield_for_dbfield(self, db_field, request, **kwargs):
        formfield = super().formfield_for_dbfield(db_field, request, **kwargs)

        # Check if formfield is not None and if it's one of your target fields
        if formfield and db_field.name in [
            "chatData",
            "gameData",
            "rewindData",
            "rewindTempData",
            "kickoutFlexiData",
            # "player0notes",
            # "player1notes",
            # "player2notes",
            # "player3notes",
        ]:
            formfield.widget = forms.Textarea(attrs={"rows": 4, "cols": 50})

        return formfield

    # FIX 2: Speed up pagination by disabling the "total count" if the table is huge
    show_full_result_count = False

    def get_queryset(self, request):
        # 1. Essential joins for EVERY view
        qs = (
            super()
            .get_queryset(request)
            .select_related(
                "creator",
                "host",
                # "winner",
                "relatedMainTournament",
                "relatedMiniTournament",
            )
            .prefetch_related("players__player")
        )

        # 2. Conditional Deferral
        # If we are in the "Changelist" (the table view), defer heavy blobs.
        # This prevents the 16ms disk-read penalty when you just want to see the list.
        if request.resolver_match and request.resolver_match.view_name.endswith(
            "changelist"
        ):
            return qs.defer(
                "chatData",
                "gameData",
                "rewindData",
                "rewindTempData",
                "kickoutFlexiData",
                # "player0notes",
                # "player1notes",
                # "player2notes",
                # "player3notes",
            )

        # In the "Change" view (editing one record), we do NOT defer.
        # This prevents the "5 similar queries" because the form finds the data already loaded.
        return qs

    # Nice column headers
    @admin.display(description="Players")
    def player_list(self, obj):
        # Use the queryset's prefetch cache ("players__player"); select_related()
        # here would clone the cached queryset and re-query once per game.
        players = obj.players.all()

        links = []
        for p in players:
            if p.player:
                # 2. Generate the URL for the GamePlayer change page
                # Pattern: admin:<app>_<model>_change
                url = reverse("admin:Lobby_gameplayer_change", args=[p.id])

                # 3. Create the HTML anchor tag
                links.append(format_html('<a href="{}">{}</a>', url, p.player.username))

        # 4. Join with commas and return as safe HTML
        if not links:
            return "No players"
        return format_html(", ".join(["{}"] * len(links)), *links)

    @admin.display(
        description="Game (Click to view)", ordering="gameName"
    )  # "Game" will be the column header
    def game_link(self, obj):
        gameCode = obj.gameCode
        # Use the actual gameName field (or fallback to ID)
        full_name = obj.presenter().getGameName()

        # Truncate to 10 chars + ellipsis if needed
        short_name = full_name if len(full_name) <= 20 else full_name[:20] + "…"

        # Build the correct URL
        site_url = (
            "http://localhost:8000"
            if settings.DEBUG
            else "https://www.onlineboardgamers.com"
        )

        # Make the shortened name the clickable text
        return format_html(
            '<a href="{}/{}/{}/show/" target="_blank" title="{}">{}</a>',
            site_url,
            gameCode,
            obj.id,
            full_name,
            short_name,
        )

    @admin.display(description="Name")
    def game_name(self, obj):
        # assuming you have a field or property called gameName
        # if you have a method getGameName already, just rename it:
        presenter = obj.presenter()
        return presenter.getGameName()

    # @admin.display(description='Status')
    # def status(self, obj):
    #    return obj.get_gameStatus_display() if hasattr(obj.gameStatus, 'choices') else obj.gameStatus

    # @admin.display(description='Players')
    # def max_players(self, obj):
    #    return obj.maxPlayers

    # @admin.display(description='Creator')
    # def creator_name(self, obj):
    #    return obj.creator.username if obj.creator else "-"

    @admin.display(description="Tournament")
    def tournament_display(self, obj):
        if obj.relatedMainTournament:
            return getattr(
                obj.relatedMainTournament,
                "tournamentName",
                str(obj.relatedMainTournament),
            )
        if obj.relatedMiniTournament:
            return f"Mini: {getattr(obj.relatedMiniTournament, 'tournamentName', 'Unknown')}"
        return "-"

    list_display = (
        "id",
        "gameCode",
        "game_link",
        "gameStatus",
        "player_list",
        "creator",
        "host",
        "maxPlayers",
        "created",
        "tournament_display",
    )

    list_filter = (
        "gameStatus",
        "maxPlayers",
        "relatedMainTournament",
        "relatedMiniTournament",
    )

    # search_fields = ("gameName", "creator__username")
    search_fields = ("gameName", "gameDescription", "gameCode", "id")

    # 4. Fieldsets for a cleaner UI
    fieldsets = (
        (
            None,
            {
                "fields": (
                    "gameCode",
                    "gameName",
                    "gameDescription",
                    "gameStatus",
                    # "currentPlayers",
                    "maxPlayers",
                    "original_id",
                )
            },
        ),
        (
            "Main Game Details",
            {
                "fields": (
                    "latestUpdate",
                    "startingOptions",
                    "startingMap",
                    "playerOrderSeed",
                )
            },
        ),
        (
            "Other Game Details",
            {
                "classes": ("collapse",),
                "fields": (
                    "turn",
                    "phase",
                    "created",
                    "kickoutDuration",
                    "gamePace",
                    "zoomLevels",
                    "statsExcludedGame",
                ),
            },
        ),
        (
            "UNIQUE Game Details",
            {
                "classes": ("collapse",),
                "fields": (
                    "serverCurrentPlayerNamesInTurnOrder",
                    "currentPlayersInTurnOrder",
                    "autoMoves",
                ),
            },
        ),
        (
            "Player Management",
            {
                "classes": ("collapse",),
                "fields": (
                    "creator",
                    "host",
                    # "winner",
                    # "allPlayers",
                    # "missingPlayers",
                    # "kickedPlayers",
                    "invitedPlayers",
                    # "playersWithChatNotification",
                ),
            },
        ),
        (
            "Game Data",
            {
                "classes": ("collapse",),
                "fields": (
                    "gameData",
                    # "gameDataBLOB",
                    "rewindData",
                    "rewindTempData",
                    "chatData",
                    "kickoutFlexiData",
                ),
            },
        ),
        (
            "Player Notes",
            {
                "classes": ("collapse",),
                "fields": (
                    # "player0notes",
                    # "player1notes",
                    # "player2notes",
                    # "player3notes",
                ),
            },
        ),
        (
            "Linked Tournament",
            {
                "classes": ("collapse",),
                "fields": ("relatedMainTournament", "relatedMiniTournament"),
            },
        ),
    )


@admin.register(NoCurrentPlayerGame)
class NoCurrentPlayerGameAdmin(GameAdmin):
    """ACTIVE games with no current seat - normally a stuck game."""


@admin.register(GamePlayer)
class GamePlayerAdmin(admin.ModelAdmin):
    list_display = (
        "id",
        "game",
        "player",
        "seat_order",
        "remainingTurnOrder",
        "winner",
        "is_current",
        "is_missing",
        "is_kicked",
    )
    list_filter = ("winner", "is_current", "is_missing", "is_kicked")
    search_fields = ("player__username", "game__gameName")
    autocomplete_fields = ("game", "player")
    # player is nullable, so Django's automatic select_related() would skip it.
    list_select_related = ("game", "player")
    ordering = ("-id",)


admin.site.register(changelog)


@admin.register(GameWebhook)
class GameWebhookAdmin(admin.ModelAdmin):
    list_display = ("gameCode", "url")


@admin.register(BugReport)
class BugReportAdmin(admin.ModelAdmin):
    list_display = ("title", "game_code", "game_id", "kind", "reporter", "created_at", "github_url")
    list_filter = ("game_code", "kind")
    fields = ("title", "description", "reporter", "game_code", "game_id", "stage", "kind", "created_at", "github_url", "snapshot_link", "screenshots")
    readonly_fields = fields

    def get_queryset(self, request):
        return super().get_queryset(request).defer("snapshot", "public_details")

    def has_add_permission(self, request):
        return False

    @admin.display(description="Snapshot")
    def snapshot_link(self, obj):
        return format_html('<a href="{}">Open</a>', reverse("bugReportSnapshot", args=[obj.pk]))

    @admin.display(description="Screenshots")
    def screenshots(self, obj):
        return format_html_join(" ", '<a href="{0}"><img src="{0}" height="150"></a>', (
            (reverse("bugReportImage", args=[pk]),) for pk in obj.images.values_list("pk", flat=True)
        ))

################### Register game objects to specific app


# CNS
@admin.register(CNSgame)
class CNSgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="CNS")

    class Meta:
        app_label = "CNS"


@admin.register(WEBgame)
class WEBgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="WEB")

    class Meta:
        app_label = "WEB"


@admin.register(TGZgame)
class TGZgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="TGZ")

    class Meta:
        app_label = "TGZ"


################### END Register game objects to specific app
@admin.register(AQYgame)
class AQYgameAdmin(GameAdmin):
    # Copy parent fieldsets and convert to list to allow modification
    # new_fieldsets = list(GameAdmin.fieldsets)
    #
    ## Define your specific section
    # player_moves_section = (
    #    "Player Moves",
    #    {
    #        "classes": ("collapse",),
    #        "fields": (
    #            ("player0currentMoveTime", "player0currentMoveData"),
    #            ("player1currentMoveTime", "player1currentMoveData"),
    #            ("player2currentMoveTime", "player2currentMoveData"),
    #            ("player3currentMoveTime", "player3currentMoveData"),
    #        ),
    #    },
    # )
    #
    ## Insert it at index 2 (after 'Main Game Details')
    # new_fieldsets.insert(2, player_moves_section) # type: ignore
    # fieldsets = tuple(new_fieldsets)

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="AQY")

    class Meta:
        app_label = "AQY"


@admin.register(INDgame)
class INDgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="IND")

    class Meta:
        app_label = "IND"


@admin.register(BUSgame)
class BUSgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BUS")

    class Meta:
        app_label = "BUS"


@admin.register(FCMgame)
class FCMgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="FCM")

    class Meta:
        app_label = "FCM"


@admin.register(RNBgame)
class RNBgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="RNB")

    class Meta:
        app_label = "RNB"


@admin.register(URRgame)
class URRgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="URR")

    class Meta:
        app_label = "URR"


@admin.register(DDLgame)
class DDLgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="DDL")

    class Meta:
        app_label = "DDL"


@admin.register(ROWgame)
class ROWgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="ROW")

    class Meta:
        app_label = "ROW"


@admin.register(UNDgame)
class UNDgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="UND")

    class Meta:
        app_label = "UND"


@admin.register(HLCgame)
class HLCgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HLC")

    class Meta:
        app_label = "HLC"


@admin.register(KFWgame)
class KFWgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="KFW")

    class Meta:
        app_label = "KFW"


@admin.register(LBRgame)
class LBRgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="LBR")

    class Meta:
        app_label = "LBR"


@admin.register(PPFgame)
class PPFgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="PPF")

    class Meta:
        app_label = "PPF"


@admin.register(JCSgame)
class JCSgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="JCS")

    class Meta:
        app_label = "JCS"


@admin.register(NTRgame)
class NTRgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="NTR")

    class Meta:
        app_label = "NTR"


################### END Register game objects to specific app


################### Register Tournament objects to specific app


@admin.register(FCMMiniTournament)
class FCMMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="FCM", tournamentCategory="Mini")

    class Meta:
        app_label = "FCM"


@admin.register(TGZMiniTournament)
class TGZMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="TGZ", tournamentCategory="Mini")

    class Meta:
        app_label = "TGZ"


@admin.register(FCMMainTournament)
class FCMMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="FCM", tournamentCategory="Main")

    class Meta:
        app_label = "FCM"


@admin.register(TGZMainTournament)
class TGZMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="TGZ", tournamentCategory="Main")

    class Meta:
        app_label = "TGZ"


@admin.register(HLCMiniTournament)
class HLCMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HLC", tournamentCategory="Mini")

    class Meta:
        app_label = "HLC"


@admin.register(HLCMainTournament)
class HLCMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HLC", tournamentCategory="Main")

    class Meta:
        app_label = "HLC"


@admin.register(BUSMiniTournament)
class BUSMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BUS", tournamentCategory="Mini")

    class Meta:
        app_label = "BUS"


@admin.register(BUSMainTournament)
class BUSMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BUS", tournamentCategory="Main")

    class Meta:
        app_label = "BUS"


@admin.register(AQYMiniTournament)
class AQYMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="AQY", tournamentCategory="Mini")

    class Meta:
        app_label = "AQY"


@admin.register(AQYMainTournament)
class AQYMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="AQY", tournamentCategory="Main")

    class Meta:
        app_label = "AQY"


@admin.register(INDMiniTournament)
class INDMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="IND", tournamentCategory="Mini")

    class Meta:
        app_label = "IND"


@admin.register(INDMainTournament)
class INDMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="IND", tournamentCategory="Main")

    class Meta:
        app_label = "IND"


@admin.register(RNBMiniTournament)
class RNBMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="RNB", tournamentCategory="Mini")

    class Meta:
        app_label = "RNB"


@admin.register(RNBMainTournament)
class RNBMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="RNB", tournamentCategory="Main")

    class Meta:
        app_label = "RNB"


@admin.register(CNSMiniTournament)
class CNSMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="CNS", tournamentCategory="Mini")

    class Meta:
        app_label = "CNS"


@admin.register(CNSMainTournament)
class CNSMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="CNS", tournamentCategory="Main")

    class Meta:
        app_label = "CNS"


@admin.register(WEBMiniTournament)
class WEBMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="WEB", tournamentCategory="Mini")

    class Meta:
        app_label = "WEB"


@admin.register(WEBMainTournament)
class WEBMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="WEB", tournamentCategory="Main")

    class Meta:
        app_label = "WEB"


@admin.register(KFWMiniTournament)
class KFWMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="KFW", tournamentCategory="Mini")

    class Meta:
        app_label = "KFW"


@admin.register(KFWMainTournament)
class KFWMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="KFW", tournamentCategory="Main")

    class Meta:
        app_label = "KFW"


@admin.register(NTRMiniTournament)
class NTRMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="NTR", tournamentCategory="Mini")

    class Meta:
        app_label = "NTR"


@admin.register(URRMiniTournament)
class URRMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="URR", tournamentCategory="Mini")

    class Meta:
        app_label = "URR"


@admin.register(ROWMiniTournament)
class ROWMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="ROW", tournamentCategory="Mini")

    class Meta:
        app_label = "ROW"


@admin.register(LBRMiniTournament)
class LBRMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="LBR", tournamentCategory="Mini")

    class Meta:
        app_label = "LBR"


@admin.register(HEXMiniTournament)
class HEXMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HEX", tournamentCategory="Mini")

    class Meta:
        app_label = "HEX"


@admin.register(HEXMainTournament)
class HEXMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HEX", tournamentCategory="Main")

    class Meta:
        app_label = "HEX"


@admin.register(BSLMiniTournament)
class BSLMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BSL", tournamentCategory="Mini")

    class Meta:
        app_label = "BSL"


@admin.register(BSLMainTournament)
class BSLMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BSL", tournamentCategory="Main")

    class Meta:
        app_label = "BSL"


@admin.register(ESTMiniTournament)
class ESTMiniTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="EST", tournamentCategory="Mini")

    class Meta:
        app_label = "EST"


@admin.register(ESTMainTournament)
class ESTMainTournamentAdmin(TournamentAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="EST", tournamentCategory="Main")

    class Meta:
        app_label = "EST"


@admin.register(HEXgame)
class HEXgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HEX")

    class Meta:
        app_label = "HEX"


@admin.register(BSLgame)
class BSLgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BSL")

    class Meta:
        app_label = "BSL"


@admin.register(ESTgame)
class ESTgameAdmin(GameAdmin):
    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="EST")

    class Meta:
        app_label = "EST"


################### END Register Tournament objects to specific app
