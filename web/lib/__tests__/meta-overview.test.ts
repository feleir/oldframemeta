// Home page logic: the answer sentence (every rule in heroSentence's header), movers and monthly shares.
import test from "node:test";
import assert from "node:assert/strict";
import {
  archetypeExtras,
  comparisonRange,
  previousRange,
  extrasFrom,
  heroSentence,
  MIN_MOVE_DECKS,
  MIN_RANK_DECKS,
  monthlyShares,
  moverLists,
  rankArchetypes,
  shareChanges,
  type Change,
  type RankedShare,
} from "../meta-overview";
import { buildMeta } from "../aggregate";
import type { Archetype, ArchetypeCardTotal, ArchetypeExtraRow, DeckPrice, MonthCount } from "../queries";

test("extrasFrom gives what archetypeExtras gives from the card totals and list prices", () => {
  const t = (aid: number, name: string, main: number, copies: number, price: number | null, colors = "R", type_line = "Instant"): ArchetypeCardTotal => ({
    aid,
    oracle_id: `id-${name}`,
    name,
    colors,
    type_line,
    image_normal: `https://img/normal/${name}.jpg`,
    main,
    copies,
    main_copies: copies,
    price,
  });
  const totals = [
    t(1, "Bolt", 4, 16, 0.5),
    t(1, "Mountain", 4, 60, 0.1, "", "Basic Land — Mountain"),
    t(1, "Fireblast", 3, 9, 4),
    t(1, "Pyroblast", 0, 6, 2), // sideboard only: no signature
    t(2, "Bolt", 1, 4, 0.5),
    t(2, "Swords", 2, 8, 6, "W"),
  ];
  const prices: DeckPrice[] = [
    { aid: 1, lid: 11, price: 120, missing: 0 },
    { aid: 1, lid: 12, price: 80, missing: 1 },
    { aid: 1, lid: 13, price: 100, missing: 0 },
    { aid: 1, lid: 14, price: 90, missing: 0 },
    { aid: 2, lid: 21, price: 300, missing: 0 },
    { aid: 2, lid: 22, price: 200, missing: 0 },
  ];
  // The per-archetype figures lib/queries.ts archetypeExtraRows works out in SQL, by hand.
  const rows: ArchetypeExtraRow[] = [
    { aid: 1, lists: 4, sig_name: "Fireblast", sig_image: "https://img/normal/Fireblast.jpg", colors: "RR", heavy: "R", med_lo: 90, med_hi: 100 },
    { aid: 2, lists: 2, sig_name: "Swords", sig_image: "https://img/normal/Swords.jpg", colors: "RW", heavy: "W", med_lo: 200, med_hi: 300 },
  ];
  for (const rule of ["inclusion", "copies"] as const) assert.deepEqual(extrasFrom(rows, rule), archetypeExtras(totals, prices, rule));
  assert.deepEqual(extrasFrom(rows).get("1")?.signature, { name: "Fireblast", art: "https://img/art_crop/Fireblast.jpg" });
});

/** A change from share a to share b, with deck counts out of 6,000 per range. */
const chg = (a: number, b: number, significant: boolean, total = 6000): Change => ({
  a,
  b,
  nA: Math.round(a * total),
  nB: Math.round(b * total),
  totalA: total,
  totalB: total,
  significant,
});
const row = (name: string, share: number, change?: Change | null): RankedShare => ({ name, share, change });

// Premodern, Aug–Oct 2026 (the validated mockup figures): Stiflenought falls, Terrageddon rises.
const premodern = [
  row("Stiflenought", 0.091, chg(0.106, 0.091, true)),
  row("Burn", 0.087, chg(0.081, 0.087, false)),
  row("Enchantress", 0.075, chg(0.073, 0.075, false)),
  row("Goblins", 0.069, chg(0.069, 0.069, false)),
  row("Terrageddon", 0.058, chg(0.041, 0.058, true)),
  row("Mono Black", 0.057, chg(0.055, 0.057, false)),
  row("Parallax Replenish", 0.048, chg(0.053, 0.048, false)),
  row("Landstill", 0.047, chg(0.047, 0.047, false)),
  row("Oath Ponza", 0.037, chg(0.035, 0.037, false)),
];
const base = { total: 6447, prevLabel: "May–Jul 2026", dataStart: "Nov 2025" };
const noMoney = (s: string) => !/[€$]/.test(s);

