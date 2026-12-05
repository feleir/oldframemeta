// The archetype page's queries (lib/queries.ts re-exports them): its lists, card counts per period, cost
// cards near the median, typical list, decks, card rates per board and hoser use against it.
import type { Board } from "../cards";
import type { Currency } from "../currency";
import { all, get } from "../db";
import { ALL_HOSERS, hoserUseExcept, type ArchetypeHoserUse, type HoserTag, type HoserUse } from "../hate";
import { periodSql, type Gran } from "../periods";
import { MAIN_MIN } from "../rulesets";
import { hosersDigest } from "../hoser-digest";
import { siteMeta } from "./site-meta";
import {
  aggCardsWhere,
  aggDecksWhere,
  aggFieldWhere,
  aidWhere,
  CARD_KEY,
  cardSource,
  FIELD_FROM,
  fieldWhere,
  isMonth,
  LIST_ID,
  listPriceSql,
  NEAR_MEDIAN_LISTS,
  priceCols,
  unfiltered,
  type FieldFilters,
  type RangeFilters,
  type Param,
} from "./sql";

// --- archetype page --------------------------------------------------------------------------

export interface ListCardRow {
  lid: number;
  month: string;
  date: string; // event date, YYYY-MM-DD (for weekly views)
  board: Board;
  oracle_id: string | null;
  name: string;
  qty: number;
}

// The archetype page reads its card lists as one row per list (archetypeLists) and per period and
// card (archetypeCardCounts) instead of every card row; the cost drivers, the typical list and the
// Results card filter are worked out in SQL over the range's lists.

/** The archetype's field lists (deck ids, as `lid`) under the filters and range: a CTE body. */
function archetypeListsCte(aid: number | null, f: FieldFilters, from: string | null, to: string | null): { sql: string; params: Param[] } {
  const aw = aggDecksWhere(f, from, to);
  return {
    sql: `SELECT a.lid, a.month, a.date FROM agg_decks a ${aw.sql} AND ${aid === null ? "a.aid IS NULL" : "a.aid = ?"} AND a.lid IS NOT NULL`,
    params: aid === null ? aw.params : [...aw.params, aid],
  };
}

export interface ArchetypeList {
  lid: number;
  month: string;
  date: string;
  price: number; // main + side at the cheapest printings in the requested currency, added card by card (lib/evolution.ts listPrices)
  missing: number; // card rows without a price
}

/** Every card list of an archetype (all months, the non-date filters), one row each, by deck id. */
export async function archetypeLists(aid: number | null, f: FieldFilters, cur: Currency): Promise<ArchetypeList[]> {
  const l = archetypeListsCte(aid, f, null, null);
  // Prices in floating point, card by card in the order of the list (board, then name), so they are
  // the very numbers listPrices adds up from the card rows.
  const totals = await listPriceSql("lists", cur);
  return all<ArchetypeList>(
    `WITH lists AS MATERIALIZED (${l.sql}), totals AS (${totals})
     SELECT lists.lid, lists.month, lists.date, totals.price, totals.missing
     FROM lists JOIN totals ON totals.lid = lists.lid
     ORDER BY lists.lid`,
    l.params,
  );
}

export interface CardCount {
  period: string; // a period key of the requested granularity (lib/periods.ts periodOf)
  board: Board;
  key: string; // lib/cards.ts cardKeyOf
  oracle_id: string | null;
  name: string;
  lists: number; // lists playing it
  copies: number;
}

/**
 * Per period (month, week, quarter or year: keys from `since` to `until`, inclusive) and card of an
 * archetype's lists under the non-date filters: lists playing it on each board and copies. Each list
 * is in one period, so these are sums of agg_cards' rows under the filters it covers (aggCardsWhere: none, the
 * platform, the Top 8 filter).
 */
