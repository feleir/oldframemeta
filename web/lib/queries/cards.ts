// Card queries (lib/queries.ts re-exports them): card details and colours, play rates over the field,
// the card pages (per month, per archetype, finishes, cards played with it), the search's card list,
// the /cards index (rates, unusual winners) and the "plays card" box's names.
import { NAME_KEY_SQL, nameKey } from "../card-names";
import { isRawKey, NOT_BASIC_SQL } from "../cards";
import type { Currency } from "../currency";
import { all, allIn, allUncached, get } from "../db";
import type { GameFormat } from "../formats";
import type { Finish } from "./decks";
import {
  aggDecksWhere,
  aggFieldFits,
  aggFieldWhere,
  cardNumber,
  cardSource,
  DECK_TEXT,
  FIELD_FROM,
  fieldWhere,
  LEAGUE_SQL,
  LIST_ID,
  listTotals,
  NO_FILTERS,
  priceCols,
  windowOf,
  windowRow,
  windowWhere,
  type FieldFilters,
  type Param,
  type RangeFilters,
  type Fragment,
} from "./sql";

export interface CardInfo {
  oracle_id: string;
  name: string;
  mana_cost: string | null;
  cmc: number | null;
  type_line: string | null;
  image_small: string | null;
  image_normal: string | null;
  artist: string | null; // of the printing shown (credited next to its art)
}

