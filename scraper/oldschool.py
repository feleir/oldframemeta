"""Old School 93/94 from tcdecks.net: results, variants and per-event card totals.

tcdecks has one "Old School" format; the rule set (variant) is only in the event name:
X-point (points budget), Eternal Central, Atlantic, Swedish. 7-Points Singleton events are
a different format and are skipped. The deck lists come from tcdecks' deck pages
(scraper/oslists.py). `mostplayedcards.php` limited to one day gives the copies of every card
across that day's listed decks: per event, when the event is the only Old School event that day
(the X-points page uses them for events without lists). Points come from
taxonomy/oldschool/points.csv (the current X-point list) and are applied to X-point events only.

Tables (prefixed os_, separate from the Premodern tables):
  os_events        one row per tcdecks event, with its variant, B&R list (ruleset) and country
  os_decks         one row per listed deck (placing, player, tcdecks archetype label)
  os_card_totals   copies per card and board for events alone on their date
  os_points        the current X-point list
Old School cards and prices are in the shared `cards` and `os_card_prices` tables (scraper/cards.py).
"""
import csv
import re
from datetime import date
from pathlib import Path
from urllib.parse import urlencode

from bs4 import BeautifulSoup

from . import db, geo
from .tcdecks import BASE, PLATFORMS, parse_results
from .util import Failures, is_recent, parse_rank

TAXONOMY = Path(__file__).resolve().parent.parent / "taxonomy" / "oldschool"
FIRST = date(2015, 1, 1)
MAX_ROWS = 100  # mostplayedcards lists at most 100 cards; fewer means the totals are complete
# The first day the X-point list in taxonomy/oldschool/points.csv applies: X-point events from it on are scored with it
# (earlier ones played other lists). metasql puts it in the data (oldschool.site_meta.points_since) and builds the
# X-points tables from it (xp_sql); the site reads it there (web/lib/oldschool.ts pointsSince), and nowhere else:
# this is the one source. Change it with the list.
POINTS_SINCE = "2026-01-01"

SCHEMA = """
CREATE TABLE IF NOT EXISTS os_events (
    id            INTEGER PRIMARY KEY,
    source_id     TEXT NOT NULL UNIQUE,  -- tcdecks event id
    name          TEXT,
    date          TEXT,
    players       INTEGER,
    platform      TEXT,
    variant       TEXT,                  -- xpoint / ec / atlantic / swedish / other / 7pts
    country       TEXT,
    url           TEXT,
    shared_date   INTEGER DEFAULT 0,     -- another Old School event on the same day
    duplicate_of  INTEGER,               -- same date and same players as an earlier-listed event
    totals_main   INTEGER,               -- distinct cards in the main-deck totals (NULL = not fetched)
    totals_side   INTEGER,
    ruleset       TEXT                   -- B&R list played (ruleset_of); NULL = not sure
);
CREATE TABLE IF NOT EXISTS os_decks (
    id            INTEGER PRIMARY KEY,
    source_id     TEXT NOT NULL UNIQUE,  -- tcdecks deck id
    event_id      INTEGER NOT NULL REFERENCES os_events(id),
    player        TEXT,
    label         TEXT,                  -- archetype as tcdecks labels it
    archetype     TEXT,                  -- label after taxonomy/oldschool/aliases.csv
    rank_text     TEXT,
    rank_low      INTEGER,
    rank_high     INTEGER,
    url           TEXT
);
CREATE INDEX IF NOT EXISTS os_decks_event ON os_decks(event_id);
CREATE TABLE IF NOT EXISTS os_card_totals (
    event_id      INTEGER NOT NULL REFERENCES os_events(id),
    board         TEXT NOT NULL,         -- main / side
    card          TEXT NOT NULL,
    copies        INTEGER NOT NULL,
    PRIMARY KEY (event_id, board, card)
);
CREATE TABLE IF NOT EXISTS os_points (
    card          TEXT PRIMARY KEY,
    points        INTEGER NOT NULL
);
"""

# Order matters: the first match wins.
VARIANTS = [
    ("7pts", r"7\s*-?\s*p(oi)?n?ts?\b.*singleton|singleton.*7\s*-?\s*p|\b7\s*-?\s*points?\b|7pts"),
    ("xpoint", r"x\s*-?\s*p(oi|io|o)n?ts?|\bpoints?\b|\bpts\b"),
    ("ec", r"eternal\s*central|\bec\b|n00b"),
    ("swedish", r"swed|svensk|sverige|\bswe\b"),
    ("atlantic", r"atlantic"),
]


def variant_of(name):
    s = (name or "").lower()
    for v, pattern in VARIANTS:
        if re.search(pattern, s):
            return v
    return "other"


