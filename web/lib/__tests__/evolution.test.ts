// Evolution table groups (core / flex / moving), the What-changed rules (months tested as the table is, and Old School
// quarters and years), cost to build and the typical list, on small synthetic card lists; and the
// same from per-period counts and per-list prices (what the site reads from the summary tables).
import test from "node:test";
import assert from "node:assert/strict";
import { cardCounts, cardStats, cardStatsFrom } from "../aggregate";
import type { CardCount, CostCard, ListCardRow } from "../queries";
import {
  balancedBlocks,
  costFrom,
  costToBuild,
  medianBand,
  EVO,
  EVO_RULES,
  evolution,
  evolutionFrom,
  heatStep,
  listPrices,
  storyPoints,
  typicalListId,
  whatChanged,
} from "../evolution";
import { periodOf, periodsBetween, periodSpan } from "../periods";

const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"];
const LISTS = EVO.minLists; // lists per month: just enough to be reliable

/** `playing[i]` lists of month i play `name` (qty copies each). */
function card(name: string, playing: number[], qty = 4, board: "main" | "side" = "main"): ListCardRow[] {
  const out: ListCardRow[] = [];
  playing.forEach((n, mi) => {
    for (let l = 0; l < n; l++) {
      out.push({ lid: mi * 100 + l, month: MONTHS[mi], date: `${MONTHS[mi]}-15`, board, oracle_id: `id-${name}`, name, qty });
    }
  });
  return out;
}

const ALL = [LISTS, LISTS, LISTS, LISTS, LISTS];
const rows: ListCardRow[] = [
  ...card("Island", ALL), // basic land: counts the lists, never a row
  ...card("Counterspell", ALL), // core: 100% every month
  ...card("Fire // Ice", [10, 10, 10, 10, 10]), // flex: 50% flat
  ...card("Powder Keg", [2, 2, 2, 2, 2]), // 10%: under the "shown" floor
  ...card("Mana Leak", [0, 5, 10, 15, 20]), // moving, new tech: 0% -> 100%
  ...card("Stifle", [20, 0, 0, 0, 0]), // fading: 100% -> 0%
  ...card("Daze", [20, 20, 4, 20, 20]), // dip and return
  ...card("Thwart", [0, 10, 10, 10, 0]), // seasonal hump
  ...card("Hydroblast", ALL, 2, "side"), // sideboard only
];


test("evolution counts lists per month and groups rows into core, flex and moving", () => {
  const evo = evolution(rows, MONTHS, "main");
  assert.deepEqual(evo.lists, ALL);
  assert.deepEqual(evo.reliable, [true, true, true, true, true]);
  assert.equal(evo.firstIdx, 0);
  assert.equal(evo.lastIdx, 4);
  assert.equal(evo.totalLists, 5 * LISTS);
  const names = (g: "core" | "flex" | "moving") => evo.rows[g].map((r) => r.name).sort();
  assert.deepEqual(names("core"), ["Counterspell"]);
  assert.deepEqual(names("flex"), ["Fire // Ice"]);
  assert.deepEqual(names("moving"), ["Daze", "Mana Leak", "Stifle", "Thwart"]);
  // not shown: basics, the sideboard card, and anything that never reaches EVO.shown
  const all = [...evo.rows.core, ...evo.rows.flex, ...evo.rows.moving].map((r) => r.name);
  for (const n of ["Island", "Hydroblast", "Powder Keg"]) assert.equal(all.includes(n), false, n);
  const leak = evo.rows.moving.find((r) => r.name === "Mana Leak")!;
  assert.deepEqual(leak.cells.map((c) => c.pct), [0, 25, 50, 75, 100]);
  assert.equal(leak.change, 100);
  assert.equal(leak.cells[1].avg, 4);
  assert.equal(leak.cells[0].avg, null);
  assert.equal(leak.mean, 50);
  // moving rows are sorted by change, biggest rise first
  assert.equal(evo.rows.moving[0].name, "Mana Leak");
  assert.equal(evo.rows.moving[evo.rows.moving.length - 1].name, "Stifle");
});

test("the sideboard view only sees sideboard cards", () => {
  const evo = evolution(rows, MONTHS, "side");
  assert.deepEqual(evo.rows.core.map((r) => r.name), ["Hydroblast"]);
  assert.equal(evo.rows.moving.length + evo.rows.flex.length, 0);
  assert.deepEqual(evo.lists, ALL); // list counts come from every row, whatever the board
});

