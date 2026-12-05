"""Build the read-only SQLite serving databases (python -m scraper metasql) and upload them to Tigris S3.

The scraper keeps SQLite (`data/premodern.sqlite`) as its working store. This builds one standalone,
read-only serving SQLite database per format into an output directory (`data/meta/` by default):

  - `<out>/premodern.sqlite`: the 11 SITE_TABLES (Premodern cards only, trimmed printings/prices/deck_cards),
    derived `decks` columns (`in_field`, `link_id`, `lid`, `unmatched_cards`), and all precomputed summary /
    page-view / window / typical-list tables (`BUILT_TABLES`).
  - `<out>/oldschool.sqlite`: built whenever `os_events` exists and has rows in the source store
    (otherwise any stale `oldschool.sqlite` is removed). Has the same tables as Premodern so the
    site's queries run unchanged on either, plus `card_totals`, `points`, `xp_events`, `xp_cards`,
    `xp_decks`, and `card_rules` (reading the working store's `printings` and `cm_prices` via `ATTACH DATABASE`).

Each database is built into a hidden temp file (`.premodern.<pid>.tmp`, `.oldschool.<pid>.tmp`),
slimmed, analyzed, vacuumed with `journal_mode = DELETE` and `page_size = 4096`, verified with
`PRAGMA quick_check`, and atomically renamed into place via `os.replace()`. With `--upload` (or
`META_UPLOAD=1`), gzipped copies are uploaded to S3 under `builds/<version>/<fmt>.sqlite.gz`,
followed by `latest.json`, and older versions beyond `keep` are pruned.
"""
import csv
import gzip
import hashlib
import json
import os
import re
import sqlite3
import tempfile
import time
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

from . import cards as card_data, db, geo
from .db import columns, has_table
from .geo import event_kind
from .oldschool import KEEP as OS_KEEP, POINTS_SINCE
from .oldschool import archetype_names as os_archetype_names
from .util import norm_card, slugify

archetype_names = os_archetype_names  # re-exported twin

SCHEMA = "premodern"
OS_SCHEMA = "oldschool"

# Custom SQLite REGEXP UDF (case-insensitive, matching Postgres ~* / JS RegExp(..., "i")).
_RE_CACHE = {}


def _regexp(pat, val):
    if val is None:
        return 0
    rx = _RE_CACHE.get(pat)
    if rx is None:
        rx = _RE_CACHE[pat] = re.compile(pat, re.I)
    return 1 if rx.search(str(val)) else 0


def register_functions(con):
    """Register custom SQLite UDFs (REGEXP) on connection `con`."""
    con.create_function("regexp", 2, _regexp, deterministic=True)


def q(name):
    return '"' + name.replace('"', '""') + '"'


def lit(x):
    return "'" + x.replace("'", "''") + "'"


def default_out_dir():
    """Default directory for built serving databases (META_OUT_DIR or <DB_PATH parent>/meta)."""
    return Path(os.environ.get("META_OUT_DIR") or (Path(db.DB_PATH).parent / "meta"))


# The SQLite tables kept in the serving databases: the ones the site reads (web/lib, web/app).
# Everything else stays in the working store: deck_links (folded into decks.in_field/link_id/lid), the os_*
# sources (oldschool.sqlite is built from them), card_names, mtgo_links, topdeck_links, *_fetch and ban_list.
# scraper/tests/test_metasql_tables.py checks every table the site's SQL names is here or in BUILT_TABLES.
SITE_TABLES = ("archetypes", "bans", "card_prices", "cards", "cm_prices", "deck_cards", "decks",
               "events", "matches", "printings", "tcg_prices")

# Tables metasql builds itself: sync_info, summaries, page-view tables (card_keys, agg_decks,
# agg_deck_cards, site_meta), window tables, tournaments, typical lists, and Old School's X-points / rule-set tables.
BUILT_TABLES = ("sync_info", "agg_field", "agg_events", "agg_lists", "agg_cards", "agg_card_lists", "agg_card_month",
                "card_keys", "agg_decks", "agg_deck_cards", "site_meta", "win_ranges", "win_field", "win_cards",
                "win_arch", "agg_hosers", "agg_matchups", "agg_tournaments", "typical_ranges", "agg_typical",
                "card_totals", "points", "xp_events", "xp_cards", "xp_decks", "card_rules")

SUMMARY_SOURCES = ("decks", "events", "deck_cards", "cards", "card_prices")

# Slim serving DDLs (WITHOUT ROWID, only columns/rows the site reads).
SERVING_CM_PRICES_DDL = """CREATE TABLE cm_prices (
    id_product INTEGER NOT NULL,
    date TEXT NOT NULL,
    low REAL,
    trend REAL,
    avg30 REAL,
    PRIMARY KEY (id_product, date)
) WITHOUT ROWID"""

SERVING_TCG_PRICES_DDL = """CREATE TABLE tcg_prices (
    scryfall_id TEXT NOT NULL,
    date TEXT NOT NULL,
    usd REAL,
    PRIMARY KEY (scryfall_id, date)
) WITHOUT ROWID"""

SERVING_DECK_CARDS_DDL = """CREATE TABLE deck_cards (
    deck_id INTEGER NOT NULL,
    board TEXT NOT NULL,
    raw_name TEXT NOT NULL,
    qty INTEGER NOT NULL,
    oracle_id TEXT,
    PRIMARY KEY (deck_id, board, raw_name)
) WITHOUT ROWID"""

SERVING_PRINTINGS_DDL = """CREATE TABLE printings (
    scryfall_id TEXT PRIMARY KEY,
    set_name TEXT
) WITHOUT ROWID"""

# Scraper-only or build-only indexes dropped from finalized serving databases before ANALYZE/VACUUM.
_DROP_SERVING_INDEXES = (
    "decks_u_0",
    "events_u_0",
    "matches_deck_a",
    "matches_deck_b",
    "decks_lid",
    "agg_hosers_aid",
    "agg_decks_month",
    "deck_cards_raw",
    "deck_cards_oracle",
)

# The formats' legalities as SQL lists, from scraper/cards.py's (the one definition).
PREMODERN_LEGAL = card_data.sql_in(card_data.PREMODERN_LEGAL)
OLD_SCHOOL_LEGAL = card_data.sql_in(card_data.OLD_SCHOOL_LEGAL)

# The card_prices columns that differ when Collectors' and International Edition count (the
# original printing is the same); oldschool.sqlite has each again as ce_<name>.
CE_COLUMNS = ("cheapest_id", "cheapest_cm_id", "cheapest_price", "cheapest_trend",
              "cheapest_usd_id", "cheapest_usd_tcg_id", "cheapest_usd")
CE_TYPES = {"cheapest_id": "TEXT", "cheapest_usd_id": "TEXT", "cheapest_cm_id": "INTEGER", "cheapest_usd_tcg_id": "INTEGER"}

# Columns ensured on `events` even if the source store predates migrations.
ENSURED_EVENT_COLUMNS = (
    ("ruleset", "TEXT"),
    ("country", "TEXT"),
    ("kind", "TEXT"),
    ("duplicate_of", "INTEGER"),
    ("replaced_by", "INTEGER"),
    ("same_as", "INTEGER"),
    ("all_records", "INTEGER"),
)

# Fallback schemas for minimal source stores (e.g., Old School tests without full db.init).
_FALLBACK_DDL = {
    "archetypes": "CREATE TABLE archetypes (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, macro TEXT, summary TEXT)",
    "events": ("CREATE TABLE events (id INTEGER PRIMARY KEY, source TEXT, source_id TEXT, name TEXT, date TEXT, "
               "players INTEGER, platform TEXT, url TEXT, same_as INTEGER, country TEXT, kind TEXT, "
               "duplicate_of INTEGER, replaced_by INTEGER, all_records INTEGER, ruleset TEXT)"),
    "decks": ("CREATE TABLE decks (id INTEGER PRIMARY KEY, source TEXT, source_id TEXT, event_id INTEGER, player TEXT, "
              "archetype TEXT, rank_text TEXT, rank_low INTEGER, rank_high INTEGER, url TEXT, has_list INTEGER DEFAULT 0, "
              "archetype_id INTEGER, variant TEXT, archetype_method TEXT, wins INTEGER, losses INTEGER, draws INTEGER)"),
    "deck_links": "CREATE TABLE deck_links (tc_deck_id INTEGER NOT NULL, t8_deck_id INTEGER NOT NULL, method TEXT, PRIMARY KEY (tc_deck_id, t8_deck_id))",
    "deck_cards": ("CREATE TABLE deck_cards (deck_id INTEGER NOT NULL, board TEXT NOT NULL, raw_name TEXT NOT NULL, "
                   "set_code TEXT, qty INTEGER NOT NULL, oracle_id TEXT, PRIMARY KEY (deck_id, board, raw_name))"),
    "cards": ("CREATE TABLE cards (oracle_id TEXT PRIMARY KEY, name TEXT NOT NULL, mana_cost TEXT, cmc REAL, "
              "type_line TEXT, colors TEXT, premodern TEXT, oldschool TEXT, image_small TEXT, image_normal TEXT, "
              "scryfall_uri TEXT, original_id TEXT, reserved INTEGER, artist TEXT)"),
    "card_prices": ("CREATE TABLE card_prices (oracle_id TEXT PRIMARY KEY, date TEXT, original_id TEXT, "
                    "original_cm_id INTEGER, original_price REAL, original_trend REAL, cheapest_id TEXT, "
                    "cheapest_cm_id INTEGER, cheapest_price REAL, cheapest_trend REAL, usd_date TEXT, "
                    "original_tcg_id INTEGER, original_usd REAL, cheapest_usd_id TEXT, cheapest_usd_tcg_id INTEGER, "
                    "cheapest_usd REAL)"),
    "matches": ("CREATE TABLE matches (id INTEGER PRIMARY KEY, event_id INTEGER, round INTEGER, round_label TEXT, "
                "table_no INTEGER, deck_a INTEGER, deck_b INTEGER, winner INTEGER, top_cut INTEGER)"),
    "bans": "CREATE TABLE bans (card TEXT NOT NULL, oracle_id TEXT, change TEXT NOT NULL, date TEXT NOT NULL, source TEXT, PRIMARY KEY (card, date))",
    "printings": ("CREATE TABLE printings (scryfall_id TEXT PRIMARY KEY, oracle_id TEXT NOT NULL, set_code TEXT, "
                  "set_name TEXT, released_at TEXT, cardmarket_id INTEGER, tcgplayer_id INTEGER, image_normal TEXT, "
                  "eur REAL, usd REAL, set_type TEXT, collector_number TEXT, promo INTEGER, digital INTEGER, "
                  "oversized INTEGER, oldschool TEXT)"),
    "cm_prices": ("CREATE TABLE cm_prices (date TEXT NOT NULL, id_product INTEGER NOT NULL, low REAL, trend REAL, "
                  "avg REAL, avg1 REAL, avg7 REAL, avg30 REAL, PRIMARY KEY (date, id_product))"),
    "tcg_prices": "CREATE TABLE tcg_prices (date TEXT NOT NULL, scryfall_id TEXT NOT NULL, usd REAL, PRIMARY KEY (date, scryfall_id))",
}


def tables(lite):
    """The SITE_TABLES the SQLite file has (an older file may lack one, e.g. matches)."""
    return [t for t in SITE_TABLES if has_table(lite, t)]


def _sql_type(decl):
    head = (decl or "TEXT").split()[0].upper()
    if "INT" in head:
        return "INTEGER"
    if head in ("REAL", "FLOAT", "DOUBLE"):
        return "REAL"
    return "TEXT"


def table_ddl(lite, table):
    """(columns, CREATE TABLE statement without foreign keys, secondary index statements) for one SQLite table."""
    info = lite.execute(f"PRAGMA table_info({q(table)})").fetchall()
    cols = [r[1] for r in info]
    pk = [r[1] for r in sorted(info, key=lambda r: r[5]) if r[5]]
    col_defs = []
    single_int_pk = len(pk) == 1 and _sql_type(next(r[2] for r in info if r[1] == pk[0])) == "INTEGER"
    for r in info:
        name, typ, notnull = r[1], _sql_type(r[2]), r[3]
        if single_int_pk and name == pk[0]:
            col_defs.append(f"{q(name)} INTEGER PRIMARY KEY")
        else:
            col_defs.append(f"{q(name)} {typ}" + (" NOT NULL" if notnull or r[5] else ""))
    if pk and not single_int_pk:
        col_defs.append(f"PRIMARY KEY ({', '.join(map(q, pk))})")
    create = f"CREATE TABLE {q(table)} ({', '.join(col_defs)})"
    after = []
    for _, name, unique, origin, _partial in lite.execute(f"PRAGMA index_list({q(table)})").fetchall():
        if origin == "pk":
            continue
        idx_cols = [r[2] for r in lite.execute(f"PRAGMA index_info({q(name)})") if r[2] is not None]
        if not idx_cols:
            continue
        kind = "UNIQUE INDEX" if unique else "INDEX"
        idx_name = f"{table}_u_{len(after)}" if origin == "u" else name
        after.append(f"CREATE {kind} IF NOT EXISTS {q(idx_name)} ON {q(table)} ({', '.join(map(q, idx_cols))})")
    return cols, create, after


# --- field & summary rules (Python <-> TypeScript twins) -----------------------------------------

def field_exclusions(d="d", e="e"):
    """The field's exclusions beyond the tcdecks-or-unlinked rule, as SQL over deck alias `d` and its event `e`:
    not in the copy of an event its source lists twice (duplicate_of) or one replaced by a full-field source
    (replaced_by), nor a TopDeck.gg deck without an archetype. The one definition: FIELD_SQL and field_values_sql use
    it, each with its own tcdecks-or-unlinked form. scraper/report.py FIELD keeps the TopDeck.gg clause out on
    purpose (its reports count those decks as Unclassified)."""
    return (f"{e}.duplicate_of IS NULL AND {e}.replaced_by IS NULL "
            f"AND NOT ({d}.source = 'topdeck' AND {d}.archetype_id IS NULL)")


