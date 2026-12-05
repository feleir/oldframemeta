"""mtgo.com decklists (scraper/mtgo.py) on saved pages: the month index, an event page, storing it and
pairing it with its MTGTop8 / tcdecks copies."""
import contextlib
import io
import sqlite3
import unittest
import unittest.mock
from datetime import date

from scraper import cardclass, db, mtgo
from scraper.tests.helpers import fixture, quiet
from scraper.util import Failures



class Index(unittest.TestCase):
    def test_events(self):
        events = mtgo.parse_index(fixture("mtgo_index.html"))
        self.assertEqual([e["kind"] for e in events], ["challenge", "challenge", "league"])
        e = events[0]
        self.assertEqual(e["slug"], "premodern-challenge-16-2026-11-0512857670")
        self.assertEqual((e["name"], e["date"]), ("Premodern Challenge 16", "2026-11-05"))
        self.assertEqual(e["url"], "https://www.mtgo.com/decklist/premodern-challenge-16-2026-11-0512857670")

    def test_kinds(self):
        self.assertEqual(mtgo.slug_kind("premodern-challenge-32-2026-01-1012800001"), "challenge")
        self.assertEqual(mtgo.slug_kind("premodern-league-2026-11-0111145"), "league")
        self.assertEqual(mtgo.slug_kind("premodern-showcase-challenge-2026-03-0112800002"), "challenge")
        self.assertEqual(mtgo.slug_kind("premodern-super-qualifier-2026-03-0112800003"), "qualifier")

    def test_empty(self):
        self.assertEqual(mtgo.parse_index(""), [])
        self.assertEqual(mtgo.index_url("2026-11"), "https://www.mtgo.com/decklists/2026/11")


class FakeFetcher:
    """Serves queued pages, recording whether each was asked from the cache or fresh."""

    def __init__(self, pages):
        self.pages, self.calls = list(pages), []

    def get_text(self, url, refresh=False):
        self.calls.append(refresh)
        return self.pages.pop(0)


class MonthIndex(unittest.TestCase):
    def test_empty_page_is_fetched_again(self):
        f = FakeFetcher(["<ul class=\"decklists-list\"></ul>", fixture("mtgo_index.html")])
        html = quiet(mtgo.month_index, f, "2026-11", False, (0,))
        self.assertEqual(len(mtgo.parse_index(html)), 3)
        self.assertEqual(f.calls, [False, True])

    def test_still_empty_fails(self):
        f = FakeFetcher(["<ul></ul>"] * 3)
        with self.assertRaises(mtgo.EmptyMonth):
            quiet(mtgo.month_index, f, "2026-11", False, (0, 0))

    def test_scrape_skips_an_always_empty_month(self):
        con = sqlite3.connect(":memory:")
        con.row_factory = sqlite3.Row
        db.init(con)
        f = FakeFetcher(["<ul></ul>"] * (len(mtgo.EMPTY_RETRY_WAITS) + 1))
        with unittest.mock.patch.object(mtgo.time, "sleep"):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(mtgo.scrape(f, con, date(2025, 12, 1), date(2025, 12, 31)), 0)
        self.assertIn("month skipped", out.getvalue())


class Event(unittest.TestCase):
    def setUp(self):
        self.ev = mtgo.parse_event(fixture("mtgo_event.html"))

    def test_event(self):
        ev = self.ev
        self.assertEqual((ev["event_id"], ev["name"], ev["date"], ev["players"]),
                         ("12857670", "Premodern Challenge 16", "2026-11-05", 25))
        self.assertEqual(len(ev["decks"]), 25)

    def test_records(self):
        decks = {d["player"]: d for d in self.ev["decks"]}
        # Every player has a record; byes are not in it, so the wins and losses balance.
        self.assertEqual(sum(d["wins"] for d in decks.values()), sum(d["losses"] for d in decks.values()))
        navas = decks["Navas"]
        self.assertEqual((navas["rank"], navas["wins"], navas["losses"]), (1, 7, 1))  # 4-1 Swiss + 3-0 playoff
        # 0-4 with 3 points: the bye is not a win.
        self.assertEqual((decks["Kako_Ferrer"]["wins"], decks["Kako_Ferrer"]["losses"]), (0, 4))

    def test_cards(self):
        d = next(d for d in self.ev["decks"] if d["player"] == "Navas")
        main = sum(q for b, q, _, _ in d["cards"] if b == "main")
        side = sum(q for b, q, _, _ in d["cards"] if b == "side")
        self.assertEqual((main, side), (60, 15))
        self.assertEqual(len({(b, n) for b, _, n, _ in d["cards"]}), len(d["cards"]))  # printings merged

    def test_all_records(self):
        self.assertTrue(self.ev["all_records"])
        # A Challenge 32 with more players than published lists (top 32 only): its records are not all there.
        partial = mtgo.parse_event(fixture("mtgo_event.html").replace('"players":"25"', '"players":"30"'))
        self.assertFalse(partial["all_records"])
        self.assertEqual(partial["players"], 30)

    def test_no_data(self):
        self.assertIsNone(mtgo.parse_event("<html>maintenance</html>"))
        # The data without its lists (mtgo.com serves that now and then): no usable page either.
        self.assertIsNone(mtgo.parse_event('<script>window.MTGO.decklists.data = {"event_id": "1", "brackets": []};</script>'))

    def test_bad_list_is_skipped(self):
        html = fixture("mtgo_event.html").replace('"card_attributes":{', '"card_attrs":{', 1)
        failures = Failures("test")
        ev = quiet(mtgo.parse_event, html, failures)
        self.assertEqual(len(ev["decks"]), 24)
        self.assertEqual((failures.seen, failures.failed), (25, 1))