test("thresholds: a month under minLists is unreliable; with none reliable every month with lists counts", () => {
  const thin = rows.filter((r) => r.month !== "2026-03" || r.lid % 100 < EVO.minLists - 1);
  const evo = evolution(thin, MONTHS, "main");
  assert.deepEqual(evo.reliable, [true, true, false, true, true]);
  const tiny = rows.filter((r) => r.lid % 100 < 3);
  const evo2 = evolution(tiny, MONTHS, "main");
  assert.deepEqual(evo2.reliable, [true, true, true, true, true]);
  assert.equal(evo2.rows.core[0]?.name, "Counterspell");
});

test("core is >= EVO.core every month, moving swings by >= EVO.moving points", () => {
  const edge = [
    ...card("A", [17, 17, 17, 17, 17]), // 85% every month: core (>= 84)
    ...card("B", [16, 16, 16, 16, 16]), // 80% flat: flex
    ...card("C", [10, 10, 10, 10, 14]), // 50 -> 70: a 20-point swing is moving
    ...card("D", [10, 10, 10, 10, 13]), // 50 -> 65: flex
    ...card("Island", ALL),
  ];
  const evo = evolution(edge, MONTHS, "main");
  assert.deepEqual(evo.rows.core.map((r) => r.name), ["A"]);
  assert.deepEqual(evo.rows.flex.map((r) => r.name).sort(), ["B", "D"]);
  assert.deepEqual(evo.rows.moving.map((r) => r.name), ["C"]);
});

test("whatChanged tells one story per rule: new tech, dip and return, fading, seasonal", () => {
  const evo = evolution(rows, MONTHS, "main");
  const stories = whatChanged(evo, (m) => m.slice(5));
  assert.deepEqual(
    stories.map((s) => [s.kind, s.row.name]),
    [
      ["new", "Mana Leak"],
      ["dip", "Daze"],
      ["fading", "Stifle"],
      ["seasonal", "Thwart"],
    ],
  );
  const flat = (s: (typeof stories)[number]) => s.text.map((t) => (typeof t === "string" ? t : t.b)).join("");
  assert.equal(flat(stories[0]), "0% of lists in 01 → 100% in 05");
  assert.equal(stories[0].mark, 4);
  assert.equal(flat(stories[1]), "100% in 01, fell to 20% in 03, back to 100% in 05");
  assert.equal(stories[1].mark, 2);
  assert.equal(flat(stories[2]), "100% of lists in 01 → 0% in 05");
  assert.equal(flat(stories[3]), "0% in 01, up to 50% in 02–04, 0% in 05");
  assert.deepEqual(stories[0].series, [0, 25, 50, 75, 100]);
});

test("whatChanged needs four reliable months and ignores small rises", () => {
  assert.deepEqual(whatChanged(evolution(rows, MONTHS.slice(0, 3), "main"), (m) => m), []);
  const small = [
    ...card("Island", ALL),
    ...card("X", [1, 2, 3, 3, 3]), // 5% -> 15%: a rise under 20 points is not new tech
    ...card("Y", [10, 9, 8, 8, 7]), // 50% -> 35%: not fading (needs -20 and <= 60% of the peak)
  ];
  assert.deepEqual(whatChanged(evolution(small, MONTHS, "main"), (m) => m), []);
});

test("What changed tags only moves the table marks beyond chance, from the start, naming the months compared", () => {
  // 40 lists a month. Peak: 20% → 60% in Feb → 12% (−8 first → last, within chance): no "fading" from the peak.
  // Small: 50% → 25% (−25, beyond chance at 40 lists): fading, measured from January.
  const L = [40, 40, 40, 40, 40];
  const evo = evolution([...card("Island", L), ...card("Peak", [8, 24, 10, 6, 5]), ...card("Gone", [20, 18, 14, 12, 10])], MONTHS, "main");
  const row = (n: string) => [...evo.rows.moving, ...evo.rows.flex].find((r) => r.name === n)!;
  assert.equal(row("Peak").significant, false);
  assert.equal(row("Gone").significant, true);
  const stories = whatChanged(evo, (m) => m.slice(5));
  assert.deepEqual(stories.map((s) => [s.kind, s.row.name]), [["fading", "Gone"]]);
  assert.equal(flat(stories[0]), "50% of lists in 01 → 25% in 05");
  assert.equal(stories[0].compared, "01 → 05");
  // 20 lists a month: a 25-point fall (50% → 25%) is within chance, so it is no story either.
  const few = evolution([...card("Island", ALL), ...card("Gone", [10, 9, 7, 6, 5])], MONTHS, "main");
  assert.equal(few.rows.moving[0].significant, false);
  assert.deepEqual(whatChanged(few, (m) => m), []);
});

