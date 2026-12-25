"""Server-side PPF rules binding.

The Rust crate in ``PPF/engine`` is the single rules source. Its ``python``
feature builds ``PPF/ppf_engine.so`` (``PPF/engine/build_native.sh``).

A saved position holds the private config and timeline. Older positions have
only a log of seat/action pairs. The current line is derived from the timeline
for the native engine, and the deck seed never leaves the server.
"""

import json
import secrets

from PPF.PPFconstants import canonical_optional_rules

try:
    from . import ppf_engine as _native
except ImportError:
    try:
        # The dev container bind-mounts the checkout over /app.
        import ppf_engine as _native
    except ImportError:  # pragma: no cover - deployment/build mistake
        _native = None

RULES_VERSION = _native.rules_version() if _native else 1


class EngineError(Exception):
    pass


def _extension():
    if _native is None:
        raise EngineError("The PPF rules extension is not built. Run PPF/engine/build_native.sh, or PPF/Compile_Engine.cmd on Windows.")
    return _native


def load(state_json):
    try:
        state = json.loads(state_json) if isinstance(state_json, str) else state_json
    except (TypeError, ValueError) as error:
        raise EngineError("The saved position is not valid JSON.") from error
    if not isinstance(state, dict) or "config" not in state:
        raise EngineError("The saved position is not a position.")
    if "log" in state:
        return state
    if "timeline" not in state:
        raise EngineError("The saved position has no log.")
    log = []
    for entry in state["timeline"]:
        if isinstance(entry, list):
            log.append(entry[:2])
        elif entry["kind"] == "rewind":
            del log[entry["to"]:]
    return {**state, "log": log}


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


def new_state(num_seats, optional_rules=()):
    config = {"players": int(num_seats), "seed": secrets.randbits(63)}
    config.update({rule: True for rule in canonical_optional_rules(optional_rules)})
    state = {"config": config, "log": []}
    run(state, -1)  # validates the config
    return state


def run(state, viewer):
    """Replay ``state`` and return ``{view, actor, over, winner, deck, passive}``.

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
