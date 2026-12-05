// The raw-table reference for lib/__tests__/summary-parity.test.ts: the queries the site ran before the precomputed
// tables (agg_decks, card_keys, site_meta, agg_hosers, agg_matchups, agg_tournaments, agg_typical, the card summaries'
// rule set and league, card_rules, and the X-points tables), over decks, events, matches, deck_cards and the price rows
// only, kept here once the site's own fallbacks were deleted (rulesetCards attaches the Premodern SQLite file for
// cm_prices). Each gives what the site function of the same name gives, so the test compares the two on a metasql-built
// database. Not site code: nothing outside the parity test imports it.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Board } from "../../cards";
import { NOT_BASIC_SQL } from "../../cards";
import type { Currency } from "../../currency";
import { all, allIn, get, metaDir } from "../../db";
import type { GameFormat } from "../../formats";
import {
  aggFieldWhere,
  aidWhere,
  CARD_KEY,
  cardSource,
  FIELD_FROM,
  fieldConditions,
  fieldWhere,
  hasColumn,
  LEAGUE_SQL,
  LIST_ID,
  NO_FILTERS,
  priceCols,
  type FieldFilters,
  type RangeFilters,
} from "../../queries/sql";
import { MAIN_MIN, ORIGINAL_SETS, SUMMER_MAGIC } from "../../rulesets";
import { conversions, CONV_COVERAGE, CONV_MAX_TOP8, CONV_MIN_PLAYERS } from "../../conversion";
import { slugify } from "../../slug";

/** Per list (deck id): cheapest, original, missing in `cur`, added up from deck_cards (lib/queries/sql.ts LIST_TOTALS). */
async function totals(listsCte: string, cur: Currency): Promise<string> {
  const pc = await priceCols(cur);
  return `totals AS (
    SELECT dc.deck_id AS lid,
           COALESCE(SUM(dc.qty * cp.${pc.cheapest}), 0) AS cheapest,
           COALESCE(SUM(dc.qty * cp.${pc.original}), 0) AS original,
           COUNT(*) FILTER (WHERE cp.${pc.cheapest} IS NULL) AS missing,
           COUNT(*) FILTER (WHERE cp.${pc.original} IS NULL) AS missing_original
    FROM deck_cards dc LEFT JOIN card_prices cp ON cp.oracle_id = dc.oracle_id
    WHERE dc.deck_id IN (SELECT lid FROM ${listsCte} WHERE lid IS NOT NULL)
    GROUP BY dc.deck_id
  )`;
}

/** The card filter's condition on deck_cards for a set of card keys. */
function keyCondition(keys: string[]): { sql: string; params: string[] } {
  const oids = keys.filter((k) => !k.startsWith("raw:"));
  const raws = keys.filter((k) => k.startsWith("raw:")).map((k) => k.slice(4));
  const parts: string[] = [];
  const params: string[] = [];
  if (oids.length) {
    parts.push("dc.oracle_id IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(oids));
  }
  if (raws.length) {
    parts.push("(dc.oracle_id IS NULL AND dc.raw_name IN (SELECT value FROM json_each(?)))");
    params.push(JSON.stringify(raws));
  }
  return { sql: parts.length ? `(${parts.join(" OR ")})` : "FALSE", params };
}

export async function topFinishes(f: FieldFilters, from: string, to: string, minPlayers: number, cur: Currency) {
  const w = fieldWhere(f, from, to);
  return all(
    `WITH lists AS (
       SELECT d.id, d.url, d.source, e.date, e.name AS event, e.url AS event_url, e.players, d.player, d.rank_text,
              d.rank_high, d.rank_low, d.archetype_id, a.name AS archetype, ${LIST_ID} AS lid
       ${FIELD_FROM} LEFT JOIN archetypes a ON a.id = d.archetype_id
       ${w.sql} AND d.rank_high <= 8 AND e.players >= ?
     ), ${await totals("lists", cur)}
     SELECT lists.*, totals.cheapest, totals.missing
     FROM lists LEFT JOIN totals ON totals.lid = lists.lid
     ORDER BY lists.date DESC, lists.event, lists.rank_low, lists.id`,
    [...w.params, minPlayers],
  );
}

export async function listColors(lids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!lids.length) return out;
  const rows = await all<{ lid: number; colors: string | null }>(
    `SELECT dc.deck_id AS lid, group_concat(DISTINCT c.colors) AS colors
     FROM deck_cards dc JOIN cards c ON c.oracle_id = dc.oracle_id
     WHERE dc.deck_id IN (SELECT value FROM json_each(?)) AND dc.board = 'main' AND COALESCE(c.type_line, '') NOT LIKE '%Land%'
     GROUP BY dc.deck_id`,
    [JSON.stringify(lids)],
  );
  for (const r of rows) out.set(Number(r.lid), [..."WUBRG"].filter((c) => (r.colors ?? "").includes(c)).join(""));
  return out;
}

export async function fieldListPrices(f: FieldFilters, from: string | null, to: string | null, cur: Currency) {
  const w = fieldWhere(f, from, to);
  return all<{ aid: number | null; lid: number } & Record<string, unknown>>(
    `WITH lists AS (
       SELECT d.id, d.url, d.source, d.archetype_id AS aid, ${LIST_ID} AS lid, e.date, e.name AS event, e.id AS event_id, e.players,
              d.player, d.rank_text, d.rank_high
       ${FIELD_FROM} ${w.sql}
     ), ${await totals("lists", cur)}
     SELECT lists.*, totals.cheapest, totals.original, totals.missing, totals.missing_original
     FROM lists JOIN totals ON totals.lid = lists.lid
     ORDER BY lists.date DESC, lists.id`,
    w.params,
  );
}

