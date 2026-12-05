"""The official Premodern ban list, from premodernmagic.com (python -m scraper banlist).

The site's ban-list page (premodernmagic.com/banned-watched) is an AngularJS page filled from two
JSON endpoints: `_serverside/get-banned-cards.php` (the banned cards: name, type, mana cost, text,
the printing it shows) and `_serverside/get-watched-cards.php` (the watch list, empty since 2026).
Neither gives dates; the announcement dates of the changes are in the format's blog posts ("Ban
List Update 2026": Parallax Tide banned on 18 Jan 2026) and stay curated in taxonomy/bans.csv
(the `bans` table, chart markers and the Ban watch page).

The list is stored in `ban_list` (scraper/db.py: card, oracle id, list, fetched date) and is the
authority for Premodern legality: after Scryfall's cards are loaded, a card on the official list
is banned in `cards.premodern` even if Scryfall has not caught up yet, and a card Scryfall bans
that the list no longer has is legal again (an unban; only when every listed card resolves to a
card, so a name spelt the site's own way never unbans one). Only a list fetched within MAX_AGE_DAYS is
applied, so a stale copy never undoes a newer Scryfall change. Differences between the two are
printed on every run: they are rare and worth a look (a new ban to add to taxonomy/bans.csv, a
name the site spells its own way).

When the site is down or answers with something that is not a plausible list, the stored list is
kept and the command exits 1; the refresh run logs that and goes on (scripts/refresh.sh).
"""
import json
from datetime import date

from .util import norm_card

BASE = "https://premodernmagic.com/_serverside/"
LISTS = {"banned": BASE + "get-banned-cards.php", "watched": BASE + "get-watched-cards.php"}
PAGE = "https://premodernmagic.com/banned-watched"
MIN_BANNED = 15     # fewer banned cards than this is a broken answer, not the ban list (33 in Nov 2026)
MAX_AGE_DAYS = 14   # a stored list older than this is not applied to cards.premodern



def parse(body, list_name):
    """Card names from one endpoint's JSON ([{cardName, …}]); ValueError when it is not a list of cards."""
    try:
        rows = json.loads(body)
    except ValueError as e:
        raise ValueError(f"{list_name}: not JSON ({e})") from None
    if not isinstance(rows, list) or not all(isinstance(r, dict) and str(r.get("cardName") or "").strip() for r in rows):
        raise ValueError(f"{list_name}: not a list of cards")
    names = sorted({r["cardName"].strip() for r in rows})
    if list_name == "banned" and len(names) < MIN_BANNED:
        raise ValueError(f"banned: only {len(names)} card(s), expected at least {MIN_BANNED}")
    return names


def fetch(fetcher):
    """{list: [card names]} from premodernmagic.com (never from the page cache)."""
    return {name: parse(fetcher.get_bytes(url, refresh=True), name) for name, url in LISTS.items()}


def store(con, lists, today):
    oracle = dict(con.execute("SELECT norm_name, oracle_id FROM card_names"))
    con.execute("DELETE FROM ban_list")
    con.executemany("INSERT INTO ban_list VALUES (?, ?, ?, ?, ?)",
                    [(card, oracle.get(norm_card(card)), name, today.isoformat(), PAGE)
                     for name, cards in lists.items() for card in cards])
    con.commit()


def stored(con):
    """(fetched date or None, {oracle id or card name: card}) of the stored banned list."""
    rows = con.execute("SELECT card, oracle_id, fetched FROM ban_list WHERE list = 'banned'").fetchall()
    return (max((r[2] for r in rows), default=None), {r[1] or r[0]: r[0] for r in rows})


def differences(con):
    """(on the official list but not banned by Scryfall, banned by Scryfall but not on the official list):
    card names, sorted."""
    _, official = stored(con)
    scryfall = dict(con.execute("SELECT oracle_id, name FROM cards WHERE premodern = 'banned'"))
    return (sorted(card for key, card in official.items() if key not in scryfall),
            sorted(name for oid, name in scryfall.items() if oid not in official))


def apply(con, today):
    """Make cards.premodern follow a fresh stored list; returns the cards changed."""
    fetched, official = stored(con)
    if not fetched or (today - date.fromisoformat(fetched)).days > MAX_AGE_DAYS:
        return []
    # An unban only when every listed card is known: a name the site spells its own way must not
    # unban the card Scryfall bans under its real name.
    unban = not con.execute("SELECT 1 FROM ban_list WHERE list = 'banned' AND oracle_id IS NULL").fetchone()
    changed = []
    for oid, name, legality in con.execute("SELECT oracle_id, name, premodern FROM cards").fetchall():
        want = "banned" if oid in official else ("legal" if legality == "banned" and unban else legality)
        if want != legality:
            con.execute("UPDATE cards SET premodern = ? WHERE oracle_id = ?", (want, oid))
            changed.append(f"{name} {legality} -> {want}")
    con.commit()
    return changed


def curated(con):
    """Cards whose latest change in taxonomy/bans.csv (the `bans` table) disagrees with the official list."""
    _, official = stored(con)
    names = set(official.values())
    latest = {}
    for card, change in con.execute("SELECT card, change FROM bans ORDER BY date"):
        latest[card] = change
    return sorted(c for c, ch in latest.items() if (ch == "banned") != (c in names))


def run(fetcher, con, today=None):
    """Fetch, store and apply the list; returns True when the fetch worked (False: the stored list was kept)."""
    today = today or date.today()
    ok = True
    try:
        lists = fetch(fetcher)
    except Exception as e:  # noqa: BLE001 - any failure (network, HTTP, a changed answer) keeps the stored list
        fetched, _ = stored(con)
        print(f"ban list: premodernmagic.com failed ({type(e).__name__}: {e}); "
              + (f"kept the list fetched {fetched}" if fetched else "no stored list"))
        ok = False
    else:
        before = set(stored(con)[1].values())
        store(con, lists, today)
        print(f"ban list: {len(lists['banned'])} banned, {len(lists['watched'])} watched (premodernmagic.com)")
        new = sorted(set(lists["banned"]) - before) if before else []
        if new:
            print("ban list: newly banned " + ", ".join(new) + ": add the announcement to taxonomy/bans.csv")
    unknown = [r[0] for r in con.execute("SELECT card FROM ban_list WHERE oracle_id IS NULL ORDER BY card")]
    if unknown:
        print("ban list: no card of that name: " + ", ".join(unknown))
    only_official, only_scryfall = differences(con)
    if only_official or only_scryfall:
        print("ban list differs from Scryfall's Premodern legality: "
              + "; ".join(p for p in (only_official and "only on premodernmagic.com: " + ", ".join(only_official),
                                      only_scryfall and "only banned by Scryfall: " + ", ".join(only_scryfall)) if p))
    else:
        print("ban list: same as Scryfall's Premodern legality")
    for change in apply(con, today):
        print(f"ban list: {change}")
    off = curated(con)
    if off:
        print("ban list: taxonomy/bans.csv's latest change disagrees with the official list for " + ", ".join(off))
    return ok
