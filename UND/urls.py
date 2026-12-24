from django.urls import path

from . import views

app_name = "UND"

urlpatterns = [
    path("", views.index, name="index"),
    path("<int:game_id>/show/", views.showUNDgame, name="showUNDgame"),
    path("<int:game_id>/replay/<int:replayStep>/", views.showUNDgame, {"spoilerFree": True}, name="showUNDreplayStep"),
    path("help/", views.UNDhelp, name="UNDhelp"),
    ## API routes
    path("createUNDgame/", views.createUNDgame, name="createUNDgame"),
    path("bugEntry/", views.bugEntryUND, name="bugEntryUND"),
    path("sendChatMessageUND/", views.sendChatMessageUND, name="sendChatMessageUND"),
    path("saveNotesUND/", views.saveNotesUND, name="saveNotesUND"),
    path("processUNDturn/", views.processUNDturn, name="processUNDturn"),
    path("data/<int:dataType>/", views.UNDdata, name="UNDdata"),
    path("saveZoomUND/", views.saveZoomUND, name="saveZoomUND"),
    path("castVote/", views.castVote, name="castVoteUND"),
]
