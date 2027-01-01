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
from Lobby.sharedFunctions.sharedFunctions import SF_buildGamePlayerContext, SF_serializeGame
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
        self.assertTrue(game.statsExcludedGame)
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
        self.assertFalse(game.statsExcludedGame)
        self.assertTrue(all(gp.teamNumber is None for gp in game.players.all()))

    def test_team_game_show_page_renders_starting_options_as_valid_js(self):
        self._create_team_game()
        game = Game.objects.get(gameCode="RNB")
        for user, team in ((self.p2, 0), (self.p3, 1), (self.p4, 1)):
            GamePlayer.objects.create(game=game, player=user, teamNumber=team, seat_order=game.players.count())
        presenter = RNBpresenter(game)
        with patch.object(RNBpresenter, "_sendStartGameNotification"):
            presenter.startGame(SimpleNamespace(user=self.creator))
        self.client.force_login(self.creator)
        response = self.client.get(reverse("RNB:showRNBgame", kwargs={"game_id": game.id}))
        self.assertEqual(response.status_code, 200)
        html = response.content.decode()
        self.assertIn('initData.startingOptions = [10,"rnbteam:0:teamp2","rnbteam:1:teamp3","rnbteam:1:teamp4"];', html)
        self.assertNotIn("&#x27;", html.split("var initData = {};")[1])

    def test_open_slot_team_game_show_page_renders_numeric_options(self):
        starting_map = [[0, q, 50] for q in range(16)] + [{"UK": -1}]
        response = self.client.post(
            self.url,
            {
                "playerNumber": 4,
                "useTeams": "10",
                "useElectricity": "0",
                "useManagement": "1",
                "useArt": "2",
                "useTrade": "3",
                "useFundamentalResearch": "4",
                "useBombs": "6",
                "gameName": "Friends",
                "mapData": json.dumps(starting_map),
            },
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="RNB")
        self.assertEqual(json.loads(game.startingOptions), [10, 0, 1, 2, 3, 4, 6])
        join_url = reverse("joinGame", kwargs={"gameType": "RNB"})
        for user in (self.p2, self.p3, self.p4):
            self.client.force_login(user)
            self.client.post(join_url, json.dumps({"gameID": game.id}), content_type="application/json")
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "WAITING")
        gps = {gp.player.username: gp for gp in game.players.select_related("player")}
        setup_post = {f"team_{gps[username].id}": team for username, team in (("teamcreator", 0), ("teamp2", 0), ("teamp3", 1), ("teamp4", 1))}
        self.client.force_login(self.creator)
        with patch.object(RNBpresenter, "_sendStartGameNotification"):
            setup_response = self.client.post(reverse("RNB:RNBteamSetup", kwargs={"game_id": game.id}), setup_post)
        self.assertEqual(setup_response.status_code, 302)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "ACTIVE")
        show_response = self.client.get(reverse("RNB:showRNBgame", kwargs={"game_id": game.id}))
        self.assertEqual(show_response.status_code, 200)
        html = show_response.content.decode()
        self.assertIn("initData.startingOptions = [10,0,1,2,3,4,6];", html)
        self.assertIn("initData.teamNumbers = [0,0,1,1];", html)
        self.assertNotIn("&#x27;", html.split("var initData = {};")[1].split("</script>", 1)[0])

    def test_invited_players_keep_their_assigned_team_when_they_join(self):
        self._create_team_game()
        game = Game.objects.get(gameCode="RNB")
        join_url = reverse("joinGame", kwargs={"gameType": "RNB"})
        # Invitees accept out of slot order: p3 (team 1) before p2 (team 0).
        for user in (self.p3, self.p2, self.p4):
            self.client.force_login(user)
            self.client.post(join_url, json.dumps({"gameID": game.id}), content_type="application/json")
        teams = {gp.player.username: gp.teamNumber for gp in game.players.select_related("player")}
        # A full team game waits for the host to confirm/tweak teams before starting.
        self.assertEqual(teams, {"teamcreator": 0, "teamp2": 0, "teamp3": 1, "teamp4": 1})
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "WAITING")

        # Host swaps the two teams on the setup page; team order is preserved for seat order.
        gps = {gp.player.username: gp for gp in game.players.select_related("player")}
        self.client.force_login(self.creator)
        with patch.object(RNBpresenter, "_sendStartGameNotification"):
            response = self.client.post(
                reverse("RNB:RNBteamSetup", kwargs={"game_id": game.id}),
                {
                    f"team_{gps['teamcreator'].id}": 1,
                    f"team_{gps['teamp2'].id}": 1,
                    f"team_{gps['teamp3'].id}": 0,
                    f"team_{gps['teamp4'].id}": 0,
                },
            )
        self.assertEqual(response.status_code, 302)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "ACTIVE")
        ordered = list(game.players.select_related("player").order_by("seat_order"))
        self.assertEqual([gp.player.username for gp in ordered[:2]], ["teamp3", "teamp4"])
        self.assertEqual([gp.player.username for gp in ordered[2:]], ["teamcreator", "teamp2"])
        self.assertEqual([gp.teamNumber for gp in ordered], [0, 0, 1, 1])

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
        self.assertEqual(teams, {"teamcreator": 0, "teamp2": 0, "teamp3": 1, "teamp4": 1})
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "WAITING")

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


    def test_team_setup_only_eligible_for_creator_host_who_is_playing(self):
        self._create_team_game()
        game = Game.objects.get(gameCode="RNB")
        for user, team in ((self.p2, 0), (self.p3, 1), (self.p4, 1)):
            GamePlayer.objects.create(game=game, player=user, teamNumber=team, seat_order=game.players.count())
        presenter = RNBpresenter(game)
        self.assertTrue(presenter.isRNBTeamHostSetupEligible())
        self.assertTrue(presenter.isRNBTeamSetupPending())

        game.host = self.p2
        game.save(update_fields=["host"])
        self.assertFalse(presenter.isRNBTeamHostSetupEligible())
        self.assertFalse(presenter.isRNBTeamSetupPending())

        game.host = self.creator
        game.save(update_fields=["host"])
        game.players.filter(player=self.creator).delete()
        self.assertFalse(presenter.isRNBTeamHostSetupEligible())
        self.assertFalse(presenter.isRNBTeamSetupPending())

    def test_lobby_serializer_marks_full_team_game_ready_for_host_only(self):
        self._create_team_game()
        game = Game.objects.get(gameCode="RNB")
        for user, team in ((self.p2, 0), (self.p3, 1), (self.p4, 1)):
            GamePlayer.objects.create(game=game, player=user, teamNumber=team, seat_order=game.players.count())
        host_data = SF_serializeGame(game, self.creator, SF_buildGamePlayerContext(game))
        self.assertTrue(host_data["teamSetupPending"])
        self.assertTrue(host_data["teamSetupReady"])
        other_data = SF_serializeGame(game, self.p2, SF_buildGamePlayerContext(game))
        self.assertTrue(other_data["teamSetupPending"])
        self.assertFalse(other_data["teamSetupReady"])

    def test_team_setup_page_requires_host_and_two_players_per_team(self):
        self._create_team_game()
        game = Game.objects.get(gameCode="RNB")
        gps = {}
        for user, team in ((self.p2, 0), (self.p3, 1), (self.p4, 1)):
            gps[user.username] = GamePlayer.objects.create(game=game, player=user, teamNumber=team, seat_order=game.players.count())
        gps[self.creator.username] = game.players.get(player=self.creator)
        setup_url = reverse("RNB:RNBteamSetup", kwargs={"game_id": game.id})

        self.client.force_login(self.p2)
        response = self.client.get(setup_url)
        self.assertEqual(response.status_code, 302)

        self.client.force_login(self.creator)
        self.assertEqual(self.client.get(setup_url).status_code, 200)
        invalid_post = {f"team_{gps[username].id}": 0 for username in gps}
        response = self.client.post(setup_url, invalid_post)
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "WAITING")

        valid_post = {f"team_{gps[username].id}": (0 if username in ("teamcreator", "teamp2") else 1) for username in gps}
        with patch.object(RNBpresenter, "_sendStartGameNotification"):
            response = self.client.post(setup_url, valid_post)
        self.assertEqual(response.status_code, 302)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "ACTIVE")

    def test_team_notes_are_mirrored_and_flagged_until_opened(self):
        self._create_team_game()
        game = Game.objects.get(gameCode="RNB")
        p2_gp = GamePlayer.objects.create(game=game, player=self.p2, teamNumber=0, seat_order=game.players.count())
        p3_gp = GamePlayer.objects.create(game=game, player=self.p3, teamNumber=1, seat_order=game.players.count())
        p4_gp = GamePlayer.objects.create(game=game, player=self.p4, teamNumber=1, seat_order=game.players.count())
        save_url = reverse("RNB:saveNotesRNB")
        payload = json.dumps({"gameID": game.id, "notes": "team plan"})

        response = self.client.post(save_url, payload, content_type="application/json")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["changed"])
        p2_gp.refresh_from_db()
        p3_gp.refresh_from_db()
        p4_gp.refresh_from_db()
        self.assertEqual(game.players.get(player=self.creator).notes, "team plan")
        self.assertEqual(p2_gp.notes, "team plan")
        self.assertTrue(p2_gp.has_notes_notification)
        self.assertFalse(game.players.get(player=self.creator).has_notes_notification)
        self.assertEqual(p3_gp.notes, "")
        self.assertFalse(p3_gp.has_notes_notification)
        self.assertEqual(p4_gp.notes, "")
        self.assertFalse(p4_gp.has_notes_notification)

        self.client.force_login(self.p2)
        response = self.client.post(
            reverse("RNB:loadNotesRNB"), json.dumps({"gameID": game.id}), content_type="application/json"
        )
        self.assertEqual(response.json()["notes"], "team plan")
        p2_gp.refresh_from_db()
        self.assertFalse(p2_gp.has_notes_notification)

        self.client.force_login(self.creator)
        response = self.client.post(save_url, payload, content_type="application/json")
        self.assertFalse(response.json()["changed"])
        p2_gp.refresh_from_db()
        self.assertFalse(p2_gp.has_notes_notification)

    def test_non_team_notes_stay_private(self):
        other = User.objects.create_user(username="teamother", password="pw")
        game = Game.objects.create(
            gameCode="RNB",
            creator=self.creator,
            host=self.creator,
            gameStatus="ACTIVE",
            maxPlayers=2,
            startingOptions="[]",
        )
        GamePlayer.objects.create(game=game, player=self.creator, seat_order=0)
        other_gp = GamePlayer.objects.create(game=game, player=other, seat_order=1)
        response = self.client.post(
            reverse("RNB:saveNotesRNB"),
            json.dumps({"gameID": game.id, "notes": "private"}),
            content_type="application/json",
        )
        self.assertTrue(response.json()["changed"])
        other_gp.refresh_from_db()
        self.assertEqual(other_gp.notes, "")
        self.assertFalse(other_gp.has_notes_notification)


if __name__ == "__main__":
    unittest.main()
