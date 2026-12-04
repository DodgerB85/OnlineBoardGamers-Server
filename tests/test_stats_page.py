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

    def test_urr_replaces_ntr_in_the_per_game_list(self):
        response = self.client.get(reverse("stats"))
        codes = [game["gameCode"] for game in response.context["game_stats"]]

        self.assertIn("URR", codes)
        self.assertNotIn("NTR", codes)
        self.assertContains(response, 'id="URR"')
        self.assertContains(response, "urr_icon.png")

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
    def test_development_games_are_visible_only_to_listed_accounts(self):
        admin = User.objects.create_user(username="admin")
        now = str(int(timezone.now().timestamp() * 1000))
        game = Game.objects.create(
            gameCode="ROW", gameName="ROW visibility test", creator=admin, host=admin,
            gameStatus="ACTIVE", maxPlayers=2, created=now, latestUpdate=now,
        )
        GamePlayer.objects.create(game=game, player=admin, seat_order=0, is_current=True)
        GamePlayer.objects.create(game=game, player=self.user, seat_order=1)

        pages = [
            (reverse("newGamesPage"), reverse("createROWpage")),
            (reverse("newMiniTournaments"), reverse("createROWminiTournament")),
            (reverse("index"), game.gameName),
            (reverse("playerInfo", args=[admin.username]), 'id="playerStatsDivROW"'),
        ]
        self.client.force_login(admin)
        for url, marker in pages:
            with self.subTest(url=url, username=admin.username):
                self.assertContains(self.client.get(url), marker)
        response = self.client.get(reverse("stats"))
        self.assertEqual(response.context["totalGames"], 1)
        self.assertContains(response, game.gameName)
        self.assertContains(response, 'id="winTotalsTotalDivROW"')

        self.client.force_login(self.user)
        for url, marker in pages:
            with self.subTest(url=url, username=self.user.username):
                self.assertNotContains(self.client.get(url), marker)
        response = self.client.get(reverse("stats"))
        self.assertEqual(response.context["totalGames"], 0)
        self.assertNotContains(response, game.gameName)
        self.assertNotContains(response, 'id="winTotalsTotalDivROW"')
        self.assertNotContains(response, 'id="FCM"')
        self.assertContains(response, 'id="winTotalsTotalDivHLC"')
