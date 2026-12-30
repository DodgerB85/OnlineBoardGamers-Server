from datetime import timedelta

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
