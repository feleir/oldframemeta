# Old Frame Meta: notes for agents

A metagame site for Premodern and Old School Magic. README.md is the entry point; docs/README.md indexes the
reference docs. More rules: web/AGENTS.md (the site) and scraper/AGENTS.md (the data pipeline).

## Layout

- `scraper/`: Python 3.11+ package (`python -m scraper <command>`). It scrapes into a SQLite working store
  (`data/premodern.sqlite`, git-ignored, moved by `PREMODERN_DATA`), then `python -m scraper metasql` builds the
  read-only serving SQLite databases (`premodern.sqlite`, `oldschool.sqlite`) and uploads them to Tigris S3.
- `web/`: the Next.js 16 site. It reads the local read-only SQLite databases in `META_DIR` (`/data/meta` on Fly,
  synced from Tigris S3 by `web/lib/meta-sync.ts`; `../data/meta` locally) via `node:sqlite`. There is no Postgres
  database and no user accounts (`/build` saved decks and owned cards live in browser `localStorage`).
- `scripts/`: `refresh.sh` (the refresh job) and the `fly-*.sh` deploy and refresh scripts.
- `taxonomy/`: hand-kept archetype data. `docs/`: reference docs (`SECURITY.md`, `SOURCES.md`, `USD_PRICES.md`)
  and generated scraper reports (`docs/reports/`).

Data flow: scraper → SQLite → `scraper/metasql.py` → serving `premodern.sqlite` + `oldschool.sqlite` → Tigris S3 →
web (`/data/meta`, `node:sqlite`). `metasql` owns the serving schema: it copies `SITE_TABLES`, precomputes
`decks.in_field` / `link_id` / `lid` / `unmatched_cards`, and builds the summary, window, typical-list and Old School
tables (`BUILT_TABLES`).

## Checks

CI (`.github/workflows/ci.yml`) runs these; run them before you finish. No Postgres container is needed.

```bash
cd web && npm ci              # only when node_modules is missing
npx next typegen              # tsc needs the generated route types (LayoutProps)
npx tsc --noEmit && npx eslint . && npm run build
cd .. && python -m unittest discover scraper/tests
# Build a small SQLite serving fixture (stdlib python3) and run the web tests including summary-parity:
python3 -m scraper.tests.parity_fixture /tmp/parity-meta
cd web && SUMMARY_PARITY_DIR=/tmp/parity-meta npm test   # or just lib/__tests__/summary-parity.test.ts
```

Browser harnesses (`web/scripts/*.cjs`: `offline-e2e`, `smoke`, `format-test`, `prefs-test`) need Playwright and a
production build; each file's header says how to run it. Delete `web/.next` and `web/node_modules` when you are done,
to save disk.

## Python ↔ TypeScript twins

A value or rule both sides depend on is written once, or it has a parity test in `scraper/tests` that reads the TS
source or a shared fixture. When you change one side, change the other in the same commit, and add a fixture case
or parity test for a new shared value. Where two copies must exist, each side's comment names the other (file and
symbol).

- The field (which decks count) and the list id: `scraper/metasql.py` `field_exclusions`, `list_id_sql`,
  `FIELD_SQL`, `field_values_sql`. The site only reads `decks.in_field` / `link_id` / `lid`
  (`web/lib/queries/sql.ts` `FIELD_FROM`, `IN_FIELD`, `LIST_ID`). `scraper/report.py` `FIELD` deliberately still
  counts TopDeck.gg decks without an archetype.
