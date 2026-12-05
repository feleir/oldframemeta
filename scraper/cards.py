"""Card data from Scryfall bulk files, EUR prices from Cardmarket's public price guide and USD
prices (TCGplayer market price) from the same Scryfall bulk file.

One card table serves both formats: every card legal or banned in Premodern (`cards.premodern`)
or Old School (`cards.oldschool`), with its printings legal in either. Prices are kept per format
because Old School allows old-frame printings only (`printings.oldschool`, update_card_prices)."""
import gzip
import json
import re
import time
from datetime import date, timedelta

from .fetch import DATA_DIR
from .util import norm_card

SCRYFALL_BULK_PAGE = "https://scryfall.com/docs/api/bulk-data"
CM_PRICE_GUIDE = ("https://downloads.s3.cardmarket.com/productCatalog/priceGuide/"
                  "price_guide_1.json")

BULK_DIR = DATA_DIR / "bulk"


def latest_bulk_url(fetcher, kind="default-cards"):
    # api.scryfall.com is not reachable from every environment, so read the
    # current file URL from the public docs page instead.
    html = fetcher.get_text(SCRYFALL_BULK_PAGE, cache=False)
    m = re.search(rf"https://data\.scryfall\.io/{kind}/{kind}-\d+\.jsonl\.gz", html)
    if not m:
        raise RuntimeError(f"no {kind} bulk URL found on {SCRYFALL_BULK_PAGE}")
    return m.group(0)


def _price(value):
    return float(value) if value else None


# The legalities that put a card in each format (Scryfall's; "restricted" is Old School's alone). The one
# definition: SQL lists come from it through sql_in (metasql's PREMODERN_LEGAL, OLD_SCHOOL_PRINTINGS below).
PREMODERN_LEGAL = ("legal", "banned")
OLD_SCHOOL_LEGAL = ("legal", "restricted", "banned")


def sql_in(values):
    """A tuple of plain words as an SQL list for IN: ('legal', 'banned')."""
    return "(" + ", ".join("'" + v.replace("'", "''") + "'" for v in values) + ")"


# Printing columns in load order. Upserted, never INSERT OR REPLACE: REPLACE deletes the old row first,
# and with foreign keys on (db.connect) every delete of a printing scans card_prices, os_card_prices and
# os_ce_card_prices, whose original_id / cheapest_id / cheapest_usd_id reference it without an index.
# That made the weekly load take ~50 minutes on the Fly refresh machine (Nov 2026); the upsert updates
# the row in place and checks nothing in the child tables.
PRINTING_COLUMNS = ("scryfall_id", "oracle_id", "set_code", "set_name", "released_at", "cardmarket_id",
                    "tcgplayer_id", "image_normal", "eur", "usd", "set_type", "collector_number", "promo",
                    "digital", "oversized", "oldschool")
UPSERT_PRINTING = (
    f"INSERT INTO printings ({', '.join(PRINTING_COLUMNS)}) VALUES ({','.join('?' * len(PRINTING_COLUMNS))}) "
    "ON CONFLICT(scryfall_id) DO UPDATE SET " + ", ".join(f"{c} = excluded.{c}" for c in PRINTING_COLUMNS[1:]))

PROGRESS_EVERY = 10_000


class Steps:
    """Prints each step's elapsed time (the Fly logs show where a slow load spends it)."""

    def __init__(self, name):
        self.name, self.started = name, time.monotonic()
        self.last = self.started

    def done(self, step):
        now = time.monotonic()
        print(f"{self.name}: {step} ({now - self.last:.1f} s)", flush=True)
        self.last = now

    def total(self):
        return time.monotonic() - self.started


