"""Unit tests for RNB team games (no database needed)."""

import json
import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "OnlineBoardGamers.settings")
import django

django.setup()

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User
from Lobby.presenters import RNBpresenter
from RNB import RNBconstants as rfRNB
from RNB.views import (
    _handle_rnb_propose_trade,
    _rnb_same_team,
    _rnb_trade_team_number,
)


class RNBTeamRulesTests(unittest.TestCase):
    def _game(self, teams=(0, 0, 1, 1)):
        gps = [SimpleNamespace(teamNumber=team) for team in teams]
        return SimpleNamespace(
            players=SimpleNamespace(order_by=lambda _field: gps),
            startingOptions=json.dumps([rfRNB.SO_TRADE, rfRNB.SO_TEAM_GAME]),
            maxPlayers=len(teams),
        )

    def test_team_numbers_follow_seat_order(self):
        game = self._game()
        self.assertEqual(_rnb_trade_team_number(game, 0), 0)
        self.assertEqual(_rnb_trade_team_number(game, 1), 0)
        self.assertEqual(_rnb_trade_team_number(game, 2), 1)
        self.assertIsNone(_rnb_trade_team_number(game, 9))

    def test_same_team_trade_is_detected_and_normal_games_are_not_team_games(self):
        game = self._game()
        self.assertTrue(_rnb_same_team(game, 0, 1))
        self.assertFalse(_rnb_same_team(game, 0, 2))
        normal = self._game((None, None, None, None))
        self.assertFalse(_rnb_same_team(normal, 0, 1))

    def test_propose_trade_rejects_a_teammate(self):
        game = self._game()
        presenter = SimpleNamespace(getAllPlayersOrderedySeatInArray=lambda *args, **kwargs: ["p0", "p1", "p2", "p3"])
        request = SimpleNamespace(user=SimpleNamespace(username="p0", is_superuser=False, is_staff=False))
        payload = {"targetIdx": 1, "yourResIDs": [1], "theirResIDs": [2]}
        with patch("RNB.views.is_game_admin", return_value=False):
            response = _handle_rnb_propose_trade(request, game, presenter, [], {"playerTrades": []}, payload)
        self.assertEqual(json.loads(response.content)["tradeError"], "Cannot trade with your teammate")
        self.assertNotIn("playerTradeData", json.loads(response.content))

    def test_team_presenter_helpers_only_apply_to_team_games(self):
        presenter = object.__new__(RNBpresenter)
        presenter.gameObj = SimpleNamespace(startingOptions=json.dumps([rfRNB.SO_TEAM_GAME]))
        self.assertTrue(presenter.isRNBTeamGame())
        presenter.gameObj = SimpleNamespace(startingOptions=json.dumps([rfRNB.SO_TRADE]))
        self.assertFalse(presenter.isRNBTeamGame())

    def test_can_act_for_queue_head_allows_only_an_absent_teammate(self):
        presenter = object.__new__(RNBpresenter)
        presenter.gameObj = SimpleNamespace(startingOptions=json.dumps([rfRNB.SO_TEAM_GAME]))

        def fake_players():
            return SimpleNamespace(
                select_related=lambda *_args: SimpleNamespace(
                    filter=lambda **kwargs: SimpleNamespace(
                        first=lambda: next((gp for gp in self._gps if gp.player.username == kwargs["player__username"]), None)
                    )
                )
            )

        presenter.gameObj.players = fake_players()
        self._gps = [
            SimpleNamespace(teamNumber=0, is_missing=False, is_kicked=False, player=SimpleNamespace(username="p0")),
            SimpleNamespace(teamNumber=0, is_missing=True, is_kicked=False, player=SimpleNamespace(username="p1")),
            SimpleNamespace(teamNumber=1, is_missing=False, is_kicked=False, player=SimpleNamespace(username="p2")),
        ]
        self.assertTrue(presenter.rnbCanActForQueueHead("p1", "p0"))
        self.assertFalse(presenter.rnbCanActForQueueHead("p0", "p1"))
        self.assertFalse(presenter.rnbCanActForQueueHead("p2", "p0"))


class RNBTeamCreationTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="teamcreator", password="pw")
        self.p2 = User.objects.create_user(username="teamp2", password="pw")
        self.p3 = User.objects.create_user(username="teamp3", password="pw")
        self.p4 = User.objects.create_user(username="teamp4", password="pw")
        self.client.force_login(self.creator)
        self.url = reverse("RNB:createRNBgame")

    def _create_team_game(self, name="Friends"):
        return self.client.post(
            self.url,
            {
                "playerNumber": 4,
                "useTeams": "10",
                "gameName": name,
                "player2": "teamp2",
                "player3": "teamp3",
                "player4": "teamp4",
            },
        )

    def test_team_game_gets_prefix_option_and_team_numbers(self):
        response = self._create_team_game()
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="RNB")
        self.assertEqual(game.gameName, "[Team] Friends")
        options = json.loads(game.startingOptions)
        self.assertIn(rfRNB.SO_TEAM_GAME, options)
        self.assertIn("rnbteam:0:teamp2", options)
        self.assertIn("rnbteam:1:teamp3", options)
        self.assertIn("rnbteam:1:teamp4", options)
        teams = {gp.player.username: gp.teamNumber for gp in game.players.select_related("player")}
        self.assertEqual(teams, {"teamcreator": 0})

    def test_blank_team_game_name_gets_team_prefix_and_default_name(self):
        self._create_team_game(name="")
        game = Game.objects.get(gameCode="RNB")
        self.assertEqual(game.gameName, "[Team] teamcreator's Game")

    def test_team_game_rejects_wrong_player_count(self):
        response = self.client.post(self.url, {"playerNumber": 3, "useTeams": "10", "gameName": "Bad team"})
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("createRNBpage"))
        self.assertEqual(Game.objects.count(), 0)

    def test_team_game_rejects_jumpstart(self):
        response = self.client.post(self.url, {"playerNumber": 4, "useTeams": "10", "useJumpStart": "7", "gameName": "Wrong"})
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("createRNBpage"))
        self.assertEqual(Game.objects.count(), 0)

    def test_normal_game_has_no_team_prefix_or_team_numbers(self):
        self.client.post(self.url, {"playerNumber": 2, "gameName": "Normal", "player2": "teamp2"})
        game = Game.objects.get(gameCode="RNB")
        self.assertEqual(game.gameName, "Normal")
        self.assertNotIn(rfRNB.SO_TEAM_GAME, json.loads(game.startingOptions))
        self.assertTrue(all(gp.teamNumber is None for gp in game.players.all()))

    def test_invited_players_keep_their_assigned_team_when_they_join(self):
        self._create_team_game()
        game = Game.objects.get(gameCode="RNB")
        join_url = reverse("joinGame", kwargs={"gameType": "RNB"})
        # Invitees accept out of slot order: p3 (team 1) before p2 (team 0).
        for user in (self.p3, self.p2, self.p4):
            self.client.force_login(user)
            self.client.post(join_url, json.dumps({"gameID": game.id}), content_type="application/json")
        teams = {gp.player.username: gp.teamNumber for gp in game.players.select_related("player")}
        # The game starts when the last invitee joins, which shuffles the team blocks but keeps pairs together.
        self.assertEqual(teams["teamcreator"], teams["teamp2"])
        self.assertEqual(teams["teamp3"], teams["teamp4"])
        self.assertNotEqual(teams["teamcreator"], teams["teamp3"])
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "ACTIVE")

    def test_open_slot_joiner_keeps_room_for_pending_invitees(self):
        self.client.post(
            self.url,
            {"playerNumber": 4, "useTeams": "10", "gameName": "Mixed", "player2": "teamp2", "player3": "teamp3"},
        )
        game = Game.objects.get(gameCode="RNB")
        join_url = reverse("joinGame", kwargs={"gameType": "RNB"})
        self.client.force_login(self.p4)
        self.client.post(join_url, json.dumps({"gameID": game.id}), content_type="application/json")
        self.assertEqual(GamePlayer.objects.get(game=game, player=self.p4).teamNumber, 1)
        for user in (self.p2, self.p3):
            self.client.force_login(user)
            self.client.post(join_url, json.dumps({"gameID": game.id}), content_type="application/json")
        teams = {gp.player.username: gp.teamNumber for gp in game.players.select_related("player")}
        self.assertEqual(teams["teamcreator"], teams["teamp2"])
        self.assertEqual(teams["teamp3"], teams["teamp4"])
        self.assertNotEqual(teams["teamcreator"], teams["teamp3"])

    def test_start_game_keeps_teammates_as_adjacent_seats(self):
        self._create_team_game()
        game = Game.objects.get(gameCode="RNB")
        for user, team in ((self.p2, 0), (self.p3, 1), (self.p4, 1)):
            GamePlayer.objects.create(game=game, player=user, teamNumber=team, seat_order=game.players.count())
        presenter = RNBpresenter(game)
        with patch.object(RNBpresenter, "_sendStartGameNotification"):
            presenter.startGame(SimpleNamespace(user=self.creator))
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "ACTIVE")
        players = list(game.players.select_related("player").order_by("seat_order"))
        self.assertEqual(len(players), 4)
        self.assertEqual([gp.seat_order for gp in players], [0, 1, 2, 3])
        self.assertEqual(players[0].teamNumber, players[1].teamNumber)
        self.assertEqual(players[2].teamNumber, players[3].teamNumber)
        self.assertNotEqual(players[0].teamNumber, players[2].teamNumber)
        pairs = [{players[0].player.username, players[1].player.username}, {players[2].player.username, players[3].player.username}]
        self.assertIn({"teamcreator", "teamp2"}, pairs)
        self.assertIn({"teamp3", "teamp4"}, pairs)


if __name__ == "__main__":
    unittest.main()