export async function archetypeCardCounts(
  aid: number | null,
  f: FieldFilters,
  gran: Gran,
  since: string | null = null,
  until: string | null = null,
): Promise<CardCount[]> {
  const bounds = (expr: string) => [since ? ` AND ${expr} >= ?` : "", until ? ` AND ${expr} <= ?` : ""].join("");
  const bp = [since, until].filter((x): x is string => !!x);
  const cw = await aggCardsWhere(f);
  if (cw !== null) {
    const p = gran === "week" ? "week" : periodSql("month", gran);
    // Bound agg_cards_aid (aid, month) when filtering by week: week <= date <= week + 6 days.
    const monthBounds =
      gran === "week"
        ? [
            since ? " AND month >= substr(?, 1, 7)" : "",
            until ? (until.length === 10 ? " AND month <= substr(date(?, '+6 days'), 1, 7)" : " AND month <= substr(?, 1, 7)") : "",
          ].join("")
        : "";
    const mp = gran === "week" ? bp : [];
    return all<CardCount>(
      `SELECT ${p} AS period, board, ckey AS key, oracle_id, MIN(name) AS name, SUM(lists) AS lists, SUM(copies) AS copies
       FROM agg_cards
       WHERE ${aid === null ? "aid IS NULL" : "aid = ?"}${cw}${bounds(p)}${monthBounds}
       GROUP BY 1, 2, 3, 4
       ORDER BY 1, 2, 3`,
      aid === null ? [...bp, ...mp] : [aid, ...bp, ...mp],
    );
  }
  const l = archetypeListsCte(aid, f, null, null);
  const p = gran === "week" ? periodSql("lists.date", "week") : periodSql("lists.month", gran);
  return all<CardCount>(
    `WITH lists AS MATERIALIZED (${l.sql})
     SELECT ${p} AS period, dc.board, ${CARD_KEY} AS key, dc.oracle_id, MIN(COALESCE(c.name, dc.raw_name)) AS name,
            COUNT(DISTINCT dc.deck_id) AS lists, SUM(dc.qty) AS copies
     FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid LEFT JOIN cards c ON c.oracle_id = dc.oracle_id
     WHERE TRUE${bounds(p)}
     GROUP BY 1, 2, 3, 4
     ORDER BY 1, 2, 3`,
    [...l.params, ...bp],
  );
}

/** Every card an archetype's lists play (all months, the non-date filters): key and name, for Results' `card=`. */
export async function archetypeCardKeys(aid: number | null, f: FieldFilters): Promise<{ key: string; name: string }[]> {
  const cw = await aggCardsWhere(f);
  if (cw !== null) {
    return all<{ key: string; name: string }>(
      `SELECT ckey AS key, MIN(name) AS name FROM agg_cards WHERE ${aid === null ? "aid IS NULL" : "aid = ?"}${cw} GROUP BY 1 ORDER BY 1`,
      aid === null ? [] : [aid],
    );
  }
  const l = archetypeListsCte(aid, f, null, null);
  return all<{ key: string; name: string }>(
    `WITH lists AS MATERIALIZED (${l.sql})
     SELECT ${CARD_KEY} AS key, MIN(COALESCE(c.name, dc.raw_name)) AS name
     FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid LEFT JOIN cards c ON c.oracle_id = dc.oracle_id
     GROUP BY 1 ORDER BY 1`,
    l.params,
  );
}

export interface CostCard {
  oracle_id: string;
  name: string;
  price: number; // one copy, cheapest printing
  cost: number; // copies × price over the range's lists near the median (NEAR_MEDIAN_LISTS)
  lists: number; // lists near the median playing it
}

/**
 * Per priced card of an archetype's lists near the median in the range (NEAR_MEDIAN_LISTS):
 * price, cost and lists, what lib/evolution.ts costToBuild works out from the card rows.
 */
export async function archetypeCostCards(aid: number | null, f: FieldFilters, from: string, to: string, cur: Currency): Promise<CostCard[]> {
  const l = archetypeListsCte(aid, f, from, to);
  const col = (await priceCols(cur)).cheapest;
  return all<CostCard>(
    `WITH lists AS MATERIALIZED (${l.sql}),
     priced AS (SELECT NULL AS aid, t.lid, t.price FROM (${await listPriceSql("lists", cur)}) t),
     ${NEAR_MEDIAN_LISTS("priced")},
     r AS (
       SELECT dc.deck_id, dc.board, dc.raw_name, dc.oracle_id, COALESCE(c.name, dc.raw_name) AS name, dc.qty, cp.${col} AS price,
              row_number() OVER (ORDER BY dc.deck_id, dc.board, dc.raw_name) AS rn,
              row_number() OVER (PARTITION BY dc.oracle_id ORDER BY dc.deck_id, dc.board, dc.raw_name) AS crn
       FROM deck_cards dc
       JOIN card_prices cp ON cp.oracle_id = dc.oracle_id AND cp.${col} IS NOT NULL
       LEFT JOIN cards c ON c.oracle_id = dc.oracle_id
       WHERE dc.deck_id IN (SELECT lid FROM typical)
     )
     SELECT oracle_id, MAX(CASE WHEN crn = 1 THEN name END) AS name, MAX(CASE WHEN crn = 1 THEN price END) AS price,
            SUM(qty * price ORDER BY rn) AS cost, COUNT(DISTINCT deck_id) AS lists
     FROM r GROUP BY oracle_id ORDER BY MIN(rn)`,
    l.params,
  );
}

