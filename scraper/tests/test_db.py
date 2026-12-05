"""Columns are added in one place (scraper/db.py add_columns: db.MIGRATIONS, oldschool.OS_MIGRATIONS), and stores are
inspected through db.has_table / db.columns."""
import sqlite3
import unittest
from unittest import mock

from scraper import db, metasql, oldschool


def old_os_store():
    """A store whose os_* tables predate every OS_MIGRATIONS column (oldschool.SCHEMA without them), as an old
    snapshot has them."""
    con = sqlite3.connect(":memory:")
    con.executescript(oldschool.SCHEMA.replace("    duplicate_of  INTEGER,", "").replace(",\n    ruleset       TEXT", ""))
    for table, cols in oldschool.OS_MIGRATIONS.items():
        assert not set(cols) & set(db.columns(con, table)), table
    return con


class Introspection(unittest.TestCase):
    def test_has_table_and_columns(self):
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.execute("CREATE TABLE t (a, b)")
        con.execute("CREATE INDEX t_a ON t (a)")
        self.assertTrue(db.has_table(con, "t"))
        self.assertFalse(db.has_table(con, "t_a"), "an index is not a table")
        self.assertEqual(db.columns(con, "t"), ["a", "b"])
        self.assertEqual(db.columns(con, "missing"), [])

    def test_add_columns_adds_the_missing_in_order_and_skips_absent_tables(self):
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.execute("CREATE TABLE t (a)")
        db.add_columns(con, {"t": {"a": "TEXT", "b": "INTEGER", "c": "TEXT NOT NULL DEFAULT 'x'"}, "absent": {"z": "TEXT"}})
        self.assertEqual(db.columns(con, "t"), ["a", "b", "c"])
        self.assertFalse(db.has_table(con, "absent"))


class OldSchoolMigrations(unittest.TestCase):
    def test_connect_brings_an_old_store_up_to_date(self):
        con = old_os_store()
        self.addCleanup(con.close)
        con.execute("INSERT INTO os_events (id, source_id, name) VALUES (1, 'e1', 'Monthly')")
        oldschool.connect(con)
        for table, cols in oldschool.OS_MIGRATIONS.items():
            self.assertLessEqual(set(cols), set(db.columns(con, table)), table)
        self.assertEqual(con.execute("SELECT source FROM os_events").fetchone()[0], "tcdecks")

    def test_metasql_loads_an_os_store_that_predates_the_migrations(self):
        # metasql keeps its own fallbacks for a store no command has migrated (a restored snapshot): source. Not for
        # duplicate_of and ruleset, in oldschool.SCHEMA from the start.
        lite = sqlite3.connect(":memory:")
        lite.executescript(oldschool.SCHEMA)
        self.addCleanup(lite.close)
        lite.execute("CREATE TABLE events (id INTEGER PRIMARY KEY, date TEXT)")
        lite.execute("INSERT INTO os_events (id, source_id, name, date, variant) VALUES (1, 'e1', 'Monthly', '2026-10-01', 'xpoint')")
        lite.execute("INSERT INTO os_decks (id, source_id, event_id, label, archetype) VALUES (1, 'd1', 1, 'The Deck', 'The Deck')")
        dst = sqlite3.connect(":memory:")
        self.addCleanup(dst.close)
        with mock.patch("builtins.print"):
            counts = metasql.oldschool(lite, dst)
        self.assertEqual(counts["events"], 1)
        self.assertEqual([r[0] for r in dst.execute("SELECT id FROM decks")], [1])


if __name__ == "__main__":
    unittest.main()