/** Which lists (deck ids) of the format match a card filter, from deck_cards. */
export async function listsMatching(withKeys: string[], withoutKeys: string[], match: "all" | "any", board: Board | null) {
  if (!withKeys.length && !withoutKeys.length) return { active: false, test: () => true };
  const w = keyCondition(withKeys);
  const x = keyCondition(withoutKeys);
  const [withRows, withoutRows] = await Promise.all([
    withKeys.length
      ? all<{ lid: number }>(
          `SELECT dc.deck_id AS lid FROM deck_cards dc WHERE ${w.sql}${board ? " AND dc.board = ?" : ""}
           GROUP BY dc.deck_id HAVING COUNT(DISTINCT ${CARD_KEY}) >= ?`,
          [...w.params, ...(board ? [board] : []), match === "any" ? 1 : withKeys.length],
        )
      : null,
    withoutKeys.length ? all<{ lid: number }>(`SELECT DISTINCT dc.deck_id AS lid FROM deck_cards dc WHERE ${x.sql}`, x.params) : [],
  ]);
  const yes = withRows ? new Set(withRows.map((r) => Number(r.lid))) : null;
  const no = new Set(withoutRows.map((r) => Number(r.lid)));
  return { active: true, test: (lid: number | null) => lid !== null && (yes === null || yes.has(lid)) && !no.has(lid) };
}

/** The deck search: every list's price, the matcher, the page cut here. */
export async function deckSearch(
  f: RangeFilters,
  t: { withKeys: string[]; withoutKeys: string[]; match: "all" | "any"; board: Board | null },
  page: number,
  perPage: number,
  cur: Currency,
) {
  const [lists, m] = await Promise.all([fieldListPrices(f, f.from, f.to, cur), listsMatching(t.withKeys, t.withoutKeys, t.match, t.board)]);
  const matching = lists.filter((l) => m.test(l.lid));
  const pages = Math.max(1, Math.ceil(matching.length / perPage));
  const at = Math.min(Math.max(1, page), pages);
  const by = new Map<number | null, number>();
  for (const l of matching) by.set(l.aid, (by.get(l.aid) ?? 0) + 1);
  return {
    total: matching.length,
    pages,
    page: at,
    rows: matching.slice((at - 1) * perPage, at * perPage),
    byArch: [...by].sort((a, b) => b[1] - a[1]).map(([aid, n]) => ({ aid, n })),
  };
}

export async function archetypeCostDrivers(f: FieldFilters, from: string, to: string, cur: Currency) {
  const w = fieldWhere(f, from, to);
  const col = (await priceCols(cur)).cheapest;
  // lib/queries/sql.ts NEAR_MEDIAN_LISTS with MEDIAN_SPREAD 0.25 and BAND_SLACK 0.005 (lib/evolution.ts).
  return all(
    `WITH lists AS MATERIALIZED (SELECT d.archetype_id AS aid, ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql} AND ${LIST_ID} IS NOT NULL),
     priced AS (
       SELECT lists.aid, lists.lid, t.price FROM lists JOIN (
         SELECT dc.deck_id AS lid, COALESCE(SUM(dc.qty * cp.${col} ORDER BY dc.board, dc.raw_name), 0) AS price
         FROM deck_cards dc LEFT JOIN card_prices cp ON cp.oracle_id = dc.oracle_id
         WHERE dc.deck_id IN (SELECT lid FROM lists) GROUP BY dc.deck_id) t ON t.lid = lists.lid
     ),
     mid AS (
       SELECT ak, MIN(price) FILTER (WHERE rn = (n + 1) / 2) AS lower, MIN(price) FILTER (WHERE rn = n / 2 + 1) AS upper
       FROM (SELECT COALESCE(aid, -1) AS ak, price, row_number() OVER w AS rn, COUNT(*) OVER (PARTITION BY COALESCE(aid, -1)) AS n
             FROM priced WINDOW w AS (PARTITION BY COALESCE(aid, -1) ORDER BY price)) r
       GROUP BY ak
     ),
     band AS (
       SELECT ak, MIN((lower + upper) / 2.0 * 0.75, lower) - 0.005 AS lo, MAX((lower + upper) / 2.0 * 1.25, upper) + 0.005 AS hi FROM mid
     ),
     typical AS (SELECT p.aid, p.lid, p.price FROM priced p JOIN band ON band.ak = COALESCE(p.aid, -1) WHERE p.price BETWEEN band.lo AND band.hi),
     totals AS (SELECT COALESCE(aid, -1) AS ak, SUM(price) AS total FROM typical GROUP BY 1),
     costs AS (
       SELECT typical.aid, dc.oracle_id, SUM(dc.qty * cp.${col}) AS price
       FROM typical JOIN deck_cards dc ON dc.deck_id = typical.lid JOIN card_prices cp ON cp.oracle_id = dc.oracle_id
       WHERE cp.${col} IS NOT NULL
       GROUP BY typical.aid, dc.oracle_id
     ),
     ranked AS (SELECT aid, oracle_id, price, ROW_NUMBER() OVER (PARTITION BY aid ORDER BY price DESC) AS rn FROM costs)
     SELECT ranked.aid, ranked.oracle_id, c.name, ranked.price, totals.total
     FROM ranked JOIN cards c ON c.oracle_id = ranked.oracle_id JOIN totals ON totals.ak = COALESCE(ranked.aid, -1)
     WHERE rn = 1`,
    w.params,
  );
}

/** The card's lists per list (deck id): copies main deck and sideboard. */
const CARD_HITS = `SELECT dc.deck_id AS lid, SUM(dc.qty) FILTER (WHERE dc.board = 'main') AS main,
                          SUM(dc.qty) FILTER (WHERE dc.board = 'side') AS side
                   FROM deck_cards dc WHERE dc.oracle_id = ? GROUP BY dc.deck_id`;

