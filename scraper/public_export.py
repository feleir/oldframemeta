"""Build and publish sanitized public datasets from the serving SQLite databases.

Reads `premodern.sqlite` (and `oldschool.sqlite` when present) produced by `scraper/metasql.py`,
strips PII (`decks.player`, `decks.source_id`), omits third-party raw price feeds and card image
URLs (`cm_prices`, `tcg_prices`, `card_prices`, `printings`, `cards.image_*`), drops internal
site-cache tables (`win_*`, `agg_deck_cards`, `card_keys`, ...), and excludes raw `source='topdeck'`
rows by default (`--include-topdeck` / `PUBLIC_INCLUDE_TOPDECK=1` opts in once approved).

Outputs per format:
  - `<fmt>.sqlite.gz`: clean relational SQLite DB + `field_decks` view + `dataset_info` table
  - `<fmt>-csv.tar.gz`: UTF-8 CSV archive of the core tables + `DATA_LICENSE.md` + `SCHEMA.md`
Plus top-level `manifest.json`, `DATA_LICENSE.md`, and `SCHEMA.md`.

Publishing backends (invoked with `--upload`, or automatically from `scripts/refresh.sh` on `decks`
runs when configured):
  - Public Tigris / S3 bucket (`PUBLIC_BUCKET_NAME`, optional `PUBLIC_S3_PREFIX`, `PUBLIC_S3_ACL`)
  - GitHub Releases rolling tag (`PUBLIC_GITHUB_REPO` + `GITHUB_TOKEN`, default tag `data-latest`)

Uses Python stdlib only (optional `boto3` imported inside `upload_s3`), so local builds and tests
work without third-party packages.
"""
from datetime import datetime, timezone
import csv
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import tarfile
import tempfile
import urllib.error
import urllib.parse
import urllib.request

FORMATS = ("premodern", "oldschool")

PUBLIC_TABLES = (
    "archetypes",
    "bans",
    "cards",
    "events",
    "decks",
    "deck_cards",
    "matches",
    "points",
    "card_totals",
)

# Forbidden tables / columns that must never appear in a public export.
FORBIDDEN_TABLES = frozenset({"cm_prices", "tcg_prices", "card_prices", "printings"})

CSV_TABLES = ("archetypes", "bans", "cards", "events", "decks", "deck_cards", "matches", "points", "card_totals")

FIELD_DECKS_VIEW_SQL = """
CREATE VIEW field_decks AS
SELECT
    d.id,
    d.source,
    d.event_id,
    e.name AS event_name,
    e.date,
    e.platform,
    e.players,
    e.country,
    e.kind,
    e.ruleset,
    d.archetype_id,
    a.name AS archetype_name,
    a.macro,
    d.archetype AS raw_archetype,
    d.variant,
    d.rank_text,
    d.rank_low,
    d.rank_high,
    d.has_list,
    d.wins,
    d.losses,
    d.draws,
    d.lid,
    d.url
FROM decks d
JOIN events e ON e.id = d.event_id
LEFT JOIN archetypes a ON a.id = d.archetype_id
WHERE d.in_field = 1
"""


def _table_exists(con, name):
    row = con.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)).fetchone()
    return row is not None


def _table_columns(con, name):
    return [r[1] for r in con.execute(f"PRAGMA table_info({name})")]


def _select_exprs(avail, specs):
    """Map `(col_name, col_type)` specs to SELECT expressions, using NULL for missing optional cols."""
    avail_set = set(avail)
    exprs = []
    for col, _ in specs:
        exprs.append(col if col in avail_set else f"NULL AS {col}")
    return ", ".join(exprs)


def _create_table_sql(name, specs, pk=None, without_rowid=False):
    parts = [f"{col} {typ}" for col, typ in specs]
    if pk:
        parts.append(f"PRIMARY KEY ({', '.join(pk)})")
    suffix = " WITHOUT ROWID" if without_rowid else ""
    return f"CREATE TABLE {name} ({', '.join(parts)}){suffix}"


