// The per-card price rows of an archetype's typical list, compact, for the browser's "€X more to finish"
// (lib/still-to-pay.ts). The archetype page ships its typical list's rows with the page (they are the
// same for every visitor); the Budget page fetches every shown archetype's at once from GET
// /api/archetype-prices (app/api/archetype-prices/route.ts), only for a visitor with a collection. Pure;
// unit-tested in lib/__tests__/still-to-pay.test.ts and lib/__tests__/collection-prices.test.ts.
//
//   { id: 123, price: 312.4, rows: [["<oracle id>", "Lightning Bolt", 4, 1.2, 0], ["", "Mountain", 18, 0.05, 1], …] }
//
// A row is [key, name, qty, price per copy or null, flags]: flags 1 basic land, 2 sideboard; key "" is a
// name no card matched (its key is raw:<name>). About 3 kB a list.
//
// Several lists (the Budget page's batch, packLists): each card once, the lists pointing at it, so a page of
// archetypes that share their staples costs little more than one list:
//
//   { cards: [["<oracle id>", "Lightning Bolt", 1.2, 0], ["", "Mountain", 0.05, 1], …],
//     lists: { burn: [[0, 4, 0], [1, 18, 0], …], "the-deck": null } }
//
// A card is [key, name, price or null, flags (1 basic land)]; a list row [card index, qty, flags (2 sideboard)];
// a list is null when the archetype has no typical list under the filters (or is unknown).
import { cardKeyOf, isBasic, isRawKey, rawKey, type Board } from "./cards";
import type { PriceRow } from "./still-to-pay";

export type PackedRow = [key: string, name: string, qty: number, price: number | null, flags: number];

export interface PackedList {
  id: number; // the deck
  rows: PackedRow[];
}

const BASIC = 1;
const SIDE = 2;

/** A list's cards (lib/queries.ts deckCards rows) as packed rows; prices to the cent. */
export function packRows(cards: { oracle_id: string | null; name: string; board: Board; qty: number; price: number | null; type_line: string | null }[]): PackedRow[] {
  return cards.map((c) => {
    const key = cardKeyOf(c);
    const price = c.price === null || c.price === undefined || !Number.isFinite(Number(c.price)) ? null : Math.round(Number(c.price) * 100) / 100;
    return [isRawKey(key) ? "" : key, c.name, c.qty, price, (isBasic(c.type_line) ? BASIC : 0) | (c.board === "side" ? SIDE : 0)];
  });
}

/** Packed rows back as PriceRows; anything malformed is dropped (the rows come over the network). */
export function unpackRows(rows: unknown): PriceRow[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((r): PriceRow[] => {
    if (!Array.isArray(r) || r.length < 5) return [];
    const [key, name, qty, price, flags] = r as unknown[];
    if (typeof key !== "string" || typeof name !== "string" || typeof qty !== "number" || typeof flags !== "number") return [];
    if (price !== null && typeof price !== "number") return [];
    return [{ key: key || rawKey(name), name, qty, price, basic: (flags & BASIC) !== 0, side: (flags & SIDE) !== 0 }];
  });
}

export type PackedCard = [key: string, name: string, price: number | null, flags: number];
export type PackedListRow = [card: number, qty: number, flags: number];

export interface PackedLists {
  cards: PackedCard[];
  lists: Record<string, PackedListRow[] | null>;
}

/** Several lists' packed rows (packRows), each card once: null for an archetype without a list. */
export function packLists(lists: [slug: string, rows: PackedRow[] | null][]): PackedLists {
  const cards: PackedCard[] = [];
  const index = new Map<string, number>();
  const out: Record<string, PackedListRow[] | null> = {};
  for (const [slug, rows] of lists) {
    out[slug] = rows === null ? null : rows.map(([key, name, qty, price, flags]): PackedListRow => {
      const id = `${key}\u0000${name}\u0000${price}\u0000${flags & BASIC}`;
      let i = index.get(id);
      if (i === undefined) {
        i = cards.length;
        index.set(id, i);
        cards.push([key, name, price, flags & BASIC]);
      }
      return [i, qty, flags & SIDE];
    });
  }
  return { cards, lists: out };
}

/**
 * A batch answer back as each archetype's PriceRows: an archetype asked but not answered, or answered with no list
 * (or no row that survives unpacking) is null ("no estimate"), so an empty answer never leaves an old value.
 */
export function unpackLists(body: unknown, asked: string[]): Map<string, PriceRow[] | null> {
  const out = new Map<string, PriceRow[] | null>();
  const b = (body && typeof body === "object" ? body : {}) as { cards?: unknown; lists?: unknown };
  const cards = Array.isArray(b.cards) ? b.cards : [];
  const lists = (b.lists && typeof b.lists === "object" ? b.lists : {}) as Record<string, unknown>;
  for (const slug of asked) {
    const rows = Object.prototype.hasOwnProperty.call(lists, slug) ? lists[slug] : null;
    const packed: unknown[] = [];
    if (Array.isArray(rows)) {
      for (const r of rows) {
        if (!Array.isArray(r) || r.length < 3) continue;
        const [ci, qty, flags] = r as unknown[];
        const c = typeof ci === "number" ? cards[ci] : undefined;
        if (!Array.isArray(c) || c.length < 4 || typeof flags !== "number" || typeof c[3] !== "number") continue;
        packed.push([c[0], c[1], qty, c[2], (c[3] & BASIC) | (flags & SIDE)]);
      }
    }
    const unpacked = unpackRows(packed);
    out.set(slug, unpacked.length ? unpacked : null);
  }
  return out;
}
