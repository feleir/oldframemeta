// The field's SQL building blocks (lib/queries/sql.ts): the field is read from metasql's precomputed columns,
// every field filter is handled by each of its mappings (raw tables, agg_field, agg_events, the card summaries'
// WHERE or their refusal), and which filters the card summaries cover (cardSummaryWhere).
import test from "node:test";
import assert from "node:assert/strict";
import {
  aggDecksWhere,
  aggEventsWhere,
  aggFieldWhere,
  cardSummaryWhere,
  FIELD_FROM,
  fieldConditions,
  fieldSql,
  fieldWhere,
  IN_FIELD,
  inJson,
  LEAGUE_SQL,
  LIST_ID,
  NO_FILTERS,
  unfiltered,
  windowWhere,
  type FieldFilters,
} from "../queries/sql";

// Every FieldFilters key with the non-default values it can take. `Required<…>` makes this fail to compile
// when a filter is added to FieldFilters without a row here, so the parity test below covers it.
const SET: { [K in keyof Required<FieldFilters>]: Exclude<FieldFilters[K], undefined>[] } = {
  minPlayers: [16],
  platform: ["mtgo", "paper"],
  top8: [true],
  country: ["DE"],
  rules: ["atlantic"],
};

const conditions = (f: FieldFilters) => ({
  raw: fieldConditions(f, null, null).parts.length,
  agg: aggFieldWhere(f, null, null).sql.split(" AND ").length,
  events: aggEventsWhere(f, null, null).sql.split(" AND ").length,
  decks: aggDecksWhere(f, null, null).sql.split(" AND ").length,
  cards: cardSummaryWhere(f, null, null)?.sql ?? null, // null: the raw tables answer
});

test("every field filter is mapped for the raw tables, agg_field, agg_events, agg_decks and the card summaries", () => {
  const base = conditions(NO_FILTERS);
  assert.equal(unfiltered(NO_FILTERS), true);
  for (const [key, values] of Object.entries(SET)) {
    for (const value of values) {
      const f = { ...NO_FILTERS, [key]: value } as FieldFilters;
      const c = conditions(f);
      assert.equal(unfiltered(f), false, `unfiltered ignores ${key}=${value}`);
      assert.ok(c.raw > base.raw, `fieldConditions ignores ${key}=${value}`);
      assert.ok(c.agg > base.agg, `aggFieldWhere ignores ${key}=${value}`);
      assert.ok(c.events > base.events, `aggEventsWhere ignores ${key}=${value}`);
      assert.ok(c.decks > base.decks, `aggDecksWhere ignores ${key}=${value}`);
      assert.notEqual(c.cards, base.cards, `cardSummaryWhere ignores ${key}=${value}`);
    }
  }
});

test("the field is metasql's precomputed columns, with no fallback", () => {
  assert.equal(IN_FIELD, "d.in_field");
  assert.equal(LIST_ID, "d.lid");
  assert.match(FIELD_FROM, /LEFT JOIN decks t8 ON t8\.id = d\.link_id/);
  assert.doesNotMatch(FIELD_FROM, /deck_links/);
  assert.deepEqual(fieldWhere(NO_FILTERS, null, null), { sql: "WHERE d.in_field", params: [] });
  const s = fieldSql({ ...NO_FILTERS, country: "DE" }, "2026-01", "2026-02");
  assert.equal(s.from, FIELD_FROM);
  assert.equal(s.listId, LIST_ID);
  assert.equal(s.where, "WHERE d.in_field AND e.date >= ? AND e.date <= ? AND e.country = ?");
  assert.deepEqual(s.params, ["2026-01-01", "2026-02-31", "DE"]);
});

