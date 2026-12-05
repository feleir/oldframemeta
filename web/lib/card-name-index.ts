// The card filter's names in memory: a format's whole cards table (oracle id and name, ~6k rows, well under
// 1 MB as two Maps) read once per data version, so filter values resolve without a query. Before, every
// card-filtered page asked Postgres by name (10.4k queries in 91 minutes on 21 Nov 2026, mostly crawlers
// trying card after card); an unknown name now costs nothing either. lib/queries/card-filter.ts resolveCards
// loads it; this module is pure (unit-tested in lib/__tests__/card-name-index.test.ts).
//
//   const index = cardNameIndex(rows);        // rows: { oracle_id, name }
//   resolveIn(index, ["fireblast", "raw:Foo"]);
import { nameKey } from "./card-names";
import { isRawKey, rawName } from "./cards";

export interface ResolvedCard {
  value: string; // as given
  key: string | null; // oracle id, or raw:Name; null when nothing matched
  name: string; // the card's name (the value when unmatched)
}

export interface CardNameRow {
  oracle_id: string;
  name: string;
}

export interface CardNameIndex {
  byId: Map<string, CardNameRow>;
  byKey: Map<string, CardNameRow>; // lib/card-names.ts nameKey of the whole name; the first row given wins
}

export function cardNameIndex(rows: CardNameRow[]): CardNameIndex {
  const byId = new Map<string, CardNameRow>();
  const byKey = new Map<string, CardNameRow>();
  for (const r of rows) {
    const row = { oracle_id: r.oracle_id, name: r.name };
    if (!byId.has(row.oracle_id)) byId.set(row.oracle_id, row);
    const k = nameKey(row.name);
    if (!byKey.has(k)) byKey.set(k, row);
  }
  return { byId, byKey };
}

/** Filter values (card names, oracle ids or raw:Name) to cards: an oracle id first, then the name as nameKey compares it. */
export function resolveIn(index: CardNameIndex, values: string[]): ResolvedCard[] {
  return values.map((v) => {
    if (isRawKey(v)) return { value: v, key: v, name: rawName(v) };
    const hit = index.byId.get(v) ?? index.byKey.get(nameKey(v));
    return hit ? { value: v, key: hit.oracle_id, name: hit.name } : { value: v, key: null, name: v };
  });
}

/** One value per slot (a format), with the data generation it was loaded in; see `perVersion`. */
export type VersionSlots<T> = Map<string, { generation: number; value: Promise<T> }>;

/**
 * `load()` once per slot and data generation (lib/db.ts dataVersion: a new one per data version seen, never going
 * back): callers asking meanwhile share the same promise, and a later generation loads afresh (the old value is
 * dropped). A caller still on an earlier generation than the one held (it read the version before a data load) gets
 * the newer value rather than replacing it. A failed load is not kept, so the next call tries again.
 */
export function perVersion<T>(slots: VersionSlots<T>, slot: string, generation: number, load: () => Promise<T>): Promise<T> {
  const held = slots.get(slot);
  if (held && held.generation >= generation) return held.value;
  const value = load();
  const entry = { generation, value };
  slots.set(slot, entry);
  value.catch(() => {
    if (slots.get(slot) === entry) slots.delete(slot);
  });
  return value;
}
