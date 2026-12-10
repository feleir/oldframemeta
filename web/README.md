# Old Frame Meta: website

Next.js (App Router, TypeScript), Tailwind CSS and Node's built-in `node:sqlite` (`DatabaseSync`);
no client-side chart library and no Postgres database. Pages are server-rendered on each request
from local read-only **SQLite** databases (`premodern.sqlite`, `oldschool.sqlite` in `META_DIR`,
built from the scraper's SQLite working store by `python -m scraper metasql` and synced from Tigris
S3 by `lib/meta-sync.ts`).

## Run

```bash
cd web
npm install
npm run build
META_DIR=../data/meta npm start   # http://localhost:3000 (PORT=3123 for another port; ../data/meta is auto-detected)
npm run dev                       # development server with hot reload
npm run lint
npm test                          # unit tests for lib/ (Node's test runner)
# Include summary-parity.test.ts against a freshly built SQLite fixture (no Postgres needed):
python3 -m scraper.tests.parity_fixture /tmp/parity-meta   # from repo root
SUMMARY_PARITY_DIR=/tmp/parity-meta npm test
node scripts/smoke.cjs http://localhost:3000   # Playwright smoke test (needs playwright; EXPECT adds content checks per URL; 320/390/1280 px; font-swap CLS)
node scripts/prefs-test.cjs http://localhost:3000   # remembered-preferences check
```

