"""Archetype assignment (scraper/classify.py) and the card-list classifier (scraper/cardclass.py),
on a small in-memory database with the real taxonomy."""
import sqlite3
import unittest
from unittest import mock

from scraper import cardclass, classify, db

BURN = {"bolt": 4, "chain": 4, "fireblast": 4, "pup": 4, "fanatic": 4, "mountain": 18, "incinerate": 4}
ELVES = {"llanowar": 4, "fyndhorn": 4, "symbiote": 4, "cradle": 4, "forest": 14, "ringleader": 2, "hermit": 3}
SURVIVAL = {"survival": 4, "squee": 4, "genesis": 2, "wall": 4, "taiga": 4, "plateau": 8, "anger": 1}
JUNK = {"lotus-petal": 4, "pyramids": 4, "chimney-imp": 4, "plains": 10, "island": 10}


def con_with(decks):
    """decks: [(source, label, cards or None, linked tcdecks index or None)]; returns (con, ids)."""
    con = sqlite3.connect(":memory:")
    con.row_factory = sqlite3.Row
    db.init(con)
    event = db.upsert_event(con, "tcdecks", "1", name="Test", date="2026-10-01")
    ids = []
    for i, (source, label, cards, linked) in enumerate(decks):
        d = db.upsert_deck(con, source, str(i), event_id=event, archetype=label, has_list=int(bool(cards)))
        ids.append(d)
        for oid, qty in (cards or {}).items():
            con.execute("INSERT INTO deck_cards (deck_id, board, raw_name, qty, oracle_id) VALUES (?, 'main', ?, ?, ?)",
                        (d, oid, qty, oid))
        if linked is not None:
            con.execute("INSERT INTO deck_links VALUES (?, ?, 'test')", (ids[linked], d))
    return con, ids


def variant(cards, k):
    """A copy of `cards` with one card swapped, so neighbours are near, not identical."""
    out = dict(cards)
    out[f"extra{k}"] = 1
    return out


def archetype(con, deck_id):
    return con.execute("SELECT a.name, d.archetype_method FROM decks d LEFT JOIN archetypes a ON a.id = d.archetype_id "
                       "WHERE d.id = ?", (deck_id,)).fetchone()


class CatchAllNames(unittest.TestCase):
    def test_is_catch_all(self):
        for name in ("Rogue", "Tribal", "Survival - Other"):
            self.assertTrue(cardclass.is_catch_all(name), name)
        for name in ("Burn", "Survival RG", None, ""):
            self.assertFalse(cardclass.is_catch_all(name), name)


class Pick(unittest.TestCase):
    def model(self):
        lists = {i: variant(BURN, i) for i in range(5)}
        lists.update({10 + i: variant(ELVES, i) for i in range(5)})
        return cardclass.Model(lists, {**{i: 1 for i in range(5)}, **{10 + i: 2 for i in range(5)}})

    def test_clear_list_moves(self):
        self.assertEqual(cardclass.catch_all_pick(self.model(), variant(BURN, 99), current=9), 1)

    def test_same_archetype_or_no_list_keeps_label(self):
        m = self.model()
        self.assertIsNone(cardclass.catch_all_pick(m, variant(BURN, 99), current=1))
        self.assertIsNone(cardclass.catch_all_pick(m, {}, current=9))

    def test_split_vote_keeps_label(self):
        half = {**{k: 2 for k in BURN}, **{k: 2 for k in ELVES}}
        self.assertIsNone(cardclass.catch_all_pick(self.model(), half, current=9))

    def test_distant_list_keeps_label(self):
        # Shares one card with the Burn lists: Burn wins the vote, but the nearest list is far away.
        far = {**JUNK, "mountain": 1}
        a, vote, best = self.model().predict(far)
        self.assertEqual((a, vote), (1, 1.0))
        self.assertLess(best, cardclass.CATCH_ALL_SIMILARITY)
        self.assertIsNone(cardclass.catch_all_pick(self.model(), far, current=9))


