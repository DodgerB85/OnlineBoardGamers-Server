import json
import time
from types import SimpleNamespace
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.utils import translation

import RNB.RNBconstants as rfRNB
from Lobby.models import Game, GamePlayer, Profile, User
from Lobby.sharedFunctions.sharedNotifications import (
    SN_localizedPositionText,
    SN_send24HourTimedOutReminderEmail,
    SN_sendDiscordDM,
    SN_sendFixNextTurnNotification,
    SN_sendNextTurnNotification,
    SN_sendPendingRNBturnNotification,
    SN_sendReminderEmail,
    SN_sendReminderExpiredEmail,
    SN_sendWebhooks,
    _SN_sendStuckTransactionNotification,
    is_admin_message_noise,
    shouldSendEmail,
)


class TestShouldSendEmail(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="player", password="testpass123")
        self.profile = self.user.profile
        self.profile.email_confirmed = True
        self.profile.emailNotifications = json.dumps([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])
        self.profile.save()

    def test_rejects_shadow_and_bot_users(self):
        self.assertFalse(shouldSendEmail("yourTurn", "SHADOW", self.profile, 30))
        self.assertFalse(shouldSendEmail("gameInvite", "FcmAI", self.profile, 30))

    def test_rejects_unconfirmed_email(self):
        self.profile.email_confirmed = False
        self.profile.save()

        self.assertFalse(shouldSendEmail("gameInvite", self.user.username, self.profile, 30))

    def test_your_turn_suppressed_for_live_games(self):
        self.assertFalse(shouldSendEmail("yourTurn", self.user.username, self.profile, 10))

    @patch("Lobby.sharedFunctions.sharedNotifications.time.time")
    def test_expired_stop_email_window_is_cleared(self, mock_time):
        mock_time.return_value = 1700000000
        self.profile.stopEmailsUntil = round(1700000000 / 60) - 1
        self.profile.save()

        self.assertTrue(shouldSendEmail("yourTurn", self.user.username, self.profile, 30))
        self.profile.refresh_from_db()
        self.assertIsNone(self.profile.stopEmailsUntil)

    def test_future_stop_email_window_suppresses_turn_email(self):
        self.profile.stopEmailsUntil = round(time.time() / 60) + 30
        self.profile.save()

        self.assertFalse(shouldSendEmail("yourTurn", self.user.username, self.profile, 30))

    def test_each_email_preference_can_disable_matching_type(self):
        cases = [
            ("yourTurn", 0),
            ("gameInvite", 1),
            ("turnExpired", 2),
            ("tournamentGameStart", 3),
            ("tournamentWin", 4),
            ("gameDecline", 5),
            ("gameStart", 6),
            ("gameEnd", 7),
            ("2hourReminder", 8),
            ("24hrReminder", 9),
            ("tournamentOpen", 10),
            ("MTinvite", 10),
        ]

        for email_type, disabled_index in cases:
            notifications = [1] * 11
            notifications[disabled_index] = 0
            self.profile.emailNotifications = json.dumps(notifications)
            self.profile.stopEmailsUntil = None
            self.profile.save()
            self.assertFalse(shouldSendEmail(email_type, self.user.username, self.profile, 30), email_type)

    def test_factory_fix_ignores_preferences_but_requires_confirmed_email(self):
        self.profile.emailNotifications = json.dumps([0] * 11)
        self.profile.save()

        self.assertTrue(shouldSendEmail("yourTurnFactoryFix", self.user.username, self.profile, 10))

        unconfirmed = Profile.objects.get(user=self.user)
        unconfirmed.email_confirmed = False
        unconfirmed.save()
        self.assertFalse(shouldSendEmail("yourTurnFactoryFix", self.user.username, unconfirmed, 10))


