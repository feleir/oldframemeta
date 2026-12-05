# Old Frame Meta Public Dataset

Old Frame Meta publishes regularly refreshed, sanitized datasets for **Premodern** and **Old School** Magic: The Gathering so players, analysts, and researchers can analyze tournament results without re-scraping upstream sites.

- **Latest release:** https://github.com/feleir/oldframemeta/releases/tag/data-latest *(updated automatically every 3 days on `decks` refreshes)*
- **License & attributions:** [`DATA_LICENSE.md`](../DATA_LICENSE.md)
- **Upstream source notes:** [`docs/SOURCES.md`](SOURCES.md)
- **Exporter code:** [`scraper/public_export.py`](../scraper/public_export.py) (`python -m scraper public-export`)

---

## Release Assets

Every `data-latest` release contains:

| File | Format | Contents |
|---|---|---|
| `premodern.sqlite.gz` | Gzipped SQLite 3 | Standalone read-only relational database for Premodern (`field_decks` view + indexes included) |
| `oldschool.sqlite.gz` | Gzipped SQLite 3 | Standalone read-only relational database for Old School (adds `points` and `card_totals`) |
| `premodern-csv.tar.gz` | Gzipped tar archive | UTF-8 CSV exports of all Premodern tables + `DATA_LICENSE.md` + `SCHEMA.md` |
| `oldschool-csv.tar.gz` | Gzipped tar archive | UTF-8 CSV exports of all Old School tables + `DATA_LICENSE.md` + `SCHEMA.md` |
| `manifest.json` | JSON | Build version (`synced_at`), export timestamp, row counts per table, and uncompressed + compressed SHA-256 checksums |
| `DATA_LICENSE.md` | Markdown | License terms, upstream attributions, and Wizards of the Coast Fan Content Policy notice |
| `SCHEMA.md` | Markdown | Concise table reference bundled with the release |

### Verifying checksums

`manifest.json` records both `sha256` (uncompressed SQLite file) and `gz_sha256` (downloaded `.sqlite.gz` archive):

```bash
curl -LO https://github.com/feleir/oldframemeta/releases/download/data-latest/premodern.sqlite.gz
curl -LO https://github.com/feleir/oldframemeta/releases/download/data-latest/manifest.json

# Verify downloaded .gz archive against manifest.json
python3 -c '
import hashlib, json
m = json.load(open("manifest.json"))["files"]["premodern"]["sqlite_gz"]
got = hashlib.sha256(open("premodern.sqlite.gz", "rb").read()).hexdigest()
assert got == m["gz_sha256"], f"mismatch: {got} != {m[\"gz_sha256\"]}"
print("OK:", m["filename"], m["gz_bytes"], "bytes")
'
gunzip -k premodern.sqlite.gz
```

---

## What Is Included vs. Excluded