/**
 * The typical list of an archetype in the range: the list closest to the average list (lib/evolution.ts
 * typicalListId, the same rule), or null. In integers, so exact: with n lists (card rows in either board) and S_k
 * copies of card k over their main decks, n times a list's L1 distance to the average (S_k / n) is sum_k S_k (the same
 * for every list) + the sum over its main-deck cards of |q_k n - S_k| - S_k; lists are ordered by that second sum, so
 * two lists exactly as far apart tie, and the newer (higher id) wins. Lists with a full main
 * deck (60+) come first: a list the source printed a card short of is nearer the average by the missing copy, and
 * it was picked as The Deck's typical list (59 cards). From agg_typical (scraper/metasql.py typical_sql, the same rule)
 * when it has the range: no filter, whole months, a range of typical_ranges (the default range, a deck page's months).
 */
export async function typicalList(aid: number | null, f: FieldFilters, from: string, to: string): Promise<number | null> {
  if (aid !== null && unfiltered(f) && isMonth(from) && isMonth(to)) {
    // A range starting before the data does is the range from its first month (as metasql clamps typical_ranges).
    const first = (await siteMeta()).first_month;
    const start = first && from < first ? first : from;
    const hit = await get<{ lid: number | null }>(
      `SELECT (SELECT t.lid FROM agg_typical t WHERE t.from_m = r.from_m AND t.to_m = r.to_m AND t.aid = ?) AS lid
       FROM typical_ranges r WHERE r.from_m = ? AND r.to_m = ?`,
      [aid, start, to],
    );
    if (hit) return hit.lid;
  }
  const l = archetypeListsCte(aid, f, from, to);
  const r = await get<{ lid: number }>(
    `WITH lists AS MATERIALIZED (${l.sql}),
     r AS (SELECT dc.deck_id AS lid, dc.board, ${CARD_KEY} AS k, dc.qty FROM deck_cards dc WHERE dc.deck_id IN (SELECT lid FROM lists)),
     n AS (SELECT COUNT(DISTINCT lid) AS n FROM r),
     lc AS (SELECT lid, k, SUM(qty) AS q FROM r WHERE board = 'main' GROUP BY lid, k),
     sk AS (SELECT k, SUM(q) AS s FROM lc GROUP BY k),
     d AS (
       SELECT lc.lid, SUM(abs(lc.q * (SELECT n FROM n) - sk.s) - sk.s) AS d, SUM(lc.q) >= ${MAIN_MIN} AS ok
       FROM lc JOIN sk ON sk.k = lc.k GROUP BY lc.lid
     )
     SELECT lid FROM d ORDER BY NOT ok, d, lid DESC LIMIT 1`,
    l.params,
  );
  return r?.lid ?? null;
}

// --- archetype page (tabs, evolution, cost) ----------------------------------------------------

export interface ArchetypeDeck {
  id: number;
  url: string | null; // the deck on its source site (tcdecks.net / MTGTop8); decks link out there
  event_url: string | null; // the event on its source site
  source: string;
  date: string;
  month: string;
  event: string | null;
  event_id: number;
  players: number | null;
  platform: string | null;
  player: string | null;
  rank_text: string | null;
  rank_high: number | null;
  label: string | null;
  variant: string | null;
  method: string | null; // decks.archetype_method: how the deck was classified
  lid: number | null;
}

