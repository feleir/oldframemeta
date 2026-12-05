"""Tests for scraper/public_export.py: sanitized SQLite + CSV export, TopDeck gate, and S3 / GitHub uploaders."""
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path
import sqlite3
import tarfile
import tempfile
import unittest
import urllib.error

from scraper import public_export


def _make_serving_db(path: Path, format_name="premodern"):
    con = sqlite3.connect(str(path))
    con.executescript(
        """
        CREATE TABLE sync_info (id INTEGER PRIMARY KEY, synced_at TEXT);
        INSERT INTO sync_info VALUES (1, '2026-12-05T07:40:16Z');

        CREATE TABLE archetypes (id INTEGER PRIMARY KEY, name TEXT NOT NULL, macro TEXT, summary TEXT);
        INSERT INTO archetypes VALUES (1, 'Burn', 'Aggro', 'Direct damage'), (2, 'Stiflenought', 'Combo', 'Dreadnought');

        CREATE TABLE bans (card TEXT NOT NULL, oracle_id TEXT, change TEXT, date TEXT, source TEXT);
        INSERT INTO bans VALUES ('Demonic Consultation', 'oid-dc', 'banned', '2020-01-01', 'premodernmagic');

        CREATE TABLE cards (
            oracle_id TEXT PRIMARY KEY, name TEXT NOT NULL, mana_cost TEXT, cmc REAL,
            type_line TEXT, colors TEXT, premodern TEXT, oldschool TEXT,
            image_small TEXT, image_normal TEXT, scryfall_uri TEXT, original_id TEXT, reserved INTEGER, artist TEXT
        );
        INSERT INTO cards VALUES
            ('oid-bolt', 'Lightning Bolt', '{R}', 1.0, 'Instant', 'R', 'legal', 'legal',
             'https://cards.scryfall.io/small/bolt.jpg', 'https://cards.scryfall.io/normal/bolt.jpg',
             'https://scryfall.com/card/lea/161', 'sid-1', 0, 'Christopher Rush');

        CREATE TABLE card_prices (oracle_id TEXT PRIMARY KEY, cheapest_price REAL);
        INSERT INTO card_prices VALUES ('oid-bolt', 1.25);
        CREATE TABLE cm_prices (id_product INTEGER, date TEXT, low REAL, trend REAL, avg30 REAL);
        INSERT INTO cm_prices VALUES (1, '2026-12-05', 1.0, 1.25, 1.2);
        CREATE TABLE tcg_prices (scryfall_id TEXT, date TEXT, usd REAL);
        INSERT INTO tcg_prices VALUES ('sid-1', '2026-12-05', 1.5);
        CREATE TABLE printings (scryfall_id TEXT PRIMARY KEY, set_name TEXT);
        INSERT INTO printings VALUES ('sid-1', 'Alpha');
        CREATE TABLE agg_deck_cards (lid INTEGER, n INTEGER, main_qty INTEGER, side_qty INTEGER);
        INSERT INTO agg_deck_cards VALUES (101, 1, 4, 0);

        CREATE TABLE events (
            id INTEGER PRIMARY KEY, source TEXT, source_id TEXT, name TEXT, date TEXT,
            players INTEGER, platform TEXT, url TEXT, same_as INTEGER, country TEXT,
            kind TEXT, duplicate_of INTEGER, replaced_by INTEGER, all_records INTEGER, ruleset TEXT
        );
        INSERT INTO events VALUES
            (10, 'tcdecks', 'tc-10', 'Euro Open', '2026-11-20', 64, 'paper', 'https://www.tcdecks.net/deck.php?id=10',
             NULL, 'Spain', 'open', NULL, NULL, 0, NULL),
            (11, 'mtgo', 'mtgo-11', 'Premodern Challenge', '2026-11-22', 80, 'mtgo', 'https://www.mtgo.com/decklist/11',
             NULL, NULL, 'challenge', NULL, NULL, 1, NULL),
            (12, 'topdeck', 'td-12', 'TopDeck Major', '2026-11-25', 100, 'paper', 'https://topdeck.gg/event/td-12',
             NULL, 'United States', 'open', NULL, NULL, 1, NULL);

        CREATE TABLE decks (
            id INTEGER PRIMARY KEY, source TEXT, source_id TEXT, event_id INTEGER,
            player TEXT, archetype TEXT, rank_text TEXT, rank_low INTEGER, rank_high INTEGER,
            url TEXT, has_list INTEGER, archetype_id INTEGER, variant TEXT, archetype_method TEXT,
            wins INTEGER, losses INTEGER, draws INTEGER, in_field INTEGER, link_id INTEGER, lid INTEGER, unmatched_cards INTEGER
        );
        INSERT INTO decks VALUES
            (101, 'tcdecks', 'd-101', 10, 'Alice Realname', 'Sligh', '1', 1, 1, 'https://www.tcdecks.net/d/101', 1, 1, NULL, 'alias', 6, 1, 0, 1, NULL, 101, 0),
            (102, 'mtgo', 'd-102', 11, 'mtgo_handle', 'Dreadnought', '2', 2, 2, 'https://www.mtgo.com/d/102', 1, 2, NULL, 'alias', 5, 2, 0, 1, NULL, 102, 0),
            (103, 'topdeck', 'td-12/hash1', 12, 'Bob Topdeck', 'Burn', '1', 1, 1, 'https://topdeck.gg/d/103', 1, 1, NULL, 'alias', 7, 0, 0, 1, NULL, 103, 0);

        CREATE TABLE deck_cards (deck_id INTEGER, board TEXT, raw_name TEXT, qty INTEGER, oracle_id TEXT);
        INSERT INTO deck_cards VALUES
            (101, 'main', 'Lightning Bolt', 4, 'oid-bolt'),
            (102, 'main', 'Lightning Bolt', 4, 'oid-bolt'),
            (103, 'main', 'Lightning Bolt', 4, 'oid-bolt');

        CREATE TABLE matches (
            id INTEGER PRIMARY KEY, event_id INTEGER, round INTEGER, round_label TEXT,
            table_no INTEGER, deck_a INTEGER, deck_b INTEGER, winner INTEGER, top_cut INTEGER
        );
        INSERT INTO matches VALUES
            (1, 11, 1, 'Round 1', 1, 102, 102, 102, 0),
            (2, 12, 1, 'Round 1', 1, 103, 103, 103, 0);
        """
    )
    if format_name == "oldschool":
        con.executescript(
            """
            CREATE TABLE points (card TEXT NOT NULL, oracle_id TEXT, points INTEGER NOT NULL);
            INSERT INTO points VALUES ('Ancestral Recall', 'oid-ar', 7);
            CREATE TABLE card_totals (event_id INTEGER NOT NULL, raw_name TEXT NOT NULL, oracle_id TEXT, qty INTEGER, decks INTEGER);
            INSERT INTO card_totals VALUES (10, 'Lightning Bolt', 'oid-bolt', 40, 10), (12, 'Lightning Bolt', 'oid-bolt', 20, 5);
            """
        )
    con.commit()
    con.close()


