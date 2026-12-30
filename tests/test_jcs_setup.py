import json
import time
from types import SimpleNamespace
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from JCS import gameplay, rules_engine
from Lobby.models import Game, User


class JCSTurnTests(TestCase):
    def setUp(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)
        seed_patcher = patch("JCS.rules_engine.secrets", new=SimpleNamespace(randbits=lambda _: 424242424243))
        seed_patcher.start()
        self.addCleanup(seed_patcher.stop)

        self.creator = User.objects.create_user(username="creator", password="pw")
        for name in ("other", "third", "outsider"):
            User.objects.create_user(username=name, password="pw")

        self.client.force_login(self.creator)
        self.client.post(
            reverse("JCS:createJCSgame"),
            {
                "playerNumber": "3",
                "gameName": "Test Game",
                "gameDescription": "",
                "pace": "40",
                "kickoutDuration": "100",
                "scenario": "1758",
                "player2": "other",
                "player3": "third",
            },
        )
        self.game = Game.objects.get(gameCode="JCS")
        for name in ("other", "third"):
            self.client.force_login(User.objects.get(username=name))
            self.client.post(
                reverse("joinGame", kwargs={"gameType": "JCS"}),
                json.dumps({"gameID": self.game.id, "source": "ajax", "action": ""}),
                content_type="application/json",
            )
        self.game.refresh_from_db()
        self.names = list(self.game.players.order_by("seat_order").values_list("player__username", flat=True))

    def login_seat(self, seat):
        self.client.force_login(User.objects.get(username=self.names[seat]))

    def view(self):
        self.game.refresh_from_db()
        return rules_engine.run(rules_engine.load(self.game.gameData), -1)

    def log(self):
        self.game.refresh_from_db()
        return rules_engine.load(self.game.gameData)["log"]

    def submit(self, actions, **overrides):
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
        return self.client.post(reverse("JCS:processJCSturn"), data, content_type="application/json")

    def test_game_starts_with_a_private_server_deal_of_the_chosen_scenario(self):
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        state = rules_engine.load(self.game.gameData)
        self.assertEqual(state["config"]["players"], 3)
        self.assertEqual(state["config"]["scenario"], "1758")
        self.assertEqual(self.view()["view"]["config"]["version"], rules_engine.RULES_VERSION)
        self.login_seat(0)
        page = self.client.get(reverse("JCS:showJCSgame", kwargs={"game_id": self.game.id}))
        self.assertEqual(page.status_code, 200)
        self.assertNotContains(page, str(state["config"]["seed"]))

    def test_the_opening_decision_seat_is_current(self):
        actor = self.view()["actor"]
        self.assertEqual(actor, 1)  # fixed seed opens on a seat other than the creator's
        self.assertEqual(
            list(self.game.players.filter(is_current=True).values_list("seat_order", flat=True)),
            [actor],
        )

    def test_a_move_is_applied_and_the_current_player_follows_the_engine(self):
        result = self.view()
        self.login_seat(result["actor"])
        response = self.submit([result["passive"]])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(self.log()), 1)
        actor = self.view()["actor"]
        self.assertTrue(self.game.players.get(seat_order=actor).is_current)
        self.assertIn("options", json.loads(response.json()["gameData"]))

    def test_opening_blackmail_hands_off_to_the_chairmans_family_action(self):
        result = self.view()
        chairman = result["view"]["offices"][0]["holder"]
        for _ in range(6):
            if result["view"]["decision"]["kind"] != "blackmailWindow":
                break
            self.login_seat(result["actor"])
            self.assertEqual(self.submit(["done"]).status_code, 200)
            result = self.view()
            self.assertEqual(
                list(self.game.players.filter(is_current=True).values_list("seat_order", flat=True)),
                [result["actor"]],
            )
        self.assertEqual(result["view"]["decision"]["kind"], "familyPick")
        self.assertEqual(result["actor"], chairman)

    def test_preview_at_a_handoff_shows_the_view_and_waits_for_end_turn(self):
        for _ in range(60):
            result = self.view()
            self.login_seat(result["actor"])
            saved = len(self.log())
            preview = self.submit([result["passive"]], action="preview").json()
            if preview.get("handoff"):
                self.assertIn("options", json.loads(preview["gameData"]))
                self.assertEqual(len(self.log()), saved)  # a preview saves nothing
                return
            self.assertEqual(self.submit([result["passive"]]).status_code, 200)
        self.fail("no handoff in 60 moves")

    def test_wrong_seat_and_stale_moves_are_rejected_without_change(self):
        result = self.view()
        self.login_seat((result["actor"] + 1) % 3)
        self.assertEqual(self.submit([result["passive"]]).status_code, 400)
        self.login_seat(result["actor"])
        self.assertEqual(self.submit([result["passive"]], latestUpdate="1").json(), {"syncError": True})
        self.assertEqual(self.log(), [])

    def test_a_seat_off_turn_may_make_a_binding_transfer(self):
        giver = (self.view()["actor"] + 1) % 3
        receiver = (giver + 1) % 3
        self.login_seat(giver)
        response = self.submit([{"giveCash": {"from": giver, "to": receiver, "amount": 1}}])
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.log()[0][0], giver)
        # nobody else may give away the giver's money
        self.login_seat(receiver)
        self.assertEqual(self.submit([{"giveCash": {"from": giver, "to": receiver, "amount": 1}}]).status_code, 400)

    def test_spectator_sees_no_options_or_transfers(self):
        self.client.force_login(User.objects.get(username="outsider"))
        response = self.client.post(
            reverse("JCS:JCSdata", kwargs={"dataType": 1}), {"gameID": self.game.id}, content_type="application/json"
        )
        view = json.loads(response.json()["gameData"])
        self.assertEqual((view["options"], view["transfers"]), ([], []))
        self.assertEqual(view["config"]["seed"], 0)

    def test_a_departed_seat_plays_passively_until_another_seat_decides(self):
        departed = self.view()["actor"]
        state, result = gameplay.play_departed(rules_engine.load(self.game.gameData), {departed})
        self.assertNotEqual(result["actor"], departed)
        self.assertTrue(all(seat == departed for seat, _ in state["log"]))

    def test_replay_returns_one_view_per_step(self):
        result = self.view()
        self.login_seat(result["actor"])
        self.submit([result["passive"]])
        response = self.client.post(
            reverse("JCS:JCSreplayData"), {"gameID": self.game.id}, content_type="application/json"
        )
        data = response.json()
        self.assertEqual(len(data["views"]), data["last"] + 1)
        self.assertEqual(data["views"][0]["lastRolls"], [])
        self.assertEqual(data["views"][0]["log"], [])

    def test_poll_and_position_include_flexi_and_kickout_vote_fields(self):
        self.login_seat(0)
        for data_type in (1, 3):
            response = self.client.post(
                reverse("JCS:JCSdata", kwargs={"dataType": data_type}),
                {"gameID": self.game.id, "latestUpdate": self.game.latestUpdate},
                content_type="application/json",
            )
            data = response.json()
            self.assertIn("KickoutFlexiDataArray", data)
            self.assertIn("kickoutVotesData", data)
            self.assertIn("kickoutVoteThreshold", data)

    def test_help_page_is_public(self):
        response = self.client.get(reverse("JCS:JCShelp"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "John Company")
        self.assertContains(response, "Crown Handbook")

    def test_spoiler_free_replay_stops_at_the_requested_step(self):
        result = self.view()
        self.login_seat(result["actor"])
        self.submit([result["passive"]])
        page = self.client.get(
            reverse("JCS:showJCSreplayStep", kwargs={"game_id": self.game.id, "replayStep": 2})
        )
        self.assertEqual(page.status_code, 200)
        self.assertContains(page, "initData.replayStep = 2;")
        data = self.client.post(
            reverse("JCS:JCSreplayData"), {"gameID": self.game.id, "maxStep": 0}, content_type="application/json"
        ).json()
        self.assertEqual((data["last"], len(data["views"]), len(data["rows"])), (0, 1, 1))

    def test_rematch_create_page_prefills_valid_starting_options(self):
        User.objects.get_or_create(username="SHADOW")
        response = self.client.get(reverse("createJCSpage", kwargs={"gameID": self.game.id}))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'setupData.startingOptions = ["1758"];')


    def request_transfer(self, operation, **data):
        return self.submit([], action="transferRequest", operation=operation, **data)

    def test_requests_persist_privately_without_advancing_the_turn(self):
        self.login_seat(0)
        option = {"giveCash": {"from": 1, "to": 0, "amount": 2}}
        version = self.game.latestUpdate
        current = list(self.game.players.filter(is_current=True).values_list("seat_order", flat=True))
        response = self.request_transfer("ask", option=option)
        self.assertEqual(response.status_code, 200, response.content)
        entry = response.json()["transferRequests"][0]
        self.assertEqual(self.request_transfer("ask", option=option).json()["transferRequests"], [entry])
        self.assertEqual(self.log(), [])
        self.assertEqual(self.game.latestUpdate, version)
        self.assertEqual(list(self.game.players.filter(is_current=True).values_list("seat_order", flat=True)), current)
        self.login_seat(1)
        polled = self.client.post(reverse("JCS:JCSdata", kwargs={"dataType": 3}),
                                 {"gameID": self.game.id, "latestUpdate": version}, content_type="application/json").json()
        self.assertTrue(polled["latest"])
        self.assertEqual(polled["transferRequests"], [entry])
        self.login_seat(2)
        self.assertEqual(self.request_transfer("cancel", requestID=entry["id"]).status_code, 403)
        self.assertEqual(gameplay.transfer_requests(self.game, 2), [])
        self.assertEqual(gameplay.transfer_requests(self.game, -1), [])
        self.login_seat(1)
        accepted = self.request_transfer("accept", requestID=entry["id"])
        self.assertEqual(accepted.status_code, 200, accepted.content)
        self.assertEqual(accepted.json()["transferRequests"], [])
        self.assertEqual(self.log(), [[1, option]])
        self.assertEqual(self.request_transfer("accept", requestID=entry["id"]).status_code, 200)
        self.assertEqual(len(self.log()), 1)

    def test_request_sender_cancels_and_only_giver_can_decline(self):
        self.login_seat(0)
        option = {"giveCash": {"from": 1, "to": 0, "amount": 1}}
        entry = self.request_transfer("ask", option=option).json()["transferRequests"][0]
        self.assertEqual(self.request_transfer("accept", requestID=entry["id"]).status_code, 403)
        self.assertEqual(self.request_transfer("cancel", requestID=entry["id"]).json()["transferRequests"], [])
        entry = self.request_transfer("ask", option=option).json()["transferRequests"][0]
        self.login_seat(1)
        self.assertEqual(self.request_transfer("decline", requestID=entry["id"]).json()["transferRequests"], [])
        self.assertEqual(self.log(), [])

    def test_practice_request_can_be_accepted_after_hotseat_handoff(self):
        options = json.loads(self.game.startingOptions)
        self.game.startingOptions = json.dumps([*options, 102])
        self.game.save(update_fields=["startingOptions"])
        self.client.force_login(self.creator)
        initial = self.view()["actor"]
        state = rules_engine.load(self.game.gameData)
        actions = []
        while len(actions) < 60:
            result = rules_engine.run(state, -1)
            if result["actor"] != initial:
                break
            actions.append(result["passive"])
            state["log"].append([initial, result["passive"]])
        self.assertNotEqual(result["actor"], initial)
        giver = result["actor"]
        option = {"giveCash": {"from": giver, "to": initial, "amount": 1}}
        entry = self.request_transfer("ask", option=option).json()["transferRequests"][0]
        for action in actions:
            self.assertEqual(self.submit([action]).status_code, 200)
        response = self.request_transfer("accept", requestID=entry["id"])
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.log()[-1], [giver, option])
        self.assertEqual(response.json()["transferRequests"], [])

    def test_request_acceptance_rechecks_resources_after_play_continues(self):
        self.login_seat(0)
        state = rules_engine.load(self.game.gameData)
        amounts = [option["giveCash"]["amount"] for option in rules_engine.run(state, 0)["view"]["requestOptions"]
                   if "giveCash" in option and option["giveCash"]["from"] == 1]
        amount = max(amounts)
        entry = self.request_transfer("ask", option={"giveCash": {"from": 1, "to": 0, "amount": amount}}).json()["transferRequests"][0]
        self.login_seat(1)
        self.assertEqual(self.submit([{"giveCash": {"from": 1, "to": 2, "amount": amount}}]).status_code, 200)
        rejected = self.request_transfer("accept", requestID=entry["id"])
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("no longer", rejected.json()["error"])
        self.assertEqual(len(self.log()), 1)
        self.assertEqual(self.request_transfer("decline", requestID=entry["id"]).json()["transferRequests"], [])

    def test_requests_reject_stale_hidden_and_invalid_resources(self):
        self.login_seat(0)
        option = {"giveCash": {"from": 1, "to": 0, "amount": 1}}
        self.assertEqual(self.request_transfer("ask", option=option, latestUpdate="1").json(), {"syncError": True})
        for invalid in ({"giveBlackmail": {"from": 1, "to": 0, "card": 0}},
                        {"giveCash": {"from": 1, "to": 2, "amount": 1}},
                        {"giveCash": {"from": 1, "to": 0, "amount": 100000}},
                        {"giveCash": {"from": 1, "to": 0, "amount": True}}):
            self.assertEqual(self.request_transfer("ask", option=invalid).status_code, 400)
        self.assertEqual(self.log(), [])


