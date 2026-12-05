// The filter bar's presets and the words that say which filters are on (phone summary, archetype section bar).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { activePreset, filterChips, presetWindows, rangePresets } from "../filter-chips";
import { previousRange } from "../meta-overview";
import type { Filters } from "../filters";

const f = (o: Partial<Filters> = {}): Filters => ({ from: "2026-08", to: "2026-10", minPlayers: 0, platform: "all", top8: false, country: null, rules: null, ...o });

test("presets stop at the data, then All", () => {
  assert.deepEqual(
    rangePresets("2024-01", "2026-10").map((p) => `${p.label}:${p.from}`),
    ["1M:2026-10", "3M:2026-08", "6M:2026-05", "12M:2025-11", "All:2024-01"],
  );
  // Five months of data: 1M and 3M, then All (6M would be the same as All).
  assert.deepEqual(rangePresets("2026-06", "2026-10").map((p) => p.label), ["1M", "3M", "All"]);
  assert.equal(activePreset(f(), rangePresets("2024-01", "2026-10"), "2026-10")?.label, "3M");
  assert.equal(activePreset(f({ to: "2026-09" }), rangePresets("2024-01", "2026-10"), "2026-10"), undefined);
});

test("chips: every filter in full, or only the ones that are on", () => {
  const presets = rangePresets("2024-01", "2026-10");
  const o = { last: "2026-10", byRules: false };
  assert.deepEqual(filterChips(f(), presets, o), ["3M", "All platforms", "Any size"]);
  assert.deepEqual(filterChips(f(), presets, { ...o, compact: true }), ["3M"]);
  const on = f({ platform: "paper", minPlayers: 64, top8: true, country: "Spain" });
  assert.deepEqual(filterChips(on, presets, o), ["3M", "Paper", "64+ players", "Top 8", "Spain"]);
  assert.deepEqual(filterChips(on, presets, { ...o, compact: true }), ["3M", "Paper", "64+", "Top 8", "Spain"]);
  assert.deepEqual(filterChips(f({ from: "2026-01", to: "2026-03" }), presets, { ...o, compact: true }), ["Jan 2026 – Mar 2026"]);
  // Old School: the rule set instead of the platform.
  assert.deepEqual(filterChips(f({ rules: "ec" }), presets, { last: "2026-10", byRules: true, compact: true }), ["3M", "Eternal Central"]);
  assert.deepEqual(filterChips(f(), presets, { last: "2026-10", byRules: true }), ["3M", "All rule sets", "Any size"]);
});

// The window tables' ranges: the same cases as scraper/metasql.py window_ranges (fixtures/window-cases.json).
const windowCases = JSON.parse(readFileSync(new URL("./fixtures/window-cases.json", import.meta.url), "utf-8")) as {
  cases: { first: string; last: string; windows: string[] }[];
};

test("the window tables' ranges are the presets and the range before each, as metasql builds them", () => {
  assert.ok(windowCases.cases.length >= 5);
  for (const c of windowCases.cases) {
    assert.deepEqual(presetWindows(c.first, c.last), c.windows, `${c.first}..${c.last}`);
    // Each is a preset or a preset's previousRange (lib/meta-overview.ts), and each of those is one of them.
    const want = new Set(rangePresets(c.first, c.last).flatMap((p) => [`${p.from}..${c.last}`, ...[previousRange(p.from, c.last, c.first)].filter((r) => r !== null).map((r) => `${r![0]}..${r![1]}`)]));
    assert.deepEqual([...want].sort(), c.windows);
  }
});
