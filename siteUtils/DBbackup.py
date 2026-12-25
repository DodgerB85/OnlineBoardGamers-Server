"""Dump the production database and upload it to Google Drive.

Runs from the app container or the legacy server:
    python siteUtils/DBbackup.py

The app image ships a MariaDB client, so the MariaDB sandbox header is stripped
from the dump so the mysql client can restore it.
"""

import base64
import datetime
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import django
import requests
from decouple import config

BASE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE_DIR))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "OnlineBoardGamers.settings")

BACKUP_DIR_NAME = config("G_DRIVE_BACKUP_DIR", default="~/mysql_backups")
DAYS_TO_KEEP_BACKUP = config("G_DRIVE_BACKUP_DAYS", default=1, cast=int)
DRIVE_RETENTION_DAYS = config("G_DRIVE_BACKUP_RETENTION_DAYS", default=10, cast=int)
FILE_PREFIX = "my_db_backup_"
FILE_SUFFIX_DATE_FORMAT = "%Y%m%d%H%M%S"
GOOGLE_DRIVE_FOLDER_ID = config("G_DRIVE_FOLDER_ID", default="")
CREDS_JSON = config("G_DRIVE_CREDS_JSON", default="")
CREDS_B64 = config("G_DRIVE_CREDS_B64", default="")
CREDS_FILE = BASE_DIR / "siteUtils" / "creds4.txt"


def load_credentials():
    if CREDS_B64.strip():
        return json.loads(base64.b64decode(CREDS_B64))
    if CREDS_JSON.strip():
        return json.loads(CREDS_JSON)
    if CREDS_FILE.exists():
        return json.loads(CREDS_FILE.read_text(encoding="utf-8"))
    raise RuntimeError(
        "Set G_DRIVE_CREDS_B64 (or G_DRIVE_CREDS_JSON), or provide siteUtils/creds4.txt"
    )


def strip_mariadb_sandbox_header(path):
    """MariaDB 11 dumps start with a directive that the mysql client rejects."""
    with open(path, "rb") as dump_file:
        first_line = dump_file.readline()
        if b"enable the sandbox mode" not in first_line:
            return
        tmp_path = path.with_name(path.name + ".tmp")
        with open(tmp_path, "wb") as tmp_file:
            shutil.copyfileobj(dump_file, tmp_file)
    os.replace(tmp_path, path)


def dump_database(path):
    from django.conf import settings

    db = settings.DATABASES["default"]
    if db["ENGINE"] != "django.db.backends.mysql":
        raise RuntimeError("DBbackup only supports the MySQL production database")

    dump_command = shutil.which("mysqldump") or shutil.which("mariadb-dump")
    if dump_command is None:
        raise RuntimeError("mysqldump is not installed in this container")

    env = {**os.environ, "MYSQL_PWD": db["PASSWORD"] or ""}
    options = [
        "--single-transaction",
        "--no-tablespaces",
        "--skip-comments",
        "--default-character-set=utf8mb4",
    ]
    # The app image ships a MariaDB client; older hosts may use the MySQL client.
    version = subprocess.run(
        [dump_command, "--version"], capture_output=True, text=True, check=True
    ).stdout
    if "mariadb" not in version.lower():
        options += ["--set-gtid-purged=OFF", "--column-statistics=0"]
    command = [
        dump_command,
        *options,
        "--host",
        db["HOST"],
        "--port",
        str(db.get("PORT") or 3306),
        "--user",
        db["USER"],
        db["NAME"],
    ]
    with open(path, "wb") as dump_file:
        subprocess.run(command, stdout=dump_file, env=env, check=True)
    strip_mariadb_sandbox_header(path)


def get_access_token(credentials):
    token_response = requests.post(
        "https://oauth2.googleapis.com/token",
        data={
            "client_id": credentials["client_id"],
            "client_secret": credentials["client_secret"],
            "refresh_token": credentials["refresh_token"],
            "grant_type": "refresh_token",
        },
        timeout=30,
    )
    token_response.raise_for_status()
    return token_response.json()["access_token"]


