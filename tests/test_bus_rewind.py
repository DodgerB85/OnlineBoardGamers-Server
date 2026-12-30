import json

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User


class BusRewindTests(TestCase):
    """A rewind has two steps: loadRewind restores the old gameData, then the client sends back who is on turn.
    Neither step may overwrite a game which has been updated since the client last loaded it."""

    def setUp(self):
        self.players = [User.objects.create_user(username=f"bus-rewind-{index}", password="pw") for index in range(2)]
        self.game = Game.objects.create(
            gameCode="BUS",
            creator=self.players[0],
            host=self.players[0],
            gameStatus="ACTIVE",
            gameData="TURN 2",
            rewindData=json.dumps(["TURN 1", "TURN 2"]),
            startingMap="",
            startingOptions="[]",
            turn=2,
            phase=2,
            maxPlayers=2,
            latestUpdate="1700000000000",
        )
        GamePlayer.objects.create(game=self.game, player=self.players[0], seat_order=0, is_current=True)
        GamePlayer.objects.create(game=self.game, player=self.players[1], seat_order=1)
        self.client.force_login(self.players[0])

    def post(self, action, **data):
        response = self.client.post(
            reverse("BUS:processBUSturn"),
            json.dumps({"action": action, "gameID": self.game.id, **data}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        return response.json()

    def finish_rewind(self, latest_update):
        return self.post(
            "updateDataFromLoadRewind",
            latestUpdate=latest_update,
            turn=1,
            phase=2,
            nextPlayer=[self.players[1].username],
            nextPlayerSeats=[1],
            gameData="TURN 1 REWOUND",
        )

    def test_up_to_date_client_can_rewind(self):
        loaded = self.post("loadRewind", latestUpdate=self.game.latestUpdate)
        self.assertEqual(loaded["gameData"], "TURN 1")

        finished = self.finish_rewind(loaded["latestUpdate"])
        self.assertEqual(finished["latestUpdate"], self.game.latestUpdate)
        self.assertEqual(self.game.gameData, "TURN 1 REWOUND")
        self.assertTrue(self.game.players.get(player=self.players[1]).is_current)

    def test_outdated_client_cannot_start_a_rewind(self):
        # Pages opened before this check was added don't send a latestUpdate at all
        for outdated_version in ({"latestUpdate": "1600000000000"}, {}):
            with self.subTest(outdated_version):
                self.assertEqual(self.post("loadRewind", **outdated_version), {"syncError": True})
                self.assertEqual(self.game.gameData, "TURN 2")
                self.assertEqual(json.loads(self.game.rewindData), ["TURN 1", "TURN 2"])

    def test_rewind_cannot_overwrite_a_turn_saved_after_it_was_loaded(self):
        loaded = self.post("loadRewind", latestUpdate=self.game.latestUpdate)
        Game.objects.filter(id=self.game.id).update(gameData="NEW TURN", latestUpdate="1900000000000")

        self.assertEqual(self.finish_rewind(loaded["latestUpdate"]), {"syncError": True})
        self.assertEqual(self.game.gameData, "NEW TURN")
        self.assertTrue(self.game.players.get(player=self.players[0]).is_current)
