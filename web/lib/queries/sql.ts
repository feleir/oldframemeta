// The building blocks the query modules of lib/queries/ share; internal (pages and lib modules import
// lib/queries.ts, which re-exports the few meant for other query modules: fieldSql, CARD_KEY, priceCols,
// hasColumn, NO_FILTERS). The field (FIELD_FROM, IN_FIELD, LIST_ID, fieldWhere), the summary tables
// metasql builds (summaries, cardSource, aggFieldWhere, aggEventsWhere), the card key, the price columns of a currency and
// the list-price CTEs. SQLite syntax with `?` placeholders.
//
// "The field" (decided by scraper/metasql.py, read here from decks.in_field: see FIELD_FROM below): every
// tcdecks deck, plus MTGTop8 decks that aren't linked to a tcdecks deck, so a deck reported on
// both sites counts once.
// Card lists only exist on MTGTop8 decks; a tcdecks deck's list is its linked MTGTop8 deck's.
import type { Currency } from "../currency";
import { all, type Param } from "../db";
import { presetWindows } from "../filter-chips";
import { BAND_SLACK, MEDIAN_SPREAD } from "../evolution";
import type { Filters } from "../filters";
import { currentCE } from "../mode";
import { siteMeta } from "./site-meta";

export type { Param };

/** A piece of SQL with its parameters, in order. */
export type Fragment = { sql: string; params: Param[] };

/** SQLite `IN (SELECT value FROM json_each(?))` fragment for binding a list of scalar values. */
export function inJson(values: readonly (string | number)[]): Fragment {
  return { sql: "IN (SELECT value FROM json_each(?))", params: [JSON.stringify(values)] };
}

// --- building blocks -------------------------------------------------------------------------

// FIELD_FROM (decks d, events e, and t8: the MTGTop8 deck linked to a tcdecks deck), IN_FIELD (the deck
// counts in the field) and LIST_ID (the deck whose card list stands for this field deck, NULL when
// there is none). The rule itself is not written here: metasql owns it and precomputes it into decks.in_field,
// decks.link_id and decks.lid on every load (twins: scraper/metasql.py FIELD_SQL, LIST_ID_SQL and
// field_values_sql). It leaves out the decks of an event's copy (events.duplicate_of, events.replaced_by,
// scraper/link.py) and TopDeck.gg decks without an archetype. scraper/report.py FIELD, for the scraper's own
// reports, differs on purpose: it still counts those TopDeck.gg decks, as Unclassified.
// A change to what counts is made there, never by restating the rule in SQL here.
export const FIELD_FROM = `
  FROM decks d
  JOIN events e ON e.id = d.event_id
  LEFT JOIN decks t8 ON t8.id = d.link_id`;
export const IN_FIELD = "d.in_field";
export const LIST_ID = "d.lid";

/** One archetype's decks: `= ?` (the decks' archetype index) or IS NULL for Unclassified (IS NOT DISTINCT FROM uses no index). */
export function aidWhere(aid: number | null): Fragment {
  return aid === null ? { sql: "d.archetype_id IS NULL", params: [] } : { sql: "d.archetype_id = ?", params: [aid] };
}

export type FieldFilters = Pick<Filters, "minPlayers" | "platform" | "top8" | "country" | "rules">;
/** FieldFilters with their range: for queries that only ever cover the page's own range (a page's Filters is one). */
export type RangeFilters = FieldFilters & Pick<Filters, "from" | "to">;

/**
 * lib/finishes.ts isLeague in SQL, over `e.kind`: an MTGO league's 5-0 lists. The source numbers them 1–8
 * "of 16 players", which means nothing (a league has no standings), so they are left out wherever a
 * placing or an event size is read: the Top 8 filter, the event-size filter, top-8 rates. They still
 * count in the field (they are decks people played). The summaries have it precomputed (agg_field.league,
 * agg_events.league, the card summaries' `top8`) from its twin, scraper/metasql.py LEAGUE_SQL, the same text
 * (scraper/tests/test_metasql_tables.py checks).
 */
