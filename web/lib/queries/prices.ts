// Price queries (lib/queries.ts re-exports them): list prices of the field, cost drivers per archetype,
// cheapest prices and trends per card, a card's printings and price history. Columns per currency
// come from priceCols (./sql.ts).
import { CURRENCIES, type Currency } from "../currency";
import { all, get } from "../db";
import { cardTermsWhere, type CardTerms } from "./card-filter";
import { siteMeta } from "./site-meta";
import {
  aggDecksWhere,
  DECK_TEXT,
  listPriceSql,
  NEAR_MEDIAN_LISTS,
  priceCols,
  summaries,
  type FieldFilters,
  type Fragment,
  type RangeFilters,
} from "./sql";

export interface DeckPrice {
  aid: number | null;
  lid: number;
  price: number; // main + side at cheapest printings, in the requested currency
  missing: number; // card rows without a price
}

/** Date of the price guide (EUR) or Scryfall price file (USD) card_prices was built from (site_meta, in memory). */
export async function cardPriceDate(cur: Currency): Promise<string | null> {
  const m = await siteMeta();
  return (cur === "usd" ? m.price_date_usd : m.price_date_eur) ?? null;
}

export interface ListPrice {
  id: number;
  url: string | null; // the deck on its source site (tcdecks.net / MTGTop8); decks link out there
  source: string;
  aid: number | null;
  lid: number;
  date: string;
  event: string | null;
  event_id: number;
  players: number | null;
  player: string | null;
  rank_text: string | null;
  rank_high: number | null;
  cheapest: number;
  original: number;
  missing: number;
  missing_original: number;
}

/** A list's totals in one currency (ListPrice; agg_lists has them per currency as <currency>_<total>). */
const TOTALS = ["cheapest", "original", "missing", "missing_original"] as const satisfies readonly (keyof ListPrice)[];

/**
 * Every field deck with a card list in the range, with its list's cheapest and original price in `cur`. From agg_decks
 * and agg_lists, one query (and one cached result, lib/db.ts) carries every currency's totals (lib/currency.ts
 * CURRENCIES), so a view in another currency (a crawler tries them all) asks nothing more.
 */
export async function fieldListPrices(f: FieldFilters, from: string | null, to: string | null, cur: Currency): Promise<ListPrice[]> {
  return deckListPrices(aggDecksWhere(f, from, to), cur);
}

/** Per currency (lib/currency.ts CURRENCIES), its agg_lists totals (table alias `l`) as <key>_cheapest, …; priceCols gives identifiers only. */
async function currencyTotals(l: string): Promise<string> {
  const cols = await Promise.all(
    CURRENCIES.map(async ({ key }) => {
      const a = (await priceCols(key)).agg;
      return TOTALS.map((t) => `${l}.${a}_${t} AS ${key}_${t}`).join(", ");
    }),
  );
  return cols.join(", ");
}

const OTHER_TOTALS = new Set(CURRENCIES.flatMap(({ key }) => TOTALS.map((t) => `${key}_${t}`)));

/** A row with every currency's totals (currencyTotals) as a ListPrice in `cur`. */
function inCurrency(r: Record<string, unknown>, cur: Currency): ListPrice {
  const out: Record<string, unknown> = {};
  for (const k in r) if (!OTHER_TOTALS.has(k)) out[k] = r[k];
  for (const t of TOTALS) out[t] = r[`${cur}_${t}`];
  return out as unknown as ListPrice;
}

/**
 * fieldListPrices from agg_decks (`w`: a WHERE over its rows `a`), newest first; `page`: LIMIT and OFFSET. One query
 * (and one cached result) for every currency, as fieldListPrices.
 */
async function deckListPrices(w: Fragment, cur: Currency, page?: { limit: number; offset: number }): Promise<ListPrice[]> {
  const rows = await all<Record<string, unknown>>(
    `SELECT a.id, d.url, d.source, a.aid, a.lid, a.date, e.name AS event, a.event_id, a.players, d.player, d.rank_text, a.rank_high,
            ${await currencyTotals("l")}
     FROM agg_decks a JOIN agg_lists l ON l.lid = a.lid ${DECK_TEXT}
     ${w.sql}
     ORDER BY a.date DESC, a.id${page ? " LIMIT ? OFFSET ?" : ""}`,
    [...w.params, ...(page ? [page.limit, page.offset] : [])],
  );
  return rows.map((r) => inCurrency(r, cur));
}