export async function cardFinishes(oracleId: string, f: RangeFilters, top8: boolean, cur: Currency) {
  const w = fieldWhere(f, f.from, f.to);
  return all(
    `WITH hit AS (${CARD_HITS}),
     lists AS (
       SELECT d.id, d.id AS deck_id, d.url, d.source, e.date, e.name AS event, e.url AS event_url, e.players, d.player, d.rank_text,
              d.rank_high, d.rank_low, d.archetype_id, a.name AS archetype, ${LIST_ID} AS lid
       ${FIELD_FROM} LEFT JOIN archetypes a ON a.id = d.archetype_id
       ${w.sql}${top8 ? " AND d.rank_high <= 8" : ""}
     ), ${await totals("lists", cur)}
     SELECT lists.*, totals.cheapest, totals.missing, hit.main, hit.side
     FROM lists JOIN hit ON hit.lid = lists.lid LEFT JOIN totals ON totals.lid = lists.lid
     ORDER BY lists.date DESC, lists.event, lists.rank_low, lists.id`,
    [oracleId, ...w.params],
  );
}

export async function cardMonthly(oracleId: string, f: FieldFilters, from: string, to: string) {
  const w = fieldWhere(f, from, to);
  return all(
    `WITH lists AS (SELECT substr(e.date, 1, 7) AS month, ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql}),
     hit AS (${CARD_HITS})
     SELECT lists.month, COUNT(lists.lid) AS lists, COUNT(hit.lid) AS playing, COUNT(hit.main) AS main
     FROM lists LEFT JOIN hit ON hit.lid = lists.lid
     GROUP BY lists.month ORDER BY lists.month`,
    [...w.params, oracleId],
  );
}

export async function cardArchetypeUse(oracleId: string, f: RangeFilters) {
  const w = fieldWhere(f, f.from, f.to);
  return all(
    `WITH lists AS (SELECT d.archetype_id AS aid, ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql}),
     hit AS (${CARD_HITS})
     SELECT lists.aid, COUNT(*) AS decks, COUNT(lists.lid) AS lists, COUNT(hit.lid) AS playing,
            COUNT(hit.main) AS main, COUNT(hit.side) AS side,
            COALESCE(SUM(hit.main), 0) AS main_copies, COALESCE(SUM(hit.side), 0) AS side_copies
     FROM lists LEFT JOIN hit ON hit.lid = lists.lid
     GROUP BY lists.aid ORDER BY COUNT(hit.lid) DESC, COUNT(*) DESC`,
    [...w.params, oracleId],
  );
}

/** As the site had it: the card's lists from deck_cards; the field's counts from the summaries when they cover the filters. */
export async function coPlayed(oracleId: string, f: RangeFilters, limit = 10) {
  const { from, to } = f;
  const w = fieldWhere(f, from, to);
  const src = await cardSource(f, from, to);
  const a = aggFieldWhere(f, from, to);
  const fieldLists =
    src.kind === "summary" ? { sql: `SELECT COALESCE(SUM(lists), 0) FROM agg_field ${a.sql}`, params: a.params } : { sql: "SELECT COUNT(lid) FROM lists", params: [] };
  const fieldPlays =
    src.kind === "summary"
      ? { sql: `SELECT oracle_id, SUM(main) AS n FROM agg_card_month WHERE ${src.w.sql} AND main > 0 AND oracle_id IN (SELECT oracle_id FROM co) GROUP BY oracle_id`, params: src.w.params }
      : {
          sql: `SELECT dc.oracle_id, COUNT(DISTINCT dc.deck_id) AS n FROM deck_cards dc
                WHERE dc.deck_id IN (SELECT lid FROM lists) AND dc.board = 'main' AND dc.oracle_id IN (SELECT oracle_id FROM co)
                GROUP BY dc.oracle_id`,
          params: [],
        };
  return all(
    `WITH lists AS MATERIALIZED (SELECT ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql}),
     hit AS MATERIALIZED (SELECT DISTINCT dc.deck_id AS lid FROM deck_cards dc JOIN lists ON lists.lid = dc.deck_id
                          WHERE dc.oracle_id = ? AND dc.board = 'main'),
     n AS (SELECT (SELECT COUNT(*) FROM hit) AS card_lists, (${fieldLists.sql}) AS lists),
     co AS (SELECT dc.oracle_id, COUNT(DISTINCT dc.deck_id) AS n FROM deck_cards dc
            WHERE dc.deck_id IN (SELECT lid FROM hit) AND dc.board = 'main' AND dc.oracle_id IS NOT NULL AND dc.oracle_id <> ?
            GROUP BY dc.oracle_id),
     fld AS (${fieldPlays.sql})
     SELECT co.oracle_id, c.name, c.image_normal, co.n AS with_n, fld.n AS field_n, n.card_lists, n.lists
     FROM co JOIN fld ON fld.oracle_id = co.oracle_id JOIN cards c ON c.oracle_id = co.oracle_id CROSS JOIN n
     WHERE ${NOT_BASIC_SQL} AND co.n * 5 >= n.card_lists
     ORDER BY co.n * 1.0 / NULLIF(n.card_lists, 0) - fld.n * 1.0 / NULLIF(n.lists, 0) DESC, co.n DESC, co.oracle_id
     LIMIT ?`,
    [...w.params, oracleId, ...fieldLists.params, oracleId, ...fieldPlays.params, limit],
  );
}