# The B&R list an event is played under (https://mtg.wiki/page/Old_School), with the keys of the
# site's rule sets (web/lib/rulesets.ts RulesetKey). Stricter than VARIANTS: only a name that says
# so, and NULL when it is unsure.
RULESETS = [
    ("xpoint", r"\bx\s*-?\s*p(oi|io|o)n?ts?\b|\bxpoints?\b"),  # X-points: Atlantic list plus points
    ("ec", r"eternal\s*central|\bec\b"),
    ("swedish", r"\bswed|\bsvensk|\bswe\b"),
    ("atlantic", r"\batlantic\b"),
    ("pacific", r"\bpacific\s+(rules|93|old\s*school|b&r)|\(\s*pacific\s*\)"),  # not "Pacific Northwest"
    ("boreal", r"\bboreal\b|\b4\s*-?\s*strip"),
]
# A local change to the list it names: "EC with only 1 Workshop", "Molins Rules + Fallen", 7-Points.
RULESET_UNSURE = r"workshop|\+\s*fallen|restricted\s*=\s*banned|singleton|7\s*-?\s*p(oi)?n?ts?\b"
# Countries whose events play one list unless the name says otherwise.
RULESET_COUNTRY = {"Sweden": "swedish"}


def ruleset_of(name, country=None):
    """The B&R list an Old School event is played under, from its name (then its country), or
    None when unsure. "X-Points Atlantic" is xpoint (X-points is played on the Atlantic list); two
    other lists in one name, or a local change to the list ("1 Workshop"), give None."""
    s = (name or "").lower()
    if re.search(RULESET_UNSURE, s):
        return None
    found = {key for key, pattern in RULESETS if re.search(pattern, s)}
    if "xpoint" in found:
        found.discard("atlantic")
    if len(found) == 1:
        return found.pop()
    if not found:
        return RULESET_COUNTRY.get(country)
    return None


def results_url(src, start, end, page):
    q = {"format": "Old School", "src": src,
         "from": start.strftime("%Y/%m/%d"), "to": end.strftime("%Y/%m/%d")}
    if page > 1:
        q["page"] = page
    return BASE + "results.php?" + urlencode(q)


def totals_url(day, zone):
    d = day.replace("-", "/")
    return BASE + "mostplayedcards.php?" + urlencode(
        {"format": "Old School", "zone": zone, "fromdate": d, "todate": d})


def parse_totals(html):
    """{card: copies} from one mostplayedcards.php page (top-10 tiles plus the table)."""
    soup = BeautifulSoup(html, "html.parser")
    out = {}
    for item in soup.select("div.card-item"):
        a, small = item.find("a"), item.find("small")
        m = re.search(r"(\d+)", small.get_text() if small else "")
        if a and m:
            # The link text, not its name='…' attribute: that is cut at the apostrophe ("Mishra").
            out[a.get_text(strip=True)] = int(m.group(1))
    for tr in soup.select("table tbody tr"):
        tds = tr.find_all("td")
        if len(tds) == 3 and tds[2].get_text(strip=True).isdigit():
            a = tds[1].find("a")
            name = (a or tds[1]).get_text(strip=True)
            out[name] = int(tds[2].get_text(strip=True))
    return out


# The archetype card estimate, fitted to the card totals before the deck lists existed
# (docs/OLDSCHOOL_CARDS.md), was removed on 31 Oct 2026; its tables go with it.
OLD_TABLES = ("os_archetype_cards", "os_card_estimates", "os_estimate_fits", "os_estimate_runs")


# Columns added to the os_* tables after they were first created (db.add_columns, as db.MIGRATIONS for Premodern).
OS_MIGRATIONS = {
    "os_events": {
        "duplicate_of": "INTEGER",
        "ruleset": "TEXT",
        # Where a row comes from: tcdecks, or TopDeck.gg (scraper/ostopdeck.py, source_id "topdeck:…").
        "source": "TEXT NOT NULL DEFAULT 'tcdecks'",
    },
    "os_decks": {
        "source": "TEXT NOT NULL DEFAULT 'tcdecks'",
    },
}


def connect(con):
    con.executescript(SCHEMA)
    for table in OLD_TABLES:
        con.execute(f"DROP TABLE IF EXISTS {table}")
    db.add_columns(con, OS_MIGRATIONS)
    return con


def seed_tables(con, path):
    """Load the Old School tables from the snapshot at `path` (gzipped SQL, snapshots/oldschool.sql.gz) into a store
    that has none yet (no os_events) and when the file exists; returns whether it did."""
    import gzip
    import os

    if not os.path.exists(path) or db.has_table(con, "os_events"):
        return False
    print("seeding Old School tables from the snapshot")
    con.executescript(gzip.open(path, "rt").read())
    return True


