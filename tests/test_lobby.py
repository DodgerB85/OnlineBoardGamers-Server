import datetime
from unittest.mock import patch

import requests
from django.test import RequestFactory, SimpleTestCase, TestCase, override_settings
from django.urls import reverse
from Lobby.sharedFunctions.tournyGenerator import _compute_game_groups
from siteUtils.auto_tournament_helpers import (
    find_pending_tournament_to_open,
    get_target_start_size,
    is_pending_creation_day,
    should_start_open_tournament,
)
from django.utils import timezone
from Lobby.models import Game, Tournament, User, changelog
from Lobby.views import BGH_API


def make_tpda_round(groups):
    # groups: list of lists of usernames
    # Returns a single round in TPDA format: [[players, gameId, [winner], "name"], ...]
    return [[group, 0, [], "test"] for group in groups]


class BGHAPIParsingTests(SimpleTestCase):
    @patch("Lobby.views.requests.get")
    def test_parses_bgh_json_string_with_trailing_commas(self, mock_get):
        mock_get.return_value.status_code = 200
        mock_get.return_value.headers = {"Content-Type": "application/json"}
        mock_get.return_value.json.return_value = '{\n"map_tiles": [\n{"tile_letter": "A",\n},\n],\n}'
        request = RequestFactory().get("/BGH_API/test/")
        request.user = type("User", (), {"username": "tester"})()

        response = BGH_API.__wrapped__(request, "2,1,F,F,F,secret-token")

        self.assertJSONEqual(response.content, {"map_tiles": [{"tile_letter": "A"}]})

    @patch("Lobby.views.requests.get", side_effect=requests.exceptions.Timeout)
    def test_upstream_timeout_returns_502(self, mock_get):
        request = RequestFactory().get("/BGH_API/test/")
        request.user = type("User", (), {"username": "tester"})()

        response = BGH_API.__wrapped__(request, "3,2,F,F,F,fcmmgapi4829")

        self.assertEqual(response.status_code, 502)

@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LobbyFragmentTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("fragment-user", password="pw")
        self.client.force_login(self.user)

    def test_fragment_requires_login(self):
        self.client.logout()
        response = self.client.get(reverse("lobbyFragment"))
        self.assertEqual(response.status_code, 302)

    def test_fragment_matches_lobby_and_fingerprint_is_stable(self):
        lobby = self.client.get(reverse("index"))
        first = self.client.get(reverse("lobbyFragment"))
        self.assertEqual(first.status_code, 200)
        data = first.json()
        self.assertEqual(data["fingerprint"], lobby.context["lobbyFingerprint"])
        self.assertEqual(data["counts"]["current"], lobby.context["currentCount"])
        self.assertEqual(data["title"], "Online Board Gamers")
        self.assertIn('id="current"', data["tabs"])
        self.assertIn('id="currentGamesListView"', data["panels"])
        second = self.client.get(reverse("lobbyFragment")).json()
        self.assertEqual(second["fingerprint"], data["fingerprint"])

    def test_fragment_fingerprint_changes_when_available_game_added(self):
        before = self.client.get(reverse("lobbyFragment")).json()["fingerprint"]
        other = User.objects.create_user("fragment-other", password="pw")
        now = str(int(timezone.now().timestamp() * 1000))
        Game.objects.create(
            gameCode="FCM",
            gameName="Fragment test game",
            creator=other,
            host=other,
            gameStatus="AVAILABLE",
            maxPlayers=2,
            created=now,
            latestUpdate=now,
        )
        after = self.client.get(reverse("lobbyFragment")).json()
        self.assertNotEqual(after["fingerprint"], before)
        self.assertIn("Fragment test game", after["panels"])
        self.assertIn('class="icon-stack-label">Food Chain Magnate</span>', after["panels"])
        self.assertEqual(after["counts"]["available"], 1)
        again = self.client.get(reverse("lobbyFragment")).json()
        self.assertEqual(again["fingerprint"], after["fingerprint"])


class ChangelogWebhookFailureTests(TestCase):
    def test_update_saved_when_discord_webhook_times_out(self):
        admin = User.objects.create_user("changelogadmin", "a@example.com", "pw")
        admin.profile.is_site_admin = True
        admin.profile.save(update_fields=["is_site_admin"])
        self.client.force_login(admin)

        with patch("Lobby.views.requests.post", side_effect=requests.exceptions.Timeout):
            response = self.client.post(reverse("changelog"), {"update": "Saved despite webhook"})

        self.assertEqual(response.status_code, 200)
        self.assertTrue(changelog.objects.filter(update="Saved despite webhook").exists())


