// Deck and event queries (lib/queries.ts re-exports them): a deck and its card list, an event's decks,
// top-8 finishes (Rogue), the field's list ids and list colours.
import type { Board } from "../cards";
import type { Currency } from "../currency";
import { all, get } from "../db";
import { aggDecksWhere, DECK_TEXT, FIELD_FROM, IN_FIELD, LIST_ID, listTotals, priceCols, type FieldFilters, type RangeFilters } from "./sql";

// --- decks ---------------------------------------------------------------------------------------

export interface DeckDetail {
  id: number;
  source: string;
  url: string | null;
  player: string | null;
  label: string | null;
  variant: string | null;
  rank_text: string | null;
  has_list: number;
  archetype_id: number | null;
  archetype: string | null;
  macro: string | null;
  event_id: number;
  event: string | null;
  date: string | null;
  players: number | null;
  platform: string | null;
  event_url: string | null;
  archetype_method: string | null; // how archetype_id was decided (scraper/classify.py)
}

const DECK_SELECT = `
  SELECT d.id, d.source, d.url, d.player, d.archetype AS label, d.variant, d.rank_text, d.has_list,
         d.archetype_id, a.name AS archetype, a.macro, e.id AS event_id, e.name AS event, e.date,
         e.players, e.platform, e.url AS event_url, d.archetype_method
  FROM decks d JOIN events e ON e.id = d.event_id LEFT JOIN archetypes a ON a.id = d.archetype_id`;

export async function deck(id: number): Promise<DeckDetail | undefined> {
  return get<DeckDetail>(`${DECK_SELECT} WHERE d.id = ?`, [id]);
}

// --- events --------------------------------------------------------------------------------------

/** The event's page on its source site. */
export async function eventUrl(id: number): Promise<string | null> {
  return (await get<{ url: string | null }>("SELECT url FROM events WHERE id = ?", [id]))?.url ?? null;
}

// --- rogue decks (/rogue) --------------------------------------------------------------------

export interface Finish {
  id: number;
  url: string | null;
  source: string;
  date: string;
  event: string | null;
  event_url: string | null;
  players: number | null; // null for events without a count (a list found by the deck search)
  player: string | null;
  rank_text: string | null;
  rank_high: number | null;
  archetype_id: number | null;
  archetype: string | null;
  lid: number | null;
  cheapest: number | null; // list at cheapest printings (null without a card list)
  missing: number | null;
}

/**
 * Top-8 finishes of field decks at events with at least `minPlayers` players, newest first, with list prices in `cur`.
 * The place and the size are read as given, so an MTGO league's 5-0 lists ("of 16 players", places 1–8) count at 16
 * unless the filters read standings (fieldConditions); /rogue keeps that at its 16-player size (the owner's call).
 */
export async function topFinishes(f: FieldFilters, from: string, to: string, minPlayers: number, cur: Currency): Promise<Finish[]> {
  // From agg_decks (the place and the size are its columns); the text shown from the deck and event.
  const w = aggDecksWhere(f, from, to);
  const lists = `SELECT a.id, d.url, d.source, a.date, e.name AS event, e.url AS event_url, a.players, d.player, d.rank_text,
              a.rank_high, d.rank_low, a.aid AS archetype_id, ar.name AS archetype, a.lid
       FROM agg_decks a ${DECK_TEXT} LEFT JOIN archetypes ar ON ar.id = a.aid
       ${w.sql} AND a.rank_high <= 8 AND a.players >= ?`;
  return all<Finish>(
    `WITH lists AS (${lists}), ${await listTotals("lists", cur)}
     SELECT lists.*, totals.cheapest, totals.missing
     FROM lists LEFT JOIN totals ON totals.lid = lists.lid
     ORDER BY lists.date DESC, lists.event, lists.rank_low, lists.id`,
    [...w.params, minPlayers],
  );
}

/**
 * Per card list, the colours of its main-deck non-land cards, in WUBRG order ("UR"); "" for a colourless list; none for
 * a list without such a card: agg_decks.colors (scraper/metasql.py agg_decks_sql works them out for the field's lists).
 */
export async function listColors(lids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!lids.length) return out;
  const rows = await all<{ lid: number; colors: string }>(
    "SELECT DISTINCT lid, colors FROM agg_decks WHERE lid IN (SELECT value FROM json_each(?)) AND colors IS NOT NULL",
    [JSON.stringify(lids)],
  );
  for (const r of rows) out.set(Number(r.lid), r.colors);
  return out;
}

// --- deck pages (/decks/[id]) ----------------------------------------------------------------

