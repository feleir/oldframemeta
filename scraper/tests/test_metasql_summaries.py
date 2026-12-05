"""metasql's summary tables (agg_*, card_keys, agg_decks, agg_deck_cards, site_meta, win_*, typical_*),
atomic file replacement on failure, and S3 upload/manifest/pruning — all running unconditionally on real SQLite."""
import gzip
import hashlib
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scraper import metasql
from scraper.tests.helpers import store

# Decks: (id, source, event, archetype, rank_high, has_list). Deck 11 (MTGTop8) is linked to the
# tcdecks deck 1, so it is not a field deck and deck 1 uses its list; deck 3 has no list. Event 4 is
# tcdecks listing event 3 again (duplicate_of): its deck 5 is in no summary. Event 6 is tcdecks' copy of
# the mtgo.com event 1 (replaced_by): its deck 6 is in no summary either.
EVENTS = [(1, "2026-03-30", 40, "mtgo", None, None, "league", "tcdecks", "e1", None, None, "MTGO Premodern League"),
          (2, "2026-04-02", None, None, "Italy", None, "event", "mtgtop8", "e2", None, None, "Premodern Italia"),
          (3, "2026-04-05", 16, "webcam", "Spain", "xpoint", None, "tcdecks", "e3", None, None, "Webcam Cup"),
          (4, "2026-04-05", 16, "webcam", "Spain", "xpoint", None, "tcdecks", "e4", 3, None, "Webcam Cup"),
          (6, "2026-03-30", 40, "mtgo", None, None, "challenge", "tcdecks", "e6", None, 1, "MTGO Challenge")]
DECKS = [(1, "tcdecks", 1, 7, 1, 0), (11, "mtgtop8", 1, 7, 1, 1), (2, "mtgtop8", 2, 7, 9, 1),
         (3, "tcdecks", 3, 8, None, 0), (4, "mtgtop8", 3, None, 2, 1), (5, "tcdecks", 4, 8, None, 0),
         (6, "tcdecks", 6, 7, 1, 0)]
LINKS = [(1, 11)]
CARDS = [("bolt", "Lightning Bolt", "Instant", "R"), ("sea", "Volcanic Island", "Land — Island Mountain", "")]
PRICES = [("bolt", 0.1, 0.35, 0.2, 0.5), ("sea", 150.3, 380.0, None, 410.25)]
# (deck, board, raw_name, qty, oracle_id): deck 2 plays Bolt under two spellings in its main deck.
ROWS = [(11, "main", "Lightning Bolt", 4, "bolt"), (11, "main", "Volcanic Island", 2, "sea"),
        (11, "side", "Pyroblast", 3, None),
        (2, "main", "Lightning Bolt", 3, "bolt"), (2, "main", "Lightning bolt", 1, "bolt"),
        (2, "side", "Volcanic Island", 1, "sea"),
        (4, "main", "Volcanic Island", 1, "sea"), (4, "main", "Mox", 1, None)]


def build_fixture():
    con = sqlite3.connect(":memory:")
    con.execute("CREATE TABLE events (id INTEGER PRIMARY KEY, date TEXT, players INTEGER, platform TEXT, country TEXT, ruleset TEXT, "
                "kind TEXT, source TEXT, source_id TEXT, duplicate_of INTEGER, replaced_by INTEGER, name TEXT)")
    con.execute("CREATE TABLE decks (id INTEGER PRIMARY KEY, source TEXT, event_id INTEGER, archetype_id INTEGER, rank_high INTEGER, has_list INTEGER)")
    con.execute("CREATE TABLE deck_links (tc_deck_id INTEGER, t8_deck_id INTEGER)")
    con.execute("CREATE TABLE cards (oracle_id TEXT PRIMARY KEY, name TEXT, type_line TEXT, colors TEXT)")
    con.execute("CREATE TABLE card_prices (oracle_id TEXT PRIMARY KEY, cheapest_price REAL, original_price REAL, "
                "cheapest_usd REAL, original_usd REAL)")
    con.execute("CREATE TABLE deck_cards (deck_id INTEGER, board TEXT, raw_name TEXT, qty INTEGER, oracle_id TEXT)")
    for table, rows in (("events", EVENTS), ("decks", DECKS), ("deck_links", LINKS), ("cards", CARDS),
                        ("card_prices", PRICES), ("deck_cards", ROWS)):
        con.executemany(f"INSERT INTO {table} VALUES ({', '.join(['?'] * len(rows[0]))})", rows)
    con.commit()
    return con


