// Old School only: the X-points page's queries on the tables the `oldschool` schema adds (see
// scraper/metasql.py): events.ruleset, card_totals (copies per card across an event's listed decks,
// from tcdecks' most played cards; only for events alone on their date) and points (the X-point
// list). X-point figures use the deck lists (deck_cards) where they cover an event and the card
// totals elsewhere, which metasql works out at the load (xp_events, xp_cards, xp_decks:
// scraper/metasql.py xp_sql; the queries they replaced are the parity test's, lib/__tests__/helpers/raw-queries.ts).
// Every other page reads the same tables in both formats (lib/queries.ts).
import type { Board } from "./cards";
import { all, get } from "./db";
import { fieldConditions, siteMeta, type Param } from "./queries";
import type { Filters } from "./filters";
import { artCrop } from "./meta-overview";
import type { XpointList, XpointSpendRow } from "./xpoints";

export { POINT_BUDGET } from "./xpoints";
/**
 * The first day of the current X-point list (taxonomy/oldschool/points.csv; scraper/oldschool.py POINTS_SINCE, the one
 * source): site_meta.points_since of the request's format, which is Old School wherever X-points are read. Null when the
 * data has none (Premodern's site_meta, or an Old School schema without it: logged, and the X-points page shows no
 * figures, the deck page no score, rather than failing).
 */
export async function pointsSince(): Promise<string | null> {
  const since = (await siteMeta()).points_since ?? null;
  if (!since) warnNoSince();
  return since;
}

let warned = false;
function warnNoSince() {
  if (warned) return;
  warned = true;
  console.warn("x-points: site_meta.points_since is not set: no X-point figures until a load writes it");
}

type EventFilters = Pick<Filters, "from" | "to" | "minPlayers" | "country" | "rules">;

/** Event-level WHERE for months or exact dates (YYYY-MM / YYYY-MM-DD): fieldWhere's conditions, over every deck of the events. */
function eventWhere(f: EventFilters): [string, Param[]] {
  const c = fieldConditions({ ...f, platform: "all", top8: false }, f.from || null, f.to || null);
  return [["TRUE", ...c.parts].join(" AND "), c.params];
}

/** X-point events under the current list (from pointsSince); null without its first day. */
async function xpointFilter(): Promise<EventFilters | null> {
  const since = await pointsSince();
  return since ? { from: since, to: "", minPlayers: 0, country: null, rules: "xpoint" } : null;
}

/** An event's rule set (events.ruleset: xpoint, ec, atlantic, swedish, other), null when unknown. */
export async function eventRuleset(eventId: number): Promise<string | null> {
  return (await get<{ ruleset: string | null }>("SELECT ruleset FROM events WHERE id = ?", [eventId]))?.ruleset ?? null;
}

export async function pointsList(): Promise<{ card: string; points: number }[]> {
  return all("SELECT card, points FROM points ORDER BY points DESC, card");
}

export interface PointSpend {
  card: string;
  points: number;
  main: number;
  side: number;
  spent: number; // copies × points
}
export interface SpendCoverage {
  decks: number; // decks the card numbers cover
  events: number; // events with card numbers
  listEvents: number; // of which from deck lists
  listDecks: number;
}
/** Copies and points spent per pointed card across X-point events with card numbers (lists, else totals). */
export async function pointSpend(): Promise<{ rows: PointSpend[] } & SpendCoverage> {
  const [rows, cov] = await Promise.all([
    all<PointSpend>(
      `SELECT pt.card, pt.points,
              COALESCE(SUM(CASE WHEN t.board = 'main' THEN t.copies END), 0) AS main,
              COALESCE(SUM(CASE WHEN t.board = 'side' THEN t.copies END), 0) AS side,
              COALESCE(SUM(t.copies), 0) * pt.points AS spent
       FROM points pt LEFT JOIN xp_cards t ON t.card = pt.card
       GROUP BY pt.card, pt.points ORDER BY spent DESC, pt.points DESC, pt.card`,
    ),
    get<SpendCoverage>(
      `SELECT COALESCE(SUM(counted), 0) AS decks, COUNT(*) FILTER (WHERE source IS NOT NULL) AS events,
              COUNT(*) FILTER (WHERE source = 'lists') AS "listEvents",
              COALESCE(SUM(counted) FILTER (WHERE source = 'lists'), 0) AS "listDecks"
       FROM xp_events`,
    ),
  ]);
  return { rows, ...(cov ?? { decks: 0, events: 0, listEvents: 0, listDecks: 0 }) };
}