def upload_to_drive(path, credentials, access_token=None):
    if access_token is None:
        access_token = get_access_token(credentials)

    metadata = {"name": path.name, "parents": [GOOGLE_DRIVE_FOLDER_ID]}
    with open(path, "rb") as backup_file:
        upload_response = requests.post(
            "https://www.googleapis.com/upload/drive/v3/files",
            params={
                "uploadType": "multipart",
                "fields": "id,webViewLink",
                "supportsAllDrives": "true",
            },
            headers={"Authorization": f"Bearer {access_token}"},
            files={
                "metadata": (
                    "metadata",
                    json.dumps(metadata),
                    "application/json; charset=UTF-8",
                ),
                "file": (path.name, backup_file, "application/sql"),
            },
            timeout=300,
        )
    upload_response.raise_for_status()
    return upload_response.json()


def delete_old_drive_backups(credentials, access_token=None):
    if DRIVE_RETENTION_DAYS <= 0:
        return

    if access_token is None:
        access_token = get_access_token(credentials)

    cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(
        days=DRIVE_RETENTION_DAYS
    )
    headers = {"Authorization": f"Bearer {access_token}"}
    page_token = None
    deleted = 0

    while True:
        params = {
            "q": f"'{GOOGLE_DRIVE_FOLDER_ID}' in parents and trashed = false",
            "fields": "nextPageToken, files(id, name, createdTime)",
            "pageSize": 1000,
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
        }
        if page_token:
            params["pageToken"] = page_token

        response = requests.get(
            "https://www.googleapis.com/drive/v3/files",
            headers=headers,
            params=params,
            timeout=30,
        )
        response.raise_for_status()
        payload = response.json()

        for drive_file in payload.get("files", []):
            name = drive_file.get("name", "")
            created_raw = drive_file.get("createdTime", "")
            if not name.startswith(FILE_PREFIX) or not created_raw:
                continue
            created = datetime.datetime.fromisoformat(created_raw.replace("Z", "+00:00"))
            if created >= cutoff:
                continue

            delete_response = requests.delete(
                f"https://www.googleapis.com/drive/v3/files/{drive_file['id']}",
                headers=headers,
                params={"supportsAllDrives": "true"},
                timeout=30,
            )
            if delete_response.status_code == 404:
                continue
            delete_response.raise_for_status()
            print(f"Deleted old Drive backup: {name}")
            deleted += 1

        page_token = payload.get("nextPageToken")
        if not page_token:
            break

    print(
        f"Drive cleanup: deleted {deleted} backup(s) older than "
        f"{DRIVE_RETENTION_DAYS} days"
    )


def prune_local_backups(backup_dir):
    cutoff = datetime.datetime.now() - datetime.timedelta(days=DAYS_TO_KEEP_BACKUP)
    for backup_file in Path(backup_dir).glob(f"{FILE_PREFIX}*.sql"):
        if datetime.datetime.fromtimestamp(backup_file.stat().st_mtime) < cutoff:
            backup_file.unlink()
            print(f"Deleted old backup: {backup_file}")


def main():
    django.setup()

    if not GOOGLE_DRIVE_FOLDER_ID:
        raise RuntimeError("G_DRIVE_FOLDER_ID is not set")

    backup_dir = Path(os.path.expanduser(BACKUP_DIR_NAME))
    backup_dir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.datetime.now().strftime(FILE_SUFFIX_DATE_FORMAT)
    backup_filename = backup_dir / f"{FILE_PREFIX}{timestamp}.sql"

    credentials = load_credentials()
    access_token = get_access_token(credentials)

    dump_database(backup_filename)
    print(f"Created backup: {backup_filename}")

    uploaded = upload_to_drive(backup_filename, credentials, access_token=access_token)
    link = uploaded.get("webViewLink", uploaded.get("id", ""))
    print(f"Uploaded to Google Drive: {link}")

    delete_old_drive_backups(credentials, access_token=access_token)

    prune_local_backups(backup_dir)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"ERROR: {error}")
        sys.exit(1)
