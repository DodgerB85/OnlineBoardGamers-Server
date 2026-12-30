import json
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User


class BusPartialSaveTests(TestCase):
    """Zoom and chat run outside of the turn mutex, so they may only save their own field.
    Saving the whole row would put back an old gameData if a turn was saved in the meantime."""

    def setUp(self):
        self.player = User.objects.create_user(username="bus-player", password="pw")
        self.spectator = User.objects.create_user(username="bus-spectator", password="pw")
        self.game = Game.objects.create(
            gameCode="BUS",
            creator=self.player,
            host=self.player,
            gameStatus="ACTIVE",
            gameData="OLD TURN",
            startingMap="",
            zoomLevels=json.dumps([120, 120, 120]),
        )
        GamePlayer.objects.create(game=self.game, player=self.player, seat_order=0)
        self.client.force_login(self.player)

    def save_zoom(self, player_number=0):
        payload = {"action": "zoom", "gameID": self.game.id, "playerNumber": player_number, "zoomLevel": "80", "allPlayers": False}
        return self.client.put(reverse("BUS:changeBUSviewport"), json.dumps(payload), content_type="application/json")

    def send_chat(self):
        payload = {"action": "sendChatMessage", "gameID": self.game.id, "newEntry": ["", 0, "Hello"]}
        return self.client.post(reverse("BUS:sendChatMessage"), json.dumps(payload), content_type="application/json")

    def assert_keeps_turn_saved_in_the_meantime(self, send_request):
        original_save = Game.save

        def save_after_another_turn(game, *args, **kwargs):
            Game.objects.filter(id=game.id).update(gameData="NEW TURN")
            original_save(game, *args, **kwargs)

        with patch.object(Game, "save", save_after_another_turn):
            self.assertEqual(send_request().status_code, 200)

        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, "NEW TURN")

    def test_zoom_keeps_a_turn_saved_in_the_meantime(self):
        self.assert_keeps_turn_saved_in_the_meantime(self.save_zoom)
        self.assertEqual(json.loads(self.game.zoomLevels), [80, 120, 120])

    def test_chat_keeps_a_turn_saved_in_the_meantime(self):
        self.assert_keeps_turn_saved_in_the_meantime(self.send_chat)
        self.assertNotEqual(self.game.chatData, "")

    def test_spectators_do_not_change_a_players_zoom(self):
        self.client.force_login(self.spectator)
        self.assertEqual(self.save_zoom(player_number=-1).status_code, 200)

        self.game.refresh_from_db()
        self.assertEqual(json.loads(self.game.zoomLevels), [120, 120, 120])
