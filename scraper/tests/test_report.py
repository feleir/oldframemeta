"""The field is defined once (scraper/metasql.py field_exclusions, list_id_sql): metasql's summaries and decks.in_field
use it. scraper/report.py's FIELD is the same field but keeps the TopDeck.gg decks without an archetype (Unclassified
in the reports)."""
import unittest

from scraper import db, metasql, report
from scraper.tests.helpers import memory_store


def one_line(sql):
    return " ".join(sql.split())


class FieldDefinition(unittest.TestCase):
    def test_every_copy_uses_the_one_definition(self):
        self.assertIn(metasql.field_exclusions(), one_line(metasql.FIELD_SQL))
        self.assertIn(metasql.field_exclusions("d0"), one_line(metasql.field_values_sql()))
        self.assertIn(metasql.list_id_sql("d0"), one_line(metasql.field_values_sql()))
        self.assertEqual(metasql.LIST_ID_SQL, metasql.list_id_sql())
        self.assertNotIn("topdeck", report.FIELD)

    def test_the_exclusions(self):
        self.assertEqual(metasql.field_exclusions("d0"),
                         "e.duplicate_of IS NULL AND e.replaced_by IS NULL "
                         "AND NOT (d0.source = 'topdeck' AND d0.archetype_id IS NULL)")
        self.assertEqual(metasql.list_id_sql("d0"), "CASE WHEN d0.has_list = 1 THEN d0.id WHEN t8.has_list = 1 THEN t8.id END")


class Summary(unittest.TestCase):
    def test_the_report_counts_the_field_with_topdeck_decks_unclassified(self):
        con = memory_store()
        self.addCleanup(con.close)
        con.execute("INSERT INTO archetypes (name) VALUES ('Burn')")
        burn = con.execute("SELECT id FROM archetypes").fetchone()[0]
        tc = db.upsert_event(con, "tcdecks", "1", name="Open", date="2026-10-03")
        td = db.upsert_event(con, "topdeck", "t1", name="Online", date="2026-10-04")
        dup = db.upsert_event(con, "tcdecks", "2", name="Open", date="2026-10-03")
        con.execute("UPDATE events SET duplicate_of = ? WHERE id = ?", (tc, dup))
        for source, sid, event, arch in (("tcdecks", "a", tc, burn), ("topdeck", "b", td, burn),
                                         ("topdeck", "c", td, None), ("tcdecks", "d", dup, burn)):
            d = db.upsert_deck(con, source, sid, event_id=event, player=sid)
            con.execute("UPDATE decks SET archetype_id = ? WHERE id = ?", (arch, d))
        # Counted: the tcdecks deck and both TopDeck.gg decks (the one without an archetype as Unclassified); not the
        # deck of the duplicate event.
        self.assertIn("3 decks (", report.summary(con))
        self.assertEqual(con.execute(f"SELECT COUNT(*) {report.FIELD}").fetchone()[0], 3)
        self.assertEqual(con.execute(f"SELECT COUNT(*) {report.FIELD} AND d.archetype_id IS NULL").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
