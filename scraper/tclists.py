"""Premodern deck lists from tcdecks' deck pages (python -m scraper tclists [--since YYYY-MM]).

Premodern card lists came from MTGTop8 only, so a tcdecks deck without a matching MTGTop8 deck
(about half of the field) had no list here although tcdecks shows one. This reads those decks'
pages the way scraper/oslists.py reads Old School's: the `verificado=1` cookie the page's check
sets, the honest User-Agent and 2.5 s spacing per host, each page fetched once and cached under
data/raw. Owner decision, 6 Nov 2026 (docs/SOURCES.md).

A list goes into deck_cards under the tcdecks deck's id and the deck gets has_list = 1, so the
site's LIST_ID (the deck's own list, else its linked MTGTop8 deck's) picks it up with no other
change; card names resolve through card_names (cards.resolve_names). tc_deck_fetch records the
outcome per deck: resumable, and a time budget (--budget-minutes) can stop a run partway. Decks
whose linked MTGTop8 deck has a list are skipped: that list already stands for them. Pages without a
list count as failures (over oslists.EMPTY_SHARE of a run fails it) and are retried as in oslists.py
(oslists.due_sql).
"""
from . import cardclass, cards
from .oslists import due_sql, fetch_deck_pages, merge_qty

SCHEMA = """
CREATE TABLE IF NOT EXISTS tc_deck_fetch (
    deck_id   INTEGER PRIMARY KEY REFERENCES decks(id),
    status    TEXT NOT NULL,             -- ok / empty / mismatch / failed
    main      INTEGER,                   -- cards parsed, main deck
    side      INTEGER,
    fetched   TEXT NOT NULL
);
"""


def connect(con):
    con.executescript(SCHEMA)
    return con


def store(con, deck_id, parsed):
    """Write one deck's list into deck_cards and its fetch outcome; returns the status.

    A list whose counts differ from the page's own totals ("mismatch") is kept, as in Old School:
    the page is the source, and the difference is usually a card the page counts twice.
    """
    connect(con)
    con.execute("DELETE FROM deck_cards WHERE deck_id = ?", (deck_id,))
    if parsed is None or not parsed["main"]:
        status, main_n, side_n = "empty", 0, 0
        con.execute("UPDATE decks SET has_list = 0 WHERE id = ?", (deck_id,))
    else:
        main, side = merge_qty(parsed["main"]), merge_qty(parsed["side"])
        con.executemany(
            "INSERT INTO deck_cards (deck_id, board, raw_name, set_code, qty) VALUES (?, ?, ?, NULL, ?)",
            [(deck_id, "main", c, q) for c, q in main.items()] + [(deck_id, "side", c, q) for c, q in side.items()])
        main_n, side_n = sum(main.values()), sum(side.values())
        ok = (parsed["main_total"] in (None, main_n)) and (parsed["side_total"] in (None, side_n))
        status = "ok" if ok else "mismatch"
        con.execute("UPDATE decks SET has_list = 1 WHERE id = ?", (deck_id,))
    con.execute("INSERT OR REPLACE INTO tc_deck_fetch VALUES (?, ?, ?, ?, datetime('now'))", (deck_id, status, main_n, side_n))
    return status


def to_fetch(con, since=None):
    """(deck id, url, last status) of tcdecks decks with no list of their own or through a linked
    MTGTop8 deck (not in a duplicate or replaced event: events.duplicate_of / events.replaced_by),
    not fetched yet, failed before, or empty and due for a retry, newest events first."""
    connect(con)
    return con.execute(
        f"""SELECT d.id, d.url, f.status FROM decks d JOIN events e ON e.id = d.event_id
           LEFT JOIN tc_deck_fetch f ON f.deck_id = d.id
           WHERE d.source = 'tcdecks' AND d.url IS NOT NULL AND COALESCE(d.has_list, 0) = 0
             AND e.duplicate_of IS NULL AND e.replaced_by IS NULL
             AND NOT EXISTS (SELECT 1 FROM deck_links l JOIN decks t8 ON t8.id = l.t8_deck_id
                             WHERE l.tc_deck_id = d.id AND t8.has_list = 1)
             AND {due_sql()}
             AND (? IS NULL OR e.date >= ?)
           ORDER BY e.date DESC, d.id""", (since, since)).fetchall()


def fetch_lists(fetcher, con, since=None, deadline=None, limit=None):
    """Fetch the missing Premodern lists from tcdecks (newest first). Stops at `deadline`
    (time.monotonic()); returns False if it did, True when everything is done."""
    rows = to_fetch(con, since)

    def after(done, counts):  # a budget stop too: the lists fetched so far get their card ids
        unmatched = cards.resolve_names(con)
        if counts.get("ok") or counts.get("mismatch"):
            moved = cardclass.reclassify_catch_all(con)
            if moved:
                con.executemany("UPDATE decks SET archetype_method = 'cards' WHERE id = ?", [(d,) for d, _, _ in moved])
                con.executemany(
                    "UPDATE decks SET archetype_id = ? WHERE source = 'mtgtop8' "
                    "AND id IN (SELECT t8_deck_id FROM deck_links WHERE tc_deck_id = ?)",
                    [(new, d) for d, _, new in moved])
        con.commit()
        print(f"tcdecks lists: {counts}; {len(unmatched)} card name(s) still unmatched")

    return fetch_deck_pages(fetcher, con, rows, "tcdecks lists", store, "tc_deck_fetch", deadline, limit, after)
