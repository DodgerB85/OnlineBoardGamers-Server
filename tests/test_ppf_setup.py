import json
import random
import time
from pathlib import Path
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, User
from PPF import gameplay, rules_engine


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


def cheapest_buy(view, mode=None):
    """The cheapest purchase (leftmost column) that does not topple the regime."""
    cards = [(action, view["market"][action["purchase"]["row"]][action["purchase"]["col"]]["card"])
             for action in view["options"] if isinstance(action, dict) and "purchase" in action]
    buys = [action for action, card in cards if not card["topple"] and mode in (None, card.get("mode"))]
    return min(buys, key=lambda action: action["purchase"]["col"])


class PPFTurnTests(TestCase):
    def setUp(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)

        self.creator = User.objects.create_user(username="creator", password="pw")
        self.other = User.objects.create_user(username="other", password="pw")
        User.objects.create_user(username="outsider", password="pw")

        self.client.force_login(self.creator)
        self.client.post(reverse("PPF:createPPFgame"), base_post(player2="other", badal="1"))
        self.game = Game.objects.get(gameCode="PPF")
        self.client.force_login(self.other)
        self.client.post(
            reverse("joinGame", kwargs={"gameType": "PPF"}),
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
        return self.client.post(reverse("PPF:processPPFturn"), data, content_type="application/json")

    def test_game_starts_with_a_private_server_deal(self):
        self.assertEqual(self.game.gameStatus, "ACTIVE")
        state = rules_engine.load(self.game.gameData)
        self.assertEqual(state["config"]["players"], 2)
        self.assertTrue(state["config"]["badal"])
        self.login_seat(0)
        page = self.client.get(reverse("PPF:showPPFgame", kwargs={"game_id": self.game.id}))
        self.assertEqual(page.status_code, 200)
        self.assertNotContains(page, "seed")

    def test_map_and_unit_preferences_are_validated_and_loaded_for_the_viewer(self):
        game_url = reverse("PPF:showPPFgame", kwargs={"game_id": self.game.id})
        self.client.force_login(self.creator)
        self.assertContains(self.client.get(reverse("profilePPF")), 'name="ppfUnitArt"')
        self.assertEqual(self.client.post(reverse("profilePPF"), {"ppfMapLayout": 1, "ppfUnitArt": 2}).status_code, 302)
        self.assertEqual(self.client.get(game_url).context["preferredPPFoptions"], [1, 2])

        self.client.post(reverse("profilePPF"), {"ppfMapLayout": 7, "ppfUnitArt": 0})
        self.assertEqual(self.client.get(game_url).context["preferredPPFoptions"], [1, 2])

        self.client.force_login(self.other)
        self.assertEqual(self.client.get(game_url).context["preferredPPFoptions"], [0, 0])

    def test_a_move_is_applied_and_hands_the_decision_over(self):
        result = self.view()
        actor = result["actor"]
        self.login_seat(actor)
        response = self.submit([result["passive"]])
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(len(rules_engine.load(self.game.gameData)["log"]), 1)
        next_actor = self.view()["actor"]
        self.assertTrue(self.game.players.get(seat_order=next_actor).is_current)
        view = json.loads(response.json()["gameData"])
        self.assertIn("options", view)

    def test_stale_moves_are_rejected_without_change(self):
        result = self.view()
        self.login_seat(result["actor"])
        self.assertEqual(self.submit([result["passive"]], latestUpdate="1").json(), {"syncError": True})
        self.assertEqual(rules_engine.load(self.game.gameData)["log"], [])

    def test_both_seats_choose_loyalty_in_any_order_and_are_current(self):
        self.assertTrue(all(gp.is_current for gp in self.game.players.all()))
        seat1_choice = next(choice for seat, choice in self.view()["actors"] if seat == 1)
        self.login_seat(1)
        self.assertEqual(self.submit([seat1_choice]).status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual([gp.seat_order for gp in self.game.players.all() if gp.is_current], [0])
        self.assertEqual(self.submit([seat1_choice]).status_code, 400)
        self.login_seat(0)
        self.assertEqual(self.submit([self.view()["passive"]]).status_code, 200)
        self.assertEqual(self.view()["view"]["decision"]["kind"], "turn")

    def test_wrong_seat_is_rejected_after_setup(self):
        actor = self.finish_setup()
        self.login_seat(1 - actor)
        self.assertEqual(self.submit([self.view()["passive"]]).status_code, 400)

    def test_spectator_sees_no_options(self):
        self.client.force_login(User.objects.get(username="outsider"))
        response = self.client.post(
            reverse("PPF:PPFdata", kwargs={"dataType": 1}), {"gameID": self.game.id}, content_type="application/json"
        )
        view = json.loads(response.json()["gameData"])
        self.assertEqual(view["options"], [])

    def test_a_departed_seat_plays_passively_until_another_seat_decides(self):
        departed = self.view()["actor"]
        state, result = gameplay.play_departed(rules_engine.load(self.game.gameData), {departed})
        self.assertNotEqual(result["actor"], departed)
        self.assertTrue(all(seat == departed for seat, _ in state["log"]))


    def data(self, kind=1, **overrides):
        return self.client.post(
            reverse("PPF:PPFdata", kwargs={"dataType": kind}),
            {"gameID": self.game.id, **overrides},
            content_type="application/json",
        )

    def replay(self, step, **query):
        return self.client.get(
            reverse("PPF:showPPFreplayStep", kwargs={"game_id": self.game.id, "replayStep": step}),
            query,
        )

    def finish_turn(self, seat, actions, keep_hand=False):
        """`actions` plus legal choices until the turn passes on (a turn takes two actions)."""
        state = rules_engine.load(Game.objects.get(pk=self.game.pk).gameData)
        actions = list(actions)
        while True:
            replayed = {**state, "log": [*state["log"], *([seat, action] for action in actions)]}
            if rules_engine.run(replayed, -1)["actor"] != seat:
                return actions
            options = [o for o in rules_engine.run(replayed, seat)["view"]["options"] if o != "done"]
            if keep_hand:
                options = [o for o in options if not (isinstance(o, dict) and {"play", "discard"} & o.keys())]
            plays = [o for o in options if isinstance(o, dict) and "play" in o]
            actions.append((plays or options)[0])

    def view_for(self, seat):
        return rules_engine.run(rules_engine.load(Game.objects.get(pk=self.game.pk).gameData), seat)["view"]

    def finish_setup(self):
        for seat in range(2):
            self.login_seat(seat)
            self.assertEqual(self.submit([self.view()["passive"]]).status_code, 200)
        actor = self.view()["actor"]
        self.login_seat(actor)
        return actor

    def test_setup_loyalty_is_private_in_poll_show_history_and_replay(self):
        initial_version = self.game.latestUpdate
        self.login_seat(0)
        choice = self.view()["passive"]
        self.assertEqual(self.submit([choice]).status_code, 200)
        self.assertEqual(json.loads(self.data().json()["gameData"])["players"][0]["loyalty"], choice["loyalty"])
        opening = self.replay(1)
        self.assertEqual(opening.context["replayStep"], 1)
        self.assertEqual(len(opening.context["history"]), 1)
        self.assertEqual(opening.context["history"][0]["step"], 0)
        self.assertIsNone(json.loads(opening.context["gameData"])["players"][0]["loyalty"])

        for username in [self.names[1], "outsider"]:
            self.client.force_login(User.objects.get(username=username))
            for response in [
                self.data(), self.data(3, latestUpdate=initial_version),
                self.client.get(reverse("PPF:showPPFgame", args=[self.game.id])),
                self.replay(2),
            ]:
                self.assertEqual(response.status_code, 200)
                view = json.loads(response.json()["gameData"] if response.headers["Content-Type"] == "application/json"
                                  else response.context["gameData"])
                self.assertIsNone(view["players"][0]["loyalty"])
                self.assertEqual(view["players"][0]["influence"], [0, 0, 0])
                self.assertEqual(view["favor"], [None, None, None])
            history = self.data(4).json()["history"]
            self.assertIsNone(history[1]["choice"])
        self.client.logout()
        guest_poll = self.data(3, latestUpdate=initial_version).json()
        self.assertNotIn("chatData", guest_poll)
        self.assertIsNone(json.loads(guest_poll["gameData"])["players"][0]["loyalty"])
        self.assertIsNone(json.loads(self.replay(2).context["gameData"])["players"][0]["loyalty"])
        self.login_seat(1)
        self.assertEqual(self.submit([self.view()["passive"]]).status_code, 200)
        self.assertEqual(json.loads(self.replay(3).context["gameData"])["players"][0]["loyalty"], choice["loyalty"])
        self.assertIsNone(json.loads(self.replay(2).context["gameData"])["players"][0]["loyalty"])

    def test_preview_batches_one_hotseat_actor_and_does_not_save_or_reveal_a_draw(self):
        self.game.startingOptions = json.dumps([102])
        self.game.save(update_fields=["startingOptions"])
        self.client.force_login(self.creator)
        state = rules_engine.load(self.game.gameData)
        first = self.view()["passive"]
        second = rules_engine.run({**state, "log": [[0, first]]}, -1)["passive"]
        self.assertEqual(self.submit([first], action="preview").json(), {"commitRequired": True})
        self.assertEqual(self.submit([first, second]).status_code, 400)
        self.assertEqual(self.view()["view"]["decision"]["kind"], "setupLoyalty")
        self.assertEqual(self.submit([first]).status_code, 200)
        self.assertEqual(self.submit([second]).status_code, 200)

        initial = self.view()
        actor = initial["actor"]
        state = rules_engine.load(self.game.gameData)
        options = rules_engine.run(state, actor)["view"]["options"]
        buy = cheapest_buy({**initial["view"], "options": options})
        preview = self.submit([buy], action="preview").json()
        self.assertEqual(len(json.loads(preview["gameData"])["players"][actor]["hand"]), 1)
        self.assertEqual(self.game.gameData, Game.objects.get(pk=self.game.pk).gameData)
        turn = self.finish_turn(actor, [buy])
        self.assertTrue(self.submit([buy, "done"], action="preview").json()["commitRequired"])  # passing early is allowed (Q1)
        held = self.submit(turn, action="preview").json()
        self.assertTrue(held["commitRequired"])
        # The turn's last action shows; the cards its end draws do not.
        self.assertEqual(json.loads(held["gameData"])["deck"], initial["deck"])
        self.assertEqual(self.submit([*turn, "done"]).status_code, 400)
        modified_buy = {"purchase": {**buy["purchase"], "extra": 1}}
        self.assertEqual(self.submit([modified_buy], action="preview").status_code, 400)

        self.game.refresh_from_db()
        version = self.game.latestUpdate
        response = self.submit(turn, actionID="same-move")
        self.assertEqual(response.status_code, 200)
        next_view = json.loads(response.json()["gameData"])
        self.assertLess(next_view["deck"], initial["deck"])
        self.assertEqual(self.submit(turn, actionID="same-move", latestUpdate=version).json(), response.json())
        self.assertEqual(self.submit([buy], latestUpdate=version).json(), {"syncError": True})
        self.assertEqual(len(self.data(4).json()["history"]), 3 + len(turn))

    def test_private_hand_sale_handoff_and_replay_are_viewer_scoped(self):
        seller = self.finish_setup()
        buyer = 1 - seller
        # A hand holds one card plus the seat's intelligence ranks: the seller
        # plays an intelligence card first, so a later turn can keep two.
        for seat, mode in ((seller, "intelligence"), (buyer, None)):
            self.login_seat(seat)
            self.assertEqual(self.submit(self.finish_turn(seat, [cheapest_buy(self.view_for(seat), mode)])).status_code, 200)
        self.login_seat(seller)
        view = self.view_for(seller)
        buy = cheapest_buy(view)
        card = view["market"][buy["purchase"]["row"]][buy["purchase"]["col"]]["card"]["id"]
        self.assertEqual(self.submit(self.finish_turn(seller, [buy], keep_hand=True)).status_code, 200)
        sale = len(rules_engine.load(Game.objects.get(pk=self.game.pk).gameData)["log"])
        self.login_seat(buyer)
        self.assertTrue(self.submit([{"purchasePlayer": seller}], action="preview").json()["commitRequired"])
        self.assertEqual(self.submit([{"purchasePlayer": seller}, {"card": card}]).status_code, 400)
        self.assertEqual(self.submit([{"purchasePlayer": seller}]).status_code, 200)
        self.login_seat(seller)
        self.assertEqual(self.submit([{"card": card}]).status_code, 200)
        self.login_seat(buyer)
        self.assertIsNone(json.loads(self.data().json()["gameData"])["context"])
        self.assertIsNone(json.loads(self.replay(sale + 3).context["gameData"])["context"])
        self.assertEqual(self.submit([{"amount": 0}]).status_code, 400)
        self.login_seat(seller)
        price = [{"amount": 0}]
        self.assertEqual(self.submit(price, action="preview").json(), {"commitRequired": True})
        self.assertEqual(self.submit(price).status_code, 200)
        for username, knows_offer in [(self.names[seller], True), (self.names[buyer], True), ("outsider", False)]:
            self.client.force_login(User.objects.get(username=username))
            for response in [self.data(3, latestUpdate="0"), self.replay(sale + 4)]:
                view = json.loads(response.json()["gameData"] if response.headers["Content-Type"] == "application/json"
                                  else response.context["gameData"])
                self.assertEqual(view["context"]["card"] if view["context"] else None, card if knows_offer else None)
                self.assertEqual(isinstance(view["players"][seller]["hand"], list), username == self.names[seller])
                if knows_offer:
                    self.assertEqual(view["context"]["offeredCard"]["id"], card)
            self.assertIsNone(self.data(4).json()["history"][-1]["choice"])
            self.assertIsNone(self.data(4).json()["history"][-1]["card"])
        self.assertEqual(self.replay(3).context["history"][-1]["step"], 2)
        self.login_seat(buyer)
        self.assertEqual(self.submit(["yes"]).status_code, 200)
        view = rules_engine.run(rules_engine.load(Game.objects.get(pk=self.game.pk).gameData), buyer)["view"]
        self.assertEqual(view["players"][buyer]["hand"][0]["id"], card)
        self.assertEqual(view["players"][seller]["hand"], 1)  # the second card bought that turn

    def test_confidence_failure_hands_off_private_discard_and_resumes_buyer(self):
        # A legal expansion timeline: seat 1 holds two cards; seat 0 can buy
        # Confidence Failure, which makes the other seat discard exactly one.
        state = json.loads((Path(__file__).parent / "fixtures" / "ppf_confidence_failure.json").read_text())
        self.game.gameData = rules_engine.dump(state)
        self.game.startingOptions = json.dumps(["nationBuilding", "badal", "khyberKnives"])
        self.game.save(update_fields=["gameData", "startingOptions"])
        self.login_seat(0)
        event = [{"purchase": {"row": 0, "col": 1}}, "yes"]
        self.assertTrue(self.submit(event, action="preview").json()["commitRequired"])
        self.assertEqual(self.submit([*event, {"discard": {"card": 130}}]).status_code, 400)
        response = self.submit(event)
        self.assertEqual(response.status_code, 200)
        view = json.loads(response.json()["gameData"])
        self.assertEqual(view["decision"], {"kind": "eventChoice", "player": 1})
        self.assertEqual(view["options"], [])
        self.assertEqual(view["players"][1]["hand"], 2)
        self.game.refresh_from_db()
        self.assertTrue(self.game.players.get(seat_order=1).is_current)

        self.login_seat(1)
        reloaded = self.client.get(reverse("PPF:showPPFgame", args=[self.game.id]))
        private = json.loads(reloaded.context["gameData"])
        self.assertEqual(len(private["players"][1]["hand"]), 2)
        self.assertEqual(len(private["options"]), 2)
        self.assertEqual(self.submit([{"discard": {"card": 130}}]).status_code, 200)
        self.assertEqual(self.view()["view"]["decision"], {"kind": "turn", "player": 0})
        self.login_seat(0)
        history = self.data(4).json()["history"]
        self.assertEqual(history[-1]["choice"], "discard")
        self.assertIsNone(history[-1]["card"])
        replay = json.loads(self.replay(len(state["log"]) + 3).context["gameData"])
        self.assertEqual(replay["players"][1]["hand"], 2)
        self.assertEqual(replay["options"], [])

    def test_seat_switching_requires_game_admin_on_every_response(self):
        for username in [self.names[0], "outsider"]:
            self.client.force_login(User.objects.get(username=username))
            self.assertEqual(self.client.get(reverse("PPF:showPPFgame", args=[self.game.id]), {"seat": 1}).status_code, 403)
            self.assertEqual(self.replay(1, seat=1).status_code, 403)
            for endpoint in [1, 3, 4]:
                self.assertEqual(self.data(endpoint, seat=1).status_code, 403)
            self.assertEqual(self.submit([self.view()["passive"]], action="preview", seat=0).status_code, 403)

        admin = User.objects.get(username="outsider")
        admin.profile.is_game_admin = True
        admin.profile.save(update_fields=["is_game_admin"])
        self.client.force_login(admin)
        for seat in range(2):
            replay = json.loads(self.replay(1, seat=seat).context["gameData"])
            live = json.loads(self.data(3, seat=seat).json()["gameData"])
            for view in (replay, live):
                self.assertIsInstance(view["players"][seat]["hand"], list)
                self.assertIsInstance(view["players"][1 - seat]["hand"], int)
        self.assertEqual(self.data(seat=2).status_code, 404)

    def test_resignation_winner_round_trips(self):
        actor = self.view()["actor"]
        self.login_seat(actor)
        response = self.submit([], action="resign")
        self.assert_departure_winner(response, 1 - actor, "resign")
        self.assertIsInstance(json.loads(self.replay(1).context["gameData"])["players"][actor]["hand"], list)
        self.assertIsInstance(json.loads(self.replay(2).context["gameData"])["players"][actor]["hand"], int)
        self.assertIsInstance(json.loads(self.data().json()["gameData"])["players"][actor]["hand"], int)

    def test_kickout_winner_round_trips(self):
        actor = self.view()["actor"]
        self.login_seat(1 - actor)
        with patch("Lobby.presenters.PPFpresenter.kickoutRequired", return_value=2):
            response = self.submit([], action="kickout", kickedSeat=actor)
        self.assert_departure_winner(response, 1 - actor, "kickout")

    def assert_departure_winner(self, response, winner, reason):
        self.assertEqual(response.status_code, 200)
        show = self.client.get(reverse("PPF:showPPFgame", args=[self.game.id]))
        replay = self.replay(2)
        for encoded in [response.json()["gameData"], self.data(3, latestUpdate="0").json()["gameData"],
                        show.context["gameData"], replay.context["gameData"]]:
            view = json.loads(encoded)
            self.assertTrue(view["over"])
            self.assertEqual(view["winner"], winner)
            self.assertEqual(view["endReason"], reason)
            self.assertEqual(view["options"], [])
        self.assertFalse(json.loads(self.replay(1).context["gameData"])["over"])

    def test_rewind_replays_both_the_original_action_and_the_restoration(self):
        actor = self.finish_setup()
        initial = self.view()["view"]
        current = rules_engine.run(rules_engine.load(self.game.gameData), actor)["view"]
        buy = next(action for action in current["options"] if isinstance(action, dict) and "purchase" in action
                   and not initial["market"][action["purchase"]["row"]][action["purchase"]["col"]]["card"]["topple"])
        self.assertEqual(self.submit([buy]).status_code, 200)
        self.assertEqual(self.submit([], action="loadRewind").status_code, 200)
        before = json.loads(self.replay(4).context["gameData"])
        after = json.loads(self.replay(5).context["gameData"])
        self.assertEqual(len(before["players"][actor]["hand"]), 1)
        self.assertEqual(after["players"][actor]["hand"], [])
        self.assertEqual(after["market"], initial["market"])
        self.assertEqual(self.data(4).json()["history"][-1]["kind"], "rewind")
        self.assertEqual(self.data(4).json()["history"][-1]["seat"], actor)
        self.assertIn("errorMessage", self.submit([], action="loadRewind").json())

    def test_existing_action_log_and_rewind_snapshot_can_be_replayed(self):
        actor = self.finish_setup()
        old_state = rules_engine.load(self.game.gameData)
        legacy = {"config": old_state["config"], "log": old_state["log"]}
        position = rules_engine.run(legacy, actor)["view"]
        buy = next(action for action in position["options"] if isinstance(action, dict) and "purchase" in action
                   and not position["market"][action["purchase"]["row"]][action["purchase"]["col"]]["card"]["topple"])
        self.game.rewindData = json.dumps([[json.dumps(legacy)]])
        self.game.gameData = json.dumps({**legacy, "log": [*legacy["log"], [actor, buy]]})
        self.game.save(update_fields=["rewindData", "gameData"])

        self.assertEqual(len(json.loads(self.replay(4).context["gameData"])["players"][actor]["hand"]), 1)
        self.assertEqual(self.submit([], action="loadRewind").status_code, 200)
        self.assertEqual(json.loads(self.replay(5).context["gameData"])["players"][actor]["hand"], [])

    def test_poll_responses_include_kickout_fields(self):
        self.login_seat(0)
        gp = self.game.players.get(seat_order=0)
        gp.flexiSecondsUsed = 5
        gp.save(update_fields=["flexiSecondsUsed"])
        presenter = self.game.presenter()
        for response in (self.data(3), self.data(3, latestUpdate="0")):
            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertIn([self.names[0], 5], payload["KickoutFlexiDataArray"])
            self.assertIsInstance(payload["kickoutVotesData"], dict)
            self.assertEqual(payload["kickoutVoteThreshold"], presenter.getKickoutVoteThreshold())

    def test_admin_rewind_records_spectator_sentinel_not_inspected_seat(self):
        actor = self.finish_setup()
        current = rules_engine.run(rules_engine.load(self.game.gameData), actor)["view"]
        buy = next(action for action in current["options"] if isinstance(action, dict) and "purchase" in action
                   and not current["market"][action["purchase"]["row"]][action["purchase"]["col"]]["card"]["topple"])
        self.assertEqual(self.submit([buy]).status_code, 200)
        admin = User.objects.get(username="outsider")
        admin.profile.is_game_admin = True
        admin.profile.save(update_fields=["is_game_admin"])
        self.client.force_login(admin)
        self.assertEqual(self.submit([], action="loadRewind", seat=1 - actor).status_code, 200)
        history = self.data(4).json()["history"]
        rewind_rows = [row for row in history if row.get("kind") == "rewind"]
        self.assertEqual(rewind_rows[-1]["seat"], 255)

    def test_departed_accounts_cannot_kickout_resign_or_vote(self):
        self.finish_setup()
        gp = self.game.players.get(seat_order=1)
        for field in ("is_missing", "is_kicked"):
            setattr(gp, field, True)
            gp.save(update_fields=[field])
            self.login_seat(1)
            self.assertEqual(self.submit([], action="kickout", kickedSeat=0).status_code, 403)
            self.assertEqual(self.submit([], action="resign").status_code, 403)
            vote = self.client.post(
                reverse("PPF:castVotePPF"),
                json.dumps({"gameID": self.game.id, "topic": "test", "choice": True}),
                content_type="application/json",
            )
            self.assertEqual(vote.status_code, 403)

    def test_game_admin_keeps_selected_seat_resign_and_vote(self):
        admin = User.objects.get(username="outsider")
        admin.profile.is_game_admin = True
        admin.profile.save(update_fields=["is_game_admin"])
        self.client.force_login(admin)
        vote = self.client.post(
            reverse("PPF:castVotePPF"),
            json.dumps({"gameID": self.game.id, "topic": "test", "choice": True}),
            content_type="application/json",
        )
        self.assertEqual(vote.status_code, 200)
        actor = self.finish_setup()
        self.client.force_login(admin)
        self.assertEqual(self.submit([], action="resign", seat=actor).status_code, 200)

    def test_bg_stats_only_enabled_for_seated_opt_in_player(self):
        game_url = reverse("PPF:showPPFgame", args=[self.game.id])
        profile = self.creator.profile
        profile.bgStatsEnabled = True
        profile.save(update_fields=["bgStatsEnabled"])
        self.client.force_login(self.creator)
        self.assertEqual(self.client.get(game_url).context["bgStatsEnabled"], 1)

        outsider = User.objects.get(username="outsider")
        outsider.profile.bgStatsEnabled = True
        outsider.profile.save(update_fields=["bgStatsEnabled"])
        self.client.force_login(outsider)
        page = self.client.get(game_url)
        self.assertEqual(page.context["bgStatsEnabled"], 0)
        outsider.profile.is_game_admin = True
        outsider.profile.save(update_fields=["is_game_admin"])
        self.assertEqual(self.client.get(game_url).context["bgStatsEnabled"], 0)

        other_profile = self.other.profile
        other_profile.bgStatsEnabled = True
        other_profile.save(update_fields=["bgStatsEnabled"])
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(game_url).context["bgStatsEnabled"], 1)
        gp = self.game.players.get(player=self.other)
        gp.is_missing = True
        gp.save(update_fields=["is_missing"])
        self.assertEqual(self.client.get(game_url).context["bgStatsEnabled"], 1)

    def test_malformed_chat_entries_are_rejected_and_chat_read_clears_notification(self):
        self.login_seat(0)
        url = reverse("PPF:sendChatMessage")

        def send(entry):
            return self.client.post(
                url,
                json.dumps({"action": "sendChatMessage", "gameID": self.game.id, "newEntry": entry}),
                content_type="application/json",
            )

        for bad in (
            [], ["x", 0], ["x", 0, ""], ["x", 0, "   "], ["x", -1, "hi"],
            ["x", "1", "hi"], ["x", True, "hi"], ["x", float("inf"), "hi"], ["x", 0, "a" * 2001],
        ):
            self.assertEqual(send(bad).status_code, 400)
        self.assertEqual(send(["ignored", 0, "hello"]).status_code, 200)
        gp = self.game.players.get(player__username=self.names[0])
        gp.has_chat_notification = True
        gp.save(update_fields=["has_chat_notification"])
        response = self.data(2)
        self.assertEqual(response.status_code, 200)
        self.assertIn("chatData", response.json())
        gp.refresh_from_db()
        self.assertFalse(gp.has_chat_notification)

    def test_corrupt_preferences_fall_back(self):
        self.login_seat(0)
        game_url = reverse("PPF:showPPFgame", args=[self.game.id])
        profile = self.creator.profile
        for bad in ("{not json", json.dumps({"layout": 1})):
            profile.preferredPPFoptions = bad
            profile.save(update_fields=["preferredPPFoptions"])
            self.assertEqual(self.client.get(game_url).context["preferredPPFoptions"], [0, 0])

    def test_damaged_game_data_returns_409(self):
        self.login_seat(0)
        for bad in ("{not json", json.dumps({"log": []})):
            self.game.gameData = bad
            self.game.save(update_fields=["gameData"])
            show = self.client.get(reverse("PPF:showPPFgame", args=[self.game.id]))
            self.assertEqual(show.status_code, 409)
            for data_type in (1, 3, 4):
                response = self.data(data_type)
                self.assertEqual(response.status_code, 409)
                self.assertIn("error", response.json())
            self.assertEqual(self.submit(["x"]).status_code, 409)

    def test_malformed_rewind_data_returns_error_message(self):
        self.login_seat(0)
        for bad in (
            "{not json",
            json.dumps({"to": 0}),
            json.dumps([["not-json"]]),
            json.dumps([[json.dumps({"to": "x"})]]),
            json.dumps([[json.dumps({"log": []})]]),
        ):
            self.game.rewindData = bad
            self.game.save(update_fields=["rewindData"])
            response = self.submit([], action="loadRewind")
            self.assertEqual(response.status_code, 200)
            self.assertIn("errorMessage", response.json())

    def test_replay_last_position_matches_history_and_hides_the_other_hand(self):
        actor = self.finish_setup()
        other = 1 - actor
        data = gameplay.replay_data(self.game, User.objects.get(username=self.names[actor]))
        live = gameplay.history(self.game, User.objects.get(username=self.names[actor]))
        self.assertEqual(data["views"][-1], live["view"])
        self.assertEqual(data["rows"], live["rows"])
        self.assertEqual(len(data["views"]), data["last"] + 1)
        self.assertEqual(data["views"][2], gameplay.history(self.game, User.objects.get(username=self.names[actor]), None, 2)["view"])
        for view in data["views"]:
            self.assertFalse(isinstance(view["players"][other]["hand"], list))
        response = self.client.post(
            reverse("PPF:PPFreplayData"), json.dumps({"gameID": self.game.id}), content_type="application/json"
        )
        self.assertEqual(response.json()["last"], data["last"])

    def test_history_rows_report_public_market_and_money_changes(self):
        rng = random.Random(3)
        state = {"config": {"players": 3, "seed": 11}, "log": []}
        for _ in range(250):
            result = rules_engine.run(state, -1)
            if result["over"]:
                break
            actor = result["actors"][0][0]
            state["log"].append([actor, rng.choice(rules_engine.run(state, actor)["view"]["options"])])
        entries = rules_engine.timeline(state)
        data = rules_engine.replay(state, entries, -1, False)

        def market(view):
            return {slot["card"]["id"]: slot["card"]["name"] for row in view["market"] for slot in row if slot}

        discarded = 0
        for (_, action, _), row, before, after in zip(entries, data["rows"][1:], data["views"], data["views"][1:]):
            old, new = market(before), market(after)
            gone = {name for card, name in old.items() if card not in new}
            if isinstance(action, dict) and "purchase" in action:
                self.assertNotIn(row["card"], [card["name"] for card in row["discarded"]])
                gone.discard(row["card"])
            self.assertEqual({card["name"] for card in row["discarded"]}, gone)
            self.assertEqual({card["name"] for card in row["drawn"]}, {name for card, name in new.items() if card not in old})
            self.assertEqual(row["rupees"], [b["rupees"] - a["rupees"] for a, b in zip(before["players"], after["players"])])
            if row["choice"] == "discard":
                self.assertIsNone(row["card"])
            if row["kind"] == "setupLoyalty":
                self.assertNotIn("loyalty", row)
            discarded += len(row["discarded"])
        self.assertGreater(discarded, 0)


class PPFCreationRobustnessTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.client.force_login(self.creator)

    def test_malformed_player_number_redirects_without_creating_a_game(self):
        response = self.client.post(reverse("PPF:createPPFgame"), base_post(playerNumber="not-a-number"))
        self.assertEqual(response.status_code, 302)
        self.assertFalse(Game.objects.filter(gameCode="PPF").exists())

    def test_missing_post_fields_use_safe_defaults(self):
        response = self.client.post(reverse("PPF:createPPFgame"), {"playerNumber": "2"})
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="PPF")
        self.assertEqual(game.gameName, "")
        self.assertEqual(game.gameDescription, "")
        self.assertEqual(game.maxPlayers, 2)
        self.assertEqual(game.gamePace, 30)
        self.assertEqual(game.kickoutDuration, 100)

    def test_malformed_pace_and_kickout_use_safe_defaults(self):
        response = self.client.post(
            reverse("PPF:createPPFgame"),
            base_post(playerNumber="2", pace="fast", kickoutDuration="long"),
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="PPF")
        self.assertEqual(game.gamePace, 30)
        self.assertEqual(game.kickoutDuration, 100)


