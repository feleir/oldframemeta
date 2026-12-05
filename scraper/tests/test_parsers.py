"""Parser tests on saved pages (python -m unittest discover scraper/tests).

Each fixture under fixtures/ is a live page cut down to the table the parser reads (the
header comment says which page and when). The tests pin two things: the parser reads rows
from a page shaped like today's site, and an empty or broken page gives no rows instead of
an exception, so a redesign shows up as "0 decks" in the logs and `scraper check` fails the
refresh rather than crashing it halfway. The exception is a full page of results without its pager
text: taken as the only page, it would lose the rest of the month silently, so it raises ParseError.
"""
import contextlib
import io
import sqlite3
import unittest
from datetime import date

from scraper import check, mtgtop8, oldschool, tcdecks
from scraper.tests.helpers import fixture
from scraper.util import Failures, ParseError



class TcdecksResults(unittest.TestCase):
    def test_rows(self):
        rows, pages = tcdecks.parse_results(fixture("tcdecks_results.html"))
        self.assertEqual(pages, 37)
        self.assertEqual(len(rows), 3)
        r = rows[0]
        self.assertEqual(r["archetype"], "Burn")
        self.assertEqual((r["event_id"], r["deck_id"]), ("44833", "470994"))
        self.assertEqual(r["player"], "Fernando Alvarenga")
        self.assertEqual(r["event"], "Liga Premodern Vale - October")
        self.assertEqual((r["rank_text"], r["players"]), ("1", 11))
        self.assertEqual(r["date"], date(2026, 10, 25))
        self.assertTrue(r["url"].startswith("https://www.tcdecks.net/deck.php?id=44833"))

    def test_empty_page(self):
        self.assertEqual(tcdecks.parse_results("<html><body>Nothing here</body></html>"), ([], 1))
        self.assertEqual(tcdecks.parse_results(""), ([], 1))

    def test_bad_row_is_skipped(self):
        html = fixture("tcdecks_results.html").replace('href="deck.php?id=44833&amp;iddeck=470994"', "", 1)
        failures = Failures("test")
        with contextlib.redirect_stdout(io.StringIO()):
            rows, _ = tcdecks.parse_results(html, "fixture", failures)
        self.assertEqual(len(rows), 2)
        self.assertEqual((failures.seen, failures.failed), (3, 1))

    def test_full_page_without_pager_fails(self):
        html = fixture("tcdecks_results.html")
        head, rest = html.split("<tr>", 1)
        body, tail = rest.rsplit("</tr>", 1)
        rows = ["<tr>" + r for r in body.split("<tr>")]
        full = head + "".join(rows * 10) + "</tr>" + tail  # 30 rows
        self.assertEqual(len(tcdecks.parse_results(full)[0]), 30)
        with self.assertRaises(ParseError):
            tcdecks.parse_results(full.replace("Page 1 of 37", ""))
        # A short page without a pager is the only page.
        self.assertEqual(tcdecks.parse_results(html.replace("Page 1 of 37", ""))[1], 1)


class Mtgtop8Search(unittest.TestCase):
    def test_rows(self):
        rows, total = mtgtop8.parse_search(fixture("mtgtop8_search.html"))
        self.assertEqual(total, 1060)
        self.assertEqual(len(rows), 3)
        r = rows[0]
        self.assertEqual((r["deck_id"], r["event_id"]), ("906352", "92980"))
        self.assertEqual(r["archetype"], "Elves")
        self.assertEqual(r["player"], "thekingslayer")
        self.assertEqual(r["event"], "MTGO League")
        self.assertEqual((r["rank_text"], r["stars"]), ("1", 1))
        self.assertEqual(r["date"], date(2026, 10, 29))

    def test_empty_page(self):
        self.assertEqual(mtgtop8.parse_search("<html><body><table></table></body></html>"), ([], 0))
        self.assertEqual(mtgtop8.parse_search(""), ([], 0))

    def test_bad_row_is_skipped(self):
        html = fixture("mtgtop8_search.html").replace("29/10/26", "not a date", 1)
        failures = Failures("test")
        with contextlib.redirect_stdout(io.StringIO()):
            rows, _ = mtgtop8.parse_search(html, 1, failures)
        self.assertEqual(len(rows), 2)
        self.assertEqual((failures.seen, failures.failed), (3, 1))

    def test_full_page_without_total_fails(self):
        html = fixture("mtgtop8_search.html")
        start, end = html.index('<tr class="hover_tr">'), html.rindex("</tr>") + len("</tr>")
        full = html[:start] + html[start:end] * 9 + html[end:]  # 27 rows
        self.assertEqual(len(mtgtop8.parse_search(full)[0]), 27)
        with self.assertRaises(ParseError):
            mtgtop8.parse_search(full.replace("1060 decks matching", ""))
        self.assertEqual(mtgtop8.parse_search(html.replace("1060 decks matching", ""))[1], 3)


