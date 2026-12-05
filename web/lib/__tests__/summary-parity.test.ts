// The summary path equals the raw-table path: for a set of filter combinations (each platform, the Top 8 filter, both,
// filters the card summaries do not cover, several ranges, Premodern and Old School), every query that reads the
// summaries (lib/queries: cardSource, aggFieldFits, agg_events, windowOf) gives exactly what the same query gives with
// the summary tables gone (the raw tables the site reads for filters and ranges they do not cover), and the queries
// whose raw fallback is gone give what the raw SQL they replaced gives (lib/__tests__/helpers/raw-queries.ts).
//
// Needs a directory built by `python -m scraper metasql` (or `python -m scraper.tests.parity_fixture <dir>`), containing
// `premodern.sqlite` and optionally `oldschool.sqlite`. The test copies the files into a temp directory before mutating
// them (renaming summary tables, swapping formats, injecting synthetic shared lists and pairings, bumping sync_info).
//   SUMMARY_PARITY_DIR=/path/to/meta node --test --experimental-strip-types --import ./scripts/test-hooks.mjs \
//     lib/__tests__/summary-parity.test.ts      (or npm test, with every other test)
// Skipped without SUMMARY_PARITY_DIR.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { test } from "node:test";

const DIR = process.env.SUMMARY_PARITY_DIR;
// The summaries with a raw fallback in the site (the page-view tables, agg_decks, agg_deck_cards, card_keys and site_meta,
// have none: their queries are compared with lib/__tests__/helpers/raw-queries.ts instead).
const SUMMARIES = [
  "agg_field",
  "agg_events",
  "agg_lists",
  "agg_cards",
  "agg_card_lists",
  "agg_card_month",
  "win_field",
  "win_cards",
  "win_arch",
];
const HOLD_PREFIX = "__parity_hold_";

/** A result whose order is part of it (a page of the deck search, finishes newest first): objects' keys sorted, numbers rounded, arrays kept in order. */
function ordered(x: unknown): string {
  const walk = (v: unknown): unknown => {
    if (v instanceof Map) return [...v.entries()].map(([k, w]) => [k, walk(w)]);
    if (Array.isArray(v)) return v.map(walk);
    if (typeof v === "number") return Math.round(v * 1e6) / 1e6;
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, w]) => [k, walk(w)]).sort());
    return v;
  };
  return JSON.stringify(walk(x));
}

/** A result in a form two paths can be compared in: rows sorted, numbers rounded (Decimal and float sums), Maps as entries. */
function canon(x: unknown): unknown {
  if (x instanceof Map) return [...x.entries()].map(([k, v]) => [k, canon(v)]).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  if (Array.isArray(x)) {
    const rows = x.map(canon);
    // Lists of names (the card picker) are in a total order: keep it; rows of objects: any order.
    return rows.every((r) => typeof r === "string") ? rows : rows.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  }
  if (typeof x === "number") return Math.round(x * 1e6) / 1e6;
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, canon(v)]).sort());
  return x;
}

