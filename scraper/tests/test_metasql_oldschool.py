"""Old School's X-points tables (xp_events, xp_cards, xp_decks) and rule-set data (card_rules): metasql's SQL on a
fixture with every case the site's query distinguishes, plus full metasql.sync() end-to-end builds including stale
oldschool.sqlite removal when os_events is absent — all running unconditionally on real SQLite."""
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scraper import metasql, oslists
from scraper.tests.helpers import store

EVENTS = [  # id, date, ruleset
    (1, "2026-02-01", "xpoint"),  # every deck listed: its lists
    (2, "2026-03-01", "xpoint"),  # one deck of two listed, card totals: its totals
    (3, "2026-03-05", "xpoint"),  # one deck of two listed, no totals: its lists
    (4, "2026-04-01", "xpoint"),  # nothing listed, no totals: no numbers
    (5, "2025-12-31", "xpoint"),  # before the list
    (6, "2026-05-01", "ec"),      # another rule set
    (7, "TBA", "xpoint"),         # malformed date: compared as text, as the site compares it ('TBA' > '2026-…')
    (8, None, "xpoint"),          # undated
    (9, "2026-06-01", "xpoint"),  # no decks
]
DECKS = [(101, 1, 1), (102, 1, 1), (201, 2, 1), (202, 2, 0), (301, 3, 1), (302, 3, 0), (401, 4, 0), (501, 5, 1),
         (601, 6, 1), (701, 7, 1), (801, 8, 1)]  # id, event, has_list
CARDS = [  # deck, board, raw name, qty, oracle id
    (101, "main", "Black Lotus", 1, "o-lotus"), (101, "main", "Mox Ruby", 1, "o-mox"), (101, "side", "Mind Twist", 1, "o-twist"),
    (102, "main", "Black Lotus", 1, "o-lotus"), (102, "main", "Unknown Card", 4, None),
    (201, "main", "Mind Twist", 1, "o-twist"),
    (301, "main", "Library of Alexandria", 1, "o-lib"), (301, "side", "Black Lotus", 1, "o-lotus"),
    (501, "main", "Black Lotus", 1, "o-lotus"), (601, "main", "Black Lotus", 1, "o-lotus"),
    (701, "main", "Black Lotus", 1, "o-lotus"), (801, "main", "Black Lotus", 1, "o-lotus"),
]