class Classify(unittest.TestCase):
    def setUp(self):
        decks = [("tcdecks", "Burn", variant(BURN, i), None) for i in range(4)]
        decks += [("tcdecks", "Elves", variant(ELVES, i), None) for i in range(4)]
        decks += [("tcdecks", "Survival - Other", variant(SURVIVAL, i), None) for i in range(3)]
        decks += [
            ("tcdecks", "Rogue", variant(BURN, 50), None),          # 11: a Burn list under Rogue
            ("mtgtop8", "Red Deck Wins", None, 11),                 # 12: its MTGTop8 twin, no list
            ("tcdecks", "Rogue", JUNK, None),                       # 13: a real rogue deck
            ("tcdecks", "Survival - Other", variant(ELVES, 51), None),  # 14: Elves under Survival - Other
            ("tcdecks", "Survival - Other", variant(SURVIVAL, 52), None),  # 15: a real Survival - Other
            ("tcdecks", "Rogue", None, None),                       # 16: no list
        ]
        self.con, self.ids = con_with(decks)
        with mock.patch("builtins.print"):
            classify.classify(self.con)

    def test_catch_all_decks_with_a_clear_list_move(self):
        self.assertEqual(tuple(archetype(self.con, self.ids[11])), ("Burn", "cards"))
        self.assertEqual(tuple(archetype(self.con, self.ids[14])), ("Elves", "cards"))

    def test_linked_mtgtop8_deck_follows(self):
        self.assertEqual(tuple(archetype(self.con, self.ids[12])), ("Burn", "linked"))

    def test_others_keep_their_label(self):
        self.assertEqual(tuple(archetype(self.con, self.ids[13])), ("Rogue", "tcdecks"))
        self.assertEqual(tuple(archetype(self.con, self.ids[15])), ("Survival - Other", "tcdecks"))
        self.assertEqual(tuple(archetype(self.con, self.ids[16])), ("Rogue", "tcdecks"))
        self.assertEqual(tuple(archetype(self.con, self.ids[0])), ("Burn", "tcdecks"))

    def test_rerun_is_stable(self):
        before = [tuple(archetype(self.con, d)) for d in self.ids]
        with mock.patch("builtins.print"):
            classify.classify(self.con)
        self.assertEqual([tuple(archetype(self.con, d)) for d in self.ids], before)

    def test_label_stays_the_source_label(self):
        self.assertEqual(self.con.execute("SELECT archetype FROM decks WHERE id = ?", (self.ids[11],)).fetchone()[0], "Rogue")


class Decide(unittest.TestCase):
    """cardclass._decide, the rule for MTGTop8-only decks."""

    def setUp(self):
        lists = {i: variant(BURN, i) for i in range(5)}
        lists.update({10 + i: variant(ELVES, i) for i in range(5)})
        self.model = cardclass.Model(lists, {**{i: 1 for i in range(5)}, **{10 + i: 2 for i in range(5)}})

    def test_reliable_label_wins(self):
        from collections import Counter
        stats = {"rdw": Counter({1: 10})}
        self.assertEqual(cardclass._decide(self.model, stats, "RDW", variant(ELVES, 9), None), (1, "label"))

    def test_ambiguous_label_uses_the_cards_among_its_archetypes(self):
        from collections import Counter
        stats = {"mono": Counter({1: 5, 2: 5})}
        self.assertEqual(cardclass._decide(self.model, stats, "Mono", variant(ELVES, 9), None), (2, "cards"))

    def test_unknown_label_falls_back_to_alias_when_cards_disagree_weakly(self):
        self.assertEqual(cardclass._decide(self.model, {}, "Whatever", variant(BURN, 9), 1), (1, "alias"))
        self.assertEqual(cardclass._decide(self.model, {}, "Whatever", variant(BURN, 9), None), (1, "cards"))


if __name__ == "__main__":
    unittest.main()
