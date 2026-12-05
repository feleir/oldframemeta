# Conventions (scraper)

Repository-wide rules (checks, Python↔TS twins, deploy safety, secrets) are in ../AGENTS.md. The command list
with examples is in README.md "Scraper prototype".

## CLI (`scraper/__main__.py`)

- Every command is listed once in `COMMANDS`; one that runs without a month is also in `NO_MONTHS`, and one that
  works on the bare SQLite file (no `db.connect()`, no migrations) in `STORE_ONLY`. `main()` dispatches.
- Exit codes are named: `EXIT_OK` 0, `EXIT_PROBLEM` 1, `EXIT_BUDGET` 3 (the
  `--budget-minutes` stop; the next run continues). `scripts/refresh.sh` branches on them; its comments cite them.
- Month helpers: `util.month_range`, `util.month_span`; `__main__.month_list` (newest first) for `--since`.
- `scripts/refresh.sh` only orchestrates. Multi-line Python goes in the package as `python -m scraper <command>`
  (`seed-oldschool`, `seed-oslists`, `months --since-first-event` replaced the old heredocs), never in a heredoc or
  `python -c`. `scraper/tests/test_refresh_script.py` runs the script with a faked scraper.

## Fetching and parsing

- Every HTTP request goes through `fetch.Fetcher` (cache under `data/raw/`); pass `refresh=util.is_recent(end)` for
  a range that may still change.
- Parsers record bad rows or pages with `util.Failures` (`seen`, `add`, `check`), and raise `util.ParseError` when
  a full page lacks its pager.
- tcdecks deck pages, for both formats, go through `oslists.fetch_deck_pages(…, store, …, after=hook)`. A new list
  source supplies its row query, its `store()` and an optional `after` hook; it does not copy the loop. Quantities
  merge with `oslists.merge_qty`.
- TopDeck.gg is called only through `topdeck.fetch_tournaments` (built from `topdeck.request_body`), which replaces
  player ids before caching. Request bodies are cache keys: keep them stable (tests pin them).

## Store and migrations (`scraper/db.py`)

- SQLite columns are added only through `db.add_columns`, with `db.MIGRATIONS` for the Premodern tables and
  `oldschool.OS_MIGRATIONS` for `os_*`. `db.init` (run by `db.connect`) applies them.
- Inspect a store with `db.has_table` and `db.columns`, never raw `sqlite_master` or `PRAGMA table_info`.
  `metasql.table_ddl` is the one exception: it needs the full column info.
- `metasql`'s fallbacks for missing columns (older SQLite snapshots) and ensured columns (`ENSURED_EVENT_COLUMNS`)
  are deliberate; keep them.

## Serving SQLite builds (`scraper/metasql.py`) and shared rules

- The field and the list id are defined once in `metasql.py`: `field_exclusions(d, e)` and `list_id_sql(d, t8)`
  build `FIELD_SQL`, `field_values_sql` and `LIST_ID_SQL`. The site reads the precomputed `decks.in_field` / `lid`.
  `report.FIELD` keeps its own literal on purpose (it still counts TopDeck.gg decks without an archetype, as
  Unclassified); changing that changes `docs/reports` and is the owner's decision.
- `python -m scraper metasql [--out DIR] [--upload]` builds standalone read-only SQLite databases
  (`<out>/premodern.sqlite`, and `<out>/oldschool.sqlite` when `os_events` has rows) into hidden temp files,
  runs `ANALYZE`, `VACUUM` (`journal_mode = DELETE`, `page_size = 4096`) and `PRAGMA quick_check`, then swaps them
  into place atomically with `os.replace()`. With `--upload` (or `META_UPLOAD=1`), `upload_dir()` gzips each file,
  uploads `builds/<version>/<fmt>.sqlite.gz`, writes `latest.json` last, and prunes older builds from Tigris S3.
- The summaries (`summary_sql`) carry a column for each filter they answer; the site's list of what each covers is in
  `web/lib/queries/sql.ts`. A summary is built once in `summary_sql`.
- `agg_decks` has one row per field deck; its card lists are normalized in `agg_deck_cards (lid, n, main_qty, side_qty)`
  (`WITHOUT ROWID`, indexed by `(n, lid)`) keyed by `card_keys.n`. A column a summary reads that an older store may
  lack goes in `OPTIONAL` (`optional_columns`: a NULL then).
- The window tables (`WINDOW_TABLES`: `win_field`, `win_cards`, `win_arch`) are per range of `win_ranges` (fixed at
  the load, `window_ranges`), built after the summaries with `window_sql`. The ranges come from events with an ISO date
  only (`window_bounds`).
- Step 3: `agg_hosers`, `agg_matchups`, `agg_tournaments` and `agg_typical` (per range of `typical_ranges`, fixed at
  the load, and archetype). The typical list's distance is in integers (`n` times the L1 distance to the average,
  `typical_sql`), as the site's raw query and `lib/evolution.ts` `typicalListId` (`test_metasql_tables.py` checks the
  SQL), so lists exactly as far apart tie and the higher id wins; `agg_typical` reads its lists' cards from
  `agg_deck_cards`.
- Step 4 (Old School only, built into `oldschool.sqlite` with Premodern's temp DB attached read-only for `cm_prices`):
  the X-points tables (`xp_sql`) and `card_rules`. The list's first day is `oldschool.POINTS_SINCE`, in the data as
  `site_meta.points_since`.
- Format legalities are the tuples in `cards.py` (`PREMODERN_LEGAL`, `OLD_SCHOOL_LEGAL`); SQL lists come from
  `cards.sql_in`. `metasql` imports the module as `card_data`.
- Values shared with `web/` (`LEAGUE_SQL`, `SITE_TABLES` / `BUILT_TABLES`, slug cases, window ranges, hosers digest)
  have parity tests in `scraper/tests` (`test_metasql_tables.py`, `test_util.py`); add one for a new shared value.

## Name keys

Each text key has its own name; don't reuse a name for different behaviour or add a new fold in a parser module.

- `util.fold` (lowercase, accents and whitespace), `util.norm_card`, `util.norm_player`.
- `geo.fold_accents` (accents only).
- `classify.label_key` (taxonomy labels) and `classify.lookup_alias`.
- `oldschool.label_key` drops accented letters instead of folding them ('Élfes' gives 'lfes'; a test pins this).
  Stored `os_decks` names are keyed this way.
- `util.slugify` (twin of `web/lib/slug.ts` `slugify`).
- `util.MTGO_KINDS`, shared by `link` and `mtgo`.

## Imports

- Import sibling scraper modules at the top of the file. Only optional third-party dependencies (`boto3`) and real
  import cycles (`classify` and `cardclass` import each other) are imported inside functions.
- Never import a leading-underscore name from another module; make it public first.

## Tests (`scraper/tests/`)

- Shared helpers are in `scraper/tests/helpers.py`: `memory_store()` (a store as `db.connect()` makes it; never
  hand-written DDL unless the test is about an older schema), `fixture()` (saved pages in `tests/fixtures/`),
  `quiet()`, `FakeFetcher` (it records the urls it served), and `store()` (the small store the full `metasql` tests
  use).
- Test modules never import from each other.
- All `metasql` tests (`test_metasql_tables.py`, `test_metasql_summaries.py`, `test_metasql_oldschool.py`) run
  directly on in-memory or temporary SQLite files — no external database server is needed.
