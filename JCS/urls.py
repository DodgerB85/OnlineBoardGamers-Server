from django.urls import path

from . import views

app_name = "JCS"

urlpatterns = [
    path("", views.index, name="index"),
    path("help/", views.helpJCS, name="JCShelp"),
    path("<int:game_id>/show/", views.showJCSgame, name="showJCSgame"),
    path(
        "<int:game_id>/replay/<int:replayStep>/",
        views.showJCSgame,
        {"spoilerFree": True},
        name="showJCSreplayStep",
    ),
    path("createJCSgame/", views.createJCSgame, name="createJCSgame"),
    path("bugEntry/", views.bugEntry, name="bugEntry"),
    path("sendChatMessage/", views.sendChatMessage, name="sendChatMessage"),
    path("saveNotesJCS/", views.saveNotesJCS, name="saveNotesJCS"),
    path("processJCSturn/", views.processJCSturn, name="processJCSturn"),
    path("replay/", views.JCSreplayData, name="JCSreplayData"),
    path("data/<int:dataType>/", views.JCSdata, name="JCSdata"),
    path("saveZoomJCS/", views.saveZoomJCS, name="saveZoomJCS"),
    path("castVote/", views.castVote, name="castVoteJCS"),
]