class Summaries(unittest.TestCase):
    def setUp(self):
        self.con = build_fixture()
        self.addCleanup(self.con.close)
        with mock.patch("builtins.print") as self.printed:
            self.counts = metasql.summarize(self.con, metasql.SCHEMA)

    def rows(self, sql):
        return self.con.execute(sql).fetchall()

    def test_field_counts_per_filter_value(self):
        got = self.rows("SELECT month, week, aid, platform, players, top8, country, ruleset, kind, league, decks, lists FROM agg_field "
                        "ORDER BY 1, 2, 3 NULLS FIRST")
        self.assertEqual(got, [
            ("2026-03", "2026-03-30", 7, "mtgo", 40, 1, None, None, "league", 1, 1, 1),  # deck 1 (with deck 11's list)
            ("2026-04", "2026-03-30", None, "paper", 16, 1, "Spain", "xpoint", "event", 0, 1, 1),  # NULL kind: event
            ("2026-04", "2026-03-30", 7, "paper", None, 0, "Italy", None, "event", 0, 1, 1),
            ("2026-04", "2026-03-30", 8, "paper", 16, 0, "Spain", "xpoint", "event", 0, 1, 0),
        ])
        self.assertEqual(self.counts["agg_field"], 4)

    def test_the_field_leaves_out_same_source_copies(self):
        got = dict(self.rows("SELECT id, in_field FROM decks"))
        self.assertEqual(got, {1: 1, 11: 0, 2: 1, 3: 1, 4: 1, 5: 0, 6: 0})

    def test_unmatched_cards_per_deck_list(self):
        got = dict(self.rows("SELECT id, unmatched_cards FROM decks"))
        # Deck 1 and its linked deck 11 share 11's list (Pyroblast unmatched); deck 3 has no list.
        self.assertEqual(got, {1: 1, 11: 1, 2: 0, 3: None, 4: 1, 5: None, 6: None})
        logged = " ".join(str(c.args[0]) for c in self.printed.call_args_list)
        self.assertIn("2 deck list(s) with 2 card row(s) matching no card", logged)  # field decks 1 and 4

    def test_list_prices(self):
        got = {r[0]: r[1:] for r in self.rows(
            "SELECT lid, eur_cheapest, eur_original, eur_missing, eur_missing_original, eur_sum, usd_cheapest, usd_missing, usd_sum "
            "FROM agg_lists")}
        self.assertEqual(set(got), {2, 4, 11})
        # Exact Decimal sums like the site's SQL, and the floating-point sum in board, name order like lib/evolution.ts listPrices.
        self.assertEqual(got[11][0], 4 * 0.1 + 2 * 150.3)
        self.assertEqual(got[11][2:4], (1, 1))  # Pyroblast has no price
        self.assertEqual(got[11][4], 0.0 + 4 * 0.1 + 2 * 150.3)
        self.assertEqual(got[11][7], 0.0 + 4 * 0.2)
        self.assertEqual(got[2][4], 0.0 + 3 * 0.1 + 1 * 0.1 + 1 * 150.3)  # "Lightning Bolt" < "Lightning bolt"
        self.assertEqual((got[2][6], got[4][6]), (1, 2))  # Volcanic Island has no USD cheapest price

    def test_card_counts(self):
        got = {(r[0], r[1], r[2], r[3]): r[4:] for r in self.rows(
            "SELECT aid, month, board, ckey, oracle_id, name, lists, nrows, copies FROM agg_cards")}
        self.assertEqual(got[(7, "2026-04", "main", "bolt")], ("bolt", "Lightning Bolt", 1, 2, 4))  # one list, two rows
        self.assertEqual(got[(7, "2026-03", "side", "raw:Pyroblast")], (None, "Pyroblast", 1, 1, 3))
        self.assertEqual(got[(None, "2026-04", "main", "raw:Mox")], (None, "Mox", 1, 1, 1))
        self.assertEqual(len(got), 7)
        any_board = {(r[0], r[1], r[2]): r[3] for r in self.rows(
            "SELECT aid, month, oracle_id, SUM(lists) FROM agg_card_lists WHERE oracle_id IS NOT NULL GROUP BY 1, 2, 3")}
        self.assertEqual(any_board, {(7, "2026-03", "bolt"): 1, (7, "2026-03", "sea"): 1, (7, "2026-04", "bolt"): 1,
                                     (7, "2026-04", "sea"): 1, (None, "2026-04", "sea"): 1})

    SNAP = {
        "agg_field": "SELECT month, aid, decks, lists FROM agg_field ORDER BY 1, 2 NULLS FIRST, 3, 4",
        "agg_events": "SELECT id, decks, lists, tcdecks, t8_decks, t8_lists, t8_tcdecks FROM agg_events ORDER BY id",
        "agg_cards": "SELECT aid, month, board, ckey, lists, nrows, copies FROM agg_cards ORDER BY 1, 2, 3, 4",
        "agg_card_lists": "SELECT aid, month, oracle_id, raw_name, lists, main, main_rows, main_copies FROM agg_card_lists "
                          "ORDER BY 1, 2, 3, 4",
        "agg_card_month": "SELECT month, oracle_id, lists, main FROM agg_card_month ORDER BY 1, 2",
    }

    def test_a_deck_with_two_links_counts_once_and_summarize_is_idempotent(self):
        # Deck 1 (tcdecks) linked to two MTGTop8 decks with lists: 11 and a new 12. The field keeps one link (the
        # lowest id, field_values_sql), and every summary counts deck 1 once, with deck 11's list.
        snap = {t: self.rows(q) for t, q in self.SNAP.items()}
        self.con.execute("INSERT INTO decks (id, source, event_id, archetype_id, rank_high, has_list) VALUES (12, 'mtgtop8', 1, 7, 1, 1)")
        self.con.execute("INSERT INTO deck_links VALUES (1, 12)")
        self.con.execute("INSERT INTO deck_cards VALUES (12, 'main', 'Lightning Bolt', 4, 'bolt')")
        with mock.patch("builtins.print"):
            metasql.summarize(self.con, metasql.SCHEMA)
        self.assertEqual(self.rows("SELECT lid FROM decks WHERE id = 1"), [(11,)])
        self.assertEqual({t: self.rows(q) for t, q in self.SNAP.items()}, snap)

    def test_card_lists_per_filter_value(self):
        got = {r[:6]: r[6:] for r in self.rows(
            "SELECT aid, month, platform, top8, oracle_id, raw_name, lists, main, side, main_rows, main_copies, side_copies "
            "FROM agg_card_lists")}
        self.assertEqual(got, {
            # Deck 1 (an MTGO league's 5-0 list: no top-8 finish for the Top 8 filter) with deck 11's list.
            (7, "2026-03", "mtgo", 0, "bolt", None): (1, 1, 0, 1, 4, 0),
            (7, "2026-03", "mtgo", 0, "sea", None): (1, 1, 0, 1, 2, 0),
            (7, "2026-03", "mtgo", 0, None, "Pyroblast"): (1, 0, 1, 0, 0, 3),
            # Deck 2, 9th: Bolt under two spellings, one list and two card rows.
            (7, "2026-04", "paper", 0, "bolt", None): (1, 1, 0, 2, 4, 0),
            (7, "2026-04", "paper", 0, "sea", None): (1, 0, 1, 0, 0, 1),
            # Deck 4, 2nd at a webcam event (paper).
            (None, "2026-04", "paper", 1, "sea", None): (1, 1, 0, 1, 1, 0),
            (None, "2026-04", "paper", 1, None, "Mox"): (1, 1, 0, 1, 1, 0),
        })
        self.assertEqual(sorted(self.rows("SELECT month, platform, top8, oracle_id, name, lists, main FROM agg_card_month"), key=str), sorted([
            ("2026-03", "mtgo", 0, "bolt", "Lightning Bolt", 1, 1), ("2026-03", "mtgo", 0, "sea", "Volcanic Island", 1, 1),
            ("2026-04", "paper", 0, "bolt", "Lightning Bolt", 1, 1), ("2026-04", "paper", 0, "sea", "Volcanic Island", 1, 0),
            ("2026-04", "paper", 1, "sea", "Volcanic Island", 1, 1)], key=str))

    def test_card_keys(self):
        # Every card and every key the lists play, numbered in key order (bytes), with the card pages' slugs.
        got = self.rows("SELECT n, key, oracle_id, name, slug, basic, land FROM card_keys ORDER BY n")
        self.assertEqual(got, [(1, "bolt", "bolt", "Lightning Bolt", "lightning-bolt", 0, 0),
                               (2, "raw:Mox", None, "Mox", None, 0, 0),
                               (3, "raw:Pyroblast", None, "Pyroblast", None, 0, 0),
                               (4, "sea", "sea", "Volcanic Island", "volcanic-island", 0, 1)])

    def test_agg_decks_and_agg_deck_cards(self):
        got = self.rows("SELECT id, event_id, aid, lid, month, date, platform, players, rank_high, league, t8, country, ruleset, "
                        "wins, losses, draws, records, colors FROM agg_decks ORDER BY id")
        self.assertEqual(got, [
            # Deck 1 with deck 11's list, an MTGO league's 5-0 list (no top 8 for the Top 8 filter).
            (1, 1, 7, 11, "2026-03", "2026-03-30", "mtgo", 40, 1, 1, 0, None, None, None, None, None, 0, "R"),
            # Deck 2: Bolt under two spellings.
            (2, 2, 7, 2, "2026-04", "2026-04-02", "paper", None, 9, 0, 0, "Italy", None, None, None, None, 0, "R"),
            # Deck 3: no list.
            (3, 3, 8, None, "2026-04", "2026-04-05", "paper", 16, None, 0, 0, "Spain", "xpoint", None, None, None, 0, None),
            # Deck 4: a land and an unmatched card -> no colour to tell.
            (4, 3, None, 4, "2026-04", "2026-04-05", "paper", 16, 2, 0, 1, "Spain", "xpoint", None, None, None, 0, None),
        ])
        self.assertEqual(self.counts["agg_decks"], 4)
        # Normalized agg_deck_cards replaces the Postgres int4[] columns.
        cards = self.rows("SELECT lid, n, main_qty, side_qty FROM agg_deck_cards ORDER BY lid, n")
        self.assertEqual(cards, [
            (2, 1, 4, 0),  # Lightning Bolt (3 + 1 merged)
            (2, 4, 0, 1),  # Volcanic Island (side)
            (4, 2, 1, 0),  # raw:Mox
            (4, 4, 1, 0),  # Volcanic Island
            (11, 1, 4, 0),  # Lightning Bolt
            (11, 3, 0, 3),  # raw:Pyroblast (side)
            (11, 4, 2, 0),  # Volcanic Island
        ])
        self.assertEqual(self.counts["agg_deck_cards"], 7)

    def test_copies_are_not_capped(self):
        self.con.execute("UPDATE deck_cards SET qty = 40000 WHERE deck_id = 2 AND raw_name = 'Lightning Bolt'")
        with mock.patch("builtins.print"):
            metasql.summarize(self.con, metasql.SCHEMA)
        self.assertEqual(self.rows("SELECT main_qty FROM agg_deck_cards WHERE lid = 2 AND n = 1"), [(40001,)])

    def test_windows(self):
        self.assertEqual(self.rows("SELECT from_m, to_m FROM win_ranges ORDER BY 1, 2"),
                         [(a, b) for a, b in metasql.window_ranges("2026-03", "2026-04")])
        self.assertTrue(self.rows("SELECT 1 FROM win_arch"))
        self.assertTrue(self.rows("SELECT 1 FROM win_field"))
        self.assertTrue(self.rows("SELECT 1 FROM win_cards"))

    def test_tournaments(self):
        self.assertEqual(self.rows("SELECT id, date, month, players, platform, country, ruleset, decks, lists, winner_id, winner_lid "
                                   "FROM agg_tournaments ORDER BY id"), [
            (1, "2026-03-30", "2026-03", 40, "mtgo", None, None, 1, 1, 1, 11),
            (2, "2026-04-02", "2026-04", None, None, "Italy", None, 1, 1, None, None),
            (3, "2026-04-05", "2026-04", 16, "webcam", "Spain", "xpoint", 2, 1, None, None),
        ])

    def test_typical_lists(self):
        self.assertEqual(self.rows("SELECT from_m, to_m FROM typical_ranges ORDER BY 1, 2"),
                         [("2026-03", "2026-03"), ("2026-03", "2026-04")])
        self.assertEqual(self.rows("SELECT from_m, to_m, aid, lid FROM agg_typical ORDER BY 1, 2, 3"),
                         [("2026-03", "2026-03", 7, 11), ("2026-03", "2026-04", 7, 11)])

    def test_a_malformed_date_bounds_no_window(self):
        for i, date in enumerate(("TBA", "2026-1-05", "", "2026-13-02", "2027-99-99"), start=100):
            self.con.execute("INSERT INTO events (id, date, source, source_id) VALUES (?, ?, 'tcdecks', ?)", (i, date, f"x{i}"))
        self.assertEqual(metasql.window_bounds(self.con), ("2026-03", "2026-04"))
        self.assertEqual(metasql.window_ranges("TBA", "2026-04"), [])
        self.assertEqual(metasql.window_ranges("2026-03", "2026-1-"), [])
        self.assertEqual(metasql.window_ranges("", ""), [])
        self.assertEqual(metasql.typical_ranges("TBA", "2026-04", 3), [])
        self.assertEqual(metasql.typical_ranges("2026-01", "2026-04", 3, ["2026-02", "2026-1-", "", None, "2027-01", "2025-12"]),
                         [("2026-01", "2026-02"), ("2026-02", "2026-04")])

    def test_site_meta(self):
        row = self.rows("SELECT first_month, last_month, latest_date, newest, price_date_eur, countries, hosers_digest, points_since FROM site_meta")
        self.assertEqual(len(row), 1)
        first_m, last_m, latest, newest, eur_d, countries, hdigest, psince = row[0]
        self.assertEqual((first_m, last_m, latest, eur_d, hdigest, psince),
                         ("2026-03", "2026-04", "2026-04-05", None, metasql.hosers_digest(), None))
        self.assertEqual(json.loads(newest), [{"source": "mtgtop8", "date": "2026-04-02"}, {"source": "tcdecks", "date": "2026-04-05"}])
        self.assertEqual(json.loads(countries), [{"country": "Spain", "events": 2}, {"country": "Italy", "events": 1}])

    def test_events(self):
        got = self.rows("SELECT id, month, date, platform, players, country, ruleset, league, decks, lists, tcdecks, t8_decks, t8_lists, "
                        "t8_tcdecks FROM agg_events ORDER BY id")
        self.assertEqual(got, [
            (1, "2026-03", "2026-03-30", "mtgo", 40, None, None, 1, 1, 1, 1, 1, 1, 1),
            (2, "2026-04", "2026-04-02", "paper", None, "Italy", None, 0, 1, 1, 0, 0, 0, 0),
            (3, "2026-04", "2026-04-05", "paper", 16, "Spain", "xpoint", 0, 2, 1, 1, 1, 1, 0),
        ])