def load_scryfall(fetcher, con):
    """Load every card legal or banned in Premodern or Old School, with its printings legal in either."""
    steps = Steps("scryfall")
    url = latest_bulk_url(fetcher)
    path = BULK_DIR / url.rsplit("/", 1)[1]
    if not path.exists():
        fetcher.download(url, path)
        steps.done(f"downloaded {path.name}")
    cards, names, printings = {}, {}, []
    best = {}  # oracle id -> [premodern, oldschool]: the card's legality is its best printing's
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for i, line in enumerate(f, 1):
            if i % PROGRESS_EVERY == 0:
                print(f"scryfall: read {i} rows of {path.name}, {len(printings)} printings kept", flush=True)
            c = json.loads(line)
            legal = c.get("legalities", {})
            # Premodern legality is the card's; Old School's is the printing's (old-frame printings only).
            premodern, oldschool = legal.get("premodern"), legal.get("oldschool")
            if premodern not in PREMODERN_LEGAL and oldschool not in OLD_SCHOOL_LEGAL:
                continue
            oid = c.get("oracle_id") or c["card_faces"][0]["oracle_id"]
            images = c.get("image_uris") or (c.get("card_faces") or [{}])[0].get("image_uris") or {}
            if oid not in cards:
                cards[oid] = [oid, c["name"], c.get("mana_cost"), c.get("cmc"), c.get("type_line"),
                              "".join(c.get("colors") or []), premodern, oldschool, images.get("small"),
                              images.get("normal"), c.get("scryfall_uri"), int(c.get("reserved", False)),
                              _artist(c)]
                best[oid] = [premodern, oldschool]
            else:
                b = best[oid]
                b[0] = premodern if premodern in PREMODERN_LEGAL and b[0] not in PREMODERN_LEGAL else b[0]
                b[1] = oldschool if oldschool in OLD_SCHOOL_LEGAL and b[1] not in OLD_SCHOOL_LEGAL else b[1]
            for n in [c["name"], *(face["name"] for face in c.get("card_faces") or [])]:
                names.setdefault(norm_card(n), oid)
            printings.append((c["id"], oid, c["set"], c["set_name"], c["released_at"],
                              c.get("cardmarket_id"), c.get("tcgplayer_id"), images.get("normal"),
                              _price(c["prices"].get("eur")), _price(c["prices"].get("usd")),
                              c.get("set_type"), c.get("collector_number"), int(c.get("promo", False)),
                              int(c.get("digital", False)), int(c.get("oversized", False)), oldschool,
                              images.get("small"), _artist(c)))
    steps.done(f"read {path.name}: {len(printings)} printings")
    for oid, row in cards.items():
        row[6], row[7] = best[oid]
    con.executemany(
        "INSERT INTO cards (oracle_id, name, mana_cost, cmc, type_line, colors, premodern, oldschool, "
        "image_small, image_normal, scryfall_uri, reserved, artist) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) "
        "ON CONFLICT(oracle_id) DO UPDATE SET name = excluded.name, mana_cost = excluded.mana_cost, "
        "cmc = excluded.cmc, type_line = excluded.type_line, colors = excluded.colors, "
        "premodern = excluded.premodern, oldschool = excluded.oldschool, scryfall_uri = excluded.scryfall_uri, "
        "reserved = excluded.reserved", cards.values())
    steps.done(f"{len(cards)} cards")
    # card_names is referenced by nothing, so REPLACE costs no foreign key scan here.
    con.executemany("INSERT OR REPLACE INTO card_names VALUES (?,?)", names.items())
    steps.done(f"{len(names)} names")
    for i in range(0, len(printings), PROGRESS_EVERY):
        con.executemany(UPSERT_PRINTING, [p[:-2] for p in printings[i:i + PROGRESS_EVERY]])
        print(f"scryfall: wrote {min(i + PROGRESS_EVERY, len(printings))} of {len(printings)} printings", flush=True)
    steps.done(f"{len(printings)} printings")
    set_originals(con, {p[0]: (p[-2], p[-1]) for p in printings})
    steps.done("original printings")
    snapshot_usd(con, bulk_date(url))
    prune_tcg_prices(con)
    con.commit()
    steps.done("USD snapshot and card prices")
    n_os = sum(1 for r in cards.values() if r[7] in OLD_SCHOOL_LEGAL)
    print(f"scryfall: {len(cards)} cards ({n_os} in Old School), {len(printings)} printings, {len(names)} names "
          f"in {steps.total():.1f} s", flush=True)


def bulk_date(url):
    """The day of a Scryfall bulk file, from its name (default-cards-20261030090546.jsonl.gz)."""
    m = re.search(r"-(\d{4})(\d{2})(\d{2})\d{6}\.jsonl\.gz$", url)
    return f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else date.today().isoformat()


def snapshot_usd(con, day):
    """Keep today's TCGplayer market price (printings.usd) per printing, then rebuild card_prices."""
    con.execute("INSERT OR REPLACE INTO tcg_prices (date, scryfall_id, usd) "
                "SELECT ?, scryfall_id, usd FROM printings WHERE usd IS NOT NULL", (day,))
    con.commit()
    update_card_prices(con)
    n = con.execute("SELECT COUNT(*) FROM tcg_prices WHERE date = ?", (day,)).fetchone()[0]
    print(f"tcgplayer (via scryfall): {n} USD prices for {day}")


