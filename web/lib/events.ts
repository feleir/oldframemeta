// The Events pages' pure parts (app/events): the list's filters read from the URL and applied to the
// tournaments (lib/queries/events.ts loads them, one row per tournament: an MTGTop8 event that is the same
// tournament as a tcdecks one, `events.same_as`, is folded into it), the options the filters offer, and an
// event's field by archetype. Unit-tested in lib/__tests__/events.test.ts.
//
//   const q = parseEventQuery(sp);                 // ?platform=paper&size=32&region=Spain&month=2026-10&page=2
//   const shown = filterEvents(rows, q);           // newest first, as loaded
import { isLeague } from "./finishes";
import { RULES_FILTER_OPTIONS } from "./filters";
import { one } from "./routes";

/** A tournament as the list shows it (lib/queries/events.ts eventIndex). */
export interface EventRow {
  id: number;
  name: string | null;
  date: string; // YYYY-MM-DD
  source: string;
  players: number | null; // its own count, else its twin's
  platform: string | null; // paper, webcam, mtgo; null for untagged MTGTop8 events (paper)
  country: string | null; // its own, else its twin's
  ruleset: string | null; // Old School only
}

export const EVENT_SIZES = [16, 32, 64] as const;
export const EVENTS_PER_PAGE = 50;

export interface EventQuery {
  platform: "all" | "paper" | "mtgo";
  size: number; // 0: any
  region: string | null;
  month: string | null; // YYYY-MM
  rules: string | null;
  leagues: boolean; // MTGO leagues shown (they are 5-0 lists, not tournaments with standings)
  page: number;
}

type Params = Record<string, string | string[] | undefined>;

/** The list's filters in a query string; anything unknown reads as its default. */
export function parseEventQuery(sp: Params): EventQuery {
  const p = one(sp.platform);
  const size = Number(one(sp.size));
  const month = one(sp.month);
  const rules = one(sp.rules);
  const region = one(sp.region)?.trim().slice(0, 60);
  return {
    platform: p === "paper" || p === "mtgo" ? p : "all",
    size: (EVENT_SIZES as readonly number[]).includes(size) ? size : 0,
    region: region || null,
    month: month && /^\d{4}-\d{2}$/.test(month) ? month : null,
    rules: rules && RULES_FILTER_OPTIONS.some((r) => r.key === rules) ? rules : null,
    leagues: one(sp.leagues) === "1",
    page: Math.max(1, Math.floor(Number(one(sp.page))) || 1),
  };
}

/** The query's non-default values as URL parameters (page left out: a new filter starts at page 1). */
export function eventQueryParams(q: EventQuery): Record<string, string> {
  const out: Record<string, string> = {};
  if (q.platform !== "all") out.platform = q.platform;
  if (q.size) out.size = String(q.size);
  if (q.region) out.region = q.region;
  if (q.month) out.month = q.month;
  if (q.rules) out.rules = q.rules;
  if (q.leagues) out.leagues = "1";
  return out;
}

/** Paper: MTGTop8 tags MTGO events, and its untagged events are paper tournaments (as lib/queries/sql.ts fieldConditions). */
export const isPaper = (platform: string | null) => platform === null || platform === "paper" || platform === "webcam";

/** The tournaments the filters keep (the page is applied by pageOf). `month`, `page` aside, as `q` says. */
export function filterEvents<T extends EventRow>(rows: T[], q: EventQuery): T[] {
  return rows.filter(
    (e) =>
      (q.leagues || !isLeague(e.name)) &&
      (q.platform === "all" || (q.platform === "mtgo" ? e.platform === "mtgo" : isPaper(e.platform))) &&
      (!q.size || (e.players ?? 0) >= q.size) &&
      (!q.region || e.country === q.region) &&
      (!q.month || e.date.startsWith(q.month)) &&
      (!q.rules || e.ruleset === q.rules),
  );
}

/** One page of `rows` (the page clamped to the ones there are), with the page count. */
export function pageOf<T>(rows: T[], page: number, per = EVENTS_PER_PAGE): { rows: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / per));
  const at = Math.min(Math.max(1, page), pages);
  return { rows: rows.slice((at - 1) * per, at * per), page: at, pages };
}

/** The countries of the tournaments, most events first, for the Region select. */
export function eventCountries(rows: EventRow[]): { country: string; events: number }[] {
  const by = new Map<string, number>();
  for (const e of rows) if (e.country) by.set(e.country, (by.get(e.country) ?? 0) + 1);
  return [...by].map(([country, events]) => ({ country, events })).sort((a, b) => b.events - a.events || a.country.localeCompare(b.country));
}

/** The months with tournaments, newest first. */
export function eventMonths(rows: EventRow[]): string[] {
  return [...new Set(rows.map((e) => e.date.slice(0, 7)))].sort().reverse();
}

/** Where it was played, in a few words: "Spain · paper", "MTGO", "Online (webcam)". */
export function whereLabel(e: Pick<EventRow, "platform" | "country">): string {
  if (e.platform === "mtgo") return "MTGO";
  if (e.platform === "webcam") return e.country ? `${e.country} · webcam` : "Online (webcam)";
  return e.country ?? "Paper";
}

/**
 * An event's decks by archetype: decks, share of the decks reported, the best placing (`best`: its rank_high,
 * `bestText`: its rank_text, "5-8"), wins; most decks first, then the better placed.
 */
export function fieldBreakdown<D extends { archetype: string | null; rank_high: number | null; rank_text: string | null }>(
  decks: D[],
): { archetype: string | null; decks: number; share: number; best: number | null; bestText: string | null; wins: number }[] {
  const by = new Map<string, { archetype: string | null; decks: number; best: number | null; bestText: string | null; wins: number }>();
  for (const d of decks) {
    const k = d.archetype ?? "";
    const e = by.get(k) ?? { archetype: d.archetype, decks: 0, best: null, bestText: null, wins: 0 };
    e.decks++;
    if (d.rank_high !== null && (e.best === null || d.rank_high < e.best)) {
      e.best = d.rank_high;
      e.bestText = d.rank_text;
    }
    if (d.rank_high === 1) e.wins++;
    by.set(k, e);
  }
  const total = decks.length;
  return [...by.values()]
    .map((e) => ({ ...e, share: total ? e.decks / total : 0 }))
    .sort(
      (a, b) =>
        b.decks - a.decks ||
        (a.best ?? Infinity) - (b.best ?? Infinity) ||
        Number(a.archetype === null) - Number(b.archetype === null) ||
        (a.archetype ?? "").localeCompare(b.archetype ?? ""),
    );
}
