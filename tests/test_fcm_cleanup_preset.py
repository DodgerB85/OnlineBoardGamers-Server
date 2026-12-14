"""A payday 'your turn' notification must not destroy a player's cleanup preset.

The cleanup preset rides in the move data. The notification path clears the
invalid payday move, which used to wipe the fridge preset too, so a player who
had set 'keep all' lost it on the next page load.
"""
import json
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User

PHASE_PAYDAY = 7
PHASE_CLEAN_UP = 9
MOVE_PHASES = [5, 6, 7, 8, 9, 11, 12, 15]


class FcmCleanupPresetNotificationTest(TestCase):
    def setUp(self):
        self.alice = User.objects.create_user("alice", "a@example.com", "pw")
        self.bob = User.objects.create_user("bob", "b@example.com", "pw")
        self.game = Game.objects.create(
            gameCode="FCM",
            creator=self.alice,
            host=self.alice,
            gameStatus="ACTIVE",
            gameData="STATE-0",
            startingMap="",
            turn=6,
            phase=PHASE_PAYDAY,
            maxPlayers=2,
            kickoutDuration=200,
            kickoutFlexiData="",
        )
        self.alice_gp = GamePlayer.objects.create(game=self.game, player=self.alice, seat_order=0)
        self.bob_gp = GamePlayer.objects.create(game=self.game, player=self.bob, seat_order=1)

    def notify(self, referring_phase):
        payload = {
            "action": "saveAndUpdateNotifictions",
            "gameID": self.game.id,
            "latestUpdate": self.game.latestUpdate,
            "data": "STATE-1",
            "playerIndexesToNotify": [0],
            "referringPhase": referring_phase,
        }
        self.client.force_login(self.bob)
        with patch("Lobby.presenters.GamePresenter.sendYourTurnNotification"):
            response = self.client.post(
                reverse("FCM:processTurn"),
                data=json.dumps(payload),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200, response.content)

    def set_alice_move(self, cleanup):
        self.game.presenter().insertPlayerMoveData("alice", MOVE_PHASES, [[[-9], []], cleanup])
        self.alice_gp.refresh_from_db()

    def test_payday_notification_keeps_the_cleanup_preset(self):
        self.set_alice_move([-1])
        self.notify(PHASE_PAYDAY)
        self.alice_gp.refresh_from_db()
        self.assertEqual(self.alice_gp.moveDataJSON["phases"], MOVE_PHASES)
        self.assertEqual(self.alice_gp.moveDataJSON["data"], [[[-9], []], [-1]])

    def test_cleanup_notification_still_clears_a_stale_preset(self):
        self.set_alice_move([-1])
        self.notify(PHASE_CLEAN_UP)
        self.alice_gp.refresh_from_db()
        self.assertEqual(self.alice_gp.moveDataJSON, {"phases": [-1], "data": []})

    def test_payday_notification_does_not_invent_a_preset(self):
        self.set_alice_move([-9])
        self.notify(PHASE_PAYDAY)
        self.alice_gp.refresh_from_db()
        self.assertEqual(self.alice_gp.moveDataJSON, {"phases": [-1], "data": []})