export const LEAGUE_SQL = "COALESCE(e.kind = 'league', 0)";

/** Whether the filters read a placing or an event size, which MTGO leagues do not have (LEAGUE_SQL). */
export const readsStandings = (f: Pick<FieldFilters, "minPlayers" | "top8">) => f.minPlayers > 0 || f.top8;

/**
 * Whether the current database's `table` has `column` (used for format-specific optional columns
 * such as `card_prices.ce_cheapest_price` in Old School). Cached like any result (until the next
 * data load).
 */
export async function hasColumn(table: string, column: string): Promise<boolean> {
  const rows = await all<{ ok: number }>(
    `SELECT 1 AS ok FROM pragma_table_info(?) WHERE name = ? LIMIT 1`,
    [table, column],
  );
  return rows.length > 0;
}

/** Whether the current database has `table` (for tables the scraper added later; cached like hasColumn). */
export async function hasTable(table: string): Promise<boolean> {
  const rows = await all<{ ok: number }>(
    `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`,
    [table],
  );
  return rows.length > 0;
}

/**
 * The field's building blocks for query modules outside this file (lib/your-cards-queries.ts): FROM (decks d,
 * events e, t8), the WHERE for the filters and range, and the SQL of a field deck's list id.
 */
export function fieldSql(f: FieldFilters, from: string | null, to: string | null): { from: string; where: string; params: Param[]; listId: string } {
  const w = fieldWhere(f, from, to);
  return { from: FIELD_FROM, where: w.sql, params: w.params, listId: LIST_ID };
}

/** WHERE clause for field decks between two months or dates (inclusive) with the other filters. */
export function fieldWhere(f: FieldFilters, from: string | null, to: string | null): Fragment {
  const c = fieldConditions(f, from, to);
  return { sql: `WHERE ${[IN_FIELD, ...c.parts].join(" AND ")}`, params: c.params };
}

/**
 * fieldWhere's conditions without IN_FIELD (range, event size, platform, placing, country, rule set), for
 * queries over every deck of the events (lib/oldschool.ts X points).
 */
export function fieldConditions(f: FieldFilters, from: string | null, to: string | null): { parts: string[]; params: Param[] } {
  const parts: string[] = [];
  const params: Param[] = [];
  // Months (YYYY-MM) cover whole months; exact dates (YYYY-MM-DD) are used as given.
  if (from) {
    parts.push("e.date >= ?");
    params.push(from.length === 10 ? from : `${from}-01`);
  }
  if (to) {
    parts.push("e.date <= ?");
    params.push(to.length === 10 ? to : `${to}-31`);
  }
  if (f.minPlayers > 0) {
    // Events without a player count (MTGTop8-only events) drop out here.
    parts.push("e.players >= ?");
    params.push(f.minPlayers);
  }
  if (f.platform === "mtgo") parts.push("e.platform = 'mtgo'");
  // MTGTop8 tags MTGO events; its untagged events are paper tournaments.
  if (f.platform === "paper") parts.push("(e.platform IS NULL OR e.platform IN ('paper', 'webcam'))");
  if (f.top8) parts.push("d.rank_high <= 8");
  // A league's "of 16" and its ranks 1–8 are not standings: it has no size and no top 8 (LEAGUE_SQL).
  if (readsStandings(f)) parts.push(`NOT ${LEAGUE_SQL}`);
  if (f.country) {
    // Events without a known country (MTGO, most MTGTop8-only events) drop out here.
    parts.push("e.country = ?");
    params.push(f.country);
  }
  if (f.rules) {
    // Old School only (events.ruleset exists in the oldschool schema).
    parts.push("e.ruleset = ?");
    params.push(f.rules);
  }
  return { parts, params };
}

