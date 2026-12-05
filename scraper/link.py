"""Match tcdecks decks to the MTGTop8 deck of the same player at the same event.

Events first, then decks inside each matched pair of events:

1. Event pairs. A tcdecks event and an MTGTop8 event are candidates when their dates are at most
   a day apart, their platforms agree (an MTGO event only pairs with an MTGO event; an MTGO
   League never with a Challenge) and they share players. Pairs are taken greedily, strongest
   player overlap first, one-to-one, and only when at least half of the smaller event's players
   are in common or the pair is a clear best match (several players, at least twice the
   overlap of either event's next candidate). The MTGTop8 event's `same_as` is its pair.
2. Decks inside a pair: the same player name (`util.norm_player`, with or without quoted/parenthetical
   nicknames, or the same words in any order: "Loffredo Stefano" = "Stefano Loffredo"), then close
   spellings (similarity >= 0.85: "Travis Limber" / "Travis Limbert", encoding damage like
   "B?ínek" / "Břínek"), then identical/near-identical main-deck card lists (multiset Jaccard >= 0.90
   when both sides have lists, catching handle vs real-name differences like "Emamissa" / "Emanuele
   Missaglia"), preferring an overlapping placing.

`link(con, start, end)` owns the tcdecks events dated in [start, end]: it rewrites their deck
links. Events up to WINDOW days outside the range take part in the matching, so twins on either
side of a month boundary pair up whichever month is linked.

Same-source duplicates come first: a site sometimes lists one tournament twice (a corrected
re-upload, the same event under a second name: "Dustbowl Dustup" and "Event for Charity @ Dust
Bowl Crew"). Two events of one source are copies when they are at most a day apart, on the same
platform (and MTGO kind), at least DUP_SHARE of the smaller one's players are in the other, and
their placings agree: at least DUP_RANKS of those players placed alike, or DUP_RANKS_SAME_SIZE when
both give the same player count (a re-upload that reorders the top 8; MTGTop8 gives no count). The
copy (fewer decks; on a tie the later listing, higher source id) gets `events.duplicate_of` = the
event kept, takes no part in the matching, and is left out of the field (scraper/metasql.py,
web/lib/queries/events.ts).
"""
import re
from datetime import date, timedelta
from difflib import SequenceMatcher

from .util import MTGO_KINDS, fold, norm_player

WINDOW = 3          # days of context loaded on each side of the range for the event matching
MIN_SHARE = 0.5     # share of the smaller event's players in common that makes a pair
CLEAR_BEST = 3      # or at least this many players in common ...
CLEAR_FACTOR = 2    # ... and this many times the overlap of either event's next candidate
FUZZY = 0.85        # minimum name similarity for a fuzzy deck link (inside a matched pair only)
FUZZY_NO_RANK = 0.92  # the same when the placings do not overlap or are unknown
WORD_MIN = 0.75     # and each word of the shorter name at least this close to a word of the other
CARDS_MIN = 40      # minimum main-deck cards on each side for a card-list deck link
CARDS_JACCARD = 0.90  # minimum weighted multiset Jaccard similarity for a card-list deck link
DUP_SHARE = 0.75    # same-source copy: share of the smaller event's players in the other ...
DUP_RANKS = 0.75    # ... and share of them placed alike (overlapping placings)
DUP_RANKS_SAME_SIZE = 0  # the same when both events give the same player count

_NICK = re.compile(r'(?:"[^"]*"|\u201c[^\u201d]*\u201d|\([^)]*\))')


def _overlap(a, b):
    return (a["rank_low"] is not None and b["rank_low"] is not None
            and a["rank_low"] <= b["rank_high"] and b["rank_low"] <= a["rank_high"])


def name_keys(name):
    """Keys under which two spellings of a player name are the same player: the folded name, its words
    sorted (name order differs between sites), and the same with quoted/parenthetical nicknames removed."""
    out = set()
    for variant in (name or "", _NICK.sub(" ", name or "")):
        words = re.findall(r"[a-z0-9]+", fold(variant).replace("_", ""))
        for k in (norm_player(variant), "".join(sorted(words))):
            if k:
                out.add(k)
    return out


def card_jaccard(ma, mb):
    """Weighted multiset Jaccard similarity (0..1) of two main-deck `{card_key: qty}` dicts."""
    if not ma or not mb:
        return 0.0
    tot_a = sum(ma.values())
    tot_b = sum(mb.values())
    if tot_a < CARDS_MIN or tot_b < CARDS_MIN:
        return 0.0
    inter = sum(min(q, mb.get(k, 0)) for k, q in ma.items())
    union = tot_a + tot_b - inter
    return inter / union if union else 0.0


