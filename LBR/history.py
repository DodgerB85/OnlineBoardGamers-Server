"""Compact LBR history rows.

Stored rows are oldest-first arrays [event, playerIndex, deltaSeconds, params?].
Single-value params are packed into one integer; variable cell lists stay small
lists. The Rust adapter speaks keyed-object rows internally, so the server and
browser encode/decode at that boundary. Keep this codec in step with
LBR/vueLBR/src/js/LBRhistory.js.
"""

import time

from LBR import LBRconstants as rfLBR

COLOURS = ["R", "B", "G", "K"]
MONUMENT_TYPES = ["RB", "KG", "KB", "KR", "GB", "RG"]
OVER_REASONS = ["bag", "treasures", "lastPlayer"]
DECISION_EVENTS = {
    "tile", "leader", "withdraw", "cat", "swap", "treasure",
    "declineMonument", "monument", "warOrder", "support", "pass", "endTurn",
}
NORMAL_EVENTS = {"tile", "leader", "withdraw", "cat", "swap", "pass", "endTurn"}
PENDING_EVENTS = {
    "treasure", "monument", "declineMonument", "warOrder", "support",
    "war", "revolt", "evict",
}
SYSTEM_EVENTS = {"start", "kick", "leave", "rewind"}


def _number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _bag(value):
    if isinstance(value, (list, tuple)):
        return [int(value[index]) if index < len(value) and _number(value[index]) else 0 for index in range(4)]
    if isinstance(value, dict):
        return [int(value.get(colour, 0) or 0) for colour in COLOURS]
    return [0, 0, 0, 0]


def _bag_dict(values):
    return {colour: int(values[index]) for index, colour in enumerate(COLOURS)}


def _colour_index(value):
    return COLOURS.index(value) if value in COLOURS else 0


def _colour_name(value):
    return COLOURS[value] if isinstance(value, int) and 0 <= value < len(COLOURS) else "R"


def _monument_index(value):
    return MONUMENT_TYPES.index(value) if value in MONUMENT_TYPES else 0


def _monument_name(value):
    return MONUMENT_TYPES[value] if isinstance(value, int) and 0 <= value < len(MONUMENT_TYPES) else ""


def _pack_tile(colour, pos, conflict=0):
    return (int(pos) << 4) | (_colour_index(colour) << 2) | conflict


def _unpack_tile(packed):
    pos = packed >> 4
    colour = _colour_name((packed >> 2) & 3)
    conflict = packed & 3
    return colour, pos, conflict


def _pack_swap(values):
    return values[0] | (values[1] << 8) | (values[2] << 16) | (values[3] << 24)


def _unpack_swap(packed):
    return [(packed >> (8 * index)) & 255 for index in range(4)]


def _pack_conflict(colour, loser, pos):
    return (int(pos) << 5) | ((int(loser) + 1) << 2) | _colour_index(colour)


def _unpack_conflict(packed):
    colour = _colour_name(packed & 3)
    loser = ((packed >> 2) & 7) - 1
    pos = packed >> 5
    return colour, loser, pos


def event_name(entry):
    """Return the event/action name for a compact or keyed row."""
    if isinstance(entry, (list, tuple)):
        code = entry[0] if entry else None
        if isinstance(code, str):
            return code
        return rfLBR.HISTORY_EVENT_NAMES.get(code, str(code))
    if isinstance(entry, dict):
        return entry.get("a", "")
    return ""


def entry_seat(entry):
    if isinstance(entry, (list, tuple)):
        return int(entry[1]) if len(entry) > 1 and isinstance(entry[1], int) else -1
    if isinstance(entry, dict):
        return int(entry.get("s", -1)) if isinstance(entry.get("s"), int) else -1
    return -1


def entry_delta(entry):
    if isinstance(entry, (list, tuple)):
        return max(0, int(entry[2])) if len(entry) > 2 and _number(entry[2]) else 0
    if isinstance(entry, dict):
        if _number(entry.get("_dt")):
            return max(0, int(entry["_dt"]))
        if _number(entry.get("ts")):
            return max(0, int(entry["ts"]))
        if _number(entry.get("t")):
            return max(0, int(entry["t"]))
    return 0