class Mtgtop8Dec(unittest.TestCase):
    def test_list(self):
        cards = mtgtop8.parse_dec(fixture("mtgtop8_deck.dec"))
        self.assertGreater(len(cards), 10)
        boards = {board for board, *_ in cards}
        self.assertEqual(boards, {"main", "side"})
        self.assertEqual(sum(qty for board, qty, *_ in cards if board == "main"), 61)  # a 61-card main deck
        self.assertEqual(sum(qty for board, qty, *_ in cards if board == "side"), 15)
        self.assertIn(("main", 4, "A", "Stasis"), cards)
        self.assertIn(("side", 2, "TE", "Chill"), cards)

    def test_empty(self):
        self.assertEqual(mtgtop8.parse_dec(""), [])
        self.assertEqual(mtgtop8.parse_dec("// just a comment\n<html>oops</html>"), [])


class OldSchoolTotals(unittest.TestCase):
    def test_tiles_and_table(self):
        totals = oldschool.parse_totals(fixture("tcdecks_mostplayed.html"))
        self.assertEqual(totals["Lightning Bolt"], 20)
        self.assertEqual(totals["Plateau"], 15)
        self.assertEqual(totals["Sedge Troll"], 8)
        self.assertEqual(len(totals), 5)

    def test_empty_page(self):
        self.assertEqual(oldschool.parse_totals("<html><body>No results</body></html>"), {})
        self.assertEqual(oldschool.parse_totals(""), {})

    def test_results_parser_is_shared(self):
        # Old School results come from the same results.php table as Premodern's.
        rows, _ = tcdecks.parse_results(fixture("tcdecks_results.html"))
        self.assertEqual(len(rows), 3)


