"""MTGTop8: deck metadata from the search form, card lists from the .dec export."""
import re
import time
from urllib.parse import parse_qs, urlsplit

from bs4 import BeautifulSoup

from . import db
from .geo import event_kind, infer_platform
from .util import Failures, ParseError, is_recent, parse_dmy, parse_rank

BASE = "https://www.mtgtop8.com/"
PAGE_SIZE = 25  # decks per search results page
ENCODING = "cp1252"  # MTGTop8 says ISO-8859-1 but sends Windows-1252 (e.g. 0x97 = "—")


def search_form(start, end, page):
    return {
        "format": "PREM",
        "date_start": start.strftime("%d/%m/%Y"),
        "date_end": end.strftime("%d/%m/%Y"),
        "compet_check[P]": "1", "compet_check[M]": "1",
        "compet_check[C]": "1", "compet_check[R]": "1",
        "current_page": str(page) if page > 1 else "",
    }


def parse_search(html, page="", failures=None):
    """Return (rows, total_decks) for one search results page.

    No deck rows gives ([], 0), not an error (an empty range, or a page past the last one).
    A row that cannot be read is logged and skipped via `failures`. A full page without the
    "N decks matching" text raises ParseError: taking its row count as the total would stop the
    search after one page and lose the rest of the range without an error.
    """
    soup = BeautifulSoup(html, "html.parser")
    rows = []
    failures = failures or Failures("mtgtop8")
    for tr in soup.find_all("tr", class_="hover_tr"):
        tds = tr.find_all("td")
        ref = tr.find("input", attrs={"name": re.compile(r"^deck_ref")})
        if len(tds) < 8 or not ref:
            continue
        failures.seen += 1
        try:
            rows.append(parse_row(tds, ref))
        except Exception as e:  # noqa: BLE001 - one bad row must not lose the page
            failures.add(f"deck {ref.get('value')} on search page {page or '?'}", e)
    m = re.search(r"(\d+)\s+decks matching", soup.get_text(" "))
    if m:
        return rows, int(m.group(1))
    if len(rows) >= PAGE_SIZE:
        raise ParseError(f"mtgtop8 search page {page or '?'}: {len(rows)} decks but no 'decks matching' total; "
                         "has the page changed?")
    return rows, len(rows)


def parse_row(tds, ref):
    """One search result row from its cells and the deck_ref checkbox."""
    deck_link = tds[1].find("a")
    q = parse_qs(urlsplit(deck_link["href"]).query)
    return {
        "deck_id": ref["value"],
        "event_id": q["e"][0],
        "archetype": deck_link.get_text(strip=True),
        "player": tds[2].get_text(" ", strip=True),
        "event": tds[4].get_text(" ", strip=True),
        "stars": len(tds[5].find_all("img")),
        "rank_text": tds[6].get_text(strip=True),
        "date": parse_dmy(tds[7].get_text(strip=True)),
    }


def scrape(fetcher, con, start, end):
    """Store deck metadata for every Premodern deck MTGTop8 has in the range.

    Raises when too many rows could not be parsed or stored (see util.Failures).
    """
    page, seen, total = 1, 0, None
    failures = Failures("mtgtop8")
    while total is None or seen < total:
        html = fetcher.get_text(BASE + "search", data=search_form(start, end, page),
                                encoding=ENCODING, refresh=is_recent(end))
        rows, total = parse_search(html, page, failures)
        print(f"mtgtop8 search page {page}: {len(rows)} deck(s) of {total}")
        if not rows:
            break
        for r in rows:
            try:
                name = r["event"]
                platform = infer_platform(name)
                event_id = db.upsert_event(
                    con, "mtgtop8", r["event_id"], name=name, date=r["date"].isoformat(),
                    platform=platform, kind=event_kind(name, platform),
                    url=f"{BASE}event?e={r['event_id']}&f=PREM")
                lo, hi = parse_rank(r["rank_text"])
                db.upsert_deck(
                    con, "mtgtop8", r["deck_id"], event_id=event_id, player=r["player"],
                    archetype=r["archetype"], rank_text=r["rank_text"], rank_low=lo,
                    rank_high=hi, url=f"{BASE}event?e={r['event_id']}&d={r['deck_id']}&f=PREM")
            except Exception as e:  # noqa: BLE001
                failures.add(f"deck {r.get('deck_id')} (event {r.get('event_id')})", e)
        con.commit()
        seen += len(rows)
        page += 1
    print(f"mtgtop8: {seen} of {total} decks, {page - 1} page(s)")
    failures.check()
    return seen


LINE = re.compile(r"^(SB:\s*)?(\d+)\s+(?:\[([^\]]*)\]\s+)?(.+?)\s*$")


def parse_dec(text):
    """Parse a .dec export into [(board, qty, set_code, name)]."""
    cards = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("//"):
            continue
        m = LINE.match(line)
        if m:
            board = "side" if m.group(1) else "main"
            cards.append((board, int(m.group(2)), m.group(3) or None, m.group(4)))
    return cards


def fetch_lists(fetcher, con, start, end, limit=None, deadline=None):
    """Download the .dec list for every MTGTop8 deck in the range that lacks one.

    Stops early at `deadline` (a time.monotonic() value); returns False if it did.
    """
    rows = con.execute(
        "SELECT d.id, d.source_id FROM decks d JOIN events e ON e.id = d.event_id "
        "WHERE d.source = 'mtgtop8' AND d.has_list = 0 AND e.date BETWEEN ? AND ? "
        "ORDER BY e.date DESC, d.id", (start.isoformat(), end.isoformat())).fetchall()
    if limit:
        rows = rows[:limit]
    print(f"mtgtop8: fetching {len(rows)} deck list(s)")
    failures = Failures("mtgtop8 lists")
    for i, row in enumerate(rows, 1):
        if deadline and time.monotonic() > deadline:
            print(f"  time budget reached after {i - 1} list(s)")
            failures.check()
            return False
        url = f"{BASE}dec?d={row['source_id']}"
        text = fetcher.get_text(url, encoding=ENCODING)
        failures.seen += 1
        try:
            cards = parse_dec(text)
            if not cards:
                print(f"  empty list for deck {row['source_id']}")
                continue
            merged = {}
            for board, qty, set_code, name in cards:
                key = (board, name)
                merged[key] = (merged.get(key, (0, set_code))[0] + qty, set_code)
            con.execute("DELETE FROM deck_cards WHERE deck_id = ?", (row["id"],))
            con.executemany(
                "INSERT INTO deck_cards (deck_id, board, raw_name, set_code, qty) VALUES (?,?,?,?,?)",
                [(row["id"], b, n, s, q) for (b, n), (q, s) in merged.items()])
            con.execute("UPDATE decks SET has_list = 1 WHERE id = ?", (row["id"],))
            con.commit()
        except Exception as e:  # noqa: BLE001 - one odd list must not stop the download
            con.rollback()
            failures.add(url, e)
        if i % 25 == 0:
            print(f"  {i}/{len(rows)}")
    failures.check()
    return True
