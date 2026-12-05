// The site's queries, one module per subject in lib/queries/; import them from here (this file only
// re-exports). The connection and the result cache are lib/db.ts; page-specific SQL lives next to its
// page's logic: lib/builder-queries.ts, lib/oldschool.ts (X points).
//
//   queries/sql.ts          building blocks (internal): the field, summary tables, card key, price columns
//   queries/meta.ts         archetypes, data range, bans, field counts, sample size, meta overview, regions
//   queries/archetype.ts    the archetype page: lists, card counts, cost cards, typical list, card rates
//   queries/prices.ts       list prices, cost drivers, cheapest prices and trends, price history
//   queries/cards.ts        card details, card pages, search's card list, /cards rates, unusual winners
//   queries/decks.ts        decks, card lists, events, top-8 finishes, list ids and colours
//   queries/events.ts       tournaments (twins folded together), their tallies, standings
//   queries/card-filter.ts  the card filter: values to keys, lists matching, copies per list
//   queries/winrate.ts      match records (MTGO Challenges from mtgo.com, paper events from TopDeck.gg), per archetype and by card
//   queries/matchups.ts     archetype-against-archetype records from round pairings (TopDeck.gg)
//   queries/rulesets.ts     Old School: a card's prices under each rule set's printing policy
//
// Where meta-database SQL lives: lib/queries/* for the cached public queries, one module per subject, imported
// through this file only (never a deep import, never lib/queries/sql.ts from outside lib/queries/); a page's own
// SQL in lib/<page>-queries.ts next to its logic, on the sql.ts blocks re-exported here (fieldSql, fieldConditions,
// priceCols).
export * from "./queries/archetype";
export * from "./queries/card-filter";
export * from "./queries/cards";
export * from "./queries/decks";
export * from "./queries/events";
export * from "./queries/matchups";
export * from "./queries/meta";
export * from "./queries/prices";
export * from "./queries/rulesets";
export * from "./queries/winrate";
export { aggDecksWhere, CARD_KEY, fieldConditions, fieldSql, hasColumn, NO_FILTERS, priceCols, summaries, type FieldFilters, type Param, type RangeFilters } from "./queries/sql";
export { siteMeta } from "./queries/site-meta";
