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

# The seat that acts for whoever must act: a practice game, and the server itself.
SERVER = -2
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


def _with_legacy_rules_switch(state, log_length):
    """Keep old choices replayable while applying the rulebook fixes to future moves."""
    config = state["config"]
    if not isinstance(config, dict):
        return state
    is_current = (config.get("version") or 0) >= 12
    timeline = state.get("timeline")
    chronological = config.get("legacyRulesTimelineBefore")
    if chronological is None:
        chronological = len(timeline) if timeline is not None else log_length
        if is_current:
            chronological = 0
    canonical = config.get("legacyRulesBefore")
    if timeline is not None:
        origins = []
        for index, entry in enumerate(timeline):
            if isinstance(entry, list):
                origins.append(index)
            elif entry["kind"] == "rewind":
                del origins[entry["to"]:]
        canonical = sum(index < chronological for index in origins)
    elif canonical is None:
        canonical = 0 if is_current else log_length
    return {**state, "config": {**config, "legacyRulesBefore": min(canonical, log_length),
                                "legacyRulesTimelineBefore": chronological}}


def load(state_json):
    try:
        state = json.loads(state_json) if isinstance(state_json, str) else state_json
    except (TypeError, ValueError) as error:
        raise EngineError("The saved position is not valid JSON.") from error
    if not isinstance(state, dict) or "config" not in state:
        raise EngineError("The saved position is not a position.")
    if "log" in state:
        state = _with_legacy_skip_switch(state, len(state["log"]))
        return _with_legacy_rules_switch(state, len(state["log"]))
    if "timeline" not in state:
        raise EngineError("The saved position has no log.")
    log, longest_log = [], 0
    for entry in state["timeline"]:
        if isinstance(entry, list):
            log.append(entry[:2])
            longest_log = max(longest_log, len(log))
        elif entry["kind"] == "rewind":
            del log[entry["to"]:]
    state = _with_legacy_skip_switch({**state, "log": log}, longest_log)
    return _with_legacy_rules_switch(state, len(log))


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


def new_state(num_players, scenario, difficulty="normal", setup_draft=False):
    config = {
        "players": int(num_players),
        "scenario": scenario,
        "seed": secrets.randbits(63),
        "difficulty": difficulty,
        "setupDraft": bool(setup_draft),
        "version": RULES_VERSION,
        "legacyRulesBefore": 0,
        "legacyRulesTimelineBefore": 0,
    }
    state = {"config": config, "log": []}
    run(state, -1)  # validates the config
    return state


def run(state, viewer):
    """Replay ``state`` and return ``{view, actor, planners, over, winner, passive, hands}``.

    ``viewer`` is a seat index; a negative value is a spectator. Only ``view`` may reach a
    client: ``actor`` and ``hands`` ([seat, blackmail card] pairs) hold hidden information.
    """
    return decode_result(_extension().run(json.dumps(state["config"]), json.dumps(state["log"]), int(viewer)))


def batch(state, actions, seat, preview):
    """Apply ``actions``. ``entries`` also holds the passes of seats whose blackmail pauses are not armed."""
    return decode_result(_extension().batch(
        json.dumps(state["config"]), json.dumps(state["log"]), json.dumps(actions), seat, preview,
        json.dumps(state.get("blackmailPauses", {})),
    ))


def plan(state, actions, seat):
    """The position a seat's sealed firm plan leads to if it acts first and everyone agrees."""
    return decode_result(_extension().plan(
        json.dumps(state["config"]), json.dumps(state["log"]), json.dumps(actions), seat
    ))


def history(state, entries, seat, admin):
    return decode_result(_extension().history(json.dumps(state["config"]), json.dumps(entries), seat, admin))


def replay(state, entries, seat, admin):
    return decode_result(_extension().replay(json.dumps(state["config"]), json.dumps(entries), seat, admin))