def _load_main_cards(con, deck_ids):
    """Load main-deck `{card_key: qty}` maps for `deck_ids` (chunked for SQLite parameter limits)."""
    ids = sorted(set(deck_ids))
    out = {}
    for i in range(0, len(ids), 500):
        chunk = ids[i:i + 500]
        ph = ", ".join(["?"] * len(chunk))
        for r in con.execute(
            f"SELECT deck_id, COALESCE(oracle_id, lower(trim(raw_name))) AS k, SUM(qty) AS q "
            f"FROM deck_cards WHERE board = 'main' AND deck_id IN ({ph}) GROUP BY deck_id, k",
            chunk,
        ):
            if r[1]:
                out.setdefault(r[0], {})[r[1]] = r[2]
    return out


def similarity(a, b):
    """0..1 similarity of two player names, word order ignored; '?' (a character lost to an
    encoding error) is dropped first."""
    wa, wb = _words(a), _words(b)
    x, y = " ".join(sorted(wa)), " ".join(sorted(wb))
    if not x or not y:
        return 0.0
    ratio = SequenceMatcher(None, x, y).ratio()
    if len(wa) >= 2 and len(wb) >= 2:
        # Every word of the shorter name must be close to a word of the other: "Marco Cutrì" is
        # not "Maicol Cutrì", however alike the whole strings look.
        short, other = sorted((wa, wb), key=len)
        if min(max(SequenceMatcher(None, w, o).ratio() for o in other) for w in short) < WORD_MIN:
            return min(ratio, WORD_MIN)
    return ratio


def _words(name):
    return re.findall(r"[a-z0-9]+", fold(name).replace("?", "").replace("_", ""))


def _kind(name):
    """MTGO event kind from its name, so a League never pairs with the same day's Challenge."""
    s = (name or "").lower()
    for k in MTGO_KINDS:
        if k in s:
            return k
    return None


def compatible(tc, t8):
    """Platforms agree. MTGTop8 only marks MTGO events (by name); tcdecks has a platform."""
    t8_mtgo = "MTGO" in (t8["name"] or "")
    tc_mtgo = tc["platform"] == "mtgo"
    if t8_mtgo and not tc_mtgo:
        return False
    if "MTGO" in (tc["name"] or "") and not t8_mtgo:
        return False
    if t8_mtgo:
        a, b = _kind(tc["name"]), _kind(t8["name"])
        if a and b and a != b:
            return False
    return True


def _load(con, source, lo, hi):
    events = {r["id"]: dict(r) for r in con.execute(
        "SELECT id, source_id, name, date, platform, players FROM events WHERE source = ? AND date BETWEEN ? AND ?",
        (source, lo, hi))}
    decks = {}
    for r in con.execute(
            "SELECT d.id, d.event_id, d.player, d.rank_low, d.rank_high FROM decks d JOIN events e "
            "ON e.id = d.event_id WHERE d.source = ? AND e.date BETWEEN ? AND ? ORDER BY d.id",
            (source, lo, hi)):
        d = dict(r)
        d["keys"] = name_keys(d["player"])
        decks.setdefault(d["event_id"], []).append(d)
    for eid, ev in events.items():
        ev["decks"] = decks.get(eid, [])
        ev["keys"] = set().union(*(d["keys"] for d in ev["decks"])) if ev["decks"] else set()
    return events


def _same_platform(a, b, source):
    """Platforms (and MTGO kinds) agree. MTGTop8's platform column is copied from its tcdecks twin,
    so for MTGTop8 only the name says MTGO."""
    if source == "mtgtop8":
        if ("MTGO" in (a["name"] or "")) != ("MTGO" in (b["name"] or "")):
            return False
    elif (a["platform"] or None) != (b["platform"] or None):
        return False
    ka, kb = _kind(a["name"]), _kind(b["name"])
    return not (ka and kb and ka != kb)


def same_listing(a, b, source):
    """Whether events a and b of one source are the same tournament listed twice (module docstring)."""
    if not a["decks"] or not b["decks"] or not _same_platform(a, b, source):
        return False
    if abs((date.fromisoformat(a["date"]) - date.fromisoformat(b["date"])).days) > 1:
        return False
    small, big = sorted((a, b), key=lambda e: len(e["decks"]))
    n = len(small["decks"])
    common = placed = 0
    for d in small["decks"]:
        twins = [o for o in big["decks"] if d["keys"] & o["keys"]]
        common += bool(twins)
        placed += any(_overlap(d, o) for o in twins)
    same_size = source != "mtgtop8" and a["players"] and a["players"] == b["players"]
    return common >= DUP_SHARE * n and placed >= (DUP_RANKS_SAME_SIZE if same_size else DUP_RANKS) * n