def _read_synced_at(src):
    if _table_exists(src, "sync_info"):
        row = src.execute("SELECT synced_at FROM sync_info LIMIT 1").fetchone()
        if row and row[0]:
            return str(row[0])
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def data_license_markdown(includes_topdeck=False):
    topdeck_line = (
        "- **TopDeck.gg** (https://topdeck.gg): Data provided by TopDeck.gg. Non-commercial use only.\n"
        if includes_topdeck
        else "- **TopDeck.gg** (https://topdeck.gg): Raw TopDeck.gg tournament rows and pairings are excluded from this public export.\n"
    )
    return f"""# Old Frame Meta Public Dataset License & Attribution

This dataset is exported from **Old Frame Meta** (https://oldframemeta.com) for non-commercial
community research and metagame analysis.

## What is included and excluded
- **Included:** Tournament metadata, anonymized decklists, archetype classifications, format ban
  history, Old School X-points / card totals (where applicable), and minimal card metadata
  (`oracle_id`, name, mana cost, CMC, type line, colors, format legalities, Reserved List flag).
- **Excluded:** Player names (`decks.player` is omitted), raw price histories (`cm_prices`,
  `tcg_prices`, `card_prices`), card printings, card image URLs, and internal site-cache tables.

## Attribution & upstream sources
Please credit Old Frame Meta and the underlying tournament/card sources when using this data:
- **tcdecks.net** (https://www.tcdecks.net) — paper Premodern and Old School tournament results and lists
- **MTGTop8** (https://www.mtgtop8.com) — paper and online tournament results and lists
- **Magic Online / Daybreak Games** (https://www.mtgo.com) — MTGO Challenge standings, lists, and pairings
- **Scryfall** (https://scryfall.com) — card metadata and Oracle IDs
{topdeck_line}
## Licensing & Fan Content Policy
- Original Old Frame Meta taxonomy classifications (`archetypes`, `decks.archetype_id`, `decks.in_field`)
  are shared under **CC BY-NC-SA 4.0** (https://creativecommons.org/licenses/by-nc-sa/4.0/).
- Old Frame Meta is unofficial Fan Content permitted under the **Wizards of the Coast Fan Content Policy**
  (https://company.wizards.com/en/legal/fancontentpolicy). Not approved/endorsed by Wizards. Portions of
  the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
- Upstream tournament facts and card metadata remain subject to their respective sources' terms.
"""


def schema_markdown():
    return """# Old Frame Meta Public Dataset Schema

Each format (`premodern`, `oldschool`) is published as:
- `<fmt>.sqlite.gz` — standalone read-only SQLite 3 database
- `<fmt>-csv.tar.gz` — UTF-8 CSV files of the same tables

## Tables
- **`dataset_info`**: export metadata (`format`, `version`, `synced_at`, `exported_at`, `includes_topdeck`).
- **`archetypes`**: canonical archetype taxonomy (`id`, `name`, `macro`, `summary`).
- **`bans`**: format ban/unban history (`card`, `oracle_id`, `change`, `date`, `source`).
- **`cards`**: minimal Scryfall-backed card metadata keyed by `oracle_id` (`name`, `mana_cost`, `cmc`, `type_line`, `colors`, `premodern`, `oldschool`, `reserved`, `scryfall_uri`).
- **`events`**: tournaments (`id`, `source`, `name`, `date`, `players`, `platform`, `url`, `country`, `kind`, `ruleset`, `duplicate_of`, `replaced_by`, `same_as`, `all_records`).
- **`decks`**: anonymized tournament entries — **no player names** (`id`, `source`, `event_id`, `archetype`, `rank_text`, `rank_low`, `rank_high`, `url`, `has_list`, `archetype_id`, `variant`, `archetype_method`, `wins`, `losses`, `draws`, `in_field`, `lid`). Use `in_field = 1` for the deduplicated metagame field and `lid` when counting distinct decklists.
- **`deck_cards`**: cards in each decklist (`deck_id`, `board` = `'main'`|`'side'`, `raw_name`, `qty`, `oracle_id`).
- **`matches`**: round-by-round pairings where available (`id`, `event_id`, `round`, `round_label`, `table_no`, `deck_a`, `deck_b`, `winner`, `top_cut`).
- **`points`** *(Old School)*: X-point list values (`card`, `points`).
- **`card_totals`** *(Old School)*: event-level card copy counts (`event_id`, `board`, `card`, `copies`).
- **`field_decks`** *(SQL view)*: convenience join of `decks` (`in_field = 1`), `events`, and `archetypes`.

## Quick start

```bash
gunzip -k premodern.sqlite.gz
sqlite3 premodern.sqlite "SELECT archetype_name, COUNT(*) AS decks FROM field_decks GROUP BY 1 ORDER BY 2 DESC LIMIT 15;"
```

```python
import duckdb
con = duckdb.connect()
con.execute("ATTACH 'premodern.sqlite' AS pm (TYPE sqlite, READ_ONLY)")
print(con.execute("SELECT platform, COUNT(*) FROM pm.field_decks GROUP BY 1").fetchall())
```
"""