def list_id_sql(d="d", t8="t8"):
    """The deck whose card list stands for deck `d`: its own, else its linked MTGTop8 deck's (`t8`)."""
    return f"CASE WHEN {d}.has_list = 1 THEN {d}.id WHEN {t8}.has_list = 1 THEN {t8}.id END"


FIELD_SQL = """
  FROM decks d
  JOIN events e ON e.id = d.event_id
  LEFT JOIN deck_links l ON l.tc_deck_id = d.id
  LEFT JOIN decks t8 ON t8.id = l.t8_deck_id
  WHERE (d.source = 'tcdecks' OR d.id NOT IN (SELECT t8_deck_id FROM deck_links))
    AND """ + field_exclusions()

LIST_ID_SQL = list_id_sql()

FIELD_DECKS_SQL = """
  FROM decks d
  JOIN events e ON e.id = d.event_id
  WHERE d.in_field"""

# ISO Monday ('YYYY-MM-DD') for valid ISO dates; NULL for malformed dates.
WEEK_SQL = "date(e.date, 'weekday 0', '-6 days')"

PLATFORM_SQL = ("CASE WHEN e.platform = 'mtgo' THEN 'mtgo' "
                "WHEN e.platform IS NULL OR e.platform IN ('paper', 'webcam') THEN 'paper' ELSE 'other' END")

# An MTGO league's 5-0 lists (no standings: the Top 8 and event-size filters leave them out). The twin of
# web/lib/queries/sql.ts LEAGUE_SQL, character for character (scraper/tests/test_metasql_tables.py checks).
LEAGUE_SQL = "COALESCE(e.kind = 'league', 0)"

# The Top 8 filter's decks (web/lib/queries/sql.ts fieldConditions: d.rank_high <= 8 AND NOT LEAGUE_SQL).
CARD_TOP8_SQL = f"COALESCE(d.rank_high <= 8, 0) AND NOT {LEAGUE_SQL}"

# A deck whose match record counts in the win rates (over `d` and its event `e`): agg_decks.records and agg_field's
# records, wins and losses. The twin of web/lib/queries/winrate.ts RECORDS_SQL (test_metasql_tables.py checks).
RECORDS_SQL = "d.wins IS NOT NULL AND e.all_records = 1"

# Strict ISO date check (YYYY-MM-DD with month 01-12) for window bounds and listless months.
ISO_DATE_SQL = "e.date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(e.date, 6, 2) BETWEEN '01' AND '12'"

# Top-8 conversion's tournaments (web/lib/conversion.ts CONV_MIN_PLAYERS, CONV_COVERAGE, CONV_MAX_TOP8, the twins).
CONV_MIN_PLAYERS = 16
CONV_COVERAGE = 0.8
CONV_MAX_TOP8 = 9

# card_keys' flags from a type line: web/lib/cards.ts NOT_BASIC_SQL's test, and the land test of agg_decks' list colours.
KEY_FLAGS = "COALESCE(type_line, '') LIKE 'Basic %' AS basic, COALESCE(type_line, '') LIKE '%Land%' AS land"

# Archetype colour rules in win_arch (twins: web/lib/queries/meta.ts archetypeExtraRows).
WINDOW_TABLES = ("win_field", "win_cards", "win_arch")
COLOR_RULE = "main / n >= 0.4 AND colors <> '' AND instr(COALESCE(type_line, ''), 'Land') = 0"
HEAVY_LAND = "instr(COALESCE(type_line, ''), 'Land') = 0"
HEAVY_MIN = 4
DECK_IN_WIN = "a.month >= w.from_m AND a.month <= w.to_m AND (w.platform = 'all' OR a.platform = w.platform) AND (NOT w.top8 OR a.t8)"
CARD_IN_WIN = "c.month >= w.from_m AND c.month <= w.to_m AND (w.platform = 'all' OR c.platform = w.platform) AND (NOT w.top8 OR c.top8)"
WIN_KEY = "from_m, to_m, platform, top8"

# web/lib/hosers.json, read by the site's lib/hate.ts too (copied into the refresh image by Dockerfile.refresh).
HOSERS_PATH = Path(__file__).resolve().parent.parent / "web" / "lib" / "hosers.json"
# Optional player name redactions / corrections applied during metasql build (taxonomy/redactions.csv).
REDACTIONS_PATH = Path(__file__).resolve().parent.parent / "taxonomy" / "redactions.csv"
# The months of agg_typical's ranges per format: the twin of web/lib/filters.ts defaultMonths.
TYPICAL_SPAN = {SCHEMA: 3, OS_SCHEMA: 12}
# A full main deck (typicalList prefers one): web/lib/rulesets.ts MAIN_MIN, the twin.
MAIN_MIN = 60

# The 93/94 sets and Summer Magic: the printings the "originals" price policy takes (web/lib/rulesets.ts).
RULE_ORIGINAL_SETS = ("lea", "leb", "2ed", "arn", "atq", "leg", "drk", "sum")
# A price trend counts when it is at least half the lowest listing (scraper/cards.py; web/lib/__tests__/helpers/raw-queries.ts).
TREND_OK = "(m.trend IS NOT NULL AND m.low IS NOT NULL AND m.trend >= m.low * 0.5)"

# Columns an older SQLite snapshot (or a hand-made test fixture) may lack read as NULL.
OPTIONAL = {("decks", "wins"), ("decks", "losses"), ("decks", "draws"),
            ("events", "all_records"), ("events", "same_as"),
            ("cards", "type_line"), ("cards", "colors"), ("cards", "image_normal"),
            ("card_prices", "date"), ("card_prices", "usd_date")}
ALIASES = {"decks": "d", "events": "e", "cards": "c", "card_prices": "cp"}
ALL_COLUMNS = {k: f"{ALIASES[k[0]]}.{k[1]}" for k in OPTIONAL}


def optional_columns(con):
    """{(table, column): SQL} for OPTIONAL: the column on its table's alias, else NULL."""
    have = {(t, c) for t in ALIASES for c in columns(con, t)}
    return {k: ALL_COLUMNS[k] if k in have else "NULL" for k in OPTIONAL}


def records_sql(opt):
    """RECORDS_SQL on the optional columns `opt`, never NULL (integer 0 or 1)."""
    rule = RECORDS_SQL.replace("d.wins", opt[("decks", "wins")]).replace("e.all_records", opt[("events", "all_records")])
    return f"COALESCE({rule}, 0)"


def conv_cte(opt, only=""):
    """CTE `conv` (tk): the tournaments that count for top-8 conversion."""
    return f"""conv AS (
              SELECT COALESCE({opt[("events", "same_as")]}, e.id) AS tk
              {FIELD_DECKS_SQL} AND NOT {LEAGUE_SQL}{only}
              GROUP BY 1
              HAVING MAX(e.players) >= {CONV_MIN_PLAYERS} AND COUNT(*) >= {CONV_COVERAGE} * MAX(e.players)
                 AND COUNT(*) FILTER (WHERE d.rank_high <= 8) BETWEEN 1 AND {CONV_MAX_TOP8} AND MAX(d.rank_high) > 8
            )"""


def field_values_sql(only=""):
    """Per deck (matching `only`, a WHERE on d0), its in_field (0/1), link_id and lid."""
    return f"""SELECT id, link_id, in_field, lid FROM (
                 SELECT d0.id, l.t8_deck_id AS link_id,
                        COALESCE((d0.source = 'tcdecks' OR NOT EXISTS (SELECT 1 FROM deck_links y WHERE y.t8_deck_id = d0.id))
                          AND {field_exclusions("d0")}, 0) AS in_field,
                        {list_id_sql("d0")} AS lid,
                        ROW_NUMBER() OVER (PARTITION BY d0.id ORDER BY l.t8_deck_id) AS _rn
                 FROM decks d0
                 LEFT JOIN events e ON e.id = d0.event_id
                 LEFT JOIN deck_links l ON l.tc_deck_id = d0.id
                 LEFT JOIN decks t8 ON t8.id = l.t8_deck_id{only}
               ) WHERE _rn = 1"""


def field_values_from_link_id_sql(only=""):
    """Fallback for field_values_sql when deck_links has been dropped, reading decks.link_id directly."""
    return f"""SELECT d0.id, d0.link_id,
                      COALESCE((d0.source = 'tcdecks' OR NOT EXISTS (SELECT 1 FROM decks y WHERE y.link_id = d0.id))
                        AND {field_exclusions("d0")}, 0) AS in_field,
                      {list_id_sql("d0")} AS lid
               FROM decks d0
               LEFT JOIN events e ON e.id = d0.event_id
               LEFT JOIN decks t8 ON t8.id = d0.link_id{only}"""


def unmatched_counts_sql(only_cards=""):
    """Per card list, its card rows that match no card."""
    return f"SELECT deck_id, COUNT(*) AS n FROM deck_cards WHERE oracle_id IS NULL{only_cards} GROUP BY deck_id"


def field_columns(con):
    """Precompute decks.in_field, link_id, lid and unmatched_cards and their indexes."""
    have = set(columns(con, "decks"))
    for col in ("in_field", "link_id", "lid", "unmatched_cards"):
        if col not in have:
            con.execute(f"ALTER TABLE decks ADD COLUMN {col} INTEGER")
    values_sql = field_values_sql() if has_table(con, "deck_links") else field_values_from_link_id_sql()
    con.execute(f"""
        UPDATE decks
        SET in_field = x.in_field,
            link_id = x.link_id,
            lid = x.lid,
            unmatched_cards = CASE WHEN x.lid IS NOT NULL THEN COALESCE(u.n, 0) END
        FROM ({values_sql}) x
        LEFT JOIN ({unmatched_counts_sql()}) u ON u.deck_id = x.lid
        WHERE decks.id = x.id""")
    con.execute("CREATE INDEX IF NOT EXISTS decks_field_aid ON decks (archetype_id) WHERE in_field")
    con.execute("CREATE INDEX IF NOT EXISTS decks_field_event ON decks (event_id) WHERE in_field")


def flag_unmatched(con, format_name=SCHEMA):
    """Report field deck lists with unmatched card rows (decks.unmatched_cards). Returns (decks, rows)."""
    flagged = "FROM decks WHERE unmatched_cards > 0 AND in_field"
    decks = (con.execute(f"SELECT COUNT(*) {flagged}").fetchone() or (0,))[0]
    rows = (con.execute(f"SELECT COALESCE(SUM(unmatched_cards), 0) {flagged}").fetchone() or (0,))[0]
    if decks:
        top = con.execute("""
            SELECT e.source, e.source_id, COUNT(*) FROM decks d JOIN events e ON e.id = d.event_id
            WHERE d.unmatched_cards > 0 AND d.in_field GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT 8""").fetchall()
        print(f"  {format_name}: {decks} deck list(s) with {rows} card row(s) matching no card of the format "
              "(off-format or misspelt; decks.unmatched_cards); most in events "
              + ", ".join(f"{src} {sid} ({n})" for src, sid, n in top))
    return decks, rows


# --- card_keys, agg_decks, agg_deck_cards, site_meta ---------------------------------------------

def card_key_rows(opt, where=""):
    """Each card key deck_cards plays (matching `where`), with its card's name and type line."""
    return f"""SELECT COALESCE(dc.oracle_id, 'raw:' || dc.raw_name) AS key, dc.oracle_id,
                      MIN(COALESCE(c.name, dc.raw_name)) AS name, MIN({opt[("cards", "type_line")]}) AS type_line
               FROM deck_cards dc LEFT JOIN cards c ON c.oracle_id = dc.oracle_id{where}
               GROUP BY 1, 2"""


def card_keys_sql(opt=None):
    """(DDL + INSERT statement, index statements) for card_keys."""
    opt = opt or ALL_COLUMNS
    others = card_key_rows(opt, "\n               WHERE c.oracle_id IS NULL")
    create = """CREATE TABLE card_keys (
                  n INTEGER PRIMARY KEY,
                  key TEXT NOT NULL UNIQUE,
                  oracle_id TEXT,
                  name TEXT,
                  slug TEXT,
                  basic INTEGER NOT NULL,
                  land INTEGER NOT NULL,
                  colors TEXT
                )"""
    insert = f"""INSERT INTO card_keys (n, key, oracle_id, name, slug, basic, land, colors)
                 SELECT ROW_NUMBER() OVER (ORDER BY key COLLATE BINARY) AS n, key, oracle_id, name, NULL AS slug,
                        {KEY_FLAGS}, colors
                 FROM (SELECT c.oracle_id AS key, c.oracle_id, c.name, {opt[("cards", "type_line")]} AS type_line,
                              COALESCE({opt[("cards", "colors")]}, '') AS colors
                       FROM cards c
                       UNION ALL
                       SELECT k.*, NULL FROM ({others}) k) x"""
    return create, insert, [
        "CREATE INDEX card_keys_slug ON card_keys (slug)",
        "CREATE INDEX card_keys_oracle ON card_keys (oracle_id)",
    ]


def card_slugs(con):
    """Populate card_keys.slug for the format's cards using util.slugify."""
    rows = con.execute("SELECT k.n, k.name FROM card_keys k JOIN cards c ON c.oracle_id = k.oracle_id").fetchall()
    con.executemany("UPDATE card_keys SET slug = ? WHERE n = ?", [(slugify(name), n) for n, name in rows])


