"""Split existing ROW gameData/rewind payloads into public + hidden storage.

Run this once before deploying the split client:

    python manage.py backfill_row_hidden --dry-run
    python manage.py backfill_row_hidden
"""

import json
import zlib

from django.core.management.base import BaseCommand

from Lobby.models import Game, GamePlayer
from ROW import ROWconstants as rf
from ROW.views import _decode_row_game_data, _encode_row_game_data


def _nulls(value):
    return [None] * len(value) if isinstance(value, list) else value


def _slot(values, index, default=None):
    return values[index] if isinstance(values, list) and len(values) > index else default


def split_payload(payload):
    if not isinstance(payload, list) or len(payload) <= rf.EXPORT_STATE or payload[0] != rf.EXPORT_VERSION:
        return None
    state = payload[rf.EXPORT_STATE]
    if not isinstance(state, list):
        return None
    players = _slot(state, rf.STATE_PLAYERS, [])
    current = _slot(state, rf.STATE_CURRENT_PLAYER, -1)
    player_rows = _slot(state, rf.STATE_PLAYER_STATES, [])

    hidden_players = {}
    for row in player_rows:
        if not isinstance(row, list) or len(row) < 2:
            continue
        player_index, player_state = row[0], row[1]
        if not isinstance(player_state, list):
            continue
        draw = _slot(player_state, rf.PS_DRAW, [])
        hand = _slot(player_state, rf.PS_HAND, [])
        discard = _slot(player_state, rf.PS_DISCARD, [])
        automa = _slot(player_state, rf.PS_AUTOMA, -1)
        public_automa = -1 if automa not in (-1, None) else automa
        turn = None
        if player_index == current:
            turn = [
                _slot(state, rf.STATE_ACTION_STACK, []),
                _slot(state, rf.STATE_CAN_UNDO, 0),
                _slot(state, rf.STATE_DELIVERY_VIEW, 0),
            ]
        player_name = None
        if isinstance(players, list) and 0 <= player_index < len(players):
            player = players[player_index]
            if isinstance(player, list) and player:
                player_name = player[0]
        if player_name:
            hidden_players[player_name] = _encode_row_game_data(
                [rf.HIDDEN_VERSION, draw or [], hand or [], discard or [], automa, turn, []]
            )
        player_state[rf.PS_DRAW] = _nulls(draw) if len(player_state) > rf.PS_DRAW else []
        player_state[rf.PS_HAND] = _nulls(hand) if len(player_state) > rf.PS_HAND else []
        player_state[rf.PS_DISCARD] = _nulls(discard) if len(player_state) > rf.PS_DISCARD else []
        if len(player_state) > rf.PS_AUTOMA:
            player_state[rf.PS_AUTOMA] = public_automa

    cattle = _slot(state, rf.STATE_CATTLE_MARKET, [])
    objective = _slot(state, rf.STATE_OBJECTIVE_CARDS, [])
    kc_piles = _slot(state, rf.STATE_KC_SUPPLY, [])
    rng = _slot(state, rf.STATE_RNG)
    starting = _slot(state, rf.STATE_STARTING_OBJECTIVES, [])
    common = _encode_row_game_data(
        [
            rf.HIDDEN_VERSION,
            _slot(cattle, 0, []),
            _slot(objective, 0, []),
            kc_piles or [],
            rng,
            starting or [],
        ]
    )
    if isinstance(state, list):
        if isinstance(cattle, list) and cattle:
            cattle[0] = _nulls(cattle[0])
        if isinstance(objective, list) and objective:
            objective[0] = _nulls(objective[0])
        if len(state) > rf.STATE_KC_SUPPLY:
            state[rf.STATE_KC_SUPPLY] = [_nulls(pile) for pile in (kc_piles or [])]
        if len(state) > rf.STATE_RNG:
            state[rf.STATE_RNG] = None
        if len(state) > rf.STATE_STARTING_OBJECTIVES:
            state[rf.STATE_STARTING_OBJECTIVES] = _nulls(starting)
        if len(state) > rf.STATE_ACTION_STACK:
            state[rf.STATE_ACTION_STACK] = []
        if len(state) > rf.STATE_CAN_UNDO:
            state[rf.STATE_CAN_UNDO] = 0
        if len(state) > rf.STATE_DELIVERY_VIEW:
            state[rf.STATE_DELIVERY_VIEW] = 0

    opening = _slot(payload, rf.EXPORT_OPENING)
    if len(payload) > rf.EXPORT_OPENING:
        payload[rf.EXPORT_OPENING] = None
    return payload, common, hidden_players, _encode_row_game_data(opening) if opening else None


