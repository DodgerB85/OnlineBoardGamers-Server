# Local dev only: advance a JCS game with random legal moves (playtests that need a later phase or game over).
# Usage: GAME=349 MOVES=150 [UNTIL=rolls|over] .venv/bin/python manage.py shell < tools/playtest/advance_jcs_game.py
import json
import os
import random

from JCS import rules_engine
from Lobby.models import Game

game = Game.objects.get(id=int(os.environ["GAME"]))
state = rules_engine.load(game.gameData)
until = os.environ.get("UNTIL", "")
view = rules_engine.run(state, -1)["view"]
for _ in range(int(os.environ.get("MOVES", "100"))):
    position = rules_engine.run(state, -2)
    if position["over"]:
        break
    seat = position["view"]["decision"]["seat"]
    options = rules_engine.run(state, seat)["view"]["options"]
    useful = [o for o in options if o not in ("done", "no")] or options
    choice = random.choice(useful)
    state["log"].append([seat, choice])
    if "timeline" in state:
        state["timeline"].append([seat, choice, None])
    view = rules_engine.run(state, -1)["view"]
    if (until == "rolls" and view.get("lastRolls")) or (until == "over" and view.get("over")):
        break
game.gameData = rules_engine.dump(state)
game.save(update_fields=["gameData"])
print("ADVANCED " + json.dumps({"moves": len(state["log"]), "phase": view["phase"], "decision": view["decision"]}))
