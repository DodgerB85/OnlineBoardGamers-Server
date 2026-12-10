# Local dev only: create a JCS game seated by user1..userN and print its id and seat order.
# Missing user3..user6 are created with password "user1" (the local test-account pattern).
# Usage: PLAYERS=4 SCENARIO=1758 .venv/bin/python manage.py shell < tools/playtest/new_jcs_game.py
# Copy this file for another game: its create form fields are in that game's create view and tests.
import json
import os

from django.test import Client
from django.urls import reverse

from Lobby.models import Game, User

count = int(os.environ.get("PLAYERS", "3"))
names = [f"user{i}" for i in range(1, count + 1)]
for name in names:
    if not User.objects.filter(username=name).exists():
        User.objects.create_user(username=name, password="user1")
client = Client(HTTP_HOST="localhost")
client.force_login(User.objects.get(username=names[0]))
form = {"playerNumber": str(count), "gameName": "Playtest", "gameDescription": "", "pace": "40",
        "kickoutDuration": "100", "scenario": os.environ.get("SCENARIO", "1710")}
form.update({f"player{i + 1}": names[i] for i in range(1, count)})
client.post(reverse("JCS:createJCSgame"), form)
game = Game.objects.filter(gameCode="JCS").order_by("-id").first()
for name in names[1:]:
    client.force_login(User.objects.get(username=name))
    client.post(reverse("joinGame", kwargs={"gameType": "JCS"}),
                json.dumps({"gameID": game.id, "source": "ajax", "action": ""}), content_type="application/json")
seats = list(game.players.order_by("seat_order").values_list("player__username", flat=True))
print("GAME " + json.dumps({"gameID": game.id, "url": f"http://localhost:8000/JCS/{game.id}/show/", "seats": seats}))
