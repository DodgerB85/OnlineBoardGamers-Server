"""Server-side JCS rules binding.

The Rust crate in ``JCS/engine`` is the single rules source. Its ``python``
feature builds ``JCS/jcs_engine.so`` (``JCS/engine/build_native.sh``).

A saved position holds the private config and timeline. A fresh position has
only a log of seat/action pairs. The current line is derived from the timeline
for the native engine, and the seed never leaves the server.
"""

import json
import secrets

try:
    from . import jcs_engine as _native
except ImportError:
    try:
        # The dev container bind-mounts the checkout over /app.
        import jcs_engine as _native
    except ImportError:  # pragma: no cover - deployment/build mistake
        _native = None

RULES_VERSION = _native.rules_version() if _native else 1


class EngineError(Exception):
    pass


def _extension():
    if _native is None:
        raise EngineError("The JCS rules extension is not built. Run JCS/engine/build_native.sh, or JCS/Compile_Engine.cmd on Windows.")
    return _native


def _with_legacy_skip_switch(state, longest_log):
    """Old saves skipped Madras and China; use the fixed order past the longest log they ever had.

    A rewind never moves the switch: the history replays rewound moves too, under the order they were made in.
    """
    config = state["config"]
    if not isinstance(config, dict) or config.get("version") is not None or "legacySkipBefore" in config:
        return state
    return {**state, "config": {**config, "legacySkipBefore": longest_log}}


def load(state_json):
    try:
        state = json.loads(state_json) if isinstance(state_json, str) else state_json
    except (TypeError, ValueError) as error:
        raise EngineError("The saved position is not valid JSON.") from error
    if not isinstance(state, dict) or "config" not in state:
        raise EngineError("The saved position is not a position.")
    if "log" in state:
        return _with_legacy_skip_switch(state, len(state["log"]))
    if "timeline" not in state:
        raise EngineError("The saved position has no log.")
    log, longest_log = [], 0
    for entry in state["timeline"]:
        if isinstance(entry, list):
            log.append(entry[:2])
            longest_log = max(longest_log, len(log))
        elif entry["kind"] == "rewind":
            del log[entry["to"]:]
    return _with_legacy_skip_switch({**state, "log": log}, longest_log)


def timeline(state):
    if "timeline" in state:
        return state["timeline"]
    return [[seat, choice, None] for seat, choice in state["log"]]


def dump(state):
    if "timeline" in state:
        state = {key: value for key, value in state.items() if key != "log"}
    return json.dumps(state, separators=(",", ":"))


def decode_result(response):
    result = json.loads(response)
    if "error" in result:
        raise EngineError(result["error"])
    return result


def new_state(num_players, scenario, difficulty="normal"):
    config = {
        "players": int(num_players),
        "scenario": scenario,
        "seed": secrets.randbits(63),
        "difficulty": difficulty,
        "version": RULES_VERSION,
    }
    state = {"config": config, "log": []}
    run(state, -1)  # validates the config
    return state


def run(state, viewer):
    """Replay ``state`` and return ``{view, actor, over, winner, passive}``.

    ``viewer`` is a seat index; a negative value is a spectator.
    """
    return decode_result(_extension().run(json.dumps(state["config"]), json.dumps(state["log"]), int(viewer)))


def batch(state, actions, seat, preview):
    return decode_result(_extension().batch(
        json.dumps(state["config"]), json.dumps(state["log"]), json.dumps(actions), seat, preview
    ))


def history(state, entries, seat, admin):
    return decode_result(_extension().history(json.dumps(state["config"]), json.dumps(entries), seat, admin))


def replay(state, entries, seat, admin):
    return decode_result(_extension().replay(json.dumps(state["config"]), json.dumps(entries), seat, admin))