- **Included:** Tournament metadata, deduplication flags, anonymized decklists, archetype classifications, format ban history, round-by-round pairings (where permitted), Old School X-point values and event card totals, and minimal Scryfall card metadata keyed by `oracle_id`.
- **Intentionally excluded:**
  - **Player names & persistent player IDs** (`decks.player`, `decks.source_id`) — omitted for player privacy.
  - **Raw third-party price feeds & printings** (`cm_prices`, `tcg_prices`, `card_prices`, `printings`) — omitted so upstream price guides are not repackaged.
  - **Card image URLs** (`cards.image_small`, `cards.image_normal`) — join `cards.oracle_id` against Scryfall's bulk data if you need images or full rules text.
  - **TopDeck.gg raw rows** — excluded by default (`includes_topdeck = 0` in `dataset_info` and `manifest.json`) pending written redistribution approval from TopDeck.gg.
  - **Internal website precomputed cache tables** (`agg_*`, `win_*`, `card_keys`, `site_meta`, `xp_*`, `card_rules`) — omitted so the public schema stays compact and normalized. *(Note: the Next.js site in `web/` reads the full serving schema built by `python -m scraper metasql`, not the sanitized public export; for running `web/` locally, use `python3 -m scraper.tests.parity_fixture` as described in [`README.md`](../README.md#local-data--fixtures).)*

---

## Key Semantics (Read Before Querying!)

1. **Always filter by `decks.in_field = 1` for metagame counts (or query the `field_decks` view):**
   - `events` and `decks` include rows from multiple overlapping sources (`tcdecks`, `mtgtop8`, `mtgo`).
   - When the same tournament appears on both tcdecks and MTGTop8, linked MTGTop8 duplicates have `in_field = 0` (so each player's deck is counted **once**, not twice). Same-source duplicate uploads (`events.duplicate_of IS NOT NULL`) and superseded MTGO copies (`events.replaced_by IS NOT NULL`) also have `in_field = 0`.
2. **Use `decks.lid` when joining to `deck_cards`:**
   - A tcdecks deck entry may not have its own card list (`has_list = 0`) if the card list came from its linked MTGTop8 twin deck.
   - `decks.lid` holds the `deck_id` in `deck_cards` that stores the card list for that entry (either `decks.id` itself, the linked MTGTop8 deck's `id`, or `NULL` when no list exists).
   - **Always join `deck_cards dc ON dc.deck_id = d.lid`** (and filter `d.in_field = 1 AND d.lid IS NOT NULL`) when computing card play rates!
3. **MTGO Leagues vs. Tournaments:**
   - `events.kind` distinguishes `'event'` (paper/webcam tournaments), `'challenge'` (MTGO Challenges), and `'league'` (MTGO 5-0 League dumps, which report selected 5-0 lists rather than a full tournament field).
   - Filter `e.kind != 'league'` (or `e.platform = 'paper'`) when measuring tournament metagame share or Top 8 conversion.
4. **Rankings (`rank_low`, `rank_high`):**
   - Exact standings have `rank_low = rank_high` (e.g. `1`st place: `1..1`).
   - Bracketed standings (e.g. MTGTop8 Top 8) store the inclusive range: `"3-4"` → `rank_low = 3, rank_high = 4`; `"5-8"` → `rank_low = 5, rank_high = 8`.
   - Use `rank_high <= 8` to check for a Top 8 finish.

---

## Schema Reference

### `dataset_info`
Single-row metadata about the export.

| Column | Type | Notes |
|---|---|---|
| `format` | `TEXT PK` | `'premodern'` or `'oldschool'` |
| `version` | `TEXT` | Build version string (ISO-8601 UTC timestamp, matches `synced_at`) |
| `synced_at` | `TEXT` | When the underlying serving build was generated |
| `exported_at` | `TEXT` | When this public export was written |
| `includes_topdeck` | `INTEGER` | `0` (excluded) or `1` (included) |
| `license` | `TEXT` | License summary |

### `archetypes`
Canonical archetype taxonomy curated in [`taxonomy/archetypes.csv`](../taxonomy/archetypes.csv).

| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PK` | Referenced by `decks.archetype_id` |
| `name` | `TEXT` | Canonical archetype name (e.g. `'Burn'`, `'Stiflenought'`, `'Landstill'`) |
| `macro` | `TEXT` | Macro archetype (`'Aggro'`, `'Control'`, `'Combo'`, `'Midrange'`, `'Tempo'`, etc.; nullable) |
| `summary` | `TEXT` | Short description of the archetype (nullable) |

### `events`
Tournaments and MTGO events.

| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PK` | Referenced by `decks.event_id`, `matches.event_id`, `card_totals.event_id` |
| `source` | `TEXT` | `'tcdecks'`, `'mtgtop8'`, `'mtgo'` (or `'topdeck'` when `includes_topdeck = 1`) |
| `name` | `TEXT` | Tournament name |
| `date` | `TEXT` | ISO date `YYYY-MM-DD` (indexed: `idx_events_date`) |
| `players` | `INTEGER` | Reported player count (nullable) |
| `platform` | `TEXT` | `'paper'`, `'mtgo'`, or `'webcam'` (nullable) |
| `url` | `TEXT` | Link back to the upstream event page |
| `country` | `TEXT` | Inferred country name for paper events (nullable) |
| `kind` | `TEXT` | `'event'`, `'challenge'`, or `'league'` |
| `ruleset` | `TEXT` | Old School ruleset code (e.g. `'ec'`, `'swedish'`, `'atlantic'`, `'xpoint'`; `NULL` for Premodern) |
| `duplicate_of` | `INTEGER` | Non-null if this event is a same-source duplicate of another `events.id` |
| `replaced_by` | `INTEGER` | Non-null if superseded by a fuller listing (e.g. an official `mtgo.com` Challenge) |
| `same_as` | `INTEGER` | On MTGTop8 events paired with a tcdecks twin, points to the tcdecks `events.id` |
| `all_records` | `INTEGER` | `1` when full match records were reported for the event |

### `decks`
Anonymized tournament deck entries (**no player names**).

| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PK` | Deck entry ID |
| `source` | `TEXT` | Source site (`'tcdecks'`, `'mtgtop8'`, `'mtgo'`) |
| `event_id` | `INTEGER` | FK → `events.id` (indexed: `idx_decks_event`) |
| `archetype` | `TEXT` | Raw archetype label reported by the upstream source |
| `rank_text` | `TEXT` | Raw placing label (e.g. `'1'`, `'3-4'`, `'5-8'`) |
| `rank_low` | `INTEGER` | Best placing in the bracket (e.g. `5` for `'5-8'`) |
| `rank_high` | `INTEGER` | Worst placing in the bracket (e.g. `8` for `'5-8'`; use `rank_high <= 8` for Top 8) |
| `url` | `TEXT` | Link back to the upstream decklist page |
| `has_list` | `INTEGER` | `1` if `deck_cards` has rows under `deck_id = decks.id`, else `0` |
| `archetype_id` | `INTEGER` | FK → `archetypes.id` (`NULL` = Unclassified; indexed: `idx_decks_arch`) |
| `variant` | `TEXT` | Optional sub-variant label (nullable) |
| `archetype_method` | `TEXT` | How `archetype_id` was assigned (`'alias'`, `'cards'`, etc.) |
| `wins` | `INTEGER` | Match wins when reported (nullable) |
| `losses` | `INTEGER` | Match losses when reported (nullable) |
| `draws` | `INTEGER` | Match draws when reported (nullable) |
| `in_field` | `INTEGER` | **`1` = counts in deduplicated metagame field**, `0` = excluded duplicate (indexed: `idx_decks_in_field`) |
| `lid` | `INTEGER` | **Card-list ID to join against `deck_cards.deck_id`** (`NULL` when no list is available) |

### `deck_cards`
Card lists (`WITHOUT ROWID`, primary key `(deck_id, board, raw_name)`).

| Column | Type | Notes |
|---|---|---|
| `deck_id` | `INTEGER PK` | Join with `decks.lid` (not `decks.id`!) for complete list coverage |
| `board` | `TEXT PK` | `'main'` or `'side'` |
| `raw_name` | `TEXT PK` | Card name as parsed from the source list |
| `qty` | `INTEGER` | Number of copies |
| `oracle_id` | `TEXT` | Scryfall Oracle UUID; FK → `cards.oracle_id` (`NULL` if unmatched; indexed: `idx_deck_cards_oracle`) |

### `cards`
Minimal Scryfall card metadata (no image URLs or prices).

| Column | Type | Notes |
|---|---|---|
| `oracle_id` | `TEXT PK` | Scryfall Oracle UUID |
| `name` | `TEXT` | Canonical English card name |
| `mana_cost` | `TEXT` | Mana cost string (e.g. `'{1}{R}'`) |
| `cmc` | `REAL` | Mana value / converted mana cost |
| `type_line` | `TEXT` | Card type line (e.g. `'Instant'`, `'Basic Land — Mountain'`) |
| `colors` | `TEXT` | Color letters (e.g. `'R'`, `'WU'`, `''` for colorless/lands) |
| `premodern` | `TEXT` | Premodern legality (`'legal'`, `'banned'`, etc.) |
| `oldschool` | `TEXT` | Old School legality |
| `reserved` | `INTEGER` | `1` if on the Reserved List, `0` otherwise |
| `scryfall_uri` | `TEXT` | Scryfall card page URL |

### `bans`
Curated format ban/unban history from [`taxonomy/bans.csv`](../taxonomy/bans.csv).

| Column | Type | Notes |
|---|---|---|
| `card` | `TEXT` | Card name |
| `oracle_id` | `TEXT` | Scryfall Oracle UUID (nullable) |
| `change` | `TEXT` | `'banned'` or `'unbanned'` |
| `date` | `TEXT` | Effective ISO date `YYYY-MM-DD` |
| `source` | `TEXT` | Reference URL or announcement source |

### `matches`
Round-by-round match pairings where available (e.g. MTGO Challenges; indexed on `event_id`).

| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PK` | Match row ID |
| `event_id` | `INTEGER` | FK → `events.id` (`idx_matches_event`) |
| `round` | `INTEGER` | Round number (nullable) |
| `round_label` | `TEXT` | Round label (e.g. `'Round 1'`, `'Quarterfinals'`) |
| `table_no` | `INTEGER` | Table number (nullable) |
| `deck_a` | `INTEGER` | FK → `decks.id` |
| `deck_b` | `INTEGER` | FK → `decks.id` (nullable for byes) |
| `winner` | `INTEGER` | Winning `decks.id`, or `NULL` for a draw |
| `top_cut` | `INTEGER` | `1` for elimination/top-cut rounds, `0` for Swiss |

### Old School–only tables (`oldschool.sqlite.gz`)
- **`points`**: X-point list (`card TEXT`, `oracle_id TEXT`, `points INTEGER`).
- **`card_totals`**: Event-level aggregated card counts reported by tcdecks (`event_id INTEGER`, `raw_name TEXT`, `oracle_id TEXT`, `qty INTEGER`, `decks INTEGER`).

### `field_decks` (SQL View)
Convenience view pre-joining `decks` (`WHERE d.in_field = 1`), `events`, and `archetypes`:
`id, source, event_id, event_name, date, platform, players, country, kind, ruleset, archetype_id, archetype_name, macro, raw_archetype, variant, rank_text, rank_low, rank_high, has_list, wins, losses, draws, lid, url`.

---

## Example Queries

### SQLite CLI — Top 15 archetypes in paper events (last 6 months)
```sql
SELECT
  COALESCE(archetype_name, 'Unclassified') AS archetype,
  COUNT(*) AS decks,
  ROUND(100.0 * COUNT(*) / SUM(COUNT(*)) OVER (), 2) AS share_pct,
  SUM(CASE WHEN rank_high <= 8 THEN 1 ELSE 0 END) AS top8s
FROM field_decks
WHERE platform = 'paper'
  AND kind != 'league'
  AND date >= date('now', '-6 months')
GROUP BY 1
ORDER BY decks DESC
LIMIT 15;
```

### SQLite CLI — Most played non-basic cards (using `lid`)
```sql
SELECT
  c.name,
  COUNT(DISTINCT d.id) AS decks,
  ROUND(AVG(dc.qty), 2) AS avg_copies
FROM field_decks d
JOIN deck_cards dc ON dc.deck_id = d.lid AND dc.board = 'main'
JOIN cards c ON c.oracle_id = dc.oracle_id
WHERE d.lid IS NOT NULL
  AND d.kind != 'league'
  AND c.type_line NOT LIKE 'Basic Land%'
GROUP BY c.oracle_id, c.name
ORDER BY decks DESC
LIMIT 20;
```

### Python + DuckDB (direct query without loading into memory)
```python
import duckdb

con = duckdb.connect()
con.execute("ATTACH 'premodern.sqlite' AS pm (TYPE sqlite, READ_ONLY)")
df = con.execute("""
    SELECT substr(date, 1, 7) AS month, archetype_name, COUNT(*) AS decks
    FROM pm.field_decks
    WHERE kind != 'league' AND archetype_name IS NOT NULL
    GROUP BY 1, 2
    ORDER BY 1 DESC, 3 DESC
""").df()
print(df.head(20))
```

### Python + pandas (from `premodern-csv.tar.gz`)
```python
import tarfile
import pandas as pd

with tarfile.open("premodern-csv.tar.gz", "r:gz") as tar:
    events = pd.read_csv(tar.extractfile("events.csv"))
    decks = pd.read_csv(tar.extractfile("decks.csv"))
    archetypes = pd.read_csv(tar.extractfile("archetypes.csv"))

field = (
    decks[decks["in_field"] == 1]
    .merge(events, left_on="event_id", right_on="id", suffixes=("", "_event"))
    .merge(archetypes, left_on="archetype_id", right_on="id", how="left", suffixes=("", "_arch"))
)
print(field["name_arch"].value_counts().head(15))
```