class JCSLegacySkipTests(TestCase):
    def test_old_save_switches_to_the_fixed_order_after_its_saved_log(self):
        old = {
            "config": {"players": 3, "scenario": "1710", "seed": 1},
            "timeline": [[0, "done", 1], [1, "done", 2], {"kind": "rewind", "to": 1}],
        }
        state = rules_engine.load(old)
        # The history also replays the rewound move, so the switch comes after it.
        self.assertEqual(state["config"]["legacySkipBefore"], 2)
        self.assertEqual(state["log"], [[0, "done"]])
        # A later rewind leaves the switch where it is.
        state["config"]["legacySkipBefore"] = 3
        self.assertEqual(rules_engine.load(state)["config"]["legacySkipBefore"], 3)
        # New games use the fixed order from the start and need no switch.
        self.assertNotIn("legacySkipBefore", rules_engine.load(rules_engine.new_state(3, "1710"))["config"])


class JCSFinalScoreTests(TestCase):
    def test_finished_view_itemises_the_final_scoring(self):
        import random

        state = rules_engine.new_state(3, "1758")
        while not (result := rules_engine.run(state, -1))["over"]:
            seat = result["actor"]
            options = rules_engine.run(state, seat)["view"]["options"]
            state["log"].append([seat, random.choice(options)])
        view = result["view"]
        self.assertIn(view["ending"], ("failed", "survived"))
        self.assertEqual(sorted(s for s, kind, _ in view["score_log"] if kind == "play"), [0, 1, 2])
        self.assertTrue({kind for _, kind, _ in view["score_log"]} <= {
            "play", "firms", "prison", "power", "shares", "workshops", "failure"})


