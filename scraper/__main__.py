"""Command line entry point.

    python -m scraper cards                       # Scryfall cards + today's Cardmarket prices
    python -m scraper decks 2026-10 [2026-09 …]   # deck details from tcdecks and MTGTop8
    python -m scraper lists 2026-10 [--limit N]   # MTGTop8 card lists for those months
    python -m scraper mtgo 2026-11 [2026-10 …]    # mtgo.com Challenges: every list + match record, classified
    python -m scraper topdeck 2026-11 [2026-10 …] # TopDeck.gg paper events: standings, lists, pairings (TOPDECK_API_KEY)
    python -m scraper report 2026-10 [2026-09 …]  # link each month, classify once, write the reports
    python -m scraper relink 2026-10 2026-09      # link every month, then classify once, reports for each
    python -m scraper month 2026-10 2026-09       # decks + mtgo + topdeck + lists + link month by month, then report
    python -m scraper summary                     # month-by-month meta summary, all data
    python -m scraper evaluate                    # classifier accuracy (~2 min), docs/reports/
    python -m scraper compact                     # shrink the database before copying it
    python -m scraper metasql [--out DIR] [--upload] # build serving SQLite DBs (+ optional S3 upload)
    python -m scraper public-export [--meta-dir DIR] [--out DIR] [--upload] [--include-topdeck] # sanitized public dataset
    python -m scraper oldschool 2026-10 [2026-09 …]  # Old School results + card totals (tcdecks)
    python -m scraper oldschool --since 2015-01   # the same for every month since then
    python -m scraper ostopdeck --since 2025-01    # Old School events from TopDeck.gg (lists only; TOPDECK_API_KEY)
    python -m scraper oslists [--since 2026-09] [--budget-minutes 60]   # Old School deck lists (tcdecks)
    python -m scraper tclists [--since 2026-09] [--budget-minutes 60]   # Premodern lists MTGTop8 lacks (tcdecks)
    python -m scraper check 2026-10 2026-09       # fail (exit 1) if the newest month has no decks
    python -m scraper banlist                     # official ban list (premodernmagic.com) -> ban_list, cards.premodern
    python -m scraper seed-oldschool              # Old School tables from snapshots/oldschool.sql.gz, once (no os_events)
    python -m scraper seed-oslists                # Old School lists from snapshots/oslists.sql.gz, once (no lists yet)
    python -m scraper months --since-first-event  # every month from the store's first event to now, oldest first

--budget-minutes stops card-list downloads after that long; the next run picks up
where this one stopped, because finished lists are marked in the database.
"""
import argparse
import sqlite3
import sys
import time
from datetime import date
from pathlib import Path

from . import (banlist, cardclass, cards, check, classify, db, geo, link, metasql, mtgo, mtgtop8, oldschool, oslists,
               ostopdeck, public_export, report, tcdecks, tclists, topdeck)
from .fetch import Fetcher
from .util import month_range, month_span

# The snapshots the refresh job seeds a new store from (scripts/refresh.sh runs from the repository root, /app).
OLDSCHOOL_SNAPSHOT = "snapshots/oldschool.sql.gz"
OSLISTS_SNAPSHOT = "snapshots/oslists.sql.gz"

# Exit codes; scripts/refresh.sh branches on them.
EXIT_OK = 0
EXIT_PROBLEM = 1           # a failure the refresh logs (banlist, check, a failed scrape)
EXIT_BUDGET = 3            # --budget-minutes stopped the downloads; the next run continues

# Every command, in the order `--help` lists them; NO_MONTHS run without a month.
COMMANDS = ("cards", "prices", "decks", "lists", "mtgo", "topdeck", "report", "relink", "month", "summary",
            "evaluate", "compact", "metasql", "public-export", "oldschool", "ostopdeck", "oslists", "tclists",
            "check", "banlist", "seed-oldschool", "seed-oslists", "months")
NO_MONTHS = frozenset({"cards", "prices", "summary", "evaluate", "compact", "metasql", "public-export", "oslists",
                       "tclists", "banlist", "seed-oldschool", "seed-oslists", "months"})
# Commands on the bare SQLite file (no db.connect(): no migrations, no fetcher), as scripts/refresh.sh ran them inline.
STORE_ONLY = {"seed-oldschool", "seed-oslists", "months"}


def month_list(since):
    """YYYY-MM months from `since` to the current month, newest first."""
    y, m = map(int, since.split("-"))
    today = date.today()
    out = []
    while (y, m) <= (today.year, today.month):
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out[::-1]

REPORT_DIR = Path(__file__).resolve().parent.parent / "docs" / "reports"


