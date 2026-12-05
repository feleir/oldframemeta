# Old Frame Meta (Premodern and Old School)

A metagame site for Magic: The Gathering's Premodern and Old School formats. See
[`docs/DATASET.md`](docs/DATASET.md) for the downloadable public dataset and full schema,
[`docs/SOURCES.md`](docs/SOURCES.md) for what each data source provides and allows, and
[`docs/README.md`](docs/README.md) for the documentation index.

## Scraper prototype

Python 3.11+.

```bash
pip install -r requirements.txt
python -m scraper cards            # Scryfall cards + today's Cardmarket price guide
python -m scraper prices           # today's Cardmarket price guide only (the daily snapshot)
python -m scraper decks 2026-10    # deck details from tcdecks (search) and MTGTop8
python -m scraper lists 2026-10    # MTGTop8 card lists (.dec export), ~2.5 s per deck
python -m scraper mtgo 2026-11     # mtgo.com Premodern Challenges: every player's list and match record
TOPDECK_API_KEY=… python -m scraper topdeck 2026-11   # TopDeck.gg paper events: standings, records, lists, round pairings
python -m scraper tclists [2026-09] --budget-minutes 60   # Premodern lists MTGTop8 lacks, from tcdecks deck pages
python -m scraper report 2026-10   # match sources, card names and archetypes; write docs/reports/
python -m scraper month 2026-10 2026-09 --budget-minutes 60   # all of the above, resumable
python -m scraper metasql [--out DIR] [--upload]              # build serving SQLite DBs (+ optional Tigris S3 upload)
python -m scraper check 2026-10    # exit 1 on an empty or thin month (< 30% of usual) or a stale newest event
python -m scraper banlist           # official ban list (premodernmagic.com) -> ban_list, cards.premodern; never fails the refresh
python -m unittest discover scraper/tests   # parser, classifier, and metasql SQLite tests (no Postgres needed)
```

Parsers log the rows they read from every page (`tcdecks paper page 1/37: 30 deck(s)`), skip a
row or page they cannot read (logged with its URL) and fail the run only when more than 10% or
20 of them fail (`scraper/util.py`, `Failures`), so one odd page doesn't block a month and a
site redesign shows up as empty pages and a failed `check`.

Storage, all under `data/` (git-ignored; `PREMODERN_DATA` moves it):

- `data/raw/`: every fetched page, as-is, with `index.jsonl` mapping URLs to files.
  Re-running a command reads from this cache. `--refresh` re-fetches.
- `data/bulk/`: Scryfall bulk files.
- `data/premodern.sqlite`: parsed data (`cards`, `printings`, `cm_prices`, `card_prices`,
  `events`, `decks`, `deck_cards`, `deck_links`, `archetypes`, `bans`). The schema is in
  `scraper/db.py`; columns added later (`MIGRATIONS`) are applied whenever a command opens the
  file, `metasql` included. `cards.artist` (the original printing's artist, from Scryfall) is
  shown next to card art on the site.
- `data/meta/`: read-only serving SQLite databases (`premodern.sqlite`, `oldschool.sqlite`)
  built by `python -m scraper metasql`.

**Linking the two sources** (`scraper/link.py`, run by `report`/`month` per month). Most
tournaments are on both tcdecks and MTGTop8; the site counts the tcdecks deck and uses the linked
MTGTop8 deck's card list. Events are matched first: dates at most a day apart, compatible platforms
(MTGO only with MTGO, an MTGO League never with a Challenge), then the strongest player overlap,
one-to-one, kept when at least half of the smaller event's players are in common or the pair is a
clear best match. The MTGTop8 event's `events.same_as` is its tcdecks pair (and gives it
`players` and, for paper, `platform`). Decks are then linked only inside a pair: same name (case,
accents, separators, word order: "Loffredo Stefano" = "Stefano Loffredo"), then close spellings
(similarity >= 0.85, each word close to a word of the other name; "Travis Limber" / "Limbert",
"Pavel B?ínek" / "Břínek"), preferring an overlapping placing. `deck_links.method` says which
(`event+player`, `event+player-order`, `event+fuzzy`, `+rank` when the placings overlap). A month's
run reads events three days either side, so twins on either side of a month boundary link.

