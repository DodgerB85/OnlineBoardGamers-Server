"""Apply a browser AI proposal to the saved position using LBR's client rules."""

import json
import logging
import shutil
import subprocess

from django.conf import settings

logger = logging.getLogger(__name__)

STEP_SCRIPT = settings.BASE_DIR / "LBR" / "ai" / "lbr_step.mjs"
node_logged = False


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
    global node_logged
    if not node_logged:
        node_logged = True
        logger.info("LBR AI node: LBR_AI_NODE=%r resolves to %r", settings.LBR_AI_NODE, shutil.which(settings.LBR_AI_NODE))
    try:
        process = subprocess.run(
            [settings.LBR_AI_NODE, str(STEP_SCRIPT)],
            input=json.dumps(payload),
            capture_output=True,
            text=True,
            timeout=settings.LBR_AI_STEP_TIMEOUT,
            cwd=settings.BASE_DIR,
        )
    except OSError as error:
        raise RuntimeError(
            f"LBR_AI_NODE {settings.LBR_AI_NODE!r} could not run: {error}. Set it to 'node' or unset it."
        ) from error
    if process.returncode:
        raise RuntimeError(f"LBR rules step failed: {process.stderr.strip() or process.stdout.strip()}")
    return json.loads(process.stdout)