export interface DeckSearch {
  total: number; // the lists that match
  page: number; // the page shown (the one asked for, at most the last)
  pages: number;
  rows: ListPrice[]; // that page's lists, newest first
  byArch: { aid: number | null; n: number }[]; // the matching lists per archetype, most first (ties: the newest list first)
}

/**
 * The deck search (/decks): the field's card lists in the range under the filters (fieldListPrices) that match the card
 * filter, `perPage` a page, newest first. From agg_decks: the card filter checks agg_deck_cards (cardTermsWhere) and
 * the page is LIMIT / OFFSET in the same order.
 */
export async function deckSearch(f: RangeFilters, terms: CardTerms, page: number, perPage: number, cur: Currency): Promise<DeckSearch> {
  const paged = (total: number) => {
    const pages = Math.max(1, Math.ceil(total / perPage));
    return { pages, page: Math.min(Math.max(1, page), pages) };
  };
  const t = await cardTermsWhere(terms);
  const w = aggDecksWhere(f, f.from, f.to);
  const parts = [w.sql, ...(t.with ? [t.with.sql] : []), ...(t.without ? [`NOT (${t.without.sql})`] : [])];
  const where: Fragment = { sql: parts.join(" AND "), params: [...w.params, ...(t.with?.params ?? []), ...(t.without?.params ?? [])] };
  const byArch = (
    await all<{ aid: number | null; n: number }>(
      `SELECT aid, COUNT(*) AS n FROM (
         SELECT a.aid, row_number() OVER (ORDER BY a.date DESC, a.id) AS rn FROM agg_decks a JOIN agg_lists l ON l.lid = a.lid ${where.sql}
       ) m GROUP BY aid ORDER BY COUNT(*) DESC, MIN(rn)`,
      where.params,
    )
  ).map((r) => ({ aid: r.aid === null ? null : Number(r.aid), n: Number(r.n) }));
  const total = byArch.reduce((s, r) => s + r.n, 0);
  const p = paged(total);
  const rows = total ? await deckListPrices(where, cur, { limit: perPage, offset: (p.page - 1) * perPage }) : [];
  return { total, ...p, rows, byArch };
}

export interface CostDriver {
  aid: number | null;
  oracle_id: string;
  name: string;
  price: number; // Σ qty × cheapest price of this card over the archetype's lists near the median
  total: number; // Σ cheapest price of those lists
}

/**
 * Per archetype in the range: the card that adds the most to what its lists near the median
 * (NEAR_MEDIAN_LISTS) cost in `cur`, as the archetype page's "Where the money goes" works it out.
 */
export async function archetypeCostDrivers(f: FieldFilters, from: string, to: string, cur: Currency): Promise<CostDriver[]> {
  const col = (await priceCols(cur)).cheapest;
  // The lists near the median and their cards: from agg_deck_cards (copies per card, both boards). The copies are
  // added up per archetype and card before the prices are looked up: a few thousand lookups, not one per card row, and
  // the same exact sum (Σ qty × price = price × Σ qty). Each typical row joins agg_deck_cards on lid (two decks may
  // share a list: `typical` has a row per deck).
  const w = aggDecksWhere(f, from, to);
  const lists = `SELECT a.aid, a.lid FROM agg_decks a ${w.sql} AND a.lid IS NOT NULL`;
  const cards = `SELECT y.aid, k.oracle_id, y.q
       FROM (SELECT typical.aid, dc.n, SUM(dc.main_qty + dc.side_qty) AS q
             FROM typical JOIN agg_deck_cards dc ON dc.lid = typical.lid
             GROUP BY 1, 2) y
       JOIN card_keys k ON k.n = y.n`;
  return all<CostDriver>(
    `WITH lists AS MATERIALIZED (${lists}),
     priced AS (SELECT lists.aid, lists.lid, t.price FROM lists JOIN (${await listPriceSql("lists", cur)}) t ON t.lid = lists.lid),
     ${NEAR_MEDIAN_LISTS("priced")},
     totals AS (SELECT COALESCE(aid, -1) AS ak, SUM(price) AS total FROM typical GROUP BY 1),
     costs AS (
       SELECT x.aid, x.oracle_id, SUM(x.q * cp.${col}) AS price
       FROM (${cards}) x
       JOIN card_prices cp ON cp.oracle_id = x.oracle_id
       WHERE cp.${col} IS NOT NULL
       GROUP BY x.aid, x.oracle_id
     ),
     ranked AS (SELECT aid, oracle_id, price, ROW_NUMBER() OVER (PARTITION BY aid ORDER BY price DESC) AS rn FROM costs)
     SELECT ranked.aid, ranked.oracle_id, c.name, ranked.price, totals.total
     FROM ranked JOIN cards c ON c.oracle_id = ranked.oracle_id JOIN totals ON totals.ak = COALESCE(ranked.aid, -1)
     WHERE rn = 1`,
    w.params,
  );
}