def normalize_public_automa(payload):
    """Older split payloads kept the automa difficulty with null card arrays."""
    state = _slot(payload, rf.EXPORT_STATE, [])
    rows = _slot(state, rf.STATE_PLAYER_STATES, [])
    changed = False
    for row in rows:
        if not isinstance(row, list) or len(row) < 2 or not isinstance(row[1], list):
            continue
        if len(row[1]) > rf.PS_AUTOMA and isinstance(row[1][rf.PS_AUTOMA], list):
            row[1][rf.PS_AUTOMA] = -1
            changed = True
    return changed


def split_rewind_point(point):
    if isinstance(point, list) and len(point) >= 3:
        return point
    if not isinstance(point, str):
        return None
    try:
        payload = _decode_row_game_data(point)
    except (TypeError, ValueError):
        return None
    split = split_payload(payload)
    if not split:
        return None
    public, common, hidden_players, opening = split
    server = {"common": common}
    if opening:
        server["opening"] = opening
    return [_encode_row_game_data(public), server, hidden_players]


class Command(BaseCommand):
    help = "Split ROW gameData/rewind payloads into Game.serverData and GamePlayer.hiddenData"

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--clear-rewind", action="store_true", help="Drop rewind points that cannot be split")

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        clear_rewind = options["clear_rewind"]
        games = Game.objects.filter(gameCode="ROW").exclude(gameData="")
        changed = 0
        for game in games.iterator():
            try:
                current_server = json.loads(game.serverData) if game.serverData else {}
            except (TypeError, ValueError):
                current_server = {}
            if isinstance(current_server, dict) and (current_server.get("common") or current_server.get("opening")):
                try:
                    payload = _decode_row_game_data(game.gameData)
                except (TypeError, ValueError, OSError, zlib.error):
                    continue
                if normalize_public_automa(payload):
                    if dry_run:
                        self.stdout.write(f"would normalize game {game.id}")
                    else:
                        game.gameData = _encode_row_game_data(payload)
                        game.save(update_fields=["gameData"])
                        self.stdout.write(f"normalized game {game.id}")
                continue
            try:
                payload = _decode_row_game_data(game.gameData)
            except (TypeError, ValueError, OSError, zlib.error):
                if game.gameData.lstrip().startswith("{"):
                    self.stdout.write(f"skip game {game.id}: plain-JSON pre-compression save")
                continue
            split = split_payload(payload)
            if not split:
                continue
            public, common, hidden_players, opening = split
            server = {"common": common}
            if opening:
                server["opening"] = opening
            rewind_points = []
            try:
                rewind_points = json.loads(game.rewindData) if game.rewindData else []
            except json.JSONDecodeError:
                rewind_points = []
            converted = []
            failed = False
            for point in rewind_points:
                converted_point = split_rewind_point(point)
                if converted_point is None:
                    failed = True
                    break
                converted.append(converted_point)
            if failed and not clear_rewind:
                self.stdout.write(f"skip game {game.id}: a rewind point could not be split (use --clear-rewind)")
                continue
            temp_point = None
            if game.rewindTempData:
                temp_point = split_rewind_point(game.rewindTempData)
                if temp_point is None and not clear_rewind:
                    self.stdout.write(f"skip game {game.id}: rewindTempData could not be split (use --clear-rewind)")
                    continue
            if dry_run:
                changed += 1
                self.stdout.write(f"would split game {game.id} ({len(hidden_players)} players)")
                continue
            game.gameData = _encode_row_game_data(public)
            game.serverData = json.dumps(server, separators=(",", ":"))
            game.rewindData = json.dumps(converted) if converted else ""
            game.rewindTempData = json.dumps(temp_point) if temp_point else ""
            game.save(update_fields=["gameData", "serverData", "rewindData", "rewindTempData"])
            for name, blob in hidden_players.items():
                GamePlayer.objects.filter(game=game, player__username=name).update(hiddenData=blob)
            changed += 1
            self.stdout.write(f"split game {game.id} ({len(hidden_players)} players)")
        self.stdout.write(self.style.SUCCESS(f"{'Would split' if dry_run else 'Split'} {changed} ROW games"))
