import json
import time
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.urls import reverse

from LBR import gameplay, rules_engine
from LBR import LBRconstants as rfLBR
from Lobby.models import Game, User
from Lobby.sharedFunctions import sharedNotifications
from Lobby.sharedFunctions.sharedFunctions import SF_buildGamePlayerContext, SF_serializeGame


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
        for name in ["SHADOW", "SHADOW_2"]:
            User.objects.create_user(username=name, password="pw")
        self.client.force_login(self.creator)

    def test_ai_game_fills_every_other_seat_and_starts(self):
        response = self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="3", aiGame="1", player3="invited"),
            follow=True,
        )
        game = Game.objects.get(gameCode="LBR")

        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertTrue(game.statsExcludedGame)
        self.assertContains(response, "Your game against the AI has started")
        self.assertTrue(game.gameData)
        self.assertEqual(game.maxPlayers, 3)
        self.assertEqual(game.invitedPlayers.count(), 0)
        self.assertEqual(
            set(game.players.values_list("player__username", "is_ai")),
            {("creator", False), ("LBRAI2", True), ("LBRAI3", True)},
        )

    def test_resigning_a_multi_ai_game_is_refused(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="3", aiGame="1"))
        game = Game.objects.get(gameCode="LBR")
        creator = game.players.get(player=self.creator)
        game.players.update(is_current=False)
        creator.is_current = True
        creator.save(update_fields=["is_current"])
        old_latest_update = game.latestUpdate
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertIn("Delete it from the lobby", response.json()["error"])
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertEqual(game.latestUpdate, old_latest_update)
        self.assertFalse(game.players.filter(is_missing=True).exists())
        self.assertFalse(game.players.filter(winner=True).exists())

    def test_finished_standings_compare_spheres_from_lowest_up(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="3", aiGame="1"))
        game = Game.objects.get(gameCode="LBR")
        creator = game.players.get(player=self.creator)
        state = rules_engine.load(game.gameData)
        for seat, treasures in enumerate([0, 1, 2]):
            state["players"][seat]["score"] = {"R": 4, "B": 4, "G": 4, "K": 4}
            state["players"][seat]["treasures"] = treasures
        state["treasures"] = [False] * 176
        state["treasures"][0] = True
        state["treasures"][1] = True
        state["activeSeat"] = creator.seat_order
        state["pending"] = None
        state["actionsUsed"] = 0
        game.players.update(is_current=False)
        game.players.filter(seat_order=creator.seat_order).update(is_current=True)
        game.gameData = rules_engine.dump(state)
        game.save(update_fields=["gameData"])

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "move",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                "actionID": "treasure-tiebreak",
                "actions": [{"type": "endTurn"}],
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        finished = rules_engine.load(game.gameData)
        standings = gameplay.final_standings(finished, game)
        self.assertEqual(standings["winners"], [2])
        self.assertEqual(standings["rows"][0]["seat"], 2)
        self.assertEqual(standings["rows"][0]["score"], 4)
        self.assertEqual(standings["rows"][0]["treasures"], 2)
        self.assertEqual(
            list(game.players.filter(winner=True).values_list("seat_order", flat=True)),
            [2],
        )

        # A game saved by the old tiebreak path is recomputed on view.
        standings["winners"] = [0, 1, 2]
        game.gameData = rules_engine.dump(finished)
        game.save(update_fields=["gameData"])
        projected = json.loads(gameplay.projection(game, creator.seat_order, self.creator))
        self.assertEqual(projected["standings"]["winners"], [2])

    def test_finished_scores_apply_treasures(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="4", aiGame="1"))
        game = Game.objects.get(gameCode="LBR")
        creator = game.players.get(player=self.creator)
        state = rules_engine.load(game.gameData)
        values = [(6, 4, 5, 4, 3), (7, 4, 8, 6, 1), (6, 4, 5, 8, 1), (5, 2, 1, 3, 0)]
        seats = [creator.seat_order]
        seats += list(
            game.players.exclude(pk=creator.pk).order_by("seat_order").values_list("seat_order", flat=True)
        )
        for seat, (red, blue, green, black, treasures) in zip(seats, values):
            state["players"][seat]["score"] = {"R": red, "B": blue, "G": green, "K": black}
            state["players"][seat]["treasures"] = treasures
        state["treasures"] = [False] * 176
        state["treasures"][0] = True
        state["treasures"][1] = True
        state["activeSeat"] = creator.seat_order
        state["pending"] = None
        state["actionsUsed"] = 0
        game.players.update(is_current=False)
        game.players.filter(seat_order=creator.seat_order).update(is_current=True)
        game.gameData = rules_engine.dump(state)
        game.save(update_fields=["gameData"])

        self.async_task.reset_mock()
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                reverse("LBR:processLBRturn"),
                {
                    "action": "move",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "rulesVersion": rules_engine.RULES_VERSION,
                    "actionID": "treasure-score",
                    "actions": [{"type": "endTurn"}],
                },
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        finished = rules_engine.load(game.gameData)
        standings = gameplay.final_standings(finished, game)
        self.assertEqual(standings["winners"], [seats[1]])
        row = next(row for row in standings["rows"] if row["seat"] == creator.seat_order)
        self.assertEqual(row["score"], 5)
        self.assertEqual(row["treasures"], 3)
        projected = json.loads(gameplay.projection(game, creator.seat_order, self.creator))
        projected_row = next(
            row for row in projected["standings"]["rows"] if row["seat"] == creator.seat_order
        )
        self.assertEqual(projected_row["score"], 5)
        end_game_calls = [
            call for call in self.async_task.call_args_list
            if call.args and call.args[0] == "Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame"
        ]
        self.assertEqual(end_game_calls, [])

    def test_finished_standings_share_victory_when_all_four_spheres_match(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="3", aiGame="1"))
        game = Game.objects.get(gameCode="LBR")
        creator = game.players.get(player=self.creator)
        state = rules_engine.load(game.gameData)
        values = [
            {"R": 4, "B": 5, "G": 6, "K": 7},
            {"R": 7, "B": 4, "G": 5, "K": 6},
            {"R": 3, "B": 9, "G": 9, "K": 9},
        ]
        for seat, score in enumerate(values):
            state["players"][seat]["score"] = score
            state["players"][seat]["treasures"] = 0
        state["treasures"] = [False] * 176
        state["treasures"][0] = True
        state["treasures"][1] = True
        state["activeSeat"] = creator.seat_order
        state["pending"] = None
        state["actionsUsed"] = 0
        game.players.update(is_current=False)
        game.players.filter(seat_order=creator.seat_order).update(is_current=True)
        game.gameData = rules_engine.dump(state)
        game.save(update_fields=["gameData"])

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "move",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                "actionID": "joint-victory",
                "actions": [{"type": "endTurn"}],
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        finished = rules_engine.load(game.gameData)
        standings = gameplay.final_standings(finished, game)
        self.assertEqual(standings["winners"], [0, 1])
        self.assertEqual(
            set(game.players.filter(winner=True).values_list("seat_order", flat=True)),
            {0, 1},
        )

    def test_last_human_finish_marks_the_survivor_winner(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="3", aiGame="1"))
        game = Game.objects.get(gameCode="LBR")
        creator = game.players.get(player=self.creator)
        state = rules_engine.load(game.gameData)
        for seat in range(3):
            state["players"][seat]["score"] = {"R": 9, "B": 9, "G": 9, "K": 9}
        state["players"][creator.seat_order]["score"] = {"R": 0, "B": 0, "G": 0, "K": 0}
        state["activeSeat"] = creator.seat_order
        state["pending"] = None
        state["actionsUsed"] = 0
        game.players.update(is_current=False)
        game.players.filter(seat_order=creator.seat_order).update(is_current=True)
        game.gameData = rules_engine.dump(state)
        game.save(update_fields=["gameData"])

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "finish", "gameID": game.id, "latestUpdate": game.latestUpdate},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        finished = rules_engine.load(game.gameData)
        self.assertEqual(gameplay.finished_standings(finished, game)["winners"], [creator.seat_order])
        self.assertEqual(
            list(game.players.filter(winner=True).values_list("seat_order", flat=True)),
            [creator.seat_order],
        )

    def test_practice_wins_when_ai_game_is_posted_too(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(trainingGame="1", aiGame="1"))
        game = Game.objects.get(gameCode="LBR")

        self.assertFalse(game.players.filter(is_ai=True).exists())
        self.assertEqual(
            set(game.players.values_list("player__username", flat=True)),
            {"creator", "SHADOW"},
        )

    def test_rematch_prefills_the_ai_game_option(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(aiGame="1"))
        game = Game.objects.get(gameCode="LBR")
        response = self.client.get(reverse("createLBRpage", args=[game.id]))
        self.assertContains(response, "setupData.aiGame = true;")

    def test_ai_difficulty_is_stored_and_reaches_the_browser_policy(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(aiGame="1", aiLevel="easy", aiForget="1"))
        game = Game.objects.get(gameCode="LBR")
        options = json.loads(game.startingOptions)
        self.assertIn("ai:easy", options)
        self.assertIn("aiForget", options)
        self.assertNotIn("aiWeaker", options)
        response = self.client.get(reverse("LBR:showLBRgame", kwargs={"game_id": game.id}))
        self.assertContains(response, "sims: 500,")
        self.assertContains(response, "weaker: false,")
        self.assertContains(response, "forget: true")

    def test_unknown_ai_level_and_human_games_fall_back_to_hard(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(aiGame="1", aiLevel="godlike"))
        game = Game.objects.get(gameCode="LBR")
        self.assertIn("ai:hard", json.loads(game.startingOptions))
        response = self.client.get(reverse("LBR:showLBRgame", kwargs={"game_id": game.id}))
        self.assertContains(response, "sims: 2000,")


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

    def test_resign_marks_the_seat_missing_without_adding_the_ai(self):
        self.game.players.update(is_current=False)
        self.game.players.filter(player=self.other).update(is_current=True)
        self.game.save()
        seat_order = self.game.players.get(player=self.other).seat_order
        old_latest_update = self.game.latestUpdate
        old_history = rules_engine.load(self.game.gameData)["history"]

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": old_latest_update},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        gp = self.game.players.get(player=self.other)
        self.assertFalse(gp.is_ai)
        self.assertTrue(gp.is_missing)
        self.assertEqual(gp.seat_order, seat_order)
        self.assertEqual(json.loads(response.json()["aiSeats"]), [])
        self.assertEqual(response.json()["missingPlayers"], [self.other.username])
        state = rules_engine.load(self.game.gameData)
        self.assertEqual(len(state["history"]), len(old_history) + 2)
        self.assertEqual(
            [entry[0] for entry in state["history"]][-2:],
            [rfLBR.HIST_LEAVE, rfLBR.HIST_OVER_LAST_PLAYER],
        )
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
        self.client.post(reverse("LBR:createLBRgame"), base_post(aiGame="1"))
        self.game = Game.objects.get(gameCode="LBR")
        self.ai = self.game.players.get(is_ai=True)
        self.human = self.game.players.get(player=self.creator)
        self.names = list(self.game.players.order_by("seat_order").values_list("player__username", flat=True))
        self.turn_url = reverse("LBR:processLBRturn")

    def state(self):
        self.game.refresh_from_db()
        return rules_engine.load(self.game.gameData)

    def set_actor(self, seat, actions_used=0):
        state = self.state()
        state["activeSeat"] = seat
        state["pending"] = None
        state["actionsUsed"] = actions_used
        self.game.players.update(is_current=False)
        self.game.players.filter(seat_order=seat).update(is_current=True)
        self.game.gameData = rules_engine.dump(state)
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

    def test_browser_moves_finish_the_ai_turn_without_notifying_the_solo_human(self):
        self.set_actor(self.ai.seat_order)
        first = self.submit({"type": "pass"})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(json.loads(first.json()["gameData"])["actionsUsed"], 1)
        self.schedule.reset_mock()

        second = self.submit({"type": "pass"})
        self.assertEqual(second.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(rules_engine.load(self.game.gameData)["activeSeat"], self.human.seat_order)
        self.assertTrue(self.game.players.get(pk=self.human.pk).is_current)
        self.assertFalse(self.game.players.get(pk=self.ai.pk).is_current)
        self.assertTrue(self.game.rewindData)
        notification_calls = [
            call.args for call in self.schedule.call_args_list
            if call.args[0] == "Lobby.sharedFunctions.sharedNotifications.SN_sendNextTurnNotificationWithValidation"
        ]
        self.assertEqual(notification_calls, [])

    def test_solo_ai_game_is_deleteable_from_the_lobby(self):
        data = SF_serializeGame(self.game, self.creator, SF_buildGamePlayerContext(self.game))
        self.assertTrue(data["deleteableGame"])
        response = self.client.delete(
            reverse("deleteGame", args=["LBR"]),
            data=json.dumps({"gameID": self.game.id, "action": "deleteTrgGame"}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertFalse(Game.objects.filter(id=self.game.id).exists())

    def test_lobby_treats_an_ai_turn_as_the_solo_humans_move(self):
        self.set_actor(self.ai.seat_order)
        self.game.refresh_from_db()
        data = SF_serializeGame(self.game, self.creator, SF_buildGamePlayerContext(self.game))
        self.assertTrue(data["myMove"])
        self.assertEqual(data["currentPlayersSplit"], [self.ai.player.username])
        self.assertTrue(self.game.presenter().quickIsMyMove(self.creator.username))
        outsider = User.objects.create_user(username="outsider", password="pw")
        other = SF_serializeGame(self.game, outsider, SF_buildGamePlayerContext(self.game))
        self.assertFalse(other["myMove"])
        self.assertFalse(self.game.presenter().quickIsMyMove(outsider.username))

    def test_queued_turn_reminder_is_suppressed_for_a_solo_ai_game(self):
        self.set_actor(self.human.seat_order)
        self.game.refresh_from_db()
        with patch("Lobby.sharedFunctions.sharedNotifications.SN_sendNextTurnNotification") as send:
            sharedNotifications.SN_sendNextTurnNotificationWithValidation(
                "LBR",
                [self.creator.username],
                self.game.id,
                "AI Test Game",
                self.game.latestUpdate,
                self.game.turn,
                self.game.phase,
                "",
                self.game.latestUpdate,
            )
        send.assert_not_called()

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
        self.assertEqual(rules_engine.load(self.game.gameData), state)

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
        state = rules_engine.load(self.game.gameData)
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
        self.assertFalse(self.human.is_ai)

    def test_departed_seat_only_accepts_the_passive_action(self):
        self.human.is_missing = True
        self.human.save(update_fields=["is_missing"])
        state = self.set_actor(self.human.seat_order)
        version = self.game.latestUpdate
        refused = self.submit({"type": "swap", "tiles": {"R": 1, "B": 0, "G": 0, "K": 0}})
        self.assertEqual(refused.status_code, 400)
        self.game.refresh_from_db()
        self.assertEqual(self.game.latestUpdate, version)
        self.assertEqual(rules_engine.load(self.game.gameData), state)
        self.assertFalse(self.game.players.get(pk=self.human.pk).is_ai)

        accepted = self.submit({"type": "pass"})
        self.assertEqual(accepted.status_code, 200)
        self.assertFalse(self.game.players.get(pk=self.human.pk).is_ai)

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

    def test_only_the_ai_search_gets_the_private_position(self):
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
        position = search.json()["position"]
        players = position["players"]
        # Accepted: the policy receives the real hands and bag in solo-AI games.
        self.assertEqual(sum(players[self.ai.seat_order]["hand"].values()), 6)
        self.assertEqual(sum(players[self.human.seat_order]["hand"].values()), 6)
        self.assertGreater(sum(position["bag"].values()), 0)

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
