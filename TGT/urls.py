from django.urls import path

from . import views

app_name = "TGT"

urlpatterns = [
    path("", views.createTGTpage, name="createTGTpage"),
    path("createTGTgame/", views.createTGTgame, name="createTGTgame"),
    path("<int:game_id>/show/", views.showTGTgame, name="showTGTgame"),
    path("bugEntry/", views.bugEntry, name="bugEntry"),
    path("processTGTturn/", views.processTGTturn, name="processTGTturn"),
    path("replay/", views.TGTreplayData, name="TGTreplayData"),
    path("data/<int:dataType>/", views.TGTdata, name="TGTdata"),
]
