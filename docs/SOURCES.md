# Data sources

Reference for what each external data source provides and allows, and how the scraper reads it.

## Scryfall: confirmed, ready to use

| Item | Finding |
|---|---|
| Premodern legality | `premodern` is a supported format key (`f:premodern` in search, `legalities.premodern` on card objects). |
| Bulk files | Daily exports are now **gzipped JSONL** (`*.jsonl.gz`, plain gzip, not tar) on `data.scryfall.io`. Oracle Cards is ~24 MB, Default Cards ~76.5 MB. They are rebuilt daily, around 09:00 UTC. |
| Prices | `prices` holds `usd`, `usd_foil`, `usd_etched`, `eur`, `eur_foil`, `eur_etched`, `tix` (as strings, nullable). Scryfall says bulk prices are "dangerously stale after 24 hours" and fit trends or estimates only, which is all we need. |
| Cardmarket | `cardmarket_id` = Cardmarket `idProduct`; `purchase_uris` holds marketplace links (omitted if the card can't be bought). |
| Images | `image_uris`: `small` 146×204, `normal` 488×680, `large` 672×936, `png` 744×1040, plus `border_crop` and `art_crop`. Hosted on `cards.scryfall.io`. Double-faced cards have them under `card_faces[]`. |
| Rate limits | `api.scryfall.com`: 10 req/s in general, 2 req/s for `/cards/search`, `/named`, `/random` and `/collection`. A 429 response blocks access for 30 s. **`*.scryfall.io` (bulk files, images) has no rate limit.** |
| Required headers | Every API request needs an accurate `User-Agent` (e.g. `PremodernMeta/0.1`) and an `Accept` header. |
| Usage rules | No paywall on Scryfall data, no simple repackaging or proxying (the site must add value), don't imply Scryfall endorsement. Images must not be cropped or covered over the artist/copyright line, distorted, color-shifted or watermarked. If `art_crop` is used, show the artist name and copyright nearby. |

**Decision:** use Oracle Cards plus Default Cards bulk files daily, with no per-card API
calls during ingestion. Hotlink images from `cards.scryfall.io`.

## Old School deck lists: tcdecks deck pages (owner decision, 31 Oct 2026)

The owner decided to use tcdecks' Old School deck pages (`deck.php?id=<event>&iddeck=<deck>`) so
Old School gets the same list-based statistics as Premodern. The page's check is a short script
that sets a `verificado=1` cookie and reloads; `scraper/oslists.py` sends that cookie as a browser
would, keeps the honest User-Agent and the 2.5 s per-host spacing, fetches each deck once and
caches it, and links every deck back to its tcdecks page. mtgdecks is still not used (its Old
School section mirrors tcdecks). Premodern keeps its MTGTop8 lists.

## Premodern deck lists: tcdecks deck pages too (owner decision, 6 Nov 2026)

About half of the Premodern field had no card list on the site: tcdecks shows every deck's list,
but the scraper only read its results pages and took lists from MTGTop8, which has no copy of many
decks. The owner decided to read tcdecks' Premodern deck pages the same way as Old School's
(`scraper/tclists.py`, reusing `scraper/oslists.py`'s parser and cookie): only decks with no list
of their own or through a linked MTGTop8 deck, newest first, once each, cached, 2.5 s apart, a time
budget per refresh run. MTGTop8 stays the first source where it has the deck.

## mtgo.com decklists: MTGO Challenges with every list and match record (17 Nov 2026)

- **No `robots.txt`** (none served), no bot check, no login. Plain HTML pages; the data is a JSON
  object the page embeds as `window.MTGO.decklists.data = {...};`.
- **Month index** `https://www.mtgo.com/decklists/YYYY/MM` lists every event of the month (all
  formats) as `<li class="decklists-item">` links `/decklist/<slug><eventid>` with a `<time datetime>`.
  Premodern slugs start with `premodern-`: `premodern-challenge-16-…`, `premodern-challenge-32-…`
  and `premodern-league-…` (5-0 lists only, no records: **skipped**). tcdecks has Premodern MTGO
  Challenges from December 2025, but mtgo.com's pages for November and December 2025 came back empty
  on every try (17 Nov 2026, several minutes apart), so the mtgo.com data starts in January 2026. A month page still empty after the retries is skipped with a
  warning (it does not fail `mtgo` or `month`); a redesign that empties every page shows in `scraper check`.
- **Event page** JSON keys: `event_id`, `description`, `starttime`, `player_count.players`,
  `decklists` (every player's 75: `main_deck` / `sideboard_deck`, `card_attributes.card_name`, `qty`),
  `winloss` (wins/losses per `loginid`), `standings` (Swiss rank, points, OMW%, GW%), `final_rank`,
  `brackets` (top-8 matches with game wins). No Swiss pairings, so **no matchups**, only each deck's
  match record. `winloss` includes the playoff and **leaves byes out** (its wins equal its losses on a
  complete event: 62–62 on the 25-player Challenge of 5 Nov 2026, where a 0-4 player has 3 points).
  A **Challenge 32 with more than 32 players publishes only the top 32** lists and records (e.g. 18 Sep
  2026: 42 players, 32 lists, 112 wins against 88 losses); those events are flagged
  (`events.all_records = 0`) and left out of the win rates, whose rates would otherwise read high. Most Challenge 32s draw 33–67 players: of the
  170 events of January–November 2026, 31 have every record (2,191 matches); including the others
  would give 18,095 wins against 14,166 losses.
- **Quirk:** now and then a page comes back with an empty event list or no data (seen 17 Nov 2026
  for whole months, fine again seconds later). The scraper fetches an empty page again after 5, 20
  and 60 s before counting it as a failure, and never keeps the empty copy as the cached one.
- **Use:** `python -m scraper mtgo YYYY-MM` (and `month`): one month page plus one page per Challenge
  (about 15 a month), 2.5 s apart, honest User-Agent, every page cached under `data/raw/`
  (`scraper/mtgo.py`). Stored as events (`source = 'mtgo'`, `platform = 'mtgo'`, `kind`), decks with
  `wins`, `losses` and the final rank, and their card lists. Each deck links to the event page on
  mtgo.com.
- **Duplicates:** tcdecks.net (most of the field) and MTGTop8 (the top finishers) already copy the
  Challenges. A copy (MTGO event of another source within a day, at least half of whose players are
  in the mtgo.com event) gets `events.replaced_by` and leaves the field; the mtgo.com event counts
  instead (`scraper/mtgo.py` `link`, `metasql.py` `FIELD_SQL`). Paired decks are in `mtgo_links`; a
  deck paired with a tcdecks deck takes its archetype, the others are classified by their cards.

## TopDeck.gg: paper events with standings, records, lists and pairings (17 Nov 2026)

- **API** (docs: https://topdeck.gg/docs/tournaments-v2), base `https://topdeck.gg/api`, key in the
  `Authorization` header (no `Bearer`). The key is read from `TOPDECK_API_KEY` (a Fly secret on the
  refresh app), never written to the code, the cache, the logs or the fixtures; without it `topdeck`
  logs a skip and exits 0, and `scraper check` does not check the source.
- **One request a month:** `POST /v2/tournaments` with `game` "Magic: The Gathering", `format`
  "Premodern", `start` / `end` (unix seconds; the window reaches a day past each end of the month, see
  dates below), `columns` name, id, wins, losses, draws, decklist, and `rounds: true` (tables, players,
  winner, status), so no per-tournament `GET …/rounds` is needed. Leagues are left out (the API's
  default; `leagues` is never sent). Limits: 5 a minute for this endpoint (the scraper spaces them 15 s),
  50 a minute for per-tournament reads, 1,000,000 documents a day. The answer is cached under
  `data/raw/topdeck.gg/` (current and recent months fetched again on each run, like the other sources).
- **Shape:** each tournament has `TID`, `tournamentName`, `startDate` (an instant: a US evening event
  starts on the next UTC day), `swissNum`, `topCut`, `eventData` (city, state, country, address, lat,
  lng; the country is often missing, the address then ends "…, USA"), `standings` in final order (name,
  id, wins, losses, draws, `decklist` text with escaped line breaks, `deckObj` {Mainboard, Sideboard:
  {card: {count}}}, `archetype`: the player's or an automatic label, free text) and `rounds` (`round` is
  the Swiss number or "Top 8" … "Finals"; tables with two players, `winner` a name or "Draw",
  `winner_id`, `status` Completed or Bye). Standings records include the top cut and leave byes out
  (they matched the rounds exactly on the 115-player UK Premodern Nationals 2026).
- **Dates:** the event's local date is its start instant shifted by its longitude's solar offset
  (`topdeck.local_date`); without coordinates, UTC.
- **Player ids:** only needed to tie tables to standings. Before anything is cached or stored, each is
  replaced by a hash salted with the tournament id (`topdeck.player_key`): unrelated across tournaments,
  so no player can be followed from event to event (Developer Terms: no compiling information about
  individual players, no player profiles). Names are shown as for the other sources (event standings,
  deck pages) and overwritten on each import, so a deleted account reads "Deleted User".
- **Terms (Developer Terms, 27 Oct 2026):** a visible "Data provided by TopDeck.gg" credit wherever its
  data shows (event and deck pages of its events, `/matchups`, archetype matchups, the win-rate text on
  Archetypes, archetype and card pages, Methodology, the footer); no commercial use.
- **Stored:** events `source = 'topdeck'` (platform paper, webcam when the name says online; country
  from the location; kind `geo.event_kind`; url `https://topdeck.gg/event/<TID>`), decks (placing = order
  of the standings, wins, losses, draws, the list, TopDeck's label as `decks.archetype`), and `matches`
  (event, round, round label, table, the two decks, the winner or NULL for a draw, `top_cut`): rows are
  added or corrected, never cleared, except with a deck that leaves its event's standings.
  `events.all_records = 1` when every player has a record that adds up (wins = losses) and 80%+ a list.
- **Backfill Dec 2025 – Nov 2026** (a copy of the data, 17 Nov 2026): 274 events (all paper), 3,735
  players, 1,537 lists (41%); 48 events with every record (1,361 decks, 3,295 decided matches); 7,609
  matches (422 top-cut, 522 drawn), 3,797 between two decks with an archetype. Four events with 80%+
  lists fail the records check (more losses than wins: drops counted as losses).
- **Copies:** 60 TopDeck events are also on tcdecks.net (55 copies) or MTGTop8 (56): a day apart at most,
  same platform, about the same size (the $1k warm-up the day before Columbus's $5k shares most of its
  players), half the players of the smaller one in common. The copies get `events.replaced_by`; 1,104 of
  their 1,150 decks are paired (`topdeck_links`: 993 same name and placing, 100 same name, 11 close
  spelling), and 15 of 15 sampled pairs were the same player with the same archetype. 28 paired TopDeck
  decks have no list while their twin has one (open: the list is not borrowed).
- **Classification:** a deck paired with a tcdecks deck takes its archetype (651 with lists, 45 without);
  the others go by their cards. On the paired decks, the cards alone give the tcdecks archetype 93.2% of
  the time (607 of 651); TopDeck's label, through the aliases, 1.5%: it is only a hint (used when the cards
  give no clear vote, or the deck has no list). 2,175 decks without a list stay unclassified and are left
  out of the field (they would be an unknown deck in every share), but stay in their event's standings.
- **Old School:** TopDeck lists "Old School 93/94": 13 tournaments and 207 players in the last 400 days,
  lists at 4 of them. Not imported (too few, and the Old School tables are tcdecks-shaped with rule sets
  from event names).

## mtgdecks.net: blocked for automated access

- `robots.txt` allows `User-agent: *` (`Content-Signal: search=yes, ai-train=no, use=reference`)
  but disallows AI crawlers.
- Every page fetched with a plain, honest client (`/Premodern`, `/Premodern/metagame`,
  `/terms`, `/sitemap.xml`) returns **HTTP 403 from Cloudflare** bot protection.
- **Decision:** don't scrape mtgdecks, and don't try to get around the bot protection.
  Contact the site owner and ask for a data export, an API, or an allow-listed crawler.
  Until then, mtgdecks is out of scope.

## tcdecks.net: event list and search public, deck pages behind a bot check

Checked on 2026-10-29.

- `robots.txt` allows `User-agent: *` (only named SEO/AI bots are disallowed).
- **Event list:** `format.php?format=Premodern&src=all&page=N` loads for a plain client.
  There are **178 pages** of ~30 events (≈ 5,300 events). Each row has the source
  (`src-paper` / `src-mol` = MTGO), the event name, player count ("30 Players"), the date
  (`dd/mm/yyyy`) and the link `deck.php?id=<eventId>`. Filters: `src=all|paper|mol|webcam`.
  Rows are not strictly date-sorted (newly added events are flagged "NEW").
  There are also archetype pages: `archetype.php?archetype=<Name>&format=Premodern&src=all`.
- **Event and deck pages (`deck.php?id=…`):**
  - Without standard headers: `403 – Acceso Denegado: Faltan cabeceras esenciales`.
  - With standard `Accept`/`Accept-Language` headers: a **JavaScript bot check**
    ("Verificación en curso…") that sets a `verificado` cookie and reloads. Clients
    without JavaScript are redirected to `/bbb.php`.
- **Search results (`results.php`), no bot check.** This is a `GET` with
  `format=Premodern&src=all&from=YYYY/MM/DD&to=YYYY/MM/DD` (optional `pos1`,
  `pos2`, `pos34`, `pos58`, `pos916`, `player`, `aname`, `tname`, `nlow`/`nhigh`
  player-count filters), 30 rows per page, with `page=N`. Each row has the **archetype,
  player, event name, position ("3 of 36"), date, and links `deck.php?id=<event>&iddeck=<deck>`**.
  October 1–28 2026 returned **1,571 decks** (~53 pages), so a full month needs ~55 requests.
- **Archetype pages** (`archetype.php?archetype=Burn&format=Premodern&src=all`): no bot
  check. They list every deck of the archetype with its **sub-variant name** (e.g. Burn → "Sligh"),
  player, event, date and position. Burn alone has 125 pages.
- **Most played cards** (`mostplayedcards.php?format=Premodern&fromdate=…&todate=…&zone=both|main|side`):
  no bot check. Gives the top 100 cards by copies over a date range, format-wide only.
- **Tier list** (`tierdecks.php?format=Premodern&src=all`): no bot check. Archetype points
  per month (top-8s only, events ≥ 16 players).
- **Initial decision (29 Oct 2026, superseded):** originally we did not fetch `deck.php`, using only
  `results.php` for deck metadata and getting Premodern card lists from MTGTop8. That decision was
  superseded by owner decisions on **31 Oct 2026** (Old School lists via `scraper/oslists.py`) and
  **6 Nov 2026** (Premodern lists missing from MTGTop8 via `scraper/tclists.py`), as documented in the
  sections above. MTGTop8 remains the first source for Premodern lists wherever it has the deck.

## MTGTop8: full decklists available

- No `robots.txt` (404), so no restrictions are declared. No bot check seen.
- Format page `format?f=PREM` lists events (`event?e=<id>&f=PREM`), paginated with `cp=N`,
  and archetype metas (`meta=<id>`).
- Event page `event?e=<id>&f=PREM` lists the decks (`?e=<id>&d=<deckId>&f=PREM`) with
  their placing. Events usually cover the **top 8 only** (e.g. DGFEST: 56 players, 8 decks).
- **Plain-text deck export:** `dec?d=<deckId>` returns `text/plain; charset=ISO-8859-1`:
  ```
  // NAME : Moneyball Black
  // CREATOR : Javier_Vicente_Mora
  // FORMAT : Premodern
  4 [A] Hypnotic Specter
  ...
  SB:  4 [UL] Engineered Plague
  ```
  This is easy to parse (quantity, set code, name, `SB:` prefix). Decode as Latin-1.
- Events overlap with tcdecks (same event names, dates, players), so a tcdecks deck can
  be matched to its MTGTop8 list on event date + player + position.

## MTGGoldfish

- `robots.txt` allows general crawling but disallows `/deck/download*` and declares
  `ai-train=no, use=reference`. Not used for now: MTGTop8 covers decklists with fewer
  restrictions.

## Cardmarket: public price guide works

- `downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json` (~26 MB,
  game 1 = MTG, refreshed daily): `{version, createdAt, priceGuides[]}`. Each entry has
  `idProduct`, `avg`, `low`, `trend`, `avg1`, `avg7`, `avg30` and the same `-foil` variants.
- `…/productList/products_singles_1.json` (~21 MB): `idProduct`, `name`, `idExpansion`,
  `idMetacard` (groups the printings of one card), `dateAdded`.
- **Joins to Scryfall:** of 26,819 premodern-legal printings (5,387 cards), 23,004 have a
  `cardmarket_id` and **all 23,004 are in the price guide**. 5,385 of the 5,387 cards have
  at least one priced printing (missing: Crusade, Pradesh Gypsies). Scryfall's own `eur`
  is set on 21,539 printings, so the Cardmarket file has better coverage.
- **Decision:** use the Cardmarket price guide as the main price source, joined on
  `scryfall.cardmarket_id = idProduct`. `trend`/`low` give the current price, and
  `avg1`/`avg7`/`avg30` give short-term movement without waiting for our own history to
  build up. Keep saving daily snapshots for longer-term history. Scryfall `eur` is the
  fallback.

## TCGplayer (USD): through Scryfall, not its API (30 Oct 2026)

- TCGplayer's developer API no longer grants new keys, and scraping tcgplayer.com is against its
  terms, so there is no direct route.
- Scryfall's bulk file carries TCGplayer's **market price** per printing (`prices.usd`, non-foil;
  `usd_foil` separately) and the TCGplayer `productId` (`tcgplayer_id`; product pages are
  `https://www.tcgplayer.com/product/<id>`). Scryfall's bulk-data page: prices are "dangerously
  stale after 24 hours. Only use bulk price information to track trends or provide a general
  estimate of card value." Its footer: prices "represent daily estimates and/or market values
  provided by our affiliates. Absolutely no guarantee is made for any price information."
- Coverage (bulk of 30 Oct 2026): 24,403 of 27,203 premodern printings have a `tcgplayer_id`,
  20,417 a non-foil `usd`; 5,406 of 5,408 cards have a priced paper printing (missing, as on
  Cardmarket: Crusade, Pradesh Gypsies).
- **Decision:** USD prices come from `printings.usd` with the same original/cheapest-printing rule
  as the EUR ones (`cards.update_card_prices`); `tcg_prices` keeps one snapshot per cards run for
  history, since Scryfall publishes no averages. The site credits "TCGplayer market prices via
  Scryfall" and repeats the no-guarantee wording. Details: `docs/USD_PRICES.md`.

## premodernmagic.com: the official ban list (17 Nov 2026)

- The format's own site. `robots.txt` is not served (the address answers with the AngularJS page),
  so there are no crawl rules; the scraper makes two requests per refresh run with the usual honest
  User-Agent.
- The ban-list page (`/banned-watched`, also `/banned`, `/watched`) is filled in the browser from two
  JSON endpoints the page itself calls: `/_serverside/get-banned-cards.php` and
  `/_serverside/get-watched-cards.php`, each a list of
  `{cardName, type, manaCost, text, power, toughness, multiverseid, imageUrl, exp, expName, spellType, spellGroup}`.
  On 17 Nov 2026: 33 banned cards, an empty watch list. The 33 are exactly the cards Scryfall marks
  `banned` in Premodern.
- **No dates** on the page or in the JSON. The announcements are blog posts (WordPress,
  `/blog/wp-json/wp/v2/posts?search=ban list`): "Ban List Update 2026" (18 Jan 2026, Parallax Tide
  banned), 2023 (15 Jul 2023, Land Tax banned), 2022 (5 Oct 2022, Show and Tell unbanned), 2019,
  June 2018.
- **Decision:** `python -m scraper banlist` (`scraper/banlist.py`, every refresh run, after the cards)
  stores the current list in `ban_list` for legality: it is the authority for `cards.premodern` (a new
  ban counts before Scryfall picks it up, an unban too), and every difference from Scryfall is logged.
  Dates stay curated in `taxonomy/bans.csv` (the `bans` table: chart markers, Ban watch); the command
  says when a newly banned card needs its row there. A failed or odd answer keeps the stored list and
  does not fail the run; `scraper check` warns when the stored list is over two weeks old.

## Outbound hosts used by the scraper

| Host | Used for |
|---|---|
| `www.tcdecks.net` | Premodern and Old School tournament results, deck lists (`oslists.py` / `tclists.py`), and Old School card totals |
| `www.mtgtop8.com` | Premodern event pages and plain-text `.dec` card list exports |
| `www.mtgo.com` | Premodern MTGO Challenge decklists and match records |
| `topdeck.gg` | TopDeck.gg v2 tournament API (paper events, standings, lists, and round pairings; requires `TOPDECK_API_KEY`) |
| `scryfall.com` | Bulk-data index page (`scryfall.com/docs/api/bulk-data`) to discover the latest bulk file URL |
| `data.scryfall.io` | Daily Scryfall bulk card and printing files (`default-cards-*.jsonl.gz`; per-card `api.scryfall.com` calls are not needed) |
| `cards.scryfall.io` | Card images hotlinked directly by the site |
| `downloads.s3.cardmarket.com` | Daily Cardmarket EUR price guide (`price_guide_1.json`) |
| `premodernmagic.com` | Official Premodern ban and watch list JSON endpoints |