- The MTGO league rule: `web/lib/queries/sql.ts` `LEAGUE_SQL` = `metasql.LEAGUE_SQL` (`test_metasql_tables.py`),
  which the summaries precompute (`agg_field.league`, `agg_events.league`, the card summaries' `top8`).
- Tables the site reads: in `metasql.SITE_TABLES` or `BUILT_TABLES` (`test_metasql_tables.py`).
- Slug rules: `web/lib/slug.ts` and `scraper/util.py` `slugify`, cases in
  `web/lib/__tests__/fixtures/slug-cases.json` (read by `slug.test.ts` and `test_util.py`). Card pages find their
  card by `card_keys.slug`, which metasql writes with the Python one (`card_slugs`); `summary-parity.test.ts` checks
  every card's slug against the TypeScript one.
- The page-view tables: `card_keys` (`metasql.card_keys_sql`, `KEY_FLAGS`: `basic` is
  `web/lib/cards.ts` `NOT_BASIC_SQL`'s test; `test_metasql_tables.py`), `agg_decks` (`agg_decks_sql`; `records` is
  `lib/queries/winrate.ts` `RECORDS_SQL`; the site's WHERE over it is `lib/queries/sql.ts` `aggDecksWhere`,
  `fieldConditions` on its columns: `field-sql.test.ts`), `agg_deck_cards` (`AGG_DECK_CARDS_DDL`,
  `AGG_DECK_CARDS_INSERT`: `(lid, n, main_qty, side_qty)` indexed by `(n, lid)`), and `site_meta` (`site_meta_sql`,
  read by `lib/queries/site-meta.ts`). The site has no raw fallback for them: `summary-parity.test.ts` compares each
  query on them with the raw SQL it replaced, kept in `web/lib/__tests__/helpers/raw-queries.ts`.
- The window tables (step 2): their ranges are `metasql.window_ranges` = `web/lib/filter-chips.ts` `presetWindows`
  (cases in `web/lib/__tests__/fixtures/window-cases.json`, read by `filter-chips.test.ts` and
  `test_metasql_tables.py`); `win_arch`'s colour rules are `metasql.COLOR_RULE`, `HEAVY_LAND`, `HEAVY_MIN` =
  `lib/queries/meta.ts` `archetypeExtraRows`; `agg_field` / `agg_events` `conv` is `metasql.conv_cte` with
  `CONV_MIN_PLAYERS`, `CONV_COVERAGE`, `CONV_MAX_TOP8` = `web/lib/conversion.ts` (all `test_metasql_tables.py`).
- Step 3's tables: `agg_typical`'s ranges span `metasql.TYPICAL_SPAN` = `web/lib/filters.ts` `defaultMonths` (and the
  deck page's recent months), a full main deck is `metasql.MAIN_MIN` = `web/lib/rulesets.ts` `MAIN_MIN`; the hosers are
  `web/lib/hosers.json`, read by `web/lib/hate.ts` and `metasql.hosers` (`agg_hosers`) and copied into the refresh
  image by `Dockerfile.refresh` (re-included in `.dockerignore`, as every `web/` file the image copies); `site_meta`'s
  `hosers_digest` is `metasql.hosers_digest` = `web/lib/hoser-digest.ts` `hosersDigest` (cases in
  `web/lib/__tests__/fixtures/hoser-digest.json`; all `test_metasql_tables.py`).
- Step 4 (Old School): the X-points tables are `metasql.xp_sql` (`xp_cte`, `xp_where`) = the queries `/xpoints` ran
  before them (`XP_CTE`, `xpointListSpend`, kept in `web/lib/__tests__/helpers/raw-queries.ts` for the parity test;
  the site's XPOINT filter in `web/lib/oldschool.ts`); the list's first day is `scraper/oldschool.py` `POINTS_SINCE`
  alone, read by the site from `site_meta.points_since`; `card_rules` is `metasql.card_rules_sql` = the query
  `rulesetCards` replaced (in the same helpers), its sets `metasql.RULE_ORIGINAL_SETS` = `web/lib/rulesets.ts`
  `ORIGINAL_SETS` + `SUMMER_MAGIC`, its trend rule `TREND_OK` (all `test_metasql_tables.py`).
- Format legalities: the tuples in `scraper/cards.py`; SQL lists are built with `cards.sql_in`.
- `refresh.sh`'s warning and heartbeat texts are asserted by `scraper/tests/test_refresh_script.py`.
- Base images are the `ARG` defaults in each Dockerfile (`NODE_IMAGE`, `PYTHON_IMAGE`); `scripts/fly-build.sh` reads
  them. Bump `ci.yml`'s `node-version` / `python-version` with them (`test_fly_build_script.py` checks).

Schema-compat fallbacks (`hasColumn`, `hasTable`) exist only between a site deploy and the refresh that adds the
column or table. Delete the fallback and its second SQL variant in the first change after production has loaded it.
`metasql`'s own fallbacks for older SQLite snapshots are deliberate and stay.

## Deploy safety

Never push or deploy unless the user asks. When they do:

1. Deploy the site with `scripts/fly-site-deploy.sh`. The refresh job builds and uploads SQLite databases via Tigris
   S3 independently (no shared Postgres database), so a deploy and refresh no longer contend on a DB server; the script
   still refuses while the refresh machine runs by default so a cold deploy does not immediately re-warm as a new build
   lands (pass `FORCE=1` to override).
2. Stage secret changes (`fly secrets set --stage …`) and roll them out with one deploy.
3. In a rollout that changes the serving SQLite schema, deploy the site first (or deploy refresh first only if the old
   site ignores the new tables/columns), then redeploy the refresh image (`scripts/fly-refresh-deploy.sh`) and trigger
   a refresh (`scripts/fly-refresh-now.sh prices`).
4. After any restart, check `/`, `/archetypes` and `/events` through https://oldframemeta.com, not only
   `/api/health`.

## Secrets

Never put a secret in code, a commit, a Dockerfile, `fly.toml` or a test. Secrets come from the environment (Fly
secrets in production; your shell locally): Tigris S3 (`BUCKET_NAME`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`), `ORIGIN_SECRET`, `TOPDECK_API_KEY`, `SUGGESTIONS_WEBHOOK_URL`, `RESEND_API_KEY`,
`HEARTBEAT_URL`, `HEALTHCHECK_URL`.

## Docs

Keep `README.md`, `web/README.md`, `docs/README.md`, and `docs/SECURITY.md` in sync in the same change as any
script, secret, layout, or Fly setting.
