import json
from unittest.mock import Mock, patch

from django.contrib.messages import get_messages
from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse

import Lobby.sharedFunctions.constants as rf
import NTR.NTRconstants as rfNTR
from Lobby.models import Game, GamePlayer, Tournament, User
from NTR.common import create_ntr_game

# Render the page without needing a collected staticfiles manifest.
TEST_STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}


def messages(response):
    return [str(m) for m in get_messages(response.wsgi_request)]


def base_post(**overrides):
    data = {
        "playerNumber": "2",
        "gameName": "Test Game",
        "gameDescription": "A test game",
        "pace": "40",
        "kickoutDuration": "100",
    }
    data.update(overrides)
    return data


class NTRCreationTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.invited = User.objects.create_user(username="invited", password="pw")
        self.extra = User.objects.create_user(username="extra", password="pw")
        self.extra2 = User.objects.create_user(username="extra2", password="pw")
        User.objects.create_user(username="SHADOW", password="pw")
        self.client.force_login(self.creator)

    def test_invited_game_waits_with_scenario(self):
        response = self.client.post(
            reverse("NTR:createNTRgame"),
            base_post(player2="invited", scenario=str(rfNTR.SO_SCENARIO_DEC_02)),
        )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("indexListType", kwargs={"listType": "waiting"}))

        created = Game.objects.get(gameCode="NTR")
        self.assertEqual(created.gameStatus, "WAITING")
        self.assertEqual(created.maxPlayers, 2)
        self.assertEqual(list(created.invitedPlayers.values_list("username", flat=True)), ["invited"])
        # Only the creator is seated; invited players take their seat when they join.
        self.assertEqual(created.players.count(), 1)
        self.assertEqual(len(json.loads(created.zoomLevels)), 2)

        starting_options = json.loads(created.startingOptions)
        self.assertIn(rfNTR.SO_SCENARIO_DEC_02, starting_options)

        starting_map = json.loads(created.startingMap)
        self.assertEqual(starting_map["scenario"], "dec_02")

    def test_default_scenario_is_the_first_december(self):
        self.client.post(reverse("NTR:createNTRgame"), base_post())

        created = Game.objects.get(gameCode="NTR")
        starting_map = json.loads(created.startingMap)
        self.assertEqual(starting_map["scenario"], "dec_01")
        self.assertFalse(starting_map["santon"])
        self.assertEqual(starting_map["sideSelection"], "random")
        self.assertEqual(json.loads(created.startingOptions), [rfNTR.DEFAULT_SCENARIO])

    def test_optional_rules_are_stored_for_the_client(self):
        self.client.post(
            reverse("NTR:createNTRgame"),
            base_post(sides=str(rfNTR.SO_SIDE_MORALE_AUCTION), santonRule="1"),
        )

        created = Game.objects.get(gameCode="NTR")
        starting_options = json.loads(created.startingOptions)
        self.assertIn(rfNTR.SO_SIDE_MORALE_AUCTION, starting_options)
        self.assertIn(rfNTR.SO_SANTON_FORT, starting_options)
        starting_map = json.loads(created.startingMap)
        self.assertTrue(starting_map["santon"])
        self.assertEqual(starting_map["sideSelection"], "auction")

    def test_first_player_side_choice_is_stored(self):
        self.client.post(reverse("NTR:createNTRgame"), base_post(sides=str(rfNTR.SO_SIDE_FIRST_CHOOSES)))

        created = Game.objects.get(gameCode="NTR")
        self.assertEqual(json.loads(created.startingMap)["sideSelection"], "choose")

    def test_morale_handicap_is_stored_for_both_armies(self):
        self.client.post(reverse("NTR:createNTRgame"), base_post(alliedHandicap="4", frenchHandicap="2"))

        created = Game.objects.get(gameCode="NTR")
        self.assertIn(rfNTR.SO_MORALE_HANDICAP, json.loads(created.startingOptions))
        self.assertEqual(json.loads(created.startingMap)["handicap"], {"allied": 4, "french": 2})

    def test_team_play_uses_the_requested_even_seat_count(self):
        self.client.post(
            reverse("NTR:createNTRgame"),
            base_post(playerNumber="4", player2="invited", player3="extra", player4="extra2", sides=str(rfNTR.SO_SIDE_MORALE_AUCTION)),
        )

        created = Game.objects.get(gameCode="NTR")
        self.assertEqual(created.maxPlayers, 4)
        self.assertEqual(len(json.loads(created.zoomLevels)), 4)
        starting_options = json.loads(created.startingOptions)
        self.assertIn(rfNTR.SO_TEAM_PLAY, starting_options)
        self.assertNotIn(rfNTR.SO_SIDE_MORALE_AUCTION, starting_options)
        starting_map = json.loads(created.startingMap)
        self.assertEqual(starting_map["teamSize"], 2)
        self.assertEqual(starting_map["teamRules"], "shared")
        self.assertEqual(starting_map["sideSelection"], "random")
        self.assertNotIn(rfNTR.SO_TEAM_FULL, starting_options)

    def test_full_rule_19_team_rules_is_stored(self):
        self.client.post(
            reverse("NTR:createNTRgame"),
            base_post(playerNumber="4", player2="invited", player3="extra", player4="extra2", teamRules="full"),
        )

        created = Game.objects.get(gameCode="NTR")
        starting_options = json.loads(created.startingOptions)
        self.assertIn(rfNTR.SO_TEAM_PLAY, starting_options)
        self.assertIn(rfNTR.SO_TEAM_FULL, starting_options)
        self.assertEqual(json.loads(created.startingMap)["teamRules"], "full")

    def test_team_rules_are_ignored_for_a_two_player_game(self):
        self.client.post(reverse("NTR:createNTRgame"), base_post(teamRules="full"))

        created = Game.objects.get(gameCode="NTR")
        self.assertNotIn(rfNTR.SO_TEAM_FULL, json.loads(created.startingOptions))
        self.assertEqual(json.loads(created.startingMap)["teamRules"], "shared")

    def test_practice_game_is_two_seats(self):
        response = self.client.post(
            reverse("NTR:createNTRgame"),
            base_post(trainingGame="1"),
        )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("indexListType", kwargs={"listType": "current"}))

        created = Game.objects.get(gameCode="NTR")
        self.assertEqual(created.gameStatus, "ACTIVE")
        self.assertTrue(created.statsExcludedGame)
        self.assertEqual(created.maxPlayers, 2)
        self.assertEqual(set(created.players.values_list("player__username", flat=True)), {"creator", "SHADOW"})

        starting_options = json.loads(created.startingOptions)
        self.assertIn(rf.SO_TRAINING_GAME, starting_options)

    def test_practice_aliases_are_kept_with_the_game(self):
        self.client.post(reverse("NTR:createNTRgame"), base_post(trainingGame="1", player2="Kutuzov"))

        created = Game.objects.get(gameCode="NTR")
        self.assertEqual(json.loads(created.startingMap)["displayNames"], {"SHADOW": "Kutuzov"})
        self.assertEqual(created.players.get(player=self.creator).notes, "")

    def test_too_many_invites_rejected(self):
        response = self.client.post(reverse("NTR:createNTRgame"), base_post(player2="invited", player3="extra"))

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("createNTRpage"))
        self.assertIn("Too many players", " ".join(messages(response)))
        self.assertFalse(Game.objects.filter(gameCode="NTR").exists())


class NTRMiniTournamentCreationTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.client.force_login(self.creator)

    def test_mini_tournament_stores_scenario(self):
        response = self.client.post(
            reverse("createNTRminiTournament"),
            {
                "tournamentName": "Test Cup",
                "tournamentDescription": "",
                "tournamentFormat": "RR",
                "playersPerGameMT": "2",
                "totalPlayersMT": "8",
                "invtedPlayersListMT": "[]",
                "scenario": str(rfNTR.SO_SCENARIO_DEC_02),
            },
        )

        self.assertEqual(response.status_code, 302)
        tournament = Tournament.objects.get(gameCode="NTR")
        self.assertEqual(tournament.tournamentCategory, "Mini")
        self.assertEqual(tournament.maxGamePlayers, 2)
        self.assertEqual(
            json.loads(tournament.startingOptions),
            [rfNTR.SO_SCENARIO_DEC_02],
        )


    def test_mini_tournament_needs_two_players_per_game(self):
        self.client.post(
            reverse("createNTRminiTournament"),
            {"tournamentName": "Test Cup", "playersPerGameMT": "3", "totalPlayersMT": "6", "invtedPlayersListMT": "[]"},
        )

        self.assertFalse(Tournament.objects.filter(gameCode="NTR").exists())


class NTRTournamentCreationTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.admin = User.objects.create_user(username="admin", password="pw")
        self.creator = User.objects.create_user(username="creator", password="pw")

        self.tournament = Tournament.objects.create(
            tournamentCategory="Mini",
            gameCode="NTR",
            tournamentName="Test Cup",
            tournamentDescription="",
            tournamentStatus="OP",
            tournamentType="RR",
            startingOptions=json.dumps([rfNTR.SO_SCENARIO_DEC_02]),
            maxTournamentPlayers=2,
            maxGamePlayers=2,
            roundsBeforeKnockout=4,
            creator=self.creator,
        )

    def test_starting_the_mini_tournament_creates_ntr_games(self):
        from Lobby.sharedFunctions.sharedFunctions import SF_startAnyTournament

        players = [User.objects.create_user(username=f"p{i}", password="pw") for i in range(2)]
        self.tournament.startingPlayers.add(*players)

        request = self.factory.get("/")
        request.user = self.admin
        with patch("django_q.tasks.async_task"), patch("django_q.tasks.schedule"):
            SF_startAnyTournament(request, self.tournament)

        created = Game.objects.get(relatedMiniTournament=self.tournament)
        self.assertEqual(created.gameStatus, "ACTIVE")
        self.assertEqual(created.maxPlayers, 2)
        self.assertEqual(created.players.count(), 2)
        self.assertEqual(created.creator, self.admin)
        self.assertEqual(json.loads(created.startingMap)["scenario"], "dec_02")

    def test_side_choice_does_not_override_tournament_seats(self):
        from Lobby.sharedFunctions.sharedFunctions import SF_startAnyTournament

        self.tournament.startingOptions = json.dumps([rfNTR.SO_SCENARIO_DEC_02, rfNTR.SO_SIDE_MORALE_AUCTION])
        self.tournament.save()
        players = [User.objects.create_user(username=f"q{i}", password="pw") for i in range(2)]
        self.tournament.startingPlayers.add(*players)

        request = self.factory.get("/")
        request.user = self.admin
        with patch("django_q.tasks.async_task"), patch("django_q.tasks.schedule"):
            SF_startAnyTournament(request, self.tournament)

        created = Game.objects.get(relatedMiniTournament=self.tournament)
        self.assertEqual(json.loads(created.startingMap)["sideSelection"], "random")


