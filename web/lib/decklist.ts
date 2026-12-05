// A deck list as the deck page shows it (app/decks/[id]): cards grouped by type, totals, the text
// export most deck tools read, TCGplayer's mass entry link, and how the list compares with its
// archetype's lists around the same date. Pure; unit-tested in lib/__tests__/decklist.test.ts.
import { isBasic, type Board } from "./cards";
import { MIN_COMPARE_LISTS, STAPLE_SHARE, UNUSUAL_SHARE } from "./thresholds";

export interface ListCard {
  board: Board;
  name: string;
  qty: number;
  type_line: string | null;
  key: string; // oracle id, else raw:<name> (lib/cards.ts cardKeyOf)
  price: number | null; // one copy, cheapest printing
}

export const GROUPS = ["Creatures", "Instants", "Sorceries", "Artifacts", "Enchantments", "Planeswalkers", "Lands", "Other"] as const;
export type Group = (typeof GROUPS)[number];

/** A card's group by its type line (a land creature is a creature; an artifact creature too). */
export function groupOf(typeLine: string | null): Group {
  const t = typeLine ?? "";
  if (/Creature/.test(t)) return "Creatures";
  if (/Land/.test(t)) return "Lands";
  if (/Instant/.test(t)) return "Instants";
  if (/Sorcery/.test(t)) return "Sorceries";
  if (/Planeswalker/.test(t)) return "Planeswalkers";
  if (/Artifact/.test(t)) return "Artifacts";
  if (/Enchantment/.test(t)) return "Enchantments";
  return "Other";
}

/** Main-deck cards by group, in GROUPS order, only groups with cards; card order is kept. */
export function grouped<T extends ListCard>(cards: T[]): { group: Group; cards: T[]; count: number }[] {
  return GROUPS.map((group) => {
    const cs = cards.filter((c) => groupOf(c.type_line) === group);
    return { group, cards: cs, count: cs.reduce((a, c) => a + c.qty, 0) };
  }).filter((g) => g.cards.length > 0);
}

/** Copies and price of a set of cards; `missing` counts card rows without a price. */
export function totals(cards: ListCard[]): { count: number; price: number; missing: number } {
  return cards.reduce(
    (a, c) => ({ count: a.count + c.qty, price: a.price + (c.price ?? 0) * c.qty, missing: a.missing + (c.price === null ? 1 : 0) }),
    { count: 0, price: 0, missing: 0 },
  );
}

/** One deck-list line: "4 Lightning Bolt". */
export const cardLine = (c: { qty: number; name: string }) => `${c.qty} ${c.name}`;

/** "4 Lightning Bolt" lines, the sideboard after a blank line and "Sideboard" (MTGO, Cardmarket and most deck tools read it). */
export function deckText(cards: ListCard[]): string {
  const main = cards.filter((c) => c.board === "main").map(cardLine);
  const side = cards.filter((c) => c.board === "side").map(cardLine);
  return [...main, ...(side.length ? ["", "Sideboard", ...side] : [])].join("\n");
}

/** TCGplayer's mass entry with the whole list (main and sideboard added up per card). */
export function tcgplayerMassEntry(cards: Pick<ListCard, "name" | "qty">[]): string {
  const qty = new Map<string, number>();
  for (const c of cards) qty.set(c.name, (qty.get(c.name) ?? 0) + c.qty);
  const c = [...qty].map(([n, q]) => `${q} ${n}`).join("||");
  return `https://www.tcgplayer.com/massentry?productline=Magic&c=${encodeURIComponent(c)}`;
}

export interface Rate {
  key: string;
  name: string;
  lists: number; // the archetype's lists playing it (this board)
  copies: number;
  total: number; // the archetype's lists
}

export interface Comparison {
  total: number; // the archetype's lists compared with
  unusual: { key: string; name: string; qty: number; share: number }[]; // in this list, in under UNUSUAL_SHARE of the archetype's
  missing: { key: string; name: string; share: number; avg: number }[]; // in STAPLE_SHARE+ of the archetype's lists, not in this one
  shared: number; // copies of this list's cards that STAPLE_SHARE+ of the archetype's lists play
}

/**
 * This list's main deck against its archetype's lists: the cards few of them play, and the cards
 * most of them play that this list leaves out. `self` (the list's own key set) is excluded from the
 * archetype counts by the caller when the list is one of them; with fewer than `min` lists there is
 * nothing to compare with (null).
 */
export function compare(main: Pick<ListCard, "key" | "name" | "qty" | "type_line">[], rates: Rate[], min = MIN_COMPARE_LISTS): Comparison | null {
  const total = rates[0]?.total ?? 0;
  if (total < min) return null;
  const by = new Map(rates.map((r) => [r.key, r]));
  const here = new Set(main.map((c) => c.key));
  const unusual = main
    .filter((c) => !isBasic(c.type_line))
    .map((c) => ({ key: c.key, name: c.name, qty: c.qty, share: (by.get(c.key)?.lists ?? 0) / total }))
    .filter((c) => c.share < UNUSUAL_SHARE)
    .sort((a, b) => a.share - b.share || a.name.localeCompare(b.name));
  const missing = rates
    .filter((r) => r.lists / total >= STAPLE_SHARE && !here.has(r.key))
    .map((r) => ({ key: r.key, name: r.name, share: r.lists / total, avg: r.copies / r.lists }))
    .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));
  const shared = main.filter((c) => (by.get(c.key)?.lists ?? 0) / total >= STAPLE_SHARE).reduce((a, c) => a + c.qty, 0);
  return { total, unusual, missing, shared };
}

export interface CopyGap {
  key: string;
  name: string;
  mine: number; // copies in the deck
  usual: number; // copies most of the archetype's lists that play it run (rounded mean)
  share: number; // of the archetype's lists, those playing it (0..1)
}

/**
 * The staples (in `minShare` of the archetype's lists or more) a deck plays, but at a count one or
 * more away from the usual one: "you run 2 Price of Progress, most lists run 4". Basic lands are
 * left out: their count follows the rest of the list.
 */
export function copyGaps(
  mine: { key: string; name: string; qty: number }[],
  rates: (Rate & { type_line?: string | null })[],
  minShare = STAPLE_SHARE,
): CopyGap[] {
  const total = rates[0]?.total ?? 0;
  if (!total) return [];
  const by = new Map(rates.filter((r) => !isBasic(r.type_line)).map((r) => [r.key, r]));
  return mine
    .map((m) => {
      const r = by.get(m.key);
      return r
        ? {
            key: m.key,
            name: m.name,
            mine: m.qty,
            usual: Math.round(r.copies / r.lists),
            share: r.lists / total,
          }
        : null;
    })
    .filter((g): g is CopyGap => !!g && g.share >= minShare && Math.abs(g.mine - g.usual) >= 1)
    .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));
}