test("the card summaries cover the range in months, the platform and the Top 8 filter; the rest reads the raw tables", () => {
  assert.notEqual(cardSummaryWhere(NO_FILTERS, null, null), null);
  assert.notEqual(cardSummaryWhere(NO_FILTERS, "2026-01", "2026-03"), null);
  assert.equal(cardSummaryWhere(NO_FILTERS, "2026-01-05", "2026-03"), null);
  assert.equal(cardSummaryWhere(NO_FILTERS, "2026-01", "2026-03-20"), null);
  assert.deepEqual(cardSummaryWhere({ ...NO_FILTERS, platform: "paper", top8: true }, "2026-01", "2026-03"), {
    sql: "month >= ? AND month <= ? AND platform = 'paper' AND top8",
    params: ["2026-01", "2026-03"],
  });
  assert.deepEqual(cardSummaryWhere({ ...NO_FILTERS, platform: "mtgo" }, null, null), { sql: "platform = 'mtgo'", params: [] });
  assert.deepEqual(cardSummaryWhere(NO_FILTERS, null, null), { sql: "TRUE", params: [] });
  for (const f of [{ minPlayers: 16 }, { country: "DE" }, { rules: "atlantic" }]) assert.equal(cardSummaryWhere({ ...NO_FILTERS, ...f }, "2026-01", "2026-03"), null);
  // A load with the summaries' rule-set column (cardColumns3): the rule set is a WHERE on it.
  assert.deepEqual(cardSummaryWhere({ ...NO_FILTERS, rules: "atlantic", top8: true }, "2026-01", "2026-03", true), {
    sql: "month >= ? AND month <= ? AND top8 AND ruleset = ?",
    params: ["2026-01", "2026-03", "atlantic"],
  });
  assert.equal(cardSummaryWhere({ ...NO_FILTERS, country: "DE" }, "2026-01", "2026-03", true), null);
});

test("the Top 8 and event-size filters leave MTGO leagues out of agg_field and agg_events, as the raw tables do", () => {
  assert.equal(LEAGUE_SQL, "COALESCE(e.kind = 'league', 0)");
  assert.match(fieldWhere({ ...NO_FILTERS, top8: true }, null, null).sql, /NOT COALESCE\(e\.kind = 'league', 0\)/);
  assert.equal(aggFieldWhere({ ...NO_FILTERS, top8: true }, null, null).sql, "WHERE TRUE AND top8 AND NOT league");
  assert.equal(aggFieldWhere({ ...NO_FILTERS, minPlayers: 16 }, null, null).sql, "WHERE TRUE AND players >= ? AND NOT league");
  assert.equal(aggFieldWhere({ ...NO_FILTERS, platform: "paper" }, null, null).sql, "WHERE TRUE AND platform = 'paper'");
  const e = aggEventsWhere({ ...NO_FILTERS, top8: true }, "2026-01-05", "2026-03");
  assert.deepEqual(e, { sql: "WHERE TRUE AND date >= ? AND date <= ? AND t8_decks > 0 AND NOT league", params: ["2026-01-05", "2026-03-31"], top8: true });
});

test("windowWhere binds top8 as SQLite integer 1 or 0 and inJson binds a JSON array", () => {
  assert.deepEqual(windowWhere({ from_m: "2026-01", to_m: "2026-03", platform: "all", top8: true }), {
    sql: "from_m = ? AND to_m = ? AND platform = ? AND top8 = ?",
    params: ["2026-01", "2026-03", "all", 1],
  });
  assert.deepEqual(windowWhere({ from_m: "2026-01", to_m: "2026-03", platform: "paper", top8: false }), {
    sql: "from_m = ? AND to_m = ? AND platform = ? AND top8 = ?",
    params: ["2026-01", "2026-03", "paper", 0],
  });
  assert.deepEqual(inJson(["a", "b"]), {
    sql: "IN (SELECT value FROM json_each(?))",
    params: ['["a","b"]'],
  });
});

test("agg_decks' WHERE is fieldConditions on its flattened columns, with the same parameters", () => {
  const f: FieldFilters = { ...NO_FILTERS, minPlayers: 32, platform: "paper", top8: true, country: "DE", rules: "atlantic" };
  assert.deepEqual(aggDecksWhere(f, "2026-01", "2026-02-15"), {
    sql: "WHERE TRUE AND a.date >= ? AND a.date <= ? AND a.players >= ? AND a.platform = 'paper' AND a.rank_high <= 8 AND NOT a.league AND a.country = ? AND a.ruleset = ?",
    params: ["2026-01-01", "2026-02-15", 32, "DE", "atlantic"],
  });
  assert.deepEqual(aggDecksWhere(f, "2026-01", "2026-02-15").params, fieldConditions(f, "2026-01", "2026-02-15").params);
  assert.deepEqual(aggDecksWhere({ ...NO_FILTERS, platform: "mtgo" }, null, null), { sql: "WHERE TRUE AND a.platform = 'mtgo'", params: [] });
});