export async function coPlayedInArchetypes(oracleId: string, f: RangeFilters, limit = 10) {
  const w = fieldWhere(f, f.from, f.to);
  return all(
    `WITH lists AS MATERIALIZED (SELECT COALESCE(d.archetype_id, -1) AS ak, ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql} AND ${LIST_ID} IS NOT NULL),
     hitall AS MATERIALIZED (
       SELECT DISTINCT lists.ak, lists.lid FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid WHERE dc.oracle_id = ? AND dc.board = 'main'
     ),
     base AS MATERIALIZED (SELECT lists.ak, lists.lid FROM lists WHERE lists.ak IN (SELECT ak FROM hitall) AND lists.lid NOT IN (SELECT lid FROM hitall)),
     arch AS (SELECT ak, COUNT(*) AS n FROM base GROUP BY ak),
     hit AS MATERIALIZED (SELECT * FROM hitall WHERE ak IN (SELECT ak FROM arch)),
     mix AS (SELECT ak, COUNT(*) AS n FROM hit GROUP BY ak),
     n AS (SELECT (SELECT COUNT(*) FROM hit) AS card_lists, (SELECT COUNT(*) FROM base) AS base_lists),
     co AS (SELECT dc.oracle_id, COUNT(DISTINCT dc.deck_id) AS n FROM deck_cards dc JOIN hit ON hit.lid = dc.deck_id
            WHERE dc.board = 'main' AND dc.oracle_id IS NOT NULL AND dc.oracle_id <> ? GROUP BY dc.oracle_id),
     br AS (SELECT base.ak, dc.oracle_id, COUNT(DISTINCT dc.deck_id) AS n FROM deck_cards dc JOIN base ON base.lid = dc.deck_id
            WHERE dc.board = 'main' AND dc.oracle_id IN (SELECT oracle_id FROM co) GROUP BY base.ak, dc.oracle_id),
     exp AS (SELECT br.oracle_id, SUM(mix.n * br.n * 1.0 / arch.n) AS e FROM br JOIN mix ON mix.ak = br.ak JOIN arch ON arch.ak = br.ak GROUP BY br.oracle_id)
     SELECT co.oracle_id, c.name, c.image_normal, co.n AS with_n, n.card_lists, COALESCE(exp.e, 0) AS expected, n.base_lists
     FROM co JOIN cards c ON c.oracle_id = co.oracle_id LEFT JOIN exp ON exp.oracle_id = co.oracle_id CROSS JOIN n
     WHERE ${NOT_BASIC_SQL} AND co.n * 5 >= n.card_lists
     ORDER BY (co.n - COALESCE(exp.e, 0)) * 1.0 / NULLIF(n.card_lists, 0) DESC, co.n DESC, co.oracle_id
     LIMIT ?`,
    [...w.params, oracleId, oracleId, limit],
  );
}

export async function cardRecords(oracleId: string, f: FieldFilters, from: string | null, to: string | null) {
  const w = fieldWhere(f, from, to);
  const row = await get<{ w1: number; l1: number; w0: number; l0: number; decks: number; playing: number }>(
    `WITH rec AS (
       SELECT d.id, d.wins, d.losses, EXISTS (SELECT 1 FROM deck_cards dc WHERE dc.deck_id = d.id AND dc.oracle_id = ?) AS plays
       ${FIELD_FROM} ${w.sql} AND d.wins IS NOT NULL AND e.all_records = 1
     )
     SELECT COALESCE(SUM(wins) FILTER (WHERE plays), 0) AS w1, COALESCE(SUM(losses) FILTER (WHERE plays), 0) AS l1,
            COALESCE(SUM(wins) FILTER (WHERE NOT plays), 0) AS w0, COALESCE(SUM(losses) FILTER (WHERE NOT plays), 0) AS l0,
            COUNT(*) AS decks, COUNT(*) FILTER (WHERE plays) AS playing
     FROM rec`,
    [oracleId, ...w.params],
  );
  if (!row || !row.decks) return null;
  return { with: { wins: row.w1, losses: row.l1 }, without: { wins: row.w0, losses: row.l0 }, decks: row.decks, playing: row.playing };
}

export async function hoserUseByArchetype(f: RangeFilters, hosers: { tag: string; name: string }[]) {
  const w = fieldWhere(f, f.from, f.to);
  const lists = `SELECT d.archetype_id AS aid, ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql} AND ${LIST_ID} IS NOT NULL`;
  const [counts, rows] = await Promise.all([
    all<{ aid: number | null; lists: number }>(`SELECT aid, COUNT(*) AS lists FROM (${lists}) l GROUP BY aid`, w.params),
    all<{ aid: number | null } & Record<string, unknown>>(
      `WITH h AS (
         SELECT json_extract(j.value, '$.tag') AS tag, c.oracle_id, c.name
         FROM json_each(?) j JOIN cards c ON lower(c.name) = lower(json_extract(j.value, '$.name'))
       ),
       lists AS MATERIALIZED (${lists}),
       u AS MATERIALIZED (
         SELECT DISTINCT lists.aid, h.tag, h.name, dc.board, dc.deck_id
         FROM deck_cards dc JOIN h ON h.oracle_id = dc.oracle_id JOIN lists ON lists.lid = dc.deck_id
       )
       SELECT aid, tag, name,
              COUNT(DISTINCT deck_id) FILTER (WHERE board = 'side') AS side,
              COUNT(DISTINCT deck_id) FILTER (WHERE board = 'main') AS main,
              COUNT(DISTINCT deck_id) AS any
       FROM u GROUP BY aid, tag, name
       UNION ALL
       SELECT aid, tag, NULL AS name,
              COUNT(DISTINCT deck_id) FILTER (WHERE board = 'side') AS side,
              COUNT(DISTINCT deck_id) FILTER (WHERE board = 'main') AS main,
              COUNT(DISTINCT deck_id) AS any
       FROM u GROUP BY aid, tag`,
      [JSON.stringify(hosers.map((x) => ({ tag: x.tag, name: x.name }))), ...w.params],
    ),
  ]);
  const by = new Map<number | null, { aid: number | null; lists: number; uses: Record<string, unknown>[] }>(counts.map((c) => [c.aid, { aid: c.aid, lists: c.lists, uses: [] }]));
  for (const { aid, ...u } of rows) by.get(aid)?.uses.push(u);
  return [...by.values()];
}

/** lib/builder-queries.ts mainRows. */
export async function mainRows(aid: number, f: RangeFilters) {
  const w = fieldWhere(f, f.from, f.to);
  return all(
    `WITH lists AS MATERIALIZED (SELECT DISTINCT ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql} AND d.archetype_id = ? AND ${LIST_ID} IS NOT NULL)
     SELECT dc.deck_id AS lid, ${CARD_KEY} AS key, SUM(dc.qty) AS qty
     FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid AND dc.board = 'main'
     GROUP BY 1, 2`,
    [...w.params, aid],
  );
}