def agg_decks_sql(opt=None, only=""):
    """INSERT-SELECT (and CREATE TABLE) for agg_decks (no card array columns; those live in agg_deck_cards)."""
    opt = opt or ALL_COLUMNS
    colored = "board = 'main' AND NOT land AND colors IS NOT NULL"
    letters = ", ".join(
        f"MAX(CASE WHEN {colored} AND instr(colors, '{c}') > 0 THEN 1 ELSE 0 END) AS has_{c.lower()}"
        for c in "WUBRG"
    )
    pick = " || ".join(f"CASE WHEN arr.has_{c.lower()} = 1 THEN '{c}' ELSE '' END" for c in "WUBRG")
    wins = opt[("decks", "wins")]
    return f"""
        WITH fd AS MATERIALIZED (
          SELECT d.id, d.event_id, d.archetype_id AS aid, d.lid, substr(e.date, 1, 7) AS month, e.date,
                 {PLATFORM_SQL} AS platform, e.players, d.rank_high,
                 {LEAGUE_SQL} AS league, {CARD_TOP8_SQL} AS t8, e.country, e.ruleset,
                 {wins} AS wins, {opt[("decks", "losses")]} AS losses, {opt[("decks", "draws")]} AS draws,
                 {records_sql(opt)} AS records
          {FIELD_DECKS_SQL}{only}
        ),
        dk AS (
          SELECT dc.deck_id AS lid, dc.board, k.n, SUM(dc.qty) AS qty, MIN(k.colors) AS colors, MAX(k.land) AS land
          FROM deck_cards dc JOIN card_keys k ON k.key = COALESCE(dc.oracle_id, 'raw:' || dc.raw_name)
          WHERE dc.deck_id IN (SELECT lid FROM fd WHERE lid IS NOT NULL)
          GROUP BY 1, 2, 3
        ),
        arr AS (
          SELECT lid, MAX(CASE WHEN {colored} THEN 1 ELSE 0 END) AS colored, {letters}
          FROM dk GROUP BY lid
        )
        SELECT fd.id, fd.event_id, fd.aid, fd.lid, fd.month, fd.date, fd.platform, fd.players, fd.rank_high, fd.league,
               fd.t8, fd.country, fd.ruleset, fd.wins, fd.losses, fd.draws, fd.records,
               CASE WHEN arr.colored = 1 THEN ({pick}) END AS colors
        FROM fd LEFT JOIN arr ON arr.lid = fd.lid
        ORDER BY fd.date, fd.id"""


AGG_DECKS_DDL = """CREATE TABLE agg_decks (
    id INTEGER PRIMARY KEY,
    event_id INTEGER,
    aid INTEGER,
    lid INTEGER,
    month TEXT,
    date TEXT,
    platform TEXT,
    players INTEGER,
    rank_high INTEGER,
    league INTEGER,
    t8 INTEGER,
    country TEXT,
    ruleset TEXT,
    wins INTEGER,
    losses INTEGER,
    draws INTEGER,
    records INTEGER,
    colors TEXT
)"""

AGG_DECKS_INDEXES = (
    "CREATE INDEX agg_decks_date ON agg_decks (date, id)",
    "CREATE INDEX agg_decks_aid ON agg_decks (aid, date)",
    "CREATE INDEX agg_decks_month ON agg_decks (month)",
    "CREATE INDEX agg_decks_lid ON agg_decks (lid)",
)

AGG_DECK_CARDS_DDL = """CREATE TABLE agg_deck_cards (
    lid INTEGER NOT NULL,
    n INTEGER NOT NULL,
    main_qty INTEGER NOT NULL DEFAULT 0,
    side_qty INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (lid, n)
) WITHOUT ROWID"""

AGG_DECK_CARDS_INSERT = """
    INSERT INTO agg_deck_cards (lid, n, main_qty, side_qty)
    SELECT dc.deck_id AS lid, k.n,
           SUM(CASE WHEN dc.board = 'main' THEN dc.qty ELSE 0 END) AS main_qty,
           SUM(CASE WHEN dc.board = 'side' THEN dc.qty ELSE 0 END) AS side_qty
    FROM deck_cards dc
    JOIN card_keys k ON k.key = COALESCE(dc.oracle_id, 'raw:' || dc.raw_name)
    WHERE dc.deck_id IN (SELECT DISTINCT lid FROM agg_decks WHERE lid IS NOT NULL)
    GROUP BY dc.deck_id, k.n
    HAVING SUM(CASE WHEN dc.board = 'main' THEN dc.qty ELSE 0 END) > 0
        OR SUM(CASE WHEN dc.board = 'side' THEN dc.qty ELSE 0 END) > 0"""

AGG_DECK_CARDS_INDEXES = (
    "CREATE INDEX agg_deck_cards_n_lid ON agg_deck_cards (n, lid, main_qty, side_qty)",
)


def hosers():
    """web/lib/hosers.json's (tag, card name) pairs, in order (lib/hate.ts ALL_HOSERS)."""
    with open(HOSERS_PATH, encoding="utf-8") as f:
        return [(tag, name) for tag, v in json.load(f).items() for name in v["cards"]]


def hosers_digest(pairs=None):
    """The md5 of the hoser list (`pairs`, default hosers()): each "tag<TAB>name" in order, one per line."""
    pairs = hosers() if pairs is None else pairs
    return hashlib.md5("\n".join(f"{tag}\t{name}" for tag, name in pairs).encode("utf-8")).hexdigest()


def hoser_values():
    """hosers() as SQL VALUES rows."""
    return ", ".join(f"({lit(tag)}, {lit(name)})" for tag, name in hosers())


def site_meta_sql(opt=None, points_since=None):
    """CREATE TABLE site_meta AS (one row, newest and countries as JSON TEXT strings)."""
    opt = opt or ALL_COLUMNS
    return f"""
        CREATE TABLE site_meta AS
        WITH newest_rows AS MATERIALIZED (
          SELECT source, MAX(date) AS date FROM events
          WHERE date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
          GROUP BY source ORDER BY source
        ),
        country_rows AS MATERIALIZED (
          SELECT country, COUNT(*) AS n FROM events e
          WHERE country IS NOT NULL AND {opt[("events", "same_as")]} IS NULL
          GROUP BY 1 ORDER BY n DESC, country
        )
        SELECT (SELECT substr(MIN(date), 1, 7) FROM events WHERE date IS NOT NULL) AS first_month,
               (SELECT substr(MAX(date), 1, 7) FROM events WHERE date IS NOT NULL) AS last_month,
               (SELECT MAX(date) FROM events) AS latest_date,
               (SELECT COALESCE(json_group_array(json_object('source', source, 'date', date)), '[]') FROM newest_rows) AS newest,
               (SELECT MAX({opt[("card_prices", "date")]}) FROM card_prices cp) AS price_date_eur,
               (SELECT MAX({opt[("card_prices", "usd_date")]}) FROM card_prices cp) AS price_date_usd,
               (SELECT COALESCE(json_group_array(json_object('country', country, 'events', n)), '[]') FROM country_rows) AS countries,
               (SELECT COUNT(*) FROM (SELECT lid FROM decks WHERE in_field AND lid IS NOT NULL GROUP BY lid
                                      HAVING COUNT(*) > 1) x) AS shared_lists,
               {lit(hosers_digest())} AS hosers_digest,
               {lit(points_since) if points_since else "NULL"} AS points_since"""


# --- agg_lists (exact Decimal sums + ordered IEEE-754 float sums) --------------------------------

def _build_agg_lists(con, ce=False):
    """Materialize agg_lists in Python over deck_cards ordered by (deck_id, board, raw_name), giving exact
    Decimal sums for *_cheapest/*_original and exact IEEE-754 ordered float sums for *_sum on all SQLite versions."""
    bases = [("eur", "cheapest_price", "original_price"), ("usd", "cheapest_usd", "original_usd")]
    if ce:
        bases += [("eur_ce", "ce_cheapest_price", "original_price"), ("usd_ce", "ce_cheapest_usd", "original_usd")]
    cols = ["lid INTEGER PRIMARY KEY"]
    for cur, _, _ in bases:
        cols += [f"{cur}_cheapest REAL NOT NULL", f"{cur}_original REAL NOT NULL",
                 f"{cur}_missing INTEGER NOT NULL", f"{cur}_missing_original INTEGER NOT NULL",
                 f"{cur}_sum REAL NOT NULL"]
    con.execute("DROP TABLE IF EXISTS main.agg_lists")
    con.execute(f"CREATE TABLE main.agg_lists ({', '.join(cols)})")

    price_cols = ["cp.cheapest_price", "cp.original_price", "cp.cheapest_usd", "cp.original_usd"]
    if ce:
        price_cols += ["cp.ce_cheapest_price", "cp.ce_cheapest_usd"]
    # Each currency tuple maps to (cheapest_idx, original_idx) in the fetched row after (deck_id, qty).
    cur_idx = [(2, 3), (4, 5)] + ([(6, 3), (7, 5)] if ce else [])
    n_cur = len(cur_idx)
    dec_cache = {}

    def dec(val):
        d = dec_cache.get(val)
        if d is None:
            d = dec_cache[val] = Decimal(str(val))
        return d

    sql = (f"SELECT dc.deck_id, dc.qty, {', '.join(price_cols)} "
           "FROM deck_cards dc LEFT JOIN card_prices cp ON cp.oracle_id = dc.oracle_id "
           "ORDER BY dc.deck_id, dc.board, dc.raw_name")

    out_rows = []
    cur_lid = None
    exact_c = exact_o = miss_c = miss_o = fsum = None

    def flush():
        row = [cur_lid]
        for i in range(n_cur):
            row.extend((float(exact_c[i]), float(exact_o[i]), miss_c[i], miss_o[i], fsum[i]))
        out_rows.append(tuple(row))

    zero = Decimal(0)
    for r in con.execute(sql):
        lid, qty = r[0], r[1]
        if lid != cur_lid:
            if cur_lid is not None:
                flush()
            cur_lid = lid
            exact_c = [zero] * n_cur
            exact_o = [zero] * n_cur
            miss_c = [0] * n_cur
            miss_o = [0] * n_cur
            fsum = [0.0] * n_cur
        for i, (ci, oi) in enumerate(cur_idx):
            cp = r[ci]
            op = r[oi]
            if cp is None:
                miss_c[i] += 1
            else:
                exact_c[i] += dec(cp) * qty
                fsum[i] += qty * cp
            if op is None:
                miss_o[i] += 1
            else:
                exact_o[i] += dec(op) * qty
    if cur_lid is not None:
        flush()

    if out_rows:
        placeholders = ", ".join(["?"] * (1 + 5 * n_cur))
        con.executemany(f"INSERT INTO agg_lists VALUES ({placeholders})", out_rows)
    return len(out_rows)


# --- window tables -------------------------------------------------------------------------------

def add_months(month, n):
    """YYYY-MM plus n months."""
    y, m = map(int, month.split("-"))
    t = y * 12 + m - 1 + n
    return f"{t // 12:04d}-{t % 12 + 1:02d}"


def months_count(a, b):
    """Months from a to b, both counted."""
    ay, am = map(int, a.split("-"))
    by, bm = map(int, b.split("-"))
    return (by - ay) * 12 + (bm - am) + 1


MONTH = re.compile(r"^[0-9]{4}-(0[1-9]|1[0-2])$")


def window_bounds(con):
    """(first, last) month of events with a strict ISO date (YYYY-MM-DD, month 01-12)."""
    row = con.execute(f"SELECT substr(MIN(e.date), 1, 7), substr(MAX(e.date), 1, 7) FROM events e WHERE {ISO_DATE_SQL}").fetchone()
    return (row[0], row[1]) if row and len(row) >= 2 else (None, None)


def window_ranges(first, last):
    """The ranges the window tables are built for (twin: web/lib/filter-chips.ts presetWindows). [(from, to)], sorted."""
    if not (isinstance(first, str) and isinstance(last, str) and MONTH.match(first) and MONTH.match(last)) or first > last:
        return []

    def preset_from(n):
        return first if add_months(last, -(n - 1)) < first else add_months(last, -(n - 1))

    presets = [preset_from(n) for n in (1, 3, 6, 12) if n == 1 or add_months(last, -(n - 2)) > first]
    if months_count(first, last) > 12 or first not in presets:
        presets.append(first)
    out = set()
    for f in presets:
        out.add((f, last))
        p_to = add_months(f, -1)
        if p_to >= first:
            p_from = add_months(f, -months_count(f, last))
            out.add((first if p_from < first else p_from, p_to))
    return sorted(out)


def wubrg(col):
    """SQL: the colour letters in `col` in WUBRG order (NULL stays NULL)."""
    letters = " || ".join(f"CASE WHEN instr({col}, '{c}') > 0 THEN '{c}' ELSE '' END" for c in "WUBRG")
    return f"CASE WHEN {col} IS NOT NULL THEN ({letters}) END"


