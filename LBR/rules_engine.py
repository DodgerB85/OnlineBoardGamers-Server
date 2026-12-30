"""Server-side Land Between Rivers rules binding.

The donor engine in ``LBR/engine`` is the single rules source. The thin
``lbr-web`` adapter is compiled for Django as ``LBR/lbr_rules.so`` and for the
browser as WebAssembly. History rows use the compact storage shape at this
boundary; the adapter keeps its keyed-object shape internally.
"""

import base64
import gzip
import json
import secrets

from django.utils.translation import gettext

from Lobby.sharedFunctions.safeCompression import safe_gzip_decompress
from LBR import LBRconstants as rfLBR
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
    ]


def _invalid_position():
    return EngineError("The saved position is not valid.")


def _require_int(value, low=None, high=None):
    if isinstance(value, bool) or not isinstance(value, int):
        raise _invalid_position()
    if low is not None and value < low:
        raise _invalid_position()
    if high is not None and value > high:
        raise _invalid_position()
    return value


def _require_flag(value):
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    raise _invalid_position()


def _validate_history(history, num_seats):
    if not isinstance(history, list):
        raise _invalid_position()
    rows = []
    no_params = {"pass", "endTurn", "declineMonument", "leave", "rewind", "refresh"}
    required_params = {
        "start", "tile", "leader", "withdraw", "cat", "swap", "treasure",
        "warOrder", "support", "monument", "war", "revolt", "evict", "kick",
    }
    for entry in history:
        if not isinstance(entry, (list, tuple)) or not 3 <= len(entry) <= 4:
            raise _invalid_position()
        code = _require_int(entry[0])
        event = rfLBR.HISTORY_EVENT_NAMES.get(code)
        if event is None:
            raise _invalid_position()
        seat = _require_int(entry[1], -1, num_seats - 1)
        delta = _require_int(entry[2], 0)
        row = [code, seat, delta]
        params = entry[3] if len(entry) == 4 else None
        if params is None:
            if event in required_params:
                raise _invalid_position()
        else:
            if not isinstance(params, list) or event in no_params:
                raise _invalid_position()
            if event == "monument":
                if len(params) != 2:
                    raise _invalid_position()
                _require_int(params[0], 0, CELLS - 1)
                _require_int(params[1], 0, len(lbr_history.MONUMENT_TYPES) - 1)
            elif event in ("tile", "leader"):
                if len(params) < 2 or len(params) > 3:
                    raise _invalid_position()
                _require_int(params[0], 0, 3)
                _require_int(params[1], 0, CELLS - 1)
                if len(params) == 3:
                    _require_int(params[2], 1, 2)
            elif event == "withdraw":
                if len(params) != 1:
                    raise _invalid_position()
                _require_int(params[0], 0, 3)
            elif event == "cat":
                if len(params) != 1:
                    raise _invalid_position()
                _require_int(params[0], 0, CELLS - 1)
            elif event == "swap":
                if len(params) != 4:
                    raise _invalid_position()
                for value in params:
                    _require_int(value, 0, 255)
            elif event == "start":
                if not params:
                    raise _invalid_position()
                _require_int(params[0], 0, 4)
                for value in params[1:]:
                    _require_int(value, 0, 255)
            elif event == "treasure":
                if not 1 <= len(params) <= 2:
                    raise _invalid_position()
                _require_int(params[0], 0, CELLS - 1)
                if len(params) == 2:
                    if not isinstance(params[1], list):
                        raise _invalid_position()
                    for cell in params[1]:
                        _require_int(cell, 0, CELLS - 1)
            elif event == "warOrder":
                if len(params) != 1:
                    raise _invalid_position()
                _require_int(params[0], 0, 3)
            elif event == "support":
                if len(params) != 2:
                    raise _invalid_position()
                _require_int(params[0], 0, 255)
                _require_int(params[1], 0, 3)
            elif event in ("war", "revolt"):
                if len(params) not in (3, 4):
                    raise _invalid_position()
                _require_int(params[0], 0, 3)
                _require_int(params[1], -1, num_seats - 1)
                _require_int(params[2], 0, CELLS - 1)
                if len(params) == 4:
                    if not isinstance(params[3], list):
                        raise _invalid_position()
                    for cell in params[3]:
                        _require_int(cell, 0, CELLS - 1)
            elif event == "evict":
                if len(params) != 3:
                    raise _invalid_position()
                _require_int(params[0], 0, num_seats - 1)
                _require_int(params[1], 0, 3)
                _require_int(params[2], 0, CELLS - 1)
            elif event == "kick":
                if len(params) != 1:
                    raise _invalid_position()
                _require_int(params[0], 0, num_seats - 1)
            row.append(params)
        rows.append(row)
    return rows