class TestTurnExternalNotifications(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="external_player", password="testpass123")
        self.profile = self.user.profile
        self.profile.email_confirmed = True
        self.profile.emailNotifications = json.dumps([1] * 11)
        self.profile.webhooks = json.dumps([["DC", "https://discord.com/api/webhooks/1/test", ""]])
        self.profile.discord_id = "discord-1"
        self.profile.save()

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendDiscordDM")
    def test_live_turn_skips_email_but_still_sends_webhook_and_discord(self, mock_discord, mock_webhooks, mock_email):
        SN_sendNextTurnNotification("FCM", ["external_player"], 1, "Test Game", 1, 1, 10)
        mock_email.assert_not_called()
        mock_webhooks.assert_called_once()
        mock_discord.assert_called_once()

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendDiscordDM")
    def test_turn_off_toggle_skips_email_but_still_sends_webhook_and_discord(self, mock_discord, mock_webhooks, mock_email):
        self.profile.emailNotifications = json.dumps([0] + [1] * 10)
        self.profile.save()
        SN_sendNextTurnNotification("FCM", ["external_player"], 1, "Test Game", 1, 1, 30)
        mock_email.assert_not_called()
        mock_webhooks.assert_called_once()
        mock_discord.assert_called_once()

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendDiscordDM")
    def test_email_pause_skips_email_but_still_sends_webhook_and_discord(self, mock_discord, mock_webhooks, mock_email):
        self.profile.stopEmailsUntil = round(time.time() / 60) + 60
        self.profile.save()
        SN_sendNextTurnNotification("FCM", ["external_player"], 1, "Test Game", 1, 1, 30)
        mock_email.assert_not_called()
        mock_webhooks.assert_called_once()
        mock_discord.assert_called_once()

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendDiscordDM")
    def test_async_turn_sends_email_webhook_and_discord(self, mock_discord, mock_webhooks, mock_email):
        SN_sendNextTurnNotification("FCM", ["external_player"], 1, "Test Game", 1, 1, 30)
        mock_email.assert_called_once()
        mock_webhooks.assert_called_once()
        mock_discord.assert_called_once()


@override_settings(DEBUG=False)
class TestDiscordDeliveryFailures(TestCase):
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendAdminErrorMessage")
    @patch("Lobby.sharedFunctions.sharedNotifications.config", return_value=False)
    @patch("Lobby.sharedFunctions.sharedNotifications.requests.Session.post")
    def test_discord_webhook_failure_reports_status(self, mock_post, mock_config, mock_admin):
        profile = SimpleNamespace(
            user=SimpleNamespace(username="webhook_user"),
            webhooks='[["DC","https://discord.com/api/webhooks/123/token",""]]',
        )
        mock_post.return_value = SimpleNamespace(ok=False, status_code=404, text='{"message": "Unknown Webhook"}')

        SN_sendWebhooks(profile, "Your turn", "Open", "https://example.com/")

        mock_admin.assert_called_once()
        self.assertIn("HTTP 404", mock_admin.call_args.args[0])

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendAdminErrorMessage")
    @patch("Lobby.sharedFunctions.sharedNotifications.config", return_value="bot-token")
    @patch("Lobby.sharedFunctions.sharedNotifications.requests.post")
    def test_discord_dm_message_failure_reports_status(self, mock_post, mock_config, mock_admin):
        channel_resp = SimpleNamespace(status_code=200, json=lambda: {"id": "channel"})
        message_resp = SimpleNamespace(ok=False, status_code=403, text='{"message": "Cannot send messages to this user"}')
        mock_post.side_effect = [channel_resp, message_resp]

        SN_sendDiscordDM("123456789012345678", "Your turn", "Open", "https://example.com/")

        self.assertEqual(mock_post.call_count, 2)
        mock_admin.assert_called_once()
        self.assertIn("HTTP 403", mock_admin.call_args.args[0])