test("New tech does not fire for a card already common in the thin months shown before the start", () => {
  // Nov–Dec hold 8 lists (under minLists, before the first reliable month); Jan–May hold 20 each.
  const months = ["2025-11", "2025-12", ...MONTHS];
  const rowsOf = (name: string, playing: number[], lists: number[]) =>
    months.flatMap((m, mi) =>
      Array.from({ length: lists[mi] }, (_, l) => ({ lid: mi * 100 + l, month: m, date: `${m}-15`, board: "main" as const, oracle_id: `id-${name}`, name, qty: 1 })).filter(
        (_, l) => l < playing[mi],
      ),
    );
  const lists = [4, 4, 20, 20, 20, 20, 20];
  const base = rowsOf("Island", lists, lists);
  const common = evolution([...base, ...rowsOf("Prohibit", [3, 0, 1, 5, 10, 14, 16], lists)], months, "main"); // 3 of 8 (38%) before Jan
  assert.deepEqual(whatChanged(common, (m) => m).map((s) => s.kind), []);
  const fresh = evolution([...base, ...rowsOf("Prohibit", [0, 0, 1, 5, 10, 14, 16], lists)], months, "main");
  const stories = whatChanged(fresh, (m) => m);
  assert.deepEqual(stories.map((s) => [s.kind, s.row.name]), [["new", "Prohibit"]]);
  assert.equal(stories[0].compared, "2026-01 → 2026-05");
});

test("evolution marks a change only beyond chance, and never on a thin table", () => {
  // 20 lists a month: 4 → 16 of 20 is beyond chance; 8 → 10 of 20 is a 10-point move within it.
  const big = evolution([...card("Island", ALL), ...card("A", [4, 6, 9, 12, 16]), ...card("B", [8, 8, 9, 9, 10])], MONTHS, "main");
  const row = (e: typeof big, n: string) => [...e.rows.moving, ...e.rows.flex, ...e.rows.core].find((r) => r.name === n)!;
  assert.equal(big.thin, false);
  assert.equal(row(big, "A").significant, true);
  assert.equal(row(big, "B").significant, false);
  // 4 lists a month (a narrow filter): no month is reliable, so nothing is "moving" or marked.
  const few = [4, 4, 4, 4, 4];
  const thin = evolution([...card("Island", few), ...card("A", [0, 1, 2, 3, 4])], MONTHS, "main");
  assert.equal(thin.thin, true);
  assert.equal(thin.rows.moving.length, 0);
  assert.equal(row(thin, "A").change, null); // every month under EVO.thinLists: no change read at all (cells are hatched)
  assert.equal(row(thin, "A").significant, false);
  // 6 lists a month: still thin (no month reaches 20), the change is read but not marked.
  const six = evolution([...card("Island", [6, 6, 6, 6, 6]), ...card("A", [0, 1, 2, 4, 6])], MONTHS, "main");
  assert.equal(six.thin, true);
  assert.equal(row(six, "A").change, 100);
  assert.equal(row(six, "A").significant, false);
});

