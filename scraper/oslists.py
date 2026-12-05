"""Old School deck lists from tcdecks' deck pages (python -m scraper oslists [--since YYYY-MM]).

tcdecks publishes every listed Old School deck at deck.php?id=<event>&iddeck=<deck>. The page sits
behind a small JavaScript check that sets a `verificado=1` cookie and reloads, so the fetcher sends
that cookie the way a browser would, with the scraper's usual honest User-Agent and 2.5 s spacing
per host (scraper/fetch.py). Owner decision, 31 Oct 2026: use these lists so Old School gets the
same list-based statistics as Premodern (docs/SOURCES.md).

Each page is fetched once and cached under data/raw like every other page; os_deck_fetch records
the outcome per deck, so a run is resumable and a time budget (--budget-minutes) can stop it
partway. The parser checks its card counts against the page's own "N Cards" totals.

A page without a list is stored as "empty" but counted with the failures (a page whose markup
changed looks the same: EMPTY_SHARE of a run's pages fails it), and an empty deck of an event at
most RETRY_EMPTY_WINDOW_DAYS old is fetched again, bypassing the cache, once its last fetch is
RETRY_EMPTY_DAYS old (a list added late, or a page that was broken that day).
"""
import re
import time

from bs4 import BeautifulSoup

from .tcdecks import BASE
from .util import Failures

COOKIE = ("verificado", "1")
RETRY_EMPTY_DAYS = 7           # an empty page is fetched again after this long…
RETRY_EMPTY_WINDOW_DAYS = 120  # …while its event is at most this old
EMPTY_SHARE = 0.1              # more empty pages than this share of a run fails it


def due_sql(f="f", e="e"):
    """SQL condition: deck not fetched yet, failed, or empty and due for a retry (fetch row `f`, event `e`)."""
    return (f"({f}.deck_id IS NULL OR {f}.status = 'failed' OR ({f}.status = 'empty' "
            f"AND {f}.fetched < datetime('now', '-{RETRY_EMPTY_DAYS} days') "
            f"AND {e}.date >= date('now', '-{RETRY_EMPTY_WINDOW_DAYS} days')))")


class EmptyList(ValueError):
    """A deck page without a card list."""


def empty_failures(label):
    """A Failures counter for pages without a list: share-based only (a run of a few pages may have one)."""
    return Failures(f"{label}, pages without a list", limit=10**9, share=EMPTY_SHARE)
CHECK_MARKER = "no eres un bot"  # the check page ("Verificando que no eres un bot")

SCHEMA = """
CREATE TABLE IF NOT EXISTS os_deck_cards (
    deck_id   INTEGER NOT NULL REFERENCES os_decks(id),
    board     TEXT NOT NULL,             -- main / side
    card      TEXT NOT NULL,             -- name as tcdecks writes it
    qty       INTEGER NOT NULL,
    PRIMARY KEY (deck_id, board, card)
);
CREATE TABLE IF NOT EXISTS os_deck_fetch (
    deck_id   INTEGER PRIMARY KEY REFERENCES os_decks(id),
    status    TEXT NOT NULL,             -- ok / empty / mismatch / failed
    main      INTEGER,                   -- cards parsed, main deck
    side      INTEGER,
    fetched   TEXT NOT NULL
);
"""


def connect(con):
    con.executescript(SCHEMA)
    return con


def _cards(td):
    """[(qty, name)] from one column of the deck table: 'N <a name="Card">Card</a><br />'."""
    out = []
    for a in td.select("a.screenshot"):
        name = (a.get("name") or a.get_text()).strip()
        prev = a.previous_sibling
        m = re.search(r"(\d+)\s*$", str(prev) if prev is not None else "")
        if name and m:
            out.append((int(m.group(1)), name))
    return out