export interface DeckPage extends DeckDetail {
  lid: number | null; // the deck whose card list stands for this one (itself, or its linked MTGTop8 deck)
  list_url: string | null; // that list's page on its source, when it is another deck
  list_source: string | null;
  in_field: boolean; // counted in the field (an MTGTop8 deck linked to a tcdecks deck is not: the tcdecks one is)
  wins: number | null; // match record (mtgo.com Challenge and TopDeck.gg decks: scraper/mtgo.py, scraper/topdeck.py)
  losses: number | null;
  draws: number | null; // TopDeck.gg only
}

/** A deck with the deck its card list comes from. */
export async function deckPage(id: number): Promise<DeckPage | undefined> {
  const row = await get<Omit<DeckPage, "in_field"> & { in_field: number | boolean }>(
    `SELECT d.id, d.source, d.url, d.player, d.archetype AS label, COALESCE(d.variant, t8.variant) AS variant, d.rank_text, d.has_list,
            d.archetype_id, a.name AS archetype, a.macro, e.id AS event_id, e.name AS event, e.date, e.players, e.platform,
            e.url AS event_url, d.archetype_method, d.wins, d.losses, d.draws,
            ${LIST_ID} AS lid, CASE WHEN d.has_list = 1 THEN NULL ELSE t8.url END AS list_url,
            CASE WHEN d.has_list = 1 THEN NULL ELSE t8.source END AS list_source,
            ${IN_FIELD} AS in_field
     ${FIELD_FROM}
     LEFT JOIN archetypes a ON a.id = d.archetype_id
     WHERE d.id = ?`,
    [id],
  );
  return row ? { ...row, in_field: Boolean(row.in_field) } : undefined;
}

export interface DeckCard {
  board: Board;
  raw_name: string;
  qty: number;
  oracle_id: string | null;
  name: string; // the card's name, else the name as the list wrote it
  mana_cost: string | null;
  cmc: number | null;
  type_line: string | null;
  image_normal: string | null;
  price: number | null; // cheapest printing, one copy, in the requested currency
  original: number | null; // original printing, one copy
  product_id: number | null; // the cheapest printing on the marketplace
}

/** The cards of a list (deck id), with prices in `cur`. */
export async function deckCards(lid: number, cur: Currency): Promise<DeckCard[]> {
  const pc = await priceCols(cur);
  return all<DeckCard>(
    `SELECT dc.board, dc.raw_name, dc.qty, dc.oracle_id, COALESCE(c.name, dc.raw_name) AS name, c.mana_cost, c.cmc, c.type_line, c.image_normal,
            cp.${pc.cheapest} AS price, cp.${pc.original} AS original, cp.${pc.cheapestId} AS product_id
     FROM deck_cards dc LEFT JOIN cards c ON c.oracle_id = dc.oracle_id LEFT JOIN card_prices cp ON cp.oracle_id = dc.oracle_id
     WHERE dc.deck_id = ?
     ORDER BY dc.board, c.cmc NULLS LAST, COALESCE(c.name, dc.raw_name)`,
    [lid],
  );
}

export interface EventDeck {
  id: number;
  player: string | null;
  rank_text: string | null;
  rank_high: number | null;
  archetype: string | null;
  lid: number | null;
  cheapest: number | null;
  missing: number | null;
}

/** The field decks of an event, by placing, with list prices in `cur`. */
export async function eventDecks(eventId: number, cur: Currency): Promise<EventDeck[]> {
  return all<EventDeck>(
    `WITH lists AS (
       SELECT d.id, d.player, d.rank_text, d.rank_high, d.rank_low, a.name AS archetype, ${LIST_ID} AS lid
       ${FIELD_FROM} LEFT JOIN archetypes a ON a.id = d.archetype_id
       WHERE ${IN_FIELD} AND d.event_id = ?
     ), ${await listTotals("lists", cur)}
     SELECT lists.id, lists.player, lists.rank_text, lists.rank_high, lists.archetype, lists.lid, totals.cheapest, totals.missing
     FROM lists LEFT JOIN totals ON totals.lid = lists.lid
     ORDER BY lists.rank_low NULLS LAST, lists.rank_high NULLS LAST, lists.id`,
    [eventId],
  );
}

/** The field's card lists in the range under the filters: archetype and list id per field deck with a list. */
export async function fieldListIds(f: RangeFilters): Promise<{ aid: number | null; lid: number }[]> {
  const aw = aggDecksWhere(f, f.from, f.to);
  return all<{ aid: number | null; lid: number }>(
    `SELECT a.aid, a.lid FROM agg_decks a ${aw.sql} AND a.lid IS NOT NULL`,
    aw.params,
  );
}