class TestReminderContent(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="reminder_player", password="testpass123")
        self.profile = self.user.profile
        self.profile.email_confirmed = True
        self.profile.emailNotifications = json.dumps([1] * 11)
        self.profile.webhooks = json.dumps([["DC", "https://discord.com/api/webhooks/1/test", ""]])
        self.profile.save()

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    def test_two_hour_reminder_includes_flexi_time(self, mock_webhooks, mock_email):
        SN_sendReminderEmail("reminder_player", "HLC", 1, "Test Game", flexiTimeString="23:45")

        self.assertIn("Flexi-Time remaining: 23:45", mock_webhooks.call_args[0][1])
        self.assertIn("Flexi-Time remaining: 23:45", mock_email.call_args[0][2])

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    def test_expired_reminder_reports_remaining_flexi(self, mock_webhooks, mock_email):
        SN_sendReminderExpiredEmail(
            "reminder_player",
            "HLC",
            1,
            "Test Game",
            flexiTimeString="23:45",
            flexiRemainingSeconds=23 * 60 * 60 + 45 * 60,
        )

        message = mock_webhooks.call_args[0][1]
        self.assertIn("You are now using Flexi-Time. Remaining: 23:45", message)
        self.assertNotIn("could be kicked out at any time", message)

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    def test_expired_reminder_reports_exhausted_flexi(self, mock_webhooks, mock_email):
        SN_sendReminderExpiredEmail(
            "reminder_player",
            "HLC",
            1,
            "Test Game",
            flexiTimeString="00:00",
            flexiRemainingSeconds=0,
        )

        self.assertIn("Your move time and Flexi-Time are used up", mock_webhooks.call_args[0][1])

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    def test_expired_reminder_keeps_old_wording_without_flexi(self, mock_webhooks, mock_email):
        SN_sendReminderExpiredEmail("reminder_player", "HLC", 1, "Test Game")

        self.assertIn("You could be kicked out at any time", mock_webhooks.call_args[0][1])

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    def test_factory_phase_does_not_say_your_turn(self, mock_webhooks, mock_email):
        SN_sendNextTurnNotification(
            "HLC",
            ["reminder_player"],
            1,
            "Test Game",
            1,
            3,
            30,
            notification_kind="factory_phase",
        )

        message = mock_webhooks.call_args[0][1]
        self.assertIn("Build Factory is in progress", message)
        self.assertNotIn("Your turn at OnlineBoardGamers", message)