def export_format_db(src_path, dst_path, fmt, include_topdeck=False, exported_at=None):
    """Build a sanitized standalone SQLite DB at `dst_path` from serving DB `src_path`.

    Returns `(synced_at, row_counts_dict)`.
    """
    src_path = Path(src_path)
    dst_path = Path(dst_path)
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    exported_at = exported_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    src = sqlite3.connect(f"file:{src_path}?mode=ro", uri=True)
    tmp_path = dst_path.parent / f".{dst_path.name}.{os.getpid()}.tmp"
    if tmp_path.exists():
        tmp_path.unlink()

    dst = sqlite3.connect(str(tmp_path))
    row_counts = {}
    try:
        synced_at = _read_synced_at(src)
        dst.execute("PRAGMA journal_mode = OFF")
        dst.execute("PRAGMA synchronous = OFF")
        dst.execute("PRAGMA page_size = 4096")

        # 1. dataset_info
        dst.execute(
            "CREATE TABLE dataset_info ("
            "format TEXT PRIMARY KEY, version TEXT NOT NULL, synced_at TEXT NOT NULL, "
            "exported_at TEXT NOT NULL, includes_topdeck INTEGER NOT NULL, license TEXT NOT NULL)"
        )
        dst.execute(
            "INSERT INTO dataset_info VALUES (?, ?, ?, ?, ?, ?)",
            (fmt, synced_at, synced_at, exported_at, 1 if include_topdeck else 0, "CC-BY-NC-SA-4.0 (taxonomy); WotC Fan Content Policy"),
        )

        # 2. archetypes
        arch_specs = [("id", "INTEGER PRIMARY KEY"), ("name", "TEXT NOT NULL"), ("macro", "TEXT"), ("summary", "TEXT")]
        dst.execute(_create_table_sql("archetypes", arch_specs))
        if _table_exists(src, "archetypes"):
            exprs = _select_exprs(_table_columns(src, "archetypes"), arch_specs)
            rows = src.execute(f"SELECT {exprs} FROM archetypes ORDER BY id").fetchall()
            dst.executemany("INSERT INTO archetypes VALUES (?, ?, ?, ?)", rows)
            row_counts["archetypes"] = len(rows)
        else:
            row_counts["archetypes"] = 0

        # 3. bans
        ban_specs = [("card", "TEXT NOT NULL"), ("oracle_id", "TEXT"), ("change", "TEXT"), ("date", "TEXT"), ("source", "TEXT")]
        dst.execute(_create_table_sql("bans", ban_specs))
        if _table_exists(src, "bans"):
            exprs = _select_exprs(_table_columns(src, "bans"), ban_specs)
            rows = src.execute(f"SELECT {exprs} FROM bans").fetchall()
            dst.executemany("INSERT INTO bans VALUES (?, ?, ?, ?, ?)", rows)
            row_counts["bans"] = len(rows)
        else:
            row_counts["bans"] = 0

        # 4. cards (minimal metadata only; no images, no prices)
        card_specs = [
            ("oracle_id", "TEXT PRIMARY KEY"),
            ("name", "TEXT NOT NULL"),
            ("mana_cost", "TEXT"),
            ("cmc", "REAL"),
            ("type_line", "TEXT"),
            ("colors", "TEXT"),
            ("premodern", "TEXT"),
            ("oldschool", "TEXT"),
            ("reserved", "INTEGER"),
            ("scryfall_uri", "TEXT"),
        ]
        dst.execute(_create_table_sql("cards", card_specs))
        if _table_exists(src, "cards"):
            exprs = _select_exprs(_table_columns(src, "cards"), card_specs)
            rows = src.execute(f"SELECT {exprs} FROM cards ORDER BY name").fetchall()
            dst.executemany(f"INSERT INTO cards VALUES ({', '.join(['?'] * len(card_specs))})", rows)
            row_counts["cards"] = len(rows)
        else:
            row_counts["cards"] = 0

        # 5. events (filtered by TopDeck policy)
        event_specs = [
            ("id", "INTEGER PRIMARY KEY"),
            ("source", "TEXT"),
            ("name", "TEXT"),
            ("date", "TEXT"),
            ("players", "INTEGER"),
            ("platform", "TEXT"),
            ("url", "TEXT"),
            ("country", "TEXT"),
            ("kind", "TEXT"),
            ("ruleset", "TEXT"),
            ("duplicate_of", "INTEGER"),
            ("replaced_by", "INTEGER"),
            ("same_as", "INTEGER"),
            ("all_records", "INTEGER"),
        ]
        dst.execute(_create_table_sql("events", event_specs))
        included_event_ids = set()
        if _table_exists(src, "events"):
            avail = _table_columns(src, "events")
            exprs = _select_exprs(avail, event_specs)
            conds = []
            if not include_topdeck and "source" in avail:
                conds.append("COALESCE(source, '') != 'topdeck'")
            if "hidden" in avail:
                conds.append("COALESCE(hidden, 0) = 0")
            where = f"WHERE {' AND '.join(conds)}" if conds else ""
            rows = src.execute(f"SELECT {exprs} FROM events {where} ORDER BY id").fetchall()
            dst.executemany(f"INSERT INTO events VALUES ({', '.join(['?'] * len(event_specs))})", rows)
            included_event_ids = {r[0] for r in rows}
            row_counts["events"] = len(rows)
        else:
            row_counts["events"] = 0

        # 6. decks (anonymized: NO player, NO source_id; restricted to included events)
        deck_specs = [
            ("id", "INTEGER PRIMARY KEY"),
            ("source", "TEXT"),
            ("event_id", "INTEGER NOT NULL"),
            ("archetype", "TEXT"),
            ("rank_text", "TEXT"),
            ("rank_low", "INTEGER"),
            ("rank_high", "INTEGER"),
            ("url", "TEXT"),
            ("has_list", "INTEGER"),
            ("archetype_id", "INTEGER"),
            ("variant", "TEXT"),
            ("archetype_method", "TEXT"),
            ("wins", "INTEGER"),
            ("losses", "INTEGER"),
            ("draws", "INTEGER"),
            ("in_field", "INTEGER"),
            ("lid", "INTEGER"),
        ]
        dst.execute(_create_table_sql("decks", deck_specs))
        included_deck_ids = set()
        if _table_exists(src, "decks") and included_event_ids:
            avail = _table_columns(src, "decks")
            exprs = _select_exprs(avail, deck_specs)
            conds = []
            if not include_topdeck and "source" in avail:
                conds.append("COALESCE(source, '') != 'topdeck'")
            if "hidden" in avail:
                conds.append("COALESCE(hidden, 0) = 0")
            where = f"WHERE {' AND '.join(conds)}" if conds else ""
            cur = src.execute(f"SELECT {exprs} FROM decks {where} ORDER BY id")
            batch = []
            deck_count = 0
            placeholders = ", ".join(["?"] * len(deck_specs))
            for r in cur:
                if r[2] not in included_event_ids:
                    continue
                included_deck_ids.add(r[0])
                batch.append(r)
                if len(batch) >= 5000:
                    dst.executemany(f"INSERT INTO decks VALUES ({placeholders})", batch)
                    deck_count += len(batch)
                    batch.clear()
            if batch:
                dst.executemany(f"INSERT INTO decks VALUES ({placeholders})", batch)
                deck_count += len(batch)
            row_counts["decks"] = deck_count
        else:
            row_counts["decks"] = 0

        # 7. deck_cards (restricted to included decks)
        dc_specs = [
            ("deck_id", "INTEGER NOT NULL"),
            ("board", "TEXT NOT NULL"),
            ("raw_name", "TEXT NOT NULL"),
            ("qty", "INTEGER NOT NULL"),
            ("oracle_id", "TEXT"),
        ]
        dst.execute(_create_table_sql("deck_cards", dc_specs, pk=("deck_id", "board", "raw_name"), without_rowid=True))
        if _table_exists(src, "deck_cards") and included_deck_ids:
            exprs = _select_exprs(_table_columns(src, "deck_cards"), dc_specs)
            cur = src.execute(f"SELECT {exprs} FROM deck_cards")
            batch = []
            dc_count = 0
            for r in cur:
                if r[0] not in included_deck_ids:
                    continue
                batch.append(r)
                if len(batch) >= 10000:
                    dst.executemany("INSERT INTO deck_cards VALUES (?, ?, ?, ?, ?)", batch)
                    dc_count += len(batch)
                    batch.clear()
            if batch:
                dst.executemany("INSERT INTO deck_cards VALUES (?, ?, ?, ?, ?)", batch)
                dc_count += len(batch)
            row_counts["deck_cards"] = dc_count
        else:
            row_counts["deck_cards"] = 0

        # 8. matches (restricted to included events & decks)
        match_specs = [
            ("id", "INTEGER PRIMARY KEY"),
            ("event_id", "INTEGER NOT NULL"),
            ("round", "INTEGER"),
            ("round_label", "TEXT"),
            ("table_no", "INTEGER"),
            ("deck_a", "INTEGER"),
            ("deck_b", "INTEGER"),
            ("winner", "INTEGER"),
            ("top_cut", "INTEGER"),
        ]
        dst.execute(_create_table_sql("matches", match_specs))
        if _table_exists(src, "matches") and included_event_ids:
            exprs = _select_exprs(_table_columns(src, "matches"), match_specs)
            cur = src.execute(f"SELECT {exprs} FROM matches ORDER BY id")
            batch = []
            m_count = 0
            placeholders = ", ".join(["?"] * len(match_specs))
            for r in cur:
                if r[1] not in included_event_ids:
                    continue
                if (r[5] is not None and r[5] not in included_deck_ids) or (r[6] is not None and r[6] not in included_deck_ids):
                    continue
                batch.append(r)
                if len(batch) >= 5000:
                    dst.executemany(f"INSERT INTO matches VALUES ({placeholders})", batch)
                    m_count += len(batch)
                    batch.clear()
            if batch:
                dst.executemany(f"INSERT INTO matches VALUES ({placeholders})", batch)
                m_count += len(batch)
            row_counts["matches"] = m_count
        else:
            row_counts["matches"] = 0

        # 9. Old School optional tables: points, card_totals
        if _table_exists(src, "points"):
            pt_specs = [("card", "TEXT NOT NULL"), ("points", "INTEGER NOT NULL")]
            dst.execute(_create_table_sql("points", pt_specs))
            exprs = _select_exprs(_table_columns(src, "points"), pt_specs)
            rows = src.execute(f"SELECT {exprs} FROM points").fetchall()
            dst.executemany("INSERT INTO points VALUES (?, ?)", rows)
            row_counts["points"] = len(rows)

        if _table_exists(src, "card_totals"):
            ct_specs = [
                ("event_id", "INTEGER NOT NULL"),
                ("board", "TEXT NOT NULL"),
                ("card", "TEXT NOT NULL"),
                ("copies", "INTEGER NOT NULL"),
            ]
            dst.execute(_create_table_sql("card_totals", ct_specs))
            if included_event_ids:
                exprs = _select_exprs(_table_columns(src, "card_totals"), ct_specs)
                rows = [r for r in src.execute(f"SELECT {exprs} FROM card_totals") if r[0] in included_event_ids]
                dst.executemany("INSERT INTO card_totals VALUES (?, ?, ?, ?)", rows)
                row_counts["card_totals"] = len(rows)
            else:
                row_counts["card_totals"] = 0

        # Helpful query indexes + convenience view
        dst.executescript(
            """
            CREATE INDEX idx_events_date ON events (date);
            CREATE INDEX idx_decks_event ON decks (event_id);
            CREATE INDEX idx_decks_arch ON decks (archetype_id);
            CREATE INDEX idx_decks_in_field ON decks (in_field);
            CREATE INDEX idx_deck_cards_oracle ON deck_cards (oracle_id);
            CREATE INDEX idx_matches_event ON matches (event_id);
            """
            + FIELD_DECKS_VIEW_SQL
        )

        dst.commit()
        dst.execute("ANALYZE")
        dst.execute("VACUUM")
        chk = dst.execute("PRAGMA quick_check").fetchone()
        if not chk or chk[0] != "ok":
            raise RuntimeError(f"public_export: quick_check failed for {fmt}: {chk}")
        dst.close()
        dst = None
        os.replace(tmp_path, dst_path)
        return synced_at, row_counts
    finally:
        src.close()
        if dst is not None:
            dst.close()
        if tmp_path.exists():
            tmp_path.unlink()