class FailureThreshold(unittest.TestCase):
    def failures(self, seen, failed):
        f = Failures("t")
        f.seen = seen
        with contextlib.redirect_stdout(io.StringIO()):  # each failure is logged
            for i in range(failed):
                f.add(f"row {i}", ValueError("x"))
        return f

    def test_a_few_failures_pass(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.failures(100, 5).check()  # 5%: fine

    def test_too_many_fail(self):
        with self.assertRaises(RuntimeError):
            self.failures(100, 11).check()  # over 10%

    def test_absolute_limit(self):
        with self.assertRaises(RuntimeError):
            self.failures(1000, 21).check()  # 2.1%, but more than 20


class DeckCheck(unittest.TestCase):
    def store(self, counts):
        """An in-memory store with `counts` = {(source, YYYY-MM): decks}."""
        con = sqlite3.connect(":memory:")
        con.executescript("""
            CREATE TABLE events (id INTEGER PRIMARY KEY, date TEXT);
            CREATE TABLE decks (id INTEGER PRIMARY KEY, source TEXT, event_id INTEGER);""")
        for (source, month), n in counts.items():
            con.execute("INSERT INTO events (date) VALUES (?)", (f"{month}-15",))
            eid = con.execute("SELECT last_insert_rowid()").fetchone()[0]
            con.executemany("INSERT INTO decks (source, event_id) VALUES (?, ?)", [(source, eid)] * n)
        return con

    def check(self, con, months, today):
        with contextlib.redirect_stdout(io.StringIO()):
            return check.check_decks(con, months, today)

    def test_ok(self):
        con = self.store({("tcdecks", "2026-10"): 150, ("tcdecks", "2026-09"): 400, ("mtgtop8", "2026-10"): 30})
        self.assertEqual(self.check(con, ["2026-10", "2026-09"], date(2026, 10, 30)), [])

    def test_empty_month_after_a_full_one_fails(self):
        con = self.store({("tcdecks", "2026-09"): 400, ("mtgtop8", "2026-10"): 300, ("mtgtop8", "2026-09"): 300})
        problems = self.check(con, ["2026-10", "2026-09"], date(2026, 10, 30))
        # The empty month, and (its other symptom) a newest tcdecks event 45 days old.
        self.assertEqual(len(problems), 2)
        self.assertIn("tcdecks: 0 decks in 2026-10", problems[0])
        self.assertIn("tcdecks: newest event is 2026-09-15", problems[1])

    def test_first_days_of_a_month_are_allowed_empty(self):
        con = self.store({("tcdecks", "2026-10"): 400})
        self.assertEqual(self.check(con, ["2026-11", "2026-10"], date(2026, 11, 2)), [])
        problems = self.check(con, ["2026-11", "2026-10"], date(2026, 11, 9))
        self.assertEqual([p for p in problems if "0 decks" in p], ["tcdecks: 0 decks in 2026-11 after 400 in 2026-10; "
                                                                  "is the parser broken?"])

    def test_small_previous_month_is_not_a_failure(self):
        con = self.store({("tcdecks", "2026-09"): 40, ("tcdecks", "2026-10"): 1})
        self.assertEqual(self.check(con, ["2026-10", "2026-09"], date(2026, 10, 30)), [])

    def test_thin_month_fails(self):
        # 2026-09 is complete: 100 decks after 400, 380, 420 is under 30% of the reference.
        con = self.store({("tcdecks", "2026-06"): 420, ("tcdecks", "2026-07"): 380, ("tcdecks", "2026-08"): 400,
                          ("tcdecks", "2026-09"): 100, ("tcdecks", "2026-10"): 300})
        problems = self.check(con, ["2026-10", "2026-09"], date(2026, 10, 30))
        self.assertEqual(len(problems), 1)
        self.assertIn("100 decks in 2026-09", problems[0])

    def test_month_still_filling_is_held_to_its_elapsed_share(self):
        con = self.store({("tcdecks", "2026-09"): 400, ("tcdecks", "2026-10"): 20})
        # Day 10: 3 of 31 days count after the upload lag, so the bar is 0.3 * 400 * 3/31 = 11.6.
        self.assertEqual(self.check(con, ["2026-10"], date(2026, 10, 10)), [])
        # Day 25 (events dated the 15th, so still fresh): the bar is 0.3 * 400 * 19/31 = 73.5.
        self.assertEqual(len(self.check(con, ["2026-10"], date(2026, 10, 25))), 1)
        self.assertAlmostEqual(check.elapsed_share("2026-10", date(2026, 10, 8)), 1 / 31)
        self.assertEqual(check.elapsed_share("2026-10", date(2026, 10, 3)), 0)
        self.assertEqual(check.elapsed_share("2026-09", date(2026, 10, 30)), 1)

    def test_stale_newest_event_fails(self):
        con = self.store({("tcdecks", "2026-09"): 400, ("tcdecks", "2026-10"): 400})  # newest event 2026-10-15
        self.assertEqual(self.check(con, ["2026-10"], date(2026, 11, 5)), [])
        problems = self.check(con, ["2026-10"], date(2026, 11, 6))
        self.assertEqual(len(problems), 1)
        self.assertIn("newest event is 2026-10-15, 22 days old", problems[0])

    def test_oldschool_topdeck_does_not_mask_stale_tcdecks(self):
        con = self.store({("tcdecks", "2026-10"): 400})
        con.execute("CREATE TABLE os_events (id INTEGER PRIMARY KEY, date TEXT, source TEXT NOT NULL DEFAULT 'tcdecks')")
        con.execute("INSERT INTO os_events (date, source) VALUES ('2026-08-01', 'tcdecks')")
        con.execute("INSERT INTO os_events (date, source) VALUES ('2026-10-20', 'topdeck')")
        problems = self.check(con, ["2026-10"], date(2026, 10, 25))
        self.assertEqual(len(problems), 1)
        self.assertIn("oldschool tcdecks: newest event is 2026-08-01", problems[0])


if __name__ == "__main__":
    unittest.main()
