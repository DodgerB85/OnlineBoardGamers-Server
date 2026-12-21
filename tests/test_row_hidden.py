import base64
import gzip
import json
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User
from Lobby.sharedFunctions.constants import SO_TRAINING_GAME
from ROW import ROWconstants as rfROW
from ROW.management.commands.backfill_row_hidden import split_payload
from ROW.views import _decode_row_game_data


def encode_row_game(payload):
    text = json.dumps(payload, separators=(",", ":"))
    return base64.b64encode(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)).decode("ascii")


def row_payload():
    return encode_row_game([rfROW.EXPORT_VERSION, ["STARTED"], [], 1, None, None])


class ROWBackfillSplitTests(TestCase):
    def test_split_payload_moves_hidden_arrays_and_keeps_lengths(self):
        state = [None] * (rfROW.STATE_RNG + 1)
        state[rfROW.STATE_PLAYERS] = [["alice"], ["bob"]]
        state[rfROW.STATE_CURRENT_PLAYER] = 0
        ps_alice = [None] * (rfROW.PS_AUTOMA + 1)
        ps_alice[rfROW.PS_DRAW] = [["CARD"]]
        ps_alice[rfROW.PS_HAND] = [["CARD"], ["CARD"]]
        ps_alice[rfROW.PS_DISCARD] = []
        ps_alice[rfROW.PS_AUTOMA] = -1
        ps_bob = [None] * (rfROW.PS_AUTOMA + 1)
        ps_bob[rfROW.PS_DRAW] = [["CARD"]]
        ps_bob[rfROW.PS_HAND] = [["CARD"]]
        ps_bob[rfROW.PS_DISCARD] = [["CARD"]]
        ps_bob[rfROW.PS_AUTOMA] = -1
        state[rfROW.STATE_PLAYER_STATES] = [[0, ps_alice], [1, ps_bob]]
        state[rfROW.STATE_CATTLE_MARKET] = [[["CARD"]], [["MARKET"]], 0]
        state[rfROW.STATE_OBJECTIVE_CARDS] = [["DRAW_SGG"], ["MOVE_345"]]
        state[rfROW.STATE_KC_SUPPLY] = [[["TILE"], ["TILE"]], [], []]
        state[rfROW.STATE_RNG] = 12345
        state[rfROW.STATE_STARTING_OBJECTIVES] = ["START_BBH"]
        state[rfROW.STATE_ACTION_STACK] = [[], []]
        state[rfROW.STATE_CAN_UNDO] = 1
        state[rfROW.STATE_DELIVERY_VIEW] = 1
        payload = [rfROW.EXPORT_VERSION, state, [], 1, ["OPENING"], None]

        public, common, players, opening = split_payload(payload)

        self.assertEqual(public[rfROW.EXPORT_OPENING], None)
        self.assertEqual(state[rfROW.STATE_CATTLE_MARKET][0], [None])
        self.assertEqual(state[rfROW.STATE_KC_SUPPLY][0], [None, None])
        self.assertEqual(ps_alice[rfROW.PS_HAND], [None, None])
        self.assertEqual(ps_bob[rfROW.PS_DISCARD], [None])
        self.assertEqual(state[rfROW.STATE_ACTION_STACK], [])
        self.assertEqual(set(players), {"alice", "bob"})
        hidden_common = _decode_row_game_data(common)
        self.assertEqual(hidden_common[rfROW.HIDDEN_COMMON_CATTLE], [["CARD"]])
        self.assertEqual(hidden_common[rfROW.HIDDEN_COMMON_RNG], 12345)
        hidden_alice = _decode_row_game_data(players["alice"])
        self.assertEqual(hidden_alice[rfROW.HIDDEN_PLAYER_HAND], [["CARD"], ["CARD"]])
        self.assertIsNotNone(hidden_alice[rfROW.HIDDEN_PLAYER_TURN])
        hidden_bob = _decode_row_game_data(players["bob"])
        self.assertIsNone(hidden_bob[rfROW.HIDDEN_PLAYER_TURN])
        self.assertIsNotNone(opening)


