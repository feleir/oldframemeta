<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Conventions (web)

Repository-wide rules (checks, Python↔TS twins, deploy safety, secrets) are in ../AGENTS.md. README.md has the
reasoning behind these.

## Route handlers (`app/api/**/route.ts`)

- A route only does HTTP: the guard (`limitRequest` in `lib/api-limits.ts`), reading and bounding the body, calling
  lib functions, and mapping results to a status and JSON. Request parsing goes in a pure lib module tested in
  `lib/__tests__`.
- No SQL in route files (see "Where SQL lives").
- Public, cacheable data: `lib/api-response.ts`. Answer with `jsonCached(body, modeCache(req, DATA_MODES))`, the
  cache header computed once per request, and catch with `unavailable(what, err)`. `app/api/build/route.ts` is the
  template.
- Read JSON bodies with `readBody(request, maxBytes)` (`lib/private-response.ts`), never a bare `request.json()`.
- Messages to the owner (webhook, Resend email) go through `lib/contact-delivery.ts` (`deliveryConfig`, `deliver`,
  and `messageAllowed`, the one limit shared by both forms). Don't write an in-route `Map` limiter.

## Where SQL lives

- Meta-database reads are imported from `@/lib/queries` (the barrel over `lib/queries/*`), never by a deep import.
  Outside `lib/queries/`, only tests import `lib/queries/sql.ts`. A page's own SQL goes in `lib/<page>-queries.ts`
  (`builder-queries.ts`) on the blocks the barrel re-exports.
- There is no Postgres database and no accounts database: `lib/db.ts` opens per-format read-only SQLite files
  (`premodern.sqlite`, `oldschool.sqlite` in `META_DIR`, synced from Tigris S3 by `lib/meta-sync.ts`) via
  `node:sqlite` (`DatabaseSync`), registering `regexp` and `name_key` UDFs.
- SQL builders return `Fragment` (`lib/queries/sql.ts`); `Param` is defined in `lib/db.ts` and queries use `?`
  placeholders.
- Identifiers interpolated into SQL (the legality columns in `lib/queries/cards.ts`, price columns) keep literal
  ternaries as guards.
- When a refactor supersedes an export, delete the old one in the same change.

## The field and the card summaries

- The field (which decks count) is precomputed by `scraper/metasql.py` into `decks.in_field`, `link_id` and `lid`.
  Read it through `FIELD_FROM`, `IN_FIELD` and `LIST_ID` (`lib/queries/sql.ts`); never restate the rule in SQL.
- The filters the summaries cover are listed in `lib/queries/sql.ts` (summary tables). Whether the card summaries
  answer: `cardSource(f, from, to)` (or `cardSummaryWhere`, null when not covered); whether `agg_field` does:
  `aggFieldFits`. Never an inline condition. A table that may be missing is checked with `summaries()` or `hasTable(name)`.
- A new `FieldFilters` key needs its mapping in `fieldConditions`, `aggFieldWhere`, `aggEventsWhere`,
  `aggDecksWhere`, `cardSummaryWhere` (its column, or null: the raw tables) and `unfiltered`, its row in
  `lib/__tests__/field-sql.test.ts` (a missing row fails tsc), its columns in `metasql`'s summaries (and `agg_decks`),
  and a case in `lib/__tests__/summary-parity.test.ts`.
- Field decks with their card lists are read from `agg_decks` (rows `a`, `aggDecksWhere`) joined with `agg_deck_cards`
  (`(lid, n, main_qty, side_qty)`, indexed by `(n, lid)`), using `card_keys` (`k.n`) via `cardNumbers` / `cardNumber`
  or `cardTermsWhere` (a key no card has is 0). `agg_decks` has a row per deck, and two decks can share a list (`lid`):
  count lists, not decks, as the raw query does (one row per `lid` where it used `DISTINCT lid` or joined `deck_cards`
  once per list; the parity test's shared-list fixture checks). Text shown on screen (player, urls, event name, rank
  text) comes from `decks` / `events` by key (`DECK_TEXT`), never a new column. Page query modules outside
  `lib/queries/` take the WHERE from `aggDecksWhere` (the barrel exports it). A query on these tables gets its raw-SQL
  reference in `lib/__tests__/helpers/raw-queries.ts` and a case in the parity test. The data range, newest events,
  price dates and countries come from `siteMeta()` (`lib/queries/site-meta.ts`, in memory per data version); add such
  a fact to `metasql`'s `site_meta_sql`, not a new query per page.
