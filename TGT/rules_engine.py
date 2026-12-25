"""Server-side TGT rules binding.

The Rust crate in ``TGT/engine`` is the single rules source. Its ``python``
feature builds ``TGT/tgt_engine.pyd`` (Windows) or ``TGT/tgt_engine.so``.
"""

import json

try:
    from . import tgt_engine as _native
except ImportError:
    try:
        # The dev container bind-mounts the checkout over /app.
        import tgt_engine as _native
    except ImportError:  # pragma: no cover - deployment/build mistake
        _native = None

RULES_VERSION = _native.rules_version() if _native else 1


class EngineError(Exception):
    pass


def _extension():
    if _native is None:
        raise EngineError(
            "The TGT rules extension is not built. Run TGT/engine/build_native.sh "
            "(Windows: TGT/Compile_Engine.cmd)."
        )
    return _native


def _decode(raw):
    result = json.loads(raw)
    if isinstance(result, dict) and "error" in result:
        raise EngineError(result["error"])
    return result


def new_state(config):
    return _decode(_extension().new_game(json.dumps(config)))


def run(state_json, viewer):
    return _decode(_extension().run(state_json, int(viewer)))


def batch(state_json, actions, seat, preview=False):
    return _decode(_extension().batch(state_json, json.dumps(actions), int(seat), bool(preview)))


def ai_action(state_json, seat=-2):
    return _decode(_extension().ai_action(state_json, int(seat)))["action"]


def ai_search(state_json, seat=-2, sims=128, seed=1):
    return _decode(_extension().ai_search(state_json, int(seat), int(sims), int(seed)))


def ai_turn(state_json, ai_seats, max_actions=500):
    return _decode(_extension().ai_turn(state_json, json.dumps(sorted(ai_seats)), int(max_actions)))


def replay(state_json, viewer=-1):
    return _decode(_extension().replay(state_json, int(viewer)))
