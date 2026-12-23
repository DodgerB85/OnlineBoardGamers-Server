import io
import uuid
from unittest.mock import patch

import requests
from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.urls import reverse
from PIL import Image

from Lobby.bugReports import clean_image, deliver_report, image_url, publish_issue
from Lobby.models import BugReport, BugReportImage, Game, GamePlayer, GameWebhook, User


def screenshot(name="screenshot.png"):
    output = io.BytesIO()
    image = Image.new("RGB", (40, 30), "blue")
    image.save(output, "PNG")
    return SimpleUploadedFile(name, output.getvalue(), content_type="image/png")


@override_settings(BUG_REPORT_GITHUB_REPO="owner/repo", BUG_REPORT_GITHUB_TOKEN="test-token")
class BugReportTests(TestCase):
    def setUp(self):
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
            "privateDetails": "PRIVATE-DETAILS", "publicConsent": "true", "mentionReporter": "true",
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
        self.assertEqual(report.title, "The turn button is stuck. @everyone")
        self.assertEqual(report.stage, "RELEASED")
        self.assertEqual(report.images.count(), 1)
        body = enqueue.call_args.args[2]
        for secret in ("PRIVATE-CLIENT-STATE", "PRIVATE-SERVER-STATE", "PRIVATE-NOTES", "PRIVATE-DETAILS", self.user.email):
            self.assertIn(secret, body)
            self.assertNotIn(secret, report.description)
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
    def test_merged_public_description_derives_title(self, enqueue):
        description = "First line of the report.\nSecond line with detail."
        self.assertEqual(self.submit(description=description).status_code, 200)
        report = BugReport.objects.get()
        self.assertEqual(report.description, description)
        self.assertEqual(report.title, "First line of the report. Second line with detail.")

    def test_validation_rejects_missing_consent_bad_fields_and_images(self):
        for change in ({"publicConsent": "false"}, {"kind": "other"}, {"description": " "},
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
        self.assertTrue(options["hasDiscord"])
        self.assertIn("Public Description", options["labels"]["publicDescription"])
        self.assertNotIn("title", options["labels"])
        self.client.logout()
        self.assertEqual(self.submit().status_code, 302)
        self.assertEqual(self.client.get(reverse("bugReportOptions")).status_code, 302)

    @patch("Lobby.bugReports.async_task")
    def test_suggestion_and_rate_limit(self, enqueue):
        response = self.submit(kind="suggestion")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(BugReport.objects.get().kind, "suggestion")
        with patch("Lobby.gameViewHelpers.is_rate_limited", return_value=True):
            self.assertEqual(self.submit().status_code, 429)

    def make_report(self, **changes):
        return BugReport.objects.create(reporter=self.user, game_code="FCM", game_id=self.game.id,
                                        stage="BETA", kind="bug", title=self.payload["description"][:150],
                                        description=self.payload["description"], **changes)

    @patch("Lobby.bugReports.requests.post")
    @patch("Lobby.bugReports.requests.get")
    def test_github_payload_is_public_and_labeled(self, get, post):
        report = self.make_report()
        BugReportImage.objects.create(report=report, data=clean_image(screenshot()))
        get.return_value.json.return_value = []
        post.return_value.json.return_value = {"html_url": "https://github.com/owner/repo/issues/1"}
        self.assertEqual(publish_issue(report), "https://github.com/owner/repo/issues/1")
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload["labels"], ["bug", "game:FCM", "stage:beta", "needs-triage"])
        self.assertIn(image_url(report.images.get()), payload["body"])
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
    def test_delivery_keeps_diagnostics_in_email_and_mentions_only_reporter(self, discord, github):
        report = self.make_report(mention_reporter=True)
        deliver_report(str(report.id), "PRIVATE-EMAIL-DIAGNOSTICS")
        self.assertIn("PRIVATE-EMAIL-DIAGNOSTICS", mail.outbox[0].body)
        self.assertIn("https://github.com/owner/repo/issues/1", mail.outbox[0].body)
        message = discord.call_args.args[0]
        self.assertNotIn("PRIVATE-", message)
        self.assertIn("<@123456789012345678>", message)
        self.assertEqual(discord.call_args.kwargs["mention_user_id"], self.user.profile.discord_id)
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
        self.assertIsNone(discord.call_args.kwargs["mention_user_id"])

    @patch("Lobby.bugReports.publish_issue", return_value="https://github.com/owner/repo/issues/1")
    @patch("Lobby.bugReports.SN_sendAdminErrorMessage", side_effect=[False, True])
    def test_discord_uses_per_game_channel_with_shared_fallback(self, discord, github):
        report = self.make_report()
        webhook = GameWebhook.objects.create(gameCode="FCM", url="https://discord.com/api/webhooks/1/test")
        deliver_report(str(report.id), "private diagnostic snapshot")
        self.assertEqual(discord.call_args_list[0].kwargs["webhook_url"], webhook.url)
        self.assertEqual(discord.call_args_list[1].kwargs["webhook_key"], "WEBHOOK_BUG_REPORTS")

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
