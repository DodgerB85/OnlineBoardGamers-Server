import io
import json
import os
import uuid
from datetime import timedelta
from unittest.mock import patch

import requests
from django.core import mail
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from PIL import Image

from Lobby.bugReports import MAX_STORED_IMAGE_BYTES, build_public_details, clean_image, delete_expired_report_data, deliver_report, image_url, publish_issue
from Lobby.models import BugReport, BugReportImage, Game, GamePlayer, GameWebhook, User


def screenshot(name="screenshot.png"):
    output = io.BytesIO()
    image = Image.new("RGB", (40, 30), "blue")
    image.save(output, "PNG")
    return SimpleUploadedFile(name, output.getvalue(), content_type="image/png")


@override_settings(BUG_REPORT_GITHUB_REPO="owner/repo", BUG_REPORT_GITHUB_TOKEN="test-token")
class BugReportTests(TestCase):
    def setUp(self):
        cache.clear()  # the per-user rate limit outlives each test's database
        self.user = User.objects.create_user("reporter", "private@example.com", "pw")
        User.objects.create_user("admin", "admin@example.com", "pw")
        self.user.profile.discord_id = "123456789012345678"
        self.user.profile.save()
        self.game = Game.objects.create(gameCode="FCM", creator=self.user, host=self.user,
                                        gameStatus="ACTIVE", gameData="PRIVATE-SERVER-STATE")
        GamePlayer.objects.create(game=self.game, player=self.user, seat_order=0, notes="PRIVATE-NOTES")
        self.client.force_login(self.user)
        self.payload = {
            "gameID": self.game.id, "gameData": "PRIVATE-CLIENT-STATE", "kind": "bug",
            "description": "The turn button is stuck. @everyone",
            "privateDetails": "PRIVATE-DETAILS", "postToDiscord": "true",
            "submissionID": str(uuid.uuid4()),
        }

    def submit(self, **changes):
        return self.client.post(reverse("FCM:bugEntry"), {**self.payload, **changes})

    @patch("Lobby.bugReports.async_task")
    def test_submission_snapshots_private_email_and_stores_only_public_content(self, enqueue):
        response = self.submit(screenshots=[screenshot()])
        self.assertEqual(response.status_code, 200)
        report = BugReport.objects.get()
        self.assertEqual(response.json()["reportReference"], str(report.id))
        self.assertEqual(report.title, "FCM issue 1")
        self.assertEqual(report.stage, "RELEASED")
        self.assertTrue(report.post_to_game_discord)
        self.assertEqual(report.images.count(), 1)
        body = enqueue.call_args.args[2]
        for secret in ("PRIVATE-CLIENT-STATE", "PRIVATE-SERVER-STATE", "PRIVATE-NOTES", "PRIVATE-DETAILS", self.user.email):
            self.assertIn(secret, body)
            self.assertIn(secret, report.snapshot)
            self.assertNotIn(secret, report.description + report.public_details)
        self.assertIn(f"Game ID: {self.game.id}", report.public_details)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, "PRIVATE-SERVER-STATE")
        image_response = self.client.get(image_url(report.images.get()))
        self.assertEqual(image_response.status_code, 200)
        self.assertEqual(image_response["Content-Type"], "image/webp")

    @patch("Lobby.bugReports.async_task")
    def test_retrying_submission_does_not_duplicate_report_or_queue(self, enqueue):
        self.assertEqual(self.submit().status_code, 200)
        self.assertEqual(self.submit().status_code, 200)
        self.assertEqual(BugReport.objects.count(), 1)
        enqueue.assert_called_once()

    @patch("Lobby.bugReports.async_task", side_effect=RuntimeError("queue unavailable"))
    def test_queue_failure_rolls_back_report_and_images(self, enqueue):
        with patch("Lobby.views.requests.post"), self.assertRaisesMessage(RuntimeError, "queue unavailable"):
            self.submit(screenshots=[screenshot()])
        self.assertFalse(BugReport.objects.exists())
        self.assertFalse(BugReportImage.objects.exists())

    @patch("Lobby.bugReports.async_task")
    def test_issue_numbers_count_per_game_and_are_never_reused(self, enqueue):
        def submit_title():
            reference = self.submit(submissionID=str(uuid.uuid4())).json()["reportReference"]
            return BugReport.objects.get(pk=reference).title

        self.assertEqual(submit_title(), "FCM issue 1")
        self.assertEqual(submit_title(), "FCM issue 2")
        BugReport.objects.get(title="FCM issue 2").delete()
        self.assertEqual(submit_title(), "FCM issue 3")
        self.game.gameCode = "BUS"
        self.game.save()
        response = self.client.post(reverse("BUS:bugEntry"), {**self.payload, "submissionID": str(uuid.uuid4())})
        self.assertEqual(BugReport.objects.get(pk=response.json()["reportReference"]).title, "BUS issue 1")

    @patch("Lobby.bugReports.async_task")
    def test_image_limits_send_the_report_without_images(self, enqueue):
        for limit in ("MAX_USER_IMAGES_PER_DAY", "MAX_STORED_IMAGES"):
            with self.subTest(limit=limit), patch(f"Lobby.bugReports.{limit}", 1):
                response = self.submit(submissionID=str(uuid.uuid4()), screenshots=[screenshot(), screenshot()])
                self.assertEqual(response.status_code, 200)
                self.assertTrue(response.json()["imagesSkipped"])
        self.assertFalse(BugReportImage.objects.exists())
        response = self.submit(submissionID=str(uuid.uuid4()), screenshots=[screenshot()])
        self.assertFalse(response.json()["imagesSkipped"])
        with patch("Lobby.bugReports.MAX_USER_REPORTS_PER_DAY", 3):
            self.assertEqual(self.submit(submissionID=str(uuid.uuid4())).status_code, 429)

    def test_stored_image_size_is_bounded(self):
        output = io.BytesIO()
        Image.frombytes("RGB", (1200, 1200), os.urandom(1200 * 1200 * 3)).save(output, "PNG")
        self.assertLessEqual(len(output.getvalue()), 5 * 1024 * 1024)
        self.assertLessEqual(len(clean_image(SimpleUploadedFile("noise.png", output.getvalue()))), MAX_STORED_IMAGE_BYTES)

    def test_public_game_data_only_for_games_in_testing_and_without_private_fields(self):
        data = json.dumps({"board": "MAP", "chatData": "SECRET", "seats": [{"notes": "SECRET", "name": "a.b@example.com"}]})
        with override_settings(GAME_STAGES={"FCM": "BETA"}):
            details = build_public_details(self.game, data)
            self.assertIn("MAP", details)
            self.assertNotIn("SECRET", details)
            self.assertNotIn("example.com", details)
            self.assertNotIn("xxxx", build_public_details(self.game, "x" * 50_001))
        with override_settings(GAME_STAGES={"FCM": "RELEASED"}):
            self.assertNotIn("MAP", build_public_details(self.game, data))

    def test_snapshot_is_for_site_admins_only(self):
        url = reverse("bugReportSnapshot", args=[self.make_report(snapshot="PRIVATE-SNAPSHOT").id])
        self.assertEqual(self.client.get(url).status_code, 404)
        self.user.profile.is_site_admin = True
        self.user.profile.save()
        self.assertContains(self.client.get(url), "PRIVATE-SNAPSHOT")
        self.client.force_login(User.objects.create_user("mihai_dev", "dev@example.com", "pw"))
        self.assertContains(self.client.get(url), "PRIVATE-SNAPSHOT")
        self.client.logout()
        self.assertEqual(self.client.get(url).status_code, 302)

    def test_admin_can_open_and_delete_a_report_with_its_images(self):
        report = self.make_report(snapshot="s")
        BugReportImage.objects.create(report=report, data=b"x")
        self.client.force_login(User.objects.create_superuser("root", "root@example.com", "pw"))
        self.assertEqual(self.client.get(reverse("admin:Lobby_bugreport_changelist")).status_code, 200)
        self.assertContains(self.client.get(reverse("admin:Lobby_bugreport_change", args=[report.pk])), "/snapshot/")
        self.client.post(reverse("admin:Lobby_bugreport_delete", args=[report.pk]), {"post": "yes"})
        self.assertFalse(BugReport.objects.exists() or BugReportImage.objects.exists())

    def test_cleanup_drops_only_expired_images_and_diagnostics(self):
        reports = {}
        for days in (29, 31):
            reports[days] = self.make_report(snapshot="s", public_details="d")
            BugReportImage.objects.create(report=reports[days], data=b"x")
            BugReport.objects.filter(pk=reports[days].pk).update(created_at=timezone.now() - timedelta(days=days))
        self.assertEqual(delete_expired_report_data(), (1, 1))
        self.assertEqual(delete_expired_report_data(), (0, 0))
        self.assertEqual(BugReport.objects.count(), 2)
        self.assertEqual(BugReportImage.objects.get().report_id, reports[29].id)
        self.assertEqual(BugReport.objects.get(pk=reports[29].pk).snapshot, "s")
        self.assertEqual(BugReport.objects.get(pk=reports[31].pk).snapshot, "")

    def test_validation_rejects_bad_fields_and_images(self):
        for change in ({"kind": "other"}, {"description": " "},
                       {"description": "x" * 5001}, {"privateDetails": "x" * 5001},
                       {"screenshots": [screenshot() for index in range(4)]}):
            with self.subTest(change=list(change)):
                with patch("Lobby.gameViewHelpers.is_rate_limited", return_value=False):
                    self.assertEqual(self.submit(**change).status_code, 400)
        with self.assertRaises(ValueError):
            clean_image(SimpleUploadedFile("fake.png", b"<svg></svg>", content_type="image/png"))
        with self.assertRaises(ValueError):
            clean_image(SimpleUploadedFile("large.png", b"x" * (5 * 1024 * 1024 + 1)))
        self.assertFalse(BugReport.objects.exists())

    def test_image_metadata_is_removed(self):
        output = io.BytesIO()
        image = Image.new("RGB", (20, 20))
        exif = Image.Exif()
        exif[270] = "PRIVATE-EXIF"
        image.save(output, "JPEG", exif=exif)
        cleaned = clean_image(SimpleUploadedFile("private-name.jpg", output.getvalue()))
        self.assertNotIn(b"PRIVATE-EXIF", cleaned)
        with Image.open(io.BytesIO(cleaned)) as result:
            self.assertEqual(result.format, "WEBP")
            self.assertFalse(result.getexif())

    def test_form_options_and_authentication(self):
        options = self.client.get(reverse("bugReportOptions")).json()
        self.assertNotIn("hasDiscord", options)
        self.assertEqual(options["labels"]["postToDiscord"], "Post to discord to improve response time")
        self.assertNotIn("mention", options["labels"])
        self.assertNotIn("consent", options["labels"])
        self.assertIn("Public Description", options["labels"]["publicDescription"])
        self.assertIn("addImages", options["labels"])
        self.assertIn("imageTooMany", options["labels"])
        self.assertIn("imageBadType", options["labels"])
        self.assertIn("imageTooLarge", options["labels"])
        self.assertNotIn("title", options["labels"])
        self.client.logout()
        self.assertEqual(self.submit().status_code, 302)
        self.assertEqual(self.client.get(reverse("bugReportOptions")).status_code, 302)

    @patch("Lobby.bugReports.async_task")
    def test_suggestion_and_rate_limit(self, enqueue):
        response = self.submit(kind="suggestion", postToDiscord="false")
        self.assertEqual(response.status_code, 200)
        report = BugReport.objects.get()
        self.assertEqual(report.kind, "suggestion")
        self.assertFalse(report.post_to_game_discord)
        with patch("Lobby.gameViewHelpers.is_rate_limited", return_value=True):
            self.assertEqual(self.submit().status_code, 429)

    def make_report(self, **changes):
        return BugReport.objects.create(reporter=self.user, game_code="FCM", game_id=self.game.id,
                                        stage="BETA", kind="bug", title="FCM issue 1",
                                        description=self.payload["description"], **changes)

    @patch("Lobby.bugReports.requests.post")
    @patch("Lobby.bugReports.requests.get")
    def test_github_payload_is_public_and_labeled(self, get, post):
        report = self.make_report(public_details="Turn: 4", snapshot="PRIVATE-SNAPSHOT")
        BugReportImage.objects.create(report=report, data=clean_image(screenshot()))
        get.return_value.json.return_value = []
        post.return_value.json.return_value = {"html_url": "https://github.com/owner/repo/issues/1"}
        self.assertEqual(publish_issue(report), "https://github.com/owner/repo/issues/1")
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload["labels"], ["bug", "game:FCM", "stage:beta", "needs-triage"])
        self.assertIn(image_url(report.images.get()), payload["body"])
        self.assertIn("Turn: 4", payload["body"])
        self.assertIn(f"/bugReports/{report.id}/snapshot/", payload["body"])
        self.assertEqual(payload["title"], report.title)
        self.assertNotIn("@everyone", payload["body"])
        for secret in (self.user.email, "PRIVATE-", f"/FCM/{self.game.id}/show/"):
            self.assertNotIn(secret, str(payload))

    @patch("Lobby.bugReports.requests.post")
    @patch("Lobby.bugReports.requests.get")
    def test_github_retry_finds_previously_created_issue(self, get, post):
        report = self.make_report()
        get.return_value.json.return_value = [{"body": f"<!-- obg-report:{report.id} -->", "html_url": "https://github.com/owner/repo/issues/1"}]
        self.assertEqual(publish_issue(report), "https://github.com/owner/repo/issues/1")
        post.assert_not_called()

    @patch("Lobby.bugReports.publish_issue", return_value="https://github.com/owner/repo/issues/1")
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage", return_value=True)
    def test_delivery_always_posts_to_website_channel_without_mentions(self, discord, github):
        report = self.make_report(post_to_game_discord=True)
        deliver_report(str(report.id), "PRIVATE-EMAIL-DIAGNOSTICS")
        self.assertIn("PRIVATE-EMAIL-DIAGNOSTICS", mail.outbox[0].body)
        self.assertIn("https://github.com/owner/repo/issues/1", mail.outbox[0].body)
        message = discord.call_args.args[0]
        self.assertNotIn("PRIVATE-", message)
        self.assertIn(f"https://www.onlineboardgamers.com/FCM/{self.game.id}/show/", message)
        self.assertIn("Reported by a player", message)
        self.assertNotIn("<@", message)
        self.assertEqual(discord.call_args.kwargs, {"webhook_key": "WEBHOOK_BUG_REPORTS"})
        deliver_report(str(report.id), "PRIVATE-EMAIL-DIAGNOSTICS")
        self.assertEqual(len(mail.outbox), 1)
        discord.assert_called_once()
        github.assert_called_once()

    @patch("Lobby.bugReports.publish_issue", side_effect=requests.Timeout)
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage", return_value=True)
    def test_github_failure_does_not_block_email_or_discord(self, discord, github):
        report = self.make_report()
        with self.assertRaisesMessage(RuntimeError, "GitHub:"):
            deliver_report(str(report.id), "private diagnostic snapshot")
        self.assertEqual(len(mail.outbox), 1)
        discord.assert_called_once()
        self.assertEqual(discord.call_args.kwargs, {"webhook_key": "WEBHOOK_BUG_REPORTS"})

    @patch("Lobby.bugReports.publish_issue", return_value="https://github.com/owner/repo/issues/1")
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage", return_value=True)
    def test_checked_report_also_posts_to_dedicated_game_channel(self, discord, github):
        report = self.make_report(post_to_game_discord=True)
        webhook = GameWebhook.objects.create(gameCode="FCM", url="https://discord.com/api/webhooks/1/test")
        deliver_report(str(report.id), "private diagnostic snapshot")
        self.assertEqual([call.kwargs for call in discord.call_args_list], [
            {"webhook_key": "WEBHOOK_BUG_REPORTS"},
            {"webhook_url": webhook.url},
        ])
        self.assertEqual(discord.call_args_list[0].args[0], discord.call_args_list[1].args[0])
        report.refresh_from_db()
        self.assertTrue(report.discord_sent)
        self.assertTrue(report.game_discord_sent)

    @patch("Lobby.bugReports.publish_issue", return_value="https://github.com/owner/repo/issues/1")
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage", return_value=True)
    def test_unchecked_report_skips_dedicated_game_channel(self, discord, github):
        report = self.make_report(post_to_game_discord=False)
        GameWebhook.objects.create(gameCode="FCM", url="https://discord.com/api/webhooks/1/test")
        deliver_report(str(report.id), "private diagnostic snapshot")
        self.assertEqual(discord.call_args.kwargs, {"webhook_key": "WEBHOOK_BUG_REPORTS"})

    @patch("Lobby.bugReports.publish_issue", return_value="https://github.com/owner/repo/issues/1")
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage", side_effect=[True, False, True])
    def test_dedicated_discord_failure_retries_only_that_channel(self, discord, github):
        report = self.make_report(post_to_game_discord=True)
        webhook = GameWebhook.objects.create(gameCode="FCM", url="https://discord.com/api/webhooks/1/test")
        with self.assertRaisesMessage(RuntimeError, "Game Discord:"):
            deliver_report(str(report.id), "private diagnostic snapshot")
        deliver_report(str(report.id), "private diagnostic snapshot")
        self.assertEqual(len(mail.outbox), 1)
        github.assert_called_once()
        self.assertEqual([call.kwargs for call in discord.call_args_list], [
            {"webhook_key": "WEBHOOK_BUG_REPORTS"},
            {"webhook_url": webhook.url},
            {"webhook_url": webhook.url},
        ])

    @patch("Lobby.bugReports.publish_issue", return_value="https://github.com/owner/repo/issues/1")
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage", return_value=True)
    def test_email_failure_retries_email_without_reposting_issue_or_discord(self, discord, github):
        report = self.make_report()
        with patch("Lobby.bugReports.send_mail", side_effect=RuntimeError("mail unavailable")):
            with self.assertRaisesMessage(RuntimeError, "Email:"):
                deliver_report(str(report.id), "private diagnostic snapshot")
        deliver_report(str(report.id), "private diagnostic snapshot")
        self.assertEqual(len(mail.outbox), 1)
        discord.assert_called_once()
        github.assert_called_once()

    @override_settings(DEBUG=True)
    @patch("Lobby.bugReports.requests.post")
    @patch("Lobby.bugReports.requests.get")
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage")
    def test_debug_skips_github_and_discord_webhooks(self, discord, get, post):
        report = self.make_report()
        self.assertEqual(publish_issue(report), "")
        deliver_report(str(report.id), "private diagnostic snapshot")
        get.assert_not_called()
        post.assert_not_called()
        discord.assert_not_called()
        self.assertEqual(BugReport.objects.get().github_url, "")
        self.assertEqual(len(mail.outbox), 1)

    @override_settings(BUG_REPORT_GITHUB_REPO="", BUG_REPORT_GITHUB_TOKEN="")
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage", return_value=True)
    @patch("Lobby.bugReports.requests.post")
    def test_unconfigured_github_preserves_email_and_discord(self, post, discord):
        report = self.make_report()
        deliver_report(str(report.id), "private diagnostic snapshot")
        post.assert_not_called()
        self.assertEqual(len(mail.outbox), 1)
        self.assertTrue(BugReport.objects.get().discord_sent)