class XpointAndRuleTables(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        pm_path = Path(self.tmp.name) / "pm.sqlite"
        pm = sqlite3.connect(pm_path)
        pm.execute("CREATE TABLE cm_prices (id_product INTEGER, date TEXT, trend REAL, low REAL)")
        pm.executemany("INSERT INTO cm_prices VALUES (?, ?, ?, ?)", [
            (1001, "2026-11-01", 10000, 8000),   # trend at least half the low: the trend
            (1002, "2026-11-01", 3000, 9000),    # trend under half the low: the low, after any trended printing
            (1003, "2026-11-01", 100, 90),       # Collectors' Edition: not an original
            (1005, "2026-11-01", 1, 1),
            (2001, "2026-11-01", None, 50),      # no trend: the low
            (3001, "2026-11-01", 5, 4),
            (4001, "2026-10-01", 7000, 6000),    # only an older guide's row: unlisted today
            (5002, "2026-11-01", 300, 300), (5003, "2026-11-01", 300, 300), (5004, "2026-11-01", 300, 300),
        ])
        pm.commit()
        pm.close()

        self.con = sqlite3.connect(":memory:")
        self.addCleanup(self.con.close)
        self.con.execute("ATTACH DATABASE ? AS pm", (str(pm_path),))
        x = self.con.execute
        x("CREATE TABLE events (id INTEGER, date TEXT, ruleset TEXT)")
        x("CREATE TABLE decks (id INTEGER, event_id INTEGER, has_list INTEGER)")
        x("CREATE TABLE deck_cards (deck_id INTEGER, board TEXT, raw_name TEXT, qty INTEGER, oracle_id TEXT)")
        x("CREATE TABLE cards (oracle_id TEXT, name TEXT)")
        x("CREATE TABLE card_totals (event_id INTEGER, board TEXT, card TEXT, copies INTEGER)")
        x("CREATE TABLE points (card TEXT, points INTEGER)")
        x("CREATE TABLE printings (oracle_id TEXT, set_code TEXT, set_name TEXT, cardmarket_id INTEGER, digital INTEGER, oversized INTEGER)")
        x("CREATE TABLE card_prices (oracle_id TEXT, cheapest_price REAL, ce_cheapest_price REAL)")
        self.con.executemany("INSERT INTO events VALUES (?, ?, ?)", EVENTS)
        self.con.executemany("INSERT INTO decks VALUES (?, ?, ?)", DECKS)
        self.con.executemany("INSERT INTO deck_cards VALUES (?, ?, ?, ?, ?)", CARDS)
        self.con.executemany("INSERT INTO cards VALUES (?, ?)", [
            ("o-lotus", "Black Lotus"), ("o-mox", "Mox Ruby"), ("o-twist", "Mind Twist"), ("o-lib", "Library of Alexandria"),
            ("o-twin", "Timetwister")])
        self.con.executemany("INSERT INTO card_totals VALUES (?, ?, ?, ?)", [(2, "main", "Mind Twist", 2), (2, "side", "Black Lotus", 1)])
        self.con.executemany("INSERT INTO points VALUES (?, ?)", [("Black Lotus", 3), ("Mind Twist", 4), ("Library of Alexandria", 3)])
        self.con.executemany("INSERT INTO printings VALUES (?, ?, ?, ?, ?, ?)", [
            ("o-lotus", "lea", "Limited Edition Alpha", 1001, 0, 0),
            ("o-lotus", "leb", "Limited Edition Beta", 1002, 0, 0),
            ("o-lotus", "ced", "Collectors' Edition", 1003, 0, 0),
            ("o-lotus", "lea", "Alpha (digital)", 1004, 1, 0),   # digital: not a printing here
            ("o-lotus", "leb", "Beta (oversized)", 1005, 0, 1),  # oversized: neither
            ("o-mox", "sum", "Summer Magic", 2001, 0, 0),
            ("o-twist", "3ed", "Revised Edition", 3001, 0, 0),
            ("o-lib", "arn", "Arabian Nights", 4001, 0, 0),
            # Same trended price in Beta and Alpha: lowest set code, then product, whatever row order.
            ("o-twin", "leb", "Limited Edition Beta", 5003, 0, 0), ("o-twin", "leb", "Limited Edition Beta", 5002, 0, 0),
            ("o-twin", "lea", "Limited Edition Alpha", 5004, 0, 0)])
        self.con.executemany("INSERT INTO card_prices VALUES (?, ?, ?)", [("o-lotus", 9000, 100), ("o-mox", 40, None)])
        for table, create, indexes in metasql.xp_sql() + [("card_rules", metasql.card_rules_sql(True), metasql.CARD_RULES_INDEXES)]:
            x(create)
            for stmt in indexes:
                x(stmt)

    def rows(self, sql):
        return self.con.execute(sql).fetchall()

    def test_the_events_and_where_their_numbers_come_from(self):
        self.assertEqual(self.rows("SELECT id, date, decks, lists, totals, source, counted, points FROM xp_events ORDER BY id"), [
            (1, "2026-02-01", 2, 2, 0, "lists", 2, 10),   # 2 Lotus (3 each), 1 Mind Twist (4)
            (2, "2026-03-01", 2, 1, 1, "totals", 2, 11),  # totals: 2 Mind Twist, 1 Lotus
            (3, "2026-03-05", 2, 1, 0, "lists", 1, 6),    # Library, and Lotus in the sideboard
            (4, "2026-04-01", 1, 0, 0, None, 0, None),
            (7, "TBA", 1, 1, 0, "lists", 1, 3),
        ])

    def test_the_cards_from_that_source(self):
        self.assertEqual(self.rows("SELECT event_id, date, board, card, copies FROM xp_cards ORDER BY 1, 3, 4"), [
            (1, "2026-02-01", "main", "Black Lotus", 2), (1, "2026-02-01", "main", "Mox Ruby", 1),
            (1, "2026-02-01", "main", "Unknown Card", 4),  # no card matched: the name as written
            (1, "2026-02-01", "side", "Mind Twist", 1),
            (2, "2026-03-01", "main", "Mind Twist", 2), (2, "2026-03-01", "side", "Black Lotus", 1),  # the totals, not deck 201
            (3, "2026-03-05", "main", "Library of Alexandria", 1), (3, "2026-03-05", "side", "Black Lotus", 1),
            (7, "TBA", "main", "Black Lotus", 1),
        ])

    def test_each_listed_decks_pointed_cards_both_boards_together(self):
        self.assertEqual(self.rows("SELECT deck_id, card, copies FROM xp_decks ORDER BY 1, 2"), [
            (101, "Black Lotus", 1), (101, "Mind Twist", 1), (102, "Black Lotus", 1), (201, "Mind Twist", 1),
            (301, "Black Lotus", 1), (301, "Library of Alexandria", 1), (701, "Black Lotus", 1),
        ])

    def test_each_cards_printings_and_policy_prices(self):
        got = [(r[0], r[1], json.loads(r[2]), *r[3:]) for r in self.rows("SELECT * FROM card_rules ORDER BY oracle_id")]
        self.assertEqual(got, [
            ("o-lib", "Library of Alexandria", ["arn"], None, None, None, None, None),  # unlisted today: no original price
            ("o-lotus", "Black Lotus", ["ced", "lea", "leb"], 10000.0, 1001, "Limited Edition Alpha", 9000.0, 100.0),
            ("o-mox", "Mox Ruby", ["sum"], 50.0, 2001, "Summer Magic", 40.0, None),  # Summer Magic counts as an original
            ("o-twin", "Timetwister", ["lea", "leb"], 300.0, 5004, "Limited Edition Alpha", None, None),  # a tie: lea first
            ("o-twist", "Mind Twist", ["3ed"], None, None, None, None, None),
        ])

    def test_without_ce_prices_reprints_ce_is_null(self):
        self.con.execute("DROP TABLE card_rules")
        self.con.execute(metasql.card_rules_sql(False))
        self.assertEqual(self.rows("SELECT oracle_id, reprints_ce FROM card_rules ORDER BY 1"),
                         [("o-lib", None), ("o-lotus", None), ("o-mox", None), ("o-twin", None), ("o-twist", None)])

    def test_equal_prices_pick_the_same_printing_whatever_the_order(self):
        self.con.execute("CREATE TABLE printings_rev AS SELECT * FROM printings ORDER BY cardmarket_id DESC")
        sql = metasql.card_rules_sql(True).replace("CREATE TABLE card_rules AS", "").replace("FROM printings p", "FROM printings_rev p")
        got = self.con.execute(f"SELECT originals_product FROM ({sql}) r WHERE oracle_id = 'o-twin'").fetchall()
        self.assertEqual(got, [(5004,)])


class XpointLoad(unittest.TestCase):
    """A full metasql.sync() builds xp_events/xp_cards/xp_decks and card_rules in oldschool.sqlite,
    and a store without os_events removes any stale oldschool.sqlite."""

    def test_end_to_end_build_and_stale_removal(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "store.sqlite"
            out = Path(tmp) / "meta"
            con, _ = store()
            oslists.connect(con)
            con.execute("INSERT INTO os_events (id, source_id, name, date, players, platform, variant, ruleset) "
                        "VALUES (2, '5001', 'X-Points Open', '2026-10-17', 8, 'paper', 'xpoint', 'xpoint')")
            for i, (player, arch) in enumerate((("Jo", "The Deck"), ("Kim", "Robots"), ("Lu", "Zoo")), start=4):
                con.execute("INSERT INTO os_decks (id, source_id, event_id, player, label, archetype, rank_text, rank_low, rank_high) "
                            "VALUES (?, ?, 2, ?, ?, ?, ?, ?, ?)", (i, str(7000 + i), player, arch, arch, str(i - 3), i - 3, i - 3))
            for deck, board, card, qty in ((4, "main", "Black Lotus", 1), (4, "main", "Mind Twist", 1), (4, "side", "Black Lotus", 1),
                                           (5, "main", "Black Lotus", 1), (5, "main", "Mox Pearl", 1)):
                con.execute("INSERT INTO os_deck_cards VALUES (?, ?, ?, ?)", (deck, board, card, qty))
            for deck in (4, 5):
                con.execute("INSERT INTO os_deck_fetch VALUES (?, 'ok', 2, 1, '2026-10-18')", (deck,))
            for oid, name in (("o-lotus", "Black Lotus"), ("o-twist", "Mind Twist")):
                con.execute("INSERT INTO cards (oracle_id, name, oldschool) VALUES (?, ?, 'legal')", (oid, name))
                con.execute("INSERT INTO card_names VALUES (?, ?)", (name.lower(), oid))
            con.execute("INSERT INTO printings (scryfall_id, oracle_id, set_code, set_name, cardmarket_id, digital, oversized) "
                        "VALUES ('s-lotus', 'o-lotus', 'lea', 'Limited Edition Alpha', 1001, 0, 0)")
            con.execute("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-11-01', 1001, 8000, 10000)")
            con.executemany("INSERT INTO os_points VALUES (?, ?)", [("Black Lotus", 3), ("Mind Twist", 4), ("Mox Pearl", 2)])
            con.commit()
            disk = sqlite3.connect(path)
            con.backup(disk)
            disk.close()
            con.close()

            with mock.patch("builtins.print"):
                metasql.sync(str(path), out)

            pm = sqlite3.connect(out / "premodern.sqlite")
            os_con = sqlite3.connect(out / "oldschool.sqlite")
            self.addCleanup(pm.close)
            self.addCleanup(os_con.close)

            [(eid,)] = os_con.execute("SELECT id FROM events WHERE source_id = '5001'").fetchall()
            self.assertEqual(os_con.execute("SELECT id, decks, lists, source, counted, points FROM xp_events").fetchall(),
                             [(eid, 3, 2, "lists", 2, 15)])  # Lotus 3 × 3, Mind Twist 4, Mox Pearl 2
            self.assertEqual(os_con.execute("SELECT points_since FROM site_meta").fetchall(), [(metasql.POINTS_SINCE,)])
            self.assertEqual(pm.execute("SELECT points_since FROM site_meta").fetchall(), [(None,)])
            self.assertEqual(pm.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='xp_events'").fetchall(), [])
            self.assertEqual(os_con.execute("SELECT originals FROM card_rules WHERE oracle_id = 'o-lotus'").fetchall(), [(10000.0,)])
            # Both databases share the exact same synced_at timestamp.
            self.assertEqual(pm.execute("SELECT synced_at FROM sync_info").fetchone(),
                             os_con.execute("SELECT synced_at FROM sync_info").fetchone())
            pm.close()
            os_con.close()

            # Drop os_* tables from the source store -> stale oldschool.sqlite is removed.
            src = sqlite3.connect(path)
            for t in ("os_deck_cards", "os_deck_fetch", "os_card_totals", "os_points", "os_decks", "os_events"):
                src.execute(f"DROP TABLE IF EXISTS {t}")
            src.commit()
            src.close()
            with mock.patch("builtins.print"):
                metasql.sync(str(path), out)
            self.assertTrue((out / "premodern.sqlite").exists())
            self.assertFalse((out / "oldschool.sqlite").exists())


if __name__ == "__main__":
    unittest.main()
