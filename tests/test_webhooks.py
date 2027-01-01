import json
import socket
from types import SimpleNamespace
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.urls import reverse

from Lobby.models import Profile, User
from Lobby.sharedFunctions.sharedNotifications import SN_sendWebhooks


def _addrinfo(*addresses):
    infos = []
    for address in addresses:
        family = socket.AF_INET6 if ":" in address else socket.AF_INET
        sockaddr = (address, 443, 0, 0) if family == socket.AF_INET6 else (address, 443)
        infos.append((family, socket.SOCK_STREAM, 6, "", sockaddr))
    return infos


PUBLIC_ADDRINFO = _addrinfo("93.184.216.34")


class OtherWebhookViewTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("webhook-user", "webhook@example.com", "pw")
        self.client.force_login(self.user)

    @patch(
        "Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo",
        return_value=PUBLIC_ADDRINFO,
    )
    def test_add_other_webhook(self, mock_resolve):
        response = self.client.post(
            reverse("addWebhook"),
            {
                "webhookType": "OT",
                "webhookURL": "https://ntfy.sh/my-topic",
                "webhookUserID": "ignored",
            },
        )

        self.assertEqual(response.status_code, 302)
        profile = Profile.objects.get(user=self.user)
        self.assertEqual(json.loads(profile.webhooks), [["OT", "https://ntfy.sh/my-topic", ""]])

    @patch(
        "Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo",
        return_value=_addrinfo("127.0.0.1"),
    )
    def test_add_other_webhook_rejects_private_address(self, mock_resolve):
        response = self.client.post(
            reverse("addWebhook"),
            {"webhookType": "OT", "webhookURL": "https://ntfy.sh/my-topic"},
        )

        self.assertEqual(response.status_code, 302)
        profile = Profile.objects.get(user=self.user)
        self.assertIsNone(profile.webhooks)

    @patch("Lobby.views.requests.post")
    @patch(
        "Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo",
        return_value=PUBLIC_ADDRINFO,
    )
    def test_test_other_webhook_posts_plain_text(self, mock_resolve, mock_post):
        response = self.client.put(
            reverse("testWebhook"),
            data=json.dumps({"notification": ["Other", "https://ntfy.sh/my-topic", ""]}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"response": "ok", "type": 0})
        args, kwargs = mock_post.call_args
        self.assertEqual(args[0], "https://ntfy.sh/my-topic")
        self.assertTrue(kwargs["data"].startswith(b"This is a test message from Online Board Gamers"))
        self.assertEqual(kwargs["headers"]["Content-Type"], "text/plain; charset=utf-8")
        self.assertFalse(kwargs["allow_redirects"])

    @patch("Lobby.views.requests.post")
    @patch(
        "Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo",
        return_value=_addrinfo("169.254.169.254"),
    )
    def test_test_other_webhook_rejects_private_address(self, mock_resolve, mock_post):
        response = self.client.put(
            reverse("testWebhook"),
            data=json.dumps({"notification": ["Other", "https://ntfy.sh/my-topic", ""]}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("errorMessage", response.json())
        mock_post.assert_not_called()


class DiscordWebhookViewTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("discord-webhook-user", "dw@example.com", "pw")
        self.client.force_login(self.user)

    @patch("Lobby.views.requests.post")
    def test_test_discord_webhook_rejects_failed_response(self, mock_post):
        mock_post.return_value.ok = False
        response = self.client.put(
            reverse("testWebhook"),
            data=json.dumps({"notification": ["Discord", "https://discord.com/api/webhooks/123/token", ""]}),
            content_type="application/json",
        )

        self.assertIn("errorMessage", response.json())
        self.assertEqual(
            mock_post.call_args.kwargs["json"],
            {"content": "This is a test message from Online Board Gamers"},
        )

    @patch("Lobby.views.requests.post")
    def test_test_discord_webhook_accepts_ok_response(self, mock_post):
        mock_post.return_value.ok = True
        response = self.client.put(
            reverse("testWebhook"),
            data=json.dumps({"notification": ["Discord", "https://discord.com/api/webhooks/123/token", ""]}),
            content_type="application/json",
        )

        self.assertEqual(response.json(), {"response": "ok", "type": 0})


@override_settings(DEBUG=False)
class OtherWebhookDeliveryTests(TestCase):
    @patch("Lobby.sharedFunctions.sharedNotifications.config", return_value=False)
    @patch(
        "Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo",
        return_value=PUBLIC_ADDRINFO,
    )
    @patch("Lobby.sharedFunctions.sharedNotifications.requests.Session.post")
    def test_send_other_webhook_as_plain_text(self, mock_post, mock_resolve, mock_config):
        profile = SimpleNamespace(webhooks='[["OT","https://ntfy.sh/my-topic",""]]')

        SN_sendWebhooks(profile, "It is your turn", "Click here", "https://www.OnlineBoardGamers.com/FCM/1/show/")

        args, kwargs = mock_post.call_args
        self.assertEqual(args[0], "https://ntfy.sh/my-topic")
        self.assertEqual(
            kwargs["data"],
            b"It is your turn\nClick here: https://www.OnlineBoardGamers.com/FCM/1/show/",
        )
        self.assertEqual(kwargs["headers"]["Content-Type"], "text/plain; charset=utf-8")
        self.assertEqual(kwargs["timeout"], 10)
        self.assertFalse(kwargs["allow_redirects"])

    @patch("Lobby.sharedFunctions.sharedNotifications.config", return_value=False)
    @patch(
        "Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo",
        return_value=_addrinfo("127.0.0.1"),
    )
    @patch("Lobby.sharedFunctions.sharedNotifications.requests.Session.post")
    def test_send_other_webhook_skips_private_address(self, mock_post, mock_resolve, mock_config):
        profile = SimpleNamespace(webhooks='[["OT","https://ntfy.sh/my-topic",""]]')

        SN_sendWebhooks(profile, "It is your turn", "Click here", "https://www.OnlineBoardGamers.com/FCM/1/show/")

        mock_post.assert_not_called()