def elapsed_delta(history, created, count=None):
    """Seconds from the newest counted row's time to now."""
    rows = history[:count] if count is not None else history
    used = 0
    for entry in rows:
        if isinstance(entry, (list, tuple)):
            used += entry_delta(entry)
        elif isinstance(entry, dict):
            if _number(entry.get("_dt")):
                used += max(0, int(entry["_dt"]))
            elif _number(entry.get("ts")):
                used = max(used, int(entry["ts"]))
            elif _number(entry.get("t")):
                used = max(used, int(entry["t"]))
    try:
        base = int(int(created) / 1000)
    except (TypeError, ValueError):
        base = int(time.time())
    elapsed = max(0, int(time.time()) - base)
    return max(0, elapsed - used)


def over_reason(entry):
    if isinstance(entry, (list, tuple)):
        code = entry[0] if entry else None
        if isinstance(code, int) and code in rfLBR.HIST_OVER_REASONS:
            return rfLBR.HIST_OVER_REASONS[code]
        params = entry[3] if len(entry) > 3 else None
        if isinstance(params, list) and params:
            value = params[0]
            if isinstance(value, int) and 0 <= value < len(OVER_REASONS):
                return OVER_REASONS[value]
            if isinstance(value, str):
                return value
        if isinstance(params, int) and 0 <= params < len(OVER_REASONS):
            return OVER_REASONS[params]
        return ""
    if isinstance(entry, dict):
        return entry.get("r", "")
    return ""


def encode_entry(entry, delta=0):
    """Convert one keyed (or already compact) row to a compact row."""
    if isinstance(entry, (list, tuple)):
        if event_name(entry) == "refresh":
            return None
        row = [entry[0] if entry else rfLBR.HIST_START, entry[1] if len(entry) > 1 else -1, int(delta)]
        if len(entry) > 3 and entry[3] is not None:
            row.append(entry[3])
        return row
    if not isinstance(entry, dict):
        return None
    action = entry.get("a", "")
    if action == "refresh":
        return None
    seat = int(entry.get("s", -1))
    if action == "over":
        reason = entry.get("r")
        code = rfLBR.HIST_OVER_CODES.get(reason, rfLBR.HIST_OVER_BAG)
        return [code, seat, int(delta)]
    params = None
    if action == "start":
        n = entry.get("n")
        hands = entry.get("h")
        if _number(n):
            params = int(n)
        elif isinstance(hands, list) and hands:
            params = len(hands)
    elif action in ("tile", "leader"):
        conflict = 1 if entry.get("x") == "war" else 2 if entry.get("x") == "revolt" else 0
        params = _pack_tile(entry.get("c"), int(entry.get("p", -1)), conflict)
    elif action == "withdraw":
        params = _colour_index(entry.get("c"))
    elif action == "cat":
        params = int(entry.get("p", -1))
    elif action == "swap":
        params = _pack_swap(_bag(entry.get("t")))
    elif action == "warOrder":
        params = _colour_index(entry.get("c", "R"))
    elif action in ("pass", "endTurn", "declineMonument", "leave", "rewind"):
        params = None
    elif action == "treasure":
        keep = int(entry.get("keep", -1))
        cells = [int(cell) for cell in entry.get("cells", [])] if isinstance(entry.get("cells"), list) else []
        params = [keep, cells] if cells else keep
    elif action == "support":
        params = (int(entry.get("n", 0)) << 2) | _colour_index(entry.get("c", "R"))
    elif action == "monument":
        params = (int(entry.get("p", -1)) << 3) | _monument_index(entry.get("t"))
    elif action in ("war", "revolt"):
        packed = _pack_conflict(entry.get("c", "R"), entry.get("l", -1), entry.get("p", -1))
        cells = [int(cell) for cell in entry.get("cells", [])] if isinstance(entry.get("cells"), list) else []
        params = [packed, cells] if cells else packed
    elif action == "evict":
        owner = entry.get("o")
        colour = entry.get("c")
        if owner is not None and colour is not None:
            params = (int(entry.get("p", -1)) << 4) | (_colour_index(colour) << 2) | int(owner)
    elif action == "kick":
        kicker = entry.get("b")
        if isinstance(kicker, int) and kicker >= 0:
            params = kicker
    code = rfLBR.HISTORY_ACTION_CODES.get(action)
    if code is None:
        code = rfLBR.HISTORY_SYSTEM_CODES.get(action, action)
    row = [code, seat, int(delta)]
    if params is not None and not (isinstance(params, list) and not params):
        row.append(params)
    return row


