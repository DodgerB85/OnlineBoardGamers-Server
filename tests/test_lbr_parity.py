import json
import shutil
import subprocess
import unittest

from django.conf import settings
from django.test import SimpleTestCase

from LBR import rules_engine

NODE_SCRIPT = """
import { initEngine, applyAction } from "./LBR/vueLBR/src/js/LBRrules.js";
await initEngine();
let input = "";
for await (const chunk of process.stdin) input += chunk;
const request = JSON.parse(input);
let current = request.state;
for (const step of request.steps) {
	const result = applyAction(current, step.seat, step.action);
	if (result.error) {
		process.stdout.write(JSON.stringify({ error: result.error }));
		process.exit(0);
	}
	current = result.state;
}
process.stdout.write(JSON.stringify(current));
"""


@unittest.skipUnless(shutil.which("node"), "node is required for the Wasm parity check")
class NativeWasmParityTests(SimpleTestCase):
    def test_the_same_position_and_actions_produce_the_same_state(self):
        state = rules_engine.new_state(3, "the-fork", True)
        # The browser never receives the private deal or RNG state. A single
        # pass does not draw, so the public position stays comparable.
        state.pop("seed", None)
        state.pop("rng", None)
        steps = [{"seat": 0, "action": {"type": "pass"}}]
        self.assert_native_wasm_match(state, steps)

    def test_leaderless_groups_allow_scoring_and_leader_placement(self):
        state = rules_engine.new_state(2, "default", False)
        state.pop("seed", None)
        state.pop("rng", None)
        state["tiles"] = [0] * len(state["tiles"])
        state["treasures"] = [False] * len(state["treasures"])
        state["tiles"][3 * 16 + 5] = 1
        state["tiles"][3 * 16 + 7] = 1
        leader_pos = 4 * 16 + 5
        state["leaders"][leader_pos] = {"s": 0, "c": "G"}
        state["players"][0]["leaders"]["G"] = leader_pos
        state["players"][0]["hand"]["G"] = 1
        pos = 3 * 16 + 6
        for kind, colour in [("placeTile", "G"), ("placeLeader", "R")]:
            with self.subTest(kind=kind):
                steps = [{"seat": 0, "action": {"type": kind, "colour": colour, "pos": pos}}]
                result = self.assert_native_wasm_match(state, steps)
                if kind == "placeTile":
                    self.assertEqual(result["players"][0]["score"]["G"], 1)
                else:
                    self.assertEqual(result["leaders"][pos], {"s": 0, "c": "R"})

    def assert_native_wasm_match(self, state, steps):
        native = rules_engine.apply_actions(state, 0, [step["action"] for step in steps])

        process = subprocess.run(
            ["node", "--input-type=module", "-e", NODE_SCRIPT],
            input=json.dumps({"state": state, "steps": steps}),
            capture_output=True,
            text=True,
            cwd=settings.BASE_DIR,
            timeout=60,
        )
        self.assertEqual(process.returncode, 0, process.stderr)
        wasm = json.loads(process.stdout)
        self.assertNotIn("error", wasm)
        self.assertEqual(wasm, native)
        return native
