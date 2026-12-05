"""The B&R list of an Old School event (scraper/oldschool.py ruleset_of) and its column."""
import sqlite3
import unittest

from scraper import oldschool


class RulesetOf(unittest.TestCase):
    def test_names_that_say_which_list(self):
        cases = {
            "X-point Old School Online Monthly #64": "xpoint",
            "Molins Rules Edició 20 (X Pionts)": "xpoint",
            "Liga Catalana Old School - October 2024 (X-Points Atlantic)": "xpoint",
            "X-mas Xpoints Special 2024 LMOS": "xpoint",
            "Portland War of the Roses II (EC Rules)": "ec",
            "Old School at Eternal Central Weekend": "ec",
            "LCOS #107 - February 2026 (Swedish)": "swedish",
            "The Plague 4 (Swe)": "swedish",
            "Old School Boomers, 08/2026 (Swedish/Ravenna)": "swedish",
            "Lobstercon 2026 (Atlantic)": "atlantic",
            "Molins Rules Edició 25 (Atlantic)": "atlantic",
            "Seattle Old School (Pacific)": "pacific",
            "Pacific Rules Open": "pacific",
            "ChaosCon Boreal": "boreal",
            "Ottawa 4-Strip Open": "boreal",
        }
        for name, want in cases.items():
            with self.subTest(name=name):
                self.assertEqual(oldschool.ruleset_of(name), want)

    def test_unsure_is_none(self):
        for name in [
            "LCOS #113 - August 2026 (LCOS)",                       # a league's own rules
            "Molins Rules Edició 24 (Molins Rules + Fallen)",       # a local change
            "1st Paella Rules Valencia (EC with only 1 Workshop)",  # a list with a change
            "old BeardBrother Open May (restricted = banned)",
            "Liga Catalana Old School - May 2025 (7-Points Singleton)",  # another format
            "n00bcon 2025",
            "Pacific Northwest Old School",                         # a place, not the list
            "Swedish vs Atlantic Showdown",                         # two lists
            "Fishliver Oil Cup 4",
            "",
            None,
        ]:
            with self.subTest(name=name):
                self.assertIsNone(oldschool.ruleset_of(name))

    def test_country_when_the_name_says_nothing(self):
        self.assertEqual(oldschool.ruleset_of("Arvika Festival", "Sweden"), "swedish")
        self.assertEqual(oldschool.ruleset_of("Arvika Festival (Atlantic)", "Sweden"), "atlantic")
        self.assertIsNone(oldschool.ruleset_of("Castle Cup 2025", "Netherlands"))

    def test_the_column_is_added_to_an_older_table_and_filled(self):
        con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        con.execute("CREATE TABLE os_events (id INTEGER PRIMARY KEY, source_id TEXT NOT NULL UNIQUE, name TEXT, "
                    "date TEXT, players INTEGER, platform TEXT, variant TEXT, country TEXT, url TEXT, "
                    "shared_date INTEGER DEFAULT 0, totals_main INTEGER, totals_side INTEGER)")
        con.execute("INSERT INTO os_events (id, source_id, name, date) VALUES (1, '1', 'The Plague 5 (Swe)', '2026-01-10')")
        con.execute("INSERT INTO os_events (id, source_id, name, date) VALUES (2, '2', 'Uthden Troll Cup', '2026-01-11')")
        oldschool.load_taxonomy(con)
        self.assertEqual(con.execute("SELECT id, ruleset FROM os_events ORDER BY id").fetchall(), [(1, "swedish"), (2, None)])


if __name__ == "__main__":
    unittest.main()