/** Every field deck of an archetype (all months), honouring the non-date filters; newest first. */
export async function archetypeDeckRows(aid: number | null, f: FieldFilters): Promise<ArchetypeDeck[]> {
  const w = fieldWhere(f, null, null);
  return all<ArchetypeDeck>(
    `SELECT d.id, d.source, d.url, e.date, substr(e.date, 1, 7) AS month, e.name AS event, e.id AS event_id, e.url AS event_url, e.players,
            e.platform, d.player, d.rank_text, d.rank_high, d.archetype AS label,
            COALESCE(d.variant, t8.variant) AS variant, d.archetype_method AS method, ${LIST_ID} AS lid
     ${FIELD_FROM} ${w.sql} AND ${aidWhere(aid).sql}
     ORDER BY e.date DESC, e.id, d.rank_low NULLS LAST, d.id`,
    [...w.params, ...aidWhere(aid).params],
  );
}

export interface ArchetypeCardRate {
  key: string; // oracle id, else raw:<name>
  name: string;
  type_line: string | null;
  mana_cost: string | null;
  lists: number; // the archetype's lists playing it in that board
  copies: number; // copies over those lists
  total: number; // the archetype's lists in the window
}

/**
 * For an archetype's field lists in the range and under the filters of `f` (`{ ...NO_FILTERS, from, to }` for
 * none), per card on `board`: lists playing it and copies.
 */
export async function archetypeCardRates(aid: number, board: Board, f: RangeFilters): Promise<ArchetypeCardRate[]> {
  const src = await cardSource(f, f.from, f.to);
  if (src.kind === "summary") {
    // agg_card_lists' rows of the archetype (its index) and its lists from agg_field. Literal columns per board.
    const [lists, copies] = board === "side" ? ["side", "side_copies"] : ["main", "main_copies"];
    const a = aggFieldWhere(f, f.from, f.to);
    return all<ArchetypeCardRate>(
      `WITH r AS (SELECT oracle_id, raw_name, SUM(${lists}) AS lists, SUM(${copies}) AS copies
                  FROM agg_card_lists WHERE aid = ? AND ${src.w.sql} AND ${lists} > 0 GROUP BY oracle_id, raw_name),
       t AS (SELECT COALESCE(SUM(lists), 0) AS total FROM agg_field ${a.sql} AND aid = ?)
       SELECT COALESCE(r.oracle_id, 'raw:' || r.raw_name) AS key, COALESCE(c.name, r.raw_name) AS name, c.type_line, c.mana_cost,
              r.lists, r.copies, t.total
       FROM r LEFT JOIN cards c ON c.oracle_id = r.oracle_id CROSS JOIN t`,
      [aid, ...src.w.params, ...a.params, aid],
    );
  }
  const w = fieldWhere(f, f.from, f.to);
  return all<ArchetypeCardRate>(
    `WITH lists AS MATERIALIZED (SELECT ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql} AND d.archetype_id = ?)
     SELECT ${CARD_KEY} AS key, COALESCE(MIN(c.name), MIN(dc.raw_name)) AS name, MIN(c.type_line) AS type_line, MIN(c.mana_cost) AS mana_cost,
            COUNT(DISTINCT dc.deck_id) AS lists, SUM(dc.qty) AS copies,
            (SELECT COUNT(lid) FROM lists) AS total
     FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid AND dc.board = ? LEFT JOIN cards c ON c.oracle_id = dc.oracle_id
     GROUP BY ${CARD_KEY}`,
    [...w.params, aid, board],
  );
}

/**
 * The hosers (lib/hate.ts ALL_HOSERS) in every archetype's card lists in the range: per archetype, its lists and, per
 * hoser and per tag (name null: any of its cards), the lists playing it in the sideboard, the main deck or either. One
 * query per range and filters, cached and shared by every archetype page (hoserUse subtracts the page's own archetype).
 * From agg_hosers and agg_field when the card summaries cover the filters, every list stands for one field deck
 * (cardSource: listsAddUp) and the load built agg_hosers from this site's hoser list (site_meta.hosers_digest: a
 * hosers.json change is deployed before the load that brings it), else from agg_decks.
 */