test("parity: the summaries give what the raw tables give, under every filter set", { skip: !DIR && "SUMMARY_PARITY_DIR not set", timeout: 1_800_000 }, async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ofm-parity-"));
  const pmPath = path.join(tmpDir, "premodern.sqlite");
  const osPath = path.join(tmpDir, "oldschool.sqlite");
  fs.copyFileSync(path.join(DIR!, "premodern.sqlite"), pmPath);
  const hasOs = fs.existsSync(path.join(DIR!, "oldschool.sqlite"));
  if (hasOs) fs.copyFileSync(path.join(DIR!, "oldschool.sqlite"), osPath);

  const prevMetaDir = process.env.META_DIR;
  process.env.META_DIR = tmpDir;
  const db = await import("../db");
  db.closeAll();
  const q = await import("../queries");

  const withAdmin = <T>(fn: (con: DatabaseSync) => T, readOnly = false): T => {
    if (!readOnly) db.closeAll();
    const con = new DatabaseSync(pmPath, { readOnly });
    con.function("regexp", { deterministic: true }, (pat, val) => {
      if (pat == null || val == null) return 0;
      return new RegExp(String(pat), "i").test(String(val)) ? 1 : 0;
    });
    try {
      return fn(con);
    } finally {
      con.close();
    }
  };
  const queryRows = <T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T[] =>
    withAdmin((con) => con.prepare(sql).all(...params).map((r) => ({ ...r }) as T), true);
  const pick = <T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T | undefined => queryRows<T>(sql, ...params)[0];
  const runWrite = (sql: string, ...params: SQLInputValue[]) => withAdmin((con) => con.prepare(sql).run(...params));

  let syncSeq = 0;
  // Each run starts from an empty result cache: a new data version (lib/db.ts checkFresh).
  const fresh = async () => {
    db.closeAll();
    withAdmin((con) => {
      syncSeq++;
      con.prepare("UPDATE sync_info SET synced_at = ?").run(`2099-01-01T00:00:00.${String(syncSeq).padStart(6, "0")}Z`);
    });
    db.forceDataCheck();
    await db.dataVersion(); // the cache is dropped now, before queries run side by side
  };
  const hide = async (tables: string[]) => {
    withAdmin((con) => {
      for (const t of tables) {
        const exists = con.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
        if (exists) con.exec(`ALTER TABLE "${t}" RENAME TO "${HOLD_PREFIX}${t}"`);
      }
    });
    await fresh();
  };
  const unhide = async () => {
    withAdmin((con) => {
      const held = con
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ?")
        .all(`${HOLD_PREFIX}%`) as { name: string }[];
      for (const { name } of held) {
        const orig = name.slice(HOLD_PREFIX.length);
        con.exec(`ALTER TABLE "${name}" RENAME TO "${orig}"`);
      }
    });
    await fresh();
  };
  const swapFormats = () => {
    db.closeAll();
    const tmp = path.join(tmpDir, ".swap.sqlite");
    fs.renameSync(pmPath, tmp);
    fs.renameSync(osPath, pmPath);
    fs.renameSync(tmp, osPath);
  };

  let checked = 0;
  let swapped = false;
  const formats: ("premodern" | "oldschool")[] = hasOs ? ["premodern", "oldschool"] : ["premodern"];
  try {
    for (const format of formats) {
      if (format === "oldschool") {
        swapFormats(); // the queries read the request's format, Premodern outside a request
        swapped = true;
      }
      await fresh();
      const { first, last } = await q.dataMonths();
      const back = (n: number) => {
        const [y, m] = last.split("-").map(Number);
        const d = new Date(Date.UTC(y, m - 1 - n, 1));
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      };
      const ranges: [string, string][] = [
        [back(format === "oldschool" ? 11 : 2), last],
        [back(4), back(4)],
        [first, last],
        [`${back(3)}-05`, `${back(1)}-20`], // exact dates: the card summaries do not cover them
        // The range before the first (a window of the window tables, as the home page's changes read it).
        [back(format === "oldschool" ? 23 : 5), back(format === "oldschool" ? 12 : 3)],
      ];
      // The first range is a window of the window tables (so the comparisons below read them).
      const winRows = pick<{ n: number }>("SELECT COUNT(*) AS n FROM win_arch WHERE from_m = ? AND to_m = ?", ranges[0][0], ranges[0][1]);
      assert.ok((winRows?.n ?? 0) > 0, `${format}: win_arch has the range ${ranges[0].join("..")}`);
      const nth = (n: number, board = "%") => {
        const allIds = queryRows<{ oracle_id: string }>(
          "SELECT oracle_id FROM deck_cards WHERE oracle_id IS NOT NULL AND board LIKE ? GROUP BY 1 ORDER BY COUNT(*) DESC, 1",
          board,
        ).map((r) => r.oracle_id);
        assert.ok(allIds.length > 0, `${format}: deck_cards has cards for board ${board}`);
        return allIds[Math.min(n, allIds.length - 1)];
      };
      const card = nth(10);
      const aid = Number(pick<{ a: number }>("SELECT archetype_id AS a FROM decks WHERE in_field AND archetype_id IS NOT NULL GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1")!.a);
      const country = pick<{ country: string }>("SELECT country FROM events WHERE country IS NOT NULL GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1")?.country ?? "Spain";
      // The card filter's cards: two more by play, one often sideboarded, a name no card matched (a raw key) and one no list plays.
      const [card2, card3, side] = [nth(30), nth(3), nth(2, "side")];
      const rawCard = `raw:${pick<{ raw_name: string }>("SELECT raw_name FROM deck_cards WHERE oracle_id IS NULL GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT 1")?.raw_name ?? "Mox"}`;
      const terms: { withKeys: string[]; withoutKeys: string[]; match: "all" | "any"; board: "main" | "side" | null }[] = [
        { withKeys: [card], withoutKeys: [], match: "all", board: null },
        { withKeys: [card, card2], withoutKeys: [], match: "all", board: null },
        { withKeys: [card, card2], withoutKeys: [], match: "any", board: null },
        { withKeys: [card], withoutKeys: [], match: "all", board: "main" },
        { withKeys: [side], withoutKeys: [], match: "all", board: "side" },
        { withKeys: [], withoutKeys: [card3], match: "all", board: null },
        { withKeys: [card, side], withoutKeys: [card3], match: "any", board: "main" },
        { withKeys: [rawCard], withoutKeys: [], match: "all", board: null },
        { withKeys: [card, "raw:No such card"], withoutKeys: [], match: "all", board: null },
        { withKeys: [card, "raw:No such card"], withoutKeys: ["raw:No such card"], match: "any", board: null },
      ];
      const fieldLids = queryRows<{ lid: number }>("SELECT DISTINCT lid FROM decks WHERE in_field AND lid IS NOT NULL ORDER BY 1").map((r) => Number(r.lid));
      const arch = (await q.archetypes()).find((a) => a.id === aid)!;
      const { buildData } = await import("../builder-queries");
      const NF = q.NO_FILTERS;
      const { addMonths } = await import("../filters");
      // agg_typical's ranges: the default range and the months of decks without a list (scraper/metasql.py typical_ranges).
      const span = format === "oldschool" ? 12 : 3;
      const typicalMonths = queryRows<{ m: string }>(
        "SELECT DISTINCT d.m FROM (SELECT to_m AS m FROM typical_ranges UNION SELECT ?) d ORDER BY 1 DESC LIMIT 6",
        ranges[1][0],
      ).map((x) => x.m);
      const filters = [
        NF,
        { ...NF, platform: "paper" as const },
        { ...NF, platform: "mtgo" as const },
        { ...NF, top8: true },
        { ...NF, platform: "paper" as const, top8: true },
        { ...NF, platform: "mtgo" as const, top8: true },
        { ...NF, minPlayers: 32 }, // not covered by the card summaries: raw on every path
        { ...NF, country, top8: true },
        ...(format === "oldschool" ? [{ ...NF, rules: "xpoint" }] : []),
      ];
      const deckFilters = [NF, { ...NF, platform: "paper" as const, top8: true }, { ...NF, minPlayers: 32 }, ...(format === "oldschool" ? [{ ...NF, rules: "xpoint" }] : [])];
      const all = async () => {
        const out: Record<string, unknown> = {};
        out["fieldCardPlay"] = await Promise.all(ranges.map(([a, b]) => q.fieldCardPlay(a, b)));
        out["cardPlayFor"] = await Promise.all(ranges.map(([a, b]) => q.fieldCardPlay(a, b, [card])));
        // Step 3: /events (agg_tournaments), the deck pages' typical lists (agg_typical's months).
        const index = await q.eventIndex(format);
        out["eventIndex"] = ordered(index);
        out["eventTallies"] = await q.eventTallies(index.slice(0, 300).map((e) => e.id));
        for (const m of typicalMonths) out[`typicalList deck page ${m}`] = await q.typicalList(aid, NF, addMonths(m, -(span - 1)), m);
        for (const f of filters) {
          for (const [from, to] of ranges) {
            const r = { ...f, from, to };
            const k = `${JSON.stringify(f)} ${from}..${to}`;
            out[`fieldCounts ${k}`] = await q.fieldCounts(f, from, to);
            out[`fieldCounts week ${k}`] = await q.fieldCounts(f, from, to, "week");
            out[`sampleStats ${k}`] = await q.sampleStats(f, from, to);
            out[`rangePlaces ${k}`] = await q.rangePlaces(r);
            out[`archetypeCardTotals ${k}`] = await q.archetypeCardTotals(f, from, to, "eur");
            out[`archetypeExtrasIn ${k}`] = await q.archetypeExtrasIn(f, from, to, "usd");
            out[`archetypeExtrasIn eur ${k}`] = await q.archetypeExtrasIn(f, from, to, "eur");
            out[`playedCardNames ${k}`] = await q.playedCardNames(f, from, to);
            out[`fieldCardRates ${k}`] = await q.fieldCardRates(f, from, to);
            out[`cardMonthly ${k}`] = await q.cardMonthly(card, f, from, to);
            out[`cardArchetypeUse ${k}`] = await q.cardArchetypeUse(card, r);
            out[`coPlayed ${k}`] = await q.coPlayed(card, r);
            out[`archetypeCardRates main ${k}`] = await q.archetypeCardRates(aid, "main", r);
            out[`archetypeCardRates side ${k}`] = await q.archetypeCardRates(aid, "side", r);
            // Step 3: the archetype page's periods under the platform and Top 8 filters (agg_cards), its typical list
            // (agg_typical for the default range), matchups (agg_matchups), rare top cards (agg_card_month.league).
            out[`archetypeCardCounts ${k}`] = await q.archetypeCardCounts(aid, f, "month");
            out[`archetypeCardCounts week ${k}`] = await q.archetypeCardCounts(aid, f, "week", from, to);
            out[`archetypeCardKeys ${k}`] = await q.archetypeCardKeys(aid, f);
            out[`typicalList ${k}`] = await q.typicalList(aid, f, from, to);
            out[`matchupRecords ${k}`] = await q.matchupRecords(f, from, to);
            out[`rareTopCards ${k}`] = await q.rareTopCards(r);
            // Step 2: conversion and records from agg_field's columns (the raw run: the same rules over the decks); the
            // window tables (archetypeExtrasIn, fieldCardRates above).
            out[`conversionCounts ${k}`] = await q.conversionCounts(r);
            out[`archetypeRecords ${k}`] = await q.archetypeRecords(f, from, to);
            // The page-view tables (agg_decks, card_keys): /rogue, /budget, card pages, builder, Your cards, regions.
            for (const size of [16, 32]) {
              const finishes = await q.topFinishes(f, from, to, size, "eur");
              out[`topFinishes ${size} ${k}`] = ordered(finishes);
              out[`listColors ${size} ${k}`] = await q.listColors(finishes.flatMap((x) => (x.lid === null ? [] : [x.lid])));
            }
            out[`archetypeCostDrivers ${k}`] = await q.archetypeCostDrivers(f, from, to, "eur");
            out[`cardFinishes ${k}`] = ordered(await q.cardFinishes(card, r, false, "eur"));
            out[`cardFinishes top8 ${k}`] = ordered(await q.cardFinishes(card, r, true, "usd"));
            out[`coPlayedInArchetypes ${k}`] = await q.coPlayedInArchetypes(card, r);
            out[`cardRecords ${k}`] = await q.cardRecords(card, f, from, to);
            out[`hoserUseByArchetype ${k}`] = await q.hoserUseByArchetype(r);
            out[`countryCounts ${k}`] = await q.countryCounts(r);
            out[`rulesets ${k}`] = await q.rulesets(f, from, to);
          }
          out[`sampleStats all time ${JSON.stringify(f)}`] = await q.sampleStats(f, null, null);
        }
        for (const f of deckFilters) {
          const r = { ...f, from: ranges[0][0], to: ranges[0][1] };
          out[`buildData ${JSON.stringify(f)}`] = await buildData(arch as typeof arch & { id: number }, r, format, "eur");
        }
        return canon(out) as Record<string, unknown>;
      };
      const R = await import("./helpers/raw-queries");
      const osMod = await import("../oldschool");
      const since = format === "oldschool" ? await osMod.pointsSince() : "";
      assert.ok(since !== null, `${format}: site_meta.points_since`);
      // Rebuild derived columns and summary tables via metasql.summarize() after a synthetic fixture change.
      const rebuildAll = async () => {
        db.closeAll();
        const python = process.env.PYTHON || "python3";
        const script = [
          "import os, sqlite3; from scraper import metasql",
          "con = sqlite3.connect(os.environ['PARITY_DB'])",
          "metasql.summarize(con, os.environ['PARITY_FMT'])",
          "con.close()",
        ].join("\n");
        execFileSync(python, ["-c", script], {
          cwd: path.resolve(import.meta.dirname, "../../.."),
          env: { ...process.env, PARITY_DB: pmPath, PARITY_FMT: format },
          stdio: "inherit",
        });
      };
      const typicalAids = queryRows<{ a: number }>(
        "SELECT DISTINCT aid AS a FROM agg_decks WHERE aid IS NOT NULL AND lid IS NOT NULL AND month = ? ORDER BY 1",
        typicalMonths[0],
      ).map((x) => Number(x.a));
      const { ALL_HOSERS } = await import("../hate");
      const { mainRows } = await import("../builder-queries");
      const { slugify } = await import("../slug");
      // Card names to look up by slug: the most played, the first by name, and those with non-ASCII/punctuation characters.
      const slugNames = [
        ...new Set([
          ...queryRows<{ name: string }>("SELECT c.name FROM cards c JOIN deck_cards dc ON dc.oracle_id = c.oracle_id GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 40").map((r) => r.name),
          ...queryRows<{ name: string }>("SELECT name FROM cards ORDER BY name LIMIT 20").map((r) => r.name),
          ...queryRows<{ name: string }>("SELECT name FROM cards WHERE name REGEXP '[^A-Za-z0-9 ,-]' ORDER BY name LIMIT 60").map((r) => r.name),
        ]),
      ];
      // The page-view tables' queries (agg_decks, agg_deck_cards, card_keys, site_meta): the site's (`site`), or the raw SQL they replaced.
      const pv = async (site: boolean, lids: number[], xpoints = true) => {
        const out: Record<string, unknown> = {};
        const pick2 = <T>(a: () => Promise<T>, b: () => Promise<unknown>) => (site ? a() : b());
        for (const f of filters) {
          for (const [from, to] of ranges) {
            const r = { ...f, from, to };
            const k = `${JSON.stringify(f)} ${from}..${to}`;
            for (const size of [16, 32]) {
              const finishes = (await pick2(() => q.topFinishes(f, from, to, size, "eur"), () => R.topFinishes(f, from, to, size, "eur"))) as { lid: number | null }[];
              out[`topFinishes ${size} ${k}`] = ordered(finishes);
              const fl = finishes.flatMap((x) => (x.lid === null ? [] : [Number(x.lid)]));
              out[`listColors ${size} ${k}`] = await pick2(() => q.listColors(fl), () => R.listColors(fl));
            }
            for (const cur of ["eur", "usd"] as const) out[`fieldListPrices ${cur} ${k}`] = ordered(await pick2(() => q.fieldListPrices(f, from, to, cur), () => R.fieldListPrices(f, from, to, cur)));
            out[`archetypeCostDrivers ${k}`] = await pick2(() => q.archetypeCostDrivers(f, from, to, "eur"), () => R.archetypeCostDrivers(f, from, to, "eur"));
            out[`cardFinishes ${k}`] = ordered(await pick2(() => q.cardFinishes(card, r, false, "eur"), () => R.cardFinishes(card, r, false, "eur")));
            out[`cardFinishes top8 ${k}`] = ordered(await pick2(() => q.cardFinishes(card, r, true, "usd"), () => R.cardFinishes(card, r, true, "usd")));
            out[`coPlayed ${k}`] = await pick2(() => q.coPlayed(card, r, 12), () => R.coPlayed(card, r, 12));
            out[`coPlayedInArchetypes ${k}`] = await pick2(() => q.coPlayedInArchetypes(card, r), () => R.coPlayedInArchetypes(card, r));
            out[`cardRecords ${k}`] = await pick2(() => q.cardRecords(card, f, from, to), () => R.cardRecords(card, f, from, to));
            out[`cardMonthly ${k}`] = await pick2(() => q.cardMonthly(card, f, from, to), () => R.cardMonthly(card, f, from, to));
            out[`cardArchetypeUse ${k}`] = await pick2(() => q.cardArchetypeUse(card, r), () => R.cardArchetypeUse(card, r));
            out[`hoserUseByArchetype ${k}`] = await pick2(() => q.hoserUseByArchetype(r), () => R.hoserUseByArchetype(r, ALL_HOSERS));
            out[`mainRows ${k}`] = await pick2(() => mainRows(aid, r), () => R.mainRows(aid, r));
            // Conversion, its tournaments fixed once each (agg_field.conv): against the same rule over the raw tables.
            out[`conversionCounts ${k}`] = await pick2(() => q.conversionCounts(r), () => R.conversionCounts(r));
            // Step 3 (agg_hosers above): typical lists, matchups, rare top cards.
            out[`typicalList ${k}`] = await pick2(() => q.typicalList(aid, f, from, to), () => R.typicalList(aid, f, from, to));
            out[`matchupRecords ${k}`] = await pick2(() => q.matchupRecords(f, from, to), () => R.matchupRecords(f, from, to));
            out[`rareTopCards ${k}`] = await pick2(() => q.rareTopCards(r), () => R.rareTopCards(r));
          }
        }
        // The deck search (/decks): every card filter, pages 1 and 3 and one past the last, a few filter sets and ranges.
        for (const f of deckFilters) {
          for (const [from, to] of [ranges[0], ranges[2], ranges[3]]) {
            for (const t of terms) {
              const k = `${JSON.stringify(f)} ${from}..${to} ${JSON.stringify(t)}`;
              for (const page of [1, 3, 9999]) {
                out[`deckSearch p${page} ${k}`] = ordered(await pick2(() => q.deckSearch({ ...f, from, to }, t, page, 25, "eur"), () => R.deckSearch({ ...f, from, to }, t, page, 25, "eur")));
              }
            }
          }
        }
        // The events list's tallies and the deck pages' typical lists (every archetype with a list in those months).
        const ids = queryRows<{ id: number }>("SELECT id FROM events WHERE same_as IS NULL AND duplicate_of IS NULL AND date IS NOT NULL ORDER BY date DESC, id DESC LIMIT 400").map((x) => Number(x.id));
        out["eventTallies"] = await pick2(() => q.eventTallies(ids), () => R.eventTallies(ids));
        out["eventIndex"] = ordered(await pick2(() => q.eventIndex(format), () => R.eventIndex(format)));
        // Old School's rule-set data (card_rules) for every card, against the query it replaced (Premodern's file is at
        // `osPath` while the formats are swapped).
        if (format === "oldschool" && xpoints) {
          // Step 4: /xpoints on xp_events, xp_cards and xp_decks, against the queries on XP_CTE they replaced.
          out["pointSpend"] = await pick2(() => osMod.pointSpend(), () => R.pointSpend(since));
          out["pointsByMonth"] = await pick2(() => osMod.pointsByMonth(), () => R.pointsByMonth(since));
          out["pointsEvents"] = await pick2(() => osMod.pointsEvents(), () => R.pointsEvents(since));
          for (const b of ["main", "side"] as const) out[`xpointCardsByMonth ${b}`] = await pick2(() => osMod.xpointCardsByMonth(b), () => R.xpointCardsByMonth(since, b));
          out["xpointListSpend"] = await pick2(() => osMod.xpointListSpend(), () => R.xpointListSpend(since));
          out["xpointLists"] = await pick2(() => osMod.xpointLists(), () => R.xpointLists(since));
          out["pointsArchetypes"] = await pick2(() => osMod.pointsArchetypes(), () => R.pointsArchetypes(since));
          out["pointsSince"] = await pick2(() => osMod.pointsSince(), async () => pick<{ points_since: string | null }>("SELECT points_since FROM site_meta")?.points_since ?? null);
          const srcPath = path.join(DIR!, "source.sqlite");
          const rulesSrc = fs.existsSync(srcPath) ? srcPath : osPath;
          const canCheckRules = fs.existsSync(srcPath) || queryRows<{ name: string }>("PRAGMA table_info(printings)").some((c) => c.name === "set_code");
          if (canCheckRules) {
            const cardIds = queryRows<{ id: string }>("SELECT oracle_id AS id FROM cards ORDER BY 1").map((x) => x.id);
            out["rulesetCards"] = await pick2(() => q.rulesetCards([...cardIds, "raw:Nothing", "no-such-id"]), () => R.rulesetCards([...cardIds, "raw:Nothing", "no-such-id"], rulesSrc));
            out["rulesetCards one"] = await pick2(() => q.rulesetCards([cardIds[0]]), () => R.rulesetCards([cardIds[0]], rulesSrc));
          }
        }
        for (const m of typicalMonths) {
          for (const a of typicalAids) {
            out[`typicalList deck page ${m} ${a}`] = await pick2(() => q.typicalList(a, NF, addMonths(m, -(span - 1)), m), () => R.typicalList(a, NF, addMonths(m, -(span - 1)), m));
          }
        }
        for (const t of terms) {
          const m = site ? await q.listsMatching(t.withKeys, t.withoutKeys, t.match, t.board) : await R.listsMatching(t.withKeys, t.withoutKeys, t.match, t.board);
          out[`listsMatching ${JSON.stringify(t)}`] = lids.filter((lid) => m.test(lid));
        }
        // site_meta's facts (in memory), and the card pages by slug.
        if (site) {
          const dm = await q.dataMonths();
          out["site facts"] = {
            first: dm.first,
            last: dm.last,
            through: dm.through,
            latest: await q.latestEventDate(),
            newest: (await q.newestEvents("premodern")).map((x) => ({ source: x.source, date: x.date })), // premodern.sqlite holds this format's data
            eur: await q.cardPriceDate("eur"),
            usd: await q.cardPriceDate("usd"),
            countries: await q.countries(),
          };
        } else {
          const s = await R.siteFacts("premodern");
          out["site facts"] = {
            first: s.range?.lo ?? "2025-11",
            last: s.range?.hi ?? "2025-11",
            through: s.range?.latest ?? null,
            latest: s.range?.latest ?? null,
            newest: s.newest,
            eur: s.priceEur,
            usd: s.priceUsd,
            countries: s.countries,
          };
        }
        for (const name of slugNames) out[`cardBySlug ${name}`] = site ? (await q.cardBySlug(slugify(name)))?.oracle_id : await R.cardBySlugId(slugify(name));
        // The sitemap's cards and the search's card list, from agg_card_month (the reference: agg_card_lists).
        out["mostPlayedCardNames"] = await pick2(() => q.mostPlayedCardNames("premodern", 300), () => R.mostPlayedCardNames("premodern", 300));
        out["searchableCards"] = await pick2(() => q.searchableCards("premodern"), () => R.searchableCards("premodern"));
        return canon(out) as Record<string, unknown>;
      };
      /** pv's two sides, every differing key named. */
      const comparePv = async (what: string, lids: number[], xpoints = true) => {
        await fresh();
        const s = await pv(true, lids, xpoints);
        const r = await pv(false, lids, xpoints);
        const differ = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
        const bad = Object.keys(r).filter((k) => differ(s[k], r[k]));
        if (bad.length) assert.deepEqual(s[bad[0]], r[bad[0]], `${format} ${what}: ${bad[0]} (and ${bad.length - 1} more: ${bad.slice(1, 30).join(" | ")})`);
        checked += Object.keys(r).length;
      };
      // card_keys.slug is web/lib/slug.ts slugify of every card's name (metasql's twin, Python).
      const slugs = queryRows<{ name: string; slug: string | null }>("SELECT name, slug FROM card_keys WHERE oracle_id IN (SELECT oracle_id FROM cards)");
      assert.ok(slugs.length > 0, `${format}: card keys`);
      for (const s of slugs) assert.equal(s.slug, slugify(s.name), `${format}: card_keys slug of ${s.name}`);
      // agg_hosers was built from the site's hoser list (so hoserUseByArchetype reads it and the comparisons test it).
      const { hosersDigest } = await import("../hoser-digest");
      assert.equal(pick<{ hosers_digest: string }>("SELECT hosers_digest FROM site_meta")?.hosers_digest, hosersDigest(ALL_HOSERS), `${format}: hosers digest`);

      const summary = await all();
      await hide(SUMMARIES);
      const raw = await all();
      await unhide();
      // Every key that differs is named; the first difference is shown in full.
      const differ = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
      const bad = Object.keys(raw).filter((k) => differ(summary[k], raw[k]));
      if (bad.length) assert.deepEqual(summary[bad[0]], raw[bad[0]], `${format} summary vs raw: ${bad[0]} (and ${bad.length - 1} more: ${bad.slice(1, 30).join(" | ")})`);
      checked += Object.keys(raw).length;
      await comparePv("page-view tables vs raw SQL", fieldLids);

      // Two field decks with one list (two tcdecks decks linked to one list), within an archetype and across two: the
      // page-view tables have a row per deck with the same lid, and every switched query must count as its fallback
      // (today's query: those tables moved away) does. Made here, worked out with metasql.summarize, undone after.
      const range0 = ranges[0];
      const pair = queryRows<{ d: number; lid: number; aid: number; month: string }>(
        `SELECT id AS d, lid, aid, month FROM (
           SELECT d.id, d.lid, d.archetype_id AS aid, substr(e.date, 1, 7) AS month,
                  ROW_NUMBER() OVER (PARTITION BY d.archetype_id ORDER BY d.id) AS _rn
           FROM decks d JOIN events e ON e.id = d.event_id
           JOIN deck_cards dc ON dc.deck_id = d.lid AND dc.board = 'main' AND dc.oracle_id = ?
           WHERE d.in_field AND d.source = 'tcdecks' AND d.archetype_id IS NOT NULL AND e.date >= ?
         ) WHERE _rn = 1 ORDER BY aid LIMIT 2`,
        card,
        `${range0[0]}-01`,
      );
      const shared: { d: number; lid: number; aid: number; b: number; has_list: number }[] = [];
      const taken = new Set<number>(pair.map((p) => Number(p.d)));
      const hasDeckLinks = Boolean(pick("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'deck_links'"));
      for (const [i, p] of pair.entries()) {
        const b = pick<{ id: number; has_list: number }>(
          `SELECT x.id, x.has_list FROM decks x JOIN events e ON e.id = x.event_id
           WHERE x.in_field AND x.source = 'tcdecks' AND x.id NOT IN (SELECT value FROM json_each(?))
             AND x.lid IS NOT ? AND e.date >= ?
             AND x.link_id IS NULL
             AND ${i === 0 ? "x.archetype_id = ? AND substr(e.date, 1, 7) <> ?" : "x.archetype_id <> ?"}
           ORDER BY x.id LIMIT 1`,
          JSON.stringify([...taken]),
          p.lid,
          `${range0[0]}-01`,
          ...(i === 0 ? [p.aid, p.month] : [p.aid]),
        );
        if (b) {
          taken.add(Number(b.id));
          shared.push({ d: Number(p.d), lid: Number(p.lid), aid: Number(p.aid), b: Number(b.id), has_list: Number(b.has_list) });
        }
      }
      assert.equal(shared.length, 2, `${format}: decks to share a list`);
      const share = async (on: boolean) => {
        withAdmin((con) => {
          for (const s of shared) {
            if (on) {
              if (hasDeckLinks) con.prepare("INSERT INTO deck_links (tc_deck_id, t8_deck_id, method) VALUES (?, ?, 'parity')").run(s.b, s.lid);
              else con.prepare("UPDATE decks SET link_id = ? WHERE id = ?").run(s.lid, s.b);
              con.prepare("UPDATE decks SET has_list = 0 WHERE id = ?").run(s.b);
            } else {
              if (hasDeckLinks) con.prepare("DELETE FROM deck_links WHERE tc_deck_id = ? AND method = 'parity'").run(s.b);
              else con.prepare("UPDATE decks SET link_id = NULL WHERE id = ?").run(s.b);
              con.prepare("UPDATE decks SET has_list = ? WHERE id = ?").run(s.has_list, s.b);
            }
          }
        });
        await rebuildAll();
        await fresh();
      };
      await share(true);
      try {
        const dup = pick<{ one: number; two: number }>(
          `SELECT COUNT(*) FILTER (WHERE aids = 1) AS one, COUNT(*) FILTER (WHERE aids > 1) AS two
           FROM (SELECT lid, COUNT(DISTINCT aid) AS aids FROM agg_decks GROUP BY lid HAVING COUNT(*) > 1) x`,
        );
        assert.ok(Number(dup?.one ?? 0) >= 1 && Number(dup?.two ?? 0) >= 1, `${format}: lists shared within and across archetypes (${JSON.stringify(dup)})`);
        // The field's lists as the fixture left them (B's own rows stay, but its list is now D's).
        const lids = queryRows<{ lid: number }>("SELECT DISTINCT lid FROM decks WHERE in_field AND lid IS NOT NULL ORDER BY 1").map((x) => Number(x.lid));
        await comparePv("shared lists", lids, false);
        // The summaries that count lists per row (agg_card_lists, agg_card_month, agg_cards, agg_hosers, the window
        // tables) would count the shared list twice: the site reads the raw tables instead (listsAddUp), so every query
        // on them gives what the raw run gives.
        assert.ok(Number(pick<{ shared_lists: number }>("SELECT shared_lists FROM site_meta")?.shared_lists ?? 0) >= 2, `${format}: site_meta counts the shared lists`);
        const cardSums = async () => {
          const out: Record<string, unknown> = {};
          for (const f of [NF, { ...NF, platform: "paper" as const, top8: true }]) {
            for (const [from, to] of [ranges[0], ranges[2]]) {
              const r = { ...f, from, to };
              const k = `${JSON.stringify(f)} ${from}..${to}`;
              out[`archetypeCardCounts ${k}`] = await q.archetypeCardCounts(aid, f, "month");
              out[`archetypeCardCounts week ${k}`] = await q.archetypeCardCounts(aid, f, "week", from, to);
              out[`archetypeCardKeys ${k}`] = await q.archetypeCardKeys(aid, f);
              out[`archetypeCardRates main ${k}`] = await q.archetypeCardRates(aid, "main", r);
              out[`archetypeCardRates side ${k}`] = await q.archetypeCardRates(aid, "side", r);
              out[`archetypeCardTotals ${k}`] = await q.archetypeCardTotals(f, from, to, "eur");
              out[`archetypeExtrasIn ${k}`] = await q.archetypeExtrasIn(f, from, to, "eur");
              out[`fieldCardRates ${k}`] = await q.fieldCardRates(f, from, to);
              out[`playedCardNames ${k}`] = await q.playedCardNames(f, from, to);
              out[`cardMonthly ${k}`] = await q.cardMonthly(card, f, from, to);
              out[`cardArchetypeUse ${k}`] = await q.cardArchetypeUse(card, r);
              out[`coPlayed ${k}`] = await q.coPlayed(card, r);
              out[`hoserUseByArchetype ${k}`] = await q.hoserUseByArchetype(r);
              out[`rareTopCards ${k}`] = await q.rareTopCards(r);
              out[`fieldCardPlay ${k}`] = await q.fieldCardPlay(from, to, [card]);
            }
          }
          return canon(out) as Record<string, unknown>;
        };
        await fresh();
        const sums = await cardSums();
        await hide(SUMMARIES);
        const rawSums = await cardSums();
        await unhide();
        const badSums = Object.keys(rawSums).filter((k) => JSON.stringify(sums[k]) !== JSON.stringify(rawSums[k]));
        if (badSums.length) assert.deepEqual(sums[badSums[0]], rawSums[badSums[0]], `${format} shared lists, summaries vs raw: ${badSums[0]} (and ${badSums.length - 1} more)`);
        checked += Object.keys(rawSums).length;
      } finally {
        await unhide().catch(() => {});
        await share(false);
      }

      // Round pairings: made between the decks of the range's biggest events (one in five a draw, decks without an
      // archetype among them), worked out with metasql.summarize, undone after. agg_matchups against matches under every filter and range.
      const made = runWrite(
        `WITH ev AS (SELECT e.id FROM events e JOIN decks d ON d.event_id = e.id
                     WHERE e.date >= ? AND e.duplicate_of IS NULL AND e.replaced_by IS NULL GROUP BY e.id ORDER BY COUNT(*) DESC, e.id LIMIT 40),
              ds AS (SELECT d.id, d.event_id, row_number() OVER (PARTITION BY d.event_id ORDER BY d.rank_high NULLS LAST, d.id) AS i
                     FROM decks d WHERE d.event_id IN (SELECT id FROM ev)),
              pairs AS (SELECT a.event_id, a.i, a.id AS deck_a, b.id AS deck_b FROM ds a JOIN ds b ON b.event_id = a.event_id AND b.i = a.i + 1 WHERE a.i % 2 = 1)
         INSERT INTO matches (id, event_id, round, round_label, table_no, deck_a, deck_b, winner, top_cut)
         SELECT (SELECT COALESCE(MAX(id), 0) FROM matches) + row_number() OVER (ORDER BY event_id, i), event_id, 99, 'parity', i,
                deck_a, deck_b, CASE WHEN i % 5 = 0 THEN NULL WHEN i % 7 = 0 THEN deck_b ELSE deck_a END, 0
         FROM pairs`,
        `${ranges[2][0]}-01`,
      );
      assert.ok(Number(made.changes) >= 10, `${format}: pairings made (${made.changes})`);
      await rebuildAll();
      await fresh();
      try {
        const out: Record<string, unknown>[] = [{}, {}];
        for (const [i, site] of [true, false].entries()) {
          for (const f of filters) {
            for (const [from, to] of ranges) {
              out[i][`matchupRecords ${JSON.stringify(f)} ${from}..${to}`] = canon(await (site ? q.matchupRecords(f, from, to) : R.matchupRecords(f, from, to)));
            }
          }
        }
        const bad = Object.keys(out[1]).filter((k) => JSON.stringify(out[0][k]) !== JSON.stringify(out[1][k]));
        if (bad.length) assert.deepEqual(out[0][bad[0]], out[1][bad[0]], `${format} pairings: ${bad[0]} (and ${bad.length - 1} more)`);
        assert.ok(Object.values(out[1]).some((v) => Array.isArray(v) && v.length > 0), `${format}: the pairings give records`);
        checked += Object.keys(out[1]).length;
      } finally {
        runWrite("DELETE FROM matches WHERE round_label = 'parity'");
        await rebuildAll();
        await fresh();
      }

      // The comparisons are not vacuous: the filters give different answers.
      const keys = Object.keys(raw).filter((k) => k.startsWith("playedCardNames"));
      assert.ok(new Set(keys.map((k) => JSON.stringify(raw[k]))).size > keys.length / 3, `${format}: the filter sets differ`);
      if (swapped) {
        swapFormats();
        swapped = false;
      }
    }
  } finally {
    db.closeAll();
    if (prevMetaDir === undefined) delete process.env.META_DIR;
    else process.env.META_DIR = prevMetaDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  assert.ok(checked > 400, `${checked} results compared`);
});
