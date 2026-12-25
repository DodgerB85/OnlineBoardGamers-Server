import json
import os
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.core.management import call_command
from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, User
from PPF import gameplay

SCRIPT = Path(__file__).resolve().parent.parent / "tools" / "playtest" / "rust_game_fixture.py"


def run_script(**env):
    with patch.dict(os.environ, env):
        call_command("shell", command=SCRIPT.read_text())


class RustGameFixtureTests(TestCase):
    def test_ppf_game_round_trips_to_a_new_game_seated_by_user1_up(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)
        creator = User.objects.create_user(username="creator", password="pw")
        User.objects.create_user(username="other", password="pw")
        self.client.force_login(creator)
        self.client.post(reverse("PPF:createPPFgame"), {"playerNumber": "2", "gameName": "G", "gameDescription": "",
                         "pace": "40", "kickoutDuration": "100", "player2": "other", "badal": "1"})
        game = Game.objects.get(gameCode="PPF")
        self.client.force_login(User.objects.get(username="other"))
        self.client.post(reverse("joinGame", kwargs={"gameType": "PPF"}),
                         json.dumps({"gameID": game.id, "source": "ajax", "action": ""}), content_type="application/json")
        game.gameData = ""
        gameplay.ensure_state(game)
        game.refresh_from_db()
        path = os.path.join(tempfile.mkdtemp(), "fixture.json")

        run_script(MODE="save", GAME=str(game.id), OUT=path)
        run_script(MODE="load", FILE=path)

        copy = Game.objects.exclude(id=game.id).get()
        self.assertEqual((copy.gameCode, copy.gameData), ("PPF", game.gameData))
        self.assertEqual(copy.players.count(), 2)
        self.assertEqual(list(copy.players.order_by("seat_order").values_list("player__username", flat=True)), ["user1", "user2"])
        self.assertTrue(gameplay.projection(copy, 0))

    def test_save_refuses_a_game_that_is_not_rust_backed(self):
        game = Game.objects.create(gameCode="FCM", creator=User.objects.create_user(username="c"), host=None)
        with self.assertRaises(SystemExit):
            run_script(MODE="save", GAME=str(game.id), OUT="/dev/null")
