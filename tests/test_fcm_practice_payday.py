"""Old practice copies missing SO_STRICT_PAYDAY_FRIDGE are still turn-ordered.

They must not trigger the online double-phase-save admin alert or receive
payday/cleanup pre-turn side data meant for simultaneous phases.
"""
import json
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User

PHASE_PAYDAY = 7
PHASE_CLEAN_UP = 9


class FcmPracticePaydayTest(TestCase):
    def setUp(self):
        self.player = User.objects.create_user("copycat", "c@example.com", "pw")
        self.game = Game.objects.create(
            gameCode="FCM",
            creator=self.player,
            host=self.player,
            gameStatus="ACTIVE",
            startingOptions=json.dumps([102]),
            gameData="",
            phase=PHASE_PAYDAY,
            turn=10,
            latestUpdate="1000",
            maxPlayers=2,
            FCMnotificationSuppression="00",
            statsExcludedGame=True,
        )
        GamePlayer.objects.create(game=self.game, player=self.player, seat_order=0, is_current=True)

    def save_normal(self, phase):
        self.game.refresh_from_db()
        payload = {
            "action": "saveNormal",
            "latestUpdate": self.game.latestUpdate,
            "sideData": "",
            "turn": 10,
            "phase": phase,
            "status": "ACTIVE",
            "gameID": self.game.id,
            "saveRewind": False,
            "BKSN": self.player.username,
            "nextPlayer": ["copycat"],
            "nextPlayerSeats": [0],
            "checksum": False,
            "gameData": "",
            "IPM": False,
        }
        self.client.force_login(self.player)
        with patch("FCM.views.SN_sendAdminErrorMessage") as mock_error:
            response = self.client.post(
                reverse("FCM:processTurn"),
                data=json.dumps(payload),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200, response.content)
        body = json.loads(response.content)
        self.assertNotIn("syncError", body, body)
        mock_error.assert_not_called()
        self.assertNotIn("sideData", body, "practice payday/cleanup must not receive simul pre-turns")

    def test_entering_practice_payday_does_not_return_simul_pre_turns(self):
        self.game.phase = 15  # CHOOSE_CEO_BONUS
        self.game.save(update_fields=["phase"])
        self.save_normal(PHASE_PAYDAY)

    def test_practice_payday_save_is_not_treated_as_a_double_simul_save(self):
        self.save_normal(PHASE_PAYDAY)

    def test_practice_cleanup_save_is_not_treated_as_a_double_simul_save(self):
        self.game.phase = PHASE_CLEAN_UP
        self.game.save(update_fields=["phase"])
        self.save_normal(PHASE_CLEAN_UP)
