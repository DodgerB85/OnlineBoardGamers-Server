"""Living-rules module selection and scored PPF results through site seams."""

import json
from unittest.mock import patch

from django.test import RequestFactory, SimpleTestCase, TestCase
from django.urls import reverse

from Lobby.models import Game, GamePlayer, User
from Lobby.sharedFunctions.sharedRefs import SR_getPPFstartingOptionsHTML
from Lobby.sharedFunctions.sharedNotifications import SN_localizedPositionText
from PPF.PPFconstants import canonical_optional_rules
from PPF import gameplay
from PPF.views import finish_order
from tests.test_ppf_setup import base_post


class PPFOptionRulesTests(SimpleTestCase):
    def test_full_expansion_requires_nation_building_and_subsumes_wazirs(self):
        self.assertEqual(canonical_optional_rules(["khyberKnives"]), ["nationBuilding", "khyberKnives"])
        self.assertEqual(
            canonical_optional_rules(["wazirs", "khyberKnives", "badal", "nationBuilding"]),
            ["nationBuilding", "badal", "khyberKnives"],
        )
        self.assertEqual(canonical_optional_rules(["wazirs", "badal"]), ["badal", "wazirs"])

    def test_lobby_badges_match_the_canonical_modules(self):
        badges = SR_getPPFstartingOptionsHTML(["khyberKnives", "wazirs", "badal", "openHands", 110])
        for label in ["Khyber Knives", "Nation Building", "Badal", "Open hands", "Learning Game"]:
            self.assertIn(label, badges)
        self.assertNotIn("Wazirs only", badges)
        self.assertEqual(SR_getPPFstartingOptionsHTML([]), "")

    def test_new_result_labels_translate_when_the_recipient_is_notified(self):
        translations = {"Left": "Quitte", "Joint": "Ex aequo", "2nd": "2e"}
        with patch("Lobby.sharedFunctions.sharedNotifications.gettext", side_effect=lambda text: translations[text]):
            self.assertEqual(SN_localizedPositionText("Left"), "Quitte")
            self.assertEqual(SN_localizedPositionText("Joint 2nd"), "Ex aequo 2e")

    def test_finish_order_preserves_scores_and_tied_places(self):
        rows = [
            {"seat": 2, "place": 1, "points": 12},
            {"seat": 0, "place": 2, "points": 8},
            {"seat": 3, "place": 2, "points": 8},
            {"seat": 1, "place": 4, "points": 5},
        ]
        result = {"winner": 2, "view": {"standings": rows}}
        self.assertEqual(finish_order(result, [0, 1, 2, 3]), [{**row, "left": False} for row in rows])
        self.assertEqual(finish_order(result, [0, 2, 3]), [
            *[{**row, "left": False} for row in rows[:3]], {**rows[3], "left": True},
        ])
        self.assertEqual(finish_order({"winner": 2}, [2]), [{"seat": 2, "place": 1, "points": 0, "left": False}])

    def test_departed_native_leader_is_last_and_eligible_tie_stays_a_draw(self):
        rows = [
            {"seat": 2, "place": 1, "points": 15},
            {"seat": 0, "place": 2, "points": 8},
            {"seat": 3, "place": 2, "points": 8},
            {"seat": 1, "place": 4, "points": 5},
        ]
        view = {"over": True, "winner": 2, "standings": rows}
        gameplay.finish_view(view, {2})
        self.assertIsNone(view["winner"])
        self.assertEqual([(row["seat"], row["place"], row["left"]) for row in view["standings"]],
                         [(0, 1, False), (3, 1, False), (1, 3, False), (2, 4, True)])
        self.assertEqual(view["standings"][-1]["points"], 15)
        gameplay.finish_view(view, {2, 3})
        self.assertEqual(view["winner"], 0)


class PPFModuleCreationTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        User.objects.create_user(username="SHADOW", password="pw")
        self.client.force_login(self.creator)

    def test_crafted_creation_post_stores_complete_expansion_dependencies(self):
        response = self.client.post(reverse("PPF:createPPFgame"), base_post(khyberKnives="1", wazirs="1", badal="1"))
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="PPF")
        self.assertEqual(json.loads(game.startingOptions), ["nationBuilding", "badal", "khyberKnives"])
        self.assertFalse(game.statsExcludedGame)
        rematch = self.client.get(reverse("createPPFpage", args=[game.id]))
        self.assertEqual(rematch.context["startingOptions"], ["nationBuilding", "badal", "khyberKnives"])
        self.assertContains(rematch, 'setupData.startingOptions = ["nationBuilding","badal","khyberKnives"];')
        self.assertContains(rematch, 'id="khyberKnives"')
        self.assertContains(rematch, 'id="wazirs"')

    def test_wazirs_only_does_not_force_nation_building(self):
        self.client.post(reverse("PPF:createPPFgame"), base_post(wazirs="1"))
        game = Game.objects.get(gameCode="PPF")
        self.assertEqual(json.loads(game.startingOptions), ["wazirs"])