def window_sql(ce=False, only_win="", only_aid=lambda col: "", only_cards="", opt=None):
    """(table, CREATE TABLE / INSERT SQL, index statements) for win_field, win_cards, win_arch."""
    opt = opt or ALL_COLUMNS
    img_col = "ck.image_normal" if opt[("cards", "image_normal")] != "NULL" else "NULL"
    type_col = "ck.type_line" if opt[("cards", "type_line")] != "NULL" else "NULL"
    win = f" AND {only_win}" if only_win else ""
    ranges = f"""SELECT ROW_NUMBER() OVER (ORDER BY r.from_m, r.to_m) AS rid, r.from_m, r.to_m
              FROM win_ranges r WHERE 1=1{win}"""
    curs = ["eur", "usd"] + (["eur_ce", "usd_ce"] if ce else [])

    def card_rollup(aids="", cards=""):
        return f"""rr AS MATERIALIZED ({ranges}),
            c0 AS MATERIALIZED (
              SELECT rr.rid, c.platform, c.top8, COALESCE(c.aid, -1) AS ak, k.n AS cn,
                     c.lists, c.main, c.main_rows, c.main_copies
              FROM agg_card_lists c JOIN card_keys k ON k.key = c.oracle_id
              JOIN rr ON c.month >= rr.from_m AND c.month <= rr.to_m
              WHERE c.oracle_id IS NOT NULL{aids}{cards}
            ),
            cr AS MATERIALIZED (
              SELECT rid, 'all' AS platform, 0 AS top8, ak, cn,
                     SUM(lists) AS lists, SUM(main) AS main, SUM(main_rows) AS main_rows, SUM(main_copies) AS main_copies
              FROM c0 GROUP BY rid, ak, cn
              UNION ALL
              SELECT rid, 'all' AS platform, 1 AS top8, ak, cn,
                     SUM(lists) AS lists, SUM(main) AS main, SUM(main_rows) AS main_rows, SUM(main_copies) AS main_copies
              FROM c0 WHERE top8 = 1 GROUP BY rid, ak, cn
              UNION ALL
              SELECT rid, platform, 0 AS top8, ak, cn,
                     SUM(lists) AS lists, SUM(main) AS main, SUM(main_rows) AS main_rows, SUM(main_copies) AS main_copies
              FROM c0 WHERE platform IN ('paper', 'mtgo') GROUP BY rid, platform, ak, cn
              UNION ALL
              SELECT rid, platform, 1 AS top8, ak, cn,
                     SUM(lists) AS lists, SUM(main) AS main, SUM(main_rows) AS main_rows, SUM(main_copies) AS main_copies
              FROM c0 WHERE platform IN ('paper', 'mtgo') AND top8 = 1 GROUP BY rid, platform, ak, cn
            )"""

    combos_ctes = """pf(platform) AS (VALUES ('all'), ('paper'), ('mtgo')),
            t8(top8) AS (VALUES (0), (1)),
            w AS MATERIALIZED (
              SELECT ROW_NUMBER() OVER (ORDER BY rr.rid, pf.platform, t8.top8) AS wid,
                     rr.rid, rr.from_m, rr.to_m, pf.platform, t8.top8
              FROM rr CROSS JOIN pf CROSS JOIN t8
            )"""
    ranks = ", ".join(f"ROW_NUMBER() OVER (PARTITION BY wid, ak ORDER BY {c}) AS rn_{c}" for c in curs)
    meds = ", ".join(
        f"MIN({c}) FILTER (WHERE rn_{c} = (cnt + 1) / 2) AS med_lo_{c}, "
        f"MIN({c}) FILTER (WHERE rn_{c} = cnt / 2 + 1) AS med_hi_{c}"
        for c in curs
    )
    return [
        ("win_field", f"""
            CREATE TABLE win_field AS
            WITH rr AS MATERIALIZED ({ranges}),
            {combos_ctes}
            SELECT w.from_m, w.to_m, w.platform, w.top8, COUNT(*) AS lists
            FROM w JOIN agg_decks a ON {DECK_IN_WIN} JOIN agg_lists l ON l.lid = a.lid
            GROUP BY 1, 2, 3, 4""",
         [f"CREATE UNIQUE INDEX win_field_pk ON win_field ({WIN_KEY})"]),
        ("win_cards", f"""
            CREATE TABLE win_cards AS
            WITH {card_rollup(cards=only_cards)},
            wc AS (
              SELECT rid, platform, top8, cn, SUM(lists) AS lists, SUM(main) AS main, SUM(main_rows) AS main_rows,
                     COUNT(*) FILTER (WHERE ak <> -1) AS archetypes
              FROM cr GROUP BY 1, 2, 3, 4
            )
            SELECT rr.from_m, rr.to_m, wc.platform, wc.top8, k.oracle_id, wc.lists, wc.main, wc.main_rows, wc.archetypes
            FROM wc JOIN rr ON rr.rid = wc.rid JOIN card_keys k ON k.n = wc.cn
            ORDER BY rr.rid, wc.platform, wc.top8""",
         [f"CREATE INDEX win_cards_window ON win_cards ({WIN_KEY})"]),
        ("win_arch", f"""
            CREATE TABLE win_arch AS
            WITH {card_rollup(aids=only_aid("c.aid"))},
            {combos_ctes},
            p AS MATERIALIZED (
              SELECT w.wid, COALESCE(a.aid, -1) AS ak, {", ".join(f"l.{c}_cheapest AS {c}" for c in curs)}
              FROM w JOIN agg_decks a ON {DECK_IN_WIN} JOIN agg_lists l ON l.lid = a.lid
              WHERE 1=1{only_aid("a.aid")}
            ),
            n AS MATERIALIZED (SELECT wid, ak, CAST(COUNT(*) AS REAL) AS n FROM p GROUP BY 1, 2),
            x AS MATERIALIZED (
              SELECT w.wid, cr.ak, CAST(cr.main_rows AS REAL) AS main, CAST(cr.main_copies AS REAL) AS main_copies,
                     k.oracle_id, ck.name, {img_col} AS image_normal, k.colors, {type_col} AS type_line, n.n
              FROM cr JOIN w ON w.rid = cr.rid AND w.platform = cr.platform AND w.top8 = cr.top8
              JOIN n ON n.wid = w.wid AND n.ak = cr.ak
              JOIN card_keys k ON k.n = cr.cn JOIN cards ck ON ck.oracle_id = k.oracle_id
            ),
            tl AS MATERIALIZED (
              SELECT w.wid, CAST(MAX(wf.lists, 1) AS REAL) AS tl
              FROM w JOIN win_field wf
                ON wf.from_m = w.from_m AND wf.to_m = w.to_m AND wf.platform = w.platform AND wf.top8 = w.top8
            ),
            fm AS MATERIALIZED (
              SELECT w.wid, wc.oracle_id, CAST(wc.main_rows AS REAL) AS fm
              FROM w JOIN win_cards wc
                ON wc.from_m = w.from_m AND wc.to_m = w.to_m AND wc.platform = w.platform AND wc.top8 = w.top8
            ),
            sig0 AS (
              SELECT x.wid, x.ak, x.name, x.image_normal,
                     row_number() OVER (
                       PARTITION BY x.wid, x.ak
                       ORDER BY x.main / x.n - fm.fm / tl.tl DESC, x.main DESC, x.name COLLATE BINARY
                     ) AS rn
              FROM x
              JOIN tl ON tl.wid = x.wid
              JOIN fm ON fm.wid = x.wid AND fm.oracle_id = x.oracle_id
              WHERE x.main > 0
                AND CASE WHEN x.name LIKE 'Snow-Covered %' THEN substr(x.name, 14) ELSE x.name END
                    NOT IN ('Plains', 'Island', 'Swamp', 'Mountain', 'Forest')
            ),
            sig AS MATERIALIZED (SELECT wid, ak, name AS sig_name, image_normal AS sig_image FROM sig0 WHERE rn = 1),
            agg AS MATERIALIZED (
              SELECT wid, ak, CAST(MIN(n) AS INTEGER) AS lists,
                     group_concat(colors, '') FILTER (WHERE {COLOR_RULE}) AS colors
              FROM x GROUP BY 1, 2
            ),
            v(ch) AS (VALUES ('W'), ('U'), ('B'), ('R'), ('G')),
            hw AS (
              SELECT wid, ak, ch, SUM(main_copies / n) AS w
              FROM x CROSS JOIN v
              WHERE instr(COALESCE(colors, ''), ch) > 0 AND {HEAVY_LAND}
              GROUP BY 1, 2, 3
            ),
            heavy AS MATERIALIZED (SELECT wid, ak, group_concat(ch, '') AS heavy FROM hw WHERE w >= {HEAVY_MIN} GROUP BY 1, 2),
            med AS MATERIALIZED (
              SELECT wid, ak, {meds}
              FROM (SELECT p.*, {ranks}, COUNT(*) OVER (PARTITION BY wid, ak) AS cnt FROM p) r
              GROUP BY 1, 2
            )
            SELECT w.from_m, w.to_m, w.platform, w.top8, NULLIF(agg.ak, -1) AS aid, agg.lists,
                   sig.sig_name, sig.sig_image, {wubrg("agg.colors")} AS colors,
                   {wubrg("heavy.heavy")} AS heavy, {", ".join(f"med.med_lo_{c}, med.med_hi_{c}" for c in curs)}
            FROM agg JOIN w ON w.wid = agg.wid JOIN med ON med.wid = agg.wid AND med.ak = agg.ak
            LEFT JOIN sig ON sig.wid = agg.wid AND sig.ak = agg.ak
            LEFT JOIN heavy ON heavy.wid = agg.wid AND heavy.ak = agg.ak
            ORDER BY agg.wid""",
         [f"CREATE INDEX win_arch_window ON win_arch ({WIN_KEY}, aid)"]),
    ]


# --- tournaments & typical lists -----------------------------------------------------------------

def tournaments_sql(opt=None, only=""):
    """CREATE TABLE agg_tournaments AS (one row per tournament, twins folded)."""
    opt = opt or ALL_COLUMNS
    same = opt[("events", "same_as")]
    tk = f"COALESCE({same}, e.id)"
    twin = same.replace("e.", "t.")
    return f"""
        CREATE TABLE agg_tournaments AS
        WITH ds AS MATERIALIZED (
          SELECT {tk} AS tk, d.id, d.rank_high, d.lid
          FROM decks d JOIN events e ON e.id = d.event_id
          WHERE (d.in_field OR d.source = 'topdeck'){only.format(tk=tk)}
        ),
        n AS (SELECT tk, COUNT(*) AS decks, COUNT(lid) AS lists FROM ds GROUP BY tk),
        win AS (
          SELECT tk, id, lid FROM (
            SELECT tk, id, lid,
                   ROW_NUMBER() OVER (PARTITION BY tk ORDER BY (lid IS NULL), id) AS _rn
            FROM ds WHERE rank_high = 1
          ) WHERE _rn = 1
        ),
        tw AS (
          SELECT {twin} AS tk, MAX(t.players) AS players, MAX(t.platform) AS platform, MAX(t.country) AS country
          FROM events t WHERE {twin} IS NOT NULL AND t.duplicate_of IS NULL{only.format(tk=twin)}
          GROUP BY 1
        )
        SELECT e.id, e.date, substr(e.date, 1, 7) AS month, COALESCE(e.players, tw.players) AS players,
               COALESCE(e.platform, tw.platform) AS platform, COALESCE(e.country, tw.country) AS country, e.ruleset,
               COALESCE(n.decks, 0) AS decks, COALESCE(n.lists, 0) AS lists, win.id AS winner_id, win.lid AS winner_lid
        FROM events e LEFT JOIN tw ON tw.tk = e.id LEFT JOIN n ON n.tk = e.id LEFT JOIN win ON win.tk = e.id
        WHERE {same} IS NULL AND e.duplicate_of IS NULL AND e.replaced_by IS NULL AND e.date IS NOT NULL{only.format(tk="e.id")}
        ORDER BY e.date DESC, e.id DESC"""


TOURNAMENTS_INDEXES = (
    "CREATE UNIQUE INDEX agg_tournaments_pk ON agg_tournaments (id)",
    "CREATE INDEX agg_tournaments_month ON agg_tournaments (month)",
)


def typical_ranges(first, last, span, months=()):
    """agg_typical's ranges: the `span` months ending at `last` and at each of `months`."""
    if not (isinstance(first, str) and isinstance(last, str) and MONTH.match(first) and MONTH.match(last)) or first > last:
        return []
    ends = sorted({last} | {m for m in months if isinstance(m, str) and MONTH.match(m) and first <= m <= last})
    return [(max(first, add_months(m, -(span - 1))), m) for m in ends]


def listless_months(con):
    """The months (strict ISO dates) of decks with an archetype and no card list."""
    return [r[0] for r in con.execute(f"""
        SELECT DISTINCT substr(e.date, 1, 7) FROM decks d JOIN events e ON e.id = d.event_id
        WHERE d.lid IS NULL AND d.archetype_id IS NOT NULL AND {ISO_DATE_SQL}""").fetchall()]


def typical_sql(only_win="", only_aid=lambda col: ""):
    """CREATE TABLE agg_typical AS (from_m, to_m, aid, lid), reading main-deck copies from agg_deck_cards."""
    return f"""
        CREATE TABLE agg_typical AS
        WITH tr AS MATERIALIZED (
          SELECT ROW_NUMBER() OVER (ORDER BY r.from_m, r.to_m) AS tid, r.from_m, r.to_m
          FROM typical_ranges r WHERE 1=1{f" AND {only_win}" if only_win else ""}
        ),
        wd AS MATERIALIZED (
          SELECT tr.tid, a.aid, a.lid
          FROM tr JOIN agg_decks a ON a.month >= tr.from_m AND a.month <= tr.to_m
          WHERE a.aid IS NOT NULL AND a.lid IS NOT NULL{only_aid("a.aid")}
        ),
        wl AS MATERIALIZED (
          SELECT DISTINCT wd.tid, wd.aid, wd.lid,
                 EXISTS (SELECT 1 FROM agg_deck_cards c WHERE c.lid = wd.lid) AS has_rows
          FROM wd
        ),
        lc AS MATERIALIZED (
          SELECT c.lid, c.n AS kn, c.main_qty AS q
          FROM (SELECT DISTINCT lid FROM wd) l
          JOIN agg_deck_cards c ON c.lid = l.lid AND c.main_qty > 0
        ),
        wn AS MATERIALIZED (SELECT tid, aid, COUNT(*) FILTER (WHERE has_rows = 1) AS n FROM wl GROUP BY 1, 2),
        wlc AS MATERIALIZED (SELECT wl.tid, wl.aid, lc.lid, lc.kn, lc.q FROM wl JOIN lc ON lc.lid = wl.lid),
        sk AS MATERIALIZED (SELECT tid, aid, kn, SUM(q) AS s FROM wlc GROUP BY 1, 2, 3),
        dist AS (
          SELECT w.tid, w.aid, w.lid, SUM(abs(w.q * wn.n - sk.s) - sk.s) AS d, SUM(w.q) >= {MAIN_MIN} AS ok
          FROM wlc w JOIN sk ON sk.tid = w.tid AND sk.aid = w.aid AND sk.kn = w.kn
          JOIN wn ON wn.tid = w.tid AND wn.aid = w.aid
          GROUP BY 1, 2, 3
        ),
        ranked AS (
          SELECT tr.from_m, tr.to_m, dist.aid, dist.lid,
                 ROW_NUMBER() OVER (PARTITION BY dist.tid, dist.aid ORDER BY NOT dist.ok, dist.d, dist.lid DESC) AS _rn
          FROM dist JOIN tr ON tr.tid = dist.tid
        )
        SELECT from_m, to_m, aid, lid FROM ranked WHERE _rn = 1"""


