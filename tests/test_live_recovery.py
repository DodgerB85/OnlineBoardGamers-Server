"""Focus resync returns fresh countdown data even when the game has not changed."""

import json
from unittest.mock import patch

from django.test import TestCase

from Lobby.models import Game, GamePlayer, User


class LiveRecoveryTests(TestCase):
    def test_catchup_acknowledges_a_finished_game_like_a_full_reload(self):
        player = User.objects.create_user("resync_finished", "finished@example.com", "pw")
        self.client.force_login(player)
        for code in ("AQY", "BUS", "CNS", "FCM", "IND", "KFW", "TGZ", "WEB"):
            with self.subTest(game=code):
                game = Game.objects.create(
                    gameCode=code, creator=player, host=player, gameStatus="FINISHED",
                    latestUpdate=100, startingOptions="[]", currentPlayersInTurnOrder="[]",
                )
                gp = GamePlayer.objects.create(game=game, player=player, seat_order=0, is_pending_finish=True)
                response = self.client.post(
                    f"/{code}/data/{2 if code == 'BUS' else 3}/", {"gameID": game.id, "latestUpdate": 100}, content_type="application/json",
                )
                self.assertEqual(response.status_code, 200)
                gp.refresh_from_db()
                self.assertFalse(gp.is_pending_finish)

    def test_hlc_turn_zero_setup_logs_include_placements(self):
        from HLC.views import _record_hlc_setup_logs

        factory = [12, 12, [], [], [["Research Department", 10, 0, 1, [-1]], ["Planning Department", 20, 0, 0, []]], 0, 2, 1, []]
        raw = [None] * 17
        raw[3] = [[factory, None], [factory, None]]
        raw[15] = [1000, [0, 0, []]]
        raw[16] = [0]
        _record_hlc_setup_logs(raw, 2)
        self.assertEqual(len(raw[15]), 4)
        self.assertEqual(raw[16], [0, 0, 0])
        self.assertEqual(raw[15][2][0], 0)
        self.assertEqual(raw[15][2][1], 1)
        self.assertEqual(raw[15][2][2], [2, [["Research Department", 10, 0, 1], ["Planning Department", 20, 0]], 1])
        self.assertEqual(raw[15][3][0], 1)

    def test_bus_countdown_and_flex_bank_on_equal_and_newer_versions(self):
        player = User.objects.create_user("resync_bus", "bus@example.com", "pw")
        self.client.force_login(player)
        game = Game.objects.create(
            gameCode="BUS",
            creator=player,
            host=player,
            gameStatus="ACTIVE",
            latestUpdate=100,
            startingOptions="[]",
            currentPlayersInTurnOrder=json.dumps([player.username]),
        )
        gp = GamePlayer.objects.create(game=game, player=player, seat_order=0, flexiSecondsUsed=500)
        presenter_type = type(game.presenter())
        with patch.object(presenter_type, "getSecondsToNextKickout", return_value=-100), patch.object(presenter_type, "kickoutRequired", return_value=1):
            for version in (100, 99):
                with self.subTest(version=version):
                    response = self.client.post(
                        "/BUS/data/2/",
                        {"gameID": game.id, "latestUpdate": version},
                        content_type="application/json",
                    )
                    self.assertEqual(response.status_code, 200)
                    data = response.json()
                    self.assertEqual(bool(data.get("latest")), version == 100)
                    self.assertEqual(data["secondsToNextKickout"], -100)
                    self.assertEqual(data["kickoutRequired"], 1)
                    self.assertEqual(data["KickoutFlexiDataArray"], [[player.username, gp.flexiSecondsUsed]])

    def test_hlc_catchup_returns_the_full_build_factory_queue_and_votes(self):
        player = User.objects.create_user("resync_hlc", "hlc@example.com", "pw")
        other = User.objects.create_user("resync_hlc_other", "hlc2@example.com", "pw")
        self.client.force_login(player)
        game = Game.objects.create(
            gameCode="HLC", creator=player, host=player, gameStatus="ACTIVE",
            latestUpdate=100, startingOptions="[]", phase=3,
            currentPlayersInTurnOrder=json.dumps([player.username, other.username]),
        )
        GamePlayer.objects.create(game=game, player=player, seat_order=0, is_current=True)
        GamePlayer.objects.create(game=game, player=other, seat_order=1, is_current=True)
        response = self.client.post("/HLC/data/3/", {"gameID": game.id, "latestUpdate": 100}, content_type="application/json")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertTrue(data["latest"])
        self.assertEqual(data["currentPlayers"], [player.username, other.username])
        self.assertEqual(data["kickoutVotesData"], {})
        self.assertEqual(data["kickoutVoteThreshold"], 1)

    def test_fcm_catchup_returns_the_submitted_move(self):
        player = User.objects.create_user("resync_fcm", "fcm@example.com", "pw")
        self.client.force_login(player)
        game = Game.objects.create(
            gameCode="FCM", creator=player, host=player, gameStatus="ACTIVE",
            latestUpdate=100, startingOptions="[]", currentPlayersInTurnOrder="[]",
        )
        GamePlayer.objects.create(game=game, player=player, seat_order=0)
        presenter_type = type(game.presenter())
        for submitted, expected in ((True, "move"), (False, "")):
            with self.subTest(submitted=submitted), patch.object(presenter_type, "hasValidActualMoveData", return_value=submitted), patch.object(presenter_type, "getCompressedMoveArr", return_value="move"):
                data = self.client.post(
                    "/FCM/data/3/", {"gameID": game.id, "latestUpdate": 99}, content_type="application/json",
                ).json()
                self.assertEqual(data["specialData"], expected)
                self.assertEqual(data["OOBpreference"], 0)
                self.assertIn("kickoutVotesData", data)

    def test_countdown_and_flex_bank_on_equal_and_newer_versions(self):
        player = User.objects.create_user("resync_player", "resync@example.com", "pw")
        self.client.force_login(player)
        for code in ("AQY", "CNS", "TGZ", "HLC", "FCM", "IND", "KFW", "RNB", "WEB"):
            game = Game.objects.create(
                gameCode=code,
                creator=player,
                host=player,
                gameStatus="ACTIVE",
                latestUpdate=100,
                startingOptions="[]",
                currentPlayersInTurnOrder=json.dumps([player.username]),
            )
            gp = GamePlayer.objects.create(game=game, player=player, seat_order=0, flexiSecondsUsed=500)
            presenter_type = type(game.presenter())
            with patch.object(presenter_type, "getSecondsToNextKickout", return_value=-100), patch.object(presenter_type, "kickoutRequired", return_value=1):
                for version in (100, "100", 99):
                    with self.subTest(game=code, version=version):
                        response = self.client.post(
                            f"/{code}/data/3/",
                            {"gameID": game.id, "latestUpdate": version},
                            content_type="application/json",
                        )
                        self.assertEqual(response.status_code, 200)
                        data = response.json()
                        self.assertEqual(data["latest"], str(version) == "100")
                        self.assertEqual(data["secondsToNextKickout"], -100)
                        self.assertEqual(data["kickoutRequired"], 1)
                        self.assertEqual(data["KickoutFlexiDataArray"], [[player.username, gp.flexiSecondsUsed]])
