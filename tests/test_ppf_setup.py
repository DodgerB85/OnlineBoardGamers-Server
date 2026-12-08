import json
import time
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, User
from PPF import gameplay, rules_engine


def base_post(**overrides):
    data = {
        "playerNumber": "2",
        "gameName": "Test Game",
        "gameDescription": "A test game",
        "pace": "40",
        "kickoutDuration": "100",
    }
    data.update(overrides)
    return data


class PPFTurnTests(TestCase):
    def setUp(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)

        self.creator = User.objects.create_user(username="creator", password="pw")
        self.other = User.objects.create_user(username="other", password="pw")
        User.objects.create_user(username="outsider", password="pw")

        self.client.force_login(self.creator)
        self.client.post(reverse("PPF:createPPFgame"), base_post(player2="other", badal="1"))
        self.game = Game.objects.get(gameCode="PPF")
        self.client.force_login(self.other)
        self.client.post(
            reverse("joinGame", kwargs={"gameType": "PPF"}),
            json.dumps({"gameID": self.game.id, "source": "ajax", "action": ""}),
            content_type="application/json",
        )
        self.game.refresh_from_db()
        self.names = list(self.game.players.order_by("seat_order").values_list("player__username", flat=True))

    def login_seat(self, seat):
        self.client.force_login(User.objects.get(username=self.names[seat]))

    def view(self):
        self.game.refresh_from_db()
        return rules_engine.run(rules_engine.load(self.game.gameData), -1)

    def submit(self, actions, **overrides):
        self.game.refresh_from_db()
        data = {
            "action": "move",
            "gameID": self.game.id,
            "latestUpdate": self.game.latestUpdate,
            "rulesVersion": rules_engine.RULES_VERSION,
            "actionID": f"test-{time.time_ns()}",
            "actions": actions,
        }
        data.update(overrides)
        return self.client.post(reverse("PPF:processPPFturn"), data, content_type="application/json")

    def test_game_starts_with_a_private_server_deal(self):
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        state = rules_engine.load(self.game.gameData)
        self.assertEqual(state["config"]["players"], 2)
        self.assertTrue(state["config"]["badal"])
        self.login_seat(0)
        page = self.client.get(reverse("PPF:showPPFgame", kwargs={"game_id": self.game.id}))
        self.assertEqual(page.status_code, 200)
        self.assertNotContains(page, "seed")

    def test_a_move_is_applied_and_hands_the_decision_over(self):
        result = self.view()
        actor = result["actor"]
        self.login_seat(actor)
        response = self.submit([result["passive"]])
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(len(rules_engine.load(self.game.gameData)["log"]), 1)
        next_actor = self.view()["actor"]
        self.assertTrue(self.game.players.get(seat_order=next_actor).is_current)
        view = json.loads(response.json()["gameData"])
        self.assertIn("options", view)

    def test_wrong_seat_and_stale_moves_are_rejected_without_change(self):
        result = self.view()
        self.login_seat(1 - result["actor"])
        self.assertEqual(self.submit([result["passive"]]).status_code, 400)
        self.login_seat(result["actor"])
        self.assertEqual(self.submit([result["passive"]], latestUpdate="1").json(), {"syncError": True})
        self.assertEqual(rules_engine.load(self.game.gameData)["log"], [])

    def test_spectator_sees_no_options(self):
        self.client.force_login(User.objects.get(username="outsider"))
        response = self.client.post(
            reverse("PPF:PPFdata", kwargs={"dataType": 1}), {"gameID": self.game.id}, content_type="application/json"
        )
        view = json.loads(response.json()["gameData"])
        self.assertEqual(view["options"], [])

    def test_a_departed_seat_plays_passively_until_another_seat_decides(self):
        departed = self.view()["actor"]
        state, result = gameplay.play_departed(rules_engine.load(self.game.gameData), {departed})
        self.assertNotEqual(result["actor"], departed)
        self.assertTrue(all(seat == departed for seat, _ in state["log"]))