def find_duplicates(events, source):
    """{copy id: kept id} among one source's events (as _load gives them). The event kept is the one
    with more decks, on a tie the first listed (lower source id); a copy of a copy points at the
    event kept."""
    def keep_order(e):
        sid = e["source_id"] or ""
        return (-len(e["decks"]), int(sid) if sid.isdigit() else float("inf"), sid, e["id"])
    by_day = {}
    for e in events.values():
        if e["decks"] and e["date"]:
            by_day.setdefault(e["date"], []).append(e)
    out, kept = {}, set()
    for e in sorted((e for e in events.values() if e["decks"] and e["date"]), key=keep_order):
        day = date.fromisoformat(e["date"])
        near = [o for delta in (-1, 0, 1) for o in by_day.get((day + timedelta(days=delta)).isoformat(), [])]
        twin = next((o for o in sorted(near, key=keep_order) if o["id"] in kept and same_listing(o, e, source)), None)
        if twin:
            out[e["id"]] = twin["id"]
        else:
            kept.add(e["id"])
    return out


def match_events(tc_events, t8_events):
    """[(tc event id, t8 event id)], one-to-one (see the module docstring)."""
    t8_by_day = {}
    for e in t8_events.values():
        t8_by_day.setdefault(e["date"], []).append(e)
    cands = []
    for tc in tc_events.values():
        if not tc["decks"]:
            continue
        day = date.fromisoformat(tc["date"])
        for delta in (-1, 0, 1):
            for t8 in t8_by_day.get((day + timedelta(days=delta)).isoformat(), []):
                if not t8["decks"] or not compatible(tc, t8):
                    continue
                common = sum(1 for d in tc["decks"] if d["keys"] & t8["keys"])
                common = min(common, len(t8["decks"]))
                if common:
                    share = common / min(len(tc["decks"]), len(t8["decks"]))
                    cands.append((common, share, delta == 0, tc["id"], t8["id"]))
    by_tc, by_t8 = {}, {}
    for c in cands:
        by_tc.setdefault(c[3], []).append(c[0])
        by_t8.setdefault(c[4], []).append(c[0])

    def runner_up(lst, n):
        rest = sorted(lst, reverse=True)
        rest.remove(n)
        return rest[0] if rest else 0

    pairs, used_tc, used_t8 = [], set(), set()
    for common, share, same_day, tc_id, t8_id in sorted(cands, key=lambda c: (-c[0], -c[1], not c[2], c[3], c[4])):
        if tc_id in used_tc or t8_id in used_t8:
            continue
        clear = (common >= CLEAR_BEST
                 and common >= CLEAR_FACTOR * runner_up(by_tc[tc_id], common)
                 and common >= CLEAR_FACTOR * runner_up(by_t8[t8_id], common))
        if share >= MIN_SHARE or clear:
            pairs.append((tc_id, t8_id))
            used_tc.add(tc_id)
            used_t8.add(t8_id)
    return pairs


def match_decks(tc_decks, t8_decks, cards=None):
    """[(tc deck id, t8 deck id, method)] inside one event pair, one-to-one."""
    links, used_tc, used_t8 = [], set(), set()
    # Same name (either key), a compatible placing first.
    exact = [(not _overlap(a, b), a["id"], b["id"], a, b)
             for a in tc_decks for b in t8_decks if a["keys"] & b["keys"]]
    for no_rank, _, _, a, b in sorted(exact, key=lambda c: c[:3]):
        if a["id"] in used_tc or b["id"] in used_t8:
            continue
        method = "event+player" if norm_player(a["player"]) == norm_player(b["player"]) else "event+player-order"
        links.append((a["id"], b["id"], method + ("" if no_rank else "+rank")))
        used_tc.add(a["id"])
        used_t8.add(b["id"])
    # Close spellings among the rest.
    fuzzy = []
    for a in tc_decks:
        if a["id"] in used_tc:
            continue
        for b in t8_decks:
            if b["id"] in used_t8:
                continue
            rank = _overlap(a, b)
            s = similarity(a["player"], b["player"])
            if s >= (FUZZY if rank else FUZZY_NO_RANK):
                fuzzy.append((not rank, -s, a["id"], b["id"], rank))
    for no_rank, _, a_id, b_id, rank in sorted(fuzzy):
        if a_id in used_tc or b_id in used_t8:
            continue
        links.append((a_id, b_id, "event+fuzzy" + ("+rank" if rank else "")))
        used_tc.add(a_id)
        used_t8.add(b_id)
    # Identical or near-identical main-deck card lists among remaining decks (handles vs real names).
    if cards:
        by_cards = []
        for a in tc_decks:
            if a["id"] in used_tc or a["id"] not in cards:
                continue
            for b in t8_decks:
                if b["id"] in used_t8 or b["id"] not in cards:
                    continue
                j = card_jaccard(cards[a["id"]], cards[b["id"]])
                if j >= CARDS_JACCARD:
                    rank = _overlap(a, b)
                    by_cards.append((not rank, -j, a["id"], b["id"], rank))
        for no_rank, _, a_id, b_id, rank in sorted(by_cards):
            if a_id in used_tc or b_id in used_t8:
                continue
            links.append((a_id, b_id, "event+cards" + ("+rank" if rank else "")))
            used_tc.add(a_id)
            used_t8.add(b_id)
    return links