export interface CardPrice {
  oracle_id: string;
  price: number; // cheapest printing: Cardmarket trend (low when no printing has a trend) or TCGplayer market price
  product_id: number | null; // that printing's product id on the marketplace (lib/currency.ts productUrl)
}

/** Cheapest-printing price per card (card_prices) in `cur`, for the given cards. */
export async function cheapestPrices(ids: string[], cur: Currency): Promise<Map<string, CardPrice>> {
  if (!ids.length) return new Map();
  const col = await priceCols(cur);
  const rows = await all<CardPrice>(
    `SELECT oracle_id, ${col.cheapest} AS price, ${col.cheapestId} AS product_id FROM card_prices
     WHERE ${col.cheapest} IS NOT NULL AND oracle_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  return new Map(rows.map((r) => [r.oracle_id, r]));
}

/** Price (main + side, in `cur`) of each field card list in the range, each card at its cheapest printing (card_prices). */
export async function deckPricesCheapest(f: FieldFilters, from: string, to: string, cur: Currency): Promise<DeckPrice[]> {
  const aw = aggDecksWhere(f, from, to);
  const pc = await priceCols(cur);
  // Per list from agg_lists when the schema has it, else added up from deck_cards; one row per archetype and list (two
  // field decks may share a list: counted, and its cards added up, once).
  const prices = (await summaries()).has("agg_lists")
    ? `SELECT lists.aid, lists.lid, a.${pc.agg}_cheapest AS price, a.${pc.agg}_missing AS missing
       FROM lists JOIN agg_lists a ON a.lid = lists.lid`
    : `SELECT lists.aid, lists.lid, COALESCE(SUM(dc.qty * cp.${pc.cheapest}), 0) AS price,
            COUNT(*) FILTER (WHERE cp.${pc.cheapest} IS NULL) AS missing
     FROM lists
     JOIN deck_cards dc ON dc.deck_id = lists.lid
     LEFT JOIN card_prices cp ON cp.oracle_id = dc.oracle_id
     GROUP BY lists.lid, lists.aid`;
  return all<DeckPrice>(`WITH lists AS MATERIALIZED (SELECT DISTINCT a.aid, a.lid FROM agg_decks a ${aw.sql} AND a.lid IS NOT NULL) ${prices}`, aw.params);
}

export interface CardTrend {
  oracle_id: string;
  price: number | null; // cheapest printing (card_prices, in the requested currency)
  now: number | null; // EUR: that printing's Cardmarket trend; USD: its market price in the latest snapshot
  before: number | null; // EUR: its 30-day average sale price; USD: its price in the snapshot a month earlier
}

export interface CardTrends {
  trends: Map<string, CardTrend>;
  // USD only: the site's own weekly snapshots (tcg_prices; Scryfall carries no average). `first` is
  // the earliest, `before` the latest one at least 28 days old (null until there is one, when no
  // card has a change yet). Null in EUR, where the price guide's own averages apply from day one.
  snapshots: { first: string; latest: string; before: string | null } | null;
}

/**
 * For each card, its cheapest printing's price now against a month ago: in EUR the Cardmarket
 * trend vs the guide's 30-day average; in USD the latest tcg_prices snapshot vs the snapshot
 * nearest to 28 days before it.
 */
export async function cardTrends(ids: string[], cur: Currency): Promise<CardTrends> {
  const pc = await priceCols(cur);
  if (cur === "eur") {
    const rows = ids.length
      ? await all<CardTrend>(
          `SELECT cp.oracle_id, cp.${pc.cheapest} AS price, c.trend AS now, c.avg30 AS before
           FROM card_prices cp
           LEFT JOIN cm_prices c ON c.id_product = cp.${pc.cheapestPrinting} AND c.date = cp.date
           WHERE cp.oracle_id IN (SELECT value FROM json_each(?))`,
          [JSON.stringify(ids)],
        )
      : [];
    return { trends: new Map(rows.map((r) => [r.oracle_id, r])), snapshots: null };
  }
  const span = await get<{ first: string | null; latest: string | null; before: string | null }>(
    `WITH span AS (SELECT MIN(date) AS first, MAX(date) AS latest FROM tcg_prices)
     SELECT first, latest, (SELECT MAX(date) FROM tcg_prices WHERE date <= date(span.latest, '-28 days')) AS before
     FROM span`,
  );
  if (!span?.first || !span.latest) return { trends: new Map(), snapshots: null };
  const rows = ids.length
    ? await all<CardTrend>(
        `SELECT cp.oracle_id, cp.${pc.cheapest} AS price, tn.usd AS now, tb.usd AS before
         FROM card_prices cp
         LEFT JOIN tcg_prices tn ON tn.scryfall_id = cp.${pc.cheapestPrinting} AND tn.date = ?
         LEFT JOIN tcg_prices tb ON tb.scryfall_id = cp.${pc.cheapestPrinting} AND tb.date = ?
         WHERE cp.oracle_id IN (SELECT value FROM json_each(?))`,
        [span.latest, span.before, JSON.stringify(ids)],
      )
    : [];
  return { trends: new Map(rows.map((r) => [r.oracle_id, r])), snapshots: { first: span.first, latest: span.latest, before: span.before } };
}

export interface CardPriceDetail {
  cheapest: number | null;
  cheapest_product: number | null; // marketplace product id (lib/currency.ts productUrl)
  cheapest_set: string | null;
  original: number | null;
  original_product: number | null;
  original_set: string | null;
  date: string | null;
}

/** The card's cheapest and original printing in `cur`, with their set names. */
export async function cardPriceDetail(oracleId: string, cur: Currency): Promise<CardPriceDetail | undefined> {
  const pc = await priceCols(cur);
  return get<CardPriceDetail>(
    `SELECT cp.${pc.cheapest} AS cheapest, cp.${pc.cheapestId} AS cheapest_product, pc.set_name AS cheapest_set,
            cp.${pc.original} AS original, cp.${pc.originalId} AS original_product, po.set_name AS original_set, cp.${pc.date} AS date
     FROM card_prices cp
     LEFT JOIN printings pc ON pc.scryfall_id = cp.${pc.cheapestScryfall}
     LEFT JOIN printings po ON po.scryfall_id = cp.original_id
     WHERE cp.oracle_id = ?`,
    [oracleId],
  );
}

export interface PricePoint {
  date: string;
  price: number; // EUR: Cardmarket trend (lowest listing without one); USD: TCGplayer market price
}

/**
 * The price history of the card's current cheapest printing in `cur`: every Cardmarket guide
 * snapshot kept (daily for 45 days, weekly before: scraper/cards.py prune_cm_prices), or every
 * weekly TCGplayer snapshot. The printing is today's cheapest, so a reprint shows from its own start.
 */
export async function cardPriceHistory(oracleId: string, cur: Currency): Promise<PricePoint[]> {
  const pc = await priceCols(cur);
  return cur === "eur"
    ? all<PricePoint>(
        `SELECT m.date, CASE WHEN m.trend IS NOT NULL AND m.low IS NOT NULL AND m.trend >= m.low * 0.5 THEN m.trend ELSE COALESCE(m.low, m.trend) END AS price
         FROM card_prices cp JOIN cm_prices m ON m.id_product = cp.${pc.cheapestPrinting}
         WHERE cp.oracle_id = ? AND COALESCE(m.trend, m.low) IS NOT NULL ORDER BY m.date`,
        [oracleId],
      )
    : all<PricePoint>(
        `SELECT t.date, t.usd AS price FROM card_prices cp JOIN tcg_prices t ON t.scryfall_id = cp.${pc.cheapestPrinting}
         WHERE cp.oracle_id = ? AND t.usd IS NOT NULL ORDER BY t.date`,
        [oracleId],
      );
}

