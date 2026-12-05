"""Old School deck pages (python -m unittest discover scraper/tests)."""
import sqlite3
import unittest
from pathlib import Path
from unittest import mock

from scraper import db, metasql, oldschool, oslists
from scraper.tests.helpers import FakeFetcher, memory_store, quiet

FIXTURE = (Path(__file__).parent / "fixtures" / "tcdecks_deck_oldschool.html").read_text(encoding="utf-8")
CHECK_PAGE = '<html><script>document.cookie = "verificado=1"; location.reload();</script>Verificando que no eres un bot...</html>'


class ParseDeck(unittest.TestCase):
    def test_main_and_side(self):
        d = oslists.parse_deck(FIXTURE)
        self.assertEqual(sum(q for q, _ in d["main"]), 59)
        self.assertEqual(sum(q for q, _ in d["side"]), 15)
        self.assertEqual((d["main_total"], d["side_total"]), (59, 15))
        self.assertIn((3, "Birds of Paradise"), d["main"])
        self.assertIn((1, "Ancestral Recall"), d["main"])
        self.assertIn((4, "Blue Elemental Blast"), d["side"])
        self.assertNotIn((4, "Blue Elemental Blast"), d["main"])

    def test_no_table_is_none(self):
        self.assertIsNone(oslists.parse_deck("<html><body>No deck</body></html>"))

    def test_check_page_is_an_error(self):
        with self.assertRaises(ValueError):
            oslists.parse_deck(CHECK_PAGE)


class Store(unittest.TestCase):
    def setUp(self):
        self.con = sqlite3.connect(":memory:")
        oldschool.connect(self.con)
        oslists.connect(self.con)

    def test_ok_and_counts(self):
        self.assertEqual(oslists.store(self.con, 7, oslists.parse_deck(FIXTURE)), "ok")
        rows = dict(self.con.execute("SELECT board, SUM(qty) FROM os_deck_cards WHERE deck_id = 7 GROUP BY board").fetchall())
        self.assertEqual(rows, {"main": 59, "side": 15})
        self.assertEqual(self.con.execute("SELECT status, main, side FROM os_deck_fetch").fetchone(), ("ok", 59, 15))

    def test_mismatch_is_flagged(self):
        d = oslists.parse_deck(FIXTURE)
        d["main_total"] = 60
        self.assertEqual(oslists.store(self.con, 8, d), "mismatch")

    def test_empty(self):
        self.assertEqual(oslists.store(self.con, 9, None), "empty")


