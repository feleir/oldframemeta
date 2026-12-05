"""TopDeck.gg (scraper/topdeck.py) on a saved answer of POST /v2/tournaments (the real shape, made-up players
and ids): ids hashed before caching, parsing, storing with matches, the copy links, classification, and
the run without an API key."""
import contextlib
import copy
import io
import json
import os
import tempfile
import unittest
import unittest.mock
from datetime import date
from pathlib import Path

from scraper import cardclass, db, fetch, geo, topdeck
from scraper.tests.helpers import memory_store, quiet

FIXTURES = Path(__file__).parent / "fixtures"
RAW_IDS = ("uidA000000000000000000000001", "uidB000000000000000000000002", "uidC000000000000000000000003",
           "uidD000000000000000000000004", "uidE000000000000000000000005")


def answer():
    return json.loads((FIXTURES / "topdeck_tournaments.json").read_text(encoding="utf-8"))


class Ids(unittest.TestCase):
    def test_ids_are_replaced_by_tournament_salted_hashes(self):
        stripped = topdeck.strip_ids(answer())
        text = json.dumps(stripped)
        for raw in RAW_IDS:
            self.assertNotIn(raw, text)
        t = stripped[0]
        a = t["standings"][0]["id"]
        self.assertEqual(a, topdeck.player_key(t["TID"], RAW_IDS[0]))
        self.assertEqual(t["rounds"][0]["tables"][0]["winner_id"], a)
        # The same player in another tournament gets an unrelated key: nobody is followed across events.
        self.assertNotEqual(topdeck.player_key("other-event", RAW_IDS[0]), a)

    def test_the_cache_keeps_no_key_and_no_raw_id(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp)
            with unittest.mock.patch.object(fetch, "RAW_DIR", raw):
                f = fetch.Fetcher(verbose=False)
                resp = unittest.mock.Mock(status_code=200)
                resp.json.return_value = answer()
                with unittest.mock.patch.object(f.session, "request", return_value=resp) as req:
                    got = topdeck.fetch_tournaments(f, date(2026, 11, 1), date(2026, 11, 30), "SECRET-KEY-1234")
                    self.assertEqual(req.call_args.kwargs["headers"], {"Authorization": "SECRET-KEY-1234"})
                    # Cached: the second call reads the file, no request.
                    again = topdeck.fetch_tournaments(f, date(2026, 11, 1), date(2026, 11, 30), "SECRET-KEY-1234")
                    self.assertEqual(req.call_count, 1)
                self.assertEqual(got, again)
                stored = "".join(p.read_text() for p in raw.rglob("*") if p.is_file())
                self.assertNotIn("SECRET-KEY-1234", stored)
                for r in RAW_IDS:
                    self.assertNotIn(r, stored)


