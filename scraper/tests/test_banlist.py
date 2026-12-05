"""The official ban list (scraper/banlist.py): parsed from premodernmagic.com's JSON, stored, compared with
Scryfall's legality and applied to cards.premodern; a site that is down keeps the stored list."""
import contextlib
import io
import json
import sqlite3
import unittest
from datetime import date

from scraper import banlist, db
from scraper.util import norm_card

TODAY = date(2026, 11, 17)
# 15 filler names make a plausible list (banlist.MIN_BANNED).
FILLER = [f"Filler Card {i}" for i in range(banlist.MIN_BANNED)]


def answer(names):
    return json.dumps([{"cardName": n, "type": "Sorcery", "exp": "ICE"} for n in names]).encode()


class FakeFetcher:
    def __init__(self, banned=None, watched=(), fail=None):
        self.pages = {banlist.LISTS["banned"]: answer(banned or []), banlist.LISTS["watched"]: answer(watched)}
        self.fail = fail

    def get_bytes(self, url, data=None, cache=True, refresh=False):
        if self.fail:
            raise self.fail
        return self.pages[url]


class Store:
    def __init__(self):
        self.con = sqlite3.connect(":memory:")
        db.init(self.con)
        for i, (name, legality) in enumerate([*((n, "banned") for n in FILLER), ("Parallax Tide", "legal"),
                                              ("Show and Tell", "banned"), ("Brainstorm", "banned"), ("Opt", "legal")]):
            self.con.execute("INSERT INTO cards (oracle_id, name, premodern) VALUES (?, ?, ?)", (f"o{i}", name, legality))
            self.con.execute("INSERT INTO card_names VALUES (?, ?)", (norm_card(name), f"o{i}"))

    def run(self, fetcher, today=TODAY):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            ok = banlist.run(fetcher, self.con, today)
        return ok, out.getvalue()

    def legality(self, name):
        return self.con.execute("SELECT premodern FROM cards WHERE name = ?", (name,)).fetchone()[0]


class Parse(unittest.TestCase):
    def test_names_from_the_json(self):
        self.assertEqual(banlist.parse(answer([*FILLER, "Brainstorm", "Brainstorm "]), "banned"), sorted([*FILLER, "Brainstorm"]))
        self.assertEqual(banlist.parse(b"[]", "watched"), [])

    def test_a_page_that_is_not_the_list_is_an_error(self):
        for body in (b"<!DOCTYPE html><html>", b'{"error": 1}', b'[{"name": "x"}]', answer(["Brainstorm"])):
            with self.assertRaises(ValueError, msg=body[:30]):
                banlist.parse(body, "banned")


class Run(unittest.TestCase):
    def store(self):
        s = Store()
        self.addCleanup(s.con.close)
        return s

    def test_stores_the_list_and_follows_it_over_scryfall(self):
        s = self.store()
        # Parallax Tide banned before Scryfall knows; Show and Tell unbanned.
        ok, out = s.run(FakeFetcher([*FILLER, "Parallax Tide", "Brainstorm"]))
        self.assertTrue(ok)
        self.assertIn("only on premodernmagic.com: Parallax Tide", out)
        self.assertIn("only banned by Scryfall: Show and Tell", out)
        self.assertEqual((s.legality("Parallax Tide"), s.legality("Show and Tell"), s.legality("Opt")), ("banned", "legal", "legal"))
        rows = s.con.execute("SELECT COUNT(*), MIN(fetched), COUNT(oracle_id) FROM ban_list WHERE list = 'banned'").fetchone()
        self.assertEqual(tuple(rows), (banlist.MIN_BANNED + 2, "2026-11-17", banlist.MIN_BANNED + 2))

    def test_the_same_list_changes_nothing(self):
        s = self.store()
        ok, out = s.run(FakeFetcher([*FILLER, "Show and Tell", "Brainstorm"]))
        self.assertIn("same as Scryfall", out)
        self.assertEqual(s.legality("Parallax Tide"), "legal")

    def test_a_site_that_is_down_keeps_the_stored_list(self):
        s = self.store()
        s.run(FakeFetcher([*FILLER, "Parallax Tide", "Brainstorm", "Show and Tell"]))
        ok, out = s.run(FakeFetcher(fail=ConnectionError("down")), date(2026, 11, 20))
        self.assertFalse(ok)
        self.assertIn("kept the list fetched 2026-11-17", out)
        self.assertEqual(s.con.execute("SELECT COUNT(*) FROM ban_list").fetchone()[0], banlist.MIN_BANNED + 3)
        ok, out = s.run(FakeFetcher(["Brainstorm"]), date(2026, 11, 21))
        self.assertFalse(ok)  # a broken answer (one card) is not the list either
        self.assertEqual(s.con.execute("SELECT COUNT(*) FROM ban_list").fetchone()[0], banlist.MIN_BANNED + 3)

    def test_a_stale_list_is_not_applied(self):
        s = self.store()
        s.run(FakeFetcher([*FILLER, "Brainstorm", "Show and Tell"]))
        s.con.execute("UPDATE cards SET premodern = 'banned' WHERE name = 'Opt'")  # a newer ban, from Scryfall
        s.run(FakeFetcher(fail=ConnectionError("down")), date(2026, 12, 31))
        self.assertEqual(s.legality("Opt"), "banned")

    def test_an_unknown_name_blocks_unbans(self):
        s = self.store()
        ok, out = s.run(FakeFetcher([*FILLER, "Show & Tell", "Brainstorm"]))
        self.assertIn("no card of that name: Show & Tell", out)
        self.assertEqual(s.legality("Show and Tell"), "banned")

    def test_a_new_ban_asks_for_its_date(self):
        s = self.store()
        s.run(FakeFetcher([*FILLER, "Brainstorm", "Show and Tell"]))
        _, out = s.run(FakeFetcher([*FILLER, "Brainstorm", "Show and Tell", "Opt"]))
        self.assertIn("newly banned Opt: add the announcement to taxonomy/bans.csv", out)

    def test_the_curated_changes_are_checked_against_the_list(self):
        s = self.store()
        s.con.execute("INSERT INTO bans VALUES ('Parallax Tide', NULL, 'banned', '2026-01-18', NULL)")
        _, out = s.run(FakeFetcher([*FILLER, "Brainstorm", "Show and Tell"]))
        self.assertIn("disagrees with the official list for Parallax Tide", out)


if __name__ == "__main__":
    unittest.main()