class MetaSqlLists(unittest.TestCase):
    """metasql.oldschool() copies the lists into the Old School serving DB with resolved card ids, the
    Old School cards (plus any other card the lists play) and their Old School prices."""

    def setUp(self):
        con = self.con = sqlite3.connect(":memory:")
        self.addCleanup(con.close)
        db.init(con)
        oldschool.connect(con)
        oslists.connect(con)
        cards = [  # oracle id, name, cost, cmc, type, colours, premodern, oldschool
            ("oid-juzam", "Juzám Djinn", "{2}{B}{B}", 4, "Creature — Djinn", "B", "not_legal", "legal"),
            ("oid-lotus", "Black Lotus", "{0}", 0, "Artifact", "", "not_legal", "restricted"),
            ("oid-library", "Library of Alexandria", "", 0, "Land", "", "not_legal", "restricted"),
            ("oid-bolt", "Lightning Bolt", "{R}", 1, "Instant", "R", "legal", "legal"),
            ("oid-fow", "Force of Will", "{3}{U}{U}", 5, "Instant", "U", "legal", "not_legal"),  # played in a list
            ("oid-goyf", "Plague Rats", "{2}{B}", 3, "Creature", "B", "legal", "not_legal"),  # not played: left out
        ]
        con.executemany("INSERT INTO cards (oracle_id, name, mana_cost, cmc, type_line, colors, premodern, oldschool, artist) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Artist')", cards)
        con.executemany("INSERT INTO card_names VALUES (?, ?)", [
            ("juzam djinn", "oid-juzam"), ("black lotus", "oid-lotus"), ("library of alexandria", "oid-library"),
            ("lightning bolt", "oid-bolt"), ("force of will", "oid-fow"), ("plague rats", "oid-goyf")])
        con.executemany("INSERT INTO os_card_prices (oracle_id, date, cheapest_cm_id, cheapest_price) VALUES (?, '2026-10-31', ?, ?)",
                        [("oid-lotus", 101, 20000.0), ("oid-bolt", 102, 2.0), ("oid-goyf", 103, 0.2)])
        con.executemany("INSERT INTO os_ce_card_prices (oracle_id, date, cheapest_id, cheapest_cm_id, cheapest_price) "
                        "VALUES (?, '2026-10-31', ?, ?, ?)",
                        [("oid-lotus", "ce-lotus", 201, 3000.0), ("oid-bolt", "bolt", 102, 2.0)])
        con.executemany("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-31', ?, ?, ?)",
                        [(101, 19000.0, 20000.0), (201, 2900.0, 3000.0), (103, 0.1, 0.2)])
        con.execute("INSERT INTO os_events (id, source_id, name, date, players, variant) VALUES (1, 'e1', 'Monthly', '2026-09-15', 8, 'xpoint')")
        con.execute("INSERT INTO os_events (id, source_id, name, date, players, variant) VALUES (2, 'e2', 'Singleton', '2026-09-16', 8, '7pts')")
        for i, (event, label) in enumerate([(1, "BR Midrange"), (1, "The Deck"), (1, "Robots"), (2, "BR Midrange"),
                                            (1, "The deck"), (1, "Robots")], 1):
            con.execute("INSERT INTO os_decks (id, source_id, event_id, label, archetype) VALUES (?, ?, ?, ?, ?)",
                        (i, f"d{i}", event, label, label))
        lists = {1: ("ok", [("main", "Juzam Djinn", 4), ("main", "LIGHTNING BOLT", 4), ("main", "Black Lotus", 1),
                            ("main", "Force of Will", 1), ("side", "Serra", 1)]),
                 2: ("mismatch", [("main", "Library of Alexandria", 1)]),
                 3: ("empty", []),
                 4: ("ok", [("main", "Black Lotus", 1)])}  # a 7-Points event: left out
        for deck, (status, cards) in lists.items():
            con.execute("INSERT INTO os_deck_fetch VALUES (?, ?, 0, 0, '2026-10-31')", (deck, status))
            con.executemany("INSERT INTO os_deck_cards VALUES (?, ?, ?, ?)", [(deck, b, c, q) for b, c, q in cards])

    def _build(self):
        dst = sqlite3.connect(":memory:")
        self.addCleanup(dst.close)
        counts = metasql.oldschool(self.con, dst)
        return dst, counts

    def test_lists_are_copied_with_card_ids(self):
        dst, counts = self._build()
        rows = {(r[0], r[2]): r for r in dst.execute("SELECT deck_id, board, raw_name, set_code, qty, oracle_id FROM deck_cards")}
        self.assertEqual(rows[(1, "Juzam Djinn")][5], "oid-juzam")  # accent-insensitive
        self.assertEqual(rows[(1, "LIGHTNING BOLT")][5], "oid-bolt")
        self.assertIsNone(rows[(1, "Serra")][5])
        self.assertEqual(rows[(2, "Library of Alexandria")][4], 1)  # mismatch lists count
        self.assertNotIn(4, {r[0] for r in rows})
        self.assertEqual(counts["lists"], 2)
        self.assertEqual(counts["unresolved"], [("Serra", 1)])
        has_list = dict(dst.execute("SELECT id, has_list FROM decks"))
        self.assertEqual(has_list, {1: 1, 2: 1, 3: 0, 5: 0, 6: 0})

    def test_label_variants_are_one_archetype(self):
        dst, _ = self._build()
        names = dict(dst.execute("SELECT id, name FROM archetypes"))
        decks = {r[0]: (r[1], names.get(r[2])) for r in dst.execute("SELECT id, archetype, archetype_id FROM decks")}
        # "The deck" joins "The Deck" (most decks win; a tie goes to the alphabetically first spelling)
        self.assertEqual(decks[5], ("The Deck", "The Deck"))
        self.assertEqual(sorted(names.values()), ["BR Midrange", "Robots", "The Deck"])
        self.assertEqual(oldschool.label_key("U/R Burn"), oldschool.label_key("UR burn"))

    def test_processing_stores_the_merged_names(self):
        renamed = oldschool.merge_label_variants(self.con)
        self.assertEqual(renamed, {"The deck": "The Deck"})
        self.assertEqual(self.con.execute("SELECT archetype FROM os_decks WHERE id = 5").fetchone()[0], "The Deck")
        self.assertEqual(oldschool.merge_label_variants(self.con), {})  # idempotent

    def test_old_school_cards_and_prices(self):
        dst, _ = self._build()
        dst.row_factory = sqlite3.Row
        cards = {r["oracle_id"]: dict(r) for r in dst.execute("SELECT * FROM cards")}
        # Old School cards, plus Force of Will because a list plays it; not the unplayed Premodern card
        self.assertEqual(set(cards), {"oid-juzam", "oid-lotus", "oid-library", "oid-bolt", "oid-fow"})
        self.assertEqual((cards["oid-juzam"]["name"], cards["oid-juzam"]["cmc"], cards["oid-juzam"]["artist"]),
                         ("Juzám Djinn", 4.0, "Artist"))
        self.assertFalse(db.has_table(dst, "card_names"))  # the site never reads it (metasql.SITE_TABLES)
        prices = {r["oracle_id"]: dict(r) for r in dst.execute("SELECT * FROM card_prices")}
        self.assertEqual({k: v["cheapest_price"] for k, v in prices.items()}, {"oid-lotus": 20000.0, "oid-bolt": 2.0})
        # With Collectors' Edition counted (ce_* columns)
        self.assertEqual((prices["oid-lotus"]["ce_cheapest_id"], prices["oid-lotus"]["ce_cheapest_price"]), ("ce-lotus", 3000.0))
        self.assertIn("ce_cheapest_price", db.columns(dst, "card_prices"))
        self.assertEqual({r[0] for r in dst.execute("SELECT id_product FROM cm_prices")}, {101, 201})

    def test_without_list_tables(self):
        for t in ("os_deck_cards", "os_deck_fetch"):
            self.con.execute(f"DROP TABLE {t}")
        dst, counts = self._build()
        self.assertEqual((counts["lists"], counts["deck_cards"]), (0, 0))
        self.assertEqual({r[0] for r in dst.execute("SELECT has_list FROM decks")}, {0})
        self.assertEqual(counts["cards"], 4)  # the Old School cards still



