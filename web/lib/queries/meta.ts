// Queries about the field as a whole (lib/queries.ts re-exports them): the archetypes, the data range,
// bans, deck counts per period and archetype, the sample behind a view, the meta overview's card totals
// and archetype extras (signature card, colours, median price), classification and regions.
import { CURRENCIES, type Currency } from "../currency";
import { all, allIn, get, timedProbe } from "../db";
import type { GameFormat } from "../formats";
import type { NewestEvent } from "../health-rules";
import { archetypeExtras, extrasFrom, type ArchetypeExtras } from "../meta-overview";
import { periodSql, type Gran } from "../periods";
import { defaultMonths } from "../filters";
import { slugify } from "../slug";
import { deckPricesCheapest } from "./prices";
import { siteMeta } from "./site-meta";
import { conversions, CONV_COVERAGE, CONV_MAX_TOP8, CONV_MIN_PLAYERS, type Conversions, type ConversionCount } from "../conversion";
import { isPartialMonth } from "../partial-month";
import {
  aggDecksWhere,
  aggEventsWhere,
  aggFieldFits,
  aggFieldWhere,
  cardSource,
  cardSummaryWhere,
  FIELD_FROM,
  fieldWhere,
  hasColumn,
  IN_FIELD,
  LEAGUE_SQL,
  LIST_ID,
  priceCols,
  summaries,
  windowOf,
  windowRow,
  windowWhere,
  type CardSource,
  type FieldFilters,
  type RangeFilters,
  type Fragment,
  type Window,
} from "./sql";

export const UNCLASSIFIED = "Unclassified";

// --- archetypes ------------------------------------------------------------------------------

export interface Archetype {
  id: number | null; // null = unclassified decks
  name: string;
  macro: string | null;
  summary: string | null; // curated one-liner (taxonomy/archetypes.csv), may be empty
  slug: string;
}

type ArchetypeRow = Omit<Archetype, "slug">;
const ARCHETYPE_SELECT = "SELECT id, name, macro, summary FROM archetypes a";

export async function archetypes(): Promise<Archetype[]> {
  const rows = await all<ArchetypeRow>(`${ARCHETYPE_SELECT} ORDER BY name`);
  return [
    ...rows.map((r) => ({ ...r, slug: slugify(r.name) })),
    { id: null, name: UNCLASSIFIED, macro: null, summary: null, slug: slugify(UNCLASSIFIED) },
  ];
}

/**
 * The archetypes with at least one deck, all time, in a given format (not the request's): the
 * archetype page sends a slug with no decks here to the other format, and the sitemap lists both.
 */
export async function archetypesWithDecks(fmt: GameFormat): Promise<Archetype[]> {
  const rows = await allIn<ArchetypeRow>(fmt, `${ARCHETYPE_SELECT} WHERE EXISTS (SELECT 1 FROM decks d WHERE d.archetype_id = a.id) ORDER BY name`);
  return rows.map((r) => ({ ...r, slug: slugify(r.name) }));
}

export async function archetypeBySlug(slug: string): Promise<Archetype | undefined> {
  return (await archetypes()).find((a) => a.slug === slug);
}

// --- data range ------------------------------------------------------------------------------

export interface SyncInfo {
  at: string; // ISO UTC timestamp of the last data load (sync_info.synced_at)
  daysOld: number; // whole days since then, by the database clock (cached with the result, so up to 6 h behind)
}

/** When the data was last loaded; null when sync_info is missing. */
export async function syncedAt(): Promise<SyncInfo | null> {
  const r = await get<{ at: string }>("SELECT synced_at AS at FROM sync_info LIMIT 1");
  return r ? { at: r.at, daysOld: Math.floor((Date.now() - Date.parse(r.at)) / 86_400_000) } : null;
}

/**
 * The newest event date per source in a format's schema (site_meta, in memory), with its age in whole days to today
 * in UTC on this machine's clock (daysSince; the age is never cached with the dates). Unlike sync_info.synced_at, which the daily price load refreshes, this shows whether deck
 * scraping is still bringing in results (lib/health-rules.ts staleSources).
 */
