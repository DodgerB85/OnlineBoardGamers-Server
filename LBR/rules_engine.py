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
STORAGE_VERSION = 2
HISTORY_SLOT = 24
# Engine order of availableMonuments; the bitmask keeps it without strings.
STORAGE_MONUMENTS = ("RG", "RB", "GB", "KR", "KG", "KB")
PENDING_KINDS = ("treasure", "monument", "warOrder", "warSupport", "revoltSupport")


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


def _colour_code(value):
    return lbr_history.COLOURS.index(value) if value in lbr_history.COLOURS else -1


def _monument_code(value):
    return lbr_history.MONUMENT_TYPES.index(value) if value in lbr_history.MONUMENT_TYPES else -1


def _pack_conflict(conflict):
    if not isinstance(conflict, dict):
        return conflict
    flags = (1 if conflict.get("attackerSent") else 0) | (2 if conflict.get("defenderSent") else 0)
    return [
        _colour_code(conflict.get("colour")),
        int(conflict.get("attacker", 0)),
        int(conflict.get("attackerPos", -1)),
        int(conflict.get("defender", 0)),
        int(conflict.get("defenderPos", -1)),
        int(conflict.get("attackerSupport", 0)),
        int(conflict.get("defenderSupport", 0)),
        flags,
    ]


def _pack_pending(pending):
    if pending is None:
        return 0
    if not isinstance(pending, dict):
        return pending
    kind_code = PENDING_KINDS.index(pending.get("kind")) if pending.get("kind") in PENDING_KINDS else -1
    colour = pending.get("colour")
    colour_code = _colour_code(colour) if colour is not None else -1
    keep = [
        value for value in pending.get("keepOptions") or []
        if isinstance(value, int) and not isinstance(value, bool)
    ]
    offers = []
    for offer in pending.get("offers") or []:
        if not isinstance(offer, dict):
            continue
        types = [
            _monument_code(kind) for kind in offer.get("types") or []
        ]
        offers.append([
            int(offer.get("at", -1)),
            types,
        ])
    at = pending.get("at")
    take = pending.get("takeCount")
    return [
        kind_code,
        int(pending.get("seat", 0)),
        colour_code,
        keep,
        offers,
        int(at) if isinstance(at, int) and not isinstance(at, bool) else -1,
        int(take) if isinstance(take, int) and not isinstance(take, bool) else -1,
    ]


def _pack_war(war):
    if war is None:
        return 0
    if not isinstance(war, dict):
        return war
    conflicts = [
        _pack_conflict(conflict)
        for conflict in war.get("conflicts") or []
        if isinstance(conflict, dict)
    ]
    return [
        int(war.get("at", -1)),
        _colour_code(war.get("placedColour")),
        conflicts,
    ]


def _pack_revolt(revolt):
    if revolt is None:
        return 0
    return _pack_conflict(revolt)


def _pack_standings(standings):
    if standings is None:
        return 0
    if not isinstance(standings, dict):
        return standings
    rows = []
    for row in standings.get("rows") or []:
        if not isinstance(row, dict):
            continue
        scores = row.get("scores") if isinstance(row.get("scores"), dict) else {}
        rows.append([
            int(row.get("seat", -1)),
            int(row.get("score", 0)),
            int(row.get("treasures", 0)),
            int(row.get("total", 0)),
            int(scores.get("R", 0) or 0),
            int(scores.get("B", 0) or 0),
            int(scores.get("G", 0) or 0),
            int(scores.get("K", 0) or 0),
        ])
    winners = [
        int(seat) for seat in standings.get("winners") or []
        if isinstance(seat, int) and not isinstance(seat, bool)
    ]
    return [rows, winners]


