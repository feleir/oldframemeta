"""Old School 93/94 paper events from TopDeck.gg, into the os_* tables next to tcdecks' (scraper/oldschool.py).

TopDeck lists Old School as the format "Old School 93/94" (the same API as scraper/topdeck.py: one POST per
date range, TOPDECK_API_KEY, player ids hashed before caching). What it adds is events tcdecks does not
have, mostly in the United States. Kept apart from the Premodern import because the Old School tables
differ:

  * Only the players who entered a list are stored, as tcdecks lists only some of an event's decks (its
    placed ones); os_events.players is the full field. TopDeck's players without a list would otherwise
    all be "Unclassified" on the site.
  * TopDeck has no archetype labels for these events, so each list gets the archetype of the most alike
    labelled tcdecks lists (classify_lists: k nearest by cosine over the main deck); below MIN_SIMILARITY
    it is "Other". The name goes into os_decks.label, where load_taxonomy applies the aliases as for
    tcdecks' labels.
  * Test events and other formats TopDeck files under Old School (Highlander, 2PAC, 7 points singleton)
    are skipped (SKIP).
  * An event on both sites (same day, mostly the same players: load_taxonomy's duplicate check) keeps
    the tcdecks copy; the TopDeck one is a duplicate.

Rows: os_events.source / os_decks.source 'topdeck', source_id "topdeck:<TID>" and "topdeck:<TID>/<player
key>", the event's TopDeck page as url; lists in os_deck_cards with an 'ok' fetch row (scraper/oslists.py).
"""
import math
import re
from collections import Counter, defaultdict

from . import oslists, topdeck
from .oldschool import load_taxonomy
from .util import Failures, is_recent

FORMAT = "Old School 93/94"
SKIP = re.compile(r"\btest\b|highlander|\b2\s*pac\b|singleton|7\s*-?\s*p(oin)?ts?\b", re.I)
BASICS = {"plains", "island", "swamp", "mountain", "forest"}
K = 5
MIN_SIMILARITY = 0.6  # cosine of the nearest labelled list; below it the list is "Other"
CATCH_ALL = ("Other", "Rogue", "Unknown", "Aggro", "Midrange", "Control")


def prefix(tid):
    return f"topdeck:{tid}"


def _vector(cards):
    """{card: copies} of a main deck, basic lands left out (every deck plays them)."""
    v = Counter()
    for name, qty in cards:
        if name.strip().lower() not in BASICS:
            v[name.strip().lower()] += qty
    return v


def _cosine(a, b):
    dot = sum(q * b.get(c, 0) for c, q in a.items())
    na, nb = math.sqrt(sum(q * q for q in a.values())), math.sqrt(sum(q * q for q in b.values()))
    return dot / (na * nb) if na and nb else 0.0


def labelled_lists(con):
    """[(archetype, vector)] of the tcdecks lists with a specific archetype (not a catch-all label)."""
    rows = con.execute(
        """SELECT d.id, d.archetype, c.card, c.qty FROM os_decks d
           JOIN os_deck_fetch f ON f.deck_id = d.id AND f.status IN ('ok', 'mismatch')
           JOIN os_deck_cards c ON c.deck_id = d.id AND c.board = 'main'
           WHERE COALESCE(d.source, 'tcdecks') = 'tcdecks' AND COALESCE(d.archetype, '') != ''""").fetchall()
    decks, names = defaultdict(list), {}
    for deck_id, arch, card, qty in rows:
        if arch in CATCH_ALL:
            continue
        decks[deck_id].append((card, qty))
        names[deck_id] = arch
    return [(names[d], _vector(cards)) for d, cards in decks.items()]


def classify_list(cards, known):
    """(archetype, similarity of the nearest list) for a main deck [(card, qty)]: the archetype with the
    highest summed similarity among the K most alike labelled lists; "Other" when even the nearest is
    below MIN_SIMILARITY."""
    v = _vector(cards)
    near = sorted(((_cosine(v, kv), arch) for arch, kv in known), reverse=True)[:K]
    if not near or near[0][0] < MIN_SIMILARITY:
        return "Other", (near[0][0] if near else 0.0)
    score = Counter()
    for s, arch in near:
        score[arch] += s
    return score.most_common(1)[0][0], near[0][0]