def _unpack(packed):
    if not isinstance(packed, list) or len(packed) != 30 or packed[0] != STORAGE_VERSION:
        raise EngineError("The saved position has an unsupported format.")
    (
        _, version, num_seats, map_name, finish_round, tiles, leaders, treasures,
        catastrophes, unification, monuments, available_monuments, players, bag,
        bag_count, active_seat, actions_used, turn_number, pending, follow_up, war,
        revolt, game_over, standings, history, display_names, last_action_id, seed,
        rng, start_player,
    ) = packed
    version = _require_int(version, 0)
    num_seats = _require_int(num_seats, 2, 4)
    if not isinstance(map_name, str) or map_name not in rfLBR.MAP_NAMES:
        raise _invalid_position()
    finish_round = _require_flag(finish_round)
    if not isinstance(tiles, list):
        raise _invalid_position()
    state = {
        "v": version,
        "numSeats": num_seats,
        "map": map_name,
        "finishRound": finish_round,
        "tiles": [0] * CELLS,
        "leaders": [None] * CELLS,
        "treasures": [False] * CELLS,
        "catastrophes": [False] * CELLS,
        "unification": _require_int(unification, -1, CELLS - 1),
        "monuments": [],
        "availableMonuments": [],
        "players": [],
        "bag": {},
        "activeSeat": _require_int(active_seat, 0, num_seats - 1),
        "actionsUsed": _require_int(actions_used, 0, 2),
        "turnNumber": _require_int(turn_number, 1),
        "pending": pending,
        "followUp": follow_up,
        "war": war,
        "revolt": revolt,
        "gameOver": _require_flag(game_over),
        "standings": standings,
        "history": _validate_history(history, num_seats),
    }
    seen = set()
    for item in tiles:
        if not isinstance(item, (list, tuple)) or len(item) != 2:
            raise _invalid_position()
        index = _require_int(item[0], 0, CELLS - 1)
        value = _require_int(item[1], 0, 5)
        if index in seen:
            raise _invalid_position()
        seen.add(index)
        state["tiles"][index] = value
    if not isinstance(leaders, list):
        raise _invalid_position()
    seen = set()
    for item in leaders:
        if not isinstance(item, (list, tuple)) or len(item) != 3:
            raise _invalid_position()
        index = _require_int(item[0], 0, CELLS - 1)
        colour = item[1]
        seat = _require_int(item[2], 0, num_seats - 1)
        if colour not in lbr_history.COLOURS or index in seen:
            raise _invalid_position()
        seen.add(index)
        state["leaders"][index] = {"s": seat, "c": colour}
    for key in ("treasures", "catastrophes"):
        values = treasures if key == "treasures" else catastrophes
        if not isinstance(values, list):
            raise _invalid_position()
        seen = set()
        for index in values:
            index = _require_int(index, 0, CELLS - 1)
            if index in seen:
                raise _invalid_position()
            seen.add(index)
            state[key][index] = True
    if not isinstance(monuments, list):
        raise _invalid_position()
    for monument in monuments:
        if not isinstance(monument, dict):
            raise _invalid_position()
        at = _require_int(monument.get("at"), 0, CELLS - 1)
        kind = monument.get("t")
        if kind not in lbr_history.MONUMENT_TYPES:
            raise _invalid_position()
        state["monuments"].append({"t": kind, "at": at})
    if not isinstance(available_monuments, list):
        raise _invalid_position()
    for kind in available_monuments:
        if kind not in lbr_history.MONUMENT_TYPES:
            raise _invalid_position()
        state["availableMonuments"].append(kind)
    if not isinstance(players, list) or len(players) != num_seats:
        raise _invalid_position()
    for row in players:
        if not isinstance(row, (list, tuple)) or len(row) != 14:
            raise _invalid_position()
        hand = {colour: _require_int(row[index], 0, 255) for index, colour in enumerate(("R", "B", "G", "K"))}
        score = {colour: _require_int(row[4 + index], 0, 255) for index, colour in enumerate(("R", "B", "G", "K"))}
        slots = {colour: row[10 + index] for index, colour in enumerate(("R", "B", "G", "K"))}
        for value in slots.values():
            if value is not None:
                _require_int(value, 0, CELLS - 1)
        state["players"].append({
            "hand": hand,
            "score": score,
            "treasures": _require_int(row[8], 0, 255),
            "catastrophes": _require_int(row[9], 0, 255),
            "leaders": slots,
        })
    if not isinstance(bag, list) or len(bag) != 4:
        raise _invalid_position()
    state["bag"] = {colour: _require_int(bag[index], 0, 255) for index, colour in enumerate(("R", "B", "G", "K"))}
    if bag_count is not None:
        state["bagCount"] = _require_int(bag_count, 0)
    if pending is not None:
        if not isinstance(pending, dict) or not isinstance(pending.get("kind"), str):
            raise _invalid_position()
        _require_int(pending.get("seat"), 0, num_seats - 1)
    if follow_up is not None and not isinstance(follow_up, (dict, list)):
        raise _invalid_position()
    if war is not None and not isinstance(war, dict):
        raise _invalid_position()
    if revolt is not None and not isinstance(revolt, dict):
        raise _invalid_position()
    if standings is not None and not isinstance(standings, dict):
        raise _invalid_position()
    if display_names is not None:
        if not isinstance(display_names, (dict, list)):
            raise _invalid_position()
        state["displayNames"] = display_names
    if last_action_id is not None:
        if not isinstance(last_action_id, str):
            raise _invalid_position()
        state["lastActionID"] = last_action_id
    if seed is not None:
        state["seed"] = _require_int(seed, 0)
    if rng is not None:
        state["rng"] = _require_int(rng, 0)
    if start_player is not None:
        state["startPlayer"] = _require_int(start_player, 0, num_seats - 1)
    return state