class TestPracticeAndAiGamesDoNotNotify(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="pvp_player", email="pvp@example.com", password="testpass123")
        self.other = User.objects.create_user(username="pvp_other", email="other@example.com", password="testpass123")
        self.profile = self.user.profile
        self.profile.email_confirmed = True
        self.profile.emailNotifications = json.dumps([1] * 11)
        self.profile.save()

    def create_game(self, **overrides):
        fields = {
            "gameCode": "CNS",
            "gameName": "Notification Test",
            "gameStatus": "ACTIVE",
            "maxPlayers": 2,
            "creator": self.user,
            "host": self.user,
            "startingOptions": "[]",
        }
        fields.update(overrides)
        return Game.objects.create(**fields)

    def test_practice_or_ai_game_detection(self):
        pvp = self.create_game()
        GamePlayer.objects.create(game=pvp, player=self.user, seat_order=0)
        GamePlayer.objects.create(game=pvp, player=self.other, seat_order=1)
        self.assertFalse(pvp.presenter().isPracticeOrAiGame())

        solo = self.create_game(maxPlayers=1)
        GamePlayer.objects.create(game=solo, player=self.user, seat_order=0)
        self.assertTrue(solo.presenter().isPracticeOrAiGame())

        training = self.create_game(startingOptions=json.dumps([102]))
        GamePlayer.objects.create(game=training, player=self.user, seat_order=0)
        GamePlayer.objects.create(game=training, player=self.other, seat_order=1)
        self.assertTrue(training.presenter().isPracticeOrAiGame())

        shadow_user, _ = User.objects.get_or_create(username="SHADOW")
        shadow = self.create_game()
        GamePlayer.objects.create(game=shadow, player=self.user, seat_order=0)
        GamePlayer.objects.create(game=shadow, player=shadow_user, seat_order=1)
        self.assertTrue(shadow.presenter().isPracticeOrAiGame())

        ai_user, _ = User.objects.get_or_create(username="LBRAI2")
        lbr_ai = self.create_game(gameCode="LBR")
        GamePlayer.objects.create(game=lbr_ai, player=self.user, seat_order=0)
        GamePlayer.objects.create(game=lbr_ai, player=ai_user, seat_order=1, is_ai=True)
        self.assertTrue(lbr_ai.presenter().isPracticeOrAiGame())

        row_ai_user, _ = User.objects.get_or_create(username="RowAI")
        row_ai = self.create_game(gameCode="ROW")
        GamePlayer.objects.create(game=row_ai, player=self.user, seat_order=0)
        GamePlayer.objects.create(game=row_ai, player=row_ai_user, seat_order=1)
        self.assertTrue(row_ai.presenter().isPracticeOrAiGame())

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendDiscordDM")
    def test_24hr_reminder_skips_practice_and_ai_games(self, mock_discord, mock_webhooks, mock_email):
        ai_user, _ = User.objects.get_or_create(username="LBRAI2")
        lbr_ai = self.create_game(gameCode="LBR")
        GamePlayer.objects.create(game=lbr_ai, player=self.user, seat_order=0, is_current=True)
        GamePlayer.objects.create(game=lbr_ai, player=ai_user, seat_order=1, is_ai=True)

        SN_send24HourTimedOutReminderEmail(self.user, self.profile, [(lbr_ai, 2)])
        mock_email.assert_not_called()
        mock_webhooks.assert_not_called()
        mock_discord.assert_not_called()

        # The 24h job prefetches only current players; detection still needs
        # every seat to see the AI.
        from django.db.models import Prefetch

        prefetched = (
            Game.objects.filter(pk=lbr_ai.pk)
            .prefetch_related(Prefetch("players", queryset=GamePlayer.objects.filter(is_current=True).select_related("player")))
            .get()
        )
        self.assertEqual(len(prefetched.players.all()), 1)
        self.assertTrue(prefetched.presenter().isSoloAiGame())
        SN_send24HourTimedOutReminderEmail(self.user, self.profile, [(prefetched, 2)])
        mock_email.assert_not_called()
        mock_webhooks.assert_not_called()
        mock_discord.assert_not_called()

        pvp = self.create_game()
        GamePlayer.objects.create(game=pvp, player=self.user, seat_order=0)
        GamePlayer.objects.create(game=pvp, player=self.other, seat_order=1)
        SN_send24HourTimedOutReminderEmail(self.user, self.profile, [(pvp, 2)])
        mock_email.assert_called_once()

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendWebhooks")
    def test_two_hour_and_expired_reminders_skip_practice_or_ai_games(self, mock_webhooks, mock_email):
        self.profile.webhooks = json.dumps([["DC", "https://discord.com/api/webhooks/1/test", ""]])
        self.profile.save()
        ai_user, _ = User.objects.get_or_create(username="LBRAI2")
        lbr_ai = self.create_game(gameCode="LBR")
        GamePlayer.objects.create(game=lbr_ai, player=self.user, seat_order=0)
        GamePlayer.objects.create(game=lbr_ai, player=ai_user, seat_order=1, is_ai=True)

        SN_sendReminderEmail(self.user.username, "LBR", lbr_ai.id, lbr_ai.gameName, flexiTimeString="20:00")
        SN_sendReminderExpiredEmail(
            self.user.username,
            "LBR",
            lbr_ai.id,
            lbr_ai.gameName,
            flexiTimeString="20:00",
            flexiRemainingSeconds=72000,
        )
        mock_email.assert_not_called()
        mock_webhooks.assert_not_called()


