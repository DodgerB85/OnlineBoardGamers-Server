"""TGT position lifecycle: server-owned setup, viewer projection and polling data."""

import json
import secrets

from Lobby.sharedFunctions.permissions import is_super_user
from TGT import rules_engine

SO_TRAINING_GAME = 102
AI_SIMS = 256
AI_TIME_MS = 600
# Loaded networks search with pure network priors and values (heuristic only
# when no network is available).
AI_ALPHA = 1.0


def starting_options(game):
    try:
        options = json.loads(game.startingOptions) if game.startingOptions else []
    except ValueError:
        options = []
    return options if isinstance(options, list) else []


def is_training(game):
    return SO_TRAINING_GAME in starting_options(game)


def custom_map_tiles(game):
    raw = (game.startingMap or "").strip()
    if not raw:
        return None
    try:
        tiles = json.loads(raw)
    except ValueError:
        return None
    if isinstance(tiles, list) and tiles and all(isinstance(v, int) for v in tiles):
        return tiles
    return None


def ensure_state(game):
    """Return the saved engine state JSON, creating the seeded opening on first use."""
    if game.gameData:
        return game.gameData
    config = {
        "players": game.maxPlayers,
        "seed": secrets.randbits(63),
        "startingOptions": starting_options(game),
        "mapTiles": custom_map_tiles(game),
    }
    saved = rules_engine.new_state(config)
    game.gameData = json.dumps(saved, separators=(",", ":"))
    game.turn = 0
    game.phase = 0
    game.save(update_fields=["gameData", "turn", "phase"])
    return game.gameData


def viewer_for_user(game, user, selected_seat=None):
    """The seat whose view and options this user sees (negative is spectator)."""
    if not getattr(user, "is_authenticated", False):
        return -1
    if is_super_user(user) and isinstance(selected_seat, int) and not isinstance(selected_seat, bool) and 0 <= selected_seat < game.maxPlayers:
        return selected_seat
    if is_training(game) and user.id == game.creator_id:
        engine = rules_engine.run(ensure_state(game), -1)
        actor = engine.get("actor")
        return actor if actor is not None else -1
    gp = game.players.filter(player=user).first()
    if gp is None or gp.is_missing or gp.is_kicked:
        return -1
    return gp.seat_order if gp.seat_order is not None else -1


def acting_seat(game, user):
    """Seat this user acts for, or None if they cannot act in this game."""
    if not getattr(user, "is_authenticated", False):
        return None
    if is_training(game) and user.id == game.creator_id:
        engine = rules_engine.run(ensure_state(game), -1)
        actor = engine.get("actor")
        return actor
    gp = game.players.filter(player=user, is_missing=False, is_kicked=False).first()
    if gp is None or gp.seat_order is None:
        return None
    return gp.seat_order


def seat_names(game):
    """Display names by seat (practice shadow names come from creator notes)."""
    players = list(game.players.select_related("player").order_by("seat_order"))
    shadow_names = []
    if is_training(game):
        creator_gp = next((gp for gp in players if gp.player_id == game.creator_id), None)
        if creator_gp and creator_gp.notes:
            try:
                labels = json.loads(creator_gp.notes)
            except ValueError:
                labels = []
            if isinstance(labels, list):
                shadow_names = [str(v)[:40] for v in labels]
    names = []
    shadow_index = 0
    for gp in players:
        if gp.is_ai or gp.player is None:
            names.append("TGT Bot")
            continue
        username = gp.player.username
        if username.startswith("SHADOW"):
            label = shadow_names[shadow_index] if shadow_index < len(shadow_names) else username
            shadow_index += 1
            names.append(label)
        else:
            names.append(username)
    return names


def ai_seats(game):
    return {
        gp.seat_order
        for gp in game.players.all()
        if (gp.is_ai or gp.player_id is None) and gp.seat_order is not None
    }


def can_play_ai(game, user):
    """Any seated human or the creator (and site admins) may drive an AI seat."""
    if not getattr(user, "is_authenticated", False) or game.gameStatus != "ACTIVE":
        return False
    if game.players.filter(player=user, is_missing=False, is_kicked=False).exists():
        return True
    return user.id == game.creator_id or getattr(user, "is_superuser", False) or is_super_user(user)


def position_data(game, user, selected_seat=None):
    ensure_state(game)
    viewer = viewer_for_user(game, user, selected_seat)
    result = rules_engine.run(game.gameData, viewer)
    view = result["view"]
    return {
        "latestUpdate": game.latestUpdate,
        "view": view,
        "actor": result.get("actor"),
        "over": result.get("over", False),
        "winner": result.get("winner"),
        "rulesVersion": rules_engine.RULES_VERSION,
        "playerNames": seat_names(game),
        "pov": viewer,
        "isPractice": is_training(game),
        "finishedGame": game.gameStatus == "FINISHED" or bool(result.get("over")),
        "aiSeats": sorted(ai_seats(game)),
        "startingOptions": starting_options(game),
    }


def sync_game_from_view(game, view):
    """Update the stored turn/phase/ACTIVE/FINISHED bookkeeping after a commit."""
    game.turn = max(0, int(view.get("turn", 0)))
    game.phase = max(0, int(view.get("phase", 0)))
    if view.get("over"):
        game.gameStatus = "FINISHED"
    else:
        game.gameStatus = "ACTIVE"
    game.players.update(is_current=False)
    actor = view.get("actor")
    if actor is not None and game.gameStatus == "ACTIVE":
        game.players.filter(seat_order=actor).update(is_current=True, remainingTurnOrder=1)
    winner = view.get("winner")
    if view.get("over") and winner is not None:
        game.players.filter(seat_order=winner).update(winner=True)
