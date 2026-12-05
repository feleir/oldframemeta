"""Sanity check after a deck refresh (python -m scraper check [YYYY-MM …]).

The parsers return no rows, not an error, when a page has none of the elements they look
for: that is what an empty month looks like, but also what a site redesign (or a pager the
parser no longer finds) looks like. So after the refresh, each month given is compared per
source with the months before it, and the command exits 1 on a problem, which fails the refresh
run (scripts/refresh.sh) and so skips its heartbeat:

- zero decks where the previous month had more than MIN_PREVIOUS (after the first GRACE_DAYS
  of a month: tcdecks and MTGTop8 can honestly have nothing yet);
- fewer than MIN_SHARE of the reference, the larger of the previous month and the average of the
  three months before, when that reference is above MIN_PREVIOUS. A month still filling up is
  held to its elapsed share: results are uploaded up to UPLOAD_LAG_DAYS late, so on day d of a
  30-day month the bar is MIN_SHARE × reference × (d − UPLOAD_LAG_DAYS) / 30, and nothing in the
  first UPLOAD_LAG_DAYS days. Past months are held to the full bar once that lag has passed;
- the newest event of a source older than MAX_EVENT_AGE_DAYS (Premodern; Old School, with a few
  events a month, OS_MAX_EVENT_AGE_DAYS): the run brought nothing new in, whatever the counts say.
  The site shows the same per source (web/lib/health-rules.ts staleSources).

TopDeck.gg is not checked when TOPDECK_API_KEY is missing: `topdeck` skips it then, on purpose.

It also says how old the stored official ban list is (scraper/banlist.py). That is a warning, not a
problem: premodernmagic.com being down must not fail a deck refresh, and Scryfall's legality stands
in the meantime.
"""
from datetime import date

from . import banlist, topdeck
from .db import has_table
from .util import month_range


def skipped(source):
    """Sources not scraped in this run: TopDeck.gg without its API key (scraper/topdeck.py skips it)."""
    return source == "topdeck" and not topdeck.api_key()

MIN_PREVIOUS = 100   # decks in the reference before a thin month counts as a failure
GRACE_DAYS = 5       # days into a month before it is expected to have any decks
MIN_SHARE = 0.3      # a month below this share of its reference is a failure
UPLOAD_LAG_DAYS = 7  # results usually appear within a week of the event
MAX_EVENT_AGE_DAYS = 21     # newest Premodern event per source, right after a refresh
OS_MAX_EVENT_AGE_DAYS = 60  # newest Old School event


def deck_counts(con, month):
    """{source: decks} for one month."""
    start, end = month_range(month)
    return dict(con.execute(
        """SELECT d.source, COUNT(*) FROM decks d JOIN events e ON e.id = d.event_id
           WHERE e.date BETWEEN ? AND ? GROUP BY d.source""",
        (start.isoformat(), end.isoformat())).fetchall())


def previous_month(month):
    y, m = map(int, month.split("-"))
    return f"{y - (m == 1):04d}-{(m - 2) % 12 + 1:02d}"


def elapsed_share(month, today):
    """How much of `month` should be in by `today`, allowing for late uploads: 0 to 1."""
    start, end = month_range(month)
    days = (end - start).days + 1
    return max(0.0, min(1.0, ((today - start).days + 1 - UPLOAD_LAG_DAYS) / days))


def check_month(con, month, today, counts=None):
    """Problems for one month (list of strings); prints the per-source counts."""
    counts = counts if counts is not None else {}

    def count(m):
        if m not in counts:
            counts[m] = deck_counts(con, m)
        return counts[m]

    prev = previous_month(month)
    before = [prev, previous_month(prev), previous_month(previous_month(prev))]
    now = count(month)
    history = [count(m) for m in before]
    share = elapsed_share(month, today)
    young = month == today.strftime("%Y-%m") and today.day <= GRACE_DAYS
    problems = []
    for source in sorted(set(now) | set(history[0])):
        if skipped(source):
            print(f"check {source}: not scraped without TOPDECK_API_KEY; not checked")
            continue
        n, b = now.get(source, 0), history[0].get(source, 0)
        avg = sum(h.get(source, 0) for h in history) / 3
        ref = max(b, avg)
        bar = MIN_SHARE * ref * share
        print(f"check {source}: {month} {n} deck(s), {prev} {b}, 3-month average {avg:.0f}"
              + (f" (month {share:.0%} in, bar {bar:.0f})" if share < 1 else f" (bar {bar:.0f})"))
        if n == 0 and b > MIN_PREVIOUS and not young:
            problems.append(f"{source}: 0 decks in {month} after {b} in {prev}; is the parser broken?")
        elif ref > MIN_PREVIOUS and n < bar:
            problems.append(f"{source}: {n} decks in {month}, under {MIN_SHARE:.0%} of {ref:.0f} (previous month "
                            f"{b}, 3-month average {avg:.0f}) for {share:.0%} of the month; is a parser losing pages?")
    return problems


def newest_events(con):
    """[(format, source, newest event date)] for Premodern (events) and Old School (os_events)."""
    out = [("premodern", s, d) for s, d in con.execute(
        """SELECT d.source, MAX(e.date) FROM decks d JOIN events e ON e.id = d.event_id
           WHERE e.date IS NOT NULL GROUP BY d.source ORDER BY d.source""")]
    if has_table(con, "os_events"):
        cols = {r[1] for r in con.execute("PRAGMA table_info(os_events)")}
        where = "date IS NOT NULL AND source = 'tcdecks'" if "source" in cols else "date IS NOT NULL"
        out += [("oldschool", "tcdecks", d) for (d,) in con.execute(
            f"SELECT MAX(date) FROM os_events WHERE {where}") if d]
    return out


def check_freshness(con, today):
    """Problems for sources whose newest event is too old."""
    problems = []
    for fmt, source, newest in newest_events(con):
        if skipped(source):
            continue
        try:
            age = (today - date.fromisoformat(newest)).days
        except ValueError:
            continue
        limit = OS_MAX_EVENT_AGE_DAYS if fmt == "oldschool" else MAX_EVENT_AGE_DAYS
        print(f"check {fmt} {source}: newest event {newest} ({age} days old, limit {limit})")
        if age > limit:
            problems.append(f"{fmt} {source}: newest event is {newest}, {age} days old (limit {limit}); "
                            "is deck scraping stuck?")
    return problems


def check_banlist(con, today):
    """Warnings (not problems) about the stored official ban list: missing, or older than banlist.MAX_AGE_DAYS."""
    if not has_table(con, "ban_list"):
        return []
    fetched, cards = banlist.stored(con)
    if not fetched:
        return ["no official ban list stored yet (python -m scraper banlist)"]
    age = (today - date.fromisoformat(fetched)).days
    print(f"check ban list: {len(cards)} banned cards fetched {fetched} ({age} days old, applied up to {banlist.MAX_AGE_DAYS})")
    if age > banlist.MAX_AGE_DAYS:
        return [f"the official ban list was fetched {fetched}, {age} days ago: premodernmagic.com keeps failing; "
                "Scryfall's legality is used meanwhile"]
    return []


def check_decks(con, months, today=None):
    """Check each month given against the months before it; print the counts and the problems
    found and return them (empty when all is well)."""
    today = today or date.today()
    counts = {}
    problems = []
    for month in sorted(set(months), reverse=True):
        problems += check_month(con, month, today, counts)
    problems += check_freshness(con, today)
    for w in check_banlist(con, today):
        print(f"check WARNING: {w}")
    for p in problems:
        print(f"check FAILED: {p}")
    return problems