def _artist(c):
    """The printing's artist (Scryfall puts a double-faced card's on its faces)."""
    return c.get("artist") or (c.get("card_faces") or [{}])[0].get("artist")


# A card's "original" is its first printing in a regular set: not a promo, a digital-only
# or oversized card, or a special product (World Championship decks, From the Vault…).
ORIGINAL_SET_TYPES = ("core", "expansion", "starter")


def set_originals(con, originals):
    """Point every card at its original printing and show that printing's images and artist.

    `originals` maps scryfall_id to (small image, artist) of each printing.
    """
    rows = con.execute(f"""
        SELECT oracle_id, scryfall_id, image_normal FROM (
            SELECT p.*, ROW_NUMBER() OVER (
                PARTITION BY oracle_id
                ORDER BY set_type IN ({",".join("?" * len(ORIGINAL_SET_TYPES))}) DESC, released_at,
                         CAST(collector_number AS INTEGER), collector_number) rn
            FROM printings p WHERE NOT digital AND NOT oversized AND NOT promo
        ) WHERE rn = 1""", ORIGINAL_SET_TYPES).fetchall()
    con.executemany(
        "UPDATE cards SET original_id = ?, image_normal = COALESCE(?, image_normal), "
        "image_small = COALESCE(?, image_small), artist = COALESCE(?, artist) WHERE oracle_id = ?",
        [(sid, normal, *originals.get(sid, (None, None)), oid) for oid, sid, normal in rows])


# Printings you can't play in a tournament never count as "cheapest": gold-bordered World
# Championship decks and Pro Tour Collector Sets, square-cornered Collectors' Edition,
# 30th Anniversary Edition (all "memorabilia" on Scryfall) and Un-sets.
NOT_TOURNAMENT_LEGAL = ("memorabilia", "funny")


# Old School decks play old-frame printings only. Scryfall's Old School legality is per printing
# and says which: Alpha to the early 2000s, reprints such as Revised, Fourth Edition and Chronicles
# included (Eternal Central's rule), later reprints not. Swedish rules allow original printings
# only, so a Swedish deck costs more than the site shows.
OLD_SCHOOL_PRINTINGS = f"p.oldschool IN {sql_in(OLD_SCHOOL_LEGAL)}"
# A card outside Old School with no such printing (a Force of Will in a local-rules event) takes
# any printing, as in Premodern.
OLD_SCHOOL_ALLOWED = (f"({OLD_SCHOOL_PRINTINGS} OR NOT EXISTS (SELECT 1 FROM printings p2 "
                      f"WHERE p2.oracle_id = p.oracle_id AND p2.oldschool IN {sql_in(OLD_SCHOOL_LEGAL)}))")

# (table, condition on the printings that may be a card's cheapest one) per format.
# Collectors' Edition and International Edition (1993, square corners, gold-bordered backs) are
# not tournament legal by Wizards' rules, but many Old School events allow them, and they cost a
# fraction of Alpha/Beta/Unlimited Power. os_ce_card_prices counts them; the site lets the reader
# choose (web/lib/formats.ts collectorsEdition).
COLLECTORS_EDITION = ("ced", "cei")

# (table, condition on the printings that may be a card's cheapest one, sets allowed although
# not tournament legal) per format and price basis.
PRICE_TABLES = (
    ("card_prices", "1 = 1", ()),
    ("os_card_prices", OLD_SCHOOL_ALLOWED, ()),
    ("os_ce_card_prices", OLD_SCHOOL_ALLOWED, COLLECTORS_EDITION),
)


# A Cardmarket trend counts only when it is at least half the lowest listing (update_card_prices).
TREND_OK = "(cm.trend IS NOT NULL AND cm.low IS NOT NULL AND cm.trend >= cm.low * 0.5)"


