"""SQLite working store schema and migrations."""
import sqlite3

from .fetch import DATA_DIR
from .util import fix_c1

DB_PATH = DATA_DIR / "premodern.sqlite"

# Columns of card_prices and os_card_prices (one row per card; see the comment in SCHEMA).
CARD_PRICE_COLUMNS = """
    oracle_id         TEXT PRIMARY KEY REFERENCES cards(oracle_id),
    date              TEXT,
    original_id       TEXT REFERENCES printings(scryfall_id),
    original_cm_id    INTEGER,
    original_price    REAL,          -- COALESCE(trend, low)
    original_trend    REAL,
    cheapest_id       TEXT REFERENCES printings(scryfall_id),
    cheapest_cm_id    INTEGER,
    cheapest_price    REAL,
    cheapest_trend    REAL,
    usd_date          TEXT,          -- date of the Scryfall bulk file the USD prices came from
    original_tcg_id   INTEGER,
    original_usd      REAL,
    cheapest_usd_id   TEXT REFERENCES printings(scryfall_id),
    cheapest_usd_tcg_id INTEGER,
    cheapest_usd      REAL
"""

SCHEMA = """
CREATE TABLE IF NOT EXISTS cards (
    oracle_id     TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    mana_cost     TEXT,
    cmc           REAL,
    type_line     TEXT,
    colors        TEXT,
    premodern     TEXT,            -- legal / banned / not_legal
    oldschool     TEXT,            -- legal / restricted / banned / not_legal: best of its printings
    image_small   TEXT,
    image_normal  TEXT,
    scryfall_uri  TEXT,
    artist        TEXT             -- of the original printing (credited next to its art)
);
-- Every name a card can appear under (full name, each face, ASCII-folded), normalised.
CREATE TABLE IF NOT EXISTS card_names (
    norm_name     TEXT PRIMARY KEY,
    oracle_id     TEXT NOT NULL REFERENCES cards(oracle_id)
);
CREATE TABLE IF NOT EXISTS printings (
    scryfall_id   TEXT PRIMARY KEY,
    oracle_id     TEXT NOT NULL REFERENCES cards(oracle_id),
    set_code      TEXT,
    set_name      TEXT,
    released_at   TEXT,
    cardmarket_id INTEGER,
    tcgplayer_id  INTEGER,
    image_normal  TEXT,
    eur           REAL,
    usd           REAL          -- TCGplayer market price (non-foil) as published by Scryfall
);
CREATE INDEX IF NOT EXISTS printings_oracle ON printings(oracle_id);
CREATE INDEX IF NOT EXISTS printings_cm ON printings(cardmarket_id);
-- Per card, two currencies with the same rule each: the original printing's price and the
-- cheapest printing's price, with the marketplace product ids. EUR columns come from the latest
-- Cardmarket price guide (trend, else low); USD columns from TCGplayer's market price as published
-- in Scryfall's bulk file (printings.usd). Rebuilt by cards.update_card_prices: card_prices with
-- every tournament-legal printing (Premodern), os_card_prices with old-frame printings only (Old
-- School; cards.OLD_SCHOOL_PRINTINGS).
CREATE TABLE IF NOT EXISTS card_prices (CARD_PRICE_COLUMNS);
CREATE TABLE IF NOT EXISTS os_card_prices (CARD_PRICE_COLUMNS);
CREATE TABLE IF NOT EXISTS os_ce_card_prices (CARD_PRICE_COLUMNS);  -- os_card_prices plus CE/IE printings
-- TCGplayer market price per printing on each cards run (Scryfall carries only
-- today's price, so USD history exists from the first snapshot on).
CREATE TABLE IF NOT EXISTS tcg_prices (
    date          TEXT NOT NULL,
    scryfall_id   TEXT NOT NULL,
    usd           REAL,
    PRIMARY KEY (date, scryfall_id)
);
-- Daily Cardmarket price guide rows, for the printings in `printings` only.
CREATE TABLE IF NOT EXISTS cm_prices (
    date          TEXT NOT NULL,
    id_product    INTEGER NOT NULL,
    low           REAL, trend REAL, avg REAL, avg1 REAL, avg7 REAL, avg30 REAL,
    PRIMARY KEY (date, id_product)
);

CREATE TABLE IF NOT EXISTS events (
    id            INTEGER PRIMARY KEY,
    source        TEXT NOT NULL,   -- tcdecks / mtgtop8 / mtgo (mtgo.com) / topdeck (TopDeck.gg)
    source_id     TEXT NOT NULL,
    name          TEXT,
    date          TEXT,            -- YYYY-MM-DD
    players       INTEGER,
    platform      TEXT,            -- paper / mtgo / webcam
    url           TEXT,
    UNIQUE (source, source_id)
);
CREATE TABLE IF NOT EXISTS decks (
    id            INTEGER PRIMARY KEY,
    source        TEXT NOT NULL,
    source_id     TEXT NOT NULL,
    event_id      INTEGER REFERENCES events(id),
    player        TEXT,
    archetype     TEXT,            -- label given by the source
    rank_text     TEXT,            -- as shown: "3", "3-4", "5-8"
    rank_low      INTEGER,
    rank_high     INTEGER,
    url           TEXT,
    has_list      INTEGER DEFAULT 0,
    UNIQUE (source, source_id)
);
CREATE INDEX IF NOT EXISTS decks_event ON decks(event_id);
CREATE INDEX IF NOT EXISTS events_date ON events(date);
CREATE TABLE IF NOT EXISTS deck_cards (
    deck_id       INTEGER NOT NULL REFERENCES decks(id),
    board         TEXT NOT NULL,   -- main / side
    raw_name      TEXT NOT NULL,
    set_code      TEXT,
    qty           INTEGER NOT NULL,
    oracle_id     TEXT REFERENCES cards(oracle_id),
    PRIMARY KEY (deck_id, board, raw_name)
);
CREATE INDEX IF NOT EXISTS deck_cards_oracle ON deck_cards(oracle_id);
-- Shared archetype list (taxonomy/*.csv). decks.archetype stays the source's label.
CREATE TABLE IF NOT EXISTS archetypes (
    id            INTEGER PRIMARY KEY,
    name          TEXT NOT NULL UNIQUE,
    macro         TEXT             -- aggro / tempo / midrange / control / combo / other
);
-- Ban list changes from taxonomy/bans.csv (shown as markers on charts).
CREATE TABLE IF NOT EXISTS bans (
    card          TEXT NOT NULL,
    oracle_id     TEXT REFERENCES cards(oracle_id),
    change        TEXT NOT NULL,   -- banned / unbanned
    date          TEXT NOT NULL,   -- announcement date, YYYY-MM-DD
    source        TEXT,
    PRIMARY KEY (card, date)
);
-- The official ban and watch lists as premodernmagic.com shows them today, no dates (scraper/banlist.py).
CREATE TABLE IF NOT EXISTS ban_list (
    card          TEXT NOT NULL,       -- as premodernmagic.com writes it
    oracle_id     TEXT REFERENCES cards(oracle_id),
    list          TEXT NOT NULL,       -- banned / watched
    fetched       TEXT NOT NULL,       -- YYYY-MM-DD
    source        TEXT,
    PRIMARY KEY (list, card)
);
-- tcdecks deck <-> mtgtop8 deck for the same player at the same event.
CREATE TABLE IF NOT EXISTS deck_links (
    tc_deck_id    INTEGER NOT NULL REFERENCES decks(id),
    t8_deck_id    INTEGER NOT NULL REFERENCES decks(id),
    method        TEXT,
    PRIMARY KEY (tc_deck_id, t8_deck_id)
);
CREATE INDEX IF NOT EXISTS deck_links_t8 ON deck_links(t8_deck_id);
-- mtgo.com deck <-> the MTGTop8 / tcdecks deck of the same player in a copy of its event (scraper/mtgo.py).
CREATE TABLE IF NOT EXISTS mtgo_links (
    mtgo_deck_id  INTEGER NOT NULL REFERENCES decks(id),
    deck_id       INTEGER NOT NULL REFERENCES decks(id),
    method        TEXT,
    PRIMARY KEY (mtgo_deck_id, deck_id)
);
-- TopDeck.gg deck <-> the tcdecks / MTGTop8 deck of the same player in a copy of its event (scraper/topdeck.py).
CREATE TABLE IF NOT EXISTS topdeck_links (
    topdeck_deck_id INTEGER NOT NULL REFERENCES decks(id),
    deck_id       INTEGER NOT NULL REFERENCES decks(id),
    method        TEXT,
    PRIMARY KEY (topdeck_deck_id, deck_id)
);
-- One match of an event with round pairings (TopDeck.gg: scraper/topdeck.py) between two of its decks.
-- Rows are added, or corrected in place (same event, round and table); a refresh never clears them.
-- They go only with a deck that leaves its event's standings. Byes are not matches and are not stored.
CREATE TABLE IF NOT EXISTS matches (
    id            INTEGER PRIMARY KEY,
    event_id      INTEGER NOT NULL REFERENCES events(id),
    round         INTEGER NOT NULL,  -- 1, 2, … the Swiss rounds, then the top-cut rounds in order
    round_label   TEXT,              -- as the source names it: "3", "Top 8", "Finals"
    table_no      INTEGER NOT NULL,
    deck_a        INTEGER NOT NULL REFERENCES decks(id),
    deck_b        INTEGER NOT NULL REFERENCES decks(id),
    winner        INTEGER REFERENCES decks(id),  -- deck_a or deck_b; NULL for a draw
    top_cut       INTEGER NOT NULL DEFAULT 0,    -- 1 in a top-cut (playoff) round
    UNIQUE (event_id, round, table_no)
);
CREATE INDEX IF NOT EXISTS matches_deck_a ON matches(deck_a);
CREATE INDEX IF NOT EXISTS matches_deck_b ON matches(deck_b);
""".replace("CARD_PRICE_COLUMNS", CARD_PRICE_COLUMNS)