class Parse(unittest.TestCase):
    def setUp(self):
        self.ev = topdeck.parse_tournament(topdeck.strip_ids(answer())[0])

    def test_event(self):
        ev = self.ev
        self.assertEqual((ev["name"], ev["date"], ev["players"], ev["platform"]), ("Premodern Saturday", "2026-11-14", 4, "paper"))
        self.assertEqual(ev["country"], "United States")  # no country field: the address's "USA"
        self.assertEqual(ev["lists"], 3)
        self.assertFalse(ev["all_records"])  # 3 of 4 lists, under 80%

    def test_decks(self):
        a, b, c, d = self.ev["decks"]
        self.assertEqual((a["rank"], a["wins"], a["losses"], a["draws"], a["label"]), (1, 3, 0, 0, "Mono Red Burn"))
        self.assertEqual(sorted(a["cards"]), [("main", 4, "Lightning Bolt"), ("main", 16, "Mountain"), ("side", 2, "Pyroblast")])
        # No deckObj: the decklist text, its escaped line breaks and quotes undone.
        self.assertEqual(sorted(b["cards"]), [("main", 4, "Goblin Lackey"), ("main", 4, "Goblin Matron"), ("side", 1, "Tormod's Crypt")])
        self.assertEqual((c["player"], c["cards"], c["label"]), ("Deleted User", [], None))
        self.assertEqual(d["cards"], [("main", 4, "Stifle")])

    def test_matches(self):
        ms = self.ev["matches"]
        self.assertEqual(len(ms), 6)  # the bye and its unknown player are left out
        draw = [m for m in ms if m["winner"] is None]
        self.assertEqual(len(draw), 1)
        finals = [m for m in ms if m["top_cut"]]
        self.assertEqual({(m["round"], m["label"]) for m in finals}, {(3, "Finals")})
        self.assertFalse(any(m["top_cut"] for m in ms if m["round"] <= 2))

    def test_full_records(self):
        t = topdeck.strip_ids(answer())[0]
        t["standings"][2]["deckObj"] = {"Mainboard": {"Swamp": {"count": 20}}}
        self.assertTrue(topdeck.parse_tournament(t)["all_records"])
        t2 = copy.deepcopy(t)
        t2["standings"][0]["wins"] = 4  # a win without its loss: the records do not add up
        self.assertFalse(topdeck.parse_tournament(t2)["all_records"])
        t3 = copy.deepcopy(t)
        t3["standings"][1]["wins"] = None
        self.assertFalse(topdeck.parse_tournament(t3)["all_records"])

    def test_place_and_platform(self):
        self.assertEqual(geo.country_of_place("Germany"), "Germany")
        self.assertEqual(geo.country_of_place("", "Calle 1, Valencia, Spain"), "Spain")
        self.assertEqual(geo.country_of_place(None, None, "Texas"), "United States")
        self.assertEqual(geo.country_of_place(None, None, None), None)
        self.assertEqual(topdeck.platform_of("Premodern Webcam Weekly"), "webcam")
        self.assertEqual(topdeck.platform_of("FNM Premodern"), "paper")
        self.assertEqual(topdeck.platform_of("Premodern Xpress #30 endstep.cc"), "webcam")

    def test_request_body(self):
        body = topdeck.request_body(date(2026, 11, 1), date(2026, 11, 30))
        # A day of slack on each side (local dates: topdeck.local_date).
        self.assertEqual((body["format"], body["start"], body["end"]), ("Premodern", 1793491200 - 86400, 1796083199 + 86400))
        self.assertEqual(topdeck.local_date(1794873600, {"lng": -84.27}), "2026-11-16")  # 00:00 UTC, the evening before in Ohio
        self.assertEqual(topdeck.local_date(1794873600, {"lng": 13.4}), "2026-11-17")
        self.assertEqual(topdeck.local_date(1794873600), "2026-11-17")
        self.assertNotIn("leagues", body)  # leagues stay out (the API's default)
        self.assertTrue(body["rounds"])

    def test_request_bodies_are_stable_cache_keys(self):
        # fetch.post_json caches by the JSON body: a changed body misses every cached answer once.
        start, end = 1793491200 - 86400, 1796083199 + 86400
        self.assertEqual(topdeck.request_body(date(2026, 11, 1), date(2026, 11, 30)), {
            "game": "Magic: The Gathering", "format": "Premodern", "start": start, "end": end,
            "columns": ["name", "id", "wins", "losses", "draws", "decklist"], "rounds": True,
            "tables": ["table", "players", "winner", "status"], "players": ["name", "id"]})
        # Old School (scraper/ostopdeck.py): no rounds, so no tables or players either.
        self.assertEqual(topdeck.request_body(date(2026, 11, 1), date(2026, 11, 30), fmt="Old School 93/94", rounds=False), {
            "game": "Magic: The Gathering", "format": "Old School 93/94", "start": start, "end": end,
            "columns": ["name", "id", "wins", "losses", "draws", "decklist"], "rounds": False})


