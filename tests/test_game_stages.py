import tempfile
import time
from pathlib import Path
from unittest.mock import patch

from django.conf import settings
from django.core.exceptions import ValidationError
from django.test import TestCase, override_settings
from django.urls import reverse

from Lobby.models import Game, GameWebhook, User
from Lobby.sharedFunctions.sharedNotifications import SN_sendBugReportEmail
from OnlineBoardGamers.settings import game_stage

HOOK = "https://discord.com/api/webhooks/1/abc"


class GameStageFileTests(TestCase):
    def test_status_is_read_and_anything_unclear_is_alpha(self):
        with tempfile.TemporaryDirectory() as folder:
            game_dir = Path(folder)
            self.assertEqual(game_stage(game_dir), "ALPHA")
            for text, stage in (("", "ALPHA"), ("STATUS=BTEA", "ALPHA"), ("status=beta\n", "BETA"), ("STATUS=RELEASED", "RELEASED")):
                (game_dir / ".in-dev.txt").write_text(text)
                self.assertEqual(game_stage(game_dir), stage, text)


@override_settings(DEBUG=False, SHOW_IN_DEV_GAME_TO={"tester"})
class CreatePageStageTests(TestCase):
    def page(self, username):
        self.client.force_login(User.objects.create_user(username=username, password="pw"))
        return self.client.get(reverse("newGamesPage"))

    def test_every_listed_game_has_one_tile_and_alpha_is_hidden(self):
        page = self.page("player")
        for code, stage in settings.GAME_STAGES.items():
            if code != "TGT":  # study engine, no create page
                self.assertContains(page, f'href="{reverse(f"create{code}page")}"', count=0 if stage == "ALPHA" else 1)
        self.assertNotContains(page, "Alpha games")

        released, beta = page.content.decode().split("Beta games")
        self.assertIn(reverse("createFCMpage"), released)
        self.assertIn(reverse("createPPFpage"), beta)

    def test_beta_games_show_only_on_the_create_page_and_in_the_lobby(self):
        self.assertNotContains(self.client.get(reverse("index")), "Pax Pamir")  # home page
        self.assertContains(self.page("player"), reverse("createJCSpage"))
        for name in ("newMiniTournaments", "lobbyHelp", "about", "stats"):
            self.assertNotContains(self.client.get(reverse(name)), "Pax Pamir", msg_prefix=name)

        host = User.objects.create_user(username="host", password="pw")
        now = int(time.time() * 1000)
        for code in ("PPF", "NTR"):
            Game.objects.create(gameCode=code, gameName=f"open {code} game", creator=host, host=host, gameStatus="AVAILABLE", maxPlayers=2, created=now, latestUpdate=now)
        lobby = self.client.get(reverse("index"))
        self.assertContains(lobby, "open PPF game")
        self.assertNotContains(lobby, "open NTR game")
        self.assertContains(lobby, 'class="beta-ribbon"', count=1)
        self.assertContains(lobby, 'betaGame"', count=2)  # hidden square view and list row
        self.assertContains(lobby, "betaGameConfirmDiv")
        counts = {"availableCount": 1, "invitationsCount": 0, "myMoveCount": 0}
        self.assertJSONEqual(self.client.post("/dataCheck/", counts, content_type="application/json").content, {"latest": True})

    def test_testers_see_alpha_games(self):
        self.assertContains(self.page("tester"), reverse("createNTRpage"))

    def test_beta_create_pages_warn_games_are_deleted_before_launch(self):
        User.objects.create_user(username="SHADOW", password="pw")
        self.client.force_login(User.objects.create_user(username="player2", password="pw"))
        for name in ("createPPFpage", "createJCSpage"):
            page = self.client.get(reverse(name))
            self.assertContains(page, "BETA release - Updates may break Games - Games will be deleted before launch", msg_prefix=name)
        self.assertNotContains(self.client.get(reverse("createFCMpage")), "BETA release")


class GameWebhookTests(TestCase):
    def setUp(self):
        User.objects.create_user("admin", "admin@example.com", "pw")

    def send(self, sent_ok=True, description="x"):
        with patch("Lobby.sharedFunctions.sharedNotifications.SN_sendAdminErrorMessage", return_value=sent_ok) as send:
            SN_sendBugReportEmail("user", "u@example.com", "PPF", 1, "", description, "", "")
        return send.call_args_list

    def test_report_goes_to_the_game_channel_with_shared_fallback(self):
        self.assertEqual([c.kwargs for c in self.send()], [{"webhook_key": "WEBHOOK_BUG_REPORTS"}])
        GameWebhook.objects.create(gameCode="PPF", url=HOOK)
        self.assertEqual([c.kwargs for c in self.send()], [{"webhook_url": HOOK}])
        self.assertEqual([c.kwargs for c in self.send(sent_ok=False)], [{"webhook_url": HOOK}, {"webhook_key": "WEBHOOK_BUG_REPORTS"}])

    def test_long_report_fits_a_discord_message(self):
        self.assertLessEqual(len(self.send(description="x" * 5000)[0].args[0]), 2000)

    def test_only_discord_webhook_urls_are_accepted(self):
        GameWebhook(gameCode="PPF", url=HOOK).full_clean()
        with self.assertRaises(ValidationError):
            GameWebhook(gameCode="PPF", url="https://example.com/api/webhooks/1/abc").full_clean()