def update_card_prices(con):
    """Rebuild card_prices (Premodern), os_card_prices (Old School) and os_ce_card_prices (Old School
    with Collectors' and International Edition): original and cheapest printing, in EUR and in USD.

    EUR: a printing's price is Cardmarket's trend (what copies actually sell for), else its lowest
    listing; the cheapest printing is picked among printings that have a trend (a lone listing
    of an odd promo with no sales doesn't count). The lowest listing alone is often a damaged
    or foreign copy, which made some competitive lists look like they cost under €10.
    A trend under half the lowest listing is not a price anyone can buy at (Cardmarket reports
    €0.02 for a Secret Lair Counterspell listed from €5 and a Summer Magic Birds of Paradise listed
    from €8,000), so such a printing is priced at its lowest listing and counts as having no trend;
    and a printing with no copy listed at all (a Summer Magic Tundra with a €0.25 trend) is never
    the cheapest. The original printing keeps its trend even without a listing.
    USD: TCGplayer's market price per printing (sales-based, so no such guard is needed), from
    the latest tcg_prices snapshot; same printing exclusions.
    Premodern takes any tournament-legal paper printing as the cheapest, Old School only an
    old-frame one (OLD_SCHOOL_PRINTINGS). The original printing is the same in both.
    """
    for table, allowed, extra in PRICE_TABLES:
        excluded = ",".join("?" * len(NOT_TOURNAMENT_LEGAL))
        legal = f"(p.set_type NOT IN ({excluded}) OR p.set_code IN ({','.join(repr(x) for x in extra) or 'NULL'}))"
        con.execute(f"DELETE FROM {table}")
        con.execute(f"""
            WITH latest AS (SELECT MAX(date) d FROM cm_prices),
            priced AS (
                SELECT p.oracle_id, p.scryfall_id, p.cardmarket_id,
                       CASE WHEN {TREND_OK} THEN cm.trend ELSE COALESCE(cm.low, cm.trend) END price,
                       CASE WHEN {TREND_OK} THEN cm.trend END trend, cm.low IS NOT NULL AS listed, {allowed} AS allowed
                FROM printings p JOIN cm_prices cm ON cm.id_product = p.cardmarket_id
                WHERE cm.date = (SELECT d FROM latest) AND NOT p.digital AND NOT p.oversized
                  AND {legal}
                  AND COALESCE(cm.trend, cm.low) IS NOT NULL),
            cheapest AS (
                SELECT * FROM (SELECT priced.*, ROW_NUMBER() OVER (
                    PARTITION BY oracle_id ORDER BY trend IS NULL, price) rn FROM priced WHERE allowed AND listed) WHERE rn = 1)
            INSERT INTO {table} (oracle_id, date, original_id, original_cm_id, original_price, original_trend,
                                 cheapest_id, cheapest_cm_id, cheapest_price, cheapest_trend)
            SELECT c.oracle_id, (SELECT d FROM latest), c.original_id, o.cardmarket_id, op.price,
                   op.trend, ch.scryfall_id, ch.cardmarket_id, ch.price, ch.trend
            FROM cards c
            LEFT JOIN printings o ON o.scryfall_id = c.original_id
            LEFT JOIN priced op ON op.scryfall_id = c.original_id
            LEFT JOIN cheapest ch ON ch.oracle_id = c.oracle_id""", NOT_TOURNAMENT_LEGAL)
        # USD: the priced printings and each card's cheapest as indexed temporary tables. As CTEs
        # inside the UPDATE's correlated subqueries SQLite evaluated them once per card row, which
        # took over 20 minutes once Old School doubled the cards.
        con.execute("DROP TABLE IF EXISTS temp.usd_priced")
        con.execute("DROP TABLE IF EXISTS temp.usd_cheapest")
        con.execute(f"""
            CREATE TEMP TABLE usd_priced AS
            SELECT p.oracle_id, p.scryfall_id, p.tcgplayer_id, t.usd, {allowed} AS allowed
            FROM printings p JOIN tcg_prices t ON t.scryfall_id = p.scryfall_id
            WHERE t.date = (SELECT MAX(date) FROM tcg_prices) AND NOT p.digital AND NOT p.oversized
              AND {legal} AND t.usd IS NOT NULL""", NOT_TOURNAMENT_LEGAL)
        con.execute("CREATE INDEX temp.usd_priced_id ON usd_priced(scryfall_id)")
        con.execute("""
            CREATE TEMP TABLE usd_cheapest AS
            SELECT oracle_id, scryfall_id, tcgplayer_id, usd FROM (
                SELECT usd_priced.*, ROW_NUMBER() OVER (PARTITION BY oracle_id ORDER BY usd) rn
                FROM usd_priced WHERE allowed) WHERE rn = 1""")
        con.execute("CREATE INDEX temp.usd_cheapest_oracle ON usd_cheapest(oracle_id)")
        con.execute(f"""
            UPDATE {table} SET
                usd_date = (SELECT MAX(date) FROM tcg_prices),
                original_tcg_id = (SELECT tcgplayer_id FROM printings WHERE scryfall_id = {table}.original_id),
                original_usd = (SELECT usd FROM usd_priced WHERE scryfall_id = {table}.original_id),
                cheapest_usd_id = (SELECT scryfall_id FROM usd_cheapest WHERE oracle_id = {table}.oracle_id),
                cheapest_usd_tcg_id = (SELECT tcgplayer_id FROM usd_cheapest WHERE oracle_id = {table}.oracle_id),
                cheapest_usd = (SELECT usd FROM usd_cheapest WHERE oracle_id = {table}.oracle_id)""")
        con.execute("DROP TABLE temp.usd_priced")
        con.execute("DROP TABLE temp.usd_cheapest")
    con.commit()