@override_settings(STORAGES=TEST_STORAGES)
class NTRShowPageTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        User.objects.create_user(username="SHADOW", password="pw")
        self.client.force_login(self.creator)

        self.client.post(
            reverse("NTR:createNTRgame"),
            base_post(trainingGame="1", scenario=str(rfNTR.SO_SCENARIO_DEC_02)),
        )
        self.game = Game.objects.get(gameCode="NTR")

    def test_show_page_passes_starting_map_and_latest_update(self):
        response = self.client.get(reverse("NTR:showNTRgame", kwargs={"game_id": self.game.id}))

        self.assertEqual(response.status_code, 200)
        body = response.content.decode()
        self.assertIn("initData.startingMap = '", body)
        self.assertIn("dec_02", body)
        self.assertIn("initData.latestUpdate = ", body)
        self.assertNotIn("initData.scenario =", body)


class NTRTurnTests(TestCase):
    def setUp(self):
        self.patcher = patch("django_q.tasks.async_task")
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

        self.creator = User.objects.create_user(username="creator", password="pw")
        self.invited = User.objects.create_user(username="invited", password="pw")

        self.client.force_login(self.creator)
        self.client.post(reverse("NTR:createNTRgame"), base_post(player2="invited"))
        self.game = Game.objects.get(gameCode="NTR")

        # The invited player joining the last seat starts the game.
        self.client.force_login(self.invited)
        self.client.post(
            reverse("joinGame", kwargs={"gameType": "NTR"}),
            data=json.dumps({"gameID": self.game.id, "source": "ajax", "action": ""}),
            content_type="application/json",
        )
        self.game.refresh_from_db()
        # Seats are drawn at random; the creator commands the Allies here.
        self.seat(self.creator, 0)
        self.seat(self.invited, 1)
        self.client.force_login(self.creator)

    def seat(self, user, seat):
        self.game.players.filter(player=user).update(seat_order=seat, is_current=seat == 0, remainingTurnOrder=seat + 1)

    def post(self, user, **payload):
        self.client.force_login(user)
        self.game.refresh_from_db()
        with patch("django_q.tasks.schedule"):
            return self.client.post(
                reverse("NTR:processNTRturn"),
                {"gameID": self.game.id, "latestUpdate": self.game.latestUpdate, **payload},
                content_type="application/json",
            )

    def save(self, user, game_data, next_user, **overrides):
        self.game.refresh_from_db()
        payload = {**self.save_payload(self.game.latestUpdate, game_data), "nextPlayer": [next_user.username], **overrides}
        return self.post(user, **payload)

    def time_out(self):
        old = str(int(self.game.latestUpdate) - 10 * 24 * 60 * 60 * 1000)
        Game.objects.filter(id=self.game.id).update(latestUpdate=old)

    def assert_won_by(self, winner):
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "FINISHED")
        self.assertEqual(self.game.phase, rfNTR.PHASE_GAME_OVER)
        self.assertEqual([gp.player for gp in self.game.players.filter(winner=True)], [winner])
        self.assertFalse(self.game.players.filter(is_current=True).exists())

    def save_payload(self, latest_update, game_data):
        return {
            "action": "saveGame",
            "gameID": self.game.id,
            "latestUpdate": latest_update,
            "gameData": game_data,
            "turn": 2,
            "phase": rfNTR.PHASE_FRENCH_TURN,
            "nextPlayer": ["invited"],
            "status": "ACTIVE",
            "saveRewind": True,
        }

    def finish_payload(self, winner, final_positions, winner_seats=None):
        payload = self.save_payload(self.game.latestUpdate, "final position")
        payload.update(
            {
                "status": "FINISHED",
                "turn": 6,
                "phase": rfNTR.PHASE_GAME_OVER,
                "nextPlayer": [],
                "saveRewind": False,
                "winner": winner,
                "winnerSeats": winner_seats or [],
                "finalPositions": final_positions,
            }
        )
        return payload

    def seat_usernames(self):
        return list(self.game.players.order_by("seat_order").values_list("player__username", flat=True))

    def test_save_updates_data_and_hands_the_turn_over(self):
        old_latest_update = self.game.latestUpdate
        game_data = json.dumps({"board": {}, "turn": 2, "phase": rfNTR.PHASE_FRENCH_TURN})

        with patch("django_q.tasks.schedule"):
            response = self.client.post(
                reverse("NTR:processNTRturn"),
                self.save_payload(old_latest_update, game_data),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, game_data)
        self.assertEqual(self.game.turn, 2)
        self.assertEqual(self.game.phase, rfNTR.PHASE_FRENCH_TURN)
        self.assertNotEqual(str(self.game.latestUpdate), str(old_latest_update))
        self.assertTrue(self.game.players.get(player=self.invited).is_current)
        self.assertFalse(self.game.players.get(player=self.creator).is_current)
        self.assertEqual(json.loads(self.game.rewindData), [["", 1, rfNTR.PHASE_ALLIED_TURN, [0]]])

    def test_stale_save_is_rejected_without_changing_the_game(self):
        stale_latest_update = int(self.game.latestUpdate) - 1

        response = self.client.post(
            reverse("NTR:processNTRturn"),
            self.save_payload(stale_latest_update, "stale"),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"syncError": True})
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, "")
        self.assertEqual(str(self.game.latestUpdate), str(stale_latest_update + 1))

    def test_spectator_save_and_resign_are_rejected_without_changing_the_game(self):
        User.objects.create_user(username="spectator", password="pw")
        self.client.login(username="spectator", password="pw")
        for payload in (
            self.save_payload(self.game.latestUpdate, "forged"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
        ):
            response = self.client.post(reverse("NTR:processNTRturn"), payload, content_type="application/json")
            self.assertEqual(response.status_code, 403)
        updated = Game.objects.get(id=self.game.id)
        self.assertEqual(updated.gameData, "")
        self.assertEqual(updated.latestUpdate, self.game.latestUpdate)

    def test_finishing_the_game_marks_the_winning_seat(self):
        winner_username = self.seat_usernames()[0]

        response = self.client.post(
            reverse("NTR:processNTRturn"),
            self.finish_payload([winner_username], [0, 1], winner_seats=[0]),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "FINISHED")
        self.assertEqual(self.game.gameData, "final position")
        winners = list(self.game.players.filter(winner=True).values_list("player__username", flat=True))
        self.assertEqual(winners, [winner_username])

    def test_draw_finishes_without_a_winner(self):
        response = self.client.post(
            reverse("NTR:processNTRturn"),
            self.finish_payload([], [0, 1], winner_seats=[]),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "FINISHED")
        self.assertEqual(self.game.players.filter(winner=True).count(), 0)

    def test_stale_resign_is_rejected(self):
        response = self.client.post(
            reverse("NTR:processNTRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": "stale"},
            content_type="application/json",
        )

        self.assertTrue(response.json()["syncError"])
        self.assertEqual(Game.objects.get(id=self.game.id).latestUpdate, self.game.latestUpdate)

    def test_poll_reports_a_finished_game(self):
        old_latest_update = self.game.latestUpdate
        self.client.post(
            reverse("NTR:processNTRturn"),
            self.finish_payload([self.seat_usernames()[0]], [0, 1]),
            content_type="application/json",
        )

        response = self.client.post(
            reverse("NTR:NTRdata", kwargs={"dataType": 3}),
            {"gameID": self.game.id, "latestUpdate": old_latest_update},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["latest"])
        self.assertTrue(response.json()["finishedGame"])

    def test_resigning_finishes_the_game_for_the_other_player(self):
        with patch("django_q.tasks.async_task") as task:
            response = self.post(self.creator, action="resign")

        self.assertEqual(response.json()["winnerSeats"], [1])
        self.assertTrue(response.json()["finishedGame"])
        self.assert_won_by(self.invited)
        # The leaver keeps their real name in the results.
        results = next(call.args[2] for call in task.call_args_list if "EndGame" in call.args[0])
        self.assertEqual([row[0] for row in results], ["invited", "creator"])

    def test_resigning_a_practice_game_is_refused(self):
        self.game.startingOptions = json.dumps([rfNTR.DEFAULT_SCENARIO, rf.SO_TRAINING_GAME])
        self.game.save()

        self.assertEqual(self.post(self.creator, action="resign").status_code, 403)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "ACTIVE")

    def test_kickout_needs_a_timed_out_opponent_and_a_fresh_position(self):
        kick = {"action": "kickout", "kickedSeat": 0, "kickedName": "creator"}
        self.assertEqual(self.post(self.invited, **kick).status_code, 400)

        self.time_out()
        self.assertEqual(self.post(self.creator, **kick).status_code, 403)
        self.assertTrue(self.post(self.invited, **{**kick, "latestUpdate": "stale"}).json()["syncError"])
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "ACTIVE")

        response = self.post(self.invited, **kick)
        self.assertEqual(response.json()["winnerSeats"], [1])
        self.assert_won_by(self.invited)
        self.assertTrue(self.game.players.get(player=self.creator).is_kicked)
        self.assertEqual(self.game.rewindData, "")

    def test_passing_a_kickout_restarts_the_clock(self):
        self.assertEqual(self.post(self.invited, action="passKickout").status_code, 400)
        self.time_out()

        response = self.post(self.invited, action="passKickout")

        self.assertEqual(response.json()["kickoutRequired"], 0)
        self.assertGreater(response.json()["secondsToNextKickout"], 0)

    def test_a_finished_game_refuses_every_change(self):
        self.save(self.creator, "one", self.invited)
        self.post(self.creator, action="resign")
        for payload in (
            {**self.save_payload(0, "late"), "latestUpdate": Game.objects.get(id=self.game.id).latestUpdate},
            {"action": "resign"},
            {"action": "loadRewind"},
            {"action": "kickout", "kickedSeat": 0},
        ):
            response = self.post(self.invited, **payload)
            self.assertTrue(response.json()["alreadyFinished"])
        # The player who left may not act either.
        self.assertEqual(self.post(self.creator, action="loadRewind").status_code, 403)
        self.assert_won_by(self.invited)
        self.assertEqual(self.game.gameData, "one")

    def test_only_the_deciding_player_saves_through_an_attack(self):
        self.assertEqual(self.save(self.invited, "out of turn", self.creator).status_code, 403)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, "")

        # Attacker, defender, attacker: all inside the Allied turn.
        allied = {"phase": rfNTR.PHASE_ALLIED_TURN}
        self.assertEqual(self.save(self.creator, "threat", self.invited, **allied).status_code, 200)
        self.assertEqual(self.save(self.creator, "too soon", self.invited, **allied).status_code, 403)
        self.assertEqual(self.save(self.invited, "defence", self.creator, **allied).status_code, 200)
        self.assertEqual(self.save(self.creator, "attack", self.invited, **allied).status_code, 200)

    def test_two_rewinds_undo_two_saves(self):
        self.save(self.creator, "one", self.invited)
        self.save(self.invited, "two", self.creator, turn=3, phase=rfNTR.PHASE_ALLIED_TURN)

        self.assertEqual(self.post(self.creator, action="loadRewind").json()["gameData"], "one")
        self.game.refresh_from_db()
        self.assertEqual((self.game.turn, self.game.phase), (2, rfNTR.PHASE_FRENCH_TURN))
        self.assertTrue(self.game.players.get(player=self.invited).is_current)

        self.assertEqual(self.post(self.creator, action="loadRewind").json()["gameData"], "")
        self.assertIn("errorMessage", self.post(self.creator, action="loadRewind").json())
        self.assertEqual(self.save(self.creator, "again", self.invited).status_code, 200)

    def test_twenty_rewind_points_are_kept(self):
        users = [self.creator, self.invited]
        for i in range(22):
            self.save(users[i % 2], f"move {i}", users[(i + 1) % 2])

        self.game.refresh_from_db()
        self.assertEqual([point[0] for point in json.loads(self.game.rewindData)], [f"move {i}" for i in range(1, 21)])

    def test_opening_the_chat_only_clears_the_players_flag(self):
        self.game.players.update(has_chat_notification=True)
        with patch.object(Game, "save") as save:
            self.client.post(reverse("NTR:NTRdata", kwargs={"dataType": 2}), {"gameID": self.game.id}, content_type="application/json")

        save.assert_not_called()
        self.assertFalse(self.game.players.get(player=self.creator).has_chat_notification)
        self.assertTrue(self.game.players.get(player=self.invited).has_chat_notification)

    def test_poll_shows_who_left(self):
        old_latest_update = self.game.latestUpdate
        self.client.post(
            reverse("NTR:processNTRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": old_latest_update},
            content_type="application/json",
        )

        response = self.client.post(
            reverse("NTR:NTRdata", kwargs={"dataType": 3}),
            {"gameID": self.game.id, "latestUpdate": old_latest_update},
            content_type="application/json",
        )

        names = response.json()["playerNames"]
        self.assertEqual(names.count("NtrBot"), 1)
        self.assertIn("invited", names)
        self.assertTrue(response.json()["finishedGame"])
        self.assertEqual(response.json()["winnerSeats"], [1])