def parse_deck(html):
    """{"main": [(qty, name)], "side": [...], "main_total", "side_total"} or None when the page has no list.

    The list table has the main deck in its first two columns and the sideboard in the third; later
    rows repeat the sideboard for narrow screens and are ignored. `*_total` are the page's own
    "N Cards" figures (None when absent), for checking the parse.
    """
    if CHECK_MARKER in html and "table_deck" not in html:
        raise ValueError("got the bot-check page instead of the deck")
    soup = BeautifulSoup(html, "html.parser")
    table = soup.select_one("table.table_deck")
    if table is None:
        return None
    row = next((r for r in table.find_all("tr", recursive=False) if len(r.find_all("td", recursive=False)) >= 2), None)
    if row is None:
        return None
    tds = row.find_all("td", recursive=False)
    main = _cards(tds[0]) + _cards(tds[1])
    side = _cards(tds[2]) if len(tds) > 2 else []
    totals = [int(n) for n in re.findall(r"(\d+)\s+Cards\b", table.get_text(" ", strip=True))]
    return {
        "main": main,
        "side": side,
        "main_total": totals[0] if totals else None,
        "side_total": totals[1] if len(totals) > 1 else None,
    }


def merge_qty(cards):
    """{name: total qty} from [(qty, name)]: a card the page lists twice is one row."""
    merged = {}
    for qty, name in cards:
        merged[name] = merged.get(name, 0) + qty
    return merged


def store(con, deck_id, parsed):
    """Write one deck's list and its fetch outcome; returns the status."""
    con.execute("DELETE FROM os_deck_cards WHERE deck_id = ?", (deck_id,))
    if parsed is None or not parsed["main"]:
        status, main_n, side_n = "empty", 0, 0
    else:
        main, side = merge_qty(parsed["main"]), merge_qty(parsed["side"])
        con.executemany("INSERT INTO os_deck_cards VALUES (?, ?, ?, ?)",
                        [(deck_id, "main", c, q) for c, q in main.items()]
                        + [(deck_id, "side", c, q) for c, q in side.items()])
        main_n, side_n = sum(main.values()), sum(side.values())
        ok = (parsed["main_total"] in (None, main_n)) and (parsed["side_total"] in (None, side_n))
        status = "ok" if ok else "mismatch"
    con.execute("INSERT OR REPLACE INTO os_deck_fetch VALUES (?, ?, ?, ?, datetime('now'))",
                (deck_id, status, main_n, side_n))
    return status


def fetch_deck_pages(fetcher, con, rows, label, store, fetch_table, deadline=None, limit=None, after=None):
    """Fetch tcdecks deck pages, the one loop for every format (here, scraper/tclists.py). `rows`: (deck id, url,
    last status), in fetch order; `store(con, deck_id, parsed)` writes one list and returns its status; a page that
    fails is recorded 'failed' in `fetch_table`. Commits every 50 decks and at the end. Stops at `deadline`
    (time.monotonic()). `after(done, counts)` runs once the loop has committed, a budget stop included, before the
    failure checks raise. Returns False if the deadline stopped it, True when every deck was fetched."""
    fetcher.session.cookies.set(*COOKIE, domain="www.tcdecks.net", path="/")
    if limit:
        rows = rows[:limit]
    print(f"{label}: {len(rows)} deck(s) to fetch")
    failures = Failures(label, limit=30, share=0.1)
    empty = empty_failures(label)
    counts = {}
    done = True
    for i, (deck_id, url, before) in enumerate(rows, 1):
        if deadline and time.monotonic() > deadline:
            print(f"  time budget reached after {i - 1} deck(s); run again to continue")
            done = False
            break
        url = url if url.startswith("http") else BASE + url
        failures.seen += 1
        try:
            html = fetcher.get_text(url, refresh=before == "empty")  # a retry must not reread the cache
            if CHECK_MARKER in html and "table_deck" not in html:
                html = fetcher.get_text(url, refresh=True)  # a cached check page from before the cookie
            status = store(con, deck_id, parse_deck(html))
            if status == "empty":
                empty.add(url, EmptyList("no card list on the page"))
        except Exception as e:  # noqa: BLE001 - one bad page must not stop the run
            failures.add(url, e)
            con.execute(f"INSERT OR REPLACE INTO {fetch_table} VALUES (?, 'failed', NULL, NULL, datetime('now'))", (deck_id,))
            status = "failed"
        counts[status] = counts.get(status, 0) + 1
        if i % 50 == 0:
            con.commit()
            print(f"  {i}/{len(rows)}: {counts}")
    con.commit()
    if after:
        after(done, counts)
    empty.seen = failures.seen
    failures.check()
    empty.check()
    return done