# Columns added after the first schema; ALTER TABLE them into older databases.
MIGRATIONS = {
    "cards": {
        # The card's first regular printing; image_small/image_normal show this printing.
        "original_id": "TEXT",
        "reserved": "INTEGER",  # on Wizards' Reserved List (never reprinted)
        # Artist of the original printing; Scryfall asks for the artist name next to art crops.
        "artist": "TEXT",
        # Legality in Scryfall's Old School 93/94 list (`cards` holds every card legal in either format).
        "oldschool": "TEXT",
    },
    "printings": {
        "set_type": "TEXT",
        "collector_number": "TEXT",
        "promo": "INTEGER",
        "digital": "INTEGER",
        "oversized": "INTEGER",
        "tcgplayer_id": "INTEGER",
        # This printing's Old School legality (Scryfall's is per printing: old-frame printings only).
        "oldschool": "TEXT",
    },
    "card_prices": {
        "usd_date": "TEXT",
        "original_tcg_id": "INTEGER",
        "original_usd": "REAL",
        "cheapest_usd_id": "TEXT",
        "cheapest_usd_tcg_id": "INTEGER",
        "cheapest_usd": "REAL",
    },
    "events": {
        # An MTGTop8 event that is the same tournament as a tcdecks event.
        "same_as": "INTEGER REFERENCES events(id)",
        "country": "TEXT",  # from the location in the event name (scraper/geo.py)
        # league (MTGO league 5-0 lists, no standings) / challenge (MTGO Challenge) / event
        # (scraper/geo.py event_kind, from the name)
        "kind": "TEXT",
        # The event this one repeats when its source lists one tournament twice (scraper/link.py
        # find_duplicates); the copy is left out of the field and the event lists.
        "duplicate_of": "INTEGER REFERENCES events(id)",
        # A copy (MTGTop8, tcdecks) of an mtgo.com event: that event, which counts in the field instead
        # (scraper/mtgo.py link). Unlike duplicate_of, the copy comes from another source.
        "replaced_by": "INTEGER REFERENCES events(id)",
        # mtgo.com events: 1 when every player's list and match record is published (the win rates use
        # only these; a Challenge 32 with more than 32 players publishes the top 32 only), else 0.
        # TopDeck.gg events: 1 when every player has a record and at least 80% a list (scraper/topdeck.py).
        "all_records": "INTEGER",
    },
    "archetypes": {
        # One-sentence description shown on the archetype page (taxonomy/archetypes.csv).
        "summary": "TEXT",
    },
    "decks": {
        "archetype_id": "INTEGER REFERENCES archetypes(id)",  # canonical archetype
        "variant": "TEXT",  # MTGTop8's finer label, when it differs from the archetype
        # How archetype_id was decided: tcdecks / linked / label / alias / cards
        "archetype_method": "TEXT",
        # Match record (mtgo.com and TopDeck.gg decks: Swiss and playoff matches, byes not counted); NULL elsewhere.
        "wins": "INTEGER",
        "losses": "INTEGER",
        "draws": "INTEGER",  # TopDeck.gg only (mtgo.com's records have no draws)
    },
}


