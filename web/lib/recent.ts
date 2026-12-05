// "The last 4 weeks" on the archetype page: the cards an archetype's lists picked up or dropped in
// the latest weeks against the weeks before, main deck and sideboard, for players preparing for an
// event. Pure; unit-tested in lib/__tests__/recent.test.ts. Weekly counts come from lib/queries.ts
// archetypeCardCounts (gran "week"), the lists per week from the archetype's lists.
import { isBasicName, type Board } from "./cards";
import type { CardCount } from "./queries";
import { isSignificant } from "./stats";

export const RECENT_WEEKS = 4;
export const BEFORE_WEEKS = 8;
/** A move must be this many points of the lists, and beyond chance (two-proportion test, 95%). */
export const RECENT_MIN_POINTS = 10;
/** Both sides need this many lists, or nothing is said. */
export const RECENT_MIN_LISTS = 10;

export interface RecentMove {
  key: string;
  oracle_id: string | null;
  name: string;
  board: Board;
  before: number; // share of the earlier weeks' lists playing it (0..1)
  now: number; // the same over the last weeks
}

export interface Recent {
  nowLists: number;
  beforeLists: number;
  enough: boolean; // both sides have RECENT_MIN_LISTS lists
  rising: RecentMove[];
  falling: RecentMove[];
}

/**
 * The moves between the last RECENT_WEEKS of `weeks` (Mondays, oldest first) and the BEFORE_WEEKS
 * before them. `lists` holds the card lists per week; `counts` the lists playing each card per week.
 */
export function recentMoves(counts: CardCount[], lists: Map<string, number>, weeks: string[], top = 6): Recent {
  const now = new Set(weeks.slice(-RECENT_WEEKS));
  const before = new Set(weeks.slice(-(RECENT_WEEKS + BEFORE_WEEKS), -RECENT_WEEKS));
  const sum = (ws: Set<string>) => [...ws].reduce((s, w) => s + (lists.get(w) ?? 0), 0);
  const nowLists = sum(now);
  const beforeLists = sum(before);
  const enough = nowLists >= RECENT_MIN_LISTS && beforeLists >= RECENT_MIN_LISTS;
  if (!enough) return { nowLists, beforeLists, enough, rising: [], falling: [] };

  const by = new Map<string, RecentMove & { a: number; b: number }>();
  for (const c of counts) {
    const side = now.has(c.period) ? "b" : before.has(c.period) ? "a" : null;
    if (!side || isBasicName(c.name)) continue;
    const k = `${c.board}:${c.key}`;
    const e = by.get(k) ?? { key: c.key, oracle_id: c.oracle_id, name: c.name, board: c.board, before: 0, now: 0, a: 0, b: 0 };
    e[side] += c.lists;
    by.set(k, e);
  }
  const moves = [...by.values()]
    .filter((e) => Math.abs(e.b / nowLists - e.a / beforeLists) * 100 >= RECENT_MIN_POINTS && isSignificant(e.a, beforeLists, e.b, nowLists))
    .map((e): RecentMove => ({ key: e.key, oracle_id: e.oracle_id, name: e.name, board: e.board, before: e.a / beforeLists, now: e.b / nowLists }));
  const delta = (m: RecentMove) => m.now - m.before;
  return {
    nowLists,
    beforeLists,
    enough,
    rising: moves.filter((m) => delta(m) > 0).sort((x, y) => delta(y) - delta(x) || x.name.localeCompare(y.name)).slice(0, top),
    falling: moves.filter((m) => delta(m) < 0).sort((x, y) => delta(x) - delta(y) || x.name.localeCompare(y.name)).slice(0, top),
  };
}
