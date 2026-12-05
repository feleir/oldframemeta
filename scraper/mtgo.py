"""mtgo.com decklists: every player's list and match record from the Premodern Challenges.

https://www.mtgo.com/decklists/YYYY/MM lists the month's events; each event page embeds its data as
`window.MTGO.decklists.data = {...};` (JSON): every player's 75 (`decklists`), every player's match
record (`winloss`, playoff matches included, byes not: total wins equal total losses), the Swiss
standings and the final ranking. Leagues (`premodern-league-…`) only publish 5-0 lists and carry no
records; they are skipped. A Challenge 32 with more than 32 players publishes only its top 32: such an
event gets `events.all_records = 0` and stays out of the win rates. See docs/SOURCES.md.

MTGTop8 and tcdecks already mirror the Challenges (MTGTop8 the top finishers, tcdecks most of the
field). `link` finds those copies (same day, MTGO, mostly the same player names: MTGO login names on
every site) and sets their `events.replaced_by` to the mtgo.com event, which takes their place in
the field (scraper/metasql.py FIELD_SQL): one copy of each Challenge, the complete one. The deck pairs
go into `mtgo_links`, and a paired deck's tcdecks archetype is the mtgo.com deck's
(scraper/cardclass.py apply_mtgo; the others are classified by their cards).
"""
import json
import re
import time
from datetime import date

from bs4 import BeautifulSoup

from . import db, geo
from .util import MTGO_KINDS, Failures, is_recent, norm_player

BASE = "https://www.mtgo.com"
DATA = re.compile(r"window\.MTGO\.decklists\.data\s*=\s*")
SKIP_KINDS = ("league",)  # 5-0 lists only, no match records
MATCH_SHARE = 0.5  # a copy is the same event when at least this share of its decks' players are in it


def index_url(month):
    y, m = month.split("-")
    return f"{BASE}/decklists/{y}/{m}"


def slug_kind(slug):
    """'premodern-challenge-16-2026-11-0512857670' -> 'challenge'; 'premodern-league-…' -> 'league'."""
    words = re.sub(r"^premodern-", "", slug).split("-")
    kind = "-".join(w for w in words if not w.isdigit())
    for k in MTGO_KINDS:
        if k in kind:
            return k
    return kind or "other"


def listed_events(html):
    """How many events of any format a month page lists (0: an empty or broken page)."""
    return (html or "").count('class="decklists-item"')


EMPTY_RETRY_WAITS = (5, 20, 60)  # seconds before fetching an empty month page again


class EmptyMonth(ValueError):
    """A month page that lists no events at all, even after the retries."""


def month_index(fetcher, month, refresh=False, waits=EMPTY_RETRY_WAITS):
    """A month page's HTML. mtgo.com now and then serves a month with an empty list (17 Nov 2026:
    September empty, then 440 events five seconds later), so an empty page is fetched again after a
    pause, up to len(waits) times (replacing the cached copy), before it counts as a failure."""
    html = fetcher.get_text(index_url(month), refresh=refresh)
    for wait in waits:
        if listed_events(html):
            break
        print(f"  {index_url(month)} lists no events; again in {wait} s")
        time.sleep(wait)
        html = fetcher.get_text(index_url(month), refresh=True)
    if not listed_events(html):
        raise EmptyMonth(f"{index_url(month)} lists no events after {len(waits) + 1} tries")
    return html


def parse_index(html):
    """The Premodern events of a month page: [{slug, name, date, kind, url}], leagues included."""
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for a in soup.find_all("a", href=re.compile(r"^/decklist/premodern-")):
        slug = a["href"].rsplit("/", 1)[-1]
        t = a.find("time")
        h = a.find(["h3", "h2"])
        out.append({
            "slug": slug,
            "name": h.get_text(" ", strip=True) if h else slug,
            "date": (t.get("datetime") or "")[:10] if t else None,
            "kind": slug_kind(slug),
            "url": f"{BASE}/decklist/{slug}",
        })
    return out


def event_data(html):
    """The JSON object a decklist page embeds, or None when the page has none."""
    m = DATA.search(html or "")
    if not m:
        return None
    data, _ = json.JSONDecoder().raw_decode(html, m.end())
    return data