// --- summary tables --------------------------------------------------------------------------
//
// metasql builds them with each data load (scraper/metasql.py summary_sql, which says what each holds): agg_field
// (field decks per month, week, archetype and filter value), agg_events (per event: its filter values and deck
// counts), agg_lists (per card list: prices), agg_cards (per archetype, month, week, board and card), agg_card_lists
// (per archetype, month, platform class, Top 8 filter value and card: lists per board, copies) and agg_card_month
// (the same without the archetype). The queries below read them when they give exactly what the raw tables would,
// and otherwise run the same aggregation over the raw tables: when a table is missing (a site deployed before the
// data load that brings it), when a range is given as exact dates (agg_events excepted: it has the dates), or when
// a filter the table has no column for is set. The filters the summaries cover:
//   agg_field, agg_events              every filter (the Top 8 and event-size filters leave MTGO leagues out by `league`)
//   agg_card_lists, agg_card_month     the range in whole months, the platform, the Top 8 filter and the rule set
//                                      (cardSummaryWhere); an event size or a country reads the raw tables
//   (every summary that counts card lists per row, these, agg_cards, agg_hosers and the window tables, only while
//   no list stands for two field decks: listsAddUp)
//   agg_cards                          the range, the platform and the Top 8 filter (the archetype page's periods, weeks
//                                      included: aggCardsWhere)
//   agg_hosers                         as agg_card_lists, while no list stands for two field decks (site_meta.shared_lists)
//   agg_matchups                       every filter but Top 8, which matchups ignore, over whole months
//   agg_tournaments                    the events list (one row per tournament, its decks and winner)
//   agg_typical, typical_ranges        an archetype's typical list for the default range and the deck pages' months,
//                                      no filter (typicalList)
//   agg_decks (with agg_deck_cards)    every filter and any range (aggDecksWhere): one row per field deck, its list's
//                                      cards normalized in agg_deck_cards (indexed by (lid, n) and (n, lid, main_qty, side_qty))
//   site_meta                          the data range, newest events, price dates, countries (lib/queries/site-meta.ts)
//   xp_events, xp_cards, xp_decks      Old School's X-point events, their card copies and the pointed cards of their
//                                      lists (lib/oldschool.ts: /xpoints)
//   card_rules                         Old School's printings and policy prices per card (lib/queries/rulesets.ts)
//   win_field, win_cards, win_arch     the figures that do not add up month by month, per preset range (lib/filter-chips.ts
//                                      presetWindows), platform and Top 8 filter (windowOf): no other filter, no other range

const SUMMARIES = [
  "agg_field",
  "agg_events",
  "agg_lists",
  "agg_cards",
  "agg_card_lists",
  "agg_card_month",
  "agg_decks",
  "agg_deck_cards",
  "card_keys",
  "site_meta",
  "win_field",
  "win_cards",
  "win_arch",
] as const;
export type Summary = (typeof SUMMARIES)[number];
const SUMMARIES_SQL = "SELECT name AS t FROM sqlite_master WHERE type = 'table' AND name IN (SELECT value FROM json_each(?))";

/** The summary tables the current database has (cached like any result, so once per data load). */
export async function summaries(): Promise<Set<Summary>> {
  return new Set((await all<{ t: Summary }>(SUMMARIES_SQL, [JSON.stringify(SUMMARIES)])).map((r) => r.t));
}

/** The text a page shows of agg_decks rows `a`: their deck (`d`) and event (`e`), by key. */
export const DECK_TEXT = "JOIN decks d ON d.id = a.id JOIN events e ON e.id = a.event_id";

/**
 * fieldWhere over agg_decks (alias `a`: one row per field deck, its event's columns flattened in by metasql): the same
 * decks for every filter and any range (months or exact dates, compared with `a.date` as fieldConditions compares
 * e.date).
 */
export function aggDecksWhere(f: FieldFilters, from: string | null, to: string | null): Fragment {
  const parts = ["TRUE"];
  const params: Param[] = [];
  if (from) {
    parts.push("a.date >= ?");
    params.push(from.length === 10 ? from : `${from}-01`);
  }
  if (to) {
    parts.push("a.date <= ?");
    params.push(to.length === 10 ? to : `${to}-31`);
  }
  if (f.minPlayers > 0) {
    parts.push("a.players >= ?");
    params.push(f.minPlayers);
  }
  if (f.platform === "mtgo") parts.push("a.platform = 'mtgo'");
  if (f.platform === "paper") parts.push("a.platform = 'paper'");
  if (f.top8) parts.push("a.rank_high <= 8");
  if (readsStandings(f)) parts.push("NOT a.league");
  if (f.country) {
    parts.push("a.country = ?");
    params.push(f.country);
  }
  if (f.rules) {
    parts.push("a.ruleset = ?");
    params.push(f.rules);
  }
  return { sql: `WHERE ${parts.join(" AND ")}`, params };
}

