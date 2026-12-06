"""Server-side Land Between Rivers rules binding.

The Rust crate in ``LBR/engine`` is the single rules source. It is compiled
for Django as ``LBR/lbr_rules.so`` and for the browser as WebAssembly.
"""

import json
import secrets

try:
    from . import lbr_rules as _native
except ImportError:  # pragma: no cover - deployment/build mistake
    _native = None

RULES_VERSION = _native.rules_version() if _native else 2


class EngineError(Exception):
    pass


def _extension():
    if _native is None:
        raise EngineError("The LBR rules extension is not built. Run LBR/engine/build_native.sh.")
    return _native


def load(state_json):
    try:
        state = json.loads(state_json) if isinstance(state_json, str) else state_json
    except (TypeError, ValueError) as error:
        raise EngineError("The saved position is not valid JSON.") from error
    if not isinstance(state, dict):
        raise EngineError("The saved position is not a position.")
    return state


def new_state(num_seats, map_name, finish_round, display_names=None):
    raw = _extension().new_game(
        int(num_seats),
        map_name or "default",
        bool(finish_round),
        secrets.randbits(63),
        "",
    )
    state = load(raw)
    if "error" in state:
        raise EngineError(state["error"])
    if display_names:
        state["displayNames"] = display_names
    return state


def prepare(state):
    """Give an older position the private seed and bag order it now needs."""
    state = load(state)
    if state.get("seed") is not None and isinstance(state.get("bagOrder"), list):
        return state
    prepared = load(_extension().prepare(json.dumps(state), secrets.randbits(63)))
    if "error" in prepared:
        raise EngineError(prepared["error"])
    return prepared


def apply_actions(state, seat, actions):
    result = load(_extension().apply_actions(json.dumps(state), int(seat), json.dumps(actions)))
    if "error" in result:
        raise EngineError(result["error"])
    return result["state"]


def visible_seats(pov, ai_seats, can_play_ai):
    seats = []
    if isinstance(pov, int) and pov >= 0:
        seats.append(pov)
    if can_play_ai:
        seats.extend(seat for seat in ai_seats if seat not in seats)
    return seats


def project(state, pov, ai_seats=(), can_play_ai=False, reveal_scores=False):
    seats = visible_seats(pov, ai_seats, can_play_ai)
    raw = _extension().project(json.dumps(state), int(pov), json.dumps(seats), bool(reveal_scores))
    projected = load(raw)
    if "error" in projected:
        raise EngineError(projected["error"])
    return projected


def replay(state, pov, ai_seats=(), can_play_ai=False, reveal_scores=False):
    seats = visible_seats(pov, ai_seats, can_play_ai)
    raw = load(_extension().replay(json.dumps(state), int(pov), json.dumps(seats), bool(reveal_scores)))
    if "error" in raw:
        raise EngineError(raw["error"])
    return raw


def finish(state, reason="lastPlayer"):
    finished = load(_extension().finish(json.dumps(state), reason))
    if "error" in finished:
        raise EngineError(finished["error"])
    return finished


def standings(state):
    result = load(_extension().standings(json.dumps(state)))
    if "error" in result:
        raise EngineError(result["error"])
    return result