def store_event(con, ev, known):
    """Upsert one parsed TopDeck tournament (topdeck.parse_tournament) and its decks with a list."""
    sid = prefix(ev["tid"])
    url = topdeck.event_url(ev["tid"])
    con.execute(
        """INSERT INTO os_events (source_id, source, name, date, players, platform, url, country)
           VALUES (?, 'topdeck', ?, ?, ?, ?, ?, ?)
           ON CONFLICT(source_id) DO UPDATE SET name = excluded.name, date = excluded.date,
           players = excluded.players, platform = excluded.platform, url = excluded.url, country = excluded.country""",
        (sid, ev["name"], ev["date"], ev["players"], ev["platform"], url, ev["country"]))
    eid = con.execute("SELECT id FROM os_events WHERE source_id = ?", (sid,)).fetchone()[0]
    kept = set()
    for d in ev["decks"]:
        main = [(n, q) for b, q, n in d["cards"] if b == "main"]
        if not main:
            continue
        arch, _ = classify_list(main, known)
        dsid = f"{sid}/{d['key']}"
        con.execute(
            """INSERT INTO os_decks (source_id, source, event_id, player, label, rank_text, rank_low, rank_high, url)
               VALUES (?, 'topdeck', ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(source_id) DO UPDATE SET event_id = excluded.event_id, player = excluded.player,
               label = excluded.label, rank_text = excluded.rank_text, rank_low = excluded.rank_low,
               rank_high = excluded.rank_high, url = excluded.url""",
            (dsid, eid, d["player"], arch, str(d["rank"]), d["rank"], d["rank"], url))
        did = con.execute("SELECT id FROM os_decks WHERE source_id = ?", (dsid,)).fetchone()[0]
        kept.add(did)
        merged = Counter()
        for b, q, n in d["cards"]:
            merged[(b, n)] += q
        con.execute("DELETE FROM os_deck_cards WHERE deck_id = ?", (did,))
        con.executemany("INSERT INTO os_deck_cards VALUES (?, ?, ?, ?)", [(did, b, n, q) for (b, n), q in merged.items()])
        con.execute("INSERT OR REPLACE INTO os_deck_fetch VALUES (?, 'ok', ?, ?, datetime('now'))",
                    (did, sum(q for (b, _), q in merged.items() if b == "main"),
                     sum(q for (b, _), q in merged.items() if b == "side")))
    # Decks no longer listed (a list removed, a player dropped) go with their lists.
    for (did,) in con.execute("SELECT id FROM os_decks WHERE event_id = ?", (eid,)).fetchall():
        if did not in kept:
            con.execute("DELETE FROM os_deck_cards WHERE deck_id = ?", (did,))
            con.execute("DELETE FROM os_deck_fetch WHERE deck_id = ?", (did,))
            con.execute("DELETE FROM os_decks WHERE id = ?", (did,))
    if not kept:
        con.execute("DELETE FROM os_events WHERE id = ?", (eid,))
    return len(kept)


def scrape(fetcher, con, start, end, refresh=False):
    """Store TopDeck's Old School events that started in [start, end]; returns the decks stored, None
    without an API key (a logged skip, as scraper/topdeck.py)."""
    key = topdeck.api_key()
    if not key:
        print("topdeck old school: TOPDECK_API_KEY is not set; skipped")
        return None
    answer = topdeck.fetch_tournaments(fetcher, start, end, key, fmt=FORMAT, rounds=False, refresh=refresh or is_recent(end))
    if not isinstance(answer, list):
        raise RuntimeError(f"topdeck old school: unexpected answer for {start} – {end}: {str(answer)[:200]}")
    oslists.connect(con)
    known = labelled_lists(con)
    failures, rows = Failures("topdeck old school"), Failures("topdeck old school standings")
    events = decks = skipped = 0
    for t in answer:
        failures.seen += 1
        try:
            ev = topdeck.parse_tournament(t, rows)
            if not (start.isoformat() <= ev["date"] <= end.isoformat()):
                continue
            if SKIP.search(ev["name"]):
                skipped += 1
                continue
            n = store_event(con, ev, known)
            con.commit()
            events += bool(n)
            decks += n
        except Exception as e:  # noqa: BLE001 - one odd tournament must not lose the range
            con.rollback()
            failures.add(t.get("TID"), e)
    print(f"topdeck old school {start} – {end}: {events} event(s) with lists, {decks} list(s), "
          f"{skipped} test/other-format event(s) skipped")
    failures.check()
    rows.check()
    load_taxonomy(con)  # aliases, variants, rule sets, duplicates of tcdecks events
    return decks