/**
 * Card keys (lib/cards.ts cardKeyOf) as the card_keys numbers agg_decks' arrays hold. A key no card has and no list
 * plays is 0, which no array holds: `@>` with it matches nothing, `&&` ignores it, as deck_cards would answer. Cached
 * like any result (per data version: a live card-list edit may add a key).
 */
export async function cardNumbers(keys: string[]): Promise<Map<string, number>> {
  const wanted = [...new Set(keys)].sort();
  const rows = wanted.length
    ? await all<{ key: string; n: number }>("SELECT key, n FROM card_keys WHERE key IN (SELECT value FROM json_each(?))", [JSON.stringify(wanted)])
    : [];
  const by = new Map(rows.map((r) => [r.key, Number(r.n)]));
  return new Map(keys.map((k) => [k, by.get(k) ?? 0]));
}

/** One card key's card_keys number (0: none; cardNumbers). */
export const cardNumber = async (key: string): Promise<number> => (await cardNumbers([key])).get(key) ?? 0;

/** A window of the window tables (scraper/metasql.py window_sql): a preset range, a platform class and the Top 8 filter. */
export interface Window {
  from_m: string;
  to_m: string;
  platform: "all" | "paper" | "mtgo";
  top8: boolean;
}

/**
 * The window the window tables have for these filters and range, or null (today's queries answer): a range that is a
 * preset or a preset's previous range (presetWindows, as metasql builds them) in whole months, no filter but the
 * platform and Top 8, and the card summaries there (the window path reads agg_card_lists too; the summary-parity test
 * moves them away to compare with today's queries). A caller also checks the window has its win_field row (windowRow).
 */
export async function windowOf(f: FieldFilters, from: string | null, to: string | null): Promise<Window | null> {
  if (!from || !to || !isMonth(from) || !isMonth(to) || f.minPlayers > 0 || f.country || f.rules) return null;
  if (!(await summaries()).has("agg_card_lists") || !(await listsAddUp())) return null;
  const m = await siteMeta();
  if (!m.first_month || !m.last_month || !presetWindows(m.first_month, m.last_month).includes(`${from}..${to}`)) return null;
  return { from_m: from, to_m: to, platform: f.platform, top8: f.top8 };
}

/** The window's WHERE over a window table's key columns. */
export const windowWhere = (w: Window): Fragment => ({ sql: "from_m = ? AND to_m = ? AND platform = ? AND top8 = ?", params: [w.from_m, w.to_m, w.platform, w.top8 ? 1 : 0] });

/** The window's priced card lists (win_field), or null when the tables lack the window (windowOf). */
export async function windowRow(w: Window): Promise<{ lists: number } | null> {
  const ww = windowWhere(w);
  return (await all<{ lists: number }>(`SELECT lists FROM win_field WHERE ${ww.sql}`, ww.params))[0] ?? null;
}

/** No filter but the date range. */
export const unfiltered = (f: FieldFilters) => !(f.minPlayers > 0) && f.platform === "all" && !f.top8 && !f.country && !f.rules;

export const isMonth = (s: string | null) => s === null || /^\d{4}-\d{2}$/.test(s);

/**
 * The filters the card summaries cover, as a WHERE body over agg_card_lists' and agg_card_month's columns: whole
 * months, the platform class (paper, MTGO), the Top 8 filter (`top8` there is a top-8 place outside an MTGO league, as
 * fieldConditions reads it) and, with `ruleset` (the load has the column: cardSource), the rule set. Null when the
 * filters need the raw tables: an event size, a country, a rule set without the column, or a range given as exact
 * dates. The caller still checks the schema has the tables (cardSource).
 */