test("listPrices and costToBuild", () => {
  const price = new Map([
    ["id-A", 10],
    ["id-B", 100],
  ]);
  const lists: ListCardRow[] = [
    { lid: 1, month: "2026-01", date: "2026-01-15", board: "main", oracle_id: "id-A", name: "A", qty: 4 },
    { lid: 1, month: "2026-01", date: "2026-01-15", board: "side", oracle_id: "id-B", name: "B", qty: 1 },
    { lid: 2, month: "2026-01", date: "2026-01-15", board: "main", oracle_id: "id-A", name: "A", qty: 4 },
    { lid: 2, month: "2026-01", date: "2026-01-15", board: "main", oracle_id: null, name: "Unknown", qty: 1 },
  ];
  const lp = listPrices(lists, price);
  assert.deepEqual(lp.get(1), { lid: 1, price: 140, missing: 0 });
  assert.deepEqual(lp.get(2), { lid: 2, price: 40, missing: 1 });
  const cost = costToBuild(lists, price);
  assert.equal(cost.lists, 2);
  assert.equal(cost.median, 90);
  assert.equal(cost.min, 40);
  assert.equal(cost.max, 140);
  assert.equal(cost.p10, 50);
  assert.equal(cost.p90, 130);
  assert.equal(cost.incomplete, 1);
  assert.deepEqual(
    cost.drivers.map((d) => [d.name, d.lists, Math.round(d.share * 100)]),
    [
      ["B", 1, 56],
      ["A", 2, 44],
    ],
  );
  assert.equal(costToBuild([], price).median, null);
});

test("cost drivers come from the lists near the median: one expensive outlier list is not most of the cost", () => {
  const price = new Map([
    ["id-Stasis", 5],
    ["id-Island", 0.1],
    ["id-Mox", 700],
  ]);
  const rows: ListCardRow[] = [];
  for (let lid = 1; lid <= 8; lid++) {
    const r = (name: string, qty: number) => rows.push({ lid, month: "2026-01", date: "2026-01-15", board: "main", oracle_id: `id-${name}`, name, qty });
    r("Stasis", 4);
    r("Island", 16 + lid); // each list a little dearer than the one before
    if (lid === 8) r("Mox", 4); // one list in eight runs four Mox Diamond
  }
  const cost = costToBuild(rows, price);
  assert.equal(cost.nearMedian, 7); // within 25% of the median: all but the list with Mox
  assert.deepEqual(
    cost.drivers.map((d) => d.name),
    ["Stasis", "Island"],
  );
  assert.equal(Math.round(cost.drivers[0].share * 100), 91);
  assert.deepEqual(medianBand([]), null);
  assert.deepEqual(medianBand([10]), { lo: 7.5 - 0.005, hi: 12.5 + 0.005 });
  assert.deepEqual(medianBand([40, 140]), { lo: 40 - 0.005, hi: 140 + 0.005 }); // always the middle lists
  // Two builds, the dearer one in 3 lists of 7: the median list is a cheap one, so is the band.
  const band = medianBand([200, 210, 220, 226, 2400, 2500, 2600])!;
  assert.ok(band.lo < 200 && band.hi > 226 && band.hi < 2400);
});

test("typicalListId is the list closest to the average; ties go to the newest list", () => {
  const r = (lid: number, name: string): ListCardRow => ({ lid, month: "2026-01", date: "2026-01-15", board: "main", oracle_id: `id-${name}`, name, qty: 4 });
  assert.equal(typicalListId([r(1, "A"), r(2, "A"), r(3, "B")]), 2);
  assert.equal(typicalListId([r(5, "A"), r(3, "A"), r(9, "B")]), 5);
  assert.equal(typicalListId([]), null);
});

test("typicalListId measures exactly: lists as far from the average tie, though floating point would part them", () => {
  // Copies of A, B, C, D in lists 1, 2 and 3. Lists 1 and 3 are each 8/3 from the average; summed in floating point,
  // list 1's came out 2.6666666666666683 and list 3's 2.6666666666666687, which picked list 1.
  const lists = [[3, 4, 3, 3], [3, 4, 0, 0], [4, 4, 4, 1]];
  const rows: ListCardRow[] = lists.flatMap((qs, i) =>
    qs.flatMap((qty, k) => (qty ? [{ lid: i + 1, month: "2026-01", date: "2026-01-15", board: "main" as const, oracle_id: `id-${"ABCD"[k]}`, name: "ABCD"[k], qty }] : [])),
  );
  assert.equal(typicalListId(rows), 3);
});

test("typicalListId prefers a full main deck over a closer list printed a card short", () => {
  const r = (lid: number, name: string, qty: number): ListCardRow => ({ lid, month: "2026-01", date: "2026-01-15", board: "main", oracle_id: `id-${name}`, name, qty });
  // Lists 1 and 2 play 56 A; 1 adds 4 B (60), 2 adds 3 B (59). The average B is 3.33 copies, so 2 is closer to it.
  const rows = [r(1, "A", 56), r(1, "B", 4), r(2, "A", 56), r(2, "B", 3), r(3, "A", 56), r(3, "B", 3)];
  assert.equal(typicalListId(rows), 1);
});