export async function cardInfo(ids: string[]): Promise<Map<string, CardInfo>> {
  if (!ids.length) return new Map();
  const rows = await all<CardInfo>(
    `SELECT oracle_id, name, mana_cost, cmc, type_line, image_small, image_normal, artist
     FROM cards WHERE oracle_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  return new Map(rows.map((r) => [r.oracle_id, r]));
}

/** Colour letters (cards.colors, e.g. "RU") per card. */
export async function cardColors(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await all<{ oracle_id: string; colors: string | null }>(
    "SELECT oracle_id, colors FROM cards WHERE oracle_id IN (SELECT value FROM json_each(?))",
    [JSON.stringify(ids)],
  );
  return new Map(rows.map((r) => [r.oracle_id, r.colors ?? ""]));
}

export interface CardLookup {
  oracle_id: string;
  name: string;
  type_line: string | null;
  mana_cost: string | null;
  cmc: number | null;
  image_normal: string | null;
  image_small: string | null;
  price: number | null; // one copy, cheapest printing, in the requested currency
  product_id: number | null; // that printing on the marketplace (lib/currency.ts productUrl)
  legality: string | null; // in the format asked for (Scryfall: legal, restricted, banned, not_legal); null when none was
  k1: string; // nameKey of the name
  k2: string; // nameKey of its first half for a split card ("fire" for Fire // Ice), else the same as k1
}

const FIRST_HALF = "CASE WHEN instr(c.name, ' // ') > 0 THEN substr(c.name, 1, instr(c.name, ' // ') - 1) ELSE c.name END";

/**
 * Cards by oracle id or by name (lib/card-names.ts nameKey; the first half of a split card matches too),
 * in the current format's cards table, with the cheapest price in `cur` and, with `legality`, that
 * format's legality: the deck builder's card details (lib/builder-queries.ts buildCards) and the Your
 * cards page's pasted names (lib/your-cards-queries.ts resolvePasted, `uncached`: one visitor's paste).
 */
export async function lookupCards(
  ids: string[],
  names: string[],
  cur: Currency,
  opts: { legality?: GameFormat; uncached?: boolean } = {},
): Promise<CardLookup[]> {
  // Sorted and without duplicates: the same cards give the same cache key.
  const oids = [...new Set(ids.filter((k) => !isRawKey(k)))].sort();
  const keys = [...new Set(names.map(nameKey))].sort();
  if (!oids.length && !keys.length) return [];
  const pc = await priceCols(cur);
  // Literal column names on purpose: interpolated into SQL, so one of these whatever the value is at runtime.
  const legality = opts.legality ? (opts.legality === "oldschool" ? "c.oldschool" : "c.premodern") : "NULL";
  // Omit the name_key() predicates when `names` is empty so SQLite uses the cards(oracle_id) PK directly.
  const whereParts: string[] = [];
  const params: Param[] = [];
  if (oids.length) {
    whereParts.push("c.oracle_id IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(oids));
  }
  if (keys.length) {
    const keysJson = JSON.stringify(keys);
    whereParts.push(`${NAME_KEY_SQL("c.name")} IN (SELECT value FROM json_each(?))`);
    whereParts.push(`${NAME_KEY_SQL(FIRST_HALF)} IN (SELECT value FROM json_each(?))`);
    params.push(keysJson, keysJson);
  }
  return (opts.uncached ? allUncached : all)<CardLookup>(
    `SELECT c.oracle_id, c.name, c.type_line, c.mana_cost, c.cmc, c.image_normal, c.image_small, cp.${pc.cheapest} AS price, cp.${pc.cheapestId} AS product_id,
            ${legality} AS legality, ${NAME_KEY_SQL("c.name")} AS k1, ${NAME_KEY_SQL(FIRST_HALF)} AS k2
     FROM cards c LEFT JOIN card_prices cp ON cp.oracle_id = c.oracle_id
     WHERE ${whereParts.join(" OR ")}
     ORDER BY c.name`,
    params,
  );
}

/** Field card lists in a month range, and how many of them main-deck each card (of `ids`, or every card). */
export async function fieldCardPlay(from: string, to: string, ids: string[] | null = null): Promise<{ lists: number; by: Map<string, number> }> {
  const src = await cardSource(NO_FILTERS, from, to);
  const idsJson = ids ? JSON.stringify(ids) : null;
  const rows = async () => {
    if (src.kind === "summary") {
      return all<{ oracle_id: string; n: number }>(
        `SELECT oracle_id, SUM(main) AS n FROM agg_card_month
         WHERE ${src.w.sql} AND main > 0${idsJson ? " AND oracle_id IN (SELECT value FROM json_each(?))" : ""}
         GROUP BY oracle_id`,
        idsJson ? [...src.w.params, idsJson] : src.w.params,
      );
    }
    const w = fieldWhere(NO_FILTERS, from, to);
    return all<{ oracle_id: string; n: number }>(
      `WITH lists AS (SELECT ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql})
       SELECT dc.oracle_id, COUNT(DISTINCT dc.deck_id) AS n
       FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid
       WHERE dc.board = 'main' AND dc.oracle_id IS NOT NULL${idsJson ? " AND dc.oracle_id IN (SELECT value FROM json_each(?))" : ""}
       GROUP BY dc.oracle_id`,
      idsJson ? [...w.params, idsJson] : w.params,
    );
  };
  const [lists, by] = await Promise.all([fieldListCount(NO_FILTERS, from, to), rows()]);
  return { lists, by: new Map(by.map((r) => [r.oracle_id, r.n])) };
}

/** The field's card lists in the range under the filters: from agg_field when it answers (aggFieldFits), else counted over the decks. */
async function fieldListCount(f: FieldFilters, from: string, to: string): Promise<number> {
  const summary = await aggFieldFits(f, from, to);
  const w = summary ? aggFieldWhere(f, from, to) : fieldWhere(f, from, to);
  const sql = summary ? `SELECT COALESCE(SUM(lists), 0) AS n FROM agg_field ${w.sql}` : `SELECT COUNT(${LIST_ID}) AS n ${FIELD_FROM} ${w.sql}`;
  return (await get<{ n: number }>(sql, w.params))?.n ?? 0;
}

// --- "plays card" filter (Archetypes, Rogue) -------------------------------------------------

/** Names of cards played in the range's field card lists, most played first (for the card box). */
export async function playedCardNames(f: FieldFilters, from: string, to: string): Promise<string[]> {
  const src = await cardSource(f, from, to);
  if (src.kind === "summary") {
    // Per month and card already (no archetype), with the card's name: a few thousand rows for a quarter, no join.
    return (
      await all<{ name: string }>(
        `SELECT name FROM agg_card_month
         WHERE ${src.w.sql} AND name IS NOT NULL
         GROUP BY name ORDER BY SUM(lists) DESC, name`,
        src.w.params,
      )
    ).map((r) => r.name);
  }
  const aw = aggDecksWhere(f, from, to);
  return (
    await all<{ name: string }>(
      `WITH lists AS MATERIALIZED (SELECT a.lid FROM agg_decks a ${aw.sql} AND a.lid IS NOT NULL)
       SELECT c.name FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid JOIN cards c ON c.oracle_id = dc.oracle_id
       GROUP BY c.name ORDER BY COUNT(DISTINCT lists.lid) DESC, c.name`,
      aw.params,
    )
  ).map((r) => r.name);
}

// --- card pages (/cards/[slug]) and card search ----------------------------------------------
//
// A card page's field figures (per month, per archetype, the field's plays of the cards played with it) come from
// the card summaries when they cover the filters (cardPageSource), else from agg_decks + agg_deck_cards; its own
// lists and finishes come from agg_decks + agg_deck_cards under every filter, then cached like any result.

export interface CardPageInfo extends CardInfo {
  colors: string | null;
  premodern: string | null; // Scryfall legality in Premodern: legal, banned, not_legal
  oldschool: string | null; // in Old School: legal, restricted, banned, not_legal
  reserved: number | null;
}

/**
 * The card whose name slugifies to `slug` (lib/slug.ts), in the current format's cards table (the first by name if two
 * do): card_keys.slug (scraper/metasql.py card_slugs, with its twin slugify), by its index.
 */
export async function cardBySlug(slug: string): Promise<CardPageInfo | undefined> {
  const hit = await get<{ oracle_id: string }>("SELECT oracle_id FROM card_keys WHERE slug = ? AND oracle_id IS NOT NULL ORDER BY name LIMIT 1", [slug]);
  if (!hit) return undefined;
  return get<CardPageInfo>(
    `SELECT oracle_id, name, mana_cost, cmc, type_line, colors, image_small, image_normal,
            artist, premodern, oldschool, reserved
     FROM cards WHERE oracle_id = ?`,
    [hit.oracle_id],
  );
}

/**
 * Where a card page's figures come from (cardSource): the card summaries when they cover the filters (agg_field,
 * agg_card_lists, agg_card_month: a few ms), else (`raw`) agg_decks + agg_deck_cards.
 */
const cardPageSource = (f: FieldFilters, from: string, to: string) => cardSource(f, from, to);

export interface CardMonth {
  month: string;
  lists: number; // field card lists that month
  playing: number; // of them, lists with the card (either board)
  main: number; // lists with it main deck
}

/** Per month in the range: field card lists and those playing the card. */
export async function cardMonthly(oracleId: string, f: FieldFilters, from: string, to: string): Promise<CardMonth[]> {
  const src = await cardPageSource(f, from, to);
  if (src.kind === "summary") {
    const a = aggFieldWhere(f, from, to);
    return all<CardMonth>(
      `WITH fl AS (SELECT month, SUM(lists) AS lists FROM agg_field ${a.sql} GROUP BY month),
       p AS (SELECT month, SUM(lists) AS n, SUM(main) AS main FROM agg_card_month WHERE oracle_id = ? AND ${src.w.sql} GROUP BY month)
       SELECT fl.month, fl.lists, COALESCE(p.n, 0) AS playing, COALESCE(p.main, 0) AS main
       FROM fl LEFT JOIN p ON p.month = fl.month
       ORDER BY fl.month`,
      [...a.params, oracleId, ...src.w.params],
    );
  }
  // Filters the card summaries do not cover: agg_decks + agg_deck_cards under every filter.
  const a = aggDecksWhere(f, from, to);
  const n = await cardNumber(oracleId);
  return all<CardMonth>(
    `SELECT a.month, COUNT(a.lid) AS lists, COUNT(dc.lid) AS playing,
            COUNT(*) FILTER (WHERE dc.main_qty > 0) AS main
     FROM agg_decks a LEFT JOIN agg_deck_cards dc ON dc.lid = a.lid AND dc.n = ?
     ${a.sql}
     GROUP BY a.month ORDER BY a.month`,
    [n, ...a.params],
  );
}

export interface CardArchetypeUse {
  aid: number | null;
  decks: number; // field decks of the archetype in the range (its share of the field)
  lists: number; // its card lists
  playing: number; // lists with the card in either board
  main: number; // lists with it main deck
  side: number; // lists with it in the sideboard
  main_copies: number; // copies over the lists playing it main deck
  side_copies: number;
}

/** Per archetype in the range: decks, card lists, lists playing the card and copies by board. */
export async function cardArchetypeUse(oracleId: string, f: RangeFilters): Promise<CardArchetypeUse[]> {
  const { from, to } = f;
  const src = await cardPageSource(f, from, to);
  // agg_* group "no archetype" as a NULL aid; COALESCE(aid, -1) joins it like any other.
  const out = `SELECT fl.aid, fl.decks, fl.lists, COALESCE(p.n, 0) AS playing, COALESCE(b.main, 0) AS main, COALESCE(b.side, 0) AS side,
              COALESCE(b.main_copies, 0) AS main_copies, COALESCE(b.side_copies, 0) AS side_copies
       FROM fl LEFT JOIN p ON COALESCE(p.aid, -1) = COALESCE(fl.aid, -1) LEFT JOIN b ON COALESCE(b.aid, -1) = COALESCE(fl.aid, -1)
       ORDER BY COALESCE(p.n, 0) DESC, fl.decks DESC`;
  if (src.kind === "summary") {
    const a = aggFieldWhere(f, from, to);
    return all<CardArchetypeUse>(
      `WITH fl AS (SELECT aid, SUM(decks) AS decks, SUM(lists) AS lists FROM agg_field ${a.sql} GROUP BY aid),
       p AS (SELECT aid, SUM(lists) AS n, SUM(main) AS main, SUM(side) AS side, SUM(main_copies) AS main_copies,
                    SUM(side_copies) AS side_copies
             FROM agg_card_lists WHERE oracle_id = ? AND ${src.w.sql} GROUP BY aid),
       b AS (SELECT * FROM p)
       ${out}`,
      [...a.params, oracleId, ...src.w.params],
    );
  }
  // Filters the card summaries do not cover: agg_decks + agg_deck_cards under every filter.
  const a = aggDecksWhere(f, from, to);
  const n = await cardNumber(oracleId);
  return all<CardArchetypeUse>(
    `SELECT a.aid, COUNT(*) AS decks, COUNT(a.lid) AS lists, COUNT(dc.lid) AS playing,
            COUNT(*) FILTER (WHERE dc.main_qty > 0) AS main, COUNT(*) FILTER (WHERE dc.side_qty > 0) AS side,
            COALESCE(SUM(dc.main_qty), 0) AS main_copies, COALESCE(SUM(dc.side_qty), 0) AS side_copies
     FROM agg_decks a LEFT JOIN agg_deck_cards dc ON dc.lid = a.lid AND dc.n = ?
     ${a.sql}
     GROUP BY a.aid ORDER BY 4 DESC, 2 DESC`,
    [n, ...a.params],
  );
}

export interface CardFinish extends Finish {
  main: number | null; // copies main deck
  side: number | null; // copies in the sideboard
  deck_id: number; // the deck's page on this site (/decks/[id])
}

/** Field decks in the range whose list plays the card, newest first, with copies and list prices in `cur`; `top8` keeps top-8 finishes. */
export async function cardFinishes(oracleId: string, f: RangeFilters, top8: boolean, cur: Currency): Promise<CardFinish[]> {
  const { from, to } = f;
  // The decks whose list plays it: agg_deck_cards (indexed on (n, lid)), copies from its qty columns.
  const a = aggDecksWhere(f, from, to);
  const n = await cardNumber(oracleId);
  return all<CardFinish>(
    `WITH lists AS (
       SELECT a.id, a.id AS deck_id, d.url, d.source, a.date, e.name AS event, e.url AS event_url, a.players, d.player, d.rank_text,
              a.rank_high, d.rank_low, a.aid AS archetype_id, ar.name AS archetype, a.lid,
              NULLIF(dc.main_qty, 0) AS main, NULLIF(dc.side_qty, 0) AS side
       FROM agg_decks a JOIN agg_deck_cards dc ON dc.lid = a.lid AND dc.n = ? ${DECK_TEXT} LEFT JOIN archetypes ar ON ar.id = a.aid
       ${a.sql}${top8 ? " AND a.rank_high <= 8" : ""}
     ), ${await listTotals("lists", cur)}
     SELECT lists.*, totals.cheapest, totals.missing
     FROM lists LEFT JOIN totals ON totals.lid = lists.lid
     ORDER BY lists.date DESC, lists.event, lists.rank_low, lists.id`,
    [n, ...a.params],
  );
}

export interface CoPlayed {
  oracle_id: string;
  name: string;
  image_normal: string | null;
  with_n: number; // lists main-decking the card that also main-deck this one
  field_n: number; // field lists main-decking this one
  card_lists: number; // lists main-decking the card
  lists: number; // field lists in the range
}

/** Main-deck cards most over-represented in the lists that main-deck the card (basic lands left out). */
export async function coPlayed(oracleId: string, f: RangeFilters, limit = 10): Promise<CoPlayed[]> {
  const { from, to } = f;
  // The card's own lists from agg_decks + agg_deck_cards; the whole field's
  // counts (`lists` in `n`, `fld`) from the summaries when they answer, else over the field's lists the same way.
  const src = await cardPageSource(f, from, to);
  return coPlayedFromDecks(oracleId, f, src, limit);
}

/** coPlayed over agg_decks + agg_deck_cards: the lists main-decking the card, and the other main-deck cards by number. */
async function coPlayedFromDecks(oracleId: string, f: RangeFilters, src: Awaited<ReturnType<typeof cardPageSource>>, limit: number): Promise<CoPlayed[]> {
  const { from, to } = f;
  const w = aggDecksWhere(f, from, to);
  const n = await cardNumber(oracleId);
  const a = aggFieldWhere(f, from, to);
  const fieldLists: Fragment =
    src.kind === "summary" ? { sql: `SELECT COALESCE(SUM(lists), 0) FROM agg_field ${a.sql}`, params: a.params } : { sql: "SELECT COUNT(lid) FROM lists", params: [] };
  const fieldPlays: Fragment =
    src.kind === "summary"
      ? {
          sql: `SELECT oracle_id, SUM(main) AS n FROM agg_card_month WHERE ${src.w.sql} AND main > 0 AND oracle_id IN (SELECT oracle_id FROM co) GROUP BY oracle_id`,
          params: src.w.params,
        }
      : {
          sql: `SELECT co.oracle_id, COUNT(*) AS n
                FROM (SELECT DISTINCT lid FROM lists WHERE lid IS NOT NULL) l
                JOIN agg_deck_cards dc ON dc.lid = l.lid AND dc.main_qty > 0
                JOIN co ON co.kn = dc.n
                GROUP BY co.oracle_id`,
          params: [],
        };
  return all<CoPlayed>(
    `WITH lists AS MATERIALIZED (SELECT a.lid FROM agg_decks a ${w.sql}),
     hit AS MATERIALIZED (SELECT DISTINCT l.lid FROM lists l JOIN agg_deck_cards dc ON dc.lid = l.lid AND dc.n = ? AND dc.main_qty > 0),
     n AS (SELECT (SELECT COUNT(*) FROM hit) AS card_lists, (${fieldLists.sql}) AS lists),
     co AS MATERIALIZED (SELECT k.oracle_id, k.n AS kn, COUNT(*) AS n FROM hit JOIN agg_deck_cards dc ON dc.lid = hit.lid AND dc.main_qty > 0 JOIN card_keys k ON k.n = dc.n
            WHERE k.oracle_id IS NOT NULL AND k.oracle_id <> ?
            GROUP BY k.oracle_id, k.n),
     fld AS (${fieldPlays.sql})
     SELECT co.oracle_id, c.name, c.image_normal, co.n AS with_n, fld.n AS field_n, n.card_lists, n.lists
     FROM co JOIN fld ON fld.oracle_id = co.oracle_id JOIN cards c ON c.oracle_id = co.oracle_id CROSS JOIN n
     WHERE ${NOT_BASIC_SQL} AND co.n * 5 >= n.card_lists
     ORDER BY co.n * 1.0 / NULLIF(n.card_lists, 0) - fld.n * 1.0 / NULLIF(n.lists, 0) DESC, co.n DESC, co.oracle_id
     LIMIT ?`,
    [...w.params, n, ...fieldLists.params, oracleId, ...fieldPlays.params, limit],
  );
}

export interface CoPlayedHere {
  oracle_id: string;
  name: string;
  image_normal: string | null;
  with_n: number; // lists main-decking the card (in archetypes with lists without it) that also main-deck this one
  card_lists: number; // those lists
  expected: number; // lists expected to main-deck this one if the card changed nothing: per archetype, its rate in the archetype's lists without the card
  base_lists: number; // the lists without the card the rates come from
}

/**
 * Main-deck cards that go with the card beyond its archetypes: in the lists with it, against the lists
 * of the same archetypes without it (each archetype weighted by the card's lists in it). A card always
 * played in an archetype has nothing to compare there, so those archetypes are left out. Basic lands too.
 */
export async function coPlayedInArchetypes(oracleId: string, f: RangeFilters, limit = 10): Promise<CoPlayedHere[]> {
  const { from, to } = f;
  // The same over agg_decks + agg_deck_cards: main-deck cards by number (card_keys), at the raw
  // query's grain: `lists` and `base` a row per deck (two decks may share a list), `hitall` per (archetype, list), and
  // the card counts over distinct lists (COUNT(DISTINCT deck_id) there).
  const a = aggDecksWhere(f, from, to);
  const n = await cardNumber(oracleId);
  return all<CoPlayedHere>(
    `WITH lists AS MATERIALIZED (SELECT COALESCE(a.aid, -1) AS ak, a.lid FROM agg_decks a ${a.sql} AND a.lid IS NOT NULL),
     hitall AS MATERIALIZED (SELECT DISTINCT l.ak, l.lid FROM lists l JOIN agg_deck_cards dc ON dc.lid = l.lid AND dc.n = ? AND dc.main_qty > 0),
     base AS MATERIALIZED (SELECT ak, lid FROM lists WHERE ak IN (SELECT ak FROM hitall) AND lid NOT IN (SELECT lid FROM hitall)),
     arch AS MATERIALIZED (SELECT ak, COUNT(*) AS n FROM base GROUP BY ak),
     hit AS MATERIALIZED (SELECT * FROM hitall WHERE ak IN (SELECT ak FROM arch)),
     mix AS (SELECT ak, COUNT(*) AS n FROM hit GROUP BY ak),
     n AS (SELECT (SELECT COUNT(*) FROM hit) AS card_lists, (SELECT COUNT(*) FROM base) AS base_lists),
     co AS MATERIALIZED (
       SELECT k.n AS kn, k.oracle_id, c.name, c.image_normal, COUNT(DISTINCT hit.lid) AS n
       FROM hit JOIN agg_deck_cards dc ON dc.lid = hit.lid AND dc.main_qty > 0
       JOIN card_keys k ON k.n = dc.n JOIN cards c ON c.oracle_id = k.oracle_id
       WHERE k.oracle_id IS NOT NULL AND k.oracle_id <> ? AND ${NOT_BASIC_SQL}
       GROUP BY k.n, k.oracle_id, c.name, c.image_normal
       HAVING COUNT(DISTINCT hit.lid) * 5 >= (SELECT card_lists FROM n)
     ),
     br AS (
       SELECT base.ak, co.oracle_id, COUNT(DISTINCT base.lid) AS n
       FROM co CROSS JOIN agg_deck_cards dc ON dc.n = co.kn AND dc.main_qty > 0
       JOIN base ON base.lid = dc.lid
       GROUP BY base.ak, co.oracle_id
     ),
     exp AS (SELECT br.oracle_id, SUM(mix.n * br.n * 1.0 / arch.n) AS e FROM br JOIN mix ON mix.ak = br.ak JOIN arch ON arch.ak = br.ak GROUP BY br.oracle_id)
     SELECT co.oracle_id, co.name, co.image_normal, co.n AS with_n, n.card_lists, COALESCE(exp.e, 0) AS expected, n.base_lists
     FROM co LEFT JOIN exp ON exp.oracle_id = co.oracle_id CROSS JOIN n
     ORDER BY (co.n - COALESCE(exp.e, 0)) * 1.0 / NULLIF(n.card_lists, 0) DESC, co.n DESC, co.oracle_id
     LIMIT ?`,
    [...a.params, n, oracleId, limit],
  );
}

export interface SearchCard {
  oracle_id: string;
  name: string;
  mana_cost: string | null;
  type_line: string | null;
  image_small: string | null;
  legality: string | null; // in this format (Scryfall): legal, restricted, banned, not_legal
  lists: number; // field card lists playing it over the last 12 months with data
  of: number; // field card lists over those months
}

/**
 * A format's searchable cards: its legal (banned, restricted) cards and any card its lists play, with
 * how many lists played each over the last 12 months with data (for ranking and the search rows).
 * Read through `allIn`, so the search covers both formats from one request.
 */
export async function searchableCards(fmt: GameFormat): Promise<SearchCard[]> {
  const legality = fmt === "oldschool" ? "oldschool" : "premodern"; // a literal column name: it is interpolated into SQL
  // From the summaries (metasql builds them in both schemas): lists per card and month, field lists per
  // month. agg_card_month has the card's lists per month without the archetype (a fifth of agg_card_lists' rows).
  return allIn<SearchCard>(
    fmt,
    `WITH win AS (SELECT strftime('%Y-%m', MAX(month) || '-01', '-11 months') AS lo, MAX(month) AS hi FROM agg_field),
     played AS (SELECT a.oracle_id, SUM(a.lists) AS n FROM agg_card_month a, win
                WHERE a.month >= win.lo AND a.month <= win.hi GROUP BY a.oracle_id),
     total AS (SELECT COALESCE(SUM(f.lists), 0) AS n FROM agg_field f, win WHERE f.month >= win.lo AND f.month <= win.hi)
     SELECT c.oracle_id, c.name, c.mana_cost, c.type_line, c.image_small, c.${legality} AS legality,
            COALESCE(p.n, 0) AS lists, (SELECT n FROM total) AS of
     FROM cards c LEFT JOIN played p ON p.oracle_id = c.oracle_id
     WHERE c.${legality} IN ('legal', 'restricted', 'banned') OR EXISTS (SELECT 1 FROM agg_card_month a WHERE a.oracle_id = c.oracle_id)
     ORDER BY COALESCE(p.n, 0) DESC, c.name`,
  );
}

export interface CardRate {
  oracle_id: string;
  name: string;
  image_normal: string | null;
  mana_cost: string | null;
  type_line: string | null;
  playing: number; // field card lists playing it, either board
  main: number; // lists with it main deck
  archetypes: number; // archetypes (classified) with a list playing it
}

/** Every card played in the range's field card lists, with lists playing it; plus the lists in the range. */
export async function fieldCardRates(f: FieldFilters, from: string, to: string): Promise<{ lists: number; cards: CardRate[] }> {
  const src = await cardPageSource(f, from, to);
  const win = await windowOf(f, from, to);
  const ww = win && (await windowRow(win)) ? windowWhere(win) : null;
  const rates = () => {
    if (ww) {
      // A preset range: win_cards has each card's figures, its archetypes counted once (what does not add up by month).
      return all<CardRate>(
        `SELECT p.oracle_id, c.name, c.image_normal, c.mana_cost, c.type_line, p.lists AS playing, p.main, p.archetypes
         FROM (SELECT * FROM win_cards WHERE ${ww.sql}) p JOIN cards c ON c.oracle_id = p.oracle_id
         ORDER BY p.lists DESC, c.name`,
        ww.params,
      );
    }
    if (src.kind === "summary") {
      return all<CardRate>(
        `WITH p AS (SELECT oracle_id, SUM(lists) AS playing, SUM(main) AS main, COUNT(DISTINCT aid) AS archetypes
                    FROM agg_card_lists WHERE ${src.w.sql} AND oracle_id IS NOT NULL GROUP BY oracle_id)
         SELECT p.oracle_id, c.name, c.image_normal, c.mana_cost, c.type_line, p.playing, p.main, p.archetypes
         FROM p JOIN cards c ON c.oracle_id = p.oracle_id
         ORDER BY p.playing DESC, c.name`,
        src.w.params,
      );
    }
    const w = fieldWhere(f, from, to);
    return all<CardRate>(
      `WITH lists AS MATERIALIZED (SELECT d.archetype_id AS aid, ${LIST_ID} AS lid ${FIELD_FROM} ${w.sql}),
       rows AS (SELECT dc.oracle_id, lists.lid, lists.aid, MAX(CASE WHEN dc.board = 'main' THEN 1 ELSE 0 END) AS main
                FROM lists JOIN deck_cards dc ON dc.deck_id = lists.lid
                WHERE dc.oracle_id IS NOT NULL GROUP BY dc.oracle_id, lists.lid, lists.aid)
       SELECT r.oracle_id, c.name, c.image_normal, c.mana_cost, c.type_line, COUNT(*) AS playing,
              COUNT(*) FILTER (WHERE r.main) AS main, COUNT(DISTINCT r.aid) AS archetypes
       FROM rows r JOIN cards c ON c.oracle_id = r.oracle_id
       GROUP BY r.oracle_id, c.name, c.image_normal, c.mana_cost, c.type_line
       ORDER BY COUNT(*) DESC, c.name`,
      w.params,
    );
  };
  const [lists, cards] = await Promise.all([fieldListCount(f, from, to), rates()]);
  return { lists, cards };
}

export interface RareTop {
  oracle_id: string;
  name: string;
  lists: number; // the range's card lists playing it (either board)
  deck_id: number; // its best top-8 list (best placing, then the biggest event)
  rank_text: string | null;
  players: number | null;
  event: string | null;
  date: string;
  archetype: string | null;
}

/**
 * Cards in at most `maxLists` of the range's card lists (MTGO leagues aside), at least one of which
 * made a top 8: the unusual cards that won something (lib/card-discovery.ts). One row per card, with
 * its best finish (the best placing, then the biggest event, the newest, the lowest deck id). The cards from
 * agg_card_month (its `league` column) when the card summaries cover the filters and every list stands for one field
 * deck (cardSource: listsAddUp; the raw query counts decks), their finishes from agg_decks + agg_deck_cards.
 */
export async function rareTopCards(f: RangeFilters, maxLists = 3): Promise<RareTop[]> {
  const { from, to } = f;
  const src = await cardSource(f, from, to);
  if (src.kind === "summary") {
    const a = aggDecksWhere(f, from, to);
    return all<RareTop>(
      `WITH rare AS MATERIALIZED (
         SELECT m.oracle_id, k.n, SUM(m.lists) AS lists FROM agg_card_month m JOIN card_keys k ON k.key = m.oracle_id
         WHERE ${src.w.sql} AND NOT m.league
         GROUP BY m.oracle_id, k.n HAVING SUM(m.lists) <= ? AND COALESCE(SUM(m.lists) FILTER (WHERE m.top8), 0) > 0
       ),
       top AS MATERIALIZED (
         SELECT a.id, a.aid, a.lid, a.rank_high, a.players, a.date, a.event_id FROM agg_decks a
         ${a.sql} AND a.lid IS NOT NULL AND NOT a.league AND a.rank_high <= 8
       ),
       u AS (
         SELECT rare.oracle_id, rare.lists, top.id, top.aid, top.rank_high, top.players, top.date, top.event_id,
                ROW_NUMBER() OVER (PARTITION BY rare.oracle_id ORDER BY top.rank_high, top.players DESC NULLS LAST, top.date DESC, top.id) AS rn
         FROM top JOIN agg_deck_cards dc ON dc.lid = top.lid JOIN rare ON rare.n = dc.n
       )
       SELECT u.oracle_id, c.name, u.lists, u.id AS deck_id, d.rank_text, u.players, e.name AS event, u.date,
              ar.name AS archetype
       FROM u JOIN cards c ON c.oracle_id = u.oracle_id JOIN decks d ON d.id = u.id JOIN events e ON e.id = u.event_id
       LEFT JOIN archetypes ar ON ar.id = u.aid
       WHERE u.rn = 1 AND ${NOT_BASIC_SQL}
       ORDER BY u.oracle_id`,
      [...src.w.params, maxLists, ...a.params],
    );
  }
  const w = fieldWhere(f, from, to);
  return all<RareTop>(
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

/**
 * The `n` cards played in the most lists (main deck or sideboard) over the 12 months up to the last
 * month with data, basic lands left out, most played first: the sitemap's card pages.
 */
export async function mostPlayedCardNames(fmt: GameFormat, n: number): Promise<string[]> {
  const rows = await allIn<{ name: string }>(
    fmt,
    `WITH last AS (SELECT MAX(month) AS m FROM agg_card_month)
     SELECT c.name
     FROM agg_card_month a JOIN cards c ON c.oracle_id = a.oracle_id, last
     WHERE a.month > strftime('%Y-%m', last.m || '-01', '-12 months') AND ${NOT_BASIC_SQL}
     GROUP BY c.name
     ORDER BY SUM(a.lists) DESC, c.name
     LIMIT ?`,
    [n],
  );
  return rows.map((r) => r.name);
}