def _gzip_and_hashes(src_path, gz_path):
    """Stream-compress `src_path` -> `gz_path`; return `(raw_sha256, raw_bytes, gz_sha256, gz_bytes)`."""
    raw_h = hashlib.sha256()
    raw_bytes = 0
    with open(src_path, "rb") as fin, gzip.open(gz_path, "wb", compresslevel=6) as fout:
        while True:
            chunk = fin.read(1 << 20)
            if not chunk:
                break
            raw_h.update(chunk)
            raw_bytes += len(chunk)
            fout.write(chunk)
    gz_h = hashlib.sha256()
    gz_bytes = 0
    with open(gz_path, "rb") as fgz:
        while True:
            chunk = fgz.read(1 << 20)
            if not chunk:
                break
            gz_h.update(chunk)
            gz_bytes += len(chunk)
    return raw_h.hexdigest(), raw_bytes, gz_h.hexdigest(), gz_bytes


def _sha256_file(path):
    h = hashlib.sha256()
    total = 0
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
            total += len(chunk)
    return h.hexdigest(), total


def write_csv_archive(db_path, tar_gz_path, license_md, schema_md):
    """Export core tables from sanitized SQLite `db_path` to a UTF-8 CSV `.tar.gz` archive."""
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        with tarfile.open(tar_gz_path, "w:gz", compresslevel=6) as tar:
            for name, content in (("DATA_LICENSE.md", license_md), ("SCHEMA.md", schema_md)):
                raw = content.encode("utf-8")
                info = tarfile.TarInfo(name=name)
                info.size = len(raw)
                tar.addfile(info, io.BytesIO(raw))
            for table in CSV_TABLES:
                if not _table_exists(con, table):
                    continue
                cols = _table_columns(con, table)
                with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="", suffix=".csv", delete=False) as tf:
                    csv_tmp = Path(tf.name)
                    writer = csv.writer(tf)
                    writer.writerow(cols)
                    cur = con.execute(f"SELECT {', '.join(cols)} FROM {table}")
                    while True:
                        batch = cur.fetchmany(5000)
                        if not batch:
                            break
                        writer.writerows(batch)
                try:
                    tar.add(str(csv_tmp), arcname=f"{table}.csv")
                finally:
                    csv_tmp.unlink(missing_ok=True)
    finally:
        con.close()


