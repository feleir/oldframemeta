// Event queries (lib/queries.ts re-exports them): the tournaments of the format, one row each, and one
// tournament's decks. A tournament reported on both sites is two events: the MTGTop8 one points at the
// tcdecks one (`events.same_as`, scraper/link.py) and is folded into it here: the tcdecks event is the
// tournament, its count, platform and country fall back on the twin's, and its decks are the field decks
// of both (FIELD_FROM / IN_FIELD: a deck reported on both sites counts once, as everywhere). A copy of an event
// its own source lists twice (`events.duplicate_of`, scraper/link.py) is not a tournament: it is left out of the
// lists and its page redirects to the event kept. Nor is a copy of an event from a source with the whole field
// (`events.replaced_by`: an mtgo.com Challenge, scraper/mtgo.py, or a TopDeck.gg event, scraper/topdeck.py): its
// decks are not in the field, so it is left out of the lists, its page redirects to that event, which links it
// as another source of the same results.
import type { Currency } from "../currency";
import type { EventRow } from "../events";
import type { GameFormat } from "../formats";
import { all, get } from "../db";
import { FIELD_FROM, fieldWhere, LIST_ID, listTotals, NO_FILTERS } from "./sql";

/** The SQL of the event a copy repeats, resolved to its tournament (the kept event, or the tcdecks event it is a twin of). */
const copyOf = (e: string) => `(SELECT COALESCE(o.same_as, o.id) FROM events o WHERE o.id = ${e}.duplicate_of)`;

/**
 * Every tournament of the format, newest first (a few thousand rows, cached until the next data load): the
 * page filters and pages them (lib/events.ts). `ruleset` is read in Old School only (its own column). From
 * agg_tournaments (scraper/metasql.py tournaments_sql: one row per tournament, the twins folded as above).
 */
export async function eventIndex(fmt: GameFormat): Promise<EventRow[]> {
  return all<EventRow>(
    `SELECT t.id, e.name, t.date, e.source, t.players, t.platform, t.country, ${fmt === "oldschool" ? "t.ruleset" : "NULL"} AS ruleset
     FROM agg_tournaments t JOIN events e ON e.id = t.id
     ORDER BY t.date DESC, t.id DESC`,
  );
}

export interface EventTally {
  id: number; // the tournament (an event with same_as NULL)
  decks: number; // field decks reported
  lists: number; // of them, with a card list
  winner_id: number | null; // the deck placed 1st
  winner_player: string | null;
  winner_archetype: string | null;
  winner_lid: number | null;
}

/**
 * Per tournament of `ids`: its field decks (and TopDeck.gg's standings-only decks), those with a list, and its winner
 * (the deck placed 1st, a list first), from agg_tournaments (the player and archetype by key).
 */
export async function eventTallies(ids: number[]): Promise<Map<number, EventTally>> {
  const out = new Map<number, EventTally>();
  if (!ids.length) return out;
  const rows = await all<EventTally>(
    `SELECT t.id, t.decks, t.lists, t.winner_id, d.player AS winner_player, a.name AS winner_archetype, t.winner_lid
     FROM agg_tournaments t LEFT JOIN decks d ON d.id = t.winner_id LEFT JOIN archetypes a ON a.id = d.archetype_id
     WHERE t.id IN (SELECT value FROM json_each(?)) AND t.decks > 0`,
    [JSON.stringify(ids)],
  );
  for (const r of rows) out.set(r.id, r);
  return out;
}

export interface EventDetail extends EventRow {
  url: string | null; // on its source site
  same_as: number | null; // the tournament this event is a twin, a same-source copy or a replaced copy of (the page redirects there)
  twins: { source: string; url: string | null; name: string | null }[]; // the same tournament on the other sites (twins and replaced copies)
}

/** One event with its twins on the other site; undefined when there is no such event. */
export async function eventDetail(id: number, fmt: GameFormat): Promise<EventDetail | undefined> {
  const row = await get<Omit<EventDetail, "twins"> & { twins: string }>(
    `WITH twin_rows AS (
       SELECT t.id, t.source, t.url, t.name, t.players, t.platform, t.country
       FROM events t WHERE t.same_as = ? AND t.duplicate_of IS NULL
       UNION ALL
       SELECT c.id, c.source, c.url, c.name, NULL, NULL, NULL
       FROM events c WHERE c.replaced_by = ?
     ),
     twin_agg AS (
       SELECT MAX(players) AS players, MAX(platform) AS platform, MAX(country) AS country,
              json_group_array(json_object('source', source, 'url', url, 'name', name) ORDER BY id) AS twins
       FROM twin_rows
     )
     SELECT e.id, e.name, e.date, e.source, e.url, COALESCE(e.replaced_by, e.same_as, ${copyOf("e")}) AS same_as,
            COALESCE(e.players, t.players) AS players, COALESCE(e.platform, t.platform) AS platform,
            COALESCE(e.country, t.country) AS country, ${fmt === "oldschool" ? "e.ruleset" : "NULL"} AS ruleset,
            t.twins
     FROM events e, twin_agg t
     WHERE e.id = ?`,
    [id, id, id],
  );
  if (!row) return undefined;
  return { ...row, twins: JSON.parse(row.twins) };
}

export interface StandingDeck {
  id: number;
  source: string;
  url: string | null; // on its source site
  player: string | null;
  rank_text: string | null;
  rank_high: number | null;
  archetype_id: number | null;
  archetype: string | null;
  lid: number | null; // the deck whose card list stands for it (null: no list)
  cheapest: number | null;
  missing: number | null;
  wins: number | null; // match record (mtgo.com and TopDeck.gg decks); null elsewhere
  losses: number | null;
  draws: number | null; // TopDeck.gg only
}

/**
 * The field's WHERE with no filter, widened to every deck of a TopDeck.gg event: its decks without an
 * archetype (no list) are not in the field (scraper/metasql.py FIELD_SQL) but are in its standings.
 */
function standingsWhere(): string {
  const w = fieldWhere(NO_FILTERS, null, null); // "WHERE <IN_FIELD>": no filter, no parameters
  return `WHERE (${w.sql.replace(/^WHERE /, "")} OR d.source = 'topdeck')`;
}

/** A tournament's field decks (its own and its twins'), and every deck of a TopDeck.gg event, by placing, with list prices in `cur`. */
export async function eventStandings(id: number, cur: Currency): Promise<StandingDeck[]> {
  const where = standingsWhere();
  return all<StandingDeck>(
    `WITH lists AS (
       SELECT d.id, d.source, d.url, d.player, d.rank_text, d.rank_high, d.rank_low, d.archetype_id, a.name AS archetype, ${LIST_ID} AS lid,
              d.wins, d.losses, d.draws
       ${FIELD_FROM} LEFT JOIN archetypes a ON a.id = d.archetype_id
       ${where} AND (e.id = ? OR e.same_as = ?)
     ), ${await listTotals("lists", cur)}
     SELECT lists.id, lists.source, lists.url, lists.player, lists.rank_text, lists.rank_high, lists.archetype_id, lists.archetype,
            lists.lid, totals.cheapest, totals.missing, lists.wins, lists.losses, lists.draws
     FROM lists LEFT JOIN totals ON totals.lid = lists.lid
     ORDER BY lists.rank_low NULLS LAST, lists.rank_high NULLS LAST, lists.id`,
    [id, id],
  );
}
