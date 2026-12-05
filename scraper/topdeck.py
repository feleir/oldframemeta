"""TopDeck.gg: paper Premodern tournaments with every player's standing, record and (mostly) list, and
the round pairings.

TopDeck.gg runs tournaments for organisers and publishes them through its API (docs/SOURCES.md):
POST https://topdeck.gg/api/v2/tournaments with the game, the format and a date range returns the
month's tournaments (leagues are left out unless asked for; they stay out) with their standings
(name, player id, wins, losses, draws, decklist) and, with `rounds`, every round's tables (the two
players, the winner or "Draw"). One request per month: the endpoint allows 5 a minute, so requests
are spaced by POST_INTERVAL. The API key is read from TOPDECK_API_KEY and sent in the Authorization
header only (never cached, logged or stored); without it `topdeck` says so and does nothing.

Player ids: TopDeck's ids identify a player across tournaments. They are only needed to tie a round's
tables to the standings, so before anything is cached or stored each is replaced by a hash salted
with the tournament id (player_key): stable within one tournament, unrelated across tournaments. No
player is followed from event to event (TopDeck's Developer Terms: no profiles of individual players).
Names are stored as on the other sources (standings and deck pages) and overwritten on every import,
so a player who deleted their account shows as TopDeck shows them ("Deleted User").

Stored as events (source 'topdeck', platform paper unless the name says online, country from the
event's location, kind as geo.event_kind), decks (placing = order of the standings, wins, losses,
draws, the card list from deckObj or the decklist text, TopDeck's archetype label as decks.archetype:
free text, only a hint for the classifier), and `matches` (event, round, the two decks, the winner or
NULL for a draw, whether it is a top-cut round). An event has all_records = 1 when every player has a
record (wins equal losses, byes not counted) and at least MIN_LISTS of them a list: the win rates use
only those.

Copies: organisers often post the same tournament on tcdecks or MTGTop8 too. `link` finds them (a day
apart at most, the same platform, at least MATCH_SHARE of the smaller event's players in common by
name) and sets their events.replaced_by to the TopDeck event, which has the whole field; the deck pairs
go into topdeck_links, and a paired deck takes its tcdecks twin's archetype (cardclass.apply_topdeck).
"""
import hashlib
import os
import re
from datetime import date, datetime, timedelta, timezone

from . import db, geo
from .link import match_decks, name_keys
from .util import Failures, is_recent

API = "https://topdeck.gg/api"
SITE = "https://topdeck.gg"
GAME = "Magic: The Gathering"
FORMAT = "Premodern"
POST_INTERVAL = 15  # seconds between POST /v2/tournaments (TopDeck allows 5 a minute)
MIN_LISTS = 0.8     # share of players with a list for an event's records to count in the win rates
MATCH_SHARE = 0.5   # a tcdecks / MTGTop8 event is a copy when this share of the smaller event's players are in both
SIZE_SLACK = 0.2    # ... and the player counts, where the copy gives one, differ by at most this share (or 2)
COLUMNS = ["name", "id", "wins", "losses", "draws", "decklist"]
_ONLINE = re.compile(r"\b(online|webcam|spelltable|discord)\b", re.I)
BOARDS = {"mainboard": "main", "main": "main", "sideboard": "side", "side": "side"}


def api_key():
    """The API key from TOPDECK_API_KEY, or None."""
    return os.environ.get("TOPDECK_API_KEY") or None


def player_key(tid, player_id):
    """A player's key within one tournament: a hash of the tournament and TopDeck's player id, so the
    same player has unrelated keys in two tournaments."""
    return hashlib.sha256(f"{tid}\x1f{player_id}".encode()).hexdigest()[:16]


def strip_ids(answer):
    """The API's answer with every player id replaced by its player_key (what the cache keeps)."""
    if not isinstance(answer, list):
        return answer
    for t in answer:
        tid = t.get("TID") or ""
        for s in t.get("standings") or []:
            if s.get("id"):
                s["id"] = player_key(tid, s["id"])
        for r in t.get("rounds") or []:
            for table in r.get("tables") or []:
                for p in table.get("players") or []:
                    if p.get("id"):
                        p["id"] = player_key(tid, p["id"])
                if table.get("winner_id"):
                    table["winner_id"] = player_key(tid, table["winner_id"])
    return answer


def unix(d):
    return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp())


