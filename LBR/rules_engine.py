"""Server-side Land Between Rivers rules binding.

The donor engine in ``LBR/engine`` is the single rules source. The thin
``lbr-web`` adapter is compiled for Django as ``LBR/lbr_rules.so`` and for the
browser as WebAssembly. History rows use the compact storage shape at this
boundary; the adapter keeps its older keyed-object shape internally.
"""

import base64
import gzip
import json
import secrets

from django.utils.translation import gettext

from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from LBR import history as lbr_history

try:
    from . import lbr_rules as _native
except ImportError:  # pragma: no cover - deployment/build mistake
    _native = None

RULES_VERSION = _native.rules_version() if _native else 3


class EngineError(Exception):
    pass


class RulesVersionError(EngineError):
    """The saved position was produced by a different rules version."""


def require_version(state):
    saved = state.get("v")
    if saved != RULES_VERSION:
        raise RulesVersionError(
            gettext(
                "This saved game uses rules version %(saved)s, but this server runs rules version %(current)s."
            )
            % {"saved": saved if saved is not None else "unknown", "current": RULES_VERSION}
        )


def _extension():
    if _native is None:
        raise EngineError(
            "The LBR rules extension is not built. Run LBR/engine/lbr-web/build_native.sh "
            "(Windows: LBR/Compile_Engine.cmd)."
        )
    return _native


def dump(state):
    """Store the engine position as gzip+base64 JSON with a stable header."""
    raw = json.dumps(state, separators=(",", ":")).encode("utf-8")
    return base64.b64encode(gzip.compress(raw, compresslevel=9, mtime=0)).decode("ascii")


def load(state_json):
    try:
        if isinstance(state_json, str):
            text = state_json.lstrip()
            if text.startswith("{"):
                state = json.loads(text)
            else:
                raw = safe_gzip_decompress(bytearray(base64.b64decode(text))).decode("utf-8")
                state = json.loads(raw)
        else:
            state = state_json
    except (TypeError, ValueError, UnicodeDecodeError) as error:
        raise EngineError("The saved position is not valid JSON.") from error
    if not isinstance(state, dict):
        raise EngineError("The saved position is not a position.")
    return state


def _engine_state(state):
    history = state.get("history")
    if not isinstance(history, list):
        return state
    return {**state, "history": lbr_history.decode_history(history)}


def _compact_state(state):
    if isinstance(state, dict) and isinstance(state.get("history"), list):
        state["history"] = lbr_history.encode_history(state["history"])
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
    _compact_state(state)
    if display_names:
        state["displayNames"] = display_names
    return state


def apply_actions(state, seat, actions):
    result = load(_extension().apply_actions(json.dumps(_engine_state(state)), int(seat), json.dumps(actions)))
    if "error" in result:
        raise EngineError(result["error"])
    return _compact_state(result["state"])


def visible_seats(pov, ai_seats, can_play_ai):
    seats = []
    if isinstance(pov, int) and pov >= 0:
        seats.append(pov)
    if can_play_ai:
        seats.extend(seat for seat in ai_seats if seat not in seats)
    return seats


def project(state, pov, ai_seats=(), can_play_ai=False, reveal_scores=False):
    seats = visible_seats(pov, ai_seats, can_play_ai)
    raw = _extension().project(json.dumps(_engine_state(state)), int(pov), json.dumps(seats), bool(reveal_scores))
    projected = load(raw)
    if "error" in projected:
        raise EngineError(projected["error"])
    return _compact_state(projected)


def replay(state, pov, ai_seats=(), can_play_ai=False, reveal_scores=False):
    seats = visible_seats(pov, ai_seats, can_play_ai)
    raw = load(_extension().replay(json.dumps(_engine_state(state)), int(pov), json.dumps(seats), bool(reveal_scores)))
    if "error" in raw:
        raise EngineError(raw["error"])
    _compact_state(raw)
    for position in raw.get("positions", []):
        position.pop("history", None)
    return raw


def finish(state, reason="lastPlayer"):
    finished = load(_extension().finish(json.dumps(_engine_state(state)), reason))
    if "error" in finished:
        raise EngineError(finished["error"])
    return _compact_state(finished)


def standings(state):
    result = load(_extension().standings(json.dumps(state)))
    if "error" in result:
        raise EngineError(result["error"])
    return result