class TournamentMatchmakingTests(SimpleTestCase):

    def test_2p_first_round_no_history(self):
        # 4 players, no history, 2p game → 2 pairs formed
        players = ["A", "B", "C", "D"]  # strongest-first
        groups = _compute_game_groups(players, [], 2)
        self.assertEqual(len(groups), 2)
        self.assertEqual(sorted(groups[0] + groups[1]), ["A", "B", "C", "D"])

    def test_2p_avoids_rematch(self):
        # Round 1: A+B, C+D. Round 2 should produce A+C or A+D (not A+B again)
        tpda = [make_tpda_round([["A", "B"], ["C", "D"]])]
        players = ["A", "B", "C", "D"]
        groups = _compute_game_groups(players, tpda, 2)
        self.assertEqual(len(groups), 2)
        for group in groups:
            self.assertEqual(len(group), 2)
        # A should NOT be paired with B again
        for group in groups:
            self.assertFalse(set(group) == {"A", "B"}, "A and B should not be rematched")
            self.assertFalse(set(group) == {"C", "D"}, "C and D should not be rematched")

    def test_3p_avoids_rematch(self):
        # Round 1: [A,B,C] and [D,E,F]. Round 2 should avoid repeating those groups.
        tpda = [make_tpda_round([["A", "B", "C"], ["D", "E", "F"]])]
        players = ["A", "B", "C", "D", "E", "F"]
        groups = _compute_game_groups(players, tpda, 3)
        self.assertEqual(len(groups), 2)
        for group in groups:
            self.assertEqual(len(group), 3)
        # Neither original group should be recreated
        self.assertFalse({"A", "B", "C"} in [set(g) for g in groups])
        self.assertFalse({"D", "E", "F"} in [set(g) for g in groups])

    def test_4p_avoids_rematch(self):
        # Round 1: [A,B,C,D] and [E,F,G,H]. Round 2 should mix them.
        tpda = [make_tpda_round([["A", "B", "C", "D"], ["E", "F", "G", "H"]])]
        players = ["A", "B", "C", "D", "E", "F", "G", "H"]
        groups = _compute_game_groups(players, tpda, 4)
        self.assertEqual(len(groups), 2)
        for group in groups:
            self.assertEqual(len(group), 4)
        self.assertFalse({"A", "B", "C", "D"} in [set(g) for g in groups])
        self.assertFalse({"E", "F", "G", "H"} in [set(g) for g in groups])

    def test_all_played_everyone_still_forms_groups(self):
        # After many rounds, everyone has faced everyone. Should still form valid groups.
        tpda = [
            make_tpda_round([["A", "B", "C"], ["D", "E", "F"]]),
            make_tpda_round([["A", "D", "E"], ["B", "C", "F"]]),
            make_tpda_round([["A", "E", "F"], ["B", "C", "D"]]),
        ]
        players = ["A", "B", "C", "D", "E", "F"]
        groups = _compute_game_groups(players, tpda, 3)
        self.assertEqual(len(groups), 2)
        all_assigned = sorted(groups[0] + groups[1])
        self.assertEqual(all_assigned, ["A", "B", "C", "D", "E", "F"])

    def test_empty_history_exact_fit(self):
        # Exactly maxGamePlayers players → one game
        players = ["X", "Y", "Z"]
        groups = _compute_game_groups(players, [], 3)
        self.assertEqual(len(groups), 1)
        self.assertEqual(sorted(groups[0]), ["X", "Y", "Z"])

    def test_respects_points_order_no_history(self):
        # With no history, strongest (first) player anchors first group
        players = ["P1", "P2", "P3", "P4"]  # P1 = strongest
        groups = _compute_game_groups(players, [], 2)
        # P1 should be in the first group
        self.assertIn("P1", groups[0])

    def test_lookahead_avoids_second_game_all_rematches(self):
        tpda = [
            make_tpda_round([["A", "B", "C"], ["D", "E", "F"]]),
            make_tpda_round([["A", "B", "D"], ["C", "E", "F"]]),
            make_tpda_round([["A", "B", "E"], ["C", "D", "F"]]),
        ]
        players = ["A", "B", "C", "D", "E", "F"]
        groups = _compute_game_groups(players, tpda, 3)
        self.assertEqual(set(groups[0]), {"A", "C", "D"})
        self.assertEqual(set(groups[1]), {"B", "E", "F"})


class TournamentSchedulerHelperTests(SimpleTestCase):
    def test_pending_creation_day_uses_calendar_dates(self):
        tournament_date = datetime.datetime(2026, 6, 1, 0, 0)

        self.assertTrue(is_pending_creation_day(datetime.datetime(2026, 5, 25, 0, 0), tournament_date))
        self.assertTrue(is_pending_creation_day(datetime.datetime(2026, 5, 25, 23, 59), tournament_date))
        self.assertFalse(is_pending_creation_day(datetime.datetime(2026, 5, 24, 23, 59), tournament_date))
        self.assertFalse(is_pending_creation_day(datetime.datetime(2026, 5, 26, 0, 0), tournament_date))

    def test_tgz_target_start_size_rounds_up_to_next_multiple(self):
        self.assertEqual(get_target_start_size(13, 4, "RR", 7), 16)
        self.assertEqual(get_target_start_size(7, 4, "RR", 7), 8)

    def test_open_tournament_start_requires_exact_multiple(self):
        self.assertFalse(should_start_open_tournament(7, 8, 4))
        self.assertTrue(should_start_open_tournament(8, 8, 4))
        self.assertFalse(should_start_open_tournament(14, 16, 4))


