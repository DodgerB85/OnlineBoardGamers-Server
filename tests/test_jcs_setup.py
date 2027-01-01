import json
import time
from types import SimpleNamespace
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from JCS import gameplay, rules_engine
from JCS.views import finish_order
from Lobby.models import DirectMessage, Game, User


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

    # ---- simultaneous firm investments (rules v20)

    def open_firms(self):
        """An 1813 game (already deregulated) with all three seats planning; seat 0 is Prime Minister
        and manages the only firm."""
        state = rules_engine.new_state(3, "1813")
        while (result := rules_engine.run(state, -1))["planners"] is None:
            state["log"].append([result["actor"], rules_engine.run(state, result["actor"])["view"]["options"][0]])
        self.assertEqual((result["planners"], result["view"]["pm"]), ([0, 1, 2], 0))
        self.assertEqual([firm and firm["shares"] for firm in result["view"]["firms"]], [[0], None, None])
        self.game.refresh_from_db()
        self.game.gameData = json.dumps(state)
        self.game.save()
        self.game.players.update(is_current=True)
        self.start = len(state["log"])

    def plan(self, seat, actions, **overrides):
        self.login_seat(seat)
        return self.submit(actions, action="firmPlan", **overrides)

    def poll_view(self, seat, latest_update=None):
        self.login_seat(seat)
        self.game.refresh_from_db()
        data = {"gameID": self.game.id, "latestUpdate": latest_update or self.game.latestUpdate}
        return self.client.post(reverse("JCS:JCSdata", kwargs={"dataType": 3}), data, content_type="application/json").json()

    def current(self):
        return list(self.game.players.filter(is_current=True).order_by("seat_order").values_list("seat_order", flat=True))

    def form(self, seat):
        """Form a firm with the seat's own first workshop."""
        workshop = self.view()["view"]["ws_owner"].index(seat)
        return {"formFirm": {"with": {"workshop": workshop}}}

    def test_two_firm_plans_from_one_position_are_sealed_then_revealed_in_seat_order(self):
        self.open_firms()
        form, version = self.form(1), self.game.latestUpdate
        with patch.object(type(self.game.presenter()), "sendYourTurnNotification") as notify:
            first = self.plan(1, [form], latestUpdate=version).json()
            self.assertEqual(json.loads(first["gameData"])["firmPlanning"], {"waiting": [0, 2], "plan": [form]})
            self.assertEqual((first["latestUpdate"], self.current(), len(self.log())), (version, [0, 2], self.start))
            # nobody else learns the plan, or that it exists in any form but the waiting list
            for seat in (0, 2):
                seen = self.poll_view(seat)
                self.assertEqual(json.loads(seen["gameData"])["firmPlanning"], {"waiting": [0, 2], "plan": None})
                self.assertNotIn("firmPlans", json.dumps(seen))
                self.assertNotIn("firmPlans", json.dumps(gameplay.history(self.game, User.objects.get(username=self.names[seat]))))
            empty = self.plan(2, [], latestUpdate=version)
            self.assertEqual(empty.status_code, 200)
            self.assertEqual(self.current(), [0])
            notify.assert_not_called()
            self.plan(0, [{"invest": {"manager": 0, "with": {"workshop": self.view()["view"]["ws_owner"].index(0)}}}], latestUpdate=version)
            notify.assert_called_once()
        log = self.log()
        self.assertEqual(len(log), self.start + 1, "one commit")
        self.assertEqual([seat for seat, _ in log[-1][1]["firmPlans"]], [0, 1, 2])
        view = self.view()["view"]
        self.assertEqual([firm and firm["shares"] for firm in view["firms"]], [[0, 0], [1], None])
        self.assertNotEqual(self.game.latestUpdate, version)
        self.assertEqual(self.current(), [0, 1, 2], "a new round: everyone may react")
        self.assertNotIn("firmPlans", rules_engine.load(self.game.gameData))

    def test_a_firm_plan_can_be_redone_until_the_last_one_is_in(self):
        self.open_firms()
        form = self.form(1)
        self.plan(1, [form])
        self.login_seat(2)
        self.assertNotIn("firmPlan", self.submit([], action="redoFirmPlan").json(), "nothing of one's own to take back")
        self.login_seat(1)
        redo = self.submit([], action="redoFirmPlan").json()
        self.assertEqual(redo["firmPlan"], [form])
        self.assertEqual(self.current(), [0, 1, 2])
        # a plan must be possible and complete, and only one's own
        self.assertEqual(self.plan(1, [{"dissolve": {"manager": 0}}]).status_code, 400)
        self.assertEqual(self.submit(["done"], action="move").status_code, 400)
        practice = rules_engine.batch(rules_engine.load(self.game.gameData), ["done"], -2, False)
        self.assertEqual(practice["entries"], [[0, "done"]], "a practice game goes seat by seat")
        for seat in range(3):
            self.plan(seat, [])
        self.assertNotEqual(self.view()["view"]["phase"], "firms", "an all-empty round ends the step")

    def test_clashing_firm_plans_go_to_the_manager_and_the_loser_plans_again(self):
        takeover = {"takeover": {"manager": 0}}
        logs = []
        for winner, loser in ((1, 2), (2, 1)):
            self.open_firms()
            for seat, actions in ((2, [takeover]), (0, []), (1, [takeover])):
                self.assertEqual(self.plan(seat, actions).status_code, 200)
            view = self.view()["view"]
            self.assertEqual((view["decision"]["kind"], self.current()), ("firmClash", [0]))
            self.login_seat(0)
            self.submit([{"seat": winner}])
            self.assertEqual(self.view()["view"]["decision"]["kind"], "firmConsent")
            self.assertEqual(self.submit(["yes"]).status_code, 200)
            self.assertEqual(self.view()["view"]["firms"][winner]["shares"], [0])
            told = json.loads(self.poll_view(loser)["gameData"])
            self.assertEqual(told["firm_failed"], [{"seat": loser, "action": takeover, "winner": winner}])
            self.assertEqual(json.loads(self.poll_view(winner)["gameData"]).get("firm_failed", []), [])
            self.assertIn(loser, told["firmPlanning"]["waiting"])
            logs.append(self.log()[self.start + 1])
        self.assertEqual(logs, [[0, {"seat": 1}], [0, {"seat": 2}]])

    def test_a_gift_keeps_firm_plans_and_a_rewind_clears_them(self):
        self.open_firms()
        self.plan(1, [self.form(1)])
        self.login_seat(0)
        gift = next(option for option in json.loads(self.poll_view(0)["gameData"])["transfers"] if "giveEnterprise" in option)
        self.assertEqual(self.submit([gift]).status_code, 200)
        self.assertEqual(self.current(), [0, 2])
        self.assertIn("1", rules_engine.load(self.game.gameData)["firmPlans"])
        self.submit([], action="loadRewind")
        self.assertEqual((self.current(), len(self.log())), ([0, 1, 2], self.start))
        self.assertNotIn("firmPlans", rules_engine.load(self.game.gameData))

    def test_a_deal_accepted_over_a_sealed_firm_plan_keeps_it_and_its_player_is_told_what_failed(self):
        self.open_firms()
        form = self.form(1)
        self.plan(1, [form])
        item = {"giveEnterprise": {"from": 1, "to": 0, "item": form["formFirm"]["with"]}}
        self.submit([], action="deal", operation="propose", to=0, give=[item], take=[], note="")
        self.login_seat(0)
        offer = self.poll_view(0)["deals"][0]
        self.assertEqual(self.submit([], action="deal", operation="accept", dealID=offer["id"]).status_code, 200)
        self.assertEqual(len(self.log()), self.start + 1)
        self.assertIn("1", rules_engine.load(self.game.gameData)["firmPlans"])
        for seat in (0, 2):
            self.assertEqual(self.plan(seat, []).status_code, 200)
        told = json.loads(self.poll_view(1)["gameData"])
        self.assertEqual(told["firm_failed"], [{"seat": 1, "action": form, "winner": None}])
        self.assertEqual(self.submit([{"firmPlans": []}]).status_code, 400, "only the server reveals plans")

    def test_departed_planners_do_not_block_the_reveal(self):
        self.open_firms()
        self.plan(0, [])
        self.plan(1, [self.form(1)])
        self.login_seat(2)
        self.assertEqual(self.submit([], action="resign").status_code, 200)
        self.assertEqual(self.view()["view"]["firms"][1]["shares"], [1])
        self.assertEqual(self.current(), [0, 1])

    def test_kickout_time_counts_per_waiting_planner(self):
        self.open_firms()
        late = int(time.time() * 1000) - 60 * 60 * 1000 * 60  # 60 hours into a 24 + 24 hour clock
        self.game.latestUpdate = str(late)
        self.game.save()
        self.game.players.filter(seat_order=1).update(flexiSecondsUsed=0)
        self.plan(0, [])
        self.assertGreater(self.game.players.get(seat_order=0).flexiSecondsUsed, 0)
        self.submit([], action="redoFirmPlan")
        self.assertEqual(self.game.players.get(seat_order=0).flexiSecondsUsed, 0, "not charged twice")
        self.plan(0, [])
        status = self.poll_view(0)["seatKickouts"]
        self.assertEqual(status, [[1, 2], [2, 2]])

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

    def test_stale_current_player_from_an_old_game_is_repaired(self):
        actor = self.view()["actor"]
        self.assertNotEqual(actor, 0)
        self.game.players.update(is_current=False, remainingTurnOrder=None)
        self.game.players.filter(seat_order=0).update(is_current=True, remainingTurnOrder=1)
        self.login_seat(0)
        with patch("Lobby.sharedFunctions.sharedFunctions.SF_kickoutRequired", return_value=2):
            data = self.poll_view(0)
        self.assertEqual((data["pausedSeat"], self.current()), (actor, [actor]))
        # The show page repairs a stale save too.
        self.game.players.update(is_current=False, remainingTurnOrder=None)
        self.game.players.filter(seat_order=0).update(is_current=True, remainingTurnOrder=1)
        page = self.client.get(reverse("JCS:showJCSgame", kwargs={"game_id": self.game.id}))
        self.assertEqual(page.status_code, 200)
        self.assertEqual(self.current(), [actor])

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
        self.assertEqual([line for line in data["views"][0]["lastResults"] if "dice" in line], [])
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

    def test_copy_to_practice_is_rejected_with_a_clear_message(self):
        self.login_seat(0)
        response = self.client.post(
            reverse("createGameCopy"), {"action": "copyGame", "gameID": self.game.id}, content_type="application/json"
        )
        self.assertEqual(response.status_code, 403)
        self.assertIn("JCS game copies are not available yet.", response.json()["error"])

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


    def deal(self, operation, **data):
        return self.submit([], action="deal", operation=operation, **data)

    def offer(self, to, give=(), take=(), note="", **data):
        return self.deal("propose", to=to, give=list(give), take=list(take), note=note, **data)

    @staticmethod
    def cash(giver, to, amount=1):
        return {"giveCash": {"from": giver, "to": to, "amount": amount}}

    def deals(self, seat):
        self.game.refresh_from_db()
        return gameplay.deals_for(self.game, seat)

    def with_blackmail(self):
        """A 3-player position where some seat holds a blackmail card: (holder, card)."""
        self.game.refresh_from_db()
        state = rules_engine.load(self.game.gameData)
        for _ in range(300):
            for seat in range(3):
                for option in rules_engine.run(state, seat)["view"]["transfers"]:
                    if "giveBlackmail" in option:
                        self.game.gameData = rules_engine.dump(state)
                        self.game.save()
                        return seat, option["giveBlackmail"]["card"]
            actor = rules_engine.run(state, -1)["actor"]
            options = rules_engine.run(state, actor)["view"]["options"]
            takes = [o for o in options if isinstance(o, dict) and o.get("takeCard", 99) < 10]
            useful = [o for o in options if o not in ("done", "no")]
            state["log"].append([actor, (takes or useful or options)[0]])
        self.fail("no blackmail card in 300 moves")

    def test_an_offer_persists_privately_and_accepting_it_moves_both_sides_at_once(self):
        self.login_seat(0)
        version = self.game.latestUpdate
        current = list(self.game.players.filter(is_current=True).values_list("seat_order", flat=True))
        give, take = [self.cash(0, 1, 2)], [self.cash(1, 0), {"givePromise": {"from": 1, "to": 0, "guarantor": 1, "kind": 2}}]
        response = self.offer(1, give, take, note=" <b>vote</b> for me ")
        self.assertEqual(response.status_code, 200, response.content)
        [offer] = response.json()["deals"]
        self.assertEqual((offer["give"], offer["take"], offer["note"]), (give, take, "<b>vote</b> for me"))
        self.assertEqual(self.offer(1, give, take, note="<b>vote</b> for me").json()["deals"], [offer])
        self.assertEqual(self.log(), [])
        self.assertEqual(self.game.latestUpdate, version)
        self.assertEqual(list(self.game.players.filter(is_current=True).values_list("seat_order", flat=True)), current)
        self.assertEqual(self.deal("accept", dealID=offer["id"]).status_code, 403)

        self.login_seat(2)
        for operation in ("accept", "reject", "cancel"):
            self.assertEqual(self.deal(operation, dealID=offer["id"]).status_code, 403)
        self.assertEqual((self.deals(2), self.deals(-1)), ([], []))

        self.login_seat(1)
        polled = self.client.post(reverse("JCS:JCSdata", kwargs={"dataType": 3}),
                                 {"gameID": self.game.id, "latestUpdate": version}, content_type="application/json").json()
        self.assertTrue(polled["latest"])
        self.assertEqual(polled["deals"], [offer])
        accepted = self.deal("accept", dealID=offer["id"])
        self.assertEqual(accepted.status_code, 200, accepted.content)
        self.assertEqual(accepted.json()["deals"], [])
        self.assertEqual(self.log(), [[1, {"deal": {"from": 0, "to": 1, "give": give, "take": take}}]])
        self.assertEqual(self.deal("accept", dealID=offer["id"]).status_code, 200)
        self.assertEqual(len(self.log()), 1)
        self.assertEqual(self.deals(0), [{**offer, "outcome": "accepted"}])
        self.login_seat(0)
        self.assertEqual(self.deal("dismiss", dealID=offer["id"]).json()["deals"], [])

    def test_a_deal_cannot_be_submitted_as_an_ordinary_move(self):
        deal = {"deal": {"from": 0, "to": 1, "give": [], "take": [self.cash(1, 0)]}}
        for seat in (0, 1):
            self.login_seat(seat)
            for action in ("move", "preview"):
                self.assertEqual(self.submit([deal], action=action).status_code, 400)
                self.assertEqual(self.submit([self.cash(seat, 2), deal], action=action).status_code, 400)
        self.assertEqual(self.log(), [])

    def test_the_other_player_is_told_how_an_offer_ended(self):
        def outcomes(seat):
            return [deal.get("outcome") for deal in self.deals(seat)]

        for operation, actor, told in (("reject", 1, 0), ("cancel", 0, 1)):
            self.login_seat(0)
            offer = self.offer(1, take=[self.cash(1, 0)]).json()["deals"][-1]
            self.login_seat(actor)
            self.assertEqual(self.deal(operation, dealID=offer["id"]).status_code, 200)
            self.assertEqual(outcomes(told), [{"reject": "rejected", "cancel": "cancelled"}[operation]])
            self.assertEqual(outcomes(actor), [])
            self.deal("dismiss", dealID=offer["id"])
            self.assertEqual(outcomes(told), ["rejected" if operation == "reject" else "cancelled"])  # not theirs to dismiss
            self.login_seat(told)
            self.deal("accept", dealID=offer["id"])  # settled offers do nothing
            self.assertEqual(self.deal("dismiss", dealID=offer["id"]).json()["deals"], [])
        self.assertEqual(self.log(), [])

    def test_a_counteroffer_replaces_the_offer(self):
        self.login_seat(0)
        first = self.offer(1, take=[self.cash(1, 0, 2)]).json()["deals"][0]
        terms = {"give": [self.cash(1, 0)], "take": [self.cash(0, 1, 2)]}
        self.assertEqual(self.offer(1, **terms, dealID=first["id"]).status_code, 400)  # not your own offer
        self.login_seat(1)
        self.assertEqual(self.offer(2, give=[self.cash(1, 2)], dealID=first["id"]).status_code, 400)
        [counter] = self.offer(0, **terms, dealID=first["id"]).json()["deals"]
        self.assertTrue(counter["counter"])
        self.assertEqual(self.deals(0), [counter])
        self.assertEqual(self.offer(0, **terms, dealID=first["id"]).status_code, 400)  # already replaced
        self.login_seat(0)
        self.assertEqual(self.deal("accept", dealID=counter["id"]).status_code, 200)
        self.assertEqual(self.log()[0][0], 0)

    def test_offered_blackmail_stays_facedown_and_cannot_be_asked_for_by_name(self):
        holder, card = self.with_blackmail()
        buyer, third = (seat for seat in range(3) if seat != holder)
        named = {"giveBlackmail": {"from": holder, "to": buyer, "card": card}}
        hidden = {"giveBlackmail": {"from": holder, "to": buyer, "hidden": 0}}
        self.login_seat(buyer)
        answers = {self.offer(holder, take=[{"giveBlackmail": {**named["giveBlackmail"], "card": guess}}]).content
                   for guess in range(10)}
        self.assertEqual(len(answers), 1)
        self.assertEqual(self.offer(holder, take=[hidden]).content, answers.pop())
        self.assertEqual(self.offer(holder, give=[named]).status_code, 400)

        self.login_seat(holder)
        [offer] = self.offer(buyer, give=[named]).json()["deals"]
        self.assertEqual(offer["give"], [named])
        [seen] = self.deals(buyer)
        self.assertEqual(seen["give"], [hidden])
        # a counteroffer may keep the facedown card without learning which it is
        self.login_seat(buyer)
        [counter] = self.offer(holder, take=[hidden], dealID=offer["id"]).json()["deals"]
        self.assertEqual(counter["take"], [hidden])
        self.assertEqual(self.deals(holder)[0]["take"], [named])
        self.login_seat(holder)
        response = self.deal("accept", dealID=counter["id"])
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.deals(buyer)[0]["take"], [named])
        self.assertFalse(self.game.rewindData)  # the buyer has seen the card
        facedown = {"giveBlackmail": {"from": holder, "to": buyer}}
        for seat, shown in ((holder, named), (buyer, named), (third, facedown)):
            self.login_seat(seat)
            for url, rows in ((reverse("JCS:JCSdata", kwargs={"dataType": 4}), "history"), (reverse("JCS:JCSreplayData"), "rows")):
                data = self.client.post(url, {"gameID": self.game.id}, content_type="application/json").json()
                self.assertEqual(data[rows][-1]["choice"]["deal"]["take"], [shown])

    def test_a_request_saved_before_two_sided_deals_still_works(self):
        state = rules_engine.load(self.game.gameData)
        option = self.cash(1, 0, 2)
        state["transferRequests"] = [{"id": "old", "by": 0, "option": option}]
        self.game.gameData = rules_engine.dump(state)
        self.game.save()
        for seat in (0, 1):
            [deal] = self.deals(seat)
            self.assertEqual((deal["from"], deal["to"], deal["give"], deal["take"]), (0, 1, [], [option]))
        self.login_seat(1)
        self.assertEqual(self.deal("accept", dealID="old").status_code, 200)
        self.assertEqual(self.log(), [[1, {"deal": {"from": 0, "to": 1, "give": [], "take": [option]}}]])

    def test_practice_offer_can_be_accepted_after_hotseat_handoff(self):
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
        take = [self.cash(giver, initial)]
        [offer] = self.offer(giver, take=take).json()["deals"]
        for action in actions:
            self.assertEqual(self.submit([action]).status_code, 200)
        response = self.deal("accept", dealID=offer["id"])
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.log()[-1], [giver, {"deal": {"from": initial, "to": giver, "give": [], "take": take}}])

    def test_an_offer_that_can_no_longer_be_fulfilled_is_removed_with_the_reason(self):
        self.login_seat(0)
        amount = self.view()["view"]["players"][1]["cash"]
        [dead] = self.offer(1, take=[self.cash(1, 0, amount)]).json()["deals"]
        alive = self.offer(1, give=[self.cash(0, 1)]).json()["deals"][-1]
        self.login_seat(1)
        self.assertEqual(self.submit([self.cash(1, 2, amount)]).status_code, 200)
        self.game.refresh_from_db()
        version = self.game.latestUpdate
        response = self.deal("accept", dealID=dead["id"], latestUpdate="1")
        self.assertEqual(response.json(), {"syncError": True})
        response = self.deal("accept", dealID=dead["id"]).json()
        self.assertIn("not enough cash", response["dealError"])
        self.assertEqual(response["deals"], [alive])
        self.assertEqual(len(self.log()), 1)
        self.assertEqual(self.game.latestUpdate, version)
        self.assertEqual([deal.get("outcome") for deal in self.deals(0)], [None, "failed"])

    def test_offers_survive_a_rewind(self):
        self.login_seat(0)
        [offer] = self.offer(1, take=[self.cash(1, 0)]).json()["deals"]
        self.login_seat(1)
        self.submit([self.cash(1, 2)])
        self.assertNotIn("errorMessage", self.submit([], action="loadRewind").json())
        self.assertEqual(self.log(), [])
        self.assertEqual(self.deals(1), [offer])
        self.assertEqual(self.deal("accept", dealID=offer["id"]).status_code, 200)
        self.assertEqual(len(self.log()), 1)

    def test_offers_reject_stale_invalid_and_excess_terms(self):
        self.login_seat(0)
        take = [self.cash(1, 0)]
        self.assertEqual(self.offer(1, take=take, latestUpdate="1").json(), {"syncError": True})
        for to, give, asked, note in (
            (1, [], [], ""), (0, [], take, ""), (True, [], take, ""), (3, [], take, ""), (1, [], take, "x" * 301),
            (1, [], [self.cash(1, 2)], ""), (1, [], [self.cash(1, 0, 100000)], ""), (1, [], [self.cash(1, 0, True)], ""),
            (1, ["done"], take, ""), (1, take, take, ""), (1, [], take * 41, ""),
        ):
            self.assertEqual(self.offer(to, give, asked, note).status_code, 400, (to, give, asked))
        for number in range(12):
            self.assertEqual(self.offer(1, take=take, note=str(number)).status_code, 200)
        self.assertEqual(self.offer(1, take=take, note="one more").status_code, 400)
        self.assertEqual(self.log(), [])

    def test_poll_counts_unread_messages_from_this_games_players_only(self):
        def unread():
            return self.client.post(reverse("JCS:JCSdata", kwargs={"dataType": 3}), {"gameID": self.game.id, "latestUpdate": "1"},
                                    content_type="application/json").json().get("unreadMessages")

        me = User.objects.get(username=self.names[0])
        for sender in (self.names[1], self.names[1], "outsider"):
            DirectMessage.objects.create(sender=User.objects.get(username=sender), recipient=me, body="hi")
        self.login_seat(0)
        self.assertIsNone(unread())  # private chat is off unless chosen at setup
        self.game.startingOptions = json.dumps([*json.loads(self.game.startingOptions or "[]"), "privateChat"])
        self.game.save(update_fields=["startingOptions"])
        self.assertEqual(unread(), {self.names[1]: 2})
        self.login_seat(2)
        self.assertEqual(unread(), {})
        self.client.force_login(User.objects.get(username="outsider"))
        self.assertIsNone(unread())

    def redeal(self, seed):
        """Re-deal the game: seed 3 gives seat 0 Envoy to the Mughals (card 6) and asks it at once."""
        state = rules_engine.load(self.game.gameData)
        state = {"config": {**state["config"], "seed": seed}, "log": []}
        self.game.gameData = rules_engine.dump(state)
        self.game.save(update_fields=["gameData"])

    def blackmail(self, operation, **data):
        return self.submit([], action="blackmail", operation=operation, **data)

    def data(self, data_type=1):
        return self.client.post(reverse("JCS:JCSdata", kwargs={"dataType": data_type}),
                                {"gameID": self.game.id, "latestUpdate": self.game.latestUpdate}, content_type="application/json").json()

    def play_until_paused(self):
        for _ in range(60):
            result = self.view()
            if result["view"]["decision"]["kind"] == "blackmailWindow":
                return result
            self.login_seat(result["actor"])
            self.assertEqual(self.submit([result["passive"]]).status_code, 200)
        self.fail("no pause in 60 moves")

    def test_blackmail_only_stops_the_table_at_an_armed_pause_and_hides_whom_it_asks(self):
        self.redeal(3)
        version = self.game.latestUpdate
        self.login_seat(0)
        response = self.blackmail("pause", card=6, moments=["newShares"])
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["privateCards"]["pauses"], {"6": ["newShares"]})
        self.assertEqual((self.game.latestUpdate, self.log()), (version, []))
        self.assertEqual(self.submit(["done"]).status_code, 200)  # the opening question
        self.assertNotEqual(self.view()["view"]["decision"]["kind"], "blackmailWindow")
        self.assertIn([0, "done"], self.log()[1:])  # London and Family passed on their own
        paused = self.play_until_paused()
        self.assertEqual((paused["actor"], paused["view"]["phase"]), (0, "newShares"))
        self.assertIsNone(paused["view"]["decision"]["seat"])
        for name in (self.names[1], "outsider"):
            self.client.force_login(User.objects.get(username=name))
            data = self.data()
            view = json.loads(data["gameData"])
            self.assertEqual((view["decision"]["seat"], view["publicOptions"], view["pauseMoments"]), (None, [], {}))
            self.assertEqual((data["privateCards"], data["pausedSeat"]), ({"pauses": {}, "shown": []}, None))
            self.assertNotContains(self.client.get(reverse("JCS:showJCSgame", kwargs={"game_id": self.game.id})), "currentPlayers")
        with patch("Lobby.sharedFunctions.sharedFunctions.SF_kickoutRequired", return_value=2):
            self.assertEqual(self.data(3)["pausedSeat"], 0)
        # The passes leave no row, and steps, links and replay views agree.
        history = self.data(4)
        self.assertFalse([row for row in history["history"] if row["kind"] == "blackmailWindow"])
        self.assertNotIn("ends", history)
        replay = self.client.post(reverse("JCS:JCSreplayData"), {"gameID": self.game.id}, content_type="application/json").json()
        self.assertEqual([row["step"] for row in replay["rows"]], list(range(history["last"] + 1)))
        self.assertEqual((replay["last"], len(replay["views"])), (history["last"], history["last"] + 1))
        self.assertLess(history["last"], len(self.log()))
        cut = self.client.post(reverse("JCS:JCSreplayData"), {"gameID": self.game.id, "maxStep": 2}, content_type="application/json").json()
        self.assertEqual((cut["last"], cut["views"]), (2, replay["views"][:3]))
        page = self.client.get(reverse("JCS:showJCSreplayStep", kwargs={"game_id": self.game.id, "replayStep": 999}))
        self.assertContains(page, f"initData.replayStep = {history['last'] + 1};")

    def test_a_pause_survives_rewind_and_goes_with_the_card(self):
        self.redeal(3)
        self.login_seat(0)
        self.blackmail("pause", card=6, moments=["events"])
        self.submit(["done"])
        self.assertEqual(self.submit([], action="loadRewind").status_code, 200)
        self.assertEqual(self.log(), [])
        self.assertEqual(self.data()["privateCards"]["pauses"], {"6": ["events"]})
        given = self.submit([{"giveBlackmail": {"from": 0, "to": 1, "card": 6}}])
        self.assertEqual(given.status_code, 200, given.content)
        self.assertEqual(given.json()["privateCards"]["pauses"], {})
        self.login_seat(1)
        self.assertEqual(self.data()["privateCards"]["pauses"], {})

    def test_pauses_and_showing_need_the_card_and_a_valid_target(self):
        self.redeal(3)
        self.login_seat(1)
        for operation, data in (("pause", {"moments": []}), ("show", {"to": 2})):
            held_by_another = self.blackmail(operation, card=6, **data)
            held_by_nobody = self.blackmail(operation, card=5, **data)
            self.assertEqual((held_by_another.status_code, held_by_another.json()), (400, held_by_nobody.json()))
        self.login_seat(0)
        for data in ({"operation": "pause", "moments": ["upkeep"]}, {"operation": "pause", "moments": "events"},
                     {"operation": "show", "to": 0}, {"operation": "show", "to": 3}, {"operation": "show", "to": True},
                     {"operation": "other"}):
            self.assertEqual(self.blackmail(card=6, **data).status_code, 400, data)
        self.assertEqual(self.blackmail("show", card=6, to=1, latestUpdate="1").json(), {"syncError": True})
        self.client.force_login(User.objects.get(username="outsider"))
        self.assertEqual(self.blackmail("show", card=6, to=1).status_code, 403)
        self.game.refresh_from_db()
        self.assertNotIn("shownCards", rules_engine.load(self.game.gameData))

    def test_a_shown_card_reaches_its_recipient_alone_until_dismissed(self):
        self.redeal(3)
        self.login_seat(0)
        entry = self.blackmail("show", card=6, to=2).json()["privateCards"]["shown"][0]
        self.assertEqual({key: entry[key] for key in ("by", "to", "card", "turn")}, {"by": 0, "to": 2, "card": 6, "turn": 3})
        self.login_seat(1)
        self.assertEqual(self.data(3)["privateCards"]["shown"], [])
        self.assertEqual(self.blackmail("dismiss", shownID=entry["id"]).status_code, 200)
        self.assertEqual(len(self.data(4)["history"]), 1)
        self.login_seat(2)
        self.assertEqual(self.data(3)["privateCards"]["shown"], [entry])
        self.assertEqual(self.blackmail("dismiss", shownID=entry["id"]).json()["privateCards"]["shown"], [])
        self.login_seat(0)
        self.assertEqual(self.data(3)["privateCards"]["shown"], [entry])
        # showing it again replaces the entry, and a player keeps at most 12
        self.assertEqual(len(self.blackmail("show", card=6, to=2).json()["privateCards"]["shown"]), 1)
        state = rules_engine.load(self.game.gameData)
        state["shownCards"] = [{"id": str(n), "by": 0, "to": 1, "card": 6, "turn": -n} for n in range(12)]
        self.game.gameData = rules_engine.dump(state)
        self.game.save(update_fields=["gameData"])
        shown = self.blackmail("show", card=6, to=2).json()["privateCards"]["shown"]
        self.assertEqual((len(shown), shown[0]["id"], shown[-1]["to"]), (12, "1", 2))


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

    def test_finish_order_ranks_the_other_players_by_points(self):
        players = [{"vp": points} for points in (4, 9, 2, 9)]
        result = {"winner": 3, "view": {"players": players}}
        self.assertEqual(finish_order(result, [0, 1, 2, 3]), [3, 1, 0, 2])
        self.assertEqual(finish_order(result, [0, 2]), [0, 2])  # the others left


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

    def test_create_page_offers_solo_and_a_solo_rematch_keeps_its_options(self):
        User.objects.get_or_create(username="SHADOW")
        response = self.client.get(reverse("createJCSpage"))
        self.assertContains(response, '<option value="1">')
        game = self.create_solo()
        response = self.client.get(reverse("createJCSpage", kwargs={"gameID": game.id}))
        self.assertContains(response, 'setupData.playerNumber = 1;')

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

    def test_private_chat_is_off_unless_checked(self):
        off = self.create_solo(playerNumber="3", gameName="Table chat")
        on = self.create_solo(playerNumber="3", gameName="Whispers", privateChat="on")
        self.assertNotIn("privateChat", json.loads(off.startingOptions))
        self.assertIn("privateChat", json.loads(on.startingOptions))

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
