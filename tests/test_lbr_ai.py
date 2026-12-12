import json
import time
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.urls import reverse

from LBR import rules_engine
from Lobby.models import Game, User


def base_post(**overrides):
    data = {
        "playerNumber": "2",
        "gameName": "AI Test Game",
        "gameDescription": "AI seats",
        "pace": "40",
        "kickoutDuration": "100",
    }
    data.update(overrides)
    return data


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRAISeatCreationTests(TestCase):
    def setUp(self):
        self.async_task = patch("django_q.tasks.async_task").start()
        self.addCleanup(patch.stopall)
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.invited = User.objects.create_user(username="invited", password="pw")
        self.client.force_login(self.creator)

    def test_mixed_game_keeps_human_invites_and_marks_ai_seats(self):
        self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="3", ai2="1", player3="invited"),
        )
        game = Game.objects.get(gameCode="LBR")

        seats = {gp.player.username: gp for gp in game.players.select_related("player")}
        self.assertIn("creator", seats)
        ai_gp = next(gp for gp in seats.values() if gp.is_ai)
        self.assertEqual(ai_gp.seat_order, 1)
        self.assertFalse(seats["creator"].is_ai)
        self.assertEqual(list(game.invitedPlayers.values_list("username", flat=True)), ["invited"])
        self.assertEqual(game.gameStatus, "WAITING")
        self.assertEqual(game.maxPlayers, 3)
        self.assertEqual(game.gameData, "")

    def test_seat_one_stays_the_creator_when_ai1_is_posted(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="2", ai1="1", ai2="1"))
        game = Game.objects.get(gameCode="LBR")

        self.assertFalse(game.players.get(player=self.creator).is_ai)
        self.assertEqual(game.players.filter(is_ai=True).count(), 1)
        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertTrue(game.gameData)

    def test_ai_seat_is_never_invited(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="4", ai2="1", player3="invited"))
        game = Game.objects.get(gameCode="LBR")
        self.assertFalse(game.invitedPlayers.filter(username__startswith="LBRAI").exists())
        self.assertEqual(game.invitedPlayers.count(), 1)

    def test_rematch_prefills_ai_seats_as_toggles(self):
        User.objects.create_user(username="SHADOW")
        self.client.post(reverse("LBR:createLBRgame"), base_post(ai2="1"))
        game = Game.objects.get(gameCode="LBR")
        response = self.client.get(reverse("createLBRpage", args=[game.id]))
        self.assertContains(response, 'setupData.playerNames = [""];')
        self.assertContains(response, "setupData.aiSeats = [2];")


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRAITakeoverTests(TestCase):
    def setUp(self):
        patch("django_q.tasks.async_task").start()
        patch("django_q.tasks.schedule").start()
        self.addCleanup(patch.stopall)
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.other = User.objects.create_user(username="other", password="pw")
        self.client.force_login(self.creator)
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="2", player2="other"))
        self.game = Game.objects.get(gameCode="LBR")
        self.client.force_login(self.other)
        self.client.post(
            reverse("joinGame", kwargs={"gameType": "LBR"}),
            json.dumps({"gameID": self.game.id, "source": "ajax", "action": ""}),
            content_type="application/json",
        )
        self.game.refresh_from_db()
        self.seat_names = list(self.game.players.order_by("seat_order").values_list("player__username", flat=True))

    def test_resign_hands_the_seat_to_the_ai_in_place(self):
        self.game.players.update(is_current=False)
        self.game.players.filter(player=self.other).update(is_current=True)
        self.game.save()
        seat_order = self.game.players.get(player=self.other).seat_order
        old_latest_update = self.game.latestUpdate
        old_history = json.loads(self.game.gameData)["history"]

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": old_latest_update},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        gp = self.game.players.get(player=self.other)
        self.assertTrue(gp.is_ai)
        self.assertTrue(gp.is_missing)
        self.assertEqual(gp.seat_order, seat_order)
        state = json.loads(self.game.gameData)
        self.assertEqual(len(state["history"]), len(old_history) + 2)
        self.assertEqual([entry["a"] for entry in state["history"]][-2:], ["leave", "over"])
        self.assertNotEqual(str(self.game.latestUpdate), str(old_latest_update))

    def test_resigned_player_becomes_a_spectator_and_cannot_move(self):
        self.game.players.update(is_current=False)
        self.game.players.filter(player=self.other).update(is_current=True)
        self.game.save()
        self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
            content_type="application/json",
        )
        self.game.refresh_from_db()

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "move",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                "actionID": "after-resign",
                "actions": [{"type": "pass"}],
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)

        response = self.client.get(reverse("LBR:showLBRgame", kwargs={"game_id": self.game.id}))
        self.assertContains(response, "initData.pov = -9")

    def test_resign_is_rejected_outside_your_turn(self):
        self.game.players.update(is_current=False)
        self.game.players.filter(player=self.creator).update(is_current=True)
        self.game.save()
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertFalse(self.game.players.get(player=self.other).is_missing)

    def test_a_logged_in_spectator_can_send_chat(self):
        outsider = User.objects.create_user(username="outsider", password="pw")
        self.client.force_login(outsider)
        response = self.client.post(
            reverse("LBR:sendChatMessage"),
            {"action": "sendChatMessage", "gameID": self.game.id, "newEntry": ["forged", 0, "hello"]},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["chatData"])

    def test_ai_seat_is_not_a_kickout_target(self):
        self.client.force_login(self.creator)
        ai_gp = self.game.players.get(player=self.other)
        ai_gp.is_ai = True
        ai_gp.save(update_fields=["is_ai"])
        self.game.kickoutDuration = 10
        self.game.latestUpdate = str(int(time.time() * 1000) - 20 * 60 * 1000)
        self.game.save()
        self.game.players.update(is_current=False)
        self.game.players.filter(player=self.other).update(is_current=True)

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "kickout",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "kickedName": ai_gp.player.username,
                "kickedSeat": ai_gp.seat_order,
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRBrowserAITests(TestCase):
    def setUp(self):
        self.async_task = patch("django_q.tasks.async_task").start()
        self.schedule = patch("django_q.tasks.schedule").start()
        self.addCleanup(patch.stopall)

        self.creator = User.objects.create_user(username="creator", password="pw")
        self.client.force_login(self.creator)
        self.client.post(reverse("LBR:createLBRgame"), base_post(ai2="1"))
        self.game = Game.objects.get(gameCode="LBR")
        self.ai = self.game.players.get(is_ai=True)
        self.human = self.game.players.get(player=self.creator)
        self.names = list(self.game.players.order_by("seat_order").values_list("player__username", flat=True))
        self.turn_url = reverse("LBR:processLBRturn")

    def state(self):
        self.game.refresh_from_db()
        return json.loads(self.game.gameData)

    def set_actor(self, seat, actions_used=0):
        state = self.state()
        state["activeSeat"] = seat
        state["pending"] = None
        state["actionsUsed"] = actions_used
        self.game.players.update(is_current=False)
        self.game.players.filter(seat_order=seat).update(is_current=True)
        self.game.gameData = json.dumps(state, separators=(",", ":"))
        self.game.save(update_fields=["gameData"])
        return state

    def submit(self, move, **overrides):
        self.game.refresh_from_db()
        payload = {
            "action": "aiMove",
            "gameID": self.game.id,
            "latestUpdate": self.game.latestUpdate,
            "rulesVersion": rules_engine.RULES_VERSION,
            "actionID": f"ai-test-{time.time_ns()}",
            "move": move,
        }
        payload.update(overrides)
        return self.client.post(self.turn_url, payload, content_type="application/json")

    def test_browser_moves_finish_the_ai_turn_and_notify_the_human(self):
        self.set_actor(self.ai.seat_order)
        first = self.submit({"type": "pass"})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(json.loads(first.json()["gameData"])["actionsUsed"], 1)
        self.schedule.reset_mock()

        second = self.submit({"type": "pass"})
        self.assertEqual(second.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(json.loads(self.game.gameData)["activeSeat"], self.human.seat_order)
        self.assertTrue(self.game.players.get(pk=self.human.pk).is_current)
        self.assertFalse(self.game.players.get(pk=self.ai.pk).is_current)
        self.assertTrue(self.game.rewindData)
        notification_calls = [
            call.args for call in self.schedule.call_args_list
            if call.args[0] == "Lobby.sharedFunctions.sharedNotifications.SN_sendNextTurnNotificationWithValidation"
        ]
        self.assertEqual(len(notification_calls), 1)
        self.assertIn("creator", notification_calls[0][2])

    def test_stale_ai_submission_is_rejected(self):
        self.set_actor(self.ai.seat_order)
        version = self.game.latestUpdate
        self.assertEqual(self.submit({"type": "pass"}).status_code, 200)
        response = self.submit({"type": "pass"}, latestUpdate=version)
        self.assertEqual(response.json(), {"syncError": True})

    def test_spectator_cannot_submit_an_ai_move(self):
        self.set_actor(self.ai.seat_order)
        spectator = User.objects.create_user(username="spectator", password="pw")
        self.client.force_login(spectator)
        self.assertEqual(self.submit({"type": "pass"}).status_code, 403)

    def test_ai_endpoint_cannot_play_an_active_human_seat(self):
        self.set_actor(self.human.seat_order)
        self.assertEqual(self.submit({"type": "pass"}).status_code, 403)

    def test_illegal_ai_proposal_leaves_position_unchanged(self):
        state = self.set_actor(self.ai.seat_order)
        occupied = next(index for index, tile in enumerate(state["tiles"]) if tile)
        version = self.game.latestUpdate
        response = self.submit({"type": "placeTile", "colour": "R", "pos": occupied})
        self.assertEqual(response.status_code, 400)
        self.game.refresh_from_db()
        self.assertEqual(self.game.latestUpdate, version)
        self.assertEqual(json.loads(self.game.gameData), state)

    def test_ai_only_game_is_dealt_by_the_server_on_the_chosen_board(self):
        self.game.players.update(is_ai=True)
        self.game.startingOptions = json.dumps(["map:the-fork", "finishRound"])
        self.game.save()
        # Re-deal the position for the changed options.
        self.game.gameData = ""
        self.game.save(update_fields=["gameData"])
        poll = self.client.post(
            reverse("LBR:LBRdata", args=[3]),
            {"gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
            content_type="application/json",
        )
        self.assertTrue(poll.json()["canPlayAi"])
        self.game.refresh_from_db()
        state = json.loads(self.game.gameData)
        self.assertEqual(state["map"], "the-fork")
        self.assertTrue(state["finishRound"])
        self.assertEqual(sum(state["treasures"]), 8)

    def test_creator_can_play_a_legacy_missing_seat_in_an_ai_only_game(self):
        self.human.is_missing = True
        self.human.save(update_fields=["is_missing"])
        self.set_actor(self.human.seat_order)
        response = self.submit({"type": "pass"})
        self.assertEqual(response.status_code, 200)
        self.human.refresh_from_db()
        self.assertTrue(self.human.is_ai)

    def test_human_move_handing_off_to_ai_does_not_schedule_a_notification(self):
        self.set_actor(self.human.seat_order)
        self.async_task.reset_mock()
        self.schedule.reset_mock()
        self.game.refresh_from_db()
        response = self.client.post(self.turn_url, {
            "action": "move",
            "gameID": self.game.id,
            "latestUpdate": self.game.latestUpdate,
            "rulesVersion": rules_engine.RULES_VERSION,
            "actionID": "human-handoff",
            "actions": [{"type": "pass"}, {"type": "pass"}],
        }, content_type="application/json")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(self.game.players.get(pk=self.ai.pk).is_current)
        self.async_task.assert_not_called()
        self.assertFalse(any(
            call.args[0] == "Lobby.sharedFunctions.sharedNotifications.SN_sendNextTurnNotificationWithValidation"
            for call in self.schedule.call_args_list
        ))

    def test_only_the_ai_search_gets_the_current_bot_hand(self):
        search_url = reverse("LBR:LBRdata", kwargs={"dataType": 4})
        payload = {"gameID": self.game.id, "latestUpdate": self.game.latestUpdate}
        self.set_actor(self.human.seat_order)
        self.assertTrue(self.client.post(search_url, payload, content_type="application/json").json()["syncError"])
        self.set_actor(self.ai.seat_order)

        response = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 1}),
            {"gameID": self.game.id},
            content_type="application/json",
        )
        projected = json.loads(response.json()["gameData"])
        self.assertEqual(sum(projected["players"][self.ai.seat_order]["hand"].values()), 0)
        self.assertEqual(sum(projected["players"][self.human.seat_order]["hand"].values()), 6)

        search = self.client.post(search_url, payload, content_type="application/json")
        self.assertEqual(search.status_code, 200)
        self.assertIn("no-store", search["Cache-Control"])
        players = search.json()["position"]["players"]
        self.assertEqual(sum(players[self.ai.seat_order]["hand"].values()), 6)
        self.assertEqual(sum(players[self.human.seat_order]["hand"].values()), 0)

        replay = self.client.post(reverse("LBR:LBRreplayData"), payload, content_type="application/json")
        self.assertEqual(sum(replay.json()["positions"][0]["players"][self.ai.seat_order]["hand"].values()), 0)

        spectator = User.objects.create_user(username="spectator", password="pw")
        self.client.force_login(spectator)
        self.assertEqual(self.client.post(search_url, payload, content_type="application/json").status_code, 403)
        response = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 1}),
            {"gameID": self.game.id},
            content_type="application/json",
        )
        projected = json.loads(response.json()["gameData"])
        self.assertEqual(sum(projected["players"][self.ai.seat_order]["hand"].values()), 0)
