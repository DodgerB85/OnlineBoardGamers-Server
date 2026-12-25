import json
import time
import base64
import gzip
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer
from Lobby.presenters import DDLpresenter
import Lobby.sharedFunctions.constants as rf

import DDL.DDLconstants as rfDDL

User = get_user_model()


class DDLTests(TestCase):
    def setUp(self):
        self.users = [User.objects.create_user(username=f"ddl{i}", password="pw") for i in range(3)]
        for name in ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4", "SHADOW_5"]:
            User.objects.create_user(username=name, password="pw")
        self.game = Game.objects.create(
            gameCode="DDL",
            gameStatus="ACTIVE",
            turn=1,
            phase=rfDDL.PHASE_SETUP,
            maxPlayers=3,
            latestUpdate=str(int(time.time() * 1000)),
            startingOptions=json.dumps([rfDDL.SO_AUCTION]),
            playerOrderSeed=1234,
            creator=self.users[0],
            host=self.users[0],
        )
        for idx, user in enumerate(self.users):
            GamePlayer.objects.create(game=self.game, player=user, seat_order=idx, is_current=idx == 0)
        self.game.serverCurrentPlayerNamesInTurnOrder = [u.username for u in self.users]
        self.game.save()

    def post_turn(self, payload):
        return self.client.post(reverse("DDL:processDDLturn"), data=json.dumps(payload), content_type="application/json")

    def test_show_page_has_setup_data(self):
        self.client.force_login(self.users[0])
        response = self.client.get(reverse("DDL:showDDLgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "initData.setupSeed = 1234")
        self.assertContains(response, "initData.displayNames")

    def test_show_page_accepts_compressed_game_data(self):
        payload = {"players": [], "board": {}, "gameflow": {"turn": 1}, "history": [[1, 0, {}, []]]}
        self.game.gameData = base64.b64encode(gzip.compress(json.dumps(payload).encode())).decode()
        self.game.save()
        self.client.force_login(self.users[0])
        response = self.client.get(reverse("DDL:showDDLgame", args=[self.game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'initData.gameData = "')
        decoded = json.loads(gzip.decompress(base64.b64decode(self.game.gameData)))
        self.assertEqual(decoded["history"], [[1, 0, {}, []]])

    def test_sealed_bids_are_revealed_only_when_all_are_in(self):
        body = {"action": "saveBid", "gameID": self.game.id, "bid": 4, "round": 1, "tiedPlayers": []}
        self.client.force_login(self.users[0])
        response = self.post_turn(body)
        self.assertEqual(response.json(), {"ok": True})
        response = self.post_turn({"action": "getBids", "gameID": self.game.id, "round": 1, "tiedPlayers": []})
        self.assertFalse(response.json()["ready"])
        self.assertEqual(response.json()["bids"], {})
        self.assertEqual(response.json()["missing"], ["ddl1", "ddl2"])

        for idx in (1, 2):
            self.client.force_login(self.users[idx])
            body["bid"] = 4 - idx
            self.assertEqual(self.post_turn(body).json(), {"ok": True})

        response = self.post_turn({"action": "getBids", "gameID": self.game.id, "round": 1, "tiedPlayers": []})
        data = response.json()
        self.assertTrue(data["ready"])
        self.assertEqual(data["bids"], {"ddl0": 4, "ddl1": 3, "ddl2": 2})

        self.assertTrue(self.post_turn(dict(body, bid=2)).json()["ok"])
        self.assertFalse(self.post_turn(dict(body, bid=9)).json()["ok"])
        self.assertEqual(self.game.players.get(player=self.users[2]).moveDataJSON["ddlBids"]["1"], 2)

    def test_non_tied_player_cannot_bid_in_tiebreak(self):
        self.client.force_login(self.users[0])
        response = self.post_turn({"action": "saveBid", "gameID": self.game.id, "bid": 9, "round": 2, "tiedPlayers": ["ddl1", "ddl2"]})
        self.assertFalse(response.json()["ok"])

    def test_tiebreak_bids_stay_sealed_until_all_required_players_submit(self):
        tied_players = ["ddl0", "ddl1"]
        for user in self.users:
            self.client.force_login(user)
            self.post_turn({"action": "saveBid", "gameID": self.game.id, "bid": 4, "round": 1})
        self.client.force_login(self.users[0])
        response = self.post_turn({"action": "openTiebreak", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate, "tiedPlayers": tied_players})
        self.assertTrue(response.json()["ok"])
        self.post_turn({"action": "saveBid", "gameID": self.game.id, "bid": 7, "round": 2, "tiedPlayers": tied_players})
        self.client.force_login(self.users[1])
        data = self.post_turn({"action": "getBids", "gameID": self.game.id, "round": 2, "tiedPlayers": ["ddl0"]}).json()
        self.assertFalse(data["ready"])
        self.assertEqual(data["bids"], {})
        self.assertEqual(data["missing"], ["ddl1"])

        self.post_turn({"action": "saveBid", "gameID": self.game.id, "bid": 6, "round": 2, "tiedPlayers": tied_players})
        data = self.post_turn({"action": "getBids", "gameID": self.game.id, "round": 2, "tiedPlayers": tied_players}).json()
        self.assertTrue(data["ready"])
        self.assertEqual(data["bids"], {"ddl0": 7, "ddl1": 6})

        self.client.force_login(self.users[2])
        response = self.post_turn({"action": "saveBid", "gameID": self.game.id, "bid": 9, "round": 2, "tiedPlayers": ["ddl2"]})
        self.assertFalse(response.json()["ok"])

    def test_tiebreak_roster_requires_current_coordinator_and_completed_first_round(self):
        payload = {"action": "openTiebreak", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate, "tiedPlayers": ["ddl0", "ddl1"]}
        self.client.force_login(self.users[1])
        self.assertEqual(self.post_turn(payload).status_code, 403)
        self.client.force_login(self.users[0])
        self.assertEqual(self.post_turn(payload).status_code, 400)
        for user in self.users:
            self.client.force_login(user)
            self.post_turn({"action": "saveBid", "gameID": self.game.id, "bid": 4, "round": 1})
        self.client.force_login(self.users[0])
        self.assertTrue(self.post_turn(dict(payload, latestUpdate="0")).json()["syncError"])
        for names in (["ddl0"], ["ddl0", "outsider"], ["ddl0", "ddl0"], ["ddl0", {}]):
            with self.subTest(names=names):
                self.assertEqual(self.post_turn(dict(payload, tiedPlayers=names)).status_code, 400)
        self.assertTrue(self.post_turn(payload).json()["ok"])
        self.assertTrue(self.post_turn(payload).json()["ok"])
        self.assertEqual(self.post_turn(dict(payload, tiedPlayers=["ddl0", "ddl2"])).status_code, 400)

    @patch("DDL.views.SN_sendAdminErrorMessage")
    def test_rewind_update_rejects_stale_or_missing_version_without_mutation(self, send_admin_error):
        self.client.force_login(self.users[0])
        payload = {
            "action": "updateDataFromLoadRewind",
            "gameID": self.game.id,
            "turn": 9,
            "phase": rfDDL.PHASE_MAIN,
            "gameData": "rewound-data",
            "allIsCurrentPlayers": ["ddl1"],
            "allRemainingPlayersInTurnOrder": ["ddl1", "ddl2", "ddl0"],
        }
        original_update = self.game.latestUpdate
        for version in (None, "0"):
            with self.subTest(version=version):
                submitted = dict(payload)
                if version is not None:
                    submitted["latestUpdate"] = version
                self.assertTrue(self.post_turn(submitted).json()["syncError"])
                self.game.refresh_from_db()
                self.assertEqual(self.game.gameData, "")
                self.assertEqual(self.game.turn, 1)
                self.assertEqual(self.game.phase, rfDDL.PHASE_SETUP)
                self.assertEqual(self.game.latestUpdate, original_update)
                self.assertEqual(list(self.game.players.filter(is_current=True).values_list("player__username", flat=True)), ["ddl0"])

        data = self.post_turn(dict(payload, latestUpdate=original_update)).json()
        self.assertNotIn("syncError", data)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, "rewound-data")
        self.assertEqual(self.game.turn, 9)
        self.assertEqual(self.game.phase, rfDDL.PHASE_MAIN)
        self.assertEqual(list(self.game.players.filter(is_current=True).values_list("player__username", flat=True)), ["ddl1"])

    def test_spectator_chat_uses_authenticated_sender(self):
        spectator = User.objects.create_user(username="ddlwatcher", password="pw")
        self.client.force_login(spectator)
        response = self.client.post(
            reverse("DDL:sendChatMessageDDL"),
            data=json.dumps({"action": "sendChatMessage", "gameID": self.game.id, "newEntry": ["ddl0", 123, "x" * 2000]}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        chat = json.loads(gzip.decompress(base64.b64decode(self.game.chatData)))
        self.assertEqual(chat, [["ddlwatcher", 123, "x" * 2000]])

    def test_chat_rejects_malformed_and_oversized_entries_without_mutation(self):
        self.client.force_login(self.users[0])
        for entry in (None, "text", {}, [], ["ddl0", 123], ["ddl0", 123, 42], ["ddl0", 123, "x" * 2001]):
            with self.subTest(entry=entry):
                response = self.client.post(
                    reverse("DDL:sendChatMessageDDL"),
                    data=json.dumps({"action": "sendChatMessage", "gameID": self.game.id, "newEntry": entry}),
                    content_type="application/json",
                )
                self.assertEqual(response.status_code, 400)
                self.game.refresh_from_db()
                self.assertEqual(self.game.chatData, "")

    def test_save_updates_current_player_and_rejects_stale_update(self):
        self.client.force_login(self.users[0])
        old_update = self.game.latestUpdate
        payload = {
            "action": "saveGame",
            "gameID": self.game.id,
            "latestUpdate": old_update,
            "gameData": "not-validated-here",
            "turn": 1,
            "phase": rfDDL.PHASE_MAIN,
            "status": "ACTIVE",
            "saveRewind": False,
            "allIsCurrentPlayers": ["ddl1"],
            "allRemainingPlayersInTurnOrder": ["ddl1", "ddl2", "ddl0"],
        }
        GamePlayer.objects.filter(game=self.game, player=self.users[0]).update(moveDataJSON={"ddlBid": 3, "round": 1})
        response = self.post_turn(payload)
        data = response.json()
        self.assertNotIn("syncError", data)
        self.game.refresh_from_db()
        self.assertEqual(self.game.phase, rfDDL.PHASE_MAIN)
        self.assertEqual(GamePlayer.objects.get(game=self.game, player=self.users[1]).is_current, True)
        self.assertEqual(GamePlayer.objects.get(game=self.game, player=self.users[0]).is_current, False)
        self.assertIsNone(GamePlayer.objects.get(game=self.game, player=self.users[0]).moveDataJSON)

        stale = dict(payload, latestUpdate=old_update)
        response = self.post_turn(stale)
        self.assertTrue(response.json()["syncError"])

    def test_auction_option_is_stored_on_creation(self):
        self.client.force_login(self.users[0])
        response = self.client.post(
            reverse("DDL:createDDLgame"),
            {
                "gameName": "Test DDL",
                "playerNumber": "3",
                "player2": "ddl1",
                "player3": "ddl2",
                "startingOptionAuction": "1",
            },
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.filter(gameCode="DDL", gameName="Test DDL").first()
        self.assertIsNotNone(game)
        self.assertIn(rfDDL.SO_AUCTION, json.loads(game.startingOptions))

    def test_tied_end_game_marks_both_winners(self):
        request = SimpleNamespace(user=self.users[0])
        with patch("django_q.tasks.async_task"):
            DDLpresenter(self.game).endGame(request, ["ddl0", "ddl1"], [[0, 1], [2]], [], self.game.id)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "FINISHED")
        self.assertTrue(GamePlayer.objects.get(game=self.game, player=self.users[0]).winner)
        self.assertTrue(GamePlayer.objects.get(game=self.game, player=self.users[1]).winner)
        self.assertFalse(GamePlayer.objects.get(game=self.game, player=self.users[2]).winner)

    @patch("django_q.tasks.async_task")
    @patch("django_q.tasks.schedule")
    def test_players_can_join_and_start_a_normal_game(self, schedule, async_task):
        self.game.players.exclude(player=self.users[0]).delete()
        self.game.gameStatus = "AVAILABLE"
        self.game.save()
        for user in self.users[1:]:
            self.client.force_login(user)
            response = self.client.get(reverse("joinGameLink", args=[f"DDL{self.game.id}"]))
            self.assertEqual(response.status_code, 200)
            response = self.client.post(
                reverse("joinGame", args=["DDL"]),
                data=json.dumps({"gameID": self.game.id, "action": "join", "source": "ajax", "confirmed": True}),
                content_type="application/json",
            )
            self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        self.assertEqual(self.game.players.count(), 3)
        self.assertEqual(self.game.players.filter(is_current=True).count(), 1)
        self.assertCountEqual(self.game.serverCurrentPlayerNamesInTurnOrder, [user.username for user in self.users])

    def test_create_page_uses_shared_pieces(self):
        self.client.force_login(self.users[0])
        response = self.client.get(reverse("createDDLpage"))
        self.assertEqual(response.status_code, 200)
        for marker in (
            "createGamePage.js",
            "createDDL.js",
            "global.kickoutOptions",
            'id="kickoutDuration"',
            'id="blitzWarningSpan"',
            'id="startingOptionAuction"',
            'id="selPlayer5"',
            'id="player2help"',
        ):
            self.assertContains(response, marker)

    def test_practice_game_skips_the_auction(self):
        self.client.force_login(self.users[0])
        response = self.client.post(
            reverse("DDL:createDDLgame"),
            {"gameName": "Practice", "playerNumber": "3", "trainingGame": "102", "startingOptionAuction": "1"},
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="DDL", gameName="Practice")
        self.assertNotIn(rfDDL.SO_AUCTION, json.loads(game.startingOptions))

    def test_non_player_cannot_save_or_kick(self):
        outsider = User.objects.create_user(username="ddlout", password="pw")
        self.client.force_login(outsider)
        save = self.post_turn(
            {
                "action": "saveGame",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "gameData": "x",
                "turn": 1,
                "phase": rfDDL.PHASE_MAIN,
                "status": "ACTIVE",
                "allIsCurrentPlayers": ["ddlout"],
            }
        )
        self.assertEqual(save.status_code, 403)
        kick = self.post_turn(
            {
                "action": "kickout",
                "gameID": self.game.id,
                "kickedName": "ddl0",
                "kickedSeat": self.game.players.get(player__username="ddl0").seat_order,
                "latestUpdate": self.game.latestUpdate,
            }
        )
        self.assertEqual(kick.status_code, 403)

    def test_kickout_requires_an_active_player_and_the_current_target(self):
        # Old enough that the kickout window is open.
        self.game.latestUpdate = str(int(time.time() * 1000) - 3 * 24 * 60 * 60 * 1000)
        self.game.kickoutDuration = 100
        self.game.save()

        self.client.force_login(self.users[1])
        self_kick = self.post_turn(
            {
                "action": "kickout",
                "gameID": self.game.id,
                "kickedName": "ddl1",
                "kickedSeat": self.game.players.get(player__username="ddl1").seat_order,
                "latestUpdate": self.game.latestUpdate,
            }
        )
        self.assertEqual(self_kick.status_code, 403)

        not_current = self.post_turn(
            {
                "action": "kickout",
                "gameID": self.game.id,
                "kickedName": "ddl2",
                "kickedSeat": self.game.players.get(player__username="ddl2").seat_order,
                "latestUpdate": self.game.latestUpdate,
            }
        )
        self.assertEqual(not_current.status_code, 400)

    def test_kickout_reports_the_missing_player(self):
        self.game.latestUpdate = str(int(time.time() * 1000) - 3 * 24 * 60 * 60 * 1000)
        self.game.kickoutDuration = 100
        self.game.save()
        # A single vote executes the kickout when the threshold is one.
        self.client.force_login(self.users[1])
        with patch.object(DDLpresenter, "processKickoutVote", return_value={"voteCast": False}):
            response = self.post_turn(
                {
                    "action": "kickout",
                    "gameID": self.game.id,
                    "kickedName": "ddl0",
                    "kickedSeat": self.game.players.get(player__username="ddl0").seat_order,
                    "latestUpdate": self.game.latestUpdate,
                }
            )
        data = response.json()
        self.assertIn("ddl0", data["missingPlayers"])
        self.assertTrue(GamePlayer.objects.get(game=self.game, player=self.users[0]).is_kicked)

    def test_practice_aliases_are_kept_out_of_personal_notes(self):
        self.client.force_login(self.users[0])
        response = self.client.post(
            reverse("DDL:createDDLgame"),
            {
                "gameName": "PracticeAliases",
                "playerNumber": "3",
                "trainingGame": "102",
                "player2": "Captain",
                "player3": "First Mate",
            },
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="DDL", gameName="PracticeAliases")
        creator_gp = game.players.get(player=self.users[0])
        self.assertEqual(creator_gp.notes, "")
        self.assertEqual(creator_gp.hiddenData, {"practiceDisplayNames": ["Captain", "First Mate"]})

        creator_gp.notes = "my personal notes"
        creator_gp.save(update_fields=["notes"])
        response = self.client.get(reverse("DDL:showDDLgame", args=[game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.context["displayNames"]), ["Captain", "First Mate"])
        self.assertEqual(response.context["notes"], "my personal notes")
        self.assertTrue(response.context["trainingOwner"])

        self.client.force_login(self.users[1])
        response = self.client.get(reverse("DDL:showDDLgame", args=[game.id]))
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.context["trainingOwner"])
        self.assertEqual(response.context["displayNames"], "[]")

    @patch("DDL.views.SN_sendAdminErrorMessage")
    def test_resign_rejects_stale_latest_update_and_returns_kickout_payload(self, send_admin_error):
        self.client.force_login(self.users[0])
        creator_gp = self.game.players.get(player=self.users[0])
        creator_gp.notes = "keep my notes"
        creator_gp.save(update_fields=["notes"])
        original_update = self.game.latestUpdate
        for version in (None, "0"):
            payload = {"action": "resign", "gameID": self.game.id}
            if version is not None:
                payload["latestUpdate"] = version
            with self.subTest(version=version):
                data = self.post_turn(payload).json()
                self.assertTrue(data["syncError"])
                self.game.refresh_from_db()
                self.assertEqual(self.game.latestUpdate, original_update)
                self.assertFalse(GamePlayer.objects.get(game=self.game, player=self.users[0]).is_missing)

        response = self.post_turn({"action": "resign", "gameID": self.game.id, "latestUpdate": original_update})
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertNotEqual(data["latestUpdate"], original_update)
        self.assertIn("ddl0", data["missingPlayers"])
        for field in (
            "kickoutRequired",
            "secondsToNextKickout",
            "KickoutFlexiDataArray",
            "kickoutVotesData",
            "kickoutVoteThreshold",
        ):
            self.assertIn(field, data)
        self.assertIsInstance(data["kickoutVotesData"], dict)
        self.game.refresh_from_db()
        self.assertEqual(self.game.latestUpdate, data["latestUpdate"])
        resigned_gp = GamePlayer.objects.get(game=self.game, player=self.users[0])
        self.assertTrue(resigned_gp.is_missing)
        self.assertEqual(resigned_gp.notes, "keep my notes")

    def test_kickout_allows_flexi_state_and_returns_kickout_payload(self):
        self.game.latestUpdate = str(int(time.time() * 1000) - 25 * 60 * 60 * 1000)
        self.game.kickoutDuration = 100
        self.game.rewindData = json.dumps(["old-data"])
        self.game.save()
        GamePlayer.objects.filter(game=self.game, player=self.users[1]).update(flexiSecondsUsed=42)
        presenter = DDLpresenter(self.game)
        self.assertEqual(presenter.kickoutRequired(), 1)

        self.client.force_login(self.users[1])
        target_gp = self.game.players.get(player=self.users[0])
        payload = {
            "action": "kickout",
            "gameID": self.game.id,
            "kickedName": "ddl0",
            "kickedSeat": target_gp.seat_order,
            "seat": self.game.players.get(player=self.users[1]).seat_order,
            "latestUpdate": self.game.latestUpdate,
        }
        with patch.object(
            DDLpresenter,
            "processKickoutVote",
            return_value={"voteCast": True, "threshold": 2, "votesData": '{"ddl1": ["ddl0", 123]}'},
        ):
            vote_data = self.post_turn(payload).json()
        self.assertTrue(vote_data["voteCast"])
        self.assertEqual(vote_data["votesData"], '{"ddl1": ["ddl0", 123]}')
        self.assertEqual(vote_data["latestUpdate"], self.game.latestUpdate)
        self.assertIn("kickoutRequired", vote_data)
        self.assertIn(["ddl1", 42], vote_data["KickoutFlexiDataArray"])
        self.assertIsInstance(vote_data["kickoutVotesData"], dict)
        self.assertIn("kickoutVoteThreshold", vote_data)

        with patch.object(DDLpresenter, "processKickoutVote", return_value={"voteCast": False, "threshold": 2, "votesData": "{}"}):
            kick_data = self.post_turn(payload).json()
        self.assertFalse(kick_data["voteCast"])
        self.assertNotEqual(kick_data["latestUpdate"], payload["latestUpdate"])
        self.assertIn("ddl0", kick_data["missingPlayers"])
        for field in (
            "kickoutRequired",
            "secondsToNextKickout",
            "KickoutFlexiDataArray",
            "kickoutVotesData",
            "kickoutVoteThreshold",
        ):
            self.assertIn(field, kick_data)
        self.game.refresh_from_db()
        self.assertEqual(self.game.rewindData, "")
        self.assertTrue(GamePlayer.objects.get(game=self.game, player=self.users[0]).is_kicked)

    def test_save_allows_skipping_the_timed_out_seat_and_charges_their_flexi_time(self):
        self.game.latestUpdate = str(int(time.time() * 1000) - 25 * 60 * 60 * 1000)
        self.game.kickoutDuration = 100
        self.game.save()
        presenter = DDLpresenter(self.game)
        self.assertEqual(presenter.kickoutRequired(), 1)
        gp0 = self.game.players.get(player=self.users[0])
        gp1 = self.game.players.get(player=self.users[1])
        presenter.castKickoutVote(gp1, gp0)

        self.client.force_login(self.users[1])
        response = self.post_turn(
            {
                "action": "saveGame",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "gameData": "skipped-data",
                "turn": 1,
                "phase": rfDDL.PHASE_MAIN,
                "status": "ACTIVE",
                "saveRewind": False,
                "checkName": "ddl0",
                "allIsCurrentPlayers": ["ddl1"],
                "allRemainingPlayersInTurnOrder": ["ddl1", "ddl2", "ddl0"],
            }
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertNotIn("syncError", data)
        self.assertEqual(data["kickoutVotesData"], {})
        gp0.refresh_from_db()
        gp1.refresh_from_db()
        self.assertGreater(gp0.flexiSecondsUsed, 3000)
        self.assertEqual(gp1.flexiSecondsUsed, 0)

    def test_save_rejects_skipping_a_seat_that_is_not_the_current_timed_out_player(self):
        self.client.force_login(self.users[1])
        response = self.post_turn(
            {
                "action": "saveGame",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "gameData": "cheat-data",
                "turn": 1,
                "phase": rfDDL.PHASE_MAIN,
                "status": "ACTIVE",
                "saveRewind": False,
                "checkName": "ddl0",
                "allIsCurrentPlayers": ["ddl1"],
                "allRemainingPlayersInTurnOrder": ["ddl1", "ddl2", "ddl0"],
            }
        )
        self.assertTrue(response.json()["syncError"])
        self.game.refresh_from_db()
        self.assertNotEqual(self.game.gameData, "cheat-data")

    def test_superuser_can_resign_for_the_viewed_seat(self):
        admin = User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(admin)
        response = self.post_turn({"action": "resign", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate, "seat": 1})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(GamePlayer.objects.get(game=self.game, player=self.users[1]).is_missing)
        self.assertFalse(GamePlayer.objects.get(game=self.game, player=self.users[0]).is_missing)

    def test_save_rewind_and_data_responses_include_kickout_state(self):
        self.game.rewindData = json.dumps(["rewound-data"])
        self.game.gameData = "current-data"
        self.game.save()
        GamePlayer.objects.filter(game=self.game, player=self.users[1]).update(flexiSecondsUsed=30)
        self.client.force_login(self.users[0])

        latest_update = self.game.latestUpdate
        save_payload = {
            "action": "saveGame",
            "gameID": self.game.id,
            "latestUpdate": latest_update,
            "gameData": "saved-data",
            "turn": 1,
            "phase": rfDDL.PHASE_MAIN,
            "status": "ACTIVE",
            "saveRewind": False,
            "allIsCurrentPlayers": ["ddl1"],
            "allRemainingPlayersInTurnOrder": ["ddl1", "ddl2", "ddl0"],
        }
        save_data = self.post_turn(save_payload).json()
        for field in (
            "latestUpdate",
            "secondsToNextKickout",
            "kickoutRequired",
            "KickoutFlexiDataArray",
            "kickoutVotesData",
            "kickoutVoteThreshold",
        ):
            self.assertIn(field, save_data)
        self.assertIn(["ddl1", 30], save_data["KickoutFlexiDataArray"])
        self.assertIsInstance(save_data["kickoutVotesData"], dict)

        Game.objects.filter(pk=self.game.id).update(rewindData=json.dumps(["rewound-data"]), gameData="saved-data")
        rewind_data = self.post_turn(
            {"action": "loadRewind", "gameID": self.game.id, "latestUpdate": save_data["latestUpdate"]}
        ).json()
        self.assertEqual(rewind_data["gameData"], "rewound-data")
        for field in ("kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(field, rewind_data)
        self.assertIn("secondsToNextKickout", rewind_data)

        update_data = self.post_turn(
            {
                "action": "updateDataFromLoadRewind",
                "gameID": self.game.id,
                "latestUpdate": rewind_data["latestUpdate"],
                "turn": 2,
                "phase": rfDDL.PHASE_MAIN,
                "gameData": "updated-data",
                "allIsCurrentPlayers": ["ddl2"],
                "allRemainingPlayersInTurnOrder": ["ddl2", "ddl0", "ddl1"],
            }
        ).json()
        for field in ("kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(field, update_data)
        self.assertIn("secondsToNextKickout", update_data)
        latest_update = update_data["latestUpdate"]

        data1 = self.client.post(
            reverse("DDL:DDLdata", args=[1]),
            data=json.dumps({"gameID": self.game.id}),
            content_type="application/json",
        ).json()
        for field in ("kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(field, data1)
        self.assertIn("secondsToNextKickout", data1)
        self.assertIsInstance(data1["kickoutVotesData"], dict)

        data3_latest = self.client.post(
            reverse("DDL:DDLdata", args=[3]),
            data=json.dumps({"gameID": self.game.id, "latestUpdate": latest_update}),
            content_type="application/json",
        ).json()
        self.assertTrue(data3_latest["latest"])
        for field in (
            "kickoutRequired",
            "secondsToNextKickout",
            "KickoutFlexiDataArray",
            "kickoutVotesData",
            "kickoutVoteThreshold",
        ):
            self.assertIn(field, data3_latest)

        data3_changed = self.client.post(
            reverse("DDL:DDLdata", args=[3]),
            data=json.dumps({"gameID": self.game.id, "latestUpdate": "0"}),
            content_type="application/json",
        ).json()
        self.assertFalse(data3_changed["latest"])
        self.assertFalse(data3_changed["finishedGame"])
        for field in ("kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(field, data3_changed)
        self.assertIn("secondsToNextKickout", data3_changed)

    @patch("django_q.tasks.async_task")
    def test_end_game_excludes_departed_seats_from_winners_and_ranks_them_last(self, async_task):
        GamePlayer.objects.filter(game=self.game, player=self.users[0]).update(is_missing=True)
        GamePlayer.objects.filter(game=self.game, player=self.users[2]).update(is_kicked=True)
        request = SimpleNamespace(user=self.users[1])
        DDLpresenter(self.game).endGame(request, ["ddl0"], [[0, 1], [2]], [], self.game.id, winnerSeats=[0, 1, 2], finalPositionsSeats=[[0, 1], [2]])
        self.game.refresh_from_db()
        self.assertFalse(GamePlayer.objects.get(game=self.game, player=self.users[0]).winner)
        self.assertTrue(GamePlayer.objects.get(game=self.game, player=self.users[1]).winner)
        self.assertFalse(GamePlayer.objects.get(game=self.game, player=self.users[2]).winner)
        final_results = async_task.call_args[0][2]
        self.assertEqual([row[0] for row in final_results], ["ddl1", "ddl0", "ddl2"])
        self.assertEqual(final_results[0][1], "1st - Congratulations!")
        self.assertEqual(final_results[1], ["ddl0", "Last", 2])
        self.assertEqual(final_results[2], ["ddl2", "Last", 2])