def _pack(state):
    """Encode the engine position as a compact numeric positional tuple."""
    state = state if isinstance(state, dict) else {}
    history = state.get("history")
    if not isinstance(history, list):
        history = []
    elif any(isinstance(row, dict) for row in history):
        history = lbr_history.encode_history(history)

    def sparse_tiles(values):
        if not isinstance(values, list):
            return []
        return [
            index * 8 + int(value)
            for index, value in enumerate(values)
            if isinstance(value, int) and not isinstance(value, bool) and value
        ]

    def sparse_leaders(values):
        if not isinstance(values, list):
            return []
        cells = []
        for index, cell in enumerate(values):
            if not isinstance(cell, dict):
                continue
            colour = _colour_code(cell.get("c"))
            seat = cell.get("s", 0)
            if colour < 0 or not isinstance(seat, int) or isinstance(seat, bool):
                cells.append(-1)
                continue
            cells.append(index * 16 + colour * 4 + seat)
        return cells

    def sparse_bools(values):
        if not isinstance(values, list):
            return []
        return [
            index for index, value in enumerate(values)
            if value
        ]

    players = []
    for player in state.get("players") or []:
        if not isinstance(player, dict):
            continue
        hand = player.get("hand") if isinstance(player.get("hand"), dict) else {}
        score = player.get("score") if isinstance(player.get("score"), dict) else {}
        leaders = player.get("leaders") if isinstance(player.get("leaders"), dict) else {}
        leader_slots = []
        for colour in lbr_history.COLOURS:
            value = leaders.get(colour)
            leader_slots.append(value if isinstance(value, int) and not isinstance(value, bool) else -1)
        players.append(
            [int(hand.get(colour, 0) or 0) for colour in lbr_history.COLOURS]
            + [int(score.get(colour, 0) or 0) for colour in lbr_history.COLOURS]
            + [int(player.get("treasures", 0) or 0), int(player.get("catastrophes", 0) or 0)]
            + leader_slots
        )

    bag = state.get("bag") if isinstance(state.get("bag"), dict) else {}
    map_name = state.get("map", "default")
    map_code = rfLBR.MAP_NAMES.index(map_name) if map_name in rfLBR.MAP_NAMES else -1
    monuments = []
    for monument in state.get("monuments") or []:
        if not isinstance(monument, dict):
            continue
        at = monument.get("at")
        kind = _monument_code(monument.get("t"))
        if not isinstance(at, int) or isinstance(at, bool) or kind < 0:
            monuments.append(-1)
        else:
            monuments.append(at * len(lbr_history.MONUMENT_TYPES) + kind)
    available_mask = 0
    for kind in state.get("availableMonuments") or []:
        if kind in STORAGE_MONUMENTS:
            available_mask |= 1 << STORAGE_MONUMENTS.index(kind)

    display_names = state.get("displayNames")
    last_action_id = state.get("lastActionID")
    follow_up = state.get("followUp")
    return [
        STORAGE_VERSION,
        state.get("v", RULES_VERSION),
        int(state.get("numSeats", 0) or 0),
        map_code,
        int(bool(state.get("finishRound", False))),
        sparse_tiles(state.get("tiles")),
        sparse_leaders(state.get("leaders")),
        sparse_bools(state.get("treasures")),
        sparse_bools(state.get("catastrophes")),
        int(state.get("unification", -1)),
        monuments,
        available_mask,
        players,
        [int(bag.get(colour, 0) or 0) for colour in lbr_history.COLOURS],
        state.get("bagCount"),
        int(state.get("activeSeat", 0) or 0),
        int(state.get("actionsUsed", 0) or 0),
        int(state.get("turnNumber", 1) or 1),
        _pack_pending(state.get("pending")),
        0 if follow_up is None else follow_up,
        _pack_war(state.get("war")),
        _pack_revolt(state.get("revolt")),
        int(bool(state.get("gameOver", False))),
        _pack_standings(state.get("standings")),
        history,
        0 if display_names is None else display_names,
        0 if last_action_id is None else last_action_id,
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


def _optional(value):
    if value is None or (isinstance(value, int) and not isinstance(value, bool) and value == 0):
        return None
    return value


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


def _unpack_conflict(packed, num_seats):
    if not isinstance(packed, (list, tuple)) or len(packed) != 8:
        raise _invalid_position()
    colour = _require_int(packed[0], 0, len(lbr_history.COLOURS) - 1)
    flags = _require_int(packed[7], 0, 3)
    return {
        "colour": lbr_history.COLOURS[colour],
        "attacker": _require_int(packed[1], 0, num_seats - 1),
        "attackerPos": _require_int(packed[2], 0, CELLS - 1),
        "defender": _require_int(packed[3], 0, num_seats - 1),
        "defenderPos": _require_int(packed[4], 0, CELLS - 1),
        "attackerSupport": _require_int(packed[5], 0, 255),
        "defenderSupport": _require_int(packed[6], 0, 255),
        "attackerSent": bool(flags & 1),
        "defenderSent": bool(flags & 2),
    }


def _unpack_pending(packed, num_seats):
    if not isinstance(packed, (list, tuple)) or len(packed) != 7:
        raise _invalid_position()
    kind_code = _require_int(packed[0], 0, len(PENDING_KINDS) - 1)
    seat = _require_int(packed[1], 0, num_seats - 1)
    colour_code = _require_int(packed[2], -1, len(lbr_history.COLOURS) - 1)
    if not isinstance(packed[3], list):
        raise _invalid_position()
    keep_options = [_require_int(value, 0, CELLS - 1) for value in packed[3]]
    if not isinstance(packed[4], list):
        raise _invalid_position()
    offers = []
    for offer in packed[4]:
        if not isinstance(offer, (list, tuple)) or len(offer) != 2:
            raise _invalid_position()
        at = _require_int(offer[0], 0, CELLS - 1)
        if not isinstance(offer[1], list):
            raise _invalid_position()
        types = [
            lbr_history.MONUMENT_TYPES[_require_int(kind, 0, len(lbr_history.MONUMENT_TYPES) - 1)]
            for kind in offer[1]
        ]
        offers.append({"at": at, "types": types})
    at = _require_int(packed[5], -1, CELLS - 1)
    take_count = _require_int(packed[6], -1, 255)
    pending = {"kind": PENDING_KINDS[kind_code], "seat": seat}
    if colour_code >= 0:
        pending["colour"] = lbr_history.COLOURS[colour_code]
    if keep_options:
        pending["keepOptions"] = keep_options
    if offers:
        pending["offers"] = offers
    if at >= 0:
        pending["at"] = at
    if take_count >= 0:
        pending["takeCount"] = take_count
    return pending


def _unpack_war(packed, num_seats):
    if not isinstance(packed, (list, tuple)) or len(packed) != 3:
        raise _invalid_position()
    at = _require_int(packed[0], 0, CELLS - 1)
    colour = _require_int(packed[1], 0, len(lbr_history.COLOURS) - 1)
    if not isinstance(packed[2], list):
        raise _invalid_position()
    conflicts = [_unpack_conflict(conflict, num_seats) for conflict in packed[2]]
    return {
        "at": at,
        "placedColour": lbr_history.COLOURS[colour],
        "conflicts": conflicts,
    }


def _unpack_standings(packed, num_seats):
    if not isinstance(packed, (list, tuple)) or len(packed) != 2:
        raise _invalid_position()
    if not isinstance(packed[0], list) or not isinstance(packed[1], list):
        raise _invalid_position()
    rows = []
    for row in packed[0]:
        if not isinstance(row, (list, tuple)) or len(row) != 8:
            raise _invalid_position()
        rows.append({
            "seat": _require_int(row[0], 0, num_seats - 1),
            "score": _require_int(row[1], 0),
            "treasures": _require_int(row[2], 0),
            "total": _require_int(row[3], 0),
            "scores": {
                colour: _require_int(row[4 + index], 0)
                for index, colour in enumerate(lbr_history.COLOURS)
            },
        })
    winners = [_require_int(seat, 0, num_seats - 1) for seat in packed[1]]
    return {"rows": rows, "winners": winners}


def _unpack(packed):
    if not isinstance(packed, list) or len(packed) != 30 or packed[0] != STORAGE_VERSION:
        raise EngineError("The saved position has an unsupported format.")
    (
        _, version, num_seats, map_code, finish_round, tiles, leaders, treasures,
        catastrophes, unification, monuments, available_mask, players, bag,
        bag_count, active_seat, actions_used, turn_number, pending, follow_up, war,
        revolt, game_over, standings, history, display_names, last_action_id, seed,
        rng, start_player,
    ) = packed
    version = _require_int(version, 0)
    num_seats = _require_int(num_seats, 2, 4)
    map_code = _require_int(map_code, 0, len(rfLBR.MAP_NAMES) - 1)
    finish_round = _require_flag(finish_round)
    if not isinstance(tiles, list):
        raise _invalid_position()
    state = {
        "v": version,
        "numSeats": num_seats,
        "map": rfLBR.MAP_NAMES[map_code],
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
        "pending": None,
        "followUp": None,
        "war": None,
        "revolt": None,
        "gameOver": _require_flag(game_over),
        "standings": None,
        "history": _validate_history(history, num_seats),
    }
    seen = set()
    for item in tiles:
        code = _require_int(item, 0, (CELLS - 1) * 8 + 5)
        index, value = divmod(code, 8)
        if value < 1 or value > 5 or index in seen:
            raise _invalid_position()
        seen.add(index)
        state["tiles"][index] = value
    if not isinstance(leaders, list):
        raise _invalid_position()
    seen = set()
    for item in leaders:
        code = _require_int(item, 0, (CELLS - 1) * 16 + 15)
        index, rest = divmod(code, 16)
        colour, seat = divmod(rest, 4)
        if seat >= num_seats or index in seen:
            raise _invalid_position()
        seen.add(index)
        state["leaders"][index] = {"s": seat, "c": lbr_history.COLOURS[colour]}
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
    for item in monuments:
        code = _require_int(item, 0, (CELLS - 1) * len(lbr_history.MONUMENT_TYPES) + len(lbr_history.MONUMENT_TYPES) - 1)
        at, kind = divmod(code, len(lbr_history.MONUMENT_TYPES))
        state["monuments"].append({"t": lbr_history.MONUMENT_TYPES[kind], "at": at})
    available_mask = _require_int(available_mask, 0, (1 << len(STORAGE_MONUMENTS)) - 1)
    state["availableMonuments"] = [
        kind for index, kind in enumerate(STORAGE_MONUMENTS)
        if available_mask & (1 << index)
    ]
    if not isinstance(players, list) or len(players) != num_seats:
        raise _invalid_position()
    for row in players:
        if not isinstance(row, (list, tuple)) or len(row) != 14:
            raise _invalid_position()
        hand = {
            colour: _require_int(row[index], 0, 255)
            for index, colour in enumerate(lbr_history.COLOURS)
        }
        score = {
            colour: _require_int(row[4 + index], 0, 255)
            for index, colour in enumerate(lbr_history.COLOURS)
        }
        slots = {}
        for index, colour in enumerate(lbr_history.COLOURS):
            value = _require_int(row[10 + index], -1, CELLS - 1)
            slots[colour] = None if value == -1 else value
        state["players"].append({
            "hand": hand,
            "score": score,
            "treasures": _require_int(row[8], 0, 255),
            "catastrophes": _require_int(row[9], 0, 255),
            "leaders": slots,
        })
    if not isinstance(bag, list) or len(bag) != 4:
        raise _invalid_position()
    state["bag"] = {
        colour: _require_int(bag[index], 0, 255)
        for index, colour in enumerate(lbr_history.COLOURS)
    }
    if bag_count is not None:
        state["bagCount"] = _require_int(bag_count, 0)
    pending = _optional(pending)
    if pending is not None:
        state["pending"] = _unpack_pending(pending, num_seats)
    follow_up = _optional(follow_up)
    if follow_up is not None:
        if not isinstance(follow_up, (dict, list)):
            raise _invalid_position()
        state["followUp"] = follow_up
    war = _optional(war)
    if war is not None:
        state["war"] = _unpack_war(war, num_seats)
    revolt = _optional(revolt)
    if revolt is not None:
        state["revolt"] = _unpack_conflict(revolt, num_seats)
    standings = _optional(standings)
    if standings is not None:
        state["standings"] = _unpack_standings(standings, num_seats)
    display_names = _optional(display_names)
    if display_names is not None:
        if not isinstance(display_names, (dict, list)):
            raise _invalid_position()
        state["displayNames"] = display_names
    last_action_id = _optional(last_action_id)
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


def _stored_packed(stored):
    if not isinstance(stored, str):
        raise EngineError("The saved position is not valid.")
    try:
        raw = safe_gzip_decompress(bytearray(base64.b64decode(stored))).decode("utf-8")
        packed = json.loads(raw)
    except (TypeError, ValueError, UnicodeDecodeError, IndexError, KeyError, AttributeError, OverflowError) as error:
        raise EngineError("The saved position is not valid.") from error
    if not isinstance(packed, list) or len(packed) != 30 or packed[0] != STORAGE_VERSION:
        raise EngineError("The saved position has an unsupported format.")
    return packed


def inspect_stored(stored):
    """Return the compact stored tuple for admin debugging."""
    packed = _stored_packed(stored)
    _unpack(packed)
    return packed


def dump(state):
    """Store the engine position as gzip+base64 of a compact positional tuple."""
    raw = json.dumps(_pack(state), separators=(",", ":")).encode("utf-8")
    return base64.b64encode(gzip.compress(raw, compresslevel=9, mtime=0)).decode("ascii")


def load(stored):
    return _unpack(_stored_packed(stored))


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