def request_body(start, end, fmt=FORMAT, rounds=True):
    """The POST body for the `fmt` tournaments that started between two dates (inclusive), with their rounds' tables
    and players when `rounds`. The window reaches a day further on each side: TopDeck's start times are instants, and
    an evening event in the Americas starts on the next UTC day (scrape keeps the events whose local date is in the
    range). The body is the answer's cache key (fetch.post_json): keep it stable."""
    body = {"game": GAME, "format": fmt, "start": unix(start - timedelta(days=1)), "end": unix(end + timedelta(days=2)) - 1,
            "columns": COLUMNS, "rounds": rounds}
    if rounds:
        body |= {"tables": ["table", "players", "winner", "status"], "players": ["name", "id"]}
    return body


def fetch_tournaments(fetcher, start, end, key, fmt=FORMAT, rounds=True, refresh=False):
    """The tournaments of a date range, the one TopDeck.gg call (Premodern here, Old School: scraper/ostopdeck.py),
    player ids already replaced before caching (strip_ids)."""
    return fetcher.post_json(f"{API}/v2/tournaments", request_body(start, end, fmt, rounds), headers={"Authorization": key},
                             refresh=refresh, transform=strip_ids, interval=POST_INTERVAL)


def parse_list(deck_obj, text):
    """[(board, qty, name)] from TopDeck's deckObj ({"Mainboard": {name: {count}}, "Sideboard": …}), else
    its decklist text ("~~Mainboard~~\\n4 Card\\n…"; the API escapes the line breaks)."""
    merged = {}
    if isinstance(deck_obj, dict):
        for section, cards in deck_obj.items():
            board = BOARDS.get(section.lower())
            if board is None or not isinstance(cards, dict):
                continue
            for name, c in cards.items():
                qty = int((c or {}).get("count") or 0) if isinstance(c, dict) else int(c or 0)
                if qty > 0 and name.strip():
                    merged[(board, name.strip())] = merged.get((board, name.strip()), 0) + qty
    if not merged and isinstance(text, str) and text.strip():
        board = "main"
        for line in text.replace("\\n", "\n").replace("\\'", "'").splitlines():
            line = line.strip()
            m = re.fullmatch(r"~~\s*(\w+)\s*~~", line)
            if m:
                board = BOARDS.get(m.group(1).lower())
                continue
            m = re.fullmatch(r"(\d+)\s*x?\s+(.+)", line)
            if m and board:
                k = (board, m.group(2).strip())
                merged[k] = merged.get(k, 0) + int(m.group(1))
    return [(b, q, n) for (b, n), q in merged.items()]


def local_date(ts, event_data=None):
    """The event's date where it was played: its start instant shifted by the longitude's solar offset (15° an
    hour; "Premodern 11/16" in Ohio starts at 00:00 UTC on the 17th, 18:00 local on the 16th). UTC without one."""
    t = datetime.fromtimestamp(int(ts), tz=timezone.utc)
    lng = (event_data or {}).get("lng") if isinstance(event_data, dict) else None
    if isinstance(lng, (int, float)) and -180 <= lng <= 180:
        t += timedelta(hours=round(lng / 15))
    return t.date().isoformat()


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def platform_of(name):
    """'webcam' for an online event (by its name, an Endstep one included: geo.is_endstep), 'mtgo' when it says
    MTGO, else 'paper'."""
    if _ONLINE.search(name or "") or geo.is_endstep(name):
        return "webcam"
    return geo.infer_platform(name) or "paper"


def location(event_data):
    """(where, country) from eventData: "City, State, Country" (or the address) and the country."""
    e = event_data if isinstance(event_data, dict) else {}
    country = geo.country_of_place(e.get("country"), e.get("address"), e.get("state"))
    parts = [p.strip() for p in (e.get("city"), e.get("state"), e.get("country")) if isinstance(p, str) and p.strip()]
    return (", ".join(parts) or (e.get("address") or "").strip() or None), country


def parse_rounds(rounds, keys):
    """[{round, label, table, a, b, winner, top_cut}] from the API's rounds; `keys` are the player keys in
    the standings. Swiss rounds keep their number; top-cut rounds ("Top 8", "Finals") follow in order.
    Byes and tables without a result are left out; so is a table with a player not in the standings."""
    out = []
    swiss = [r["round"] for r in rounds or [] if isinstance(r.get("round"), int)]
    cut = max(swiss, default=0)
    for r in rounds or []:
        label = r.get("round")
        if isinstance(label, int):
            number, top_cut = label, False
        else:
            cut += 1
            number, top_cut = cut, True
        for t in r.get("tables") or []:
            players = t.get("players") or []
            if len(players) != 2 or (t.get("status") or "").lower() != "completed":
                continue
            a, b = (p.get("id") for p in players)
            if a not in keys or b not in keys or a == b:
                continue
            if t.get("winner") == "Draw":
                winner = None
            elif t.get("winner_id") in (a, b):
                winner = t["winner_id"]
            else:
                continue
            out.append({"round": number, "label": str(label), "table": _int(t.get("table")) or len(out) + 1,
                        "a": a, "b": b, "winner": winner, "top_cut": top_cut})
    return out