def link_month(con, month):
    start, end = month_range(month)
    link.link(con, start, end)
    mtgo.link(con, start, end)
    topdeck.link(con, start, end)  # after mtgo.link: a copy replaced by an mtgo.com event stays so


def classify_store(con):
    """Card names, archetypes and event annotations for the whole store, after linking: (unmatched,
    unmapped) for the reports. Each step works on every deck, ~15 minutes on the Fly machine, so
    `relink`, `month` and `report` link every month first and run this once, not once per month."""
    unmatched = cards.resolve_names(con)
    unmapped = classify.classify(con)
    geo.annotate(con)  # countries, platforms missing from MTGTop8, event kinds
    return unmatched, unmapped


def write_report(con, month, classified):
    """Write the month's report; `classified` = (unmatched, unmapped) from classify_store, run after linking."""
    start, end = month_range(month)
    unmatched, unmapped = classified
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    out = REPORT_DIR / f"data-check-{month}.md"
    out.write_text(report.build(con, start, end, unmatched, unmapped,
                                classify.alias_agreement(con)))
    print(f"report written to {out}")


def main():
    p = argparse.ArgumentParser(prog="scraper")
    p.add_argument("command", choices=COMMANDS)
    p.add_argument("months", nargs="*", help="YYYY-MM")
    p.add_argument("--limit", type=int, help="max card lists to download per month")
    p.add_argument("--budget-minutes", type=float, help="stop list downloads after this long")
    p.add_argument("--refresh", action="store_true", help="ignore the page cache")
    p.add_argument("--since", help="oldschool: every month from YYYY-MM to now")
    p.add_argument("--since-first-event", action="store_true", help="months: from the store's first event")
    p.add_argument("--out", help="metasql/public-export: output directory")
    p.add_argument("--meta-dir", help="public-export: directory containing serving SQLite databases")
    p.add_argument("--upload", action="store_true", help="metasql/public-export: upload built artifacts")
    p.add_argument("--include-topdeck", action="store_true", help="public-export: include raw TopDeck.gg rows")
    args = p.parse_args()
    if args.since:
        args.months = month_list(args.since)
    if args.command == "check" and not args.months:
        args.months = month_list(check.previous_month(date.today().strftime("%Y-%m")))
    if args.command not in NO_MONTHS and not args.months:
        p.error("at least one month (YYYY-MM) is required")

    if args.command == "months" and not args.since_first_event:
        p.error("months: --since-first-event is required")
    if args.command in STORE_ONLY:
        return store_command(args.command, db.DB_PATH)

    if args.command == "metasql":
        # Apply the schema and migrations to the file first (a restored snapshot or backup may
        # predate columns the site reads, e.g. archetypes.summary).
        db.connect().close()
        metasql.main(db.DB_PATH, out_dir=args.out, upload=args.upload)
        return EXIT_OK

    if args.command == "public-export":
        meta_dir = Path(args.meta_dir) if args.meta_dir else metasql.default_out_dir()
        public_export.main(meta_dir, out_dir=args.out, upload=args.upload, include_topdeck=args.include_topdeck)
        return EXIT_OK

    fetcher = Fetcher(refresh=args.refresh)
    con = db.connect()
    deadline = time.monotonic() + args.budget_minutes * 60 if args.budget_minutes else None
    finished = True

    if args.command == "cards":
        cards.load_scryfall(fetcher, con)
        cards.load_cardmarket(fetcher, con)
        cards.prune_cm_prices(con)
    if args.command == "prices":
        # Today's Cardmarket price guide only (one 26 MB file, no Scryfall bulk): the daily price
        # snapshot for the price-history charts. USD prices come with `cards` (weekly).
        cards.load_cardmarket(fetcher, con)
        cards.prune_cm_prices(con)
    if args.command == "summary":
        out = REPORT_DIR / "summary.md"
        out.write_text(report.summary(con))
        print(f"summary written to {out}")
    if args.command == "evaluate":
        classify.classify(con)
        out = REPORT_DIR / "classifier.md"
        out.write_text(report.classifier(con, *cardclass.evaluate(con)))
        print(f"evaluation written to {out}")
    if args.command == "compact":
        db.compact(con)
    if args.command == "banlist":
        # EXIT_PROBLEM when premodernmagic.com failed (the stored list was kept): the refresh logs it and goes on.
        ok = banlist.run(fetcher, con)
        con.close()
        return EXIT_OK if ok else EXIT_PROBLEM
    if args.command == "check":
        problems = check.check_decks(con, args.months)
        con.close()
        return EXIT_PROBLEM if problems else EXIT_OK
    if args.command in ("oslists", "tclists"):
        return tcdecks_lists(args, fetcher, con, deadline)

    if args.command == "ostopdeck":
        # One request for the whole range (TopDeck has a few Old School events a month).
        oldschool.connect(con)
        start, end = month_span(args.months)
        ostopdeck.scrape(fetcher, con, start, end, refresh=args.refresh)
        con.close()
        return EXIT_OK
    if args.command == "oldschool":
        oldschool.connect(con)
        # One paginated search over the whole range, then card totals event by event.
        start, end = month_span(args.months)
        print(f"== old school {start} – {end}: {oldschool.scrape_results(fetcher, con, start, end)} decks")
        oldschool.scrape_totals(fetcher, con, start, end)
        oldschool.check(con)
        print(f"{fetcher.requests_made} request(s) made")
        con.close()
        return EXIT_OK
    if args.command == "relink":
        for month in sorted(args.months):
            print(f"== link {month}")
            link_month(con, month)
        classified = classify_store(con)
        for month in sorted(args.months):
            write_report(con, month, classified)
        con.close()
        return EXIT_OK
    linked = []  # months linked by `report` / `month`: classified once after the loop, then reported
    for month in args.months:
        start, end = month_range(month)
        print(f"== {month}")
        if args.command in ("decks", "month"):
            print(f"tcdecks: {tcdecks.scrape(fetcher, con, start, end)} decks")
            mtgtop8.scrape(fetcher, con, start, end)
        if args.command in ("mtgo", "month"):
            mtgo.scrape(fetcher, con, start, end)
        if args.command == "mtgo":
            # `month` does this in its report step; here, so the new decks get card names and archetypes.
            mtgo.link(con, start, end)
            cards.resolve_names(con)
        if args.command in ("topdeck", "month"):
            # Without TOPDECK_API_KEY: a logged skip, not a failure (the refresh goes on).
            topdeck.scrape(fetcher, con, start, end, refresh=args.refresh)
        if args.command == "topdeck" and topdeck.api_key():
            topdeck.link(con, start, end)
            cards.resolve_names(con)
        if args.command in ("lists", "month"):
            finished = mtgtop8.fetch_lists(fetcher, con, start, end, args.limit, deadline)
        if args.command in ("report", "month"):
            link_month(con, month)
            linked.append(month)
        if not finished:
            print("stopping: time budget used; run again to continue")
            break
    if linked:
        classified = classify_store(con)
        for month in linked:
            write_report(con, month, classified)
    if args.command == "topdeck" and topdeck.api_key():
        classify.classify(con)
        geo.annotate(con)
        print_methods(con, "topdeck")
    if args.command == "mtgo":
        classify.classify(con)
        print_methods(con, "mtgo")
    print(f"{fetcher.requests_made} request(s) made")
    con.close()
    return EXIT_OK if finished else EXIT_BUDGET


