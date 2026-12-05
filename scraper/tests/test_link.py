"""The tcdecks <-> MTGTop8 linker (scraper/link.py): events are matched first, decks only inside a pair."""
import contextlib
import io
import sqlite3
import unittest

from scraper import db, link
from scraper.util import month_range


class Store:
    """A tiny database: events() and decks() add rows, run() links one month."""

    def __init__(self):
        self.con = sqlite3.connect(":memory:")
        self.con.row_factory = sqlite3.Row
        db.init(self.con)
        self.n = 0

    def event(self, source, name, day, players=None, platform=None, decks=()):
        """decks: [(player, rank_text)] in placing order; returns the event id."""
        self.n += 1
        eid = self.n
        self.con.execute("INSERT INTO events (id, source, source_id, name, date, players, platform) "
                         "VALUES (?, ?, ?, ?, ?, ?, ?)", (eid, source, str(eid), name, day, players, platform))
        for player, rank in decks:
            self.n += 1
            lo, _, hi = str(rank).partition("-")
            self.con.execute("INSERT INTO decks (id, source, source_id, event_id, player, rank_text, rank_low, rank_high) "
                             "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                             (self.n, source, str(self.n), eid, player, str(rank), int(lo), int(hi or lo)))
        return eid

    def run(self, month):
        with contextlib.redirect_stdout(io.StringIO()):
            return link.link(self.con, *month_range(month))

    def links(self):
        """{(tc player, tc event, t8 player, t8 event)}"""
        return {tuple(r) for r in self.con.execute(
            """SELECT a.player, a.event_id, b.player, b.event_id FROM deck_links l
               JOIN decks a ON a.id = l.tc_deck_id JOIN decks b ON b.id = l.t8_deck_id""")}

    def twin(self, eid):
        return self.con.execute("SELECT same_as FROM events WHERE id = ?", (eid,)).fetchone()[0]


class Base(unittest.TestCase):
    def store(self):
        s = Store()
        self.addCleanup(s.con.close)
        return s


def players(*names):
    return [(n, i + 1) for i, n in enumerate(names)]


CHALLENGE = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"]


class EventMatching(Base):
    def test_a_league_deck_is_not_linked_to_the_same_days_challenge(self):
        s = self.store()
        tc_ch = s.event("tcdecks", "Premodern MTGO Challenge 32 - 2026-03-20", "2026-03-20", 40, "mtgo", players(*CHALLENGE))
        tc_lg = s.event("tcdecks", "MTGO Premodern League 5-0 - 2026-03-20", "2026-03-20", None, "mtgo",
                        [("hotel", 1), ("india", 1)])
        t8_ch = s.event("mtgtop8", "MTGO Challenge 32", "2026-03-21", decks=players(*CHALLENGE[:7]))
        t8_lg = s.event("mtgtop8", "MTGO League", "2026-03-20", decks=[("hotel", 1), ("india", 2)])
        s.run("2026-03")
        self.assertEqual(s.twin(t8_ch), tc_ch)
        self.assertEqual(s.twin(t8_lg), tc_lg)
        got = s.links()
        self.assertIn(("hotel", tc_lg, "hotel", t8_lg), got)
        self.assertEqual(len(got), 9)
        self.assertTrue(all((a == tc_ch) == (b == t8_ch) for _, a, _, b in got), "every link stays inside its pair")

    def test_one_tcdecks_event_is_claimed_by_one_mtgtop8_event(self):
        s = self.store()
        tc = s.event("tcdecks", "Premodern MTGO Challenge 32 - 2026-01-02", "2026-01-01", 40, "mtgo", players(*CHALLENGE))
        main = s.event("mtgtop8", "MTGO Premodern Challenge 32 - Contraption", "2026-01-02", decks=players(*CHALLENGE))
        other = s.event("mtgtop8", "MTGO Premodern Challenge 32 - Contraption", "2026-01-01",
                        decks=players("alpha", "bravo", "zulu", "yankee", "xray", "whiskey", "victor", "uniform"))
        s.run("2026-01")
        self.assertEqual(s.twin(main), tc)
        self.assertIsNone(s.twin(other))
        self.assertEqual({b for *_, b in s.links()}, {main})

    def test_a_side_event_does_not_pair_with_the_main_event(self):
        s = self.store()
        main_names = [f"main {i}" for i in range(16)]
        tc = s.event("tcdecks", "European Premodern Championship 2026", "2026-09-06", 300, "paper", players(*main_names))
        t8_main = s.event("mtgtop8", "European Championship 2026 @ GPNT", "2026-09-05", decks=players(*main_names))
        t8_side = s.event("mtgtop8", "Euro Champs Afternoon Rebound @ GPNT", "2026-09-05",
                          decks=players("main 15", "side a", "side b", "side c", "side d", "side e", "side f", "side g"))
        s.run("2026-09")
        self.assertEqual(s.twin(t8_main), tc)
        self.assertIsNone(s.twin(t8_side))
        self.assertNotIn(("main 15", tc, "main 15", t8_side), s.links())

    def test_mtgo_and_paper_events_do_not_pair(self):
        s = self.store()
        s.event("tcdecks", "Weekly Tournament @ Eternal League", "2026-07-16", 12, "paper", players("ann", "bob", "cid"))
        t8 = s.event("mtgtop8", "MTGO League", "2026-07-16", decks=players("ann", "bob", "cid"))
        s.run("2026-07")
        self.assertIsNone(s.twin(t8))
        self.assertEqual(s.links(), set())

    def test_a_small_overlap_is_not_a_pair(self):
        s = self.store()
        s.event("tcdecks", "Store Weekly", "2026-05-02", 20, "paper", players(*CHALLENGE))
        t8 = s.event("mtgtop8", "Other Store Weekly", "2026-05-02", decks=players("alpha", "kilo", "lima", "mike", "nov"))
        s.run("2026-05")
        self.assertIsNone(s.twin(t8))
        self.assertEqual(s.links(), set())

    def test_players_and_platform_come_from_the_twin_and_follow_it(self):
        s = self.store()
        tc = s.event("tcdecks", "Coppa", "2026-05-17", 136, "paper", players(*CHALLENGE))
        t8 = s.event("mtgtop8", "Coppa @ Riparbella", "2026-05-17", decks=players(*CHALLENGE))
        s.run("2026-05")
        row = s.con.execute("SELECT players, platform FROM events WHERE id = ?", (t8,)).fetchone()
        self.assertEqual(tuple(row), (136, "paper"))
        s.con.execute("DELETE FROM decks WHERE event_id = ?", (tc,))
        s.run("2026-05")
        row = s.con.execute("SELECT same_as, players, platform FROM events WHERE id = ?", (t8,)).fetchone()
        self.assertEqual(tuple(row), (None, None, None))

    def test_rerunning_gives_the_same_links(self):
        s = self.store()
        s.event("tcdecks", "Coppa", "2026-05-17", 136, "paper", players(*CHALLENGE))
        s.event("mtgtop8", "Coppa @ Riparbella", "2026-05-17", decks=players(*CHALLENGE))
        s.run("2026-05")
        first = s.links()
        s.run("2026-05")
        self.assertEqual(s.links(), first)


class DeckMatching(Base):
    def test_name_order(self):
        s = self.store()
        tc = s.event("tcdecks", "Coppa Etrusca 2026", "2026-05-17", 136, "paper",
                     players("Loffredo Stefano", "Albanese Federico", "Marzetti Gian Marco"))
        t8 = s.event("mtgtop8", "Coppa Etrusca 2026 @ Riparbella", "2026-05-17",
                     decks=players("Stefano Loffredo", "Federico Albanese", "Gian Marco Marzetti", "Gary Campbell"))
        s.run("2026-05")
        self.assertEqual(s.links(), {("Loffredo Stefano", tc, "Stefano Loffredo", t8),
                                     ("Albanese Federico", tc, "Federico Albanese", t8),
                                     ("Marzetti Gian Marco", tc, "Gian Marco Marzetti", t8)})
        methods = {r[0] for r in s.con.execute("SELECT method FROM deck_links")}
        self.assertEqual(methods, {"event+player-order+rank"})

    def test_close_spellings_inside_a_pair(self):
        s = self.store()
        tc = s.event("tcdecks", "Czech Premodern Brno", "2025-11-07", 20, "paper",
                     players("Pavel Břínek", "Travis Limber", "Ann Example", "Bob Example"))
        t8 = s.event("mtgtop8", "Czech Event Brno @ Rishada", "2025-11-07",
                     decks=players("Pavel B?ínek", "Travis Limbert", "Ann Example", "Bob Example"))
        s.run("2025-11")
        self.assertIn(("Pavel Břínek", tc, "Pavel B?ínek", t8), s.links())
        self.assertIn(("Travis Limber", tc, "Travis Limbert", t8), s.links())
        self.assertEqual(len(s.links()), 4)

    def test_close_spellings_are_not_linked_across_events(self):
        s = self.store()
        s.event("tcdecks", "Store A Weekly", "2025-12-02", 10, "paper", players("Travis Limber", "Carl One", "Dan Two"))
        s.event("mtgtop8", "Store B Weekly", "2025-12-02", decks=players("Travis Limbert", "Erik Three", "Finn Four"))
        s.run("2025-12")
        self.assertEqual(s.links(), set())

    def test_different_first_names_are_different_players(self):
        s = self.store()
        tc = s.event("tcdecks", "Bogardan War II", "2026-09-27", 40, "paper",
                     players("Ann Example", "Bob Example", "Cutrì Maicol"))
        t8 = s.event("mtgtop8", "Bogardan War II @ Bologna", "2026-09-27",
                     decks=players("Ann Example", "Bob Example", "Marco Cutrì"))
        s.run("2026-09")
        self.assertEqual({(a, b) for a, _, b, _ in s.links()}, {("Ann Example", "Ann Example"), ("Bob Example", "Bob Example")})
        self.assertEqual(s.twin(t8), tc)

    def test_fuzzy_prefers_the_overlapping_placing(self):
        s = self.store()
        tc = s.event("tcdecks", "Weekly", "2026-02-15", 10, "paper",
                     [("Ann Example", 1), ("Bob Example", 2), ("David Schumann", 3)])
        t8 = s.event("mtgtop8", "Weekly @ Store", "2026-02-15",
                     decks=[("Ann Example", "1"), ("Bob Example", "2"), ("David Schuman", "5-8"), ("David Schumon", "3-4")])
        s.run("2026-02")
        self.assertIn(("David Schumann", tc, "David Schumon", t8), s.links())

    def test_similarity(self):
        self.assertGreaterEqual(link.similarity("Travis Limber", "Travis Limbert"), link.FUZZY)
        self.assertGreaterEqual(link.similarity("Pavel B?ínek", "Pavel Břínek"), link.FUZZY)
        self.assertLess(link.similarity("John Smith", "Jane Smith"), link.FUZZY)
        self.assertLess(link.similarity("Marco Cutrì", "Cutrì Maicol"), link.FUZZY)
        self.assertEqual(link.name_keys("Loffredo Stefano") & link.name_keys("Stefano Loffredo"), {"loffredostefano"})
        self.assertIn("edoardopezzetti", link.name_keys('edoardo pezzetti "moxless guy"'))
        self.assertIn("nicoledalessandro", link.name_keys("Nicole D'Alessandro"))

    def test_quoted_nickname_and_identical_card_lists_link_handles_inside_a_pair(self):
        s = self.store()
        tc = s.event("tcdecks", "Premodern Against Cancer", "2026-11-29", 70, "paper", [
            ('edoardo pezzetti "moxless guy"', 1),
            ("emanuele missaglia", 2),
            ("marco palena", 3),
            ("andrea bertacco", 4),
            ("alessandro galli", 5),
        ])
        t8 = s.event("mtgtop8", "Premodern Against Cancer @ Turin", "2026-11-29", decks=[
            ("Edoardopezzetti", "1"),
            ("Emamissa", "2"),
            ("Raynard", "3-4"),
            ("Andrea Bertacco", "3-4"),
            ("Alessandro Galli", "5-8"),
            ("Extra Player", "9-16"),
        ])

        def deck_id(eid, player):
            return s.con.execute("SELECT id FROM decks WHERE event_id = ? AND player = ?", (eid, player)).fetchone()[0]

        def add_list(did, cards):
            s.con.executemany(
                "INSERT INTO deck_cards (deck_id, board, raw_name, qty, oracle_id) VALUES (?, 'main', ?, ?, ?)",
                [(did, name, qty, oid) for name, qty, oid in cards],
            )

        landstill = [(f"Card L{i}", 4, f"oid-l{i}") for i in range(15)]  # 60 cards
        aluren = [(f"Card A{i}", 4, f"oid-a{i}") for i in range(15)]     # 60 cards
        other = [(f"Card X{i}", 4, f"oid-x{i}") for i in range(15)]      # 60 cards
        add_list(deck_id(tc, "emanuele missaglia"), landstill)
        add_list(deck_id(t8, "Emamissa"), landstill)
        add_list(deck_id(tc, "marco palena"), aluren)
        add_list(deck_id(t8, "Raynard"), aluren)
        add_list(deck_id(t8, "Extra Player"), other)

        s.run("2026-11")
        self.assertEqual(s.twin(t8), tc)
        got = s.links()
        self.assertIn(('edoardo pezzetti "moxless guy"', tc, "Edoardopezzetti", t8), got)
        self.assertIn(("emanuele missaglia", tc, "Emamissa", t8), got)
        self.assertIn(("marco palena", tc, "Raynard", t8), got)
        self.assertEqual(len(got), 5)  # Extra Player (9-16) stays unlinked
        methods = dict(s.con.execute(
            "SELECT b.player, l.method FROM deck_links l JOIN decks b ON b.id = l.t8_deck_id"
        ).fetchall())
        self.assertEqual(methods["Emamissa"], "event+cards+rank")
        self.assertEqual(methods["Raynard"], "event+cards+rank")


class MonthBoundary(Base):
    def test_twins_across_a_month_boundary_link_from_either_month(self):
        s = self.store()
        tc = s.event("tcdecks", "Premodern MTGO Challenge 32 - 2026-01-31", "2026-01-31", 40, "mtgo", players(*CHALLENGE))
        t8 = s.event("mtgtop8", "MTGO Challenge 32", "2026-02-01", decks=players(*CHALLENGE))
        s.run("2026-01")
        self.assertEqual(len(s.links()), 8)
        self.assertEqual(s.twin(t8), tc)
        s.run("2026-02")  # owns the MTGTop8 event's same_as, not the tcdecks event's links
        self.assertEqual(len(s.links()), 8)
        self.assertEqual(s.twin(t8), tc)

    def test_linking_the_later_month_first(self):
        s = self.store()
        tc = s.event("tcdecks", "Premodern MTGO Challenge 32 - 2026-01-31", "2026-01-31", 40, "mtgo", players(*CHALLENGE))
        t8 = s.event("mtgtop8", "MTGO Challenge 32", "2026-02-01", decks=players(*CHALLENGE))
        s.run("2026-02")
        self.assertEqual(s.twin(t8), tc)
        s.run("2026-01")
        self.assertEqual(len(s.links()), 8)


FIELD = ("FROM decks d JOIN events e ON e.id = d.event_id LEFT JOIN deck_links l ON l.tc_deck_id = d.id "
         "WHERE (d.source = 'tcdecks' OR d.id NOT IN (SELECT t8_deck_id FROM deck_links)) AND e.duplicate_of IS NULL")


class SameSourceDuplicates(Base):
    """A source listing one tournament twice: the copy is flagged (events.duplicate_of) and left out."""

    def dup(self, s, eid):
        return s.con.execute("SELECT duplicate_of FROM events WHERE id = ?", (eid,)).fetchone()[0]

    def field(self, s):
        return tuple(s.con.execute(f"SELECT COUNT(*), COUNT(DISTINCT d.id) {FIELD}").fetchone())

    def test_a_reupload_with_reordered_placings_counts_once(self):
        s = self.store()
        # "Dustbowl Dustup" and "Event for Charity @ Dust Bowl Crew": same day, same 22 players, the
        # top 8 in another order.
        first = s.event("tcdecks", "Dustbowl Dustup", "2025-11-09", 22, "paper", players(*CHALLENGE))
        again = s.event("tcdecks", "Event for Charity @ Dust Bowl Crew (Kansas City, MO)", "2025-11-09", 22, "paper",
                        players(*CHALLENGE[:2], *reversed(CHALLENGE[2:])))
        t8 = s.event("mtgtop8", "Dustbowl Dustup @ Dust Bowl Crew", "2025-11-09", decks=players(*CHALLENGE))
        t8_again = s.event("mtgtop8", "Event for Charity @ Dust Bowl Crew (Kansas City, MO)", "2025-11-09",
                           decks=players(*CHALLENGE))
        s.run("2025-11")
        self.assertIsNone(self.dup(s, first))
        self.assertEqual(self.dup(s, again), first)  # same size: the first listed is kept
        self.assertEqual(self.dup(s, t8_again), t8)
        self.assertEqual(s.twin(t8), first)
        self.assertIsNone(s.twin(t8_again))
        self.assertEqual({(a, b) for _, a, _, b in s.links()}, {(first, t8)})
        self.assertEqual(self.field(s), (8, 8))  # each deck once, no tcdecks deck with two links

    def test_the_fuller_copy_is_kept(self):
        s = self.store()
        part = s.event("tcdecks", "Hulen Open 2026", "2026-08-15", 15, "paper", players(*CHALLENGE[:4]))
        full = s.event("tcdecks", "Hulen Open 2026", "2026-08-15", 15, "paper", players(*CHALLENGE))
        s.run("2026-08")
        self.assertEqual(self.dup(s, part), full)
        self.assertIsNone(self.dup(s, full))
        self.assertEqual(self.field(s), (8, 8))

    def test_links_into_an_mtgtop8_copy_are_dropped(self):
        s = self.store()
        tc = s.event("tcdecks", "Super 12k Bazar", "2026-04-25", 58, "paper", players(*CHALLENGE))
        t8 = s.event("mtgtop8", "Super 12k Bazar @ São Paulo (Brazil)", "2026-04-25", decks=players(*CHALLENGE))
        s.run("2026-04")
        self.assertEqual(len(s.links()), 8)
        # The same event listed again on MTGTop8 with fuller lists; an earlier run had paired it.
        t8_again = s.event("mtgtop8", "Super 12k @ Bazar de Bagdá (São Paulo,Brazil)", "2026-04-25",
                           decks=players(*CHALLENGE[:7]))
        s.con.execute("UPDATE events SET same_as = ? WHERE id = ?", (tc, t8_again))
        s.con.execute("DELETE FROM deck_links")
        s.con.execute("INSERT INTO deck_links SELECT a.id, b.id, 'old' FROM decks a JOIN decks b ON b.player = a.player "
                      "WHERE a.event_id = ? AND b.event_id = ?", (tc, t8_again))
        s.run("2026-04")
        self.assertEqual(self.dup(s, t8_again), t8)
        self.assertIsNone(s.twin(t8_again))
        self.assertEqual({b for *_, b in s.links()}, {t8})
        self.assertEqual(self.field(s), (8, 8))

    def test_consecutive_challenges_with_the_same_regulars_are_not_copies(self):
        s = self.store()
        a = s.event("tcdecks", "Premodern MTGO Challenge 32 - 2026-07-30", "2026-07-30", 40, "mtgo", players(*CHALLENGE))
        b = s.event("tcdecks", "Premodern MTGO Challenge 32 - 2026-07-31", "2026-07-31", 38, "mtgo",
                    players(*reversed(CHALLENGE)))
        s.run("2026-07")
        self.assertIsNone(self.dup(s, a))
        self.assertIsNone(self.dup(s, b))

    def test_a_side_event_of_the_same_players_is_not_a_copy(self):
        s = self.store()
        main_names = [f"main {i}" for i in range(16)]
        main = s.event("tcdecks", "Campeonato Nacional 2026", "2026-04-18", 141, "paper", players(*main_names))
        side = s.event("tcdecks", "Side Event - Campeonato Nacional 2026", "2026-04-18", 64, "paper",
                       players(*reversed(main_names[:8])))
        s.run("2026-04")
        self.assertIsNone(self.dup(s, main))
        self.assertIsNone(self.dup(s, side))

    def test_other_platforms_are_not_copies(self):
        s = self.store()
        paper = s.event("tcdecks", "Weekly", "2026-03-01", 8, "paper", players(*CHALLENGE[:4]))
        online = s.event("tcdecks", "Weekly online", "2026-03-01", 8, "webcam", players(*CHALLENGE[:4]))
        s.run("2026-03")
        self.assertIsNone(self.dup(s, paper))
        self.assertIsNone(self.dup(s, online))

    def test_a_copy_across_a_month_boundary_is_found_from_either_month(self):
        for order in (("2026-08", "2026-09"), ("2026-09", "2026-08")):
            s = self.store()
            first = s.event("tcdecks", "Through The Decades - Monthly", "2026-08-31", 24, "paper", players(*CHALLENGE))
            again = s.event("tcdecks", "Showdown $1K @ Through The Decades", "2026-09-01", 24, "paper",
                            players(*reversed(CHALLENGE)))
            t8 = s.event("mtgtop8", "Through The Decades Monthly", "2026-09-01", decks=players(*CHALLENGE))
            for month in order:
                s.run(month)
            self.assertEqual(self.dup(s, again), first, order)
            self.assertEqual(s.twin(t8), first, order)
            self.assertEqual(self.field(s), (8, 8), order)


if __name__ == "__main__":
    unittest.main()