TYPICAL_INDEXES = ("CREATE INDEX agg_typical_range ON agg_typical (from_m, to_m, aid)",)


# --- Old School: X-points and card_rules ---------------------------------------------------------

def xp_where():
    """The X-point events of the current list, over events `e` (web/lib/oldschool.ts)."""
    return f"e.date >= {lit(POINTS_SINCE)} AND e.ruleset = 'xpoint'"


def xp_cte():
    """The CTEs xev, xsrc, xcards (web/lib/__tests__/helpers/raw-queries.ts XP_CTE, the twin)."""
    return f"""
  xev AS (
    SELECT e.id, e.date, COUNT(d.id) AS decks, COUNT(d.id) FILTER (WHERE d.has_list = 1) AS lists,
           EXISTS (SELECT 1 FROM card_totals t WHERE t.event_id = e.id) AS totals
    FROM events e JOIN decks d ON d.event_id = e.id WHERE {xp_where()} GROUP BY e.id, e.date
  ),
  xsrc AS (
    SELECT xev.*,
           CASE WHEN lists > 0 AND (lists = decks OR NOT totals) THEN 'lists' WHEN totals THEN 'totals' END AS source,
           CASE WHEN lists > 0 AND (lists = decks OR NOT totals) THEN lists WHEN totals THEN decks ELSE 0 END AS counted
    FROM xev
  ),
  xcards AS (
    SELECT x.id AS event_id, x.date, dc.board, COALESCE(c.name, dc.raw_name) AS card, SUM(dc.qty) AS copies
    FROM xsrc x JOIN decks d ON d.event_id = x.id AND d.has_list = 1
    JOIN deck_cards dc ON dc.deck_id = d.id LEFT JOIN cards c ON c.oracle_id = dc.oracle_id
    WHERE x.source = 'lists' GROUP BY 1, 2, 3, 4
    UNION ALL
    SELECT t.event_id, x.date, t.board, t.card, t.copies FROM xsrc x JOIN card_totals t ON t.event_id = x.id WHERE x.source = 'totals'
  )"""


def xp_sql():
    """(table, CREATE TABLE AS, index statements) of the X-points tables."""
    return [
        ("xp_events", f"""
        CREATE TABLE xp_events AS WITH {xp_cte()}
        SELECT x.id, x.date, x.decks, x.lists, x.totals, x.source, x.counted,
               (SELECT SUM(t.copies * pt.points) FROM xcards t JOIN points pt ON pt.card = t.card
                WHERE t.event_id = x.id) AS points
        FROM xsrc x ORDER BY x.id""", ("CREATE UNIQUE INDEX xp_events_pk ON xp_events (id)",)),
        ("xp_cards", f"""
        CREATE TABLE xp_cards AS WITH {xp_cte()}
        SELECT event_id, date, board, card, copies FROM xcards ORDER BY 1, 3, 4""",
         ("CREATE INDEX xp_cards_card ON xp_cards (card)",)),
        ("xp_decks", f"""
        CREATE TABLE xp_decks AS
        SELECT dc.deck_id, pt.card, SUM(dc.qty) AS copies
        FROM decks d JOIN events e ON e.id = d.event_id JOIN deck_cards dc ON dc.deck_id = d.id
        LEFT JOIN cards c ON c.oracle_id = dc.oracle_id JOIN points pt ON pt.card = COALESCE(c.name, dc.raw_name)
        WHERE {xp_where()} AND d.has_list = 1 GROUP BY 1, 2 ORDER BY 1, 2""", ()),
    ]


CARD_RULES_INDEXES = ("CREATE UNIQUE INDEX card_rules_pk ON card_rules (oracle_id)",)


def card_rules_sql(ce=False, pm_schema="pm", printings_schema=None):
    """CREATE TABLE card_rules AS for Old School. Reads Cardmarket rows from `pm_schema`.cm_prices (or cm_prices if None)
    and full printings from `printings_schema`.printings (or printings if None)."""
    cm_table = f"{pm_schema}.cm_prices" if pm_schema else "cm_prices"
    pr_table = f"{printings_schema}.printings" if printings_schema else "printings"
    sets = ", ".join(lit(x) for x in RULE_ORIGINAL_SETS)
    return f"""
        CREATE TABLE card_rules AS
        WITH latest AS (SELECT MAX(date) AS d FROM {cm_table}),
        pr AS (
          SELECT p.oracle_id, p.set_code, p.set_name, p.cardmarket_id,
                 CASE WHEN {TREND_OK} THEN m.trend ELSE COALESCE(m.low, m.trend) END AS price, {TREND_OK} AS trended,
                 m.low IS NOT NULL AS listed
          FROM {pr_table} p
          LEFT JOIN {cm_table} m ON m.id_product = p.cardmarket_id AND m.date = (SELECT d FROM latest)
          WHERE p.oracle_id IN (SELECT oracle_id FROM cards) AND p.digital = 0 AND p.oversized = 0
        ),
        pr_sets AS MATERIALIZED (
          SELECT DISTINCT oracle_id, set_code FROM pr ORDER BY oracle_id, set_code
        ),
        sets AS (
          SELECT oracle_id, json_group_array(set_code) AS sets FROM pr_sets GROUP BY oracle_id
        ),
        orig AS (
          SELECT oracle_id, price, cardmarket_id, set_name FROM (
            SELECT oracle_id, price, cardmarket_id, set_name,
                   ROW_NUMBER() OVER (PARTITION BY oracle_id ORDER BY NOT trended, price, set_code, cardmarket_id) AS _rn
            FROM pr
            WHERE set_code IN ({sets}) AND listed AND price IS NOT NULL
          ) WHERE _rn = 1
        )
        SELECT c.oracle_id, c.name, COALESCE(st.sets, '[]') AS sets, o.price AS originals,
               o.cardmarket_id AS originals_product, o.set_name AS originals_set, cp.cheapest_price AS reprints,
               {"cp.ce_cheapest_price" if ce else "NULL"} AS reprints_ce
        FROM cards c LEFT JOIN sets st ON st.oracle_id = c.oracle_id LEFT JOIN orig o ON o.oracle_id = c.oracle_id
        LEFT JOIN card_prices cp ON cp.oracle_id = c.oracle_id
        ORDER BY c.oracle_id"""


def points_since_for(final):
    """site_meta.points_since for format `final`: Old School's list's first day, else None."""
    return POINTS_SINCE if final == OS_SCHEMA else None


# --- summary SQL collection ----------------------------------------------------------------------

def summary_sql(only="", only_field="", only_months="", opt=None, points_since=None):
    """(table, CREATE TABLE AS, index statements) for SQL-built summary tables (excludes agg_lists and
    agg_decks / agg_deck_cards which have their own builders)."""
    opt = opt or ALL_COLUMNS
    field = FIELD_DECKS_SQL
    tk = f"COALESCE({opt[('events', 'same_as')]}, e.id)"
    conv = f"({tk} IN (SELECT tk FROM conv) AND NOT {LEAGUE_SQL})"
    wins, losses = opt[("decks", "wins")], opt[("decks", "losses")]
    records = records_sql(opt)
    lists = f"""WITH lists AS MATERIALIZED (
                  SELECT d.archetype_id AS aid, d.lid AS lid, substr(e.date, 1, 7) AS month, {WEEK_SQL} AS week,
                         {PLATFORM_SQL} AS platform, {CARD_TOP8_SQL} AS top8, e.ruleset, {LEAGUE_SQL} AS league
                  {field}{only})"""
    return [
        ("agg_field", f"""
            CREATE TABLE agg_field AS
            WITH {conv_cte(opt, only_field)}
            SELECT substr(e.date, 1, 7) AS month, {WEEK_SQL} AS week, d.archetype_id AS aid, {PLATFORM_SQL} AS platform,
                   e.players, COALESCE(d.rank_high <= 8, 0) AS top8, e.country, e.ruleset,
                   COALESCE(e.kind, 'event') AS kind, {LEAGUE_SQL} AS league, {conv} AS conv,
                   COUNT(*) AS decks, COUNT(d.lid) AS lists, COUNT(*) FILTER (WHERE {records}) AS records,
                   COALESCE(SUM({wins}) FILTER (WHERE {records}), 0) AS wins,
                   COALESCE(SUM({losses}) FILTER (WHERE {records}), 0) AS losses
            {field}{only_field}
            GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11""",
         ["CREATE INDEX agg_field_month ON agg_field (month)"]),
        ("agg_events", f"""
            CREATE TABLE agg_events AS
            WITH {conv_cte(opt, only_field)}
            SELECT e.id, substr(e.date, 1, 7) AS month, e.date, {PLATFORM_SQL} AS platform, e.players, e.country,
                   e.ruleset, {LEAGUE_SQL} AS league, {tk} AS tk, {conv} AS conv,
                   COUNT(*) AS decks, COUNT(d.lid) AS lists, COUNT(*) FILTER (WHERE d.source = 'tcdecks') AS tcdecks,
                   COUNT(*) FILTER (WHERE d.rank_high <= 8) AS t8_decks,
                   COUNT(d.lid) FILTER (WHERE d.rank_high <= 8) AS t8_lists,
                   COUNT(*) FILTER (WHERE d.rank_high <= 8 AND d.source = 'tcdecks') AS t8_tcdecks
            {field}{only_field}
            GROUP BY e.id, e.date, e.platform, e.players, e.country, e.ruleset, e.kind, e.name, {tk}""",
         ["CREATE INDEX agg_events_date ON agg_events (date)"]),
        ("agg_cards", f"""
            CREATE TABLE agg_cards AS
            {lists}
            SELECT lists.aid, lists.month, lists.week, dc.board, COALESCE(dc.oracle_id, 'raw:' || dc.raw_name) AS ckey,
                   dc.oracle_id, MIN(COALESCE(c.name, dc.raw_name)) AS name,
                   COUNT(DISTINCT dc.deck_id) AS lists, COUNT(*) AS nrows, SUM(dc.qty) AS copies, lists.platform, lists.top8
            FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid LEFT JOIN cards c ON c.oracle_id = dc.oracle_id
            GROUP BY lists.aid, lists.month, lists.week, dc.board, COALESCE(dc.oracle_id, 'raw:' || dc.raw_name), dc.oracle_id,
                     lists.platform, lists.top8""",
         ["CREATE INDEX agg_cards_aid ON agg_cards (aid, month)"]),
        ("agg_card_lists", f"""
            CREATE TABLE agg_card_lists AS
            {lists}
            SELECT lists.aid, COUNT(DISTINCT dc.deck_id) AS lists,
                   COUNT(DISTINCT dc.deck_id) FILTER (WHERE dc.board = 'main') AS main,
                   COUNT(DISTINCT dc.deck_id) FILTER (WHERE dc.board = 'side') AS side,
                   COUNT(*) FILTER (WHERE dc.board = 'main') AS main_rows,
                   COALESCE(SUM(dc.qty) FILTER (WHERE dc.board = 'main'), 0) AS main_copies,
                   COALESCE(SUM(dc.qty) FILTER (WHERE dc.board = 'side'), 0) AS side_copies,
                   lists.top8, lists.month, lists.platform, dc.oracle_id,
                   CASE WHEN dc.oracle_id IS NULL THEN dc.raw_name END AS raw_name, lists.ruleset, lists.league
            FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid
            GROUP BY lists.aid, lists.top8, lists.month, lists.platform, dc.oracle_id, CASE WHEN dc.oracle_id IS NULL THEN dc.raw_name END,
                     lists.ruleset, lists.league
            ORDER BY lists.month, lists.aid""",
         ["CREATE INDEX agg_card_lists_month ON agg_card_lists (month)",
          "CREATE INDEX agg_card_lists_aid ON agg_card_lists (aid, month)",
          "CREATE INDEX agg_card_lists_card ON agg_card_lists (oracle_id, month)"]),
        ("agg_card_month", f"""
            CREATE TABLE agg_card_month AS
            SELECT SUM(a.lists) AS lists, SUM(a.main) AS main, a.top8, a.month, a.platform, a.oracle_id, c.name,
                   a.ruleset, a.league
            FROM agg_card_lists a LEFT JOIN cards c ON c.oracle_id = a.oracle_id
            WHERE a.oracle_id IS NOT NULL{only_months}
            GROUP BY a.top8, a.month, a.platform, a.oracle_id, c.name, a.ruleset, a.league""",
         ["CREATE INDEX agg_card_month_month ON agg_card_month (month)",
          "CREATE INDEX agg_card_month_card ON agg_card_month (oracle_id, month)"]),
        ("agg_hosers", f"""
            CREATE TABLE agg_hosers AS
            WITH h_in(tag, name) AS (VALUES {hoser_values()}),
            h AS MATERIALIZED (
              SELECT t.tag, t.name, c.oracle_id FROM h_in t
              JOIN cards c ON lower(c.name) = lower(t.name)
            ),
            lists AS MATERIALIZED (
              SELECT d.archetype_id AS aid, d.lid, substr(e.date, 1, 7) AS month, {PLATFORM_SQL} AS platform,
                     {CARD_TOP8_SQL} AS top8, e.ruleset
              {field}{only} AND d.lid IS NOT NULL
            ),
            u AS MATERIALIZED (
              SELECT DISTINCT l.aid, l.month, l.platform, l.top8, l.ruleset, h.tag, h.name, dc.board, l.lid
              FROM lists l JOIN deck_cards dc ON dc.deck_id = l.lid AND dc.board IN ('main', 'side')
              JOIN h ON h.oracle_id = dc.oracle_id
            ),
            agg AS (
              SELECT aid, month, platform, top8, ruleset, tag, name,
                     COUNT(DISTINCT lid) FILTER (WHERE board = 'side') AS side,
                     COUNT(DISTINCT lid) FILTER (WHERE board = 'main') AS main,
                     COUNT(DISTINCT lid) AS "any"
              FROM u
              GROUP BY aid, month, platform, top8, ruleset, tag, name
              UNION ALL
              SELECT aid, month, platform, top8, ruleset, tag, NULL AS name,
                     COUNT(DISTINCT lid) FILTER (WHERE board = 'side') AS side,
                     COUNT(DISTINCT lid) FILTER (WHERE board = 'main') AS main,
                     COUNT(DISTINCT lid) AS "any"
              FROM u
              GROUP BY aid, month, platform, top8, ruleset, tag
            )
            SELECT * FROM agg ORDER BY month, aid""",
         ["CREATE INDEX agg_hosers_month ON agg_hosers (month)"]),
        ("agg_matchups", f"""
            CREATE TABLE agg_matchups AS
            WITH mm AS (
              SELECT substr(e.date, 1, 7) AS month, {PLATFORM_SQL} AS platform, e.players, e.country, e.ruleset,
                     {LEAGUE_SQL} AS league, da.archetype_id AS a, db.archetype_id AS b,
                     CASE WHEN m.winner = m.deck_a THEN 1 WHEN m.winner = m.deck_b THEN -1 ELSE 0 END AS r
              FROM matches m JOIN events e ON e.id = m.event_id
              JOIN decks da ON da.id = m.deck_a JOIN decks db ON db.id = m.deck_b
              WHERE da.archetype_id IS NOT NULL AND db.archetype_id IS NOT NULL
                AND e.duplicate_of IS NULL AND e.replaced_by IS NULL{only_field.replace("d.event_id", "e.id")}
            ),
            sides AS (
              SELECT month, platform, players, country, ruleset, league, a, b, r FROM mm
              UNION ALL SELECT month, platform, players, country, ruleset, league, b, a, -r FROM mm
            )
            SELECT month, platform, players, country, ruleset, league, a, b,
                   COUNT(*) FILTER (WHERE r = 1) AS wins,
                   COUNT(*) FILTER (WHERE r = -1) AS losses,
                   COUNT(*) FILTER (WHERE r = 0) AS draws
            FROM sides
            GROUP BY 1, 2, 3, 4, 5, 6, 7, 8""",
         ["CREATE INDEX agg_matchups_month ON agg_matchups (month)"]),
        ("site_meta", site_meta_sql(opt, points_since), []),
    ]