def link(con, start, end):
    lo, hi = (start - timedelta(days=WINDOW)).isoformat(), (end + timedelta(days=WINDOW)).isoformat()
    span = (start.isoformat(), end.isoformat())
    tc_events, t8_events = _load(con, "tcdecks", lo, hi), _load(con, "mtgtop8", lo, hi)
    # Same-source copies first: they take no part in the matching (module docstring).
    dups = {**find_duplicates(tc_events, "tcdecks"), **find_duplicates(t8_events, "mtgtop8")}
    pairs = match_events({k: e for k, e in tc_events.items() if k not in dups},
                         {k: e for k, e in t8_events.items() if k not in dups})
    # This run owns the pairs whose tcdecks event is in the range, and the same_as of every
    # MTGTop8 event in the range or paired with an owned tcdecks event.
    owned = [(tc, t8) for tc, t8 in pairs if span[0] <= tc_events[tc]["date"] <= span[1]]
    twin = {t8: tc for tc, t8 in pairs}
    t8_ids = ({e for e, ev in t8_events.items() if span[0] <= ev["date"] <= span[1]} | {t8 for _, t8 in owned}
              | {e for e in dups if e in t8_events})

    owned_deck_ids = [d["id"] for tc, t8 in owned for d in (*tc_events[tc]["decks"], *t8_events[t8]["decks"])]
    cards = _load_main_cards(con, owned_deck_ids) if owned_deck_ids else {}

    links = []
    for tc, t8 in owned:
        links += match_decks(tc_events[tc]["decks"], t8_events[t8]["decks"], cards=cards)

    con.execute("DELETE FROM deck_links WHERE tc_deck_id IN (SELECT d.id FROM decks d JOIN events e "
                "ON e.id = d.event_id WHERE d.source = 'tcdecks' AND e.date BETWEEN ? AND ?)", span)
    # An MTGTop8 deck links to one tcdecks deck: drop links into the owned MTGTop8 events that an
    # earlier run made from another tcdecks event.
    t8_decks = [(d["id"],) for _, t8 in owned for d in t8_events[t8]["decks"]]
    # and every link into an MTGTop8 copy.
    t8_decks += [(d["id"],) for e in dups if e in t8_events for d in t8_events[e]["decks"]]
    con.executemany("DELETE FROM deck_links WHERE t8_deck_id = ?", t8_decks)
    con.executemany("INSERT OR REPLACE INTO deck_links VALUES (?,?,?)", links)
    # MTGTop8 doesn't give player counts or (for paper) the platform; take them from the twin.
    con.executemany(
        """UPDATE events SET same_as = :tc,
               players = (SELECT players FROM events tc WHERE tc.id = :tc),
               platform = CASE WHEN instr(name, 'MTGO') > 0 THEN 'mtgo'
                               ELSE (SELECT platform FROM events tc WHERE tc.id = :tc) END
           WHERE id = :t8""",
        [{"t8": t8, "tc": twin.get(t8)} for t8 in sorted(t8_ids)])
    in_span = [e for evs in (tc_events, t8_events) for e, ev in evs.items() if span[0] <= ev["date"] <= span[1]]
    con.executemany("UPDATE events SET duplicate_of = ? WHERE id = ?", [(dups.get(e), e) for e in in_span])
    con.commit()
    copies = sum(1 for e in in_span if e in dups)
    print(f"linked {len(links)} tcdecks deck(s) to MTGTop8 in {len(owned)} event pair(s)"
          + (f"; {copies} event(s) listed twice by their source left out (events.duplicate_of)" if copies else ""))
    return len(links)
