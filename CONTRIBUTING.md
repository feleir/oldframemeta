# Contributing to Old Frame Meta

Contributions are welcome — whether you are fixing a bug, improving a chart, or
keeping the Premodern and Old School archetype taxonomies sharp.

## High-Value Community Contributions

You do not need to run the full scraper to make an immediate impact on the site.
Some of the most helpful pull requests are small CSV/JSON updates:

- **`taxonomy/archetypes.csv`** — Add missing archetypes, adjust macro types, or
  write/improve the one-line `summary` shown at the top of each archetype page
  (one sentence, 12–25 words, naming the game plan and 2–3 defining cards; quote
  fields containing commas).
- **`taxonomy/aliases.csv`** — Map new or misspelled tcdecks / MTGTop8 / TopDeck
  Premodern archetype labels to their canonical name in `taxonomy/archetypes.csv`.
- **`taxonomy/oldschool/aliases.csv`** — Merge Old School label variants onto a
  consistent canonical archetype name.
- **`taxonomy/bans.csv`** — Record Premodern ban/unban dates and official
  announcement links (used for chart markers and Ban Watch).
- **`web/lib/hosers.json`** — Add or refine sideboard hate / hoser cards and the
  strategies they target.

## Quick Local Setup

Requirements: **Node.js** (see `.github/workflows/ci.yml` / `web/Dockerfile` for
the version) and **Python 3.11+**. No Postgres database is needed — the website
reads local read-only SQLite files via `node:sqlite`.

### Option A: Zero-scraping local fixture (fastest)

Build a small serving SQLite fixture using only the Python standard library —
no scraping, no API keys, and no `pip install` required:

```bash
python3 -m scraper.tests.parity_fixture /tmp/parity-meta
cd web
npm ci
META_DIR=/tmp/parity-meta npm run dev
```

Open `http://localhost:3000`.

### Option B: Sanitized public dataset

If you want realistic tournament volume locally without scraping:

1. Download the latest sanitized dataset from the repository's public data
   release (`data-latest`, produced by `python -m scraper public-export`), or
   unpack a local working store into `data/premodern.sqlite` and run
   `python -m scraper metasql` to build `data/meta/`.
2. Start the web app pointing `META_DIR` at the folder containing
   `premodern.sqlite` (and optionally `oldschool.sqlite`).

See `.env.example` for optional environment variables.

## Running Checks Before Opening a PR

Run the same checks CI (`.github/workflows/ci.yml`) executes:

```bash
# 1. Website typegen, typecheck, lint, production build, and unit tests
cd web
npm ci                   # only when node_modules is missing
npx next typegen         # generates route types (LayoutProps) required by tsc
npx tsc --noEmit && npx eslint . && npm run build
npm test

# 2. Python scraper & metasql tests (stdlib unittest, from repo root)
cd ..
python -m unittest discover scraper/tests

# 3. Serving-SQLite summary parity test
python3 -m scraper.tests.parity_fixture /tmp/parity-meta
cd web && SUMMARY_PARITY_DIR=/tmp/parity-meta npm test
```

## Important Conventions

### Python ↔ TypeScript twins

Several rules and constants are shared between `scraper/` (Python) and `web/`
(TypeScript) — such as slugification, window presets, MTGO league rules,
conversion thresholds, hoser digest calculation, and Old School rule-set
constants. Every shared rule has a parity test or shared fixture under
`web/lib/__tests__/fixtures/` and `scraper/tests/`.

When you change one side, **update the twin in the same PR** and keep all parity
tests passing. See the full twin list in [`AGENTS.md`](AGENTS.md) and
web-specific rules in [`web/AGENTS.md`](web/AGENTS.md).

### Privacy & player redactions

Never commit personal data or plaintext player names for redaction requests.
`taxonomy/redactions.csv` stores **SHA-256 hex digests only** of
`name.strip().lower()` so removing a player name in a public repository never
publishes the name being removed:

```bash
python3 -c "import hashlib; print(hashlib.sha256('player name'.strip().lower().encode()).hexdigest())"
```

### Secrets

Never commit API keys, webhook URLs, S3 credentials, or tokens in code, tests,
fixtures, or docs.

## Licensing

By contributing to this repository, you agree that:

- Source code contributions are licensed under the **MIT License**
  ([`LICENSE`](LICENSE)).
- Curated taxonomy and data contributions (`taxonomy/*.csv`,
  `web/lib/hosers.json`) are licensed under **CC BY-NC-SA 4.0**
  ([`DATA_LICENSE.md`](DATA_LICENSE.md)).