# Indexes on columns that MIGRATIONS add: created after the migrations, so a brand-new database
# (no snapshot) initialises too.
LATE_INDEXES = (
    "CREATE INDEX IF NOT EXISTS decks_archetype ON decks(archetype_id)",
    # cards.resolve_names updates and counts deck_cards by raw_name for every name it cannot match; without
    # this each was a full scan of the table, ~9 minutes per call on the Fly refresh machine (17 Nov 2026),
    # and the mtgo/topdeck/report steps call it once per month.
    "CREATE INDEX IF NOT EXISTS deck_cards_raw ON deck_cards(raw_name)",
)


def has_table(con, name):
    """Whether the SQLite store has table `name`."""
    return con.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)).fetchone() is not None


def columns(con, table):
    """The column names of `table`, in order ([] when there is no such table)."""
    quoted = '"' + table.replace('"', '""') + '"'
    return [r[1] for r in con.execute(f"PRAGMA table_info({quoted})")]  # (cid, name, type, …)


def add_columns(con, migrations):
    """Add the columns of `migrations` ({table: {column: declaration}}) that a table lacks, in order; a table the store
    does not have is skipped. The one way columns are added: MIGRATIONS here, oldschool.OS_MIGRATIONS for os_*."""
    for table, cols in migrations.items():
        have = columns(con, table)
        if not have:
            continue
        for col, decl in cols.items():
            if col not in have:
                con.execute(f"ALTER TABLE {table} ADD COLUMN {col} {decl}")