class JCSCrownSetupTests(TestCase):
    def test_two_player_game_adds_the_crown_with_the_chosen_difficulty(self):
        state = rules_engine.new_state(2, "1710", "hard")
        view = rules_engine.run(state, 0)["view"]
        self.assertEqual(state["config"]["difficulty"], "hard")
        self.assertEqual(len(view["players"]), 3)
        self.assertEqual(view["crown"], 2)
        self.assertEqual(view["cubes"], [2, 2, 8])


class JCSPracticeTests(TestCase):
    def setUp(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.creator = User.objects.create_user(username="practicecreator", password="pw")
        for name in ("SHADOW", "SHADOW_2"):
            User.objects.create_user(username=name, password="pw")
        self.client.force_login(self.creator)
        response = self.client.post(
            reverse("JCS:createJCSgame"),
            {
                "playerNumber": "3",
                "gameName": "Practice Game",
                "gameDescription": "",
                "pace": "40",
                "kickoutDuration": "100",
                "scenario": "1710",
                "trainingGame": "on",
                "player2": "Alice",
                "player3": "Bob",
            },
        )
        self.assertEqual(response.status_code, 302)
        self.game = Game.objects.get(gameCode="JCS", gameName="Practice Game")
        self.creator_gp = self.game.players.get(player=self.creator)

    def test_practice_aliases_live_in_hidden_data_not_notes(self):
        self.assertEqual(self.creator_gp.notes, "")
        self.assertEqual(
            self.creator_gp.hiddenData,
            {"practiceDisplayNames": {"SHADOW": "Alice", "SHADOW_2": "Bob"}},
        )
        self.assertEqual(gameplay.practice_display_names(self.game), {"SHADOW": "Alice", "SHADOW_2": "Bob"})
        page = self.client.get(reverse("JCS:showJCSgame", kwargs={"game_id": self.game.id}))
        self.assertEqual(page.status_code, 200)
        self.assertContains(page, '"Alice"')
        self.assertContains(page, '"Bob"')
        self.assertNotContains(page, '["SHADOW","SHADOW_2"]')

    def test_legacy_aliases_in_notes_are_migrated_out(self):
        self.creator_gp.hiddenData = None
        self.creator_gp.notes = '["Alice","Bob"]'
        self.creator_gp.save(update_fields=["hiddenData", "notes"])
        self.assertEqual(gameplay.practice_display_names(self.game), {"SHADOW": "Alice", "SHADOW_2": "Bob"})
        self.creator_gp.refresh_from_db()
        self.assertEqual(self.creator_gp.notes, "")
        self.assertEqual(self.creator_gp.hiddenData["practiceDisplayNames"], {"SHADOW": "Alice", "SHADOW_2": "Bob"})

    def test_practice_game_can_rewind_after_a_handoff(self):
        state = rules_engine.load(self.game.gameData)
        first_actor = rules_engine.run(state, -1)["actor"]
        for _ in range(100):
            result = rules_engine.run(state, -1)
            if result["over"] or result["actor"] != first_actor:
                break
            state["log"].append([result["actor"], result["passive"]])
        self.assertNotEqual(rules_engine.run(state, -1)["actor"], first_actor)
        self.game.gameData = rules_engine.dump(state)
        self.game.rewindData = json.dumps([[json.dumps({"to": 0})]])
        self.game.save(update_fields=["gameData", "rewindData"])
        response = self.client.post(
            reverse("JCS:processJCSturn"),
            {
                "action": "loadRewind",
                "gameID": self.game.id,
                "latestUpdate": self.game.latestUpdate,
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertNotIn("errorMessage", response.json())
        self.game.refresh_from_db()
        self.assertEqual(len(rules_engine.load(self.game.gameData)["log"]), 0)

    def test_finished_practice_game_loads_and_replays_without_crashing(self):
        state = rules_engine.load(self.game.gameData)
        options = rules_engine.run(state, -1)["view"]["options"]
        # finish the small practice game quickly by following the passive line
        for _ in range(500):
            result = rules_engine.run(state, -1)
            if result["over"]:
                break
            seat = result["actor"]
            legal = rules_engine.run(state, seat)["view"]["options"]
            state["log"].append([seat, "done" if "done" in legal else legal[0]])
        self.assertTrue(rules_engine.run(state, -1)["over"])
        self.game.gameData = rules_engine.dump(state)
        self.game.gameStatus = "FINISHED"
        self.game.phase = 1
        self.game.save(update_fields=["gameData", "gameStatus", "phase"])
        page = self.client.get(reverse("JCS:showJCSgame", kwargs={"game_id": self.game.id}))
        self.assertEqual(page.status_code, 200)
        self.assertContains(page, "initData.pov = -2;")
        replay = self.client.get(
            reverse("JCS:showJCSreplayStep", kwargs={"game_id": self.game.id, "replayStep": 1})
        )
        self.assertEqual(replay.status_code, 200)
        self.assertContains(replay, "initData.pov = -2;")


class JCSSoloSetupTests(TestCase):
    def setUp(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)
        seed_patcher = patch("JCS.rules_engine.secrets", new=SimpleNamespace(randbits=lambda _: 424242424243))
        seed_patcher.start()
        self.addCleanup(seed_patcher.stop)
        self.creator = User.objects.create_user(username="solocreator", password="pw")
        self.client.force_login(self.creator)

    def create_solo(self, **overrides):
        data = {
            "playerNumber": "1",
            "gameName": "Solo Game",
            "gameDescription": "",
            "pace": "40",
            "kickoutDuration": "100",
            "scenario": "1710",
            "difficulty": "normal",
        }
        data.update(overrides)
        response = self.client.post(reverse("JCS:createJCSgame"), data)
        self.assertEqual(response.status_code, 302)
        return Game.objects.get(gameCode="JCS", gameName=data["gameName"])

    def test_solo_game_starts_immediately_with_the_crown(self):
        game = self.create_solo(difficulty="hard")
        self.assertEqual((game.gameStatus, game.maxPlayers), ("ACTIVE", 1))
        self.assertEqual(list(game.players.values_list("player__username", "seat_order")), [(self.creator.username, 0)])
        options = json.loads(game.startingOptions)
        self.assertIn("1710", options)
        self.assertIn("hard", options)
        state = rules_engine.load(game.gameData)
        self.assertEqual(state["config"]["players"], 1)
        self.assertEqual(state["config"]["difficulty"], "hard")
        self.assertFalse(state["config"]["setupDraft"])
        self.assertEqual(state["config"]["version"], rules_engine.RULES_VERSION)
        result = rules_engine.run(state, -1)
        view = result["view"]
        self.assertEqual(len(view["players"]), 2)
        self.assertEqual(view["crown"], 1)
        self.assertEqual(view["cubes"], [2, 10])
        self.assertEqual(view["button"], 0)
        self.assertEqual(result["actor"], 0)
        self.assertTrue(game.players.get(seat_order=0).is_current)
        self.assertEqual(game.presenter().getArrayOfIsCurrentPlayers(), [self.creator.username])
        page = self.client.get(reverse("JCS:showJCSgame", kwargs={"game_id": game.id}))
        self.assertEqual(page.status_code, 200)

    def test_solo_setup_draft_option_runs_the_card_draft(self):
        game = self.create_solo(gameName="Solo Draft", setupDraft="on")
        state = rules_engine.load(game.gameData)
        self.assertTrue(state["config"]["setupDraft"])
        result = rules_engine.run(state, 0)
        self.assertEqual(result["actor"], 0)
        self.assertEqual(result["view"]["decision"]["kind"], "setupDraft")
        self.assertEqual(len(result["view"]["draft"]["drawn"]), 3)
        self.assertEqual(len(result["view"]["options"]), 3)

    def test_solo_resignation_awards_the_crown_in_saved_views_and_replay(self):
        game = self.create_solo()
        response = self.client.post(reverse("JCS:processJCSturn"), {
            "action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate,
        }, content_type="application/json")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["finishedGame"])
        self.assertEqual(json.loads(response.json()["gameData"])["winner"], 1)

        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        event = rules_engine.timeline(rules_engine.load(game.gameData))[-1]
        self.assertEqual((event["kind"], event["finished"], event["winner"]), ("resign", True, 1))
        self.assertEqual(gameplay.history(game, self.creator)["view"]["winner"], 1)
        self.assertEqual(gameplay.replay_data(game, self.creator)["views"][-1]["winner"], 1)
        self.assertTrue(game.players.get().is_missing)
        self.assertFalse(game.players.filter(is_current=True).exists())
        self.assertEqual(game.presenter().getArrayOfIsCurrentPlayers(), [])
        self.assertFalse(game.players.filter(winner=True).exists())

    def test_two_player_resignation_still_awards_the_remaining_human(self):
        other = User.objects.create_user(username="soloother", password="pw")
        game = self.create_solo(playerNumber="2", player2=other.username)
        self.client.force_login(other)
        self.client.post(reverse("joinGame", kwargs={"gameType": "JCS"}), {
            "gameID": game.id, "source": "ajax", "action": "",
        }, content_type="application/json")
        game.refresh_from_db()
        actor = rules_engine.run(rules_engine.load(game.gameData), -1)["actor"]
        self.client.force_login(game.players.get(seat_order=actor).player)
        response = self.client.post(reverse("JCS:processJCSturn"), {
            "action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate,
        }, content_type="application/json")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.json()["gameData"])["winner"], 1 - actor)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertEqual(game.players.get(winner=True).seat_order, 1 - actor)
        self.assertFalse(game.players.filter(is_current=True).exists())

        state = rules_engine.load(game.gameData)
        state["timeline"][-1].pop("winner")
        game.gameData = rules_engine.dump(state)
        self.assertEqual(json.loads(gameplay.projection(game, actor))["winner"], 1 - actor)

    def test_setup_draft_option_is_read_for_multiplayer_games(self):
        self.client.post(
            reverse("JCS:createJCSgame"),
            {
                "playerNumber": "3",
                "gameName": "Draft Table",
                "gameDescription": "",
                "pace": "40",
                "kickoutDuration": "100",
                "scenario": "1710",
                "setupDraft": "true",
            },
        )
        game = Game.objects.get(gameCode="JCS", gameName="Draft Table")
        state = gameplay.ensure_state(game)
        self.assertTrue(state["config"]["setupDraft"])
        self.assertEqual(state["config"]["players"], 3)

    def test_presenter_maps_crown_seat_and_names_for_solo(self):
        game = self.create_solo()
        presenter = game.presenter()
        self.assertEqual(presenter._crown_seat(), 1)
        self.assertEqual(presenter.namesForSeats([1]), [self.creator.username])

    def test_presenter_endgame_places_solo_player_second_when_crown_wins(self):
        from types import SimpleNamespace
        from django_q.tasks import async_task

        game = self.create_solo()
        presenter = game.presenter()
        request = SimpleNamespace(user=self.creator)
        with self.captureOnCommitCallbacks(execute=True):
            presenter.endGame(request, [], [0], game.id, winnerSeats=[1])
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        end_calls = [
            call for call in async_task.call_args_list
            if call.args and call.args[0] == "Lobby.sharedFunctions.sharedNotifications.SN_M_sendEndGameNotificationAnyGame"
        ]
        self.assertTrue(end_calls)
        positions = end_calls[0].args[2]
        self.assertEqual(positions, [[self.creator.username, "2nd", 0]])
