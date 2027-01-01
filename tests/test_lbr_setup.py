import base64
import gzip
import json
import time
from unittest.mock import patch

from django.contrib.messages import get_messages
from django.test import TestCase, override_settings
from django.urls import reverse

import Lobby.sharedFunctions.constants as rf
import LBR.LBRconstants as rfLBR
from LBR import gameplay, history as lbr_history, rules_engine
from Lobby.models import Game, User

TEST_STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}


def messages(response):
    return [str(m) for m in get_messages(response.wsgi_request)]


def base_post(**overrides):
    data = {
        "playerNumber": "3",
        "gameName": "Test Game",
        "gameDescription": "A test game",
        "pace": "40",
        "kickoutDuration": "100",
    }
    data.update(overrides)
    return data


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRCreationTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.invited = User.objects.create_user(username="invited", password="pw")
        self.extra = User.objects.create_user(username="extra", password="pw")
        for name in ["SHADOW", "SHADOW_2", "SHADOW_3"]:
            User.objects.create_user(username=name, password="pw")
        self.client.force_login(self.creator)

    def test_owner_can_copy_an_active_practice_game(self):
        self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="3", trainingGame="1", player2="One", player3="Two"),
        )
        source = Game.objects.get(gameCode="LBR")
        # Give the source a non-default seat order so the copy has to preserve it.
        source_players = {gp.player.username: gp for gp in source.players.select_related("player")}
        for gp in source_players.values():
            gp.seat_order += 100
            gp.save(update_fields=["seat_order"])
        for username, seat in [("creator", 1), ("SHADOW_2", 0), ("SHADOW", 2)]:
            gp = source_players[username]
            gp.seat_order = seat
            gp.is_current = seat == 1
            gp.save(update_fields=["seat_order", "is_current"])
        response = self.client.post(
            reverse("createGameCopy"),
            {"action": "copyGame", "gameID": source.id},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        copy = Game.objects.get(pk=response.json()["newID"])
        self.assertEqual(rules_engine.load(copy.gameData), rules_engine.load(source.gameData))
        self.assertEqual(copy.rewindData, "")
        self.assertEqual(
            list(copy.players.order_by("seat_order").values_list("player__username", "seat_order", "is_current")),
            list(source.players.order_by("seat_order").values_list("player__username", "seat_order", "is_current")),
        )

    def test_owner_copy_of_corrupt_practice_game_returns_clean_error(self):
        self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="3", trainingGame="1", player2="One", player3="Two"),
        )
        source = Game.objects.get(gameCode="LBR")
        source.gameData = base64.b64encode(b"not gzip").decode("ascii")
        source.save(update_fields=["gameData"])
        response = self.client.post(
            reverse("createGameCopy"),
            {"action": "copyGame", "gameID": source.id},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("error", response.json())

    def test_invited_game_waits_with_three_seats(self):
        response = self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(player2="invited", player3="extra"),
        )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("indexListType", kwargs={"listType": "waiting"}))

        created = Game.objects.get(gameCode="LBR")
        self.assertEqual(created.gameStatus, "WAITING")
        self.assertEqual(created.maxPlayers, 3)
        self.assertEqual(created.phase, rfLBR.PHASE_TURN)
        self.assertEqual(
            sorted(created.invitedPlayers.values_list("username", flat=True)),
            ["extra", "invited"],
        )
        self.assertEqual(created.players.count(), 1)
        self.assertEqual(len(json.loads(created.zoomLevels)), 3)
        self.assertEqual(created.gameData, "")

    def test_starting_sets_server_current_players(self):
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="3", aiGame="1"))
        game = Game.objects.get(gameCode="LBR")
        self.assertEqual(
            game.serverCurrentPlayerNamesInTurnOrder,
            list(game.players.order_by("seat_order").values_list("player__username", flat=True)),
        )

    def test_practice_game_starts_with_shadows_and_a_server_deal(self):
        response = self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="3", trainingGame="1", player2="One", player3="Two"),
        )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("indexListType", kwargs={"listType": "current"}))

        created = Game.objects.get(gameCode="LBR")
        self.assertEqual(created.gameStatus, "ACTIVE")
        self.assertTrue(created.statsExcludedGame)
        self.assertEqual(
            set(created.players.values_list("player__username", flat=True)),
            {"creator", "SHADOW", "SHADOW_2"},
        )
        self.assertIn(rf.SO_TRAINING_GAME, json.loads(created.startingOptions))
        state = rules_engine.load(created.gameData)
        self.assertEqual(state["numSeats"], 3)
        self.assertEqual(state["displayNames"]["SHADOW"], "One")
        self.assertFalse(created.players.get(player=self.creator).notes)

    def test_board_and_finish_round_are_stored_as_starting_options(self):
        response = self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(
                playerNumber="3",
                trainingGame="1",
                player2="One",
                player3="Two",
                mapName="the-fork",
                finishRound="1",
            ),
        )

        self.assertEqual(response.status_code, 302)
        options = json.loads(Game.objects.get(gameCode="LBR").startingOptions)
        self.assertIn("map:the-fork", options)
        self.assertIn("finishRound", options)
        state = rules_engine.load(Game.objects.get(gameCode="LBR").gameData)
        self.assertEqual(state["map"], "the-fork")
        self.assertTrue(state["finishRound"])

    def test_unknown_board_falls_back_to_the_rulebook(self):
        response = self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="3", trainingGame="1", player2="One", player3="Two", mapName="bogus"),
        )

        self.assertEqual(response.status_code, 302)
        options = json.loads(Game.objects.get(gameCode="LBR").startingOptions)
        self.assertIn("map:default", options)
        self.assertNotIn("finishRound", options)

    def test_player_count_outside_two_to_four_is_rejected(self):
        for count in ["1", "5", "abc"]:
            with self.subTest(count=count):
                Game.objects.filter(gameCode="LBR").delete()
                response = self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber=count))
                self.assertEqual(response.status_code, 302)
                self.assertEqual(response.url, reverse("createLBRpage"))
                self.assertFalse(Game.objects.filter(gameCode="LBR").exists())
                self.assertIn("Land Between Rivers is for 2 to 4 players", messages(response))

    def test_inviting_yourself_is_rejected(self):
        response = self.client.post(reverse("LBR:createLBRgame"), base_post(player2="creator"))

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("createLBRpage"))
        self.assertFalse(Game.objects.filter(gameCode="LBR").exists())

    def test_private_rematch_restores_the_private_checkbox(self):
        response = self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="2", player2="invited", privateGame="1"),
        )

        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="LBR")
        self.assertEqual(game.gameStatus, "PRIVATE")

        rematch = self.client.get(reverse("createLBRpage", args=[game.id]))

        self.assertEqual(rematch.status_code, 200)
        self.assertTrue(rematch.context["privateGame"])
        self.assertContains(rematch, "setupData.privateGame = true;")

    def test_lobby_shows_the_land_between_rivers_launch_link(self):
        lobby = self.client.get(reverse("index"))
        self.assertContains(lobby, f'href="{reverse("createLBRpage")}"')
        self.assertContains(lobby, "LBR/images/box.webp")
        self.assertContains(lobby, "Click here to Play!")
        self.assertContains(lobby, "Click here to Play! Land Between Rivers")
        self.assertNotContains(lobby, "newGameCountdown")
        self.assertNotContains(lobby, "Coming Soon....")

    @override_settings(STORAGES=TEST_STORAGES)
    def test_create_and_show_pages_render(self):
        response = self.client.get(reverse("createLBRpage"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Land Between Rivers")
        self.assertContains(response, 'name="mapName"')
        self.assertContains(response, 'name="finishRound"')

        response = self.client.get(reverse("LBR:LBRhelp"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Land Between Rivers Help")

        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="2", player2="invited"))
        game = Game.objects.get(gameCode="LBR")
        self.client.force_login(self.invited)
        self.client.post(
            reverse("joinGame", kwargs={"gameType": "LBR"}),
            json.dumps({"gameID": game.id, "source": "ajax", "action": ""}),
            content_type="application/json",
        )
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertTrue(game.gameData)

        response = self.client.get(reverse("LBR:showLBRgame", kwargs={"game_id": game.id}))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "initData.gameData")
        self.assertContains(response, "LBR/engine/lbr_rules.mjs")
        # Per-viewer projections (own hand) must never be cached.
        self.assertIn("private", response["Cache-Control"])
        self.assertIn("no-store", response["Cache-Control"])
        response = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 1}),
            json.dumps({"gameID": game.id}),
            content_type="application/json",
        )
        self.assertIn("no-store", response["Cache-Control"])


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRTrainingMoveTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        for name in ["SHADOW", "SHADOW_2"]:
            User.objects.create_user(username=name, password="pw")
        self.client.force_login(self.creator)
        self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="3", trainingGame="1", player2="One", player3="Two"),
        )
        self.game = Game.objects.get(gameCode="LBR")

    def test_resigning_a_practice_game_is_refused(self):
        old_latest_update = self.game.latestUpdate
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": old_latest_update},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertIn("practice game", response.json()["error"])
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        self.assertEqual(self.game.latestUpdate, old_latest_update)
        self.assertFalse(self.game.players.filter(winner=True).exists())

    def test_the_creator_acts_for_the_current_hotseat(self):
        state = rules_engine.load(self.game.gameData)
        current = (state["activeSeat"] + 1) % state["numSeats"]
        state["activeSeat"] = current
        state["pending"] = None
        state["actionsUsed"] = 0
        self.game.gameData = rules_engine.dump(state)
        self.game.players.update(is_current=False)
        self.game.players.filter(seat_order=current).update(is_current=True)
        self.game.save()

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "move",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                "actionID": "hotseat-pass",
                "actions": [{"type": "pass"}],
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        saved = rules_engine.load(self.game.gameData)
        self.assertEqual(saved["actionsUsed"], 1)
        self.assertEqual(saved["activeSeat"], current)

    def test_the_creator_can_rewind_a_practice_game_past_a_draw(self):
        state = rules_engine.load(self.game.gameData)
        current = state["activeSeat"]
        hand = state["players"][current]["hand"]
        colour = next(name for name in "RBGK" if hand[name] > 0)
        swap = {"type": "swap", "tiles": {"R": 0, "B": 0, "G": 0, "K": 0}}
        swap["tiles"][colour] = 1
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "move",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                "actionID": "practice-swap",
                "actions": [swap],
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertTrue(self.game.rewindData)
        rewound = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "loadRewind",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
            },
            content_type="application/json",
        )
        self.assertEqual(rewound.status_code, 200)
        self.assertNotIn("errorMessage", rewound.json())
        self.game.refresh_from_db()
        self.assertEqual(rules_engine.load(self.game.gameData)["players"][current]["hand"], hand)


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRTurnTests(TestCase):
    def setUp(self):
        self.patcher = patch("django_q.tasks.async_task")
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        self.schedule_patcher = patch("django_q.tasks.schedule")
        self.schedule_patcher.start()
        self.addCleanup(self.schedule_patcher.stop)

        self.creator = User.objects.create_user(username="creator", password="pw")
        self.other = User.objects.create_user(username="other", password="pw")
        User.objects.create_user(username="outsider", password="pw")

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
        self.client.force_login(self.creator)
        self.seat_names = list(self.game.players.order_by("seat_order").values_list("player__username", flat=True))
        self.state = rules_engine.load(self.game.gameData)
        # Seat 0 is the current player after startGame.
        self.seat = 0

    def act_as(self, seat):
        self.client.force_login(User.objects.get(username=self.seat_names[seat]))
        self.game.refresh_from_db()
        self.state = rules_engine.load(self.game.gameData)

    def payload(self, actions, **overrides):
        self.game.refresh_from_db()
        data = {
            "action": "move",
            "gameID": self.game.id,
            "latestUpdate": self.game.latestUpdate,
            "rulesVersion": rules_engine.RULES_VERSION,
            "actionID": f"test-{time.time_ns()}",
            "actions": actions,
        }
        data.update(overrides)
        return data

    def submit(self, actions, **overrides):
        return self.client.post(
            reverse("LBR:processLBRturn"),
            self.payload(actions, **overrides),
            content_type="application/json",
        )

    def test_game_admin_can_view_another_seat(self):
        admin = User.objects.create_user(username="seat-admin", password="pw")
        admin.profile.is_game_admin = True
        admin.profile.save(update_fields=["is_game_admin"])
        admin.profile.refresh_from_db()
        from Lobby.sharedFunctions.permissions import is_game_admin

        self.assertTrue(is_game_admin(admin))
        self.client.force_login(admin)

        response = self.client.get(reverse("LBR:showLBRgame", args=[self.game.id]), {"seat": "1"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context["pov"], 1)

        response = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 1}),
            {"gameID": self.game.id, "latestUpdate": self.game.latestUpdate, "seat": 1},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        projected = json.loads(response.json()["gameData"])
        self.assertGreater(sum(projected["players"][1]["hand"].values()), 0)
        self.assertEqual(sum(projected["players"][0]["hand"].values()), 0)

    def test_game_admin_cannot_act_as_another_seat(self):
        admin = User.objects.create_user(username="seat-admin-act", password="pw")
        admin.profile.is_game_admin = True
        admin.profile.save(update_fields=["is_game_admin"])
        self.client.force_login(admin)
        before = self.game.gameData

        response = self.submit([{"type": "pass"}], seat=0)

        self.assertEqual(response.status_code, 403)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, before)

    def test_anonymous_spectator_can_load_public_data(self):
        self.client.logout()

        response = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 3}),
            {"gameID": self.game.id, "latestUpdate": 0},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["latest"], False)
        self.assertEqual(body["chatData"], "")
        projected = json.loads(body["gameData"])
        self.assertEqual(sum(projected["players"][0]["hand"].values()), 0)
        self.assertEqual(sum(projected["players"][1]["hand"].values()), 0)

    def test_super_user_can_view_another_seat(self):
        User.objects.create_user(username="BotKickStarter", password="pw")
        self.client.force_login(User.objects.get(username="BotKickStarter"))

        response = self.client.get(reverse("LBR:showLBRgame", args=[self.game.id]), {"seat": "1"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context["pov"], 1)

    def test_super_user_can_move_for_the_active_seat(self):
        User.objects.create_user(username="mihai_dev", password="pw")
        self.client.force_login(User.objects.get(username="mihai_dev"))

        response = self.submit([{"type": "pass"}], seat=0)

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(rules_engine.load(self.game.gameData)["actionsUsed"], 1)

    def test_admin_show_page_exposes_raw_db_state_for_console_debug(self):
        User.objects.create_user(username="admin", password="pw")
        self.client.force_login(User.objects.get(username="admin"))
        response = self.client.get(reverse("LBR:showLBRgame", args=[self.game.id]))
        packed = json.loads(response.context["debugDBGameData"])
        self.assertEqual(packed, rules_engine.inspect_stored(self.game.gameData))
        self.assertEqual(json.loads(response.context["debugDBHistory"]), packed[rules_engine.HISTORY_SLOT])
        self.assertContains(response, "initData.debugDBGameData")
        self.assertContains(response, "initData.debugDBHistory")

        self.client.force_login(self.creator)
        response = self.client.get(reverse("LBR:showLBRgame", args=[self.game.id]))
        self.assertNotContains(response, "initData.debugDBGameData")
        self.assertNotContains(response, "initData.debugDBHistory")

    def test_super_user_can_finish_as_the_last_seat(self):
        User.objects.create_user(username="mihai_dev", password="pw")
        self.game.players.filter(player=self.creator).update(is_missing=True, is_kicked=True, is_current=False)
        survivor = self.game.players.get(player=self.other)
        survivor.is_current = True
        survivor.save(update_fields=["is_current"])
        self.game.save()
        self.client.force_login(User.objects.get(username="mihai_dev"))

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "finish",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "actionID": "finish-super",
                "seat": survivor.seat_order,
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "FINISHED")
        self.assertTrue(self.game.players.get(pk=survivor.pk).winner)
        self.assertEqual(response.json()["finishedGame"], True)

    def test_a_move_applies_a_batch_and_hands_the_turn_over(self):
        self.act_as(self.seat)
        response = self.submit([{"type": "pass"}, {"type": "pass"}])
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        state = rules_engine.load(self.game.gameData)
        self.assertEqual(state["actionsUsed"], 0)
        self.assertEqual(state["activeSeat"], (self.seat + 1) % 2)
        self.assertEqual(self.game.turn, 1)
        self.assertTrue(self.game.players.get(player__username=self.seat_names[(self.seat + 1) % 2]).is_current)
        self.assertFalse(self.game.players.get(player__username=self.seat_names[self.seat]).is_current)
        self.assertTrue(state.get("lastActionID"))
        self.assertEqual(json.loads(response.json()["gameData"])["turnNumber"], 1)
        self.assertEqual(response.json()["latestUpdate"], self.game.latestUpdate)

        # The previous private position is the rewind point.
        rewind = json.loads(self.game.rewindData)
        self.assertEqual(len(rewind), 1)
        self.assertEqual(rules_engine.load(rewind[-1])["actionsUsed"], 0)

        self.act_as((self.seat + 1) % 2)
        response = self.submit([{"type": "pass"}, {"type": "pass"}])
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.turn, 2)
        projected = json.loads(response.json()["gameData"])
        self.assertEqual(projected["turnNumber"], 2)
        pass_code = rfLBR.HISTORY_ACTION_CODES["pass"]
        self.assertTrue(all(isinstance(entry, list) for entry in projected["history"]))
        self.assertEqual(
            [
                turn
                for turn, entry in zip(
                    lbr_history.derive_turns(projected["history"], projected["numSeats"]),
                    projected["history"],
                )
                if entry[0] == pass_code
            ],
            [1, 1, 1, 1],
        )

        replay = self.client.post(
            reverse("LBR:LBRreplayData"), {"gameID": self.game.id}, content_type="application/json",
        ).json()
        self.assertEqual(replay["positions"][0]["turnNumber"], 1)
        self.assertEqual(replay["positions"][-1]["turnNumber"], 2)

    def test_saved_state_and_rewind_points_are_compressed_flat_strings(self):
        self.act_as(self.seat)
        response = self.submit([{"type": "pass"}, {"type": "pass"}])
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertFalse(self.game.gameData.lstrip().startswith("{"))
        state = rules_engine.load(self.game.gameData)
        self.assertEqual(state["activeSeat"], (self.seat + 1) % 2)
        rewind = json.loads(self.game.rewindData)
        self.assertEqual(len(rewind), 1)
        self.assertIsInstance(rewind[-1], str)
        self.assertFalse(rewind[-1].lstrip().startswith("{"))
        self.assertEqual(rules_engine.load(rewind[-1])["actionsUsed"], 0)

    def test_saved_state_is_a_compact_positional_tuple(self):
        self.act_as(self.seat)
        self.assertEqual(self.submit([{"type": "pass"}, {"type": "pass"}]).status_code, 200)
        self.game.refresh_from_db()
        raw = json.loads(gzip.decompress(base64.b64decode(self.game.gameData)))
        self.assertIsInstance(raw, list)
        self.assertEqual(raw[0], rules_engine.STORAGE_VERSION)
        self.assertEqual(len(raw), 25)
        state = rules_engine.load(self.game.gameData)
        serialized = json.dumps(raw, separators=(",", ":"))
        self.assertLess(len(serialized), 2000)
        self.assertLess(len(serialized), len(json.dumps(state, separators=(",", ":"))))
        self.assertNotIn("false", serialized)
        self.assertNotIn("null", serialized)
        self.assertEqual(raw[3], rfLBR.MAP_NAMES.index("default"))
        self.assertEqual(raw[11], (1 << len(rules_engine.STORAGE_MONUMENTS)) - 1)
        self.assertTrue(all(isinstance(value, int) for value in raw[5]))
        self.assertTrue(all(isinstance(value, int) for value in raw[6]))
        self.assertTrue(all(isinstance(value, int) for value in raw[12][0]))
        for slot in (5, 6, 7, 8):
            self.assertLess(len(json.dumps(raw[slot], separators=(",", ":"))), 176)
        history = raw[rules_engine.HISTORY_SLOT]
        self.assertTrue(all(isinstance(row, list) and len(row) <= 4 for row in history))
        self.assertNotIn(rfLBR.HIST_REFRESH, [row[0] for row in history])
        self.assertEqual(history[0], [rfLBR.HIST_START, -1, 0])
        self.assertEqual(rules_engine.dump(state), self.game.gameData)
        rewind = json.loads(self.game.rewindData)
        self.assertTrue(rewind)
        rewind_raw = json.loads(gzip.decompress(base64.b64decode(rewind[-1])))
        self.assertIsInstance(rewind_raw, list)
        self.assertEqual(rules_engine.dump(rules_engine.load(rewind[-1])), rewind[-1])

    def test_compact_state_round_trips_nested_records_without_strings(self):
        state = rules_engine.new_state(2, "default", False)
        state["pending"] = {"kind": "monument", "seat": 0, "colour": "G", "offers": [{"at": 33, "types": ["KG", "RG"]}]}
        state["war"] = {
            "at": 5,
            "placedColour": "R",
            "conflicts": [{
                "colour": "R", "attacker": 0, "attackerPos": 1, "defender": 1, "defenderPos": 2,
                "attackerSupport": 1, "defenderSupport": 0, "attackerSent": True, "defenderSent": False,
            }],
        }
        state["revolt"] = {
            "colour": "K", "attacker": 1, "attackerPos": 3, "defender": 0, "defenderPos": 4,
            "attackerSupport": 0, "defenderSupport": 2, "attackerSent": False, "defenderSent": True,
        }
        state["monuments"] = [{"t": "KG", "at": 12}]
        state["availableMonuments"] = ["RB", "KR"]
        state["displayNames"] = {"SHADOW": "Alice"}
        state["lastActionID"] = "action-1"
        stored = rules_engine.dump(state)
        raw = json.loads(gzip.decompress(base64.b64decode(stored)))
        self.assertEqual(raw[10], [12 * len(lbr_history.MONUMENT_TYPES) + lbr_history.MONUMENT_TYPES.index("KG")])
        self.assertEqual(raw[17][0], rules_engine.PENDING_KINDS.index("monument"))
        strings = []

        def collect(value):
            if isinstance(value, str):
                strings.append(value)
            elif isinstance(value, list):
                for item in value:
                    collect(item)
            elif isinstance(value, dict):
                for key, item in value.items():
                    strings.append(key)
                    collect(item)

        collect(raw)
        self.assertEqual(set(strings), {"SHADOW", "Alice", "action-1"})
        self.assertEqual(rules_engine.load(stored), state)

    def test_replay_log_is_rebuilt_from_compact_history(self):
        state = rules_engine.new_state(2, "default", False)
        for _ in range(4):
            state = rules_engine.apply_actions(state, state["activeSeat"], [{"type": "pass"}])
        self.assertEqual(lbr_history.replay_steps(state["history"]), state["replay"])
        compact = rules_engine.load(rules_engine.dump(state))
        self.assertNotIn("replay", compact)
        self.assertEqual(rules_engine.dump(compact), rules_engine.dump(state))

    def test_gzip_transfer_compresses_projection_and_replay(self):
        self.act_as(self.seat)
        self.assertEqual(self.submit([{"type": "pass"}, {"type": "pass"}]).status_code, 200)
        for name, url, payload in (
            ("LBRreplayData", reverse("LBR:LBRreplayData"), {"gameID": self.game.id}),
            ("LBRdata", reverse("LBR:LBRdata", args=[1]), {"gameID": self.game.id}),
        ):
            with self.subTest(endpoint=name):
                uncompressed = self.client.post(url, payload, content_type="application/json")
                compressed = self.client.post(
                    url, payload, content_type="application/json", HTTP_ACCEPT_ENCODING="gzip",
                )
                self.assertEqual(compressed["Content-Encoding"], "gzip")
                self.assertLess(len(compressed.content), len(uncompressed.content))
                self.assertEqual(json.loads(gzip.decompress(compressed.content)), uncompressed.json())
                self.assertIn("private", compressed["Cache-Control"])
                self.assertIn("no-store", compressed["Cache-Control"])
        show = self.client.get(
            reverse("LBR:showLBRgame", args=[self.game.id]), HTTP_ACCEPT_ENCODING="gzip",
        )
        self.assertEqual(show["Content-Encoding"], "gzip")
        self.assertIn("private", show["Cache-Control"])
        self.assertIn("no-store", show["Cache-Control"])

    def test_dump_is_deterministic_for_the_same_state(self):
        state = {"v": rules_engine.RULES_VERSION, "history": []}
        with patch("gzip.time.time", return_value=100):
            first = rules_engine.dump(state)
        with patch("gzip.time.time", return_value=200):
            second = rules_engine.dump(state)
        self.assertEqual(first, second)

    def test_corrupt_compressed_state_raises_engine_error(self):
        corrupt = base64.b64encode(b"not gzip data").decode("ascii")
        with self.assertRaises(rules_engine.EngineError):
            rules_engine.load(corrupt)

    def test_malformed_compact_state_raises_engine_error(self):
        state = rules_engine._pack(rules_engine.new_state(2, "default", False))

        def stored(payload):
            return base64.b64encode(gzip.compress(json.dumps(payload).encode("utf-8"), mtime=0)).decode("ascii")

        overflow = list(state)
        overflow[2] = float("inf")
        bad_player = list(state)
        bad_player[12] = [["bad"]]
        bad_history = list(state)
        bad_history[rules_engine.HISTORY_SLOT] = "oops"
        bad_tile = list(state)
        bad_tile[5] = [["12"]]
        bad_tile_range = list(state)
        bad_tile_range[5] = [9999]
        bad_leader = list(state)
        bad_leader[6] = [-1]
        bad_monument = list(state)
        bad_monument[rules_engine.HISTORY_SLOT] = [[rfLBR.HISTORY_ACTION_CODES["monument"], 0, 0, (33 << 3) | 7]]
        bad_map = list(state)
        bad_map[3] = 99
        bad_available = list(state)
        bad_available[11] = 64
        bad_pending = list(state)
        bad_pending[17] = [0, 0]
        for payload in (
            state[:-1],
            overflow,
            bad_player,
            bad_history,
            bad_tile,
            bad_tile_range,
            bad_leader,
            bad_monument,
            bad_map,
            bad_available,
            bad_pending,
            ["wrong-version"] + state[1:],
        ):
            with self.subTest(payload=str(payload)[:80]):
                with self.assertRaises(rules_engine.EngineError):
                    rules_engine.load(stored(payload))
        for invalid in (
            base64.b64encode(b"not json").decode("ascii"),
            base64.b64encode(gzip.compress(b"not json", mtime=0)).decode("ascii"),
            base64.b64encode(gzip.compress(b"[]", mtime=0)[:-4]).decode("ascii"),
        ):
            with self.assertRaises(rules_engine.EngineError):
                rules_engine.load(invalid)

    def test_old_save_formats_are_rejected(self):
        state = rules_engine.new_state(2, "default", False)
        plain = json.dumps(state, separators=(",", ":"))
        old_gzip_json = base64.b64encode(gzip.compress(plain.encode("utf-8"), mtime=0)).decode("ascii")
        old_tuple = base64.b64encode(
            gzip.compress(json.dumps(rules_engine._pack(state) + [None]).encode("utf-8"), mtime=0)
        ).decode("ascii")
        for payload in (plain, old_gzip_json, old_tuple):
            with self.subTest(payload=payload[:40]):
                with self.assertRaises(rules_engine.EngineError):
                    rules_engine.load(payload)

    def test_unknown_compact_storage_version_raises_engine_error(self):
        packed = [999] + [None] * 24
        stored = base64.b64encode(gzip.compress(json.dumps(packed).encode("utf-8"), mtime=0)).decode("ascii")
        with self.assertRaises(rules_engine.EngineError):
            rules_engine.load(stored)

    def test_stale_move_is_rejected_without_changing_the_game(self):
        self.act_as(self.seat)
        before = self.game.gameData
        response = self.submit([{"type": "pass"}], latestUpdate=int(self.game.latestUpdate) - 1)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"syncError": True})
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, before)

    def test_corrupt_saved_state_returns_clean_endpoint_errors(self):
        self.act_as(self.seat)
        self.game.gameData = base64.b64encode(b"not gzip").decode("ascii")
        self.game.save(update_fields=["gameData"])
        show = self.client.get(reverse("LBR:showLBRgame", args=[self.game.id]))
        self.assertEqual(show.status_code, 409)
        self.assertIn(b"not valid", show.content.lower())
        data = self.client.post(
            reverse("LBR:LBRdata", args=[1]), {"gameID": self.game.id}, content_type="application/json",
        )
        self.assertEqual(data.status_code, 409)
        self.assertIn("error", data.json())
        turn = self.client.post(
            reverse("LBR:processLBRturn"),
            self.payload([{"type": "pass"}]),
            content_type="application/json",
        )
        self.assertEqual(turn.status_code, 409)
        self.assertIn("error", turn.json())
        replay = self.client.post(
            reverse("LBR:LBRreplayData"), {"gameID": self.game.id}, content_type="application/json",
        )
        self.assertEqual(replay.status_code, 400)
        self.assertIn("error", replay.json())

    def test_corrupt_rewind_point_returns_clean_error(self):
        self.act_as(self.seat)
        self.game.rewindData = json.dumps(["not-a-valid-save"])
        self.game.save(update_fields=["rewindData"])
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "loadRewind",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 409)
        self.assertIn("error", response.json())

    def test_non_player_cannot_move(self):
        self.client.force_login(User.objects.get(username="outsider"))
        response = self.submit([{"type": "pass"}])
        self.assertEqual(response.status_code, 403)
        self.game.refresh_from_db()
        self.assertFalse(rules_engine.load(self.game.gameData).get("lastActionID"))

    def test_wrong_rules_version_asks_for_a_reload(self):
        self.act_as(self.seat)
        response = self.submit([{"type": "pass"}], rulesVersion=1)
        self.assertEqual(response.status_code, 409)
        self.assertTrue(response.json()["reload"])

    def test_retry_of_a_committed_batch_returns_the_same_position(self):
        self.act_as(self.seat)
        payload = self.payload([{"type": "pass"}], actionID="fixed-action")
        first = self.client.post(reverse("LBR:processLBRturn"), payload, content_type="application/json")
        self.assertEqual(first.status_code, 200)
        self.game.refresh_from_db()
        committed = self.game.gameData
        latest = self.game.latestUpdate
        receipt = rules_engine.load(committed)["lastActionID"]
        self.assertEqual(len(receipt), 16)
        int(receipt, 16)

        # The same request again, including its old latestUpdate, is a receipt.
        retry = self.client.post(reverse("LBR:processLBRturn"), payload, content_type="application/json")
        self.assertEqual(retry.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, committed)
        self.assertEqual(self.game.latestUpdate, latest)
        self.assertEqual(retry.json()["gameData"], first.json()["gameData"])

    def test_a_retried_first_action_swap_returns_the_same_draw(self):
        self.act_as(self.seat)
        hand = self.state["players"][self.seat]["hand"]
        colour = next(name for name in "RBGK" if hand[name] > 0)
        action = {"type": "swap", "tiles": {"R": 0, "B": 0, "G": 0, "K": 0}}
        action["tiles"][colour] = 1
        response = self.submit([action, {"type": "pass"}])
        self.assertEqual(response.status_code, 400)
        self.game.refresh_from_db()
        self.assertEqual(rules_engine.load(self.game.gameData), self.state)

        before_swap = self.game.gameData
        payload = self.payload([action], actionID="swap-action")
        first = self.client.post(reverse("LBR:processLBRturn"), payload, content_type="application/json")
        self.assertEqual(first.status_code, 200)
        self.game.refresh_from_db()
        committed = self.game.gameData
        first_hand = json.loads(first.json()["gameData"])["players"][self.seat]["hand"]

        retry = self.client.post(reverse("LBR:processLBRturn"), payload, content_type="application/json")
        self.assertEqual(retry.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, committed)
        projected_history = json.loads(retry.json()["gameData"])["history"]
        self.assertEqual(json.loads(retry.json()["gameData"])["players"][self.seat]["hand"], first_hand)
        swap_code = rfLBR.HISTORY_ACTION_CODES["swap"]
        projected_swap = next(entry for entry in reversed(projected_history) if entry[0] == swap_code)
        self.assertIsInstance(projected_swap[3], int)
        self.assertEqual(lbr_history.decode_entry(projected_swap)["t"][colour], 1)
        stored_history = rules_engine.load(committed)["history"]
        stored_swap = next(entry for entry in reversed(stored_history) if entry[0] == swap_code)
        self.assertIsInstance(stored_swap[3], int)
        self.assertEqual(lbr_history.decode_entry(stored_swap)["t"][colour], 1)
        self.assertEqual(self.game.rewindData, "")

        # A rewind point from before this change cannot cross the draw either.
        self.game.rewindData = json.dumps([before_swap])
        self.game.save(update_fields=["rewindData"])
        rewind = self.submit([], action="loadRewind")
        self.assertIn("errorMessage", rewind.json())
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, committed)

    def test_multiplayer_position_cannot_be_copied_to_practice(self):
        response = self.client.post(
            reverse("createGameCopy"),
            {"action": "copyGame", "gameID": self.game.id},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(Game.objects.filter(gameCode="LBR").count(), 1)

    def test_departure_keeps_three_player_game_active_with_two_humans(self):
        outsider = User.objects.get(username="outsider")
        turn_url = reverse("LBR:processLBRturn")
        for action in ("resign", "kickout"):
            with self.subTest(action=action):
                self.client.force_login(self.creator)
                self.client.post(
                    reverse("LBR:createLBRgame"),
                    base_post(player2=self.other.username, player3=outsider.username),
                )
                game = Game.objects.filter(gameCode="LBR").latest("id")
                for user in (self.other, outsider):
                    self.client.force_login(user)
                    self.client.post(
                        reverse("joinGame", kwargs={"gameType": "LBR"}),
                        {"gameID": game.id, "source": "ajax", "action": ""},
                        content_type="application/json",
                    )
                game.refresh_from_db()
                actor = game.players.get(seat_order=0)
                remaining = list(game.players.exclude(pk=actor.pk).select_related("player"))
                payload = {"action": action, "gameID": game.id, "latestUpdate": game.latestUpdate}
                if action == "resign":
                    self.client.force_login(actor.player)
                    response = self.client.post(turn_url, payload, content_type="application/json")
                else:
                    game.kickoutDuration = 10
                    game.latestUpdate = str(int(time.time() * 1000) - 20 * 60 * 1000)
                    game.save(update_fields=["kickoutDuration", "latestUpdate"])
                    payload.update(latestUpdate=game.latestUpdate, kickedSeat=actor.seat_order)
                    self.client.force_login(remaining[0].player)
                    vote = self.client.post(turn_url, payload, content_type="application/json")
                    self.assertTrue(vote.json()["voteCast"])
                    self.client.force_login(remaining[1].player)
                    response = self.client.post(turn_url, payload, content_type="application/json")

                self.assertEqual(response.status_code, 200)
                game.refresh_from_db()
                actor.refresh_from_db()
                self.assertEqual(game.gameStatus, "ACTIVE")
                self.assertFalse(actor.is_ai)
                self.assertTrue(actor.is_missing)
                self.assertEqual(actor.is_kicked, action == "kickout")
                self.assertEqual(json.loads(response.json()["aiSeats"]), [])
                self.assertEqual(response.json()["missingPlayers"], [actor.player.username])
                history = lbr_history.decode_history(rules_engine.load(game.gameData)["history"])
                self.assertTrue(any(entry["a"] == ("leave" if action == "resign" else "kick") and entry["s"] == actor.seat_order for entry in history))
                self.assertEqual(game.rewindData, "")
                state = rules_engine.load(game.gameData)
                self.assertNotEqual(state["activeSeat"], actor.seat_order)
                self.assertIn(state["activeSeat"], [gp.seat_order for gp in remaining])
                current = list(game.players.filter(is_current=True))
                self.assertEqual([gp.seat_order for gp in current], [state["activeSeat"]])

                self.client.force_login(remaining[0].player)
                replay = self.client.post(
                    reverse("LBR:LBRreplayData"), {"gameID": game.id}, content_type="application/json",
                )
                opening = replay.json()["positions"][0]
                self.assertEqual(sum(opening["players"][actor.seat_order]["hand"].values()), 0)
                self.assertFalse(actor.is_ai)

    def test_finishing_marks_the_winner_and_final_positions(self):
        self.game.players.update(is_current=False)
        gp = self.game.players.get(player=self.creator)
        gp.is_current = True
        gp.save(update_fields=["is_current"])
        self.client.force_login(self.creator)
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "FINISHED")
        winners = list(self.game.players.filter(winner=True).values_list("player__username", flat=True))
        self.assertEqual(winners, ["other"])
        state = rules_engine.load(self.game.gameData)
        self.assertTrue(state["gameOver"])
        standings = gameplay.finished_standings(state, self.game)
        self.assertEqual(
            [row["seat"] for row in standings["rows"]],
            [
                self.game.players.get(player=self.other).seat_order,
                self.game.players.get(player=self.creator).seat_order,
            ],
        )
        self.assertEqual(
            [entry[0] for entry in state["history"]][-2:],
            [rfLBR.HIST_LEAVE, rfLBR.HIST_OVER_LAST_PLAYER],
        )
        projected = json.loads(
            gameplay.projection(
                self.game,
                self.game.players.get(player=self.other).seat_order,
                self.creator,
            )
        )
        self.assertEqual(
            projected["standings"]["winners"],
            [self.game.players.get(player=self.other).seat_order],
        )

    def test_resigning_an_ai_game_is_refused(self):
        self.game.players.update(is_current=False)
        self.game.players.filter(player=self.creator).update(is_current=True)
        self.game.players.filter(player=self.other).update(is_ai=True)
        self.game.save()
        old_latest_update = self.game.latestUpdate
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        self.assertEqual(self.game.latestUpdate, old_latest_update)
        self.assertFalse(self.game.players.filter(is_missing=True).exists())
        self.assertFalse(self.game.players.filter(winner=True).exists())

    def test_kickout_marks_the_overdue_current_player_missing(self):
        self.game.kickoutDuration = 10
        self.game.latestUpdate = str(int(time.time() * 1000) - 20 * 60 * 1000)
        self.game.rewindData = '[\"old\"]'
        self.game.save()
        target = self.seat_names[0]
        voter = self.seat_names[1]
        self.client.force_login(User.objects.get(username=voter))
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "kickout",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "kickedName": target,
                "kickedSeat": self.game.players.get(player__username=target).seat_order,
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        target_gp = self.game.players.get(player__username=target)
        self.assertTrue(target_gp.is_missing)
        self.assertTrue(target_gp.is_kicked)
        self.assertFalse(target_gp.is_ai)
        self.assertEqual(self.game.rewindData, "")
        self.assertEqual(self.game.gameStatus, "FINISHED")
        self.assertTrue(self.game.players.get(player__username=voter).winner)
        self.assertEqual(response.json()["missingPlayers"], [target])
        history = json.loads(response.json()["gameData"])["history"]
        self.assertIn(rfLBR.HIST_KICK, [entry[0] for entry in history[-3:]])

    def test_kickout_can_repair_a_current_player_already_missing_and_kicked(self):
        self.game.kickoutDuration = 10
        self.game.latestUpdate = str(int(time.time() * 1000) - 20 * 60 * 1000)
        self.game.save()
        target = self.seat_names[0]
        voter = self.seat_names[1]
        self.game.players.filter(player__username=target).update(is_missing=True, is_kicked=True)
        self.client.force_login(User.objects.get(username=voter))
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "kickout",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "kickedName": target,
                "kickedSeat": self.game.players.get(player__username=target).seat_order,
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        target_gp = self.game.players.get(player__username=target)
        self.assertTrue(target_gp.is_kicked)
        self.assertFalse(target_gp.is_current)

    def test_kickout_of_a_non_current_player_is_rejected(self):
        self.game.kickoutDuration = 10
        self.game.latestUpdate = str(int(time.time() * 1000) - 20 * 60 * 1000)
        self.game.save()
        target = self.seat_names[1]  # seat 0 is current after the shuffle
        voter = self.seat_names[0]
        self.client.force_login(User.objects.get(username=voter))
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "kickout",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
                "kickedName": target,
                "kickedSeat": self.game.players.get(player__username=target).seat_order,
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)

    def test_passive_action_answers_pending_decisions(self):
        self.assertEqual(gameplay.passive_action({"pending": None}), {"type": "pass"})
        self.assertEqual(
            gameplay.passive_action({"pending": {"kind": "treasure", "keepOptions": [7, 8]}}),
            {"type": "treasure", "keep": 7},
        )
        self.assertEqual(
            gameplay.passive_action({"pending": {"kind": "warOrder"}, "war": {"conflicts": [{"colour": "G"}]}}),
            {"type": "warOrder", "colour": "G"},
        )
        self.assertEqual(
            gameplay.passive_action({"pending": {"kind": "warSupport"}}),
            {"type": "support", "count": 0},
        )
        self.assertEqual(
            gameplay.passive_action({"pending": {"kind": "monument"}}),
            {"type": "monument", "build": None},
        )

    def test_poll_reports_a_finished_game(self):
        self.game.players.update(is_current=False)
        self.game.players.filter(player=self.creator).update(is_current=True)
        self.game.save()
        old_latest_update = self.game.latestUpdate
        self.client.force_login(self.creator)
        self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "resign", "gameID": self.game.id, "latestUpdate": old_latest_update},
            content_type="application/json",
        )

        response = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 3}),
            {"gameID": self.game.id, "latestUpdate": old_latest_update},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["latest"])
        self.assertTrue(response.json()["finishedGame"])
        self.game.refresh_from_db()
        finished = rules_engine.load(self.game.gameData)
        standings = gameplay.finished_standings(finished, self.game)
        departed_seat = self.game.players.get(player=self.creator).seat_order
        self.assertEqual(standings["rows"][-1]["seat"], departed_seat)
        self.assertNotIn(departed_seat, standings["winners"])

    def test_pass_kickout_skips_the_timed_out_turn(self):
        state = rules_engine.load(self.game.gameData)
        actor_seat = state["activeSeat"]
        other_gp = self.game.players.exclude(seat_order=actor_seat).select_related("player").get()
        self.game.kickoutDuration = 10
        self.game.latestUpdate = str(int(time.time() * 1000) - 20 * 60 * 1000)
        self.game.save(update_fields=["kickoutDuration", "latestUpdate"])
        self.client.force_login(other_gp.player)

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "passKickout",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        self.assertEqual(rules_engine.load(self.game.gameData)["activeSeat"], other_gp.seat_order)
        self.assertEqual(response.json()["kickoutRequired"], 0)
        self.assertIn(rfLBR.HISTORY_ACTION_CODES["pass"], [entry[0] for entry in rules_engine.load(self.game.gameData)["history"]])

    def test_spectator_cannot_pass_a_timed_out_turn(self):
        state = rules_engine.load(self.game.gameData)
        actor_seat = state["activeSeat"]
        self.game.kickoutDuration = 10
        self.game.latestUpdate = str(int(time.time() * 1000) - 20 * 60 * 1000)
        self.game.save(update_fields=["kickoutDuration", "latestUpdate"])
        self.game.refresh_from_db()
        before = self.game.gameData
        latest_update = self.game.latestUpdate
        self.client.force_login(User.objects.get(username="outsider"))

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "passKickout",
                "gameID": self.game.id,
                "latestUpdate": latest_update,
            },
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 403)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, before)
        self.assertEqual(self.game.latestUpdate, latest_update)
        self.assertEqual(rules_engine.load(self.game.gameData)["activeSeat"], actor_seat)

    def test_all_departed_finish_still_has_a_winner(self):
        state = rules_engine.finish(rules_engine.load(self.game.gameData), "lastPlayer")
        self.game.players.update(is_missing=True, is_kicked=True)
        standings = gameplay.final_standings(state, self.game)
        self.assertTrue(standings["winners"])

        self.game.gameStatus = "FINISHED"
        self.game.gameData = rules_engine.dump(state)
        self.game.save(update_fields=["gameStatus", "gameData"])
        projected = json.loads(gameplay.projection(self.game, self.seat, self.creator))
        self.assertTrue(projected["standings"]["winners"])

    def test_a_rules_finish_saves_standings_and_marks_winners(self):
        self.act_as(self.seat)
        self.game.refresh_from_db()
        state = rules_engine.load(self.game.gameData)
        state["treasures"] = [False] * 176
        state["treasures"][0] = True
        state["treasures"][1] = True
        state["activeSeat"] = self.seat
        state["pending"] = None
        state["actionsUsed"] = 1
        self.game.gameData = rules_engine.dump(state)
        self.game.save()

        response = self.submit([{"type": "endTurn"}])
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameStatus, "FINISHED")
        finished = rules_engine.load(self.game.gameData)
        self.assertTrue(finished["gameOver"])
        standings = gameplay.final_standings(finished, self.game)
        self.assertEqual(len(standings["rows"]), 2)
        winners = set(standings["winners"])
        marked = set(self.game.players.filter(winner=True).values_list("seat_order", flat=True))
        self.assertEqual(marked, winners)
        self.assertEqual(
            [entry[0] for entry in finished["history"]][-2:],
            [rfLBR.HISTORY_ACTION_CODES["endTurn"], rfLBR.HIST_OVER_TREASURES],
        )

    def test_rewind_restores_the_previous_private_position(self):
        self.act_as(self.seat)
        self.assertEqual(self.submit([{"type": "pass"}]).status_code, 200)
        self.game.refresh_from_db()
        current = rules_engine.load(self.game.gameData)
        self.assertEqual(current["actionsUsed"], 1)
        self.assertTrue(self.game.rewindData)

        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "loadRewind",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        for key in ("secondsToNextKickout", "kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(key, body)
        self.game.refresh_from_db()
        rewound = rules_engine.load(self.game.gameData)
        self.assertEqual(rewound["actionsUsed"], 0)
        self.assertEqual(self.game.turn, 1)
        self.assertEqual(rewound["history"][-1][0], rfLBR.HIST_REWIND)
        self.assertEqual(rewound["history"][-1][1], self.seat)
        self.assertTrue(self.game.players.get(player__username=self.seat_names[self.seat]).is_current)

    def test_move_and_poll_responses_include_kickout_state(self):
        self.act_as(self.seat)
        response = self.submit([{"type": "pass"}, {"type": "pass"}])
        self.assertEqual(response.status_code, 200)
        body = response.json()
        for key in ("secondsToNextKickout", "kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(key, body)
        self.assertEqual(body["kickoutRequired"], 0)
        self.assertIsInstance(body["KickoutFlexiDataArray"], list)
        self.assertIsInstance(body["kickoutVotesData"], dict)
        self.assertGreater(body["kickoutVoteThreshold"], 0)

        poll = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 3}),
            {"gameID": self.game.id, "latestUpdate": body["latestUpdate"]},
            content_type="application/json",
        )
        self.assertEqual(poll.status_code, 200)
        unchanged = poll.json()
        self.assertTrue(unchanged["latest"])
        for key in ("secondsToNextKickout", "kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(key, unchanged)

        full = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 1}),
            {"gameID": self.game.id},
            content_type="application/json",
        )
        self.assertEqual(full.status_code, 200)
        for key in ("secondsToNextKickout", "kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(key, full.json())

    def test_save_resets_kickout_state_and_returns_flexi_time(self):
        self.game.kickoutDuration = 100
        self.game.latestUpdate = str(int(time.time() * 1000) - 25 * 60 * 60 * 1000)
        self.game.save(update_fields=["kickoutDuration", "latestUpdate"])
        self.act_as(self.seat)
        response = self.submit([{"type": "pass"}, {"type": "pass"}])
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["kickoutRequired"], 0)
        self.assertGreater(body["secondsToNextKickout"], 0)
        flexi = dict(body["KickoutFlexiDataArray"])
        self.assertGreaterEqual(flexi.get(self.seat_names[self.seat], 0), 3500)

    def test_stale_saves_only_write_their_own_field(self):
        self.act_as(self.seat)
        with patch.object(Game, "save", autospec=True) as save:
            response = self.client.post(
                reverse("LBR:sendChatMessage"),
                {"action": "sendChatMessage", "gameID": self.game.id, "newEntry": ["x", 0, "hello"]},
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(save.call_count, 1)
        self.assertEqual(save.call_args.kwargs.get("update_fields"), ["chatData"])

        with patch.object(Game, "save", autospec=True) as save:
            response = self.client.put(
                reverse("LBR:saveZoomLBR"),
                {"action": "zoom", "gameID": self.game.id, "zoomLevel": "120", "playerNumber": self.seat},
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(save.call_count, 1)
        self.assertEqual(save.call_args.kwargs.get("update_fields"), ["zoomLevels"])

        self.game.players.filter(player__username=self.seat_names[0]).update(has_chat_notification=True)
        with patch.object(Game, "save", autospec=True) as save:
            response = self.client.post(
                reverse("LBR:LBRdata", kwargs={"dataType": 2}),
                {"gameID": self.game.id},
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200)
        self.assertFalse(save.called)
        self.assertFalse(self.game.players.get(player__username=self.seat_names[0]).has_chat_notification)

    def test_rewind_point_with_old_rules_version_is_rejected(self):
        self.game.refresh_from_db()
        old = rules_engine.load(self.game.gameData)
        old["v"] = rules_engine.RULES_VERSION - 1
        self.game.rewindData = json.dumps([rules_engine.dump(old)])
        self.game.save(update_fields=["rewindData"])
        self.act_as(self.seat)
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {"action": "loadRewind", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 409)
        self.assertIn("rules version", response.json()["error"].lower())

    def test_saved_rules_version_mismatch_is_rejected_by_endpoints(self):
        self.game.refresh_from_db()
        state = rules_engine.load(self.game.gameData)
        state["v"] = rules_engine.RULES_VERSION + 1
        self.game.gameData = rules_engine.dump(state)
        self.game.save(update_fields=["gameData"])
        self.act_as(self.seat)

        show = self.client.get(reverse("LBR:showLBRgame", args=[self.game.id]))
        self.assertEqual(show.status_code, 409)
        self.assertIn(b"rules version", show.content.lower())

        data = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 1}),
            {"gameID": self.game.id},
            content_type="application/json",
        )
        self.assertEqual(data.status_code, 409)
        self.assertIn("rules version", data.json()["error"].lower())

        replay = self.client.post(
            reverse("LBR:LBRreplayData"),
            {"gameID": self.game.id},
            content_type="application/json",
        )
        self.assertEqual(replay.status_code, 409)
        self.assertIn("rules version", replay.json()["error"].lower())

        turn = self.submit([{"type": "pass"}])
        self.assertEqual(turn.status_code, 409)
        self.assertIn("rules version", turn.json()["error"].lower())

    def test_departure_finish_passes_every_final_position(self):
        from Lobby.presenters import LBRpresenter

        self.game.players.update(is_current=False)
        gp = self.game.players.get(player=self.creator)
        gp.is_current = True
        gp.save(update_fields=["is_current"])
        self.client.force_login(self.creator)
        with patch.object(LBRpresenter, "endGame", autospec=True) as end_game:
            response = self.client.post(
                reverse("LBR:processLBRturn"),
                {"action": "resign", "gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        state = rules_engine.load(self.game.gameData)
        expected = [row["seat"] for row in gameplay.finished_standings(state, self.game)["rows"]]
        passed = end_game.call_args.args[3]
        self.assertEqual(passed, expected)
        self.assertEqual(len(passed), 2)

    def test_data_returns_only_the_viewers_hand(self):
        self.client.force_login(User.objects.get(username=self.seat_names[0]))
        response = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 1}),
            {"gameID": self.game.id},
            content_type="application/json",
        )
        projected = json.loads(response.json()["gameData"])
        self.assertEqual(sum(projected["players"][0]["hand"].values()), 6)
        self.assertEqual(sum(projected["players"][1]["hand"].values()), 0)
        # Scores are private until the game ends.
        self.assertEqual(sum(projected["players"][1]["score"].values()), 0)
        self.assertNotIn("bagOrder", projected)
        self.assertNotIn("seed", projected)
        self.assertEqual(sum(projected["bag"].values()), 0)
        self.assertGreater(projected["bagCount"], 0)
        self.assertEqual(projected["history"][0], [rfLBR.HIST_START, -1, 0])

        self.client.force_login(User.objects.get(username="outsider"))
        response = self.client.post(
            reverse("LBR:LBRdata", kwargs={"dataType": 1}),
            {"gameID": self.game.id},
            content_type="application/json",
        )
        projected = json.loads(response.json()["gameData"])
        self.assertEqual(sum(projected["players"][0]["hand"].values()), 0)
        self.assertEqual(sum(projected["players"][1]["hand"].values()), 0)

    def test_replay_is_projected_for_the_viewer(self):
        self.client.force_login(User.objects.get(username=self.seat_names[0]))
        response = self.client.post(
            reverse("LBR:LBRreplayData"),
            {"gameID": self.game.id},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(len(data["positions"]), len(data["history"]))
        self.assertEqual(sum(data["positions"][0]["players"][0]["hand"].values()), 6)
        self.assertEqual(sum(data["positions"][0]["players"][1]["hand"].values()), 0)
        self.assertEqual(data["history"][0], [rfLBR.HIST_START, -1, 0])
        self.assertNotIn("history", data["positions"][0])


@override_settings(GAMES_IN_DEV=set(), SHOW_IN_DEV_GAME_TO=set())
class LBRSiteWiringTests(TestCase):
    def test_game_strings_use_the_game_name(self):
        from Lobby.sharedFunctions.sharedNotifications import getGameStrings

        strings = getGameStrings("LBR")
        self.assertEqual(str(strings["boxName"]), "Land Between Rivers")
        self.assertEqual(str(strings["yourTurnSubject"]), "It is your turn at Land Between Rivers")

    def test_turn_email_links_to_the_lbr_show_page(self):
        from django.template.loader import render_to_string

        html = render_to_string(
            "Lobby/gameEmails/yourTurnEmail.html",
            {
                "game": "LBR",
                "gameID": 123,
                "domain": "example.com",
                "user": "player",
                "gameName": "Test Game",
                "currentTurnString": "Turn 1",
                "boxName": "Land Between Rivers",
                "profile_url": "/profile/",
            },
        )
        self.assertIn("/LBR/123/show/", html)

    def test_practice_rematch_restores_the_display_names(self):
        User.objects.create_user(username="practice-rematch", password="pw")
        User.objects.create_user(username="SHADOW", password="pw")
        User.objects.create_user(username="SHADOW_2", password="pw")
        self.client.force_login(User.objects.get(username="practice-rematch"))
        self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="3", trainingGame="1", player2="Alice", player3="Bob"),
        )
        game = Game.objects.get(gameCode="LBR")

        response = self.client.get(reverse("createLBRpage", args=[game.id]))

        self.assertContains(response, "Alice")
        self.assertContains(response, "Bob")

    def test_main_tournament_trophy_slot_exists(self):
        from Lobby.sharedFunctions.sharedFunctions import (
            SF_addTournamentTrophy,
            TOURNAMENT_TROPHY_GAME_INDEX,
        )

        self.assertEqual(TOURNAMENT_TROPHY_GAME_INDEX["LBR"], 11)
        user = User.objects.create_user(username="lbr-trophy", password="pw")
        profile = user.profile
        profile.FCMtournamentTrophies = "[[0,0,0]]"
        profile.save(update_fields=["FCMtournamentTrophies"])
        SF_addTournamentTrophy(profile, "LBR", 0)
        profile.refresh_from_db()
        rows = json.loads(profile.FCMtournamentTrophies)
        self.assertEqual(len(rows), 12)
        self.assertEqual(rows[11], [1, 0, 0])

    def test_compact_history_codec_and_derived_turns(self):
        rows = lbr_history.encode_history([
            {"s": -1, "a": "start", "n": 2, "h": [{"R": 2, "B": 3, "G": 0, "K": 1}, {"R": 1, "B": 1, "G": 2, "K": 2}]},
            {"s": 0, "a": "tile", "c": "G", "p": 7, "x": "war"},
            {"s": 0, "a": "swap", "t": {"R": 1, "B": 0, "G": 1, "K": 0}, "d": {"R": 2, "B": 0, "G": 0, "K": 0}},
            {"s": -1, "a": "refresh", "d": [{"R": 1, "B": 0, "G": 0, "K": 0}, {"R": 0, "B": 0, "G": 0, "K": 0}]},
            {"s": -1, "a": "over", "r": "lastPlayer"},
        ])
        self.assertEqual(rows, [
            [rfLBR.HIST_START, -1, 0],
            [rfLBR.HISTORY_ACTION_CODES["tile"], 0, 0, (7 << 4) | (2 << 2) | 1],
            [rfLBR.HISTORY_ACTION_CODES["swap"], 0, 0, 1 | (1 << 16)],
            [rfLBR.HIST_OVER_LAST_PLAYER, -1, 0],
        ])
        decoded = lbr_history.decode_history(rows)
        self.assertNotIn("h", decoded[0])
        self.assertNotIn("n", decoded[0])
        self.assertEqual((decoded[1]["c"], decoded[1]["p"], decoded[1]["x"]), ("G", 7, "war"))
        self.assertEqual(decoded[2]["t"], {"R": 1, "B": 0, "G": 1, "K": 0})
        self.assertNotIn("d", decoded[2])
        self.assertEqual(decoded[3]["r"], "lastPlayer")
        self.assertEqual(lbr_history.over_reason(rows[3]), "lastPlayer")
        war_order = lbr_history.encode_history([{"s": 1, "a": "warOrder", "c": "K"}])
        self.assertEqual(war_order, [[rfLBR.HISTORY_ACTION_CODES["warOrder"], 1, 0, 3]])
        self.assertEqual(lbr_history.decode_entry(war_order[0])["c"], "K")
        self.assertEqual(
            lbr_history.replay_steps(war_order),
            [{"seat": 1, "action": {"type": "warOrder", "colour": "K"}}],
        )
        projected = lbr_history.encode_history(decoded)
        self.assertEqual(projected, rows)

        pass_code = rfLBR.HISTORY_ACTION_CODES["pass"]
        history = [
            [rfLBR.HIST_START, -1, 0],
            [pass_code, 0, 0],
            [pass_code, 0, 0],
            [pass_code, 1, 0],
            [pass_code, 1, 0],
            [pass_code, 0, 0],
            [pass_code, 0, 0],
            [rfLBR.HIST_OVER_LAST_PLAYER, -1, 0],
        ]
        self.assertEqual(lbr_history.derive_turns(history, 2), [1, 1, 1, 1, 1, 2, 2, 2])

    def test_replay_steps_cover_every_decision_event(self):
        codes = rfLBR.HISTORY_ACTION_CODES
        history = [
            [codes["tile"], 0, 0, (7 << 4) | (2 << 2)],
            [codes["leader"], 0, 0, (9 << 4) | (1 << 2)],
            [codes["withdraw"], 0, 0, 0],
            [codes["cat"], 0, 0, 12],
            [codes["swap"], 0, 0, 1 | (1 << 16)],
            [codes["pass"], 1, 0],
            [codes["endTurn"], 1, 0],
            [codes["treasure"], 0, 0, 5],
            [codes["warOrder"], 1, 0, 3],
            [codes["support"], 1, 0, (2 << 2) | 0],
            [codes["monument"], 0, 0, (33 << 3) | 1],
            [codes["declineMonument"], 0, 0],
        ]
        self.assertEqual(
            lbr_history.replay_steps(history),
            [
                {"seat": 0, "action": {"type": "placeTile", "colour": "G", "pos": 7}},
                {"seat": 0, "action": {"type": "placeLeader", "colour": "B", "pos": 9}},
                {"seat": 0, "action": {"type": "withdrawLeader", "colour": "R"}},
                {"seat": 0, "action": {"type": "catastrophe", "pos": 12}},
                {"seat": 0, "action": {"type": "swap", "tiles": {"R": 1, "B": 0, "G": 1, "K": 0}}},
                {"seat": 1, "action": {"type": "pass"}},
                {"seat": 1, "action": {"type": "endTurn"}},
                {"seat": 0, "action": {"type": "treasure", "keep": 5}},
                {"seat": 1, "action": {"type": "warOrder", "colour": "K"}},
                {"seat": 1, "action": {"type": "support", "count": 2}},
                {"seat": 0, "action": {"type": "monument", "build": {"at": 33, "type": "KG"}}},
                {"seat": 0, "action": {"type": "monument", "build": None}},
            ],
        )

    def test_refresh_rows_and_start_hands_are_not_stored_in_history(self):
        state = rules_engine.new_state(2, "default", False)
        seat = state["activeSeat"]
        state["players"][seat]["hand"] = {"R": 0, "B": 0, "G": 0, "K": 0}
        played = rules_engine.apply_actions(state, seat, [{"type": "pass"}, {"type": "pass"}])
        self.assertNotIn(rfLBR.HIST_REFRESH, [row[0] for row in played["history"]])
        self.assertEqual(played["history"][0], [rfLBR.HIST_START, -1, 0])
        saved = rules_engine.load(rules_engine.dump(played))
        self.assertNotIn(rfLBR.HIST_REFRESH, [row[0] for row in saved["history"]])
        self.assertNotIn("h", lbr_history.decode_entry(saved["history"][0]))
        projected = rules_engine.project(played, 0, (), False)
        self.assertNotIn(rfLBR.HIST_REFRESH, [row[0] for row in projected["history"]])
        self.assertEqual(projected["history"][0], [rfLBR.HIST_START, -1, 0])

    def test_history_event_is_appended_to_the_saved_state(self):
        from LBR.views import append_history_event

        state = rules_engine.new_state(2, "default", False)
        state["turnNumber"] = 3
        game = Game(turn=2, created="999000", gameData=rules_engine.dump(state))
        with patch("LBR.history.time.time", return_value=1000):
            append_history_event(game, {"s": 0, "a": "kick", "b": 1})
        saved = rules_engine.load(game.gameData)
        self.assertEqual(saved["history"][:-1], state["history"])
        self.assertEqual(saved["history"][-1], [rfLBR.HIST_KICK, 0, 1, 1])
        self.assertEqual(saved["v"], rules_engine.RULES_VERSION)

    def test_kick_row_without_a_kicker_seat_survives_storage(self):
        state = rules_engine.new_state(2, "default", False)
        state["history"].append(lbr_history.encode_entry({"s": 0, "a": "kick", "b": -1}, 0))
        loaded = rules_engine.load(rules_engine.dump(state))
        self.assertEqual(loaded["history"][-1], [rfLBR.HIST_KICK, 0, 0])

    @override_settings(GAMES_IN_DEV={"LBR"}, SHOW_IN_DEV_GAME_TO={"dev"})
    def test_help_and_creation_work_by_link_while_the_game_is_unreleased(self):
        User.objects.create_user(username="SHADOW", password="pw")
        User.objects.create_user(username="outsider", password="pw")
        User.objects.create_user(username="dev", password="pw")
        self.client.force_login(User.objects.get(username="outsider"))

        self.assertEqual(self.client.get(reverse("LBR:LBRhelp")).status_code, 200)
        self.assertEqual(self.client.get(reverse("createLBRpage")).status_code, 200)
        response = self.client.post(reverse("LBR:createLBRgame"), base_post(aiGame="1"))
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("indexListType", kwargs={"listType": "current"}))

        # The link works, but the game stays unlisted until release.
        self.assertNotContains(self.client.get(reverse("newGamesPage")), reverse("createLBRpage"))
        self.assertNotContains(self.client.get(reverse("lobbyHelp")), "/LBR/help/")
        self.assertNotContains(self.client.get(reverse("about")), "Land Between Rivers")
        self.assertNotContains(self.client.get(reverse("playerInfo", args=["outsider"])), 'id="LBR"')

        self.client.force_login(User.objects.get(username="dev"))
        self.assertEqual(self.client.get(reverse("LBR:LBRhelp")).status_code, 200)
        self.assertEqual(self.client.get(reverse("createLBRpage")).status_code, 200)
        self.assertContains(self.client.get(reverse("newGamesPage")), reverse("createLBRpage"))
        self.assertContains(self.client.get(reverse("lobbyHelp")), "/LBR/help/")
        self.assertContains(self.client.get(reverse("about")), "Land Between Rivers")
        self.assertContains(self.client.get(reverse("playerInfo", args=["outsider"])), 'id="LBR"')

    @override_settings(GAMES_IN_DEV={"LBR"}, SHOW_IN_DEV_GAME_TO={"dev"})
    def test_a_game_created_by_a_non_dev_is_listed_and_playable_while_unreleased(self):
        User.objects.create_user(username="SHADOW", password="pw")
        User.objects.create_user(username="outsider", password="pw")
        self.client.force_login(User.objects.get(username="outsider"))
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="2", aiGame="1"))
        game = Game.objects.get(gameCode="LBR")

        lobby = self.client.get(reverse("indexListType", kwargs={"listType": "current"}), follow=True)
        self.assertContains(lobby, f"LBRgamesRow{game.id}")

        show = self.client.get(reverse("LBR:showLBRgame", kwargs={"game_id": game.id}))
        self.assertEqual(show.status_code, 200)
        self.assertContains(show, "initData.gameData")

        # The creator can take their turn like in any other game.
        seat = game.players.get(player__username="outsider").seat_order
        state = rules_engine.load(game.gameData)
        state["activeSeat"] = seat
        state["pending"] = None
        state["actionsUsed"] = 0
        game.players.update(is_current=False)
        game.players.filter(player__username="outsider").update(is_current=True)
        game.gameData = rules_engine.dump(state)
        game.save(update_fields=["gameData"])
        response = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "move",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                "actionID": "unreleased-test",
                "actions": [{"type": "pass"}, {"type": "pass"}],
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)

    @override_settings(DEBUG=True, GAMES_IN_DEV={"LBR"}, STORAGES=TEST_STORAGES)
    def test_landing_carousel_shows_a_development_game_when_debug_is_on(self):
        self.assertContains(self.client.get(reverse("index")), "carousel_LBR.webp")

    @override_settings(DEBUG=False, GAMES_IN_DEV={"LBR"}, STORAGES=TEST_STORAGES)
    def test_landing_carousel_hides_a_development_game_when_debug_is_off(self):
        self.assertNotContains(self.client.get(reverse("index")), "carousel_LBR.webp")

    def test_practice_flag_is_only_set_for_the_owner(self):
        creator = User.objects.create_user(username="practice-owner", password="pw")
        watcher = User.objects.create_user(username="practice-watcher", password="pw")
        User.objects.create_user(username="SHADOW", password="pw")
        self.client.force_login(creator)
        self.client.post(
            reverse("LBR:createLBRgame"),
            base_post(playerNumber="2", trainingGame="1", player2="One"),
        )
        game = Game.objects.get(gameCode="LBR")

        self.client.force_login(creator)
        response = self.client.get(reverse("LBR:showLBRgame", args=[game.id]))
        self.assertContains(response, "initData.trainingGame = true;")

        self.client.force_login(watcher)
        response = self.client.get(reverse("LBR:showLBRgame", args=[game.id]))
        self.assertContains(response, "initData.trainingGame = false;")
        move = self.client.post(
            reverse("LBR:processLBRturn"),
            {
                "action": "move",
                "gameID": game.id,
                "latestUpdate": game.latestUpdate,
                "rulesVersion": rules_engine.RULES_VERSION,
                "actionID": "practice-watcher-move",
                "actions": [{"type": "pass"}],
            },
            content_type="application/json",
        )
        self.assertEqual(move.status_code, 403)

    def test_ai_icon_is_listed_in_the_option_badges_and_create_page(self):
        from Lobby.sharedFunctions.sharedRefs import SR_getLBRstartingOptionsHTML

        html = SR_getLBRstartingOptionsHTML(["map:default", "finishRound", "ai:hard"])
        self.assertIn("Standard board", html)
        self.assertIn("Full round", html)
        self.assertIn("so_lbrAI.svg", html)
        self.assertIn("lbrMapChoice", html)
        self.assertIn("so_lbrMap.svg", html)
        self.assertIn("/static/LBR/images/map.jpg", html)
        self.assertIn("/static/LBR/images/map-twin-bends.jpg", SR_getLBRstartingOptionsHTML(["map:twin-bends"]))
        self.assertIn("Hard AI", html)
        self.assertIn("lbrAiLevel hard", html)
        easy = SR_getLBRstartingOptionsHTML(["ai:easy", "aiWeaker", "aiForget"])
        self.assertIn("Easy AI, Impulsive, Forgetful", easy)
        self.assertIn("lbrAiLevel easy", easy)
        self.assertIn("lbrAiImpulsive", easy)
        self.assertIn("lbrAiForgetful", easy)
        self.assertNotIn("Training", SR_getLBRstartingOptionsHTML(["map:default", rf.SO_TRAINING_GAME]))
        User.objects.create_user(username="SHADOW", password="pw")
        User.objects.create_user(username="icon-viewer", password="pw")
        self.client.force_login(User.objects.get(username="icon-viewer"))
        page = self.client.get(reverse("createLBRpage"))
        self.assertContains(page, "so_lbrAI.svg")
        self.assertContains(page, "so_lbrMap.svg")
        self.assertContains(page, "lbrMapChoice")
        self.assertContains(page, 'id="aiPreviewLevel"')
        self.assertContains(page, "updateAiBadge()")

    def test_profile_colour_preference_saves(self):
        User.objects.create_user(username="colour-player", password="pw")
        self.client.force_login(User.objects.get(username="colour-player"))

        response = self.client.post(reverse("profileLBR"), {"lbrColour": "2"})

        self.assertRedirects(response, reverse("profileLBR"))
        profile = User.objects.get(username="colour-player").profile
        self.assertEqual(json.loads(profile.preferredLBRoptions), [2])

    def test_profile_colour_preference_reaches_the_show_page(self):
        user = User.objects.create_user(username="colour-show", password="pw")
        self.client.force_login(user)
        self.client.post(reverse("LBR:createLBRgame"), base_post(playerNumber="2", aiGame="1"))
        game = Game.objects.get(gameCode="LBR", creator=user)

        response = self.client.get(reverse("LBR:showLBRgame", args=[game.id]))
        self.assertContains(response, "initData.preferredLBRoptions = [-1];")

        self.client.post(reverse("profileLBR"), {"lbrColour": "2"})
        response = self.client.get(reverse("LBR:showLBRgame", args=[game.id]))
        self.assertContains(response, "initData.preferredLBRoptions = [2];")
