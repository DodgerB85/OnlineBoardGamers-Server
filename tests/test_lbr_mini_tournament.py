"""LBR mini tournaments can be created and start real LBR games."""
import json
from unittest.mock import patch

from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse

from Lobby.models import Game, Tournament, User
from Lobby.sharedFunctions.sharedFunctions import SF_startAnyTournament


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRMiniTournamentCreationTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.client.force_login(self.creator)

    def test_page_has_mini_tournament_fields(self):
        response = self.client.get(reverse("createLBRminiTournament"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, reverse("createLBRminiTournament"))
        self.assertContains(response, 'id="tournamentName"')
        self.assertContains(response, 'id="playersPerGameMT"')
        self.assertContains(response, 'id="totalPlayersMT"')
        self.assertContains(response, 'id="invtedPlayersListMT"')
        self.assertContains(response, 'id="mapName"')
        self.assertContains(response, 'id="boardPreview"')
        self.assertContains(response, 'id="finishRound"')
        self.assertNotContains(response, 'id="playerNumber"')

    def test_creation_stores_lbr_settings(self):
        with patch("django_q.tasks.async_task"):
            response = self.client.post(
                reverse("createLBRminiTournament"),
                {
                    "tournamentName": "Test Cup",
                    "tournamentDescription": "",
                    "tournamentFormat": "RR",
                    "playersPerGameMT": "4",
                    "totalPlayersMT": "8",
                    "invtedPlayersListMT": "[]",
                    "mapName": "twin-bends",
                    "finishRound": "1",
                },
            )

        self.assertEqual(response.status_code, 302)
        tournament = Tournament.objects.get(gameCode="LBR")
        self.assertEqual(tournament.tournamentCategory, "Mini")
        self.assertEqual(tournament.maxGamePlayers, 4)
        self.assertEqual(tournament.maxTournamentPlayers, 8)
        self.assertEqual(json.loads(tournament.startingOptions), ["map:twin-bends", "finishRound"])

    def test_five_player_lbr_games_are_rejected(self):
        response = self.client.post(
            reverse("createLBRminiTournament"),
            {
                "tournamentName": "Too Big",
                "tournamentDescription": "",
                "tournamentFormat": "RR",
                "playersPerGameMT": "5",
                "totalPlayersMT": "10",
                "invtedPlayersListMT": "[]",
            },
        )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("createLBRminiTournament"))
        self.assertFalse(Tournament.objects.filter(gameCode="LBR").exists())


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRMiniTournamentStartTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.admin = User.objects.create_user(username="admin", password="pw")
        creator = User.objects.create_user(username="creator", password="pw")
        self.players = [User.objects.create_user(username=f"lbr-mt-{i}", password="pw") for i in range(4)]
        self.tournament = Tournament.objects.create(
            tournamentCategory="Mini",
            gameCode="LBR",
            tournamentName="Test Cup",
            tournamentDescription="",
            tournamentStatus="OP",
            tournamentType="RR",
            startingOptions=json.dumps(["map:default"]),
            maxTournamentPlayers=4,
            maxGamePlayers=4,
            roundsBeforeKnockout=4,
            creator=creator,
        )
        self.tournament.startingPlayers.add(*self.players)

    def test_starting_creates_active_lbr_game(self):
        request = self.factory.get("/")
        request.user = self.admin
        with patch("django_q.tasks.async_task"), patch("django_q.tasks.schedule"):
            SF_startAnyTournament(request, self.tournament)

        created = Game.objects.get(relatedMiniTournament=self.tournament)
        self.assertEqual(created.gameCode, "LBR")
        self.assertEqual(created.gameStatus, "ACTIVE")
        self.assertEqual(created.maxPlayers, 4)
        self.assertEqual(created.creator, self.admin)
        self.assertEqual(created.players.count(), 4)
        self.assertTrue(json.loads(created.startingOptions))