export function cardSummaryWhere(f: FieldFilters, from: string | null, to: string | null, ruleset = false): Fragment | null {
  if (f.minPlayers > 0 || f.country || (f.rules && !ruleset) || !isMonth(from) || !isMonth(to)) return null;
  const parts: string[] = [];
  const params: Param[] = [];
  if (from) {
    parts.push("month >= ?");
    params.push(from);
  }
  if (to) {
    parts.push("month <= ?");
    params.push(to);
  }
  if (f.platform === "mtgo") parts.push("platform = 'mtgo'");
  if (f.platform === "paper") parts.push("platform = 'paper'");
  if (f.top8) parts.push("top8");
  if (f.rules) {
    parts.push("ruleset = ?");
    params.push(f.rules);
  }
  return { sql: parts.length ? parts.join(" AND ") : "TRUE", params };
}

/**
 * The filters agg_cards covers (the range, the platform and the Top 8 filter: aggCardsWhere's `AND …` over its columns,
 * "" for none), or null: another filter, or a schema without agg_cards.
 */
export async function aggCardsWhere(f: FieldFilters): Promise<string | null> {
  if (f.minPlayers > 0 || f.country || f.rules || !(await summaries()).has("agg_cards") || !(await listsAddUp())) return null;
  if (f.platform === "all" && !f.top8) return "";
  return [f.platform === "mtgo" ? " AND platform = 'mtgo'" : "", f.platform === "paper" ? " AND platform = 'paper'" : "", f.top8 ? " AND top8" : ""].join("");
}


/**
 * Where a card query reads for these filters and range: `summary` (agg_card_lists, agg_card_month, agg_field, with
 * `w` the card summaries' WHERE) when they cover the filters and the schema has them, else `raw`.
 */
export type CardSource = { kind: "summary"; w: Fragment } | { kind: "raw" };
export async function cardSource(f: FieldFilters, from: string | null, to: string | null): Promise<CardSource> {
  const w = cardSummaryWhere(f, from, to, !!f.rules);
  if (w && (await summaries()).has("agg_card_lists") && (await listsAddUp())) return { kind: "summary", w };
  return { kind: "raw" };
}

/**
 * Whether the summaries that count card lists per row (agg_card_lists, agg_card_month, agg_cards, agg_hosers, the window
 * tables) add up over their rows: every list stands for one field deck (site_meta.shared_lists = 0). A list two decks
 * share (two tcdecks decks linked to one MTGTop8 list) in two months, platforms or Top 8 values is in two rows, and the
 * raw queries count it once: then those queries read the raw tables or agg_decks. Unknown (a load from before the
 * column): no.
 */
export async function listsAddUp(): Promise<boolean> {
  return (await siteMeta()).shared_lists === 0;
}

/** Whether agg_field answers for these filters and range: the table is there and the range is in months. */
export async function aggFieldFits(_f: FieldFilters, from: string | null, to: string | null): Promise<boolean> {
  return (await summaries()).has("agg_field") && isMonth(from) && isMonth(to);
}

/** fieldWhere over agg_field: the same decks under every filter (month bounds stand for whole months). */
export function aggFieldWhere(f: FieldFilters, from: string | null, to: string | null): Fragment {
  const parts = ["TRUE"];
  const params: Param[] = [];
  if (from) {
    parts.push("month >= ?");
    params.push(from);
  }
  if (to) {
    parts.push("month <= ?");
    params.push(to);
  }
  if (f.minPlayers > 0) {
    parts.push("players >= ?");
    params.push(f.minPlayers);
  }
  if (f.platform === "mtgo") parts.push("platform = 'mtgo'");
  if (f.platform === "paper") parts.push("platform = 'paper'");
  if (f.top8) parts.push("top8");
  if (readsStandings(f)) parts.push("NOT league");
  if (f.country) {
    parts.push("country = ?");
    params.push(f.country);
  }
  if (f.rules) {
    parts.push("ruleset = ?");
    params.push(f.rules);
  }
  return { sql: `WHERE ${parts.join(" AND ")}`, params };
}

