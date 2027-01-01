import base64
import gzip
import json
import time
from unittest.mock import patch

from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse

import Lobby.sharedFunctions.constants as rf
import UND.UNDconstants as rfUND
from Lobby.models import Game, GamePlayer, User
from Lobby.sharedFunctions.sharedNotifications import getGameStrings


def encode_und_game(payload):
    text = json.dumps(payload, separators=(",", ":"))
    return base64.b64encode(gzip.compress(text.encode("utf-8"), compresslevel=9, mtime=0)).decode("ascii")


def decode_und_game(value):
    return json.loads(gzip.decompress(base64.b64decode(value)).decode("utf-8"))


def und_payload(state=None, history=None, turn=1, finished=False, opening=None, display_names=None):
    if state is None:
        state = {"phase": "COMMIT", "current": 0, "seats": [{"hand": []}, {"hand": []}]}
    payload = [rfUND.EXPORT_VERSION, finished, state, history or [], turn]
    if opening is not None:
        payload = [rfUND.EXPORT_VERSION, finished, state, history or [], turn]
    if display_names is not None:
        payload.append(display_names)
    return encode_und_game(payload)


class UNDGameFlowTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.invited = User.objects.create_user(username="invited", password="pw")
        self.other = User.objects.create_user(username="other", password="pw")
        User.objects.create_user(username="SHADOW", password="pw")
        self.client.force_login(self.creator)

    def _create_training_game(self, **extra):
        data = {
            "playerNumber": "2",
            "gameName": "UND test",
            "gameDescription": "",
            "pace": "40",
            "kickoutDuration": "100",
            "trainingGame": "1",
            "scenario": "1",
        }
        data.update(extra)
        response = self.client.post(reverse("UND:createUNDgame"), data)
        self.assertEqual(response.status_code, 302, response.content)
        return Game.objects.get(gameCode="UND")

    def _active_two_player_game(self, kickout_duration=100):
        latest = str(int(time.time() * 1000))
        game = Game.objects.create(
            gameCode="UND",
            gameName="UND kickout test",
            creator=self.creator,
            host=self.creator,
            gameStatus="ACTIVE",
            maxPlayers=2,
            turn=1,
            phase=rfUND.PHASE_MAIN,
            created=latest,
            latestUpdate=latest,
            kickoutDuration=kickout_duration,
            gameData=und_payload(),
            startingOptions="[]",
            zoomLevels="[16,16]",
            serverData=json.dumps({"common": "COMMON", "opening": "OPENING"}),
            serverCurrentPlayerNamesInTurnOrder=["creator", "other"],
        )
        GamePlayer.objects.create(game=game, player=self.creator, seat_order=0, is_current=True, hiddenData="A")
        GamePlayer.objects.create(game=game, player=self.other, seat_order=1, is_current=False, hiddenData="B")
        return game, self.other

    def _post_turn(self, payload):
        return self.client.post(
            reverse("UND:processUNDturn"),
            data=json.dumps(payload),
            content_type="application/json",
        )

    def test_create_page_wires_autocomplete_scenario_and_shared_scripts(self):
        response = self.client.get(reverse("createUNDpage"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "createGamePage")
        self.assertContains(response, "Lobby/createUND.js")
        self.assertContains(response, 'id="scenario"')
        self.assertContains(response, '<option value="21">')
        self.assertContains(response, "createNewGameButton")

    def test_show_page_uses_fixed_width_viewport_and_no_bg_stats(self):
        game = self._create_training_game()
        response = self.client.get(reverse("UND:showUNDgame", args=[game.pk]))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'name="viewport" content="width=1400, interactive-widget=resizes-content"')
        self.assertContains(response, "UND/UNDvuedist/main.js")
        self.assertContains(response, "gamePanelTop.js")
        self.assertContains(response, 'data-cfasync="false"')
        self.assertNotContains(response, "bgStatsEnabled")
        self.assertNotContains(response, "qrcode.js")
        self.assertNotContains(response, "bgStats.js")

    def test_show_page_init_data_fields(self):
        game = self._create_training_game()
        response = self.client.get(reverse("UND:showUNDgame", args=[game.pk]))
        for field in (
            "initData.locale",
            "initData.gameID",
            "initData.gameName",
            "initData.gameData",
            "initData.hiddenData",
            "initData.gameCreationTimestamp",
            "initData.myZoomLevel",
            "initData.KickoutFlexiDataArray",
            "initData.startingOptions",
            "initData.displayNames",
            "initData.playerNames",
            "initData.currentPlayers",
            "initData.missingPlayers",
            "initData.statsExcludeVotesData",
            "initData.deleteVotesData",
            "initData.pov",
            "initData.turn",
            "initData.finishedGame",
            "initData.name",
            "initData.chatData",
            "initData.latestUpdate",
            "initData.nextURL",
            "initData.chatNotification",
            "initData.secondsToNextKickout",
            "initData.kickoutVotesData",
            "initData.kickoutVoteThreshold",
            "initData.notes",
        ):
            self.assertContains(response, field)

    def test_create_practice_game_starts_with_shadow_and_scenario_option(self):
        response = self.client.post(
            reverse("UND:createUNDgame"),
            {
                "playerNumber": "2",
                "gameName": "Practice run",
                "gameDescription": "",
                "pace": "40",
                "kickoutDuration": "100",
                "trainingGame": "1",
                "player2": "Fox",
                "scenario": "14",
            },
        )
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("indexListType", kwargs={"listType": "current"}))
        game = Game.objects.get(gameCode="UND")
        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertEqual(game.maxPlayers, 2)
        self.assertTrue(game.statsExcludedGame)
        options = json.loads(game.startingOptions)
        self.assertIn(rf.SO_TRAINING_GAME, options)
        self.assertIn(rfUND.SO_SCENARIO_BASE + 14, options)
        self.assertEqual(set(game.players.values_list("player__username", flat=True)), {"creator", "SHADOW"})
        self.assertEqual(json.loads(game.players.get(player=self.creator).notes), ["Fox"])
        active_players = game.players.filter(is_current=True)
        self.assertEqual(active_players.count(), 1)

    def test_practice_alias_is_handed_over_once_from_creator_notes(self):
        response = self.client.post(
            reverse("UND:createUNDgame"),
            {
                "playerNumber": "2",
                "trainingGame": "102",
                "player2": "Trail Partner",
                "scenario": "4",
            },
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="UND")
        self.assertEqual(json.loads(game.players.get(player=self.creator).notes), ["Trail Partner"])
        show = self.client.get(reverse("UND:showUNDgame", args=[game.pk]))
        self.assertEqual(show.context["displayNames"], {"SHADOW": "Trail Partner"})
        self.assertEqual(show.context["notes"], "")
        self.assertEqual(game.players.get(player=self.creator).notes, "")
        rematch = self.client.get(reverse("createUNDpage", args=[game.pk])).context["rematchOptions"]
        self.assertEqual(rematch["playerNames"], ["SHADOW"])
        self.assertCountEqual(rematch["startingOptions"], [102, 1004])

    def test_creation_rejects_invalid_scenario_and_player_count(self):
        for data in (
            {"playerNumber": "2", "scenario": "0"},
            {"playerNumber": "2", "scenario": "22"},
            {"playerNumber": "2", "scenario": "bad"},
            {"playerNumber": "1", "scenario": "1"},
            {"playerNumber": "3", "scenario": "1"},
        ):
            with self.subTest(data=data):
                response = self.client.post(reverse("UND:createUNDgame"), data)
                self.assertEqual(response.status_code, 400)
        self.assertFalse(Game.objects.filter(gameCode="UND").exists())

    def test_create_blank_and_private_and_invited_games(self):
        response = self.client.post(
            reverse("UND:createUNDgame"),
            {"playerNumber": "2", "gameName": "Open", "scenario": "2"},
        )
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("indexListType", kwargs={"listType": "waiting"}))
        game = Game.objects.get(gameName="Open")
        self.assertEqual(game.gameStatus, "AVAILABLE")
        self.assertEqual(json.loads(game.startingOptions), [1002])

        response = self.client.post(
            reverse("UND:createUNDgame"),
            {"playerNumber": "2", "gameName": "Private", "privateGame": "1", "scenario": "3"},
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameName="Private")
        self.assertEqual(game.gameStatus, "PRIVATE")
        self.assertIn(rfUND.SO_PRIVATE, json.loads(game.startingOptions))

        with patch("django_q.tasks.async_task"):
            response = self.client.post(
                reverse("UND:createUNDgame"),
                {"playerNumber": "2", "gameName": "Invited", "player2": "invited", "scenario": "4"},
            )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameName="Invited")
        self.assertEqual(game.gameStatus, "WAITING")
        self.assertEqual(list(game.invitedPlayers.values_list("username", flat=True)), ["invited"])

    def test_creation_rejects_conflicting_options_and_experienced_gate(self):
        response = self.client.post(
            reverse("UND:createUNDgame"),
            {"playerNumber": "2", "trainingGame": "1", "privateGame": "1"},
        )
        self.assertEqual(response.status_code, 400)
        response = self.client.post(
            reverse("UND:createUNDgame"),
            {"playerNumber": "2", "experiencedGame": "1"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(Game.objects.filter(gameCode="UND").exists())

    def test_creation_rejects_tournament_argument(self):
        from UND.common import create_und_game

        request = RequestFactory().post("/", {})
        request.user = self.creator
        with self.assertRaises(ValueError):
            create_und_game(request, tournamentObj=object())

    def test_learning_game_excludes_stats(self):
        with patch("django_q.tasks.async_task"):
            response = self.client.post(
                reverse("UND:createUNDgame"),
                {"playerNumber": "2", "learningGame": "1", "player2": "invited"},
            )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="UND")
        self.assertIn(rf.SO_LEARNING_GAME, json.loads(game.startingOptions))
        self.assertTrue(game.statsExcludedGame)

    @patch("django_q.tasks.async_task")
    def test_join_second_player_starts_game(self, _async_task):
        with patch("django_q.tasks.async_task"):
            self.client.post(
                reverse("UND:createUNDgame"),
                {"playerNumber": "2", "gameName": "Join me", "player2": "invited"},
            )
        game = Game.objects.get(gameCode="UND")
        self.client.force_login(self.invited)
        response = self.client.post(
            reverse("joinGame", kwargs={"gameType": "UND"}),
            data=json.dumps({"gameID": game.id, "source": "ajax", "action": ""}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["listToShow"], "ACTIVE")
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertEqual(game.players.count(), 2)
        self.assertEqual(game.players.filter(is_current=True).count(), 1)
        self.assertCountEqual(game.serverCurrentPlayerNamesInTurnOrder, ["creator", "invited"])

    def test_save_turn_persists_game_data_and_bumps_latest_update(self):
        game = self._create_training_game()
        old_latest = game.latestUpdate
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": game.latestUpdate,
            "gameData": und_payload(turn=2),
            "turn": 2,
            "phase": 1,
            "status": "ACTIVE",
            "allIsCurrentPlayers": ["creator"],
            "allRemainingPlayersInTurnOrder": ["creator", "SHADOW"],
            "saveRewind": True,
        }
        response = self._post_turn(payload)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertIn("latestUpdate", body)
        self.assertIn("secondsToNextKickout", body)
        self.assertIn("kickoutRequired", body)
        self.assertIn("KickoutFlexiDataArray", body)
        game.refresh_from_db()
        self.assertEqual(decode_und_game(game.gameData)[rfUND.EXPORT_TURN], 2)
        self.assertNotEqual(game.latestUpdate, old_latest)
        reload = self.client.get(reverse("UND:showUNDgame", kwargs={"game_id": game.id}))
        self.assertEqual(reload.status_code, 200)

    def test_show_page_passes_compressed_game_data_as_a_string(self):
        game = self._create_training_game()
        game.gameData = und_payload()
        game.save(update_fields=["gameData"])
        response = self.client.get(reverse("UND:showUNDgame", kwargs={"game_id": game.id}))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'initData.gameData = "')
        self.assertNotContains(response, "initData.gameData = JSON.parse")

    def test_mid_turn_save_persists_without_handing_over_and_adds_a_rewind_point(self):
        game = self._create_training_game()
        game.players.update(is_current=False)
        game.players.filter(player=self.creator).update(is_current=True)
        old_game_data = und_payload(state={"phase": "PLAY", "current": 0})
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
            "gameData": und_payload(state={"phase": "PLAY", "current": 0, "mid": True}),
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
        self.assertNotIn("syncError", response.json())
        game.refresh_from_db()
        self.assertTrue(decode_und_game(game.gameData)[rfUND.EXPORT_STATE]["mid"])
        self.assertNotEqual(game.latestUpdate, old_latest)
        rewind = json.loads(game.rewindData)
        self.assertEqual(rewind[-1][0], old_game_data)
        self.assertTrue(game.players.get(player=self.creator).is_current)
        self.assertFalse(game.players.get(player__username="SHADOW").is_current)
        profile.refresh_from_db()
        self.assertEqual(profile.availabilityMoveCounts, before_move)
        self.assertEqual(profile.availabilityTurnCounts, before_turn)

        follow_up = {
            **payload,
            "latestUpdate": game.latestUpdate,
            "gameData": und_payload(state={"phase": "COMMIT", "current": 1}),
            "allIsCurrentPlayers": ["SHADOW"],
            "allRemainingPlayersInTurnOrder": ["SHADOW", "creator"],
            "midTurnSave": False,
            "saveRewind": False,
        }
        with patch("django_q.tasks.schedule"):
            response = self._post_turn(follow_up)
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertFalse(game.players.get(player=self.creator).is_current)
        self.assertTrue(game.players.get(player__username="SHADOW").is_current)

    def test_game_start_save_is_the_first_rewind_point(self):
        game = self._create_training_game()
        start_state = {"phase": "PRETURN", "current": 0, "seats": [{"hand": []}, {"hand": []}]}
        start_data = und_payload(state=start_state)
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": game.latestUpdate,
            "gameData": start_data,
            "hiddenData": {"playerName": "creator", "player": "A", "opening": "OPENING"},
            "turn": 1,
            "phase": 1,
            "status": "ACTIVE",
            "allIsCurrentPlayers": ["creator"],
            "allRemainingPlayersInTurnOrder": ["creator", "SHADOW"],
            "saveRewind": True,
            "gameStart": True,
        }
        response = self._post_turn(payload)
        self.assertEqual(response.status_code, 200, response.content)
        game.refresh_from_db()
        self.assertEqual(game.gameData, start_data)
        rewind = json.loads(game.rewindData)
        self.assertEqual(len(rewind), 1)
        self.assertEqual(rewind[0][0], start_data)
        self.assertEqual(rewind[0][1].get("opening"), "OPENING")
        self.assertEqual(rewind[0][2].get("creator"), "A")

        response = self._post_turn({"action": "loadRewind", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 200, response.content)
        restored = decode_und_game(response.json()["gameData"])
        self.assertEqual(restored[rfUND.EXPORT_STATE], start_state)
        self.assertEqual(restored[rfUND.EXPORT_HISTORY][-1][:2], [rfUND.HIST_REWIND, game.players.get(player=self.creator).seat_order])

    def test_stale_save_rejected_without_mutation(self):
        game = self._create_training_game()
        old_data = game.gameData
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": "1",
            "gameData": und_payload(turn=9),
            "turn": 9,
            "phase": 1,
            "status": "ACTIVE",
            "allIsCurrentPlayers": ["creator"],
            "allRemainingPlayersInTurnOrder": ["creator"],
            "saveRewind": False,
        }
        response = self._post_turn(payload)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json().get("syncError"))
        game.refresh_from_db()
        self.assertEqual(game.gameData, old_data)

    def test_malformed_json_returns_400(self):
        game = self._create_training_game()
        response = self.client.post(
            reverse("UND:processUNDturn"), data="{not-json", content_type="application/json"
        )
        self.assertEqual(response.status_code, 400)
        response = self.client.post(
            reverse("UND:processUNDturn"),
            data=json.dumps({"gameID": game.id}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)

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
                "allRemainingPlayersInTurnOrder": ["creator", "other"],
                "saveRewind": False,
            }
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json().get("finishedGame"))
        game.refresh_from_db()
        self.assertEqual(game.gameData, '{"final":true}')
        self.assertEqual(game.turn, 1)

    def test_resign_with_two_players_ends_the_game(self):
        game, other = self._active_two_player_game()
        with patch("django_q.tasks.async_task"):
            response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertTrue(body.get("finishedGame"))
        self.assertEqual(body["secondsToNextKickout"], 0)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertEqual(game.phase, rfUND.PHASE_GAME_OVER)
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).winner)
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).winner)
        self.assertTrue(GamePlayer.objects.get(game=game, player=self.creator).is_missing)
        payload = decode_und_game(game.gameData)
        self.assertEqual(payload[rfUND.EXPORT_HISTORY][0][:2], [rfUND.HIST_RESIGN, 0])

    def test_resign_in_practice_game_is_rejected(self):
        game = self._create_training_game()
        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 403)
        self.assertFalse(game.players.get(player=self.creator).is_missing)

    def test_stale_resign_and_last_active_resign_rejected(self):
        game, _other = self._active_two_player_game()
        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": "1"})
        self.assertTrue(response.json().get("syncError"))
        game.refresh_from_db()
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).is_missing)

        GamePlayer.objects.filter(game=game, player=self.other).update(is_missing=True)
        response = self._post_turn({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate})
        self.assertEqual(response.status_code, 403)
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).is_missing)

    @patch("django_q.tasks.async_task")
    def test_kickout_requires_the_timed_out_current_player(self, _async_task):
        game, other = self._active_two_player_game(kickout_duration=1)
        game.latestUpdate = str(int(time.time() * 1000) - 120_000)
        game.serverCurrentPlayerNamesInTurnOrder = ["other", "creator"]
        game.save(update_fields=["latestUpdate", "serverCurrentPlayerNamesInTurnOrder"])
        GamePlayer.objects.filter(game=game, player=self.creator).update(is_current=False)
        GamePlayer.objects.filter(game=game, player=other).update(is_current=True)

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

        response = self._post_turn(
            {
                "action": "kickout",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "kickedName": "other",
                "kickedSeat": GamePlayer.objects.get(game=game, player=other).seat_order,
            }
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json().get("finishedGame"))
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).is_kicked)
        self.assertTrue(GamePlayer.objects.get(game=game, player=self.creator).winner)
        [entry] = decode_und_game(game.gameData)[rfUND.EXPORT_HISTORY]
        self.assertEqual(entry[:2], [rfUND.HIST_KICKOUT, 1])
        self.assertEqual(entry[3], [0])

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

    def test_save_resets_kickout_state_for_next_turn(self):
        game, other = self._active_two_player_game(kickout_duration=100)
        old_update = str(int(time.time() * 1000) - 25 * 60 * 60 * 1000)
        game.latestUpdate = old_update
        game.save(update_fields=["latestUpdate"])
        other_gp = GamePlayer.objects.get(game=game, player=other)
        creator_gp = GamePlayer.objects.get(game=game, player=self.creator)
        with patch("django_q.tasks.schedule"):
            response = self._post_turn(
                {
                    "action": "saveGame",
                    "gameID": game.id,
                    "latestUpdate": old_update,
                    "gameData": und_payload(turn=2),
                    "turn": 2,
                    "phase": 1,
                    "status": "ACTIVE",
                    "allIsCurrentPlayers": ["other"],
                    "allRemainingPlayersInTurnOrder": ["other", "creator"],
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

    def test_lightweight_poll_and_anonymous_public_data(self):
        game, _other = self._active_two_player_game()
        unchanged = self.client.post(
            reverse("UND:UNDdata", kwargs={"dataType": 3}),
            data=json.dumps({"gameID": game.id, "latestUpdate": game.latestUpdate}),
            content_type="application/json",
        )
        body = unchanged.json()
        self.assertTrue(body["latest"])
        self.assertIn("kickoutVotesData", body)
        self.assertIn("secondsToNextKickout", body)
        self.assertIn("kickoutRequired", body)
        self.assertIn("KickoutFlexiDataArray", body)
        self.assertNotIn("gameData", body)
        self.assertIn("no-store", unchanged["Cache-Control"])

        changed = self.client.post(
            reverse("UND:UNDdata", kwargs={"dataType": 3}),
            data=json.dumps({"gameID": game.id, "latestUpdate": "1"}),
            content_type="application/json",
        )
        body = changed.json()
        self.assertFalse(body["latest"])
        self.assertIn("gameData", body)
        self.assertEqual(body["currentPlayerNames"], ["creator", "other"])
        self.assertIn("no-store", changed["Cache-Control"])

        self.client.logout()
        public = self.client.post(
            reverse("UND:UNDdata", kwargs={"dataType": 3}),
            data=json.dumps({"gameID": game.id, "latestUpdate": "1"}),
            content_type="application/json",
        )
        self.assertEqual(public.status_code, 200)
        self.assertEqual(json.loads(public.json()["hiddenData"])["players"], {})
        self.assertIn("no-store", public["Cache-Control"])
        chat = self.client.post(
            reverse("UND:UNDdata", kwargs={"dataType": 2}),
            data=json.dumps({"gameID": game.id}),
            content_type="application/json",
        )
        self.assertEqual(chat.status_code, 401)
        reveal = self.client.post(
            reverse("UND:UNDdata", kwargs={"dataType": 4}),
            data=json.dumps({"gameID": game.id}),
            content_type="application/json",
        )
        self.assertEqual(reveal.status_code, 401)

    @patch("django_q.tasks.async_task")
    def test_super_user_can_show_and_act_for_a_seat(self, _async_task):
        game, other = self._active_two_player_game()
        User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(User.objects.get(username="BotKickStarter"))
        show = self.client.get(reverse("UND:showUNDgame", args=[game.pk]))
        self.assertEqual(show.status_code, 200)
        self.assertEqual(show.context["pov"], -1)

        response = self._post_turn(
            {"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate, "seat": 1}
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json().get("finishedGame"))
        self.assertTrue(GamePlayer.objects.get(game=game, player=other).is_missing)
        self.assertFalse(GamePlayer.objects.get(game=game, player=self.creator).is_missing)

    def test_create_requires_login(self):
        self.client.logout()
        response = self.client.post(reverse("UND:createUNDgame"), {"playerNumber": "2"})
        self.assertEqual(response.status_code, 302)
        self.assertIn("/login/", response.url)
        self.assertFalse(Game.objects.filter(gameCode="UND").exists())

    def test_chat_notes_zoom_vote_and_bug_entry(self):
        game = self._create_training_game()
        chat = self.client.post(
            reverse("UND:sendChatMessageUND"),
            data=json.dumps({"action": "sendChatMessage", "gameID": game.id, "newEntry": ["spoofed", 0, "hello"]}),
            content_type="application/json",
        )
        self.assertEqual(chat.status_code, 200)
        game.refresh_from_db()
        chat_data = json.loads(gzip.decompress(base64.b64decode(game.chatData)).decode("utf-8"))
        self.assertEqual(chat_data[0][0], "creator")
        self.assertEqual(chat_data[0][2], "hello")
        self.assertIn("no-store", chat["Cache-Control"])

        notes = self.client.post(
            reverse("UND:saveNotesUND"),
            data=json.dumps({"gameID": game.id, "notes": "my note"}),
            content_type="application/json",
        )
        self.assertEqual(notes.status_code, 200)
        self.assertTrue(notes.json()["notePosted"])
        self.assertEqual(game.players.get(player=self.creator).notes, "my note")

        zoom = self.client.put(
            reverse("UND:saveZoomUND"),
            data=json.dumps({"action": "zoom", "gameID": game.id, "zoomLevel": 20, "playerNumber": 0}),
            content_type="application/json",
        )
        self.assertEqual(zoom.status_code, 200)
        game.refresh_from_db()
        self.assertIn(20, json.loads(game.zoomLevels))

        vote = self.client.post(
            reverse("UND:castVoteUND"),
            data=json.dumps({"gameID": game.id, "topic": rf.REWIND_CONSENT_VOTE_TOPIC, "choice": True}),
            content_type="application/json",
        )
        self.assertEqual(vote.status_code, 200)

        with patch("Lobby.bugReports.async_task"):
            bug = self.client.post(
                reverse("UND:bugEntryUND"),
                data=json.dumps({"gameID": game.id, "gameData": "gd", "description": "bug"}),
                content_type="application/json",
            )
        self.assertEqual(bug.status_code, 200)
        self.assertTrue(bug.json()["bugEntrySuccess"])

    @override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
    def test_lobby_wiring_includes_und(self):
        from Lobby.sharedFunctions.sharedFunctions import SF_getRequiredExp
        from Lobby.views import GAME_BOX_IMAGES

        self.assertEqual(SF_getRequiredExp("UND"), 2)
        self.assertEqual(GAME_BOX_IMAGES["UND"], "UND/images/box.jpg")
        new_games = self.client.get(reverse("newGamesPage"))
        self.assertContains(new_games, reverse("createUNDpage"))
        lobby = self.client.get(reverse("index"))
        self.assertContains(lobby, f'href="{reverse("createUNDpage")}"')
        self.client.logout()
        landing = self.client.get(reverse("index"))
        self.assertContains(landing, reverse("createUNDpage"))
        self.assertContains(landing, reverse("UND:UNDhelp"))
        self.assertContains(landing, "game-und")

    def test_game_strings_and_reserved_bot_names(self):
        from Lobby.sharedFunctions.constants import RESERVED_USERNAMES
        from Lobby.sharedFunctions.sharedNotifications import USERNAMES_NOT_TO_NOTIFY

        strings = getGameStrings("UND")
        self.assertEqual(strings["boxName"], "Undaunted Normandy")
        self.assertIn("Undaunted Normandy", strings["finishedSubject"])
        self.assertIn("UndBot", RESERVED_USERNAMES)
        self.assertIn("UndBot", USERNAMES_NOT_TO_NOTIFY)
