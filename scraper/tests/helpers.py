"""Shared test helpers for the scraper's tests: an in-memory store, saved pages, quiet calls and a fake
fetcher. Test modules import from here, never from one another. Not a test module itself
(unittest discover collects test*.py only)."""
import contextlib
import io
import sqlite3
from pathlib import Path

from scraper import db, oslists
from scraper import oldschool as os_store

FIXTURES = Path(__file__).parent / "fixtures"


def memory_store(row_factory=True, oldschool=False, lists=False):
    """An in-memory store initialised as db.connect() does it (schema, migrations, late indexes); with
    `oldschool` the os_* tables too (oldschool.connect), with `lists` Old School's deck-page tables
    (oslists.connect). `row_factory`: rows as sqlite3.Row, as db.connect() gives them; False for tuples."""
    con = sqlite3.connect(":memory:")
    if row_factory:
        con.row_factory = sqlite3.Row
    db.init(con)
    if oldschool or lists:
        os_store.connect(con)
    if lists:
        oslists.connect(con)
    return con


def fixture(name):
    """A saved page under fixtures/, as text."""
    return (FIXTURES / name).read_text(encoding="utf-8")


def quiet(fn, *args, **kw):
    """fn(*args, **kw) with its printed progress swallowed."""
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(*args, **kw)


class FakeFetcher:
    """A scraper.fetch.Fetcher serving `pages` ({url: html}); records each get_text's url in `urls` and its `refresh`
    in `refreshed`."""

    def __init__(self, pages):
        self.pages, self.urls, self.refreshed = pages, [], []
        self.session = type("S", (), {"cookies": type("C", (), {"set": lambda *a, **k: None})()})()

    def get_text(self, url, refresh=False):
        self.urls.append(url)
        self.refreshed.append(refresh)
        return self.pages[url]


def store():
    """A store with two Premodern events (one with an MTGTop8 twin), decks and archetypes, and Old School rows."""
    con = sqlite3.connect(":memory:")
    con.row_factory = sqlite3.Row
    db.init(con)
    os_store.connect(con)
    for name, macro in (("Burn", "aggro"), ("Goblins", "aggro"), ("Elves", "combo"), ("Landstill", "control")):
        con.execute("INSERT INTO archetypes (name, macro) VALUES (?, ?)", (name, macro))
    aid = dict(con.execute("SELECT name, id FROM archetypes").fetchall())
    e1 = db.upsert_event(con, "tcdecks", "100", name="Spring Open (Madrid)", date="2026-10-03", players=40, platform="paper", country="Spain")
    e2 = db.upsert_event(con, "tcdecks", "200", name="Autumn Cup", date="2026-10-10", players=20, platform="paper")
    t8 = db.upsert_event(con, "mtgtop8", "900", name="Autumn Cup", date="2026-10-10", players=20)
    con.execute("UPDATE events SET same_as = ? WHERE id = ?", (e2, t8))
    d = {}
    for sid, event, player, arch, rank in (("1", e1, "Ann", "Burn", 1), ("2", e1, "Bob", "Goblins", 2), ("3", e1, "Cid", "Elves", 3),
                                           ("4", e2, "Dee", "Burn", 1), ("5", e2, "Eve", "Landstill", 2)):
        d[sid] = db.upsert_deck(con, "tcdecks", sid, event_id=event, player=player, archetype=arch, rank_text=str(rank),
                                rank_low=rank, rank_high=rank)
        con.execute("UPDATE decks SET archetype_id = ?, archetype_method = 'tcdecks' WHERE id = ?", (aid[arch], d[sid]))
    d["t8"] = db.upsert_deck(con, "mtgtop8", "77", event_id=t8, player="Dee", archetype="Red Deck Wins", rank_text="1",
                             rank_low=1, rank_high=1, has_list=1)
    con.execute("UPDATE decks SET archetype_id = ?, archetype_method = 'linked' WHERE id = ?", (aid["Burn"], d["t8"]))
    con.execute("INSERT INTO deck_links VALUES (?, ?, 'test')", (d["4"], d["t8"]))
    con.execute("INSERT INTO deck_cards (deck_id, board, raw_name, qty) VALUES (?, 'main', 'Lightning Bolt', 4)", (d["t8"],))
    # The cards a list may name (cards.resolve_names' lookup: card_names, Premodern-legal cards).
    for oid, name, legal in (("o-bolt", "Lightning Bolt", "legal"), ("o-fanatic", "Mogg Fanatic", "legal"),
                             ("o-pyro", "Pyroblast", "legal"), ("o-mox", "Mox Ruby", "not_legal")):
        con.execute("INSERT INTO cards (oracle_id, name, premodern) VALUES (?, ?, ?)", (oid, name, legal))
        con.execute("INSERT INTO card_names VALUES (?, ?)", (name.lower(), oid))
    # Old School: one event, three decks.
    con.execute("INSERT INTO os_events (id, source_id, name, date, players, platform, variant) "
                "VALUES (1, '5000', 'Swedish Cup (Sweden)', '2026-09-05', 12, 'paper', 'swedish')")
    for i, (player, arch) in enumerate((("Gus", "The Deck"), ("Hal", "Mono Black"), ("Ida", "Monoblack")), start=1):
        con.execute("INSERT INTO os_decks (id, source_id, event_id, player, label, archetype, rank_text, rank_low, rank_high) "
                    "VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)", (i, str(6000 + i), player, arch, arch, str(i), i, i))
    con.commit()
    return con, d
