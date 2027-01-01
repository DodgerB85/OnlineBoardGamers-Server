"""Site wiring checks for the hidden alpha games Hex, Bridges of Shangri-La and The Estates."""
import json
from unittest.mock import patch

from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse

from Lobby.models import Game, GamePlayer, Tournament, User
from Lobby.sharedFunctions.sharedFunctions import SF_startAnyTournament


@override_settings(SHOW_IN_DEV_GAME_TO=set())
class AlphaPracticeRematchTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        for name in ("SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4"):
            User.objects.create_user(username=name, password="pw")
        self.client.force_login(self.creator)

    def test_rematch_restores_practice_shadow_aliases(self):
        cases = [
            ("HEX", "HEX:createHEXgame", "createHEXpage", {"player2": "Bobby"}, ["Bobby"]),
            ("BSL", "BSL:createBSLgame", "createBSLpage", {"player2": "Bobby", "player3": "Cara"}, ["Bobby", "Cara"]),
            ("EST", "EST:createESTgame", "createESTpage", {"player2": "Bobby", "player3": "Cara"}, ["Bobby", "Cara"]),
        ]
        for code, create_url, page_url, aliases, expected in cases:
            with self.subTest(code=code):
                post = {
                    "playerNumber": str(len(aliases) + 1),
                    "gameName": f"{code} practice",
                    "gameDescription": "",
                    "pace": "40",
                    "kickoutDuration": "100",
                    "trainingGame": "102",
                    **aliases,
                }
                if code == "HEX":
                    post.update({"playerNumber": "2", "hexSize": "11", "hexSwap": "1", "hexRed": "random"})
                self.client.post(reverse(create_url), post)
                game = Game.objects.filter(gameCode=code).latest("id")
                page = self.client.get(reverse(page_url, args=[game.id]))
                self.assertEqual(page.status_code, 200)
                self.assertEqual(page.context["playerNames"], expected)


@override_settings(SHOW_IN_DEV_GAME_TO=set())
class AlphaMiniTournamentTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.admin = User.objects.create_user(username="admin", password="pw")
        self.client.force_login(self.creator)

    def test_mini_tournament_page_and_rejects_wrong_player_count(self):
        cases = [
            ("HEX", 2, 3),
            ("BSL", 3, 5),
            ("EST", 4, 6),
        ]
        for code, per_game, wrong in cases:
            with self.subTest(code=code):
                page = self.client.get(reverse(f"create{code}miniTournament"))
                self.assertEqual(page.status_code, 200)
                self.assertContains(page, 'id="tournamentName"')
                self.assertContains(page, f'action="{reverse(f"create{code}miniTournament")}"')
                response = self.client.post(
                    reverse(f"create{code}miniTournament"),
                    {
                        "tournamentName": "Bad",
                        "tournamentDescription": "",
                        "tournamentFormat": "RR",
                        "playersPerGameMT": str(wrong),
                        "totalPlayersMT": "12",
                        "invtedPlayersListMT": "[]",
                    },
                )
                self.assertEqual(response.status_code, 302)
                self.assertFalse(Tournament.objects.filter(gameCode=code).exists())

    def test_creating_and_starting_mini_tournament_builds_active_game(self):
        cases = [("HEX", 2, 4), ("BSL", 3, 6), ("EST", 4, 8)]
        factory = RequestFactory()
        for code, per_game, total in cases:
            with self.subTest(code=code):
                with patch("django_q.tasks.async_task"):
                    response = self.client.post(
                        reverse(f"create{code}miniTournament"),
                        {
                            "tournamentName": f"{code} Cup",
                            "tournamentDescription": "",
                            "tournamentFormat": "RR",
                            "playersPerGameMT": str(per_game),
                            "totalPlayersMT": str(total),
                            "invtedPlayersListMT": "[]",
                        },
                    )
                self.assertEqual(response.status_code, 302)
                tournament = Tournament.objects.get(gameCode=code, tournamentCategory="Mini")
                players = [
                    User.objects.create_user(username=f"{code.lower()}-mt-{index}", password="pw")
                    for index in range(per_game)
                ]
                tournament.startingPlayers.add(*players)
                request = factory.get("/")
                request.user = self.admin
                with patch("django_q.tasks.async_task"), patch("django_q.tasks.schedule"):
                    SF_startAnyTournament(request, tournament)
                game = Game.objects.get(relatedMiniTournament=tournament)
                self.assertEqual(game.gameCode, code)
                self.assertEqual(game.gameStatus, "ACTIVE")
                self.assertEqual(game.players.count(), per_game)
                self.assertEqual(game.maxPlayers, per_game)


@override_settings(SHOW_IN_DEV_GAME_TO=set())
class EstHiddenDataTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.invited = User.objects.create_user(username="invited", password="pw")
        self.client.force_login(self.creator)

    def _create_and_start(self):
        self.client.post(
            reverse("EST:createESTgame"),
            {
                "playerNumber": "2",
                "gameName": "EST cache",
                "gameDescription": "",
                "pace": "40",
                "kickoutDuration": "100",
                "player2": "invited",
            },
        )
        game = Game.objects.get(gameCode="EST")
        request = RequestFactory().post("/")
        request.user = self.creator
        with patch("django_q.tasks.async_task"):
            game.presenter().startGame(request)
        game.refresh_from_db()
        return game

    def test_hidden_server_data_responses_are_not_cacheable(self):
        game = self._create_and_start()
        page = self.client.get(reverse("EST:showESTgame", args=[game.id]))
        self.assertEqual(page["Cache-Control"], "private, no-store")
        for data_type in (1, 3):
            response = self.client.post(
                reverse("EST:ESTdata", args=[data_type]),
                data=json.dumps({"gameID": game.id, "latestUpdate": game.latestUpdate}),
                content_type="application/json",
            )
            self.assertEqual(response["Cache-Control"], "private, no-store")

    def test_copy_to_practice_is_rejected(self):
        game = self._create_and_start()
        response = self.client.post(
            reverse("createGameCopy"),
            data=json.dumps({"action": "copyGame", "gameID": game.id, "data": "x", "pov": 0}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertIn("not available", response.json()["error"].lower())
        self.assertFalse(GamePlayer.objects.filter(game__gameCode="EST").count() > 2)