def parse_tournament(t, failures=None):
    """One tournament of the API's answer -> {tid, name, date, players, platform, where, country,
    all_records, decks: [{key, player, rank, wins, losses, draws, label, cards}], matches}."""
    failures = failures or Failures("topdeck")
    tid = t["TID"]
    name = (t.get("tournamentName") or tid).strip()
    day = local_date(t["startDate"], t.get("eventData"))
    decks, seen = [], set()
    for rank, s in enumerate(t.get("standings") or [], 1):
        failures.seen += 1
        try:
            key = s["id"]
            if not key or key in seen:
                raise ValueError("no player id, or the same player twice")
            seen.add(key)
            decks.append({
                "key": key, "player": (s.get("name") or "").strip() or None, "rank": rank,
                "wins": _int(s.get("wins")), "losses": _int(s.get("losses")), "draws": _int(s.get("draws")),
                "label": (s.get("archetype") or "").strip() or None,
                "cards": parse_list(s.get("deckObj"), s.get("decklist")),
            })
        except Exception as e:  # noqa: BLE001 - one odd row must not lose the event
            failures.add(f"a standing of {tid}", e)
    where, country = location(t.get("eventData"))
    players = len(decks)
    lists = sum(1 for d in decks if d["cards"])
    recorded = [d for d in decks if d["wins"] is not None and d["losses"] is not None]
    full = (players > 0 and len(recorded) == players and lists >= MIN_LISTS * players
            and sum(d["wins"] for d in decks) == sum(d["losses"] for d in decks))
    return {
        "tid": tid, "name": name, "date": day, "players": players, "platform": platform_of(name),
        "where": where, "country": country, "all_records": full, "lists": lists, "decks": decks,
        "matches": parse_rounds(t.get("rounds"), seen),
    }


def event_url(tid):
    return f"{SITE}/event/{tid}"


def store_event(con, ev):
    """Upsert one parsed tournament with its decks, lists and matches; returns the events.id.

    Decks no longer in the standings (a player removed, a re-imported event) go, with their lists,
    links and matches."""
    url = event_url(ev["tid"])
    event_id = db.upsert_event(con, "topdeck", ev["tid"], name=ev["name"], date=ev["date"], players=ev["players"],
                               platform=ev["platform"], url=url, country=ev["country"],
                               kind=geo.event_kind(ev["name"], ev["platform"]), all_records=int(ev["all_records"]))
    ids = {}
    for d in ev["decks"]:
        ids[d["key"]] = db.upsert_deck(
            con, "topdeck", f"{ev['tid']}/{d['key']}", event_id=event_id, player=d["player"], archetype=d["label"],
            rank_text=str(d["rank"]), rank_low=d["rank"], rank_high=d["rank"], url=url,
            has_list=int(bool(d["cards"])), wins=d["wins"], losses=d["losses"], draws=d["draws"])
        con.execute("DELETE FROM deck_cards WHERE deck_id = ?", (ids[d["key"]],))
        con.executemany("INSERT INTO deck_cards (deck_id, board, raw_name, set_code, qty) VALUES (?,?,?,?,?)",
                        [(ids[d["key"]], b, n, None, q) for b, q, n in d["cards"]])
    stale = [r[0] for r in con.execute("SELECT id FROM decks WHERE event_id = ?", (event_id,)) if r[0] not in ids.values()]
    for deck_id in stale:
        con.execute("DELETE FROM matches WHERE deck_a = ? OR deck_b = ?", (deck_id, deck_id))
        con.execute("DELETE FROM topdeck_links WHERE topdeck_deck_id = ?", (deck_id,))
        con.execute("DELETE FROM deck_cards WHERE deck_id = ?", (deck_id,))
        con.execute("DELETE FROM decks WHERE id = ?", (deck_id,))
    con.executemany(
        """INSERT INTO matches (event_id, round, round_label, table_no, deck_a, deck_b, winner, top_cut)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT (event_id, round, table_no) DO UPDATE SET round_label = excluded.round_label,
               deck_a = excluded.deck_a, deck_b = excluded.deck_b, winner = excluded.winner, top_cut = excluded.top_cut""",
        [(event_id, m["round"], m["label"], m["table"], ids[m["a"]], ids[m["b"]],
          ids[m["winner"]] if m["winner"] else None, int(m["top_cut"])) for m in ev["matches"]])
    return event_id