test("heatStep maps 0..max onto seven ramp steps", () => {
  // steps change at 10, 25, 40, 55, 70 and 85; the mid-points avoid floating-point edges
  assert.equal(heatStep(0), 0);
  assert.equal(heatStep(9), 0);
  assert.equal(heatStep(20), 1);
  assert.equal(heatStep(35), 2);
  assert.equal(heatStep(50), 3);
  assert.equal(heatStep(65), 4);
  assert.equal(heatStep(80), 5);
  assert.equal(heatStep(95), 6);
  assert.equal(heatStep(500), 6);
  assert.equal(heatStep(-5), 0);
  assert.equal(heatStep(2, 4), 3);
});

// --- Old School: quarters and years -------------------------------------------------------------

const QUARTERS = periodsBetween("2023-01", "2026-12", "quarter"); // 16 quarters

/** Rows keyed by period: `playing[i]` of the `lists[i]` lists of period i play `name`. */
function periodRows(keys: string[], lists: number[], cards: Record<string, number[]>): ListCardRow[] {
  const out: ListCardRow[] = [];
  keys.forEach((k, i) => {
    const date = k.length === 4 ? `${k}-06-15` : `${k.slice(0, 4)}-${String(3 * Number(k.slice(6)) - 1).padStart(2, "0")}-15`;
    for (let l = 0; l < lists[i]; l++) {
      const lid = i * 100 + l;
      out.push({ lid, month: k, date, board: "main", oracle_id: "id-Island", name: "Island", qty: 4 });
      for (const [name, playing] of Object.entries(cards))
        if (l < playing[i]) out.push({ lid, month: k, date, board: "main", oracle_id: `id-${name}`, name, qty: 2 });
    }
  });
  return out;
}

const per = (a: number, b: number, c: number) => [...Array(5).fill(a), ...Array(6).fill(b), ...Array(5).fill(c)];
const flat = (s: { text: (string | { b: string })[] }) => s.text.map((t) => (typeof t === "string" ? t : t.b)).join("").replace(/ /g, " ");
const qLabel = (k: string) => periodSpan(k, k, "quarter");
const qSpan = (a: string, b: string) => periodSpan(a, b, "quarter");

test("balancedBlocks cuts periods into consecutive blocks of about equal lists", () => {
  assert.deepEqual(balancedBlocks([0, 1, 2, 3, 4, 5], [10, 10, 10, 10, 10, 10], 3), [[0, 1], [2, 3], [4, 5]]);
  assert.deepEqual(balancedBlocks([0, 1, 2, 3, 4, 5], [30, 1, 1, 1, 1, 30], 3), [[0], [1, 2, 3, 4], [5]]);
  // indexes are the periods with lists, whatever their positions; every block keeps at least one
  assert.deepEqual(balancedBlocks([2, 5, 7], [0, 0, 50, 0, 0, 1, 0, 1], 3), [[2], [5], [7]]);
  assert.deepEqual(balancedBlocks([1, 2], [5, 5, 5], 3), []);
});