def _has_attached(con, schema_name):
    return any(r[1] == schema_name for r in con.execute("PRAGMA database_list").fetchall())


def summarize(con, format_name=SCHEMA, times=None, pm_schema="pm"):
    """Build (or rebuild) all derived columns and summary tables in a serving SQLite connection `con`.

    Idempotent: safe to call directly on an already-built serving DB after mutating `decks`/`matches`
    (e.g. in `web/lib/__tests__/summary-parity.test.ts`). Returns `{table: rows}` and fills `times`.
    """
    register_functions(con)
    counts = {}
    times = {} if times is None else times

    # 1. Precomputed columns on decks.
    started = time.monotonic()
    field_columns(con)
    flag_unmatched(con, format_name)
    times["decks"] = time.monotonic() - started

    ce = "ce_cheapest_price" in columns(con, "card_prices")
    opt = optional_columns(con)
    if not has_table(con, "matches"):
        con.execute(_FALLBACK_DDL["matches"])

    # 2. card_keys.
    started = time.monotonic()
    con.execute("DROP TABLE IF EXISTS main.card_keys")
    ck_create, ck_insert, ck_indexes = card_keys_sql(opt)
    con.execute(ck_create)
    con.execute(ck_insert)
    card_slugs(con)
    for stmt in ck_indexes:
        con.execute(stmt)
    counts["card_keys"] = con.execute("SELECT COUNT(*) FROM main.card_keys").fetchone()[0]
    times["card_keys"] = time.monotonic() - started

    # 3. agg_lists (ordered exact Decimal + float sums).
    started = time.monotonic()
    counts["agg_lists"] = _build_agg_lists(con, ce)
    times["agg_lists"] = time.monotonic() - started

    # 4. Core summaries (agg_field, agg_events, agg_cards, agg_card_lists, agg_card_month, agg_hosers, agg_matchups, site_meta).
    for table, create, indexes in summary_sql(opt=opt, points_since=points_since_for(format_name)):
        started = time.monotonic()
        con.execute(f"DROP TABLE IF EXISTS main.{table}")
        con.execute(create)
        for stmt in indexes:
            con.execute(stmt)
        counts[table] = con.execute(f"SELECT COUNT(*) FROM main.{table}").fetchone()[0]
        times[table] = time.monotonic() - started

    # 5. agg_decks and agg_deck_cards.
    started = time.monotonic()
    con.execute("DROP TABLE IF EXISTS main.agg_decks")
    con.execute(AGG_DECKS_DDL)
    con.execute(f"INSERT INTO main.agg_decks {agg_decks_sql(opt)}")
    for stmt in AGG_DECKS_INDEXES:
        con.execute(stmt)
    counts["agg_decks"] = con.execute("SELECT COUNT(*) FROM main.agg_decks").fetchone()[0]
    times["agg_decks"] = time.monotonic() - started

    started = time.monotonic()
    con.execute("DROP TABLE IF EXISTS main.agg_deck_cards")
    con.execute(AGG_DECK_CARDS_DDL)
    con.execute(AGG_DECK_CARDS_INSERT)
    for stmt in AGG_DECK_CARDS_INDEXES:
        con.execute(stmt)
    counts["agg_deck_cards"] = con.execute("SELECT COUNT(*) FROM main.agg_deck_cards").fetchone()[0]
    times["agg_deck_cards"] = time.monotonic() - started

    # 6. Window tables (win_ranges, win_field, win_cards, win_arch).
    started = time.monotonic()
    first, last = window_bounds(con)
    ranges = window_ranges(first, last)
    con.execute("DROP TABLE IF EXISTS main.win_ranges")
    con.execute("CREATE TABLE main.win_ranges (from_m TEXT NOT NULL, to_m TEXT NOT NULL)")
    if ranges:
        con.executemany("INSERT INTO main.win_ranges VALUES (?, ?)", ranges)
    times["win_ranges"] = time.monotonic() - started

    for table, create, indexes in window_sql(ce, opt=opt):
        started = time.monotonic()
        con.execute(f"DROP TABLE IF EXISTS main.{table}")
        con.execute(create)
        for stmt in indexes:
            con.execute(stmt)
        counts[table] = con.execute(f"SELECT COUNT(*) FROM main.{table}").fetchone()[0]
        times[table] = time.monotonic() - started

    # 7. agg_tournaments and agg_typical (with typical_ranges).
    started = time.monotonic()
    con.execute("DROP TABLE IF EXISTS main.agg_tournaments")
    con.execute(tournaments_sql(opt))
    for stmt in TOURNAMENTS_INDEXES:
        con.execute(stmt)
    counts["agg_tournaments"] = con.execute("SELECT COUNT(*) FROM main.agg_tournaments").fetchone()[0]
    times["agg_tournaments"] = time.monotonic() - started

    started = time.monotonic()
    span = TYPICAL_SPAN.get(format_name, TYPICAL_SPAN[SCHEMA])
    typ = typical_ranges(first, last, span, listless_months(con))
    con.execute("DROP TABLE IF EXISTS main.typical_ranges")
    con.execute("CREATE TABLE main.typical_ranges (from_m TEXT NOT NULL, to_m TEXT NOT NULL)")
    if typ:
        con.executemany("INSERT INTO main.typical_ranges VALUES (?, ?)", typ)
    con.execute("DROP TABLE IF EXISTS main.agg_typical")
    con.execute(typical_sql())
    for stmt in TYPICAL_INDEXES:
        con.execute(stmt)
    counts["agg_typical"] = con.execute("SELECT COUNT(*) FROM main.agg_typical").fetchone()[0]
    times["agg_typical"] = time.monotonic() - started

    # 8. Old School's X-points tables and card_rules.
    if format_name == OS_SCHEMA:
        if has_table(con, "card_totals") and has_table(con, "points"):
            for table, create, indexes in xp_sql():
                started = time.monotonic()
                con.execute(f"DROP TABLE IF EXISTS main.{table}")
                con.execute(create)
                for stmt in indexes:
                    con.execute(stmt)
                counts[table] = con.execute(f"SELECT COUNT(*) FROM main.{table}").fetchone()[0]
                times[table] = time.monotonic() - started
        cm_src = pm_schema if (pm_schema and _has_attached(con, pm_schema)) else (None if not has_table(con, "card_rules") else False)
        if cm_src is not False and (cm_src or has_table(con, "cm_prices")):
            if cm_src and any(r[1] == "set_code" for r in con.execute(f"PRAGMA {q(cm_src)}.table_info(printings)").fetchall()):
                pr_src = cm_src
            elif has_table(con, "printings") and "set_code" in columns(con, "printings"):
                pr_src = None
            else:
                pr_src = False
            if pr_src is not False:
                started = time.monotonic()
                con.execute("DROP TABLE IF EXISTS main.card_rules")
                con.execute(card_rules_sql(ce, pm_schema=cm_src, printings_schema=pr_src))
                for stmt in CARD_RULES_INDEXES:
                    con.execute(stmt)
                counts["card_rules"] = con.execute("SELECT COUNT(*) FROM main.card_rules").fetchone()[0]
                times["card_rules"] = time.monotonic() - started

    con.commit()
    return counts


# --- format table copying (Premodern & Old School) -----------------------------------------------

def premodern_cards(con):
    """Keep only Premodern cards in premodern.sqlite (the working store's `cards` holds both formats)."""
    con.execute(f"DELETE FROM cards WHERE premodern IS NULL OR premodern NOT IN {PREMODERN_LEGAL}")
    if has_table(con, "card_prices"):
        con.execute("DELETE FROM card_prices WHERE NOT EXISTS (SELECT 1 FROM cards c WHERE c.oracle_id = card_prices.oracle_id)")


