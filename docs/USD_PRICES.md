# USD prices (TCGplayer via Scryfall)

USD prices are shown alongside EUR (Cardmarket) across every page, query, share image, and copied summary.

## How it works

- **Source:** Scryfall's daily default-cards bulk file (`data.scryfall.io`) includes TCGplayer's market
  price per printing (`prices.usd`, non-foil) and product id (`tcgplayer_id`). TCGplayer's own developer
  API is closed to new keys, so Scryfall bulk is the sole source (credited on-site as *"TCGplayer market
  prices via Scryfall"* with Scryfall's estimate wording).
- **Scraper (`scraper/cards.py`):**
  - Stores `printings.tcgplayer_id` and `printings.usd`.
  - Computes `card_prices` USD columns (`original_usd`, `original_tcg_id`, `cheapest_usd_id`,
    `cheapest_usd_tcg_id`, `cheapest_usd`, `usd_date`) using the same original/cheapest tournament-legal
    paper printing rule as EUR (`update_card_prices`). Because TCGplayer market price is sales-based,
    there is no `low` fallback needed.
  - Saves one snapshot per deck/cards run into `tcg_prices(date, scryfall_id, usd)`. Since Scryfall does
    not publish a 30-day average (unlike Cardmarket's `avg30`), USD "Prices to watch" compares the latest
    snapshot against the snapshot nearest 28 days earlier.
- **Website (`web/`):**
  - Currency selection (`lib/currency.ts`, `lib/request-mode.ts`): `?cur=usd|eur` (stored in a 1-year
    `currency` cookie), else the `currency` cookie, else `Accept-Language` (USD for US region tags such
    as `en-US`, EUR otherwise).
  - `lib/prices.ts` (`money`) formats values; `lib/queries/sql.ts` (`priceCols`) selects the EUR or USD
    columns; product links open `https://www.tcgplayer.com/product/<id>` (or Cardmarket in EUR).
  - Budget presets use round numbers per market (`100/200/250/300/500`) rather than FX conversions,
    because Reserved List and old-frame prices diverge substantially between EU and US markets.
  - Old School without Collectors' Edition/International Edition stays EUR-only, since TCGplayer lacks
    market prices for many original 93/94 printings.