def dump(state):
    """Store the engine position as gzip+base64 of a compact positional tuple."""
    raw = json.dumps(_pack(state), separators=(",", ":")).encode("utf-8")
    return base64.b64encode(gzip.compress(raw, compresslevel=9, mtime=0)).decode("ascii")


def load(stored):
    if not isinstance(stored, str):
        raise EngineError("The saved position is not valid.")
    try:
        raw = safe_gzip_decompress(bytearray(base64.b64decode(stored))).decode("utf-8")
        return _unpack(json.loads(raw))
    except EngineError:
        raise
    except (TypeError, ValueError, UnicodeDecodeError, IndexError, KeyError, AttributeError, OverflowError) as error:
        raise EngineError("The saved position is not valid.") from error


def _engine_result(raw):
    try:
        result = json.loads(raw)
    except (TypeError, ValueError) as error:
        raise EngineError("The rules engine returned an invalid response.") from error
    if not isinstance(result, dict):
        raise EngineError("The rules engine returned an invalid response.")
    return result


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
    state = _engine_result(raw)
    if "error" in state:
        raise EngineError(state["error"])
    _compact_state(state)
    if display_names:
        state["displayNames"] = display_names
    return state


def apply_actions(state, seat, actions):
    result = _engine_result(_extension().apply_actions(json.dumps(_engine_state(state)), int(seat), json.dumps(actions)))
    if "error" in result:
        raise EngineError(result["error"])
    new_state = result.get("state")
    if not isinstance(new_state, dict):
        raise EngineError("The rules engine returned an invalid position.")
    return _compact_state(new_state)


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
    projected = _engine_result(raw)
    if "error" in projected:
        raise EngineError(projected["error"])
    return _compact_state(projected)


def replay(state, pov, ai_seats=(), can_play_ai=False, reveal_scores=False):
    seats = visible_seats(pov, ai_seats, can_play_ai)
    raw = _engine_result(_extension().replay(json.dumps(_engine_state(state)), int(pov), json.dumps(seats), bool(reveal_scores)))
    if "error" in raw:
        raise EngineError(raw["error"])
    _compact_state(raw)
    for position in raw.get("positions", []):
        position.pop("history", None)
    return raw


def finish(state, reason="lastPlayer"):
    finished = _engine_result(_extension().finish(json.dumps(_engine_state(state)), reason))
    if "error" in finished:
        raise EngineError(finished["error"])
    return _compact_state(finished)


def standings(state):
    result = _engine_result(_extension().standings(json.dumps(state)))
    if "error" in result:
        raise EngineError(result["error"])
    return result
