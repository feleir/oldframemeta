"""Premodern lists from tcdecks deck pages (scraper/tclists.py): which decks are fetched, and how a list is stored."""
import unittest
from unittest import mock

from scraper import tclists
from scraper.tests.helpers import FakeFetcher, memory_store, quiet


def store():
    con = memory_store(row_factory=False)
    con.execute("INSERT INTO events (id, source, source_id, date) VALUES (1, 'tcdecks', '1', '2026-10-20')")
    con.execute("INSERT INTO events (id, source, source_id, date) VALUES (2, 'tcdecks', '2', '2026-10-25')")
    con.execute("INSERT INTO events (id, source, source_id, date) VALUES (3, 'mtgtop8', '3', '2026-10-20')")
    decks = [
        (1, "tcdecks", "1", 1, "https://www.tcdecks.net/deck.php?id=1&iddeck=1", 0),  # no list anywhere
        (2, "tcdecks", "2", 1, "https://www.tcdecks.net/deck.php?id=1&iddeck=2", 0),  # linked MTGTop8 deck has one
        (3, "mtgtop8", "3", 3, "https://www.mtgtop8.com/event?d=3", 1),
        (4, "tcdecks", "4", 2, "https://www.tcdecks.net/deck.php?id=2&iddeck=4", 0),  # newer event
    ]
    con.executemany("INSERT INTO decks (id, source, source_id, event_id, url, has_list) VALUES (?, ?, ?, ?, ?, ?)", decks)
    con.execute("INSERT INTO deck_links (tc_deck_id, t8_deck_id) VALUES (2, 3)")
    return con


class TcLists(unittest.TestCase):
    def test_fetches_decks_without_any_list_newest_first(self):
        con = store()
        self.assertEqual([r[0] for r in tclists.to_fetch(con)], [4, 1])
        self.assertEqual([r[0] for r in tclists.to_fetch(con, "2026-10-21")], [4])

    def test_skips_decks_in_replaced_events(self):
        con = store()
        con.execute("UPDATE events SET replaced_by = 3 WHERE id = 2")
        self.assertEqual([r[0] for r in tclists.to_fetch(con)], [1])

    def test_store_writes_the_list_and_marks_the_deck(self):
        con = store()
        parsed = {"main": [(4, "Jackal Pup"), (56, "Mountain")], "side": [(3, "Pyroblast"), (12, "Mountain")],
                  "main_total": 60, "side_total": 15}
        self.assertEqual(tclists.store(con, 1, parsed), "ok")
        self.assertEqual(con.execute("SELECT has_list FROM decks WHERE id = 1").fetchone()[0], 1)
        rows = con.execute("SELECT board, raw_name, qty FROM deck_cards WHERE deck_id = 1 ORDER BY board, raw_name").fetchall()
        self.assertEqual(rows, [("main", "Jackal Pup", 4), ("main", "Mountain", 56), ("side", "Mountain", 12), ("side", "Pyroblast", 3)])
        self.assertEqual([r[0] for r in tclists.to_fetch(con)], [4], "a fetched deck is not fetched again")
        self.assertEqual(tclists.store(con, 4, None), "empty")
        self.assertEqual(con.execute("SELECT status FROM tc_deck_fetch WHERE deck_id = 4").fetchone()[0], "empty")

    def test_empty_pages_are_retried_after_a_while_for_recent_events(self):
        con = store()
        tclists.store(con, 1, None)
        tclists.store(con, 4, None)
        self.assertEqual(tclists.to_fetch(con), [], "an empty page is not fetched again at once")
        con.execute("UPDATE tc_deck_fetch SET fetched = datetime('now', '-8 days')")
        con.execute("UPDATE events SET date = date('now', '-30 days') WHERE id = 2")
        con.execute("UPDATE events SET date = date('now', '-200 days') WHERE id = 1")
        self.assertEqual([tuple(r) for r in tclists.to_fetch(con)], [(4, "https://www.tcdecks.net/deck.php?id=2&iddeck=4", "empty")],
                         "retried a week later, but not for an event long past")


