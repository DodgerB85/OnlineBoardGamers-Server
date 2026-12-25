import socket
from unittest.mock import patch

from django.test import SimpleTestCase

from Lobby.sharedFunctions.sharedRefs import SR_valid_webhook_url


def _addrinfo(*addresses):
    infos = []
    for address in addresses:
        family = socket.AF_INET6 if ":" in address else socket.AF_INET
        sockaddr = (address, 443, 0, 0) if family == socket.AF_INET6 else (address, 443)
        infos.append((family, socket.SOCK_STREAM, 6, "", sockaddr))
    return infos


def _public_addrinfo():
    return _addrinfo("93.184.216.34")


class WebhookUrlTests(SimpleTestCase):
    def test_discord_urls(self):
        self.assertTrue(SR_valid_webhook_url("DC", "https://discord.com/api/webhooks/1/abc"))
        self.assertTrue(SR_valid_webhook_url("DC", "https://discordapp.com/api/webhooks/1/abc"))
        self.assertFalse(SR_valid_webhook_url("DC", "http://discord.com/api/webhooks/1/abc"))
        self.assertFalse(SR_valid_webhook_url("DC", "https://discord.com@evil.example/api/webhooks/1/abc"))
        self.assertFalse(SR_valid_webhook_url("DC", "https://evil.example/api/webhooks/1/abc"))
        self.assertFalse(SR_valid_webhook_url("DC", "https://discord.com/not-a-webhook"))

    def test_slack_urls(self):
        self.assertTrue(SR_valid_webhook_url("SL", "https://hooks.slack.com/services/T/B/X"))
        self.assertFalse(SR_valid_webhook_url("SL", "https://hooks.slack.com@evil.example/services/T/B/X"))
        self.assertFalse(SR_valid_webhook_url("SL", "https://evil.example/services/T/B/X"))

    def test_other_type_is_rejected(self):
        self.assertFalse(SR_valid_webhook_url("XX", "https://example.com/hook"))

    @patch("Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo", return_value=_public_addrinfo())
    def test_custom_https_url_with_public_address(self, mock_resolve):
        self.assertTrue(SR_valid_webhook_url("OT", "https://ntfy.sh/my-topic"))
        self.assertTrue(SR_valid_webhook_url("OT", "https://ntfy.sh:443/my-topic"))
        mock_resolve.assert_called_with("ntfy.sh", 443, type=socket.SOCK_STREAM)

    @patch("Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo", return_value=_public_addrinfo())
    def test_custom_url_requires_https_without_credentials_or_custom_port(self, mock_resolve):
        self.assertFalse(SR_valid_webhook_url("OT", "http://ntfy.sh/my-topic"))
        self.assertFalse(SR_valid_webhook_url("OT", "https://user:pass@ntfy.sh/my-topic"))
        self.assertFalse(SR_valid_webhook_url("OT", "https://ntfy.sh:8443/my-topic"))
        self.assertFalse(SR_valid_webhook_url("OT", "not a url"))
        mock_resolve.assert_not_called()

    @patch("Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo")
    def test_custom_url_rejects_non_global_addresses(self, mock_resolve):
        for address in ("127.0.0.1", "10.0.0.5", "192.168.1.10", "169.254.169.254", "::1", "0.0.0.0"):
            mock_resolve.return_value = _addrinfo(address)
            self.assertFalse(SR_valid_webhook_url("OT", "https://ntfy.sh/my-topic"), address)

    @patch("Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo")
    def test_custom_url_rejects_mixed_public_and_private_addresses(self, mock_resolve):
        mock_resolve.return_value = _addrinfo("93.184.216.34", "127.0.0.1")
        self.assertFalse(SR_valid_webhook_url("OT", "https://ntfy.sh/my-topic"))

    @patch("Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo", side_effect=socket.gaierror)
    def test_custom_url_rejects_unresolvable_host(self, mock_resolve):
        self.assertFalse(SR_valid_webhook_url("OT", "https://ntfy.sh/my-topic"))

    @patch("Lobby.sharedFunctions.sharedRefs.socket.getaddrinfo", return_value=[])
    def test_custom_url_rejects_empty_dns_answer(self, mock_resolve):
        self.assertFalse(SR_valid_webhook_url("OT", "https://ntfy.sh/my-topic"))