/**
 * fieldConditions over agg_events (one row per event with field decks), for every filter and any range (months or
 * exact dates, compared with `date` as fieldConditions compares e.date). The Top 8 filter is the one on decks, not
 * events: under it an event counts by its top-8 finishes (the `t8_*` columns; `top8` says to read those).
 */
export function aggEventsWhere(f: FieldFilters, from: string | null, to: string | null): Fragment & { top8: boolean } {
  const parts = ["TRUE"];
  const params: Param[] = [];
  if (from) {
    parts.push("date >= ?");
    params.push(from.length === 10 ? from : `${from}-01`);
  }
  if (to) {
    parts.push("date <= ?");
    params.push(to.length === 10 ? to : `${to}-31`);
  }
  if (f.minPlayers > 0) {
    parts.push("players >= ?");
    params.push(f.minPlayers);
  }
  if (f.platform === "mtgo") parts.push("platform = 'mtgo'");
  if (f.platform === "paper") parts.push("platform = 'paper'");
  if (f.top8) parts.push("t8_decks > 0");
  if (readsStandings(f)) parts.push("NOT league");
  if (f.country) {
    parts.push("country = ?");
    params.push(f.country);
  }
  if (f.rules) {
    parts.push("ruleset = ?");
    params.push(f.rules);
  }
  return { sql: `WHERE ${parts.join(" AND ")}`, params, top8: f.top8 };
}

/**
 * The `totals` CTE (per card list: cheapest, original, missing, missing_original in `cur`) for the
 * lists of `listsCte`: agg_lists when the schema has it, else added up from deck_cards.
 */
export async function listTotals(listsCte: string, cur: Currency): Promise<string> {
  const pc = await priceCols(cur);
  if ((await summaries()).has("agg_lists")) {
    const a = pc.agg;
    return `
  totals AS (
    SELECT lid, ${a}_cheapest AS cheapest, ${a}_original AS original, ${a}_missing AS missing,
           ${a}_missing_original AS missing_original
    FROM agg_lists WHERE lid IN (SELECT lid FROM ${listsCte} WHERE lid IS NOT NULL)
  )`;
  }
  return LIST_TOTALS(listsCte, pc);
}

/** The card key the site uses everywhere: the oracle id, else `raw:` and the name as written (lib/cards.ts cardKeyOf). */
export const CARD_KEY = "COALESCE(dc.oracle_id, 'raw:' || dc.raw_name)";

/**
 * SQL (lid, price, missing) for the lists in CTE `lists`: main + side at the cheapest printings in `cur`,
 * in floating point card by card in the order of the list (board, then name), the very numbers
 * lib/evolution.ts listPrices adds up from the card rows.
 */
export async function listPriceSql(lists: string, cur: Currency): Promise<string> {
  const pc = await priceCols(cur);
  if ((await summaries()).has("agg_lists")) {
    return `SELECT lid, ${pc.agg}_sum AS price, ${pc.agg}_missing AS missing FROM agg_lists WHERE lid IN (SELECT lid FROM ${lists})`;
  }
  return `SELECT dc.deck_id AS lid, COALESCE(SUM(dc.qty * cp.${pc.cheapest} ORDER BY dc.board, dc.raw_name), 0) AS price,
              COUNT(*) FILTER (WHERE cp.${pc.cheapest} IS NULL) AS missing
       FROM deck_cards dc LEFT JOIN card_prices cp ON cp.oracle_id = dc.oracle_id
       WHERE dc.deck_id IN (SELECT lid FROM ${lists})
       GROUP BY dc.deck_id`;
}

/**
 * CTEs `band` and `typical` (aid, lid, price): per archetype, the lists of CTE `priced` (aid, lid, price)
 * priced within MEDIAN_SPREAD of the median list, with the middle list or two: lib/evolution.ts
 * medianBand in SQL. Archetype ids are positive: COALESCE(aid, -1) keys the unclassified decks.
 */
