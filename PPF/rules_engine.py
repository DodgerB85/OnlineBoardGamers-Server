"""Server-side PPF rules binding.

The Rust crate in ``PPF/engine`` is the single rules source. Its ``python``
feature builds ``PPF/ppf_engine.so`` (``PPF/engine/build_native.sh``).

A saved position is ``{"config": {...}, "log": [[seat, action], ...]}``.
The config holds the deck seed, so it never leaves the server: clients only
receive the per-seat ``view`` from :func:`run`.
"""

import json
import secrets

try:
    from . import ppf_engine as _native
except ImportError:  # pragma: no cover - deployment/build mistake
    _native = None

RULES_VERSION = _native.rules_version() if _native else 1


class EngineError(Exception):
    pass


def _extension():
    if _native is None:
        raise EngineError("The PPF rules extension is not built. Run PPF/engine/build_native.sh.")
    return _native


def load(state_json):
    try:
        state = json.loads(state_json) if isinstance(state_json, str) else state_json
    except (TypeError, ValueError) as error:
        raise EngineError("The saved position is not valid JSON.") from error
    if not isinstance(state, dict) or "config" not in state or "log" not in state:
        raise EngineError("The saved position is not a position.")
    return state


def new_state(num_seats, optional_rules=()):
    config = {"players": int(num_seats), "seed": secrets.randbits(63)}
    config.update({rule: True for rule in optional_rules})
    state = {"config": config, "log": []}
    run(state, -1)  # validates the config
    return state


def run(state, viewer):
    """Replay ``state`` and return ``{view, actor, over, winner, deck, passive}``.

    ``viewer`` is a seat index; a negative value is a spectator.
    """
    result = json.loads(_extension().run(json.dumps(state["config"]), json.dumps(state["log"]), int(viewer)))
    if "error" in result:
        raise EngineError(result["error"])
    return result
