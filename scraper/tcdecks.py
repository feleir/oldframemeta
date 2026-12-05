"""tcdecks.net: deck metadata from the public search (results.php).

Card lists come from MTGTop8 where it has the deck, else from tcdecks' own deck pages
(deck.php, behind a JavaScript check that only sets a cookie): scraper/tclists.py for Premodern,
scraper/oslists.py for Old School, by owner decision (docs/SOURCES.md).
"""
import re
from urllib.parse import parse_qs, urlencode, urlsplit

from bs4 import BeautifulSoup

from . import db
from .geo import event_kind
from .util import Failures, ParseError, is_recent, parse_dmy, parse_rank, fix_c1

BASE = "https://www.tcdecks.net/"
PAGE_SIZE = 30  # rows per results page
PLATFORMS = {"paper": "paper", "mol": "mtgo", "webcam": "webcam"}


def results_url(src, start, end, page):
    q = {"format": "Premodern", "src": src,
         "from": start.strftime("%Y/%m/%d"), "to": end.strftime("%Y/%m/%d")}
    if page > 1:
        q["page"] = page
    return BASE + "results.php?" + urlencode(q)


def parse_results(html, url="", failures=None):
    """Return (rows, total_pages) for one results.php page.

    A page without the results table gives no rows (not an error: the last page of a search,
    or an empty month). A row that cannot be read is logged and skipped via `failures`. A full
    page without its "Page X of N" text raises ParseError: one page assumed would lose the rest.
    """
    soup = BeautifulSoup(html, "html.parser")
    rows = []
    failures = failures or Failures("tcdecks")
    table = soup.find("table", class_="search_list")
    for tr in table.find_all("tr") if table else []:
        cells = {td.get("data-th"): td for td in tr.find_all("td")}
        if "Archetype" not in cells:
            continue
        failures.seen += 1
        try:
            rows.append(parse_row(cells))
        except Exception as e:  # noqa: BLE001 - one bad row must not lose the page
            failures.add(f"row {len(rows) + 1} of {url or 'results page'}", e)
    m = re.search(r"Page\s+\d+\s+of\s+(\d+)", soup.get_text(" "))
    if m:
        return rows, int(m.group(1))
    if len(rows) >= PAGE_SIZE:
        raise ParseError(f"{url or 'tcdecks results page'}: {len(rows)} rows but no 'Page X of N'; has the page changed?")
    return rows, 1


def parse_row(cells):
    """One result row, from its cells keyed by the column header (data-th)."""
    link = cells["Archetype"].find("a")
    q = parse_qs(urlsplit(link["href"]).query)
    rank_text = cells["Position"].get_text(" ", strip=True)
    m = re.search(r"of\s+(\d+)", rank_text)
    return {
        "event_id": q["id"][0],
        "deck_id": q["iddeck"][0],
        "archetype": link.get_text(strip=True),
        "player": fix_c1(cells["Player"].get_text(" ", strip=True)),
        "event": cells["Tournament Name"].get_text(" ", strip=True),
        "rank_text": rank_text.split(" of ")[0].strip(),
        "players": int(m.group(1)) if m else None,
        "date": parse_dmy(cells["Date"].get_text(strip=True)),
        "url": BASE + link["href"],
    }


def store(con, rows, platform, failures):
    """Upsert parsed result rows; a row that cannot be stored is logged and skipped."""
    stored = 0
    for r in rows:
        try:
            event_id = db.upsert_event(
                con, "tcdecks", r["event_id"], name=r["event"], date=r["date"].isoformat(),
                players=r["players"], platform=platform, kind=event_kind(r["event"], platform),
                url=f"{BASE}deck.php?id={r['event_id']}")
            lo, hi = parse_rank(r["rank_text"])
            db.upsert_deck(
                con, "tcdecks", r["deck_id"], event_id=event_id, player=r["player"],
                archetype=r["archetype"], rank_text=r["rank_text"], rank_low=lo,
                rank_high=hi, url=r["url"])
            stored += 1
        except Exception as e:  # noqa: BLE001
            failures.add(f"deck {r.get('deck_id')} ({r.get('url')})", e)
    return stored


def scrape(fetcher, con, start, end):
    """Store every Premodern deck tcdecks lists between `start` and `end`.

    Raises when too many rows or pages could not be parsed (see util.Failures).
    """
    total = 0
    failures = Failures("tcdecks")
    for src, platform in PLATFORMS.items():
        page, pages = 1, 1
        while page <= pages:
            url = results_url(src, start, end, page)
            html = fetcher.get_text(url, refresh=is_recent(end))
            rows, pages = parse_results(html, url, failures)
            print(f"tcdecks {src} page {page}/{pages}: {len(rows)} deck(s)")
            total += store(con, rows, platform, failures)
            con.commit()
            page += 1
    failures.check()
    return total