class TestNotificationLanguage(TestCase):
    def setUp(self):
        self.english = User.objects.create_user(username="english_player", email="english@example.com", password="testpass123")
        self.chinese = User.objects.create_user(username="chinese_player", email="chinese@example.com", password="testpass123")
        for user in (self.english, self.chinese):
            profile = user.profile
            profile.email_confirmed = True
            profile.emailNotifications = json.dumps([1] * 11)
            profile.save()
        self.chinese.profile.profileLanguage = "zh-hans"
        self.chinese.profile.save()

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    def test_turn_notification_uses_each_recipients_profile_language(self, mock_email):
        # Simulate the language left behind by an earlier task in the same Q worker.
        translation.activate("zh-hans")
        self.addCleanup(translation.deactivate)

        SN_sendNextTurnNotification(
            "RNB",
            ["chinese_player", "english_player"],
            1,
            "Test Game",
            1,
            rfRNB.PHASE_MOVEMENT_TO,
            30,
        )

        messages = {call.args[3]: call.args[2] for call in mock_email.call_args_list}
        with translation.override("zh-hans"):
            chinese_phase = translation.gettext("Movement")
        self.assertIn(chinese_phase, messages["chinese@example.com"])
        self.assertIn("Movement", messages["english@example.com"])
        self.assertNotIn(chinese_phase, messages["english@example.com"])

        # The notification must not leave its last recipient's language active.
        self.assertEqual(translation.get_language(), "zh-hans")

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    def test_fix_notification_uses_recipient_profile_language(self, mock_email):
        translation.activate("zh-hans")
        self.addCleanup(translation.deactivate)

        SN_sendFixNextTurnNotification(
            "RNB",
            ["english_player"],
            1,
            "Test Game",
            1,
            rfRNB.PHASE_MOVEMENT_TO,
            30,
        )

        self.assertIn("Movement", mock_email.call_args.args[2])
        self.assertEqual(translation.get_language(), "zh-hans")

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    def test_pending_notification_uses_recipient_profile_language(self, mock_email):
        translation.activate("zh-hans")
        self.addCleanup(translation.deactivate)

        SN_sendPendingRNBturnNotification(
            "RNB",
            ["english_player"],
            1,
            "Test Game",
            1,
            rfRNB.PHASE_MOVEMENT_TO,
            30,
        )

        self.assertIn("Movement", mock_email.call_args.args[2])
        self.assertEqual(translation.get_language(), "zh-hans")

    @patch("Lobby.sharedFunctions.sharedNotifications.SN_sendEmail")
    def test_stuck_notification_uses_recipient_profile_language(self, mock_email):
        translation.activate("zh-hans")
        self.addCleanup(translation.deactivate)

        _SN_sendStuckTransactionNotification(
            "english_player",
            1,
            "Test Game",
            1,
            rfRNB.PHASE_MOVEMENT_TO,
            30,
        )

        self.assertIn("Movement", mock_email.call_args.args[2])
        self.assertEqual(translation.get_language(), "zh-hans")

    def test_end_game_position_labels_use_send_time_language(self):
        with translation.override("zh-hans"):
            expected_first = translation.gettext("1st") + " - " + translation.gettext("Congratulations!")
            expected_second = translation.gettext("2nd")
            self.assertEqual(SN_localizedPositionText("1st - Congratulations!"), expected_first)
            self.assertEqual(SN_localizedPositionText("Runner Up"), expected_second)


class TestAdminMessageNoise(TestCase):
    def test_silences_known_noise_and_keeps_real_errors(self):
        self.assertTrue(is_admin_message_noise("FCM save error - Game 1 - User x: [TypeError] Failed to fetch | UA: y"))
        self.assertTrue(is_admin_message_noise("Error during join: (1062, \"Duplicate entry '1-2' for key\")"))
        self.assertFalse(is_admin_message_noise("❌ Main Email Failure for a@b.c: authentication failed"))
        self.assertFalse(is_admin_message_noise("IND save error - Game 1: [Error] HTTP 500"))
        self.assertFalse(is_admin_message_noise("BUG REPORT for game IND (ID: 1).\nBug Description: Failed to fetch"))