class PublicExportTests(unittest.TestCase):
    def test_sanitizes_pii_prices_images_and_excludes_topdeck_by_default(self):
        with tempfile.TemporaryDirectory() as tmp:
            meta = Path(tmp) / "meta"
            out = Path(tmp) / "out"
            meta.mkdir()
            _make_serving_db(meta / "premodern.sqlite", "premodern")
            _make_serving_db(meta / "oldschool.sqlite", "oldschool")

            manifest = public_export.build_bundle(meta, out, include_topdeck=False)
            self.assertEqual(manifest["synced_at"], "2026-12-05T07:40:16Z")
            self.assertFalse(manifest["includes_topdeck"])
            self.assertIn("premodern", manifest["files"])
            self.assertIn("oldschool", manifest["files"])
            self.assertTrue((out / "manifest.json").exists())
            self.assertTrue((out / "DATA_LICENSE.md").exists())
            self.assertTrue((out / "SCHEMA.md").exists())

            # Inspect decompressed premodern.sqlite
            pm_gz = out / "premodern.sqlite.gz"
            pm_raw = gzip.decompress(pm_gz.read_bytes())
            self.assertEqual(hashlib.sha256(pm_raw).hexdigest(), manifest["files"]["premodern"]["sqlite_gz"]["sha256"])
            self.assertEqual(len(pm_raw), manifest["files"]["premodern"]["sqlite_gz"]["bytes"])

            db_path = Path(tmp) / "check.sqlite"
            db_path.write_bytes(pm_raw)
            con = sqlite3.connect(str(db_path))
            try:
                tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                for forbidden in public_export.FORBIDDEN_TABLES | {"agg_deck_cards"}:
                    self.assertNotIn(forbidden, tables)

                deck_cols = [r[1] for r in con.execute("PRAGMA table_info(decks)")]
                self.assertNotIn("player", deck_cols)
                self.assertNotIn("source_id", deck_cols)

                card_cols = [r[1] for r in con.execute("PRAGMA table_info(cards)")]
                self.assertNotIn("image_small", card_cols)
                self.assertNotIn("image_normal", card_cols)

                # TopDeck event/deck/deck_card/match excluded by default
                sources = {r[0] for r in con.execute("SELECT source FROM events")}
                self.assertEqual(sources, {"tcdecks", "mtgo"})
                self.assertEqual(con.execute("SELECT COUNT(*) FROM decks").fetchone()[0], 2)
                self.assertEqual(con.execute("SELECT COUNT(*) FROM deck_cards").fetchone()[0], 2)
                self.assertEqual(con.execute("SELECT COUNT(*) FROM matches").fetchone()[0], 1)

                # field_decks view works cleanly
                view_rows = con.execute("SELECT archetype_name, event_name FROM field_decks ORDER BY id").fetchall()
                self.assertEqual(view_rows, [("Burn", "Euro Open"), ("Stiflenought", "Premodern Challenge")])
            finally:
                con.close()

            # Inspect CSV archive contents
            with tarfile.open(out / "premodern-csv.tar.gz", "r:gz") as tar:
                names = set(tar.getnames())
                self.assertTrue({"events.csv", "decks.csv", "deck_cards.csv", "archetypes.csv", "cards.csv", "DATA_LICENSE.md", "SCHEMA.md"}.issubset(names))
                decks_csv = tar.extractfile("decks.csv").read().decode("utf-8")
                rows = list(csv.reader(io.StringIO(decks_csv)))
                self.assertNotIn("player", rows[0])
                self.assertNotIn("Alice Realname", decks_csv)
                self.assertNotIn("Bob Topdeck", decks_csv)
                self.assertEqual(len(rows), 3)  # header + 2 decks

            # Inspect oldschool optional tables (points + filtered card_totals)
            os_raw = gzip.decompress((out / "oldschool.sqlite.gz").read_bytes())
            os_db = Path(tmp) / "os.sqlite"
            os_db.write_bytes(os_raw)
            os_con = sqlite3.connect(str(os_db))
            try:
                self.assertEqual(os_con.execute("SELECT COUNT(*) FROM points").fetchone()[0], 1)
                self.assertEqual(os_con.execute("SELECT COUNT(*) FROM card_totals").fetchone()[0], 1)  # TopDeck event 12 excluded
            finally:
                os_con.close()

    def test_include_topdeck_flag_includes_topdeck_rows_still_without_player_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            meta = Path(tmp) / "meta"
            out = Path(tmp) / "out"
            meta.mkdir()
            _make_serving_db(meta / "premodern.sqlite", "premodern")

            manifest = public_export.build_bundle(meta, out, include_topdeck=True)
            self.assertTrue(manifest["includes_topdeck"])
            self.assertEqual(manifest["files"]["premodern"]["rows"]["events"], 3)
            self.assertEqual(manifest["files"]["premodern"]["rows"]["decks"], 3)
            self.assertEqual(manifest["files"]["premodern"]["rows"]["matches"], 2)
            self.assertIn("Data provided by TopDeck.gg", (out / "DATA_LICENSE.md").read_text())

    def test_upload_s3_uploads_versioned_files_latest_and_prunes(self):
        class FakeS3:
            def __init__(self):
                self.uploads = []
                self.puts = []
                self.deleted = []

            def upload_file(self, filename, bucket, key, ExtraArgs=None):
                self.uploads.append((bucket, key, ExtraArgs))

            def put_object(self, Bucket, Key, Body, **kwargs):
                self.puts.append((Bucket, Key, json.loads(Body.decode("utf-8")), kwargs))

            def list_objects_v2(self, Bucket, Prefix="", ContinuationToken=None):
                return {
                    "IsTruncated": False,
                    "Contents": [
                        {"Key": "public/20261205T074016Z/premodern.sqlite.gz"},
                        {"Key": "public/20261202T074016Z/premodern.sqlite.gz"},
                        {"Key": "public/20261129T074016Z/premodern.sqlite.gz"},
                        {"Key": "public/20261126T074016Z/premodern.sqlite.gz"},
                        {"Key": "public/latest.json"},
                    ],
                }

            def delete_objects(self, Bucket, Delete):
                self.deleted.extend(o["Key"] for o in Delete["Objects"])

        with tempfile.TemporaryDirectory() as tmp:
            meta = Path(tmp) / "meta"
            out = Path(tmp) / "out"
            meta.mkdir()
            _make_serving_db(meta / "premodern.sqlite", "premodern")
            manifest = public_export.build_bundle(meta, out)
            fake = FakeS3()
            uploaded = public_export.upload_s3(out, manifest, bucket="ofm-public", prefix="public", keep=3, client=fake)
            self.assertIn("public/20261205T074016Z/premodern.sqlite.gz", uploaded)
            self.assertEqual(uploaded[-1], "public/latest.json")
            self.assertEqual(fake.deleted, ["public/20261126T074016Z/premodern.sqlite.gz"])
            latest_body = fake.puts[0][2]
            self.assertEqual(latest_body["files"]["premodern"]["sqlite_gz"]["key"], "public/20261205T074016Z/premodern.sqlite.gz")

    def test_upload_github_release_creates_or_replaces_assets(self):
        calls = []

        class FakeResp:
            def __init__(self, status, data):
                self.status = status
                self._raw = json.dumps(data).encode("utf-8") if data is not None else b""

            def read(self):
                return self._raw

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=120):
            calls.append((req.get_method(), req.full_url))
            if req.get_method() == "GET" and "/releases/tags/" in req.full_url:
                return FakeResp(200, {
                    "id": 99,
                    "upload_url": "https://uploads.github.com/repos/feleir/oldframemeta/releases/99/assets{?name,label}",
                    "assets": [{"id": 501, "name": "manifest.json"}],
                })
            if req.get_method() == "PATCH":
                return FakeResp(200, {
                    "id": 99,
                    "upload_url": "https://uploads.github.com/repos/feleir/oldframemeta/releases/99/assets{?name,label}",
                    "assets": [{"id": 501, "name": "manifest.json"}],
                })
            if req.get_method() == "DELETE":
                return FakeResp(204, None)
            return FakeResp(201, {"id": 600})

        with tempfile.TemporaryDirectory() as tmp:
            meta = Path(tmp) / "meta"
            out = Path(tmp) / "out"
            meta.mkdir()
            _make_serving_db(meta / "premodern.sqlite", "premodern")
            manifest = public_export.build_bundle(meta, out)
            assets = public_export.upload_github_release(
                out, manifest, repo="feleir/oldframemeta", token="tok", tag="data-latest", urlopen=fake_urlopen
            )
            self.assertEqual(set(assets), {"manifest.json", "DATA_LICENSE.md", "SCHEMA.md", "premodern.sqlite.gz", "premodern-csv.tar.gz"})
            # Existing manifest.json asset deleted before re-upload
            self.assertIn(("DELETE", "https://api.github.com/repos/feleir/oldframemeta/releases/assets/501"), calls)
            self.assertTrue(any(m == "POST" and "name=premodern.sqlite.gz" in u for m, u in calls))


if __name__ == "__main__":
    unittest.main()