class PPFScoredResultsTests(TestCase):
    def setUp(self):
        self.players = [User.objects.create_user(username=f"player{seat}", password="pw") for seat in range(4)]
        self.game = Game.objects.create(
            gameCode="PPF", creator=self.players[0], host=self.players[0], maxPlayers=4,
            gameStatus="ACTIVE", latestUpdate="1000", created="1000",
        )
        for seat, player in enumerate(self.players):
            GamePlayer.objects.create(game=self.game, player=player, seat_order=seat, is_current=seat == 0)
        self.request = RequestFactory().post("/")
        self.request.user = self.players[0]

    def end_game(self, rows, winners):
        with patch("django_q.tasks.async_task") as notify:
            with self.captureOnCommitCallbacks(execute=True):
                self.game.presenter().endGame(self.request, [],
                    [{**row, "left": row.get("left", False)} for row in rows], self.game.id, winnerSeats=winners)
        return notify.call_args.args[2]

    def test_result_notifications_keep_engine_order_and_shared_places(self):
        rows = [
            {"seat": 2, "place": 1, "points": 12},
            {"seat": 0, "place": 2, "points": 8},
            {"seat": 3, "place": 2, "points": 8},
            {"seat": 1, "place": 4, "points": 5},
        ]
        self.assertEqual(self.end_game(rows, [2]), [
            ["player2", "1st - Congratulations!", 0],
            ["player0", "Joint 2nd", 1],
            ["player3", "Joint 2nd", 1],
            ["player1", "4th", 3],
        ])
        self.assertEqual(list(self.game.players.filter(winner=True).values_list("seat_order", flat=True)), [2])

    def test_complete_top_tie_has_no_winner_and_keeps_lower_standings(self):
        rows = [
            {"seat": 0, "place": 1, "points": 12},
            {"seat": 2, "place": 1, "points": 12},
            {"seat": 3, "place": 3, "points": 8},
            {"seat": 1, "place": 4, "points": 5},
        ]
        self.assertEqual(self.end_game(rows, []), [
            ["player0", "Draw", 0], ["player2", "Draw", 0],
            ["player3", "3rd", 2], ["player1", "4th", 3],
        ])
        self.assertFalse(self.game.players.filter(winner=True).exists())

    def test_departed_vp_leader_is_left_in_notifications_and_all_finished_views(self):
        rows = [
            {"seat": 2, "place": 1, "points": 20},
            {"seat": 0, "place": 2, "points": 12},
            {"seat": 3, "place": 3, "points": 8},
            {"seat": 1, "place": 4, "points": 5},
        ]
        departed = self.game.players.get(seat_order=2)
        departed.is_missing = True
        departed.save(update_fields=["is_missing"])
        standings = gameplay.final_standings(rows, [0, 1, 3])
        results = self.end_game(standings, [0])
        self.assertEqual(results[0], ["player0", "1st - Congratulations!", 0])
        self.assertEqual(results[-1], ["player2", "Left", 3])

        entry = {"kind": "resign", "seat": 2, "time": 1}
        state = {"config": {}, "timeline": [entry], "log": []}
        self.game.gameData = json.dumps(state)
        self.game.gameStatus = "FINISHED"
        native_view = {"over": True, "winner": 2, "standings": rows}
        def native_result(*args):
            view = {**native_view}
            return {"view": view, "departed": [2], "rows": [{"kind": "start"}, {"kind": "resign"}],
                    "views": [{"over": False}, view]}
        with patch("PPF.rules_engine.run", side_effect=native_result), \
             patch("PPF.rules_engine.history", side_effect=native_result), \
             patch("PPF.rules_engine.replay", side_effect=native_result):
            live = json.loads(gameplay.projection(self.game, 0))
            history = gameplay.history(self.game, self.players[0])["view"]
            replay = gameplay.replay_data(self.game, self.players[0])["views"][-1]
        for view in [live, history, replay]:
            self.assertEqual(view["winner"], 0)
            self.assertEqual(view["standings"], standings)
