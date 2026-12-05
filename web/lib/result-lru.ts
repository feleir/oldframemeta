// lib/db.ts's result cache: least recently used first out, in two tiers so that big results cannot push small ones
// out. On 21 Nov 2026 a crawler walking card-filtered /decks and /archetypes views filled the one tier with the
// range's deck lists (thousands of rows each, a new range or currency each time), evicting the small results that
// are slow to compute: the archetypes' extras (one row per archetype, 167 ms) were computed 995 times in 91 minutes
// and the conversion counts 1,691 times. Small results (up to `smallRows` rows) now have a budget of their own.
//
// Cost: an entry counts its rows weighed by their width, plus its key (the SQL and parameters, a few KB for the long
// queries). One unit is ~300 B of heap. Measured with pg's rows (node 22, 21 Nov 2026, 13.8k-row results): the
// 10-field card totals ~300 B a row, fieldListPrices' 16-field rows (one currency) ~350 B and its 20-field rows (both
// currencies) ~430 B. So a row of up to FIELDS_PER_UNIT fields is one unit and a wider one counts proportionally
// more (the 20-field row two units, 600 B budgeted for 430 used): the budgets stay an upper bound on the heap.
//
// Generations: clearStore (a new data version) starts a new one and forgets the queries in flight, and storePut
// refuses rows of an earlier generation, so a query that began before a data load cannot put the old data back.
// Pure; unit-tested in lib/__tests__/result-lru.test.ts.

export interface Limits {
  smallRows: number; // results of at most this many rows go in the small tier
  smallCost: number; // the small tier's budget, in units (entryCost)
  bigCost: number; // the big tier's
  maxResult: number; // results with more rows are not kept at all
}

/** Fields per row that one cost unit (~300 B) covers; see the header. */
export const FIELDS_PER_UNIT = 10;
const KEY_BYTES_PER_UNIT = 300;

interface Entry {
  at: number;
  rows: unknown[];
  cost: number;
}
interface Tier {
  entries: Map<string, Entry>;
  cost: number;
}
export interface ResultStore {
  limits: Limits;
  small: Tier;
  big: Tier;
  generation: number; // bumped by clearStore
  inflight: Map<string, Promise<unknown[]>>; // queries running in this generation, by key
}

const fieldsOf = (rows: unknown[]) => (rows[0] && typeof rows[0] === "object" ? Object.keys(rows[0]).length : 1);

/** What an entry counts against its tier's budget: its rows weighed by width, and its key. */
export function entryCost(key: string, rows: number, fields = 1): number {
  return Math.ceil(rows * Math.max(1, fields / FIELDS_PER_UNIT)) + Math.ceil(key.length / KEY_BYTES_PER_UNIT);
}

export function newStore(limits: Limits, generation = 0): ResultStore {
  return { limits, small: { entries: new Map(), cost: 0 }, big: { entries: new Map(), cost: 0 }, generation, inflight: new Map() };
}

/** Whether a store kept across a dev-server reload was made with other limits than `limits`. */
export function sameLimits(s: ResultStore | undefined, limits: Limits): boolean {
  return !!s?.limits && (Object.keys(limits) as (keyof Limits)[]).every((k) => s.limits[k] === limits[k]);
}

/** Empty both tiers, forget the queries in flight, and start a new generation. */
export function clearStore(s: ResultStore): void {
  for (const t of [s.small, s.big]) {
    t.entries.clear();
    t.cost = 0;
  }
  s.inflight.clear();
  s.generation++;
}

function drop(t: Tier, key: string) {
  const e = t.entries.get(key);
  if (!e) return;
  t.entries.delete(key);
  t.cost -= e.cost;
}

/** The rows kept for `key` when younger than `ttlMs` (made the most recently used), else undefined (an expired entry is dropped). */
export function storeGet(s: ResultStore, key: string, now: number, ttlMs: number): unknown[] | undefined {
  for (const t of [s.small, s.big]) {
    const e = t.entries.get(key);
    if (!e) continue;
    if (now - e.at >= ttlMs) {
      drop(t, key);
      return undefined;
    }
    t.entries.delete(key);
    t.entries.set(key, e);
    return e.rows;
  }
  return undefined;
}

/**
 * Keep `rows` for `key` (replacing what was kept), then trim its tier to budget, least recently used first. Rows of a
 * query that began in an earlier `generation` are not kept.
 */
export function storePut(s: ResultStore, key: string, rows: unknown[], now: number, generation: number): void {
  if (generation !== s.generation) return;
  drop(s.small, key);
  drop(s.big, key);
  if (rows.length > s.limits.maxResult) return;
  const small = rows.length <= s.limits.smallRows;
  const t = small ? s.small : s.big;
  const max = small ? s.limits.smallCost : s.limits.bigCost;
  const cost = entryCost(key, rows.length, fieldsOf(rows));
  t.entries.set(key, { at: now, rows, cost });
  t.cost += cost;
  for (const [k, e] of t.entries) {
    if (t.cost <= max) break;
    t.entries.delete(k);
    t.cost -= e.cost;
  }
}

/** Entries and cost per tier, for tests and logs. */
export function storeSize(s: ResultStore): { small: { entries: number; cost: number }; big: { entries: number; cost: number } } {
  return {
    small: { entries: s.small.entries.size, cost: s.small.cost },
    big: { entries: s.big.entries.size, cost: s.big.cost },
  };
}