test("quarters: thirds of the lists, new tech and fading beyond chance, no story from small or noisy moves", () => {
  const rows = periodRows(QUARTERS, Array(16).fill(5), {
    Rise: per(0, 0, 3), // 0% → 0% → 60%: new tech
    Fade: per(4, 2, 0), // 80% → 40% → 0%: fading
    Noisy: [1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3], // about 40% throughout
    Weak: [1, 0, 0, 0, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1], // 4% → 10% → 20%: 16 points, within chance at these sizes
  });
  const evo = evolution(rows, QUARTERS, "main", EVO_RULES.quarter);
  assert.deepEqual(evo.reliable, Array(16).fill(true));
  assert.deepEqual(storyPoints(evo), [[0, 1, 2, 3, 4], [5, 6, 7, 8, 9, 10], [11, 12, 13, 14, 15]]);
  // rows are grouped on the same thirds: Noisy swings 20 → 60% quarter to quarter but is flat by thirds
  assert.deepEqual(evo.blocks, storyPoints(evo));
  const noisy = evo.rows.flex.find((r) => r.name === "Noisy")!;
  assert.ok(noisy, "Noisy is flex");
  assert.ok(Math.abs(noisy.change!) <= 8 && noisy.max - noisy.min < EVO.moving); // 36% → 40% → 44%
  assert.deepEqual(evo.rows.moving.map((r) => r.name).sort(), ["Fade", "Rise"]);
  assert.equal(evo.rows.moving.find((r) => r.name === "Fade")!.change, -80);
  const stories = whatChanged(evo, qLabel, qSpan);
  assert.deepEqual(
    stories.map((s) => [s.kind, s.row.name]),
    [
      ["new", "Rise"],
      ["fading", "Fade"],
    ],
  );
  assert.equal(flat(stories[0]), "0% of lists in Q1 ’23–Q1 ’24 → 60% in Q4 ’25–Q4 ’26");
  // A fall from the first block says where it started, not "peaked"
  assert.equal(flat(stories[1]), "80% of lists in Q1 ’23–Q1 ’24 → 0% in Q4 ’25–Q4 ’26");
  assert.equal(stories[1].compared, "1st → last third");
  // the sparkline steps through the blocks; the mark is the middle of the marked block
  assert.deepEqual(stories[0].series, per(0, 0, 60));
  assert.equal(stories[0].mark, 13);
  assert.equal(stories[1].mark, 13);
});

test("quarters: the same rise is a story with enough lists, not with too few", () => {
  // Weak's shape (4% → 20%) with five times the lists is beyond chance.
  const big = periodRows(QUARTERS, Array(16).fill(25), { Weak: per(1, 3, 5) }); // 4% → 12% → 20% of 125–150 lists a third
  const stories = whatChanged(evolution(big, QUARTERS, "main", EVO_RULES.quarter), qLabel, qSpan);
  assert.deepEqual(
    stories.map((s) => [s.kind, s.row.name]),
    [["new", "Weak"]],
  );
});

test("quarters: too few lists or quarters give no story points (the panel says so)", () => {
  const few = periodRows(QUARTERS, [...Array(10).fill(0), ...Array(6).fill(4)], { Rise: [...Array(10).fill(0), 0, 0, 4, 4, 4, 4] });
  const evoFew = evolution(few, QUARTERS, "main", EVO_RULES.quarter); // 24 lists: thirds of 8 < 10
  assert.deepEqual(storyPoints(evoFew), []);
  assert.deepEqual(whatChanged(evoFew, qLabel, qSpan), []);
  const short = periodRows(QUARTERS, [...Array(11).fill(0), ...Array(5).fill(20)], {});
  assert.deepEqual(storyPoints(evolution(short, QUARTERS, "main", EVO_RULES.quarter)), []); // 100 lists, 5 quarters < 6
});

test("years: each year a point, tested; months set no z of their own (the table's 95%, STORY_Z, applies)", () => {
  const years = ["2022", "2023", "2024", "2025", "2026"];
  const rows = periodRows(years, [12, 12, 12, 12, 12], {
    Rise: [0, 0, 1, 7, 9], // 0% → 75%: new tech
    Blip: [0, 3, 1, 4, 3], // 0% → 25%: 25 points but within chance on 12 lists
  });
  const evo = evolution(rows, years, "main", EVO_RULES.year);
  const stories = whatChanged(evo, (k) => k, (a, b) => periodSpan(a, b, "year"));
  assert.deepEqual(stories.map((s) => [s.kind, s.row.name]), [["new", "Rise"]]);
  assert.equal(flat(stories[0]), "0% of lists in 2022 → 75% in 2026");
  // a year under minLists does not count
  const thin = periodRows(years, [12, 12, 12, 12, 5], { Rise: [0, 0, 1, 7, 5] });
  const evoThin = evolution(thin, years, "main", EVO_RULES.year);
  assert.deepEqual(storyPoints(evoThin), [[0], [1], [2], [3]]);
  assert.equal(EVO_RULES.month.z, 0);
  assert.equal(EVO_RULES.month.blocks, 0);
});

// --- from per-period counts (the database's summaries) -----------------------------------------