`META_DIR` points to the directory holding `premodern.sqlite` (and optionally `oldschool.sqlite`;
default `/data/meta` on Fly, falling back to `../data/meta` locally). In production, Tigris S3
secrets (`BUCKET_NAME`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`) let
`lib/meta-sync.ts` pull new builds atomically when `latest.json` advances. `META_VOLUME_MB`
(default 2048, matching `fly.toml`) sets the volume size for `/api/health`'s disk-usage check;
`REFRESH_EVERY_DAYS` (default 7, the refresh job's cadence) sets when the footer warns that the
data is stale (older than twice that). Prices need no setting: each request is priced in EUR or USD
(`?cur=`, the `currency` cookie or the browser's language, see Pages). The build is
`output: "standalone"` (`node .next/standalone/server.js` after copying `.next/static`), which
is what `Dockerfile` runs on Fly. `/api/health` answers when the local SQLite database is readable,
with the time of the last data load (`sync_info.synced_at`). There are no user accounts: `/build`
saved decks and owned cards live purely in browser `localStorage`. See the root README for loading
the data and for deployment.

`SITE_URL` is the public address (links in copied summaries, the sitemap and the share-image footer; default
`https://oldframemeta.fly.dev`): set it when the app is renamed or gets a custom domain. When it names a custom
domain, `proxy.ts` redirects (308) requests on its `www.` host and on `*.fly.dev` to the same path on it
(`lib/canonical.ts`; `/api/health` is never redirected).
Rendered pages are kept in memory per data version (`lib/page-cache.ts`, in front of the
Next.js handler, installed by `instrumentation.ts`): a repeat request for the same URL, format,
currency and kind (full page, or a client navigation from the same page) is answered with the
stored gzip bytes and costs about a millisecond, without rendering. A new data version (a data load,
`sync_info.synced_at`; checked once a minute) does not empty it: each old page is
served at once as stale and re-rendered in the background (at most `PAGE_CACHE_REVALIDATE` at once, default 2,
warm-up included), replaced only by a clean 200 (an error keeps the stale copy), and served stale for at most
`PAGE_CACHE_STALE_MIN` minutes (default 30; `lib/page-store.ts`, incident of 21 Nov 2026); `/api/*`, static files, non-200 answers, pages rendered while a
query failed and requests with headers that change the rendering outside the key (a CSP nonce) are
never kept. `PAGE_CACHE_MB` bounds it (compressed bytes, default 64, production `fly.toml` 40, and `PAGE_CACHE_ENTRIES` pages, default 4000; the warm-up's 455 pages of both
formats take about 25 MB), `PAGE_CACHE=0` turns it off. With `PAGE_CACHE_DIR` set (production: `/data/page-cache` on
the `page_cache` volume, `fly.toml`) the kept pages also go to disk and survive a plain restart (a secret change, a
machine restart, a crash; `lib/page-disk.ts`): at start they are read back before the first request and served as
stale until the database confirms their version; then pages of that version are hits without a query, and older ones
are stale within the same limit. A
deploy still starts cold: another build's pages are deleted at start (their Server Function ids and RSC payloads
belong to that build). Files are named by a hash of the key, mode 0600 in a 0700 directory, bounded by
`PAGE_CACHE_MB`. Unset, pages live in memory only. Locally: `PAGE_CACHE_DIR=/tmp/ofm-pages npm start`. After a start and after each data load the
warm-up (`lib/warm.ts`) requests the most visited pages one at a time (home and sections of both
formats and currencies, the Budget presets, every archetype page at default filters), pausing after
each render at least as long as it took; `PAGE_WARM=0` turns it off (it was off from 12 Nov to 15 Nov 2026 while the database recovered; `fly.toml` sets a 500 ms pause; archetype pages warmed are the 20 most played in Premodern and 10 in Old School, read from the Archetypes index: `lib/warm-plan.ts`; the warm-up asks with `sec-fetch-site: same-origin`, so the Budget presets render), `PAGE_WARM_PAUSE_MS` sets the
shortest pause (default 250). Pages the cache handles carry `x-page-cache: hit`, `stale`, `miss` or `revalidate`
(the site's own re-render), which the `pv` log lines show.
Shared links (16 Nov 2026, tightened 5 Dec 2026): any full-page load (`rsc` not `1`) of a filtered URL
(including ones carrying `Sec-Fetch-Site: same-origin`, since rotating residential-proxy scrapers spoof it)
keeps only the cheap, bounded parameters its page reads (`lib/share-links.ts`: the
range within the data's months, platform, top 8, the filter bar's event sizes, rule sets; up to 3 known
cards on `/decks` and `/archetypes`; `gran`/`evo` on archetype pages; `type`/`all` on `/cards`; a
preset `budget`; the builder's `arch`/`card`/`deck`; `d` on `/compare`), checked and written in one
order (one 302 when it differs). Anything else (the archetype pages' list-over-time cell links,
`?month=&card=&board=…`, which a crawler walked on 12 Nov) is dropped, and the page says "Filters were
removed from this link — reapply" with the original link (`components/site/FiltersRemoved.tsx`, read from
the redirect's `#filters-removed=` fragment, so the landing page stays the cached one). Crawlers (other than
link-preview unfurlers) asking for filtered pages are redirected straight to the unfiltered URL (`robots.txt`
disallows `/*?`). A kept full-page link not in the cache renders within a token bucket per address (6, then
one per 20 s; `lib/rate-limit.ts`, the address from `CF-Connecting-IP` / `Fly-Client-IP`: `lib/client-ip.ts`)
and one for all addresses (15, then one per 4 s); past either, or while SQLite is at its filtered reserve or
CPU/RAM pressure is elevated (`lib/load-shed.ts`), it opens without its filters, saying so. In-site RSC
navigations (`rsc: 1`) from verified browsers (`ofm_s` stateless HMAC `HttpOnly` cookie issued by `POST
/api/session` via `SessionBeacon`, `lib/browser-token.ts`) keep their own bounded budget (30 burst, 1/s per
address; 60 burst, 2/s overall); cookie-less `rsc: 1` requests share the tight global `shared` budget. Hot
unfiltered routes (sections, share images, archetype pages) are pinned ahead of long-tail `/cards/*`,
`/decks/*`, and `/events/*` during cache eviction (`lib/page-store.ts`), cookie-less cold misses on those
long-tail routes are bounded globally (`allowLongTailMiss`), expired cache entries stay served as stale under
pressure (stale-if-error), and browser `503`/`429` refusals render a styled self-contained HTML page
(`lib/busy-page.ts`). Cached pages are served as they are.
Every answer carries security headers (`next.config.ts`): HSTS, `nosniff`, `Referrer-Policy:
strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN` and a CSP without a nonce (`frame-ancestors
'self'`, scripts and styles from the site with `'unsafe-inline'` for Next.js's inline bootstrap, images from
Scryfall): a nonce would make every rendering differ, and the page cache skips such requests.
Load notes (`lib/db.ts`): queries run in a `worker_threads` pool (`SQLITE_WORKERS`, default 4, production `fly.toml` 2 alongside `NODE_OPTIONS=--max-old-space-size=320` to keep comfortable RAM headroom on the 1 GB VM) against
read-only SQLite handles (`PRAGMA query_only = ON`, memory temp store, 3 MB page cache per worker, `mmap_size = 0`
so Linux's OS page cache holds the DB files once in RAM), with a per-query watchdog (`DB_QUERY_TIMEOUT_MS`, 20 s)
and in-memory result caching per data version (`lib/result-lru.ts`). Queries slower than `DB_SLOW_MS` (1 s) are
logged to stdout and to `/tmp/slow-queries.log` on the machine (one JSON line each, about 1 MB kept).
Every page view is logged as one line, `pv <status> <page|nav> <user|bot> <format> <path> <parameter names> <cache> <ms>ms
sfs=<Sec-Fetch-Site, or -> ref=<yes|no>` (`nav`: an RSC navigation; `ref`: whether a Referer on this site came with it;
no cookies, addresses, user agents, referers or parameter values), so in-site navigation reads apart from a client
fetching URLs one by one, and once an hour a `pv-summary` line lists the 20 most
viewed paths by people since the last one (`lib/pageviews.ts`, installed after the page cache so cached answers count
too; `PAGEVIEW_LOG=0` turns it off). Read them with `fly logs -a oldframemeta | grep pv-summary`.
The header shows the five sections (Meta, Archetypes, Events, Cards, Build; Old School adds X-points: `components/site/nav.ts` `NAV_SECTIONS`)
as links from 1280 px in both formats, the Menu button under that. Below 1024 px the format and price switches sit in
a row under the header, with short price labels.
`HEALTHCHECK_URL` (a healthchecks.io ping URL, check period 5 minutes) turns on the heartbeat: every
5 minutes the server runs its self-check (`lib/health.ts`: local SQLite database readable, data younger than
2 × `REFRESH_EVERY_DAYS`, memory available above 15%, meta databases under 70% of `META_VOLUME_MB`, default
2048; and what visitors got: over the last 5 minutes at most 10% of 20+ page views answered 5xx or 503 or were abandoned,
a median uncached render under 4 s, and a timed query on `agg_events` (once a minute, in the background) under 3 s; the `HEALTH_*` variables in
`lib/health-rules.ts` `pageLimits`, the root README's "Monitoring") and pings the URL, or `<url>/fail` with the
reasons, so a stopped machine, a resource running out or a site answering errors reaches the owner by email
(`instrumentation.ts`, `lib/heartbeat.ts`). `SUGGESTIONS_WEBHOOK_URL`
(a Discord, Slack or other incoming-webhook URL) turns on the suggestion form on `/about`, and so does
`RESEND_API_KEY` together with `CONTACT_EMAIL` (the form then arrives as an email through resend.com; Fly has no
email service); `CONTACT_EMAIL` on its own adds a mail link there.

## Pages

Built around two players: one deciding **what to play**, one deciding **what they can afford**.
Navigation: Meta · Archetypes · Rogue ·
Cards · Over time · Budget, and a search in the header for cards and archetypes of both formats. Card
names open the card's page and decks their deck page (the list with prices; the source site is linked
from there); events open their page here (`/events/[id]`, with links to the source sites).

Every page serves both formats: `?format=oldschool|premodern` for that request (a link never changes the visitor's choice), else the format of the site page the visitor came from (its Referer's `?format=`), else the `fmt` cookie that only the header's format switch writes, else Premodern (`lib/request-mode.ts`; until 16 Nov 2026 any `?format=` set a year-long `format` cookie, so one Old School link turned bare Premodern links Old School; that cookie is ignored now). Old School pages always link with `?format=oldschool` (`components/site/CarryLink.tsx`), and the address bar gets the format written in whenever a bare URL would open in another format for someone else (`components/site/FormatInUrl.tsx`). The format picks the SQLite file (`premodern.sqlite` or `oldschool.sqlite` in `META_DIR`: `lib/mode.ts`, `lib/db.ts`). Both formats have the same data (events, decks with card lists, prices) in the same tables, so the pages are the same code. What still differs is in one place, `lib/formats.ts` `FORMAT_PROFILES`, and pages read it from there rather than checking the format: the sources; the second filter (platform, or in Old School the rule set: `rules=xpoint|ec|atlantic|swedish|other`, only the rule sets with events in the range); Regions (Old School events carry no country yet); the evolution's time steps (Old School: quarter and year); whether archetypes come from the site's classification (macro type, variant names) or the source's labels; the colour rule (Old School pips count copies, `lib/meta-overview.ts` `heavyColors`: colours with 4+ main-deck copies of non-land cards per list, because most decks splash a colour for one restricted card; Premodern's count inclusion); the currencies with complete prices; Collectors' Edition as a price choice; the Rogue price steps; the Budget settings (budgets, default, scale, the lists an archetype needs, the event size of the cheapest finishes; `withoutCE`: other budgets when Collectors' Edition is offered but off, read with `budgetSettings`; `null` removes the page and its nav link) and X-points (Old School). Old School prices are the cheapest old-frame printing's (`scraper/cards.py` `OLD_SCHOOL_PRINTINGS`). By default Collectors' and International Edition count too (`os_ce_card_prices`, the `ce_*` columns of `oldschool.card_prices` and `eur_ce_*` / `usd_ce_*` in `agg_lists`): `?ce=0|1` sets the `ce` cookie, the header's CE/IE select sends it, `lib/mode.ts` `currentCE` reads it and `lib/queries.ts` `priceCols` picks the columns. Without them Old School is EUR only: TCGplayer has no market price for an original Black Lotus or Mox Sapphire.

Every page shows prices in one **currency**: `?cur=usd|eur` (stored in the `currency` cookie by `proxy.ts`, one year), else the cookie, else the browser's `Accept-Language` (USD when any language tag carries the region US, such as `en-US` or `es-US`; EUR otherwise). The "Prices" dropdown in the header (the phone row under it below 768 px) is a plain GET form that keeps the page's other parameters, shown only in a format with prices in both currencies; a format without the chosen currency shows its own (`lib/request-mode.ts`), and the cookie keeps the choice. EUR prices are Cardmarket's, USD prices TCGplayer's (via Scryfall); the Budget presets stay 100/200/250/300/500 in both, as round numbers of each market rather than conversions.

**Filters while moving around** (`components/PrefsScope.tsx`, `lib/prefs.ts`). A filter-bar or view choice is saved in localStorage the moment it is made (from where the control leads, not after the next page loads, so a click elsewhere meanwhile keeps it), and each tab keeps the filters it is looking at in sessionStorage. Section links (header, menu, footer, the archetype breadcrumb, a deck page's way back) carry the tab's filters (`components/site/CarryLink.tsx`; server-rendered plain, filters added after mount); a page opened without filters gets the tab's, else the saved choice (a new tab, a typed URL); filters in the URL always win. Reset (next to the provenance line) forgets both.

URLs are self-describing: every generated link, form and copied summary carries `format=oldschool` in Old School and `cur=usd` in USD (`filtersQuery`; Premodern and EUR are the defaults and are left out), the og:image / twitter:image URLs carry them too (`lib/site.ts` `shareImageMeta`), and titles and descriptions name the format and the game. An archetype slug unknown in the current format, or with no decks at all in it, redirects (307) to the same path with `?format=` of the other format when it has decks there, keeping the query string, so a shared Old School link works without the cookie. A cookie asking for a format whose SQLite file is missing falls back to Premodern, and the format switch is hidden when only one file exists (`lib/db.ts` `availableFormats`). When a page fails (meta database unreadable), `app/error.tsx` shows "Data temporarily unavailable" inside the site header and footer.

| Path | What |
|---|---|
| `/` | What is winning now: one-line summary, the 12 most played archetypes (share, change vs the previous range of equal length, median list cost), rising and falling (3 each, ≥ 40 decks), the latest rogue top-8s. |
| `/archetypes` | Every archetype: share, change, type, median list cost; the card filter (below) keeps the archetypes with a matching list and adds a "Plays it" / "Plays them" / "Plays any" column (share of each archetype's lists that match); name filter, sort (`sort=change\|top8\|winrate\|price\|name`; `top8` by the low end of the top-8 rate's interval, `winrate` by the win rate among archetypes with 40+ matches), grouping by type (`group=type`); a Top 8 column (the top-8 rate at events with full standings with its 95% Wilson interval, "n=7" under 20 entries; from 640 px, or on phones when sorted by it: `lib/conversion.ts`, `queries.conversionCounts`); above the table "Paper and MTGO", the 8 archetypes with the largest mean share of the two fields side by side, ranks and a two-proportion test (each platform 100+ decks: `lib/platform-split.ts`).; a Win rate column when the range has match records (MTGO Challenges from mtgo.com and paper events with every record from TopDeck.gg; draws left out; both together under no Platform filter, each apart in the cell's tooltip and under the Platform filter; TopDeck credit under the table) (match wins ÷ matches with its 95% Wilson interval and matches from 640 px, greyed under 40 matches: `lib/winrate.ts`, `lib/queries/winrate.ts`; on phones only one of Top 8 and Win rate shows: the one sorted by, else Win rate). The archetype page has the same rate under its ledger, compared with 50%, with MTGO's and paper's apart, card pages the rate of Challenge decks playing the card against the others, and a deck page an mtgo.com deck's match record. |
| `/archetypes/[slug]` | One page per archetype, ordered in four bands under a compact 4-link sticky jump bar (`Decks`, `List over time`, `Share & cost`, `More`; `components/archetype/SectionNav.tsx`, `SectionLinks.tsx`, `lib/filter-chips.ts`): **(1) Hero + Key cards** (kicker with mana symbols, type and variant; curated or generated one-liner via `lib/describe.ts`; folded "How it plays" note via `lib/archetype-guides.ts`; 4-column ledger of share/rank, change, results/wins and median list; top-8 conversion and win-rate lines; `Open in builder` and `Copy summary`; 3 × 2 key cards beside it); **(2) Decks (`Results`)** first (`#results`, `#results-h`), led by the typical list (nearest the average 60-card list, with owned-cards `FinishLine`) above the filterable/comparable deck list (`month`/`week`/`period`, card filter, `place`, `maxPrice`, `sort=players\|price`, 10 at a time, filters folded on phones); **(3) The list over time (`EvolutionView`, `#evolution`)**, consolidating all card-movement views: full-width `What changed` sparklines (up to 4 stories passing `lib/evolution.ts` `STORY_Z`) directly above the `CardHeatmap` (`evo=side`, `gran=week\|month\|quarter\|year`, `view=avg`, `core=1`, `rows=all`, cells linking to `#results`), with `Last 4 weeks` (`lib/recent.ts`) folded underneath; **(4) Share & cost** (24+ month `ShareLineSvg` beside a compact `CostPanel` with range strip and cost drivers over the `medianBand` lists), followed by **More about `<Archetype>`** (`#more-h`), which folds secondary reference blocks behind native `<details class="arch-fold">` disclosures with inline summary takeaways (`Build it in steps` via `lib/build-order.ts`, `What the field brings against it` via `lib/hate.ts`, `Matchups` via `lib/matchups.ts`, and `About this data`). Old tab URLs (`/overview`, `/lists`, `/cards`, `/sideboard`) redirect here. |
| `/rogue` | Top-8 finishes by rogue decks (archetype under 1% of the field in the range, the "Rogue" archetype, unclassified) at events with `size=16\|32\|64`+ players (default 32), `wins=1`, `maxPrice=100\|200\|300`, `colors=WUBRG` (lists playing every colour picked, from their main-deck non-land cards: `queries.listColors`; pips on each finish), the card filter (below); the summary counts what the filters show; MTGO leagues read "5-0 in an MTGO league" here and everywhere (`lib/finishes.ts`); breakouts: archetypes under 1% in the previous range that are growing (10+ decks). |
| `/trends` | Over time: small multiples of the top 12 (`gran=week`, `scale=own`; without `from`, the last 24 months at least, the "All" preset for the whole history) and two periods compared (`a=YYYY-MM..YYYY-MM&b=…`, presets) as rising/falling lists and a table. |
| `/budget` | `budget=100\|200\|250\|300\|500\|any` (default 300; Old School 2,500–15,000, or 5,000–60,000 with Collectors' Edition off: `formats.ts` `budgetSettings`; the picker shows how many archetypes each budget fits by the median list, "+N" more by placed lists): archetypes whose median list fits, then, as a group of their own ("Over €300 at the median, but cheap lists placed", priced by the cheapest of those lists), those with 3+ fully priced lists under the budget in a top 8 of a 32+ player event (`lib/budget.ts`; MTGO league lists do not count; the row then says so) (≥ 15 priced lists), most played first, with a range strip on a shared scale (twice the budget; 0–1,000 for Any), biggest cost (over the lists near the median, as on the archetype page) and cheapest top-8 list (3 rows, then "Show all", on phones); cheapest top-8 lists overall (32+ players, every card priced); prices to watch (cost-driver cards, trend vs 30-day average). The page only loads and renders; its model (rows, groups, cheapest finishes, prices to watch, picker) is `lib/budget.ts`. **With your cards**: when this browser holds owned cards (cards ticked "I own this" in `/build`, browser `localStorage`), each row adds "You own cards worth €Y of its typical list (€T) · €X more to finish" and a "Most played · Cheapest to finish" toggle reorders the rows (`components/budget/CollectionPrices.tsx`); the archetype page says "€X more to finish with your cards" under the typical list lead and inside Build it in steps and marks the owned copies in the steps (`components/collection/OwnedList.tsx`, the typical list's rows shipped with the page). Worked out in the browser only (`lib/still-to-pay.ts`, tested: main and side copies add up, basic lands count as owned, a tick covers every copy, split cards match "Fire/Ice" or "Fire"; prices are the page's currency and CE choice), so the pages stay one rendering for everyone and nothing new shows without a collection. Budget fetches every shown archetype's typical-list rows in one request (up to 100 archetypes each, so at most two), only with a collection, from `GET /api/archetype-prices?arch=burn,the-deck,…&<filters>&format=…&cur=…[&ce=]` (`{ cards: [[key, name, price, flags]], lists: { slug: [[card, qty, flags]] | null } }`, each card once; `lib/archetype-prices.ts` packLists; public, an hour's cache when the URL names the choices; rate-limited per address, a 429 retried after its Retry-After). Answers are kept by their URL (`lib/collection-prices.ts`), so a filter, currency, format or CE change never shows the last numbers; a row with no list says "No estimate" and sorts last under Cheapest to finish. |
| `/regions` | Top archetypes per country (countries with 30+ decks); the `region` filter on every other page narrows to one country (this page has no Region select and neither restores nor forgets a remembered region). Countries come from event names, a tcdecks event without a place taking its MTGTop8 twin's (`scraper/geo.py`). |
| `/matchups` | Premodern (menu, not inline): the 10 archetypes with the most matches in the range against each other, from paper events with round pairings (TopDeck.gg, table `matches`): each cell the row's match wins ÷ (wins + losses) against the column, its 95% Wilson interval and n; greyed n under 10 matches, the diagonal shown as the mirror's count, a tint where the interval leaves 50% out. Draws left out, top-cut matches counted like Swiss. The filter bar applies (Top 8 does not: a match is not a placing); MTGO has no pairings. TopDeck's credit under the table (`lib/matchups.ts`, `lib/queries/matchups.ts`). In the sitemap; share links keep the filter bar's values only (`lib/share-links.ts`); its filtered views stay out of robots. Archetype pages show the same as "Matchups": best and worst three with n. |
| `/xpoints` | Old School only (opened in Premodern it redirects, 307, to the same URL with `format=oldschool`): the current X-point list; points spent per pointed card (copies × points over main deck and sideboard), the most played cards by month and points per event, from the lists where every deck of the event has one, else from tcdecks' card totals (labelled per event); a data check listing lists over the 10-point budget. X-point events since 2026-01-01, current list only. Pure helpers in `lib/xpoints.ts`, queries in `lib/oldschool.ts` (`XP_CTE` picks each event's source). |
| `/bans` | Ban watch (menu and footer): per ban-list change (`bans` table) the card's play rate and the archetypes that played it in 50%+ of 10+ lists, share of the field and of the top-8 finishes, up to 3 whole months before vs after (`lib/ban-watch.ts` `banWindows`, `hitArchetypes`); then for the range the 8 archetypes with the most decks (share of the field, share of the top 8s, each with its change; the top-8 rate) and the 10 most played cards with their change. Old School has no bans recorded and says so. |
| `/methodology` | Sources (TopDeck.gg among them, with its credit), matchups (#matchups), the field, top-8 bias, MTGO leagues, paper and MTGO, classification, rogue decks, significance, top-8 rate, win rates (MTGO Challenges and TopDeck.gg paper events, draws left out: what is counted, survivorship, mirrors, MTGO vs paper), ban watch, the current month, prices, filters. |
| `/about` | What the site is in one screen, where the data comes from, and suggestions: a form (`POST /api/suggest`, forwarded to `SUGGESTIONS_WEBHOOK_URL` as a JSON `content` message and/or emailed to `CONTACT_EMAIL` through Resend when `RESEND_API_KEY` is set; 2,000 characters, 5 per address per 10 minutes, honeypot) and a mail link (`CONTACT_EMAIL`). Each part appears only when its variable is set. Linked from the footer, the phone menu and the 404 page. |
| `/cards` | Search results (both formats, `q=`, where the header search's "all results" lands; the page has no search box of its own) and "Find lists by cards" (a card field with suggestions that opens the deck search, `/decks?card=`), then for the format and range: most played cards (`type=creature\|spell\|land`, 40 then `all=1`) with play rate, change (z-test), archetypes and cheapest price; rising and falling (30+ lists in either range); breaking out (cards in under 1% of the lists before, 3+ times as often now, 8+ lists, beyond chance: `lib/card-discovery.ts`); unusual winners (cards in 3 lists or fewer, one of them in a top 8: `queries.rareTopCards`); price moves among the 150 most played (EUR: Cardmarket trend vs 30-day average; USD: snapshots a month apart). Rates, movers, price moves and breakouts: `lib/card-discovery.ts`; the page only loads and renders. |
| `/cards/[slug]` | One page per card, in the request's format (a card unknown or neither legal nor played there, and known in the other format, redirects there, 307). Hero: image with artist and a Scryfall link, mana cost, type, a one-line summary, legality (ban date, Reserved List; in Old School not Scryfall's one legality but `lib/rulesets.ts` `cardHeadline` over the rule sets: "Legal under all rule sets", "Restricted under all rule sets", "Banned under all rule sets" or "Differs by rule set: see below", a link to the table), ledger (play rate in the range, change vs the range before with the z-test, copies main / side, cheapest price) and a line on the other format. Then: where it's played (per archetype: field share, share of its lists playing it, main, side, copies; links to the archetype's results with the card), play rate by month (at least 24 months, ban marks), price (cheapest and original printing with set names and marketplace links; the cheapest printing's price history: `cm_prices` daily for 45 days and weekly before, `tcg_prices` weekly), played alongside (main-deck cards most over-represented in lists with it; from under 10 lists marked anecdotal, under 3 replaced by one line, both with links that widen the filters) and "Beyond its archetype" (cards played more with it than in the same archetypes' lists without it: `queries.coPlayedInArchetypes`; shown with 10+ lists on each side), results with it (top 8, `place=any` for every placing, 10 at a time, `page=N`). Filters as everywhere. Queries: `lib/queries/cards.ts` (its lists and finishes from `agg_decks` + `agg_deck_cards`, so every filter applies; fast locally, then cached). In Old School, "Rule sets" beside the price (`components/card/RuleSets.tsx`): copies per variant (Swedish, Atlantic, Eternal Central, Pacific, Boreal, X-points: 4 / 1 / banned / no limit / not in the pool), the X-points cost, and one copy's price in 93/94 printings (Swedish) or at the cheapest printing incl./excl. CE/IE (the others, the header's choice), whenever a price is known (also when the two agree, Mishra's Workshop, or the card is banned everywhere, an ante card: then muted). |
| `/decks/[id]` | One page per deck (ids are per format: links carry `format=oldschool`; an id only the other format has redirects there). The list grouped by type with each card's price × copies (cheapest printing), list price named by its printing policy (`lib/formats.ts` `priceBasis`: "cheapest printing", in Old School "cheapest printing incl. CE/IE" / "excl. CE/IE"), main / sideboard counts ("under 60 as listed" when the source lists fewer), mana curve, the price of one copy under the line price when there are several (no hover needed); Copy list (MTGO text), Download .txt, in EUR Buy on Cardmarket (`components/BuyOnCardmarket.tsx`: copies the Wants import text, `lib/currency.ts` `wantsListText`, and opens Cardmarket's Wants lists) or in USD Buy on TCGplayer (mass entry), a link to the source; in Premodern the first printings' price (`card_prices.original_*`: each card's first regular-set printing, `scraper/cards.py` `set_originals`) sits in the ledger from 768 px and in the note under the buttons on phones (Old School leaves it out: Alpha Power made it read as a second deck price many times the real one; its Rules panel gives the 93/94 price); at an Old School X-point event (`events.ruleset = 'xpoint'`, from `POINTS_SINCE`) the list's points ("9 of 10") and its pointed cards (`lib/xpoints.ts` `listPoints`); how the main deck and sideboard compare with the archetype's lists of the 3 months up to it (Old School: 12): cards in under 25% of them, cards in 60%+ left out (`lib/decklist.ts`); the event's other decks. A tcdecks deck's list is its own (tcdecks deck page, `scraper/tclists.py`) or its linked MTGTop8 deck's; until the refresh job has read it, the page links the list on tcdecks and shows what the archetype's lists played. `/decks/[id]/dek` and `/decks/[id]/compare` redirect here (lists side by side: `/compare`). In Old School a "Rules" check (`app/decks/[id]/RulesPanel.tsx`): the list under each rule set, legal or its issues ("2 Strip Mine (1 allowed)", "Hymn to Tourach: Fallen Empires card"), the event's own rule set (`events.ruleset`) first and marked, and the list price in "93/94 printings (Swedish rules)" next to the "cheapest printing incl./excl. CE/IE" (the header's choice, the same total as the List price; labels from `lib/rulesets.ts` `priceLabel`). |
| `/api/search` | `q=` (2+ characters), `format=` (orders results): `{ cards, archetypes }` across both formats (`lib/site-search.ts`, `lib/search.ts`). |
| `/api/rulesets` | Old School: `id=` (oracle ids, up to 150): `{ cards: [{ oracle_id, sets, originals, reprints, reprints_ce }], points }` for the builder's rule-set check (`lib/queries/rulesets.ts`); an hour's cache. |
| `/events` | The format's tournaments, newest first, each once: an MTGTop8 event that is the same tournament as a tcdecks one (`events.same_as`) is folded into it, its count, platform and country standing in for missing ones (`lib/queries/events.ts` `eventIndex`, one cached query; filtering and paging in `lib/events.ts`). Per row: date, name (its page), where, players, decks recorded, winner and winning archetype (the winner's deck page). `platform=paper\|mtgo` (Old School: `rules=`), `size=16\|32\|64`, `region=`, `month=YYYY-MM`, `leagues=1` (MTGO leagues are left out by default: 5-0 lists, no standings; the line says how many), `page=` (50 a page). Menu and footer ("Events"). Then **Submit results**: organisers send an event the sources lack (name, contact, event, date, location, players, a link, notes; `components/EventSubmitForm.tsx` → `POST /api/submit-event`, checked by `lib/event-submission.ts`), delivered like a suggestion (`SUGGESTIONS_WEBHOOK_URL` with `allowed_mentions: { parse: [] }`, or Resend), the suggestions' rate limit shared, nothing stored; without a transport the form is left out and the section names the contact address (`CONTACT_EMAIL`) or, without one, the sources to post on; the intro's link then says "Get your results listed". Filtered links opened from outside the site keep `platform`, `size`, `region` (a country an event has), `month` and `rules` (`lib/share-links.ts`). |
| `/events/[id]` | One tournament: date, where, rule set, players, decks recorded and card lists, the winner, the top archetype, links to the event on its source sites (both, for a twin pair); the field by archetype (decks, share of the decks recorded, best placing; "the top of the field" when fewer decks than players were reported) and the standings (placing, archetype to the deck's page, or its source without a list, player, list price). MTGO leagues read "the 5-0 lists". A twin MTGTop8 event redirects (308) to its tournament; an id only the other format has redirects there; others are a 404. |
| `/robots.txt`, `/sitemap.xml` | Pages may be crawled, filter combinations may not (`Disallow: /*?`, except the `?format=oldschool` pages; `proxy.ts` also sends a canonical `Link` header on filtered views and on Old School pages at a bare URL); deck pages (`/decks/…`) and Over time are kept from crawlers (12 Nov 2026: crawled in bulk the heavy pages kept the CPU-starved database busy and the site stopped answering). Archetype and card pages are crawlable again at their plain URLs since 16 Nov 2026 (kept in memory once rendered; a crawler asking for one not in the cache while queries wait gets a 503). The sitemap lists the pages of both formats, every archetype with decks in each and the most played cards (200 Premodern, 100 Old School, basics left out: `queries.mostPlayedCardNames`; Old School URLs with `?format=oldschool`). Built at run time from `SITE_URL`. |
| `/opengraph-image`, `/archetypes/[slug]/opengraph-image` | Share images (1200×630) for the current format: `?format=oldschool` selects Old School, as in the pages' og:image URLs. |
| `/search` | Redirects to `/cards` (keeping `q`). |
| `/decks` | Deck search (in the footer, "Deck search"; the Archetypes section is current on it): every card list in the range matching the card filter (below), newest first across archetypes, 25 a page (`page=N`), with how they split by archetype (each opening its results with the cards; on phones a compact row above the list). Each row says how many copies the list plays of the "with" cards ("4× main · 2× side": `queries.listCardCopies` over the page's 25 lists, `card-filter.ts` `copiesText`); tick 2–4 rows to compare them. No query until a card is picked. Linked from the Cards page ("Find lists by cards"), Archetypes (with cards) and card pages ("Deck search: every list with X"). |
| `/compare` | 2–4 lists side by side (`d=<deck id>` each, from the checkboxes of `/decks` and an archetype's Results: `components/CompareForm.tsx`, `CompareCheck.tsx`): one row per card, main deck and sideboard apart, one column per list with its copies, rows where the lists differ shaded and marked ≠ (`diff=1`: only those), card names to their pages, each list's copies and price at the foot; the card column stays put while the table scrolls sideways on phones (narrower columns under 640 px, so two lists fit a 390 px phone). Pure table building in `lib/compare.ts`, cards from `queries.deckPage` / `deckCards`. `noindex`. A shared link keeps its 2–4 `d=` and `diff=1` (`lib/share-links.ts`). |
| `/build` | Deck builder (`noindex`, menu and footer). Paste a list (MTGO, Arena, Moxfield or plain text, sideboard after a blank or "Sideboard" line: `lib/paste.ts`, `lib/builder.ts` `pastedLines`) in the empty builder and under Start over; the typical-list menu leaves out catch-alls (`isCatchAll`: Rogue, Tribal, "… - Other"). Under the list: "Decks playing X, Y and Z" (the main deck's key cards in /decks, `keyCardsSearch`) and a Sample hand fold (seven cards, London mulligan, draw: `lib/builder-hand.ts`). The curves name the alternative-cost cards they count at full mana value (`ALT_COST`: Fireblast, Daze, Gush, Foil…); cheaper swaps only offer cards legal in the format (restricted ones for a single copy). Entry: `?deck=<id>` (a copy of that list; "Open in builder" on the deck page) or `?arch=<slug>` (the archetype's typical list; "Open in builder" in the archetype page's hero and under Build it in steps), or `?card=<name>` (an empty list with that card's copies, compared with the archetype main-decking it in the largest share of its lists (archetypes with 10+ lists first; when none main-decks it, the card starts in the sideboard of the archetype sideboarding it most, and the page says so; `lib/builder-advice.ts` `seedOrder`); "Start a deck with this card" on card pages, and a field on the empty /build), with the page filters (`from`/`to`, `minPlayers`, `platform`, `top8`, `region`, `rules`) as the comparison base. The browser then keeps the deck in the URL's **fragment** (`/build#arch=burn&from=…&d=4+Lightning+Bolt~…&s=2+Pyroblast&e=1`, `history.replaceState` on each edit; `e=1` marks the link's end, so a link cut short says "This link looks cut off: N cards came through", punctuation pasted after a link is dropped, and `/build%23…` is sent back as a fragment by `proxy.ts`: `lib/builder.ts` `readLink`, `hashInPath`) and in localStorage (`build:last:<format>`): a fragment never reaches the server, so a shared link opens the plain `/build` page (cacheable, and never sent elsewhere as `lib/page-cache.ts` does with filtered URLs opened from outside the site). The list grouped by type with − / count / + (44 px on touch screens, 32 px with a mouse), the line's price ("€2.32", "€0.58 ea" beside it with several copies, "€0.58 each" muted at 0 copies; on phones on the second line), "N of M lists" per card, an "I own this" tick box (localStorage `build:owned`) and a move to the other board (compact buttons, labelled for screen readers; the ⇄ glyph alone in a column under 22rem; the row it leaves shows "moved to the sideboard" while the pointer or keyboard focus is on it, so a double click never moves the next card), a small card image per row with "Show card images" (localStorage `build:images`; `image_small`, lazy-loaded); removing a card's last copy takes its row out of the list once the pointer leaves it (Builder.tsx `settle`; the row holds while hovered or keyboard-focused, so a double click lands where the first did) and shows "Removed 4 Lightning Bolt · Undo" (`UndoToast.tsx`: Undo puts back every copy the run of − took, as one edit); the list shows only the deck's cards: core cards (85%+ of the lists) left out are one line under their group ("Lists also play Lightning Bolt (100%) · Suggestions", opening the Suggestions tab); every spell carries its chance on curve on the play and on the draw ("GG on T4 · 61% play / 71% draw", "T2 · 87% play / 93% draw" for a colourless cost; not the alternative-cost cards, `ALT_COST`), in the warning colour when its colours cost it 5+ points under the plain land drop, and under 70% on the play followed by a line with the next two turns ("by T5 71% play / 78% draw · T6 78% / 84%"; the Mana tab's toggle changes neither) (`lib/mana-odds.ts`); a card search (`/api/search`, Enter adds one; each option shows its share of the whole field, "4% of all Premodern lists", `lib/search.ts` `fieldPlayLabel`, unlike the rows' "N of M" archetype lists); undo; an `aria-live` region announces each change. Layout: from 1280 px three columns, main deck | sideboard | a 340 px sticky Checks rail (the page widens past the site's column, up to 1280 px); 768–1279 px main deck | sideboard, the checks in a right-hand drawer opened from a bar that sticks under the header; phones one column (the sideboard a fold, open), a bottom bar opening a sheet (`PhoneBar.tsx`; the page behind does not scroll while it is open). The bar and the sheet's header read "Main 58/60 · Side 15 · €147 · €138 to buy · 22 lands · T3 land 72% · 1 problem" (`lib/builder.ts` `barSummary`; short forms on a 320 px phone; "to buy" once a card is ticked): problems (counts and legality) turn the bar the warning colour, notes (core cards left out) are advice only. Checks: base (a searchable archetype box, `ArchPicker.tsx`: a datalist, the current archetype then the most played in the range first, with their deck counts), counts and legality (Premodern: the format's legality column, restricted, four copies; Old School: names the site does not know, then "Legal under Swedish" or "2 problems under Swedish", deferring to the rule-set check below), staples (the core cards left out in one line pointing at Suggestions, unusual picks, copies that differ), mana (lands, coloured sources and non-basic lands against the lists' 10th–90th percentile, colours the main deck's and the sideboard's spells ask for, with "No R sources" when a colour asked for has none (`colourGaps`), the field's Wasteland / Back to Basics / Price of Progress share), price and still to buy ("N of M cards ticked", distinct cards), export (link, Copy list and .txt in MTGO text; in EUR Buy on Cardmarket, the deck page's Wants action, in USD Buy on TCGplayer; once cards are ticked, "Buy what's still needed" at the same shop with the cards not ticked; both main + sideboard added up, `lib/builder.ts` `stillNeeded`); the range menu offers the last 1, 3, 6 or 12 months and names any other range a link brought (or the format's default). The panel is three tabs (`ChecksTabs.tsx`, the shared Segmented as a tablist: arrow keys, Home and End; one tab for the rail and the sheet, held by Builder, kept in localStorage `build:tab`, the five-tab panel's old names mapped): **Mana** first (no archetype needed; `ManaPanel.tsx` on `lib/mana-odds.ts`: an On the play / On the draw toggle (localStorage `build:turn`), land drops on turns 1–4 (at least t lands in 6 + t cards on the play, 7 + t on the draw), the opening seven as 0–1, 2–5 and 6–7 lands, casting on curve per mana value 1–4 (enough lands and enough of them making each colour of the cost on its turn, exact multivariate hypergeometric over the lands grouped by the colours they make; copies weighted, the hardest spell named when its colours cost it), and per colour the sources beside the most any spell asks for, "Enough / Tight / Short" by the chance to have the colour once the lands are there (90% / 75%); then `DeckStats.tsx` on `lib/deck-stats.ts`: counts by type, lands and spells, average mana value, the curve beside the lists' average, and folded the odds of seeing a 4-/3-/2-/1-of by turn 1–4), **Checks** (the above) and **Suggestions** (`Suggestions.tsx`, its count the core cards left out, flex slots and swaps: core cards left out with + to add, then flex slots, cheaper swaps and the sideboard plan). In Suggestions: flex slots (main-deck cards in 25–85% of the lists this list does not play, "N of M lists, usually K", a "picked up in the last 4 weeks" tag from lib/recent.ts in Premodern, + to add, × to hide, five shown then "Show all"), the sideboard plan (coverage, not results: for the 6 other archetypes with the most decks under the filters, the lib/hate.ts hosers aimed at each one's tags that the archetype's lists sideboard, lists and usual copies, ✓ when this sideboard has them, + to add; hosers whose cost asks for a colour the main deck has no source of are left out and named (one already in the sideboard stays, flagged "no R sources" and last); then the field's hoser use against this list's own colours and traits) and cheaper swaps (for the main deck's 5 dearest lines, the cheaper cards — lands for lands, spells for spells — over-represented, 20+ points and beyond chance, in the lists without the card against those with it, ranked by what the swap cuts from "still to buy" (`lib/builder.ts` `stillNeeded`); lines ticked "I own this", restricted cards and Power (`NEVER_SWAP`) are never swapped, an owned alternative costs nothing, alternatives in under 25% of the lists (the Staples check's unusual picks) are not offered, and a swap that lowers the sources of a colour the spells ask for says so ("R sources 22 → 18"); the prices used are named (`ArchData.priceNote`: the page's printing rule, and under Swedish rules that the 93/94 prices are the rule set check's); one tap swaps, one undo). Each part opens with one plain sentence of what it shows. A `?card=` start keeps `seed=<name>` in the fragment and shows "Ideas around <card>" under the list: the archetypes playing it (one tap to compare with another), "Played alongside" and "Beyond its archetype" (lib/queries.ts coPlayed, coPlayedInArchetypes) with one-tap adds, from `GET /api/build/seed?id=<oracle id>&<filters>&format=…&cur=…` (cacheable). Data: `GET /api/build?arch=…&<filters>&format=…&cur=…` (one JSON per archetype and filters, `Cache-Control: public, max-age=3600`; `lib/builder-queries.ts` `buildData` on `archetypeCardRates`, `typicalList`, `archetypeLists`, `hoserUse` over every lib/hate.ts hoser, the field's top archetypes' `archetypeCardRates`, weekly `archetypeCardCounts` for the recent tag, and one per-list main-deck query that also feeds the swaps) and `GET /api/build/cards?n=<name>&id=<oracle id>` (card details). Pure parts with tests: `lib/builder.ts` (URL encoding, checks), `lib/deck-stats.ts` and `lib/mana-odds.ts` (the Mana tab), `lib/builder-advice.ts` (flex slots, swaps, field archetypes and their tags, sideboard plan, the list's hate, the seed), `lib/mana.ts` (colours a card makes: basic land types in the type line, else a hand-kept table of the lands played in 8+ lists and the mana creatures and artifacts; the cards table has no rules text). Components: `components/build/`. Old School adds a rule-set check (`components/build/RuleSetCheck.tsx`, state in `useRuleSet.ts`, called once in Builder so the rail and the phone sheet share the choice; ids from `useId`): a picker of all six rule sets (default: the `rules` filter when it is one of the rule sets, else Eternal Central; the filter bar lists only rule sets with events in the range, and Pacific and Boreal have no events class), the issues under it (they count as problems in the bar, `problemCount`), X-points against the budget (X-points only) and one price under its policy with the header's CE/IE choice ("93/94 printings (Swedish rules)" or "cheapest printing incl./excl. CE/IE"), from `GET /api/rulesets?id=<oracle id>&format=oldschool` (only the cards it does not know yet). "Start over" (`components/build/StartOver.tsx`, folded above the list; the empty builder shows it open) loads another archetype's typical list or starts from a card with plain GET forms that keep the comparison filters; the previous list is not lost: whenever another deck replaces the one in this browser (Start over, Open in builder, a card page's start, a shared link), it goes to **Recent decks** (`lib/recent-decks.ts`, localStorage `build:recent:<format>`: the last 5 distinct decks with label, counts and time; edits to a deck update its entry; the oldest unedited deck goes first), listed in the Start over fold and the empty builder, one click to restore ("Burn · 58 + 15 · edited 5 min ago"). Replacing an edited deck shows "Replaced your Burn deck (58 + 15). Restore it" above the list until dismissed or the next edit; a cut link is not saved over the last deck until edited. While a stored deck is re-read (a reload, a currency switch) the bar says "Reading the list…", never an empty deck. **My decks** (`lib/saved-decks.ts`, `components/build/MyDecks.tsx`, localStorage `build:saved`, both formats in one list, up to 200): decks saved on purpose with a name, kept until deleted (unlike Recent decks). "Save deck" beside Undo asks for a name (the archetype's, made unique: "Burn (2)"); a saved deck on screen shows "In My decks as <name> · saved 5 min ago" or "· unsaved changes", and the button becomes "Save changes" / "Saved ✓", with "Save as new" beside it (the link to the saved deck survives a reload: localStorage `build:saved-link:<format>`). The My decks fold (open in the empty builder) lists this format's decks (open in one click, the deck on screen going to Recent decks; rename; delete after a second click), how many the other format has, Export all (a `.json` file, `exportDecks`) and Import (merged: decks already here are kept, a newer save wins, files from elsewhere refused). It says, in the fold and in the save form, that there are no accounts: the decks live in this browser only, don't sync, and go with the site's data or a private window, so export to keep a copy. When the browser refuses storage, saving says so and nothing changes. |
| `/guide` | Start here (menu and footer; linked from home, Archetypes and Budget): finding a deck in three steps, the deck types with Premodern examples, the most played Premodern decks by how they play and their difficulty (`lib/archetype-guides.ts`), getting into Old School, and the words the site uses. The Old School part compares the five rule sets in a table built from `lib/rulesets.ts` (mana burn, Fallen Empires, 1994 promos, per-card limits, reprints), with the global restricted list, ante cards, X-points, "Gentlemen's Rules", the usual policies and the sources with their dates (`#rule-sets`). |
| `/report`, `/prep`, `/meta`, `/your-cards`, `/collection`, `/oldschool`, `/points` | Removed (simpler site); `redirects()` in `next.config.ts` sends them home (`/meta` with its query string), the Old School ones to the format switch / `/xpoints`. |
| `/table#<list>` | Table view (`noindex`): a list in large type to read at the table. See below. |
| `/offline` | What the service worker shows offline for a page it has no copy of: this browser's saved decks, each in table view (`noindex`). |

## Offline and table view

**Table view** (`/table`, `components/table/TableView.tsx`): copies and names in 20 px, no prices, the main deck
by type (Creatures, Instants, … Lands), the sideboard beside it (below it on phones), totals, Copy as text, Print,
the theme toggle and Back; the site's header and footer are hidden on the page (`FocusChrome`). It keeps the
screen on with the Screen Wake Lock API behind a "Keep screen on" toggle, on by default (remembered in
localStorage `table:wake`); the lock is released when the page is hidden and taken again when it is shown; where
the API is missing (or the browser refuses: battery saver) the page says so and works the same.

The list is the link's fragment, the builder's own (`lib/builder.ts` encodeState) with an optional title and
the main deck's groups in front (`lib/table-view.ts`): `/table#name=Burn+by+Ana&g=CILI&arch=burn&d=…&e=1`. So the
page is the same HTML for every list (one page-cache entry), and it opens any list without the server. Opened from:
a deck page (Table view, above the stat tiles, with Jump to list; `g` from the deck's types), the builder (Table view
beside Save deck) and My decks (each saved deck). Without `g`, the groups come from what this browser learned of
the cards (localStorage `table:groups`, written by the builder as it loads cards), else from `/api/build/cards`
once (online); cards still unknown go under Other (basic lands are always Lands).

**Service worker** (`public/sw.js`, rules in `public/sw-rules.js`, unit-tested in `lib/__tests__/sw-rules.test.ts`),
registered by `components/site/ServiceWorker.tsx` in production builds only:

| Requests | Strategy |
| --- | --- |
| `/_next/static/*` | cache first (content-hashed), at most 400 files (oldest dropped first) |
| `/icons/*`, `/icon.svg`, `/apple-icon.png`, `/favicon.ico`, manifest | stale-while-revalidate (same URL across deploys) |
| `/table`, `/offline` (navigations) | fetched at install and again at activate, with their CSS and JS, kept in the shell cache (never trimmed; files no shell page loads any more are dropped); then from the cache, refreshed by the same request, made without cookies |
| `/decks/<id>` (navigations) | stale-while-revalidate, the last 30 opened, when the copy was made under the visitor's current choices (format, currency, CE: proxy.ts `x-ofm-mode`, worked out by the worker from the cookies: `cookieStore`, else what the last page posted, kept in Cache Storage); else, or with the choices unknown, network first, the copy only offline |
| `/build` (navigations) | network first; the plain `/build` copy when the network fails |
| a navigation that fails with nothing kept | `/offline` |

Never cached: anything but a same-origin GET; `/api/*`; a Next.js
router request (an `RSC` or `Next-Router-*` header, an `_rsc` query): never answered with a page's HTML nor kept
as one, and only navigations are answered with HTML; a redirect or an error; a response with `x-no-page-cache`, or
whose Cache-Control names `private` or `no-store`, except Next.js's default for dynamic pages
(`private, no-cache, no-store, max-age=0, must-revalidate`, the same for every visitor: `lib/page-cache-rules.ts`
`NEXT_DYNAMIC_CACHE_CONTROL`).

No request is added to a navigation (the cached answer and its refresh are the browser's one request); the only
extra fetches are the install's two pages and the CSS/JS a newly kept page loads that the cache lacks. The page
cache and its rate limits see the same traffic as before. Caches are versioned (`VERSION` in `sw-rules.js`: bump it
when what they hold changes shape); activate deletes other versions'. An updated worker waits, and takes over when
the tab that loaded it is the only one open (it asks once loaded). To switch the worker off in an emergency,
deploy a `public/sw.js` that only calls `self.registration.unregister()`.

Test: `node scripts/offline-e2e.cjs http://localhost:3208 <screenshot dir>` against `npm run build && npm start`:
table view from a deck page (large text, no prices, wake lock), a deck saved in the builder,
then offline (`context.setOffline`): the saved deck in table view, a visited deck page from the cache, the offline
page for an unvisited one, and no `/api/*` answer in any cache; iPhone 13 screenshots.

Known gaps: the page that installs the worker (a visitor's first page load) is not kept itself;
Safari on iOS has the Wake Lock API from 16.4 (in a home-screen app from 18.4) and may evict the caches of a site
not opened for weeks; the offline page lists only what this browser holds.

## Card filter

The Archetypes index, Rogue, the deck search (`/decks`) and an archetype's Results share one card filter (`lib/card-filter.ts`, `components/CardsFilter.tsx`,
`lib/card-filter-server.ts`; matching in `lib/queries.ts` `listsMatching`): up to 6 cards as chips, each **with** (`card=`, the list plays it)
or **without** (`not=`, it doesn't); each chip has a with / without switch (the "without" chip is dashed and its name struck through), × to remove (44px targets), and a field to add one: `components/CardCombobox.tsx`, an ARIA combobox over the page's played names (`lib/name-match.ts`: prefix, a word's start, anywhere, then one or two typos; ↑/↓, Enter takes the highlighted or else the top match, Escape closes); without JavaScript it is the plain GET field, and a name that matches no card gets a "Did you mean" link. With two or more "with" cards,
`match=all` (default: a list plays every one) or `match=any` (at least one); `board=main|side` restricts the "with" cards to a board.
Values are card names, oracle ids or `raw:Name` (names Scryfall didn't match); a name that matches no card still filters as a raw name.
Old links keep working (`card=X&without=1` = `not=X`; the list-over-time cells' `card=<key>&board=…`). Matching probes
`agg_deck_cards`'s `(n, lid)` index on the chosen cards' `card_keys.n` values over every list of the format; a deck without a list never matches.
Adding a card is a GET form through `next/form` (navigation inside the site), chips and switches are links; the page's other filters
and the filter bar carry the cards along (`FilterBar` `extra`). Card pages link to the index with their card as the first chip.

## Definitions

- **Field**: every tcdecks deck plus MTGTop8 decks not linked to a tcdecks deck
  (`deck_links`), as in `scraper/report.py`. Share = archetype decks ÷ field decks.
- **Card lists** come from MTGTop8; a tcdecks deck uses its linked MTGTop8 deck's list.
- **Card prices** (`card_prices`): two prices per card and currency, the **original** printing's
  (the first regular printing; card images show it too) and the **cheapest** tournament-legal
  paper printing's. EUR columns (`original_price`, `cheapest_price`, `*_cm_id`, `date`) come from
  the latest Cardmarket price guide (trend, else the lowest listing; the cheapest printing is
  chosen among printings with a trend); USD columns (`original_usd`, `cheapest_usd`,
  `*_tcg_id`, `usd_date`) are TCGplayer market prices as published by Scryfall. `lib/queries.ts`
  picks the columns for the request's currency (one helper, `priceCols`); every list cost, median,
  cost driver and cheapest top-8 list uses the cheapest printing. Product pages are
  `https://www.cardmarket.com/en/Magic/Products?idProduct=<id>` and
  `https://www.tcgplayer.com/product/<id>` (`lib/currency.ts` `productUrl`; a name search when
  the id is missing). A deck price is shown with "≈" when a card has no price.
- **Change / significance**: share in the range vs the range of the same length before it;
  green ▲ / red ▼ only when a two-proportion z-test is significant at 95% (`lib/stats.ts`), else grey ■.
- **Signature card** (art on the meta list): highest main-deck inclusion in the archetype minus
  inclusion in the whole field. **Colour pips**: colours of non-land cards in ≥ 40% of its lists.
  **Cost driver**: the card with the largest share of Σ copies × cheapest price over the archetype's lists near the median, those priced
  within 25% of its median list (always with the middle one or two): `lib/evolution.ts` `medianBand`, `queries.ts` `NEAR_MEDIAN_LISTS`.
- **Prices to watch** (Budget): per cost-driver card, its cheapest printing now against a month
  ago. EUR: Cardmarket trend vs the guide's own 30-day average (`cm_prices`), so it works from
  the first day of price data. USD: Scryfall carries no average, so the latest `tcg_prices`
  snapshot (one per weekly cards run) is compared with the snapshot nearest to 28 days before
  it; until one exists the panel says when the USD history starts.
- **Ban markers**: one dashed line per month with a row in the `bans` table (announcement
  date), on every month chart.
- **Rogue**: an archetype under 1% of the field in the range, the "Rogue" archetype, or no
  archetype (`lib/rogue.ts`).
- **MTGO leagues** (5-0 lists numbered 1–8 "of 16"): in the field and its shares, but never a finish or an event size: the
  Top 8 and event-size filters, wins and top-8 counts leave them out (`queries/sql.ts` `LEAGUE_SQL`, the one SQL form of
  `lib/finishes.ts` `isLeague`; an `events.kind` column can replace both). `metasql` precomputes it from its twin
  (`scraper/metasql.py` `LEAGUE_SQL`) into `agg_field.league`, `agg_events.league` and the card summaries' `top8`, so the
  summaries answer those two filters too.
- **Top-8 rate**: top-8 finishes ÷ entries at events with 16+ players, field decks for 80%+ of them, one deck below 8th and
  at most 9 top-8 finishes (`lib/conversion.ts`, Wilson 95% interval; hidden under 20 entries).
- **The current month**: `dataMonths().partial` is the last month while the data was loaded before it ended
  (`lib/partial-month.ts`): "(so far)" in range labels, a hollow dot on share lines, shaded and skipped as the Over time
  panels' figure (each panel prints its share in the last whole month, and panels are sorted by it).
- **Platform**: MTGTop8 tags MTGO events; its untagged events count as paper.
  `minPlayers` drops MTGTop8-only events, which have no player count.

## Code layout

- Shared foundations (pure, tested, imported by server and client code alike; use them rather than
  writing the rule again):
  `lib/cards.ts`: the `Board` type, card keys (`cardKeyOf`: the oracle id, else `raw:<name>`; `rawKey`,
  `isRawKey`, `rawName`; `queries.CARD_KEY` in SQL) and basic lands (`isBasic(typeLine)`, `isBasicName(name)`,
  `NOT_BASIC_SQL`; Ice Age's "Basic Snow Land" counts). `lib/card-names.ts`: `nameKey` and its SQL twin
  `NAME_KEY_SQL` for exact name matches (Æ, curly apostrophes, spaces), and the search folds (`fold`, `foldName`).
  `lib/thresholds.ts`: the share thresholds (core, usual, staple, unusual) and minimum list counts behind the
  deck page, the builder, Build it in steps, describe and the Cards page's breakouts (the evolution
  table's stay in `lib/evolution.ts` `EVO_RULES`). `lib/routes.ts`: the site's URLs (`cardPath`, `cardHitPath`,
  `archetypePath`, `deckPath`, `withQuery`) and `one` for search params. `lib/filters.ts` `FILTER_KEYS`,
  `paramsToFilters` / `filtersToParams`: the filter bar's keys and their checked values (the deck builder's
  fragment reads them so too). `lib/collections.ts`: `groupBy`. `lib/process-singleton.ts`:
  `processSingleton`, state kept once per process on globalThis (pools, caches, timers, once-only hooks).
  `lib/api-response.ts`: `jsonCached` and `unavailable` (logged 503, not cached), the API routes' JSON answers.
- `lib/db.ts`: the read-only `node:sqlite` (`DatabaseSync`) handles, one per format file (`premodern.sqlite`,
  `oldschool.sqlite` in `META_DIR`, synced from Tigris S3 by `lib/meta-sync.ts`; `?` placeholders), the result
  cache (and `dataVersion`, the data load it holds, which the page cache follows), `allIn(format, …)` for a query
  against a given format (sitemap, cross-format redirect) and `availableFormats()` (which format files exist).
  `lib/queries.ts`: the site's queries (SQLite syntax, async wrappers over `lib/db.ts`), re-exported from one module
  per subject in `lib/queries/`: `sql.ts` (the shared building blocks: the field, `fieldWhere`, the summary tables,
  the card key, the price columns), `meta.ts`, `archetype.ts`, `prices.ts`, `cards.ts`, `decks.ts`, `card-filter.ts`;
  page-specific SQL is in `lib/builder-queries.ts` and `lib/oldschool.ts` (on `fieldSql` / `fieldConditions`). Card
  rows are not read page by page: queries add up the summary tables `metasql` builds with each data load
  (`agg_field`, `agg_events`, `agg_lists`, `agg_cards`, `agg_card_lists`, `agg_card_month`; `scraper/metasql.py`
  `summary_sql`) wherever they give the same numbers, and run the same aggregation over the raw tables otherwise.
  Which filters each covers is listed in `lib/queries/sql.ts` (summary tables): `agg_field` and `agg_events` every
  filter; the card summaries the range in whole months, the platform and the Top 8 filter (`cardSummaryWhere`,
  `cardSource`), while an event size, a country, a rule set or a range in exact dates reads the raw tables.
  Queries over decks and their card lists read `agg_decks` (one row per field deck, its event's filter columns
  flattened in, `aggDecksWhere` for every filter) joined with `agg_deck_cards (lid, n, main_qty, side_qty)`
  (`WITHOUT ROWID`, indexed by `(n, lid)` on `card_keys.n`): the card filter and a card's lists join/probe
  `agg_deck_cards` (`cardTermsWhere`, `cardNumbers`), the deck search pages in SQL (`deckSearch`), and text shown on
  screen comes from `decks` / `events` by key (`DECK_TEXT`). The data range, newest events, price dates and countries
  come from `site_meta`, read once per data version and kept in memory (`lib/queries/site-meta.ts`, `lib/db.ts`
  `perDataVersion`). These have no raw fallback in the site; the parity test compares them with the raw SQL they
  replaced (`lib/__tests__/helpers/raw-queries.ts`). For a preset range (and its previous range) with no filter but
  the platform and Top 8, the archetypes' median lists, colours and the cards' archetype counts come from the window
  tables (`win_arch`, `win_cards`, `win_field`: `windowOf`); top-8 conversion and match records from `agg_field`'s
  `conv`, `records`, `wins` and `losses`. `/events` reads `agg_tournaments` (one row per tournament: its decks, lists
  and winner), `/matchups` and the archetype page's matchups `agg_matchups` (per month and filter value; exact dates
  read the matches), the hate panel `agg_hosers`, the typical list (deck pages without a list, the builder,
  `/api/archetype-prices`) `agg_typical` for the default range and the deck pages' months, the archetype page's
  periods under the platform and Top 8 filters `agg_cards`' `platform` and `top8`, Old School's rule-set filter the
  card summaries' `ruleset`, and `/cards`' rare top cards `agg_card_month`'s `league`.
  `lib/__tests__/summary-parity.test.ts` (`SUMMARY_PARITY_DIR`, built by `python3 -m scraper.tests.parity_fixture`)
  checks both paths give the same results. The archetype page reads one row per
  list (`archetypeLists`) and per month and card (`archetypeCardCounts`); its cost drivers, typical list and
  Results card filter are SQL over the range's lists (`archetypeCostCards`, `typicalList`, `listsPlaying`),
  with the arithmetic in the order of the pure functions in `lib/evolution.ts`, which stay the reference.
  The meta pages' signature cards, colours, cost drivers and median list prices come the same way
  (`archetypeExtrasIn`: SQL over the summaries, else `lib/meta-overview.ts` `archetypeExtras` on the card totals).
  `lib/aggregate.ts`: pure computations (shares, card stats, heatmap, new tech; `aidKey`, an archetype id as a map key).
  `lib/evolution.ts`: the archetype page's evolution table, What-changed rules (thresholds per
  granularity in `EVO_RULES`: Premodern months and weeks read each month on its own; Old School
  quarters compare thirds of the lists and years each year, and every move must be beyond chance,
  a two-proportion test, calibrated against the lists with shuffled dates), list diffs,
  cost to build (from a per-card price map in either currency) and typical list. The archetype page loads
  its data in `app/archetypes/[slug]/_lib/load.ts` (the evolution as shown: `lib/evolution-state.ts` `evolutionState`); its sections are in `components/archetype/`
  (header, evolution panel, results, panels). `lib/prices.ts`: `money(x, currency)` formatting and quantiles.
  `lib/currency.ts`: the `Currency` type, the dropdown's entries, `currencyFromAcceptLanguage` and
  `productUrl` (pure; `lib/mode.ts` `currentCurrency` reads the request's `x-currency` header next to
  `currentFormat`). `components/site/CurrencySwitch.tsx`: the Prices dropdown.
  `lib/bans.ts`: ban markers. `lib/rogue.ts`: rogue decks. `lib/periods.ts`: month/week/quarter/year buckets
  and `plotWindow` (the months a time chart shows). `lib/redirect.ts`: relative redirects.
  `lib/site.ts`: `SITE_URL` and the share-image metadata. `components/DeckLink.tsx`: outbound deck links.
  The home page (`app/page.tsx`) takes its answer sentence, movers and sparkline shares from
  `lib/meta-overview.ts` (`heroSentence`, `moverLists`, `monthlyShares`; rules and tests in
  `lib/__tests__/meta-overview.test.ts`), its top-3 podium (tablets and up) from
  `components/home/Podium.tsx`, and the countries in its provenance line from `queries.rangePlaces`
  (always for the selected range and filters).
- `lib/rulesets.ts`: the Old School rule sets, hand-kept with their sources and dates in the header (the TheChaosOrb.com
  chart of Jan 2025, Eternal Central's rules of Sep 2019): Swedish, Atlantic, Eternal Central, Pacific, Boreal and X-points
  (Atlantic plus a 10-point budget). Pure helpers: `cardLimit` (number, "banned" or "unlimited"), `poolStatus` / `inPool`
  (the 93/94 pool from the set codes of a card's printings; Fallen Empires and the 1994 promos per variant), `setsAllowed`,
  `pricePolicy` ("originals" for Swedish, else "reprints"), `policyPrice` / `policyTotal`, `deckIssues` (60 / 15 / limits
  over both boards, banned, pool, X-points over the budget), `issuesLine`, `cardRulings`, `cardHeadline` (a card page's one
  legality line across the rule sets), `priceLabel` / `rulesetPriceLabel` / `ceWords` (the one wording every Old School
  total uses: "cheapest printing incl. CE/IE", "… excl. CE/IE", "93/94 printings (Swedish rules)"; `lib/formats.ts`
  `priceBasis` and `printingNote` build on it); tests in
  `lib/__tests__/rulesets.test.ts`. `lib/queries/rulesets.ts` `rulesetCards(ids)`: one cached query per list for each
  card's set codes and its price in 93/94 printings (+ Summer Magic; the scraper's trend-vs-low rule, on
  `premodern.cm_prices`, which has every printing's guide row) next to `card_prices`' reprint prices with and without CE/IE.
- `lib/page-cache.ts`: rendered pages (see Run); `lib/request-mode.ts`: what `proxy.ts` decides for a
  request (canonical host, format, currency, cookies, canonical Link), shared with the page cache,
  which answers hits before `proxy.ts` runs; `lib/warm.ts`: the warm-up.
- `components/charts/*`: server-rendered SVG charts (`ShareLineSvg` on the archetype page,
  `SmallMultiples` on Over time) and the evolution table (`CardHeatmap`), each with a
  "View as table" fallback; no chart library, colours are the CSS tokens.
  Everything else is server components too.
- `lib/archetype-colors.ts`: pinned colour per archetype (8 validated slots, everyone else grey):
  `archetypeColor(nameOrSlug, dark)`, `archetypeColorVar(nameOrSlug)` (CSS variable, themes itself).
- `components/ui/*`: shared primitives (ChangeChip, the one change mark on the site: a triangle
  only when significant, else a small square; PriceChange, the one price-move mark, neutral; Glyph, the
  symbols the fonts lack; ColorPips, InfoTooltip, ArchetypeSwatch, AutoSubmitForm, TableFilter); each
  documents its API at the top. Page structure: `PageHeader` (kicker, h1, intro), `Breadcrumb`, `Section`
  (the `.panel` section with its aria-labelledby h2, note and controls beside the heading), `RowList`
  (ruled two-sided rows: Rising / Falling, movers, comparisons), `Pager`; controls: `Segmented` (links,
  plain `<a>`, aria-pressed buttons or a tablist, and the budget picker's rich grid); `combobox.ts` (`useCombobox`:
  highlight, ids, aria and arrow keys; `useSearchHits`: the debounced `/api/search`) behind
  `CardCombobox`, the builder's `CardSearch` and the header's `SiteSearch`.
  Mana symbols are one SVG sprite per page (`ManaSprite` in `app/layout.tsx`); `ManaSymbol`
  emits a `<use>` per pip.
- `components/CardLink.tsx`: every link to a card's page (URL, Next link without prefetch, the card-name
  styles, the CardHover preview when given an image). `components/CopyButton.tsx`: `useClipboard`,
  `CopyFeedback` (live region, select-to-copy fallback) and the copy button; `CopySummary` and
  `BuyOnCardmarket` are built on it. `components/deck/`: what the deck page and the builder share (`Group`,
  `Curve`, `DeckExportActions`: Copy list, Download .txt, Buy). `components/build/useChecks.ts`: the
  builder's checks as one object for `Checks`. `lib/storage.ts`: localStorage / sessionStorage that never
  throws (`readText`, `writeText`, `readJSON`, `writeJSON`, `remove`). `lib/price-move.ts`: `priceMove`.
- `components/FilterBar.tsx`: the context bar. `components/site/*`: logo (`Logo.tsx`, same art as
  `app/icon.svg`), header links (tablet and up) and the phone menu (`NavLinks.tsx`), theme toggle,
  footer. Icons: `app/icon.svg`, `app/favicon.ico` (16/32/48), `app/apple-icon.png` (180);
  share images: `app/opengraph-image.tsx` (the meta snapshot) and `app/archetypes/[slug]/opengraph-image.tsx`
  (share, change, key cards), drawn with `lib/og.tsx` on the site's fonts (the `.woff` files in
  `assets/fonts`: Satori reads no woff2) and the light theme's colours as hex; `twitter-image.tsx` re-exports each.
- Design tokens, fonts and shared classes: see **Design system** below.
- Card images are hotlinked from `cards.scryfall.io`, unmodified. The artist (`cards.artist`,
  `card_art.artist`) is credited in the key-card titles and the caption under them, as
  Scryfall asks for art crops; `queries.hasColumn` reads NULL until a data load has the column,
  and the credit then names Scryfall alone.
- The footer (`components/site/SiteFooter.tsx`) shows when the data was loaded
  (`sync_info.synced_at`, `queries.syncedAt`) and the price-guide date, and a banner when the
  load is older than 2 × `REFRESH_EVERY_DAYS`.
- Tests: `lib/__tests__/*.test.ts` cover the modules that run without a server or database, with
  `node:test` and `node --test --experimental-strip-types`; `scripts/test-hooks.mjs` resolves the
  extensionless `./module` imports. Shared test data and fakes (`cardData`, `fakeStorage`) are in
  `lib/__tests__/helpers/`, and cases shared with the scraper's tests in `lib/__tests__/fixtures/`
  (`slug-cases.json`); neither is a `*.test.ts`, so the runner skips them. They are type-checked
  and linted like the rest, never bundled. `.github/workflows/ci.yml` runs `next typegen`, tsc,
  lint, the tests, and `npm run build` on every push.

## Indexes

The site opens the serving SQLite files read-only (`PRAGMA query_only = ON`) and never writes to
them. `metasql` builds slim `WITHOUT ROWID` serving tables (`deck_cards`, `cm_prices(id_product, date)`,
`tcg_prices(scryfall_id, date)`, `printings(scryfall_id)`) filtered to referenced IDs, drops scraper-only
indexes, and adds covering and partial indexes (`events(date)`, `events(same_as)`, `events(replaced_by)`,
`decks(archetype_id)`, `agg_cards(aid, month)`, `agg_card_lists(month)`, `agg_card_month(month)`,
`agg_lists(lid)`, `agg_decks(date, id)`, `agg_deck_cards(n, lid, main_qty, side_qty)` on the `WITHOUT ROWID`
`(lid, n)` primary key, `card_keys(slug)`, …). `metasql` runs `ANALYZE` and `VACUUM` (`journal_mode = DELETE`,
`page_size = 4096`) before swapping each file into place.
Price history queries `cm_prices(id_product, date)` and `tcg_prices(scryfall_id, date)` directly via their
clustered `WITHOUT ROWID` primary keys.

## Design system ("Almanac")

The look is a printed sports almanac: paper and ink, a serif for headings and big figures, a
ledger sans for data, a mono for labels; sections separated by ink rules, not boxes; colour only
where it means something.
New pages and components build on the pieces below rather than on raw Tailwind colours.

**Tokens** (`app/globals.css`, light on `:root`, dark in two identical blocks: system preference
unless `data-theme="light"`, and `data-theme="dark"`; Tailwind names in brackets). No hex values or
Tailwind palette colours (`stone-*`, `white`, …) anywhere else; the only exceptions are
`app/layout.tsx` `themeColor` (the two `--bg` values) and `lib/og.tsx` (Satori has no CSS variables).

| Token | Use |
|---|---|
| `--bg` (`bg-bg`) | paper: the page, and the background of sticky table cells |
| `--surface` (`bg-surface`) | inputs, selects, menus, popovers (`--surface-2` is an alias) |
| `--sunken` (`bg-sunken`) | bar tracks, hover, the selected-range band in charts |
| `--ink`, `--ink-2`, `--muted` | text: primary, secondary, labels and provenance (all ≥ 5.1:1) |
| `--faint` | decorative only (chart baselines), never text |
| `--line` (`border-line`) | hairlines between rows and sub-blocks |
| `--control` (`border-control`; `--line-strong` is an alias) | borders of inputs and buttons (3:1) |
| `--rule` (`border-rule`) | the 2 px rule above every section |
| `--accent` (`bg-accent`, `decoration-accent`) | felt green: **only** the logo art and the active-nav marker |
| `--up` / `--down` (+ `-bg`) | share significance only (never prices, never decoration) |
| `--ban`, `--band` | ban markers; 80%-of-lists range bands |
| `--arch-0..8` | pinned archetype colours (`lib/archetype-colors.ts`); swatches and chart *areas*, never text or strokes. Old School (`html[data-format="oldschool"]`) greys them all. |
| `--h0..h6`, `--h-ink-lo/hi` | evolution-table ramp (ink density, ~10 L* per step); text `h-ink-lo` on h0–h3, `h-ink-hi` from h4; `.heat-0` gives h0 an edge |
| `--mana-*`, `--pip-*`, `--logo-*` | mana symbols and the logo art, the same in both themes |

**Type.** `app/fonts.ts` self-hosts three families with `next/font/local` (Fontsource woff2 in
`app/fonts`, OFL texts beside them): Newsreader 600 (`font-serif`; `h1`–`h3` get it by default),
IBM Plex Sans 400/600 (`font-sans`, the body: 15 px / 1.55) and IBM Plex Mono 500 (`font-mono`).
Each family is a latin file (preloaded) plus a latin-ext file under the same family name,
split by `unicode-range`, so names such as "Jiří Hradecký" stay in Plex. The fallbacks
(`Plex Sans Fallback`, … in `globals.css`) are size-adjusted local fonts, so the swap does not move
the layout. Smallest text is 12 px. Type scale (`globals.css` `@theme`, font size only): `text-label` 12,
`text-small` 13, `text-ui` 14, `text-body` 15, `text-lead` 17, `text-subhead` 20, `text-heading` 24 /
`text-heading-lg` 27, `text-title` 32 / `text-title-lg` 40 px; prefer them to `text-[Npx]` and whole pixels
(names steer clear of the `h0`–`h6` heat colours). Figures are tabular (`.num`). The fonts have no arrows, `≥`,
`≈`, `⊘`, `ⓘ` or `▲▼■`: use `components/ui/Glyph.tsx` (`<Arrow />`, `<Arrow dir="out" />` for external
links, `<Caret />`, `<Approx />`, `<BanMark />`, `<InfoMark />`, `withArrows(text)`) and `ChangeChip`;
write "40+" or "at least" instead of `≥`.

**Classes** (`globals.css`):
- `.panel`: a section. A 2 px ink rule above, no background, no side padding (forced). `.panel-thin`
  for a 1 px hairline sub-block. Do not add boxes, shadows or large radii (`rounded-lg` is 4 px).
- `.micro` (mono 12 px uppercase, muted) for column heads and small labels; `.kicker` (12.5 px) over
  headings; `.meta` (mono 12.5 px, sentence case) for provenance lines and dates.
- `a.link`: ink, underlined (45% underline, full on hover). Inside `td`/`th` the underline only shows
  on hover (the cell is the link).
- `.btn` (outline, 44 px), `.btn btn-sm` (40 px, 14 px: in a row of actions), `.btn btn-primary` (ink
  fill, paper text: primary actions are never green), `.select` (native select with a token caret).
- `--header-h`: the sticky header's height (61 px), for bars that stick under it (`top-(--header-h)`).
- `.chg .chg-up|down|flat` (+ `.chg-unit`): the change mark; render it with `<ChangeChip>`, and
  `<ChangeKey />` for the legend. Significant moves are coloured and semibold with a CSS triangle;
  the rest are muted with a square; the visually hidden text says "beyond/within normal variation" once.
- `.chart-axis` (mono 12 px, muted) for SVG axis text. Charts draw lines in `--ink-2` and tint the area
  with the archetype colour (`ShareLineSvg`, `SmallMultiples`). A chart that scales with its column
  puts its axis text in HTML beside the plot (`SmallMultiples`) so it never renders under 12 px.
- `.data-table`: 15 px tabular rows over hairlines, mono column heads over a 1 px ink rule, no
  header band (cells set their own padding). Wide tables scroll inside a focusable
  `role="region"` wrapper, never the page.
- `.ledger` (figures in ruled cells, 2 × 2 on phones, one row from 768 px; `--ledger-cols`), `.arch-top`
  (archetype page: hero beside the key cards from 1024 px, stacked on phones), `.arch-fold` (native `<details>`
  disclosure bars with a rotating left chevron for folded secondary archetype sections), `.arch-name` (the
  kicker over the name, the signature art crop beside the name: 56 × 40 on phones, 116 × 84 from 768 px),
  `.strip*` (range strips, rendered by `components/ui/RangeStrip.tsx`), `.pchg` (price moves, rendered
  by `<PriceChange>`: neutral ink with a triangle, 600 from 10% (Budget: 3%); never green or red), `.measure` (about 68 characters,
  reading pages).

**Components.** Header (`app/layout.tsx`, `components/site/*`): serif wordmark next to the logo;
five section links with the accent marker (≥ 1280 px), otherwise a "Menu" button (icon only under 400 px) listing Start here
and the same five; a section's other pages are tabs at the top of each of them (`components/site/SectionTabs.tsx`:
Overview · Over time · Matchups · Regions · Ban watch, Archetypes · Rogue, Budget · Deck
builder), and the footer lists every page, Deck search, My decks and Start here included (`components/site/nav.ts`
`NAV_GROUPS`); the search button in the top row at every
width; format switch and Prices select in the header (≥ 1024 px) or in a row under it; theme toggle. ⓘ buttons
(`components/ui/InfoTooltip.tsx`) are disclosures that stay open while focus is inside (so a link in one is reachable by
Tab), with a 44 px hit area. Controls are segmented
links (`components/ui/Segmented.tsx`: ink fill for the active one). The filter bar
(`components/FilterBar.tsx`) is an unboxed toolbar over a hairline: mono labels, ⓘ help, two fixed
rows on tablets and up that never wrap (so the font swap cannot re-flow them), on phones one quiet line of
square tags that opens the controls, the provenance line in mono. Footer: 2 px rule, brand and data date, sections, data pages, sources,
then the data note and the Fan Content notice. Page heads: a `.kicker` (section · format), a serif h1
(32 px, 40 px from 768), a lead in `ink-2` (`PageHeader`); sections are `.panel` with a 24/27 px serif h2 (`Section`).
Phone-only disclosures are client components that render folded on the server, so nothing moves on
hydration: `components/ui/PhoneFold.tsx` (content behind a button below 768 px, always shown above;
the archetype page's Results filters) and `components/ui/PhoneShowAll.tsx` (first 3 items of a list
plus "Show all N" below 768 px; Budget).

**Checks.** Every page at 320 px has no horizontal scroll (Menu and format switch visible), and
`scripts/smoke.cjs` measures the layout shift with web fonts held back 1.5 s (≤ 0.1 on `/`, an
archetype page and `/budget` at 1280 px; `SMOKE_CLS_WIDTHS=1024,1280,1440` for more widths).
It also holds the home page to its layout budget (`HOME_BUDGET`): 6+ ranked archetypes in the first
390×844 screen and at most 4 screens in all; ranks 1–8 above the fold at 1280×900.