- Figures that do not add up month by month (medians, colours, distinct counts) come from the window tables for a
  preset range: `windowOf(f, from, to)` (null: no window; then today's query) and `windowRow(w)` (null: the load lacks
  that window), read with `windowWhere(w)`. A new `FieldFilters` key makes `windowOf` return null until the window
  tables have its column. A signature card is worked out on the page (the owner's decision), never stored.
- Summaries that count card lists per row (`agg_card_lists`, `agg_card_month`, `agg_cards`, `agg_hosers`, the window
  tables) add up only while every list stands for one field deck (`listsAddUp`: `site_meta.shared_lists = 0`);
  `cardSource`, `windowOf` and `aggCardsWhere` check it, so a query that goes through them reads the raw tables or
  `agg_decks` otherwise. `agg_hosers` is read only while `site_meta.hosers_digest` is the site's list's
  (`hosersDigest(ALL_HOSERS)`).
- A fallback for a column or table production lacks (`hasColumn`, `hasTable`) lives only until production has loaded
  it; then delete it and its second SQL variant.

## Formats, currencies, rules

- Formats: `GAME_FORMATS`, `isGameFormat`, `parseFormat` (refuses with null) and `asFormat` (defaults to Premodern)
  in `lib/formats.ts`. Currencies: `isCurrency` and `asCurrency` in `lib/currency.ts`. Never hand-write a validity
  check or a list of them elsewhere.
- `RULES_FILTER_OPTIONS` (`lib/filters.ts`) are the filter bar's rules choices; `RULESETS` (`lib/rulesets.ts`) are
  the Old School rule-set definitions.

## Pages and URLs

- A filtered page starts with `await pageFilters(sp)` (`lib/page-filters.ts`; its pure half is `pageFiltersOf` in
  `lib/filters.ts`). Don't call `currentFormat`/`currentCurrency`/`dataMonths`/`parseFilters` by hand in a page.
- Home and Archetypes get their ranked archetypes from `rankedArchetypes()` (`lib/ranked-archetypes.ts`).
  Independent queries go in one `Promise.all`.
- Build site URLs with `lib/routes.ts`: `cardPath`, `archetypePath`, `deckPath`, `eventPath`, `inFormat`,
  `formatQuery`, `withQuery`. Never write `format=oldschool` by hand (the `app/robots.ts` patterns excepted).
- On card-filter pages (Archetypes, Rogue, Decks), build links with `cardFilterQuery(f, keep, spec)`
  (`lib/card-filter.ts`).
- Client fetches of cacheable JSON use `useJsonAt(url, onData)` (`components/build/useJsonAt.ts`) with a stable
  `onData`. The builder's API URLs come from `lib/build-api.ts`.

## UI primitives

- The fonts lack →, ≈, ≥, ⊘, ⓘ and ▲▼■: use `components/ui/Glyph.tsx` (`<Arrow />`, `<Approx />`, `<BanMark />`,
  `<InfoMark />`, `withArrows` for strings) or the `.chg-*` shapes (`components/ui/ChangeChip.tsx`). ESLint
  (`eslint.config.mjs`) rejects them in JSX text and JSX string literals; template strings remain a review item.
- Wide tables go inside `<TableScroll label="…, scrolls sideways">` (`components/ui/TableScroll.tsx`), never a bare
  `overflow-x-auto` div.
- Public POST forms use `usePostForm` (`components/ui/usePostForm.ts`) with `FormField`, `Honeypot` and `SentNote`
  (`components/ui/FormField.tsx`). Article parts use `components/ui/ArticlePart.tsx`.
- `components/ui` and `components/charts` never import from feature folders (`archetype/`, `build/`, `card/`).

## Environment and process state

- Read a new env var in one module, and have pure modules take `env = process.env` as a parameter (as
  `lib/contact-delivery.ts` and `lib/meta-sync.ts` do). For example, `REFRESH_EVERY_DAYS` is read only in
  `lib/health-rules.ts` (`LIMITS.staleDays`), `META_DIR` only in `lib/db.ts`, `META_VOLUME_MB` only in `lib/health.ts`,
  and `CONTACT_EMAIL` only in `lib/contact-delivery.ts`. The self-check's thresholds (`HEALTH_*`) are read only in
  `lib/health-rules.ts` `pageLimits`.
- The self-check (`lib/health.ts`) answers well within Fly's 5 s check: it never waits on the timed query (that
  runs in the background once a minute), and each database read it does has a time budget (`within`). `/api/health`
  shows verdicts only (the error share, the timed query's status); counts and times go to the heartbeat's body and the
  log. None of it has a path, an address, a user agent or an error message: probe errors are `probeFailure`'s
  vocabulary (`timeout`, `connect_failed`, `query_error`).
- Process-wide state (caches, counters, SQLite handles) is created through `processSingleton`
  (`lib/process-singleton.ts`).
- Files on the site machine's volume (`/data`): `/data/meta` (`META_DIR`, synced atomically from Tigris S3 by
  `lib/meta-sync.ts`) and `/data/page-cache` (`PAGE_CACHE_DIR`, read only in `lib/page-cache.ts`, written only by
  `lib/page-disk.ts`: hashed names, never a URL; nothing that `persistable` refuses; only this build's pages are read
  back). A new kind of state on disk goes through the same rules: atomic writes, mode 0600 in 0700 directories,
  nothing personal, deleted when its memory copy goes.

## Tests

- Unit tests are `lib/**/*.test.ts` (`npm test`). Shared test data and fakes go in `lib/__tests__/helpers/`
  (`cardData`, `fakeStorage`, `raw-queries`); cases shared with the scraper go in `lib/__tests__/fixtures/`
  (`slug-cases.json`, `window-cases.json`, `hoser-digest.json`). Don't copy a factory into a second test file.
- `lib/__tests__/summary-parity.test.ts` runs against `SUMMARY_PARITY_DIR` (built by
  `python3 -m scraper.tests.parity_fixture <dir>`).
- Tests may load modules that import `next/*` (`scripts/test-hooks.mjs` resolves them) as long as they never call
  request-only APIs. A module a test must load has no `"server-only"` import.
- Browser harnesses are plain Node in `scripts/*.cjs` (`offline-e2e`, `smoke`, `format-test`, `prefs-test`). Each
  begins with a header comment saying how to run it and what it covers.