class TournamentSchedulerQueryTests(TestCase):
    def test_find_pending_tournament_uses_pd_status(self):
        tournament = Tournament.objects.create(
            tournamentCategory="Main",
            tournamentStatus="PD",
            gameCode="TGZ",
            tournamentName="June 26 TGZ Tournament",
            maxTournamentPlayers=8,
            maxGamePlayers=4,
            tournamentType="RR",
        )

        result = find_pending_tournament_to_open("TGZ", "June 26 TGZ Tournament")

        self.assertEqual(result, tournament)

    def test_find_pending_tournament_falls_back_to_single_pending_game(self):
        tournament = Tournament.objects.create(
            tournamentCategory="Main",
            tournamentStatus="PD",
            gameCode="TGZ",
            tournamentName="Legacy TGZ Pending Name",
            maxTournamentPlayers=8,
            maxGamePlayers=4,
            tournamentType="RR",
        )

        result = find_pending_tournament_to_open("TGZ", "June 26 TGZ Tournament")

        self.assertEqual(result, tournament)

    def test_find_pending_tournament_skips_ambiguous_fallback(self):
        Tournament.objects.create(
            tournamentCategory="Main",
            tournamentStatus="PD",
            gameCode="TGZ",
            tournamentName="Legacy TGZ Pending Name 1",
            maxTournamentPlayers=8,
            maxGamePlayers=4,
            tournamentType="RR",
        )
        Tournament.objects.create(
            tournamentCategory="Main",
            tournamentStatus="PD",
            gameCode="TGZ",
            tournamentName="Legacy TGZ Pending Name 2",
            maxTournamentPlayers=8,
            maxGamePlayers=4,
            tournamentType="RR",
        )

        result = find_pending_tournament_to_open("TGZ", "June 26 TGZ Tournament")

        self.assertIsNone(result)


class TournamentSignupLeaveTests(TestCase):
    tournament_views = (
        ("Mini", "MiniTournament", "Mini_Tournament_id"),
        ("Main", "MainTournament", "Main_Tournament_id"),
    )

    def setUp(self):
        self.player = User.objects.create_user(username="tournament-leaver", password="pw")
        self.client.force_login(self.player)

    def _make_tournament(self, category):
        tournament = Tournament.objects.create(
            tournamentCategory=category,
            tournamentStatus="OP",
            gameCode="URR",
            tournamentName="Leave Test",
            maxTournamentPlayers=8,
            maxGamePlayers=4,
            tournamentType="RR",
        )
        tournament.startingPlayers.add(self.player)
        return tournament

    def test_signed_up_player_can_leave_with_confirmation(self):
        for category, view, id_kwarg in self.tournament_views:
            with self.subTest(category=category):
                tournament = self._make_tournament(category)
                response = self.client.post(
                    reverse(view, kwargs={id_kwarg: tournament.id}),
                    {"leaveTournament": "true", "confirm_leave": "on"},
                )
                self.assertEqual(response.status_code, 302)
                self.assertFalse(tournament.startingPlayers.filter(pk=self.player.pk).exists())

    def test_leave_without_confirmation_is_rejected(self):
        for category, view, id_kwarg in self.tournament_views:
            with self.subTest(category=category):
                tournament = self._make_tournament(category)
                response = self.client.post(
                    reverse(view, kwargs={id_kwarg: tournament.id}),
                    {"leaveTournament": "true"},
                )
                self.assertEqual(response.status_code, 302)
                self.assertTrue(tournament.startingPlayers.filter(pk=self.player.pk).exists())

    def test_leave_is_rejected_after_tournament_started(self):
        for category, view, id_kwarg in self.tournament_views:
            with self.subTest(category=category):
                tournament = self._make_tournament(category)
                tournament.tournamentStatus = "IP"
                tournament.save(update_fields=["tournamentStatus"])
                response = self.client.post(
                    reverse(view, kwargs={id_kwarg: tournament.id}),
                    {"leaveTournament": "true", "confirm_leave": "on"},
                )
                self.assertEqual(response.status_code, 302)
                self.assertTrue(tournament.startingPlayers.filter(pk=self.player.pk).exists())

    def test_leave_is_rejected_when_tournament_is_full(self):
        for category, view, id_kwarg in self.tournament_views:
            with self.subTest(category=category):
                tournament = self._make_tournament(category)
                tournament.maxTournamentPlayers = tournament.startingPlayers.count()
                tournament.save(update_fields=["maxTournamentPlayers"])
                response = self.client.post(
                    reverse(view, kwargs={id_kwarg: tournament.id}),
                    {"leaveTournament": "true", "confirm_leave": "on"},
                )
                self.assertEqual(response.status_code, 302)
                self.assertTrue(tournament.startingPlayers.filter(pk=self.player.pk).exists())
