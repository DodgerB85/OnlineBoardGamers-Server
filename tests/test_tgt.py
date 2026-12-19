import hashlib
import json
import tempfile
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from Lobby.models import Game, User
from TGT import gameplay, rules_engine
from TGT import views as tgt_views


def create_post(**overrides):
    data = {
        "gameName": "TGT Test",
        "gameDescription": "",
        "playerNumber": "2",
        "pace": "30",
        "kickoutDuration": "200",
    }
    data.update(overrides)
    return data


class TGTRulesTests(TestCase):
    def test_new_game_and_batch_flow(self):
        saved = rules_engine.new_state(
            {"players": 2, "seed": 12345, "startingOptions": []}
        )
        state_json = json.dumps(saved)
        result = rules_engine.run(state_json, 0)
        self.assertEqual(result["actor"], 0)
        view = result["view"]
        self.assertEqual(len(view["options"]), 6)  # six starting areas on tile 0
        action = view["options"][0]
        preview = rules_engine.batch(state_json, [action], 0, True)
        self.assertTrue(preview["handoff"])
        self.assertEqual(len(saved["log"]), 0)
        moved = rules_engine.batch(state_json, [action], 0, False)
        self.assertEqual(moved["actor"], 1)
        self.assertEqual(moved["view"]["players"][0]["monuments"][0][1], 1)

    def test_wrong_seat_rejected(self):
        saved = rules_engine.new_state({"players": 2, "seed": 7, "startingOptions": []})
        state_json = json.dumps(saved)
        action = rules_engine.run(state_json, 0)["view"]["options"][0]
        with self.assertRaises(rules_engine.EngineError):
            rules_engine.batch(state_json, [action], 1, True)

    def test_replay_returns_one_view_per_action(self):
        saved = rules_engine.new_state({"players": 2, "seed": 99, "startingOptions": []})
        state_json = json.dumps(saved)
        action = rules_engine.run(state_json, 0)["view"]["options"][0]
        saved["log"].append(action)
        state_json = json.dumps(saved)
        replay = rules_engine.replay(state_json, -1)
        self.assertEqual(len(replay["views"]), 2)
        self.assertEqual(replay["views"][1]["players"][0]["monuments"][0][1], 1)

    def test_search_returns_a_legal_action(self):
        saved = rules_engine.new_state({"players": 2, "seed": 12345, "startingOptions": []})
        state_json = json.dumps(saved)
        result = rules_engine.ai_search(state_json, 0, 8, 7)
        self.assertGreater(sum(row["visits"] for row in result["root"]), 0)
        self.assertIn(result["action"], rules_engine.run(state_json, 0)["view"]["options"])

    def test_ai_turn_plays_a_full_game_and_returns_legal_actions(self):
        saved = rules_engine.new_state({"players": 2, "seed": 15, "startingOptions": []})
        state_json = json.dumps(saved)
        action = rules_engine.ai_action(state_json, 0)
        self.assertEqual(action["type"], "first_monument")
        result = rules_engine.ai_turn(state_json, [0, 1], 3000)
        self.assertTrue(result["over"])
        self.assertGreater(result["applied"], 50)
        self.assertIn(result["winner"], (0, 1))


class TGTServerTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="tgtcreator", password="pw")
        self.other = User.objects.create_user(username="tgtother", password="pw")
        self.client.force_login(self.creator)
        # Keep existing seat-order assertions deterministic; the shuffle test
        # below changes this value to the swapped order.
        self.player_order_patcher = patch("TGT.common.random.randint", return_value=1000)
        self.player_order_mock = self.player_order_patcher.start()
        self.addCleanup(self.player_order_patcher.stop)
        response = self.client.post(
            reverse("TGT:createTGTgame"), create_post(player2="tgtother")
        )
        self.assertEqual(response.status_code, 302)
        self.game = Game.objects.get(gameCode="TGT")
        self.assertTrue(self.game.gameStatus == "ACTIVE")
        self.assertEqual(
            list(self.game.players.order_by("seat_order").values_list("player__username", flat=True)),
            ["tgtcreator", "tgtother"],
        )
        gameplay.ensure_state(self.game)

    def latest(self):
        self.game.refresh_from_db()
        return self.game.latestUpdate

    def turn(self, action, actions=None, **extra):
        body = {
            "action": action,
            "gameID": self.game.id,
            "latestUpdate": self.latest(),
            "rulesVersion": rules_engine.RULES_VERSION,
            "actionID": "test-action-1",
            "actions": actions or [],
        }
        body.update(extra)
        return self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(body),
            content_type="application/json",
        )

    def test_show_page_renders(self):
        self.game.refresh_from_db()
        url = reverse("TGT:showTGTgame", args=[self.game.id])
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "init-data")
        self.assertContains(response, "tgt_policy.mjs")
        # Outsider can view but cannot move.
        outsider = User.objects.create_user(username="tgtoutsider", password="pw")
        self.client.force_login(outsider)
        self.assertEqual(self.client.get(url).status_code, 200)

    def test_preview_does_not_save_and_move_does(self):
        self.game.refresh_from_db()
        state = json.loads(self.game.gameData)
        view = rules_engine.run(self.game.gameData, 0)["view"]
        action = view["options"][0]
        old_data = self.game.gameData
        old_latest = self.latest()
        preview = self.turn("preview", [action])
        self.assertEqual(preview.status_code, 200)
        data = preview.json()
        self.assertTrue(data["preview"])
        self.assertTrue(data["handoff"])
        self.game.refresh_from_db()
        self.assertEqual(self.game.gameData, old_data)
        self.assertEqual(self.game.latestUpdate, old_latest)

        moved = self.turn("move", [action])
        self.assertEqual(moved.status_code, 200)
        body = moved.json()
        self.assertEqual(body["actor"], 1)
        self.assertNotEqual(self.latest(), old_latest)
        saved = json.loads(self.game.gameData)
        self.assertEqual(len(saved["log"]), 1)

        # Retry with the same actionID is idempotent.
        again = self.turn("move", [action], actionID="test-action-1", latestUpdate=old_latest)
        self.assertEqual(again.status_code, 200)
        self.assertEqual(len(json.loads(self.game.gameData)["log"]), 1)

    def test_stale_move_rejected(self):
        view = rules_engine.run(self.game.gameData, 0)["view"]
        action = view["options"][0]
        old_latest = self.latest()
        self.assertEqual(self.turn("move", [action]).status_code, 200)
        stale = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(
                {
                    "action": "move",
                    "gameID": self.game.id,
                    "latestUpdate": old_latest,
                    "rulesVersion": rules_engine.RULES_VERSION,
                    "actionID": "stale-1",
                    "actions": [action],
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(stale.status_code, 200)
        self.assertTrue(stale.json().get("syncError"))

    def test_wrong_turn_rejected(self):
        self.client.force_login(self.other)
        view = rules_engine.run(self.game.gameData, 0)["view"]
        response = self.turn("preview", [view["options"][0]])
        self.assertEqual(response.status_code, 403)

    def test_poll_returns_new_position_after_move(self):
        view = rules_engine.run(self.game.gameData, 0)["view"]
        old_latest = self.latest()
        self.assertEqual(self.turn("move", [view["options"][0]]).status_code, 200)
        self.client.force_login(self.other)
        response = self.client.post(
            reverse("TGT:TGTdata", args=[3]),
            json.dumps({"gameID": self.game.id, "latestUpdate": old_latest}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertFalse(data["latest"])
        self.assertEqual(data["actor"], 1)
        self.assertTrue(data["view"]["options"])

    def test_ai_seats_move_through_browser_policy_endpoint(self):
        self.client.force_login(self.creator)
        response = self.client.post(
            reverse("TGT:createTGTgame"),
            create_post(gameName="Solo AI Game", playerNumber="2", player2="", fillWithAi="1"),
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.order_by("-id").first()
        self.assertEqual(game.gameCode, "TGT")
        gameplay.ensure_state(game)
        self.assertEqual(gameplay.seat_names(game), ["tgtcreator", "TGT Bot"])
        self.assertEqual(sorted(gameplay.ai_seats(game)), [1])

        view = rules_engine.run(game.gameData, 0)["view"]
        action = view["options"][0]
        game.refresh_from_db()
        response = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(
                {
                    "action": "move",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "rulesVersion": rules_engine.RULES_VERSION,
                    "actionID": "ai-test-1",
                    "actions": [action],
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["actor"], 1)
        self.assertEqual(data["view"]["options"], [])

        # A non-participant cannot run the bot.
        outsider = User.objects.create_user(username="tgtaioutsider", password="pw")
        self.client.force_login(outsider)
        denied = self.client.post(
            reverse("TGT:TGTdata", args=[4]),
            json.dumps({"gameID": game.id, "latestUpdate": data["latestUpdate"]}),
            content_type="application/json",
        )
        self.assertEqual(denied.status_code, 403)
        self.client.force_login(self.creator)

        # The browser fetches the full saved position and submits the chosen bot action.
        state_response = self.client.post(
            reverse("TGT:TGTdata", args=[4]),
            json.dumps({"gameID": game.id, "latestUpdate": data["latestUpdate"]}),
            content_type="application/json",
        )
        self.assertEqual(state_response.status_code, 200)
        state_json = state_response.json()["state"]
        self.assertEqual(state_response.json().get("actor"), 1)
        self.assertEqual(len(json.loads(state_json)["log"]), 1)
        move = rules_engine.ai_search(state_json, 1, 4, 3)["action"]
        ai_response = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(
                {
                    "action": "aiMove",
                    "gameID": game.id,
                    "latestUpdate": data["latestUpdate"],
                    "rulesVersion": rules_engine.RULES_VERSION,
                    "actionID": "ai-move-1",
                    "move": move,
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(ai_response.status_code, 200)
        after = ai_response.json()
        self.assertNotEqual(after["latestUpdate"], data["latestUpdate"])
        game.refresh_from_db()
        self.assertEqual(len(json.loads(game.gameData)["log"]), 2)
        # The AI seat can chain decisions until the human is on turn.
        guard = 0
        while after["actor"] == 1 and not after["view"]["over"] and guard < 20:
            guard += 1
            latest = after["latestUpdate"]
            state_json = self.client.post(
                reverse("TGT:TGTdata", args=[4]),
                json.dumps({"gameID": game.id, "latestUpdate": latest}),
                content_type="application/json",
            ).json()["state"]
            move = rules_engine.ai_search(state_json, 1, 4, 3 + guard)["action"]
            after = self.client.post(
                reverse("TGT:processTGTturn"),
                json.dumps(
                    {
                        "action": "aiMove",
                        "gameID": game.id,
                        "latestUpdate": latest,
                        "rulesVersion": rules_engine.RULES_VERSION,
                        "actionID": f"ai-move-{guard + 1}",
                        "move": move,
                    }
                ),
                content_type="application/json",
            ).json()
        self.assertIn(after["actor"], (0, None))
        if after["actor"] == 0:
            self.assertTrue(after["view"]["options"])

    def test_ai_move_rejected_on_human_seat(self):
        response = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(
                {
                    "action": "aiMove",
                    "gameID": self.game.id,
                    "latestUpdate": self.latest(),
                    "rulesVersion": rules_engine.RULES_VERSION,
                    "actionID": "human-seat-ai",
                    "move": {},
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)

    def test_ai_move_stale_retry_and_seat_guards(self):
        response = self.client.post(
            reverse("TGT:createTGTgame"),
            create_post(gameName="AI Guard Game", playerNumber="2", player2="", fillWithAi="1"),
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.order_by("-id").first()
        gameplay.ensure_state(game)
        game.refresh_from_db()
        old_latest = game.latestUpdate
        view = rules_engine.run(game.gameData, 0)["view"]
        first = view["options"][0]
        moved = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(
                {
                    "action": "move",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "rulesVersion": rules_engine.RULES_VERSION,
                    "actionID": "ai-guard-human-1",
                    "actions": [first],
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(moved.status_code, 200)
        handed_off = moved.json()
        self.assertEqual(handed_off["actor"], 1)
        game.refresh_from_db()
        ai_latest = game.latestUpdate

        stale_state = self.client.post(
            reverse("TGT:TGTdata", args=[4]),
            json.dumps({"gameID": game.id, "latestUpdate": old_latest}),
            content_type="application/json",
        )
        self.assertEqual(stale_state.status_code, 200)
        self.assertTrue(stale_state.json().get("syncError"))

        state_response = self.client.post(
            reverse("TGT:TGTdata", args=[4]),
            json.dumps({"gameID": game.id, "latestUpdate": ai_latest}),
            content_type="application/json",
        )
        self.assertEqual(state_response.status_code, 200)
        move = rules_engine.ai_search(state_response.json()["state"], 1, 4, 5)["action"]

        stale_move_body = {
            "action": "aiMove",
            "gameID": game.id,
            "latestUpdate": old_latest,
            "rulesVersion": rules_engine.RULES_VERSION,
            "actionID": "ai-stale-1",
            "move": move,
        }
        stale_move = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(stale_move_body),
            content_type="application/json",
        )
        self.assertEqual(stale_move.status_code, 200)
        self.assertTrue(stale_move.json().get("syncError"))
        self.assertEqual(len(json.loads(Game.objects.get(id=game.id).gameData)["log"]), 1)

        valid_body = {
            "action": "aiMove",
            "gameID": game.id,
            "latestUpdate": ai_latest,
            "rulesVersion": rules_engine.RULES_VERSION,
            "actionID": "ai-guard-1",
            "move": move,
        }
        accepted = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(valid_body),
            content_type="application/json",
        )
        self.assertEqual(accepted.status_code, 200)
        after = accepted.json()
        self.assertNotEqual(after["latestUpdate"], ai_latest)
        saved = json.loads(Game.objects.get(id=game.id).gameData)
        self.assertEqual(len(saved["log"]), 2)
        self.assertEqual(saved["receipt"][2], "ai-guard-1")

        retried = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(valid_body),
            content_type="application/json",
        )
        self.assertEqual(retried.status_code, 200)
        self.assertEqual(retried.json()["latestUpdate"], after["latestUpdate"])
        self.assertEqual(len(json.loads(Game.objects.get(id=game.id).gameData)["log"]), 2)

        stale_after = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(
                {
                    "action": "aiMove",
                    "gameID": game.id,
                    "latestUpdate": ai_latest,
                    "rulesVersion": rules_engine.RULES_VERSION,
                    "actionID": "ai-stale-2",
                    "move": move,
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(stale_after.status_code, 200)
        self.assertTrue(stale_after.json().get("syncError"))
        self.assertEqual(len(json.loads(Game.objects.get(id=game.id).gameData)["log"]), 2)

        if after["actor"] == 0:
            wrong_seat = self.client.post(
                reverse("TGT:processTGTturn"),
                json.dumps(
                    {
                        "action": "aiMove",
                        "gameID": game.id,
                        "latestUpdate": after["latestUpdate"],
                        "rulesVersion": rules_engine.RULES_VERSION,
                        "actionID": "ai-guard-human-seat",
                        "move": {"type": "end_turn"},
                    }
                ),
                content_type="application/json",
            )
            self.assertEqual(wrong_seat.status_code, 403)

    def test_practice_game_lets_creator_act_for_both_seats(self):
        User.objects.create_user(username="SHADOW", password="pw")
        response = self.client.post(
            reverse("TGT:createTGTgame"),
            create_post(playerNumber="2", practice="1", player2="Alice"),
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.order_by("-id").first()
        self.assertEqual(game.gameCode, "TGT")
        gameplay.ensure_state(game)
        view = rules_engine.run(game.gameData, -1)["view"]
        actor = view["actor"]
        action = rules_engine.run(game.gameData, actor)["view"]["options"][0]
        response = self.client.post(
            reverse("TGT:processTGTturn"),
            json.dumps(
                {
                    "action": "move",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "rulesVersion": rules_engine.RULES_VERSION,
                    "actionID": "practice-1",
                    "actions": [action],
                }
            ),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["actor"], 1)
        self.assertTrue(data["view"]["options"])

    def test_player_seats_are_shuffled_by_player_order_seed(self):
        self.player_order_mock.return_value = 1001
        User.objects.create_user(username="tgtother2", password="pw")
        response = self.client.post(
            reverse("TGT:createTGTgame"), create_post(player2="tgtother2")
        )
        self.assertEqual(response.status_code, 302)
        game = Game.objects.order_by("-id").first()
        self.assertNotEqual(game.id, self.game.id)
        self.assertEqual(game.playerOrderSeed, 1001)
        self.assertEqual(
            list(game.players.order_by("seat_order").values_list("player__username", flat=True)),
            ["tgtother2", "tgtcreator"],
        )
        gameplay.ensure_state(game)
        self.assertEqual(gameplay.viewer_for_user(game, self.creator), 1)
        result = rules_engine.run(game.gameData, -1)
        self.assertEqual(result["actor"], 0)

    def test_ai_weights_prefer_player_count_override(self):
        per_count = "TGT/ai/tgt_weights_3p.bin"
        with patch.object(tgt_views.finders, "find", side_effect=lambda path: path == per_count):
            self.assertEqual(tgt_views._ai_weights_path(3), per_count)
        default = "TGT/ai/tgt_weights.bin"
        with patch.object(tgt_views.finders, "find", side_effect=lambda path: path == default):
            self.assertEqual(tgt_views._ai_weights_path(3), default)
        with patch.object(tgt_views.finders, "find", return_value=None):
            self.assertIsNone(tgt_views._ai_weights_path(4))

    def test_ai_weights_info_adds_version_query(self):
        with tempfile.NamedTemporaryFile(delete=False) as handle:
            handle.write(b"test-weights")
            path = handle.name
        try:
            with patch.object(tgt_views.finders, "find", return_value=path):
                info = tgt_views._ai_weights_info(3)
            expected = hashlib.sha256(b"test-weights").hexdigest()[:12]
            self.assertEqual(info["weightsFile"], "tgt_weights_3p.bin")
            self.assertEqual(info["weightsVersion"], expected)
            self.assertIn(f"?v={expected}", info["weights"])
        finally:
            import os
            os.unlink(path)