class PPFTrainingTests(TestCase):
    def setUp(self):
        for target in ("django_q.tasks.async_task", "django_q.tasks.schedule"):
            patcher = patch(target)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.creator = User.objects.create_user(username="creator", password="pw")
        User.objects.create_user(username="SHADOW", password="pw")
        User.objects.create_user(username="SHADOW_2", password="pw")
        self.client.force_login(self.creator)
        response = self.client.post(
            reverse("PPF:createPPFgame"),
            base_post(playerNumber="3", trainingGame="1", player2="Alice", player3="Bob"),
        )
        self.assertEqual(response.status_code, 302)
        self.game = Game.objects.get(gameCode="PPF")

    def submit(self, actions, **overrides):
        self.game.refresh_from_db()
        data = {
            "action": "move",
            "gameID": self.game.id,
            "latestUpdate": self.game.latestUpdate,
            "rulesVersion": rules_engine.RULES_VERSION,
            "actionID": f"training-{time.time_ns()}",
            "actions": actions,
        }
        data.update(overrides)
        return self.client.post(reverse("PPF:processPPFturn"), data, content_type="application/json")

    def test_practice_shadow_labels_are_consumed_stored_and_rendered(self):
        expected = {"SHADOW": "Alice", "SHADOW_2": "Bob"}
        self.assertEqual(rules_engine.load(self.game.gameData)["displayNames"], expected)
        self.assertEqual(gameplay.display_names(self.game), expected)
        creator_gp = self.game.players.get(player=self.creator)
        self.assertEqual(creator_gp.notes, "")

        shadow2 = self.game.players.get(player__username="SHADOW_2")
        shadow2.is_missing = True
        shadow2.save(update_fields=["is_missing"])
        page = self.client.get(reverse("PPF:showPPFgame", args=[self.game.id]))
        self.assertEqual(page.status_code, 200)
        self.assertEqual(set(json.loads(page.context["allPlayerListBySeat"])), {"creator", "Alice", "Bob"})
        self.assertEqual(set(json.loads(page.context["currentPlayers"])), {"creator", "Alice", "Bob"})
        self.assertEqual(page.context["missingPlayers"], ["Bob"])

    def test_existing_state_without_display_names_consumes_notes(self):
        state = json.loads(self.game.gameData)
        state.pop("displayNames")
        self.game.gameData = json.dumps(state)
        self.game.save(update_fields=["gameData"])
        creator_gp = self.game.players.get(player=self.creator)
        creator_gp.notes = json.dumps(["New Alice", "New Bob"])
        creator_gp.save(update_fields=["notes"])

        loaded = gameplay.ensure_state(self.game)

        expected = {"SHADOW": "New Alice", "SHADOW_2": "New Bob"}
        self.assertEqual(loaded["displayNames"], expected)
        self.game.refresh_from_db()
        self.assertEqual(json.loads(self.game.gameData)["displayNames"], expected)
        creator_gp.refresh_from_db()
        self.assertEqual(creator_gp.notes, "")

    def test_practice_game_can_rewind_across_reveal_and_handoff(self):
        state = rules_engine.load(self.game.gameData)
        actor = rules_engine.run(state, -1)["actor"]
        action = rules_engine.run(state, actor)["view"]["options"][0]
        response = self.submit([action])
        self.assertEqual(response.status_code, 200)
        self.game.refresh_from_db()
        self.assertTrue(self.game.rewindData)

        rewind = self.submit([], action="loadRewind")
        self.assertEqual(rewind.status_code, 200)
        self.game.refresh_from_db()
        self.assertEqual(rules_engine.load(self.game.gameData)["log"], [])
        self.assertEqual(gameplay.display_names(self.game), state["displayNames"])
        self.assertNotIn("receipt", rules_engine.load(self.game.gameData))
