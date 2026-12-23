import json
from pathlib import Path
from unittest.mock import patch

from django.core.cache import cache
from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse

from Lobby.models import Game, GamePlayer, Tournament, User
from Lobby.views import GAME_BOX_IMAGES

ROOT = Path(__file__).resolve().parent.parent


class PPFHelpTests(TestCase):
    @override_settings(GAMES_IN_DEV={"PPF"}, SHOW_IN_DEV_GAME_TO={"admin"})
    def test_help_page_is_reachable_by_direct_link_while_hidden(self):
        response = self.client.get(reverse("PPF:PPFhelp"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Pax Pamir")
        self.assertContains(response, "Pax_Pamir_Living_Rules")
        self.assertContains(response, "Khyber Knives")
        self.assertContains(response, "Practice")

    @override_settings(GAMES_IN_DEV={"PPF"}, SHOW_IN_DEV_GAME_TO=set())
    def test_llms_txt_hides_ppf_while_in_dev(self):
        self.assertNotContains(self.client.get("/llms.txt"), "/PPF/help/")

    @override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
    def test_llms_txt_lists_ppf_help_when_released(self):
        self.assertContains(self.client.get("/llms.txt"), "/PPF/help/")


class PPFSiteVisibilityTests(TestCase):
    def setUp(self):
        cache.clear()
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.outsider = User.objects.create_user(username="outsider", password="pw")
        self.tester = User.objects.create_user(username="tester", password="pw")

    @override_settings(GAMES_IN_DEV={"PPF"}, SHOW_IN_DEV_GAME_TO={"tester"})
    def test_hidden_ppf_stays_out_of_anonymous_and_player_discovery(self):
        landing = self.client.get(reverse("index"))
        self.assertNotContains(landing, reverse("createPPFpage"))
        self.assertNotContains(landing, reverse("PPF:PPFhelp"))
        self.assertNotContains(landing, "Pax Pamir")

        self.client.force_login(self.outsider)
        # A beta game is still listed in the create page's beta section.
        self.assertContains(self.client.get(reverse("newGamesPage")), reverse("createPPFpage"))
        self.assertNotContains(self.client.get(reverse("lobbyHelp")), reverse("PPF:PPFhelp"))
        self.assertNotContains(self.client.get(reverse("about")), "Pax Pamir")
        self.assertNotContains(self.client.get(reverse("index")), reverse("createPPFpage"))
        profile = self.client.get(reverse("playerInfo", args=[self.outsider.username]))
        self.assertNotContains(profile, 'id="PPF"')
        self.assertNotContains(profile, 'id="playerStatsDivPPF"')
        stats = self.client.get(reverse("stats"))
        self.assertNotIn("PPF", [game["gameCode"] for game in stats.context["game_stats"]])
        self.assertNotContains(stats, 'id="PPF"')

    @override_settings(GAMES_IN_DEV={"PPF"}, SHOW_IN_DEV_GAME_TO={"tester"})
    def test_tester_sees_ppf_everywhere_when_listed(self):
        self.client.force_login(self.tester)
        self.assertContains(self.client.get(reverse("newGamesPage")), reverse("createPPFpage"))
        self.assertContains(self.client.get(reverse("lobbyHelp")), reverse("PPF:PPFhelp"))
        self.assertContains(self.client.get(reverse("about")), "Pax Pamir")
        # A beta game gets no promo banner in the lobby.
        self.assertNotContains(self.client.get(reverse("index")), "PPF/images/PPFbox.jpg")
        profile = self.client.get(reverse("playerInfo", args=[self.tester.username]))
        self.assertContains(profile, 'id="PPF"')
        self.assertContains(profile, 'id="playerStatsDivPPF"')
        stats = self.client.get(reverse("stats"))
        self.assertIn("PPF", [game["gameCode"] for game in stats.context["game_stats"]])
        self.assertContains(stats, 'id="PPF"')
        self.assertContains(stats, "Pax Pamir")

    @override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
    def test_public_landing_includes_ppf_once_not_hidden(self):
        landing = self.client.get(reverse("index"))

        self.assertContains(landing, reverse("createPPFpage"))
        self.assertContains(landing, reverse("PPF:PPFhelp"))
        self.assertContains(landing, "PPF/images/PPFbox.jpg")
        self.assertContains(landing, "Pax Pamir")


class PPFAssetTests(TestCase):
    def test_join_box_image_map_and_files(self):
        self.assertEqual(GAME_BOX_IMAGES["PPF"], "PPF/images/PPFbox.jpg")
        box = ROOT / "PPF/static/PPF/images/PPFbox.jpg"
        icon = ROOT / "PPF/static/PPF/images/ppf_icon.png"
        self.assertTrue(box.is_file())
        self.assertTrue(icon.is_file())
        self.assertTrue(box.read_bytes().startswith(b"\xff\xd8\xff"))
        self.assertTrue(icon.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"))


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class PPFCopyTests(TestCase):
    def test_copy_to_practice_is_rejected_with_a_clear_message(self):
        player = User.objects.create_user(username="copier", password="pw")
        game = Game.objects.create(
            gameCode="PPF", gameName="Source", creator=player, host=player,
            gameStatus="ACTIVE", maxPlayers=2, startingOptions="[]", gameData="STATE",
        )
        GamePlayer.objects.create(game=game, player=player, seat_order=0)
        self.client.force_login(player)

        response = self.client.post(
            reverse("createGameCopy"),
            json.dumps({"action": "copyGame", "gameID": game.id, "data": "{}"}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 403)
        self.assertIn("PPF game copies are not available yet.", response.json()["error"])
        self.assertEqual(Game.objects.filter(gameCode="PPF").count(), 1)


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class PPFRematchTests(TestCase):
    def setUp(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.invited = User.objects.create_user(username="invited", password="pw")
        for name in ("SHADOW", "SHADOW_2", "SHADOW_3"):
            User.objects.create_user(username=name, password="pw")
        self.client.force_login(self.creator)

    def test_practice_rematch_restores_display_names(self):
        response = self.client.post(
            reverse("PPF:createPPFgame"),
            {
                "playerNumber": "3",
                "gameName": "Practice",
                "gameDescription": "",
                "pace": "40",
                "kickoutDuration": "100",
                "trainingGame": "1",
                "player2": "Alice",
                "player3": "Bob",
            },
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="PPF")

        rematch = self.client.get(reverse("createPPFpage", args=[game.id]))

        self.assertEqual(rematch.status_code, 200)
        self.assertEqual(sorted(rematch.context["playerNames"]), ["Alice", "Bob"])
        self.assertContains(rematch, "setupData.playerNames = [")
        self.assertContains(rematch, '"Alice"')
        self.assertContains(rematch, '"Bob"')
        self.assertContains(rematch, "setupData.privateGame = false;")

    def test_private_rematch_restores_the_private_checkbox(self):
        response = self.client.post(
            reverse("PPF:createPPFgame"),
            {
                "playerNumber": "2",
                "gameName": "Private",
                "gameDescription": "",
                "pace": "40",
                "kickoutDuration": "100",
                "player2": self.invited.username,
                "privateGame": "1",
            },
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="PPF")
        self.assertEqual(game.gameStatus, "PRIVATE")

        rematch = self.client.get(reverse("createPPFpage", args=[game.id]))

        self.assertEqual(rematch.status_code, 200)
        self.assertTrue(rematch.context["privateGame"])
        self.assertContains(rematch, "setupData.privateGame = true;")


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class PPFProfileFallbackTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="prefs", password="pw")
        self.client.force_login(self.user)

    def test_malformed_preferences_fall_back_to_defaults(self):
        for bad in ("not-json", "[]", "[1]", '{"a": 1}', "[7, 0]", "[0, 9]"):
            with self.subTest(preferred=bad):
                profile = self.user.profile
                profile.preferredPPFoptions = bad
                profile.save(update_fields=["preferredPPFoptions"])

                response = self.client.get(reverse("profilePPF"))

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.context["mapLayout"], 0)
                self.assertEqual(response.context["unitArt"], 0)

        profile = self.user.profile
        profile.preferredPPFoptions = "[1,2]"
        profile.save(update_fields=["preferredPPFoptions"])
        response = self.client.get(reverse("profilePPF"))
        self.assertEqual((response.context["mapLayout"], response.context["unitArt"]), (1, 2))


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class PPFPresenterTests(TestCase):
    def test_missing_ppf_seat_is_named_paxbot(self):
        alice = User.objects.create_user(username="alice", password="pw")
        bob = User.objects.create_user(username="bob", password="pw")
        game = Game.objects.create(gameCode="PPF", creator=alice, host=alice, maxPlayers=2, gameStatus="ACTIVE")
        GamePlayer.objects.create(game=game, player=alice, seat_order=0)
        GamePlayer.objects.create(game=game, player=bob, seat_order=1, is_missing=True)

        self.assertEqual(game.presenter().getAllPlayersOrderedySeatInArray(), ["alice", "PaxBot"])

    def test_draw_final_positions_do_not_duplicate_first_place_players(self):
        alice = User.objects.create_user(username="alice", password="pw")
        bob = User.objects.create_user(username="bob", password="pw")
        tournament = Tournament.objects.create(
            tournamentCategory="Main", gameCode="PPF", tournamentName="Legacy",
            maxTournamentPlayers=2, maxGamePlayers=2, roundsBeforeKnockout=4,
        )
        game = Game.objects.create(
            gameCode="PPF", creator=alice, host=alice, maxPlayers=2, gameStatus="ACTIVE",
            relatedMainTournament=tournament, latestUpdate="1000", created="1000",
        )
        GamePlayer.objects.create(game=game, player=alice, seat_order=0, is_current=True)
        GamePlayer.objects.create(game=game, player=bob, seat_order=1)
        request = RequestFactory().post("/")
        request.user = alice
        rows = [
            {"seat": 0, "place": 1, "points": 5, "left": False},
            {"seat": 1, "place": 1, "points": 5, "left": False},
        ]
        with patch("django_q.tasks.async_task"), patch(
            "Lobby.sharedFunctions.sharedFunctions.SF_M_ProcessAnyTournamentEndGame"
        ) as hook, self.captureOnCommitCallbacks(execute=True):
            game.presenter().endGame(request, [], rows, game.id, winnerSeats=[])

        self.assertEqual(hook.call_args.args[4], [["alice", "bob"]])