test("evolutionFrom on quarter counts equals evolution on the card rows", () => {
  // Monthly rows over two years; cards come and go, Bolt is listed twice in some lists (two spellings).
  const months = periodsBetween("2025-01", "2026-12", "month");
  const monthRows: ListCardRow[] = [];
  months.forEach((m, i) => {
    for (let l = 0; l < 3 + (i % 4); l++) {
      const lid = i * 10 + l;
      const row = (name: string, qty: number, board: "main" | "side" = "main", oracle: string | null = `id-${name}`) =>
        monthRows.push({ lid, month: m, date: `${m}-1${l}`, board, oracle_id: oracle, name, qty });
      row("Island", 10);
      row("Bolt", 4);
      if (l % 2) row("Bolt", 1); // the same card under a second spelling
      if (i > 8 && l < 3) row("Rise", 2);
      if (i < 12) row("Fade", 3);
      if (l === 0) row("Odd Name", 1, "main", null);
      row("Pyroblast", 2, "side");
    }
  });
  const quarters = periodsBetween("2025-01", "2026-12", "quarter");
  const asQuarters = monthRows.map((r) => ({ ...r, month: periodOf(r.month, "quarter") }));
  // Summed per quarter from month counts, as lib/queries.ts archetypeCardCounts does in SQL.
  const byQuarter = new Map<string, CardCount>();
  for (const c of cardCounts(monthRows, (r) => r.month)) {
    const period = periodOf(c.period, "quarter");
    const id = `${period}|${c.board}|${c.key}`;
    const e = byQuarter.get(id);
    if (e) {
      e.lists += c.lists;
      e.copies += c.copies;
    } else byQuarter.set(id, { ...c, period });
  }
  const counts = [...byQuarter.values()];
  const lists = quarters.map((q) => new Set(asQuarters.filter((r) => r.month === q).map((r) => r.lid)).size);
  for (const board of ["main", "side"] as const) {
    assert.deepEqual(evolutionFrom(counts, lists, quarters, board, EVO_RULES.quarter), evolution(asQuarters, quarters, board, EVO_RULES.quarter));
  }
  // Card stats from counts: a list playing a card under two spellings counts once.
  const stats = cardStatsFrom(cardCounts(monthRows, (r) => r.month), new Set(monthRows.map((r) => r.lid)).size);
  assert.deepEqual(stats, cardStats(monthRows));
  assert.equal(stats.main.find((s) => s.name === "Bolt")!.pct, 1);
});

test("costFrom on per-list prices and per-card costs equals costToBuild on the card rows", () => {
  const price = new Map([
    ["id-A", 0.1],
    ["id-B", 150.3],
    ["id-C", 0.1],
  ]);
  const rows: ListCardRow[] = [];
  for (let lid = 1; lid <= 7; lid++) {
    const r = (name: string, qty: number, board: "main" | "side" = "main") =>
      rows.push({ lid, month: "2026-01", date: "2026-01-15", board, oracle_id: name === "X" ? null : `id-${name}`, name, qty });
    if (lid % 4) r("A", lid % 4);
    if (lid % 2) r("B", 1, "side");
    r("C", 4 - (lid % 4));
    if (lid === 3) r("X", 1);
  }
  const lp = listPrices(rows, price);
  // Per card over the lists near the median, as lib/queries.ts archetypeCostCards gives them: first appearance order, cost added row by row.
  const band = medianBand([...lp.values()].map((l) => l.price))!;
  const typical = rows.filter((r) => lp.get(r.lid)!.price >= band.lo && lp.get(r.lid)!.price <= band.hi);
  assert.ok(new Set(typical.map((r) => r.lid)).size < 7); // the band leaves some lists out
  const cards: CostCard[] = [];
  for (const r of typical) {
    const p = r.oracle_id ? price.get(r.oracle_id) : undefined;
    if (p === undefined) continue;
    let c = cards.find((x) => x.oracle_id === r.oracle_id);
    if (!c) cards.push((c = { oracle_id: r.oracle_id!, name: r.name, price: p, cost: 0, lists: 0 }));
    c.cost += r.qty * p;
    c.lists = new Set(typical.filter((x) => x.oracle_id === r.oracle_id).map((x) => x.lid)).size;
  }
  assert.deepEqual(costFrom([...lp.values()], cards), costToBuild(rows, price));
  assert.deepEqual(
    costFrom([...lp.values()], cards, 5).drivers.map((d) => d.name),
    costToBuild(rows, price, 5).drivers.map((d) => d.name),
  );
});
