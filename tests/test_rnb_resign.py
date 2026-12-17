import json

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User
from RNB import RNBconstants as rfRNB


class RNBResignTurnOrderTests(TestCase):
    def setUp(self):
        self.users = [User.objects.create_user(username=f"rnb-resign-{index}", password="pw") for index in range(3)]
        self.game = Game.objects.create(
            gameCode="RNB",
            creator=self.users[2],
            host=self.users[2],
            gameStatus="ACTIVE",
            maxPlayers=3,
            startingOptions="[]",
            turn=27,
            phase=rfRNB.PHASE_PRODUCTION_TO,
            kickoutDuration=200,
            latestUpdate="1000",
            gameData="",
            serverCurrentPlayerNamesInTurnOrder=[user.username for user in reversed(self.users)],
        )
        # Seat order [last, next, head]; the head is active and resigns.
        self.game_players = [
            GamePlayer.objects.create(game=self.game, player=user, seat_order=index)
            for index, user in enumerate(self.users)
        ]
        for position, gp in enumerate(reversed(self.game_players), start=1):
            gp.remainingTurnOrder = position
            gp.is_current = position == 1
            gp.save(update_fields=["remainingTurnOrder", "is_current"])

    def test_resign_promotes_next_queued_player_and_normalizes_order(self):
        resigning_gp, next_gp, last_gp = self.game_players[2], self.game_players[1], self.game_players[0]
        self.client.force_login(resigning_gp.player)

        response = self.client.post(
            reverse("RNB:processRNBturn"),
            data=json.dumps({"action": "resign", "gameID": self.game.id, "user": resigning_gp.player.username}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.game.refresh_from_db()
        for gp in self.game_players:
            gp.refresh_from_db()

        self.assertNotEqual(body["latestUpdate"], "1000")
        self.assertEqual(body["latestUpdate"], self.game.latestUpdate)
        self.assertIn("secondsToNextKickout", body)

        self.assertTrue(resigning_gp.is_missing)
        self.assertFalse(resigning_gp.is_kicked)
        self.assertFalse(resigning_gp.is_current)
        self.assertIsNone(resigning_gp.remainingTurnOrder)

        self.assertTrue(next_gp.is_current)
        self.assertEqual(next_gp.remainingTurnOrder, 1)
        self.assertFalse(last_gp.is_current)
        self.assertEqual(last_gp.remainingTurnOrder, 2)

        presenter = self.game.presenter()
        self.assertEqual(presenter.getRemainingTurnOrderNames(), [next_gp.player.username, last_gp.player.username])
        self.assertEqual(presenter.getArrayOfIsCurrentPlayers(), [next_gp.player.username])
