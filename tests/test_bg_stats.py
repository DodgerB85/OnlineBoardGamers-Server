"""The opt-in BG Stats preference is saved from the profile form and reaches every game's show page."""
from pathlib import Path

from django.core.management import call_command
from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, Profile, User

ROOT = Path(__file__).resolve().parent.parent

# Every game that has an end screen must load the shared helper and pass the flag.
GAME_TEMPLATES = [
    "FCM/templates/FCM/showFCMgame.html",
    "HLC/templates/HLC/HLCtemplate.html",
    "BUS/templates/BUS/showBUSgame.html",
    "TGZ/templates/TGZ/showTGZgame.html",
    "CNS/templates/CNS/showCNSgame.html",
    "AQY/templates/AQY/showAQYgame.html",
    "IND/templates/IND/showINDgame.html",
    "KFW/templates/KFW/showKFWgame.html",
    "WEB/templates/WEB/showWEBgame.html",
    "RNB/templates/RNB/showRNBgame.html",
    "NTR/templates/NTR/showNTRgame.html",
    "URR/templates/URR/showURRgame.html",
    "ROW/templates/ROW/showROWgame.html",
    "DDL/templates/DDL/showDDLgame.html",
    "LBR/templates/LBR/showLBRgame.html",
    "PPF/templates/PPF/showPPFgame.html",
    "JCS/templates/JCS/showJCSgame.html",
    "HEX/templates/HEX/showHEXgame.html",
    "BSL/templates/BSL/showBSLgame.html",
    "EST/templates/EST/showESTgame.html",
]

GAME_BG_STATS_COMPONENTS = [
    "AQY/vueAQY/src/components/MapActionArea.vue",
    "BUS/vueBUS/src/components/ActionArea.vue",
    "CNS/vueCNS/src/components/ActionArea.vue",
    "DDL/vueDDL/src/components/GameOverPanel.vue",
    "FCM/vueFCM/src/components/ActionArea.vue",
    "HLC/static/HLC/JS/HLCbgStats.js",
    "IND/vueIND/src/components/ActionArea.vue",
    "KFW/vueKFW/src/components/MainArea.vue",
    "LBR/vueLBR/src/components/GameOverPanel.vue",
    "PPF/vuePPF/src/components/GameOverPanel.vue",
    "JCS/vueJCS/src/components/GameOverPanel.vue",
    "RNB/vueRNB/src/components/ActionArea.vue",
    "ROW/vueROW/src/components/EndedDialog.vue",
    "TGZ/vueTGZ/src/components/ActionArea.vue",
    "URR/vueURR/src/components/GameActions.vue",
    "WEB/vueWEB/src/components/ActionArea.vue",
    "HEX/vueHEX/src/components/GameOverPanel.vue",
    "BSL/vueBSL/src/components/GameOverPanel.vue",
    "EST/vueEST/src/components/GameOverPanel.vue",
]

# The matching labels live in each game's English locale (PPF/HLC use gettext directly).
GAME_BG_STATS_LOCALE_FILES = [
    "AQY/vueAQY/src/locales/en/map.js",
    "BUS/vueBUS/src/locales/en.js",
    "CNS/vueCNS/src/locales/en.js",
    "DDL/vueDDL/src/locales/en.js",
    "FCM/vueFCM/src/locales/en/actionArea.js",
    "IND/vueIND/src/locales/en.js",
    "KFW/vueKFW/src/locales/en.js",
    "LBR/vueLBR/src/locales/en.js",
    "RNB/vueRNB/src/locales/en.js",
    "ROW/vueROW/src/locales/row/en.json",
    "TGZ/vueTGZ/src/locales/en.js",
    "URR/vueURR/src/locales/en.js",
    "WEB/vueWEB/src/locales/en.js",
    "HEX/vueHEX/src/locales/en.js",
    "BSL/vueBSL/src/locales/en.js",
    "EST/vueEST/src/locales/en.js",
]

PROFILE_POST = {
    "action": "updateProfileFavourites",
    "fcmResto": "-1",
    "hcColour": "-1",
    "busColour": "-1",
    "tgzColour": "-1",
    "cnsColour": "-1",
    "kfwColour": "-1",
    "webColour": "-1",
}