def load_taxonomy(con):
    connect(con)
    with open(TAXONOMY / "points.csv", newline="") as f:
        rows = [(r["card"], int(r["points"])) for r in csv.DictReader(f)]
    con.execute("DELETE FROM os_points")
    con.executemany("INSERT INTO os_points VALUES (?, ?)", rows)
    aliases = {}
    path = TAXONOMY / "aliases.csv"
    if path.exists():
        with open(path, newline="") as f:
            aliases = {r["label"].strip().lower(): r["archetype"] for r in csv.DictReader(f)}
    for i, label in con.execute("SELECT id, label FROM os_decks").fetchall():
        key = (label or "").strip().lower()
        con.execute("UPDATE os_decks SET archetype = ? WHERE id = ?", (aliases.get(key, (label or "").strip()), i))
    for i, name, source, stored in con.execute("SELECT id, name, source, country FROM os_events").fetchall():
        # TopDeck gives the country from the venue's address; tcdecks only in the name.
        country = geo.country_of(name) or (stored if source == "topdeck" else None)
        con.execute("UPDATE os_events SET variant = ?, country = ?, ruleset = ? WHERE id = ?",
                    (variant_of(name), country, ruleset_of(name, country), i))
    # tcdecks sometimes lists an event twice ("LCOS #113" and "LCOS #113 (Fix!)", "Pixie Queen"
    # with and without the city): same date, (nearly) the same players. Keep the first one
    # listed; the copy is left out everywhere. An event on tcdecks and TopDeck.gg keeps the tcdecks one.
    con.execute("UPDATE os_events SET duplicate_of = NULL")
    players = {}
    for eid, day, player in con.execute(
            """SELECT e.id, e.date, d.player FROM os_events e JOIN os_decks d ON d.event_id = e.id
               ORDER BY e.date, e.source = 'topdeck', CAST(e.source_id AS INTEGER)""").fetchall():
        players.setdefault((day, eid), set()).add(geo.fold_accents(player or ""))
    kept = {}
    for (day, eid), names in players.items():
        twin = next((k for k, other in kept.get(day, []) if len(names & other) >= 0.75 * min(len(names), len(other))), None)
        if twin:
            con.execute("UPDATE os_events SET duplicate_of = ? WHERE id = ?", (twin, eid))
        else:
            kept.setdefault(day, []).append((eid, names))
    con.execute("UPDATE os_events SET shared_date = 0")
    con.execute("""UPDATE os_events SET shared_date = 1 WHERE date IN
                   (SELECT date FROM os_events WHERE duplicate_of IS NULL AND variant != '7pts'
                    GROUP BY date HAVING COUNT(*) > 1)""")
    merge_label_variants(con)
    con.commit()


# The events the site counts: not a duplicate listing, not a 7-Points Singleton event (scraper/metasql.py).
KEEP = "e.duplicate_of IS NULL AND e.variant != '7pts'"


def label_key(name):
    """'Disco Troll', 'Disco troll' and 'Discotroll' are one archetype: case, spaces and punctuation aside.

    Unlike classify.label_key it does not fold accents: an accented letter is dropped
    ('Élfes' -> 'lfes'). The merged archetype names stored in os_decks were keyed this way, so folding them now would
    change which labels merge; any change is a decision on the data, pinned in scraper/tests/test_util.py."""
    return re.sub(r"[^a-z0-9]", "", (name or "").lower())


def archetype_names(con, keep=KEEP):
    """{archetype as stored: archetype name}. tcdecks labels vary in case, spacing and punctuation
    ("Mono Black" / "Monoblack", "UR Burn" / "U/R Burn"); labels with the same label_key share the
    spelling their decks use most (ties: alphabetical). Used by merge_label_variants and by metasql."""
    counts = con.execute(
        f"""SELECT d.archetype, COUNT(*) FROM os_decks d JOIN os_events e ON e.id = d.event_id
            WHERE {keep} AND COALESCE(d.archetype, '') != '' GROUP BY 1""").fetchall()
    best = {}
    for name, n in sorted(counts, key=lambda r: (-r[1], r[0])):
        best.setdefault(label_key(name), name)
    return {name: best[label_key(name)] for name, _ in counts}


def merge_label_variants(con):
    """Store the merged name in os_decks.archetype (after the aliases); returns the labels renamed."""
    renamed = {a: b for a, b in archetype_names(con).items() if a != b}
    for old, new in renamed.items():
        con.execute("UPDATE os_decks SET archetype = ? WHERE archetype = ?", (new, old))
    if renamed:
        print(f"old school archetypes: {len(renamed)} spelling variant(s) merged, e.g. "
              + ", ".join(f"{a} -> {b}" for a, b in list(renamed.items())[:5]))
    return renamed


