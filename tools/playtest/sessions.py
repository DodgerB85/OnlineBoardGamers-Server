# Local dev only: print a Django session id per username, for cdp.mjs's sessionid cookie (no password or login form).
# Usage: USERS=user1,user2 .venv/bin/python manage.py shell < tools/playtest/sessions.py
import json
import os

from django.contrib.auth import BACKEND_SESSION_KEY, HASH_SESSION_KEY, SESSION_KEY
from django.contrib.sessions.backends.db import SessionStore

from Lobby.models import User

sessions = {}
for name in os.environ.get("USERS", "user1,user2").split(","):
    user = User.objects.get(username=name)
    session = SessionStore()
    session[SESSION_KEY] = str(user.pk)
    session[BACKEND_SESSION_KEY] = "django.contrib.auth.backends.ModelBackend"
    session[HASH_SESSION_KEY] = user.get_session_auth_hash()
    session.create()
    sessions[name] = session.session_key
print("SESSIONS " + json.dumps(sessions))
