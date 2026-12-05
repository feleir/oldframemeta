"""Assign each deck a canonical archetype from taxonomy/archetypes.csv and aliases.csv.

tcdecks labels are archetype-level and used first. An MTGTop8 deck matched to a
tcdecks deck takes that deck's archetype; an unmatched one goes through the aliases.
An unmatched deck with a card list whose label is ambiguous or unknown is classified
by its cards (scraper/cardclass.py), and so is a tcdecks deck with a list whose label is a
catch-all (Rogue, Tribal, "... - Other") when its cards clearly say otherwise. mtgo.com decks (no label) take the archetype of the
tcdecks deck of the same player in tcdecks' copy of the event, else their cards decide; TopDeck.gg decks
the same, their own free-text label only a hint (cardclass.apply_topdeck). Anything left stays NULL and is listed in the
report for review. decks.archetype_method records which rule decided.
"""
import csv
import re
from pathlib import Path

from .util import fold

TAXONOMY_DIR = Path(__file__).resolve().parent.parent / "taxonomy"


def label_key(label):
    return re.sub(r"[^a-z0-9]", "", fold(label))


def _rows(name):
    with open(TAXONOMY_DIR / name, newline="") as f:
        return [r for r in csv.DictReader(line for line in f if not line.startswith("#"))]


def load_taxonomy(con):
    names = {}
    for r in _rows("archetypes.csv"):
        con.execute("INSERT INTO archetypes (name, macro, summary) VALUES (?, ?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET macro = excluded.macro, summary = excluded.summary",
                    (r["archetype"], r["macro"], r.get("summary") or None))
    for row in con.execute("SELECT id, name FROM archetypes"):
        names[row["name"]] = row["id"]
    aliases = {("*", label_key(n)): i for n, i in names.items()}
    for r in _rows("aliases.csv"):
        if r["archetype"] not in names:
            raise ValueError(f"aliases.csv: unknown archetype {r['archetype']!r}")
        aliases[(r["source"], label_key(r["label"]))] = names[r["archetype"]]
    con.execute("DELETE FROM bans")
    for r in _rows("bans.csv"):
        con.execute("INSERT INTO bans (card, oracle_id, change, date, source) VALUES "
                    "(?, (SELECT oracle_id FROM cards WHERE name = ?), ?, ?, ?)",
                    (r["card"], r["card"], r["change"], r["date"], r["source"]))
    con.commit()
    return aliases


def lookup_alias(aliases, source, label):
    """The archetype id a source's label maps to (taxonomy aliases: that source's, else any source's), or None."""
    key = label_key(label)
    return aliases.get((source, key)) or aliases.get(("*", key))


def classify(con):
    """Set decks.archetype_id and decks.variant; return {(source, label): decks} unmapped."""
    aliases = load_taxonomy(con)
    con.executemany("UPDATE decks SET archetype_id = ? WHERE id = ?", [
        (lookup_alias(aliases, d["source"], d["archetype"]), d["id"])
        for d in con.execute("SELECT id, source, archetype FROM decks").fetchall()])
    from . import cardclass
    lists = cardclass.load_lists(con)
    # tcdecks decks labelled Rogue, Tribal or "... - Other" whose list clearly plays a known archetype.
    moved = [d for d, _, _ in cardclass.reclassify_catch_all(con, lists)]
    # A matched MTGTop8 deck follows its tcdecks twin; its own label becomes the variant.
    con.execute("""
        UPDATE decks SET
            archetype_id = COALESCE(
                (SELECT tc.archetype_id FROM deck_links l JOIN decks tc ON tc.id = l.tc_deck_id
                 WHERE l.t8_deck_id = decks.id), archetype_id)
        WHERE source = 'mtgtop8'""")
    con.execute("""
        UPDATE decks SET archetype_method = CASE
            WHEN archetype_id IS NULL THEN NULL
            WHEN source = 'tcdecks' THEN 'tcdecks'
            WHEN id IN (SELECT t8_deck_id FROM deck_links) THEN 'linked'
            ELSE 'alias' END""")
    con.executemany("UPDATE decks SET archetype_method = 'cards' WHERE id = ?", [(d,) for d in moved])
    # MTGTop8-only decks with a list: let the cards decide when the label can't.
    cardclass.apply(con, lists)
    # mtgo.com decks have no label: their tcdecks twin's archetype, else their cards. TopDeck.gg decks the
    # same, their free-text label only a hint (cardclass.apply_topdeck).
    model = cardclass.Model(lists, cardclass.training(con, lists))
    cardclass.apply_mtgo(con, model=model, lists=lists)
    cardclass.apply_topdeck(con, model=model, lists=lists, aliases=aliases)
    con.execute("""
        UPDATE decks SET variant = CASE
            WHEN archetype <> (SELECT name FROM archetypes a WHERE a.id = decks.archetype_id)
            THEN archetype END
        WHERE source = 'mtgtop8'""")
    con.commit()
    return {(r["source"], r["archetype"]): r["n"] for r in con.execute(
        "SELECT source, archetype, COUNT(*) n FROM decks WHERE archetype_id IS NULL "
        "GROUP BY 1, 2")}


def alias_agreement(con):
    """How often an MTGTop8 label, mapped on its own, matches its tcdecks twin."""
    aliases = load_taxonomy(con)
    pairs = con.execute(
        "SELECT b.archetype, a.archetype_id FROM deck_links l "
        "JOIN decks a ON a.id = l.tc_deck_id JOIN decks b ON b.id = l.t8_deck_id").fetchall()
    agree = sum(lookup_alias(aliases, "mtgtop8", t8) == tc for t8, tc in pairs)
    return agree, len(pairs)
