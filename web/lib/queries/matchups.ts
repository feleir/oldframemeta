// Matchup records between archetypes (lib/matchups.ts), from the round pairings of events that publish them
// (TopDeck.gg: scraper/topdeck.py, table `matches`). Each match between two decks with an archetype counts
// once from each side: (row archetype, column archetype, its result). The range and the event filters
// (platform, event size, region, rule set) apply as in fieldConditions; Top 8 does not (a match is not a
// placing). Copies of an event (events.duplicate_of, replaced_by) never have pairings of their own.
import { all } from "../db";
import type { PairRecord } from "../matchups";
import { aggFieldWhere, fieldConditions, isMonth, type FieldFilters } from "./sql";

/**
 * Every (archetype, opponent archetype) record in the range under the filters: from agg_matchups (scraper/metasql.py,
 * per month and filter value, each match from both sides) when the range is in whole months, else the matches.
 */
export async function matchupRecords(f: FieldFilters, from: string | null, to: string | null): Promise<PairRecord[]> {
  if (isMonth(from) && isMonth(to)) {
    // agg_field's columns by the same names: its WHERE, the Top 8 filter left out as below.
    const a = aggFieldWhere({ ...f, top8: false }, from, to);
    return all<PairRecord>(`SELECT a, b, SUM(wins) AS wins, SUM(losses) AS losses, SUM(draws) AS draws FROM agg_matchups ${a.sql} GROUP BY 1, 2`, a.params);
  }
  const c = fieldConditions({ ...f, top8: false }, from, to);
  return all<PairRecord>(
    `WITH m AS (
       SELECT da.archetype_id AS a, db.archetype_id AS b,
              CASE WHEN m.winner = m.deck_a THEN 1 WHEN m.winner = m.deck_b THEN -1 ELSE 0 END AS r
       FROM matches m
       JOIN events e ON e.id = m.event_id
       JOIN decks da ON da.id = m.deck_a
       JOIN decks db ON db.id = m.deck_b
       WHERE da.archetype_id IS NOT NULL AND db.archetype_id IS NOT NULL
         AND e.duplicate_of IS NULL AND e.replaced_by IS NULL
         ${c.parts.map((p) => `AND ${p}`).join(" ")}
     ), sides AS (SELECT a, b, r FROM m UNION ALL SELECT b, a, -r FROM m)
     SELECT a, b, COUNT(*) FILTER (WHERE r = 1) AS wins, COUNT(*) FILTER (WHERE r = -1) AS losses,
            COUNT(*) FILTER (WHERE r = 0) AS draws
     FROM sides GROUP BY 1, 2`,
    c.params,
  );
}

export interface MatchTotals {
  events: number;
  matches: number; // with a result (byes are not matches)
  known: number; // between two decks with an archetype
  draws: number;
  topCut: number;
  firstDate: string | null;
  lastDate: string | null;
}

/** What the matchups rest on, all time (methodology). */
export async function matchTotals(): Promise<MatchTotals | null> {
  const rows = await all<MatchTotals>(
    `SELECT COUNT(DISTINCT m.event_id) AS events, COUNT(*) AS matches,
            COUNT(*) FILTER (WHERE da.archetype_id IS NOT NULL AND db.archetype_id IS NOT NULL) AS known,
            COUNT(*) FILTER (WHERE m.winner IS NULL) AS draws, COUNT(*) FILTER (WHERE m.top_cut = 1) AS "topCut",
            MIN(e.date) AS "firstDate", MAX(e.date) AS "lastDate"
     FROM matches m JOIN events e ON e.id = m.event_id
     JOIN decks da ON da.id = m.deck_a JOIN decks db ON db.id = m.deck_b
     WHERE e.duplicate_of IS NULL AND e.replaced_by IS NULL`,
  );
  return rows[0] && rows[0].matches > 0 ? rows[0] : null;
}
