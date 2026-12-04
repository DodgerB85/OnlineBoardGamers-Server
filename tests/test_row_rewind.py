"""ROW rewind points are the positions before each save, plus the opening save."""
import json
from types import SimpleNamespace

from django.test import SimpleTestCase

from ROW.views import doSaveRewind


class RowRewindTests(SimpleTestCase):
    def test_first_save_uses_the_opening_position_from_the_payload(self):
        opening = {"v": 1, "trail": {"playerLocations": {}}, "turn": 1}
        game = SimpleNamespace(rewindData="", rewindTempData="")
        doSaveRewind(game, {"gameData": json.dumps({"v": 1, "replayInitial": opening})}, "")
        stored = json.loads(game.rewindData)
        self.assertEqual(len(stored), 1)
        self.assertEqual(json.loads(stored[0]), opening)

    def test_first_save_without_an_opening_stores_nothing(self):
        game = SimpleNamespace(rewindData="", rewindTempData="")
        doSaveRewind(game, {"gameData": json.dumps({"v": 1})}, "")
        self.assertEqual(json.loads(game.rewindData), [])

    def test_later_saves_store_the_previous_position(self):
        game = SimpleNamespace(rewindData=json.dumps(['{"old":1}']), rewindTempData="")
        doSaveRewind(game, {"gameData": '{"new":2}'}, '{"previous":1}')
        self.assertEqual(json.loads(game.rewindData), ['{"old":1}', '{"previous":1}'])

    def test_previous_position_is_not_duplicated(self):
        game = SimpleNamespace(rewindData=json.dumps(['{"previous":1}']), rewindTempData="")
        doSaveRewind(game, {"gameData": '{"new":2}'}, '{"previous":1}')
        self.assertEqual(json.loads(game.rewindData), ['{"previous":1}'])

    def test_opening_position_is_not_duplicated(self):
        opening = {"v": 1}
        payload = {"gameData": json.dumps({"replayInitial": opening})}
        game = SimpleNamespace(rewindData="", rewindTempData="")
        doSaveRewind(game, payload, "")
        doSaveRewind(game, payload, "")
        self.assertEqual(len(json.loads(game.rewindData)), 1)

    def test_rewind_retains_twenty_latest_positions(self):
        game = SimpleNamespace(rewindData=json.dumps([str(index) for index in range(22)]), rewindTempData="")
        doSaveRewind(game, {"gameData": "{}"}, "22")
        self.assertEqual(json.loads(game.rewindData), [str(index) for index in range(3, 23)])
