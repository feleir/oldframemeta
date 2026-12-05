// Lists side by side (/compare): one row per card and board, one column per list with its copies,
// the rows where the lists differ marked, and each list's totals and price. Pure: the page passes each
// list's cards (lib/queries.ts deckCards). Unit-tested in lib/__tests__/compare.test.ts.
//
//   const t = compareLists([{ cards: a }, { cards: b }]);
//   t.main / t.side: rows, the cards every list plays first, then by how many lists play them
//
// Also the `d=` ids of the page's URL (parseCompareIds): 2–4 decks, as the result lists' checkboxes send them.
import { cardKeyOf, type Board } from "./cards";

export const MAX_COMPARE = 4;

export interface CompareCard {
  board: Board;
  name: string;
  oracle_id: string | null;
  raw_name: string;
  qty: number;
  price: number | null; // one copy, cheapest printing
  type_line?: string | null;
  cmc?: number | null;
  image_normal?: string | null;
}

export interface CompareRow {
  key: string; // oracle id, or raw:Name
  name: string;
  oracle_id: string | null;
  board: Board;
  qty: number[]; // per list (0: not played)
  lists: number; // lists playing it
  differs: boolean; // not the same copies in every list
  price: number | null; // one copy
  land: boolean;
  cmc: number | null;
  image: string | null;
}

export interface ListTotals {
  main: number; // copies
  side: number;
  price: number; // main + sideboard at the cheapest printings
  missing: number; // cards (rows) without a price
}

export interface CompareTable {
  main: CompareRow[];
  side: CompareRow[];
  totals: ListTotals[];
  differing: number; // rows that differ
}

/** Deck ids from the query string's `d=` values: positive integers, unique, the first MAX_COMPARE. */
export function parseCompareIds(v: string | string[] | undefined): number[] {
  const out: number[] = [];
  for (const s of Array.isArray(v) ? v : v === undefined ? [] : [v]) {
    for (const part of s.split(",")) {
      const n = Number(part.trim());
      if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
    }
  }
  return out.slice(0, MAX_COMPARE);
}

/** The parameters a compare form carries from a page's query string: its format and currency. */
export function compareHidden(query: string): Record<string, string> {
  return Object.fromEntries([...new URLSearchParams(query)].filter(([k]) => k === "format" || k === "cur"));
}

const keyOf = (c: CompareCard) => cardKeyOf({ oracle_id: c.oracle_id, name: c.raw_name });

export function compareLists(lists: { cards: CompareCard[] }[]): CompareTable {
  const n = lists.length;
  const rows = new Map<string, CompareRow>();
  const totals: ListTotals[] = lists.map(() => ({ main: 0, side: 0, price: 0, missing: 0 }));
  lists.forEach((l, i) => {
    for (const c of l.cards) {
      const k = `${c.board}:${keyOf(c)}`;
      let r = rows.get(k);
      if (!r) {
        r = {
          key: keyOf(c),
          name: c.name,
          oracle_id: c.oracle_id,
          board: c.board,
          qty: Array(n).fill(0),
          lists: 0,
          differs: false,
          price: c.price,
          land: /\bLand\b/.test(c.type_line ?? "") && !/Creature/.test(c.type_line ?? ""),
          cmc: c.cmc ?? null,
          image: c.image_normal ?? null,
        };
        rows.set(k, r);
      }
      r.qty[i] += c.qty; // a list can name a card twice (two printings)
      r.price ??= c.price;
      totals[i][c.board] += c.qty;
      if (c.price === null) totals[i].missing += 1;
      else totals[i].price += c.price * c.qty;
    }
  });
  for (const r of rows.values()) {
    r.lists = r.qty.filter((q) => q > 0).length;
    r.differs = r.qty.some((q) => q !== r.qty[0]);
  }
  // Common cards first (the shared core reads as a block), then the ones fewer lists play; within
  // that spells before lands, by mana value, then by name, as a deck list reads.
  const order = (a: CompareRow, b: CompareRow) =>
    b.lists - a.lists ||
    Number(a.land) - Number(b.land) ||
    (a.cmc ?? 99) - (b.cmc ?? 99) ||
    a.name.localeCompare(b.name);
  const all = [...rows.values()];
  return {
    main: all.filter((r) => r.board === "main").sort(order),
    side: all.filter((r) => r.board === "side").sort(order),
    totals,
    differing: all.filter((r) => r.differs).length,
  };
}
