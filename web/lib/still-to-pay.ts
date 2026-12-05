// What a list still costs once the cards a player owns are counted: "€X more to finish this deck" on the
// Budget and archetype pages. The player's cards are Your cards' pasted list and the builder's "I own this"
// ticks, both in this browser's localStorage (components/collection/useOwnedCards.ts); the browser works the
// numbers out, so the server-rendered pages stay one rendering for everyone. Pure; unit-tested in
// lib/__tests__/still-to-pay.test.ts.
//
//   const mine = ownedIndex(collection);                          // once per collection
//   const r = stillToPay(rows, ownedFor(mine, rows));             // { total, ownedWorth, toPay, … }
//
// The rules are those of Your cards' "What can I build?" (lib/your-cards-queries.ts):
// - main deck and sideboard copies of a card add up, and the collection's copies count against both;
// - basic lands count as owned (every player has them), as "Build it in steps" leaves them out;
// - a card ticked "I own this" in the builder counts as owned in every copy the list plays (lib/builder.ts
//   stillNeeded reads a tick so too);
// - pasted names match the list's cards as lib/card-names.ts nameKey compares them, and a split card's
//   name matches written either way ("Fire // Ice", "Fire/Ice", "Fire // Ice" by its first half "Fire").
// Prices are what the server sent per copy, in the page's currency and printing rule (Collectors' Edition
// counted or not): the collection is per card, not per printing, so one owned copy covers any printing.
import { nameKey } from "./card-names";
import { isBasicName } from "./cards";
import { parsePasted } from "./paste";

/** Your cards' pasted list and the builder's "I own this" card keys. */
export interface Collection {
  list: string;
  owned: string[];
}

/** One priced line of a list as the server sends it (lib/archetype-prices.ts). */
export interface PriceRow {
  key: string; // card key: oracle id, else raw:<name> (lib/cards.ts cardKeyOf)
  name: string;
  qty: number;
  price: number | null; // one copy, cheapest printing; null: no price (counts as free, the total then "≈")
  basic: boolean;
  side: boolean;
}

/** The player's cards, ready to match: copies per pasted name, and the ticked card keys. */
export interface OwnedIndex {
  names: Map<string, number>;
  ticked: Set<string>;
  size: number; // copies pasted plus cards ticked: 0 means no collection
}

/** "Fire/Ice", "fire // ice" → "fire // ice": nameKey with the halves of a split or two-faced card spaced one way. */
export const cardNameKey = (name: string) => nameKey(name).replace(/\s*\/{1,2}\s*/g, " // ");

/** The first half of a split or two-faced card ("fire // ice" → "fire"), null for a one-name card. */
const frontKey = (key: string) => (key.includes(" // ") ? key.split(" // ")[0] : null);

/** The player's collection (Your cards' list, read by lib/paste.ts, and the ticks) as an OwnedIndex. */
export function ownedIndex(c: Collection): OwnedIndex {
  const names = new Map<string, number>();
  let copies = 0;
  for (const p of parsePasted(c.list, "collection").cards) {
    const k = cardNameKey(p.name);
    names.set(k, (names.get(k) ?? 0) + p.qty);
    copies += p.qty;
  }
  const ticked = new Set(c.owned);
  return { names, ticked, size: copies + ticked.size };
}

/** Copies of one card the index holds: a tick is every copy (Infinity); else the pasted copies by full name, or by its first half. */
function copiesOf(idx: OwnedIndex, key: string, name: string): number {
  if (idx.ticked.has(key)) return Infinity;
  const k = cardNameKey(name);
  const byName = idx.names.get(k);
  if (byName !== undefined) return byName;
  const front = frontKey(k);
  return (front && idx.names.get(front)) || 0;
}

/** Card key → copies owned, for the cards of a list (basic lands: every copy). */
export function ownedFor(idx: OwnedIndex, rows: Pick<PriceRow, "key" | "name" | "basic">[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) if (!out.has(r.key)) out.set(r.key, r.basic || isBasicName(r.name) ? Infinity : copiesOf(idx, r.key, r.name));
  return out;
}

export interface LineOwned {
  have: number; // copies of this line owned (main deck lines take the owned copies first)
  qty: number;
}

export interface StillToPay {
  total: number; // the whole list, owned or not
  ownedWorth: number; // what the owned copies are worth, basic lands aside (owning them says nothing)
  toPay: number; // the copies not owned
  missing: number; // copies to buy, basic lands aside
  unpriced: number; // cards to buy without a price (counted as free: the amount is then "≈")
  lines: LineOwned[]; // per row of `rows`, in order
}

const cents = (x: number) => Math.round(x * 100) / 100;

/** What `rows` (one list) still costs given `owned` (card key → copies; ownedFor). */
export function stillToPay(rows: PriceRow[], owned: Map<string, number>): StillToPay {
  const left = new Map(owned);
  // Main deck first, so a card in both boards marks its main-deck copies owned before its sideboard ones.
  const order = rows.map((r, i) => i).sort((a, b) => Number(rows[a].side) - Number(rows[b].side) || a - b);
  const lines: LineOwned[] = rows.map((r) => ({ have: 0, qty: r.qty }));
  let total = 0;
  let toPay = 0;
  let ownedWorth = 0;
  let missing = 0;
  const unpriced = new Set<string>();
  for (const i of order) {
    const r = rows[i];
    const qty = Math.max(0, Math.floor(r.qty));
    const avail = left.get(r.key) ?? 0;
    const have = Math.min(qty, avail);
    left.set(r.key, avail - have);
    lines[i] = { have, qty };
    const price = r.price ?? 0;
    total += qty * price;
    const need = qty - have;
    toPay += need * price;
    const basic = r.basic || isBasicName(r.name);
    if (!basic) ownedWorth += have * price;
    if (need > 0 && !basic) {
      missing += need;
      if (r.price === null) unpriced.add(r.key);
    }
  }
  return { total: cents(total), ownedWorth: cents(ownedWorth), toPay: cents(toPay), missing, unpriced: unpriced.size, lines };
}
