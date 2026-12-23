from django.urls import path

from . import views

app_name = "PPF"

urlpatterns = [
    path("", views.index, name="index"),
    path("help/", views.helpPPF, name="PPFhelp"),
    path("<int:game_id>/show/", views.showPPFgame, name="showPPFgame"),
    path(
        "<int:game_id>/replay/<int:replayStep>/",
        views.showPPFgame,
        {"spoilerFree": True},
        name="showPPFreplayStep",
    ),
    path("createPPFgame/", views.createPPFgame, name="createPPFgame"),
    path("bugEntry/", views.bugEntry, name="bugEntry"),
    path("sendChatMessage/", views.sendChatMessage, name="sendChatMessage"),
    path("saveNotesPPF/", views.saveNotesPPF, name="saveNotesPPF"),
    path("processPPFturn/", views.processPPFturn, name="processPPFturn"),
    path("replay/", views.PPFreplayData, name="PPFreplayData"),
    path("data/<int:dataType>/", views.PPFdata, name="PPFdata"),
    path("saveZoomPPF/", views.saveZoomPPF, name="saveZoomPPF"),
    path("castVote/", views.castVote, name="castVotePPF"),
]