def fetch_lists(fetcher, con, since=None, deadline=None, limit=None):
    """Fetch every Old School deck list not fetched yet (newest events first).

    Stops at `deadline` (time.monotonic()); returns False if it did, True when everything is done.
    """
    connect(con)
    rows = con.execute(
        f"""SELECT d.id, d.url, f.status FROM os_decks d JOIN os_events e ON e.id = d.event_id
           LEFT JOIN os_deck_fetch f ON f.deck_id = d.id
           WHERE d.url IS NOT NULL AND {due_sql()} AND (? IS NULL OR e.date >= ?)
           ORDER BY e.date DESC, d.id""", (since, since)).fetchall()

    def after(done, counts):
        if done:
            print(f"old school lists: {counts}")

    return fetch_deck_pages(fetcher, con, rows, "old school lists", store, "os_deck_fetch", deadline, limit, after)


# Seed for the refresh job: the backfilled lists travel as snapshots/oslists.sql.gz, keyed by
# tcdecks' deck id (os_decks.source_id) because internal ids differ between databases. The
# refresh job loads it once, into a store that has no lists yet, so tcdecks is not re-crawled.
SEED_TABLES = """
CREATE TEMP TABLE IF NOT EXISTS seed_cards (source_id TEXT, board TEXT, card TEXT, qty INTEGER);
CREATE TEMP TABLE IF NOT EXISTS seed_fetch (source_id TEXT, status TEXT, main INTEGER, side INTEGER, fetched TEXT);
"""


def dump_seed(con, path):
    """Write every fetched list as SQL inserts into gzip file `path`; returns the number of decks."""
    import gzip

    def q(v):
        return "NULL" if v is None else str(v) if isinstance(v, int) else "'" + str(v).replace("'", "''") + "'"

    rows = con.execute(
        """SELECT d.source_id, f.status, f.main, f.side, f.fetched FROM os_deck_fetch f
           JOIN os_decks d ON d.id = f.deck_id WHERE f.status != 'failed' ORDER BY d.source_id""").fetchall()
    cards = con.execute(
        """SELECT d.source_id, c.board, c.card, c.qty FROM os_deck_cards c
           JOIN os_decks d ON d.id = c.deck_id ORDER BY d.source_id, c.board, c.card""").fetchall()
    with gzip.open(path, "wt", encoding="utf-8") as f:
        f.write("-- Old School deck lists from tcdecks (scraper/oslists.py), keyed by tcdecks deck id.\n")
        for r in rows:
            f.write(f"INSERT INTO seed_fetch VALUES ({', '.join(q(v) for v in r)});\n")
        for r in cards:
            f.write(f"INSERT INTO seed_cards VALUES ({', '.join(q(v) for v in r)});\n")
    return len(rows)


def load_seed(con, path):
    """Load a seed into a store without lists; returns decks loaded (0 when lists exist or no seed)."""
    import gzip
    import os

    connect(con)
    if not os.path.exists(path) or con.execute("SELECT 1 FROM os_deck_fetch LIMIT 1").fetchone():
        return 0
    con.executescript(SEED_TABLES)
    con.executescript(gzip.open(path, "rt", encoding="utf-8").read())
    con.execute("""INSERT OR IGNORE INTO os_deck_fetch
                   SELECT d.id, s.status, s.main, s.side, s.fetched FROM seed_fetch s JOIN os_decks d ON d.source_id = s.source_id""")
    con.execute("""INSERT OR IGNORE INTO os_deck_cards
                   SELECT d.id, s.board, s.card, s.qty FROM seed_cards s JOIN os_decks d ON d.source_id = s.source_id""")
    n = con.execute("SELECT COUNT(*) FROM os_deck_fetch").fetchone()[0]
    con.execute("DROP TABLE seed_cards")
    con.execute("DROP TABLE seed_fetch")
    con.commit()
    return n