def redact_players(con, path=None):
    """Apply optional taxonomy/redactions.csv to decks.player.

    Supports privacy-preserving `player_sha256` (lowercase 64-hex SHA-256 of `name.strip().lower()`,
    recommended for public repositories so redaction entries never reveal the removed name) as well as
    optional local plaintext `name` / `player` columns. An empty `replacement` clears the name to NULL;
    a non-empty `replacement` sets the corrected name.
    """
    p = Path(path) if path is not None else REDACTIONS_PATH
    if not p.exists() or not has_table(con, "decks") or "player" not in columns(con, "decks"):
        return 0
    lines = [ln for ln in p.read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
    if len(lines) < 2:
        return 0
    by_hash = {}
    by_name = {}
    for row in csv.DictReader(lines):
        repl = (row.get("replacement") or "").strip() or None
        digest = (row.get("player_sha256") or "").strip().lower()
        if digest:
            by_hash[digest] = repl
            continue
        name = (row.get("name") or row.get("player") or "").strip().lower()
        if name:
            by_name[name] = repl
    if not by_hash and not by_name:
        return 0
    changed = 0
    if by_hash:
        distinct = [r[0] for r in con.execute("SELECT DISTINCT player FROM decks WHERE player IS NOT NULL")]
        for raw in distinct:
            h = hashlib.sha256(raw.strip().lower().encode("utf-8")).hexdigest()
            if h in by_hash:
                cur = con.execute("UPDATE decks SET player = ? WHERE player = ?", (by_hash[h], raw))
                changed += cur.rowcount
    for name, repl in by_name.items():
        cur = con.execute(
            "UPDATE decks SET player = ? WHERE player IS NOT NULL AND lower(trim(player)) = ?",
            (repl, name),
        )
        changed += cur.rowcount
    return changed


def _ensure_event_columns(con):
    have = set(columns(con, "events"))
    for col, typ in (("source", "TEXT"), ("source_id", "TEXT"), ("name", "TEXT"), ("date", "TEXT"),
                     ("players", "INTEGER"), ("platform", "TEXT"), ("url", "TEXT"), *ENSURED_EVENT_COLUMNS):
        if col not in have:
            con.execute(f"ALTER TABLE events ADD COLUMN {col} {typ}")


def _populate_event_kinds(con):
    """Ensure events.kind is never NULL in serving databases."""
    if not has_table(con, "events") or "kind" not in columns(con, "events"):
        return
    rows = con.execute("SELECT id, name, platform FROM events WHERE kind IS NULL").fetchall()
    if rows:
        con.executemany("UPDATE events SET kind = ? WHERE id = ?", [(event_kind(n, p), i) for i, n, p in rows])


def _copy_table(lite, dst, table, src_attached=False):
    cols, create, after = table_ddl(lite, table)
    dst.execute(create)
    col_list = ", ".join(map(q, cols))
    if src_attached:
        dst.execute(f"INSERT INTO {q(table)} ({col_list}) SELECT {col_list} FROM src.{q(table)}")
        n = dst.execute(f"SELECT COUNT(*) FROM {q(table)}").fetchone()[0]
    else:
        rows = lite.execute(f"SELECT {col_list} FROM {q(table)}").fetchall()
        if rows:
            dst.executemany(f"INSERT INTO {q(table)} ({col_list}) VALUES ({', '.join(['?'] * len(cols))})", rows)
        n = len(rows)
    for stmt in after:
        dst.execute(stmt)
    return n


def _copy_slim_deck_cards(lite, dst, src_attached=False):
    """Copy deck_cards into the slim WITHOUT ROWID serving schema (dropping set_code and scraper-only indexes)."""
    dst.execute(SERVING_DECK_CARDS_DDL)
    cols = ("deck_id", "board", "raw_name", "qty", "oracle_id")
    col_list = ", ".join(cols)
    if src_attached:
        dst.execute(f"INSERT INTO deck_cards ({col_list}) SELECT {col_list} FROM src.deck_cards")
        return dst.execute("SELECT COUNT(*) FROM deck_cards").fetchone()[0]
    rows = lite.execute(f"SELECT {col_list} FROM deck_cards").fetchall()
    if rows:
        dst.executemany(f"INSERT INTO deck_cards ({col_list}) VALUES (?, ?, ?, ?, ?)", rows)
    return len(rows)


def _populate_slim_prices_and_printings(lite, dst, src_schema=None, create_missing=False):
    """Build slim serving cm_prices, tcg_prices, and printings filtered to ids referenced by dst.card_prices."""
    counts = {}
    cp_cols = set(columns(dst, "card_prices")) if has_table(dst, "card_prices") else set()
    has_cp = bool(cp_cols)

    # 1. cm_prices: only cheapest_cm_id (and ce_cheapest_cm_id if present), dropping avg/avg1/avg7.
    if has_table(lite, "cm_prices") or create_missing:
        dst.execute("DROP TABLE IF EXISTS main.cm_prices")
        dst.execute(SERVING_CM_PRICES_DDL)
        n = 0
        cm_ref_cols = [c for c in ("cheapest_cm_id", "ce_cheapest_cm_id") if c in cp_cols]
        if has_cp and cm_ref_cols and has_table(lite, "cm_prices"):
            cm_ids = " UNION ".join(f"SELECT {c} FROM card_prices WHERE {c} IS NOT NULL" for c in cm_ref_cols)
            src_cm_cols = set(columns(lite, "cm_prices"))
            avg30 = "m.avg30" if "avg30" in src_cm_cols else "NULL"
            if src_schema:
                dst.execute(
                    f"INSERT INTO cm_prices (id_product, date, low, trend, avg30) "
                    f"SELECT m.id_product, m.date, m.low, m.trend, {avg30} "
                    f"FROM {q(src_schema)}.cm_prices m WHERE m.id_product IN ({cm_ids})"
                )
                n = dst.execute("SELECT COUNT(*) FROM cm_prices").fetchone()[0]
            else:
                wanted = {r[0] for r in dst.execute(cm_ids) if r[0] is not None}
                if wanted:
                    avg30_sel = "avg30" if "avg30" in src_cm_cols else "NULL"
                    cm_rows = [
                        r for r in lite.execute(f"SELECT id_product, date, low, trend, {avg30_sel} FROM cm_prices")
                        if r[0] in wanted
                    ]
                    if cm_rows:
                        dst.executemany("INSERT INTO cm_prices (id_product, date, low, trend, avg30) VALUES (?, ?, ?, ?, ?)", cm_rows)
                    n = len(cm_rows)
        counts["cm_prices"] = n

    # 2. tcg_prices: only cheapest_usd_id (and ce_cheapest_usd_id if present).
    if has_table(lite, "tcg_prices") or create_missing:
        dst.execute("DROP TABLE IF EXISTS main.tcg_prices")
        dst.execute(SERVING_TCG_PRICES_DDL)
        n = 0
        tcg_ref_cols = [c for c in ("cheapest_usd_id", "ce_cheapest_usd_id") if c in cp_cols]
        if has_cp and tcg_ref_cols and has_table(lite, "tcg_prices"):
            tcg_ids = " UNION ".join(f"SELECT {c} FROM card_prices WHERE {c} IS NOT NULL" for c in tcg_ref_cols)
            if src_schema:
                dst.execute(
                    f"INSERT INTO tcg_prices (scryfall_id, date, usd) "
                    f"SELECT t.scryfall_id, t.date, t.usd "
                    f"FROM {q(src_schema)}.tcg_prices t WHERE t.scryfall_id IN ({tcg_ids})"
                )
                n = dst.execute("SELECT COUNT(*) FROM tcg_prices").fetchone()[0]
            else:
                wanted = {r[0] for r in dst.execute(tcg_ids) if r[0] is not None}
                if wanted:
                    tcg_rows = [
                        r for r in lite.execute("SELECT scryfall_id, date, usd FROM tcg_prices")
                        if r[0] in wanted
                    ]
                    if tcg_rows:
                        dst.executemany("INSERT INTO tcg_prices (scryfall_id, date, usd) VALUES (?, ?, ?)", tcg_rows)
                    n = len(tcg_rows)
        counts["tcg_prices"] = n

    # 3. printings: only (scryfall_id, set_name) referenced by card_prices.
    if has_table(lite, "printings") or create_missing:
        dst.execute("DROP TABLE IF EXISTS main.printings")
        dst.execute(SERVING_PRINTINGS_DDL)
        n = 0
        pr_ref_cols = [c for c in ("cheapest_id", "cheapest_usd_id", "original_id", "ce_cheapest_id", "ce_cheapest_usd_id") if c in cp_cols]
        if has_cp and pr_ref_cols and has_table(lite, "printings"):
            pr_ids = " UNION ".join(f"SELECT {c} FROM card_prices WHERE {c} IS NOT NULL" for c in pr_ref_cols)
            if src_schema:
                dst.execute(
                    f"INSERT INTO printings (scryfall_id, set_name) "
                    f"SELECT p.scryfall_id, p.set_name "
                    f"FROM {q(src_schema)}.printings p WHERE p.scryfall_id IN ({pr_ids})"
                )
                n = dst.execute("SELECT COUNT(*) FROM printings").fetchone()[0]
            else:
                wanted = {r[0] for r in dst.execute(pr_ids) if r[0] is not None}
                if wanted:
                    p_rows = [
                        r for r in lite.execute("SELECT scryfall_id, set_name FROM printings")
                        if r[0] in wanted
                    ]
                    if p_rows:
                        dst.executemany("INSERT INTO printings (scryfall_id, set_name) VALUES (?, ?)", p_rows)
                    n = len(p_rows)
        counts["printings"] = n

    return counts


def build_premodern(lite, dst, synced_at, src_path=None):
    """Populate Premodern's SITE_TABLES, sync_info, and summaries into SQLite connection `dst`."""
    counts = {}
    slim_tables = {"cm_prices", "tcg_prices", "printings", "deck_cards"}
    attached = False
    if src_path:
        dst.execute("ATTACH DATABASE ? AS src", (f"file:{src_path}?mode=ro",))
        attached = True
    try:
        for table in tables(lite):
            if table in slim_tables:
                continue
            counts[table] = _copy_table(lite, dst, table, src_attached=attached)
        if has_table(lite, "deck_links"):
            _copy_table(lite, dst, "deck_links", src_attached=attached)
        if has_table(lite, "deck_cards"):
            counts["deck_cards"] = _copy_slim_deck_cards(lite, dst, src_attached=attached)

        for table in ("events", "decks", "deck_cards", "cards", "card_prices", "matches"):
            if not has_table(dst, table):
                dst.execute(SERVING_DECK_CARDS_DDL if table == "deck_cards" else _FALLBACK_DDL[table])
        _ensure_event_columns(dst)
        _populate_event_kinds(dst)
        if has_table(lite, "cards") and "oldschool" in columns(lite, "cards"):
            premodern_cards(dst)

        slim_counts = _populate_slim_prices_and_printings(lite, dst, src_schema="src" if attached else None)
        counts.update(slim_counts)
    finally:
        if attached:
            dst.commit()
            dst.execute("DETACH DATABASE src")

    redact_players(dst)
    dst.execute("CREATE TABLE sync_info (synced_at TEXT NOT NULL)")
    dst.execute("INSERT INTO sync_info VALUES (?)", (synced_at,))
    dst.commit()

    t = time.monotonic()
    times = {}
    sums = summarize(dst, SCHEMA, times)
    print("  premodern summaries: " + ", ".join(f"{k} {n} ({times.get(k, 0):.1f} s)" for k, n in sums.items())
          + "; " + ", ".join(f"{k} {v:.1f} s" for k, v in times.items() if k not in sums)
          + f"; {time.monotonic() - t:.1f} s in all")
    return counts


def os_lists(lite, keep):
    """The Old School card lists: (deck_cards rows, list deck ids, unresolved)."""
    if not (has_table(lite, "os_deck_cards") and has_table(lite, "os_deck_fetch")):
        return [], set(), []
    names = dict(lite.execute("SELECT norm_name, oracle_id FROM card_names")) if has_table(lite, "card_names") else {}
    rows = lite.execute(
        f"""SELECT c.deck_id, c.board, c.card, c.qty FROM os_deck_cards c
            JOIN os_deck_fetch f ON f.deck_id = c.deck_id
            JOIN os_decks d ON d.id = c.deck_id JOIN os_events e ON e.id = d.event_id
            WHERE {keep} AND f.status IN ('ok', 'mismatch')
            ORDER BY c.deck_id, c.board, c.card""").fetchall()
    deck_cards, missing = [], {}
    for deck_id, board, card, qty in rows:
        key = norm_card(card)
        oid = names.get(key) or names.get(key.split(" // ")[0])
        if oid is None:
            missing[card] = missing.get(card, 0) + 1
        deck_cards.append((deck_id, board, card, None, qty, oid))
    unresolved = sorted(missing.items(), key=lambda kv: (-kv[1], kv[0]))
    return deck_cards, {r[0] for r in deck_cards}, unresolved


def os_cards(lite, deck_cards):
    """(card columns, cards rows, (price columns, price rows) or []) for oldschool.sqlite."""
    if not has_table(lite, "cards"):
        return [], [], []
    cols = columns(lite, "cards")
    played = {r[5] for r in deck_cards if r[5]}
    legal = ("oldschool IN " + OLD_SCHOOL_LEGAL) if "oldschool" in cols else "0"
    oid = cols.index("oracle_id")
    cards = [r for r in lite.execute(f"SELECT {', '.join(map(q, cols))} FROM cards WHERE {legal} OR oracle_id IN "
                                     f"(SELECT value FROM json_each(?)) ORDER BY oracle_id", (json.dumps(sorted(played)),))]
    ids = {r[oid] for r in cards}
    prices = []
    if has_table(lite, "os_card_prices"):
        price_cols = columns(lite, "os_card_prices")
        rows = [r for r in lite.execute(f"SELECT {', '.join(map(q, price_cols))} FROM os_card_prices") if r[0] in ids]
        if has_table(lite, "os_ce_card_prices"):
            ce = {r[0]: r[1:] for r in lite.execute(
                f"SELECT oracle_id, {', '.join(CE_COLUMNS)} FROM os_ce_card_prices")}
            price_cols = price_cols + [f"ce_{c}" for c in CE_COLUMNS]
            rows = [(*r, *ce.get(r[0], (None,) * len(CE_COLUMNS))) for r in rows]
        prices = (price_cols, rows)
    return cols, cards, prices


def has_oldschool(lite):
    """Whether `lite` has an `os_events` table with at least one row."""
    return has_table(lite, "os_events") and lite.execute("SELECT 1 FROM os_events LIMIT 1").fetchone() is not None


def oldschool(lite, dst, synced_at=None, pm_path=None):
    """Fill `dst` (an empty SQLite connection) with the Old School SITE_TABLES, card_totals, points, and sync_info.

    Returns counts dict (including `lists` and `unresolved`), or None if `os_events` is absent or empty.
    If `pm_path` is provided, ATTACHes it as `pm` to copy `cm_prices`, `tcg_prices`, `printings`.
    """
    if not has_oldschool(lite):
        return None
    synced_at = synced_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    os_cols = columns(lite, "os_events")
    ruleset = "COALESCE(e.ruleset, e.variant)" if "ruleset" in os_cols else "e.variant"
    ev_source = "e.source" if "source" in os_cols else "'tcdecks'"
    deck_source = "d.source" if "source" in columns(lite, "os_decks") else "'tcdecks'"

    # Mirror every non-slim SITE_TABLE schema from `lite` (or fallback DDL for minimal test stores).
    slim_tables = {"cm_prices", "tcg_prices", "printings"}
    table_indexes = {}
    for table in SITE_TABLES:
        if table in slim_tables:
            continue
        if has_table(lite, table):
            _, create, after = table_ddl(lite, table)
            dst.execute(create)
            table_indexes[table] = after
        else:
            dst.execute(_FALLBACK_DDL[table])
            table_indexes[table] = []
    _ensure_event_columns(dst)

    dst.execute("CREATE TABLE card_totals (event_id INTEGER, board TEXT, card TEXT, copies INTEGER, "
                "PRIMARY KEY (event_id, board, card))")
    dst.execute("CREATE TABLE points (card TEXT PRIMARY KEY, points INTEGER)")
    dst.execute("CREATE TABLE sync_info (synced_at TEXT NOT NULL)")
    dst.execute("INSERT INTO sync_info VALUES (?)", (synced_at,))

    keep = OS_KEEP
    deck_cards, listed, unresolved = os_lists(lite, keep)
    card_cols, cards, prices = os_cards(lite, deck_cards)
    label = os_archetype_names(lite, keep)
    names = sorted(set(label.values()))
    aid = {n: i + 1 for i, n in enumerate(names)}

    rows = {
        "archetypes": (["id", "name"], [(i, n) for n, i in aid.items()]),
        "events": (["id", "source", "source_id", "name", "date", "players", "platform", "url", "country", "ruleset", "kind"],
                   [(*r, event_kind(r[3], r[6])) for r in lite.execute(
                       f"""SELECT e.id, {ev_source}, e.source_id, e.name, e.date, e.players, e.platform, e.url,
                                  e.country, {ruleset} FROM os_events e WHERE {keep}""")]),
        "decks": (["id", "source", "source_id", "event_id", "player", "archetype", "rank_text", "rank_low",
                   "rank_high", "url", "has_list", "archetype_id", "archetype_method"],
                  [(*r[:5], label.get(r[5], r[5]), *r[6:10], int(r[0] in listed), aid.get(label.get(r[5])), "label")
                   for r in lite.execute(
                      f"""SELECT d.id, {deck_source}, d.source_id, d.event_id, d.player, d.archetype, d.rank_text,
                                 d.rank_low, d.rank_high, d.url
                          FROM os_decks d JOIN os_events e ON e.id = d.event_id WHERE {keep}""")]),
        "card_totals": (["event_id", "board", "card", "copies"],
                        lite.execute(f"""SELECT t.event_id, t.board, t.card, t.copies FROM os_card_totals t
                                         JOIN os_events e ON e.id = t.event_id WHERE {keep}""").fetchall()
                        if has_table(lite, "os_card_totals") else []),
        "points": (["card", "points"],
                   lite.execute("SELECT card, points FROM os_points").fetchall() if has_table(lite, "os_points") else []),
    }
    if has_table(lite, "deck_cards"):
        rows["deck_cards"] = (["deck_id", "board", "raw_name", "set_code", "qty", "oracle_id"], deck_cards)
    if card_cols:
        rows["cards"] = (card_cols, cards)
    if prices and has_table(lite, "card_prices"):
        rows["card_prices"] = prices
        existing_cp = set(columns(dst, "card_prices"))
        for c in prices[0]:
            if c.startswith("ce_") and c not in existing_cp:
                dst.execute(f"ALTER TABLE card_prices ADD COLUMN {q(c)} {CE_TYPES.get(c[3:], 'REAL')}")

    counts = {}
    for table, (cols, data) in rows.items():
        if data:
            col_list = ", ".join(map(q, cols))
            dst.executemany(f"INSERT INTO {q(table)} ({col_list}) VALUES ({', '.join(['?'] * len(cols))})", data)
        counts[table] = len(data)

    for stmts in table_indexes.values():
        for stmt in stmts:
            dst.execute(stmt)

    redact_players(dst)

    # Copy filtered slim cm_prices, tcg_prices, and printings from attached `pm` (or directly from `lite`).
    pm_attached = _has_attached(dst, "pm")
    own_attach = False
    if not pm_attached and pm_path is not None:
        dst.execute("ATTACH DATABASE ? AS pm", (f"file:{pm_path}?mode=ro",))
        pm_attached = own_attach = True
    try:
        _populate_slim_prices_and_printings(lite, dst, src_schema="pm" if pm_attached else None, create_missing=True)
    finally:
        if own_attach:
            dst.commit()
            dst.execute("DETACH DATABASE pm")

    dst.commit()
    counts["lists"] = len(listed)
    counts["unresolved"] = unresolved
    return counts


# --- atomic file build & orchestration -----------------------------------------------------------

def _open_target(path):
    path = Path(path)
    if path.exists():
        path.unlink()
    con = sqlite3.connect(path)
    con.execute("PRAGMA page_size = 4096")
    con.execute("PRAGMA journal_mode = OFF")
    con.execute("PRAGMA synchronous = OFF")
    con.execute("PRAGMA temp_store = MEMORY")
    con.execute("PRAGMA cache_size = -64000")
    register_functions(con)
    return con


def _slim_target(con):
    """Strip build-only tables/columns/indexes and add serving partial indexes before ANALYZE/VACUUM."""
    con.execute("DROP TABLE IF EXISTS main.deck_links")
    if has_table(con, "deck_cards"):
        dc_sql = con.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'deck_cards'").fetchone()
        dc_cols = columns(con, "deck_cards")
        if "set_code" in dc_cols or not (dc_sql and "WITHOUT ROWID" in dc_sql[0].upper()):
            con.execute("ALTER TABLE deck_cards RENAME TO _deck_cards_old")
            con.execute(SERVING_DECK_CARDS_DDL)
            con.execute(
                "INSERT INTO deck_cards (deck_id, board, raw_name, qty, oracle_id) "
                "SELECT deck_id, board, raw_name, qty, oracle_id FROM _deck_cards_old"
            )
            con.execute("DROP TABLE _deck_cards_old")
    for idx in _DROP_SERVING_INDEXES:
        con.execute(f"DROP INDEX IF EXISTS {q(idx)}")
    # table_ddl names UNIQUE constraints `<table_u_<n>` depending on index_list order: drop all scraper-only
    # UNIQUE(source, source_id) indexes on decks and events regardless of their numeric suffix.
    for (name,) in con.execute(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL "
        "AND (name LIKE 'decks\\_u\\_%' ESCAPE '\\' OR name LIKE 'events\\_u\\_%' ESCAPE '\\')"
    ).fetchall():
        con.execute(f"DROP INDEX IF EXISTS {q(name)}")
    if has_table(con, "events"):
        con.execute("CREATE INDEX IF NOT EXISTS events_same_as ON events (same_as) WHERE same_as IS NOT NULL")
        con.execute("CREATE INDEX IF NOT EXISTS events_replaced_by ON events (replaced_by) WHERE replaced_by IS NOT NULL")


def _finalize_target(con):
    con.commit()
    con.execute("PRAGMA journal_mode = DELETE")
    con.execute("ANALYZE")
    con.execute("VACUUM")
    qc = con.execute("PRAGMA quick_check").fetchone()
    if not qc or qc[0] != "ok":
        raise RuntimeError(f"metasql: PRAGMA quick_check failed: {qc}")
    con.commit()


def _unlink_quiet(path):
    try:
        Path(path).unlink()
    except FileNotFoundError:
        pass


def sync(sqlite_path, out_dir=None):
    """Build `<out_dir>/premodern.sqlite` (and `<out_dir>/oldschool.sqlite` if `os_events` has rows)
    atomically from the working SQLite store at `sqlite_path`. Returns `{table: rows}` for Premodern."""
    started = time.monotonic()
    out = Path(out_dir) if out_dir else default_out_dir()
    out.mkdir(parents=True, exist_ok=True)
    pid = os.getpid()
    pm_tmp = out / f".premodern.{pid}.tmp"
    os_tmp = out / f".oldschool.{pid}.tmp"
    synced_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    lite = sqlite3.connect(f"file:{sqlite_path}?mode=ro", uri=True)
    pm_con = os_con = None
    os_counts = None
    try:
        src_path = Path(sqlite_path).resolve()
        # 1. Build premodern into temp file.
        pm_con = _open_target(pm_tmp)
        counts = build_premodern(lite, pm_con, synced_at, src_path=str(src_path))
        _slim_target(pm_con)
        _finalize_target(pm_con)
        pm_con.close()
        pm_con = None

        # 2. Build oldschool into temp file if os_events exists and has rows (attaching working store `src_path` as `pm`).
        if has_oldschool(lite):
            os_con = _open_target(os_tmp)
            os_con.execute("ATTACH DATABASE ? AS pm", (f"file:{src_path}?mode=ro",))
            try:
                os_counts = oldschool(lite, os_con, synced_at=synced_at)
                t = time.monotonic()
                times = {}
                sums = summarize(os_con, OS_SCHEMA, times, pm_schema="pm")
                print("  oldschool summaries: " + ", ".join(f"{k} {n} ({times.get(k, 0):.1f} s)" for k, n in sums.items())
                      + "; " + ", ".join(f"{k} {v:.1f} s" for k, v in times.items() if k not in sums)
                      + f"; {time.monotonic() - t:.1f} s in all")
            finally:
                os_con.commit()
                os_con.execute("DETACH DATABASE pm")
            _slim_target(os_con)
            _finalize_target(os_con)
            os_con.close()
            os_con = None

        # 3. Atomically swap finished DB(s) into place.
        os.replace(pm_tmp, out / "premodern.sqlite")
        if os_counts is not None:
            os.replace(os_tmp, out / "oldschool.sqlite")
        else:
            _unlink_quiet(out / "oldschool.sqlite")
    except BaseException:
        for c in (os_con, pm_con):
            if c is not None:
                try:
                    c.close()
                except Exception:  # noqa: BLE001
                    pass
        _unlink_quiet(pm_tmp)
        _unlink_quiet(os_tmp)
        raise
    finally:
        lite.close()

    for table, n in counts.items():
        print(f"  {table}: {n} rows")
    if os_counts:
        unresolved = os_counts.pop("unresolved", [])
        print("  oldschool: " + ", ".join(f"{t} {n}" for t, n in os_counts.items()))
        if unresolved:
            print(f"  oldschool: {len(unresolved)} card name(s) in lists without a card: "
                  + ", ".join(f"{n} ({k})" for n, k in unresolved[:20]) + (" …" if len(unresolved) > 20 else ""))
    print(f"metasql: {sum(counts.values())} rows in {time.monotonic() - started:.1f} s -> {out}")
    return counts


# --- Tigris S3 upload ----------------------------------------------------------------------------

def _gzip_and_hash(src_path, dst_gz_path):
    """Stream `src_path` into gzip file `dst_gz_path`, returning (sha256_hex, uncompressed_bytes)."""
    h = hashlib.sha256()
    raw_bytes = 0
    with open(src_path, "rb") as fin, gzip.open(dst_gz_path, "wb", compresslevel=6) as fout:
        while True:
            chunk = fin.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
            raw_bytes += len(chunk)
            fout.write(chunk)
    return h.hexdigest(), raw_bytes


def _read_synced_at(db_path):
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        row = con.execute("SELECT synced_at FROM sync_info LIMIT 1").fetchone()
        if not row or not row[0]:
            raise RuntimeError(f"metasql: {db_path} has no sync_info.synced_at")
        return row[0]
    finally:
        con.close()


def _prune_old_builds(s3, bucket, keep, current_slug):
    """Delete objects under older `builds/<ver>/` prefixes, keeping the latest `keep` versions (plus `current_slug`)."""
    if keep <= 0:
        return []
    by_version = {}
    token = None
    while True:
        kw = {"Bucket": bucket, "Prefix": "builds/"}
        if token:
            kw["ContinuationToken"] = token
        resp = s3.list_objects_v2(**kw)
        for obj in resp.get("Contents") or []:
            key = obj["Key"]
            parts = key.split("/")
            if len(parts) >= 3 and parts[0] == "builds" and parts[1]:
                by_version.setdefault(parts[1], []).append(key)
        if not resp.get("IsTruncated"):
            break
        token = resp.get("NextContinuationToken")
    versions = sorted(by_version, reverse=True)
    kept = set(versions[:keep]) | {current_slug}
    deleted = []
    to_delete = [k for v, keys in by_version.items() if v not in kept for k in keys]
    for i in range(0, len(to_delete), 1000):
        batch = to_delete[i:i + 1000]
        s3.delete_objects(Bucket=bucket, Delete={"Objects": [{"Key": k} for k in batch]})
        deleted.extend(batch)
    return deleted


def upload_dir(out_dir, keep=3, client=None):
    """Gzip and upload built serving DBs in `out_dir` to Tigris S3, upload `latest.json` last, and prune old builds."""
    out = Path(out_dir)
    pm_path = out / "premodern.sqlite"
    if not pm_path.exists():
        raise FileNotFoundError(f"metasql: {pm_path} does not exist")

    bucket = os.environ.get("BUCKET_NAME") or os.environ.get("META_BUCKET")
    if not bucket:
        raise SystemExit("metasql: BUCKET_NAME (or META_BUCKET) is not set")

    if client is None:
        import boto3
        client = boto3.client(
            "s3",
            endpoint_url=os.environ.get("AWS_ENDPOINT_URL_S3") or None,
            region_name=os.environ.get("AWS_REGION", "auto"),
        )

    synced_at = _read_synced_at(pm_path)
    version_slug = re.sub(r"[^0-9A-Za-z]+", "", synced_at)
    targets = [(SCHEMA, pm_path)]
    os_path = out / "oldschool.sqlite"
    if os_path.exists():
        targets.append((OS_SCHEMA, os_path))

    files = {}
    with tempfile.TemporaryDirectory(prefix="metasql-upload-") as tmp:
        for fmt, path in targets:
            gz_path = Path(tmp) / f"{fmt}.sqlite.gz"
            sha256, raw_bytes = _gzip_and_hash(path, gz_path)
            key = f"builds/{version_slug}/{fmt}.sqlite.gz"
            client.upload_file(str(gz_path), bucket, key, ExtraArgs={"ContentType": "application/gzip"})
            files[fmt] = {"key": key, "sha256": sha256, "bytes": raw_bytes}
            print(f"  uploaded {key} ({gz_path.stat().st_size / 2**20:.1f} MB gz, {raw_bytes / 2**20:.1f} MB raw)")

    manifest = {"version": synced_at, "synced_at": synced_at, "files": files}
    client.put_object(
        Bucket=bucket,
        Key="latest.json",
        Body=json.dumps(manifest, indent=2).encode("utf-8"),
        ContentType="application/json",
        CacheControl="no-cache",
    )
    print(f"  uploaded latest.json (version {synced_at})")

    try:
        pruned = _prune_old_builds(client, bucket, keep, version_slug)
        if pruned:
            print(f"  pruned {len(pruned)} old build object(s)")
    except Exception as exc:  # noqa: BLE001
        print(f"  warning: failed to prune old builds: {exc}")
    return manifest


def annotate(sqlite_path):
    """Derive the event columns the site filters on (country, kind, a platform inferred from the
    name: scraper/geo.py annotate) in the SQLite file."""
    lite = sqlite3.connect(sqlite_path, timeout=60)
    try:
        if has_table(lite, "events") and "kind" in columns(lite, "events"):
            geo.annotate(lite)
    finally:
        lite.close()


def main(sqlite_path, out_dir=None, upload=False):
    annotate(sqlite_path)
    out = Path(out_dir) if out_dir else default_out_dir()
    counts = sync(sqlite_path, out)
    if upload or os.environ.get("META_UPLOAD") == "1":
        upload_dir(out)
    return counts