class NTRJoinTests(TestCase):
    def setUp(self):
        self.patcher = patch("django_q.tasks.async_task")
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        self.schedule_patcher = patch("django_q.tasks.schedule")
        self.schedule_patcher.start()
        self.addCleanup(self.schedule_patcher.stop)

        self.creator = User.objects.create_user(username="creator", password="pw")
        self.joiner = User.objects.create_user(username="joiner", password="pw")

        self.client.force_login(self.creator)
        self.client.post(reverse("NTR:createNTRgame"), base_post(player2="joiner"))
        self.game = Game.objects.get(gameCode="NTR")

    def test_joining_the_last_seat_starts_the_game(self):
        self.client.force_login(self.joiner)
        response = self.client.post(
            reverse("joinGame", kwargs={"gameType": "NTR"}),
            data=json.dumps({"gameID": self.game.id, "source": "ajax", "action": ""}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        self.assertEqual(self.game.players.count(), 2)
        self.assertEqual(self.game.players.filter(is_current=True).count(), 1)
        self.assertEqual(len(self.game.presenter().getArrayOfIsCurrentPlayers()), 1)

    def test_the_creators_side_is_honoured(self):
        for option, seat in ((rfNTR.SO_CREATOR_ALLIES, 0), (rfNTR.SO_CREATOR_FRENCH, 1)):
            self.client.force_login(self.creator)
            self.client.post(reverse("NTR:createNTRgame"), base_post(player2="joiner", sides=str(option)))
            game = Game.objects.filter(gameCode="NTR").latest("id")
            self.assertIn(option, json.loads(game.startingOptions))
            self.client.force_login(self.joiner)
            self.client.post(
                reverse("joinGame", kwargs={"gameType": "NTR"}),
                data=json.dumps({"gameID": game.id, "source": "ajax", "action": ""}),
                content_type="application/json",
            )
            # The draw must not decide it: start again with other seeds.
            for _ in range(5):
                game.presenter().startGame(Mock(user=self.joiner))
                self.assertEqual(game.players.get(player=self.creator).seat_order, seat)
                self.assertTrue(game.players.get(seat_order=0).is_current)


class NTRTeamStartTests(TestCase):
    def setUp(self):
        self.patcher = patch("django_q.tasks.async_task")
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        self.schedule_patcher = patch("django_q.tasks.schedule")
        self.schedule_patcher.start()
        self.addCleanup(self.schedule_patcher.stop)
        self.users = [User.objects.create_user(username=f"team{i}", password="pw") for i in range(8)]

    def start_team_game(self, team_rules, size=4):
        self.client.force_login(self.users[0])
        invites = {f"player{index}": f"team{index - 1}" for index in range(2, size + 1)}
        self.client.post(
            reverse("NTR:createNTRgame"),
            base_post(playerNumber=str(size), teamRules=team_rules, **invites),
        )
        game = Game.objects.filter(gameCode="NTR").latest("id")
        for user in self.users[1:size]:
            self.client.force_login(user)
            self.client.post(
                reverse("joinGame", kwargs={"gameType": "NTR"}),
                data=json.dumps({"gameID": game.id, "source": "ajax", "action": ""}),
                content_type="application/json",
            )
        game.refresh_from_db()
        return game

    def test_full_rule_19_opens_with_the_senior_seat_only(self):
        for size in (4, 6, 8):
            with self.subTest(size=size):
                game = self.start_team_game("full", size)
                self.assertEqual(game.gameStatus, "ACTIVE")
                self.assertEqual(game.maxPlayers, size)
                self.assertEqual(list(game.players.filter(is_current=True).values_list("seat_order", flat=True)), [0])
                self.assertEqual(len(game.presenter().getArrayOfIsCurrentPlayers()), 1)

    def test_shared_command_opens_with_the_whole_first_team(self):
        for size in (4, 6, 8):
            with self.subTest(size=size):
                game = self.start_team_game("shared", size)
                self.assertEqual(game.gameStatus, "ACTIVE")
                self.assertEqual(game.maxPlayers, size)
                self.assertEqual(
                    sorted(game.players.filter(is_current=True).values_list("seat_order", flat=True)),
                    list(range(size // 2)),
                )
