import base64
import gzip
import json
import time
from unittest.mock import patch

from django.contrib.messages import get_messages
from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse

from Lobby.models import Game, GamePlayer, Tournament, User
from Lobby.sharedFunctions.sharedFunctions import (
    SF_addTournamentTrophy,
    SF_getTournamentTrophies,
    SF_startAnyTournament,
)
from ROW import ROWconstants as rfROW


def messages(response):
    return [str(m) for m in get_messages(response.wsgi_request)]


def encode_row_game(payload):
    text = json.dumps(payload, separators=(",", ":"))
    return base64.b64encode(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)).decode("ascii")


def decode_row_game(value):
    return json.loads(gzip.decompress(base64.b64decode(value)).decode("utf-8"))


def row_payload(state=None, history=None, turn=1, opening=None, display_names=None):
    if state is None:
        state = [0, [], rfROW.STATUS_VALUES.index("STARTED")]
    return encode_row_game([rfROW.EXPORT_VERSION, state, history or [], turn, opening, display_names])


class ROWGameFlowTests(TestCase):
    """End-to-end smoke test for the ROW (Great Western Trail) game shell.

    The rules live in the Vue client; the server only stores the whole
    serialized state and passes the turn. This exercises create -> show ->
    save (turn submission) -> show to make sure the minimal server surface
    works, including the presenter hooks used by the shared view helpers.
    """

    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        User.objects.create_user(username="SHADOW", password="pw")
        self.client.force_login(self.creator)

    def test_create_page_wires_username_autocomplete(self):
        response = self.client.get(reverse("createROWpage"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "createGamePage")
        self.assertContains(response, "Lobby/createROW.js")
        self.assertContains(response, 'value="FIRST_RTTN"')
        self.assertNotContains(response, 'id="railsToTheNorth"')

    def test_show_page_uses_the_fixed_width_viewport(self):
        game = self._create_training_game()
        response = self.client.get(reverse("ROW:showROWgame", args=[game.pk]))
        self.assertContains(response, 'name="viewport" content="width=1050, interactive-widget=resizes-content"')

    def _create_training_game(self):
        response = self.client.post(
            reverse("ROW:createROWgame"),
            {
                "playerNumber": "2",
                "gameName": "ROW test",
                "gameDescription": "",
                "pace": "40",
                "kickoutDuration": "100",
                "trainingGame": "1",
            },
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="ROW")
        self.assertEqual(game.gameStatus, "ACTIVE")
        return game

    def test_practice_alias_is_handed_over_once_from_creator_notes(self):
        response = self.client.post(reverse("ROW:createROWgame"), {
            "playerNumber": 2, "trainingGame": 102, "player2": "Trail Partner",
            "edition": "SECOND", "simmental": 1, "mode": "STRATEGIC",
        })
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="ROW")
        self.assertEqual(json.loads(game.players.get(player=self.creator).notes), ["Trail Partner"])
        show = self.client.get(reverse("ROW:showROWgame", args=[game.pk]))
        self.assertEqual(show.context["displayNames"], {"SHADOW": "Trail Partner"})
        self.assertEqual(show.context["notes"], "")
        self.assertEqual(game.players.get(player=self.creator).notes, "")
        rematch = self.client.get(reverse("createROWpage", args=[game.pk])).context["rematchOptions"]
        self.assertEqual(rematch["playerNames"], ["SHADOW"])
        self.assertCountEqual(rematch["startingOptions"], [102, 2, 4, 20])

    def test_creation_rejects_practice_with_garth(self):
        response = self.client.post(reverse("ROW:createROWgame"), {
            "playerNumber": 2, "trainingGame": 102, "rowAI": 1,
        })
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Game.objects.filter(gameCode="ROW").exists())

    def test_colour_preference_is_loaded_on_show_page(self):
        game = self._create_training_game()
        page = self.client.get(reverse("profileROW"))
        self.assertContains(page, "page-profile")
        self.assertContains(page, 'name="rowColour"')
        self.assertContains(page, 'name="rowArrows"')
        self.assertEqual(self.client.post(reverse("profileROW"), {"rowColour": 3}).status_code, 302)
        show = self.client.get(reverse("ROW:showROWgame", args=[game.pk]))
        self.assertEqual(show.context["preferredROWoptions"], [3, 0])
        self.assertEqual(self.client.post(reverse("profileROW"), {"rowColour": 3, "rowArrows": 1}).status_code, 302)
        page = self.client.get(reverse("profileROW"))
        self.assertEqual(page.context["arrows"], 1)
        show = self.client.get(reverse("ROW:showROWgame", args=[game.pk]))
        self.assertEqual(show.context["preferredROWoptions"], [3, 1])

    def test_mini_tournament_dispatch_creates_row_game(self):
        admin = User.objects.create_user(username="admin")
        other = User.objects.create_user(username="other")
        page = self.client.get(reverse("createROWminiTournament"))
        self.assertContains(page, 'id="playersPerGameMT"')
        self.assertContains(page, 'id="edition"')
        self.assertContains(page, 'id="mode"')
        self.assertContains(page, reverse("createROWminiTournament"))
        self.assertNotContains(page, 'id="playerNumber"')
        self.assertNotContains(page, 'id="rowAI"')
        with patch("django_q.tasks.async_task"), patch("django_q.tasks.schedule"):
            response = self.client.post(reverse("createROWminiTournament"), {
                "tournamentName": "ROW Cup", "tournamentDescription": "", "tournamentFormat": "RR",
                "playersPerGameMT": 2, "totalPlayersMT": 6, "invtedPlayersListMT": "[]",
                "edition": "SECOND", "simmental": "1", "mode": "STRATEGIC",
            })
            self.assertEqual(response.status_code, 302)
            tournament = Tournament.objects.get(gameCode="ROW")
            self.assertCountEqual(
                json.loads(tournament.startingOptions),
                [rfROW.SO_SECOND_EDITION, rfROW.SO_SIMMENTAL, rfROW.SO_MODE_STRATEGIC],
            )
            tournament.startingPlayers.add(other)
            request = RequestFactory().get("/")
            request.user = admin
            SF_startAnyTournament(request, tournament)
        game = Game.objects.get(relatedMiniTournament=tournament)
        self.assertEqual(game.gameCode, "ROW")
        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertEqual(game.players.count(), 2)

    def test_mini_tournament_rejects_illegal_player_count(self):
        with patch("django_q.tasks.async_task"):
            response = self.client.post(reverse("createROWminiTournament"), {
                "tournamentName": "Too Big", "tournamentDescription": "", "tournamentFormat": "RR",
                "playersPerGameMT": 5, "totalPlayersMT": 10, "invtedPlayersListMT": "[]",
            })
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("createROWminiTournament"))
        self.assertFalse(Tournament.objects.filter(gameCode="ROW").exists())

    @patch("django_q.tasks.async_task")
    def test_points_tournament_receives_row_final_positions(self, async_task):
        admin = User.objects.create_user(username="admin")
        other = User.objects.create_user(username="other")
        with patch("django_q.tasks.async_task"), patch("django_q.tasks.schedule"):
            response = self.client.post(reverse("createROWminiTournament"), {
                "tournamentName": "ROW Points Cup", "tournamentDescription": "", "tournamentFormat": "PT",
                "playersPerGameMT": 2, "totalPlayersMT": 6, "invtedPlayersListMT": "[]",
            })
            self.assertEqual(response.status_code, 302)
            tournament = Tournament.objects.get(gameCode="ROW")
            tournament.startingPlayers.add(other)
            request = RequestFactory().get("/")
            request.user = admin
            SF_startAnyTournament(request, tournament)
        game = Game.objects.get(relatedMiniTournament=tournament)
        points_before = {row[0]: row[1] for row in json.loads(tournament.tournamentPointsData)}
        seats = {gp.player.username: gp.seat_order for gp in game.players.select_related("player")}

        response = self._post_turn({
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": game.latestUpdate,
            "gameData": row_payload(),
            "turn": 1,
            "phase": 2,
            "status": "FINISHED",
            "allIsCurrentPlayers": [self.creator.username],
            "allRemainingPlayersInTurnOrder": [self.creator.username, other.username],
            "allIsCurrentPlayerSeats": [seats[self.creator.username]],
            "allRemainingPlayerSeats": [seats[self.creator.username], seats[other.username]],
            "winnerUsername": [other.username],
            "finalPositions": [[seats[other.username]], [seats[self.creator.username]]],
            "winnerSeats": [seats[other.username]],
            "tournamentData": [[other.username], [self.creator.username, 0]],
            "saveRewind": False,
        })
        self.assertEqual(response.status_code, 200)
        tournament.refresh_from_db()
        points_after = {row[0]: row[1] for row in json.loads(tournament.tournamentPointsData)}
        self.assertGreater(points_after[other.username], points_before[other.username])
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).winner)

    def test_trophy_read_pads_short_table_without_saving(self):
        profile = self.creator.profile
        profile.FCMtournamentTrophies = "[[4,3,2,1,0]]"
        profile.save(update_fields=["FCMtournamentTrophies"])

        rows = SF_getTournamentTrophies(profile)
        self.assertEqual(len(rows), 12)  # header row + one per trophy game
        self.assertTrue(all(len(row) == 3 for row in rows))
        self.assertEqual(rows[0], [4, 3, 2])
        profile.refresh_from_db()
        self.assertEqual(profile.FCMtournamentTrophies, "[[4,3,2,1,0]]")

    def test_row_main_trophy_extends_the_table(self):
        profile = self.creator.profile
        profile.FCMtournamentTrophies = "[[0,0,0]]"
        profile.save(update_fields=["FCMtournamentTrophies"])

        SF_addTournamentTrophy(profile, "ROW", 0)
        profile.refresh_from_db()
        rows = json.loads(profile.FCMtournamentTrophies)
        self.assertEqual(len(rows), 12)  # header row + one per trophy game
        self.assertEqual(rows[0], [0, 0, 0])
        self.assertEqual(rows[9], [1, 0, 0])

    def test_edition_dropdown_maps_to_starting_options(self):
        cases = [
            ("FIRST", {}, []),
            ("FIRST_RTTN", {}, [rfROW.SO_RTTN]),
            ("SECOND", {"simmental": "1", "railsToTheNorth": "1"}, [rfROW.SO_SECOND_EDITION, rfROW.SO_SIMMENTAL]),
        ]
        for edition, extra, expected in cases:
            response = self.client.post(
                reverse("ROW:createROWgame"),
                {
                    "playerNumber": "2",
                    "gameName": edition,
                    "gameDescription": "",
                    "pace": "40",
                    "kickoutDuration": "100",
                    "trainingGame": "1",
                    "edition": edition,
                    **extra,
                },
            )
            self.assertEqual(response.status_code, 302)
            options = json.loads(Game.objects.get(gameName=edition).startingOptions)
            # Second edition must ignore the old Rails to the North field.
            self.assertEqual(
                [code for code in (rfROW.SO_SECOND_EDITION, rfROW.SO_RTTN, rfROW.SO_SIMMENTAL) if code in options],
                expected,
            )

    def test_show_page_renders_for_involved_player(self):
        game = self._create_training_game()
        response = self.client.get(reverse("ROW:showROWgame", kwargs={"game_id": game.id}))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "initData.gameID")

    def test_save_turn_persists_game_data_and_bumps_latest_update(self):
        game = self._create_training_game()
        old_latest = game.latestUpdate
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": game.latestUpdate,
            "gameData": row_payload(),
            "turn": 1,
            "phase": 1,
            "status": "ACTIVE",
            "allIsCurrentPlayers": ["creator"],
            "allRemainingPlayersInTurnOrder": ["creator", "SHADOW"],
            "saveRewind": True,
        }
        response = self.client.post(
            reverse("ROW:processROWturn"),
            data=json.dumps(payload),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertIn("latestUpdate", body)

        game.refresh_from_db()
        self.assertEqual(decode_row_game(game.gameData)[0], 1)
        self.assertNotEqual(game.latestUpdate, old_latest)

        # Reloading the show page must not blow up on stored state.
        reload = self.client.get(reverse("ROW:showROWgame", kwargs={"game_id": game.id}))
        self.assertEqual(reload.status_code, 200)

    def test_show_page_passes_compressed_game_data_as_a_string(self):
        game = self._create_training_game()
        game.gameData = row_payload()
        game.save(update_fields=["gameData"])

        response = self.client.get(reverse("ROW:showROWgame", kwargs={"game_id": game.id}))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'initData.gameData = "')
        self.assertNotContains(response, "initData.gameData = JSON.parse")

    def test_mid_turn_save_persists_without_handing_over_and_adds_a_rewind_point(self):
        game = self._create_training_game()
        # Make the acting user the current seat so the normal save path would
        # record availability and accept the payload's handover array.
        game.players.update(is_current=False)
        game.players.filter(player=self.creator).update(is_current=True)
        # The turn-start state is what the mid-turn save must leave behind.
        old_game_data = row_payload(["TURN_START"])
        game.gameData = old_game_data
        game.rewindData = ""
        game.save(update_fields=["gameData", "rewindData"])
        old_latest = game.latestUpdate
        profile = self.creator.profile
        before_move = list(profile.availabilityMoveCounts)
        before_turn = list(profile.availabilityTurnCounts)
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": game.latestUpdate,
            # A malicious client must not be able to hand the turn to another seat here.
            "gameData": row_payload(["MID_TURN"]),
            "turn": 1,
            "phase": 1,
            "status": "ACTIVE",
            "allIsCurrentPlayers": ["SHADOW"],
            "allRemainingPlayersInTurnOrder": ["SHADOW", "creator"],
            "saveRewind": True,
            "midTurnSave": True,
        }
        response = self._post_turn(payload)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertNotIn("syncError", body)

        game.refresh_from_db()
        self.assertEqual(decode_row_game(game.gameData)[1], ["MID_TURN"])
        self.assertNotEqual(game.latestUpdate, old_latest)
        rewind = json.loads(game.rewindData)
        self.assertEqual(rewind[-1][0], old_game_data)
        self.assertTrue(game.players.get(player=self.creator).is_current)
        self.assertFalse(game.players.get(player__username="SHADOW").is_current)

        profile.refresh_from_db()
        self.assertEqual(profile.availabilityMoveCounts, before_move)
        self.assertEqual(profile.availabilityTurnCounts, before_turn)

        # A normal save after the checkpoint still advances the turn normally.
        follow_up = {
            **payload,
            "latestUpdate": game.latestUpdate,
            "gameData": row_payload(["AFTER_MID_TURN"]),
            "allIsCurrentPlayers": ["SHADOW"],
            "allRemainingPlayersInTurnOrder": ["SHADOW", "creator"],
            "midTurnSave": False,
            "saveRewind": False,
        }
        response = self._post_turn(follow_up)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("syncError", response.json())
        game.refresh_from_db()
        self.assertFalse(game.players.get(player=self.creator).is_current)
        self.assertTrue(game.players.get(player__username="SHADOW").is_current)

    def test_rewind_history_names_the_clicking_account(self):
        game = self._create_training_game()
        creator_gp = game.players.get(player=self.creator)
        # The current seat was another player, but the history row names the clicker.
        state = [
            0,
            [],
            rfROW.STATUS_VALUES.index("STARTED"),
            [["SHADOW", 0, 0], ["creator", 1, 0]],
            [0, 1],
            0,
        ]
        game.gameData = row_payload(state=state)
        game.rewindData = json.dumps([[row_payload(["OLDER"]), {}, {}]])
        game.save(update_fields=["gameData", "rewindData"])
        response = self._post_turn({"action": "loadRewind", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        restored = decode_row_game(body["gameData"])
        [entry] = restored[rfROW.EXPORT_HISTORY]
        self.assertEqual(entry[:2], [rfROW.HIST_REWIND, creator_gp.seat_order])
        self.assertIn("secondsToNextKickout", body)
        self.assertIn("kickoutRequired", body)
        self.assertIn("KickoutFlexiDataArray", body)

    def test_rewind_history_shows_admin_for_superuser_without_a_seat(self):
        game = self._create_training_game()
        admin = User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(admin)
        game.rewindData = json.dumps([[row_payload(["OLDER"]), {}, {}]])
        game.save(update_fields=["rewindData"])
        response = self._post_turn({"action": "loadRewind", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 200, response.content)
        restored = decode_row_game(response.json()["gameData"])
        [entry] = restored[rfROW.EXPORT_HISTORY]
        self.assertEqual(entry[:2], [rfROW.HIST_REWIND, -1])

    def test_pass_kickout_resets_the_standard_clock(self):
        game, _other = self._active_two_player_game(kickout_duration=100)
        old_update = str(int(time.time() * 1000) - 25 * 60 * 60 * 1000)
        game.latestUpdate = old_update
        game.save(update_fields=["latestUpdate"])
        response = self._post_turn({"action": "passKickout", "gameID": game.id, "latestUpdate": old_update})
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["kickoutRequired"], 0)
        self.assertGreater(body["secondsToNextKickout"], 0)
        self.assertIn("KickoutFlexiDataArray", body)
        game.refresh_from_db()
        self.assertNotEqual(game.latestUpdate, old_update)

    @override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
    def test_lobby_wiring_includes_row(self):
        from Lobby.sharedFunctions.sharedFunctions import SF_getRequiredExp
        from Lobby.views import GAME_BOX_IMAGES

        self.assertEqual(SF_getRequiredExp("ROW"), 2)
        self.assertEqual(GAME_BOX_IMAGES["ROW"], "ROW/images/row/box.jpg")
        new_games = self.client.get(reverse("newGamesPage"))
        self.assertContains(new_games, reverse("createROWpage"))
        html = new_games.content.decode()
        self.assertLess(html.index(reverse("createBUSpage")), html.index(reverse("createROWpage")))
        self.assertLess(html.index(reverse("createROWpage")), html.index(reverse("createCNSpage")))
        self.assertContains(self.client.get(reverse("newMiniTournaments")), reverse("createROWminiTournament"))
        lobby = self.client.get(reverse("index"))
        self.assertNotContains(lobby, f'href="{reverse("createROWpage")}"')
        self.assertNotContains(lobby, "Click here to Play!")
        self.assertNotContains(lobby, "ROW/images/row/box.jpg")
        self.client.logout()
        landing = self.client.get(reverse("index"))
        self.assertContains(landing, reverse("createROWpage"))
        self.assertContains(landing, reverse("ROW:ROWhelp"))
        self.assertContains(landing, "carousel_ROW.webp")

    def test_anonymous_show_page_has_the_default_colour_preference(self):
        game = self._create_training_game()
        self.client.logout()
        response = self.client.get(reverse("ROW:showROWgame", args=[game.pk]))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "initData.preferredROWoptions = [-1];")

    def test_game_start_save_is_the_first_rewind_point(self):
        game = self._create_training_game()
        start_state = [0, [], rfROW.STATUS_VALUES.index("STARTED")]
        start_data = row_payload(state=start_state, opening=["OPENING"])
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": game.latestUpdate,
            "gameData": start_data,
            "turn": 1,
            "phase": 1,
            "status": "ACTIVE",
            "allIsCurrentPlayers": ["creator"],
            "allRemainingPlayersInTurnOrder": ["creator", "SHADOW"],
            "saveRewind": True,
            "gameStart": True,
        }
        response = self._post_turn(payload)
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.gameData, start_data)
        self.assertEqual(json.loads(game.rewindData), [[start_data, {}, {}]])

        # Rewinding before the first turn ends returns the opening position.
        response = self._post_turn({"action": "loadRewind", "gameID": game.id, "latestUpdate": game.latestUpdate})
        rewound = response.json()["gameData"]
        restored = decode_row_game(rewound)
        [entry] = restored[rfROW.EXPORT_HISTORY]
        self.assertEqual(entry[:2], [rfROW.HIST_REWIND, game.players.get(player=self.creator).seat_order])
        self.assertEqual(restored[rfROW.EXPORT_STATE], start_state)
        self.assertEqual(restored[rfROW.EXPORT_OPENING], ["OPENING"])
        game.refresh_from_db()

        # Playing on from the opening must not duplicate the start point.
        payload.update(
            {
                "latestUpdate": game.latestUpdate,
                "gameData": row_payload(["TURN_2"], turn=2),
                "turn": 2,
                "gameStart": False,
            }
        )
        response = self._post_turn(payload)
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(json.loads(game.rewindData), [[rewound, {}, {}]])

    def test_compressed_first_save_keeps_an_opening_rewind_point(self):
        game, _other = self._active_two_player_game()
        game.gameData = ""
        game.save(update_fields=["gameData"])
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": game.latestUpdate,
            "gameData": encode_row_game([1, ["FIRST"], [], 1, ["OPENING"], None]),
            "turn": 2,
            "phase": 1,
            "status": "ACTIVE",
            "allIsCurrentPlayers": ["creator"],
            "allRemainingPlayersInTurnOrder": ["creator", "row-other"],
            "saveRewind": True,
        }
        response = self._post_turn(payload)
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        points = json.loads(game.rewindData)
        self.assertEqual(len(points), 1)
        restored = decode_row_game(points[0][0])
        self.assertEqual(restored[rfROW.EXPORT_OPENING], ["OPENING"])
        self.assertEqual(restored[rfROW.EXPORT_HISTORY], [])

    def test_stale_save_rejected(self):
        game = self._create_training_game()
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": "1",
            "gameData": "{}",
            "turn": 1,
            "phase": 1,
            "status": "ACTIVE",
            "allIsCurrentPlayers": ["creator"],
            "allRemainingPlayersInTurnOrder": ["creator"],
            "saveRewind": False,
        }
        response = self.client.post(
            reverse("ROW:processROWturn"),
            data=json.dumps(payload),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json().get("syncError"))

    def _active_two_player_game(self, kickout_duration=100):
        other = User.objects.create_user(username="row-other", password="pw")
        latest = str(int(time.time() * 1000))
        game = Game.objects.create(
            gameCode="ROW",
            gameName="ROW kickout test",
            creator=self.creator,
            host=self.creator,
            gameStatus="ACTIVE",
            maxPlayers=2,
            turn=1,
            phase=1,
            created=latest,
            latestUpdate=latest,
            kickoutDuration=kickout_duration,
            gameData=row_payload(),
            startingOptions="[]",
            zoomLevels="[16,16]",
            serverCurrentPlayerNamesInTurnOrder=["creator", "row-other"],
        )
        GamePlayer.objects.create(game=game, player=self.creator, seat_order=0, is_current=True)
        GamePlayer.objects.create(game=game, player=other, seat_order=1, is_current=False)
        return game, other

    def _post_turn(self, payload):
        return self.client.post(
            reverse("ROW:processROWturn"),
            data=json.dumps(payload),
            content_type="application/json",
        )

    def test_resign_on_your_turn_promotes_the_next_player(self):
        game, other = self._active_two_player_game()
        third = User.objects.create_user(username="row-third", password="pw")
        game.maxPlayers = 3
        game.zoomLevels = "[16,16,16]"
        game.serverCurrentPlayerNamesInTurnOrder = ["creator", "row-other", "row-third"]
        game.save(update_fields=["maxPlayers", "zoomLevels", "serverCurrentPlayerNamesInTurnOrder"])
        GamePlayer.objects.create(game=game, player=third, seat_order=2, is_current=False)

        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("syncError", response.json())
        self.assertFalse(response.json().get("finishedGame"))

        game.refresh_from_db()
        creator_gp = GamePlayer.objects.get(game=game, player=self.creator)
        other_gp = GamePlayer.objects.get(game=game, player=other)
        self.assertTrue(creator_gp.is_missing)
        self.assertFalse(creator_gp.is_current)
        self.assertTrue(other_gp.is_current)
        self.assertEqual(game.serverCurrentPlayerNamesInTurnOrder, ["row-other", "row-third"])
        self.assertEqual(decode_row_game(game.gameData)[rfROW.EXPORT_HISTORY][0][:2], [rfROW.HIST_RESIGN, 0])

    @patch("django_q.tasks.async_task")
    def test_resign_with_two_players_ends_the_game(self, async_task):
        game, other = self._active_two_player_game()
        game.gameData = row_payload()
        game.save(update_fields=["gameData"])
        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json().get("finishedGame"))

        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).winner)
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).winner)
        self.assertEqual(decode_row_game(game.gameData)[rfROW.EXPORT_STATE][rfROW.STATE_STATUS], rfROW.STATUS_ENDED)

    @patch("django_q.tasks.async_task")
    def test_compressed_game_data_survives_resign_and_end_of_game(self, async_task):
        game, _other = self._active_two_player_game()
        state = [0, [], rfROW.STATUS_VALUES.index("STARTED")]
        game.gameData = encode_row_game([rfROW.EXPORT_VERSION, state, [], 1, None, None])
        game.save(update_fields=["gameData"])

        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json().get("finishedGame"))

        game.refresh_from_db()
        self.assertFalse(game.gameData.startswith("{"))
        payload = decode_row_game(game.gameData)
        self.assertEqual(payload[rfROW.EXPORT_STATE][rfROW.STATE_STATUS], rfROW.STATUS_ENDED)
        self.assertEqual(payload[rfROW.EXPORT_HISTORY][0][:2], [rfROW.HIST_RESIGN, 0])

    def test_last_active_player_cannot_resign(self):
        game, other = self._active_two_player_game()
        GamePlayer.objects.filter(game=game, player=other).update(is_missing=True)
        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 403)
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).is_missing)

    def test_missing_player_cannot_resign_again(self):
        game, _other = self._active_two_player_game()
        GamePlayer.objects.filter(game=game, player=self.creator).update(is_missing=True)
        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 403)

    def test_stale_resign_is_rejected(self):
        game, _other = self._active_two_player_game()
        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": "1"})
        self.assertTrue(response.json().get("syncError"))
        game.refresh_from_db()
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).is_missing)

    @patch("django_q.tasks.async_task")
    def test_kickout_requires_the_timed_out_current_player(self, async_task):
        game, other = self._active_two_player_game(kickout_duration=1)
        game.latestUpdate = str(int(time.time() * 1000) - 120_000)
        game.serverCurrentPlayerNamesInTurnOrder = ["row-other", "creator"]
        game.save(update_fields=["latestUpdate", "serverCurrentPlayerNamesInTurnOrder"])
        GamePlayer.objects.filter(game=game, player=self.creator).update(is_current=False)
        GamePlayer.objects.filter(game=game, player=other).update(is_current=True)

        # The creator is not on turn, so they are not eligible.
        response = self._post_turn(
            {
                "action": "kickout",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "kickedName": "creator",
                "kickedSeat": GamePlayer.objects.get(game=game, player=self.creator).seat_order,
            }
        )
        self.assertEqual(response.status_code, 400)

        # The current player is eligible once the timer has expired.
        response = self._post_turn(
            {
                "action": "kickout",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "kickedName": "row-other",
                "kickedSeat": GamePlayer.objects.get(game=game, player=other).seat_order,
            }
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json().get("finishedGame"))
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).is_kicked)
        self.assertTrue(GamePlayer.objects.get(game=game, player=self.creator).winner)
        [entry] = decode_row_game(game.gameData)[rfROW.EXPORT_HISTORY]
        self.assertEqual(entry[:2], [rfROW.HIST_KICKOUT, 1])

    @patch("django_q.tasks.async_task")
    def test_super_user_kickout_votes_as_the_selected_seat(self, async_task):
        game, other = self._active_two_player_game(kickout_duration=1)
        third = User.objects.create_user(username="row-third", password="pw")
        game.maxPlayers = 3
        game.zoomLevels = "[16,16,16]"
        game.serverCurrentPlayerNamesInTurnOrder = ["row-other", "creator", "row-third"]
        game.latestUpdate = str(int(time.time() * 1000) - 120_000)
        game.save(update_fields=["maxPlayers", "zoomLevels", "serverCurrentPlayerNamesInTurnOrder", "latestUpdate"])
        GamePlayer.objects.create(game=game, player=third, seat_order=2, is_current=False)
        GamePlayer.objects.filter(game=game, player=self.creator).update(is_current=False)
        GamePlayer.objects.filter(game=game, player=other).update(is_current=True)
        User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(User.objects.get(username="BotKickStarter"))

        response = self._post_turn(
            {
                "action": "kickout",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "kickedName": "row-other",
                "kickedSeat": GamePlayer.objects.get(game=game, player=other).seat_order,
                "seat": GamePlayer.objects.get(game=game, player=self.creator).seat_order,
            }
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn("creator", json.loads(response.json()["votesData"]))

    @patch("django_q.tasks.async_task")
    def test_finished_save_prefers_seat_payload_and_maps_legacy_names(self, async_task):
        game, other = self._active_two_player_game()
        creator_gp = GamePlayer.objects.get(game=game, player=self.creator)
        other_gp = GamePlayer.objects.get(game=game, player=other)
        response = self._post_turn(
            {
                "action": "saveGame",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "gameData": row_payload(),
                "turn": 1,
                "phase": 2,
                "status": "FINISHED",
                "allIsCurrentPlayers": [self.creator.username],
                "allRemainingPlayersInTurnOrder": [self.creator.username, other.username],
                "winnerUsername": [self.creator.username],
                "winnerSeat": other_gp.seat_order,
                "winnerSeats": [other_gp.seat_order],
                "finalPositions": [[self.creator.username], [other.username]],
                "finalPositionsSeats": [[other_gp.seat_order], [creator_gp.seat_order]],
                "tournamentData": [[other.username], [self.creator.username, 0]],
                "saveRewind": False,
            }
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).winner)
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).winner)

    @patch("django_q.tasks.async_task")
    def test_end_game_maps_seat_positions_and_puts_missing_players_last(self, async_task):
        game, other = self._active_two_player_game()
        GamePlayer.objects.filter(game=game, player=self.creator).update(is_missing=True)
        request = type("R", (), {"user": other})()

        game.presenter().endGame(request, ["row-other"], [[1], [0]], [], game.id)

        self.assertTrue(GamePlayer.objects.get(game=game, player=other).winner)
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).winner)
        end_call = next(call for call in async_task.call_args_list if call.args[0].endswith("SN_M_sendEndGameNotificationAnyGame"))
        final_results = end_call.args[2]
        self.assertEqual([row[0] for row in final_results], ["row-other", "creator"])
        self.assertEqual(final_results[-1][1], "Last")

    @patch("django_q.tasks.async_task")
    def test_save_resets_kickout_state_for_the_next_turn(self, async_task):
        game, other = self._active_two_player_game(kickout_duration=100)
        old_update = str(int(time.time() * 1000) - 25 * 60 * 60 * 1000)
        game.latestUpdate = old_update
        game.save(update_fields=["latestUpdate"])
        other_gp = GamePlayer.objects.get(game=game, player=other)
        creator_gp = GamePlayer.objects.get(game=game, player=self.creator)

        response = self._post_turn(
            {
                "action": "saveGame",
                "gameID": game.id,
                "latestUpdate": old_update,
                "gameData": row_payload(),
                "turn": 2,
                "phase": 1,
                "status": "ACTIVE",
                "allIsCurrentPlayers": ["row-other"],
                "allRemainingPlayersInTurnOrder": ["row-other", "creator"],
                "allIsCurrentPlayerSeats": [other_gp.seat_order],
                "allRemainingPlayerSeats": [other_gp.seat_order, creator_gp.seat_order],
                "saveRewind": False,
                "checkName": "creator",
            }
        )
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["kickoutRequired"], 0)
        flexi = dict(body["KickoutFlexiDataArray"])
        self.assertGreaterEqual(flexi.get("creator", 0), 3500)

    def test_lightweight_poll_returns_latest_without_game_data(self):
        game, _other = self._active_two_player_game()
        unchanged = self.client.post(
            reverse("ROW:ROWdata", kwargs={"dataType": 3}),
            data=json.dumps({"gameID": game.id, "latestUpdate": game.latestUpdate}),
            content_type="application/json",
        )
        unchanged_body = unchanged.json()
        self.assertTrue(unchanged_body["latest"])
        self.assertIn("kickoutVotesData", unchanged_body)
        self.assertIn("secondsToNextKickout", unchanged_body)
        self.assertIn("kickoutRequired", unchanged_body)
        self.assertIn("KickoutFlexiDataArray", unchanged_body)
        self.assertNotIn("gameData", unchanged_body)

        changed = self.client.post(
            reverse("ROW:ROWdata", kwargs={"dataType": 3}),
            data=json.dumps({"gameID": game.id, "latestUpdate": "1"}),
            content_type="application/json",
        )
        body = changed.json()
        self.assertFalse(body["latest"])
        self.assertIn("gameData", body)
        self.assertEqual(body["currentPlayerNames"], ["creator", "row-other"])

    def test_finished_game_ignores_late_saves(self):
        game, _other = self._active_two_player_game()
        game.gameStatus = "FINISHED"
        game.gameData = '{"final":true}'
        game.save(update_fields=["gameStatus", "gameData"])

        response = self._post_turn(
            {
                "action": "saveGame",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "gameData": '{"changed":true}',
                "turn": 2,
                "phase": 1,
                "status": "ACTIVE",
                "allIsCurrentPlayers": ["creator"],
                "allRemainingPlayersInTurnOrder": ["creator", "row-other"],
                "saveRewind": False,
            }
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json().get("finishedGame"))
        game.refresh_from_db()
        self.assertEqual(game.gameData, '{"final":true}')
        self.assertEqual(game.turn, 1)

    def test_create_requires_login(self):
        self.client.logout()
        response = self.client.post(reverse("ROW:createROWgame"), {"playerNumber": "2"})
        self.assertEqual(response.status_code, 302)
        self.assertIn("/login/", response.url)
        self.assertFalse(Game.objects.filter(gameCode="ROW").exists())

    def test_anonymous_can_load_public_data(self):
        game, _other = self._active_two_player_game()
        self.client.logout()

        response = self.client.post(
            reverse("ROW:ROWdata", kwargs={"dataType": 3}),
            data=json.dumps({"gameID": game.id, "latestUpdate": 0}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertFalse(body["latest"])
        self.assertIn("gameData", body)
        hidden = json.loads(body["hiddenData"])
        self.assertEqual(hidden["players"], {})
        self.assertIn("private", response["Cache-Control"])
        self.assertIn("no-store", response["Cache-Control"])

        chat = self.client.post(
            reverse("ROW:ROWdata", kwargs={"dataType": 2}),
            data=json.dumps({"gameID": game.id}),
            content_type="application/json",
        )
        self.assertEqual(chat.status_code, 401)
        reveal = self.client.post(
            reverse("ROW:ROWdata", kwargs={"dataType": 4}),
            data=json.dumps({"gameID": game.id}),
            content_type="application/json",
        )
        self.assertEqual(reveal.status_code, 401)

    def test_super_user_can_show_and_act_for_a_seat(self):
        game, other = self._active_two_player_game()
        User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(User.objects.get(username="BotKickStarter"))

        show = self.client.get(reverse("ROW:showROWgame", args=[game.pk]))
        self.assertEqual(show.status_code, 200)
        self.assertEqual(show.context["pov"], -1)

        response = self._post_turn(
            {"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate, "seat": 1}
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).is_missing)