export async function hoserUseByArchetype(f: RangeFilters): Promise<ArchetypeHoserUse[]> {
  const { from, to } = f;
  const src = await cardSource(f, from, to);
  if (src.kind === "summary" && (await siteMeta()).hosers_digest === HOSERS_DIGEST) {
    const a = aggFieldWhere(f, from, to);
    const [counts, rows] = await Promise.all([
      all<{ aid: number | null; lists: number }>(`SELECT aid, SUM(lists) AS lists FROM agg_field ${a.sql} GROUP BY aid HAVING SUM(lists) > 0`, a.params),
      all<HoserUse & { aid: number | null }>(
        `SELECT aid, tag, name, SUM(side) AS side, SUM(main) AS main, SUM("any") AS any FROM agg_hosers WHERE ${src.w.sql} GROUP BY aid, tag, name`,
        src.w.params,
      ),
    ]);
    return hoserRows(counts, rows);
  }
  const w = aggDecksWhere(f, from, to);
  const lists = `SELECT a.aid, a.lid FROM agg_decks a ${w.sql} AND a.lid IS NOT NULL`;
  // Each hoser's lists via agg_deck_cards (indexed by (lid, n) and (n, lid)), the board from main_qty / side_qty.
  const uses = `WITH h AS MATERIALIZED (
                  SELECT json_extract(j.value, '$.tag') AS tag, c.name, k.n
                  FROM json_each(?) j
                  JOIN cards c ON lower(c.name) = lower(json_extract(j.value, '$.name'))
                  JOIN card_keys k ON k.key = c.oracle_id
                ),
                u AS MATERIALIZED (
                  SELECT a.aid, h.tag, h.name, a.lid AS deck_id, dc.main_qty, dc.side_qty
                  FROM h
                  CROSS JOIN agg_deck_cards dc ON dc.n = h.n
                  CROSS JOIN agg_decks a ON a.lid = dc.lid
                  ${w.sql} AND a.lid IS NOT NULL AND (dc.main_qty > 0 OR dc.side_qty > 0)
                )`;
  const [counts, rows] = await Promise.all([
    all<{ aid: number | null; lists: number }>(`SELECT aid, COUNT(*) AS lists FROM (${lists}) l GROUP BY aid`, w.params),
    all<HoserUse & { aid: number | null }>(
      `${uses}
       SELECT aid, tag, name,
              COUNT(DISTINCT deck_id) FILTER (WHERE side_qty > 0) AS side,
              COUNT(DISTINCT deck_id) FILTER (WHERE main_qty > 0) AS main,
              COUNT(DISTINCT deck_id) AS any
       FROM u GROUP BY aid, tag, name
       UNION ALL
       SELECT aid, tag, NULL AS name,
              COUNT(DISTINCT deck_id) FILTER (WHERE side_qty > 0) AS side,
              COUNT(DISTINCT deck_id) FILTER (WHERE main_qty > 0) AS main,
              COUNT(DISTINCT deck_id) AS any
       FROM u GROUP BY aid, tag`,
      [JSON.stringify(ALL_HOSERS.map((x) => ({ tag: x.tag, name: x.name }))), ...w.params],
    ),
  ]);
  return hoserRows(counts, rows);
}

/** The site's hoser list's digest (lib/hate.ts ALL_HOSERS), against site_meta.hosers_digest. */
const HOSERS_DIGEST = hosersDigest(ALL_HOSERS);

/** hoserUseByArchetype's rows: per archetype with lists, its lists and the hosers' uses. */
function hoserRows(counts: { aid: number | null; lists: number }[], rows: (HoserUse & { aid: number | null })[]): ArchetypeHoserUse[] {
  const by = new Map<number | null, ArchetypeHoserUse>(counts.map((c) => [c.aid, { aid: c.aid, lists: c.lists, uses: [] }]));
  for (const { aid, ...u } of rows) by.get(aid)?.uses.push(u);
  return [...by.values()];
}

/** The hosers of `hosers`' tags in the other archetypes' card lists in the range (lists: those other archetypes' lists). */
export async function hoserUse(aid: number | null, hosers: { tag: string; name: string }[], f: RangeFilters): Promise<{ lists: number; uses: HoserUse[] }> {
  const tags = [...new Set(hosers.map((h) => h.tag))] as HoserTag[];
  return hoserUseExcept(await hoserUseByArchetype(f), aid, tags);
}

