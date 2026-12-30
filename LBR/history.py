"""Compact LBR history rows.

Stored rows are oldest-first arrays [event, playerIndex, deltaSeconds, params?].
The Rust adapter still speaks its older keyed-object shape internally, so the
server and browser encode/decode at that boundary. Keep this codec in step with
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
    return MONUMENT_TYPES.index(value) if value in MONUMENT_TYPES else -1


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
        params = entry[3] if len(entry) > 3 else None
        if isinstance(params, list) and params:
            value = params[0]
            if isinstance(value, int) and 0 <= value < len(OVER_REASONS):
                return OVER_REASONS[value]
            if isinstance(value, str):
                return value
        return ""
    if isinstance(entry, dict):
        return entry.get("r", "")
    return ""


def encode_entry(entry, delta=0):
    """Convert one keyed (or already compact) row to a compact row."""
    if isinstance(entry, (list, tuple)):
        row = [entry[0] if entry else rfLBR.HIST_START, entry[1] if len(entry) > 1 else -1, int(delta)]
        if len(entry) > 3 and entry[3] is not None:
            row.append(entry[3])
        return row
    if not isinstance(entry, dict):
        return None
    action = entry.get("a", "")
    seat = int(entry.get("s", -1))
    params = None
    if action == "start":
        n = entry.get("n")
        hands = entry.get("h")
        if isinstance(hands, list) and hands:
            params = [int(n) if _number(n) else len(hands)]
            for hand in hands:
                params.extend(_bag(hand))
        elif _number(n):
            params = [int(n)]
    elif action == "refresh":
        # Refresh draws are hidden information and replay regenerates them from
        # the saved seed; keep only the row itself for turn derivation.
        params = None
    elif action == "tile":
        params = [_colour_index(entry.get("c")), int(entry.get("p", -1))]
        if entry.get("x") == "war":
            params.append(1)
        elif entry.get("x") == "revolt":
            params.append(2)
    elif action == "leader":
        params = [_colour_index(entry.get("c")), int(entry.get("p", -1))]
        if entry.get("x") == "war":
            params.append(1)
        elif entry.get("x") == "revolt":
            params.append(2)
    elif action == "withdraw":
        params = [_colour_index(entry.get("c"))]
    elif action == "cat":
        params = [int(entry.get("p", -1))]
    elif action == "swap":
        params = _bag(entry.get("t"))
        drawn = _bag(entry.get("d")) if "d" in entry and entry.get("d") is not None else [0, 0, 0, 0]
        if any(drawn):
            params.extend(drawn)
    elif action == "warOrder":
        params = [_colour_index(entry.get("c", "R"))]
    elif action in ("pass", "endTurn", "declineMonument", "leave", "rewind"):
        params = None
    elif action == "treasure":
        keep = int(entry.get("keep", -1))
        cells = [int(cell) for cell in entry.get("cells", [])] if isinstance(entry.get("cells"), list) else []
        params = [keep, cells] if cells else [keep]
    elif action == "support":
        params = [int(entry.get("n", 0)), _colour_index(entry.get("c", "R"))]
    elif action == "monument":
        params = [int(entry.get("p", -1)), _monument_index(entry.get("t"))]
    elif action in ("war", "revolt"):
        params = [
            _colour_index(entry.get("c", "R")),
            int(entry.get("l", -1)),
            int(entry.get("p", -1)),
        ]
        cells = [int(cell) for cell in entry.get("cells", [])] if isinstance(entry.get("cells"), list) else []
        if cells:
            params.append(cells)
    elif action == "evict":
        owner = entry.get("o")
        colour = entry.get("c")
        if owner is not None and colour is not None:
            params = [int(owner), _colour_index(colour), int(entry.get("p", -1))]
    elif action == "kick":
        kicker = entry.get("b")
        if isinstance(kicker, int) and kicker >= 0:
            params = [kicker]
    elif action == "over":
        reason = entry.get("r")
        if reason in OVER_REASONS:
            params = [OVER_REASONS.index(reason)]
        elif reason is not None:
            params = [reason]
    code = rfLBR.HISTORY_ACTION_CODES.get(action)
    if code is None:
        code = rfLBR.HISTORY_SYSTEM_CODES.get(action, action)
    row = [code, seat, int(delta)]
    if params:
        row.append(params)
    return row


def encode_history(history):
    """Encode keyed or compact rows to compact oldest-first rows, preserving deltas."""
    rows = []
    cumulative = 0
    for entry in history or []:
        if isinstance(entry, (list, tuple)):
            delta = entry_delta(entry)
            cumulative += delta
            row = encode_entry(entry, delta)
        elif isinstance(entry, dict):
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
        if isinstance(params, list) and params:
            row["n"] = params[0]
            remaining = params[1:]
            hands = []
            for index in range(0, len(remaining) - 3, 4):
                hands.append(_bag_dict(remaining[index:index + 4]))
            if hands:
                row["h"] = hands
    elif action == "refresh":
        row["s"] = -1
        if isinstance(params, list) and len(params) >= 4:
            row["d"] = [
                _bag_dict(params[index:index + 4])
                for index in range(0, len(params) - 3, 4)
            ]
    elif action in ("tile", "leader"):
        values = params if isinstance(params, list) else []
        row["c"] = _colour_name(values[0] if values else 0)
        row["p"] = values[1] if len(values) > 1 else -1
        if len(values) > 2:
            row["x"] = "war" if values[2] == 1 else "revolt" if values[2] == 2 else None
            if row["x"] is None:
                del row["x"]
    elif action == "withdraw":
        values = params if isinstance(params, list) else []
        row["c"] = _colour_name(values[0] if values else 0)
    elif action == "cat":
        values = params if isinstance(params, list) else []
        row["p"] = values[0] if values else -1
    elif action == "swap":
        values = params if isinstance(params, list) else []
        counts = [values[i] if i < len(values) else 0 for i in range(4)]
        row["t"] = _bag_dict(counts)
        row["n"] = sum(counts)
        if len(values) >= 8:
            row["d"] = _bag_dict(values[4:8])
    elif action == "warOrder":
        values = params if isinstance(params, list) else []
        if values:
            row["c"] = _colour_name(values[0])
    elif action in ("pass", "endTurn", "declineMonument", "leave", "rewind"):
        pass
    elif action == "treasure":
        values = params if isinstance(params, list) else []
        keep = values[0] if values else -1
        cells = values[1] if len(values) > 1 and isinstance(values[1], list) else []
        row["keep"] = keep
        row["cells"] = cells
        row["n"] = len(cells)
    elif action == "support":
        values = params if isinstance(params, list) else []
        row["n"] = values[0] if values else 0
        row["c"] = _colour_name(values[1] if len(values) > 1 else 0)
    elif action == "monument":
        values = params if isinstance(params, list) else []
        row["p"] = values[0] if values else -1
        index = values[1] if len(values) > 1 else -1
        row["t"] = MONUMENT_TYPES[index] if isinstance(index, int) and 0 <= index < len(MONUMENT_TYPES) else ""
    elif action in ("war", "revolt"):
        values = params if isinstance(params, list) else []
        row["c"] = _colour_name(values[0] if values else 0)
        row["l"] = values[1] if len(values) > 1 else -1
        row["p"] = values[2] if len(values) > 2 else -1
        cells = values[3] if len(values) > 3 and isinstance(values[3], list) else []
        row["cells"] = cells
        row["n"] = len(cells)
    elif action == "evict":
        values = params if isinstance(params, list) else []
        if len(values) >= 2:
            row["o"] = values[0]
            row["c"] = _colour_name(values[1])
            row["p"] = values[2] if len(values) > 2 else -1
    elif action == "kick":
        values = params if isinstance(params, list) else []
        if values:
            row["b"] = values[0]
    elif action == "over":
        reason = over_reason(entry)
        if reason:
            row["r"] = reason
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


def hydrate_from_replay(history, replay):
    """Fill compact rows from a legacy action log, returning compact rows."""
    if not isinstance(replay, list) or not replay:
        return history
    rows = [
        dict(row) if isinstance(row, dict) else row
        for row in decode_history(history)
    ]
    step_index = 0
    for row in rows:
        if not isinstance(row, dict) or row.get("a") not in DECISION_EVENTS:
            continue
        if step_index >= len(replay):
            return history
        step = replay[step_index]
        step_index += 1
        action = step.get("action") if isinstance(step, dict) else None
        if not isinstance(action, dict):
            continue
        kind = action.get("type", "")
        event = row.get("a")
        if event in ("tile", "leader") and kind in ("placeTile", "placeLeader"):
            row["c"] = action.get("colour", row.get("c", "R"))
            row["p"] = action.get("pos", row.get("p", -1))
        elif event == "withdraw" and kind == "withdrawLeader":
            row["c"] = action.get("colour", row.get("c", "R"))
        elif event == "cat" and kind == "catastrophe":
            row["p"] = action.get("pos", row.get("p", -1))
        elif event == "swap" and kind == "swap" and isinstance(action.get("tiles"), dict):
            row["t"] = {colour: int(action["tiles"].get(colour, 0) or 0) for colour in COLOURS}
        elif event == "treasure" and kind == "treasure":
            row["keep"] = action.get("keep", row.get("keep", -1))
        elif event == "warOrder" and kind == "warOrder":
            row["c"] = action.get("colour", row.get("c", "R"))
        elif event == "support" and kind == "support":
            row["n"] = action.get("count", row.get("n", 0))
        elif event == "monument" and kind == "monument":
            build = action.get("build")
            if isinstance(build, dict):
                row["p"] = build.get("at", row.get("p", -1))
                row["t"] = build.get("type", row.get("t", ""))
    if step_index != len(replay):
        return history
    return encode_history(rows)


def derive_turns(history, num_seats):
    """Derived round number for each compact history row, matching the old stamps."""
    seats = max(1, int(num_seats or 1))
    completed = 0
    turns = []
    for index, entry in enumerate(history or []):
        name = event_name(entry)
        if name == "refresh":
            next_name = event_name(history[index + 1]) if index + 1 < len(history) else None
            if next_name != "over":
                completed += 1
        turns.append(completed // seats + 1)
    return turns