Card images and prices:

- A card's **original printing** is its first printing in a regular set (core, expansion or
  starter; no promos, digital-only or oversized cards). Card images show that printing.
- `card_prices` holds two prices per card and currency: the original printing's and the
  **cheapest** tournament-legal paper printing's. In EUR (`original_price`, `cheapest_price`,
  `original_cm_id`, `cheapest_cm_id`, `date`) from the latest Cardmarket price guide
  (Cardmarket trend, else the lowest listing; the cheapest printing is chosen among printings
  with a trend); in USD (`original_usd`, `cheapest_usd`, `original_tcg_id`,
  `cheapest_usd_tcg_id`, `usd_date`) from the TCGplayer market prices Scryfall publishes in its
  bulk file (`printings.usd`, `printings.tcgplayer_id`). Product links are
  `https://www.cardmarket.com/en/Magic/Products?idProduct=<id>` and
  `https://www.tcgplayer.com/product/<id>`. `tcg_prices(date, scryfall_id, usd)` keeps one USD
  snapshot per weekly cards run (Scryfall gives no 30-day average, so the site's USD "prices to
  watch" compare snapshots a month apart); `cm_prices` keeps the Cardmarket guide's snapshots.

The scraper waits 2.5 s between requests to the same host, sends an honest User-Agent,
and doesn't fetch mtgdecks (Cloudflare). Old School deck lists come from tcdecks' deck pages, whose
JavaScript check only sets a cookie the scraper sends (`python -m scraper oslists`; owner decision,
31 Oct 2026, see `docs/SOURCES.md`).

**MTGO Challenges and win rates** (`scraper/mtgo.py`, `docs/SOURCES.md`). mtgo.com publishes every
Premodern Challenge with every player's 75 and match record (byes left out, playoff included). `mtgo`
(and `month`) stores them as events `source = 'mtgo'` with `decks.wins` / `decks.losses`; the
report step pairs them with the tcdecks and MTGTop8 copies of the same Challenge (same day, mostly the
same MTGO names), which get `events.replaced_by` and leave the field, so each Challenge counts once,
complete (`mtgo_links` holds the deck pairs). A paired deck takes its tcdecks archetype, the rest are
classified by their cards (`cardclass.apply_mtgo`). Events where some records are missing (a Challenge
32 over 32 players publishes the top 32) have `events.all_records = 0` and stay out of the win rates.
The site shows win rates with a Wilson 95% interval on Archetypes, archetype and card pages
(`web/lib/winrate.ts`, `web/lib/queries/winrate.ts`, Methodology "Win rates").

**TopDeck.gg: paper events, win rates and matchups** (`scraper/topdeck.py`, `docs/SOURCES.md`). TopDeck.gg
runs tournaments for many organisers and publishes them through its API: every player's standing, record
(wins, losses, draws) and, for most players, list, plus every round's pairings. `topdeck` (and `month`, so
the refresh) reads one month per request with the key in `TOPDECK_API_KEY` (a Fly secret on the refresh
app; without it the command logs a skip and exits 0, and `check` leaves the source alone). Player ids are
replaced by a hash salted with the tournament before anything is cached or stored, so no player is followed
across events (TopDeck's Developer Terms). Stored as events `source = 'topdeck'` (paper unless online, the
country from the event's location), decks with `wins` / `losses` / `draws`, and the append-only `matches`
table (event, round, the two decks, the winner or NULL for a draw, `top_cut`). The report step finds the
tcdecks / MTGTop8 copies of the same event (a day apart at most, same platform, about the same size, half
the players in common), which get `events.replaced_by` like mtgo.com's; a paired deck takes its tcdecks
archetype (`topdeck_links`, `cardclass.apply_topdeck`), the rest go by their cards, TopDeck's own label only
a hint. Events with every record and lists for 80%+ of the players have `all_records = 1` and join the win
rates (draws left out). The site's `/matchups` shows the top 10 archetypes against each other, and archetype
pages their best and worst matchups (`web/lib/matchups.ts`, `web/lib/queries/matchups.ts`), with the credit
TopDeck asks for ("Data provided by TopDeck.gg") wherever its data shows.

## Website

`web/` is the site (Next.js, Tailwind, server-rendered SVG charts). It reads local read-only
**SQLite** databases (`premodern.sqlite` and `oldschool.sqlite` in `META_DIR`, default `/data/meta`
on Fly or `../data/meta` locally) via Node's built-in `node:sqlite`. `python -m scraper metasql`
builds both files from the scraper's SQLite working store, including the precomputed summary,
window, and page-view tables (`agg_*`, `win_*`, `agg_deck_cards`, `card_keys`, `site_meta`) that
the site reads instead of scanning raw card rows per request, and uploads them to Tigris S3
(`--upload` / `META_UPLOAD=1`) where the site pulls updates atomically (`web/lib/meta-sync.ts`).
A format switch (Premodern | Old School) shows the same sections for both: Meta, Archetypes, Rogue,
Over time, plus Budget (Premodern) or X-points (Old School), and per-country metas. There are no
user accounts: `/build` saved decks and owned cards live in browser `localStorage`. See
[`web/README.md`](web/README.md).

```bash
python -m scraper metasql                    # writes data/meta/premodern.sqlite (+ oldschool.sqlite)
cd web && npm install && npm run build
META_DIR=../data/meta npm start              # http://localhost:3000
```

## Local data & fixtures

Binary database snapshots (`snapshots/*.sqlite.gz`, `snapshots/*.sql.gz`) are no longer committed in git
for privacy and repository size. For local development and testing, you have two options:

1. **Quick local serving fixture** (zero network; install `requirements.txt` first):

```bash
python3 -m scraper.tests.parity_fixture /tmp/parity-meta
cd web && META_DIR=/tmp/parity-meta npm run dev   # http://localhost:3000
```

2. **Sanitized public dataset (for data analysis & research):** download the latest anonymized
   SQLite / CSV archives from [GitHub Releases (`data-latest`)](https://github.com/feleir/oldframemeta/releases/tag/data-latest)
   or build them locally from a working store via `python -m scraper public-export`. See
   [`docs/DATASET.md`](docs/DATASET.md) for the complete schema, `in_field`/`lid` join rules, and
   SQLite / DuckDB / pandas examples. *(The Next.js app in `web/` reads the full serving schema built
   by `python -m scraper metasql`, so use `parity_fixture` above when running `web/` locally without
   a full scrape.)*

To rebuild serving databases from a working store (`data/premodern.sqlite`):

```bash
python -m scraper summary          # docs/reports/summary.md
python -m scraper metasql          # build data/meta/premodern.sqlite (+ oldschool.sqlite) for the site
```

`metasql` first applies the schema and migrations to the working store (so older backups that predate columns
the site reads, such as `archetypes.summary` and `events.country`, restore cleanly). In production, refresh
disaster recovery restores from `/data/backups` on the refresh volume or from a Fly volume snapshot (see
**Backups and restore** below).

`os_events.ruleset` is the B&R list an Old School event is played under (Old School 93/94 has
several: https://mtg.wiki/page/Old_School), with the site's rule set keys (`web/lib/rulesets.ts`):
`xpoint` (Atlantic list plus points), `ec` (Eternal Central), `swedish`, `atlantic`, `pacific`,
`boreal` (4-Strip), or NULL when unsure. `scraper oldschool` sets it from the event name with
`oldschool.ruleset_of`, stricter than `variant`: only a name that names the list (then the
country: Swedish events play the Swedish list), and NULL for local rule sets (LCOS, Molins, Madrid,
Paladin rules), modified lists ("EC with only 1 Workshop", "+ Fallen"), 7-Points Singleton or two
lists in one name. `variant` keeps its `other` default; `metasql` copies `variant` into
`oldschool.sqlite`'s `events.ruleset`.

Without the Old School tables `metasql` still builds `premodern.sqlite`; `oldschool.sqlite` is only
written when `os_events` exists and has rows (otherwise any stale `oldschool.sqlite` is removed).
`cards` holds the cards of both formats (`python -m scraper cards`: `cards.premodern`,
`cards.oldschool`, and Scryfall's per-printing `printings.oldschool`), with two price tables:
`card_prices` (any printing) and `os_card_prices` (old-frame printings only). Old School deck lists
(`os_deck_cards`, fetch status ok or mismatch) go into `oldschool.sqlite`'s `deck_cards` with
`decks.has_list = 1`; card names resolve through `card_names`, folded like `util.norm_card`;
`oldschool.sqlite`'s `cards` holds the Old School cards plus any other card the lists play, and
`card_prices` is `os_card_prices`. `metasql` prints the names it could not resolve; after a restore
from an older backup, run `scraper cards` before it.

## Deployment (Fly.io)

Everything runs on Fly.io in `cdg` (Paris) with Tigris S3 for serving SQLite distribution.

| App | What |
|---|---|
| `oldframemeta` | The website, https://oldframemeta.com (also `www.oldframemeta.com` and https://oldframemeta.fly.dev, both redirecting there; `web/fly.toml`, `web/Dockerfile`). Always on (`shared-cpu-4x`, 1 GB RAM). Its `/data` volume (`page_cache`, 2 GB; `META_VOLUME_MB = "2048"`) holds both `/data/meta` (read-only serving SQLite databases synced from Tigris S3 by `web/lib/meta-sync.ts`) and `/data/page-cache` (the disk page cache). |
| `premodern-meta-refresh` | The refresh job (`Dockerfile.refresh`, `scripts/refresh.sh`): a scheduled machine (`shared-cpu-2x`, 1 GB) with the SQLite working store and page cache on the `refresh_data` volume (2 GB). Runs `python -m scraper metasql --out /data/meta --upload` to build serving SQLite databases and upload them + `latest.json` to Tigris S3. |

There is no Postgres database and no user accounts: `/build` saved decks and owned cards live
purely in browser `localStorage`.

The app names live in `web/fly.toml`, `fly.refresh.toml` and the `scripts/` defaults (`SITE_APP`,
`REFRESH_APP` override them). Fly cannot rename an app: to change a name, create the new app and retire
the old one.

**Secrets** (set with `fly secrets set … -a <app>`):

- **Tigris S3** (on both `oldframemeta` and `premodern-meta-refresh`): `BUCKET_NAME`,
  `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.
- **Site (`oldframemeta`)**: `ORIGIN_SECRET`, `SUGGESTIONS_WEBHOOK_URL`, `RESEND_API_KEY` and
  `CONTACT_EMAIL` (the `/about` suggestions channel: a webhook, an email through resend.com, or
  both; Fly itself offers no email), `HEALTHCHECK_URL`. `SITE_URL` is set in `web/fly.toml`.
- **Refresh (`premodern-meta-refresh`)**: `TOPDECK_API_KEY`, `HEARTBEAT_URL`, and optional public-dataset
  publishing (`PUBLIC_BUCKET_NAME` for public Tigris S3 and/or `PUBLIC_GITHUB_REPO` + `GITHUB_TOKEN` for
  rolling GitHub Releases; `PUBLIC_INCLUDE_TOPDECK=1` opts in to raw TopDeck.gg rows).

**Cloudflare** sits in front of `oldframemeta.com` (zone settings live in the Cloudflare dashboard, not in
this repository) with Bot Fight Mode, WAF rules, and origin lock (`ORIGIN_SECRET` / `ORIGIN_LOCK`).
Application-level filtered-URL limits live in `web/lib/share-links.ts` and `web/lib/page-cache-rules.ts`.

**Old School lists.** Each decks run fetches Old School decks that do not yet have a stored list
(`python -m scraper oslists`, budget `OSLISTS_BUDGET_MINUTES`, default 30); previously fetched lists persist
on the refresh volume and are backed up to `/data/backups`.

**Monitoring.** The site runs always on (one machine, `min_machines_running = 1`). Two free
healthchecks.io checks email the owner: `HEALTHCHECK_URL` on the site app (period 5 minutes; the
server pings it after a self-check of the local SQLite meta databases, data age, the newest event per
source (the daily price load keeps the data age fresh while deck scraping may be stuck), memory and
meta volume usage (`META_VOLUME_MB`), what visitors got over the last 5 minutes and one timed query,
or pings `/fail` with the reason) and `HEARTBEAT_URL` on the refresh app (period 7 days; a finished
run pings it, an unfinished or failed run or a refresh volume above 80% pings `/fail`). `/api/health`
shows the same self-check as JSON.

The self-check also fails when visitors are getting errors or slow pages (`web/lib/page-health.ts`,
rules in `web/lib/health-rules.ts` `pageReasons`):

- **Errors.** The page-view log (`web/lib/pageviews.ts`) counts each page answer of the last 5 minutes in memory, by
  status class only (2xx/3xx, 4xx, 5xx, 503 "Busy", and abandoned: the connection closed before the answer was
  sent, because the visitor or a proxy gave up), people and bots apart. Not counted: assets, the API, prefetches,
  and the site's own warm-up and re-render requests (an `x-page-cache: revalidate` answer, or any request from
  127.0.0.1). It fails when at least `HEALTH_MIN_VIEWS` (default 20) people's page views were answered and more than
  `HEALTH_MAX_ERROR_SHARE` (default 0.1) of them were 5xx (503 included) or abandoned. Bots are counted, not judged.
- **Slow renders.** It fails when the median of people's uncached renders (cache misses that gave a
  2xx/3xx page, plus abandoned ones with the time waited; not hits, stale copies or errors) is above
  `HEALTH_MAX_RENDER_MS` (default 4000), once there are at least `HEALTH_MIN_RENDERS` (default 5).
- **A timed query.** Once a minute, in the background, the server times the Premodern home page's totals for the
  default range: one statement that works out the range and reads `agg_events`, uncached. It fails above
  `HEALTH_MAX_QUERY_MS` (default 3000) or when it errors.

The self-check never waits on the timed query: it reads the last result, or `slow` while a run is over the limit.
Its other database reads have a time budget (the ping 3 s, past which the database counts as unreachable; the cached
facts 2 s, past which they are unknown), so `/api/health` answers within about 3 s, inside Fly's 5 s check.
`/api/health` shows only `pages` (`verdict`: `ok`, `too few views` or `unhealthy`; `error_share`) and
`timed_query` (`status`). The counts per class, people and bots, the render median and the query's time are in the
heartbeat's ping body (healthchecks.io keeps it) and in a `health:` log line every 5 minutes. Neither ever has a
path, address or user agent. These reasons are soft: the answer stays 200, so Fly does not route away from the only
machine, and the alert comes from healthchecks.io. With `PAGEVIEW_LOG=0` nothing is counted and `pages` is null.
Known gap: on a quiet night (fewer than 20 views in 5 minutes) only the render median and the timed query can fail
it.

**Serving SQLite builds (`scraper/metasql.py`) and Tigris S3 sync.** Each refresh builds standalone,
read-only SQLite databases (`premodern.sqlite`, plus `oldschool.sqlite` when Old School tables are
present) into hidden temp files, runs `ANALYZE`, `VACUUM` (`journal_mode = DELETE`, `page_size = 4096`)
and `PRAGMA quick_check`, and swaps them into place with `os.replace()`. Each file contains the
11 `SITE_TABLES`, precomputed `decks.in_field`/`link_id`/`lid`/`unmatched_cards`, and all summary /
page-view / window / typical-list tables (`agg_field`, `agg_events`, `agg_lists`, `agg_cards`,
`agg_card_lists`, `agg_card_month`, `card_keys`, `agg_decks`, `agg_deck_cards`, `site_meta`,
`win_ranges`, `win_field`, `win_cards`, `win_arch`, `agg_hosers`, `agg_matchups`, `agg_tournaments`,
`typical_ranges`, `agg_typical`, plus Old School's `xp_*` and `card_rules`). With `--upload` (or
`META_UPLOAD=1`, set when `BUCKET_NAME` / `META_BUCKET` is present), `metasql` gzips each file,
uploads `builds/<version>/<fmt>.sqlite.gz`, writes `latest.json` (version, `synced_at`, SHA-256 and
byte sizes) last, and prunes older builds. The site (`web/lib/meta-sync.ts`) polls `latest.json`,
downloads new files to temp paths, verifies SHA-256 and `PRAGMA quick_check`, and atomically swaps
`oldschool.sqlite` first and `premodern.sqlite` last (as the commit marker), reopening read-only
SQLite handles and invalidating its in-memory caches cleanly.

**Deploy the site:** `scripts/fly-site-deploy.sh` (`REMOTE=1` to build on Fly; `FORCE=1` to skip the
refresh-running check) deploys the site and verifies `/`, `/archetypes` and `/events` through
Cloudflare. Stage secret changes (`--stage`) so they go out with one deploy. Kept pages live on the
`/data` volume (`PAGE_CACHE_DIR=/data/page-cache`, `web/fly.toml`) alongside `/data/meta` and
survive a plain restart; a new deploy starts with a cold page cache (previous build's pages are
deleted at start). After a restart, `fly logs -a oldframemeta` shows
`page cache: N pages read from /data/page-cache …`.

When a change alters the serving SQLite schema (`scraper/metasql.py`), deploy the site first (with a
temporary fallback if needed) or deploy the refresh image (`scripts/fly-refresh-deploy.sh`) and run
`scripts/fly-refresh-now.sh prices` if the current site ignores the new tables/columns.

The volume, once (then deploy; Fly replaces the machine to attach it, so that deploy starts cold):

```bash
fly volumes create page_cache -a oldframemeta --region cdg --size 2 --yes
```

```bash
scripts/fly-site-deploy.sh                       # checks refresh status, deploys, verifies public pages
cd web && fly deploy --remote-only               # build on Fly
# or, where Fly's builders aren't reachable:
IMG=$(../scripts/fly-build.sh web) && fly deploy --image "$IMG"
# Docker Hub rate limit (429)? DOCKER_MIRROR=mirror.gcr.io ../scripts/fly-build.sh web
```

**Deploy the refresh job:** `scripts/fly-refresh-deploy.sh` (`REMOTE=1` to build on Fly).

**Refresh schedule.** The refresh machine starts once a day and `scripts/refresh.sh` decides
what is due: the deck refresh (Cardmarket prices, Scryfall cards, then the current and
previous month's decks and card lists, the report, `metasql`) every `REFRESH_EVERY_DAYS` days,
and a price snapshot (`python -m scraper prices`: today's Cardmarket guide only, then `metasql`)
every `PRICES_EVERY_DAYS` days. Defaults: decks **weekly (7)**, prices **daily (1)**; on Fly decks run
**every 3 days** (since 20 Nov 2026: tcdecks posts results through the week, often days after the event); the daily
guide feeds the card pages' price charts. `cm_prices` keeps every snapshot of the last 45 days
and one a week before that (`cards.prune_cm_prices`). USD prices come with the weekly deck run
(Scryfall's bulk file). Change them with:

```bash
scripts/fly-refresh-schedule.sh --decks-days 7 --prices-days 1   # the defaults
scripts/fly-refresh-schedule.sh --prices-days 7                  # weekly price snapshots only
scripts/fly-refresh-schedule.sh --months "2026-10 2026-09"       # fixed months (default: current + previous)
scripts/fly-refresh-schedule.sh --budget 180                     # minutes for card-list downloads
scripts/fly-refresh-schedule.sh --show
```

A run that fails or stops at its time budget doesn't count as done, so the next daily start
retries or continues it. After the deck refresh, `python -m scraper check` fails the run when a
source has 0 decks in a month after more than 100 the month before, under 30% of its usual count
(a month still filling up is held to its elapsed share), or a newest event older than 21 days
(Old School 60): the parsers return nothing, not an error, when a site changes its markup. Every
`LOOKBACK_EVERY_DAYS` (28) days a deck run also re-reads the four months before the current and
previous one, bypassing the page cache, for results uploaded late.

**Heartbeat.** When `HEARTBEAT_URL` is set, a run with something to do pings `<url>/start`, then the
bare URL when it finished (the body lists its non-fatal warnings: ban list, Old School TopDeck.gg,
time budgets, `WARNING` lines) or `<url>/fail` with the reasons; a run that stops early (`exit 1`, a
signal) pings `<url>/fail` with its last 50 log lines. The pings use Python's urllib (no curl in the
image). Each such run's log is also kept on the volume as `logs/run-<date>.log` (last 10). Create a
"dead man's switch" check on a free uptime monitor (Healthchecks.io, Better Stack, Cronitor…)
that expects a ping every `REFRESH_EVERY_DAYS` days plus a day or two of grace, and store its
URL as a secret:

```bash
fly secrets set HEARTBEAT_URL=https://hc-ping.com/<uuid> -a premodern-meta-refresh
```

A run that never pings (a machine that does not start) makes the monitor alert you too. The site's footer shows the
load date too and a "data last loaded N days ago" banner once it is older than
2 × `REFRESH_EVERY_DAYS` (set the same variable on the site app if you change the cadence).

**Run a refresh now:** `scripts/fly-refresh-now.sh` (decks + prices) or
`scripts/fly-refresh-now.sh prices`; follow it with `fly logs -a premodern-meta-refresh`.

**Backups and restore.** The refresh job's SQLite working store is the source of everything, so it
is what gets backed up: after every run the job writes a gzipped copy to `/data/backups` on the
refresh volume (last `BACKUPS_KEEP` kept, default 2), and Fly snapshots volumes daily
(`fly volumes snapshots list <volume id>`). To republish from any backup, gunzip it and run
`python -m scraper metasql --upload` (or just trigger the refresh job). To restore the refresh
volume, create a volume from a snapshot (`fly volumes create refresh_data --snapshot-id …`).

## Prices in USD

Built on 30 Oct 2026: see `docs/USD_PRICES.md` (the USD columns of `card_prices` and `tcg_prices` are above).

## Archetypes

`taxonomy/archetypes.csv` is the shared archetype list (name, type) and
`taxonomy/aliases.csv` maps each source's labels onto it. Matching ignores case, accents,
spaces and punctuation. A deck found on both sites takes the tcdecks archetype; MTGTop8's
finer label is kept as `decks.variant`.

The `summary` column of `archetypes.csv` is the one-line description shown at the top of an
archetype's page (empty = the site writes a sentence from the colours, type and key cards; it
writes none for Rogue, Unclassified or archetypes with under 10 card lists). Write one for any
archetype that matters: one sentence, 12–25 words, in player language, naming the game plan and
the two or three cards that define it, based on what its lists actually play (no numbers), and
quote it when it contains a comma. The next `python -m scraper report`/`month` run loads it
(`classify.load_taxonomy`) and `metasql` publishes it.

MTGTop8-only decks whose label is ambiguous (it maps to several archetypes on matched decks)
or unknown are classified by their card list instead (`scraper/cardclass.py`, nearest
neighbours trained on decks found on both sites). On matched decks this gets the tcdecks
archetype right 94% of the time, against 84% for labels alone; `python -m scraper evaluate`
writes the details to `docs/reports/classifier.md`. `decks.archetype_method` records which
rule decided each deck. tcdecks decks labelled Rogue, Tribal or "… - Other" with a card list move
to the archetype their nearest lists clearly play (vote ≥ 0.7, similarity ≥ 0.6;
`cardclass.reclassify_catch_all`, method `cards`). Anything still unclassified is listed in each data-check report
under "review queue": add it to `archetypes.csv`/`aliases.csv` and re-run the report.

## License & Fan Content Policy

- **Code:** Licensed under the MIT License — see [`LICENSE`](LICENSE).
- **Data & taxonomy:** Hand-curated archetype taxonomy files under `taxonomy/` are licensed under
  CC BY-NC-SA 4.0, and third-party tournament, card, and pricing datasets remain subject to their
  respective sources' terms — see [`DATA_LICENSE.md`](DATA_LICENSE.md).

Unofficial Fan Content permitted under the
[Fan Content Policy](https://company.wizards.com/en/legal/fancontentpolicy). Not approved/endorsed by
Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