def encode_history(history):
    """Encode keyed or compact rows to compact oldest-first rows, preserving deltas."""
    rows = []
    cumulative = 0
    for entry in history or []:
        if isinstance(entry, (list, tuple)):
            if event_name(entry) == "refresh":
                continue
            delta = entry_delta(entry)
            cumulative += delta
            row = encode_entry(entry, delta)
        elif isinstance(entry, dict):
            if entry.get("a") == "refresh":
                continue
            if _number(entry.get("_dt")):
                delta = max(0, int(entry["_dt"]))
                cumulative += delta
            elif _number(entry.get("ts")):
                stamp = int(entry["ts"])
                delta = max(0, stamp - cumulative)
                cumulative = max(cumulative, stamp)
            elif _number(entry.get("t")):
                stamp = int(entry["t"])
                delta = max(0, stamp - cumulative)
                cumulative = max(cumulative, stamp)
            else:
                delta = 0
            row = encode_entry(entry, delta)
        else:
            continue
        if row is not None:
            rows.append(row)
    return rows


def decode_entry(entry):
    """Convert one compact row to the keyed shape the Rust adapter understands."""
    if isinstance(entry, dict):
        return entry
    if not isinstance(entry, (list, tuple)) or not entry:
        return entry
    code = entry[0]
    action = code if isinstance(code, str) else rfLBR.HISTORY_EVENT_NAMES.get(code)
    if action is None:
        action = str(code)
    seat = int(entry[1]) if len(entry) > 1 and isinstance(entry[1], int) else -1
    delta = int(entry[2]) if len(entry) > 2 and _number(entry[2]) else 0
    params = entry[3] if len(entry) > 3 else None
    row = {"s": seat, "a": action}
    if action == "start":
        row["s"] = -1
        if isinstance(params, int) and not isinstance(params, bool):
            row["n"] = params
    elif action == "over":
        row["s"] = -1
        reason = over_reason(entry)
        if reason:
            row["r"] = reason
    elif action in ("tile", "leader"):
        packed = params if isinstance(params, int) and not isinstance(params, bool) else 0
        row["c"], row["p"], conflict = _unpack_tile(packed)
        if conflict == 1:
            row["x"] = "war"
        elif conflict == 2:
            row["x"] = "revolt"
    elif action == "withdraw":
        row["c"] = _colour_name(params if isinstance(params, int) else 0)
    elif action == "cat":
        row["p"] = params if isinstance(params, int) else -1
    elif action == "swap":
        packed = params if isinstance(params, int) and not isinstance(params, bool) else 0
        counts = _unpack_swap(packed)
        row["t"] = _bag_dict(counts)
        row["n"] = sum(counts)
    elif action == "warOrder":
        if isinstance(params, int):
            row["c"] = _colour_name(params & 3)
    elif action in ("pass", "endTurn", "declineMonument", "leave", "rewind"):
        pass
    elif action == "treasure":
        if isinstance(params, int):
            row["keep"] = params
            row["cells"] = []
        else:
            values = params if isinstance(params, list) else []
            row["keep"] = values[0] if values else -1
            row["cells"] = values[1] if len(values) > 1 and isinstance(values[1], list) else []
        row["n"] = len(row["cells"])
    elif action == "support":
        packed = params if isinstance(params, int) and not isinstance(params, bool) else 0
        row["n"] = packed >> 2
        row["c"] = _colour_name(packed & 3)
    elif action == "monument":
        packed = params if isinstance(params, int) and not isinstance(params, bool) else 0
        row["p"] = packed >> 3
        row["t"] = _monument_name(packed & 7)
    elif action in ("war", "revolt"):
        if isinstance(params, int):
            packed, cells = params, []
        else:
            values = params if isinstance(params, list) else []
            packed = values[0] if values and isinstance(values[0], int) else 0
            cells = values[1] if len(values) > 1 and isinstance(values[1], list) else []
        row["c"], row["l"], row["p"] = _unpack_conflict(packed)
        row["cells"] = cells
        row["n"] = len(cells)
    elif action == "evict":
        if isinstance(params, int):
            row["o"] = params & 3
            row["c"] = _colour_name((params >> 2) & 3)
            row["p"] = params >> 4
    elif action == "kick":
        if isinstance(params, int):
            row["b"] = params
    row["_dt"] = delta
    return row