def played(ev):
    """Whether a parsed tournament has results: a match, or a player with a game won, lost or drawn. TopDeck.gg keeps
    events that never reported a round (a pre-registration list, a side event never run): their "standings" are
    the sign-up order, so their "winner" means nothing (UK Premodern Nationals 2026's 14-player shell, 16 May 2026)."""
    return bool(ev["matches"]) or any((d["wins"] or 0) + (d["losses"] or 0) + (d["draws"] or 0) for d in ev["decks"])


def drop_event(con, tid):
    """Remove a stored TopDeck event's decks, lists, links and matches, and the event itself unless another event
    points at it (same_as, duplicate_of, replaced_by). Returns whether anything was stored under `tid`."""
    row = con.execute("SELECT id FROM events WHERE source = 'topdeck' AND source_id = ?", (tid,)).fetchone()
    if not row:
        return False
    event_id = row[0]
    con.execute("DELETE FROM matches WHERE event_id = ?", (event_id,))
    for (deck_id,) in con.execute("SELECT id FROM decks WHERE event_id = ?", (event_id,)).fetchall():
        con.execute("DELETE FROM topdeck_links WHERE topdeck_deck_id = ?", (deck_id,))
        con.execute("DELETE FROM deck_cards WHERE deck_id = ?", (deck_id,))
        con.execute("DELETE FROM decks WHERE id = ?", (deck_id,))
    refs = [c for c in ("same_as", "duplicate_of", "replaced_by") if c in db.columns(con, "events")]
    if not any(con.execute(f"SELECT 1 FROM events WHERE {c} = ? LIMIT 1", (event_id,)).fetchone() for c in refs):
        con.execute("DELETE FROM events WHERE id = ?", (event_id,))
    return True


def prune_unplayed(con):
    """Remove stored TopDeck events that never reported a result (played() false: no match, every record 0-0-0),
    whatever their month: the import only re-reads recent months, so a shell stored before scrape() skipped them
    (UK Premodern Nationals 2026's sign-up list, May 2026) would stay for good. Returns the events removed."""
    has = "wins" in db.columns(con, "decks")
    if not has:
        return 0
    tids = [r[0] for r in con.execute(
        """SELECT e.source_id FROM events e WHERE e.source = 'topdeck'
             AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.event_id = e.id)
             AND NOT EXISTS (SELECT 1 FROM decks d WHERE d.event_id = e.id
                             AND COALESCE(d.wins, 0) + COALESCE(d.losses, 0) + COALESCE(d.draws, 0) > 0)""")]
    for tid in tids:
        drop_event(con, tid)
    con.commit()
    return len(tids)


def scrape(fetcher, con, start, end, refresh=False):
    """Store the TopDeck.gg Premodern tournaments that started in [start, end]; returns the decks stored,
    or None without an API key (skipped, not a failure: the refresh goes on)."""
    key = api_key()
    if not key:
        print("topdeck: TOPDECK_API_KEY is not set; skipped")
        return None
    answer = fetch_tournaments(fetcher, start, end, key, refresh=refresh or is_recent(end))
    if not isinstance(answer, list):
        raise RuntimeError(f"topdeck: unexpected answer for {start} – {end}: {str(answer)[:200]}")
    failures, rows = Failures("topdeck"), Failures("topdeck standings")
    events = decks = matches = full = unplayed = 0
    for t in answer:
        failures.seen += 1
        try:
            ev = parse_tournament(t, rows)
            if not ev["decks"] or not (start.isoformat() <= ev["date"] <= end.isoformat()):
                continue
            if not played(ev):
                # No results yet (or ever): not stored, and gone if an earlier run stored it. Picked up once a round is in.
                if drop_event(con, ev["tid"]):
                    con.commit()
                    print(f"topdeck: {ev['name']} ({ev['tid']}) has no results; removed")
                unplayed += 1
                continue
            store_event(con, ev)
            con.commit()
            events += 1
            decks += len(ev["decks"])
            matches += len(ev["matches"])
            full += ev["all_records"]
        except Exception as e:  # noqa: BLE001 - one odd tournament must not lose the month
            con.rollback()
            failures.add(t.get("TID"), e)
    pruned = prune_unplayed(con)
    print(f"topdeck {start:%Y-%m}: {events} event(s) ({full} with every record), {decks} deck(s), {matches} match(es)"
          + (f", {unplayed} without results skipped" if unplayed else "")
          + (f", {pruned} stored event(s) without results removed" if pruned else ""))
    failures.check()
    rows.check()
    return decks


