import base64
import gzip
import json
import time
from unittest.mock import patch

from django.test import RequestFactory, TestCase
from django.urls import reverse

import Lobby.sharedFunctions.constants as rf
import UND.UNDconstants as rfUND
from Lobby.models import Game, GamePlayer, User
from UND.views import append_und_history


def encode_und_game(payload):
    text = json.dumps(payload, separators=(",", ":"))
    return base64.b64encode(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)).decode("ascii")


def decode_und_game(value):
    return json.loads(gzip.decompress(base64.b64decode(value)).decode("utf-8"))


def und_payload(state=None, history=None, turn=1, finished=False):
    if state is None:
        state = {"phase": "COMMIT", "current": 0, "seats": [{"hand": []}, {"hand": []}]}
    return encode_und_game([rfUND.EXPORT_VERSION, finished, state, history or [], turn])


class UNDHiddenDataTests(TestCase):
    def setUp(self):
        self.alice = User.objects.create_user("alice", "alice@example.com", "pw")
        self.bob = User.objects.create_user("bob", "bob@example.com", "pw")
        self.other = User.objects.create_user("other", "other@example.com", "pw")
        self.game = Game.objects.create(
            gameCode="UND",
            creator=self.alice,
            host=self.alice,
            gameStatus="ACTIVE",
            gameData=und_payload(),
            startingOptions="[]",
            maxPlayers=2,
            turn=1,
            phase=rfUND.PHASE_MAIN,
            serverData=json.dumps({"common": "COMMON", "opening": "OPENING"}),
        )
        self.gp_alice = GamePlayer.objects.create(
            game=self.game, player=self.alice, seat_order=0, is_current=True, hiddenData="A"
        )
        self.gp_bob = GamePlayer.objects.create(game=self.game, player=self.bob, seat_order=1, hiddenData="B")

    def _show_hidden(self, user, game=None):
        self.client.force_login(user)
        response = self.client.get(reverse("UND:showUNDgame", args=[(game or self.game).id]))
        self.assertEqual(response.status_code, 200)
        return json.loads(response.context["hiddenData"])

    def _active_two_player_game(self, kickout_duration=100):
        latest = str(int(time.time() * 1000))
        game = Game.objects.create(
            gameCode="UND",
            gameName="UND hidden test",
            creator=self.alice,
            host=self.alice,
            gameStatus="ACTIVE",
            maxPlayers=2,
            turn=1,
            phase=rfUND.PHASE_MAIN,
            created=latest,
            latestUpdate=latest,
            kickoutDuration=kickout_duration,
            gameData=und_payload(),
            startingOptions="[]",
            zoomLevels="[16,16]",
            serverData=json.dumps({"common": "COMMON", "opening": "OPENING"}),
            serverCurrentPlayerNamesInTurnOrder=["alice", "bob"],
        )
        gp_alice = GamePlayer.objects.create(
            game=game, player=self.alice, seat_order=0, is_current=True, hiddenData="A"
        )
        gp_bob = GamePlayer.objects.create(game=game, player=self.bob, seat_order=1, hiddenData="B")
        return game, gp_alice, gp_bob

    def test_show_projects_only_the_viewers_hidden_state(self):
        self.assertEqual(
            self._show_hidden(self.alice),
            {"common": "COMMON", "opening": "", "players": {"alice": "A"}},
        )
        self.assertEqual(
            self._show_hidden(self.bob),
            {"common": "", "opening": "", "players": {"bob": "B"}},
        )
        self.assertEqual(
            self._show_hidden(self.other),
            {"common": "", "opening": "", "players": {}},
        )

    def test_finished_game_projects_all_hidden_state_to_every_viewer(self):
        self.game.gameStatus = "FINISHED"
        self.game.save(update_fields=["gameStatus"])
        self.gp_alice.hiddenData = None
        self.gp_alice.save(update_fields=["hiddenData"])
        expected = {"common": "COMMON", "opening": "OPENING", "players": {"bob": "B"}}
        self.assertEqual(self._show_hidden(self.other), expected)
        self.client.logout()
        response = self.client.get(reverse("UND:showUNDgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.context["hiddenData"]), expected)

    def test_server_ended_game_keeps_every_hidden_blob(self):
        game, _gp_alice, _gp_bob = self._active_two_player_game()
        self.client.force_login(self.alice)
        with patch("django_q.tasks.async_task"):
            response = self.client.post(
                reverse("UND:processUNDturn"),
                data=json.dumps({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate}),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json().get("finishedGame"))
        game.refresh_from_db()
        server = json.loads(game.serverData)
        self.assertEqual(server["finished"]["players"], {"alice": "A", "bob": "B"})
        self.assertEqual(
            self._show_hidden(self.alice, game),
            {"common": "COMMON", "opening": "OPENING", "players": {"alice": "A", "bob": "B"}},
        )

    @patch("django_q.tasks.async_task")
    def test_kickout_finish_keeps_every_hidden_blob(self, _async_task):
        game, _gp_alice, gp_bob = self._active_two_player_game(kickout_duration=1)
        game.latestUpdate = str(int(time.time() * 1000) - 120_000)
        game.serverCurrentPlayerNamesInTurnOrder = ["bob", "alice"]
        game.save(update_fields=["latestUpdate", "serverCurrentPlayerNamesInTurnOrder"])
        GamePlayer.objects.filter(game=game, player=self.alice).update(is_current=False)
        GamePlayer.objects.filter(game=game, pk=gp_bob.pk).update(is_current=True)
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("UND:processUNDturn"),
            data=json.dumps(
                {
                    "action": "kickout",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "kickedName": "bob",
                    "kickedSeat": 1,
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json().get("finishedGame"))
        game.refresh_from_db()
        server = json.loads(game.serverData)
        self.assertEqual(server["finished"]["players"], {"alice": "A", "bob": "B"})
        self.assertEqual(
            self._show_hidden(self.alice, game),
            {"common": "COMMON", "opening": "OPENING", "players": {"alice": "A", "bob": "B"}},
        )

    def test_server_appends_history_without_trimming(self):
        history = [[rfUND.HIST_END_TURN, 0, 1] for _ in range(rfUND.HISTORY_LIMIT)]
        encoded = encode_und_game([rfUND.EXPORT_VERSION, False, {"phase": "COMMIT", "current": 0}, history, 1])
        updated = append_und_history(encoded, rfUND.HIST_REWIND, 0, int(time.time() * 1000))
        payload = decode_und_game(updated)
        self.assertEqual(len(payload[rfUND.EXPORT_HISTORY]), rfUND.HISTORY_LIMIT + 1)
        self.assertEqual(payload[rfUND.EXPORT_HISTORY][0], [rfUND.HIST_END_TURN, 0, 1])
        self.assertEqual(payload[rfUND.EXPORT_HISTORY][-1][:2], [rfUND.HIST_REWIND, 0])

    @patch("django_q.tasks.async_task")
    def test_finished_final_reveal_drops_hidden_blobs_and_keeps_opening(self, _async_task):
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("UND:processUNDturn"),
            data=json.dumps(
                {
                    "action": "saveGame",
                    "gameID": self.game.id,
                    "latestUpdate": self.game.latestUpdate,
                    "gameData": und_payload(finished=True),
                    "hiddenData": {"opening": "NEW_OPENING"},
                    "turn": 1,
                    "phase": 2,
                    "status": "FINISHED",
                    "finalReveal": True,
                    "allIsCurrentPlayers": ["alice"],
                    "allRemainingPlayersInTurnOrder": ["alice", "bob"],
                    "allIsCurrentPlayerSeats": [0],
                    "allRemainingPlayerSeats": [0, 1],
                    "winnerUsername": ["alice"],
                    "winnerSeats": [0],
                    "finalPositions": [["alice"], ["bob"]],
                    "finalPositionsSeats": [[0], [1]],
                    "saveRewind": False,
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.game.refresh_from_db()
        self.gp_alice.refresh_from_db()
        self.gp_bob.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "FINISHED")
        self.assertEqual(json.loads(self.game.serverData), {"opening": "NEW_OPENING"})
        self.assertIsNone(self.gp_alice.hiddenData)
        self.assertIsNone(self.gp_bob.hiddenData)
        self.client.logout()
        response = self.client.get(reverse("UND:showUNDgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            json.loads(response.context["hiddenData"]),
            {"common": "", "opening": "NEW_OPENING", "players": {}},
        )

    @patch("django_q.tasks.async_task")
    def test_server_end_keeps_finished_seat_hidden_blobs_public(self, _async_task):
        request = RequestFactory().get("/")
        request.user = self.alice
        presenter = self.game.presenter()
        presenter.endGame(
            request,
            ["bob"],
            [[1], [0]],
            [],
            self.game.id,
            winnerSeats=[1],
            finalPositionsSeats=[[1], [0]],
        )
        self.gp_bob.refresh_from_db()
        self.assertIsNone(self.gp_bob.hiddenData)
        expected = {"common": "COMMON", "opening": "OPENING", "players": {"alice": "A", "bob": "B"}}
        self.client.logout()
        response = self.client.get(reverse("UND:showUNDgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.context["hiddenData"]), expected)

    def test_practice_hidden_is_only_for_its_creator(self):
        game = Game.objects.create(
            gameCode="UND",
            creator=self.alice,
            host=self.alice,
            gameStatus="ACTIVE",
            gameData=und_payload(),
            startingOptions=json.dumps([rf.SO_TRAINING_GAME]),
            maxPlayers=2,
            turn=1,
            phase=rfUND.PHASE_MAIN,
            serverData=json.dumps({"common": "COMMON", "opening": "OPENING"}),
        )
        GamePlayer.objects.create(game=game, player=self.alice, seat_order=0, is_current=True, hiddenData="A")
        GamePlayer.objects.create(game=game, player=self.bob, seat_order=1, hiddenData="B")

        self.client.force_login(self.other)
        response = self.client.get(reverse("UND:showUNDgame", args=[game.id]))
        self.assertEqual(json.loads(response.context["hiddenData"]), {"common": "", "opening": "", "players": {}})

        self.client.force_login(self.bob)
        response = self.client.get(reverse("UND:showUNDgame", args=[game.id]))
        self.assertEqual(json.loads(response.context["hiddenData"]), {"common": "", "opening": "", "players": {}})

        self.client.force_login(self.alice)
        response = self.client.get(reverse("UND:showUNDgame", args=[game.id]))
        hidden = json.loads(response.context["hiddenData"])
        self.assertEqual(hidden["players"], {"alice": "A", "bob": "B"})
        self.assertEqual(hidden["common"], "COMMON")
        self.assertEqual(hidden["opening"], "OPENING")

    @patch("django_q.tasks.schedule")
    def test_save_stores_actor_hidden_and_preserves_other_seats(self, _schedule):
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("UND:processUNDturn"),
            data=json.dumps(
                {
                    "action": "saveGame",
                    "gameID": self.game.id,
                    "latestUpdate": self.game.latestUpdate,
                    "gameData": und_payload(),
                    "hiddenData": {"playerName": "alice", "player": "A2", "common": "COMMON2"},
                    "turn": 1,
                    "phase": 1,
                    "status": "ACTIVE",
                    "allIsCurrentPlayers": ["alice"],
                    "allRemainingPlayersInTurnOrder": ["alice", "bob"],
                    "saveRewind": False,
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.gp_alice.refresh_from_db()
        self.gp_bob.refresh_from_db()
        self.game.refresh_from_db()
        self.assertEqual(self.gp_alice.hiddenData, "A2")
        self.assertEqual(self.gp_bob.hiddenData, "B")
        self.assertEqual(json.loads(self.game.serverData), {"common": "COMMON2", "opening": "OPENING"})

    def test_practice_owner_can_save_all_seats(self):
        game = Game.objects.create(
            gameCode="UND",
            creator=self.alice,
            host=self.alice,
            gameStatus="ACTIVE",
            gameData=und_payload(),
            startingOptions=json.dumps([rf.SO_TRAINING_GAME]),
            maxPlayers=2,
            turn=1,
            phase=rfUND.PHASE_MAIN,
            latestUpdate=str(int(time.time() * 1000)),
            serverData=json.dumps({"common": "COMMON", "opening": "OPENING"}),
        )
        gp_alice = GamePlayer.objects.create(
            game=game, player=self.alice, seat_order=0, is_current=True, hiddenData="A"
        )
        gp_bob = GamePlayer.objects.create(game=game, player=self.bob, seat_order=1, hiddenData="B")
        self.client.force_login(self.alice)
        with patch("django_q.tasks.schedule"):
            response = self.client.post(
                reverse("UND:processUNDturn"),
                data=json.dumps(
                    {
                        "action": "saveGame",
                        "gameID": game.id,
                        "latestUpdate": game.latestUpdate,
                        "gameData": und_payload(),
                        "hiddenData": {"players": {"alice": "A2", "bob": "B2"}, "opening": "NEW_OPENING"},
                        "turn": 1,
                        "phase": 1,
                        "status": "ACTIVE",
                        "allIsCurrentPlayers": ["alice"],
                        "allRemainingPlayersInTurnOrder": ["alice", "bob"],
                        "saveRewind": False,
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200, response.content)
        gp_alice.refresh_from_db()
        gp_bob.refresh_from_db()
        game.refresh_from_db()
        self.assertEqual(gp_alice.hiddenData, "A2")
        self.assertEqual(gp_bob.hiddenData, "B2")
        self.assertEqual(json.loads(game.serverData), {"common": "COMMON", "opening": "NEW_OPENING"})

    def test_final_reveal_gives_the_current_player_every_seat(self):
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("UND:UNDdata", args=[4]),
            data=json.dumps({"gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        hidden = json.loads(response.json()["hiddenData"])
        self.assertEqual(hidden["players"], {"alice": "A", "bob": "B"})
        self.assertEqual(hidden["common"], "COMMON")
        self.assertEqual(hidden["opening"], "OPENING")
        self.assertIn("no-store", response["Cache-Control"])

        self.client.force_login(self.bob)
        response = self.client.post(
            reverse("UND:UNDdata", args=[4]),
            data=json.dumps({"gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)

        User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(User.objects.get(username="BotKickStarter"))
        response = self.client.post(
            reverse("UND:UNDdata", args=[4]),
            data=json.dumps({"gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)

    def test_load_rewind_restores_hidden_snapshot(self):
        point = [und_payload(), {"common": "OLD", "opening": "OLDOPEN"}, {"alice": "A1", "bob": "B1"}]
        self.game.rewindData = json.dumps([point])
        self.game.save(update_fields=["rewindData"])
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("UND:processUNDturn"),
            data=json.dumps({"action": "loadRewind", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.gp_alice.refresh_from_db()
        self.gp_bob.refresh_from_db()
        self.game.refresh_from_db()
        self.assertEqual(self.gp_alice.hiddenData, "A1")
        self.assertEqual(self.gp_bob.hiddenData, "B1")
        self.assertEqual(json.loads(self.game.serverData), {"common": "OLD", "opening": "OLDOPEN"})
        hidden = json.loads(response.json()["hiddenData"])
        self.assertEqual(hidden["players"], {"alice": "A1"})
        payload = decode_und_game(self.game.gameData)
        self.assertEqual(payload[rfUND.EXPORT_HISTORY][-1][:2], [rfUND.HIST_REWIND, 0])

    def test_load_rewind_keeps_hidden_for_seats_missing_from_the_snapshot(self):
        point = [und_payload(), {"common": "OLD"}, {"alice": "A1"}]
        self.game.rewindData = json.dumps([point])
        self.game.save(update_fields=["rewindData"])
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("UND:processUNDturn"),
            data=json.dumps({"action": "loadRewind", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.gp_alice.refresh_from_db()
        self.gp_bob.refresh_from_db()
        self.assertEqual(self.gp_alice.hiddenData, "A1")
        self.assertEqual(self.gp_bob.hiddenData, "B")

    def test_load_rewind_by_superuser_without_seat_names_admin(self):
        point = [und_payload(), {"common": "OLD"}, {"alice": "A1"}]
        self.game.rewindData = json.dumps([point])
        self.game.save(update_fields=["rewindData"])
        User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(User.objects.get(username="BotKickStarter"))
        response = self.client.post(
            reverse("UND:processUNDturn"),
            data=json.dumps({"action": "loadRewind", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        payload = decode_und_game(response.json()["gameData"])
        self.assertEqual(payload[rfUND.EXPORT_HISTORY][-1][:2], [rfUND.HIST_REWIND, -1])

    def test_final_reveal_allows_training_owner(self):
        self.game.startingOptions = json.dumps([rf.SO_TRAINING_GAME])
        self.game.save(update_fields=["startingOptions"])
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("UND:UNDdata", args=[4]),
            data=json.dumps({"gameID": self.game.id}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        hidden = json.loads(response.json()["hiddenData"])
        self.assertEqual(hidden["players"], {"alice": "A", "bob": "B"})

    def test_data_endpoint_projection_and_cache_headers(self):
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("UND:UNDdata", args=[1]),
            data=json.dumps({"gameID": self.game.id}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response["Cache-Control"])
        hidden = json.loads(response.json()["hiddenData"])
        self.assertEqual(hidden["players"], {"alice": "A"})
        self.assertEqual(hidden["common"], "COMMON")
        self.assertNotIn("bob", hidden["players"])

        self.client.logout()
        public = self.client.post(
            reverse("UND:UNDdata", args=[1]),
            data=json.dumps({"gameID": self.game.id}),
            content_type="application/json",
        )
        self.assertEqual(public.status_code, 200)
        self.assertEqual(json.loads(public.json()["hiddenData"])["players"], {})
        self.assertIn("no-store", public["Cache-Control"])
