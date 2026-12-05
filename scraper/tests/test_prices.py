"""card_prices in two currencies, and a fresh database initialising (python -m unittest discover scraper/tests).

An in-memory store with a few printings pins the rule: the original printing's price and the
cheapest tournament-legal paper printing's price, in EUR from the Cardmarket guide rows (trend,
else low; cheapest among printings with a trend) and in USD from the latest tcg_prices snapshot
(TCGplayer market price), with the marketplace ids of the printings chosen.
"""
import sqlite3
import unittest

from scraper import cards, db, metasql


def store():
    """An in-memory store initialised exactly as db.connect() does it (schema, migrations, indexes)."""
    con = sqlite3.connect(":memory:")
    con.row_factory = sqlite3.Row
    db.init(con)
    con.execute("INSERT INTO cards (oracle_id, name, original_id) VALUES ('o1', 'Cursed Scroll', 'tmp')")
    # (scryfall_id, set, released, cardmarket_id, tcgplayer_id, set_type, promo, digital, oversized, Old School)
    rows = [
        ("tmp", "tmp", "1997-10-14", 1, 101, "expansion", 0, 0, 0, "legal"),   # original
        ("wc98", "wc98", "1998-08-12", 2, 102, "memorabilia", 0, 0, 0, "legal"),  # gold border: never cheapest
        ("plst", "plst", "2021-01-01", 3, 103, "masters", 0, 0, 0, "not_legal"),    # reprint, modern frame
        ("prm", "prm", "2001-01-01", 4, 104, "promo", 1, 0, 0, "legal"),       # promo: allowed as cheapest
    ]
    con.executemany(
        "INSERT INTO printings (scryfall_id, oracle_id, set_code, set_name, released_at, cardmarket_id, "
        "tcgplayer_id, set_type, promo, digital, oversized, oldschool) VALUES (?, 'o1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [(r[0], r[1], r[1], *r[2:]) for r in rows])
    return con


class Legalities(unittest.TestCase):
    """The formats' legalities are written once (cards.PREMODERN_LEGAL, OLD_SCHOOL_LEGAL); the SQL is derived."""

    def test_the_sql_lists_come_from_the_tuples(self):
        self.assertEqual(metasql.PREMODERN_LEGAL, "('legal', 'banned')")
        self.assertEqual(metasql.OLD_SCHOOL_LEGAL, "('legal', 'restricted', 'banned')")
        self.assertEqual(cards.OLD_SCHOOL_PRINTINGS, "p.oldschool IN ('legal', 'restricted', 'banned')")
        self.assertEqual(cards.OLD_SCHOOL_ALLOWED,
                         "(p.oldschool IN ('legal', 'restricted', 'banned') OR NOT EXISTS (SELECT 1 FROM printings p2 "
                         "WHERE p2.oracle_id = p.oracle_id AND p2.oldschool IN ('legal', 'restricted', 'banned')))")
        self.assertEqual(cards.sql_in(("it's",)), "('it''s')")


class CardPrices(unittest.TestCase):
    def test_eur_and_usd_pick_their_own_cheapest_printing(self):
        con = store()
        # Cardmarket: tmp trend 80, plst trend 40, wc98 low 5 (no trend), prm low 1 (no trend)
        con.executemany("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-30', ?, ?, ?)",
                        [(1, 70, 80), (2, 5, None), (3, 35, 40), (4, 1, None)])
        # TCGplayer via Scryfall: tmp 90, plst 50, wc98 3, prm 45
        con.executemany("INSERT INTO tcg_prices (date, scryfall_id, usd) VALUES ('2026-10-30', ?, ?)",
                        [("tmp", 90), ("plst", 50), ("wc98", 3), ("prm", 45)])
        cards.update_card_prices(con)
        r = con.execute("SELECT * FROM card_prices").fetchone()
        self.assertEqual((r["original_price"], r["original_cm_id"]), (80, 1))
        # EUR: cheapest among printings with a trend (plst), not the lone promo listing
        self.assertEqual((r["cheapest_id"], r["cheapest_price"], r["cheapest_cm_id"]), ("plst", 40, 3))
        self.assertEqual((r["original_usd"], r["original_tcg_id"], r["usd_date"]), (90, 101, "2026-10-30"))
        # USD: market prices are sales-based, so the promo counts; gold-bordered wc98 never does
        self.assertEqual((r["cheapest_usd_id"], r["cheapest_usd"], r["cheapest_usd_tcg_id"]), ("prm", 45, 104))

    def test_a_trend_far_below_the_lowest_listing_is_not_a_price(self):
        con = store()
        # plst: trend 0.02 while the cheapest copy is listed at 5 (a Secret Lair Counterspell);
        # tmp: trend 80; the promo has a listing only
        con.executemany("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-30', ?, ?, ?)",
                        [(1, 70, 80), (3, 5, 0.02), (4, 60, None)])
        cards.update_card_prices(con)
        r = con.execute("SELECT cheapest_id, cheapest_price, cheapest_trend FROM card_prices").fetchone()
        self.assertEqual(tuple(r), ("tmp", 80, 80))
        # with no trusted trend anywhere, the lowest listing decides
        con.execute("UPDATE cm_prices SET trend = NULL WHERE id_product = 1")
        cards.update_card_prices(con)
        r = con.execute("SELECT cheapest_id, cheapest_price FROM card_prices").fetchone()
        self.assertEqual(tuple(r), ("plst", 5))

    def test_a_printing_with_no_copy_listed_is_never_the_cheapest(self):
        con = store()
        # plst: a trend of 0.25 but nothing for sale (a Summer Magic Tundra); tmp: listed, trend 80
        con.executemany("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-30', ?, ?, ?)",
                        [(1, 70, 80), (3, None, 0.25)])
        cards.update_card_prices(con)
        r = con.execute("SELECT cheapest_id, cheapest_price FROM card_prices").fetchone()
        self.assertEqual(tuple(r), ("tmp", 80))

    def test_latest_snapshot_wins(self):
        con = store()
        con.execute("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-30', 1, 70, 80)")
        con.executemany("INSERT INTO tcg_prices (date, scryfall_id, usd) VALUES (?, 'tmp', ?)",
                        [("2026-10-01", 60), ("2026-10-30", 90)])
        cards.update_card_prices(con)
        r = con.execute("SELECT cheapest_usd, usd_date FROM card_prices").fetchone()
        self.assertEqual(tuple(r), (90, "2026-10-30"))

    def test_no_usd_snapshot_leaves_usd_empty(self):
        con = store()
        con.execute("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-30', 1, 70, 80)")
        cards.update_card_prices(con)
        r = con.execute("SELECT cheapest_price, cheapest_usd, usd_date FROM card_prices").fetchone()
        self.assertEqual(tuple(r), (80, None, None))


class PrunePrices(unittest.TestCase):
    def test_daily_rows_for_45_days_then_one_snapshot_a_week(self):
        from datetime import date, timedelta
        con = store()
        today = date(2026, 11, 6)
        days = [today - timedelta(days=i) for i in range(0, 120)]
        con.executemany("INSERT INTO cm_prices (date, id_product, trend) VALUES (?, 1, 1)", [(d.isoformat(),) for d in days])
        cards.prune_cm_prices(con, 45, today)
        kept = [r[0] for r in con.execute("SELECT date FROM cm_prices ORDER BY date")]
        recent = [d for d in kept if d >= (today - timedelta(days=45)).isoformat()]
        old = [d for d in kept if d < (today - timedelta(days=45)).isoformat()]
        self.assertEqual(len(recent), 46)
        self.assertTrue(10 <= len(old) <= 12, old)  # ~one per week over the older 74 days
        weeks = {date.fromisoformat(d).strftime("%Y-%W") for d in old}
        self.assertEqual(len(weeks), len(old))

    def test_tcg_prices_daily_for_45_days_then_weekly(self):
        from datetime import date, timedelta
        con = store()
        today = date(2026, 11, 6)
        days = [today - timedelta(days=i) for i in range(0, 120)]
        con.executemany("INSERT INTO tcg_prices (date, scryfall_id, usd) VALUES (?, 'tmp', 1.0)",
                        [(d.isoformat(),) for d in days])
        pruned = cards.prune_tcg_prices(con, 45, today)
        self.assertGreater(pruned, 0)
        kept = [r[0] for r in con.execute("SELECT date FROM tcg_prices ORDER BY date")]
        recent = [d for d in kept if d >= (today - timedelta(days=45)).isoformat()]
        old = [d for d in kept if d < (today - timedelta(days=45)).isoformat()]
        self.assertEqual(len(recent), 46)
        self.assertTrue(10 <= len(old) <= 12, old)
        weeks = {date.fromisoformat(d).strftime("%Y-%W") for d in old}
        self.assertEqual(len(weeks), len(old))


class OldSchoolPrices(unittest.TestCase):
    def test_old_school_takes_old_frame_printings_only(self):
        con = store()
        con.executemany("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-30', ?, ?, ?)",
                        [(1, 70, 80), (3, 35, 40)])
        con.executemany("INSERT INTO tcg_prices (date, scryfall_id, usd) VALUES ('2026-10-30', ?, ?)",
                        [("tmp", 90), ("plst", 50), ("prm", 45)])
        cards.update_card_prices(con)
        pm = con.execute("SELECT cheapest_id, cheapest_usd_id FROM card_prices").fetchone()
        os_ = con.execute("SELECT cheapest_id, cheapest_price, cheapest_usd_id, original_price FROM os_card_prices").fetchone()
        self.assertEqual(tuple(pm), ("plst", "prm"))  # Premodern: the modern reprint is fine
        # Old School: the 2021 reprint doesn't count, the old-frame promo does (USD); original as in Premodern
        self.assertEqual(tuple(os_), ("tmp", 80, "prm", 80))

    def test_collectors_edition_counts_only_in_its_own_table(self):
        con = store()
        con.execute("INSERT INTO printings (scryfall_id, oracle_id, set_code, released_at, cardmarket_id, tcgplayer_id, set_type, "
                    "promo, digital, oversized, oldschool) VALUES ('ce', 'o1', 'ced', '1993-12-01', 5, 105, 'memorabilia', 0, 0, 0, 'legal')")
        con.executemany("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-30', ?, ?, ?)",
                        [(1, 70, 80), (5, 9, 10)])
        con.executemany("INSERT INTO tcg_prices (date, scryfall_id, usd) VALUES ('2026-10-30', ?, ?)", [("tmp", 90), ("ce", 12)])
        cards.update_card_prices(con)
        cheapest = lambda t: tuple(con.execute(f"SELECT cheapest_id, cheapest_price, cheapest_usd_id FROM {t}").fetchone())  # noqa: E731
        self.assertEqual(cheapest("os_card_prices"), ("tmp", 80, "tmp"))
        self.assertEqual(cheapest("os_ce_card_prices"), ("ce", 10, "ce"))
        self.assertEqual(cheapest("card_prices")[0], "tmp")  # Premodern never counts it

    def test_a_card_outside_old_school_takes_any_printing(self):
        con = store()
        con.execute("UPDATE printings SET oldschool = 'not_legal'")  # e.g. Force of Will in a local-rules event
        con.executemany("INSERT INTO cm_prices (date, id_product, low, trend) VALUES ('2026-10-30', ?, ?, ?)",
                        [(1, 70, 80), (3, 35, 40)])
        cards.update_card_prices(con)
        self.assertEqual(con.execute("SELECT cheapest_id FROM os_card_prices").fetchone()[0], "plst")


class LoadScryfall(unittest.TestCase):
    def test_cards_of_either_format(self):
        import gzip
        import json
        import tempfile
        from pathlib import Path
        from unittest import mock

        def card(oid, name, premodern, oldschool, sid=None):
            return {"id": sid or f"s-{oid}", "oracle_id": oid, "name": name, "legalities": {"premodern": premodern, "oldschool": oldschool},
                    "set": "lea", "set_name": "Alpha", "released_at": "1993-08-05", "set_type": "core",
                    "collector_number": "1", "prices": {"eur": None, "usd": "5.00"}, "image_uris": {"normal": f"n/{oid}"}}
        # Old School legality is per printing: Lightning Bolt's modern reprint comes first and is not legal there
        rows = [card("o1", "Lightning Bolt", "legal", "not_legal", "s-o1-new"), card("o1", "Lightning Bolt", "legal", "legal"),
                card("o2", "Mox Pearl", "not_legal", "restricted"), card("o2", "Mox Pearl", "not_legal", "not_legal", "s-o2-new"),
                card("o3", "Tarmogoyf", "not_legal", "not_legal")]
        with tempfile.TemporaryDirectory() as tmp:
            name = "default-cards-20261031090545.jsonl.gz"
            with gzip.open(Path(tmp) / name, "wt", encoding="utf-8") as f:
                f.write("\n".join(json.dumps(r) for r in rows))
            con = sqlite3.connect(":memory:")
            con.row_factory = sqlite3.Row
            db.init(con)
            with mock.patch.object(cards, "BULK_DIR", Path(tmp)), \
                    mock.patch.object(cards, "latest_bulk_url", lambda _f: f"https://data.scryfall.io/default-cards/{name}"), \
                    mock.patch("builtins.print"):
                cards.load_scryfall(None, con)
        got = {r[0]: tuple(r[1:]) for r in con.execute("SELECT oracle_id, premodern, oldschool FROM cards")}
        self.assertEqual(got, {"o1": ("legal", "legal"), "o2": ("not_legal", "restricted")})
        self.assertEqual({r[0] for r in con.execute("SELECT scryfall_id FROM printings")}, {"s-o1-new", "s-o1", "s-o2"})
        self.assertEqual(con.execute("SELECT cheapest_usd FROM os_card_prices WHERE oracle_id = 'o2'").fetchone()[0], 5.0)


class LoadScryfallAgain(unittest.TestCase):
    """A second load updates printings in place: INSERT OR REPLACE deleted each one first, and with
    foreign keys on every delete scanned the three price tables (50 minutes a load on Fly)."""

    def load(self, con, usd):
        import gzip
        import json
        import tempfile
        from pathlib import Path
        from unittest import mock
        row = {"id": "s-o1", "oracle_id": "o1", "name": "Lightning Bolt", "legalities": {"premodern": "legal", "oldschool": "legal"},
               "set": "lea", "set_name": "Alpha", "released_at": "1993-08-05", "set_type": "core", "collector_number": "1",
               "prices": {"eur": None, "usd": usd}, "image_uris": {"normal": "n/o1"}}
        with tempfile.TemporaryDirectory() as tmp:
            name = "default-cards-20261031090545.jsonl.gz"
            with gzip.open(Path(tmp) / name, "wt", encoding="utf-8") as f:
                f.write(json.dumps(row))
            with mock.patch.object(cards, "BULK_DIR", Path(tmp)), \
                    mock.patch.object(cards, "latest_bulk_url", lambda _f: f"https://data.scryfall.io/default-cards/{name}"), \
                    mock.patch("builtins.print"):
                cards.load_scryfall(None, con)

    def test_printings_are_updated_in_place(self):
        con = sqlite3.connect(":memory:")
        con.execute("PRAGMA foreign_keys = ON")
        db.init(con)
        self.load(con, "5.00")
        rowid = con.execute("SELECT rowid FROM printings WHERE scryfall_id = 's-o1'").fetchone()[0]
        statements = []
        con.set_trace_callback(statements.append)
        self.load(con, "7.00")
        con.set_trace_callback(None)
        self.assertFalse([s for s in statements if "OR REPLACE INTO printings" in s.upper()])
        self.assertEqual(con.execute("SELECT rowid, usd FROM printings WHERE scryfall_id = 's-o1'").fetchone(), (rowid, 7.0))
        self.assertEqual(con.execute("SELECT original_id, cheapest_usd FROM card_prices").fetchone(), ("s-o1", 7.0))

    def test_upsert_covers_every_printing_column(self):
        con = sqlite3.connect(":memory:")
        db.init(con)
        have = {r[1] for r in con.execute("PRAGMA table_info(printings)")}
        self.assertEqual(set(cards.PRINTING_COLUMNS), have)


class ResolveNames(unittest.TestCase):
    def test_premodern_lists_match_premodern_cards_only(self):
        con = store()
        con.execute("UPDATE cards SET premodern = 'legal'")
        con.execute("INSERT INTO cards (oracle_id, name, premodern, oldschool) VALUES ('o2', 'Mox Pearl', 'not_legal', 'restricted')")
        con.executemany("INSERT INTO card_names VALUES (?, ?)", [("cursed scroll", "o1"), ("mox pearl", "o2")])
        con.execute("INSERT INTO events (id, source, source_id) VALUES (1, 'tcdecks', '1')")
        con.execute("INSERT INTO decks (id, source, source_id, event_id) VALUES (1, 'tcdecks', '1', 1)")
        con.executemany("INSERT INTO deck_cards (deck_id, board, raw_name, qty) VALUES (1, 'main', ?, 1)",
                        [("Cursed Scroll",), ("Mox Pearl",)])
        self.assertEqual(cards.resolve_names(con), {"Mox Pearl": 1})
        self.assertEqual(con.execute("SELECT oracle_id FROM deck_cards WHERE raw_name = 'Cursed Scroll'").fetchone()[0], "o1")


class FreshDatabase(unittest.TestCase):
    def test_init_on_an_empty_database(self):
        """A new data directory (no snapshot) must initialise: the schema once failed on an index over a migrated column."""
        con = sqlite3.connect(":memory:")
        db.init(con)
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        self.assertTrue({"cards", "printings", "card_prices", "os_card_prices", "tcg_prices", "decks"} <= tables)
        self.assertIn("decks_archetype", {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'index'")})


class BulkDate(unittest.TestCase):
    def test_from_file_name(self):
        self.assertEqual(cards.bulk_date("https://data.scryfall.io/default-cards/default-cards-20261030090546.jsonl.gz"),
                         "2026-10-30")

    def test_fallback_is_a_date(self):
        self.assertRegex(cards.bulk_date("default-cards.jsonl.gz"), r"^\d{4}-\d{2}-\d{2}$")


if __name__ == "__main__":
    unittest.main()


class NameRepair(unittest.TestCase):
    """tcdecks serves a few names with cp1252 bytes as C1 control characters (validation 2, item 10)."""

    def test_fix_c1(self):
        from scraper.util import fix_c1
        self.assertEqual(fix_c1("An\x9ee Radej"), "Anže Radej")
        self.assertEqual(fix_c1("Du\x9aan Pera\x9aín"), "Dušan Perašín")
        self.assertEqual(fix_c1("Devon O\x92donnell"), "Devon O’donnell")
        self.assertEqual(fix_c1("Jiří Hradecký"), "Jiří Hradecký")
        self.assertIsNone(fix_c1(None))

    def test_init_repairs_stored_names(self):
        con = store()
        con.execute("INSERT INTO events (source, source_id, name) VALUES ('tcdecks', '1', 'Lega Premodern Empoli')")
        con.execute("INSERT INTO decks (source, source_id, event_id, player) VALUES ('tcdecks', '9', 1, 'An\x9ee Radej')")
        db.init(con)
        self.assertEqual(con.execute("SELECT player FROM decks").fetchone()[0], "Anže Radej")