export async function newestEvents(fmt: GameFormat): Promise<NewestEvent[]> {
  return (await siteMeta(fmt)).newest.map((r) => ({ format: fmt, source: r.source, date: r.date, daysOld: daysSince(r.date) }));
}

/** Whole days from an ISO date (YYYY-MM-DD) to today, both in UTC. */
function daysSince(date: string): number {
  const now = new Date();
  return Math.round((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
}

/**
 * The first and last months with events, and `partial`: the last month when it is still under way
 * (lib/partial-month.ts isPartialMonth, from the newest event and the load date), else null. Pages
 * label it "Nov (so far)", and the trend panels leave it out of their headline figure.
 */
export async function dataMonths(): Promise<{ first: string; last: string; partial: string | null; through: string | null }> {
  // From site_meta (in memory).
  const [m, synced] = await Promise.all([siteMeta(), syncedAt().catch(() => null)]);
  const last = m.last_month ?? "2025-11";
  const latest = m.latest_date;
  return {
    first: m.first_month ?? "2025-11",
    last,
    partial: isPartialMonth(last, latest, synced?.at.slice(0, 10) ?? null) ? last : null,
    through: latest,
  };
}

// --- meta ------------------------------------------------------------------------------------

export interface MonthCount {
  month: string;
  aid: number | null;
  n: number;
  t8: number;
}

/** Field deck counts by month (or week: `month` is then the week's Monday) and archetype. */
export async function fieldCounts(f: FieldFilters, from: string | null, to: string | null, gran: Gran = "month"): Promise<MonthCount[]> {
  if (await aggFieldFits(f, from, to)) {
    const w = aggFieldWhere(f, from, to);
    return all<MonthCount>(
      `SELECT ${gran === "week" ? "week" : periodSql("month", gran)} AS month, aid, SUM(decks) AS n,
              COALESCE(SUM(decks) FILTER (WHERE top8), 0) AS t8
       FROM agg_field ${w.sql}
       GROUP BY 1, 2
       ORDER BY 1, 2 NULLS FIRST`,
      w.params,
    );
  }
  const w = fieldWhere(f, from, to);
  return all<MonthCount>(
    `SELECT ${periodSql("e.date", gran)} AS month, d.archetype_id AS aid, COUNT(*) AS n,
            COUNT(*) FILTER (WHERE d.rank_high <= 8) AS t8
     ${FIELD_FROM} ${w.sql}
     GROUP BY 1, 2
     ORDER BY 1, 2 NULLS FIRST`,
    w.params,
  );
}

/**
 * Top-8 conversion per archetype (lib/conversion.ts): entries and top-8 finishes, under the filters and in the range,
 * at the tournaments with (nearly) full standings: CONV_MIN_PLAYERS+ players, field decks for CONV_COVERAGE+ of the
 * players, at most CONV_MAX_TOP8 top-8 finishes and a deck placed below 8th, tested once per tournament over all its
 * field decks (the owner's decision of 21 Nov 2026: scraper/metasql.py conv_cte, the same rule). A tournament reported
 * on both sites is one event (events.same_as joins the MTGTop8 twin to tcdecks'). MTGO leagues never count (no
 * standings); the Top 8 filter is ignored (it would leave only finishes).
 */
export async function conversionCounts(f: RangeFilters): Promise<Conversions> {
  const g = { ...f, top8: false };
  // From agg_field and agg_events when the range is in months; else (exact dates) the same rule here.
  if (await aggFieldFits(g, f.from, f.to)) {
    const a = aggFieldWhere(g, f.from, f.to);
    const e = aggEventsWhere(g, f.from, f.to);
    const rows = await all<ConversionCount & { events: number }>(
      `SELECT aid, SUM(decks) AS entries, COALESCE(SUM(decks) FILTER (WHERE top8), 0) AS top8,
              (SELECT COUNT(DISTINCT tk) FROM agg_events ${e.sql} AND conv) AS events
       FROM agg_field ${a.sql} AND conv
       GROUP BY aid`,
      [...e.params, ...a.params],
    );
    return conversions(rows, Number(rows[0]?.events ?? 0));
  }
  const w = fieldWhere(g, f.from, f.to);
  const rows = await all<ConversionCount & { events: number }>(
    `WITH conv AS (
       SELECT COALESCE(e.same_as, e.id) AS tk FROM decks d JOIN events e ON e.id = d.event_id
       WHERE ${IN_FIELD} AND NOT ${LEAGUE_SQL}
       GROUP BY 1
       HAVING MAX(e.players) >= CAST(? AS INTEGER) AND COUNT(*) >= CAST(? AS REAL) * MAX(e.players)
          AND COUNT(*) FILTER (WHERE d.rank_high <= 8) BETWEEN 1 AND CAST(? AS INTEGER) AND MAX(d.rank_high) > 8
     ),
     fd AS MATERIALIZED (
       SELECT d.archetype_id AS aid, d.rank_high, COALESCE(e.same_as, e.id) AS tk
       ${FIELD_FROM} ${w.sql} AND NOT ${LEAGUE_SQL} AND COALESCE(e.same_as, e.id) IN (SELECT tk FROM conv)
     )
     SELECT aid, COUNT(*) AS entries, COUNT(*) FILTER (WHERE rank_high <= 8) AS top8, (SELECT COUNT(DISTINCT tk) FROM fd) AS events
     FROM fd
     GROUP BY aid`,
    [CONV_MIN_PLAYERS, CONV_COVERAGE, CONV_MAX_TOP8, ...w.params],
  );
  return conversions(rows, Number(rows[0]?.events ?? 0));
}

// --- bans ------------------------------------------------------------------------------------

export interface Ban {
  card: string;
  oracle_id: string | null;
  change: "banned" | "unbanned";
  date: string; // YYYY-MM-DD announcement
  source: string | null;
}

export async function bans(): Promise<Ban[]> {
  return all<Ban>("SELECT card, oracle_id, change, date, source FROM bans ORDER BY date, card");
}

// --- meta overview, trends, methodology (UX redesign) ----------------------------------------

export interface SampleStats {
  decks: number;
  events: number;
  lists: number; // field decks with a card list
  top8: number; // field decks that finished top 8 (MTGO league 5-0 lists are not finishes: LEAGUE_SQL)
  leagues: number; // field decks from MTGO leagues
  mtgo: number;
  tcdecks: number; // field decks from tcdecks (the rest are MTGTop8-only)
  firstDate: string | null;
  lastDate: string | null;
}

const NO_SAMPLE: SampleStats = { decks: 0, events: 0, lists: 0, top8: 0, leagues: 0, mtgo: 0, tcdecks: 0, firstDate: null, lastDate: null };

/**
 * Size of the sample behind a view: field decks, events, card lists, top-8s, MTGO and source split. From agg_events
 * (each event's counts, or its top-8 finishes' under the Top 8 filter) under every filter and range, else the raw tables.
 */
export async function sampleStats(f: FieldFilters, from: string | null, to: string | null): Promise<SampleStats> {
  if ((await summaries()).has("agg_events")) {
    const e = aggEventsWhere(f, from, to);
    const p = e.top8 ? "t8_" : "";
    return (
      (await get<SampleStats>(
        `SELECT COALESCE(SUM(${p}decks), 0) AS decks, COUNT(*) AS events, COALESCE(SUM(${p}lists), 0) AS lists,
                COALESCE(SUM(t8_decks) FILTER (WHERE NOT league), 0) AS top8, COALESCE(SUM(${p}decks) FILTER (WHERE league), 0) AS leagues,
                COALESCE(SUM(${p}decks) FILTER (WHERE platform = 'mtgo'), 0) AS mtgo, COALESCE(SUM(${p}tcdecks), 0) AS tcdecks,
                MIN(date) AS "firstDate", MAX(date) AS "lastDate"
         FROM agg_events ${e.sql}`,
        e.params,
      )) ?? NO_SAMPLE
    );
  }
  const w = fieldWhere(f, from, to);
  return (
    (await get<SampleStats>(
      `SELECT COUNT(*) AS decks, COUNT(DISTINCT e.id) AS events, COUNT(${LIST_ID}) AS lists,
              COUNT(*) FILTER (WHERE d.rank_high <= 8 AND NOT ${LEAGUE_SQL}) AS top8, COUNT(*) FILTER (WHERE ${LEAGUE_SQL}) AS leagues,
              COUNT(*) FILTER (WHERE e.platform = 'mtgo') AS mtgo,
              COUNT(*) FILTER (WHERE d.source = 'tcdecks') AS tcdecks, MIN(e.date) AS "firstDate", MAX(e.date) AS "lastDate"
       ${FIELD_FROM} ${w.sql}`,
      w.params,
    )) ?? NO_SAMPLE
  );
}

/**
 * The health check's timed query (lib/health.ts): how long, in ms, the Premodern home page's sample totals (decks and
 * events, as sampleStats reads them from agg_events) take for the default range with no filters. One statement on
 * lib/db.ts timedProbe's own connection, uncached and outside the query gate, so its time is the database's and it
 * needs nothing else first. It works out the default range itself, as dataMonths and lib/filters.ts parseFilters do
 * (the last month with events and the `defaultMonths` before it, from the first month at the earliest), and reads it
 * as aggEventsWhere does (`YYYY-MM-01` to `YYYY-MM-31`). Stopped after `timeoutMs`.
 */
export async function rangeTotalsTimed(timeoutMs: number): Promise<number> {
  return timedProbe(
    `WITH r AS (SELECT substr(MIN(date), 1, 7) AS lo, substr(MAX(date), 1, 7) AS hi FROM events WHERE date IS NOT NULL),
          b AS (SELECT MAX(lo, strftime('%Y-%m', hi || '-01', '-' || (? - 1) || ' months')) AS from_m, hi AS to_m FROM r)
     SELECT COALESCE(SUM(a.decks), 0) AS decks, COUNT(a.id) AS events
     FROM b LEFT JOIN agg_events a ON a.date >= b.from_m || '-01' AND a.date <= b.to_m || '-31'`,
    [defaultMonths("premodern")],
    timeoutMs,
  );
}

export interface RangePlaces {
  countries: number; // distinct countries of the in-person events (only events whose name has a location)
  inPerson: number; // in-person events (paper or untagged)
  located: number; // in-person events with a country
  online: number; // MTGO events (webcam events count as paper, as in the Platform filter)
}

/** Where a range's field decks were played (home provenance line): always for the range and filters given. */
export async function rangePlaces(f: RangeFilters): Promise<RangePlaces> {
  const { from, to } = f;
  if ((await summaries()).has("agg_events")) {
    // agg_events: one row per event with field decks (under the Top 8 filter, with a top-8 finish); its platform
    // class is 'mtgo' for MTGO events only, as below.
    const e = aggEventsWhere(f, from, to);
    return (
      (await get<RangePlaces>(
        `SELECT COUNT(DISTINCT country) FILTER (WHERE platform <> 'mtgo') AS countries, COUNT(*) FILTER (WHERE platform <> 'mtgo') AS "inPerson",
                COUNT(*) FILTER (WHERE platform <> 'mtgo' AND country IS NOT NULL) AS located, COUNT(*) FILTER (WHERE platform = 'mtgo') AS online
         FROM agg_events ${e.sql}`,
        e.params,
      )) ?? { countries: 0, inPerson: 0, located: 0, online: 0 }
    );
  }
  const w = fieldWhere(f, from, to);
  // Online = MTGO only, matching fieldWhere, where the Paper filter keeps webcam events.
  const online = "e.platform = 'mtgo'";
  return (
    (await get<RangePlaces>(
      `SELECT COUNT(DISTINCT e.country) FILTER (WHERE NOT ${online} OR e.platform IS NULL) AS countries,
              COUNT(DISTINCT e.id) FILTER (WHERE e.platform IS NULL OR NOT ${online}) AS "inPerson",
              COUNT(DISTINCT e.id) FILTER (WHERE (e.platform IS NULL OR NOT ${online}) AND e.country IS NOT NULL) AS located,
              COUNT(DISTINCT e.id) FILTER (WHERE ${online}) AS online
       ${FIELD_FROM} ${w.sql}`,
      w.params,
    )) ?? { countries: 0, inPerson: 0, located: 0, online: 0 }
  );
}

/** Date of the most recent event in the database (YYYY-MM-DD; site_meta, in memory). */
export async function latestEventDate(): Promise<string | null> {
  return (await siteMeta()).latest_date;
}

export interface ArchetypeCardTotal {
  aid: number | null;
  oracle_id: string;
  name: string;
  colors: string | null;
  type_line: string | null;
  image_normal: string | null;
  main: number; // lists main-decking the card
  copies: number; // copies across all lists, main + side
  main_copies?: number; // copies across all lists, main deck only
  price: number | null; // cheapest printing (card_prices, in the requested currency)
}

/** Per archetype and card over the range's field card lists: lists main-decking it, copies, cheapest price in `cur`. */
export async function archetypeCardTotals(f: FieldFilters, from: string, to: string, cur: Currency): Promise<ArchetypeCardTotal[]> {
  const t = cardTotalsCte(f, from, to, await cardSource(f, from, to));
  return all<ArchetypeCardTotal>(
    `WITH ${t.sql}
     SELECT t.aid, t.oracle_id, c.name, c.colors, c.type_line, c.image_normal, t.main, t.copies, t.main_copies, cp.${(await priceCols(cur)).cheapest} AS price
     FROM t JOIN cards c ON c.oracle_id = t.oracle_id
     LEFT JOIN card_prices cp ON cp.oracle_id = t.oracle_id`,
    t.params,
  );
}

/**
 * CTE `t` (aid, oracle_id, main, copies, main_copies): per archetype and card over the range's field lists,
 * main-deck card rows (lists, but for a card listed twice) and copies; from agg_card_lists when the card summaries
 * cover the filters (`summary`), else over the raw tables (with a CTE `lists` before it).
 */
function cardTotalsCte(f: FieldFilters, from: string, to: string, src: CardSource): Fragment {
  if (src.kind === "summary") {
    return {
      sql: `t AS (
       SELECT aid, oracle_id, SUM(main_rows) AS main, SUM(main_copies + side_copies) AS copies, SUM(main_copies) AS main_copies
       FROM agg_card_lists WHERE ${src.w.sql} AND oracle_id IS NOT NULL GROUP BY 1, 2
     )`,
      params: src.w.params,
    };
  }
  const aw = aggDecksWhere(f, from, to);
  return {
    sql: `lists AS MATERIALIZED (SELECT a.aid, a.lid FROM agg_decks a ${aw.sql} AND a.lid IS NOT NULL),
     t AS (
       SELECT lists.aid, dc.oracle_id, COUNT(*) FILTER (WHERE dc.board = 'main') AS main, SUM(dc.qty) AS copies,
              COALESCE(SUM(dc.qty) FILTER (WHERE dc.board = 'main'), 0) AS main_copies
       FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid
       WHERE dc.oracle_id IS NOT NULL
       GROUP BY 1, 2
     )`,
    params: aw.params,
  };
}

export interface ArchetypeExtraRow {
  aid: number | null;
  lists: number;
  sig_name: string | null;
  sig_image: string | null;
  colors: string | null; // colours of the non-land cards in 40%+ of the lists, run together
  heavy: string | null; // colours with 4+ main-deck copies per list of non-land cards (Old School's rule)
  med_lo: number; // the middle list price (the lower of the two middle ones for an even count)
  med_hi: number;
}

/**
 * Per archetype in the range: what lib/meta-overview.ts archetypeExtras works out from the card totals
 * and list prices (signature card, colours, median list price), in SQL over the summary
 * tables; null when they cannot answer (a filter the card summaries do not cover: cardSource, a schema loaded
 * without them).
 * The arithmetic is the same (double precision, same operations), and so is the order among equal signature
 * candidates (more main-deck lists, then the name in code-point order), so both give the same card.
 * One query (and one cached result, lib/db.ts) for every currency (lib/currency.ts CURRENCIES): only the median list
 * price depends on it, and its sort is cheap beside the card totals, so a view in another currency (a crawler tries
 * them all) asks nothing more. `p` has a row per list and currency; the result, one per archetype and currency.
 * For a preset range, win_arch has these figures (archetypeExtraRowsIn); its colour rules are this query's, as
 * scraper/metasql.py COLOR_RULE, HEAVY_LAND and HEAVY_MIN (the same text; scraper/tests/test_metasql_tables.py checks).
 */
export async function archetypeExtraRows(f: FieldFilters, from: string, to: string, cur: Currency): Promise<ArchetypeExtraRow[] | null> {
  const win = await windowOf(f, from, to);
  if (win && (await windowRow(win))) return archetypeExtraRowsIn(win, f, from, to, cur);
  const src = await cardSource(f, from, to);
  if (src.kind === "raw") return null;
  const t = cardTotalsCte(f, from, to, src);
  const aw = aggDecksWhere(f, from, to);
  // Per currency, its agg_lists column (priceCols: identifiers, never values) and its key as a parameter.
  const aggCols = await Promise.all(CURRENCIES.map(async (c) => ({ key: c.key, col: `${(await priceCols(c.key)).agg}_cheapest` })));
  const keys = aggCols.map((c) => c.key);
  // Archetype ids are positive: COALESCE(aid, -1) AS ak keys unclassified decks with plain column joins so SQLite
  // builds covering automatic indexes instead of nested loops. Materialize `t`, `cc`, `n`, `fm`, `x` so card-level
  // checks and totals run once instead of per-branch.
  const rows = await all<ArchetypeExtraRow & { cur: string }>(
    `WITH t0 AS (${t.sql.replace(/^t AS \(([\s\S]*)\)$/, "$1")}),
     t AS MATERIALIZED (SELECT COALESCE(aid, -1) AS ak, aid, oracle_id, main, copies, main_copies FROM t0),
     lists AS MATERIALIZED (SELECT COALESCE(a.aid, -1) AS ak, a.aid, a.lid FROM agg_decks a ${aw.sql} AND a.lid IS NOT NULL),
     la AS MATERIALIZED (SELECT lists.ak, lists.aid, ${aggCols.map((c) => `a.${c.col}`).join(", ")} FROM lists JOIN agg_lists a ON a.lid = lists.lid),
     p AS MATERIALIZED (${aggCols.map((c) => `SELECT ak, aid, ? AS cur, ${c.col} AS price FROM la`).join(" UNION ALL ")}),
     n AS MATERIALIZED (SELECT ak, aid, COUNT(*) AS n FROM la GROUP BY ak, aid),
     tl AS (SELECT CAST(MAX(COUNT(*), 1) AS REAL) AS tl FROM la),
     cc AS MATERIALIZED (
       SELECT oracle_id, name, colors, type_line, image_normal, instr(COALESCE(type_line, ''), 'Land') = 0 AS non_land
       FROM cards WHERE oracle_id IN (SELECT DISTINCT oracle_id FROM t)
     ),
     fm AS MATERIALIZED (SELECT oracle_id, SUM(main) AS fm FROM t GROUP BY oracle_id),
     x AS MATERIALIZED (
       SELECT t.ak, t.aid, CAST(t.main AS REAL) AS main, CAST(t.copies AS REAL) AS copies, CAST(t.main_copies AS REAL) AS main_copies, cc.name,
              cc.colors, cc.type_line, cc.non_land, cc.image_normal, CAST(n.n AS REAL) AS n, CAST(fm.fm AS REAL) AS fm
       FROM t CROSS JOIN cc ON cc.oracle_id = t.oracle_id CROSS JOIN n ON n.ak = t.ak CROSS JOIN fm ON fm.oracle_id = t.oracle_id
     ),
     sig0 AS (
       SELECT ak, name, image_normal,
              row_number() OVER (
                PARTITION BY ak
                ORDER BY main / n - fm / (SELECT tl FROM tl) DESC, main DESC, name COLLATE BINARY
              ) AS rn
       FROM x
       WHERE main > 0 AND CASE WHEN name LIKE 'Snow-Covered %' THEN substr(name, 14) ELSE name END NOT IN ('Plains', 'Island', 'Swamp', 'Mountain', 'Forest') -- lib/cards.ts isBasicName
     ),
     sig AS (SELECT ak, name, image_normal FROM sig0 WHERE rn = 1),
     agg AS (
       SELECT ak, aid, CAST(MIN(n) AS INTEGER) AS lists,
              group_concat(colors, '') FILTER (WHERE main / n >= 0.4 AND colors <> '' AND instr(COALESCE(type_line, ''), 'Land') = 0) AS colors
       FROM x GROUP BY ak, aid
     ),
     v(ch) AS (VALUES ('W'), ('U'), ('B'), ('R'), ('G')),
     hw AS (
       SELECT ak, v.ch, SUM(main_copies / n) AS w
       FROM x CROSS JOIN v
       WHERE non_land AND instr(COALESCE(colors, ''), v.ch) > 0
       GROUP BY ak, v.ch
     ),
     heavy AS (SELECT ak, group_concat(ch, '') AS heavy FROM hw WHERE w >= 4 GROUP BY ak),
     med AS (
       SELECT ak, cur, MIN(price) FILTER (WHERE rn = (cnt + 1) / 2) AS lo, MIN(price) FILTER (WHERE rn = cnt / 2 + 1) AS hi
       FROM (SELECT ak, cur, price, row_number() OVER (PARTITION BY ak, cur ORDER BY price) AS rn, COUNT(*) OVER (PARTITION BY ak, cur) AS cnt FROM p) r
       GROUP BY ak, cur
     )
     SELECT agg.aid, med.cur, agg.lists, sig.name AS sig_name, sig.image_normal AS sig_image, agg.colors, heavy.heavy, med.lo AS med_lo, med.hi AS med_hi
     FROM agg
     JOIN med ON med.ak = agg.ak
     LEFT JOIN sig ON sig.ak = agg.ak
     LEFT JOIN heavy ON heavy.ak = agg.ak`,
    [...t.params, ...aw.params, ...keys],
  );
  return rows.filter((r) => r.cur === cur);
}

/**
 * archetypeExtraRows for a window of the window tables: reads precomputed lists, signature card, colours and median
 * prices directly from win_arch (falling back to agg_card_lists for sig_name/sig_image on pre-rollout snapshots).
 */
async function archetypeExtraRowsIn(win: Window, f: FieldFilters, from: string, to: string, cur: Currency): Promise<ArchetypeExtraRow[]> {
  const ww = windowWhere(win);
  const a = (await priceCols(cur)).agg; // the med_lo_<a> / med_hi_<a> columns: identifiers, never values
  if (await hasColumn("win_arch", "sig_name")) {
    return all<ArchetypeExtraRow>(
      `SELECT aid, lists, sig_name, sig_image, colors, heavy, med_lo_${a} AS med_lo, med_hi_${a} AS med_hi
       FROM win_arch WHERE ${ww.sql}`,
      ww.params,
    );
  }
  const w = cardSummaryWhere(f, from, to)!; // windowOf: whole months, platform and Top 8 only
  return all<ArchetypeExtraRow>(
    `WITH wa AS MATERIALIZED (SELECT COALESCE(aid, -1) AS ak, * FROM win_arch WHERE ${ww.sql}),
     tl AS (SELECT CAST(MAX(lists, 1) AS REAL) AS tl FROM win_field WHERE ${ww.sql}),
     t AS MATERIALIZED (SELECT COALESCE(aid, -1) AS ak, aid, oracle_id, SUM(main_rows) AS main FROM agg_card_lists WHERE ${w.sql} AND oracle_id IS NOT NULL AND main_rows > 0 GROUP BY 1, 2, 3),
     fm AS MATERIALIZED (SELECT oracle_id, CAST(main_rows AS REAL) AS fm FROM win_cards WHERE ${ww.sql}),
     sig0 AS (
       SELECT t.ak, c.name, c.image_normal,
              row_number() OVER (
                PARTITION BY t.ak
                ORDER BY CAST(t.main AS REAL) / CAST(wa.lists AS REAL) - fm.fm / (SELECT tl FROM tl) DESC, CAST(t.main AS REAL) DESC, c.name COLLATE BINARY
              ) AS rn
       FROM t CROSS JOIN cards c ON c.oracle_id = t.oracle_id CROSS JOIN wa ON wa.ak = t.ak CROSS JOIN fm ON fm.oracle_id = t.oracle_id
       WHERE CASE WHEN c.name LIKE 'Snow-Covered %' THEN substr(c.name, 14) ELSE c.name END NOT IN ('Plains', 'Island', 'Swamp', 'Mountain', 'Forest') -- lib/cards.ts isBasicName
     ),
     sig AS (SELECT ak, name, image_normal FROM sig0 WHERE rn = 1)
     SELECT wa.aid, wa.lists, sig.name AS sig_name, sig.image_normal AS sig_image, wa.colors, wa.heavy, wa.med_lo_${a} AS med_lo, wa.med_hi_${a} AS med_hi
     FROM wa LEFT JOIN sig ON sig.ak = wa.ak`,
    [...ww.params, ...ww.params, ...w.params, ...ww.params],
  );
}

/** archetypeExtras for a range: from the summary tables when they answer, else from the card totals and list prices. */
export async function archetypeExtrasIn(
  f: FieldFilters,
  from: string,
  to: string,
  cur: Currency,
  colorRule: "inclusion" | "copies" = "inclusion",
): Promise<Map<string, ArchetypeExtras>> {
  const rows = await archetypeExtraRows(f, from, to, cur);
  if (rows) return extrasFrom(rows, colorRule);
  const [t, p] = await Promise.all([archetypeCardTotals(f, from, to, cur), deckPricesCheapest(f, from, to, cur)]);
  return archetypeExtras(t, p, colorRule);
}

/** How every field deck got its archetype (decks.archetype_method), all time. */
export async function classificationCounts(): Promise<{ method: string | null; n: number }[]> {
  return all<{ method: string | null; n: number }>(
    `SELECT archetype_method AS method, COUNT(*) AS n FROM decks WHERE in_field GROUP BY 1 ORDER BY n DESC`,
  );
}

// --- regions -------------------------------------------------------------------------------------

/** Countries with events (events.country, twins folded), most events first (site_meta, in memory). */
export async function countries(): Promise<{ country: string; events: number }[]> {
  return (await siteMeta()).countries.map((c) => ({ ...c }));
}

/** Old School rule sets (events.ruleset) with field decks in the range, under the other filters: from agg_events when loaded. */
export async function rulesets(f: FieldFilters, from: string, to: string): Promise<{ ruleset: string; n: number }[]> {
  if ((await summaries()).has("agg_events")) {
    // Per event, its field decks, or (the Top 8 filter, a filter on decks) its top-8 finishes.
    const e = aggEventsWhere({ ...f, rules: null }, from, to);
    return all<{ ruleset: string; n: number }>(
      `SELECT ruleset, SUM(${e.top8 ? "t8_decks" : "decks"}) AS n FROM agg_events ${e.sql} AND ruleset IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`,
      e.params,
    );
  }
  const w = fieldWhere({ ...f, rules: null }, from, to);
  return all<{ ruleset: string; n: number }>(
    `SELECT e.ruleset, COUNT(*) AS n ${FIELD_FROM} ${w.sql} AND e.ruleset IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`,
    w.params,
  );
}

/** Per country and archetype in the range: field decks (agg_field when it answers: aggFieldFits). */
export async function countryCounts(f: RangeFilters): Promise<{ country: string; aid: number | null; n: number }[]> {
  const g = { ...f, country: null };
  if (await aggFieldFits(g, f.from, f.to)) {
    const a = aggFieldWhere(g, f.from, f.to);
    return all(
      `SELECT country, aid, SUM(decks) AS n FROM agg_field ${a.sql} AND country IS NOT NULL
       GROUP BY 1, 2 ORDER BY 1, 3 DESC`,
      a.params,
    );
  }
  const w = fieldWhere(g, f.from, f.to);
  return all(
    `SELECT e.country, d.archetype_id AS aid, COUNT(*) AS n
     ${FIELD_FROM} ${w.sql} AND e.country IS NOT NULL
     GROUP BY 1, 2 ORDER BY 1, 3 DESC`,
    w.params,
  );
}

