from django.test import SimpleTestCase

from JCS import rules_engine


class JCSRulesUpgradeTests(SimpleTestCase):
    def test_existing_timeline_pins_both_upgrade_boundaries(self):
        state = rules_engine.load({"config": {"version": 11}, "timeline": [[0, "done", 1], [1, "done", 2]]})
        self.assertEqual(state["config"]["legacyRulesBefore"], 2)
        self.assertEqual(state["config"]["legacyRulesTimelineBefore"], 2)
        state["timeline"].append([2, "done", 3])
        state.pop("log")
        self.assertEqual(rules_engine.load(state)["config"]["legacyRulesBefore"], 2)

    def test_rewind_keeps_historical_rules_but_new_branch_uses_fixed_rules(self):
        config = {"version": 11, "legacyRulesBefore": 2, "legacyRulesTimelineBefore": 2}
        timeline = [[0, "done", 1], [1, "done", 2], {"kind": "rewind", "to": 1}, [2, "done", 3]]
        state = rules_engine.load({"config": config, "timeline": timeline})
        self.assertEqual(state["config"]["legacyRulesBefore"], 1)
        self.assertEqual(state["config"]["legacyRulesTimelineBefore"], 2)
        self.assertEqual(state["log"], [[0, "done"], [2, "done"]])

    def test_current_games_do_not_replay_choices_with_legacy_rules(self):
        state = rules_engine.load({"config": {"version": 12}, "log": [[0, "done"]]})
        self.assertEqual(state["config"]["legacyRulesBefore"], 0)
        self.assertEqual(state["config"]["legacyRulesTimelineBefore"], 0)