/** cardBySlug's card: the first card by name whose name slugifies to `slug` (lib/slug.ts). */
export async function cardBySlugId(slug: string): Promise<string | undefined> {
  return (await all<{ oracle_id: string; name: string }>("SELECT oracle_id, name FROM cards ORDER BY name")).find((c) => slugify(c.name) === slug)?.oracle_id;
}

/** site_meta's facts, from events and card_prices. */
export async function siteFacts(fmt: GameFormat) {
  const [range, newest, eur, usd, countries] = await Promise.all([
    allIn<{ lo: string | null; hi: string | null; latest: string | null }>(
      fmt,
      "SELECT substr(MIN(date), 1, 7) AS lo, substr(MAX(date), 1, 7) AS hi, MAX(date) AS latest FROM events WHERE date IS NOT NULL",
    ),
    allIn<{ source: string; date: string }>(
      fmt,
      "SELECT source, MAX(date) AS date FROM events WHERE date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' GROUP BY source ORDER BY source",
    ),
    allIn<{ d: string | null }>(fmt, "SELECT MAX(date) AS d FROM card_prices"),
    allIn<{ d: string | null }>(fmt, "SELECT MAX(usd_date) AS d FROM card_prices"),
    allIn<{ country: string; events: number }>(
      fmt,
      "SELECT country, COUNT(*) AS events FROM events WHERE country IS NOT NULL AND same_as IS NULL GROUP BY 1 ORDER BY 2 DESC, 1",
    ),
  ]);
  return { range: range[0], newest, priceEur: eur[0]?.d ?? null, priceUsd: usd[0]?.d ?? null, countries };
}

/** searchableCards and mostPlayedCardNames, from agg_card_lists (the table they read before agg_card_month). */
export async function searchableCards(fmt: GameFormat) {
  const legality = fmt === "oldschool" ? "oldschool" : "premodern";
  return allIn(
    fmt,
    `WITH win AS (SELECT strftime('%Y-%m', MAX(month) || '-01', '-11 months') AS lo, MAX(month) AS hi FROM agg_field),
     played AS (SELECT a.oracle_id, SUM(a.lists) AS n FROM agg_card_lists a, win WHERE a.month >= win.lo AND a.month <= win.hi GROUP BY a.oracle_id),
     total AS (SELECT COALESCE(SUM(f.lists), 0) AS n FROM agg_field f, win WHERE f.month >= win.lo AND f.month <= win.hi)
     SELECT c.oracle_id, c.name, c.mana_cost, c.type_line, c.image_small, c.${legality} AS legality,
            COALESCE(p.n, 0) AS lists, (SELECT n FROM total) AS of
     FROM cards c LEFT JOIN played p ON p.oracle_id = c.oracle_id
     WHERE c.${legality} IN ('legal', 'restricted', 'banned') OR EXISTS (SELECT 1 FROM agg_card_lists a WHERE a.oracle_id = c.oracle_id)
     ORDER BY COALESCE(p.n, 0) DESC, c.name`,
  );
}

export async function mostPlayedCardNames(fmt: GameFormat, n: number): Promise<string[]> {
  const rows = await allIn<{ name: string }>(
    fmt,
    `WITH last AS (SELECT MAX(month) AS m FROM agg_card_lists)
     SELECT c.name FROM agg_card_lists a JOIN cards c ON c.oracle_id = a.oracle_id, last
     WHERE a.month > strftime('%Y-%m', last.m || '-01', '-12 months') AND ${NOT_BASIC_SQL}
     GROUP BY c.name ORDER BY SUM(a.lists) DESC, c.name LIMIT ?`,
    [n],
  );
  return rows.map((r) => r.name);
}

/**
 * Top-8 conversion with each tournament's test fixed once, over all its field decks (scraper/metasql.py conv_cte, the
 * owner's decision of 21 Nov 2026), then the filters' decks of those tournaments: lib/queries/meta.ts conversionCounts
 * on agg_field and agg_events.
 */
export async function conversionCounts(f: RangeFilters) {
  const w = fieldWhere({ ...f, top8: false }, f.from, f.to);
  const rows = await all<{ aid: number | null; entries: number; top8: number; events: number }>(
    `WITH conv AS (
       SELECT COALESCE(e.same_as, e.id) AS tk FROM decks d JOIN events e ON e.id = d.event_id
       WHERE d.in_field AND NOT ${LEAGUE_SQL}
       GROUP BY 1
       HAVING MAX(e.players) >= ? AND COUNT(*) >= ? * MAX(e.players)
          AND COUNT(*) FILTER (WHERE d.rank_high <= 8) BETWEEN 1 AND ? AND MAX(d.rank_high) > 8
     ),
     fd AS MATERIALIZED (
       SELECT d.archetype_id AS aid, d.rank_high, COALESCE(e.same_as, e.id) AS tk
       ${FIELD_FROM} ${w.sql} AND COALESCE(e.same_as, e.id) IN (SELECT tk FROM conv)
         AND NOT ${LEAGUE_SQL}
     )
     SELECT aid, COUNT(*) AS entries, COUNT(*) FILTER (WHERE rank_high <= 8) AS top8, (SELECT COUNT(DISTINCT tk) FROM fd) AS events
     FROM fd GROUP BY aid`,
    [CONV_MIN_PLAYERS, CONV_COVERAGE, CONV_MAX_TOP8, ...w.params],
  );
  return conversions(rows, Number(rows[0]?.events ?? 0));
}

/** As the site had it: every tournament of the format (twins folded), newest first. */
export async function eventIndex(fmt: GameFormat) {
  return all(
    `WITH tw AS (
       SELECT same_as AS eid, MAX(players) AS players, MAX(platform) AS platform, MAX(country) AS country
       FROM events WHERE same_as IS NOT NULL AND duplicate_of IS NULL GROUP BY same_as
     )
     SELECT e.id, e.name, e.date, e.source,
            COALESCE(e.players, tw.players) AS players, COALESCE(e.platform, tw.platform) AS platform,
            COALESCE(e.country, tw.country) AS country, ${fmt === "oldschool" ? "e.ruleset" : "NULL"} AS ruleset
     FROM events e LEFT JOIN tw ON tw.eid = e.id
     WHERE e.same_as IS NULL AND e.duplicate_of IS NULL AND e.replaced_by IS NULL AND e.date IS NOT NULL
     ORDER BY e.date DESC, e.id DESC`,
  );
}

