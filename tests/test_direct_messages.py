from datetime import timedelta
from unittest.mock import patch

from django.contrib.messages import get_messages
from django.core import mail
from django.core.cache import cache
from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from Lobby.directMessages import RETENTION_DAYS, delete_expired_messages
from Lobby.models import DirectMessage, User


class DirectMessageTests(TestCase):
    def setUp(self):
        cache.clear()  # the send limit outlives each test's database
        self.alice = User.objects.create_user("alice", password="pw")
        self.bob = User.objects.create_user("bob", password="pw")
        self.client.force_login(self.alice)

    def send_to(self, username, body="Fancy a game?"):
        return self.client.post(reverse("conversation", args=[username]), {"body": body})

    def test_lobby_and_inbox_announce_a_message_until_it_is_opened(self):
        self.send_to("bob")
        self.client.force_login(self.bob)
        self.assertContains(self.client.get(reverse("index")), "You have 1 unread message.")
        self.assertContains(self.client.get(reverse("inbox")), "1 unread")

        self.assertContains(self.client.get(reverse("conversation", args=["alice"])), "Fancy a game?")
        self.assertNotContains(self.client.get(reverse("index")), "unread message")
        self.assertNotContains(self.client.get(reverse("inbox")), "1 unread")

    def test_open_lobby_picks_up_a_new_message(self):
        before = self.client.get(reverse("lobbyFragment")).json()
        DirectMessage.objects.create(sender=self.bob, recipient=self.alice, body="Hi")
        after = self.client.get(reverse("lobbyFragment")).json()
        self.assertNotEqual(before["fingerprint"], after["fingerprint"])
        self.assertIn("You have 1 unread message.", after["messageBanner"])

    def test_other_players_cannot_see_a_conversation(self):
        self.send_to("bob")
        self.client.force_login(User.objects.create_user("carol", password="pw"))
        self.assertContains(self.client.get(reverse("inbox")), "No messages yet")
        for username in ("alice", "bob"):
            self.assertNotContains(self.client.get(reverse("conversation", args=[username])), "Fancy a game?")

    def test_blacklisting_stops_messages_in_both_directions(self):
        self.alice.profile.blacklistedPlayers.add(self.bob)
        self.send_to("bob")
        self.client.force_login(self.bob)
        self.send_to("alice")
        self.assertFalse(DirectMessage.objects.exists())

    def test_game_chat_reads_and_sends_the_same_conversation(self):
        url = reverse("conversationData", args=["bob"])
        for body in ("x" * 2001, " ", None, 5):
            self.assertEqual(self.client.post(url, {"body": body}, content_type="application/json").status_code, 400)
        self.assertEqual(self.client.post(url, "[", content_type="application/json").status_code, 400)
        sent = self.client.post(url, {"body": "<i>Deal?</i>"}, content_type="application/json").json()
        self.assertEqual([(name, body) for name, _, body in sent["messages"]], [("alice", "<i>Deal?</i>")])
        to_self = self.client.post(reverse("conversationData", args=["alice"]), {"body": "hi"}, content_type="application/json")
        self.assertEqual(to_self.status_code, 400)
        self.assertFalse(DirectMessage.objects.get().is_read)  # reading your own message is not reading it

        self.client.force_login(User.objects.create_user("carol", password="pw"))
        for username in ("alice", "bob"):
            self.assertEqual(self.client.get(reverse("conversationData", args=[username])).json()["messages"], [])
        self.assertFalse(DirectMessage.objects.get().is_read)
        self.client.force_login(self.bob)
        self.assertEqual(self.client.get(reverse("conversationData", args=["alice"])).json(), {**sent, "blocked": False})
        self.assertTrue(DirectMessage.objects.get().is_read)

    def test_game_chat_obeys_the_blacklist_and_the_shared_send_limit(self):
        self.alice.profile.blacklistedPlayers.add(self.bob)
        for user, partner in ((self.alice, "bob"), (self.bob, "alice")):
            self.client.force_login(user)
            url = reverse("conversationData", args=[partner])
            self.assertEqual(self.client.post(url, {"body": "hi"}, content_type="application/json").status_code, 403)
            self.assertTrue(self.client.get(url).json()["blocked"])
        self.assertFalse(DirectMessage.objects.exists())
        self.alice.profile.blacklistedPlayers.clear()
        cache.set(f"directMessage:{self.bob.id}", 100, 60)
        self.assertEqual(self.client.post(url, {"body": "hi"}, content_type="application/json").status_code, 429)

    def test_empty_and_overlong_messages_are_rejected(self):
        for body in (" ", "x" * 2001):
            self.assertEqual(self.send_to("bob", body).status_code, 200)
        self.assertFalse(DirectMessage.objects.exists())

    def test_cleanup_deletes_only_expired_messages(self):
        for days_old in (RETENTION_DAYS - 1, RETENTION_DAYS + 1):
            message = DirectMessage.objects.create(sender=self.alice, recipient=self.bob, body=f"{days_old} days old")
            # auto_now_add ignores a date passed to create()
            DirectMessage.objects.filter(pk=message.pk).update(sent_at=timezone.now() - timedelta(days=days_old))
        self.assertEqual(delete_expired_messages(), 1)
        self.assertEqual(DirectMessage.objects.get().body, f"{RETENTION_DAYS - 1} days old")

    def test_player_page_links_to_messages(self):
        for username, link in (("alice", reverse("inbox")), ("bob", reverse("conversation", args=["bob"]))):
            self.assertContains(self.client.get(reverse("playerInfo", args=[username])), f'href="{link}"')
        self.assertContains(self.client.get(reverse("playerInfo", args=["nobody"])), "Player does not exist")

    def test_messages_require_login(self):
        self.client.logout()
        for url in (reverse("inbox"), reverse("conversation", args=["bob"])):
            self.assertRedirects(self.client.get(url), f"{reverse('myLogin')}?next={url}", fetch_redirect_response=False)

    def test_top_bar_message_link_shows_unread_count(self):
        page = self.client.get(reverse("about"))
        self.assertContains(page, 'id="topBarMessages"')
        content = page.content.decode()
        self.assertLess(content.find('id="topBarMessages"'), content.find('id="langSelectLoggedIn"'))
        self.assertNotContains(page, "topBarMessageCount")
        self.send_to("bob")
        self.client.force_login(self.bob)
        page = self.client.get(reverse("about"))
        self.assertContains(page, "hasUnreadMessages")
        self.assertContains(page, '<span class="topBarMessageCount" aria-hidden="true">1</span>')
        self.assertContains(page, 'aria-label="Messages, 1 unread"')
        self.assertContains(self.client.get(reverse("conversation", args=["alice"])), 'id="topBarMessages"')
        page = self.client.get(reverse("about"))
        self.assertNotContains(page, "topBarMessageCount")

    def test_cannot_message_yourself(self):
        url = reverse("conversation", args=["alice"])
        response = self.client.post(url, {"body": "Hello me"})
        self.assertRedirects(response, reverse("inbox"), fetch_redirect_response=False)
        self.assertEqual([str(m) for m in get_messages(response.wsgi_request)], ["You cannot message yourself."])
        self.assertFalse(DirectMessage.objects.exists())
        self.assertRedirects(self.client.get(url), reverse("inbox"), fetch_redirect_response=False)

    def test_block_button_blocks_partner(self):
        url = reverse("conversation", args=["bob"])
        page = self.client.get(url)
        self.assertContains(page, 'value="block"')
        self.assertContains(page, 'value="report"')
        response = self.client.post(url, {"action": "block"})
        self.assertRedirects(response, url, fetch_redirect_response=False)
        self.assertIn(self.bob, self.alice.profile.blacklistedPlayers.all())
        page = self.client.get(url)
        self.assertContains(page, f'<a href="{reverse("profile")}#profile-privacy">blacklisted</a>')
        self.assertNotContains(page, 'value="block"')
        self.send_to("bob")
        self.assertFalse(DirectMessage.objects.exists())

    @patch("Lobby.directMessages.SN_sendAdminErrorMessage")
    def test_report_abuse_sends_email_and_website_error_webhook(self, webhook):
        User.objects.create_user("admin", "admin@example.com", password="pw")
        self.send_to("bob", "Rude message")
        self.client.force_login(self.bob)
        self.send_to("alice", "Reply from bob")
        self.client.force_login(self.alice)
        url = reverse("conversation", args=["bob"])
        response = self.client.post(url, {"action": "report"})
        self.assertRedirects(response, url, fetch_redirect_response=False)
        self.assertEqual([str(m) for m in get_messages(response.wsgi_request)], ["Thank you. The admins have been notified."])
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["admin@example.com"])
        self.assertIn("Rude message", mail.outbox[0].body)
        self.assertIn("Reply from bob", mail.outbox[0].body)
        webhook.assert_called_once()
        message = webhook.call_args.args[0]
        self.assertIn("Rude message", message)
        self.assertIn("Reported player: bob", message)
        self.assertLessEqual(len(message), 1900)
        self.assertEqual(webhook.call_args.kwargs["webhook_key"], "WEBHOOK_ALL_ADMIN_REPORTS")

    @patch("Lobby.directMessages.SN_sendAdminErrorMessage")
    def test_report_abuse_is_rate_limited(self, webhook):
        User.objects.create_user("admin", "admin@example.com", password="pw")
        url = reverse("conversation", args=["bob"])
        for _ in range(5):
            self.client.post(url, {"action": "report"})
        response = self.client.post(url, {"action": "report"})
        self.assertRedirects(response, url, fetch_redirect_response=False)
        self.assertIn("Too many requests. Please try again later.", [str(m) for m in get_messages(response.wsgi_request)])
        self.assertEqual(webhook.call_count, 5)
        self.assertEqual(len(mail.outbox), 5)