class Store(unittest.TestCase):
    def setUp(self):
        self.con = memory_store()
        self.ev = topdeck.parse_tournament(topdeck.strip_ids(answer())[0])
        self.eid = topdeck.store_event(self.con, self.ev)

    def test_rows(self):
        con = self.con
        e = con.execute("SELECT * FROM events WHERE id = ?", (self.eid,)).fetchone()
        self.assertEqual((e["source"], e["platform"], e["players"], e["country"], e["all_records"], e["kind"]),
                         ("topdeck", "paper", 4, "United States", 0, "event"))
        self.assertEqual(e["url"], "https://topdeck.gg/event/premodern-test-2026-11-14")
        decks = con.execute("SELECT * FROM decks WHERE event_id = ? ORDER BY rank_low", (self.eid,)).fetchall()
        self.assertEqual([(d["player"], d["wins"], d["losses"], d["draws"], d["has_list"]) for d in decks],
                         [("Ann Archer", 3, 0, 0, 1), ("Bo Baker", 0, 2, 1, 1), ("Deleted User", 1, 1, 1, 0), ("Dee Dale", 1, 2, 0, 1)])
        for d in decks:  # no TopDeck id anywhere, only the per-event hash
            self.assertNotIn("uid", d["source_id"])
        ms = con.execute("SELECT * FROM matches ORDER BY round, table_no").fetchall()
        self.assertEqual(len(ms), 6)
        ids = {d["player"]: d["id"] for d in decks}
        self.assertEqual((ms[0]["deck_a"], ms[0]["deck_b"], ms[0]["winner"]), (ids["Ann Archer"], ids["Dee Dale"], ids["Ann Archer"]))
        self.assertIsNone(ms[1]["winner"])
        self.assertEqual([m["top_cut"] for m in ms], [0, 0, 0, 0, 1, 1])

    def test_refresh_updates_names_and_keeps_matches(self):
        t = topdeck.strip_ids(answer())[0]
        t["standings"][0]["name"] = "Deleted User"  # Ann deleted her account since
        t["rounds"][0]["tables"][1].update({"winner": "Bo Baker", "winner_id": t["standings"][1]["id"]})  # a result corrected
        topdeck.store_event(self.con, topdeck.parse_tournament(t))
        players = [r[0] for r in self.con.execute("SELECT player FROM decks WHERE event_id = ? ORDER BY rank_low", (self.eid,))]
        self.assertEqual(players[0], "Deleted User")
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM matches").fetchone()[0], 6)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM matches WHERE winner IS NULL").fetchone()[0], 0)

    def test_a_player_gone_from_the_standings_goes_with_its_matches(self):
        t = topdeck.strip_ids(answer())[0]
        gone = t["standings"].pop(3)["id"]
        for r in t["rounds"]:
            r["tables"] = [x for x in r["tables"] if gone not in {p["id"] for p in x["players"]}]
        topdeck.store_event(self.con, topdeck.parse_tournament(t))
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM decks").fetchone()[0], 3)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM matches").fetchone()[0], 3)


class Copies(unittest.TestCase):
    def setUp(self):
        self.con = memory_store()
        self.td = topdeck.store_event(self.con, topdeck.parse_tournament(topdeck.strip_ids(answer())[0]))
        self.con.execute("INSERT INTO archetypes (id, name) VALUES (1, 'Burn'), (2, 'Goblins'), (3, 'Stiflenought')")

    def copy_event(self, source, sid, day, players, decks, platform="paper", name="Premodern Saturday @ Store (Milford, OH)"):
        eid = db.upsert_event(self.con, source, sid, name=name, date=day, players=players, platform=platform)
        for i, (player, rank, arch) in enumerate(decks):
            db.upsert_deck(self.con, source, f"{sid}-{i}", event_id=eid, player=player, rank_text=str(rank),
                           rank_low=rank, rank_high=rank, archetype=None, archetype_id=arch)
        return eid

    def test_a_copy_is_replaced_and_its_decks_paired(self):
        tc = self.copy_event("tcdecks", "900", "2026-11-14", 4, [("Archer Ann", 1, 1), ("Bo Baker", 2, 2), ("Dee Dale", 4, 3)])
        other = self.copy_event("tcdecks", "901", "2026-11-13", 12, [("Ann Archer", 3, 1), ("Bo Baker", 5, 2)])  # a warm-up: another size
        online = self.copy_event("tcdecks", "902", "2026-11-14", 4, [("Ann Archer", 1, 1)], platform="webcam")
        self.assertEqual(quiet(topdeck.link, self.con, date(2026, 11, 1), date(2026, 11, 30)), 1)
        rep = dict(self.con.execute("SELECT id, replaced_by FROM events WHERE source = 'tcdecks'").fetchall())
        self.assertEqual(rep, {tc: self.td, other: None, online: None})
        pairs = self.con.execute("SELECT COUNT(*) FROM topdeck_links").fetchone()[0]
        self.assertEqual(pairs, 3)
        # Paired decks take the tcdecks archetype; the unpaired one without a list stays unclassified.
        counts = cardclass.apply_topdeck(self.con, model=cardclass.Model({}, {}), lists={}, aliases={})
        self.assertEqual(counts["linked"], 3)
        got = dict(self.con.execute("SELECT player, archetype_id FROM decks WHERE source = 'topdeck'").fetchall())
        self.assertEqual((got["Ann Archer"], got["Bo Baker"], got["Dee Dale"], got["Deleted User"]), (1, 2, 3, None))
        # Linking again gives the same result (recomputed for the range).
        quiet(topdeck.link, self.con, date(2026, 11, 1), date(2026, 11, 30))
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM topdeck_links").fetchone()[0], 3)

    def test_too_few_players_in_common_is_not_a_copy(self):
        self.copy_event("mtgtop8", "77", "2026-11-14", None, [("Someone Else", 1, 1), ("Ann Archer", 2, 1), ("Third Person", 3, 2)])
        self.assertEqual(quiet(topdeck.link, self.con, date(2026, 11, 1), date(2026, 11, 30)), 0)

    def test_the_label_is_only_a_hint(self):
        aliases = {("*", "burn"): 1}
        self.con.execute("UPDATE decks SET archetype = 'Burn' WHERE player = 'Deleted User'")
        counts = cardclass.apply_topdeck(self.con, model=cardclass.Model({}, {}), lists={}, aliases=aliases)
        self.assertEqual(counts["alias"], 1)  # no list, no twin: the label decides
        self.assertEqual(self.con.execute("SELECT archetype_method FROM decks WHERE player = 'Deleted User'").fetchone()[0], "alias")