class FetchEmpty(unittest.TestCase):
    LIST = ('<table class="table_deck"><tr><td>4 <a class="screenshot" name="Jackal Pup">Jackal Pup</a><br/></td>'
            '<td>56 <a class="screenshot" name="Mountain">Mountain</a></td><td></td></tr></table>')

    def run_fetch(self, pages):
        con = store()
        fetcher = FakeFetcher(pages)
        quiet(tclists.fetch_lists, fetcher, con)
        return con, fetcher

    def test_pages_without_a_list_fail_the_run_when_too_many(self):
        pages = {"https://www.tcdecks.net/deck.php?id=2&iddeck=4": "<html>no deck</html>",
                 "https://www.tcdecks.net/deck.php?id=1&iddeck=1": self.LIST}
        with self.assertRaisesRegex(RuntimeError, "pages without a list: 1 of 2"):
            self.run_fetch(pages)

    def test_a_retry_bypasses_the_cache(self):
        pages = {"https://www.tcdecks.net/deck.php?id=2&iddeck=4": self.LIST,
                 "https://www.tcdecks.net/deck.php?id=1&iddeck=1": self.LIST}
        con, fetcher = self.run_fetch(pages)
        self.assertEqual(fetcher.refreshed, [False, False])
        tclists.store(con, 4, None)
        con.execute("UPDATE tc_deck_fetch SET fetched = datetime('now', '-8 days')")
        con.execute("UPDATE events SET date = date('now', '-30 days')")
        fetcher.refreshed = []
        quiet(tclists.fetch_lists, fetcher, con)
        self.assertEqual(fetcher.refreshed, [True])
        self.assertEqual(con.execute("SELECT status FROM tc_deck_fetch WHERE deck_id = 4").fetchone()[0], "ok")

    def test_a_budget_stop_commits_resolves_names_and_returns_false(self):
        pages = {"https://www.tcdecks.net/deck.php?id=2&iddeck=4": self.LIST,
                 "https://www.tcdecks.net/deck.php?id=1&iddeck=1": self.LIST}
        con = store()
        # The deadline check before each deck: the first passes, the second is past the budget.
        with mock.patch("time.monotonic", side_effect=[0, 100]), \
                mock.patch.object(tclists.cards, "resolve_names", return_value=[]) as resolve:
            done = quiet(tclists.fetch_lists, FakeFetcher(pages), con, deadline=50)
        self.assertIs(done, False)
        resolve.assert_called_once_with(con)
        self.assertFalse(con.in_transaction, "committed")
        self.assertEqual(con.execute("SELECT deck_id, status FROM tc_deck_fetch").fetchall(), [(4, "ok")])

    def test_reclassifies_catch_all_deck_after_fetching_its_list(self):
        con = store()
        con.executemany("INSERT INTO archetypes (id, name) VALUES (?, ?)", [(1, "Burn"), (2, "Rogue")])
        con.executemany("INSERT INTO cards (oracle_id, name, premodern) VALUES (?, ?, 'legal')",
                        [("o1", "Jackal Pup"), ("o2", "Mountain")])
        con.executemany("INSERT INTO card_names (norm_name, oracle_id) VALUES (?, ?)",
                        [("jackal pup", "o1"), ("mountain", "o2")])
        # Deck 1 is already a Burn list (training); deck 4 is labelled Rogue without a list yet.
        con.execute("UPDATE decks SET archetype_id = 1, archetype_method = 'tcdecks', has_list = 1 WHERE id = 1")
        con.executemany("INSERT INTO deck_cards (deck_id, board, raw_name, oracle_id, qty) VALUES (1, 'main', ?, ?, ?)",
                        [("Jackal Pup", "o1", 4), ("Mountain", "o2", 56)])
        con.execute("UPDATE decks SET archetype_id = 2, archetype_method = 'tcdecks' WHERE id = 4")
        pages = {"https://www.tcdecks.net/deck.php?id=2&iddeck=4": self.LIST}
        quiet(tclists.fetch_lists, FakeFetcher(pages), con)
        self.assertEqual(con.execute("SELECT archetype_id, archetype_method FROM decks WHERE id = 4").fetchone(),
                         (1, "cards"))


if __name__ == "__main__":
    unittest.main()