def scrape_results(fetcher, con, start, end):
    """Store every Old School deck tcdecks lists between `start` and `end`.

    Raises when too many rows could not be parsed or stored (see util.Failures).
    """
    total = 0
    failures = Failures("tcdecks old school")
    for src, platform in PLATFORMS.items():
        page, pages = 1, 1
        while page <= pages:
            url = results_url(src, start, end, page)
            html = fetcher.get_text(url, refresh=is_recent(end))
            rows, pages = parse_results(html, url, failures)
            print(f"tcdecks old school {src} page {page}/{pages}: {len(rows)} deck(s)")
            for r in rows:
                try:
                    store_result(con, r, platform)
                    total += 1
                except Exception as e:  # noqa: BLE001
                    failures.add(f"deck {r.get('deck_id')} ({r.get('url')})", e)
            con.commit()
            page += 1
    failures.check()
    return total


def store_result(con, r, platform):
    """Upsert one parsed result row into os_events and os_decks."""
    con.execute(
        """INSERT INTO os_events (source_id, name, date, players, platform, url)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(source_id) DO UPDATE SET name = excluded.name, date = excluded.date,
           players = COALESCE(excluded.players, players), platform = excluded.platform""",
        (r["event_id"], r["event"], r["date"].isoformat(), r["players"], platform,
         f"{BASE}deck.php?id={r['event_id']}"))
    eid = con.execute("SELECT id FROM os_events WHERE source_id = ?", (r["event_id"],)).fetchone()[0]
    lo, hi = parse_rank(r["rank_text"])
    con.execute(
        """INSERT INTO os_decks (source_id, event_id, player, label, rank_text, rank_low, rank_high, url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(source_id) DO UPDATE SET event_id = excluded.event_id, player = excluded.player,
           label = excluded.label, rank_text = excluded.rank_text, rank_low = excluded.rank_low,
           rank_high = excluded.rank_high, url = excluded.url""",
        (r["deck_id"], eid, r["player"], r["archetype"], r["rank_text"], lo, hi, r["url"]))


def scrape_totals(fetcher, con, start, end):
    """Card totals for events between `start` and `end` that are alone on their date.

    Recent events are fetched again (tcdecks adds decks for a few weeks after an event).
    """
    load_taxonomy(con)  # shared_date and variant must be current
    rows = con.execute(
        """SELECT id, date, totals_main FROM os_events
           WHERE date BETWEEN ? AND ? AND shared_date = 0 AND duplicate_of IS NULL AND variant != '7pts' ORDER BY date""",
        (start.isoformat(), end.isoformat())).fetchall()
    done = 0
    failures = Failures("old school totals")
    for eid, day, have in rows:
        recent = is_recent(date.fromisoformat(day))
        if have is not None and not recent:
            continue
        failures.seen += 1
        counts = {}
        try:
            for zone in ("main", "side"):
                cards = parse_totals(fetcher.get_text(totals_url(day, zone), refresh=recent))
                con.execute("DELETE FROM os_card_totals WHERE event_id = ? AND board = ?", (eid, zone))
                con.executemany("INSERT INTO os_card_totals VALUES (?, ?, ?, ?)",
                                [(eid, zone, c, n) for c, n in cards.items()])
                counts[zone] = len(cards)
            con.execute("UPDATE os_events SET totals_main = ?, totals_side = ? WHERE id = ?",
                        (counts["main"], counts["side"], eid))
            con.commit()
            done += 1
            print(f"  totals {day}: {counts['main']} main / {counts['side']} side card(s)")
        except Exception as e:  # noqa: BLE001 - one odd page must not stop the rest
            con.rollback()
            failures.add(f"totals for {day} (event {eid})", e)
    print(f"old school card totals: {done} event(s) fetched")
    failures.check()
    return done


def check(con):
    """X-point events whose complete totals exceed 10 points per listed deck (list or date errors)."""
    rows = con.execute(
        """SELECT e.name, e.date, COUNT(DISTINCT d.id) AS decks,
                  (SELECT COALESCE(SUM(t.copies * p.points), 0) FROM os_card_totals t
                   JOIN os_points p ON p.card = t.card WHERE t.event_id = e.id) AS points
           FROM os_events e JOIN os_decks d ON d.event_id = e.id
           WHERE e.variant = 'xpoint' AND e.duplicate_of IS NULL AND e.date >= '2026-01-01' AND e.totals_main BETWEEN 1 AND ?
             AND e.totals_side < ?
           GROUP BY e.id""", (MAX_ROWS - 1, MAX_ROWS)).fetchall()
    over = [r for r in rows if r[3] > 10 * r[2]]
    for r in over:
        print(f"  over budget: {r[1]} {r[0]}: {r[3]} points for {r[2]} decks")
    print(f"old school check: {len(rows)} complete X-point events in 2026, {len(over)} over budget")
    return over
