"""HLC factory collapse must not shift components off the right/bottom edge.

The collapse removes fully empty rows and columns, which can be in the middle
of the expanded canvas. A single global shift leaves anything to the right of
an interior gap too far right, and the renderer then wraps those squares round
to the next row (the "dealership wrapped around" bug).
"""

import shutil
import subprocess
import unittest
from pathlib import Path

from django.test import SimpleTestCase

REPO_ROOT = Path(__file__).resolve().parents[1]

# Loads the real HLC reference and factory scripts, builds a 12x3 factory with
# a gap at x=1..7 and a Torino dealership at x=8, then collapses it.
SCRIPT = r"""
const fs = require("fs")
const vm = require("vm")
const ctx = {
  gettext: (s) => s,
  _: {},
  $: () => ({}),
  M: {},
  V: {},
  C: {},
  global: {},
  console,
}
vm.createContext(ctx)
vm.runInContext(fs.readFileSync("HLC/static/HLC/JS/HLCreference.js", "utf8"), ctx)
vm.runInContext(fs.readFileSync("HLC/static/HLC/JS/HLCfactory.js", "utf8"), ctx)

const f = new ctx.Factory()
f.width = 12
f.height = 3
f.factoryCoords = new Array(36).fill(ctx.OUT_OF_BOUNDS)
f.factoryCoords[0] = ctx.ARROW_DESIGN_A_SQ
f.factoryExpansions = []
f.mainFactoryIndex = 0
f.mainFactoryRotation = 0
f.mainFactoryFlipped = 0
f.factoryComponents = [
  [ctx.DEALERSHIP_RED_TORINO, 8, 0, 0, [0, 0, 0, 0, 0], [-1, -1, -1], -1, 0],
  [ctx.ARROW_DESIGN_A, 0, 0, 0, [], -1],
]
const data = ctx.getComponentModelFromName(ctx.DEALERSHIP_RED_TORINO)
for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) f.factoryCoords[x + 8 + y * f.width] = data[x + y * 4]

f.collapseFactoryAfterExpansion()
const tor = f.factoryComponents.find((c) => c[0] === ctx.DEALERSHIP_RED_TORINO)
const x = tor[1] % f.width
const y = Math.floor(tor[1] / f.width)
if (f.width !== 5 || f.height !== 3) throw new Error("bad collapse size: " + f.width + "x" + f.height)
if (x + 4 > f.width || y + 3 > f.height) throw new Error("dealership out of bounds: " + x + "," + y)
console.log("PASS")
"""


class HLCFactoryCollapseTests(SimpleTestCase):
    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_collapse_keeps_components_inside_factory_when_empty_columns_are_interior(self):
        result = subprocess.run(
            ["node", "-"],
            input=SCRIPT,
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("PASS", result.stdout)