def store_command(command, path):
    """seed-oldschool, seed-oslists, months: the refresh job's steps on the SQLite file at `path`."""
    con = sqlite3.connect(path)
    try:
        if command == "seed-oldschool":
            oldschool.seed_tables(con, OLDSCHOOL_SNAPSHOT)
        elif command == "seed-oslists":
            oldschool.connect(con)
            n = oslists.load_seed(con, OSLISTS_SNAPSHOT)
            if n:
                print(f"seeded {n} Old School deck lists from the snapshot")
        elif command == "months":
            first = con.execute("SELECT substr(MIN(date), 1, 7) FROM events WHERE date IS NOT NULL").fetchone()[0]
            print(" ".join(reversed(month_list(first))))
    finally:
        con.close()
    return EXIT_OK


def print_methods(con, source):
    """One line: the source's decks by how their archetype was decided."""
    print(f"{source} decks by archetype method: " + ", ".join(f"{m or 'unclassified'} {n}" for m, n in con.execute(
        "SELECT archetype_method, COUNT(*) FROM decks WHERE source = ? GROUP BY 1 ORDER BY 2 DESC", (source,))))


def tcdecks_lists(args, fetcher, con, deadline):
    """oslists / tclists: card lists from tcdecks deck pages, Old School's (scraper/oslists.py) or the Premodern decks
    MTGTop8 has no list of (scraper/tclists.py). --since YYYY-MM limits the range, --budget-minutes stops early
    (EXIT_BUDGET, like `lists`), --limit caps the count."""
    module = oslists if args.command == "oslists" else tclists
    if module is oslists:
        oldschool.connect(con)
    since = min(args.months) + "-01" if args.months else None  # --since lists the months newest first
    done = module.fetch_lists(fetcher, con, since, deadline, args.limit)
    print(f"{fetcher.requests_made} request(s) made")
    return EXIT_OK if done else EXIT_BUDGET


if __name__ == "__main__":
    sys.exit(main())
