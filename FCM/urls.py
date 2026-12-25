from django.shortcuts import get_object_or_404, redirect
from django.urls import path
from django.views.generic import RedirectView

from Lobby.models import Game

from . import cap3, views

app_name = "FCM"


def redirect_old_url(request, original_id):
    """Redirect old FCM_Game URLs to Game URLs"""
    try:
        game = Game.objects.get(gameCode="FCM", original_id=original_id)
        return redirect("FCM:showFCMgame", game_id=game.id)
    except Game.DoesNotExist:
        # If not found by original_id, try by direct id (might already be a new game)
        game = get_object_or_404(Game, id=original_id, gameCode="FCM")
        return redirect("FCM:showFCMgame", game_id=game.id)


urlpatterns = [
    path("", views.index, name="index"),
    path("help/", views.FCMhelp, name="FCMhelp"),
    path("rulingsHelp/", views.FCMrulingsHelp, name="FCMrulingsHelp"),
    path("tutorial/", views.tutorial, name="tutorial"),
    path("chinaHelp/", views.FCMchinaHelp, name="FCMchinaHelp"),
    path("coffeeHelp/", views.coffeeHelp, name="coffeeHelp"),
    path(
        "fanExpansionsHelp/",
        views.fanExpansionsHelp,
        name="fanExpansionsHelp",
    ),
    path("gameAdmin/", views.gameAdmin, name="gameAdmin"),
    path("<int:game_id>/show/", views.showFCMgame, name="showFCMgame"),

    # --- TEMPORARY: old raw-JS game URLs. The raw-JS client is gone, but
    # bookmarks and old emails still point at /show2/. Safe to delete this
    # block (and its test in tests/test_fcm_show_route.py) after a month or
    # two - nothing in the site generates these URLs any more.
    path(
        "<int:game_id>/show2/",
        RedirectView.as_view(pattern_name="FCM:showFCMgame", permanent=False),
    ),
    # --- end TEMPORARY -----------------------------------------------------

    path(
        "<int:game_id>/spoilerFree/",
        views.showFCMgame,
        {"spoilerFree": True},
        name="showFCMgameSpoilerFree",
    ),
    path(
        "<int:game_id>/replay/<int:replayStep>/",
        views.showFCMgame,
        {"spoilerFree": True},
        name="showFCMreplayStep",
    ),
    path("<int:original_id>/", redirect_old_url, name="redirect_old_url"),
    path("FCMstats/", views.FCMstats, name="FCMstats"),
    path("FCMstatGames/", views.FCMstatGames, name="FCMstatGames"),
    # API Routes
    path("createFCMgame/", views.createFCMgame, name="createFCMgame"),
    path("createFCMspinoff/", views.createFCMspinoff, name="createFCMspinoff"),
    path("<int:game_id>/cap3/", cap3.cap3_turn, name="cap3_turn"),
    path("processTurn/", views.processTurn, name="processTurn"),
    path("bugEntry/", views.bugEntry, name="bugEntry"),
    path("notes/", views.notes, name="notes"),
    path("<int:game_id>/checkNewData/", views.checkNewData, name="checkNewData"),
    path("changeAssistance/", views.changeAssistance, name="changeAssistance"),
    path(
        "gameAdminGetMoveData/", views.gameAdminGetMoveData, name="gameAdminGetMoveData"
    ),
    path("data/<int:dataType>/", views.FCMdata, name="FCMdata"),
    path("sendChatMessage/", views.sendChatMessage, name="sendChatMessage"),
    path("castVote/", views.castVote, name="castVoteCNS"),
    path("nudgeTourneyAdmins/", views.nudgeTourneyAdmins, name="nudgeTourneyAdmins"),
]
