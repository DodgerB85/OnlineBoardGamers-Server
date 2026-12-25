#!/bin/sh
set -e

# Runs once per deploy, before obs/worker start. The db service healthcheck
# already waits for MySQL, so a failure here is a real migration error.
python manage.py migrate --noinput
python manage.py collectstatic --noinput
python manage.py compress --force

# The app containers run as UID 1000, so hand the shared volumes back to them.
# This init service runs as root to repair volumes created by older root-run images.
if [ "$(id -u)" = "0" ]; then
    chown -R obg:obg /app/staticfiles /app/logs
fi