# --- copies of the same tournament on tcdecks and MTGTop8 -----------------------------------------

def _decks(con, event_id):
    out = []
    for r in con.execute("SELECT id, player, rank_low, rank_high FROM decks WHERE event_id = ? ORDER BY id", (event_id,)):
        d = dict(r)
        d["keys"] = name_keys(d["player"])
        out.append(d)
    return out


def _platform_class(platform):
    return "mtgo" if platform == "mtgo" else ("webcam" if platform == "webcam" else "paper")


def link(con, start, end):
    """Pair TopDeck events in [start, end] with their tcdecks / MTGTop8 copies; returns the copies found.

    A copy is a tcdecks or MTGTop8 event at most a day from the TopDeck event, on the same platform (an
    MTGTop8 event without one counts as paper), not already replaced by an mtgo.com event, with at least
    MATCH_SHARE of the smaller event's players in common (names folded, word order ignored:
    link.name_keys) and, when the copy gives a player count, about the same size (SIZE_SLACK: the
    $1k warm-up the day before a $5k shares most of its players but is another tournament). Each copy gets events.replaced_by (it leaves the field: metasql FIELD_SQL) and its
    decks are paired with the TopDeck decks (link.match_decks: the same name, then close spellings) into
    topdeck_links. Recomputed for the range on every run.
    """
    span = (start.isoformat(), end.isoformat())
    ours = con.execute("SELECT id, date, platform, players FROM events WHERE source = 'topdeck' AND date BETWEEN ? AND ?",
                       span).fetchall()
    con.execute("DELETE FROM topdeck_links WHERE topdeck_deck_id IN (SELECT d.id FROM decks d JOIN events e "
                "ON e.id = d.event_id WHERE e.source = 'topdeck' AND e.date BETWEEN ? AND ?)", span)
    con.execute("UPDATE events SET replaced_by = NULL WHERE replaced_by IN "
                "(SELECT id FROM events WHERE source = 'topdeck' AND date BETWEEN ? AND ?)", span)
    if not ours:
        con.commit()
        return 0
    decks = {ev["id"]: _decks(con, ev["id"]) for ev in ours}
    keys = {i: set().union(*(d["keys"] for d in ds)) if ds else set() for i, ds in decks.items()}
    copies = con.execute(
        "SELECT id, date, name, platform, players FROM events WHERE source IN ('tcdecks', 'mtgtop8') AND replaced_by IS NULL "
        "AND date BETWEEN date(?, '-1 day') AND date(?, '+1 day')", span).fetchall()
    found, pairs = 0, []
    for cp in copies:
        if geo.infer_platform(cp["name"]) == "mtgo":
            continue
        cdecks = _decks(con, cp["id"])
        if not cdecks:
            continue
        day = date.fromisoformat(cp["date"])
        best, best_common = None, 0
        for ev in ours:
            if abs((date.fromisoformat(ev["date"]) - day).days) > 1:
                continue
            if _platform_class(cp["platform"]) != _platform_class(ev["platform"]):
                continue
            # Another tournament of the same players (the warm-up the day before) has another size.
            if cp["players"] and abs(cp["players"] - ev["players"]) > max(2, SIZE_SLACK * ev["players"]):
                continue
            if len(cdecks) > ev["players"]:
                continue
            common = sum(1 for d in cdecks if d["keys"] & keys[ev["id"]])
            if common > best_common:
                best, best_common = ev["id"], common
        if best is None or best_common < MATCH_SHARE * min(len(cdecks), len(decks[best])):
            continue
        con.execute("UPDATE events SET replaced_by = ? WHERE id = ?", (best, cp["id"]))
        pairs += [(ours_id, theirs, method) for theirs, ours_id, method in match_decks(cdecks, decks[best])]
        found += 1
    con.executemany("INSERT OR REPLACE INTO topdeck_links (topdeck_deck_id, deck_id, method) VALUES (?, ?, ?)", pairs)
    con.commit()
    print(f"topdeck: {found} tcdecks/MTGTop8 cop(y/ies) of {len(ours)} TopDeck event(s) replaced, {len(pairs)} deck pair(s)")
    return found