class NoKey(unittest.TestCase):
    def test_without_a_key_nothing_is_fetched(self):
        con = memory_store()
        fetcher = unittest.mock.Mock()
        with unittest.mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("TOPDECK_API_KEY", None)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertIsNone(topdeck.scrape(fetcher, con, date(2026, 11, 1), date(2026, 11, 30)))
        self.assertIn("TOPDECK_API_KEY is not set; skipped", out.getvalue())
        fetcher.post_json.assert_not_called()

    def test_scrape_with_a_key(self):
        con = memory_store()
        fetcher = unittest.mock.Mock()
        fetcher.post_json.return_value = topdeck.strip_ids(answer())
        with unittest.mock.patch.dict(os.environ, {"TOPDECK_API_KEY": "test-key"}):
            self.assertEqual(quiet(topdeck.scrape, fetcher, con, date(2026, 11, 1), date(2026, 11, 30)), 4)
        self.assertEqual(fetcher.post_json.call_args.kwargs["headers"], {"Authorization": "test-key"})
        self.assertEqual(con.execute("SELECT COUNT(*) FROM matches").fetchone()[0], 6)

    def test_a_tournament_without_results_is_skipped_and_removed(self):
        con = memory_store()
        fetcher = unittest.mock.Mock()
        fetcher.post_json.return_value = topdeck.strip_ids(answer())
        with unittest.mock.patch.dict(os.environ, {"TOPDECK_API_KEY": "test-key"}):
            quiet(topdeck.scrape, fetcher, con, date(2026, 11, 1), date(2026, 11, 30))
            # The same tournament with no round reported (a sign-up list): no standings to trust.
            shell = topdeck.strip_ids(answer())
            shell[0]["rounds"] = []
            for st in shell[0]["standings"]:
                st["wins"] = st["losses"] = st["draws"] = 0
            fetcher.post_json.return_value = shell
            self.assertEqual(quiet(topdeck.scrape, fetcher, con, date(2026, 11, 1), date(2026, 11, 30)), 0)
        for table in ("events", "decks", "matches", "deck_cards"):
            self.assertEqual(con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0, table)
        self.assertFalse(topdeck.played({"matches": [], "decks": [{"wins": None, "losses": 0, "draws": None}]}))

    def test_a_stored_event_without_results_is_removed_whatever_its_month(self):
        con = memory_store()
        fetcher = unittest.mock.Mock()
        played = topdeck.strip_ids(answer())
        fetcher.post_json.return_value = played
        with unittest.mock.patch.dict(os.environ, {"TOPDECK_API_KEY": "test-key"}):
            quiet(topdeck.scrape, fetcher, con, date(2026, 11, 1), date(2026, 11, 30))
        # A shell stored by an older run, in a month the import no longer reads.
        shell = topdeck.parse_tournament(topdeck.strip_ids(answer())[0])
        shell.update(tid="shell-2026-05", date="2026-05-16", matches=[])
        for d in shell["decks"]:
            d["wins"] = d["losses"] = d["draws"] = 0
        topdeck.store_event(con, shell)
        con.commit()
        self.assertEqual(topdeck.prune_unplayed(con), 1)
        self.assertEqual([r[0] for r in con.execute("SELECT source_id FROM events")], [played[0]["TID"]])
        self.assertEqual(topdeck.prune_unplayed(con), 0)
        self.assertTrue(topdeck.played({"matches": [], "decks": [{"wins": 0, "losses": 0, "draws": 1}]}))


if __name__ == "__main__":
    unittest.main()