def parse_event(html, failures=None):
    """One event page -> {event_id, name, date, players, decks: [...]}, or None without data.

    Each deck: {deck_id, loginid, player, rank, wins, losses, cards: [(board, qty, name, set)]}.
    A player missing from `winloss` gets wins/losses None (counted nowhere), not 0-0.
    """
    data = event_data(html)
    # mtgo.com sometimes serves a page whose data lacks its lists (and records): seen 17 Nov 2026,
    # complete again on the next request. No lists = no usable page.
    if not data or not data.get("decklists"):
        return None
    failures = failures or Failures("mtgo")
    record = {str(r["loginid"]): (int(r["wins"]), int(r["losses"])) for r in data.get("winloss") or []}
    final = {str(r["loginid"]): int(r["rank"]) for r in data.get("final_rank") or [] if r.get("rank")}
    swiss = {str(r["loginid"]): int(r["rank"]) for r in data.get("standings") or [] if r.get("rank")}
    decks = []
    for dl in data.get("decklists") or []:
        failures.seen += 1
        try:
            login = str(dl["loginid"])
            merged = {}
            for board, key in (("main", "main_deck"), ("side", "sideboard_deck")):
                for c in dl.get(key) or []:
                    attrs = c["card_attributes"]
                    k = (board, attrs["card_name"].strip())
                    qty, set_code = merged.get(k, (0, attrs.get("cardset")))
                    merged[k] = (qty + int(c["qty"]), set_code)
            if not merged:
                raise ValueError("empty list")
            wins, losses = record.get(login, (None, None))
            decks.append({
                "deck_id": str(dl["decktournamentid"]),
                "loginid": login,
                "player": dl["player"].strip(),
                "rank": final.get(login) or swiss.get(login),
                "wins": wins,
                "losses": losses,
                "cards": [(b, q, n, s) for (b, n), (q, s) in merged.items()],
            })
        except Exception as e:  # noqa: BLE001 - one odd list must not lose the event
            failures.add(f"deck {dl.get('decktournamentid')} of event {data.get('event_id')}", e)
    players = (data.get("player_count") or {}).get("players")
    players = int(players) if players else len(decks)
    # Every player's record is there (Challenge 32s with more than 32 players publish only the top 32's
    # lists and records): then, byes aside, every win has its loss and the decks' rates are unbiased.
    full = (len(decks) >= players and len(record) >= players
            and sum(w for w, _ in record.values()) == sum(l for _, l in record.values()))
    return {
        "event_id": str(data["event_id"]),
        "name": data.get("description") or data.get("site_name"),
        "date": (data.get("starttime") or "")[:10],
        "players": players,
        "all_records": full,
        "records": len(record),
        "decks": decks,
    }


def store_event(con, ev, url):
    """Upsert one parsed event with its decks and card lists; returns the events.id."""
    event_id = db.upsert_event(con, "mtgo", ev["event_id"], name=ev["name"], date=ev["date"],
                               players=ev["players"], platform="mtgo", url=url,
                               kind=geo.event_kind(ev["name"], "mtgo"),  # as for every event (geo.annotate)
                               all_records=int(ev["all_records"]))
    for d in ev["decks"]:
        rank = d["rank"]
        deck_id = db.upsert_deck(
            con, "mtgo", d["deck_id"], event_id=event_id, player=d["player"], archetype=None,
            rank_text=str(rank) if rank else None, rank_low=rank, rank_high=rank,
            url=f"{url}#{d['loginid']}", has_list=1, wins=d["wins"], losses=d["losses"])
        con.execute("DELETE FROM deck_cards WHERE deck_id = ?", (deck_id,))
        con.executemany(
            "INSERT INTO deck_cards (deck_id, board, raw_name, set_code, qty) VALUES (?,?,?,?,?)",
            [(deck_id, b, n, s, q) for b, q, n, s in d["cards"]])
    return event_id