test("the leader and the riser: 'leads at …, but … is the deck on the rise'", () => {
  const h = heroSentence({ ...base, rows: premodern });
  assert.equal(h.headline, "Stiflenought leads at 9.1%, but Terrageddon is the deck on the rise.");
  assert.equal(
    h.lead,
    "Eight archetypes make up half of the 6,447 decks. Since May–Jul 2026, Terrageddon rose from 4.1% to 5.8% and Stiflenought fell from 10.6% to 9.1%.",
  );
  assert.equal(h.riser?.name, "Terrageddon");
  assert.equal(h.faller?.name, "Stiflenought");
});

test("the leader is the riser: the headline gives its rise in points", () => {
  const rows = [row("Burn", 0.1, chg(0.08, 0.1, true)), row("Goblins", 0.06, chg(0.06, 0.06, false))];
  const h = heroSentence({ ...base, rows });
  assert.equal(h.headline, "Burn leads at 10.0%, up 2.0 points since May–Jul 2026.");
  assert.match(h.lead, /Since May–Jul 2026, Burn rose from 8\.0% to 10\.0%\.$/);
});

test("only falls: the leader 'still leads' when it is the faller, otherwise another deck 'is falling'", () => {
  const leaderFalls = [row("Stiflenought", 0.09, chg(0.11, 0.09, true)), row("Burn", 0.08, chg(0.08, 0.08, false))];
  assert.equal(heroSentence({ ...base, rows: leaderFalls }).headline, "Stiflenought still leads at 9.0%, but its share is falling.");
  const otherFalls = [row("Stiflenought", 0.09, chg(0.09, 0.09, false)), row("Zoo", 0.016, chg(0.023, 0.016, true))];
  const h = heroSentence({ ...base, rows: otherFalls });
  assert.equal(h.headline, "Stiflenought leads at 9.0%, while Zoo is falling.");
  assert.match(h.lead, /Since May–Jul 2026, Zoo fell from 2\.3% to 1\.6%\.$/);
});

test("a range with no significant mover: no claim of a move, the 40-deck floor in the lead", () => {
  const steady = premodern.map((r) => ({ ...r, change: r.change && { ...r.change, significant: false } }));
  const h = heroSentence({ ...base, rows: steady });
  assert.equal(h.headline, "Stiflenought leads at 9.1%, and no deck is clearly rising.");
  assert.equal(
    h.lead,
    `Eight archetypes make up half of the 6,447 decks. No archetype with ${MIN_MOVE_DECKS}+ decks in the two ranges moved beyond normal variation since May–Jul 2026.`,
  );
  assert.equal(h.riser, null);
  assert.equal(h.faller, null);
});

test("Old School: a 12-month range, a small sample whose only significant move is under the floor", () => {
  // 180 decks a year: Goblins doubles on 14 decks in all, below the 40-deck floor.
  const rows = [
    row("The Deck", 0.2, chg(0.21, 0.2, false, 180)),
    row("Atog", 0.15, chg(0.14, 0.15, false, 180)),
    row("Robots", 0.14, chg(0.15, 0.14, false, 180)),
    row("Goblins", 0.05, { a: 0.028, b: 0.05, nA: 5, nB: 9, totalA: 180, totalB: 180, significant: true }),
  ];
  const h = heroSentence({ total: 180, rows, prevLabel: "Nov 2024 – Oct 2025", dataStart: "Aug 2015" });
  // The table marks Goblins' rise as significant, so the headline names it (validation M1).
  assert.equal(h.headline, "The Deck leads at 20.0%; Goblins is rising, on few decks.");
  assert.equal(
    h.lead,
    "Four archetypes make up half of the 180 decks. Since Nov 2024 – Oct 2025, Goblins rose from 2.8% to 5.0%, on 14 decks.",
  );
});

test("a smaller archetype moved more: the named move is qualified with the floor", () => {
  const rows = [
    ...premodern,
    row("Iggy Pop", 0.005, { a: 0.03, b: 0.005, nA: 20, nB: 3, totalA: 6000, totalB: 6447, significant: true }),
  ];
  const h = heroSentence({ ...base, rows });
  assert.match(h.lead, /Stiflenought fell from 10\.6% to 9\.1%, the biggest moves among archetypes with 40\+ decks\.$/);
});

test("the first month of data: no previous range, so no change claims", () => {
  const rows = premodern.map((r) => ({ ...r, change: null }));
  const h = heroSentence({ ...base, prevLabel: null, rows });
  assert.equal(h.headline, "Stiflenought leads at 9.1%.");
  assert.equal(h.lead, "Eight archetypes make up half of the 6,447 decks. The data starts in Nov 2025, so there is no earlier range to compare with.");
  assert.doesNotMatch(h.headline + h.lead, /ris|fell|fall/);
});

