"""Non-players cannot mutate an FCM game; adminKickout is admin-only."""
import base64
import gzip
import json

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User


class FcmPermissionsTest(TestCase):
    def setUp(self):
        self.player = User.objects.create_user("player", "p@example.com", "pw")
        self.outsider = User.objects.create_user("outsider", "o@example.com", "pw")
        self.game = Game.objects.create(gameCode="FCM", creator=self.player, host=self.player, gameStatus="ACTIVE", gameData="STATE-0", startingMap="")
        GamePlayer.objects.create(game=self.game, player=self.player, seat_order=0)

    def _post(self, user, url, payload, method="post"):
        self.client.force_login(user)
        payload = {"gameID": self.game.id, "latestUpdate": self.game.latestUpdate, **payload}
        return getattr(self.client, method)(url, data=json.dumps(payload), content_type="application/json")

    def test_outsider_cannot_take_turn_actions(self):
        response = self._post(self.outsider, reverse("FCM:processTurn"), {"action": "deleteMoveData"})
        self.assertEqual(response.status_code, 403)

    def test_outsider_can_still_poll_load_new(self):
        response = self._post(self.outsider, reverse("FCM:processTurn"), {"action": "loadNew"})
        self.assertNotEqual(response.status_code, 403)

    def test_player_cannot_admin_kickout(self):
        response = self._post(self.player, reverse("FCM:processTurn"), {"action": "adminKickout", "kickedName": "player"})
        self.assertEqual(response.status_code, 403)

    def test_outsider_can_chat_only_under_own_name(self):
        response = self._post(self.outsider, reverse("FCM:sendChatMessage"), {"action": "sendChatMessage", "newEntry": ["player", 1, "hi"]})
        self.assertEqual(response.status_code, 200)

        self.game.refresh_from_db()
        data = json.loads(gzip.decompress(base64.b64decode(self.game.chatData)).decode("utf-8"))
        self.assertEqual(data[0][0], self.outsider.username)

    def test_malformed_data_poll_returns_400(self):
        self.client.force_login(self.player)
        url = reverse("FCM:FCMdata", args=[3])
        for body in ("", "not json", "[]"):
            with self.subTest(body=body):
                response = self.client.post(url, data=body, content_type="application/json")
                self.assertEqual(response.status_code, 400)

    def test_outsider_cannot_zoom(self):
        response = self._post(self.outsider, reverse("FCM:changeAssistance"), {"action": "zoom", "playerNumber": 0, "zoomLevel": "100", "allPlayers": True}, method="put")
        self.assertEqual(response.status_code, 403)
        self.game.refresh_from_db()
        self.assertNotEqual(self.game.zoomLevels, "100")
