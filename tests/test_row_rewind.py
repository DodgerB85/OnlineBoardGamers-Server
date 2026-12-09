"""ROW rewind points store the position before each save, including hidden state."""
import json

from django.test import TestCase

from Lobby.models import Game, GamePlayer, User
from ROW.views import doSaveRewind


class RowRewindTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("alice", "alice@example.com", "pw")
        self.game = Game.objects.create(
            gameCode="ROW",
            creator=self.user,
            host=self.user,
            gameStatus="ACTIVE",
            gameData="PUBLIC1",
            serverData=json.dumps({"common": "COMMON1", "opening": "OPEN1"}),
            startingOptions="[]",
        )
        GamePlayer.objects.create(game=self.game, player=self.user, seat_order=0, hiddenData="HIDDEN1")

    def test_first_save_stores_the_current_position_and_hidden_snapshot(self):
        doSaveRewind(self.game, {}, "", {"server": {}, "players": {}})
        self.assertEqual(
            json.loads(self.game.rewindData),
            [["PUBLIC1", {"common": "COMMON1", "opening": "OPEN1"}, {"alice": "HIDDEN1"}]],
        )

    def test_later_saves_store_the_previous_position_and_hidden_snapshot(self):
        self.game.rewindData = json.dumps([["OLD", {}, {}]])
        previous_hidden = {"server": {"common": "COMMON0"}, "players": {"alice": "HIDDEN0"}}
        doSaveRewind(self.game, {}, "PREVIOUS", previous_hidden)
        self.assertEqual(
            json.loads(self.game.rewindData),
            [["OLD", {}, {}], ["PREVIOUS", {"common": "COMMON0"}, {"alice": "HIDDEN0"}]],
        )

    def test_previous_position_is_not_duplicated(self):
        point = ["PREVIOUS", {"common": "COMMON0"}, {"alice": "HIDDEN0"}]
        self.game.rewindData = json.dumps([point])
        doSaveRewind(self.game, {}, "PREVIOUS", {"server": {"common": "COMMON0"}, "players": {"alice": "HIDDEN0"}})
        self.assertEqual(json.loads(self.game.rewindData), [point])

    def test_first_position_is_not_duplicated(self):
        doSaveRewind(self.game, {}, "", {"server": {}, "players": {}})
        doSaveRewind(self.game, {}, "", {"server": {}, "players": {}})
        self.assertEqual(len(json.loads(self.game.rewindData)), 1)

    def test_rewind_retains_twenty_latest_positions(self):
        points = [[str(index), {}, {}] for index in range(22)]
        self.game.rewindData = json.dumps(points)
        doSaveRewind(self.game, {}, "22", {"server": {}, "players": {}})
        self.assertEqual(json.loads(self.game.rewindData), points[3:] + [["22", {}, {}]])
