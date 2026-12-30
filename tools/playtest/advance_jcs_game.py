# Local dev only: advance a JCS game with random legal moves (playtests that need a later phase or game over).
# UNTIL=firms stops where every player plans firm investments at once; later plans are played empty.
# Usage: GAME=349 MOVES=150 [UNTIL=rolls|over|firms] .venv/bin/python manage.py shell < tools/playtest/advance_jcs_game.py
import json
import os
import random

from JCS import gameplay, rules_engine
from Lobby.models import Game

game = Game.objects.get(id=int(os.environ["GAME"]))
state = rules_engine.load(game.gameData)
until = os.environ.get("UNTIL", "")
view = rules_engine.run(state, -1)["view"]
for _ in range(int(os.environ.get("MOVES", "100"))):
    position = rules_engine.run(state, -2)
    if position["over"]:
        break
    seat = position["actor"]
    if position["planners"] is not None and until == "firms":
        break
    if position["planners"] is not None and not gameplay.is_training(game):
        choice = {"firmPlans": []}
    else:
        options = rules_engine.run(state, seat)["view"]["options"]
        useful = [o for o in options if o not in ("done", "no")] or options
        choice = random.choice(useful)
    state["log"].append([seat, choice])
    if "timeline" in state:
        state["timeline"].append([seat, choice, None])
    view = rules_engine.run(state, -1)["view"]
    if (until == "rolls" and view.get("lastRolls")) or (until == "over" and view.get("over")):
        break
state.pop("firmPlans", None)
last = rules_engine.run(state, -1)
seats = [] if last["over"] else (None if gameplay.is_training(game) else last["planners"]) or [last["actor"]]
game.presenter().setCurrentPlayersFromArrInTurnOrder(game.presenter().namesForSeats(seats), current_player_seats=seats)
game.refresh_from_db()
game.gameData = rules_engine.dump(state)
game.save(update_fields=["gameData"])
print("ADVANCED " + json.dumps({"moves": len(state["log"]), "phase": view["phase"], "decision": view["decision"]}))