export const NEAR_MEDIAN_LISTS = (priced: string) => `
     mid AS (
       SELECT ak, MIN(price) FILTER (WHERE rn = (n + 1) / 2) AS lower, MIN(price) FILTER (WHERE rn = n / 2 + 1) AS upper
       FROM (SELECT COALESCE(aid, -1) AS ak, price, row_number() OVER w AS rn, COUNT(*) OVER (PARTITION BY COALESCE(aid, -1)) AS n
             FROM ${priced} WINDOW w AS (PARTITION BY COALESCE(aid, -1) ORDER BY price)) r
       GROUP BY ak
     ),
     band AS (
       SELECT ak, MIN((lower + upper) / 2.0 * ${1 - MEDIAN_SPREAD}, lower) - ${BAND_SLACK} AS lo,
              MAX((lower + upper) / 2.0 * ${1 + MEDIAN_SPREAD}, upper) + ${BAND_SLACK} AS hi
       FROM mid
     ),
     typical AS (
       SELECT p.aid, p.lid, p.price FROM ${priced} p JOIN band ON band.ak = COALESCE(p.aid, -1)
       WHERE p.price BETWEEN band.lo AND band.hi
     )`;

// --- prices: original vs cheapest printing (card_prices) ------------------------------------

/**
 * The card_prices columns of a currency: EUR from the Cardmarket price guide (trend, else the
 * lowest listing), USD from TCGplayer market prices via Scryfall. The same rule picks the
 * original and the cheapest tournament-legal paper printing in each. Column names, never
 * values: the SQL text differs per currency, so the result cache keeps them apart.
 */
export interface PriceCols {
  cheapest: string;
  original: string;
  cheapestId: string; // the cheapest printing's marketplace product id
  cheapestPrinting: string; // its Scryfall id (USD) or Cardmarket product id (EUR): the price history key
  cheapestScryfall: string; // its Scryfall id (the printings row: set name, image)
  originalId: string;
  date: string;
  agg: string; // the agg_lists column prefix: eur, usd, eur_ce, usd_ce
}
export async function priceCols(cur: Currency): Promise<PriceCols> {
  // Collectors' Edition counted (Old School, the reader's choice: lib/mode.ts currentCE), once the data has it.
  const ce = (await currentCE()) && (await hasColumn("card_prices", "ce_cheapest_price"));
  const p = ce ? "ce_" : "";
  return cur === "usd"
    ? {
        cheapest: `${p}cheapest_usd`,
        original: "original_usd",
        cheapestId: `${p}cheapest_usd_tcg_id`,
        cheapestPrinting: `${p}cheapest_usd_id`,
        cheapestScryfall: `${p}cheapest_usd_id`,
        originalId: "original_tcg_id",
        date: "usd_date",
        agg: ce ? "usd_ce" : "usd",
      }
    : {
        cheapest: `${p}cheapest_price`,
        original: "original_price",
        cheapestId: `${p}cheapest_cm_id`,
        cheapestPrinting: `${p}cheapest_cm_id`,
        cheapestScryfall: `${p}cheapest_id`,
        originalId: "original_cm_id",
        date: "date",
        agg: ce ? "eur_ce" : "eur",
      };
}

// Per card list: Σ qty × cheapest / original printing price; cards without a price counted apart.
const LIST_TOTALS = (listsCte: string, pc: PriceCols) => `
  totals AS (
    SELECT dc.deck_id AS lid,
           COALESCE(SUM(dc.qty * cp.${pc.cheapest}), 0) AS cheapest,
           COALESCE(SUM(dc.qty * cp.${pc.original}), 0) AS original,
           COUNT(*) FILTER (WHERE cp.${pc.cheapest} IS NULL) AS missing,
           COUNT(*) FILTER (WHERE cp.${pc.original} IS NULL) AS missing_original
    FROM deck_cards dc LEFT JOIN card_prices cp ON cp.oracle_id = dc.oracle_id
    WHERE dc.deck_id IN (SELECT lid FROM ${listsCte} WHERE lid IS NOT NULL)
    GROUP BY dc.deck_id
  )`;

export const NO_FILTERS: FieldFilters = { minPlayers: 0, platform: "all", top8: false };

