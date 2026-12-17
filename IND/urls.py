from django.shortcuts import get_object_or_404, redirect
from django.urls import path

from . import views

app_name = "IND"


def redirect_old_url(request, original_id):
    """Redirect old IND game URLs to new Game format"""
    from Lobby.models import Game

    game = Game.objects.filter(gameCode="IND", original_id=original_id).first()
    if game is None:
        # If not found by original_id, try by direct id (might already be a new game)
        game = get_object_or_404(Game, id=original_id, gameCode="IND")
    return redirect("IND:showINDgame", game_id=game.id)


urlpatterns = [
    path("", views.index, name="index"),
    path("IND/", views.showINDgameOLD, name="showINDgameOLD"),
    # New Game URL format (game_id is the Game Game.id)
    path("<int:game_id>/show/", views.showINDgame, name="showINDgame"),
    path("<int:game_id>/history/", views.showINDhistory, name="showINDhistory"),
    path(
        "<int:game_id>/replay/<int:replayStep>/",
        views.showINDgame,
        {"spoilerFree": True},
        name="showINDreplayStep",
    ),
    # Legacy replay URL kept working.
    path(
        "<int:game_id>/show/replay/<int:replayStep>/",
        views.showINDgame,
        {"spoilerFree": True},
        name="showINDreplayStepLegacy",
    ),
    # Old URL format redirect (original_id is the old IND model _Game.id)
    path("<int:original_id>/", redirect_old_url, name="redirect_old_url"),
    path("help/", views.INDhelp, name="INDhelp"),
    path("INDstats/", views.INDstats, name="INDstats"),
    path("INDstatGames/", views.INDstatGames, name="INDstatGames"),
    ## API routes
    path("createINDgame/", views.createINDgame, name="createINDgame"),
    path("bugEntry/", views.bugEntry, name="bugEntry"),
    path("sendChatMessage/", views.sendChatMessage, name="sendChatMessage"),
    path("saveNotes/", views.saveNotes, name="saveNotes"),
    path("processINDturn/", views.processINDturn, name="processINDturn"),
    path("forkINDgame/", views.forkINDgame, name="forkINDgame"),
    path("data/<int:dataType>/", views.INDdata, name="INDdata"),
    path("saveZoom/", views.saveZoom, name="saveZoom"),
    path("castVote/", views.castVote, name="castVoteCNS"),
    path("createINDspinoff/", views.createINDspinoff, name="createINDspinoff"),
]