export interface MonthPoints {
  month: string;
  decks: number;
  points: number;
}
/** X-point events with card numbers, by month: decks covered and points spent. */
export async function pointsByMonth(): Promise<MonthPoints[]> {
  return all<MonthPoints>(
    `SELECT substr(x.date, 1, 7) AS month, SUM(x.counted) AS decks, SUM(COALESCE(x.points, 0)) AS points
     FROM xp_events x WHERE x.source IS NOT NULL GROUP BY 1 ORDER BY 1`,
  );
}

export interface PointsEvent {
  id: number;
  name: string;
  date: string;
  players: number | null;
  url: string;
  decks: number;
  lists: number; // decks with a card list
  counted: number; // decks the points cover
  winner: string | null;
  points: number | null;
  source: "lists" | "totals" | null;
}
export async function pointsEvents(): Promise<PointsEvent[]> {
  return all<PointsEvent>(
    `SELECT e.id, e.name, e.date, e.players, e.url, x.decks, x.lists, x.counted, x.source,
            (SELECT d.archetype FROM decks d WHERE d.event_id = e.id AND d.rank_high = 1 LIMIT 1) AS winner, x.points
     FROM xp_events x JOIN events e ON e.id = x.id ORDER BY e.date DESC, e.players DESC NULLS LAST`,
  );
}

export interface PointsArchetype {
  archetype: string;
  decks: number;
  wins: number;
}
export async function pointsArchetypes(): Promise<PointsArchetype[]> {
  const f = await xpointFilter();
  if (!f) return [];
  const [w, p] = eventWhere(f);
  return all<PointsArchetype>(
    `SELECT COALESCE(d.archetype, 'Unclassified') AS archetype, COUNT(*) AS decks,
            SUM(CASE WHEN d.rank_high = 1 THEN 1 ELSE 0 END) AS wins
     FROM decks d JOIN events e ON e.id = d.event_id WHERE ${w} GROUP BY 1 ORDER BY decks DESC, 1`,
    p,
  );
}

export interface MonthCard {
  card: string;
  month: string;
  copies: number;
}
/** Copies per card and month across X-point events with card numbers (divide by pointsByMonth decks). */
export async function xpointCardsByMonth(board: Board): Promise<MonthCard[]> {
  return all<MonthCard>("SELECT card, substr(date, 1, 7) AS month, SUM(copies) AS copies FROM xp_cards WHERE board = ? GROUP BY 1, 2", [board]);
}

/** Every X-point deck with a card list under the current points list (lib/xpoints.ts deckPoints). */
export async function xpointLists(): Promise<XpointList[]> {
  const f = await xpointFilter();
  if (!f) return [];
  const [w, p] = eventWhere(f);
  return all<XpointList>(
    `SELECT d.id, d.url, d.player, d.archetype, e.id AS event_id, e.name AS event, e.date, d.rank_text, d.rank_high
     FROM decks d JOIN events e ON e.id = d.event_id WHERE ${w} AND d.has_list = 1 ORDER BY e.date DESC, d.rank_low, d.id`,
    p,
  );
}

/** Copies of each pointed card in those decks, main deck and sideboard together (xp_decks). */
export async function xpointListSpend(): Promise<XpointSpendRow[]> {
  return all<XpointSpendRow>("SELECT deck_id, card, copies FROM xp_decks");
}

export interface OsCard {
  name: string;
  type_line: string | null;
  mana_cost: string | null;
  colors: string | null;
  image_small: string | null;
  image_normal: string | null;
  art_crop: string | null;
  artist: string | null;
}

/** Card images and colours by name (the original printing's, from the shared `cards` table). */
export async function cardArt(names: string[]): Promise<Map<string, OsCard>> {
  if (!names.length) return new Map();
  const rows = await all<Omit<OsCard, "art_crop">>(
    `SELECT c.name, c.type_line, c.mana_cost, c.colors, c.image_small, c.image_normal, c.artist
     FROM cards c WHERE c.name IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(names)],
  );
  return new Map(rows.map((r) => [r.name, { ...r, art_crop: artCrop(r.image_normal) }]));
}