class Seed(unittest.TestCase):
    """The backfill travels to production as a seed keyed by tcdecks deck id, not internal ids."""

    def _store(self, decks):
        con = sqlite3.connect(":memory:")
        oldschool.connect(con)
        oslists.connect(con)
        con.execute("INSERT INTO os_events (id, source_id, name, date) VALUES (1, 'e1', 'Event', '2026-10-01')")
        con.executemany("INSERT INTO os_decks (id, source_id, event_id) VALUES (?, ?, 1)", decks)
        return con

    def test_round_trip_matches_by_tcdecks_id(self):
        import tempfile
        src = self._store([(1, "d100"), (2, "d200")])
        oslists.store(src, 1, oslists.parse_deck(FIXTURE))
        path = Path(tempfile.mkdtemp()) / "seed.sql.gz"
        self.assertEqual(oslists.dump_seed(src, path), 1)
        # production: same tcdecks deck under another internal id, plus a deck the seed does not know
        dst = self._store([(7, "d300"), (9, "d100")])
        self.assertEqual(oslists.load_seed(dst, path), 1)
        self.assertEqual(dst.execute("SELECT SUM(qty) FROM os_deck_cards WHERE deck_id = 9 AND board = 'main'").fetchone()[0], 59)
        self.assertEqual(oslists.load_seed(dst, path), 0)  # only once: lists exist now


class FetchLists(unittest.TestCase):
    def store(self):
        con = memory_store(row_factory=False, lists=True)
        self.addCleanup(con.close)
        con.execute("INSERT INTO os_events (id, source_id, name, date) VALUES (1, 'e1', 'Old', '2026-09-01')")
        con.execute("INSERT INTO os_events (id, source_id, name, date) VALUES (2, 'e2', 'New', '2026-10-01')")
        con.execute("INSERT INTO os_decks (id, source_id, event_id, url) VALUES (1, 'd1', 1, 'deck.php?id=1&iddeck=1')")
        con.execute("INSERT INTO os_decks (id, source_id, event_id, url) VALUES (2, 'd2', 2, 'deck.php?id=2&iddeck=2')")
        return con

    PAGES = {"https://www.tcdecks.net/deck.php?id=1&iddeck=1": FIXTURE, "https://www.tcdecks.net/deck.php?id=2&iddeck=2": FIXTURE}

    def test_every_deck_newest_first(self):
        con = self.store()
        fetcher = FakeFetcher(self.PAGES)
        self.assertIs(quiet(oslists.fetch_lists, fetcher, con), True)
        self.assertEqual(fetcher.urls, ["https://www.tcdecks.net/deck.php?id=2&iddeck=2",
                                        "https://www.tcdecks.net/deck.php?id=1&iddeck=1"], "newest event first")
        self.assertEqual(con.execute("SELECT deck_id, status FROM os_deck_fetch ORDER BY deck_id").fetchall(),
                         [(1, "ok"), (2, "ok")])
        self.assertFalse(con.in_transaction, "committed")

    def test_a_failed_page_is_recorded(self):
        con = self.store()
        pages = dict(self.PAGES)
        del pages["https://www.tcdecks.net/deck.php?id=1&iddeck=1"]  # KeyError: a failed fetch
        with self.assertRaisesRegex(RuntimeError, "old school lists: 1 of 2 could not be parsed"):
            quiet(oslists.fetch_lists, FakeFetcher(pages), con)  # over the failure share, after committing
        self.assertEqual(dict(con.execute("SELECT deck_id, status FROM os_deck_fetch").fetchall()), {1: "failed", 2: "ok"})

    def test_a_budget_stop_commits_and_returns_false(self):
        con = self.store()
        # The deadline check before each deck: the first passes, the second is past the budget.
        with mock.patch("time.monotonic", side_effect=[0, 100]):
            done = quiet(oslists.fetch_lists, FakeFetcher(self.PAGES), con, deadline=50)
        self.assertIs(done, False)
        self.assertFalse(con.in_transaction, "committed")
        self.assertEqual(con.execute("SELECT deck_id, status FROM os_deck_fetch").fetchall(), [(2, "ok")])


if __name__ == "__main__":
    unittest.main()
