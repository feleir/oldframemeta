"""Old School from TopDeck.gg (scraper/ostopdeck.py): archetype matching, skipped events, storing only the
players with a list, a tcdecks copy of the same event winning, and metasql's source column."""
import sqlite3
import unittest
from datetime import date
from unittest import mock

from scraper import oldschool, oslists, ostopdeck, topdeck


def store():
    con = sqlite3.connect(":memory:")
    oldschool.connect(con)
    oslists.connect(con)
    return con


def tcdecks_deck(con, eid, sid, player, label, cards):
    con.execute("INSERT INTO os_decks (source_id, event_id, player, label, archetype) VALUES (?, ?, ?, ?, ?)",
                (sid, eid, player, label, label))
    did = con.execute("SELECT id FROM os_decks WHERE source_id = ?", (sid,)).fetchone()[0]
    con.executemany("INSERT INTO os_deck_cards VALUES (?, 'main', ?, ?)", [(did, c, q) for c, q in cards])
    con.execute("INSERT INTO os_deck_fetch VALUES (?, 'ok', 60, 0, datetime('now'))", (did,))


BLACK = [("Hymn to Tourach", 4), ("Hypnotic Specter", 4), ("Dark Ritual", 4), ("Sinkhole", 4), ("Swamp", 20)]
DECK = [("Counterspell", 4), ("Mishra's Factory", 4), ("Serra Angel", 2), ("Disenchant", 3), ("Island", 8)]


def event(tid, day, decks):
    return {"tid": tid, "name": f"Event {tid}", "date": day, "players": len(decks) + 2, "platform": "paper",
            "country": "United States", "decks": [
                {"key": f"p{i}", "player": p, "rank": i + 1, "cards": [("main", q, c) for c, q in cards]}
                for i, (p, cards) in enumerate(decks)] + [{"key": "x", "player": "No List", "rank": 9, "cards": []}]}


class TestOsTopdeck(unittest.TestCase):
    def setUp(self):
        self.con = store()
        self.con.execute("INSERT INTO os_events (source_id, name, date) VALUES ('1', 'Some EC event', '2026-01-10')")
        tcdecks_deck(self.con, 1, "10", "Ann", "Mono Black", BLACK)
        tcdecks_deck(self.con, 1, "11", "Bob", "The Deck", DECK)
        self.known = ostopdeck.labelled_lists(self.con)

    def test_nearest_list_names_the_archetype(self):
        arch, sim = ostopdeck.classify_list([("Hymn to Tourach", 4), ("Hypnotic Specter", 3), ("Dark Ritual", 4)], self.known)
        self.assertEqual(arch, "Mono Black")
        self.assertGreater(sim, ostopdeck.MIN_SIMILARITY)
        self.assertEqual(ostopdeck.classify_list([("Lightning Bolt", 4), ("Kird Ape", 4)], self.known)[0], "Other")

    def test_catch_all_labels_are_not_neighbours(self):
        tcdecks_deck(self.con, 1, "12", "Cy", "Other", BLACK)
        self.assertNotIn("Other", {a for a, _ in ostopdeck.labelled_lists(self.con)})

    def test_skips_tests_and_other_formats(self):
        for name in ("OWC: Test Event", "Old School Monthly: BOF Highlander", "Old School Monthly: 2PAC", "7 Points Singleton"):
            self.assertTrue(ostopdeck.SKIP.search(name), name)
        self.assertFalse(ostopdeck.SKIP.search("Bounty at the Blast - Friday OS 93/94 X-Point"))

    def test_stores_only_players_with_a_list(self):
        n = ostopdeck.store_event(self.con, event("T1", "2026-03-01", [("Dee", BLACK)]), self.known)
        self.assertEqual(n, 1)
        row = self.con.execute("SELECT e.source, e.players, e.country, d.source, d.label, d.url FROM os_decks d "
                               "JOIN os_events e ON e.id = d.event_id WHERE d.source_id = 'topdeck:T1/p0'").fetchone()
        self.assertEqual(row, ("topdeck", 3, "United States", "topdeck", "Mono Black", "https://topdeck.gg/event/T1"))
        self.assertEqual(self.con.execute("SELECT status FROM os_deck_fetch f JOIN os_decks d ON d.id = f.deck_id "
                                          "WHERE d.source_id = 'topdeck:T1/p0'").fetchone()[0], "ok")
        # An event left with no list is not kept.
        self.assertEqual(ostopdeck.store_event(self.con, event("T2", "2026-03-02", []), self.known), 0)
        self.assertIsNone(self.con.execute("SELECT 1 FROM os_events WHERE source_id = 'topdeck:T2'").fetchone())

    def test_tcdecks_copy_wins_and_country_stays(self):
        ostopdeck.store_event(self.con, event("T3", "2026-01-10", [("Ann", BLACK), ("Bob", DECK)]), self.known)
        oldschool.load_taxonomy(self.con)
        dup, country = self.con.execute("SELECT duplicate_of, country FROM os_events WHERE source_id = 'topdeck:T3'").fetchone()
        self.assertEqual(dup, 1)
        self.assertEqual(country, "United States")
        self.assertIsNone(self.con.execute("SELECT duplicate_of FROM os_events WHERE source_id = '1'").fetchone()[0])


class Request(unittest.TestCase):
    def test_one_tournaments_call_without_rounds(self):
        fetcher = mock.Mock()
        fetcher.post_json.return_value = []
        con = store()
        self.addCleanup(con.close)
        with mock.patch.dict("os.environ", {"TOPDECK_API_KEY": "KEY"}), mock.patch("builtins.print"), \
                mock.patch.object(ostopdeck, "load_taxonomy"):
            ostopdeck.scrape(fetcher, con, date(2025, 1, 1), date(2025, 1, 31))
        (url, body), kw = fetcher.post_json.call_args
        self.assertEqual(url, f"{topdeck.API}/v2/tournaments")
        self.assertEqual(body, {"game": "Magic: The Gathering", "format": "Old School 93/94", "start": 1735603200,
                                "end": 1738454399, "columns": ["name", "id", "wins", "losses", "draws", "decklist"],
                                "rounds": False})
        self.assertEqual(kw, {"headers": {"Authorization": "KEY"}, "refresh": False, "transform": topdeck.strip_ids,
                              "interval": topdeck.POST_INTERVAL})


if __name__ == "__main__":
    unittest.main()