def load_cardmarket(fetcher, con):
    """Store today's Cardmarket price guide rows for printings we know about."""
    data = json.loads(fetcher.get_bytes(CM_PRICE_GUIDE, cache=False))
    known = {r[0] for r in con.execute(
        "SELECT cardmarket_id FROM printings WHERE cardmarket_id IS NOT NULL")}
    day = data.get("createdAt", date.today().isoformat())[:10]
    # Cardmarket reports 0 for products with no sales data; store that as unknown.
    price = lambda p, k: p.get(k) or None  # noqa: E731
    rows = [(day, p["idProduct"], price(p, "low"), price(p, "trend"), price(p, "avg"),
             price(p, "avg1"), price(p, "avg7"), price(p, "avg30"))
            for p in data["priceGuides"] if p["idProduct"] in known]
    con.executemany("INSERT OR REPLACE INTO cm_prices VALUES (?,?,?,?,?,?,?,?)", rows)
    con.commit()
    update_card_prices(con)
    print(f"cardmarket: {len(rows)} price rows for {day}")


def resolve_names(con):
    """Fill deck_cards.oracle_id from card_names; return the unmatched raw names.

    Premodern lists match Premodern cards only: `cards` also holds Old School cards, and a Mox
    in a Premodern list stays unmatched as it always did.
    """
    lookup = dict(con.execute(
        "SELECT n.norm_name, n.oracle_id FROM card_names n JOIN cards c ON c.oracle_id = n.oracle_id "
        f"WHERE c.premodern IN ({','.join('?' * len(PREMODERN_LEGAL))})", PREMODERN_LEGAL).fetchall())
    unmatched = {}
    for raw, in con.execute("SELECT DISTINCT raw_name FROM deck_cards WHERE oracle_id IS NULL"
                            ).fetchall():
        key = norm_card(raw)
        oid = lookup.get(key) or lookup.get(key.split(" // ")[0])
        if oid:
            con.execute("UPDATE deck_cards SET oracle_id = ? WHERE raw_name = ?", (oid, raw))
        else:
            unmatched[raw] = con.execute(
                "SELECT COUNT(*) FROM deck_cards WHERE raw_name = ?", (raw,)).fetchone()[0]
    con.commit()
    return unmatched


def prune_cm_prices(con, keep_days=45, today=None):
    """Bound the price guide history: every snapshot of the last `keep_days` days (the site compares
    prices a month apart), and before that the first snapshot of each week. A daily guide is ~24k
    rows, so daily snapshots kept forever would add ~9M rows a year; this keeps ~1.3M a year."""
    cutoff = (today or date.today()) - timedelta(days=keep_days)
    n = con.execute(
        """DELETE FROM cm_prices WHERE date < ? AND date NOT IN (
               SELECT MIN(date) FROM cm_prices GROUP BY strftime('%Y-%W', date))""",
        (cutoff.isoformat(),)).rowcount
    con.commit()
    if n:
        print(f"cardmarket: pruned {n} price rows older than {cutoff} (weekly snapshots kept)")
    return n


def prune_tcg_prices(con, keep_days=45, today=None):
    """Bound the TCGplayer USD price history: every snapshot of the last `keep_days` days,
    and before that the first snapshot of each week (matching prune_cm_prices)."""
    cutoff = (today or date.today()) - timedelta(days=keep_days)
    n = con.execute(
        """DELETE FROM tcg_prices WHERE date < ? AND date NOT IN (
               SELECT MIN(date) FROM tcg_prices GROUP BY strftime('%Y-%W', date))""",
        (cutoff.isoformat(),)).rowcount
    con.commit()
    if n:
        print(f"tcgplayer: pruned {n} USD price rows older than {cutoff} (weekly snapshots kept)")
    return n