def decode_history(history):
    return [decode_entry(entry) for entry in history or []]


def replay_steps(history):
    """Rebuild the engine action log from compact history rows."""
    steps = []
    for entry in history or []:
        row = entry if isinstance(entry, dict) else decode_entry(entry)
        if not isinstance(row, dict):
            continue
        action = row.get("a")
        if action not in DECISION_EVENTS:
            continue
        seat = int(row.get("s", -1)) if _number(row.get("s")) else -1
        if action in ("tile", "leader"):
            kind = "placeTile" if action == "tile" else "placeLeader"
            payload = {"type": kind, "colour": row.get("c", "R"), "pos": int(row.get("p", -1))}
        elif action == "withdraw":
            payload = {"type": "withdrawLeader", "colour": row.get("c", "R")}
        elif action == "cat":
            payload = {"type": "catastrophe", "pos": int(row.get("p", -1))}
        elif action == "swap":
            values = _bag(row.get("t"))
            payload = {"type": "swap", "tiles": _bag_dict(values)}
        elif action == "pass":
            payload = {"type": "pass"}
        elif action == "endTurn":
            payload = {"type": "endTurn"}
        elif action == "treasure":
            payload = {"type": "treasure", "keep": int(row.get("keep", -1))}
        elif action == "warOrder":
            payload = {"type": "warOrder", "colour": row.get("c", "R")}
        elif action == "support":
            payload = {"type": "support", "count": int(row.get("n", 0))}
        elif action == "monument":
            payload = {
                "type": "monument",
                "build": {"at": int(row.get("p", -1)), "type": row.get("t", "")},
            }
        elif action == "declineMonument":
            payload = {"type": "monument", "build": None}
        else:
            continue
        steps.append({"seat": seat, "action": payload})
    return steps


def derive_turns(history, num_seats):
    """Derived round number for each compact history row.

    The turn ends after a second normal action (or endTurn) and any follow-up
    decisions it opened. Its follow-up rows stay in the old turn; the next turn
    starts after them. A finish refresh never advanced the old displayed turn,
    so an over row also stays in the last turn.
    """
    seats = max(1, int(num_seats or 1))
    rows = [(event_name(entry), entry_seat(entry)) for entry in history or []]
    completed = 0
    actions_left = 2
    turn_seat = None
    pending_boundary = False
    turns = []
    for index, (name, seat) in enumerate(rows):
        if name in SYSTEM_EVENTS:
            if pending_boundary:
                following = index + 1
                while following < len(rows) and rows[following][0] in SYSTEM_EVENTS:
                    following += 1
                next_name = rows[following][0] if following < len(rows) else None
                if next_name not in PENDING_EVENTS:
                    completed += 1
                    pending_boundary = False
                    actions_left = 2
            turns.append(completed // seats + 1)
            continue
        if name in PENDING_EVENTS:
            turns.append(completed // seats + 1)
            continue
        if name == "over":
            pending_boundary = False
            turns.append(completed // seats + 1)
            continue
        if name in NORMAL_EVENTS:
            if pending_boundary:
                completed += 1
                pending_boundary = False
                actions_left = 2
            elif turn_seat is None:
                turn_seat = seat
                actions_left = 2
            elif seat != turn_seat:
                completed += 1
                actions_left = 2
            turn_seat = seat
            actions_left = 0 if name == "endTurn" else max(0, actions_left - 1)
            if actions_left == 0:
                pending_boundary = True
            turns.append(completed // seats + 1)
            continue
        turns.append(completed // seats + 1)
    return turns
