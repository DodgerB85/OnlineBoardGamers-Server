# Local dev only: save a Rust-backend game (LBR, PPF, JCS) to a JSON fixture, or load a fixture as a new game
# seated by user1..userN. The whole position lives in Game.gameData, so a saved fixture is a reusable test position.
# Usage: MODE=save GAME=<id> OUT=<path> .venv/bin/python manage.py shell < tools/playtest/rust_game_fixture.py
#        MODE=load FILE=<path>         .venv/bin/python manage.py shell < tools/playtest/rust_game_fixture.py
# Relations (creator, host, tournaments, invites, ids) are not saved; load makes user1 the creator and host.
import json
import os

from django.core.serializers.json import DjangoJSONEncoder
from django.db import connection, transaction

from Lobby.models import Game, GamePlayer, User
from Lobby.sharedFunctions.sharedRefs import SR_getTimeNow

RUST_GAMES = ("LBR", "PPF", "JCS")


def plain_fields(model):
    """Concrete, non-relation, non-pk, non-auto-timestamp fields."""
    return [f for f in model._meta.concrete_fields
            if not f.is_relation and not f.primary_key and not getattr(f, "auto_now", False) and not getattr(f, "auto_now_add", False)]


def values(obj):
    return {f.name: f.value_from_object(obj) for f in plain_fields(type(obj))}


def known(model, data):
    names = {f.name for f in plain_fields(model)}
    return {k: v for k, v in data.items() if k in names}


mode = os.environ["MODE"]
if mode == "save":
    game = Game.objects.get(pk=int(os.environ["GAME"]))
    if game.gameCode not in RUST_GAMES:
        raise SystemExit(f"Game {game.id} is {game.gameCode}; only {', '.join(RUST_GAMES)} keep their position in gameData.")
    fixture = {"gameCode": game.gameCode, "game": values(game),
               "players": [values(gp) for gp in game.players.order_by("seat_order")]}
    with open(os.environ["OUT"], "w") as out:
        json.dump(fixture, out, cls=DjangoJSONEncoder)
    print(f"SAVED {os.environ['OUT']} ({len(fixture['players'])} seats)")
else:
    with open(os.environ["FILE"]) as source:
        fixture = json.load(source)
    if fixture["gameCode"] not in RUST_GAMES:
        raise SystemExit(f"Fixture is {fixture['gameCode']}; only {', '.join(RUST_GAMES)} are supported.")
    if connection.vendor == "sqlite":  # the dev server holds the DB
        connection.cursor().execute("PRAGMA busy_timeout=30000")
    users = []
    for i in range(1, len(fixture["players"]) + 1):
        user, _ = User.objects.get_or_create(username=f"user{i}")
        if not user.has_usable_password():
            user.set_password("user1")
            user.save()
        users.append(user)
    with transaction.atomic():
        game = Game.objects.create(**{**known(Game, fixture["game"]), "gameCode": fixture["gameCode"], "latestUpdate": SR_getTimeNow()},
                                   creator=users[0], host=users[0])
        for data, user in zip(fixture["players"], users):
            GamePlayer.objects.create(**known(GamePlayer, data), game=game, player=user)
    seats = list(game.players.order_by("seat_order").values_list("player__username", flat=True))
    url = f"http://localhost:8000/{game.gameCode}/{game.id}/show/"
    print("GAME " + json.dumps({"gameID": game.id, "url": url, "seats": seats}))