class ROWHiddenDataTests(TestCase):
    def setUp(self):
        self.alice = User.objects.create_user("alice", "alice@example.com", "pw")
        self.bob = User.objects.create_user("bob", "bob@example.com", "pw")
        self.other = User.objects.create_user("other", "other@example.com", "pw")
        self.game = Game.objects.create(
            gameCode="ROW",
            creator=self.alice,
            host=self.alice,
            gameStatus="ACTIVE",
            gameData=row_payload(),
            startingOptions="[]",
            maxPlayers=2,
            turn=1,
            phase=1,
            serverData=json.dumps({"common": "COMMON", "opening": "OPENING"}),
        )
        self.gp_alice = GamePlayer.objects.create(game=self.game, player=self.alice, seat_order=0, is_current=True, hiddenData="A")
        self.gp_bob = GamePlayer.objects.create(game=self.game, player=self.bob, seat_order=1, hiddenData="B")

    def _show_hidden(self, user):
        self.client.force_login(user)
        response = self.client.get(reverse("ROW:showROWgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        return json.loads(response.context["hiddenData"])

    def test_show_projects_only_the_viewers_hidden_state(self):
        self.assertEqual(self._show_hidden(self.alice), {"common": "COMMON", "opening": "", "players": {"alice": "A"}})
        self.assertEqual(self._show_hidden(self.bob), {"common": "", "opening": "", "players": {"bob": "B"}})
        self.assertEqual(self._show_hidden(self.other), {"common": "", "opening": "", "players": {}})

    def test_finished_game_projects_all_hidden_state_to_every_viewer(self):
        self.game.gameStatus = "FINISHED"
        self.game.save(update_fields=["gameStatus"])
        self.gp_alice.hiddenData = None
        self.gp_alice.save(update_fields=["hiddenData"])
        expected = {"common": "COMMON", "opening": "OPENING", "players": {"bob": "B"}}
        self.assertEqual(self._show_hidden(self.other), expected)
        self.client.logout()
        response = self.client.get(reverse("ROW:showROWgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.context["hiddenData"]), expected)

    @patch("django_q.tasks.async_task")
    def test_finished_final_reveal_drops_hidden_blobs_and_keeps_opening(self, _async_task):
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("ROW:processROWturn"),
            data=json.dumps(
                {
                    "action": "saveGame",
                    "gameID": self.game.id,
                    "latestUpdate": self.game.latestUpdate,
                    "gameData": row_payload(),
                    "hiddenData": {"playerName": "alice", "opening": "NEW_OPENING"},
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
                    "tournamentData": [["alice"], ["bob", 0]],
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
        response = self.client.get(reverse("ROW:showROWgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            json.loads(response.context["hiddenData"]),
            {"common": "", "opening": "NEW_OPENING", "players": {}},
        )

    @patch("django_q.tasks.async_task")
    def test_server_end_keeps_finished_seat_hidden_blobs_public(self, _async_task):
        from django.test import RequestFactory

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
        response = self.client.get(reverse("ROW:showROWgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.context["hiddenData"]), expected)

    def test_practice_game_hidden_is_only_for_its_creator(self):
        game = Game.objects.create(
            gameCode="ROW",
            creator=self.alice,
            host=self.alice,
            gameStatus="ACTIVE",
            gameData=row_payload(),
            startingOptions=json.dumps([SO_TRAINING_GAME]),
            maxPlayers=2,
            turn=1,
            phase=1,
            serverData=json.dumps({"common": "COMMON", "opening": "OPENING"}),
        )
        GamePlayer.objects.create(game=game, player=self.alice, seat_order=0, is_current=True, hiddenData="A")
        GamePlayer.objects.create(game=game, player=self.bob, seat_order=1, hiddenData="B")

        self.client.force_login(self.other)
        response = self.client.get(reverse("ROW:showROWgame", args=[game.id]))
        self.assertEqual(json.loads(response.context["hiddenData"]), {"common": "", "opening": "", "players": {}})

        self.client.force_login(self.alice)
        response = self.client.get(reverse("ROW:showROWgame", args=[game.id]))
        hidden = json.loads(response.context["hiddenData"])
        self.assertEqual(hidden["players"], {"alice": "A", "bob": "B"})
        self.assertEqual(hidden["common"], "COMMON")

    @patch("django_q.tasks.async_task")
    def test_save_stores_actor_hidden_and_preserves_other_seats(self, _async_task):
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("ROW:processROWturn"),
            data=json.dumps(
                {
                    "action": "saveGame",
                    "gameID": self.game.id,
                    "latestUpdate": self.game.latestUpdate,
                    "gameData": row_payload(),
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

    def test_final_reveal_gives_the_current_player_every_seat(self):
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("ROW:ROWdata", args=[4]),
            data=json.dumps({"gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        hidden = json.loads(response.json()["hiddenData"])
        self.assertEqual(hidden["players"], {"alice": "A", "bob": "B"})
        self.assertEqual(hidden["common"], "COMMON")
        self.assertEqual(hidden["opening"], "OPENING")

        self.client.force_login(self.bob)
        response = self.client.post(
            reverse("ROW:ROWdata", args=[4]),
            data=json.dumps({"gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)

    def test_load_rewind_restores_hidden_snapshot(self):
        point = [row_payload(), {"common": "OLD", "opening": "OLDOPEN"}, {"alice": "A1", "bob": "B1"}]
        self.game.rewindData = json.dumps([point])
        self.game.save(update_fields=["rewindData"])
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("ROW:processROWturn"),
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

    def test_load_rewind_keeps_hidden_for_seats_missing_from_the_snapshot(self):
        # Older snapshots can predate a seat's hidden blob; restoring one must not
        # erase the hand that seat already has.
        point = [row_payload(), {"common": "OLD"}, {"alice": "A1"}]
        self.game.rewindData = json.dumps([point])
        self.game.save(update_fields=["rewindData"])
        self.client.force_login(self.alice)
        response = self.client.post(
            reverse("ROW:processROWturn"),
            data=json.dumps({"action": "loadRewind", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.gp_alice.refresh_from_db()
        self.gp_bob.refresh_from_db()
        self.assertEqual(self.gp_alice.hiddenData, "A1")
        self.assertEqual(self.gp_bob.hiddenData, "B")