class Store(unittest.TestCase):
    def setUp(self):
        con = self.con = sqlite3.connect(":memory:")
        con.row_factory = sqlite3.Row
        db.init(con)
        self.ev = mtgo.parse_event(fixture("mtgo_event.html"))
        self.url = "https://www.mtgo.com/decklist/premodern-challenge-16-2026-11-0512857670"
        self.event_id = mtgo.store_event(con, self.ev, self.url)

    def copy(self, source, players, day="2026-11-05", name="Premodern MTGO Challenge 16 - 2026-11-05"):
        eid = db.upsert_event(self.con, source, f"{source}-{day}-{name}", name=name, date=day, platform="mtgo")
        ids = [db.upsert_deck(self.con, source, f"{eid}-{p}", event_id=eid, player=p, archetype="Burn")
               for p in players]
        return eid, ids

    def test_store(self):
        con = self.con
        ev = con.execute("SELECT * FROM events WHERE id = ?", (self.event_id,)).fetchone()
        self.assertEqual((ev["source"], ev["platform"], ev["kind"], ev["players"]), ("mtgo", "mtgo", "challenge", 25))
        n, wins, losses = con.execute("SELECT COUNT(*), SUM(wins), SUM(losses) FROM decks WHERE has_list = 1").fetchone()
        self.assertEqual((n, wins, losses), (25, 62, 62))
        # Storing again replaces, never duplicates.
        mtgo.store_event(con, self.ev, self.url)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM decks").fetchone()[0], 25)
        self.assertEqual(con.execute("SELECT SUM(qty) FROM deck_cards").fetchone()[0], 1877)  # two 61-card decks
        self.assertEqual(con.execute("SELECT MIN(n) FROM (SELECT SUM(qty) n FROM deck_cards WHERE board = 'main' "
                                     "GROUP BY deck_id)").fetchone()[0], 60)

    def test_link(self):
        con = self.con
        tc, tc_decks = self.copy("tcdecks", ["Navas", "walrus_madness", "pepeteam", "someone else"])
        t8, _ = self.copy("mtgtop8", ["Navas", "pepeteam"], name="MTGO Challenge 16")
        other, _ = self.copy("tcdecks", ["a", "b", "Navas"], day="2026-11-06", name="Another event")
        paper = db.upsert_event(con, "tcdecks", "paper", name="Paper", date="2026-11-05", platform="paper")
        db.upsert_deck(con, "tcdecks", "paper-1", event_id=paper, player="Navas")
        self.assertEqual(quiet(mtgo.link, con, date(2026, 11, 1), date(2026, 11, 30)), 2)
        replaced = dict(con.execute("SELECT id, replaced_by FROM events WHERE source <> 'mtgo'").fetchall())
        self.assertEqual(replaced, {tc: self.event_id, t8: self.event_id, other: None, paper: None})
        # Three tcdecks players found (names folded), the fourth is not.
        paired = {r[0] for r in con.execute("SELECT deck_id FROM mtgo_links")}
        self.assertEqual(len(paired & set(tc_decks)), 3)

        # The twin's archetype goes to the mtgo.com deck.
        burn = con.execute("INSERT INTO archetypes (name) VALUES ('Burn')").lastrowid
        con.execute("UPDATE decks SET archetype_id = ? WHERE source = 'tcdecks'", (burn,))
        counts = cardclass.apply_mtgo(con)
        self.assertEqual(counts["linked"], 3)
        self.assertEqual(con.execute("SELECT archetype_id FROM decks WHERE source = 'mtgo' AND player = 'Navas'").fetchone()[0],
                         burn)


if __name__ == "__main__":
    unittest.main()