/**
 * As the site has it without card_rules (lib/queries/rulesets.ts): Old School cards' printings and policy prices, the
 * Cardmarket rows from the Premodern SQLite file at `pmPath` (attached as `pm`).
 */
export async function rulesetCards(ids: string[], pmPath: string) {
  const keys = [...new Set(ids.filter((x) => !!x && !x.startsWith("raw:")))].sort();
  if (!keys.length) return new Map();
  // A trend counts when at least half the lowest listing: the twin of scraper/metasql.py TREND_OK.
  const TREND_OK = "(m.trend IS NOT NULL AND m.low IS NOT NULL AND m.trend >= m.low * 0.5)";
  const ok = TREND_OK;
  const ce = (await hasColumn("card_prices", "ce_cheapest_price")) ? "cp.ce_cheapest_price" : "NULL";
  const con = new DatabaseSync(path.join(metaDir(), "premodern.sqlite"), { readOnly: true });
  try {
    con.prepare("ATTACH DATABASE ? AS pm").run(pmPath);
    const pmPrintings = (con.prepare("PRAGMA pm.table_info(printings)").all() as { name?: string }[]).some((c) => c.name === "set_code");
    const prTable = pmPrintings ? "pm.printings" : "printings";
    const keysJson = JSON.stringify(keys);
    const origSetsJson = JSON.stringify([...ORIGINAL_SETS, SUMMER_MAGIC]);
    const rows = con
      .prepare(
        `WITH latest AS (SELECT MAX(date) AS d FROM pm.cm_prices),
         pr AS (
           SELECT p.oracle_id, p.set_code, p.set_name, p.cardmarket_id,
                  CASE WHEN ${ok} THEN m.trend ELSE COALESCE(m.low, m.trend) END AS price, ${ok} AS trended,
                  m.low IS NOT NULL AS listed
           FROM ${prTable} p
           LEFT JOIN pm.cm_prices m ON m.id_product = p.cardmarket_id AND m.date = (SELECT d FROM latest)
           WHERE p.oracle_id IN (SELECT value FROM json_each(?)) AND p.digital = 0 AND p.oversized = 0
         ),
         pr_sets AS MATERIALIZED (
           SELECT DISTINCT oracle_id, set_code FROM pr ORDER BY oracle_id, set_code
         ),
         sets AS (
           SELECT oracle_id, json_group_array(set_code) AS sets FROM pr_sets GROUP BY oracle_id
         ),
         orig AS (
           SELECT oracle_id, price, cardmarket_id, set_name FROM (
             SELECT oracle_id, price, cardmarket_id, set_name,
                    ROW_NUMBER() OVER (PARTITION BY oracle_id ORDER BY NOT trended, price, set_code, cardmarket_id) AS _rn
             FROM pr
             WHERE set_code IN (SELECT value FROM json_each(?)) AND listed AND price IS NOT NULL
           ) WHERE _rn = 1
         )
         SELECT c.oracle_id, c.name, COALESCE(s.sets, '[]') AS sets, o.price AS originals,
                o.cardmarket_id AS originals_product, o.set_name AS originals_set,
                cp.cheapest_price AS reprints, ${ce} AS reprints_ce
         FROM cards c LEFT JOIN sets s ON s.oracle_id = c.oracle_id LEFT JOIN orig o ON o.oracle_id = c.oracle_id
         LEFT JOIN card_prices cp ON cp.oracle_id = c.oracle_id
         WHERE c.oracle_id IN (SELECT value FROM json_each(?))`,
      )
      .all(keysJson, origSetsJson, keysJson) as ({ oracle_id: string; sets: string | string[] | null } & Record<string, unknown>)[];
    return new Map(
      rows.map((raw) => {
        const r = { ...raw };
        return [r.oracle_id, { ...r, sets: typeof r.sets === "string" ? (JSON.parse(r.sets) as string[]) : (r.sets ?? []) }];
      }),
    );
  } finally {
    con.close();
  }
}