def build_bundle(meta_dir, out_dir, include_topdeck=False):
    """Build sanitized `.sqlite.gz`, `-csv.tar.gz`, `DATA_LICENSE.md`, `SCHEMA.md`, and `manifest.json`."""
    meta = Path(meta_dir)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    exported_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    license_md = data_license_markdown(includes_topdeck=include_topdeck)
    schema_md = schema_markdown()

    (out / "DATA_LICENSE.md").write_text(license_md, encoding="utf-8")
    (out / "SCHEMA.md").write_text(schema_md, encoding="utf-8")

    files = {}
    version = None
    with tempfile.TemporaryDirectory(prefix="public-export-") as tmp:
        for fmt in FORMATS:
            src_path = meta / f"{fmt}.sqlite"
            if not src_path.exists():
                continue
            raw_db = Path(tmp) / f"{fmt}.sqlite"
            synced_at, row_counts = export_format_db(
                src_path, raw_db, fmt, include_topdeck=include_topdeck, exported_at=exported_at
            )
            if version is None:
                version = synced_at

            sqlite_gz = out / f"{fmt}.sqlite.gz"
            raw_sha, raw_bytes, gz_sha, gz_bytes = _gzip_and_hashes(raw_db, sqlite_gz)

            csv_tar = out / f"{fmt}-csv.tar.gz"
            write_csv_archive(raw_db, csv_tar, license_md, schema_md)
            csv_sha, csv_bytes = _sha256_file(csv_tar)

            files[fmt] = {
                "sqlite_gz": {
                    "filename": sqlite_gz.name,
                    "sha256": raw_sha,
                    "bytes": raw_bytes,
                    "gz_sha256": gz_sha,
                    "gz_bytes": gz_bytes,
                },
                "csv_tar_gz": {
                    "filename": csv_tar.name,
                    "sha256": csv_sha,
                    "bytes": csv_bytes,
                },
                "rows": row_counts,
            }
            print(
                f"public-export: {fmt} -> {sqlite_gz.name} ({gz_bytes / 2**20:.1f} MB gz, {raw_bytes / 2**20:.1f} MB raw), "
                f"{csv_tar.name} ({csv_bytes / 2**20:.1f} MB)"
            )

    if not files:
        raise FileNotFoundError(f"public-export: no serving SQLite databases found in {meta}")

    manifest = {
        "version": version,
        "synced_at": version,
        "exported_at": exported_at,
        "includes_topdeck": include_topdeck,
        "license": "CC-BY-NC-SA-4.0 (taxonomy); Wizards of the Coast Fan Content Policy",
        "files": files,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def _prune_public_s3(s3, bucket, prefix, keep, current_slug):
    by_version = {}
    token = None
    base = f"{prefix.rstrip('/')}/" if prefix else ""
    while True:
        params = {"Bucket": bucket, "Prefix": base}
        if token:
            params["ContinuationToken"] = token
        resp = s3.list_objects_v2(**params)
        for obj in resp.get("Contents", []):
            key = obj["Key"]
            rel = key[len(base):]
            parts = rel.split("/")
            if len(parts) >= 2 and parts[0] != "latest.json":
                by_version.setdefault(parts[0], []).append(key)
        if not resp.get("IsTruncated"):
            break
        token = resp.get("NextContinuationToken")
    versions = sorted(by_version, reverse=True)
    kept = set(versions[:keep]) | {current_slug}
    to_delete = [k for v, keys in by_version.items() if v not in kept for k in keys]
    deleted = []
    for i in range(0, len(to_delete), 1000):
        batch = to_delete[i:i + 1000]
        s3.delete_objects(Bucket=bucket, Delete={"Objects": [{"Key": k} for k in batch]})
        deleted.extend(batch)
    return deleted


def upload_s3(out_dir, manifest, bucket=None, prefix=None, keep=3, client=None):
    """Upload sanitized public bundle in `out_dir` to a public Tigris / S3 bucket."""
    bucket = bucket or os.environ.get("PUBLIC_BUCKET_NAME")
    if not bucket:
        return None
    prefix = prefix if prefix is not None else os.environ.get("PUBLIC_S3_PREFIX", "public")
    acl = os.environ.get("PUBLIC_S3_ACL") or None
    out = Path(out_dir)

    if client is None:
        import boto3
        client = boto3.client(
            "s3",
            endpoint_url=os.environ.get("PUBLIC_AWS_ENDPOINT_URL_S3") or os.environ.get("AWS_ENDPOINT_URL_S3") or None,
            region_name=os.environ.get("AWS_REGION", "auto"),
        )

    version_slug = re.sub(r"[^0-9A-Za-z]+", "", manifest["version"])
    base = f"{prefix.rstrip('/')}/" if prefix else ""
    uploaded = []

    def put_extra(content_type, cache_control):
        extra = {"ContentType": content_type, "CacheControl": cache_control}
        if acl:
            extra["ACL"] = acl
        return extra

    asset_specs = [
        ("DATA_LICENSE.md", "text/markdown; charset=utf-8"),
        ("SCHEMA.md", "text/markdown; charset=utf-8"),
        ("manifest.json", "application/json"),
    ]
    for entry in manifest["files"].values():
        asset_specs.append((entry["sqlite_gz"]["filename"], "application/gzip"))
        asset_specs.append((entry["csv_tar_gz"]["filename"], "application/gzip"))

    # Copy versioned files + update latest manifest last (atomic pointer).
    s3_manifest = json.loads(json.dumps(manifest))
    for fmt, entry in s3_manifest["files"].items():
        entry["sqlite_gz"]["key"] = f"{base}{version_slug}/{entry['sqlite_gz']['filename']}"
        entry["csv_tar_gz"]["key"] = f"{base}{version_slug}/{entry['csv_tar_gz']['filename']}"

    for fname, ctype in asset_specs:
        fpath = out / fname
        if not fpath.exists():
            continue
        key = f"{base}{version_slug}/{fname}"
        client.upload_file(str(fpath), bucket, key, ExtraArgs=put_extra(ctype, "public, max-age=31536000, immutable"))
        uploaded.append(key)

    latest_key = f"{base}latest.json"
    client.put_object(
        Bucket=bucket,
        Key=latest_key,
        Body=(json.dumps(s3_manifest, indent=2) + "\n").encode("utf-8"),
        **put_extra("application/json", "public, max-age=300"),
    )
    uploaded.append(latest_key)
    print(f"public-export: uploaded {len(uploaded)} object(s) to s3://{bucket}/{base}{version_slug}/")

    try:
        pruned = _prune_public_s3(client, bucket, prefix, keep, version_slug)
        if pruned:
            print(f"public-export: pruned {len(pruned)} old S3 object(s)")
    except Exception as exc:  # noqa: BLE001
        print(f"public-export: warning: failed to prune old S3 builds: {exc}")
    return uploaded


def _gh_request(url, token, method="GET", body=None, content_type="application/json", urlopen=None):
    urlopen = urlopen or urllib.request.urlopen
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "OldFrameMeta-PublicExport/1.0",
    }
    if body is not None:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    with urlopen(req, timeout=120) as resp:
        raw = resp.read()
        return resp.status, (json.loads(raw.decode("utf-8")) if raw else None)