def scrape(fetcher, con, start, end):
    """Store every Premodern Challenge (and other non-league event) mtgo.com lists in the range.

    One month page per month in the range, then each event page (cached: a published page does not
    change). Raises when too many events or lists could not be parsed (util.Failures).
    """
    months = sorted({f"{d.year:04d}-{d.month:02d}" for d in (start, end)})
    failures = Failures("mtgo")
    lists = Failures("mtgo lists")
    events = decks = 0
    for month in months:
        try:
            listed = parse_index(month_index(fetcher, month, refresh=is_recent(end)))
        except EmptyMonth as ex:
            # Some months stay empty on every try (November and December 2025, 17 Nov 2026): skipped
            # with a warning, so `month` and the refresh carry on. A parser broken by a redesign shows
            # up in `scraper check` (no mtgo decks this month after 100+ the month before).
            print(f"  mtgo WARNING: {ex}; month skipped")
            continue
        except Exception as ex:  # noqa: BLE001 - counted: the month page could not be fetched or read
            failures.seen += 1
            failures.add(index_url(month), ex)
            continue
        wanted = [e for e in listed if e["kind"] not in SKIP_KINDS
                  and e["date"] and start.isoformat() <= e["date"] <= end.isoformat()]
        print(f"mtgo {month}: {len(listed)} Premodern event(s), {len(wanted)} without leagues")
        for e in wanted:
            failures.seen += 1
            try:
                ev = parse_event(fetcher.get_text(e["url"]), lists)
                for wait in EMPTY_RETRY_WAITS:  # an empty answer, like the month pages': again, not from the cache
                    if ev is not None and ev["records"]:
                        break
                    print(f"  {e['url']} has no lists or no records; again in {wait} s")
                    time.sleep(wait)
                    ev = parse_event(fetcher.get_text(e["url"], refresh=True), lists)
                if ev is None:
                    raise ValueError("no decklist data on the page")
                store_event(con, ev, e["url"])
                con.commit()
                events += 1
                decks += len(ev["decks"])
                print(f"  {e['slug']}: {len(ev['decks'])} deck(s), {ev['players']} player(s)")
            except Exception as ex:  # noqa: BLE001 - one odd page must not lose the month
                con.rollback()
                failures.add(e["url"], ex)
    print(f"mtgo: {events} event(s), {decks} deck(s)")
    failures.check()
    lists.check()
    return decks


# --- copies of the same event on MTGTop8 and tcdecks ---------------------------------------------

def link(con, start, end):
    """Pair mtgo.com events in the range with their MTGTop8 / tcdecks copies; returns the copies found.

    A copy is an MTGO event of another source within a day of the mtgo.com event, not a league, at
    least MATCH_SHARE of whose decks have a player of the mtgo.com event (names folded with
    util.norm_player). Each copy gets events.replaced_by (it leaves the field: metasql FIELD_SQL) and
    its matched decks a row in mtgo_links. Recomputed for the range on every run.
    """
    span = (start.isoformat(), end.isoformat())
    mtgo_events = con.execute(
        "SELECT id, date FROM events WHERE source = 'mtgo' AND date BETWEEN ? AND ?", span).fetchall()
    players = {}
    for ev in mtgo_events:
        players[ev["id"]] = {norm_player(r["player"]): r["id"] for r in con.execute(
            "SELECT id, player FROM decks WHERE event_id = ?", (ev["id"],))}
    con.execute("DELETE FROM mtgo_links WHERE mtgo_deck_id IN (SELECT d.id FROM decks d JOIN events e "
                "ON e.id = d.event_id WHERE e.source = 'mtgo' AND e.date BETWEEN ? AND ?)", span)
    # Only the copies of mtgo.com events: TopDeck.gg's (scraper/topdeck.py link) are its own.
    con.execute("UPDATE events SET replaced_by = NULL WHERE source <> 'mtgo' AND date BETWEEN ? AND ? "
                "AND replaced_by IN (SELECT id FROM events WHERE source = 'mtgo')", span)
    copies = con.execute(
        "SELECT id, date, name FROM events WHERE source <> 'mtgo' AND platform = 'mtgo' "
        "AND date BETWEEN date(?, '-1 day') AND date(?, '+1 day')", span).fetchall()
    found = 0
    for cp in copies:
        decks = con.execute("SELECT id, player FROM decks WHERE event_id = ?", (cp["id"],)).fetchall()
        if not decks or "league" in (cp["name"] or "").lower():
            continue
        best, best_pairs = None, []
        day = date.fromisoformat(cp["date"])
        for ev in mtgo_events:
            if abs((date.fromisoformat(ev["date"]) - day).days) > 1:
                continue
            pairs = [(players[ev["id"]][k], d["id"]) for d in decks
                     if (k := norm_player(d["player"])) in players[ev["id"]]]
            if len(pairs) > len(best_pairs):
                best, best_pairs = ev["id"], pairs
        if best is None or len(best_pairs) < MATCH_SHARE * len(decks):
            continue
        con.execute("UPDATE events SET replaced_by = ? WHERE id = ?", (best, cp["id"]))
        con.executemany("INSERT OR REPLACE INTO mtgo_links (mtgo_deck_id, deck_id, method) VALUES (?, ?, 'player+date')",
                        best_pairs)
        found += 1
    con.commit()
    print(f"mtgo: {found} MTGTop8/tcdecks cop(y/ies) of {len(mtgo_events)} mtgo.com event(s) replaced")
    return found