class BgStatsPreferenceTest(TestCase):
    def setUp(self):
        self.player = User.objects.create_user("player", "p@example.com", "pw")
        self.other = User.objects.create_user("other", "o@example.com", "pw")
        self.game = Game.objects.create(
            gameCode="TGZ",
            creator=self.player,
            host=self.player,
            gameStatus="ACTIVE",
            gameData="STATE-0",
            startingMap="",
        )
        GamePlayer.objects.create(game=self.game, player=self.player, seat_order=0)
        self.other_gp = GamePlayer.objects.create(game=self.game, player=self.other, seat_order=1)
        self.client.force_login(self.player)

    def test_new_profiles_enable_bg_stats_by_default(self):
        self.assertTrue(self.player.profile.bgStatsEnabled)

    def test_profile_form_saves_the_preference(self):
        for enabled in (True, False):
            with self.subTest(enabled=enabled):
                post = dict(PROFILE_POST)
                if enabled:
                    post["bgStatsEnabled"] = "bgStatsEnabled"
                response = self.client.post(reverse("profile"), post)
                self.assertRedirects(response, reverse("profile"), fetch_redirect_response=False)
                self.player.profile.refresh_from_db()
                self.assertEqual(self.player.profile.bgStatsEnabled, enabled)

    def test_show_page_reads_the_preference_and_loads_the_qr_helper_only_when_on(self):
        response = self.client.get(reverse("TGZ:showTGZgame", args=[self.game.id]))
        self.assertContains(response, "initData.bgStatsEnabled = 1;")
        self.assertContains(response, "Lobby/common/qrcode.js")

        self.player.profile.bgStatsEnabled = False
        self.player.profile.save(update_fields=["bgStatsEnabled"])

        response = self.client.get(reverse("TGZ:showTGZgame", args=[self.game.id]))
        self.assertContains(response, "initData.bgStatsEnabled = 0;")
        self.assertNotContains(response, "Lobby/common/qrcode.js")

    def test_practice_and_ai_only_games_hide_bg_stats(self):
        # Practice game: even an opted-in seated player gets no export.
        self.game.startingOptions = "[102]"
        self.game.save(update_fields=["startingOptions"])
        response = self.client.get(reverse("TGZ:showTGZgame", args=[self.game.id]))
        self.assertContains(response, "initData.bgStatsEnabled = 0;")
        self.assertNotContains(response, "Lobby/common/qrcode.js")

        # A normal game with two humans shows the export...
        self.game.startingOptions = ""
        self.game.save(update_fields=["startingOptions"])
        response = self.client.get(reverse("TGZ:showTGZgame", args=[self.game.id]))
        self.assertContains(response, "initData.bgStatsEnabled = 1;")

        # ...but one human against an AI game seat does not.
        self.other_gp.is_ai = True
        self.other_gp.save(update_fields=["is_ai"])
        response = self.client.get(reverse("TGZ:showTGZgame", args=[self.game.id]))
        self.assertContains(response, "initData.bgStatsEnabled = 0;")
        self.assertNotContains(response, "Lobby/common/qrcode.js")

    def test_every_game_template_loads_the_helpers_and_passes_the_flag(self):
        for template in GAME_TEMPLATES:
            with self.subTest(template=template):
                source = (ROOT / template).read_text(encoding="utf-8")
                self.assertIn("Lobby/common/qrcode.js", source)
                self.assertIn("Lobby/common/bgStats.js", source)
                self.assertRegex(source, r"bgStatsEnabled = \{\{ bgStatsEnabled\|default:0 \}\};")

    def test_enable_bg_stats_command_turns_on_every_profile(self):
        Profile.objects.update(bgStatsEnabled=False)
        call_command("enable_bg_stats")
        self.assertFalse(Profile.objects.filter(bgStatsEnabled=False).exists())

    def test_profile_page_exposes_the_bg_stats_setting_anchor(self):
        response = self.client.get(reverse("profile"))
        self.assertContains(response, 'id="bgStatsEnabled"')

    def test_every_game_bg_stats_block_links_to_profile_setting(self):
        for path in GAME_BG_STATS_COMPONENTS:
            with self.subTest(path=path):
                source = (ROOT / path).read_text(encoding="utf-8")
                self.assertIn("/profile/#bgStatsEnabled", source)
                self.assertTrue("bgStatsSettings" in source or "BG Stats settings" in source)
        for path in GAME_BG_STATS_LOCALE_FILES:
            with self.subTest(path=path):
                source = (ROOT / path).read_text(encoding="utf-8")
                self.assertIn("BG Stats settings", source)