/** As the site had it: the tournament's field decks (TopDeck.gg's standings-only decks too), lists and winner. */
export async function eventTallies(ids: number[]) {
  if (!ids.length) return new Map();
  const where = `WHERE (${fieldWhere(NO_FILTERS, null, null).sql.replace(/^WHERE /, "")} OR d.source = 'topdeck')`;
  const rows = await all<{ id: number }>(
    `WITH ds AS (
       SELECT COALESCE(e.same_as, e.id) AS eid, d.id, d.player, d.rank_high, d.archetype_id, ${LIST_ID} AS lid
       ${FIELD_FROM} ${where} AND COALESCE(e.same_as, e.id) IN (SELECT value FROM json_each(?))
     ),
     n AS (SELECT eid, COUNT(*) AS decks, COUNT(lid) AS lists FROM ds GROUP BY eid),
     win AS (
       SELECT eid, id, player, archetype, lid FROM (
         SELECT ds.eid, ds.id, ds.player, a.name AS archetype, ds.lid,
                ROW_NUMBER() OVER (PARTITION BY ds.eid ORDER BY (ds.lid IS NULL), ds.id) AS _rn
         FROM ds LEFT JOIN archetypes a ON a.id = ds.archetype_id
         WHERE ds.rank_high = 1
       ) WHERE _rn = 1
     )
     SELECT n.eid AS id, n.decks, n.lists, win.id AS winner_id, win.player AS winner_player,
            win.archetype AS winner_archetype, win.lid AS winner_lid
     FROM n LEFT JOIN win ON win.eid = n.eid`,
    [JSON.stringify(ids)],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

/** As the site had it: every (archetype, opponent) record from the round pairings. */
export async function matchupRecords(f: FieldFilters, from: string | null, to: string | null) {
  const c = fieldConditions({ ...f, top8: false }, from, to);
  return all(
    `WITH m AS (
       SELECT da.archetype_id AS a, db.archetype_id AS b,
              CASE WHEN m.winner = m.deck_a THEN 1 WHEN m.winner = m.deck_b THEN -1 ELSE 0 END AS r
       FROM matches m
       JOIN events e ON e.id = m.event_id
       JOIN decks da ON da.id = m.deck_a
       JOIN decks db ON db.id = m.deck_b
       WHERE da.archetype_id IS NOT NULL AND db.archetype_id IS NOT NULL
         AND e.duplicate_of IS NULL AND e.replaced_by IS NULL
         ${c.parts.map((x) => `AND ${x}`).join(" ")}
     ), sides AS (SELECT a, b, r FROM m UNION ALL SELECT b, a, -r FROM m)
     SELECT a, b, COUNT(*) FILTER (WHERE r = 1) AS wins, COUNT(*) FILTER (WHERE r = -1) AS losses,
            COUNT(*) FILTER (WHERE r = 0) AS draws
     FROM sides GROUP BY 1, 2`,
    c.params,
  );
}

/** As the site has it without agg_typical: the list closest to the archetype's average list in the range. */
export async function typicalList(aid: number | null, f: FieldFilters, from: string, to: string): Promise<number | null> {
  const w = fieldWhere(f, from, to);
  const r = await get<{ lid: number }>(
    `WITH lists AS MATERIALIZED (SELECT ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql} AND ${aidWhere(aid).sql}),
     r AS (SELECT dc.deck_id AS lid, dc.board, ${CARD_KEY} AS k, dc.qty FROM deck_cards dc WHERE dc.deck_id IN (SELECT lid FROM lists)),
     n AS (SELECT COUNT(DISTINCT lid) AS n FROM r),
     lc AS (SELECT lid, k, SUM(qty) AS q FROM r WHERE board = 'main' GROUP BY lid, k),
     sk AS (SELECT k, SUM(q) AS s FROM lc GROUP BY k),
     d AS (
       SELECT lc.lid, SUM(abs(lc.q * (SELECT n FROM n) - sk.s) - sk.s) AS d, SUM(lc.q) >= ${MAIN_MIN} AS ok
       FROM lc JOIN sk ON sk.k = lc.k GROUP BY lc.lid
     )
     SELECT lid FROM d ORDER BY NOT ok, d, lid DESC LIMIT 1`,
    [...w.params, ...aidWhere(aid).params],
  );
  return r?.lid ?? null;
}

/** As the site has it without the card summaries' league column: rare cards that made a top 8, each with its best finish. */
export async function rareTopCards(f: RangeFilters, maxLists = 3) {
  const w = fieldWhere(f, f.from, f.to);
  return all(
    `WITH lists AS MATERIALIZED (
       SELECT d.id, d.archetype_id AS aid, ${LIST_ID} AS lid, d.rank_high, d.rank_text, e.players, e.name AS event, e.date
       ${FIELD_FROM} ${w.sql} AND ${LIST_ID} IS NOT NULL AND NOT ${LEAGUE_SQL}
     ),
     uses AS MATERIALIZED (SELECT DISTINCT dc.oracle_id, lists.* FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid WHERE dc.oracle_id IS NOT NULL),
     rare AS (SELECT oracle_id, COUNT(*) AS lists FROM uses GROUP BY oracle_id HAVING COUNT(*) <= ? AND MAX(CASE WHEN rank_high <= 8 THEN 1 ELSE 0 END) = 1),
     ranked AS (
       SELECT u.oracle_id, rare.lists, u.id AS deck_id, u.rank_text, u.players, u.event, u.date, u.aid,
              ROW_NUMBER() OVER (PARTITION BY u.oracle_id ORDER BY u.rank_high, u.players DESC NULLS LAST, u.date DESC, u.id) AS rn
       FROM uses u JOIN rare ON rare.oracle_id = u.oracle_id
       WHERE u.rank_high <= 8
     )
     SELECT r.oracle_id, c.name, r.lists, r.deck_id, r.rank_text, r.players, r.event, r.date, a.name AS archetype
     FROM ranked r JOIN cards c ON c.oracle_id = r.oracle_id LEFT JOIN archetypes a ON a.id = r.aid
     WHERE r.rn = 1 AND ${NOT_BASIC_SQL}
     ORDER BY r.oracle_id`,
    [...w.params, maxLists],
  );
}

// --- Old School X-points (step 4): the queries /xpoints ran before xp_events, xp_cards and xp_decks -------------
// lib/oldschool.ts's, on XP_CTE (the twin of scraper/metasql.py xp_cte: test_metasql_tables.py compares the two), for the
// X-point events dated `since` on (site_meta.points_since).

/** The X-point events dated `since` on, over `events e` (lib/oldschool.ts XPOINT through fieldConditions). */
function xpointWhere(since: string): [string, (string | number)[]] {
  const c = fieldConditions({ ...NO_FILTERS, rules: "xpoint" }, since, null);
  return [["TRUE", ...c.parts].join(" AND "), c.params as (string | number)[]];
}

/**
 * X-point events and where their card numbers come from: `lists` when every deck has a card
 * list (or some do and there are no card totals), else `totals` (tcdecks' most played cards for
 * the date) when the event has them, else none; `counted` = the decks those numbers cover. Then
 * `xcards`: copies per event, board and card from that source. A schema without lists (from
 * before them) sends every event to its totals.
 */
export const XP_CTE = (w: string) => `
  xev AS (
    SELECT e.id, e.date, COUNT(d.id) AS decks, COUNT(d.id) FILTER (WHERE d.has_list = 1) AS lists,
           EXISTS (SELECT 1 FROM card_totals t WHERE t.event_id = e.id) AS totals
    FROM events e JOIN decks d ON d.event_id = e.id WHERE ${w} GROUP BY e.id, e.date
  ),
  xsrc AS (
    SELECT xev.*,
           CASE WHEN lists > 0 AND (lists = decks OR NOT totals) THEN 'lists' WHEN totals THEN 'totals' END AS source,
           CASE WHEN lists > 0 AND (lists = decks OR NOT totals) THEN lists WHEN totals THEN decks ELSE 0 END AS counted
    FROM xev
  ),
  xcards AS (
    SELECT x.id AS event_id, x.date, dc.board, COALESCE(c.name, dc.raw_name) AS card, SUM(dc.qty) AS copies
    FROM xsrc x JOIN decks d ON d.event_id = x.id AND d.has_list = 1
    JOIN deck_cards dc ON dc.deck_id = d.id LEFT JOIN cards c ON c.oracle_id = dc.oracle_id
    WHERE x.source = 'lists' GROUP BY 1, 2, 3, 4
    UNION ALL
    SELECT t.event_id, x.date, t.board, t.card, t.copies FROM xsrc x JOIN card_totals t ON t.event_id = x.id WHERE x.source = 'totals'
  )`;

/** As the site had it: copies and points per pointed card, and what the numbers cover. */
export async function pointSpend(since: string) {
  const [w, p] = xpointWhere(since);
  const rows = await all(
    `WITH ${XP_CTE(w)}
     SELECT pt.card, pt.points,
            COALESCE(SUM(CASE WHEN t.board = 'main' THEN t.copies END), 0) AS main,
            COALESCE(SUM(CASE WHEN t.board = 'side' THEN t.copies END), 0) AS side,
            COALESCE(SUM(t.copies), 0) * pt.points AS spent
     FROM points pt LEFT JOIN xcards t ON t.card = pt.card
     GROUP BY pt.card, pt.points ORDER BY spent DESC, pt.points DESC, pt.card`,
    p,
  );
  const cov = await get(
    `WITH ${XP_CTE(w)}
     SELECT COALESCE(SUM(counted), 0) AS decks, COUNT(*) FILTER (WHERE source IS NOT NULL) AS events,
            COUNT(*) FILTER (WHERE source = 'lists') AS "listEvents",
            COALESCE(SUM(counted) FILTER (WHERE source = 'lists'), 0) AS "listDecks"
     FROM xsrc`,
    p,
  );
  return { rows, ...(cov ?? { decks: 0, events: 0, listEvents: 0, listDecks: 0 }) };
}

/** As the site had it: X-point events with card numbers by month, decks covered and points spent. */
export async function pointsByMonth(since: string) {
  const [w, p] = xpointWhere(since);
  return all(
    `WITH ${XP_CTE(w)}
     SELECT substr(x.date, 1, 7) AS month, SUM(x.counted) AS decks,
            SUM((SELECT COALESCE(SUM(t.copies * pt.points), 0) FROM xcards t JOIN points pt ON pt.card = t.card
                 WHERE t.event_id = x.id)) AS points
     FROM xsrc x WHERE x.source IS NOT NULL GROUP BY 1 ORDER BY 1`,
    p,
  );
}

/** As the site had it: the X-point events, newest first. */
export async function pointsEvents(since: string) {
  const [w, p] = xpointWhere(since);
  return all(
    `WITH ${XP_CTE(w)}
     SELECT e.id, e.name, e.date, e.players, e.url, x.decks, x.lists, x.counted, x.source,
            (SELECT d.archetype FROM decks d WHERE d.event_id = e.id AND d.rank_high = 1 LIMIT 1) AS winner,
            (SELECT SUM(t.copies * pt.points) FROM xcards t JOIN points pt ON pt.card = t.card WHERE t.event_id = e.id) AS points
     FROM xsrc x JOIN events e ON e.id = x.id ORDER BY e.date DESC, e.players DESC NULLS LAST`,
    p,
  );
}

/** As the site had it: copies per card and month of one board. */
export async function xpointCardsByMonth(since: string, board: Board) {
  const [w, p] = xpointWhere(since);
  return all(
    `WITH ${XP_CTE(w)}
     SELECT t.card, substr(t.date, 1, 7) AS month, SUM(t.copies) AS copies FROM xcards t WHERE t.board = ? GROUP BY 1, 2`,
    [...p, board],
  );
}

/** As the site had it (scraper/metasql.py xp_decks): the pointed cards of each listed X-point deck. */
export async function xpointListSpend(since: string) {
  const [w, p] = xpointWhere(since);
  return all(
    `SELECT dc.deck_id, pt.card, SUM(dc.qty) AS copies
     FROM decks d JOIN events e ON e.id = d.event_id JOIN deck_cards dc ON dc.deck_id = d.id
     LEFT JOIN cards c ON c.oracle_id = dc.oracle_id JOIN points pt ON pt.card = COALESCE(c.name, dc.raw_name)
     WHERE ${w} AND d.has_list = 1 GROUP BY 1, 2`,
    p,
  );
}

/** As the site has it: every listed deck of the X-point events dated `since` on (lib/oldschool.ts xpointLists). */
export async function xpointLists(since: string) {
  const [w, p] = xpointWhere(since);
  return all(
    `SELECT d.id, d.url, d.player, d.archetype, e.id AS event_id, e.name AS event, e.date, d.rank_text, d.rank_high
     FROM decks d JOIN events e ON e.id = d.event_id WHERE ${w} AND d.has_list = 1 ORDER BY e.date DESC, d.rank_low, d.id`,
    p,
  );
}

/** As the site has it: the X-point events' decks and wins per archetype (lib/oldschool.ts pointsArchetypes). */
export async function pointsArchetypes(since: string) {
  const [w, p] = xpointWhere(since);
  return all(
    `SELECT COALESCE(d.archetype, 'Unclassified') AS archetype, COUNT(*) AS decks,
            SUM(CASE WHEN d.rank_high = 1 THEN 1 ELSE 0 END) AS wins
     FROM decks d JOIN events e ON e.id = d.event_id WHERE ${w} GROUP BY 1 ORDER BY decks DESC, 1`,
    p,
  );
}
