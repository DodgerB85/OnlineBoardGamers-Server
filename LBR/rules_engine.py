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
CELLS = 176
STORAGE_VERSION = 1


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


def _pack(state):
    """Encode the engine position as a compact positional tuple."""
    state = state if isinstance(state, dict) else {}
    history = state.get("history")
    if not isinstance(history, list):
        history = []
    elif any(isinstance(row, dict) for row in history):
        history = lbr_history.encode_history(history)
    replay = state.get("replay")
    fallback_replay = None
    if replay:
        history = lbr_history.hydrate_from_replay(history, replay)
        if lbr_history.replay_steps(history) != replay:
            fallback_replay = replay

    def sparse_tiles(values):
        if not isinstance(values, list):
            return []
        return [[index, value] for index, value in enumerate(values) if value]

    def sparse_leaders(values):
        if not isinstance(values, list):
            return []
        cells = []
        for index, cell in enumerate(values):
            if isinstance(cell, dict):
                cells.append([index, cell.get("c", "R"), int(cell.get("s", 0) or 0)])
        return cells

    def sparse_bools(values):
        if not isinstance(values, list):
            return []
        return [index for index, value in enumerate(values) if value]

    players = []
    for player in state.get("players") or []:
        if not isinstance(player, dict):
            continue
        hand = player.get("hand") if isinstance(player.get("hand"), dict) else {}
        score = player.get("score") if isinstance(player.get("score"), dict) else {}
        leaders = player.get("leaders") if isinstance(player.get("leaders"), dict) else {}
        players.append(
            [int(hand.get(colour, 0) or 0) for colour in ("R", "B", "G", "K")]
            + [int(score.get(colour, 0) or 0) for colour in ("R", "B", "G", "K")]
            + [int(player.get("treasures", 0) or 0), int(player.get("catastrophes", 0) or 0)]
            + [leaders.get(colour) for colour in ("R", "B", "G", "K")]
        )
    bag = state.get("bag") if isinstance(state.get("bag"), dict) else {}
    return [
        STORAGE_VERSION,
        state.get("v", RULES_VERSION),
        int(state.get("numSeats", 0) or 0),
        state.get("map", "default"),
        int(bool(state.get("finishRound", False))),
        sparse_tiles(state.get("tiles")),
        sparse_leaders(state.get("leaders")),
        sparse_bools(state.get("treasures")),
        sparse_bools(state.get("catastrophes")),
        int(state.get("unification", -1)),
        state.get("monuments") or [],
        state.get("availableMonuments") or [],
        players,
        [int(bag.get(colour, 0) or 0) for colour in ("R", "B", "G", "K")],
        state.get("bagCount"),
        int(state.get("activeSeat", 0) or 0),
        int(state.get("actionsUsed", 0) or 0),
        int(state.get("turnNumber", 1) or 1),
        state.get("pending"),
        state.get("followUp"),
        state.get("war"),
        state.get("revolt"),
        int(bool(state.get("gameOver", False))),
        state.get("standings"),
        history,
        state.get("displayNames"),
        state.get("lastActionID"),
        state.get("seed"),
        state.get("rng"),
        state.get("startPlayer"),
        fallback_replay,
    ]


def _unpack(packed):
    if not isinstance(packed, list) or len(packed) != 31 or packed[0] != STORAGE_VERSION:
        raise EngineError("The saved position has an unsupported format.")
    (
        _, version, num_seats, map_name, finish_round, tiles, leaders, treasures,
        catastrophes, unification, monuments, available_monuments, players, bag,
        bag_count, active_seat, actions_used, turn_number, pending, follow_up, war,
        revolt, game_over, standings, history, display_names, last_action_id, seed,
        rng, start_player, fallback_replay,
    ) = packed
    state = {
        "v": version,
        "numSeats": int(num_seats),
        "map": map_name or "default",
        "finishRound": bool(finish_round),
        "tiles": [0] * CELLS,
        "leaders": [None] * CELLS,
        "treasures": [False] * CELLS,
        "catastrophes": [False] * CELLS,
        "unification": int(unification),
        "monuments": monuments or [],
        "availableMonuments": available_monuments or [],
        "players": [],
        "bag": {},
        "activeSeat": int(active_seat),
        "actionsUsed": int(actions_used),
        "turnNumber": int(turn_number),
        "pending": pending,
        "followUp": follow_up,
        "war": war,
        "revolt": revolt,
        "gameOver": bool(game_over),
        "standings": standings,
        "history": history or [],
    }
    for index, value in tiles:
        if 0 <= int(index) < CELLS:
            state["tiles"][int(index)] = int(value)
    for index, colour, seat in leaders:
        if 0 <= int(index) < CELLS:
            state["leaders"][int(index)] = {"s": int(seat), "c": colour}
    for index in treasures:
        if 0 <= int(index) < CELLS:
            state["treasures"][int(index)] = True
    for index in catastrophes:
        if 0 <= int(index) < CELLS:
            state["catastrophes"][int(index)] = True
    for row in players or []:
        if not isinstance(row, list) or len(row) < 14:
            raise EngineError("The saved position has an invalid player entry.")
        state["players"].append({
            "hand": {colour: int(row[index] or 0) for index, colour in enumerate(("R", "B", "G", "K"))},
            "score": {colour: int(row[4 + index] or 0) for index, colour in enumerate(("R", "B", "G", "K"))},
            "treasures": int(row[8] or 0),
            "catastrophes": int(row[9] or 0),
            "leaders": {colour: row[10 + index] for index, colour in enumerate(("R", "B", "G", "K"))},
        })
    if not isinstance(bag, list) or len(bag) < 4:
        raise EngineError("The saved position has an invalid bag.")
    state["bag"] = {colour: int(bag[index] or 0) for index, colour in enumerate(("R", "B", "G", "K"))}
    if bag_count is not None:
        state["bagCount"] = int(bag_count)
    if display_names is not None:
        state["displayNames"] = display_names
    if last_action_id is not None:
        state["lastActionID"] = last_action_id
    if seed is not None:
        state["seed"] = seed
    if rng is not None:
        state["rng"] = rng
    if start_player is not None:
        state["startPlayer"] = start_player
    if fallback_replay:
        state["replay"] = fallback_replay
    return state


def dump(state):
    """Store the engine position as gzip+base64 of a compact positional tuple."""
    raw = json.dumps(_pack(state), separators=(",", ":")).encode("utf-8")
    return base64.b64encode(gzip.compress(raw, compresslevel=9, mtime=0)).decode("ascii")


def load(state_json):
    try:
        if isinstance(state_json, str):
            text = state_json.lstrip()
            if text.startswith("{"):
                state = json.loads(text)
            elif text.startswith("["):
                state = _unpack(json.loads(text))
            else:
                raw = safe_gzip_decompress(bytearray(base64.b64decode(text))).decode("utf-8")
                value = json.loads(raw)
                state = _unpack(value) if isinstance(value, list) else value
        elif isinstance(state_json, list):
            state = _unpack(state_json)
        else:
            state = state_json
    except EngineError:
        raise
    except (TypeError, ValueError, UnicodeDecodeError, IndexError, KeyError) as error:
        raise EngineError("The saved position is not valid JSON.") from error
    if not isinstance(state, dict):
        raise EngineError("The saved position is not a position.")
    return state


def _engine_state(state):
    history = state.get("history")
    engine_state = state
    if isinstance(history, list):
        engine_state = {**state, "history": lbr_history.decode_history(history)}
    if not engine_state.get("replay") and isinstance(history, list):
        replay = lbr_history.replay_steps(history)
        if replay:
            engine_state = {**engine_state, "replay": replay}
    return engine_state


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
