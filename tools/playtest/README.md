# Browser playtest kit (local development only)

Small tools for the browser check in `docs/ADDING_A_NEW_GAME.md` ("Verify visual consistency") and for agent playtests.
They use the local dev stack (Django on :8000, the game's Vite dev server under process-compose) and headless Chrome.
No dependencies beyond Node 22 and `google-chrome`.

1. Create a game. `new_jcs_game.py` is the JCS example; copy it for another game and use that game's create form fields
   (its create view and `tests/test_<game>*.py` show them). It creates missing `user3`… accounts with password `user1`.

       PLAYERS=4 SCENARIO=1758 .venv/bin/python manage.py shell < tools/playtest/new_jcs_game.py

2. Get a session per user (sets no password, needs no login form):

       USERS=user1,user2,user3 .venv/bin/python manage.py shell < tools/playtest/sessions.py

3. Advance a game with random legal moves when you need a later phase or game over (JCS example):

       GAME=<id> MOVES=150 UNTIL=over .venv/bin/python manage.py shell < tools/playtest/advance_jcs_game.py

4. Drive the page. Each call opens a fresh tab as that user, waits, runs the JS, takes a screenshot, and prints console errors:

       node tools/playtest/cdp.mjs 9301 <sessionid> http://localhost:8000/JCS/<id>/show/ --wait 7000 \
         --js "document.querySelector('.choiceList button').click(); return document.title" --after 3000 --shot /tmp/shot.png

   `--mobile 1` emulates a 390x844 phone that honours the page's viewport tag (games use a fixed-width canvas, so it should look like desktop scaled down).
   Give each parallel agent its own Chrome port. SVG targets have no `.click()`; use
   `el.dispatchEvent(new MouseEvent('click', {bubbles: true}))`. Never start a second Vite or Django server.

Cutting a game back to reach a decision destroys its later moves: save the game data first. Send any script for an external tool (such as a Blender socket add-on) from a fresh file in one chained command, so a failed write never sends a stale script, and never reset the host application's settings from a script.
