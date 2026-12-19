import json
import time
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, User
from PPF import rules_engine
from tests.test_ppf_setup import base_post


class PPFAIGameTests(TestCase):
    def setUp(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.creator = User.objects.create_user(username="creator", password="pw")
        User.objects.create_user(username="outsider", password="pw")
        self.client.force_login(self.creator)
        self.client.post(reverse("PPF:createPPFgame"), base_post(playerNumber="3", aiGame="1"))
        self.game = Game.objects.get(gameCode="PPF")

    def post(self, **data):
        self.game.refresh_from_db()
        body = {"gameID": self.game.id, "latestUpdate": self.game.latestUpdate, **data}
        return self.client.post(reverse("PPF:processPPFturn"), body, content_type="application/json")

    def ai_move(self, move, **overrides):
        return self.post(
            action="aiMove", rulesVersion=rules_engine.RULES_VERSION, actionID=f"ai-{time.time_ns()}", move=move, **overrides
        )

    def test_the_ai_takes_every_other_seat_and_the_game_starts(self):
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        seats = {(gp.player.username, gp.is_ai) for gp in self.game.players.all()}
        self.assertEqual(seats, {("creator", False), ("PPFAI2", True), ("PPFAI3", True)})

    def test_the_browser_gets_the_record_and_a_legal_ai_move_is_saved(self):
        position = self.post(action="aiPosition").json()
        seat = position["seat"]
        self.assertTrue(self.game.players.get(seat_order=seat).is_ai)
        self.assertEqual(position["log"], [])
        self.assertEqual(json.loads(position["config"]), rules_engine.load(self.game.gameData)["config"])
        options = rules_engine.run(rules_engine.load(self.game.gameData), seat)["view"]["options"]
        self.assertEqual(self.ai_move(options[0]).status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(rules_engine.load(self.game.gameData)["log"], [[seat, options[0]]])

    def test_stale_illegal_and_outsider_ai_moves_change_nothing(self):
        seat = self.post(action="aiPosition").json()["seat"]
        option = rules_engine.run(rules_engine.load(self.game.gameData), seat)["view"]["options"][0]
        self.assertEqual(self.ai_move(option, latestUpdate="1").json(), {"syncError": True})
        self.assertEqual(self.ai_move({"purchase": {"row": 0, "col": 5}}).status_code, 400)
        self.client.force_login(User.objects.get(username="outsider"))
        self.assertEqual(self.post(action="aiPosition").status_code, 403)
        self.assertEqual(self.ai_move(option).status_code, 403)
        self.game.refresh_from_db()
        self.assertEqual(rules_engine.load(self.game.gameData)["log"], [])

    def test_once_only_the_human_must_act_there_is_no_ai_position(self):
        state = rules_engine.load(self.game.gameData)
        for gp in self.game.players.filter(is_ai=True):
            option = rules_engine.run(state, gp.seat_order)["view"]["options"][0]
            self.assertEqual(self.ai_move(option).status_code, 200)
            state = rules_engine.load(Game.objects.get(id=self.game.id).gameData)
        self.assertEqual(self.post(action="aiPosition").json(), {"syncError": True})
        self.assertEqual(json.loads(self.game.startingOptions), [])
