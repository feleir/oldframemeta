# Documentation

Start at the repository's [`README.md`](../README.md) for the scraper, data model, local quick start, and Fly.io deployment runbook.

| Doc | What |
|---|---|
| [`../README.md`](../README.md) | Architecture, scraper commands, local dev setup, and Fly.io deployment/refresh runbook. |
| [`DATASET.md`](DATASET.md) | Public dataset downloads (`data-latest`), full SQLite/CSV schema reference, `in_field`/`lid` semantics, and query examples. |
| [`../DATA_LICENSE.md`](../DATA_LICENSE.md) | Public dataset & taxonomy licensing (CC BY-NC-SA 4.0), upstream source attributions, and Wizards of the Coast Fan Content Policy. |
| [`../web/README.md`](../web/README.md) | The Next.js site: pages, SQLite queries, caching, offline/table view, design system, and tests. |
| [`SECURITY.md`](SECURITY.md) | Security model: Cloudflare origin lock, read-only SQLite + Tigris S3 integrity, page cache rules, CSP, and rate limits. |
| [`SOURCES.md`](SOURCES.md) | What each data source provides and allows, and how the scraper reads it. |
| [`USD_PRICES.md`](USD_PRICES.md) | How USD prices (TCGplayer market prices via Scryfall) work alongside EUR (Cardmarket). |
