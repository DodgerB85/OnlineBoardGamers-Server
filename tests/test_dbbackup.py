import tempfile
from pathlib import Path

from django.test import SimpleTestCase

from siteUtils.DBbackup import strip_mariadb_sandbox_header


class DBbackupTests(SimpleTestCase):
    def test_strips_mariadb_sandbox_header(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump = Path(tmp) / "dump.sql"
            dump.write_bytes(
                b"/*!999999\\- enable the sandbox mode */\nCREATE TABLE t (id int);\n"
            )

            strip_mariadb_sandbox_header(dump)

            self.assertEqual(dump.read_bytes(), b"CREATE TABLE t (id int);\n")

    def test_keeps_dump_without_sandbox_header(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump = Path(tmp) / "dump.sql"
            dump.write_bytes(b"CREATE TABLE t (id int);\n")

            strip_mariadb_sandbox_header(dump)

            self.assertEqual(dump.read_bytes(), b"CREATE TABLE t (id int);\n")
