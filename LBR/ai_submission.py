"""Apply a browser AI proposal to the saved position using LBR's client rules."""

import json
import subprocess

from django.conf import settings


STEP_SCRIPT = settings.BASE_DIR / "LBR" / "ai" / "lbr_step.mjs"


def setup_options(game):
    try:
        options = json.loads(game.startingOptions) if game.startingOptions else []
    except ValueError:
        options = []
    map_name = next(
        (option[4:] for option in options if isinstance(option, str) and option.startswith("map:")),
        "default",
    )
    return map_name, "finishRound" in options


def run_step(payload):
    process = subprocess.run(
        [settings.LBR_AI_NODE, str(STEP_SCRIPT)],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=settings.LBR_AI_STEP_TIMEOUT,
        cwd=settings.BASE_DIR,
    )
    if process.returncode:
        raise RuntimeError(f"LBR rules step failed: {process.stderr.strip() or process.stdout.strip()}")
    return json.loads(process.stdout)
