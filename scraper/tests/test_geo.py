"""Event metadata from names (scraper/geo.py): kind, inferred platform, and annotate()."""
import sqlite3
import unittest
from unittest import mock

from scraper import db, geo


class Kind(unittest.TestCase):
    def test_mtgo_leagues(self):
        for name in ("MTGO League", "Premodern MTGO Holiday League 5-0 - 2025-12-19",
                     "MTGO Premodern League 5-0 - 2026-07-01"):
            self.assertEqual(geo.event_kind(name, "mtgo"), "league", name)

    def test_paper_and_webcam_leagues_are_events(self):
        # Real tournaments with standings, even when played online or tagged MTGO by the source.
        for name, platform in (("PIL Online League 10/25", "paper"), ("2025 CPS Monthly League 19.03", "mtgo"),
                               ("Milan League S2E7 @ Milan (Italy)", "paper"),
                               ("Weekly Tournament @ Eternal League (Spezzina, Italy)", None)):
            self.assertEqual(geo.event_kind(name, platform), "event", name)

    def test_challenges(self):
        self.assertEqual(geo.event_kind("MTGO Challenge 32", "mtgo"), "challenge")
        self.assertEqual(geo.event_kind("Premodern Challenge 32", "mtgo"), "challenge")
        self.assertEqual(geo.event_kind("Warsaw Eternal Challenge @ Centrum MTG (Warsaw, Poland)", "paper"), "event")
        self.assertEqual(geo.event_kind(None), "event")


class Platform(unittest.TestCase):
    def test_from_name(self):
        self.assertEqual(geo.infer_platform("MTGO Challenge 32"), "mtgo")
        self.assertEqual(geo.infer_platform("2 Jornada Liga Baserri Online"), "webcam")
        self.assertEqual(geo.infer_platform("Polish PM Online Monthly 12/25 @ Online"), "webcam")
        self.assertIsNone(geo.infer_platform("Event @ Köln (Germany)"))
        self.assertIsNone(geo.infer_platform("Onlineshop Cup"))  # whole words only


class Annotate(unittest.TestCase):
    def test_fills_country_kind_and_missing_platform_only(self):
        con = sqlite3.connect(":memory:")
        con.row_factory = sqlite3.Row
        db.init(con)
        rows = [("1", "MTGO League", None), ("2", "Liga Baserri Online", None),
                ("3", "Monthly @ Shop (Madrid, Spain)", "paper"), ("4", "PIL Online League 10/25", "paper")]
        for sid, name, platform in rows:
            db.upsert_event(con, "mtgtop8", sid, name=name, platform=platform)
        with mock.patch("builtins.print"):
            geo.annotate(con)
        got = {r[0]: tuple(r[1:]) for r in con.execute("SELECT source_id, platform, kind, country FROM events")}
        self.assertEqual(got, {"1": ("mtgo", "league", None), "2": ("webcam", "event", None),
                               "3": ("paper", "event", "Spain"), "4": ("paper", "event", None)})

    def test_a_primary_takes_its_country_from_a_twin_or_duplicate(self):
        con = sqlite3.connect(":memory:")
        db.init(con)
        big = db.upsert_event(con, "tcdecks", "1", name="London Big Smoke Q3", platform="paper")
        db.upsert_event(con, "mtgtop8", "1", name="Big Smoke Q3 @ Spellbound Games (London, UK)", same_as=big)
        march = db.upsert_event(con, "tcdecks", "2", name="March Open - Premodern Midlands", platform="paper")
        db.upsert_event(con, "tcdecks", "3", name="March Open @ Shop (Derby, UK)", platform="paper", duplicate_of=march)
        lone = db.upsert_event(con, "tcdecks", "4", name="Midlands October Open", platform="paper")
        # A primary with its own place keeps it; its twin takes it as before.
        own = db.upsert_event(con, "tcdecks", "5", name="Open (Madrid, Spain)", platform="paper")
        twin = db.upsert_event(con, "mtgtop8", "5", name="Open (Barcelona, Spain)", same_as=own)
        with mock.patch("builtins.print"):
            geo.annotate(con)
        country = dict(con.execute("SELECT id, country FROM events").fetchall())
        self.assertEqual(country[big], "United Kingdom")
        self.assertEqual(country[march], "United Kingdom")
        self.assertIsNone(country[lone])
        self.assertEqual((country[own], country[twin]), ("Spain", "Spain"))

    def test_endstep_events_and_their_twins_are_webcam(self):
        con = sqlite3.connect(":memory:")
        db.init(con)
        x18 = db.upsert_event(con, "tcdecks", "1", name="Premodern Xpress #18 endstep.cc", platform="mtgo")
        x18_twin = db.upsert_event(con, "mtgtop8", "1", name="Xpress #18 @ Endstep", platform="mtgo", same_as=x18)
        x2 = db.upsert_event(con, "tcdecks", "2", name="Xpress #2 - Endstep", platform="paper")
        x21 = db.upsert_event(con, "mtgtop8", "3", name="Xpress #21 - Agus Arbol @ Endstep")
        # In person: a place in the name, or "End Step" as two words.
        gush = db.upsert_event(con, "mtgtop8", "4", name="Gush Endstep Invitational 3 @ Wax Packs (Linwood, NJ)", platform="paper")
        two = db.upsert_event(con, "tcdecks", "5", name="Gush End Step Invitational", platform="paper")
        with mock.patch("builtins.print"):
            geo.annotate(con)
        platform = dict(con.execute("SELECT id, platform FROM events").fetchall())
        self.assertEqual([platform[i] for i in (x18, x18_twin, x2, x21)], ["webcam"] * 4)
        self.assertEqual((platform[gush], platform[two]), ("paper", "paper"))
        self.assertTrue(geo.is_endstep("ENDSTEP weekly"))
        self.assertFalse(geo.is_endstep("Endstepper"))


if __name__ == "__main__":
    unittest.main()