def _release_notes(manifest):
    lines = [
        f"Automated public dataset snapshot from **Old Frame Meta** (`{manifest['synced_at']}`).",
        "",
        f"- **License:** {manifest['license']}",
        f"- **TopDeck.gg raw rows included:** {'yes' if manifest['includes_topdeck'] else 'no'}",
        "- **Player names (`decks.player`) & raw price feeds:** omitted",
        "",
        "| Format | Events | Decks | Deck cards | SQLite (gz) | CSV archive |",
        "|---|---:|---:|---:|---|---|",
    ]
    for fmt, entry in manifest["files"].items():
        r = entry["rows"]
        sq = entry["sqlite_gz"]
        cs = entry["csv_tar_gz"]
        lines.append(
            f"| `{fmt}` | {r.get('events', 0):,} | {r.get('decks', 0):,} | {r.get('deck_cards', 0):,} | "
            f"`{sq['filename']}` ({sq['gz_bytes'] / 2**20:.1f} MB) | `{cs['filename']}` ({cs['bytes'] / 2**20:.1f} MB) |"
        )
    return "\n".join(lines) + "\n"


def upload_github_release(out_dir, manifest, repo=None, token=None, tag=None, urlopen=None):
    """Create or update a rolling GitHub Release (default `data-latest`) with the public dataset assets."""
    repo = repo or os.environ.get("PUBLIC_GITHUB_REPO")
    token = token or os.environ.get("GITHUB_TOKEN")
    if not repo or not token:
        return None
    tag = tag or os.environ.get("PUBLIC_GITHUB_TAG", "data-latest")
    out = Path(out_dir)
    api = f"https://api.github.com/repos/{repo}"

    release = None
    try:
        _, release = _gh_request(f"{api}/releases/tags/{urllib.parse.quote(tag)}", token, urlopen=urlopen)
    except urllib.error.HTTPError as err:
        if err.code != 404:
            raise

    payload = json.dumps({
        "tag_name": tag,
        "name": f"Old Frame Meta Public Dataset ({manifest['synced_at'][:10]})",
        "body": _release_notes(manifest),
        "draft": False,
        "prerelease": False,
    }).encode("utf-8")

    if release is None:
        _, release = _gh_request(f"{api}/releases", token, method="POST", body=payload, urlopen=urlopen)
    else:
        _, release = _gh_request(f"{api}/releases/{release['id']}", token, method="PATCH", body=payload, urlopen=urlopen)

    upload_base = release["upload_url"].split("{", 1)[0]
    existing_assets = {a["name"]: a["id"] for a in release.get("assets", [])}

    asset_files = [
        ("manifest.json", "application/json"),
        ("DATA_LICENSE.md", "text/markdown"),
        ("SCHEMA.md", "text/markdown"),
    ]
    for entry in manifest["files"].values():
        asset_files.append((entry["sqlite_gz"]["filename"], "application/gzip"))
        asset_files.append((entry["csv_tar_gz"]["filename"], "application/gzip"))

    uploaded = []
    for fname, ctype in asset_files:
        fpath = out / fname
        if not fpath.exists():
            continue
        if fname in existing_assets:
            _gh_request(f"{api}/releases/assets/{existing_assets[fname]}", token, method="DELETE", urlopen=urlopen)
        data = fpath.read_bytes()
        url = f"{upload_base}?name={urllib.parse.quote(fname)}"
        _gh_request(url, token, method="POST", body=data, content_type=ctype, urlopen=urlopen)
        uploaded.append(fname)

    print(f"public-export: updated GitHub Release {repo}@{tag} ({len(uploaded)} asset(s))")
    return uploaded


def main(meta_dir, out_dir=None, upload=False, include_topdeck=False):
    include_topdeck = include_topdeck or os.environ.get("PUBLIC_INCLUDE_TOPDECK") == "1"
    if out_dir:
        manifest = build_bundle(meta_dir, out_dir, include_topdeck=include_topdeck)
        if upload:
            upload_s3(out_dir, manifest)
            upload_github_release(out_dir, manifest)
        return manifest

    with tempfile.TemporaryDirectory(prefix="public-export-out-") as tmp:
        manifest = build_bundle(meta_dir, tmp, include_topdeck=include_topdeck)
        if upload:
            upload_s3(tmp, manifest)
            upload_github_release(tmp, manifest)
        return manifest
