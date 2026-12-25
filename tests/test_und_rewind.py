"""UND rewind points store the position before each save, including hidden state."""
import base64
import gzip
import json
import time

from django.test import TestCase

import UND.UNDconstants as rfUND
from Lobby.models import Game, GamePlayer, User
from UND.views import doSaveUNDRewind


def und_payload():
    text = json.dumps([rfUND.EXPORT_VERSION, False, {"phase": "COMMIT", "current": 0}, [], 1], separators=(",", ":"))
    return base64.b64encode(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)).decode("ascii")


class UNDRewindTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("alice", "alice@example.com", "pw")
        self.game = Game.objects.create(
            gameCode="UND",
            creator=self.user,
            host=self.user,
            gameStatus="ACTIVE",
            gameData=und_payload(),
            serverData=json.dumps({"common": "COMMON1", "opening": "OPEN1"}),
            startingOptions="[]",
        )
        GamePlayer.objects.create(game=self.game, player=self.user, seat_order=0, hiddenData="HIDDEN1")

    def test_first_save_stores_the_current_position_and_hidden_snapshot(self):
        doSaveUNDRewind(self.game, {}, "", {"server": {}, "players": {}})
        self.assertEqual(
            json.loads(self.game.rewindData),
            [[self.game.gameData, {"common": "COMMON1", "opening": "OPEN1"}, {"alice": "HIDDEN1"}]],
        )

    def test_later_saves_store_the_previous_position_and_hidden_snapshot(self):
        self.game.rewindData = json.dumps([["OLD", {}, {}]])
        previous_hidden = {"server": {"common": "COMMON0"}, "players": {"alice": "HIDDEN0"}}
        doSaveUNDRewind(self.game, {}, "PREVIOUS", previous_hidden)
        self.assertEqual(
            json.loads(self.game.rewindData),
            [["OLD", {}, {}], ["PREVIOUS", {"common": "COMMON0"}, {"alice": "HIDDEN0"}]],
        )

    def test_previous_position_is_not_duplicated(self):
        point = ["PREVIOUS", {"common": "COMMON0"}, {"alice": "HIDDEN0"}]
        self.game.rewindData = json.dumps([point])
        doSaveUNDRewind(self.game, {}, "PREVIOUS", {"server": {"common": "COMMON0"}, "players": {"alice": "HIDDEN0"}})
        self.assertEqual(json.loads(self.game.rewindData), [point])

    def test_first_position_is_not_duplicated(self):
        doSaveUNDRewind(self.game, {}, "", {"server": {}, "players": {}})
        doSaveUNDRewind(self.game, {}, "", {"server": {}, "players": {}})
        self.assertEqual(len(json.loads(self.game.rewindData)), 1)

    def test_rewind_retains_twenty_latest_positions(self):
        points = [[str(index), {}, {}] for index in range(22)]
        self.game.rewindData = json.dumps(points)
        doSaveUNDRewind(self.game, {}, "22", {"server": {}, "players": {}})
        self.assertEqual(json.loads(self.game.rewindData), points[3:] + [["22", {}, {}]])

    def test_resign_clears_rewind_data(self):
        other = User.objects.create_user("bob", "bob@example.com", "pw")
        third = User.objects.create_user("carol", "carol@example.com", "pw")
        latest = str(int(time.time() * 1000))
        self.game.maxPlayers = 3
        self.game.zoomLevels = "[16,16,16]"
        self.game.latestUpdate = latest
        self.game.gameData = und_payload()
        self.game.rewindData = json.dumps([["OLD", {}, {}]])
        self.game.rewindTempData = json.dumps(["TEMP", {}, {}])
        self.game.serverCurrentPlayerNamesInTurnOrder = ["alice", "bob", "carol"]
        self.game.save()
        GamePlayer.objects.filter(game=self.game, player=self.user).update(is_current=True)
        GamePlayer.objects.create(game=self.game, player=other, seat_order=1)
        GamePlayer.objects.create(game=self.game, player=third, seat_order=2)
        self.client.force_login(self.user)
        response = self.client.post(
            "/UND/processUNDturn/",
            data=json.dumps({"action": "resign", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        game = Game.objects.get(id=self.game.id)
        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertEqual(game.rewindData, "")
        self.assertEqual(game.rewindTempData, "")
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).is_current)