def init(con):
    """Create the schema, add migrated columns to older databases, then the late indexes."""
    con.executescript(SCHEMA)
    # Old School cards used to have their own table; they are in `cards` now (legality `oldschool`).
    con.execute("DROP TABLE IF EXISTS os_cards")
    add_columns(con, MIGRATIONS)
    for statement in LATE_INDEXES:
        con.execute(statement)
    repair_names(con)
    con.commit()


def repair_names(con):
    """Fix player and event names stored with cp1252 control characters (util.fix_c1). Cheap: a few rows."""
    for table, col in (("decks", "player"), ("events", "name"), ("os_decks", "player"), ("os_events", "name")):
        if not has_table(con, table):
            continue
        rows = [(fix_c1(v), i) for i, v in con.execute(f"SELECT rowid, {col} FROM {table} WHERE {col} IS NOT NULL")
                if v != fix_c1(v)]
        con.executemany(f"UPDATE {table} SET {col} = ? WHERE rowid = ?", rows)


def connect():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=60)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode = WAL")
    con.execute("PRAGMA foreign_keys = ON")
    init(con)
    return con


def upsert_event(con, source, source_id, **fields):
    cols = ["source", "source_id", *fields]
    con.execute(
        f"INSERT INTO events ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))}) "
        f"ON CONFLICT(source, source_id) DO UPDATE SET "
        + ", ".join(f"{c} = COALESCE(excluded.{c}, {c})" for c in fields),
        [source, source_id, *fields.values()],
    )
    return con.execute("SELECT id FROM events WHERE source = ? AND source_id = ?",
                       (source, source_id)).fetchone()[0]


def upsert_deck(con, source, source_id, **fields):
    cols = ["source", "source_id", *fields]
    con.execute(
        f"INSERT INTO decks ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))}) "
        f"ON CONFLICT(source, source_id) DO UPDATE SET "
        + ", ".join(f"{c} = excluded.{c}" for c in fields),
        [source, source_id, *fields.values()],
    )
    return con.execute("SELECT id FROM decks WHERE source = ? AND source_id = ?",
                       (source, source_id)).fetchone()[0]


def compact(con):
    """Fold the WAL into the main file and shrink it, ready to copy or upload."""
    con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    con.execute("VACUUM")
    con.execute("PRAGMA journal_mode = DELETE")