test("an empty filter result, and decks without archetypes", () => {
  assert.deepEqual(heroSentence({ ...base, total: 0, rows: [] }), {
    headline: "No decks match these filters.",
    lead: "Try a longer range or fewer filters.",
    riser: null,
    faller: null,
  });
  assert.equal(heroSentence({ ...base, total: 3, rows: [] }).lead, "The 3 decks in this range are all unclassified.");
});

test("a tie at the rounded share: 'share the lead'", () => {
  const rows = [row("Stiflenought", 0.0912, chg(0.09, 0.0912, false)), row("Burn", 0.0908, chg(0.07, 0.0908, true)), row("Goblins", 0.05)];
  const h = heroSentence({ ...base, rows });
  assert.equal(h.headline, "Stiflenought and Burn share the lead at 9.1%; Burn is the one rising.");
});

test("too few decks to rank: no leader, no move claims", () => {
  const one = heroSentence({ ...base, total: 1, rows: [row("Burn", 1)] });
  assert.equal(one.headline, "Only 1 deck matches these filters.");
  const few = heroSentence({ ...base, total: MIN_RANK_DECKS - 1, rows: [row("Burn", 0.5, chg(0.2, 0.5, true, 19)), row("Zoo", 0.5)] });
  assert.equal(few.headline, `Only ${MIN_RANK_DECKS - 1} decks match these filters.`);
  assert.equal(few.riser, null);
  assert.ok(!/share the lead/.test(few.headline));
});

test("no deck rose at all: 'no deck is clearly rising' stays true to the table", () => {
  const rows = [row("The Deck", 0.2, chg(0.21, 0.2, false, 180)), row("Atog", 0.15, chg(0.16, 0.15, false, 180))];
  const h = heroSentence({ total: 180, rows, prevLabel: "Nov 2024 – Oct 2025", dataStart: "Aug 2015" });
  assert.equal(h.headline, "The Deck leads at 20.0%, and no deck is clearly rising.");
});

test("the sentence never names money, so EUR and USD read the same", () => {
  for (const rows of [premodern, premodern.slice(0, 2)]) {
    const h = heroSentence({ ...base, rows });
    assert.ok(noMoney(h.headline) && noMoney(h.lead));
  }
});

test("moverLists: significant moves only, above the floor", () => {
  const rows = [
    ...premodern,
    row("Gro-A-Tog", 0.02, chg(0.015, 0.02, true)),
    row("Tiny", 0.004, { a: 0, b: 0.004, nA: 0, nB: 3, totalA: 6000, totalB: 6447, significant: true }),
  ];
  const m = moverLists(rows);
  // Burn (+0.6, within normal variation) is no longer listed under Rising; Tiny is under the floor.
  assert.deepEqual(
    m.rising.map((r) => r.name),
    ["Terrageddon", "Gro-A-Tog"],
  );
  assert.deepEqual(
    m.falling.map((r) => r.name),
    ["Stiflenought"],
  );
  assert.equal(m.fewDecks, null);
  assert.deepEqual(m.steady, []);
  assert.deepEqual(moverLists(premodern.map((r) => ({ ...r, change: null }))), { rising: [], falling: [], fewDecks: null, steady: [] });
});

test("moverLists: nothing significant, the largest moves apart as within normal variation", () => {
  const steady = premodern.map((r) => ({ ...r, change: r.change && { ...r.change, significant: false } }));
  const m = moverLists(steady);
  assert.deepEqual([m.rising, m.falling], [[], []]);
  assert.deepEqual(
    m.steady.map((r) => r.name),
    ["Terrageddon", "Stiflenought", "Burn"],
  );
});

