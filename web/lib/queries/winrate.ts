// Match records (decks.wins / decks.losses), added up per archetype or by a card, from the two sources
// that publish every player's record: MTGO Challenges (mtgo.com, scraper/mtgo.py) and paper events run on
// TopDeck.gg (scraper/topdeck.py). The rates and their intervals are lib/winrate.ts. Those decks are in the
// field (their MTGTop8 and tcdecks copies are not), so the field's filters apply as everywhere else: the
// Platform filter gives MTGO's and paper's rates apart, no filter both together. Only events with every
// player's record count (events.all_records: a Challenge 32 over 32 players publishes its top 32 only, whose
// records would read above 50%; a TopDeck event needs every record and lists for 80% of its players).
// Draws (TopDeck only) are left out: a rate is wins ÷ (wins + losses).
import { all, get } from "../db";
import type { MatchRecord } from "../winrate";
import { aggDecksWhere, aggFieldFits, aggFieldWhere, cardNumber, FIELD_FROM, fieldWhere, type FieldFilters } from "./sql";

/**
 * A deck whose record counts in the win rates (over `d` and its event `e`). Its twin is scraper/metasql.py RECORDS_SQL,
 * the same text, which builds agg_decks.records (cardRecords) and agg_field's records, wins and losses
 * (archetypeRecords); scraper/tests/test_metasql_tables.py checks.
 */
export const RECORDS_SQL = "d.wins IS NOT NULL AND e.all_records = 1";

/** Per archetype ("null" for unclassified decks): match wins and losses of field decks with a record, in the range. */
export async function archetypeRecords(f: FieldFilters, from: string | null, to: string | null): Promise<Map<string, MatchRecord>> {
  // From agg_field (its records, wins and losses: RECORDS_SQL's decks) when it answers (a range in months), else the decks.
  const fromSummary = await aggFieldFits(f, from, to);
  const a = aggFieldWhere(f, from, to);
  const w = fieldWhere(f, from, to);
  const rows = fromSummary
    ? await all<{ aid: number | null; wins: number; losses: number }>(
        `SELECT aid, SUM(wins) AS wins, SUM(losses) AS losses FROM agg_field ${a.sql} GROUP BY 1 HAVING SUM(records) > 0`,
        a.params,
      )
    : await all<{ aid: number | null; wins: number; losses: number }>(
        `SELECT d.archetype_id AS aid, SUM(d.wins) AS wins, SUM(d.losses) AS losses
         ${FIELD_FROM} ${w.sql} AND ${RECORDS_SQL}
         GROUP BY 1`,
        w.params,
      );
  return new Map(rows.map((r) => [r.aid === null ? "null" : String(r.aid), { wins: r.wins, losses: r.losses }]));
}

export interface RecordTotals {
  events: number;
  decks: number;
  matches: number; // decided matches: every one has one win and one loss (byes are not in the records, draws are left out)
  draws: number; // drawn matches (TopDeck only; each counted once)
  firstDate: string | null;
  lastDate: string | null;
}

/** What the win rates rest on, all time, per platform (methodology): MTGO (mtgo.com) and paper (TopDeck.gg). */
export async function recordTotals(): Promise<{ mtgo: RecordTotals | null; paper: RecordTotals | null } | null> {
  const rows = await all<RecordTotals & { platform: string }>(
    `SELECT CASE WHEN e.platform = 'mtgo' THEN 'mtgo' ELSE 'paper' END AS platform,
            COUNT(DISTINCT e.id) AS events, COUNT(*) AS decks, COALESCE(SUM(d.wins), 0) AS matches,
            COALESCE(SUM(d.draws), 0) / 2 AS draws,
            MIN(e.date) AS "firstDate", MAX(e.date) AS "lastDate"
     FROM decks d JOIN events e ON e.id = d.event_id WHERE ${RECORDS_SQL}
     GROUP BY 1`,
  );
  const of = (p: string) => rows.find((r) => r.platform === p) ?? null;
  return { mtgo: of("mtgo"), paper: of("paper") };
}

/** Match wins and losses of the decks with a record in the range: those playing the card (either board), and the rest. */
export async function cardRecords(
  oracleId: string,
  f: FieldFilters,
  from: string | null,
  to: string | null,
): Promise<{ with: MatchRecord; without: MatchRecord; decks: number; playing: number } | null> {
  // agg_decks: its `records` flag (RECORDS_SQL's twin) and the deck's own list's cards via agg_deck_cards (a deck with a record is its own list).
  const a = aggDecksWhere(f, from, to);
  const row = await get<{ w1: number; l1: number; w0: number; l0: number; decks: number; playing: number }>(
    `WITH rec AS (
       SELECT a.wins, a.losses,
              COALESCE(a.lid = a.id AND EXISTS (SELECT 1 FROM agg_deck_cards dc WHERE dc.lid = a.lid AND dc.n = ?), 0) AS plays
       FROM agg_decks a ${a.sql} AND a.records
     )
     SELECT COALESCE(SUM(wins) FILTER (WHERE plays), 0) AS w1, COALESCE(SUM(losses) FILTER (WHERE plays), 0) AS l1,
            COALESCE(SUM(wins) FILTER (WHERE NOT plays), 0) AS w0, COALESCE(SUM(losses) FILTER (WHERE NOT plays), 0) AS l0,
            COUNT(*) AS decks, COUNT(*) FILTER (WHERE plays) AS playing
     FROM rec`,
    [await cardNumber(oracleId), ...a.params],
  );
  if (!row || !row.decks) return null;
  return { with: { wins: row.w1, losses: row.l1 }, without: { wins: row.w0, losses: row.l0 }, decks: row.decks, playing: row.playing };
}
