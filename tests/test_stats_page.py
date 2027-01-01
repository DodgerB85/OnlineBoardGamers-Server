import json

from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from Lobby.models import Game, GamePlayer, User


@override_settings(
    STORAGES={
        "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }
)
class StatsPageTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(username="stats-viewer", password="testpass123")
        self.client.force_login(self.user)

    @override_settings(GAMES_IN_DEV={"NTR"}, SHOW_IN_DEV_GAME_TO={"admin"})
    def test_ntr_is_listed_only_for_development_accounts(self):
        pages = [reverse(name) for name in ("newGamesPage", "newMiniTournaments", "lobbyHelp", "about")]
        links = ["/createNTRpage/", "/createNTRminiTournament/", "/NTR/help/", "/NTR/help/"]

        for url, link in zip(pages, links, strict=True):
            self.assertNotContains(self.client.get(url), link)
        response = self.client.get(reverse("stats"))
        codes = [game["gameCode"] for game in response.context["game_stats"]]
        self.assertIn("URR", codes)
        self.assertNotIn("NTR", codes)
        self.assertContains(response, "urr_icon.png")
        self.assertNotContains(response, 'id="NTR"')

        self.client.force_login(User.objects.create_user(username="admin"))
        for url, link in zip(pages, links, strict=True):
            self.assertContains(self.client.get(url), link)
        response = self.client.get(reverse("stats"))
        self.assertContains(response, 'id="NTR"')
        self.assertContains(response, 'id="winTotalsTotalDivNTR"')

    def test_missing_optional_games_stay_hidden_even_for_dev_accounts(self):
        from django.conf import settings
        from Lobby.sharedFunctions.gameVisibility import hidden_game_codes

        admin = User.objects.create_user(username="admin")
        without_optional = [app for app in settings.INSTALLED_APPS if app not in ("HEX", "BSL", "EST")]
        with self.settings(
            INSTALLED_APPS=without_optional,
            OPTIONAL_GAME_APPS=("HEX", "BSL", "EST"),
            GAMES_IN_DEV={"HEX", "BSL", "EST"},
            SHOW_IN_DEV_GAME_TO={"admin"},
        ):
            self.assertEqual(hidden_game_codes(admin), frozenset({"HEX", "BSL", "EST"}))
            self.client.force_login(admin)
            response = self.client.get(reverse("stats"))
            self.assertEqual(response.status_code, 200)
            codes = [game["gameCode"] for game in response.context["game_stats"]]
            self.assertTrue(codes)
            self.assertTrue(not {"HEX", "BSL", "EST"} & set(codes))

    def test_player_profile_has_a_urr_tab_and_stats_div(self):
        response = self.client.get(reverse("playerInfo", args=[self.user.username]))

        self.assertContains(response, 'id="URR"')
        self.assertContains(response, 'id="playerStatsDivURR"')

    def test_player_profile_always_has_current_and_finished_game_tabs(self):
        response = self.client.get(reverse("playerInfo", args=[self.user.username]))

        self.assertContains(response, 'id="playerInfoTabCurrent"')
        self.assertContains(response, 'id="playerInfoTabFinished"')
        self.assertNotContains(response, 'id="playerInfoTabJointCurrent"')
        self.assertNotContains(response, 'id="playerInfoTabJointFinished"')

    @override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
    def test_profile_page_pads_short_trophy_table_without_saving(self):
        profile = self.user.profile
        profile.FCMtournamentTrophies = "[[1,2]]"
        profile.save(update_fields=["FCMtournamentTrophies"])

        response = self.client.get(reverse("playerInfo", args=[self.user.username]))
        self.assertEqual(response.status_code, 200)
        profile.refresh_from_db()
        self.assertEqual(profile.FCMtournamentTrophies, "[[1,2]]")

        profile.FCMtournamentTrophies = json.dumps([[0, 0, 0]] + [[0, 0, 0]] * 8 + [[1, 0, 0]], separators=(",", ":"))
        profile.save(update_fields=["FCMtournamentTrophies"])
        response = self.client.get(reverse("playerInfo", args=[self.user.username]))
        self.assertContains(response, "ROW/images/row_icon.svg")

    @override_settings(GAMES_IN_DEV={"FCM", "ROW"}, SHOW_IN_DEV_GAME_TO={"admin"})
    def test_development_game_discovery_is_hidden_but_players_keep_their_games(self):
        admin = User.objects.create_user(username="admin")
        outsider = User.objects.create_user(username="outsider")
        now = str(int(timezone.now().timestamp() * 1000))
        active_game = Game.objects.create(
            gameCode="ROW", gameName="ROW active visibility test", creator=admin, host=admin,
            gameStatus="ACTIVE", maxPlayers=2, created=now, latestUpdate=now,
        )
        GamePlayer.objects.create(game=active_game, player=admin, seat_order=0)
        GamePlayer.objects.create(game=active_game, player=self.user, seat_order=1, is_current=True)

        waiting_game = Game.objects.create(
            gameCode="ROW", gameName="ROW waiting visibility test", creator=admin, host=admin,
            gameStatus="WAITING", maxPlayers=2, created=now, latestUpdate=now,
        )
        GamePlayer.objects.create(game=waiting_game, player=admin, seat_order=0)
        waiting_game.invitedPlayers.add(outsider)

        available_game = Game.objects.create(
            gameCode="ROW", gameName="ROW available visibility test", creator=admin, host=admin,
            gameStatus="AVAILABLE", maxPlayers=2, created=now, latestUpdate=now,
        )
        available_game.invitedPlayers.add(outsider)

        # Listed account: full development surfaces.
        self.client.force_login(admin)
        self.assertContains(self.client.get(reverse("newGamesPage")), reverse("createROWpage"))
        self.assertContains(self.client.get(reverse("newMiniTournaments")), reverse("createROWminiTournament"))
        index = self.client.get(reverse("index"))
        self.assertContains(index, active_game.gameName)
        self.assertContains(index, waiting_game.gameName)
        self.assertContains(index, available_game.gameName)
        self.assertContains(self.client.get(reverse("playerInfo", args=[admin.username])), 'id="playerStatsDivROW"')
        response = self.client.get(reverse("stats"))
        self.assertEqual(response.context["totalGames"], 1)
        self.assertContains(response, active_game.gameName)
        self.assertContains(response, 'id="winTotalsTotalDivROW"')

        # Unlisted player: sees their own active game and its turn count, not open discovery.
        self.client.force_login(self.user)
        index = self.client.get(reverse("index"))
        self.assertContains(index, active_game.gameName)
        self.assertNotContains(index, waiting_game.gameName)
        self.assertNotContains(index, available_game.gameName)
        self.assertEqual(index.context["myMoveGames"], 1)
        response = self.client.post(
            "/dataCheck/",
            data=json.dumps({"availableCount": 0, "invitationsCount": 0, "myMoveCount": 1}),
            content_type="application/json",
        )
        self.assertJSONEqual(response.content, {"latest": True})
        response = self.client.get(reverse("next_game"), {"current_id": 0, "current_code": "FCM"})
        self.assertRedirects(response, f"/ROW/{active_game.id}/show/", fetch_redirect_response=False)
        self.assertNotContains(self.client.get(reverse("newGamesPage")), reverse("createROWpage"))
        self.assertNotContains(self.client.get(reverse("newMiniTournaments")), reverse("createROWminiTournament"))
        self.assertNotContains(self.client.get(reverse("playerInfo", args=[admin.username])), 'id="playerStatsDivROW"')
        response = self.client.get(reverse("stats"))
        self.assertEqual(response.context["totalGames"], 0)
        self.assertNotContains(response, active_game.gameName)
        self.assertNotContains(response, 'id="winTotalsTotalDivROW"')
        self.assertNotContains(response, 'id="FCM"')
        self.assertContains(response, 'id="winTotalsTotalDivHLC"')

        # Unlisted invitee: sees the invitation, but not the open available game.
        self.client.force_login(outsider)
        index = self.client.get(reverse("index"))
        self.assertNotContains(index, active_game.gameName)
        self.assertContains(index, waiting_game.gameName)
        self.assertNotContains(index, available_game.gameName)
        response = self.client.post(
            "/dataCheck/",
            data=json.dumps({"availableCount": 0, "invitationsCount": 1, "myMoveCount": 0}),
            content_type="application/json",
        )
        self.assertJSONEqual(response.content, {"latest": True})