test("moverLists and the headline name the same moves", () => {
  // Old School: the only significant rise is under the floor; the headline names it, so the list shows it.
  const os = [
    row("The Deck", 0.2, chg(0.21, 0.2, false, 180)),
    row("Mardu", 0.05, { a: 0.028, b: 0.05, nA: 5, nB: 9, totalA: 180, totalB: 180, significant: true }),
  ];
  const m = moverLists(os);
  assert.deepEqual(
    m.rising.map((r) => r.name),
    ["Mardu"],
  );
  assert.equal(m.fewDecks?.name, "Mardu");
  assert.deepEqual(m.steady, []);
  assert.match(heroSentence({ total: 180, rows: os, prevLabel: "2025", dataStart: "Aug 2015" }).headline, /Mardu is rising, on few decks/);
  for (const rows of [premodern, os, premodern.map((r) => ({ ...r, change: r.change && { ...r.change, significant: false } }))]) {
    const h = heroSentence({ ...base, rows });
    const l = moverLists(rows);
    if (h.riser) assert.equal(l.rising[0]?.name, h.riser.name);
    if (h.faller) assert.equal(l.falling[0]?.name, h.faller.name);
    if (!h.riser && !h.faller && !l.fewDecks) assert.deepEqual([l.rising, l.falling], [[], []]);
  }
});

test("monthlyShares: share of each month's decks, null for a month without decks", () => {
  const counts = [
    { month: "2026-08", aid: 1, n: 10, t8: 0 },
    { month: "2026-08", aid: 2, n: 30, t8: 0 },
    { month: "2026-08", aid: null, n: 10, t8: 0 },
    { month: "2026-10", aid: 1, n: 5, t8: 0 },
    { month: "2026-10", aid: 2, n: 5, t8: 0 },
    { month: "2025-01", aid: 1, n: 99, t8: 0 }, // outside the window: ignored
  ];
  const m = monthlyShares(counts, ["2026-08", "2026-09", "2026-10"], ["1", "3"]);
  assert.deepEqual(m.get("1"), [0.2, null, 0.5]);
  assert.deepEqual(m.get("3"), [0, null, 0]);
});

test("rankArchetypes: classified rows in share order, each joined to its change and extras; unclassified left out", () => {
  const arch = (id: number | null, name: string): Archetype => ({ id, name, macro: null, summary: null, slug: name.toLowerCase() });
  const archs = [arch(1, "Burn"), arch(2, "Elves"), arch(3, "Stiflenought"), arch(null, "Unclassified")];
  const mc = (aid: number | null, n: number, month = "2026-10"): MonthCount => ({ month, aid, n, t8: 0 });
  const cur = [mc(1, 10), mc(2, 30), mc(null, 50), mc(3, 5)];
  const prev = [mc(1, 20, "2026-09"), mc(2, 20, "2026-09")];
  const meta = buildMeta(cur, ["2026-10"], archs, []);
  const changes = shareChanges(prev, cur);
  const extras = new Map([["2", { lists: 7, medianPrice: 120, signature: null, colors: "G" }]]);
  const rows = rankArchetypes(meta, changes, extras);
  // The meta keeps the unclassified decks (they count in the total and lead here); the ranking does not.
  assert.equal(meta.rows[0].arch.id, null);
  assert.deepEqual(
    rows.map((r) => r.arch.name),
    ["Elves", "Burn", "Stiflenought"],
  );
  assert.equal(rows[0].row, meta.rows[1]);
  assert.equal(rows[0].share, 30 / 95);
  assert.equal(rows[0].decks, 30);
  assert.deepEqual(rows[0].extras, extras.get("2"));
  assert.deepEqual(rows[0].change, changes.get("2"));
  assert.equal(rows[1].extras, undefined);
  // No deck in the range before: a change from 0; no previous range at all: none.
  assert.equal(rows[2].change?.a, 0);
  assert.equal(rankArchetypes(meta, new Map(), extras)[1].change, undefined);
});

test("comparisonRange: previousRange unless the data clips it to under half the range", () => {
  // 12 months from Dec 2025 with data from Nov 2025: one month before, too short to compare against.
  assert.deepEqual(previousRange("2025-12", "2026-11", "2025-11"), ["2025-11", "2025-11"]);
  assert.equal(comparisonRange("2025-12", "2026-11", "2025-11"), null);
  // 6 months: the six before are all in the data.
  assert.deepEqual(comparisonRange("2026-06", "2026-11", "2025-11"), ["2025-12", "2026-05"]);
  // 3 months clipped to 2 (two thirds) still compare; clipped to 1 they do not.
  assert.deepEqual(comparisonRange("2026-01", "2026-03", "2025-11"), ["2025-11", "2025-12"]);
  assert.equal(comparisonRange("2025-12", "2026-02", "2025-11"), null);
  // 1 month against the one before; nothing before the first month.
  assert.deepEqual(comparisonRange("2026-11", "2026-11", "2025-11"), ["2026-10", "2026-10"]);
  assert.equal(comparisonRange("2025-11", "2026-11", "2025-11"), null);
});
