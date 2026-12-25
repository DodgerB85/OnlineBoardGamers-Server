import json
from unittest.mock import patch

from django.test import RequestFactory, TestCase
from django.urls import reverse

from Lobby.gameViewHelpers import build_show_game_data
from Lobby.models import Game, GamePlayer, User


class SuperUserPovTests(TestCase):
    def setUp(self):
        self.players = [User.objects.create_user(username=f"su-pov-{i}", password="pw") for i in range(3)]
        self.super_user = User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(self.super_user)

    def _game(self, code, **extra):
        game = Game.objects.create(
            gameCode=code,
            creator=self.players[0],
            host=self.players[0],
            gameStatus="ACTIVE",
            maxPlayers=3,
            **extra,
        )
        for seat, player in enumerate(self.players):
            GamePlayer.objects.create(game=game, player=player, seat_order=seat, is_current=seat == 0)
        return game

    def test_show_marks_a_non_seated_super_user_involved_and_observing(self):
        game = self._game("RNB")
        request = RequestFactory().get("/")
        request.user = self.super_user

        result = build_show_game_data(request, game.id, "RNB")

        self.assertTrue(result["is_involved"])
        self.assertEqual(result["pov"], -1)
        self.assertIn("kickoutVotesData", result["involved_data"])
        self.assertIn("kickoutVoteThreshold", result["involved_data"])

    def test_fcm_super_user_votes_as_the_selected_seat_and_cannot_kick_itself(self):
        game = self._game("FCM", gameData="STATE")

        response = self.client.post(
            reverse("FCM:processTurn"),
            data=json.dumps(
                {
                    "action": "kickout",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "kickedName": self.players[0].username,
                    "kickedSeat": 0,
                    "seat": 1,
                    "supportsVoting": True,
                }
            ),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertTrue(body["voteCast"])
        votes = json.loads(body["votesData"])
        self.assertEqual(votes[self.players[1].username][0], self.players[0].username)

        self_vote = self.client.post(
            reverse("FCM:processTurn"),
            data=json.dumps(
                {
                    "action": "kickout",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "kickedName": self.players[0].username,
                    "kickedSeat": 0,
                    "seat": 0,
                    "supportsVoting": True,
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(self_vote.status_code, 400)
        self.assertNotIn(self.players[0].username, game.presenter().getKickoutVotesData())

    @patch("Lobby.presenters.GamePresenter.kickoutRequired", return_value=2)
    def test_urr_super_user_votes_as_the_selected_seat(self, _kickout_required):
        game = self._game("URR", gameData="{}")

        response = self.client.post(
            reverse("URR:processURRturn"),
            data=json.dumps(
                {
                    "action": "kickout",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "kickedName": self.players[0].username,
                    "kickedSeat": 0,
                    "seat": 1,
                }
            ),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertTrue(body["voteCast"])
        votes = json.loads(body["votesData"])
        self.assertEqual(votes[self.players[1].username][0], self.players[0].username)