class AtomicBuildAndUpload(unittest.TestCase):
    def _write_store(self, path):
        con, _ = store()
        disk = sqlite3.connect(path)
        con.backup(disk)
        disk.close()
        con.close()

    def test_atomic_build_leaves_previous_db_intact_on_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "src.sqlite"
            out = Path(tmp) / "meta"
            self._write_store(src)

            with mock.patch("builtins.print"):
                metasql.sync(str(src), out)
            pm_path = out / "premodern.sqlite"
            os_path = out / "oldschool.sqlite"
            self.assertTrue(pm_path.exists())
            self.assertTrue(os_path.exists())
            orig_pm = pm_path.read_bytes()
            orig_os = os_path.read_bytes()

            # Verify PRAGMA settings on built serving DB.
            c = sqlite3.connect(pm_path)
            self.assertEqual(c.execute("PRAGMA page_size").fetchone()[0], 4096)
            self.assertEqual(c.execute("PRAGMA journal_mode").fetchone()[0], "delete")
            self.assertEqual(c.execute("PRAGMA quick_check").fetchone()[0], "ok")
            self.assertRegex(c.execute("SELECT synced_at FROM sync_info").fetchone()[0], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
            c.close()

            # Simulate a failure mid-build (during oldschool summarize): old DBs must remain untouched and no .tmp left.
            orig_summarize = metasql.summarize

            def boom(con, fmt=metasql.SCHEMA, *a, **kw):
                if fmt == metasql.OS_SCHEMA:
                    raise RuntimeError("boom during oldschool")
                return orig_summarize(con, fmt, *a, **kw)

            with mock.patch.object(metasql, "summarize", side_effect=boom), mock.patch("builtins.print"):
                with self.assertRaisesRegex(RuntimeError, "boom during oldschool"):
                    metasql.sync(str(src), out)

            self.assertEqual(pm_path.read_bytes(), orig_pm)
            self.assertEqual(os_path.read_bytes(), orig_os)
            self.assertEqual([p.name for p in out.iterdir() if ".tmp" in p.name], [])

    def test_upload_dir_order_sha256_and_pruning(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "src.sqlite"
            out = Path(tmp) / "meta"
            self._write_store(src)
            with mock.patch("builtins.print"):
                metasql.sync(str(src), out)

            pm_bytes = (out / "premodern.sqlite").read_bytes()
            os_bytes = (out / "oldschool.sqlite").read_bytes()
            expected_pm_sha = hashlib.sha256(pm_bytes).hexdigest()
            expected_os_sha = hashlib.sha256(os_bytes).hexdigest()

            calls = []
            uploaded_gz = {}
            s3 = mock.MagicMock()

            def fake_upload(filename, bucket, key, ExtraArgs=None):
                calls.append(("upload", bucket, key))
                uploaded_gz[key] = Path(filename).read_bytes()

            def fake_put_object(**kw):
                calls.append(("put_object", kw["Bucket"], kw["Key"]))
                uploaded_gz[kw["Key"]] = kw["Body"]

            s3.upload_file.side_effect = fake_upload
            s3.put_object.side_effect = fake_put_object
            # Existing old builds on S3 + the newly uploaded version -> keep=2 should prune oldest 2 versions.
            con = sqlite3.connect(out / "premodern.sqlite")
            synced_at = con.execute("SELECT synced_at FROM sync_info").fetchone()[0]
            con.close()
            slug = synced_at.replace("-", "").replace(":", "")
            s3.list_objects_v2.return_value = {
                "IsTruncated": False,
                "Contents": [
                    {"Key": "builds/20260101T000000Z/premodern.sqlite.gz"},
                    {"Key": "builds/20260101T000000Z/oldschool.sqlite.gz"},
                    {"Key": "builds/20260102T000000Z/premodern.sqlite.gz"},
                    {"Key": "builds/20260103T000000Z/premodern.sqlite.gz"},
                    {"Key": f"builds/{slug}/premodern.sqlite.gz"},
                    {"Key": f"builds/{slug}/oldschool.sqlite.gz"},
                ],
            }

            with mock.patch.dict(os.environ, {"BUCKET_NAME": "ofm-meta"}), mock.patch("builtins.print"):
                manifest = metasql.upload_dir(out, keep=2, client=s3)

            # Verify upload order: builds/* uploaded BEFORE latest.json!
            self.assertEqual([c[0] for c in calls], ["upload", "upload", "put_object"])
            self.assertEqual(calls[0][2], f"builds/{slug}/premodern.sqlite.gz")
            self.assertEqual(calls[1][2], f"builds/{slug}/oldschool.sqlite.gz")
            self.assertEqual(calls[2][2], "latest.json")

            # Verify gzipped uploads decompress to exact original DB bytes.
            self.assertEqual(gzip.decompress(uploaded_gz[calls[0][2]]), pm_bytes)
            self.assertEqual(gzip.decompress(uploaded_gz[calls[1][2]]), os_bytes)

            # Verify manifest JSON matches exact schema and hashes.
            parsed = json.loads(uploaded_gz["latest.json"].decode("utf-8"))
            self.assertEqual(parsed, manifest)
            self.assertEqual(parsed["version"], synced_at)
            self.assertEqual(parsed["synced_at"], synced_at)
            self.assertEqual(parsed["files"]["premodern"], {
                "key": f"builds/{slug}/premodern.sqlite.gz",
                "sha256": expected_pm_sha,
                "bytes": len(pm_bytes),
            })
            self.assertEqual(parsed["files"]["oldschool"], {
                "key": f"builds/{slug}/oldschool.sqlite.gz",
                "sha256": expected_os_sha,
                "bytes": len(os_bytes),
            })

            # Verify pruning deleted only the oldest 2 versions (20260101 and 20260102), keeping 20260103 and current slug.
            s3.delete_objects.assert_called_once()
            deleted_keys = {o["Key"] for o in s3.delete_objects.call_args.kwargs["Delete"]["Objects"]}
            self.assertEqual(deleted_keys, {
                "builds/20260101T000000Z/premodern.sqlite.gz",
                "builds/20260101T000000Z/oldschool.sqlite.gz",
                "builds/20260102T000000Z/premodern.sqlite.gz",
            })

            # Transient prune failure after latest.json upload logs a warning and still returns the manifest.
            s3.list_objects_v2.side_effect = RuntimeError("transient S3 error")
            with mock.patch.dict(os.environ, {"BUCKET_NAME": "ofm-meta"}), mock.patch("builtins.print") as printed:
                manifest2 = metasql.upload_dir(out, keep=2, client=s3)
            self.assertEqual(manifest2["version"], synced_at)
            logged = " ".join(str(c.args[0]) for c in printed.call_args_list)
            self.assertIn("warning: failed to prune old builds", logged)

    def test_redact_players_and_slim_serving_databases(self):
        with tempfile.TemporaryDirectory() as tmp:
            import hashlib
            src = Path(tmp) / "src.sqlite"
            out = Path(tmp) / "meta"
            redactions = Path(tmp) / "redactions.csv"
            alice_sha = hashlib.sha256(b"alice").hexdigest()
            bob_sha = hashlib.sha256(b"bob").hexdigest()
            redactions.write_text(
                "# Player redactions\n"
                "player_sha256,replacement\n"
                f"{alice_sha},\n"
                f"{bob_sha},Robert\n",
                encoding="utf-8",
            )
            self._write_store(src)
            # Seed test players and an event with NULL kind, plus extra unreferenced cm_prices/tcg_prices/printings.
            con = sqlite3.connect(src)
            con.execute("UPDATE decks SET player = '  Alice ' WHERE id = (SELECT MIN(id) FROM decks)")
            con.execute("UPDATE decks SET player = 'Bob' WHERE id = (SELECT MAX(id) FROM decks)")
            con.execute("UPDATE events SET kind = NULL")
            con.execute("INSERT OR IGNORE INTO printings (scryfall_id, oracle_id, set_code, set_name) VALUES ('sf-unused', 'o1', 'lea', 'Unused')")
            con.execute("INSERT OR IGNORE INTO cm_prices (date, id_product, low, trend, avg, avg1, avg7, avg30) VALUES ('2026-06-01', 999999, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0)")
            con.execute("INSERT OR IGNORE INTO tcg_prices (date, scryfall_id, usd) VALUES ('2026-06-01', 'sf-unused', 1.0)")
            con.commit()
            con.close()

            with mock.patch.object(metasql, "REDACTIONS_PATH", redactions), mock.patch("builtins.print"):
                metasql.sync(str(src), out)

            for fname in ("premodern.sqlite", "oldschool.sqlite"):
                c = sqlite3.connect(out / fname)
                self.addCleanup(c.close)
                self.assertEqual(c.execute("SELECT COUNT(*) FROM events WHERE kind IS NULL").fetchone()[0], 0, fname)
                self.assertEqual(c.execute("SELECT COUNT(*) FROM printings WHERE scryfall_id = 'sf-unused'").fetchone()[0], 0, fname)
                self.assertEqual(c.execute("SELECT COUNT(*) FROM cm_prices WHERE id_product = 999999").fetchone()[0], 0, fname)
                self.assertEqual(c.execute("SELECT COUNT(*) FROM tcg_prices WHERE scryfall_id = 'sf-unused'").fetchone()[0], 0, fname)
                self.assertFalse(c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='deck_links'").fetchone(), fname)
            pm = sqlite3.connect(out / "premodern.sqlite")
            self.addCleanup(pm.close)
            players = {r[0] for r in pm.execute("SELECT player FROM decks")}
            self.assertNotIn("  Alice ", players)
            self.assertNotIn("Bob", players)
            self.assertIn(None, players)
            self.assertIn("Robert", players)


if __name__ == "__main__":
    unittest.main()
